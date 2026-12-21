from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set

from sqlalchemy.orm import Session

from app.core.logging import sanitize_obj
from app.models.entities import TaskEvent, utc_iso


class EventBus:
    """In-process async pub/sub bus driving real-time SSE streams per workflow."""

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue]] = defaultdict(set)
        self._cancel_flags: Set[str] = set()

    def subscribe(self, workflow_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=256)
        self._subscribers[workflow_id].add(q)
        return q

    def unsubscribe(self, workflow_id: str, q: asyncio.Queue) -> None:
        subs = self._subscribers.get(workflow_id)
        if subs:
            subs.discard(q)
            if not subs:
                self._subscribers.pop(workflow_id, None)

    def request_cancel(self, workflow_id: str) -> None:
        self._cancel_flags.add(workflow_id)

    def clear_cancel(self, workflow_id: str) -> None:
        self._cancel_flags.discard(workflow_id)

    def is_cancelled(self, workflow_id: str) -> bool:
        return workflow_id in self._cancel_flags

    async def publish(
        self,
        db: Session,
        workflow_id: str,
        event_type: str,
        message: str,
        agent_name: Optional[str] = None,
        step_key: Optional[str] = None,
        level: str = "info",
        payload: Optional[Dict[str, Any]] = None,
        persist: bool = True,
    ) -> Dict[str, Any]:
        clean_payload = sanitize_obj(payload) if payload else None
        event_id = None
        ts = datetime.now(timezone.utc).isoformat()
        if persist:
            row = TaskEvent(
                workflow_id=workflow_id,
                event_type=event_type,
                agent_name=agent_name,
                step_key=step_key,
                level=level,
                message=message,
                payload=clean_payload,
            )
            db.add(row)
            db.commit()
            db.refresh(row)
            event_id = row.id
            ts = row.created_at.isoformat() if row.created_at else ts

        event = {
            "id": event_id,
            "workflow_id": workflow_id,
            "event_type": event_type,
            "agent_name": agent_name,
            "step_key": step_key,
            "level": level,
            "message": message,
            "payload": clean_payload,
            "timestamp": ts,
        }
        for q in list(self._subscribers.get(workflow_id, [])):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                pass
        return event


event_bus = EventBus()


def serialize_event_row(row: TaskEvent) -> Dict[str, Any]:
    return {
        "id": row.id,
        "workflow_id": row.workflow_id,
        "event_type": row.event_type,
        "agent_name": row.agent_name,
        "step_key": row.step_key,
        "level": row.level,
        "message": row.message,
        "payload": row.payload,
        "timestamp": utc_iso(row.created_at),
    }


def list_workflow_events(db: Session, workflow_id: str, after_id: int = 0) -> List[Dict[str, Any]]:
    rows = (
        db.query(TaskEvent)
        .filter(TaskEvent.workflow_id == workflow_id, TaskEvent.id > after_id)
        .order_by(TaskEvent.id.asc())
        .all()
    )
    return [serialize_event_row(r) for r in rows]
