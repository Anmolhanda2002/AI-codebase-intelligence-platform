"""Layer 7: repository architecture graph.

Resolves imports to files, calls to symbols, routers to mount prefixes, client API calls to
server endpoints and code to database models. Every edge is labelled `verified` (resolved from
explicit syntax such as an import + matching export) or `inferred` (name-based heuristics).
Unresolvable internal imports produce `unresolved:` nodes rather than being dropped.
"""
from __future__ import annotations

import posixpath
import re
from collections import defaultdict

import networkx as nx

from ..schemas import Dependency, FileAnalysis, GraphEdge, GraphNode

JS_EXTS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"]
ALIAS_ROOTS = ["src/", "", "app/", "client/src/", "web/src/"]


def file_id(path: str) -> str:
    return f"file:{path}"


def sym_id(path: str, name: str, line: int) -> str:
    return f"sym:{path}#{name}@{line}"


def _package_name(spec: str) -> str:
    if spec.startswith("@"):
        return "/".join(spec.split("/")[:2])
    return spec.split("/")[0].split(".")[0] if not spec.startswith("node:") else spec


def _route_regex(path: str) -> re.Pattern[str]:
    parts = [p for p in path.strip("/").split("/") if p]
    rx = "".join("/[^/]+" if p.startswith(":") or p.startswith("{") else "/" + re.escape(p) for p in parts)
    return re.compile("^" + (rx or "/") + "/?$")


