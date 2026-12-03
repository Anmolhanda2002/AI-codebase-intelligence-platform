"""Deterministic LLM used ONLY in automated tests (LLM_PROVIDER=mock).

It never pretends to be a real model: every default answer is prefixed with [mock-llm] and
is built purely from the supplied context, so tests can assert grounding/citation behaviour.
Tests may register canned responses keyed by a substring of the prompt.
"""
from __future__ import annotations

import re
from typing import AsyncIterator

from .base import LLMMessage, StreamResult, Usage

CANNED: dict[str, str] = {}


def _load_fixture_file() -> None:
    """Integration tests of other services can supply canned responses via MOCK_LLM_FIXTURES=<json file>."""
    import json
    import os

    path = os.environ.get("MOCK_LLM_FIXTURES")
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            CANNED.update(json.load(fh))


def register(marker: str, response: str) -> None:
    CANNED[marker] = response


def clear() -> None:
    CANNED.clear()


class MockProvider:
    name = "mock"
    model = "mock-deterministic"

    def __init__(self):
        _load_fixture_file()

    def _answer(self, system: str, messages: list[LLMMessage]) -> str:
        prompt = system + "\n" + "\n".join(m.content for m in messages)
        for marker, resp in CANNED.items():
            if marker in prompt:
                return resp
        cites = re.findall(r"\[S(\d+)\]\s+(\S+):(\d+)-(\d+)", prompt)
        if not cites:
            return "[mock-llm] I could not find evidence for this in the indexed repository."
        refs = ", ".join(f"[S{c[0]}]" for c in cites[:3])
        return f"[mock-llm] Based on the retrieved code {refs}, the relevant logic is in {cites[0][1]}."

    async def stream(self, system, messages, result: StreamResult, max_tokens=None) -> AsyncIterator[str]:
        text = self._answer(system, messages)
        for token in re.findall(r"\S+\s*", text):
            yield token
        result.usage = Usage(len(system) // 4, len(text) // 4)
        result.model = self.model

    async def complete(self, system, messages, max_tokens=None):
        text = self._answer(system, messages)
        return text, Usage(len(system) // 4, len(text) // 4)
