"""Google Gemini adapter via the public REST API (streamGenerateContent, SSE)."""
from __future__ import annotations

import json
from typing import AsyncIterator

import httpx

from .base import LLMMessage, LLMProviderError, StreamResult, Usage

BASE = "https://generativelanguage.googleapis.com/v1beta/models"


class GeminiProvider:
    name = "gemini"

    def __init__(self, api_key: str, model: str, timeout: float, max_tokens: int):
        self.api_key = api_key
        self.model = model
        self.timeout = timeout
        self.max_tokens = max_tokens

    async def stream(self, system, messages: list[LLMMessage], result: StreamResult, max_tokens=None) -> AsyncIterator[str]:
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [
                {"role": "model" if m.role == "assistant" else "user", "parts": [{"text": m.content}]}
                for m in messages
            ],
            "generationConfig": {"maxOutputTokens": max_tokens or self.max_tokens},
        }
        url = f"{BASE}/{self.model}:streamGenerateContent?alt=sse"
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                async with client.stream("POST", url, json=body, headers={"x-goog-api-key": self.api_key}) as r:
                    if r.status_code >= 400:
                        raise LLMProviderError(f"Gemini API error ({r.status_code})")
                    async for line in r.aiter_lines():
                        if not line.startswith("data:"):
                            continue
                        data = json.loads(line[5:])
                        meta = data.get("usageMetadata")
                        if meta:
                            result.usage = Usage(meta.get("promptTokenCount", 0), meta.get("candidatesTokenCount", 0))
                        for cand in data.get("candidates", []):
                            for part in cand.get("content", {}).get("parts", []):
                                if part.get("text"):
                                    yield part["text"]
            result.model = self.model
        except httpx.HTTPError as e:
            raise LLMProviderError("Could not reach the Gemini API") from e

    async def complete(self, system, messages, max_tokens=None):
        res = StreamResult()
        out = [t async for t in self.stream(system, messages, res, max_tokens)]
        return "".join(out), res.usage
