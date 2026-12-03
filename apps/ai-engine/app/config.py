"""Typed, validated configuration for the AI engine. Fails fast on invalid settings."""
from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../../.env"), extra="ignore", populate_by_name=True)

    env: str = Field("development", alias="NODE_ENV")
    service_token: str = Field("", alias="AI_ENGINE_SERVICE_TOKEN")

    llm_provider: Literal["anthropic", "openai", "gemini", "none", "mock"] = "anthropic"
    llm_model: str = "claude-opus-5-5"
    anthropic_api_key: str = ""
    openai_api_key: str = ""
    gemini_api_key: str = ""
    llm_timeout_s: float = 120.0
    llm_max_output_tokens: int = 8000

    embedding_provider: Literal["openai", "fastembed", "hash"] = "hash"
    embedding_model: str = "text-embedding-3-small"

    qdrant_url: str = ""
    qdrant_api_key: str = ""
    qdrant_path: str = "./data/qdrant"
    keyword_index_path: str = "./data/keyword.sqlite"
    reranker: Literal["none", "lexical", "cross-encoder"] = "lexical"

    max_context_chunks: int = 12
    max_context_chars: int = 48_000

    @model_validator(mode="after")
    def _validate(self) -> "Settings":
        if self.env == "production":
            if len(self.service_token) < 24:
                raise ValueError("AI_ENGINE_SERVICE_TOKEN must be set (>=24 chars) in production")
            if self.llm_provider == "mock":
                raise ValueError("LLM_PROVIDER=mock is for automated tests only")
            if self.embedding_provider == "hash":
                raise ValueError("EMBEDDING_PROVIDER=hash is for tests/offline dev only")
        return self

    @property
    def llm_configured(self) -> bool:
        return {
            "anthropic": bool(self.anthropic_api_key),
            "openai": bool(self.openai_api_key),
            "gemini": bool(self.gemini_api_key),
            "mock": True,
            "none": False,
        }[self.llm_provider]


@lru_cache
def get_settings() -> Settings:
    return Settings()
