"""Branch comparison: structural diff of symbols, endpoints, models and dependencies + breaking-change heuristics."""
from __future__ import annotations

import hashlib
import json
import re

from ..llm.base import LLMMessage
from ..llm.factory import get_llm
from ..parsers.deps import is_manifest, parse_manifest
from ..parsers.languages import is_test_file
from ..parsers.pipeline import analyze_file
from .prompts import system_prompt


def _sym_map(content: str | None, path: str) -> dict[str, dict]:
    if content is None:
        return {}
    fa = analyze_file(path, content)
    lines = content.split("\n")
    out = {}
    for s in fa.symbols:
        key = f"{s.parent}.{s.name}" if s.parent else s.name
        body = "\n".join(lines[s.startLine - 1 : s.endLine])
        out[key] = {"name": key, "kind": s.kind, "params": s.params, "exported": s.exported, "line": s.startLine,
                    "hash": hashlib.sha1(re.sub(r"\s+", "", body).encode(), usedforsecurity=False).hexdigest()}
    return out


def _major(v: str) -> int | None:
    m = re.search(r"(\d+)", v or "")
    return int(m.group(1)) if m else None


def analyze_comparison(files: list[dict]) -> dict:
    """files: [{filename, status, additions, deletions, patch?, baseContent?, headContent?, previousFilename?}]"""
    added = [f["filename"] for f in files if f["status"] == "added"]
    deleted = [f["filename"] for f in files if f["status"] == "removed"]
    modified = [f["filename"] for f in files if f["status"] in ("modified", "changed")]
    renamed = [{"from": f.get("previousFilename"), "to": f["filename"]} for f in files if f["status"] == "renamed"]
    changed_functions, changed_apis, changed_fields, dep_changes, breaking = [], [], [], [], []

    for f in files:
        path = f["filename"]
        base, head = f.get("baseContent"), f.get("headContent")
        if f["status"] == "removed":
            base, head = base, None
        if f["status"] == "added":
            base = None
        if base is None and head is None:
            continue
        bs, hs = _sym_map(base, path), _sym_map(head, path)
        for k in sorted(set(bs) | set(hs)):
            b, h = bs.get(k), hs.get(k)
            if b and not h:
                changed_functions.append({"filePath": path, "symbol": k, "change": "removed", "kind": b["kind"]})
                if b["exported"]:
                    breaking.append({"type": "removed-export", "filePath": path, "detail": f"Exported {b['kind']} `{k}` was removed", "severity": "high"})
            elif h and not b:
                changed_functions.append({"filePath": path, "symbol": k, "change": "added", "kind": h["kind"]})
            elif b["hash"] != h["hash"]:
                changed_functions.append({"filePath": path, "symbol": k, "change": "modified", "kind": h["kind"]})
                if b["exported"] and re.sub(r"\s+", "", b["params"]) != re.sub(r"\s+", "", h["params"]):
                    breaking.append({"type": "signature-change", "filePath": path, "severity": "medium",
                                     "detail": f"Parameters of exported `{k}` changed: `{b['params']}` → `{h['params']}`"})
        ba = analyze_file(path, base) if base is not None else None
        ha = analyze_file(path, head) if head is not None else None
        be = {(e.method, e.path) for e in (ba.endpoints if ba else [])}
        he = {(e.method, e.path) for e in (ha.endpoints if ha else [])}
        for m, p in sorted(be - he):
            changed_apis.append({"filePath": path, "method": m, "path": p, "change": "removed"})
            breaking.append({"type": "removed-endpoint", "filePath": path, "detail": f"Endpoint {m} {p} removed (local path)", "severity": "high"})
        for m, p in sorted(he - be):
            changed_apis.append({"filePath": path, "method": m, "path": p, "change": "added"})
        bauth = {(e.method, e.path): e.auth for e in (ba.endpoints if ba else [])}
        for e in (ha.endpoints if ha else []):
            if bauth.get((e.method, e.path)) is True and not e.auth:
                breaking.append({"type": "auth-removed", "filePath": path, "severity": "critical",
                                 "detail": f"Authentication middleware no longer detected on {e.method} {e.path}"})
        bm = {m.name: {fl.name: fl for fl in m.fields} for m in (ba.models if ba else [])}
        hm = {m.name: {fl.name: fl for fl in m.fields} for m in (ha.models if ha else [])}
        for model in sorted(set(bm) | set(hm)):
            bf, hf = bm.get(model, {}), hm.get(model, {})
            for name in sorted(set(bf) | set(hf)):
                b, h = bf.get(name), hf.get(name)
                if b and not h:
                    changed_fields.append({"model": model, "field": name, "change": "removed", "filePath": path})
                    breaking.append({"type": "field-removed", "filePath": path, "severity": "high",
                                     "detail": f"{model}.{name} removed — existing documents/queries referencing it will break"})
                elif h and not b:
                    changed_fields.append({"model": model, "field": name, "change": "added", "filePath": path})
                    if h.required and not h.default:
                        breaking.append({"type": "required-field-added", "filePath": path, "severity": "medium",
                                         "detail": f"New required field {model}.{name} without default — existing records need a migration"})
                elif (b.type, b.required, tuple(b.enum)) != (h.type, h.required, tuple(h.enum)):
                    changed_fields.append({"model": model, "field": name, "change": "modified", "filePath": path,
                                           "before": b.model_dump(), "after": h.model_dump()})
                    if b.type != h.type or (set(b.enum) - set(h.enum)):
                        breaking.append({"type": "field-changed", "filePath": path, "severity": "medium",
                                         "detail": f"{model}.{name} type/enum changed ({b.type}{b.enum or ''} → {h.type}{h.enum or ''})"})
        if is_manifest(path):
            bd = {d.name: d.version for d in (parse_manifest(path, base) if base else [])}
            hd = {d.name: d.version for d in (parse_manifest(path, head) if head else [])}
            for n in sorted(set(bd) | set(hd)):
                if bd.get(n) != hd.get(n):
                    dep_changes.append({"name": n, "before": bd.get(n), "after": hd.get(n), "manifest": path})
                    if bd.get(n) and hd.get(n) and (_major(bd[n]) or 0) < (_major(hd[n]) or 0):
                        breaking.append({"type": "major-dependency-upgrade", "filePath": path, "severity": "medium",
                                         "detail": f"{n} major version {bd[n]} → {hd[n]}"})

    src_changed = [f["filename"] for f in files if f["status"] != "removed" and not is_test_file(f["filename"])
                   and re.search(r"\.(t|j)sx?$|\.py$|\.go$|\.java$", f["filename"])]
    tests_changed = [f["filename"] for f in files if is_test_file(f["filename"])]
    missing_tests = []
    for s in src_changed:
        stem = re.sub(r"\.[^.]+$", "", s.rsplit("/", 1)[-1])
        if not any(stem in t for t in tests_changed):
            missing_tests.append(s)
    risky = [f for f in changed_functions if f["change"] == "modified"]
    regressions = [{"filePath": f["filePath"], "symbol": f["symbol"], "reason": "Modified without a corresponding test change"}
                   for f in risky if f["filePath"] in missing_tests][:50]
    return {
        "addedFiles": added, "deletedFiles": deleted, "modifiedFiles": modified, "renamedFiles": renamed,
        "changedFunctions": changed_functions, "changedApis": changed_apis, "changedFields": changed_fields,
        "dependencyChanges": dep_changes, "breakingChanges": breaking, "missingTests": missing_tests,
        "potentialRegressions": regressions,
        "stats": {"files": len(files), "additions": sum(f.get("additions", 0) for f in files),
                  "deletions": sum(f.get("deletions", 0) for f in files)},
    }


async def summarize_comparison(base: str, head: str, analysis: dict, files: list[dict]) -> tuple[str | None, dict]:
    llm = get_llm()
    if llm is None:
        return None, {}
    patches = "\n\n".join(f"### {f['filename']} ({f['status']})\n```diff\n{(f.get('patch') or '')[:3000]}\n```" for f in files[:25])
    compact = {k: v for k, v in analysis.items() if k != "stats"}
    prompt = (f"Compare branch `{head}` against `{base}`.\n\n## Structural analysis (deterministic)\n```json\n{json.dumps(compact)[:12000]}\n```\n\n"
              f"## Diffs\n{patches}\n\nWrite a concise review: summary of changes, breaking changes and migration needs, "
              "regression risks, missing tests, and recommendation. Only reference files present above; label inferences.")
    text, u = await llm.complete(system_prompt("impact"), [LLMMessage("user", prompt)], max_tokens=4000)
    return text, {"inputTokens": u.input_tokens, "outputTokens": u.output_tokens, "provider": llm.name}
