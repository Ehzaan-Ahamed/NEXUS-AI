from __future__ import annotations

import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import Report, ResearchSource, TaskItem, User
from app.schemas.api import TaskCreateRequest, TaskUpdateRequest


router = APIRouter(prefix="/api/tasks", tags=["tasks"])


@router.get("")
def list_tasks(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(TaskItem).order_by(TaskItem.created_at.desc()).all()
    return {
        "tasks": [
            {
                "id": t.id,
                "title": t.title,
                "description": t.description,
                "priority": t.priority,
                "status": t.status,
                "due_date": t.due_date,
                "workflow_id": t.workflow_id,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in rows
        ]
    }


@router.post("", status_code=201)
def create_task(req: TaskCreateRequest, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    item = TaskItem(
        id=f"tsk_{uuid.uuid4().hex[:10]}",
        title=req.title.strip(),
        description=req.description.strip(),
        priority=req.priority,
        due_date=req.due_date,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return {"id": item.id, "title": item.title, "status": item.status, "priority": item.priority}


@router.patch("/{task_id}")
def update_task(task_id: str, req: TaskUpdateRequest, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    item = db.query(TaskItem).filter(TaskItem.id == task_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Task not found.")
    if req.status:
        item.status = req.status
    if req.priority:
        item.priority = req.priority
    db.commit()
    return {"id": item.id, "status": item.status, "priority": item.priority}


@router.get("/reports")
def list_reports(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(Report).order_by(Report.created_at.desc()).all()
    return {
        "reports": [
            {
                "id": r.id,
                "workflow_id": r.workflow_id,
                "title": r.title,
                "format": r.format,
                "download_url": f"/api/tasks/reports/{r.id}/download",
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
    }


@router.get("/reports/{report_id}/download")
def download_report(report_id: str, db: Session = Depends(get_db)):
    r = db.query(Report).filter(Report.id == report_id).first()
    if not r:
        raise HTTPException(status_code=404, detail="Report not found.")
    path = Path(r.file_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Report file missing on disk.")
    return FileResponse(str(path), filename=path.name)


@router.get("/research-sources")
def list_research_sources(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(ResearchSource).order_by(ResearchSource.id.desc()).limit(50).all()
    return {
        "sources": [
            {
                "id": s.id,
                "workflow_id": s.workflow_id,
                "query": s.query,
                "title": s.title,
                "url": s.url,
                "snippet": s.snippet,
                "verified_provider": s.verified_provider,
                "created_at": s.created_at.isoformat() if s.created_at else None,
            }
            for s in rows
        ]
    }
