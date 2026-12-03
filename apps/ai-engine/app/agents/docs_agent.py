"""Documentation Agent.

Deterministic sections (API reference, database schema, environment variables, module map, dependencies)
are generated directly from parsed code and always available. Narrative sections (overview, architecture,
onboarding) require an LLM and are grounded in retrieved chunks.
"""
from __future__ import annotations

import re

from ..llm.base import LLMMessage
from ..llm.factory import get_llm
from ..rag.retriever import build_context, hybrid_search
from .prompts import system_prompt

SECRET_VALUE = re.compile(r"(?i)(secret|password|token|key|credential)")

DOC_TYPES = ["readme", "architecture", "api", "database", "modules", "onboarding", "environment", "deployment"]


def api_reference(endpoints: list[dict]) -> str:
    if not endpoints:
        return "_No HTTP endpoints were detected._\n"
    rows = ["| Method | Path | Auth middleware | Validation | Handler | Defined in |", "|---|---|---|---|---|---|"]
    for e in sorted(endpoints, key=lambda e: (e["path"], e["method"])):
        rows.append(f"| `{e['method']}` | `{e['path']}` | {'yes' if e.get('auth') else '**not detected**'} | "
                    f"{'yes' if e.get('validation') else 'not detected'} | `{', '.join(e.get('handlers', [])) or '-'}` | "
                    f"`{e['filePath']}:{e['line']}` |")
    return "\n".join(rows) + "\n"


def database_schema(models: list[dict]) -> str:
    if not models:
        return "_No database models were detected._\n"
    out = []
    for m in models:
        out.append(f"### {m['name']}\n\nKind: {m['kind']} · Collection/table: `{m.get('collection', '')}` · Defined in `{m['filePath']}:{m['line']}`\n")
        out.append("| Field | Type | Required | Unique | Indexed | Enum | Ref | Default |\n|---|---|---|---|---|---|---|---|")
        for f in m.get("fields", []):
            out.append(f"| `{f['name']}` | {f.get('type', '')} | {'✓' if f.get('required') else ''} | {'✓' if f.get('unique') else ''} | "
                       f"{'✓' if f.get('index') else ''} | {', '.join(f.get('enum') or [])} | {f.get('ref') or ''} | {f.get('default') or ''} |")
        if m.get("indexes"):
            out.append("\nCompound indexes: " + "; ".join(f"`{{{i}}}`" for i in m["indexes"]))
        out.append("")
    return "\n".join(out)


def environment_variables(files: dict[str, str]) -> str:
    found: dict[str, set[str]] = {}
    for path, c in files.items():
        for m in re.finditer(r"process\.env\.([A-Z][A-Z0-9_]+)|process\.env\[['\"]([A-Z0-9_]+)['\"]\]|os\.(?:environ(?:\.get)?\(|getenv\()\s*['\"]([A-Z0-9_]+)|os\.environ\[['\"]([A-Z0-9_]+)", c):
            name = next(g for g in m.groups() if g)
            found.setdefault(name, set()).add(path)
        if path.rsplit("/", 1)[-1].startswith(".env.example") or path.endswith(".env.sample"):
            for line in c.splitlines():
                mm = re.match(r"\s*([A-Z][A-Z0-9_]+)\s*=", line)
                if mm:
                    found.setdefault(mm.group(1), set()).add(path)
    if not found:
        return "_No environment variables referenced in code were detected._\n"
    rows = ["| Variable | Sensitive | Referenced in |", "|---|---|---|"]
    for name in sorted(found):
        rows.append(f"| `{name}` | {'yes — never commit a value' if SECRET_VALUE.search(name) else ''} | "
                    f"{', '.join(f'`{p}`' for p in sorted(found[name])[:4])} |")
    return "\n".join(rows) + "\n\nValues are intentionally omitted.\n"


def module_map(analyses: list[dict]) -> str:
    by_purpose: dict[str, list[dict]] = {}
    for fa in analyses:
        by_purpose.setdefault(fa.get("purpose", "source"), []).append(fa)
    out = []
    for purpose in sorted(by_purpose):
        out.append(f"### {purpose.title()} ({len(by_purpose[purpose])})")
        for fa in sorted(by_purpose[purpose], key=lambda f: f["path"])[:60]:
            syms = ", ".join(f"`{s['name']}`" for s in fa.get("symbols", []) if s.get("exported"))[:300]
            out.append(f"- `{fa['path']}` ({fa['language']}, {fa['lines']} lines){(' — exports ' + syms) if syms else ''}")
        out.append("")
    return "\n".join(out)


