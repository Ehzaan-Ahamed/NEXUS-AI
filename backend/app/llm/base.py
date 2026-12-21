from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, AsyncIterator, Dict, List, Optional


class ConnectionState(str, Enum):
    CONNECTED = "connected"
    TESTING = "testing"
    NOT_CONFIGURED = "not_configured"
    AUTH_FAILED = "auth_failed"
    RATE_LIMITED = "rate_limited"
    UNAVAILABLE = "unavailable"


class LLMError(Exception):
    """Structured error raised by real LLM adapters."""

    def __init__(self, message: str, state: ConnectionState = ConnectionState.UNAVAILABLE, status_code: Optional[int] = None):
        super().__init__(message)
        self.message = message
        self.state = state
        self.status_code = status_code


@dataclass
class LLMMessage:
    role: str  # system | user | assistant
    content: str


@dataclass
class TokenUsage:
    prompt_tokens: Optional[int] = None
    completion_tokens: Optional[int] = None
    total_tokens: Optional[int] = None


@dataclass
class LLMResponse:
    content: str
    provider: str
    model: str
    latency_ms: float
    usage: Optional[TokenUsage] = None
    finish_reason: Optional[str] = None
    is_dev_mode: bool = False
    raw_metadata: Dict[str, Any] = field(default_factory=dict)


@dataclass
class LLMStreamChunk:
    delta: str
    done: bool = False
    usage: Optional[TokenUsage] = None
    model: Optional[str] = None


@dataclass
class ConnectionTestResult:
    provider: str
    model: str
    state: ConnectionState
    ok: bool
    latency_ms: Optional[float] = None
    usage: Optional[TokenUsage] = None
    response_preview: Optional[str] = None
    error: Optional[str] = None
    env_var_hint: Optional[str] = None
    is_dev_mode: bool = False


class LLMProvider(ABC):
    """Vendor-independent interface for real LLM providers."""

    provider_id: str
    display_name: str
    env_var_name: str
    supported_models: List[str]
    is_dev_mode: bool = False

    def __init__(self, api_key: str, model: str, timeout_seconds: int = 60, max_retries: int = 2) -> None:
        self.api_key = api_key or ""
        self.model = model
        self.timeout_seconds = timeout_seconds
        self.max_retries = max_retries

    @abstractmethod
    async def generate(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
        json_mode: bool = False,
    ) -> LLMResponse:
        ...

    @abstractmethod
    async def stream(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> AsyncIterator[LLMStreamChunk]:
        ...

    @abstractmethod
    async def test_connection(self) -> ConnectionTestResult:
        ...

    def is_configured(self) -> bool:
        return bool(self.api_key.strip())
