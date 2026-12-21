from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import User
from app.schemas.api import ToolExecuteRequest
from app.tools.base import ToolContext
from app.tools.registry import get_tool_registry


router = APIRouter(prefix="/api/tools", tags=["tools"])


@router.get("")
def list_tools(user: User = Depends(get_current_user)):
    return {"tools": get_tool_registry().list_tools()}


@router.post("/execute")
async def execute_tool_direct(
    req: ToolExecuteRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    ctx = ToolContext(
        db=db,
        user_id=user.id,
        user_email=user.email,
        user_role=user.role,
        agent_name="manual_operator",
        approved=False,
    )
    res = await get_tool_registry().execute(req.tool_name, req.inputs, ctx)
    if res.requires_approval:
        raise HTTPException(status_code=403, detail=res.summary)
    return {"ok": res.ok, "summary": res.summary, "data": res.data, "error": res.error}
