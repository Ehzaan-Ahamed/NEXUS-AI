from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class RegisterRequest(BaseModel):
    email: str = Field(min_length=4, max_length=255)
    full_name: str = Field(min_length=2, max_length=255)
    password: str = Field(min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: str
    password: str


class ProviderSaveRequest(BaseModel):
    api_key: Optional[str] = None
    selected_model: Optional[str] = None
    set_as_default: Optional[bool] = None
    extra_config: Optional[Dict[str, Any]] = None


class ProviderTestRequest(BaseModel):
    model: Optional[str] = None


class WorkflowCreateRequest(BaseModel):
    title: Optional[str] = None
    instruction: str = Field(min_length=3, max_length=10000)
    provider: Optional[str] = None
    model: Optional[str] = None
    attached_document_ids: List[str] = Field(default_factory=list)
    use_dev_echo: bool = False


class ApprovalDecisionRequest(BaseModel):
    decision: str = Field(pattern="^(approved|rejected)$")
    note: Optional[str] = None


class DocumentQueryRequest(BaseModel):
    question: str = Field(min_length=2, max_length=4000)
    document_ids: List[str] = Field(default_factory=list)
    provider: Optional[str] = None
    model: Optional[str] = None
    use_dev_echo: bool = False
    top_k: int = Field(default=5, ge=1, le=12)


class MemoryCreateRequest(BaseModel):
    memory_type: str = Field(default="preference", pattern="^(preference|task|conversation)$")
    title: str = Field(min_length=2, max_length=255)
    content: str = Field(min_length=2, max_length=8000)
    tags: List[str] = Field(default_factory=list)
    user_approved: bool = True


class SqlQueryRequest(BaseModel):
    document_id: str
    query: str = Field(min_length=6, max_length=4000)


class DataCleanRequest(BaseModel):
    document_id: str
    drop_duplicates: bool = True
    fill_numeric_median: bool = True


class TaskCreateRequest(BaseModel):
    title: str = Field(min_length=2, max_length=255)
    description: str = ""
    priority: str = Field(default="medium", pattern="^(low|medium|high|critical)$")
    due_date: Optional[str] = None


class TaskUpdateRequest(BaseModel):
    status: Optional[str] = Field(default=None, pattern="^(open|in_progress|done)$")
    priority: Optional[str] = Field(default=None, pattern="^(low|medium|high|critical)$")


class ToolExecuteRequest(BaseModel):
    tool_name: str
    inputs: Dict[str, Any] = Field(default_factory=dict)
