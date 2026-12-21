from __future__ import annotations

from typing import Any, Dict, List, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.entities import EmailRecord, LLMRequestLog, ToolAudit, Workflow, WorkflowStep, utc_iso


def compute_monitoring_metrics(db: Session) -> Dict[str, Any]:
    """Compute strictly honest telemetry from persisted database records.

    Unavailable metrics (e.g., token counts when provider did not return usage)
    are explicitly returned as None — never fabricated.
    """
    total_workflows = db.query(func.count(Workflow.id)).scalar() or 0
    succeeded = db.query(func.count(Workflow.id)).filter(Workflow.status == "completed").scalar() or 0
    failed = db.query(func.count(Workflow.id)).filter(Workflow.status == "failed").scalar() or 0
    cancelled = db.query(func.count(Workflow.id)).filter(Workflow.status == "cancelled").scalar() or 0
    awaiting = db.query(func.count(Workflow.id)).filter(Workflow.status == "awaiting_approval").scalar() or 0
    active = db.query(func.count(Workflow.id)).filter(Workflow.status.in_(["queued", "planning", "running"])).scalar() or 0

    avg_dur = (
        db.query(func.avg(Workflow.duration_ms))
        .filter(Workflow.duration_ms.isnot(None))
        .scalar()
    )

    # Real LLM request metrics (excluding dev echo for production honesty, reported separately)
    real_llm_q = db.query(LLMRequestLog).filter(LLMRequestLog.is_dev_mode.is_(False))
    total_llm_calls = real_llm_q.count()
    avg_provider_latency = (
        db.query(func.avg(LLMRequestLog.latency_ms))
        .filter(LLMRequestLog.is_dev_mode.is_(False), LLMRequestLog.latency_ms.isnot(None), LLMRequestLog.status == "success")
        .scalar()
    )

    token_rows = (
        db.query(
            func.sum(LLMRequestLog.prompt_tokens),
            func.sum(LLMRequestLog.completion_tokens),
            func.sum(LLMRequestLog.total_tokens),
            func.count(LLMRequestLog.total_tokens),
        )
        .filter(LLMRequestLog.is_dev_mode.is_(False), LLMRequestLog.total_tokens.isnot(None))
        .first()
    )
    has_tokens = bool(token_rows and (token_rows[3] or 0) > 0)

    # Per-provider breakdown
    provider_stats: List[Dict[str, Any]] = []
    prov_rows = (
        db.query(
            LLMRequestLog.provider,
            func.count(LLMRequestLog.id),
            func.avg(LLMRequestLog.latency_ms),
            func.sum(LLMRequestLog.total_tokens),
        )
        .filter(LLMRequestLog.is_dev_mode.is_(False))
        .group_by(LLMRequestLog.provider)
        .all()
    )
    for prov, cnt, lat, toks in prov_rows:
        ok_cnt = (
            db.query(func.count(LLMRequestLog.id))
            .filter(LLMRequestLog.provider == prov, LLMRequestLog.is_dev_mode.is_(False), LLMRequestLog.status == "success")
            .scalar() or 0
        )
        provider_stats.append({
            "provider": prov,
            "requests": int(cnt),
            "success_count": int(ok_cnt),
            "avg_latency_ms": round(float(lat), 2) if lat is not None else None,
            "total_tokens": int(toks) if toks is not None else None,
        })

    # Tool success rate
    total_tools = db.query(func.count(ToolAudit.id)).filter(ToolAudit.status.in_(["success", "failed"])).scalar() or 0
    ok_tools = db.query(func.count(ToolAudit.id)).filter(ToolAudit.status == "success").scalar() or 0
    tool_success_rate: Optional[float] = round((ok_tools / total_tools) * 100, 1) if total_tools > 0 else None

    # Per-agent measured stats
    agent_stats: List[Dict[str, Any]] = []
    ag_rows = (
        db.query(
            WorkflowStep.agent_name,
            func.count(WorkflowStep.id),
            func.avg(WorkflowStep.duration_ms),
        )
        .group_by(WorkflowStep.agent_name)
        .all()
    )
    for ag, cnt, lat in ag_rows:
        ag_ok = (
            db.query(func.count(WorkflowStep.id))
            .filter(WorkflowStep.agent_name == ag, WorkflowStep.status == "completed")
            .scalar() or 0
        )
        ag_fail = (
            db.query(func.count(WorkflowStep.id))
            .filter(WorkflowStep.agent_name == ag, WorkflowStep.status == "failed")
            .scalar() or 0
        )
        agent_stats.append({
            "agent_name": ag,
            "total_steps": int(cnt),
            "completed_steps": int(ag_ok),
            "failed_steps": int(ag_fail),
            "avg_duration_ms": round(float(lat), 2) if lat is not None else None,
        })

    # Recent workflow execution history for charts
    recent = db.query(Workflow).order_by(Workflow.created_at.desc()).limit(20).all()
    history = [
        {
            "id": w.id,
            "title": w.title,
            "status": w.status,
            "provider": w.provider,
            "model": w.model,
            "is_dev_mode": w.is_dev_mode,
            "duration_ms": round(w.duration_ms, 2) if w.duration_ms is not None else None,
            "provider_latency_ms": round(w.provider_latency_ms, 2) if w.provider_latency_ms is not None else None,
            "total_tokens": w.total_tokens,
            "created_at": w.created_at.isoformat() if w.created_at else None,
        }
        for w in reversed(recent)
    ]

    email_stats = {
        "draft": db.query(func.count(EmailRecord.id)).filter(EmailRecord.status == "draft").scalar() or 0,
        "pending_approval": db.query(func.count(EmailRecord.id)).filter(EmailRecord.status == "pending_approval").scalar() or 0,
        "sent": db.query(func.count(EmailRecord.id)).filter(EmailRecord.status == "sent").scalar() or 0,
        "failed": db.query(func.count(EmailRecord.id)).filter(EmailRecord.status == "failed").scalar() or 0,
    }

    return {
        "total_executions": int(total_workflows),
        "successful_executions": int(succeeded),
        "failed_executions": int(failed),
        "cancelled_executions": int(cancelled),
        "awaiting_approval": int(awaiting),
        "active_executions": int(active),
        "avg_execution_duration_ms": round(float(avg_dur), 2) if avg_dur is not None else None,
        "total_real_llm_requests": int(total_llm_calls),
        "avg_provider_latency_ms": round(float(avg_provider_latency), 2) if avg_provider_latency is not None else None,
        "prompt_tokens_total": int(token_rows[0]) if has_tokens and token_rows[0] is not None else None,
        "completion_tokens_total": int(token_rows[1]) if has_tokens and token_rows[1] is not None else None,
        "total_tokens_reported": int(token_rows[2]) if has_tokens and token_rows[2] is not None else None,
        "tool_invocations": int(total_tools),
        "tool_success_rate_pct": tool_success_rate,
        "email_stats": email_stats,
        "provider_breakdown": provider_stats,
        "agent_breakdown": agent_stats,
        "recent_history": history,
    }
