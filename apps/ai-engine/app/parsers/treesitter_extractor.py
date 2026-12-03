"""Tree-sitter based symbol / import / call extraction.

Produces Layer 1 (imports/exports) and Layer 2 (functions, classes, methods, interfaces,
types, params, return types, line ranges, call sites) data for each file.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache

from tree_sitter import Node

from ..schemas import ImportRef, Symbol

try:
    from tree_sitter_language_pack import get_parser as _get_parser
except Exception:  # pragma: no cover - dependency missing
    _get_parser = None

TS_LANG_NAME = {
    "typescript": "typescript", "tsx": "tsx", "javascript": "javascript", "python": "python",
    "go": "go", "java": "java", "rust": "rust", "ruby": "ruby", "php": "php", "csharp": "csharp",
    "kotlin": "kotlin",
}

# Generic definitions for languages without a dedicated walker: node type -> symbol kind
GENERIC_DEFS = {
    "function_declaration": "function", "method_declaration": "method", "function_item": "function",
    "class_declaration": "class", "interface_declaration": "interface", "struct_item": "class",
    "enum_declaration": "enum", "enum_item": "enum", "trait_item": "interface", "type_spec": "type",
    "method": "method", "class": "class", "module": "class", "function_definition": "function",
    "constructor_declaration": "method", "record_declaration": "class",
}

JS_FUNC_VALUES = {"arrow_function", "function_expression", "function", "generator_function"}


@lru_cache(maxsize=None)
def get_parser(lang: str):
    if _get_parser is None or lang not in TS_LANG_NAME:
        return None
    try:
        return _get_parser(TS_LANG_NAME[lang])
    except Exception:
        return None


def _text(node: Node | None, src: bytes) -> str:
    if node is None:
        return ""
    return src[node.start_byte : node.end_byte].decode("utf-8", "replace")


def _line(node: Node) -> int:
    return node.start_point[0] + 1


def _end_line(node: Node) -> int:
    return node.end_point[0] + 1


def _leading_comment(node: Node, src: bytes) -> str:
    prev = node.prev_named_sibling
    if prev is not None and prev.type == "comment" and node.start_point[0] - prev.end_point[0] <= 1:
        return _text(prev, src)[:500]
    return ""


@dataclass
class Extraction:
    symbols: list[Symbol] = field(default_factory=list)
    imports: list[ImportRef] = field(default_factory=list)
    exports: list[str] = field(default_factory=list)
    has_errors: bool = False


def _collect_calls(body: Node | None, src: bytes, lang: str) -> list[str]:
    if body is None:
        return []
    call_type = "call" if lang == "python" else "call_expression"
    seen: dict[str, None] = {}
    stack = [body]
    while stack:
        n = stack.pop()
        if n.type in (call_type, "method_invocation", "invocation_expression"):
            fn = n.child_by_field_name("function") or n.child_by_field_name("name") or n.child_by_field_name("method")
            if fn is not None:
                t = _text(fn, src)
                if len(t) <= 80 and "\n" not in t:
                    seen[t] = None
        stack.extend(reversed(n.named_children))
    return [c for c in seen if not c.startswith(("require", "console.", "print"))][:80]


def _is_external(spec: str, lang: str) -> bool:
    if lang == "python":
        return not spec.startswith(".")
    return not (spec.startswith(".") or spec.startswith("/") or spec.startswith("@/") or spec.startswith("~/"))


# ----------------------------------------------------------------- JS / TS walker

def _js_import(node: Node, src: bytes) -> ImportRef | None:
    source = node.child_by_field_name("source")
    if source is None:
        return None
    spec = _text(source, src).strip("'\"`")
    names: list[str] = []
    for n in node.named_children:
        if n.type == "import_clause":
            for c in n.named_children:
                if c.type == "identifier":
                    names.append(_text(c, src))
                elif c.type == "named_imports":
                    for s in c.named_children:
                        if s.type == "import_specifier":
                            alias = s.child_by_field_name("alias") or s.child_by_field_name("name")
                            names.append(_text(alias, src))
                elif c.type == "namespace_import":
                    ids = [x for x in c.named_children if x.type == "identifier"]
                    if ids:
                        names.append(_text(ids[-1], src))
    return ImportRef(source=spec, names=names, line=_line(node), external=_is_external(spec, "javascript"))


def _require_from_declarator(decl: Node, src: bytes) -> ImportRef | None:
    value = decl.child_by_field_name("value")
    if value is None or value.type != "call_expression":
        return None
    fn = value.child_by_field_name("function")
    if fn is None or _text(fn, src) != "require":
        return None
    args = value.child_by_field_name("arguments")
    if args is None or not args.named_children or args.named_children[0].type != "string":
        return None
    spec = _text(args.named_children[0], src).strip("'\"`")
    name_node = decl.child_by_field_name("name")
    names: list[str] = []
    if name_node is not None:
        if name_node.type == "identifier":
            names = [_text(name_node, src)]
        else:
            names = re.findall(r"[A-Za-z_$][\w$]*", _text(name_node, src))
    return ImportRef(source=spec, names=names, line=_line(decl), external=_is_external(spec, "javascript"))


def _js_func_symbol(name: str, kind: str, node: Node, fn: Node, src: bytes, lang: str, exported: bool,
                    parent: str | None, doc_node: Node) -> Symbol:
    params = _text(fn.child_by_field_name("parameters") or fn.child_by_field_name("parameter"), src)
    ret = _text(fn.child_by_field_name("return_type"), src).lstrip(":").strip()
    if kind == "function" and lang in ("tsx", "javascript") and name[:1].isupper():
        kind = "component"
    first_line = _text(node, src).split("\n", 1)[0][:200]
    return Symbol(
        name=name, kind=kind, startLine=_line(node), endLine=_end_line(node), signature=first_line,
        params=params[:300], returnType=ret[:200], exported=exported, parent=parent,
        calls=_collect_calls(fn.child_by_field_name("body"), src, lang), doc=_leading_comment(doc_node, src),
    )


def _unwrap_func_value(value: Node | None) -> Node | None:
    """Returns the function node for `x = () => {}` or `x = wrapper(async () => {})`."""
    if value is None:
        return None
    if value.type in JS_FUNC_VALUES:
        return value
    if value.type == "call_expression":
        args = value.child_by_field_name("arguments")
        if args is not None:
            for a in args.named_children:
                if a.type in JS_FUNC_VALUES:
                    return a
    return None


def _walk_js(root: Node, src: bytes, lang: str, out: Extraction) -> None:
    def class_symbol(node: Node, exported: bool, doc_node: Node) -> None:
        name = _text(node.child_by_field_name("name"), src) or "<anonymous>"
        extends: list[str] = []
        implements: list[str] = []
        for c in node.named_children:
            if c.type == "class_heritage":
                for h in c.named_children:
                    names = re.findall(r"[A-Za-z_$][\w$.]*", _text(h, src))
                    if h.type == "extends_clause":
                        extends += [n for n in names if n != "extends"][:1]
                    elif h.type == "implements_clause":
                        implements += [n for n in names if n != "implements"]
                if not c.named_children:  # plain JS: class A extends B
                    extends += [n for n in re.findall(r"[A-Za-z_$][\w$.]*", _text(c, src)) if n != "extends"][:1]
        out.symbols.append(Symbol(
            name=name, kind="class", startLine=_line(node), endLine=_end_line(node),
            signature=_text(node, src).split("\n", 1)[0][:200], exported=exported,
            extends=extends, implements=implements, doc=_leading_comment(doc_node, src),
        ))
        body = node.child_by_field_name("body")
        for m in body.named_children if body is not None else []:
            if m.type == "method_definition":
                mname = _text(m.child_by_field_name("name"), src)
                out.symbols.append(_js_func_symbol(mname, "method", m, m, src, lang, exported, name, m))
            elif m.type in ("public_field_definition", "field_definition"):
                fn = _unwrap_func_value(m.child_by_field_name("value"))
                if fn is not None:
                    mname = _text(m.child_by_field_name("name") or m.child_by_field_name("property"), src)
                    out.symbols.append(_js_func_symbol(mname, "method", m, fn, src, lang, exported, name, m))

    def declaration(node: Node, exported: bool, doc_node: Node, top: bool) -> None:
        t = node.type
        if t in ("function_declaration", "generator_function_declaration"):
            name = _text(node.child_by_field_name("name"), src)
            out.symbols.append(_js_func_symbol(name, "function", node, node, src, lang, exported, None, doc_node))
            if exported:
                out.exports.append(name)
        elif t in ("class_declaration", "abstract_class_declaration", "class"):
            class_symbol(node, exported, doc_node)
            if exported:
                out.exports.append(_text(node.child_by_field_name("name"), src))
        elif t in ("lexical_declaration", "variable_declaration"):
            for d in node.named_children:
                if d.type != "variable_declarator":
                    continue
                req = _require_from_declarator(d, src)
                if req is not None:
                    out.imports.append(req)
                    continue
                name_node = d.child_by_field_name("name")
                name = _text(name_node, src)
                fn = _unwrap_func_value(d.child_by_field_name("value"))
                if fn is not None and name_node is not None and name_node.type == "identifier":
                    out.symbols.append(_js_func_symbol(name, "function", node, fn, src, lang, exported, None, doc_node))
                elif top and (exported or name.isupper()) and name_node is not None and name_node.type == "identifier":
                    out.symbols.append(Symbol(
                        name=name, kind="variable", startLine=_line(node), endLine=_end_line(node),
                        signature=_text(node, src).split("\n", 1)[0][:200], exported=exported,
                        calls=_collect_calls(d.child_by_field_name("value"), src, lang),
                    ))
                if exported and name_node is not None and name_node.type == "identifier":
                    out.exports.append(name)
        elif t in ("interface_declaration", "type_alias_declaration", "enum_declaration"):
            kind = {"interface_declaration": "interface", "type_alias_declaration": "type", "enum_declaration": "enum"}[t]
            name = _text(node.child_by_field_name("name"), src)
            ext = []
            for c in node.named_children:
                if c.type == "extends_type_clause":
                    ext = re.findall(r"[A-Za-z_$][\w$.]*", _text(c, src).replace("extends", ""))
            out.symbols.append(Symbol(
                name=name, kind=kind, startLine=_line(node), endLine=_end_line(node),
                signature=_text(node, src).split("\n", 1)[0][:200], exported=exported, extends=ext,
                doc=_leading_comment(doc_node, src),
            ))
            if exported:
                out.exports.append(name)

    for node in root.named_children:
        t = node.type
        if t == "import_statement":
            imp = _js_import(node, src)
            if imp:
                out.imports.append(imp)
        elif t == "export_statement":
            decl = node.child_by_field_name("declaration")
            if decl is not None:
                declaration(decl, True, node, True)
                continue
            value = node.child_by_field_name("value")
            txt = _text(node, src)
            if value is not None:
                fn = _unwrap_func_value(value)
                if fn is not None:
                    out.symbols.append(_js_func_symbol("default", "function", node, fn, src, lang, True, None, node))
                out.exports.append("default")
                continue
            src_node = node.child_by_field_name("source")
            for c in node.named_children:
                if c.type == "export_clause":
                    for s in c.named_children:
                        alias = s.child_by_field_name("alias") or s.child_by_field_name("name")
                        out.exports.append(_text(alias, src))
            if src_node is not None:
                spec = _text(src_node, src).strip("'\"`")
                out.imports.append(ImportRef(source=spec, names=[], line=_line(node), external=_is_external(spec, lang)))
            elif "export *" in txt:
                pass
        elif t == "expression_statement":
            txt = _text(node, src)
            m = re.match(r"(module\.)?exports(\.(\w+))?\s*=", txt)
            if m:
                out.exports.append(m.group(3) or "default")
                if not m.group(3):
                    out.exports.extend(re.findall(r"\b(\w+)\s*[,}]", txt.split("=", 1)[1])[:30])
        else:
            declaration(node, False, node, True)


# ----------------------------------------------------------------- Python walker

def _walk_python(root: Node, src: bytes, out: Extraction) -> None:
    def visit(node: Node, parent_class: str | None, top: bool) -> None:
        for child in node.named_children:
            n = child
            decorators: list[str] = []
            if n.type == "decorated_definition":
                decorators = [_text(d, src) for d in n.named_children if d.type == "decorator"]
                n = n.child_by_field_name("definition") or n
            if n.type == "function_definition":
                name = _text(n.child_by_field_name("name"), src)
                body = n.child_by_field_name("body")
                doc = ""
                if body is not None and body.named_children and body.named_children[0].type in ("expression_statement", "docstring"):
                    first = _text(body.named_children[0], src)
                    if first.startswith(('"""', "'''", '"', "'")):
                        doc = first[:500]
                out.symbols.append(Symbol(
                    name=name, kind="method" if parent_class else "function",
                    startLine=_line(child), endLine=_end_line(child),
                    signature=(decorators[0] + " " if decorators else "") + _text(n, src).split("\n", 1)[0][:200],
                    params=_text(n.child_by_field_name("parameters"), src)[:300],
                    returnType=_text(n.child_by_field_name("return_type"), src)[:200],
                    exported=top and not name.startswith("_"), parent=parent_class,
                    calls=_collect_calls(body, src, "python"), doc=doc,
                ))
                if top and not name.startswith("_"):
                    out.exports.append(name)
            elif n.type == "class_definition":
                name = _text(n.child_by_field_name("name"), src)
                supers = re.findall(r"[A-Za-z_][\w.]*", _text(n.child_by_field_name("superclasses"), src))
                out.symbols.append(Symbol(
                    name=name, kind="class", startLine=_line(child), endLine=_end_line(child),
                    signature=_text(n, src).split("\n", 1)[0][:200], exported=top and not name.startswith("_"),
                    extends=supers,
                ))
                if top and not name.startswith("_"):
                    out.exports.append(name)
                body = n.child_by_field_name("body")
                if body is not None:
                    visit(body, name, False)
            elif n.type == "import_statement" and top:
                for c in n.named_children:
                    mod = _text(c.child_by_field_name("name") if c.type == "aliased_import" else c, src)
                    alias = _text(c.child_by_field_name("alias"), src) if c.type == "aliased_import" else mod.split(".")[-1]
                    out.imports.append(ImportRef(source=mod, names=[alias], line=_line(n), external=True))
            elif n.type == "import_from_statement" and top:
                mod = _text(n.child_by_field_name("module_name"), src)
                names = []
                for c in n.named_children[1:]:
                    if c.type == "aliased_import":
                        names.append(_text(c.child_by_field_name("alias"), src))
                    elif c.type in ("dotted_name", "identifier"):
                        names.append(_text(c, src))
                out.imports.append(ImportRef(source=mod, names=names, line=_line(n), external=not mod.startswith(".")))
            elif n.type == "expression_statement" and top:
                txt = _text(n, src)
                m = re.match(r"([A-Z][A-Z0-9_]*)\s*(:[^=]+)?=", txt)
                if m:
                    out.symbols.append(Symbol(name=m.group(1), kind="variable", startLine=_line(n),
                                              endLine=_end_line(n), signature=txt.split("\n", 1)[0][:200], exported=True))

    visit(root, None, True)