class GraphBuilder:
    def __init__(self, files: list[FileAnalysis], dependencies: list[Dependency] | None = None, repo_name: str = "repository"):
        self.files = {f.path: f for f in files}
        self.deps = dependencies or []
        self.repo_name = repo_name
        self.nodes: dict[str, GraphNode] = {}
        self.edges: dict[tuple[str, str, str], GraphEdge] = {}
        self.import_map: dict[str, dict[str, str]] = defaultdict(dict)  # file -> local name -> resolved file
        self.symbols_by_file: dict[str, dict[str, str]] = defaultdict(dict)  # file -> symbol name -> node id
        self.symbols_by_name: dict[str, list[str]] = defaultdict(list)
        self.models: dict[str, str] = {}
        self.unresolved = 0

    # ------------------------------------------------------------------ helpers
    def node(self, n: GraphNode) -> None:
        self.nodes.setdefault(n.id, n)

    def edge(self, source: str, target: str, etype: str, resolved: bool = True, confidence: str = "verified", **meta) -> None:
        if source == target:
            return
        key = (source, target, etype)
        if key not in self.edges:
            self.edges[key] = GraphEdge(source=source, target=target, type=etype, resolved=resolved, confidence=confidence, meta=meta)

    def resolve_import(self, from_path: str, spec: str, language: str) -> str | None:
        if language == "python":
            if spec.startswith("."):
                level = len(spec) - len(spec.lstrip("."))
                base = posixpath.dirname(from_path)
                for _ in range(level - 1):
                    base = posixpath.dirname(base)
                mod = spec.lstrip(".").replace(".", "/")
                cand = posixpath.join(base, mod) if mod else base
            else:
                cand = spec.replace(".", "/")
            for c in (cand + ".py", cand + "/__init__.py"):
                for root in ("", "src/", "app/"):
                    if root + c in self.files:
                        return root + c
            # suffix match for packages rooted in a sub-directory
            suffix = "/" + cand + ".py"
            matches = [p for p in self.files if p.endswith(suffix)]
            return matches[0] if len(matches) == 1 else None
        if spec.startswith("."):
            base = posixpath.normpath(posixpath.join(posixpath.dirname(from_path), spec))
            for ext in JS_EXTS:
                if base + ext in self.files:
                    return base + ext
            return None
        if spec.startswith(("@/", "~/")):
            rest = spec[2:]
            for root in ALIAS_ROOTS:
                for ext in JS_EXTS:
                    if root + rest + ext in self.files:
                        return root + rest + ext
            matches = [p for p in self.files if any(p.endswith("/" + rest + e) for e in JS_EXTS if e)]
            return matches[0] if len(matches) == 1 else None
        return None

    def _looks_internal(self, spec: str) -> bool:
        return spec.startswith((".", "@/", "~/", "/"))

    # ------------------------------------------------------------------ build
    def build(self) -> dict:
        self.node(GraphNode(id="repo", type="repository", label=self.repo_name))
        for path, fa in self.files.items():
            parts = path.split("/")
            parent = "repo"
            for i in range(1, len(parts)):
                did = "dir:" + "/".join(parts[:i])
                self.node(GraphNode(id=did, type="directory", label=parts[i - 1], filePath="/".join(parts[:i])))
                self.edge(parent, did, "CONTAINS")
                parent = did
            self.node(GraphNode(id=file_id(path), type="file", label=parts[-1], filePath=path,
                                meta={"language": fa.language, "purpose": fa.purpose, "lines": fa.lines, "isTest": fa.isTest}))
            self.edge(parent, file_id(path), "CONTAINS")
            for s in fa.symbols:
                sid = sym_id(path, f"{s.parent}.{s.name}" if s.parent else s.name, s.startLine)
                ntype = "class" if s.kind == "class" else ("component" if s.kind == "component" else
                        "function" if s.kind in ("function", "method") else s.kind)
                self.node(GraphNode(id=sid, type=ntype, label=f"{s.parent}.{s.name}" if s.parent else s.name,
                                    filePath=path, startLine=s.startLine, endLine=s.endLine,
                                    meta={"kind": s.kind, "exported": s.exported, "signature": s.signature}))
                self.edge(file_id(path), sid, "CONTAINS")
                if s.exported:
                    self.edge(file_id(path), sid, "EXPORTS")
                self.symbols_by_file[path].setdefault(s.name, sid)
                if s.parent:
                    self.symbols_by_file[path].setdefault(f"{s.parent}.{s.name}", sid)
                self.symbols_by_name[s.name].append(sid)
            for m in fa.models:
                mid = f"model:{m.name}"
                self.models[m.name] = mid
                self.node(GraphNode(id=mid, type="model", label=m.name, filePath=path, startLine=m.line, endLine=m.endLine,
                                    meta={"kind": m.kind, "collection": m.collection, "fields": [f.model_dump() for f in m.fields]}))
                self.edge(file_id(path), mid, "DEFINES_MODEL")
                if m.collection:
                    cid = f"collection:{m.collection}"
                    self.node(GraphNode(id=cid, type="collection", label=m.collection))
                    self.edge(mid, cid, "PERSISTS_TO")

        # model references between models
        for fa in self.files.values():
            for m in fa.models:
                for f in m.fields:
                    if f.ref and f.ref in self.models:
                        self.edge(self.models[m.name], self.models[f.ref], "REFERENCES", field=f.name)

        self._imports()
        self._calls_and_inheritance()
        endpoints = self._endpoints()
        self._model_usage()
        self._api_consumers(endpoints)
        self._external_deps()
        return self._result(endpoints)

    def _imports(self) -> None:
        for path, fa in self.files.items():
            for imp in fa.imports:
                target = self.resolve_import(path, imp.source, fa.language)
                if target:
                    self.edge(file_id(path), file_id(target), "IMPORTS", names=imp.names, line=imp.line)
                    for n in imp.names:
                        self.import_map[path][n] = target
                elif self._looks_internal(imp.source) or (fa.language == "python" and imp.source.startswith(".")):
                    uid = f"unresolved:{imp.source}"
                    self.node(GraphNode(id=uid, type="unresolved", label=imp.source, meta={"from": path}))
                    self.edge(file_id(path), uid, "IMPORTS", resolved=False, confidence="inferred", line=imp.line)
                    self.unresolved += 1
                else:
                    pkg = _package_name(imp.source)
                    pid = f"pkg:{pkg}"
                    self.node(GraphNode(id=pid, type="external", label=pkg))
                    self.edge(file_id(path), pid, "IMPORTS", line=imp.line)

    def _resolve_callee(self, path: str, callee: str) -> tuple[str | None, str]:
        parts = callee.split("(")[0].split(".")
        head, last = parts[0], parts[-1]
        local = self.symbols_by_file[path]
        if len(parts) == 1 and head in local:
            return local[head], "verified"
        if head in self.import_map[path]:
            target_file = self.import_map[path][head]
            tsyms = self.symbols_by_file[target_file]
            name = last if len(parts) > 1 else head
            if name in tsyms:
                return tsyms[name], "verified"
        if len(parts) > 1 and head in ("this", "self") and last in local:
            return local[last], "verified"
        cands = self.symbols_by_name.get(last, [])
        if len(cands) == 1 and len(last) > 3:
            return cands[0], "inferred"
        return None, ""

    def _calls_and_inheritance(self) -> None:
        for path, fa in self.files.items():
            for s in fa.symbols:
                sid = sym_id(path, f"{s.parent}.{s.name}" if s.parent else s.name, s.startLine)
                for c in s.calls:
                    target, conf = self._resolve_callee(path, c)
                    if target:
                        self.edge(sid, target, "CALLS", confidence=conf)
                for base in s.extends:
                    t, conf = self._resolve_callee(path, base)
                    if t:
                        self.edge(sid, t, "EXTENDS", confidence=conf)
                for iface in s.implements:
                    t, conf = self._resolve_callee(path, iface)
                    if t:
                        self.edge(sid, t, "IMPLEMENTS", confidence=conf)

    def _prefixes(self) -> dict[str, str]:
        """file -> mount prefix, following app.use('/x', router) through imports (depth-limited)."""
        prefix: dict[str, str] = {}
        for path, fa in self.files.items():
            for m in fa.mounts:
                target = self.import_map[path].get(m.target)
                if target:
                    prefix[target] = m.prefix
        for _ in range(3):
            changed = False
            for path, fa in self.files.items():
                if path in prefix:
                    for m in fa.mounts:
                        target = self.import_map[path].get(m.target)
                        if target and not prefix.get(target, "").startswith(prefix[path]):
                            prefix[target] = prefix[path].rstrip("/") + m.prefix
                            changed = True
            if not changed:
                break
        return prefix

    def _endpoints(self) -> list[dict]:
        prefixes = self._prefixes()
        out = []
        for path, fa in self.files.items():
            pre = prefixes.get(path, "")
            for e in fa.endpoints:
                full = (pre.rstrip("/") + ("" if e.path == "/" and pre else e.path)) or "/"
                eid = f"api:{e.method} {full}"
                self.node(GraphNode(id=eid, type="api", label=f"{e.method} {full}", filePath=path, startLine=e.line, endLine=e.line,
                                    meta={"method": e.method, "path": full, "localPath": e.path, "framework": e.framework,
                                          "auth": e.auth, "validation": e.validation, "middleware": e.middleware,
                                          "handlers": e.handlers}))
                self.edge(file_id(path), eid, "EXPOSES_ENDPOINT")
                for h in e.handlers:
                    if h.startswith("<"):
                        continue
                    t, conf = self._resolve_callee(path, h.rstrip("()"))
                    if t:
                        self.edge(eid, t, "CALLS", confidence=conf, role="handler")
                for mw in e.middleware:
                    if mw.startswith("<"):
                        continue
                    t, conf = self._resolve_callee(path, mw.rstrip("()"))
                    if t:
                        self.edge(eid, t, "REFERENCES", confidence=conf, role="middleware")
                out.append({"id": eid, "method": e.method, "path": full, "filePath": path, "line": e.line,
                            "framework": e.framework, "auth": e.auth, "validation": e.validation,
                            "handlers": e.handlers, "middleware": e.middleware})
        return out

    def _model_usage(self) -> None:
        for path, fa in self.files.items():
            for u in fa.modelUsages:
                if u.model not in self.models:
                    continue
                verified = u.model in self.import_map[path] or any(m.name == u.model for m in fa.models)
                src = file_id(path)
                if u.symbol and u.symbol in self.symbols_by_file[path]:
                    src = self.symbols_by_file[path][u.symbol]
                self.edge(src, self.models[u.model], "USES_MODEL", confidence="verified" if verified else "inferred",
                          operation=u.operation, line=u.line)

    def _api_consumers(self, endpoints: list[dict]) -> None:
        compiled = [(e, _route_regex(e["path"])) for e in endpoints]
        for path, fa in self.files.items():
            for c in fa.apiCalls:
                url = re.sub(r"^https?://[^/]+", "", c.path).split("?")[0]
                url = re.sub(r"^\$\{[^}]+\}|^:param", "", url)
                for e, rx in compiled:
                    if (e["method"] in (c.method, "ALL")) and rx.match(url):
                        src = file_id(path)
                        for s in fa.symbols:
                            if s.startLine <= c.line <= s.endLine and s.kind != "class":
                                src = sym_id(path, f"{s.parent}.{s.name}" if s.parent else s.name, s.startLine)
                        self.edge(src, e["id"], "REFERENCES", confidence="inferred", role="http-call", line=c.line)
                        break

    def _external_deps(self) -> None:
        for d in self.deps:
            pid = f"pkg:{d.name}"
            self.node(GraphNode(id=pid, type="external", label=d.name, meta={"version": d.version, "ecosystem": d.ecosystem}))
            self.nodes[pid].meta.update({"version": d.version, "ecosystem": d.ecosystem, "dev": d.dev})
            self.edge("repo", pid, "DEPENDS_ON", version=d.version, manifest=d.manifest)

    def _result(self, endpoints: list[dict]) -> dict:
        g = nx.DiGraph()
        for (s, t, et), e in self.edges.items():
            if et == "IMPORTS" and s.startswith("file:") and t.startswith("file:"):
                g.add_edge(s, t)
        cycles = []
        for comp in nx.strongly_connected_components(g):
            if len(comp) > 1:
                try:
                    cyc = nx.find_cycle(g.subgraph(comp))
                    cycles.append([u.removeprefix("file:") for u, _ in cyc])
                except nx.NetworkXNoCycle:
                    pass
            if len(cycles) >= 50:
                break
        indeg = sorted(((n, d) for n, d in g.in_degree()), key=lambda x: -x[1])[:15]
        used_pkgs = {t for (s, t, et) in self.edges if et == "IMPORTS" and t.startswith("pkg:")}
        unused_deps = [d.name for d in self.deps if not d.dev and f"pkg:{d.name}" not in used_pkgs
                       and d.ecosystem == "npm" and not d.name.startswith("@types/")]
        return {
            "nodes": [n.model_dump() for n in self.nodes.values()],
            "edges": [e.model_dump() for e in self.edges.values()],
            "endpoints": endpoints,
            "cycles": cycles,
            "metrics": {
                "files": len(self.files),
                "symbols": sum(len(f.symbols) for f in self.files.values()),
                "endpoints": len(endpoints),
                "models": len(self.models),
                "externalPackages": sum(1 for n in self.nodes.values() if n.type == "external"),
                "unresolvedImports": self.unresolved,
                "edges": len(self.edges),
                "mostImported": [{"file": n.removeprefix("file:"), "importers": d} for n, d in indeg if d > 0],
                "unusedDeclaredDependencies": unused_deps,
            },
        }
