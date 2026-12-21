from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session


@dataclass
class ToolContext:
    db: Session
    user_id: Optional[int] = None
    user_email: Optional[str] = None
    user_role: str = "admin"
    workflow_id: Optional[str] = None
    agent_name: str = "executor"
    approved: bool = False


@dataclass
class ToolResult:
    ok: bool
    data: Dict[str, Any] = field(default_factory=dict)
    summary: str = ""
    error: Optional[str] = None
    requires_approval: bool = False
    approval_payload: Optional[Dict[str, Any]] = None


class BaseTool(ABC):
    name: str
    category: str  # document | data | research | productivity | developer
    description: str
    input_schema: Dict[str, Any]
    output_schema: Dict[str, Any]
    allowed_roles: List[str] = ["admin", "operator", "viewer"]
    risk_level: str = "low"  # low | medium | high | critical
    requires_approval: bool = False

    def validate_inputs(self, inputs: Dict[str, Any]) -> Optional[str]:
        required = self.input_schema.get("required", [])
        for field_name in required:
            if field_name not in inputs or inputs[field_name] is None or inputs[field_name] == "":
                return f"Missing required input field: '{field_name}'."
        return None

    @abstractmethod
    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        ...

    def to_metadata(self) -> Dict[str, Any]:
        return {
            "name": self.name,
            "category": self.category,
            "description": self.description,
            "input_schema": self.input_schema,
            "output_schema": self.output_schema,
            "allowed_roles": self.allowed_roles,
            "risk_level": self.risk_level,
            "requires_approval": self.requires_approval,
        }
