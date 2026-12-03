"""Retrieval evaluation: precision@k, recall@k, MRR over a labelled dataset.

Usage (after indexing a repository):  python -m app.evaluation.runner <repositoryId> <branch>
"""
from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

from ..rag.retriever import hybrid_search

DATASET = Path(__file__).with_name("dataset.json")


async def evaluate(repository_id: str, branch: str, dataset: dict | None = None) -> dict:
    data = dataset or json.loads(DATASET.read_text())
    k = data.get("k", 5)
    rows = []
    for case in data["cases"]:
        items = await hybrid_search(case["query"], repository_id, branch, k=k)
        files = [i.payload["filePath"] for i in items]
        unique = list(dict.fromkeys(files))
        relevant = set(case["relevant"])
        hits = [f for f in unique if f in relevant]
        rank = next((n for n, f in enumerate(unique, 1) if f in relevant), None)
        rows.append({
            "id": case["id"], "precision": len(hits) / max(1, len(unique)), "recall": len(set(hits)) / len(relevant),
            "rr": 1 / rank if rank else 0.0, "top": unique[:k],
        })
    n = len(rows) or 1
    return {
        "k": k, "cases": rows,
        "precision_at_k": sum(r["precision"] for r in rows) / n,
        "recall_at_k": sum(r["recall"] for r in rows) / n,
        "mrr": sum(r["rr"] for r in rows) / n,
    }


if __name__ == "__main__":
    res = asyncio.run(evaluate(sys.argv[1], sys.argv[2]))
    print(json.dumps({k: v for k, v in res.items() if k != "cases"}, indent=2))
