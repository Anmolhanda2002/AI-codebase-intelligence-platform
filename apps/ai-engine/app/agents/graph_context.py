"""Cached architecture graph per repository/branch, used to add relationship facts to agent context.

The authoritative graph is persisted by the API service in MongoDB; this is a derived cache written
when the graph is built so agents can expand retrieval results without another round trip.
"""
from __future__ import annotations

import json
import os
import re
from functools import lru_cache
from pathlib import Path

from ..config import get_settings


def _path(repository_id: str, branch: str) -> Path:
    safe = re.sub(r"[^\w.-]", "_", f"{repository_id}__{branch}")
    base = Path(os.path.dirname(os.path.abspath(get_settings().keyword_index_path))) / "graphs"
    base.mkdir(parents=True, exist_ok=True)
    return base / f"{safe}.json"


def save_graph(repository_id: str, branch: str, graph: dict) -> None:
    data = {"nodes": graph["nodes"], "edges": graph["edges"], "endpoints": graph.get("endpoints", [])}
    _path(repository_id, branch).write_text(json.dumps(data), encoding="utf-8")
    load_graph.cache_clear()


def delete_graph(repository_id: str, branch: str | None) -> None:
    if branch:
        _path(repository_id, branch).unlink(missing_ok=True)
    else:
        for p in _path(repository_id, "x").parent.glob(re.sub(r"[^\w.-]", "_", repository_id) + "__*.json"):
            p.unlink(missing_ok=True)
    load_graph.cache_clear()


@lru_cache(maxsize=32)
def load_graph(repository_id: str, branch: str) -> dict | None:
    p = _path(repository_id, branch)
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8"))


def _label(n: dict) -> str:
    loc = f" ({n['filePath']}:{n['startLine']})" if n.get("filePath") and n.get("startLine") else (f" ({n['filePath']})" if n.get("filePath") else "")
    return f"{n['type']} {n['label']}{loc}"


def relationship_facts(repository_id: str, branch: str, question: str, file_paths: list[str], symbols: list[str],
                       limit: int = 60) -> list[str]:
    g = load_graph(repository_id, branch)
    if not g:
        return []
    nodes = {n["id"]: n for n in g["nodes"]}
    interesting_types = {"CALLS", "USES_MODEL", "REFERENCES", "EXPOSES_ENDPOINT", "EXTENDS", "IMPLEMENTS", "PERSISTS_TO"}
    q_words = set(re.findall(r"[A-Za-z_][\w]{2,}", question))
    focus: set[str] = set()
    for n in g["nodes"]:
        if n["type"] in ("model", "api", "function", "class", "component") and n["label"].split(".")[-1] in q_words:
            focus.add(n["id"])
        elif n["type"] == "api" and any(w.lower() in n["label"].lower() for w in q_words if len(w) > 3):
            focus.add(n["id"])
    for n in g["nodes"]:
        if n.get("filePath") in file_paths and n["type"] not in ("file", "directory") and n["label"].split(".")[-1] in symbols:
            focus.add(n["id"])
    facts: list[str] = []
    for e in g["edges"]:
        if e["type"] not in interesting_types:
            continue
        if e["source"] in focus or e["target"] in focus:
            s, t = nodes.get(e["source"]), nodes.get(e["target"])
            if not s or not t:
                continue
            facts.append(f"- [{e.get('confidence', 'verified')}] {_label(s)} --{e['type']}--> {_label(t)}")
        if len(facts) >= limit:
            break
    # Second hop for models/APIs: which endpoints reach the functions that use a focused model
    model_ids = {f for f in focus if f.startswith("model:")}
    if model_ids:
        users = {e["source"] for e in g["edges"] if e["type"] == "USES_MODEL" and e["target"] in model_ids}
        callers = [e for e in g["edges"] if e["type"] == "CALLS" and e["target"] in users]
        for e in callers[:30]:
            s, t = nodes.get(e["source"]), nodes.get(e["target"])
            if s and t:
                facts.append(f"- [{e.get('confidence', 'verified')}] {_label(s)} --CALLS--> {_label(t)}")
        # endpoints that reach model users through one more call hop
        second = {e["source"] for e in callers}
        for e in g["edges"]:
            if e["type"] == "CALLS" and e["target"] in second and e["source"].startswith("api:"):
                s, t = nodes.get(e["source"]), nodes.get(e["target"])
                if s and t:
                    facts.append(f"- [{e.get('confidence', 'verified')}] {_label(s)} --CALLS--> {_label(t)}")
    return list(dict.fromkeys(facts))[:limit]
