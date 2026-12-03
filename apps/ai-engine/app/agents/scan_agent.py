"""Bug / Security / Performance analysis agents (LangGraph).

static_rules -> external_tools -> llm_review (optional) -> consolidate

LLM findings are accepted only if they cite an existing file and a line whose text matches the quoted
evidence; they are labelled evidenceType="ai_inferred".
"""
from __future__ import annotations

import hashlib
import re
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from ..analyzers.external import bandit_scan, osv_scan, semgrep_scan
from ..analyzers.rules import detect_unindexed_queries, global_auth_files, run_rules
from ..llm.factory import get_llm
from ..llm.base import LLMMessage
from ..parsers.deps import is_manifest, parse_manifest
from ..parsers.pipeline import analyze_file
from ..schemas import FileAnalysis, Finding
from .json_utils import extract_json, numbered
from .prompts import system_prompt

KIND_MAP = {"bugs": "bug", "security": "security", "performance": "performance"}
SEV_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
LLM_FILE_BUDGET = 6


class ScanState(TypedDict, total=False):
    kind: str
    files: dict[str, str]
    use_llm: bool
    analyses: list[FileAnalysis]
    findings: list[Finding]
    tools: dict[str, str]
    usage: dict


async def static_rules(state: ScanState) -> ScanState:
    files = state["files"]
    analyses = [analyze_file(p, c) for p, c in files.items()]
    kind = KIND_MAP[state["kind"]]
    gaf = global_auth_files(analyses, files)
    findings: list[Finding] = []
    for fa in analyses:
        findings.extend(run_rules(fa, files[fa.path], {kind}, gaf))
    if kind == "performance":
        findings.extend(detect_unindexed_queries(analyses, files))
    return {"analyses": analyses, "findings": findings, "tools": {"static-rules": "ok"}}


async def external_tools(state: ScanState) -> ScanState:
    tools = dict(state["tools"])
    findings = list(state["findings"])
    if state["kind"] == "security":
        deps = [d for p, c in state["files"].items() if is_manifest(p) for d in parse_manifest(p, c)]
        osv, err = await osv_scan(deps)
        findings += osv
        tools["osv.dev"] = err or f"ok ({len(deps)} dependencies checked)"
        b, err = bandit_scan(state["files"])
        findings += b
        tools["bandit"] = err or "ok"
        s, err = semgrep_scan(state["files"])
        findings += s
        tools["semgrep"] = err or "ok"
    return {"findings": findings, "tools": tools}


def _pick_files(state: ScanState) -> list[FileAnalysis]:
    counts: dict[str, int] = {}
    for f in state["findings"]:
        counts[f.filePath] = counts.get(f.filePath, 0) + 1
    prio = {"controller": 3, "route": 3, "service": 3, "middleware": 3, "component": 2, "model": 1}
    cands = [fa for fa in state["analyses"] if not fa.isTest and fa.language in ("javascript", "typescript", "tsx", "python", "go", "java")]
    cands.sort(key=lambda fa: -(prio.get(fa.purpose, 0) * 2 + counts.get(fa.path, 0) + len(fa.endpoints)))
    return cands[:LLM_FILE_BUDGET]


