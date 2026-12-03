"""BM25 keyword index over chunks using SQLite FTS5 (identifier-aware tokens)."""
from __future__ import annotations

import os
import sqlite3
import threading
from functools import lru_cache

from ..config import get_settings
from ..embeddings.providers import code_tokens

STOPWORDS = {
    "the", "a", "an", "is", "are", "of", "to", "in", "and", "or", "for", "how", "what", "where", "does", "do",
    "this", "that", "it", "with", "on", "be", "which", "who", "why", "when", "all", "find", "show", "me", "explain",
    "i", "if", "my", "can", "you", "from", "by", "as", "at", "happens", "work", "works", "used", "use",
}


class KeywordIndex:
    def __init__(self, path: str):
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        with self.lock:
            self.conn.execute(
                "CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5("
                "id UNINDEXED, repository_id UNINDEXED, branch UNINDEXED, file_path, symbol_name, tokens, "
                "tokenize='unicode61')"
            )
            self.conn.commit()

    @staticmethod
    def _tokens(text: str, file_path: str, symbol: str) -> str:
        return " ".join(code_tokens(f"{file_path} {symbol} {text}"))

    def upsert(self, rows: list[tuple[str, str, str, str, str, str]]) -> None:
        """rows: (id, repository_id, branch, file_path, symbol_name, text)."""
        if not rows:
            return
        with self.lock:
            self.conn.executemany("DELETE FROM chunks WHERE id = ?", [(r[0],) for r in rows])
            self.conn.executemany(
                "INSERT INTO chunks (id, repository_id, branch, file_path, symbol_name, tokens) VALUES (?,?,?,?,?,?)",
                [(r[0], r[1], r[2], r[3], r[4], self._tokens(r[5], r[3], r[4])) for r in rows],
            )
            self.conn.commit()

    def delete_ids(self, ids: list[str]) -> None:
        if ids:
            with self.lock:
                self.conn.executemany("DELETE FROM chunks WHERE id = ?", [(i,) for i in ids])
                self.conn.commit()

    def delete_files(self, repository_id: str, branch: str, file_paths: list[str]) -> None:
        with self.lock:
            self.conn.executemany(
                "DELETE FROM chunks WHERE repository_id = ? AND branch = ? AND file_path = ?",
                [(repository_id, branch, p) for p in file_paths],
            )
            self.conn.commit()

    def delete_scope(self, repository_id: str, branch: str | None = None) -> None:
        with self.lock:
            if branch:
                self.conn.execute("DELETE FROM chunks WHERE repository_id = ? AND branch = ?", (repository_id, branch))
            else:
                self.conn.execute("DELETE FROM chunks WHERE repository_id = ?", (repository_id,))
            self.conn.commit()

    @staticmethod
    def build_query(query: str) -> str:
        toks = [t for t in dict.fromkeys(code_tokens(query)) if t not in STOPWORDS and len(t) > 1]
        return " OR ".join(f'"{t}"' for t in toks[:24])

    def search(self, query: str, repository_id: str, branch: str, limit: int = 30) -> list[tuple[str, float]]:
        fts = self.build_query(query)
        if not fts:
            return []
        with self.lock:
            try:
                rows = self.conn.execute(
                    "SELECT id, bm25(chunks, 0, 0, 0, 2.0, 4.0, 1.0) AS score FROM chunks "
                    "WHERE chunks MATCH ? AND repository_id = ? AND branch = ? ORDER BY score LIMIT ?",
                    (fts, repository_id, branch, limit),
                ).fetchall()
            except sqlite3.OperationalError:
                return []
        return [(r[0], -float(r[1])) for r in rows]


@lru_cache
def get_keyword_index() -> KeywordIndex:
    return KeywordIndex(get_settings().keyword_index_path)
