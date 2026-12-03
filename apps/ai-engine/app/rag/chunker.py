"""Multi-layer chunking: file summary, symbol, API, model and residual window chunks."""
from __future__ import annotations

import hashlib

from ..schemas import Chunk, FileAnalysis

MAX_SYMBOL_LINES = 160
WINDOW = 80
OVERLAP = 12
CLASS_HEADER_LINES = 40


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", "replace")).hexdigest()


def _mk(fa: FileAnalysis, ctype: str, name: str, start: int, end: int, body: str) -> Chunk:
    header = f"// {fa.path}:{start}-{end} [{ctype}{(' ' + name) if name else ''}] ({fa.language})\n"
    text = header + body
    return Chunk(key=f"{ctype}|{name}|{start}", chunkType=ctype, symbolName=name, startLine=start, endLine=end,
                 text=text, contentHash=sha256(text))


def build_chunks(fa: FileAnalysis, lines: list[str]) -> list[Chunk]:
    n = len(lines)
    chunks: list[Chunk] = []
    get = lambda s, e: "\n".join(lines[s - 1 : e])  # noqa: E731

    # Layer 1: file-level summary chunk
    sym_list = ", ".join(f"{s.kind} {s.name}" for s in fa.symbols[:60])
    imports = ", ".join(i.source for i in fa.imports[:40])
    summary = (
        f"File: {fa.path}\nLanguage: {fa.language}\nPurpose: {fa.purpose}\nLines: {fa.lines}\n"
        f"Imports: {imports or '-'}\nExports: {', '.join(fa.exports[:40]) or '-'}\nSymbols: {sym_list or '-'}\n"
        + (f"Endpoints: {', '.join(f'{e.method} {e.path}' for e in fa.endpoints)}\n" if fa.endpoints else "")
        + (f"Models: {', '.join(m.name for m in fa.models)}\n" if fa.models else "")
        + "---\n" + get(1, min(n, 30))
    )
    chunks.append(_mk(fa, "file", "", 1, min(n, 30) or 1, summary))

    covered = [False] * (n + 2)

    # Layer 2: symbols
    for s in fa.symbols:
        if s.kind in ("variable",) and s.endLine - s.startLine < 2:
            continue
        start, end = max(1, s.startLine), min(n, s.endLine)
        if end < start:
            continue
        name = f"{s.parent}.{s.name}" if s.parent else s.name
        if s.kind == "class" and end - start > MAX_SYMBOL_LINES:
            hdr_end = start + CLASS_HEADER_LINES
            chunks.append(_mk(fa, "symbol", name, start, hdr_end, (s.doc + "\n" if s.doc else "") + get(start, hdr_end)))
            for i in range(start, hdr_end + 1):
                covered[i] = True
            continue
        if end - start + 1 <= MAX_SYMBOL_LINES:
            chunks.append(_mk(fa, "symbol", name, start, end, (s.doc + "\n" if s.doc else "") + get(start, end)))
        else:
            ws = start
            while ws <= end:
                we = min(end, ws + MAX_SYMBOL_LINES - 1)
                chunks.append(_mk(fa, "symbol", name, ws, we, get(ws, we)))
                if we == end:
                    break
                ws = we - OVERLAP + 1
        for i in range(start, end + 1):
            covered[i] = True

    # Layer 3: API chunks
    for e in fa.endpoints:
        s, en = max(1, e.line - 2), min(n, e.line + 14)
        desc = (f"API endpoint {e.method} {e.path} ({e.framework})\nHandlers: {', '.join(e.handlers) or '-'}\n"
                f"Middleware: {', '.join(e.middleware) or '-'}\nAuth middleware detected: {e.auth}\n"
                f"Validation detected: {e.validation}\n---\n")
        chunks.append(_mk(fa, "api", f"{e.method} {e.path}", s, en, desc + get(s, en)))

    # Layer 4: model chunks
    for m in fa.models:
        fields = "\n".join(
            f"  - {f.name}: {f.type}{' required' if f.required else ''}{' unique' if f.unique else ''}"
            f"{' indexed' if f.index else ''}{(' enum=' + '|'.join(f.enum)) if f.enum else ''}{(' ref=' + f.ref) if f.ref else ''}"
            for f in m.fields
        )
        desc = f"Database model {m.name} ({m.kind}) collection/table: {m.collection}\nFields:\n{fields}\n---\n"
        s, en = m.line, min(n, max(m.endLine, m.line), m.line + MAX_SYMBOL_LINES)
        chunks.append(_mk(fa, "model", m.name, s, en, desc + get(s, en)))
        for i in range(s, en + 1):
            covered[i] = True

    # Residual windows for code not inside any symbol (top-level statements, config, docs)
    i = 1
    while i <= n:
        if covered[i] or not lines[i - 1].strip():
            i += 1
            continue
        j = i
        while j <= n and not covered[j] and j - i < WINDOW:
            j += 1
        body = get(i, j - 1)
        if sum(1 for l in body.split("\n") if l.strip()) >= 3:
            chunks.append(_mk(fa, "window", "", i, j - 1, body))
        i = j

    # Deduplicate identical chunk keys (e.g. overloaded names on the same line)
    seen: dict[str, Chunk] = {}
    for c in chunks:
        seen.setdefault(c.key, c)
    return list(seen.values())
