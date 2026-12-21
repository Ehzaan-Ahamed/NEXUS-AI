from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.agents.orchestrator import execute_workflow_background
from app.core.database import get_db
from app.core.security import get_current_user, require_roles
from app.models.entities import ApprovalRequest, EmailRecord, User, Workflow, WorkflowStep, utc_iso
from app.schemas.api import ApprovalDecisionRequest
from app.services.audit_service import record_security_audit
from app.services.email_service import send_email_record
from app.services.event_bus import event_bus


router = APIRouter(prefix="/api/approvals", tags=["approvals"])


def _serialize(a: ApprovalRequest) -> dict:
    return {
        "id": a.id,
        "workflow_id": a.workflow_id,
        "step_key": a.step_key,
        "action_type": a.action_type,
        "title": a.title,
        "description": a.description,
        "risk_level": a.risk_level,
        "requested_by_agent": a.requested_by_agent,
        "payload": a.payload,
        "status": a.status,
        "review_note": a.review_note,
        "created_at": utc_iso(a.created_at),
        "reviewed_at": utc_iso(a.reviewed_at),
    }


@router.get("")
def list_approvals(
    status: str = Query(default="all"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    q = db.query(ApprovalRequest)
    if status != "all":
        q = q.filter(ApprovalRequest.status == status)
    rows = q.order_by(ApprovalRequest.created_at.desc()).all()
    pending_count = db.query(ApprovalRequest).filter(ApprovalRequest.status == "pending").count()
    return {"approvals": [_serialize(r) for r in rows], "pending_count": pending_count}


@router.post("/{approval_id}/decide")
async def decide_approval(
    approval_id: str,
    req: ApprovalDecisionRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "operator")),
):
    approval = db.query(ApprovalRequest).filter(ApprovalRequest.id == approval_id).first()
    if not approval:
        raise HTTPException(status_code=404, detail="Approval request not found.")
    if approval.status != "pending":
        raise HTTPException(status_code=409, detail=f"Approval already resolved as '{approval.status}'.")

    approval.status = req.decision
    approval.review_note = (req.note or "").strip() or None
    approval.reviewed_by_id = user.id
    approval.reviewed_at = datetime.now(timezone.utc)
    db.commit()

    record_security_audit(
        db, "approval_centre", f"decision_{req.decision}", "success", approval.risk_level,
        user_id=user.id, user_email=user.email, user_role=user.role,
        workflow_id=approval.workflow_id, agent_name=approval.requested_by_agent,
        input_summary={"approval_id": approval.id, "action_type": approval.action_type, "note": approval.review_note},
    )

    # Trigger real approved email delivery (Gmail OAuth API or SMTP)
    email_delivery = None
    if approval.action_type == "email_send" and (approval.payload or {}).get("email_record_id"):
        rec = db.query(EmailRecord).filter(EmailRecord.id == approval.payload["email_record_id"]).first()
        if rec:
            if req.decision == "approved":
                rec = await send_email_record(db, rec, user.id)
                email_delivery = {"id": rec.id, "status": rec.status, "provider": rec.provider_used, "error": rec.error_message}
                record_security_audit(
                    db, "email_send", "approved_delivery", "success" if rec.status == "sent" else "failed", "high",
                    user_id=user.id, user_email=user.email, user_role=user.role,
                    workflow_id=approval.workflow_id,
                    input_summary={"email_record_id": rec.id, "recipient": rec.recipient_email, "provider": rec.provider_used},
                    error_message=rec.error_message,
                )
            else:
                rec.status = "rejected"
                rec.error_message = approval.review_note or f"Rejected by {user.email}"
                db.commit()
                email_delivery = {"id": rec.id, "status": "rejected"}

    # Resume or halt linked workflow automatically
    if approval.workflow_id:
        wf = db.query(Workflow).filter(Workflow.id == approval.workflow_id).first()
        if wf:
            if req.decision == "approved":
                await event_bus.publish(
                    db, wf.id, "approval_granted",
                    f"Approval granted by {user.email} for '{approval.title}'. Resuming workflow...",
                    agent_name="orchestrator", step_key=approval.step_key,
                )
                background_tasks.add_task(execute_workflow_background, wf.id, user.id, user.email, user.role, True)
            else:
                step = (
                    db.query(WorkflowStep)
                    .filter(WorkflowStep.workflow_id == wf.id, WorkflowStep.step_key == approval.step_key)
                    .first()
                )
                if step:
                    step.status = "cancelled"
                    step.error_message = f"Rejected by {user.email}: {approval.review_note or 'No reason provided.'}"
                wf.status = "cancelled"
                wf.error_message = f"Sensitive action rejected by {user.email}."
                wf.completed_at = datetime.now(timezone.utc)
                db.commit()
                await event_bus.publish(
                    db, wf.id, "approval_rejected",
                    f"Approval rejected by {user.email} for '{approval.title}'. Workflow stopped.",
                    agent_name="orchestrator", step_key=approval.step_key, level="warning",
                )

    out = _serialize(approval)
    if email_delivery is not None:
        out["email_delivery"] = email_delivery
    return out
