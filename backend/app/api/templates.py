from __future__ import annotations

import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import User, WorkflowTemplate, utc_iso


router = APIRouter(prefix="/api/templates", tags=["templates"])

BUILTIN_TEMPLATES = [
    {
        "id": "tpl_sales_email",
        "name": "Sales Performance Report & Email",
        "category": "analytics",
        "description": "Analyzes uploaded CSV/XLSX using Data Agent (Pandas), generates a PDF executive report, and drafts an approval-gated email.",
        "instruction_template": "Analyze the attached sales dataset, identify the top 5 best-performing products, detect anomalies, generate a PDF business report, and draft an executive summary email.",
        "default_agents": ["planner", "data_agent", "executor", "verifier"],
        "requires_document": True,
        "requires_approval": True,
    },
    {
        "id": "tpl_doc_risk_audit",
        "name": "Document Risk & Executive Summary",
        "category": "documents",
        "description": "Extracts key findings, risks, budgets, and page citations from attached PDF/DOCX documents.",
        "instruction_template": "Summarize all attached documents with page citations, highlight operational and financial risks, and produce a Markdown executive brief.",
        "default_agents": ["planner", "document_agent", "executor", "verifier"],
        "requires_document": True,
        "requires_approval": False,
    },
    {
        "id": "tpl_web_research",
        "name": "Market Research Brief",
        "category": "research",
        "description": "Executes live Tavily web research (when configured) and synthesizes verified sources with URLs.",
        "instruction_template": "Research current enterprise trends for AI agent governance and compliance, list verified source URLs, and prepare a structured executive brief.",
        "default_agents": ["planner", "researcher", "verifier"],
        "requires_document": False,
        "requires_approval": False,
    },
    {
        "id": "tpl_data_quality",
        "name": "Data Quality & Anomaly Audit",
        "category": "analytics",
        "description": "Profiles duplicates, missing values, IQR anomalies, and prepares remediation recommendations.",
        "instruction_template": "Audit the attached dataset for missing values, duplicate rows, and statistical anomalies. Generate a detailed data quality report and create remediation tasks.",
        "default_agents": ["planner", "data_agent", "executor", "verifier"],
        "requires_document": True,
        "requires_approval": False,
    },
]


def _ensure_builtin_templates(db: Session) -> None:
    existing = {t.id for t in db.query(WorkflowTemplate.id).all()}
    changed = False
    for tpl in BUILTIN_TEMPLATES:
        if tpl["id"] not in existing:
            db.add(WorkflowTemplate(**tpl, is_builtin=True))
            changed = True
    if changed:
        db.commit()


class TemplateCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    category: str = Field(default="business")
    description: str = ""
    instruction_template: str = Field(min_length=5, max_length=5000)
    requires_document: bool = False
    requires_approval: bool = False


@router.get("")
def list_templates(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _ensure_builtin_templates(db)
    rows = db.query(WorkflowTemplate).order_by(WorkflowTemplate.is_builtin.desc(), WorkflowTemplate.created_at.desc()).all()
    return {
        "templates": [
            {
                "id": t.id,
                "name": t.name,
                "category": t.category,
                "description": t.description,
                "instruction_template": t.instruction_template,
                "default_agents": t.default_agents or [],
                "requires_document": t.requires_document,
                "requires_approval": t.requires_approval,
                "is_builtin": t.is_builtin,
                "created_at": utc_iso(t.created_at),
            }
            for t in rows
        ]
    }


@router.post("", status_code=201)
def create_template(req: TemplateCreateRequest, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    tpl = WorkflowTemplate(
        id=f"tpl_{uuid.uuid4().hex[:10]}",
        name=req.name.strip(),
        category=req.category,
        description=req.description.strip(),
        instruction_template=req.instruction_template.strip(),
        default_agents=["planner", "executor", "verifier"],
        requires_document=req.requires_document,
        requires_approval=req.requires_approval,
        is_builtin=False,
        created_by_id=user.id,
    )
    db.add(tpl)
    db.commit()
    return {"id": tpl.id, "name": tpl.name, "is_builtin": False}


@router.delete("/{template_id}")
def delete_template(template_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    tpl = db.query(WorkflowTemplate).filter(WorkflowTemplate.id == template_id).first()
    if not tpl:
        raise HTTPException(status_code=404, detail="Template not found.")
    if tpl.is_builtin:
        raise HTTPException(status_code=400, detail="Built-in templates cannot be deleted.")
    db.delete(tpl)
    db.commit()
    return {"ok": True}
