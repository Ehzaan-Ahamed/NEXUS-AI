from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user, require_roles
from app.models.entities import MemoryEntry, User
from app.schemas.api import MemoryCreateRequest


router = APIRouter(prefix="/api/memory", tags=["memory"])


def _serialize(m: MemoryEntry) -> dict:
    return {
        "id": m.id,
        "memory_type": m.memory_type,
        "title": m.title,
        "content": m.content,
        "tags": m.tags or [],
        "workflow_id": m.workflow_id,
        "user_approved": m.user_approved,
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


@router.get("")
def list_memory(
    q: str = Query(default=""),
    memory_type: str = Query(default="all"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = db.query(MemoryEntry)
    if memory_type != "all":
        query = query.filter(MemoryEntry.memory_type == memory_type)
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(or_(MemoryEntry.title.ilike(like), MemoryEntry.content.ilike(like)))
    rows = query.order_by(MemoryEntry.created_at.desc()).limit(100).all()
    return {"entries": [_serialize(r) for r in rows]}


@router.post("", status_code=201)
def create_memory(
    req: MemoryCreateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    entry = MemoryEntry(
        id=f"mem_{uuid.uuid4().hex[:10]}",
        memory_type=req.memory_type,
        title=req.title.strip(),
        content=req.content.strip(),
        tags=req.tags,
        user_approved=req.user_approved,
        created_by_id=user.id,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return _serialize(entry)


@router.post("/{memory_id}/approve")
def toggle_memory_approval(
    memory_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    entry = db.query(MemoryEntry).filter(MemoryEntry.id == memory_id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Memory entry not found.")
    entry.user_approved = not entry.user_approved
    db.commit()
    return _serialize(entry)


@router.delete("/{memory_id}")
def delete_memory(
    memory_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "operator")),
):
    entry = db.query(MemoryEntry).filter(MemoryEntry.id == memory_id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Memory entry not found.")
    db.delete(entry)
    db.commit()
    return {"ok": True, "deleted_id": memory_id}
