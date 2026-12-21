from __future__ import annotations

from typing import Any, Dict, Optional

from sqlalchemy.orm import Session

from app.core.logging import sanitize_obj
from app.models.entities import LLMRequestLog, ToolAudit
from app.llm.base import TokenUsage


def log_llm_request(
    db: Session,
    provider: str,
    model: str,
    status: str,
    latency_ms: Optional[float] = None,
    usage: Optional[TokenUsage] = None,
    error_message: Optional[str] = None,
    workflow_id: Optional[str] = None,
    agent_name: Optional[str] = None,
    is_test: bool = False,
    is_dev_mode: bool = False,
) -> None:
    row = LLMRequestLog(
        workflow_id=workflow_id,
        agent_name=agent_name,
        provider=provider,
        model=model,
        is_test=is_test,
        is_dev_mode=is_dev_mode,
        status=status,
        latency_ms=latency_ms,
        prompt_tokens=usage.prompt_tokens if usage else None,
        completion_tokens=usage.completion_tokens if usage else None,
        total_tokens=usage.total_tokens if usage else None,
        error_message=error_message,
    )
    db.add(row)
    db.commit()


def record_security_audit(
    db: Session,
    tool_name: str,
    action: str,
    status: str,
    risk_level: str = "low",
    user_id: Optional[int] = None,
    user_email: Optional[str] = None,
    user_role: Optional[str] = None,
    workflow_id: Optional[str] = None,
    agent_name: Optional[str] = None,
    input_summary: Optional[Dict[str, Any]] = None,
    output_summary: Optional[Dict[str, Any]] = None,
    error_message: Optional[str] = None,
) -> None:
    db.add(
        ToolAudit(
            workflow_id=workflow_id,
            actor_user_id=user_id,
            actor_email=user_email,
            actor_role=user_role,
            agent_name=agent_name,
            tool_name=tool_name,
            action=action,
            status=status,
            risk_level=risk_level,
            input_summary=sanitize_obj(input_summary) if input_summary else None,
            output_summary=sanitize_obj(output_summary) if output_summary else None,
            error_message=error_message,
        )
    )
    db.commit()
