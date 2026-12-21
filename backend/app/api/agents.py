from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.agents.roster import AGENT_REGISTRY
from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import User, WorkflowStep


router = APIRouter(prefix="/api/agents", tags=["agents"])


@router.get("")
def list_agents(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    agents_out = []
    for meta in AGENT_REGISTRY:
        name = meta["name"]
        total = db.query(func.count(WorkflowStep.id)).filter(WorkflowStep.agent_name == name).scalar() or 0
        completed = db.query(func.count(WorkflowStep.id)).filter(WorkflowStep.agent_name == name, WorkflowStep.status == "completed").scalar() or 0
        failed = db.query(func.count(WorkflowStep.id)).filter(WorkflowStep.agent_name == name, WorkflowStep.status == "failed").scalar() or 0
        running = db.query(func.count(WorkflowStep.id)).filter(WorkflowStep.agent_name == name, WorkflowStep.status == "running").scalar() or 0
        avg_dur = (
            db.query(func.avg(WorkflowStep.duration_ms))
            .filter(WorkflowStep.agent_name == name, WorkflowStep.duration_ms.isnot(None))
            .scalar()
        )
        recent = (
            db.query(WorkflowStep)
            .filter(WorkflowStep.agent_name == name)
            .order_by(WorkflowStep.id.desc())
            .limit(8)
            .all()
        )
        agents_out.append({
            **meta,
            "current_status": "active" if running > 0 else "idle",
            "active_tasks": int(running),
            "metrics": {
                "total_steps": int(total),
                "completed_steps": int(completed),
                "failed_steps": int(failed),
                "avg_duration_ms": round(float(avg_dur), 2) if avg_dur is not None else None,
            },
            "recent_history": [
                {
                    "workflow_id": r.workflow_id,
                    "title": r.title,
                    "status": r.status,
                    "tool_name": r.tool_name,
                    "duration_ms": r.duration_ms,
                    "completed_at": r.completed_at.isoformat() if r.completed_at else None,
                }
                for r in recent
            ],
        })
    return {"agents": agents_out}
