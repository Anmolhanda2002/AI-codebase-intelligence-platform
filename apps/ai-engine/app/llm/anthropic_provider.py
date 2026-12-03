"""Anthropic Claude adapter using the official SDK."""
from __future__ import annotations

from typing import AsyncIterator

import anthropic

from .base import LLMMessage, LLMProviderError, StreamResult, Usage

FALLBACK_BETA = "server-side-fallback-2026-07-01"


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, api_key: str, model: str, timeout: float, max_tokens: int):
        self.model = model
        self.max_tokens = max_tokens
        self.client = anthropic.AsyncAnthropic(api_key=api_key, timeout=timeout, max_retries=2)

    def _params(self, system: str, messages: list[LLMMessage], max_tokens: int | None) -> dict:
        return dict(
            model=self.model,
            max_tokens=max_tokens or self.max_tokens,
            system=system,
            messages=[{"role": m.role, "content": m.content} for m in messages],
            # Server-side fallback re-runs a policy-declined request on a fallback model.
            betas=[FALLBACK_BETA],
            fallbacks="default",
            output_config={"effort": "medium"},
        )

    async def stream(
        self, system: str, messages: list[LLMMessage], result: StreamResult, max_tokens: int | None = None
    ) -> AsyncIterator[str]:
        try:
            async with self.client.beta.messages.stream(**self._params(system, messages, max_tokens)) as s:
                async for text in s.text_stream:
                    yield text
                final = await s.get_final_message()
            result.usage = Usage(final.usage.input_tokens, final.usage.output_tokens)
            result.model = final.model
            if final.stop_reason == "refusal":
                yield "\n\n_The model declined to answer this request._"
        except anthropic.RateLimitError as e:
            raise LLMProviderError("Anthropic rate limit reached; retry later") from e
        except anthropic.AuthenticationError as e:
            raise LLMProviderError("Anthropic API key is invalid") from e
        except anthropic.APIStatusError as e:
            raise LLMProviderError(f"Anthropic API error ({e.status_code})") from e
        except anthropic.APIConnectionError as e:
            raise LLMProviderError("Could not reach the Anthropic API") from e

    async def complete(self, system: str, messages: list[LLMMessage], max_tokens: int | None = None):
        res = StreamResult()
        out = [t async for t in self.stream(system, messages, res, max_tokens)]
        return "".join(out), res.usage
