"""Per-file analysis pipeline combining all extraction layers."""
from __future__ import annotations

import re

from ..rag.chunker import build_chunks, sha256
from ..schemas import FileAnalysis
from .api_extractor import extract_api
from .languages import TREE_SITTER_LANGS, classify_purpose, detect_language, is_test_file
from .model_extractor import extract_model_usages, extract_models
from .treesitter_extractor import extract


def _unused_imports(content: str, imports) -> list[str]:
    unused = []
    lines = content.split("\n")
    for imp in imports:
        if imp.source.endswith((".css", ".scss")):
            continue
        body = "\n".join(l for idx, l in enumerate(lines, 1) if idx != imp.line)
        for name in imp.names:
            if name and name != "*" and not re.search(rf"(?<![\w$]){re.escape(name)}(?![\w$])", body):
                unused.append(name)
    return unused


def analyze_file(path: str, content: str) -> FileAnalysis:
    language = detect_language(path)
    lines = content.split("\n")
    fa = FileAnalysis(
        path=path, language=language, size=len(content.encode("utf-8", "replace")), lines=len(lines),
        contentHash=sha256(content), purpose=classify_purpose(path), isTest=is_test_file(path),
    )
    if language in TREE_SITTER_LANGS:
        ex = extract(language, content)
        if ex is not None:
            fa.symbols, fa.imports, fa.exports, fa.parseErrors = ex.symbols, ex.imports, ex.exports, ex.has_errors
            exported = set(fa.exports)  # CommonJS: module.exports = { a, b } marks top-level a, b as exported
            for s in fa.symbols:
                if not s.parent and s.name in exported:
                    s.exported = True
            if language in ("javascript", "typescript", "tsx", "python"):
                fa.unusedImports = _unused_imports(content, fa.imports)
    fa.endpoints, fa.apiCalls, fa.mounts = extract_api(path, content, language)
    fa.models = extract_models(path, content, language)
    usages = extract_model_usages(content, language)
    for u in usages:
        enclosing = [s for s in fa.symbols if s.startLine <= u.line <= s.endLine and s.kind != "class"]
        if enclosing:
            s = min(enclosing, key=lambda s: s.endLine - s.startLine)
            u.symbol = f"{s.parent}.{s.name}" if s.parent else s.name
    fa.modelUsages = usages
    if fa.purpose in ("route", "source", "utility") and not fa.endpoints and fa.apiCalls:
        fa.purpose = "api-client"
    elif fa.endpoints and fa.purpose in ("source", "utility"):
        fa.purpose = "route"
    fa.chunks = build_chunks(fa, lines)
    return fa
