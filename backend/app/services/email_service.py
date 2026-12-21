from __future__ import annotations

import base64
import hashlib
import mimetypes
import secrets
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode

import httpx
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import decrypt_secret, encrypt_secret
from app.llm.registry import get_smtp_config
from app.models.entities import Document, EmailAccount, EmailRecord, Report, utc_iso


GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
GMAIL_PROFILE_URL = "https://gmail.googleapis.com/gmail/v1/users/me/profile"
GMAIL_SCOPES = "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly email"

# In-memory CSRF state store mapping state -> user_id
_OAUTH_STATES: Dict[str, Tuple[int, datetime]] = {}


def is_google_oauth_configured() -> bool:
    s = get_settings()
    return bool(s.google_client_id.strip() and s.google_client_secret.strip())


def create_gmail_auth_url(user_id: int) -> str:
    s = get_settings()
    if not is_google_oauth_configured():
        raise ValueError(
            "Google OAuth 2.0 is not configured on the backend. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in backend/.env."
        )
    state = secrets.token_urlsafe(32)
    _OAUTH_STATES[state] = (user_id, datetime.now(timezone.utc) + timedelta(minutes=15))
    params = {
        "client_id": s.google_client_id.strip(),
        "redirect_uri": s.google_redirect_uri.strip(),
        "response_type": "code",
        "scope": GMAIL_SCOPES,
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def pop_oauth_state(state: str) -> Optional[int]:
    entry = _OAUTH_STATES.pop(state, None)
    if not entry:
        return None
    user_id, exp = entry
    if datetime.now(timezone.utc) > exp:
        return None
    return user_id


async def exchange_code_and_save_gmail(db: Session, user_id: int, code: str) -> EmailAccount:
    s = get_settings()
    async with httpx.AsyncClient(timeout=20.0) as client:
        tok_resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": s.google_client_id.strip(),
                "client_secret": s.google_client_secret.strip(),
                "redirect_uri": s.google_redirect_uri.strip(),
                "grant_type": "authorization_code",
            },
        )
    if tok_resp.status_code != 200:
        raise ValueError(f"Google OAuth token exchange failed ({tok_resp.status_code}): {tok_resp.text[:300]}")
    tok = tok_resp.json()
    access_token = tok.get("access_token", "")
    refresh_token = tok.get("refresh_token", "")
    expires_in = int(tok.get("expires_in", 3500))
    if not access_token:
        raise ValueError("Google OAuth response did not include an access token.")

    # Verify real connected Gmail address
    async with httpx.AsyncClient(timeout=15.0) as client:
        prof = await client.get(GMAIL_PROFILE_URL, headers={"Authorization": f"Bearer {access_token}"})
    if prof.status_code != 200:
        raise ValueError(f"Failed to verify Gmail profile ({prof.status_code}).")
    email_addr = prof.json().get("emailAddress", "")
    if not email_addr:
        raise ValueError("Could not determine connected Gmail email address.")

    acct = db.query(EmailAccount).filter(EmailAccount.user_id == user_id, EmailAccount.provider == "gmail_oauth").first()
    if not acct:
        acct = EmailAccount(user_id=user_id, provider="gmail_oauth", email_address=email_addr)
        db.add(acct)
    acct.email_address = email_addr
    acct.encrypted_access_token = encrypt_secret(access_token)
    if refresh_token:
        acct.encrypted_refresh_token = encrypt_secret(refresh_token)
    acct.token_expiry = datetime.now(timezone.utc) + timedelta(seconds=expires_in)
    acct.is_connected = True
    acct.last_verified_at = datetime.now(timezone.utc)
    acct.last_error = None
    db.commit()
    db.refresh(acct)
    return acct


