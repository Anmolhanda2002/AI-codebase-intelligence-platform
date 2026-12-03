"""Incremental chunk indexing: embeds only new/changed chunks and deletes stale ones."""
from __future__ import annotations

from datetime import datetime, timezone

from ..embeddings.providers import get_embedder
from ..schemas import FileAnalysis
from .keyword_index import get_keyword_index
from .vector_store import get_vector_store, point_id


async def index_files(repository_id: str, project_id: str, branch: str, commit_sha: str,
                      analyses: list[FileAnalysis]) -> dict:
    store = get_vector_store()
    kw = get_keyword_index()
    emb = get_embedder()
    now = datetime.now(timezone.utc).isoformat()
    stats = {"files": len(analyses), "chunks": 0, "embedded": 0, "reused": 0, "deleted": 0}

    to_embed_ids: list[str] = []
    to_embed_text: list[str] = []
    to_embed_payload: list[dict] = []
    kw_rows = []
    for fa in analyses:
        existing = store.existing_for_file(repository_id, branch, fa.path)
        current_ids = set()
        reuse_ids = []
        for c in fa.chunks:
            pid = point_id(repository_id, branch, fa.path, c.key)
            current_ids.add(pid)
            payload = {
                "repositoryId": repository_id, "projectId": project_id, "branch": branch, "commitSha": commit_sha,
                "filePath": fa.path, "language": fa.language, "chunkType": c.chunkType, "symbolName": c.symbolName,
                "startLine": c.startLine, "endLine": c.endLine, "contentHash": c.contentHash,
                "embeddingModel": emb.name, "lastIndexedAt": now, "text": c.text, "purpose": fa.purpose,
            }
            prev = existing.get(pid)
            if prev and prev.get("contentHash") == c.contentHash and prev.get("embeddingModel") == emb.name:
                reuse_ids.append(pid)  # unchanged: keep vector, refresh commit metadata only
            else:
                to_embed_ids.append(pid)
                to_embed_text.append(c.text)
                to_embed_payload.append(payload)
            kw_rows.append((pid, repository_id, branch, fa.path, c.symbolName, c.text))
        if reuse_ids:
            store.set_payload(reuse_ids, {"commitSha": commit_sha, "lastIndexedAt": now})
        stale = [i for i in existing if i not in current_ids]
        store.delete_ids(stale)
        kw.delete_ids(stale)
        stats["deleted"] += len(stale)
        stats["reused"] += len(reuse_ids)
        stats["chunks"] += len(fa.chunks)

    batch = 64
    for i in range(0, len(to_embed_ids), batch):
        vecs = await emb.embed(to_embed_text[i : i + batch])
        store.upsert(to_embed_ids[i : i + batch], vecs, to_embed_payload[i : i + batch])
    stats["embedded"] = len(to_embed_ids)
    kw.upsert(kw_rows)
    return stats


def delete_files(repository_id: str, branch: str, file_paths: list[str]) -> None:
    get_vector_store().delete_files(repository_id, branch, file_paths)
    get_keyword_index().delete_files(repository_id, branch, file_paths)


def delete_scope(repository_id: str, branch: str | None) -> None:
    get_vector_store().delete_scope(repository_id, branch)
    get_keyword_index().delete_scope(repository_id, branch)
