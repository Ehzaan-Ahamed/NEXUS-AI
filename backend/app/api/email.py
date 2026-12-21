from __future__ import annotations

import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user, require_roles
from app.llm.base import LLMError, LLMMessage
from app.llm.registry import build_provider
from app.models.entities import ApprovalRequest, Document, DocumentChunk, EmailAccount, EmailRecord, Report, User, utc_iso
from app.services.audit_service import log_llm_request, record_security_audit
from app.tools.data_tools import compute_dataframe_profile, load_dataframe_for_document
from app.services.email_service import (
    compute_idempotency_key,
    create_gmail_auth_url,
    exchange_code_and_save_gmail,
    get_email_connection_status,
    pop_oauth_state,
    send_email_record,
    verify_gmail_connection,
)


router = APIRouter(prefix="/api/email", tags=["email"])


class EmailDraftRequest(BaseModel):
    recipient_email: str = Field(min_length=3, max_length=255)
    subject: str = Field(min_length=1, max_length=500)
    body: str = Field(min_length=1, max_length=25000)
    attachment_report_ids: List[str] = Field(default_factory=list)
    attachment_document_ids: List[str] = Field(default_factory=list)
    workflow_id: Optional[str] = None


def _serialize_record(r: EmailRecord) -> dict:
    return {
        "id": r.id,
        "workflow_id": r.workflow_id,
        "approval_id": r.approval_id,
        "provider_used": r.provider_used,
        "sender_email": r.sender_email,
        "recipient_email": r.recipient_email,
        "is_external_recipient": r.is_external_recipient,
        "subject": r.subject,
        "body": r.body,
        "attachment_report_ids": r.attachment_report_ids or [],
        "attachment_document_ids": r.attachment_document_ids or [],
        "status": r.status,
        "provider_message_id": r.provider_message_id,
        "error_message": r.error_message,
        "created_at": utc_iso(r.created_at),
        "sent_at": utc_iso(r.sent_at),
    }


