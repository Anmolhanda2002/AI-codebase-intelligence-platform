"""Hybrid retrieval: vector + BM25 fused with Reciprocal Rank Fusion, then reranked and de-duplicated.

Retrieval is always scoped by repositoryId AND branch; the caller (API service) is responsible
for checking that the requesting user may access that repository before calling.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache

from ..config import get_settings
from ..embeddings.providers import code_tokens, get_embedder
from ..schemas import Citation
from .keyword_index import STOPWORDS, get_keyword_index
from .vector_store import get_vector_store

RRF_K = 60


@dataclass
class Retrieved:
    id: str
    payload: dict
    score: float
    sources: list[str] = field(default_factory=list)

    def citation(self, idx: int) -> Citation:
        p = self.payload
        text = p.get("text", "")
        body = text.split("\n", 1)[1] if text.startswith("// ") else text
        return Citation(id=f"S{idx}", filePath=p["filePath"], startLine=p["startLine"], endLine=p["endLine"],
                        symbolName=p.get("symbolName", ""), chunkType=p.get("chunkType", ""), score=round(self.score, 4),
                        snippet=body[:1500])


class LexicalReranker:
    """Cheap reranker: identifier overlap, symbol/path name matches and chunk-type priors."""

    TYPE_PRIOR = {"symbol": 1.0, "api": 1.1, "model": 1.1, "file": 0.8, "window": 0.7}

    def rerank(self, query: str, items: list[Retrieved]) -> list[Retrieved]:
        q = {t for t in code_tokens(query) if t not in STOPWORDS and len(t) > 1}
        if not q:
            return items
        max_rrf = max((i.score for i in items), default=1.0) or 1.0
        for it in items:
            p = it.payload
            body_toks = set(code_tokens(p.get("text", "")[:6000]))
            name_toks = set(code_tokens(f"{p.get('symbolName', '')} {p.get('filePath', '')}"))
            overlap = len(q & body_toks) / len(q)
            name_hit = len(q & name_toks) / len(q)
            it.score = (0.45 * (it.score / max_rrf) + 0.35 * overlap + 0.2 * name_hit) * self.TYPE_PRIOR.get(p.get("chunkType"), 1.0)
        return sorted(items, key=lambda i: -i.score)


class CrossEncoderReranker:
    def __init__(self):
        from sentence_transformers import CrossEncoder  # type: ignore  # optional dependency

        self.model = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")

    def rerank(self, query: str, items: list[Retrieved]) -> list[Retrieved]:
        scores = self.model.predict([(query, i.payload.get("text", "")[:2000]) for i in items])
        for it, s in zip(items, scores):
            it.score = float(s)
        return sorted(items, key=lambda i: -i.score)


@lru_cache
def get_reranker():
    kind = get_settings().reranker
    if kind == "cross-encoder":
        try:
            return CrossEncoderReranker()
        except Exception:
            return LexicalReranker()
    return LexicalReranker() if kind == "lexical" else None


def _overlaps(a: dict, b: dict) -> bool:
    if a["filePath"] != b["filePath"]:
        return False
    lo, hi = max(a["startLine"], b["startLine"]), min(a["endLine"], b["endLine"])
    inter = max(0, hi - lo + 1)
    smaller = min(a["endLine"] - a["startLine"] + 1, b["endLine"] - b["startLine"] + 1)
    return smaller > 0 and inter / smaller >= 0.8


async def hybrid_search(query: str, repository_id: str, branch: str, k: int = 10,
                        file_paths: list[str] | None = None, chunk_types: list[str] | None = None) -> list[Retrieved]:
    store = get_vector_store()
    kw = get_keyword_index()
    vec = (await get_embedder().embed([query]))[0]
    vector_hits = store.search(vec, repository_id, branch, limit=40, file_paths=file_paths, chunk_types=chunk_types)
    keyword_hits = kw.search(query, repository_id, branch, limit=40)

    fused: dict[str, Retrieved] = {}
    for rank, (pid, _score, payload) in enumerate(vector_hits):
        fused[pid] = Retrieved(pid, payload, 1 / (RRF_K + rank + 1), ["vector"])
    missing: list[str] = []
    for rank, (pid, _score) in enumerate(keyword_hits):
        if pid in fused:
            fused[pid].score += 1 / (RRF_K + rank + 1)
            fused[pid].sources.append("keyword")
        else:
            fused[pid] = Retrieved(pid, {}, 1 / (RRF_K + rank + 1), ["keyword"])
            missing.append(pid)
    if missing:
        pts = store.client.retrieve(store.collection, ids=missing, with_payload=True)
        for p in pts:
            fused[str(p.id)].payload = p.payload or {}
    items = [i for i in fused.values() if i.payload]
    # Metadata filters also apply to keyword-only hits.
    if file_paths:
        items = [i for i in items if i.payload.get("filePath") in file_paths]
    if chunk_types:
        items = [i for i in items if i.payload.get("chunkType") in chunk_types]
    items.sort(key=lambda i: -i.score)
    items = items[:40]
    reranker = get_reranker()
    if reranker:
        items = reranker.rerank(query, items)

    # Duplicate / overlap suppression: keep the best-scoring chunk for overlapping ranges.
    result: list[Retrieved] = []
    for it in items:
        if any(_overlaps(it.payload, r.payload) for r in result):
            continue
        result.append(it)
        if len(result) >= k:
            break
    return result


def build_context(items: list[Retrieved], max_chars: int) -> tuple[str, list[Citation]]:
    parts, cites, used = [], [], 0
    for idx, it in enumerate(items, 1):
        c = it.citation(idx)
        block = f"[S{idx}] {c.filePath}:{c.startLine}-{c.endLine} ({c.chunkType}{' ' + c.symbolName if c.symbolName else ''})\n```\n{c.snippet}\n```\n"
        if used + len(block) > max_chars:
            break
        parts.append(block)
        cites.append(c)
        used += len(block)
    return "\n".join(parts), cites


CITE_RX = re.compile(r"\[S(\d+)\]")


def validate_citations(answer: str, citations: list[Citation]) -> tuple[list[Citation], list[str]]:
    """Returns citations actually used and any cited ids that do not exist (hallucinated)."""
    ids = {c.id for c in citations}
    used = []
    bogus = []
    for n in dict.fromkeys(CITE_RX.findall(answer)):
        cid = f"S{n}"
        if cid in ids:
            used.append(next(c for c in citations if c.id == cid))
        else:
            bogus.append(cid)
    return used, bogus
