"""Test Generation Agent: writes tests in the repository's existing framework and style."""
from __future__ import annotations


import re

from ..llm.base import LLMMessage
from ..llm.factory import require_llm
from ..parsers.pipeline import analyze_file
from .json_utils import extract_json, numbered
from .prompts import system_prompt


def detect_framework(manifests: dict[str, str], file_path: str, existing_tests: dict[str, str]) -> str:
    blob = " ".join(manifests.values()) + " ".join(existing_tests.values())[:20000]
    if file_path.endswith(".py"):
        return "pytest"
    if "vitest" in blob:
        return "vitest"
    if "@playwright/test" in blob and "e2e" in file_path:
        return "playwright"
    if "jest" in blob:
        return "jest"
    if "mocha" in blob:
        return "mocha"
    return "vitest"


def suggest_test_path(file_path: str, framework: str, existing_tests: dict[str, str]) -> str:
    stem = re.sub(r"\.(t|j)sx?$|\.py$", "", file_path.rsplit("/", 1)[-1])
    if framework == "pytest":
        return f"tests/test_{stem}.py"
    ext = "ts" if file_path.endswith((".ts", ".tsx")) else "js"
    if existing_tests:
        sample = next(iter(existing_tests))
        directory = sample.rsplit("/", 1)[0] if "/" in sample else ""
        return f"{directory}/{stem}.test.{ext}".lstrip("/")
    return file_path.rsplit("/", 1)[0] + f"/{stem}.test.{ext}"


async def generate_tests(file_path: str, content: str, symbol: str | None, related: dict[str, str],
                         existing_tests: dict[str, str], manifests: dict[str, str], kinds: list[str]) -> dict:
    llm = require_llm()
    fa = analyze_file(file_path, content)
    targets = [s for s in fa.symbols if s.kind in ("function", "method", "component", "class") and (not symbol or s.name == symbol or f"{s.parent}.{s.name}" == symbol)]
    if symbol and not targets:
        raise ValueError(f"Symbol '{symbol}' was not found in {file_path}")
    framework = detect_framework(manifests, file_path, existing_tests)
    test_path = suggest_test_path(file_path, framework, existing_tests)
    style = "\n\n".join(f"// {p}\n{c[:3000]}" for p, c in list(existing_tests.items())[:2]) or "(no existing tests found)"
    rel = "\n\n".join(f"// {p}\n{c[:4000]}" for p, c in list(related.items())[:4]) or "(none)"
    prompt = (
        f"Framework: {framework}. Test file will be created at: {test_path}\nTest kinds requested: {', '.join(kinds)}\n"
        f"Target symbols: {', '.join(s.name for s in targets) or 'all exported functions'}\n\n"
        f"## Source under test ({file_path})\n```\n{numbered(content, 400)}\n```\n\n## Related code (imports)\n{rel}\n\n"
        f"## Existing test style\n{style}\n\n"
        "Import the module using a correct relative path from the test file location. Mock database models, network and filesystem.\n"
        "Return ONLY JSON: {\"tests\": [{\"title\": str, \"description\": str, \"sourceFunction\": str, \"type\": \"unit|integration|api|edge|regression\", "
        "\"expectedBehavior\": str, \"edgeCases\": [str], \"mocks\": [str]}], \"code\": \"complete test file content\", "
        "\"coverageGaps\": [str]}"
    )
    text, usage = await llm.complete(system_prompt("tests"), [LLMMessage("user", prompt)], max_tokens=8000)
    data = extract_json(text)
    if not isinstance(data, dict) or not data.get("code"):
        raise ValueError("The model did not return test code")
    return {
        "framework": framework, "testFilePath": test_path, "code": data["code"],
        "tests": data.get("tests", []), "coverageGaps": data.get("coverageGaps", []),
        "targets": [s.name for s in targets],
        "usage": {"inputTokens": usage.input_tokens, "outputTokens": usage.output_tokens, "provider": llm.name, "model": llm.model},
    }


def missing_coverage(analyses: list[dict], test_contents: dict[str, str]) -> list[dict]:
    """Deterministic gap report: exported functions never referenced by any test file."""
    blob = "\n".join(test_contents.values())
    gaps = []
    for fa in analyses:
        if fa.get("isTest"):
            continue
        for s in fa.get("symbols", []):
            if s["kind"] in ("function", "method", "component") and s.get("exported") and not re.search(rf"\b{re.escape(s['name'])}\b", blob):
                gaps.append({"filePath": fa["path"], "symbol": s["name"], "line": s["startLine"]})
    return gaps[:200]



