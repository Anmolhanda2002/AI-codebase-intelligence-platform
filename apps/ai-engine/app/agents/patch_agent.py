"""Fix Recommendation Agent: proposes search/replace edits, validates them, and emits a unified diff.

The agent never writes to the repository; the API applies approved patches in an isolated workspace.
"""
from __future__ import annotations

import difflib

from ..llm.base import LLMMessage
from ..llm.factory import require_llm
from ..parsers.languages import detect_language
from ..parsers.treesitter_extractor import syntax_errors
from .json_utils import extract_json, numbered
from .prompts import system_prompt


class PatchValidationError(ValueError):
    pass


def apply_edits(files: dict[str, str], edits: list[dict]) -> dict[str, str]:
    updated = dict(files)
    for e in edits:
        path, search, replace = e["filePath"], e["search"], e["replace"]
        if path not in updated:
            if search:
                raise PatchValidationError(f"Edit targets unknown file {path}")
            updated[path] = replace  # new file
            continue
        count = updated[path].count(search)
        if count == 0:
            raise PatchValidationError(f"Search text not found in {path}")
        if count > 1:
            raise PatchValidationError(f"Search text is ambiguous in {path} ({count} matches)")
        updated[path] = updated[path].replace(search, replace, 1)
    return updated


def unified_diff(before: dict[str, str], after: dict[str, str]) -> str:
    out = []
    for path in sorted(set(before) | set(after)):
        a, b = before.get(path, ""), after.get(path, "")
        if a == b:
            continue
        out.extend(difflib.unified_diff(
            a.splitlines(keepends=True), b.splitlines(keepends=True),
            fromfile=f"a/{path}" if path in before else "/dev/null", tofile=f"b/{path}",
        ))
    text = "".join(out)
    return text if text.endswith("\n") or not text else text + "\n"


def static_check(files: dict[str, str]) -> list[dict]:
    results = []
    for path, content in files.items():
        lang = detect_language(path)
        errs = syntax_errors(lang, content)
        results.append({"filePath": path, "language": lang, "syntaxErrorLines": errs, "ok": not errs})
    return results


async def generate_patch(finding: dict, files: dict[str, str], related: dict[str, str], instructions: str = "") -> dict:
    llm = require_llm()
    target = finding.get("filePath")
    if target not in files:
        raise PatchValidationError("The finding's file content was not provided")
    file_block = "\n\n".join(f"### {p}\n```\n{numbered(c, 700)}\n```" for p, c in files.items())
    rel = "\n\n".join(f"### {p}\n```\n{c[:3000]}\n```" for p, c in list(related.items())[:4]) or "(none)"
    prompt = (
        f"## Finding\nTitle: {finding.get('title')}\nSeverity: {finding.get('severity')}\nLocation: {target}:{finding.get('line')}\n"
        f"Description: {finding.get('description', '')}\nRecommendation: {finding.get('recommendation', '')}\n"
        f"{('User instructions: ' + instructions) if instructions else ''}\n\n## Files you may edit (line numbers are for reference only)\n{file_block}\n\n"
        f"## Related code (read-only)\n{rel}\n\n"
        "Propose the minimal, safe fix. Return ONLY JSON: {\"summary\": str, \"explanation\": str, \"risk\": \"low|medium|high\", "
        "\"edits\": [{\"filePath\": str, \"search\": \"exact existing text WITHOUT line numbers, unique in the file, including enough context\", "
        "\"replace\": \"new text\"}], \"testCode\": \"optional regression test\", \"testFilePath\": \"optional\"}. "
        "Each search string must match the file exactly once. Keep the existing code style."
    )
    text, usage = await llm.complete(system_prompt("bug"), [LLMMessage("user", prompt)], max_tokens=8000)
    data = extract_json(text)
    edits = data.get("edits") if isinstance(data, dict) else None
    if not edits:
        raise PatchValidationError("The model did not propose any edits")
    after = apply_edits(files, edits)
    diff = unified_diff(files, after)
    if not diff:
        raise PatchValidationError("The proposed edits do not change any file")
    changed = {p: after[p] for p in after if after[p] != files.get(p)}
    return {
        "summary": data.get("summary", ""), "explanation": data.get("explanation", ""), "risk": data.get("risk", "medium"),
        "edits": edits, "diff": diff, "filesChanged": sorted(changed),
        "before": {p: files.get(p, "") for p in changed}, "after": changed,
        "staticChecks": static_check(changed),
        "testCode": data.get("testCode", ""), "testFilePath": data.get("testFilePath", ""),
        "usage": {"inputTokens": usage.input_tokens, "outputTokens": usage.output_tokens, "provider": llm.name, "model": llm.model},
    }
