import os
import logging
from typing import Optional
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEFAULT_JWT_SECRET = "supersecretjwtkey12345!@#"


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
    OLLAMA_TIMEOUT: float = 30.0

    # Storage setting
    UPLOAD_DIR: str = "./uploads"

    # CORS origins (comma-separated)
    CORS_ORIGINS: str = (
        "http://localhost:3000,http://127.0.0.1:3000,http://localhost,http://127.0.0.1,https://himanshush31.github.io"
    )

    # Cookie settings
    COOKIE_SAMESITE: str = "lax"
    COOKIE_SECURE: bool = False

    # Optional token for /metrics scraping
    METRICS_TOKEN: Optional[str] = None

    # Slack & Email notification configurations
    SLACK_WEBHOOK_URL: Optional[str] = None
    SMTP_HOST: Optional[str] = None
    SMTP_PORT: int = 587
    SMTP_USER: Optional[str] = None
    SMTP_PASSWORD: Optional[str] = None
    SMTP_FROM: str = "alerts@aegispact.ai"

    @model_validator(mode="after")
    def _normalize_settings(self) -> "Settings":
        if self.LLM_MODEL and self.OLLAMA_MODEL == "llama3:8b":
            self.OLLAMA_MODEL = self.LLM_MODEL
        if self.COOKIE_SAMESITE.lower() == "none":
            self.COOKIE_SECURE = True
        if self.ENV.lower() == "production" and self.JWT_SECRET == _DEFAULT_JWT_SECRET:
            raise ValueError("JWT_SECRET must be set to a secure secret when ENV=production.")
        return self


settings = Settings()

if settings.JWT_SECRET == _DEFAULT_JWT_SECRET:
    logging.getLogger("contract_auditor.config").warning(
        "Using default fallback JWT_SECRET; set JWT_SECRET in production."
    )

# Ensure uploads directory exists
os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
