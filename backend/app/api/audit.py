from __future__ import annotations

import csv
import io

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import ToolAudit, User, utc_iso


router = APIRouter(prefix="/api/audit", tags=["audit"])


def _serialize(r: ToolAudit) -> dict:
    return {
        "id": r.id,
        "workflow_id": r.workflow_id,
        "actor_email": r.actor_email,
        "actor_role": r.actor_role,
        "agent_name": r.agent_name,
        "tool_name": r.tool_name,
        "action": r.action,
        "status": r.status,
        "risk_level": r.risk_level,
        "duration_ms": r.duration_ms,
        "input_summary": r.input_summary,
        "output_summary": r.output_summary,
        "error_message": r.error_message,
        "created_at": utc_iso(r.created_at),
    }


@router.get("")
def list_audits(
    q: str = Query(default=""),
    status: str = Query(default="all"),
    risk: str = Query(default="all"),
    limit: int = Query(default=150, ge=1, le=500),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = db.query(ToolAudit)
    if status != "all":
        query = query.filter(ToolAudit.status == status)
    if risk != "all":
        query = query.filter(ToolAudit.risk_level == risk)
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            or_(
                ToolAudit.tool_name.ilike(like),
                ToolAudit.action.ilike(like),
                ToolAudit.actor_email.ilike(like),
                ToolAudit.agent_name.ilike(like),
            )
        )
    rows = query.order_by(ToolAudit.id.desc()).limit(limit).all()
    return {"records": [_serialize(r) for r in rows]}


@router.get("/export/csv")
def export_audits_csv(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(ToolAudit).order_by(ToolAudit.id.desc()).limit(1000).all()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["id", "timestamp", "actor_email", "actor_role", "agent_name", "tool_name", "action", "status", "risk_level", "duration_ms", "error"])
    for r in rows:
        writer.writerow([
            r.id, r.created_at.isoformat() if r.created_at else "", r.actor_email or "", r.actor_role or "",
            r.agent_name or "", r.tool_name, r.action, r.status, r.risk_level, r.duration_ms or "", r.error_message or "",
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=nexus_audit_log.csv"},
    )
