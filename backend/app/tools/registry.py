from __future__ import annotations

import time
from typing import Any, Dict, List, Optional

from app.core.logging import sanitize_obj
from app.models.entities import ToolAudit
from app.tools.base import BaseTool, ToolContext, ToolResult


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: Dict[str, BaseTool] = {}

    def register(self, tool: BaseTool) -> None:
        self._tools[tool.name] = tool

    def get(self, name: str) -> Optional[BaseTool]:
        return self._tools.get(name)

    def list_tools(self) -> List[Dict[str, Any]]:
        return [t.to_metadata() for t in self._tools.values()]

    def _write_audit(
        self,
        ctx: ToolContext,
        tool_name: str,
        status: str,
        risk_level: str,
        duration_ms: Optional[float],
        inputs: Dict[str, Any],
        output: Optional[Dict[str, Any]] = None,
        error: Optional[str] = None,
        action: str = "execute",
    ) -> None:
        audit = ToolAudit(
            workflow_id=ctx.workflow_id,
            actor_user_id=ctx.user_id,
            actor_email=ctx.user_email,
            actor_role=ctx.user_role,
            agent_name=ctx.agent_name,
            tool_name=tool_name,
            action=action,
            status=status,
            risk_level=risk_level,
            duration_ms=duration_ms,
            input_summary=sanitize_obj(inputs),
            output_summary=sanitize_obj(output) if output else None,
            error_message=error,
        )
        ctx.db.add(audit)
        ctx.db.commit()

    async def execute(self, name: str, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        tool = self._tools.get(name)
        if not tool:
            self._write_audit(ctx, name, "failed", "low", 0.0, inputs, error=f"Unknown tool: {name}")
            return ToolResult(ok=False, error=f"Unknown tool '{name}'.")

        # RBAC check — LLM can NEVER bypass permissions
        if ctx.user_role not in tool.allowed_roles:
            err = f"Permission denied: role '{ctx.user_role}' cannot execute tool '{name}'."
            self._write_audit(ctx, name, "denied", tool.risk_level, 0.0, inputs, error=err)
            return ToolResult(ok=False, error=err)

        validation_err = tool.validate_inputs(inputs)
        if validation_err:
            self._write_audit(ctx, name, "failed", tool.risk_level, 0.0, inputs, error=validation_err)
            return ToolResult(ok=False, error=validation_err)

        # Human approval gate for sensitive actions
        if tool.requires_approval and not ctx.approved:
            self._write_audit(ctx, name, "pending_approval", tool.risk_level, 0.0, inputs, action="request_approval")
            return ToolResult(
                ok=False,
                requires_approval=True,
                summary=f"Tool '{name}' requires human approval before execution.",
                approval_payload={"tool_name": name, "inputs": sanitize_obj(inputs), "risk_level": tool.risk_level},
            )

        t0 = time.perf_counter()
        try:
            result = await tool.execute(inputs, ctx)
            duration_ms = round((time.perf_counter() - t0) * 1000, 2)
            self._write_audit(
                ctx,
                name,
                "success" if result.ok else "failed",
                tool.risk_level,
                duration_ms,
                inputs,
                output={"summary": result.summary, "keys": list(result.data.keys())},
                error=result.error,
            )
            return result
        except Exception as exc:
            duration_ms = round((time.perf_counter() - t0) * 1000, 2)
            err = f"{type(exc).__name__}: {exc}"
            self._write_audit(ctx, name, "failed", tool.risk_level, duration_ms, inputs, error=err)
            return ToolResult(ok=False, error=err)


_registry: Optional[ToolRegistry] = None


def get_tool_registry() -> ToolRegistry:
    global _registry
    if _registry is None:
        from app.tools.data_tools import DataCleanTool, DataStatsTool, SqlReadOnlyQueryTool
        from app.tools.developer_tools import CodeAnalysisTool, LogAnalysisTool, RestrictedPythonTool
        from app.tools.document_tools import DocumentReadTool, DocumentSummarizeTool, ReportGeneratorTool
        from app.tools.productivity_tools import CalendarEventExportTool, EmailDraftTool, EmailSendTool, TaskCreateTool
        from app.tools.research_tools import WebSearchTool

        reg = ToolRegistry()
        for tool in [
            DocumentReadTool(),
            DocumentSummarizeTool(),
            ReportGeneratorTool(),
            DataStatsTool(),
            DataCleanTool(),
            SqlReadOnlyQueryTool(),
            WebSearchTool(),
            TaskCreateTool(),
            EmailDraftTool(),
            EmailSendTool(),
            CalendarEventExportTool(),
            CodeAnalysisTool(),
            RestrictedPythonTool(),
            LogAnalysisTool(),
        ]:
            reg.register(tool)
        _registry = reg
    return _registry
