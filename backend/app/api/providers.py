from __future__ import annotations

import smtplib
import time
from datetime import datetime, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import encrypt_secret, get_current_user, mask_secret, require_roles
from app.llm.base import ConnectionState
from app.llm.registry import (
    DEFAULT_MODELS,
    PROVIDER_CLASSES,
    build_provider,
    ensure_provider_rows,
    get_api_key_for_provider,
    get_smtp_config,
    get_tavily_key,
    list_supported_providers,
)
from app.models.entities import ProviderConfig, User
from app.schemas.api import ProviderSaveRequest, ProviderTestRequest
from app.services.audit_service import log_llm_request, record_security_audit


router = APIRouter(prefix="/api/providers", tags=["providers"])


def _serialize_provider(db: Session, row: ProviderConfig) -> dict:
    key, key_source = get_api_key_for_provider(db, row.provider)
    cls = PROVIDER_CLASSES.get(row.provider)
    is_llm = cls is not None
    if row.provider == "smtp":
        smtp = get_smtp_config(db)
        configured = smtp["configured"]
        key_hint = f"{smtp['username']}@{smtp['host']}" if configured else ""
        key_source = "database" if (row.extra_config or row.encrypted_api_key) else ("env" if configured else "none")
        env_var = "SMTP_HOST / SMTP_USERNAME / SMTP_PASSWORD"
        models = []
    elif row.provider == "tavily":
        tkey, tsrc = get_tavily_key(db)
        configured = bool(tkey)
        key_hint = row.key_hint or (mask_secret(tkey) if tkey else "")
        key_source = tsrc
        env_var = "TAVILY_API_KEY"
        models = []
    else:
        configured = bool(key)
        key_hint = row.key_hint or (mask_secret(key) if key else "")
        env_var = cls.env_var_name if cls else ""
        models = cls.supported_models if cls else []

    # Never report connected if key was removed
    status = row.connection_status
    if not configured and status == ConnectionState.CONNECTED.value:
        status = ConnectionState.NOT_CONFIGURED.value

    return {
        "provider": row.provider,
        "display_name": row.display_name,
        "category": "llm" if is_llm else "integration",
        "env_var_name": env_var,
        "configured": configured,
        "key_source": key_source,
        "key_hint": key_hint if configured else "",
        "selected_model": row.selected_model or DEFAULT_MODELS.get(row.provider, ""),
        "supported_models": models,
        "is_active_default": row.is_active_default,
        "connection_status": status,
        "last_tested_at": row.last_tested_at.isoformat() if row.last_tested_at else None,
        "last_latency_ms": row.last_latency_ms,
        "last_error": row.last_error,
        "last_model_verified": row.last_model_verified,
        "extra_config": row.extra_config if row.provider == "smtp" else None,
    }


@router.get("")
def list_providers(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    ensure_provider_rows(db)
    settings = get_settings()
    rows = db.query(ProviderConfig).all()
    order = {"openai": 0, "gemini": 1, "anthropic": 2, "tavily": 3, "smtp": 4}
    rows.sort(key=lambda r: order.get(r.provider, 99))
    return {
        "providers": [_serialize_provider(db, r) for r in rows],
        "dev_echo_enabled": settings.nexus_enable_dev_echo,
        "supported_catalog": list_supported_providers(include_dev=settings.nexus_enable_dev_echo),
    }


@router.put("/{provider_id}")
def save_provider(
    provider_id: str,
    req: ProviderSaveRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "operator")),
):
    ensure_provider_rows(db)
    row = db.query(ProviderConfig).filter(ProviderConfig.provider == provider_id).first()
    if not row:
        raise HTTPException(status_code=404, detail=f"Unknown provider: {provider_id}")

    if req.api_key is not None:
        cleaned = req.api_key.strip()
        row.encrypted_api_key = encrypt_secret(cleaned) if cleaned else ""
        row.key_hint = mask_secret(cleaned) if cleaned else ""
        # Reset status honestly — saving a key NEVER marks it connected!
        row.connection_status = ConnectionState.NOT_CONFIGURED.value if not cleaned else "untested"
        row.last_error = None
        row.last_model_verified = None

    if req.selected_model is not None and provider_id in PROVIDER_CLASSES:
        row.selected_model = req.selected_model.strip()

    if req.extra_config is not None and provider_id == "smtp":
        row.extra_config = {
            "host": str(req.extra_config.get("host") or "").strip(),
            "port": int(req.extra_config.get("port") or 587),
            "username": str(req.extra_config.get("username") or "").strip(),
            "from_email": str(req.extra_config.get("from_email") or "").strip(),
            "use_tls": bool(req.extra_config.get("use_tls", True)),
        }
        row.connection_status = "untested"

    if req.set_as_default and provider_id in PROVIDER_CLASSES:
        for other in db.query(ProviderConfig).filter(ProviderConfig.provider.in_(list(PROVIDER_CLASSES.keys()))).all():
            other.is_active_default = (other.provider == provider_id)

    db.commit()
    db.refresh(row)
    record_security_audit(
        db, "connection_centre", "configure_provider", "success", "medium",
        user_id=user.id, user_email=user.email, user_role=user.role,
        input_summary={"provider": provider_id, "key_updated": req.api_key is not None, "model": row.selected_model},
    )
    return _serialize_provider(db, row)


