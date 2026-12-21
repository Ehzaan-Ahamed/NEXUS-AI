from __future__ import annotations

import asyncio

import pytest

from app.llm.anthropic_adapter import AnthropicProvider
from app.llm.base import ConnectionState
from app.llm.dev_echo_adapter import DevEchoProvider
from app.llm.gemini_adapter import GeminiProvider
from app.llm.openai_adapter import OpenAIProvider


@pytest.mark.asyncio
async def test_unconfigured_providers_report_not_configured_honestly():
    for cls, model in [
        (OpenAIProvider, "gpt-4o-mini"),
        (GeminiProvider, "gemini-3.5-flash-lite"),
        (AnthropicProvider, "claude-3-5-sonnet-20241022"),
    ]:
        p = cls(api_key="", model=model)
        assert not p.is_configured()
        res = await p.test_connection()
        assert res.ok is False
        assert res.state == ConnectionState.NOT_CONFIGURED
        assert p.env_var_name in (res.error or "")
        assert res.usage is None
        assert res.latency_ms is None


@pytest.mark.asyncio
async def test_dev_echo_never_claims_connected_or_fabricates_tokens():
    p = DevEchoProvider(api_key="", model="dev-pipeline-echo-v1")
    assert p.is_dev_mode is True
    res = await p.test_connection()
    assert res.ok is False
    assert res.state == ConnectionState.NOT_CONFIGURED
    assert res.is_dev_mode is True
    assert res.usage is None

    from app.llm.base import LLMMessage
    out = await p.generate([LLMMessage(role="user", content="hello")])
    assert "[DEV_MODE_NO_LLM]" in out.content
    assert out.usage is None
    assert out.is_dev_mode is True


def test_error_classification_no_fake_success():
    o = OpenAIProvider(api_key="sk-test", model="gpt-4o-mini")
    err401 = o._classify_error(Exception("Error 401 invalid_api_key"))
    assert err401.state == ConnectionState.AUTH_FAILED

    err429 = o._classify_error(Exception("429 rate limit exceeded"))
    assert err429.state == ConnectionState.RATE_LIMITED

    g = GeminiProvider(api_key="AIzaTest", model="gemini-3.5-flash-lite")
    gerr = g._classify_error(Exception("RESOURCE_EXHAUSTED quota"))
    assert gerr.state == ConnectionState.RATE_LIMITED

    a = AnthropicProvider(api_key="sk-ant-test", model="claude-3-5-sonnet-20241022")
    aerr = a._classify_error(type("AuthenticationError", (Exception,), {"status_code": 401})("bad key"))
    assert aerr.state == ConnectionState.AUTH_FAILED
