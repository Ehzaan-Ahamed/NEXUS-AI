from __future__ import annotations

from typing import Dict, List, Optional, Tuple, Type

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import decrypt_secret
from app.llm.anthropic_adapter import AnthropicProvider
from app.llm.base import ConnectionState, LLMError, LLMProvider
from app.llm.dev_echo_adapter import DevEchoProvider
from app.llm.gemini_adapter import GeminiProvider
from app.llm.openai_adapter import OpenAIProvider
from app.models.entities import ProviderConfig


PROVIDER_CLASSES: Dict[str, Type[LLMProvider]] = {
    "openai": OpenAIProvider,
    "gemini": GeminiProvider,
    "anthropic": AnthropicProvider,
}

DEFAULT_MODELS: Dict[str, str] = {
    "openai": "gpt-4o-mini",
    "gemini": "gemini-3.5-flash-lite",
    "anthropic": "claude-3-5-sonnet-20241022",
    "dev_echo": "dev-pipeline-echo-v1",
}


def list_supported_providers(include_dev: bool = False) -> List[Dict]:
    items = []
    for pid, cls in PROVIDER_CLASSES.items():
        items.append({
            "provider": pid,
            "display_name": cls.display_name,
            "env_var_name": cls.env_var_name,
            "supported_models": cls.supported_models,
            "default_model": DEFAULT_MODELS[pid],
            "is_dev_mode": False,
        })
    if include_dev:
        items.append({
            "provider": DevEchoProvider.provider_id,
            "display_name": DevEchoProvider.display_name,
            "env_var_name": DevEchoProvider.env_var_name,
            "supported_models": DevEchoProvider.supported_models,
            "default_model": DEFAULT_MODELS["dev_echo"],
            "is_dev_mode": True,
        })
    return items


def _env_key_for(provider_id: str) -> str:
    settings = get_settings()
    if provider_id == "openai":
        return settings.openai_api_key
    if provider_id == "gemini":
        return settings.gemini_api_key
    if provider_id == "anthropic":
        return settings.anthropic_api_key
    return ""


def get_api_key_for_provider(db: Session, provider_id: str) -> Tuple[str, str]:
    """Return (api_key, source) where source is 'database', 'env', or 'none'."""
    cfg = db.query(ProviderConfig).filter(ProviderConfig.provider == provider_id).first()
    if cfg and cfg.encrypted_api_key:
        decrypted = decrypt_secret(cfg.encrypted_api_key)
        if decrypted:
            return decrypted, "database"
    env_key = _env_key_for(provider_id)
    if env_key:
        return env_key, "env"
    return "", "none"


def ensure_provider_rows(db: Session) -> None:
    """Seed provider metadata rows honestly as not_configured until a live test succeeds."""
    settings = get_settings()
    existing = {r.provider for r in db.query(ProviderConfig).all()}
    changed = False
    for pid, cls in PROVIDER_CLASSES.items():
        if pid not in existing:
            db.add(
                ProviderConfig(
                    provider=pid,
                    display_name=cls.display_name,
                    selected_model=settings.nexus_llm_model if settings.nexus_llm_provider == pid else DEFAULT_MODELS[pid],
                    is_active_default=(settings.nexus_llm_provider == pid),
                    connection_status=ConnectionState.NOT_CONFIGURED.value,
                )
            )
            changed = True
    # Also seed external tool integrations for Connection Centre honesty
    for ext_id, ext_name in [("tavily", "Tavily Web Search"), ("smtp", "SMTP Email Gateway")]:
        if ext_id not in existing:
            db.add(
                ProviderConfig(
                    provider=ext_id,
                    display_name=ext_name,
                    selected_model="",
                    is_active_default=False,
                    connection_status=ConnectionState.NOT_CONFIGURED.value,
                )
            )
            changed = True
    if changed:
        db.commit()


def build_provider(
    db: Session,
    provider_id: Optional[str] = None,
    model_override: Optional[str] = None,
    allow_dev_echo: Optional[bool] = None,
) -> LLMProvider:
    settings = get_settings()
    ensure_provider_rows(db)

    if provider_id is None:
        default_row = db.query(ProviderConfig).filter(
            ProviderConfig.is_active_default.is_(True),
            ProviderConfig.provider.in_(list(PROVIDER_CLASSES.keys())),
        ).first()
        provider_id = default_row.provider if default_row else settings.nexus_llm_provider

    dev_allowed = settings.nexus_enable_dev_echo if allow_dev_echo is None else allow_dev_echo

    if provider_id == "dev_echo":
        if not dev_allowed:
            raise LLMError(
                "Development Echo mode is disabled. Configure a real LLM API key or explicitly enable NEXUS_ENABLE_DEV_ECHO=true.",
                ConnectionState.NOT_CONFIGURED,
            )
        return DevEchoProvider(
            api_key="",
            model=model_override or DEFAULT_MODELS["dev_echo"],
            timeout_seconds=settings.nexus_llm_timeout_seconds,
            max_retries=0,
        )

    cls = PROVIDER_CLASSES.get(provider_id)
    if not cls:
        raise LLMError(f"Unsupported LLM provider: {provider_id}", ConnectionState.UNAVAILABLE)

    cfg = db.query(ProviderConfig).filter(ProviderConfig.provider == provider_id).first()
    api_key, _ = get_api_key_for_provider(db, provider_id)
    model = model_override or (cfg.selected_model if cfg and cfg.selected_model else DEFAULT_MODELS[provider_id])
    return cls(
        api_key=api_key,
        model=model,
        timeout_seconds=settings.nexus_llm_timeout_seconds,
        max_retries=settings.nexus_llm_max_retries,
    )


def get_tavily_key(db: Session) -> Tuple[str, str]:
    key, src = get_api_key_for_provider(db, "tavily")
    if key:
        return key, src
    settings = get_settings()
    if settings.tavily_api_key:
        return settings.tavily_api_key, "env"
    return "", "none"


def get_smtp_config(db: Session) -> Dict:
    settings = get_settings()
    cfg = db.query(ProviderConfig).filter(ProviderConfig.provider == "smtp").first()
    extra = (cfg.extra_config or {}) if cfg else {}
    password = decrypt_secret(cfg.encrypted_api_key) if (cfg and cfg.encrypted_api_key) else settings.smtp_password
    host = extra.get("host") or settings.smtp_host
    username = extra.get("username") or settings.smtp_username
    from_email = extra.get("from_email") or settings.smtp_from_email or username
    port = int(extra.get("port") or settings.smtp_port or 587)
    use_tls = bool(extra.get("use_tls", settings.smtp_use_tls))
    return {
        "host": host,
        "port": port,
        "username": username,
        "password": password,
        "from_email": from_email,
        "use_tls": use_tls,
        "configured": bool(host and username and password and from_email),
    }