@router.post("/{provider_id}/test")
async def test_provider_connection(
    provider_id: str,
    req: ProviderTestRequest = ProviderTestRequest(),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    ensure_provider_rows(db)
    row = db.query(ProviderConfig).filter(ProviderConfig.provider == provider_id).first()
    if not row:
        raise HTTPException(status_code=404, detail=f"Unknown provider: {provider_id}")

    now = datetime.now(timezone.utc)

    # ---- Tavily Web Search real connection test ----
    if provider_id == "tavily":
        key, _ = get_tavily_key(db)
        if not key:
            row.connection_status = ConnectionState.NOT_CONFIGURED.value
            row.last_error = "TAVILY_API_KEY is not configured."
            row.last_tested_at = now
            db.commit()
            return {"ok": False, "state": "not_configured", "error": row.last_error, "provider": _serialize_provider(db, row)}
        t0 = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                r = await client.post("https://api.tavily.com/search", json={"api_key": key, "query": "test", "max_results": 1})
            lat = round((time.perf_counter() - t0) * 1000, 2)
            row.last_tested_at = now
            row.last_latency_ms = lat
            if r.status_code == 200:
                row.connection_status = ConnectionState.CONNECTED.value
                row.last_error = None
                db.commit()
                return {"ok": True, "state": "connected", "latency_ms": lat, "provider": _serialize_provider(db, row)}
            elif r.status_code == 401:
                row.connection_status = ConnectionState.AUTH_FAILED.value
                row.last_error = "Tavily rejected API key (HTTP 401)."
            elif r.status_code == 429:
                row.connection_status = ConnectionState.RATE_LIMITED.value
                row.last_error = "Tavily rate limit exceeded (HTTP 429)."
            else:
                row.connection_status = ConnectionState.UNAVAILABLE.value
                row.last_error = f"Tavily returned HTTP {r.status_code}."
            db.commit()
            return {"ok": False, "state": row.connection_status, "latency_ms": lat, "error": row.last_error, "provider": _serialize_provider(db, row)}
        except Exception as exc:
            row.connection_status = ConnectionState.UNAVAILABLE.value
            row.last_error = str(exc)
            row.last_tested_at = now
            db.commit()
            return {"ok": False, "state": "unavailable", "error": str(exc), "provider": _serialize_provider(db, row)}

    # ---- SMTP Email real connection test ----
    if provider_id == "smtp":
        cfg = get_smtp_config(db)
        if not cfg["configured"]:
            row.connection_status = ConnectionState.NOT_CONFIGURED.value
            row.last_error = "Configure SMTP host, username, password, and from email."
            row.last_tested_at = now
            db.commit()
            return {"ok": False, "state": "not_configured", "error": row.last_error, "provider": _serialize_provider(db, row)}
        t0 = time.perf_counter()
        try:
            with smtplib.SMTP(cfg["host"], cfg["port"], timeout=15) as server:
                if cfg["use_tls"]:
                    server.starttls()
                server.login(cfg["username"], cfg["password"])
            lat = round((time.perf_counter() - t0) * 1000, 2)
            row.connection_status = ConnectionState.CONNECTED.value
            row.last_latency_ms = lat
            row.last_error = None
            row.last_tested_at = now
            db.commit()
            return {"ok": True, "state": "connected", "latency_ms": lat, "provider": _serialize_provider(db, row)}
        except smtplib.SMTPAuthenticationError:
            row.connection_status = ConnectionState.AUTH_FAILED.value
            row.last_error = "SMTP authentication failed. Check username/app password."
        except Exception as exc:
            row.connection_status = ConnectionState.UNAVAILABLE.value
            row.last_error = str(exc)
        row.last_tested_at = now
        db.commit()
        return {"ok": False, "state": row.connection_status, "error": row.last_error, "provider": _serialize_provider(db, row)}

    # ---- Real LLM Provider Connection Test ----
    adapter = build_provider(db, provider_id=provider_id, model_override=req.model, allow_dev_echo=False)
    result = await adapter.test_connection()

    row.connection_status = result.state.value
    row.last_tested_at = now
    row.last_latency_ms = result.latency_ms
    row.last_error = result.error
    row.last_model_verified = result.model if result.ok else None
    db.commit()

    if result.state != ConnectionState.NOT_CONFIGURED:
        log_llm_request(
            db,
            provider=result.provider,
            model=result.model,
            status="success" if result.ok else result.state.value,
            latency_ms=result.latency_ms,
            usage=result.usage,
            error_message=result.error,
            is_test=True,
            is_dev_mode=False,
        )

    record_security_audit(
        db, "connection_centre", "test_connection", "success" if result.ok else "failed", "low",
        user_id=user.id, user_email=user.email, user_role=user.role,
        input_summary={"provider": provider_id, "model": result.model},
        error_message=result.error,
    )

    return {
        "ok": result.ok,
        "state": result.state.value,
        "model": result.model,
        "latency_ms": result.latency_ms,
        "usage": {
            "prompt_tokens": result.usage.prompt_tokens if result.usage else None,
            "completion_tokens": result.usage.completion_tokens if result.usage else None,
            "total_tokens": result.usage.total_tokens if result.usage else None,
        } if result.usage else None,
        "response_preview": result.response_preview,
        "error": result.error,
        "env_var_hint": result.env_var_hint,
        "provider": _serialize_provider(db, row),
    }
