from __future__ import annotations

import time
from typing import AsyncIterator, List, Optional

from app.llm.base import (
    ConnectionState,
    ConnectionTestResult,
    LLMError,
    LLMMessage,
    LLMProvider,
    LLMResponse,
    LLMStreamChunk,
    TokenUsage,
)


class OpenAIProvider(LLMProvider):
    provider_id = "openai"
    display_name = "OpenAI"
    env_var_name = "OPENAI_API_KEY"
    supported_models = [
        "gpt-4o",
        "gpt-4o-mini",
        "gpt-4.1",
        "gpt-4.1-mini",
        "gpt-4.1-nano",
        "o3-mini",
    ]

    def _client(self):
        try:
            from openai import AsyncOpenAI
        except ImportError as exc:
            raise LLMError("OpenAI SDK (`openai`) is not installed.", ConnectionState.UNAVAILABLE) from exc
        if not self.is_configured():
            raise LLMError(
                f"OpenAI API key is missing. Set {self.env_var_name} or configure it in Connection Centre.",
                ConnectionState.NOT_CONFIGURED,
            )
        return AsyncOpenAI(
            api_key=self.api_key,
            timeout=self.timeout_seconds,
            max_retries=self.max_retries,
        )

    def _classify_error(self, exc: Exception) -> LLMError:
        msg = str(exc)
        status = getattr(exc, "status_code", None)
        name = type(exc).__name__
        if status == 401 or "AuthenticationError" in name or "invalid_api_key" in msg.lower():
            return LLMError(f"OpenAI authentication failed: verify your {self.env_var_name}.", ConnectionState.AUTH_FAILED, 401)
        if status == 429 or "RateLimitError" in name or "rate limit" in msg.lower() or "quota" in msg.lower():
            return LLMError(f"OpenAI rate limit or quota exceeded: {msg}", ConnectionState.RATE_LIMITED, 429)
        if "timeout" in name.lower() or "timed out" in msg.lower():
            return LLMError(f"OpenAI request timed out after {self.timeout_seconds}s.", ConnectionState.UNAVAILABLE, 504)
        return LLMError(f"OpenAI provider error ({name}): {msg}", ConnectionState.UNAVAILABLE, status)

    async def generate(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
        json_mode: bool = False,
    ) -> LLMResponse:
        client = self._client()
        kwargs = {
            "model": self.model,
            "messages": [{"role": m.role, "content": m.content} for m in messages],
        }
        if not self.model.startswith("o"):
            kwargs["temperature"] = temperature
            kwargs["max_tokens"] = max_tokens
        else:
            kwargs["max_completion_tokens"] = max_tokens
        if json_mode:
            kwargs["response_format"] = {"type": "json_object"}

        t0 = time.perf_counter()
        try:
            resp = await client.chat.completions.create(**kwargs)
        except Exception as exc:
            raise self._classify_error(exc) from exc
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)

        usage: Optional[TokenUsage] = None
        if getattr(resp, "usage", None):
            usage = TokenUsage(
                prompt_tokens=resp.usage.prompt_tokens,
                completion_tokens=resp.usage.completion_tokens,
                total_tokens=resp.usage.total_tokens,
            )
        choice = resp.choices[0] if resp.choices else None
        content = (choice.message.content if choice and choice.message else "") or ""
        return LLMResponse(
            content=content,
            provider=self.provider_id,
            model=resp.model or self.model,
            latency_ms=latency_ms,
            usage=usage,
            finish_reason=choice.finish_reason if choice else None,
            is_dev_mode=False,
            raw_metadata={"response_id": getattr(resp, "id", None)},
        )

    async def stream(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> AsyncIterator[LLMStreamChunk]:
        client = self._client()
        kwargs = {
            "model": self.model,
            "messages": [{"role": m.role, "content": m.content} for m in messages],
            "stream": True,
            "stream_options": {"include_usage": True},
        }
        if not self.model.startswith("o"):
            kwargs["temperature"] = temperature
            kwargs["max_tokens"] = max_tokens
        try:
            stream_resp = await client.chat.completions.create(**kwargs)
            async for event in stream_resp:
                usage = None
                if getattr(event, "usage", None):
                    usage = TokenUsage(
                        prompt_tokens=event.usage.prompt_tokens,
                        completion_tokens=event.usage.completion_tokens,
                        total_tokens=event.usage.total_tokens,
                    )
                delta = ""
                if event.choices and event.choices[0].delta:
                    delta = event.choices[0].delta.content or ""
                if delta or usage:
                    yield LLMStreamChunk(delta=delta, done=False, usage=usage, model=getattr(event, "model", None))
            yield LLMStreamChunk(delta="", done=True, model=self.model)
        except Exception as exc:
            raise self._classify_error(exc) from exc

    async def test_connection(self) -> ConnectionTestResult:
        if not self.is_configured():
            return ConnectionTestResult(
                provider=self.provider_id,
                model=self.model,
                state=ConnectionState.NOT_CONFIGURED,
                ok=False,
                error=f"API key not configured. Add {self.env_var_name} in .env or Connection Centre.",
                env_var_hint=self.env_var_name,
            )
        try:
            resp = await self.generate(
                [LLMMessage(role="user", content="Reply with exactly: OK")],
                temperature=0.0,
                max_tokens=16,
            )
            return ConnectionTestResult(
                provider=self.provider_id,
                model=resp.model,
                state=ConnectionState.CONNECTED,
                ok=True,
                latency_ms=resp.latency_ms,
                usage=resp.usage,
                response_preview=resp.content.strip()[:80],
                env_var_hint=self.env_var_name,
            )
        except LLMError as exc:
            return ConnectionTestResult(
                provider=self.provider_id,
                model=self.model,
                state=exc.state,
                ok=False,
                error=exc.message,
                env_var_hint=self.env_var_name,
            )
