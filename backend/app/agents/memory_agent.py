from __future__ import annotations

import uuid
from typing import Dict, List, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.entities import MemoryEntry


def retrieve_relevant_memory(
    db: Session,
    query: str,
    limit: int = 5,
) -> List[Dict]:
    """Retrieve approved preferences plus matching past task memories."""
    prefs = (
        db.query(MemoryEntry)
        .filter(MemoryEntry.memory_type == "preference", MemoryEntry.user_approved.is_(True))
        .order_by(MemoryEntry.created_at.desc())
        .limit(5)
        .all()
    )
    tokens = [t.strip().lower() for t in (query or "").split() if len(t.strip()) >= 4][:6]
    matches: List[MemoryEntry] = []
    if tokens:
        filters = [MemoryEntry.title.ilike(f"%{t}%") | MemoryEntry.content.ilike(f"%{t}%") for t in tokens]
        matches = (
            db.query(MemoryEntry)
            .filter(MemoryEntry.memory_type.in_(["task", "conversation"]), or_(*filters))
            .order_by(MemoryEntry.created_at.desc())
            .limit(limit)
            .all()
        )
    else:
        matches = (
            db.query(MemoryEntry)
            .filter(MemoryEntry.memory_type == "task")
            .order_by(MemoryEntry.created_at.desc())
            .limit(3)
            .all()
        )

    seen = set()
    results = []
    for entry in list(prefs) + list(matches):
        if entry.id in seen:
            continue
        seen.add(entry.id)
        results.append({
            "id": entry.id,
            "memory_type": entry.memory_type,
            "title": entry.title,
            "content": entry.content[:500],
            "user_approved": entry.user_approved,
        })
    return results


def store_task_memory(
    db: Session,
    workflow_id: str,
    title: str,
    summary: str,
    user_id: Optional[int] = None,
    tags: Optional[List[str]] = None,
) -> MemoryEntry:
    entry = MemoryEntry(
        id=f"mem_{uuid.uuid4().hex[:10]}",
        memory_type="task",
        title=title[:255],
        content=summary[:4000],
        tags=tags or ["workflow"],
        workflow_id=workflow_id,
        user_approved=False,
        created_by_id=user_id,
    )
    db.add(entry)
    db.commit()
    return entry
