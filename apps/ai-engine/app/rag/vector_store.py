"""Qdrant vector storage. Uses a Qdrant server when QDRANT_URL is set, else embedded local mode."""
from __future__ import annotations

import os
import threading
import uuid
from functools import lru_cache

from qdrant_client import QdrantClient, models

from ..config import get_settings

NAMESPACE = uuid.UUID("6f1c9a52-3c1e-4c55-9d7e-0b7f5d1e8a11")


def point_id(repository_id: str, branch: str, file_path: str, key: str) -> str:
    return str(uuid.uuid5(NAMESPACE, f"{repository_id}|{branch}|{file_path}|{key}"))


class VectorStore:
    def __init__(self, client: QdrantClient, embedder_name: str, dim: int):
        self.client = client
        safe = "".join(ch if ch.isalnum() else "_" for ch in embedder_name)
        self.collection = f"codemind_{safe}_{dim}"
        self.dim = dim
        self._lock = threading.Lock()
        self._ensure()

    def _ensure(self) -> None:
        if not self.client.collection_exists(self.collection):
            self.client.create_collection(
                self.collection, vectors_config=models.VectorParams(size=self.dim, distance=models.Distance.COSINE)
            )
            for field in ("repositoryId", "branch", "filePath", "chunkType", "language"):
                try:
                    self.client.create_payload_index(self.collection, field, models.PayloadSchemaType.KEYWORD)
                except Exception:  # local mode ignores payload indexes
                    pass

    @staticmethod
    def _scope(repository_id: str, branch: str, extra: list | None = None) -> models.Filter:
        must = [
            models.FieldCondition(key="repositoryId", match=models.MatchValue(value=repository_id)),
            models.FieldCondition(key="branch", match=models.MatchValue(value=branch)),
        ]
        return models.Filter(must=must + (extra or []))

    def existing_for_file(self, repository_id: str, branch: str, file_path: str) -> dict[str, dict]:
        flt = self._scope(repository_id, branch, [models.FieldCondition(key="filePath", match=models.MatchValue(value=file_path))])
        out: dict[str, dict] = {}
        offset = None
        while True:
            points, offset = self.client.scroll(self.collection, scroll_filter=flt, limit=256, offset=offset, with_payload=True)
            for p in points:
                out[str(p.id)] = p.payload or {}
            if offset is None:
                break
        return out

    def upsert(self, ids: list[str], vectors: list[list[float]], payloads: list[dict]) -> None:
        if not ids:
            return
        with self._lock:
            self.client.upsert(self.collection, points=[
                models.PointStruct(id=i, vector=v, payload=p) for i, v, p in zip(ids, vectors, payloads)
            ])

    def set_payload(self, ids: list[str], payload: dict) -> None:
        if ids:
            with self._lock:
                self.client.set_payload(self.collection, payload=payload, points=ids)

    def delete_ids(self, ids: list[str]) -> None:
        if ids:
            with self._lock:
                self.client.delete(self.collection, points_selector=models.PointIdsList(points=ids))

    def delete_files(self, repository_id: str, branch: str, file_paths: list[str]) -> None:
        if not file_paths:
            return
        flt = self._scope(repository_id, branch, [models.FieldCondition(key="filePath", match=models.MatchAny(any=file_paths))])
        with self._lock:
            self.client.delete(self.collection, points_selector=models.FilterSelector(filter=flt))

    def delete_scope(self, repository_id: str, branch: str | None = None) -> None:
        must = [models.FieldCondition(key="repositoryId", match=models.MatchValue(value=repository_id))]
        if branch:
            must.append(models.FieldCondition(key="branch", match=models.MatchValue(value=branch)))
        with self._lock:
            self.client.delete(self.collection, points_selector=models.FilterSelector(filter=models.Filter(must=must)))

    def search(self, vector: list[float], repository_id: str, branch: str, limit: int = 30,
               file_paths: list[str] | None = None, chunk_types: list[str] | None = None) -> list[tuple[str, float, dict]]:
        extra = []
        if file_paths:
            extra.append(models.FieldCondition(key="filePath", match=models.MatchAny(any=file_paths)))
        if chunk_types:
            extra.append(models.FieldCondition(key="chunkType", match=models.MatchAny(any=chunk_types)))
        res = self.client.query_points(self.collection, query=vector, query_filter=self._scope(repository_id, branch, extra),
                                       limit=limit, with_payload=True)
        return [(str(p.id), float(p.score), p.payload or {}) for p in res.points]

    def count(self, repository_id: str, branch: str) -> int:
        return self.client.count(self.collection, count_filter=self._scope(repository_id, branch), exact=True).count


@lru_cache
def get_vector_store() -> VectorStore:
    from ..embeddings.providers import get_embedder

    s = get_settings()
    emb = get_embedder()
    if s.qdrant_url:
        client = QdrantClient(url=s.qdrant_url, api_key=s.qdrant_api_key or None, timeout=30)
    elif s.qdrant_path == ":memory:":
        client = QdrantClient(":memory:")
    else:
        os.makedirs(s.qdrant_path, exist_ok=True)
        client = QdrantClient(path=s.qdrant_path)
    return VectorStore(client, emb.name, emb.dim)
