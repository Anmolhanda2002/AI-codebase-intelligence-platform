"""Provider-neutral LLM interface."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import AsyncIterator, Protocol


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0


@dataclass
class LLMMessage:
    role: str  # "user" | "assistant"
    content: str


@dataclass
class StreamResult:
    """Populated with usage once a stream completes."""
    usage: Usage = field(default_factory=Usage)
    model: str = ""


class LLMNotConfigured(RuntimeError):
    pass


class LLMProviderError(RuntimeError):
    pass


class LLMProvider(Protocol):
    name: str
    model: str

    def stream(
        self, system: str, messages: list[LLMMessage], result: StreamResult, max_tokens: int | None = None
    ) -> AsyncIterator[str]: ...

    async def complete(
        self, system: str, messages: list[LLMMessage], max_tokens: int | None = None
    ) -> tuple[str, Usage]: ...