# ----------------------------------------------------------------- generic walker

def _walk_generic(root: Node, src: bytes, lang: str, out: Extraction) -> None:
    stack: list[tuple[Node, str | None]] = [(root, None)]
    while stack:
        node, parent = stack.pop()
        kind = GENERIC_DEFS.get(node.type)
        next_parent = parent
        if kind:
            name_node = node.child_by_field_name("name")
            if name_node is not None:
                name = _text(name_node, src)
                if kind == "function" and parent:
                    kind = "method"
                out.symbols.append(Symbol(
                    name=name, kind=kind, startLine=_line(node), endLine=_end_line(node),
                    signature=_text(node, src).split("\n", 1)[0][:200], parent=parent,
                    params=_text(node.child_by_field_name("parameters"), src)[:300],
                    exported=name[:1].isupper() if lang == "go" else True,
                    calls=_collect_calls(node.child_by_field_name("body"), src, lang),
                ))
                if kind in ("class", "interface"):
                    next_parent = name
        if node.type in ("import_declaration", "import_spec", "use_declaration", "using_directive"):
            spec = re.sub(r"^(import|use|using)\s+", "", _text(node, src)).strip().strip(";").strip('"')
            if spec and "\n" not in spec:
                out.imports.append(ImportRef(source=spec, names=[], line=_line(node), external=True))
        for c in reversed(node.named_children):
            stack.append((c, next_parent))


def extract(lang: str, content: str) -> Extraction | None:
    parser = get_parser(lang)
    if parser is None:
        return None
    src = content.encode("utf-8", "replace")
    tree = parser.parse(src)
    out = Extraction(has_errors=tree.root_node.has_error)
    if lang in ("typescript", "tsx", "javascript"):
        _walk_js(tree.root_node, src, lang, out)
    elif lang == "python":
        _walk_python(tree.root_node, src, out)
    else:
        _walk_generic(tree.root_node, src, lang, out)
    out.exports = list(dict.fromkeys(e for e in out.exports if e))
    out.symbols.sort(key=lambda s: (s.startLine, s.endLine))
    return out


def syntax_errors(lang: str, content: str) -> list[int]:
    """Lines containing syntax errors (used to statically check generated patches)."""
    parser = get_parser(lang)
    if parser is None:
        return []
    tree = parser.parse(content.encode("utf-8", "replace"))
    lines: list[int] = []
    stack = [tree.root_node]
    while stack:
        n = stack.pop()
        if n.type == "ERROR" or n.is_missing:
            lines.append(n.start_point[0] + 1)
        elif n.has_error:
            stack.extend(n.children)
    return sorted(set(lines))
