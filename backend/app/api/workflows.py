from __future__ import annotations

import asyncio
import json
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.agents.orchestrator import execute_workflow_background
from app.core.config import get_settings
from app.core.database import get_db, get_session_factory
from app.core.security import decode_access_token, get_current_user
from app.models.entities import ApprovalRequest, User, Workflow, WorkflowStep, utc_iso
from app.schemas.api import WorkflowCreateRequest
from app.services.event_bus import event_bus, list_workflow_events


router = APIRouter(prefix="/api/workflows", tags=["workflows"])


def _serialize_step(s: WorkflowStep) -> dict:
    return {
        "id": s.id,
        "step_key": s.step_key,
        "order_index": s.order_index,
        "agent_name": s.agent_name,
        "title": s.title,
        "description": s.description,
        "tool_name": s.tool_name,
        "depends_on": s.depends_on or [],
        "parallel_group": s.parallel_group,
        "requires_approval": s.requires_approval,
        "status": s.status,
        "input_data": s.input_data,
        "output_data": s.output_data,
        "error_message": s.error_message,
        "duration_ms": s.duration_ms,
        "started_at": utc_iso(s.started_at),
        "completed_at": utc_iso(s.completed_at),
    }


def _serialize_workflow(w: Workflow, include_steps: bool = False) -> dict:
    data = {
        "id": w.id,
        "title": w.title,
        "instruction": w.instruction,
        "status": w.status,
        "provider": w.provider,
        "model": w.model,
        "is_dev_mode": w.is_dev_mode,
        "attached_document_ids": w.attached_document_ids or [],
        "plan_json": w.plan_json,
        "final_output": w.final_output,
        "error_message": w.error_message,
        "total_prompt_tokens": w.total_prompt_tokens,
        "total_completion_tokens": w.total_completion_tokens,
        "total_tokens": w.total_tokens,
        "provider_latency_ms": w.provider_latency_ms,
        "duration_ms": w.duration_ms,
        "retry_count": w.retry_count,
        "created_at": utc_iso(w.created_at),
        "started_at": utc_iso(w.started_at),
        "completed_at": utc_iso(w.completed_at),
    }
    if include_steps:
        data["steps"] = [_serialize_step(s) for s in sorted(w.steps, key=lambda x: x.order_index)]
    return data


@router.get("")
def list_workflows(
    limit: int = Query(default=40, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    rows = db.query(Workflow).order_by(Workflow.created_at.desc()).limit(limit).all()
    return {"workflows": [_serialize_workflow(r, include_steps=False) for r in rows]}


@router.post("", status_code=201)
async def create_and_run_workflow(
    req: WorkflowCreateRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    settings = get_settings()
    if req.use_dev_echo and not settings.nexus_enable_dev_echo:
        raise HTTPException(
            status_code=403,
            detail="Development Echo mode is disabled on the server. Set NEXUS_ENABLE_DEV_ECHO=true in .env only for pipeline testing.",
        )

    wf_id = f"wf_{uuid.uuid4().hex[:12]}"
    title = (req.title or req.instruction.strip().splitlines()[0])[:120]
    provider_id = "dev_echo" if req.use_dev_echo else req.provider

    wf = Workflow(
        id=wf_id,
        title=title,
        instruction=req.instruction.strip(),
        status="queued",
        provider=provider_id,
        model=req.model,
        is_dev_mode=bool(req.use_dev_echo),
        created_by_id=user.id,
        attached_document_ids=req.attached_document_ids or [],
    )
    db.add(wf)
    db.commit()
    db.refresh(wf)

    background_tasks.add_task(
        execute_workflow_background,
        wf_id,
        user.id,
        user.email,
        user.role,
        False,
    )
    return _serialize_workflow(wf, include_steps=True)


@router.get("/{workflow_id}")
def get_workflow(
    workflow_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    wf = db.query(Workflow).filter(Workflow.id == workflow_id).first()
    if not wf:
        raise HTTPException(status_code=404, detail="Workflow not found.")
    data = _serialize_workflow(wf, include_steps=True)
    data["events"] = list_workflow_events(db, workflow_id)
    approvals = db.query(ApprovalRequest).filter(ApprovalRequest.workflow_id == workflow_id).all()
    data["approvals"] = [
        {
            "id": a.id,
            "step_key": a.step_key,
            "title": a.title,
            "status": a.status,
            "risk_level": a.risk_level,
            "action_type": a.action_type,
        }
        for a in approvals
    ]
    return data


@router.post("/{workflow_id}/cancel")
async def cancel_workflow(
    workflow_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    wf = db.query(Workflow).filter(Workflow.id == workflow_id).first()
    if not wf:
        raise HTTPException(status_code=404, detail="Workflow not found.")
    event_bus.request_cancel(workflow_id)
    if wf.status in ("queued", "awaiting_approval"):
        wf.status = "cancelled"
        db.commit()
        await event_bus.publish(db, workflow_id, "workflow_cancelled", "Workflow cancelled by user.", agent_name="orchestrator", level="warning")
    return {"ok": True, "workflow_id": workflow_id, "status": wf.status}


@router.post("/{workflow_id}/retry")
async def retry_workflow(
    workflow_id: str,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    wf = db.query(Workflow).filter(Workflow.id == workflow_id).first()
    if not wf:
        raise HTTPException(status_code=404, detail="Workflow not found.")
    wf.retry_count += 1
    wf.status = "queued"
    wf.error_message = None
    wf.final_output = None
    db.commit()
    background_tasks.add_task(execute_workflow_background, wf.id, user.id, user.email, user.role, False)
    return _serialize_workflow(wf, include_steps=True)


@router.get("/{workflow_id}/stream")
async def stream_workflow_events(
    workflow_id: str,
    token: str = Query(..., description="JWT token (EventSource cannot send Authorization header)"),
):
    decode_access_token(token)
    SessionLocal = get_session_factory()

    async def event_generator():
        q = event_bus.subscribe(workflow_id)
        try:
            # Replay persisted history first
            with SessionLocal() as db:
                wf = db.query(Workflow).filter(Workflow.id == workflow_id).first()
                if not wf:
                    yield f"event: error\ndata: {json.dumps({'error': 'Workflow not found'})}\n\n"
                    return
                past = list_workflow_events(db, workflow_id)
                last_seen = 0
                for evt in past:
                    last_seen = max(last_seen, evt["id"] or 0)
                    yield f"data: {json.dumps(evt)}\n\n"
                if wf.status in ("completed", "failed", "cancelled", "awaiting_approval"):
                    yield f"event: stream_end\ndata: {json.dumps({'status': wf.status})}\n\n"
                    return

            # Stream live events from EventBus
            while True:
                try:
                    evt = await asyncio.wait_for(q.get(), timeout=15.0)
                    if evt.get("id") and evt["id"] <= last_seen:
                        continue
                    if evt.get("id"):
                        last_seen = evt["id"]
                    yield f"data: {json.dumps(evt)}\n\n"
                    if evt.get("event_type") in ("workflow_completed", "workflow_failed", "workflow_cancelled", "approval_required"):
                        yield f"event: stream_end\ndata: {json.dumps({'status': evt.get('event_type')})}\n\n"
                        return
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
        finally:
            event_bus.unsubscribe(workflow_id, q)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
