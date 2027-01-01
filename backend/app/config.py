import os
import logging
from typing import Optional
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEFAULT_JWT_SECRET = "supersecretjwtkey12345!@#"
_INSECURE_JWT_SECRETS = {
    _DEFAULT_JWT_SECRET,
    "change-me-dev-secret-not-for-production",
    "change_me_to_a_random_64_char_secret",
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )

    ENV: str = "development"
    DATABASE_URL: str = "postgresql+asyncpg://postgres:password123@localhost:5432/contract_auditor"
    REDIS_URL: str = "redis://localhost:6379/0"
    CELERY_ALWAYS_EAGER: bool = False
    QDRANT_URL: str = "http://localhost:6333"
    JWT_SECRET: str = _DEFAULT_JWT_SECRET
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    OLLAMA_BASE_URL: str = "http://localhost:11434"
    OLLAMA_MODEL: str = "llama3:8b"
    LLM_MODEL: Optional[str] = None
    EMBED_MODEL: str = "nomic-embed-text"
    OPENAI_EMBED_MODEL: str = "text-embedding-3-small"
    GEMINI_EMBED_MODEL: str = "text-embedding-004"
    OLLAMA_TIMEOUT: float = 30.0

    # Pluggable LLM provider & fallback behavior
    LLM_PROVIDER: str = "ollama"  # ollama | openai | gemini
    OPENAI_API_KEY: Optional[str] = None
    OPENAI_BASE_URL: str = "https://api.openai.com/v1"
    GEMINI_API_KEY: Optional[str] = None
    ALLOW_MOCK_LLM: bool = False
    AUDIT_CONCURRENCY: int = 4
    SEED_STARTER_FRAMEWORKS: bool = True

    # Storage & parser safety limits
    UPLOAD_DIR: str = "./uploads"
    MAX_UPLOAD_MB: int = 50
    MAX_DOCX_UNCOMPRESSED_BYTES: int = 25 * 1024 * 1024
    MAX_DOCX_ENTRIES: int = 500
    MAX_PDF_PAGES: int = 250

    # CORS origins (comma-separated; include hosted origins explicitly in env when deploying)
    CORS_ORIGINS: str = (
        "http://localhost:3000,http://127.0.0.1:3000,http://localhost,http://127.0.0.1"
    )
    TRUSTED_PROXY_CIDRS: str = (
        "127.0.0.1/32,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16"
    )

    # Database connection pool sizing (safe across API + Celery worker processes)
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 5

    # Scheduler toggle (set False on API replicas when running a dedicated celery-beat service)
    ENABLE_IN_PROCESS_SCHEDULER: bool = True

    # Deprecated ?token= query param auth (always disabled in production)
    ALLOW_QUERY_TOKEN_AUTH: bool = False

    # Cookie & transport settings
    COOKIE_SAMESITE: str = "lax"
    COOKIE_SECURE: bool = False

    # Optional token for /metrics scraping (fail-closed in production when unset)
    METRICS_TOKEN: Optional[str] = None

    # Slack & Email notification configurations
    SLACK_WEBHOOK_URL: Optional[str] = None
    SMTP_HOST: Optional[str] = None
    SMTP_PORT: int = 587
    SMTP_USER: Optional[str] = None
    SMTP_PASSWORD: Optional[str] = None
    SMTP_FROM: str = "alerts@aegispact.ai"
    SMTP_REQUIRE_TLS: bool = False

    @model_validator(mode="after")
    def _normalize_settings(self) -> "Settings":
        if self.LLM_MODEL and self.OLLAMA_MODEL == "llama3:8b":
            self.OLLAMA_MODEL = self.LLM_MODEL
        self.AUDIT_CONCURRENCY = max(1, min(10, int(self.AUDIT_CONCURRENCY or 4)))
        if self.COOKIE_SAMESITE.lower() == "none":
            self.COOKIE_SECURE = True
        if self.ENV.lower() == "production":
            if self.JWT_SECRET in _INSECURE_JWT_SECRETS or len(self.JWT_SECRET) < 32:
                raise ValueError(
                    "JWT_SECRET must be at least 32 characters and non-default when ENV=production."
                )
        return self


settings = Settings()

if settings.JWT_SECRET in _INSECURE_JWT_SECRETS:
    logging.getLogger("contract_auditor.config").warning(
        "Using default fallback JWT_SECRET; set JWT_SECRET in production."
    )

# Ensure uploads directory exists
os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