async def llm_review(state: ScanState) -> ScanState:
    llm = get_llm()
    tools = dict(state["tools"])
    if not state.get("use_llm") or llm is None:
        tools["llm-review"] = "skipped (no LLM provider configured)" if llm is None else "skipped"
        return {"tools": tools, "usage": {}}
    kind = KIND_MAP[state["kind"]]
    accepted: list[Finding] = []
    usage = {"inputTokens": 0, "outputTokens": 0}
    for fa in _pick_files(state):
        content = state["files"][fa.path]
        lines = content.split("\n")
        known = [f"line {f.line}: {f.title}" for f in state["findings"] if f.filePath == fa.path][:20]
        prompt = (
            f"Review this file for {kind} issues that static rules may have missed.\nFile: {fa.path}\n"
            f"Already reported by static rules (do not repeat): {known or 'none'}\n\n```\n{numbered(content, 500)}\n```\n\n"
            "Return ONLY JSON: {\"findings\": [{\"title\": str, \"line\": int, \"evidence\": \"exact text of that line\", "
            "\"severity\": \"critical|high|medium|low|info\", \"confidence\": \"high|medium|low\", \"category\": str, "
            "\"description\": str, \"why\": str, \"recommendation\": str, \"suggestedTest\": str, \"reproduction\": str}]}. "
            "Report at most 5 issues and only issues visible in this code. Return {\"findings\": []} if none."
        )
        try:
            text, u = await llm.complete(system_prompt("bug" if kind == "bug" else kind), [LLMMessage("user", prompt)], max_tokens=4000)
            usage["inputTokens"] += u.input_tokens
            usage["outputTokens"] += u.output_tokens
            data = extract_json(text)
        except Exception as e:  # provider errors must not abort the whole scan
            tools["llm-review"] = f"partial: {type(e).__name__}"
            continue
        for item in (data.get("findings", []) if isinstance(data, dict) else [])[:5]:
            try:
                line = int(item["line"])
                evidence = str(item.get("evidence", "")).strip()
            except (KeyError, ValueError, TypeError):
                continue
            if not (1 <= line <= len(lines)) or not evidence:
                continue
            # Evidence must match the cited line (allow +/-2 lines drift) or the finding is discarded.
            window = [l.strip() for l in lines[max(0, line - 3) : line + 2]]
            match = next((i for i, l in enumerate(window) if evidence[:60] and evidence[:60] in l), None)
            if match is None:
                continue
            line = max(1, line - 2) + match
            sev = item.get("severity", "low") if item.get("severity") in SEV_ORDER else "low"
            snippet = "\n".join(f"{i:>4} | {lines[i - 1]}" for i in range(max(1, line - 2), min(len(lines), line + 2) + 1))
            accepted.append(Finding(
                ruleId=f"ai.{kind}", kind=kind, category=str(item.get("category", "ai-review"))[:60],
                title=str(item.get("title", "AI-identified issue"))[:200], description=str(item.get("description", ""))[:2000],
                severity=sev, confidence=item.get("confidence") if item.get("confidence") in ("high", "medium", "low") else "low",
                filePath=fa.path, line=line, endLine=line, snippet=snippet, why=str(item.get("why", ""))[:1500],
                recommendation=str(item.get("recommendation", ""))[:2000], suggestedTest=str(item.get("suggestedTest", ""))[:2000],
                reproduction=str(item.get("reproduction", ""))[:1000], detectionMethod=f"llm:{llm.name}", evidenceType="ai_inferred",
                fingerprint=hashlib.sha1(f"ai.{kind}|{fa.path}|{re.sub(r'\\s+', ' ', lines[line - 1].strip())}|{item.get('title', '')[:40]}".encode(), usedforsecurity=False).hexdigest(),
            ))
    tools.setdefault("llm-review", f"ok ({len(accepted)} accepted)")
    return {"findings": state["findings"] + accepted, "tools": tools, "usage": usage}


async def consolidate(state: ScanState) -> ScanState:
    """Deduplicate by fingerprint and by (file, line, category); static evidence wins over AI inference."""
    best: dict[str, Finding] = {}
    loc: dict[tuple, str] = {}
    rank = {"verified": 0, "runtime_confirmed": 0, "static_analysis": 1, "ai_inferred": 2}
    for f in state["findings"]:
        key = (f.filePath, f.line, f.kind)
        if f.fingerprint in best:
            continue
        if key in loc and f.evidenceType == "ai_inferred":
            continue
        best[f.fingerprint] = f
        if key not in loc or rank[f.evidenceType] < rank[best[loc[key]].evidenceType]:
            loc[key] = f.fingerprint
    out = sorted(best.values(), key=lambda f: (SEV_ORDER[f.severity], f.filePath, f.line))
    return {"findings": out}


def _build():
    g = StateGraph(ScanState)
    for name, fn in (("static_rules", static_rules), ("external_tools", external_tools), ("llm_review", llm_review), ("consolidate", consolidate)):
        g.add_node(name, fn)
    g.add_edge(START, "static_rules")
    g.add_edge("static_rules", "external_tools")
    g.add_edge("external_tools", "llm_review")
    g.add_edge("llm_review", "consolidate")
    g.add_edge("consolidate", END)
    return g.compile()


SCAN_GRAPH = _build()


async def run_scan(kind: str, files: dict[str, str], use_llm: bool = True) -> dict:
    state = await SCAN_GRAPH.ainvoke({"kind": kind, "files": files, "use_llm": use_llm})
    return {"findings": [f.model_dump() for f in state["findings"]], "tools": state["tools"], "usage": state.get("usage", {})}
