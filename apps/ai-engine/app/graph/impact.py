"""Graph-traversal impact analysis.

The score is a transparent heuristic, NOT a calibrated probability:

    raw = 3*direct_dependents + 1*indirect_dependents + 5*affected_endpoints
          + 4*affected_models + 2*affected_frontend + 2*(target is exported/public)
    score = round(100 * (1 - exp(-raw / 25)))

risk = low (<25), medium (<50), high (<75), critical (>=75). Inferred edges count at half weight.
"""
from __future__ import annotations

import math
from collections import deque

# Edge types along which a change propagates backwards (dependent -> dependency).
PROPAGATING = {"IMPORTS", "CALLS", "USES_MODEL", "REFERENCES", "EXTENDS", "IMPLEMENTS"}
FRONTEND_HINTS = ("component", "page", "hook", "api-client")

FORMULA = ("raw = 3·direct + 1·indirect + 5·endpoints + 4·models + 2·frontend + 2·(public target); "
           "inferred relationships count half; score = 100·(1 − e^(−raw/25)). "
           "Thresholds: low <25, medium <50, high <75, critical ≥75. This is a structural heuristic, not a probability.")


def analyze_impact(nodes: list[dict], edges: list[dict], target: str, max_depth: int = 4) -> dict:
    by_id = {n["id"]: n for n in nodes}
    if target not in by_id:
        raise KeyError(target)
    reverse: dict[str, list[dict]] = {}
    contains_parent: dict[str, str] = {}
    for e in edges:
        if e["type"] in PROPAGATING:
            reverse.setdefault(e["target"], []).append(e)
        elif e["type"] == "CONTAINS" and e["source"].startswith("file:"):
            contains_parent[e["target"]] = e["source"]
        elif e["type"] == "DEFINES_MODEL":
            contains_parent.setdefault(e["target"], e["source"])

    start_nodes = [target]
    # A file change affects everything depending on the symbols/models it contains.
    if target.startswith("file:"):
        start_nodes += [e["target"] for e in edges if e["source"] == target and e["type"] in ("CONTAINS", "DEFINES_MODEL", "EXPOSES_ENDPOINT")]

    visited: dict[str, dict] = {}
    q: deque[tuple[str, int, list[str], str]] = deque((s, 0, [s], "verified") for s in start_nodes)
    seen = set(start_nodes)
    while q:
        nid, depth, path, conf = q.popleft()
        if depth >= max_depth:
            continue
        for e in reverse.get(nid, []):
            dep = e["source"]
            c = "verified" if conf == "verified" and e.get("confidence", "verified") == "verified" and e.get("resolved", True) else "inferred"
            if dep in seen:
                continue
            seen.add(dep)
            visited[dep] = {"id": dep, "distance": depth + 1, "via": e["type"], "confidence": c, "path": path + [dep]}
            q.append((dep, depth + 1, path + [dep], c))
        # Importers of the file that contains a reached symbol are affected too (inferred).
        parent = contains_parent.get(nid)
        if parent and nid != target and parent not in seen:
            for e in reverse.get(parent, []):
                if e["type"] == "IMPORTS" and e["source"] not in seen:
                    seen.add(e["source"])
                    visited[e["source"]] = {"id": e["source"], "distance": depth + 2, "via": "IMPORTS (container)",
                                            "confidence": "inferred", "path": path + [parent, e["source"]]}
                    q.append((e["source"], depth + 2, path + [parent, e["source"]], "inferred"))

    affected = []
    for v in visited.values():
        n = by_id.get(v["id"], {"id": v["id"], "type": "unknown", "label": v["id"]})
        affected.append({**v, "type": n.get("type"), "label": n.get("label"), "filePath": n.get("filePath"),
                         "startLine": n.get("startLine"), "purpose": (n.get("meta") or {}).get("purpose")})

    files: dict[str, dict] = {}
    for a in affected:
        fp = a.get("filePath")
        if fp and (fp not in files or a["distance"] < files[fp]["distance"]):
            files[fp] = {"filePath": fp, "distance": a["distance"], "confidence": a["confidence"]}
    file_meta = {n.get("filePath"): (n.get("meta") or {}) for n in nodes if n.get("type") == "file"}

    w = lambda a: 1.0 if a["confidence"] == "verified" else 0.5  # noqa: E731
    direct = [a for a in affected if a["distance"] == 1]
    indirect = [a for a in affected if a["distance"] > 1]
    endpoints = [a for a in affected if a["type"] == "api"]
    if by_id[target]["type"] == "api":
        endpoints.append({"id": target, "label": by_id[target]["label"], "confidence": "verified", "distance": 0})
    models = [a for a in affected if a["type"] == "model"]
    frontend = [f for f in files.values() if file_meta.get(f["filePath"], {}).get("purpose") in FRONTEND_HINTS
                or (f["filePath"] or "").endswith((".tsx", ".jsx", ".vue", ".svelte"))]
    tests = [f for f in files.values() if file_meta.get(f["filePath"], {}).get("isTest")]
    public = bool((by_id[target].get("meta") or {}).get("exported")) or by_id[target]["type"] in ("api", "model")

    raw = (3 * sum(map(w, direct)) + sum(map(w, indirect)) + 5 * sum(map(w, endpoints)) + 4 * sum(map(w, models))
           + 2 * len(frontend) + (2 if public else 0))
    score = round(100 * (1 - math.exp(-raw / 25)))
    risk = "low" if score < 25 else "medium" if score < 50 else "high" if score < 75 else "critical"

    return {
        "target": by_id[target],
        "score": score,
        "riskLevel": risk,
        "formula": FORMULA,
        "rawScore": round(raw, 2),
        "counts": {"direct": len(direct), "indirect": len(indirect), "endpoints": len(endpoints),
                   "models": len(models), "frontendFiles": len(frontend), "tests": len(tests), "files": len(files)},
        "affected": sorted(affected, key=lambda a: (a["distance"], a["label"] or "")),
        "affectedFiles": sorted(files.values(), key=lambda f: (f["distance"], f["filePath"])),
        "affectedEndpoints": [{"id": e["id"], "label": e["label"], "confidence": e["confidence"]} for e in endpoints],
        "affectedModels": [{"id": m["id"], "label": m["label"], "confidence": m["confidence"]} for m in models],
        "frontendFiles": frontend,
        "affectedTests": tests,
    }
