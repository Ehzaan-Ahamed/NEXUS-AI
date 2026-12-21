from __future__ import annotations

import os
import secrets
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = BASE_DIR / "data"
UPLOAD_DIR = DATA_DIR / "uploads"
REPORT_DIR = DATA_DIR / "reports"
KEY_FILE = DATA_DIR / ".local_master.key"


def _load_or_create_local_key() -> str:
    """Create a persistent local Fernet key if none is configured via env.

    Note: In production deployments, always set NEXUS_ENCRYPTION_KEY via
    environment variables or a secret manager.
    """
    from cryptography.fernet import Fernet

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if KEY_FILE.exists():
        val = KEY_FILE.read_text(encoding="utf-8").strip()
        if val:
            return val
    generated = Fernet.generate_key().decode("utf-8")
    KEY_FILE.write_text(generated, encoding="utf-8")
    try:
        os.chmod(KEY_FILE, 0o600)
    except OSError:
        pass
    return generated


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    nexus_env: str = "production"
    nexus_host: str = "127.0.0.1"
    nexus_port: int = 8000
    nexus_allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    database_url: str = f"sqlite:///{(DATA_DIR / 'nexus_ai.db').as_posix()}"

    nexus_jwt_secret: str = ""
    nexus_encryption_key: str = ""
    nexus_access_token_expire_minutes: int = 720
    nexus_rate_limit_per_minute: int = 120

    # Active LLM defaults
    nexus_llm_provider: str = "openai"
    nexus_llm_model: str = "gpt-4o-mini"
    nexus_llm_timeout_seconds: int = 60
    nexus_llm_max_retries: int = 2

    # Explicitly labelled dev/test mode — OFF by default
    nexus_enable_dev_echo: bool = False

    # External API keys (NEVER hardcoded)
    openai_api_key: str = ""
    gemini_api_key: str = ""
    anthropic_api_key: str = ""
    tavily_api_key: str = ""

    # SMTP Email (optional; sending ALWAYS requires human approval)
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_use_tls: bool = True

    # Google Gmail OAuth 2.0 (preferred real Gmail integration)
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:8000/api/email/oauth/callback"

    nexus_max_upload_mb: int = 25

    @property
    def allowed_origins(self) -> List[str]:
        return [o.strip() for o in self.nexus_allowed_origins.split(",") if o.strip()]

    @property
    def jwt_secret(self) -> str:
        if self.nexus_jwt_secret:
            return self.nexus_jwt_secret
        secret_file = DATA_DIR / ".local_jwt.secret"
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        if secret_file.exists():
            val = secret_file.read_text(encoding="utf-8").strip()
            if val:
                return val
        val = secrets.token_urlsafe(48)
        secret_file.write_text(val, encoding="utf-8")
        try:
            os.chmod(secret_file, 0o600)
        except OSError:
            pass
        return val

    @property
    def encryption_key(self) -> str:
        return self.nexus_encryption_key or _load_or_create_local_key()


@lru_cache
def get_settings() -> Settings:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    return Settings()