@router.get("/status")
def email_status(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return get_email_connection_status(db, user.id)


@router.get("/oauth/start")
def oauth_start(user: User = Depends(get_current_user)):
    try:
        url = create_gmail_auth_url(user.id)
        return {"auth_url": url}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/oauth/callback", response_class=HTMLResponse)
async def oauth_callback(
    code: str = Query(default=""),
    state: str = Query(default=""),
    error: str = Query(default=""),
    db: Session = Depends(get_db),
):
    if error:
        return HTMLResponse(
            f"<html><body style='background:#070B1E;color:#FCA5A5;font-family:sans-serif;padding:2rem'>"
            f"<h2>Gmail Authorization Denied</h2><p>{error}</p><p>You may close this tab and return to NEXUS AI.</p></body></html>",
            status_code=400,
        )
    user_id = pop_oauth_state(state)
    if not user_id or not code:
        return HTMLResponse(
            "<html><body style='background:#070B1E;color:#FCA5A5;font-family:sans-serif;padding:2rem'>"
            "<h2>Invalid or Expired OAuth State</h2><p>Please restart Gmail connection from NEXUS AI Connection Centre.</p></body></html>",
            status_code=400,
        )
    try:
        acct = await exchange_code_and_save_gmail(db, user_id, code)
        record_security_audit(
            db, "email_oauth", "gmail_connected", "success", "medium",
            user_id=user_id, input_summary={"email": acct.email_address},
        )
        return HTMLResponse(
            "<html><body style='background:#070B1E;color:#6EE7B7;font-family:sans-serif;padding:2rem'>"
            f"<h2>Gmail Connected!</h2><p>Successfully verified <b>{acct.email_address}</b>.</p>"
            "<p>You can close this window and refresh <b>Connection Centre</b> in NEXUS AI.</p></body></html>"
        )
    except Exception as exc:
        return HTMLResponse(
            f"<html><body style='background:#070B1E;color:#FCA5A5;font-family:sans-serif;padding:2rem'>"
            f"<h2>Gmail Connection Failed</h2><p>{exc}</p></body></html>",
            status_code=400,
        )


@router.post("/verify")
async def verify_email(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return await verify_gmail_connection(db, user.id)


@router.post("/disconnect")
def disconnect_gmail(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    acct = db.query(EmailAccount).filter(EmailAccount.user_id == user.id, EmailAccount.provider == "gmail_oauth").first()
    if acct:
        acct.is_connected = False
        acct.encrypted_access_token = ""
        acct.encrypted_refresh_token = ""
        acct.last_error = None
        db.commit()
    record_security_audit(db, "email_oauth", "gmail_disconnected", "success", "medium", user_id=user.id, user_email=user.email, user_role=user.role)
    return {"ok": True}


@router.get("/records")
def list_email_records(
    status: str = Query(default="all"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    q = db.query(EmailRecord)
    if status != "all":
        q = q.filter(EmailRecord.status == status)
    rows = q.order_by(EmailRecord.created_at.desc()).limit(100).all()
    counts = {
        "draft": db.query(EmailRecord).filter(EmailRecord.status == "draft").count(),
        "pending_approval": db.query(EmailRecord).filter(EmailRecord.status == "pending_approval").count(),
        "sent": db.query(EmailRecord).filter(EmailRecord.status == "sent").count(),
        "failed": db.query(EmailRecord).filter(EmailRecord.status == "failed").count(),
    }
    return {"records": [_serialize_record(r) for r in rows], "counts": counts}


@router.post("/draft", status_code=201)
def create_draft(
    req: EmailDraftRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    conn = get_email_connection_status(db, user.id)
    recip = req.recipient_email.strip().lower()
    is_ext = (recip != (conn.get("connected_email") or "").lower())
    rec = EmailRecord(
        id=f"eml_{uuid.uuid4().hex[:10]}",
        workflow_id=req.workflow_id,
        created_by_id=user.id,
        sender_email=conn.get("connected_email"),
        recipient_email=recip,
        is_external_recipient=is_ext,
        subject=req.subject.strip(),
        body=req.body.strip(),
        attachment_report_ids=req.attachment_report_ids or [],
        attachment_document_ids=req.attachment_document_ids or [],
        status="draft",
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return _serialize_record(rec)


class EmailDraftUpdateRequest(BaseModel):
    recipient_email: Optional[str] = Field(default=None, max_length=255)
    subject: Optional[str] = Field(default=None, max_length=500)
    body: Optional[str] = Field(default=None, max_length=25000)
    attachment_report_ids: Optional[List[str]] = None


class EmailGenerateRequest(BaseModel):
    recipient_email: str = Field(default="", max_length=255)
    instruction: str = Field(min_length=3, max_length=3000)
    document_id: Optional[str] = None
    report_id: Optional[str] = None
    tone: str = Field(default="executive")


@router.post("/generate-draft", status_code=201)
async def generate_email_draft_with_llm(
    req: EmailGenerateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Use the real connected LLM (e.g. Google Gemini) to generate an email draft from actual data/docs."""
    import json as _json

    context_parts: List[str] = []
    att_report_ids: List[str] = []
    att_doc_ids: List[str] = []

    if req.document_id:
        doc = db.query(Document).filter(Document.id == req.document_id).first()
        if doc:
            att_doc_ids.append(doc.id)
            if doc.file_type.lower() in ("csv", "xlsx", "xls"):
                df = load_dataframe_for_document(doc)
                prof = compute_dataframe_profile(df, top_n=5)
                context_parts.append(
                    f"ATTACHED DATASET ({doc.filename}):\n"
                    + _json.dumps({k: v for k, v in prof.items() if k != "sample_rows"}, default=str)[:8000]
                )
            else:
                chunks = (
                    db.query(DocumentChunk)
                    .filter(DocumentChunk.document_id == doc.id)
                    .order_by(DocumentChunk.chunk_index.asc())
                    .limit(4)
                    .all()
                )
                context_parts.append(f"ATTACHED DOCUMENT ({doc.filename}):\n" + "\n".join(c.content[:1500] for c in chunks))

    if req.report_id:
        rpt = db.query(Report).filter(Report.id == req.report_id).first()
        if rpt:
            att_report_ids.append(rpt.id)
            context_parts.append(f"ATTACHED REPORT: {rpt.title} ({rpt.format.upper()})")

    context_txt = "\n\n".join(context_parts) or "No document or dataset attached."
    try:
        provider = build_provider(db, allow_dev_echo=False)
        resp = await provider.generate(
            [
                LLMMessage(
                    role="system",
                    content=(
                        f"You draft crisp, {req.tone} enterprise emails. Rely ONLY on verified facts provided "
                        "in the context. Never invent numbers or claims. Return strictly JSON:\n"
                        '{"subject": "concise subject line", "body": "well-structured plain text email body"}'
                    ),
                ),
                LLMMessage(role="user", content=f"INSTRUCTION:\n{req.instruction}\n\nCONTEXT:\n{context_txt}"),
            ],
            temperature=0.25,
            max_tokens=1000,
            json_mode=True,
        )
        log_llm_request(db, resp.provider, resp.model, "success", resp.latency_ms, resp.usage, agent_name="email_centre")
    except LLMError as exc:
        raise HTTPException(status_code=400, detail=exc.message)

    subject = "Executive Update from NEXUS AI"
    body = resp.content.strip()
    try:
        parsed = _json.loads(resp.content.strip())
        if isinstance(parsed, dict):
            subject = str(parsed.get("subject") or subject)[:500]
            body = str(parsed.get("body") or body)
    except Exception:
        pass

    conn = get_email_connection_status(db, user.id)
    recip = (req.recipient_email or conn.get("connected_email") or user.email).strip().lower()
    is_ext = recip != (conn.get("connected_email") or "").lower()

    rec = EmailRecord(
        id=f"eml_{uuid.uuid4().hex[:10]}",
        created_by_id=user.id,
        sender_email=conn.get("connected_email"),
        recipient_email=recip,
        is_external_recipient=is_ext,
        subject=subject,
        body=body,
        attachment_report_ids=att_report_ids,
        attachment_document_ids=att_doc_ids,
        status="draft",
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {
        "record": _serialize_record(rec),
        "provider": resp.provider,
        "model": resp.model,
        "latency_ms": resp.latency_ms,
    }


@router.patch("/records/{record_id}")
def update_email_draft(
    record_id: str,
    req: EmailDraftUpdateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    rec = db.query(EmailRecord).filter(EmailRecord.id == record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Email record not found.")
    if rec.status != "draft":
        raise HTTPException(status_code=400, detail="Only draft emails can be edited.")
    conn = get_email_connection_status(db, user.id)
    if req.recipient_email is not None:
        rec.recipient_email = req.recipient_email.strip().lower()
        rec.is_external_recipient = rec.recipient_email != (conn.get("connected_email") or "").lower()
    if req.subject is not None:
        rec.subject = req.subject.strip()
    if req.body is not None:
        rec.body = req.body.strip()
    if req.attachment_report_ids is not None:
        rec.attachment_report_ids = req.attachment_report_ids
    db.commit()
    db.refresh(rec)
    return _serialize_record(rec)


@router.delete("/records/{record_id}")
def delete_email_draft(
    record_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    rec = db.query(EmailRecord).filter(EmailRecord.id == record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Email record not found.")
    if rec.status != "draft":
        raise HTTPException(status_code=400, detail="Sent or pending-approval audit records cannot be deleted.")
    db.delete(rec)
    db.commit()
    return {"ok": True}


@router.post("/records/{record_id}/send-approved")
def submit_existing_draft_for_approval(
    record_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    rec = db.query(EmailRecord).filter(EmailRecord.id == record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Email record not found.")
    if rec.status != "draft":
        raise HTTPException(status_code=400, detail=f"Email is already in '{rec.status}' state.")
    if "@" not in rec.recipient_email:
        raise HTTPException(status_code=400, detail="Please enter a valid recipient email before requesting approval.")

    conn = get_email_connection_status(db, user.id)
    is_ext = rec.recipient_email != (conn.get("connected_email") or "").lower()
    att_names = []
    for rid in rec.attachment_report_ids or []:
        rpt = db.query(Report).filter(Report.id == rid).first()
        if rpt:
            att_names.append(f"{rpt.title} ({rpt.format.upper()})")

    apr_id = f"apr_{uuid.uuid4().hex[:10]}"
    apr = ApprovalRequest(
        id=apr_id,
        workflow_id=rec.workflow_id,
        step_key=f"email:{rec.id}",
        action_type="email_send",
        title=f"Send Email: {rec.subject[:80]}",
        description=(
            f"Send email to {'EXTERNAL recipient ' if is_ext else ''}{rec.recipient_email}"
            + (f" with {len(att_names)} attachment(s)." if att_names else ".")
        ),
        risk_level="high" if is_ext else "medium",
        requested_by_agent="email_centre",
        payload={
            "email_record_id": rec.id,
            "recipient_email": rec.recipient_email,
            "is_external": is_ext,
            "subject": rec.subject,
            "body_preview": rec.body[:600],
            "attachments": att_names,
            "active_provider": conn.get("active_provider") or "none",
        },
        status="pending",
    )
    rec.approval_id = apr_id
    rec.is_external_recipient = is_ext
    rec.status = "pending_approval"
    db.add(apr)
    db.commit()
    db.refresh(rec)

    record_security_audit(
        db, "email_send", "request_approval", "pending_approval", apr.risk_level,
        user_id=user.id, user_email=user.email, user_role=user.role,
        workflow_id=rec.workflow_id,
        input_summary={"email_record_id": rec.id, "recipient": rec.recipient_email, "attachments": att_names},
    )
    return {"approval_id": apr_id, "record": _serialize_record(rec)}


@router.post("/request-send", status_code=201)
def request_email_send_with_approval(
    req: EmailDraftRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Queue an email for mandatory human approval before real delivery. Prevents duplicate sends."""
    conn = get_email_connection_status(db, user.id)
    recip = req.recipient_email.strip().lower()
    if "@" not in recip:
        raise HTTPException(status_code=400, detail="Enter a valid recipient email address.")
    is_ext = (recip != (conn.get("connected_email") or "").lower())

    idem = compute_idempotency_key(recip, req.subject, req.body, req.attachment_report_ids)
    existing = db.query(EmailRecord).filter(EmailRecord.idempotency_key == idem).first()
    if existing and existing.status in ("sent", "pending_approval"):
        return {"duplicate_prevented": True, "record": _serialize_record(existing)}

    # Attach readable filenames for approval preview
    att_names = []
    for rid in req.attachment_report_ids:
        rpt = db.query(Report).filter(Report.id == rid).first()
        if rpt:
            att_names.append(f"{rpt.title} ({rpt.format.upper()})")

    rec_id = f"eml_{uuid.uuid4().hex[:10]}"
    apr_id = f"apr_{uuid.uuid4().hex[:10]}"

    apr = ApprovalRequest(
        id=apr_id,
        workflow_id=req.workflow_id,
        step_key=f"email:{rec_id}",
        action_type="email_send",
        title=f"Send Email: {req.subject[:80]}",
        description=(
            f"Send email to {'EXTERNAL recipient ' if is_ext else ''}{recip}"
            + (f" with {len(att_names)} attachment(s)." if att_names else ".")
        ),
        risk_level="high" if is_ext else "medium",
        requested_by_agent="email_centre",
        payload={
            "email_record_id": rec_id,
            "recipient_email": recip,
            "is_external": is_ext,
            "subject": req.subject,
            "body_preview": req.body[:600],
            "attachments": att_names,
            "active_provider": conn.get("active_provider") or "none",
        },
        status="pending",
    )
    rec = EmailRecord(
        id=rec_id,
        idempotency_key=idem,
        workflow_id=req.workflow_id,
        approval_id=apr_id,
        created_by_id=user.id,
        sender_email=conn.get("connected_email"),
        recipient_email=recip,
        is_external_recipient=is_ext,
        subject=req.subject.strip(),
        body=req.body.strip(),
        attachment_report_ids=req.attachment_report_ids or [],
        attachment_document_ids=req.attachment_document_ids or [],
        status="pending_approval",
    )
    db.add(apr)
    db.add(rec)
    db.commit()
    db.refresh(rec)

    record_security_audit(
        db, "email_send", "request_approval", "pending_approval", apr.risk_level,
        user_id=user.id, user_email=user.email, user_role=user.role,
        workflow_id=req.workflow_id,
        input_summary={"email_record_id": rec_id, "recipient": recip, "attachments": att_names},
    )
    return {"duplicate_prevented": False, "approval_id": apr_id, "record": _serialize_record(rec)}


@router.post("/records/{record_id}/retry")
async def retry_failed_email(
    record_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "operator")),
):
    rec = db.query(EmailRecord).filter(EmailRecord.id == record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Email record not found.")
    if rec.status != "failed":
        raise HTTPException(status_code=400, detail="Only failed email deliveries can be retried.")
    if rec.approval_id:
        apr = db.query(ApprovalRequest).filter(ApprovalRequest.id == rec.approval_id).first()
        if not apr or apr.status != "approved":
            raise HTTPException(status_code=403, detail="Cannot send: approval has not been granted.")
    rec = await send_email_record(db, rec, user.id)
    record_security_audit(
        db, "email_send", "retry_send", "success" if rec.status == "sent" else "failed", "high",
        user_id=user.id, user_email=user.email, user_role=user.role,
        input_summary={"email_record_id": rec.id, "recipient": rec.recipient_email, "provider": rec.provider_used},
        error_message=rec.error_message,
    )
    return _serialize_record(rec)