async def _get_valid_gmail_token(db: Session, acct: EmailAccount) -> str:
    now = datetime.now(timezone.utc)
    expiry = acct.token_expiry
    if expiry and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    access = decrypt_secret(acct.encrypted_access_token)
    if access and expiry and expiry > now + timedelta(seconds=60):
        return access

    refresh = decrypt_secret(acct.encrypted_refresh_token)
    s = get_settings()
    if not refresh or not is_google_oauth_configured():
        raise ValueError("Gmail OAuth token expired and cannot refresh. Please reconnect Gmail.")
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": s.google_client_id.strip(),
                "client_secret": s.google_client_secret.strip(),
                "refresh_token": refresh,
                "grant_type": "refresh_token",
            },
        )
    if resp.status_code != 200:
        acct.is_connected = False
        acct.last_error = "OAuth token refresh failed. Please reconnect Gmail."
        db.commit()
        raise ValueError(acct.last_error)
    tok = resp.json()
    new_access = tok.get("access_token", "")
    acct.encrypted_access_token = encrypt_secret(new_access)
    acct.token_expiry = now + timedelta(seconds=int(tok.get("expires_in", 3500)))
    acct.last_error = None
    db.commit()
    return new_access


def get_email_connection_status(db: Session, user_id: int) -> Dict[str, Any]:
    gmail = (
        db.query(EmailAccount)
        .filter(EmailAccount.user_id == user_id, EmailAccount.provider == "gmail_oauth")
        .first()
    )
    smtp = get_smtp_config(db)
    connected_email = None
    active_provider = None
    if gmail and gmail.is_connected:
        connected_email = gmail.email_address
        active_provider = "gmail_oauth"
    elif smtp["configured"]:
        connected_email = smtp["from_email"]
        active_provider = "smtp"

    return {
        "oauth_app_configured": is_google_oauth_configured(),
        "gmail_connected": bool(gmail and gmail.is_connected),
        "gmail_email": gmail.email_address if gmail else None,
        "gmail_last_verified_at": utc_iso(gmail.last_verified_at) if gmail else None,
        "gmail_last_error": gmail.last_error if gmail else None,
        "smtp_configured": smtp["configured"],
        "smtp_email": smtp["from_email"] if smtp["configured"] else None,
        "smtp_host": smtp["host"] if smtp["configured"] else None,
        "active_provider": active_provider,
        "connected_email": connected_email,
        "redirect_uri": get_settings().google_redirect_uri,
    }


def _collect_attachments(
    db: Session,
    report_ids: List[str],
    document_ids: List[str],
) -> List[Tuple[str, bytes, str]]:
    items: List[Tuple[str, bytes, str]] = []
    for rid in report_ids or []:
        r = db.query(Report).filter(Report.id == rid).first()
        if r and Path(r.file_path).exists():
            p = Path(r.file_path)
            ctype, _ = mimetypes.guess_type(p.name)
            items.append((p.name, p.read_bytes(), ctype or "application/octet-stream"))
    for did in document_ids or []:
        d = db.query(Document).filter(Document.id == did).first()
        if d and Path(d.storage_path).exists():
            p = Path(d.storage_path)
            ctype, _ = mimetypes.guess_type(p.name)
            items.append((d.filename, p.read_bytes(), ctype or "application/octet-stream"))
    return items


def _build_mime_message(
    sender: str,
    recipient: str,
    subject: str,
    body: str,
    attachments: List[Tuple[str, bytes, str]],
) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.set_content(body)
    for filename, data, ctype in attachments:
        maintype, subtype = ctype.split("/", 1) if "/" in ctype else ("application", "octet-stream")
        msg.add_attachment(data, maintype=maintype, subtype=subtype, filename=filename)
    return msg


def compute_idempotency_key(recipient: str, subject: str, body: str, report_ids: List[str]) -> str:
    raw = f"{recipient.strip().lower()}|{subject.strip()}|{body[:200]}|{','.join(sorted(report_ids or []))}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:40]