def dependencies_section(deps: list[dict]) -> str:
    if not deps:
        return "_No dependency manifests detected._\n"
    rows = ["| Package | Version | Ecosystem | Dev | Manifest |", "|---|---|---|---|---|"]
    for d in sorted(deps, key=lambda d: (d["manifest"], d["name"])):
        rows.append(f"| `{d['name']}` | {d.get('version', '')} | {d['ecosystem']} | {'✓' if d.get('dev') else ''} | `{d['manifest']}` |")
    return "\n".join(rows) + "\n"


NARRATIVE_QUERIES = {
    "readme": "project purpose entry point main application setup scripts",
    "architecture": "application entry routes controllers services models middleware frontend api client",
    "onboarding": "entry point configuration scripts tests main modules",
    "deployment": "Dockerfile docker-compose deploy build start scripts environment ci workflow",
}


async def _narrative(doc_type: str, repository_id: str, branch: str, repo_name: str, facts: str) -> tuple[str, dict]:
    llm = get_llm()
    if llm is None:
        return ("> Narrative sections require an LLM provider. Configure LLM_PROVIDER and an API key in the AI engine to "
                "generate them; the reference sections below are generated directly from the code.\n"), {}
    items = await hybrid_search(NARRATIVE_QUERIES.get(doc_type, doc_type), repository_id, branch, k=14)
    context, _ = build_context(items, 40_000)
    instructions = {
        "readme": "Write the opening of a README.md: project description, key features, tech stack, and how to run it locally (only steps evidenced by the sources).",
        "architecture": "Write an architecture overview: components, layers, request lifecycle from frontend to database, and key design decisions. Include a mermaid flowchart.",
        "onboarding": "Write a developer onboarding guide: where to start reading, key modules, conventions, how to run tests, common tasks.",
        "deployment": "Write deployment documentation based only on evidence (Dockerfiles, CI, scripts). State clearly what is not present.",
    }[doc_type]
    prompt = (f"Repository: {repo_name} (branch {branch})\n\n## Sources\n{context}\n\n## Structural facts\n{facts}\n\n"
              f"{instructions}\nUse Markdown. Cite sources inline as [S#]. Do not include secret values.")
    text, u = await llm.complete(system_prompt("docs"), [LLMMessage("user", prompt)], max_tokens=6000)
    return text + "\n", {"inputTokens": u.input_tokens, "outputTokens": u.output_tokens, "provider": llm.name}


async def generate_documentation(doc_type: str, repository_id: str, branch: str, repo_name: str,
                                 analyses: list[dict], endpoints: list[dict], models: list[dict],
                                 deps: list[dict], files: dict[str, str]) -> dict:
    if doc_type not in DOC_TYPES:
        raise ValueError(f"Unknown documentation type: {doc_type}")
    usage: dict = {}
    facts = (f"{len(analyses)} files, {len(endpoints)} endpoints, {len(models)} models, {len(deps)} declared dependencies.\n"
             + "Endpoints: " + ", ".join(f"{e['method']} {e['path']}" for e in endpoints[:40]) + "\n"
             + "Models: " + ", ".join(m["name"] for m in models))
    title = {"readme": "README", "architecture": "Project Architecture", "api": "API Reference", "database": "Database Schema",
             "modules": "Module Documentation", "onboarding": "Developer Onboarding Guide", "environment": "Environment Variables",
             "deployment": "Deployment Guide"}[doc_type]
    parts = [f"# {title} — {repo_name}\n", f"_Generated by CodeMind AI from branch `{branch}`. Reference tables are extracted from source; narrative text is AI-generated and cites sources._\n"]
    if doc_type in NARRATIVE_QUERIES:
        text, usage = await _narrative(doc_type, repository_id, branch, repo_name, facts)
        parts.append(text)
    if doc_type in ("readme", "api", "architecture"):
        parts += ["## API Endpoints\n", api_reference(endpoints)]
    if doc_type in ("readme", "database", "architecture"):
        parts += ["## Database Models\n", database_schema(models)]
    if doc_type in ("modules", "architecture", "onboarding"):
        parts += ["## Modules\n", module_map(analyses)]
    if doc_type in ("environment", "deployment", "readme", "onboarding"):
        parts += ["## Environment Variables\n", environment_variables(files)]
    if doc_type in ("readme", "deployment", "modules"):
        parts += ["## Dependencies\n", dependencies_section(deps)]
    return {"title": title, "markdown": "\n".join(parts), "usage": usage, "llmUsed": bool(usage)}
