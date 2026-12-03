"""Embedding providers. All return L2-normalised vectors."""
from __future__ import annotations

import hashlib
import math
import re
from functools import lru_cache
from typing import Protocol

import httpx

from ..config import get_settings

_TOKEN = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|\d+")
_CAMEL = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|_")


def code_tokens(text: str) -> list[str]:
    """Identifier-aware tokenisation: getUserById -> getuserbyid, get, user, by, id."""
    out: list[str] = []
    for tok in _TOKEN.findall(text):
        out.append(tok.lower())
        parts = [p.lower() for p in _CAMEL.split(tok) if p]
        if len(parts) > 1:
            out.extend(parts)
    return out


class Embedder(Protocol):
    name: str
    dim: int

    async def embed(self, texts: list[str]) -> list[list[float]]: ...


def _normalise(v: list[float]) -> list[float]:
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


class HashEmbedder:
    """Deterministic signed feature hashing over code tokens + bigrams.

    A lexical embedding with no semantic model. It exists so tests and offline development
    work without network access; config validation rejects it in production.
    """

    name = "hash-v1"
    dim = 512

    def _vec(self, text: str) -> list[float]:
        v = [0.0] * self.dim
        toks = code_tokens(text)
        feats = toks + [f"{a}|{b}" for a, b in zip(toks, toks[1:])]
        for f in feats:
            h = int.from_bytes(hashlib.blake2b(f.encode(), digest_size=8).digest(), "little")
            v[h % self.dim] += 1.0 if (h >> 63) & 1 else -1.0
        return _normalise(v)

    async def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._vec(t) for t in texts]


class OpenAIEmbedder:
    BATCH = 96

    def __init__(self, api_key: str, model: str):
        self.api_key = api_key
        self.model = model
        self.name = f"openai:{model}"
        self.dim = 3072 if "large" in model else 1536

    async def embed(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        async with httpx.AsyncClient(timeout=60) as client:
            for i in range(0, len(texts), self.BATCH):
                batch = [t[:24_000] for t in texts[i : i + self.BATCH]]
                r = await client.post(
                    "https://api.openai.com/v1/embeddings",
                    headers={"Authorization": f"Bearer {self.api_key}"},
                    json={"model": self.model, "input": batch},
                )
                if r.status_code >= 400:
                    raise RuntimeError(f"OpenAI embeddings error ({r.status_code})")
                out.extend(d["embedding"] for d in sorted(r.json()["data"], key=lambda d: d["index"]))
        return out


class FastEmbedEmbedder:
    """Local BGE embeddings via fastembed (ONNX). Optional dependency: pip install fastembed."""

    def __init__(self, model: str):
        from fastembed import TextEmbedding  # type: ignore

        self.model_name = model if "bge" in model.lower() else "BAAI/bge-small-en-v1.5"
        self._m = TextEmbedding(self.model_name)
        self.name = f"fastembed:{self.model_name}"
        self.dim = len(next(iter(self._m.embed(["probe"]))))

    async def embed(self, texts: list[str]) -> list[list[float]]:
        return [list(map(float, v)) for v in self._m.embed(texts, batch_size=32)]


@lru_cache
def get_embedder() -> Embedder:
    s = get_settings()
    if s.embedding_provider == "openai":
        if not s.openai_api_key:
            raise RuntimeError("EMBEDDING_PROVIDER=openai requires OPENAI_API_KEY")
        return OpenAIEmbedder(s.openai_api_key, s.embedding_model)
    if s.embedding_provider == "fastembed":
        return FastEmbedEmbedder(s.embedding_model)
    return HashEmbedder()
