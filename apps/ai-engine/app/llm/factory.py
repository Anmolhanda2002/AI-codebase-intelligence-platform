from __future__ import annotations

from functools import lru_cache

from ..config import get_settings
from .base import LLMNotConfigured, LLMProvider


@lru_cache
def get_llm() -> LLMProvider | None:
    """Returns the configured provider, or None when no LLM is configured (evidence-only mode)."""
    s = get_settings()
    if not s.llm_configured:
        return None
    if s.llm_provider == "anthropic":
        from .anthropic_provider import AnthropicProvider
        return AnthropicProvider(s.anthropic_api_key, s.llm_model, s.llm_timeout_s, s.llm_max_output_tokens)
    if s.llm_provider == "openai":
        from .openai_provider import OpenAIProvider
        return OpenAIProvider(s.openai_api_key, s.llm_model, s.llm_timeout_s, s.llm_max_output_tokens)
    if s.llm_provider == "gemini":
        from .gemini_provider import GeminiProvider
        return GeminiProvider(s.gemini_api_key, s.llm_model, s.llm_timeout_s, s.llm_max_output_tokens)
    if s.llm_provider == "mock":
        from .mock_provider import MockProvider
        return MockProvider()
    return None


def require_llm() -> LLMProvider:
    llm = get_llm()
    if llm is None:
        raise LLMNotConfigured(
            "No LLM provider is configured. Set LLM_PROVIDER and the matching API key in the AI engine environment."
        )
    return llm