async def verify_gmail_connection(db: Session, user_id: int) -> Dict[str, Any]:
    acct = db.query(EmailAccount).filter(EmailAccount.user_id == user_id, EmailAccount.provider == "gmail_oauth").first()
    if not acct or not acct.is_connected:
        return {"ok": False, "error": "Gmail account is not connected."}
    try:
        token = await _get_valid_gmail_token(db, acct)
        async with httpx.AsyncClient(timeout=15.0) as client:
            prof = await client.get(GMAIL_PROFILE_URL, headers={"Authorization": f"Bearer {token}"})
        if prof.status_code != 200:
            acct.last_error = f"Gmail verification failed ({prof.status_code})."
            acct.is_connected = False
            db.commit()
            return {"ok": False, "error": acct.last_error}
        acct.email_address = prof.json().get("emailAddress", acct.email_address)
        acct.last_verified_at = datetime.now(timezone.utc)
        acct.last_error = None
        db.commit()
        return {"ok": True, "email": acct.email_address, "verified_at": utc_iso(acct.last_verified_at)}
    except Exception as exc:
        acct.last_error = str(exc)
        db.commit()
        return {"ok": False, "error": str(exc)}


async def send_email_record(db: Session, record: EmailRecord, user_id: int) -> EmailRecord:
    """Actually send an approved EmailRecord via Gmail OAuth API (preferred) or SMTP fallback."""
    if record.status == "sent":
        return record  # Duplicate-send guard

    status_info = get_email_connection_status(db, user_id)
    attachments = _collect_attachments(db, record.attachment_report_ids or [], record.attachment_document_ids or [])

    # 1) Try Gmail OAuth API first if connected
    if status_info["gmail_connected"]:
        acct = (
            db.query(EmailAccount)
            .filter(EmailAccount.user_id == user_id, EmailAccount.provider == "gmail_oauth", EmailAccount.is_connected.is_(True))
            .first()
        )
        if acct:
            try:
                token = await _get_valid_gmail_token(db, acct)
                msg = _build_mime_message(acct.email_address, record.recipient_email, record.subject, record.body, attachments)
                raw_b64 = base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")
                async with httpx.AsyncClient(timeout=25.0) as client:
                    resp = await client.post(
                        GMAIL_SEND_URL,
                        headers={"Authorization": f"Bearer {token}"},
                        json={"raw": raw_b64},
                    )
                if resp.status_code not in (200, 201):
                    record.status = "failed"
                    record.provider_used = "gmail_oauth"
                    record.error_message = f"Gmail API error ({resp.status_code}): {resp.text[:300]}"
                    db.commit()
                    return record
                record.status = "sent"
                record.provider_used = "gmail_oauth"
                record.sender_email = acct.email_address
                record.provider_message_id = resp.json().get("id")
                record.sent_at = datetime.now(timezone.utc)
                record.error_message = None
                db.commit()
                return record
            except Exception as exc:
                record.status = "failed"
                record.provider_used = "gmail_oauth"
                record.error_message = str(exc)
                db.commit()
                return record

    # 2) Secure SMTP App Password fallback
    smtp = get_smtp_config(db)
    if smtp["configured"]:
        try:
            msg = _build_mime_message(smtp["from_email"], record.recipient_email, record.subject, record.body, attachments)
            with smtplib.SMTP(smtp["host"], smtp["port"], timeout=25) as server:
                if smtp["use_tls"]:
                    server.starttls()
                server.login(smtp["username"], smtp["password"])
                server.send_message(msg)
            record.status = "sent"
            record.provider_used = "smtp"
            record.sender_email = smtp["from_email"]
            record.provider_message_id = f"smtp-{record.id}"
            record.sent_at = datetime.now(timezone.utc)
            record.error_message = None
            db.commit()
            return record
        except Exception as exc:
            record.status = "failed"
            record.provider_used = "smtp"
            record.error_message = f"SMTP delivery error: {exc}"
            db.commit()
            return record

    record.status = "failed"
    record.error_message = (
        "No email provider connected. Connect Gmail OAuth 2.0 or configure SMTP App Password in Connection Centre."
    )
    db.commit()
    return record
