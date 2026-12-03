"""OpenAI adapter (official SDK)."""
from __future__ import annotations

from typing import AsyncIterator

from .base import LLMMessage, LLMProviderError, StreamResult, Usage


class OpenAIProvider:
    name = "openai"

    def __init__(self, api_key: str, model: str, timeout: float, max_tokens: int):
        import openai

        self._openai = openai
        self.model = model
        self.max_tokens = max_tokens
        self.client = openai.AsyncOpenAI(api_key=api_key, timeout=timeout, max_retries=2)

    async def stream(self, system, messages: list[LLMMessage], result: StreamResult, max_tokens=None) -> AsyncIterator[str]:
        try:
            stream = await self.client.chat.completions.create(
                model=self.model,
                max_completion_tokens=max_tokens or self.max_tokens,
                messages=[{"role": "system", "content": system}]
                + [{"role": m.role, "content": m.content} for m in messages],
                stream=True,
                stream_options={"include_usage": True},
            )
            async for chunk in stream:
                if chunk.usage:
                    result.usage = Usage(chunk.usage.prompt_tokens, chunk.usage.completion_tokens)
                if chunk.choices and chunk.choices[0].delta.content:
                    yield chunk.choices[0].delta.content
            result.model = self.model
        except self._openai.APIError as e:
            raise LLMProviderError(f"OpenAI API error: {type(e).__name__}") from e

    async def complete(self, system, messages, max_tokens=None):
        res = StreamResult()
        out = [t async for t in self.stream(system, messages, res, max_tokens)]
        return "".join(out), res.usage
