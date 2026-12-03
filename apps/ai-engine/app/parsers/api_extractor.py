"""Layer 3: API intelligence — route definitions, mounts and client-side API calls."""
from __future__ import annotations

import re

from ..schemas import ApiCall, Endpoint, Mount

HTTP = "get|post|put|patch|delete|options|head|all"
ROUTE_CALL = re.compile(rf"\b([A-Za-z_$][\w$]*)\.({HTTP})\s*\(\s*(['\"`])([^'\"`]*)\3")
ROUTE_CHAIN = re.compile(r"\b([A-Za-z_$][\w$]*)\.route\s*\(\s*(['\"`])([^'\"`]+)\2\s*\)")
CHAIN_METHOD = re.compile(rf"\.({HTTP})\s*\(")
MOUNT = re.compile(r"\b([A-Za-z_$][\w$]*)\.(use|register)\s*\(\s*(['\"`])([^'\"`]+)\3\s*,\s*([^)]+)\)")
FASTAPI_ROUTE = re.compile(rf"@\s*([A-Za-z_][\w]*)\.({HTTP})\s*\(\s*['\"]([^'\"]*)['\"](.*)$")
FLASK_ROUTE = re.compile(r"@\s*([A-Za-z_][\w]*)\.route\s*\(\s*['\"]([^'\"]+)['\"](.*)$")
INCLUDE_ROUTER = re.compile(r"\.include_router\s*\(\s*([\w.]+)\s*(?:,.*?prefix\s*=\s*['\"]([^'\"]+)['\"])?")
NEST_CONTROLLER = re.compile(r"@Controller\s*\(\s*(?:['\"`]([^'\"`]*)['\"`])?")
NEST_ROUTE = re.compile(r"@(Get|Post|Put|Patch|Delete|Options|Head|All)\s*\(\s*(?:['\"`]([^'\"`]*)['\"`])?")
NEXT_HANDLER = re.compile(r"export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b")
FETCH_CALL = re.compile(r"\bfetch\s*\(\s*(['\"`])([^'\"`]+)\1(.{0,200})", re.S)

ROUTER_RECEIVERS = {"app", "router", "server", "routes", "route", "r", "api_router", "fastify", "instance"}
CLIENT_RECEIVERS = re.compile(r"^(axios|http|https|client|apiClient|api|request|ky|superagent|\$http|httpClient|instance|fetcher|got)$", re.I)
AUTH_RX = re.compile(r"auth|protect|require(User|Login|Role|Admin)|verify(Token|Jwt)|jwt|isLoggedIn|ensure|passport|guard|current_user|login_required|permission", re.I)
VALIDATION_RX = re.compile(r"validat|celebrate|zod|joi|yup|schema|checkSchema|body\(|param\(|query\(", re.I)


def _match_paren(src: str, open_idx: int, limit: int = 4000) -> int:
    depth = 0
    quote = ""
    i = open_idx
    end = min(len(src), open_idx + limit)
    while i < end:
        ch = src[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = ""
        elif ch in "'\"`":
            quote = ch
        elif ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return end


def _split_args(args: str) -> list[str]:
    parts, depth, cur, quote = [], 0, [], ""
    for ch in args:
        if quote:
            cur.append(ch)
            if ch == quote:
                quote = ""
            continue
        if ch in "'\"`":
            quote = ch
        elif ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    if "".join(cur).strip():
        parts.append("".join(cur).strip())
    return parts


def _arg_name(arg: str) -> str:
    arg = arg.strip()
    if "=>" in arg or arg.startswith(("async", "function")):
        return "<inline>"
    m = re.match(r"^([\w$.]+)(\s*\(.*\))?$", arg, re.S)
    if m:
        return m.group(1) + ("()" if m.group(2) else "")
    return "<expr>"


def _line_of(src: str, idx: int) -> int:
    return src.count("\n", 0, idx) + 1


def _router_vars(src: str) -> set[str]:
    found = set(re.findall(r"\b(?:const|let|var)\s+(\w+)\s*=\s*(?:express\s*\(\s*\)|(?:express\.)?Router\s*\(|fastify\s*\(|new\s+Hono\s*\(|new\s+Router\s*\()", src))
    found |= set(re.findall(r"^(\w+)\s*=\s*(?:FastAPI|APIRouter|Flask|Blueprint)\s*\(", src, re.M))
    return found


def _normalise_path(p: str) -> str:
    p = re.sub(r"\$\{[^}]+\}", ":param", p)
    p = re.sub(r"\{[^}]+\}", ":param", p)
    p = re.sub(r"<[^>]+>", ":param", p)
    return p


def extract_api(path: str, src: str, language: str) -> tuple[list[Endpoint], list[ApiCall], list[Mount]]:
    endpoints: list[Endpoint] = []
    calls: list[ApiCall] = []
    mounts: list[Mount] = []
    routers = _router_vars(src) | ROUTER_RECEIVERS
    is_server_file = bool(re.search(r"express|fastify|koa|hono|Router\s*\(|FastAPI|APIRouter|Flask|Blueprint", src))

    if language in ("javascript", "typescript", "tsx"):
        for m in ROUTE_CALL.finditer(src):
            recv, method, route = m.group(1), m.group(2).upper(), m.group(4)
            open_idx = src.find("(", m.start(2))
            close = _match_paren(src, open_idx)
            args = _split_args(src[open_idx + 1 : close])[1:]
            line = _line_of(src, m.start())
            if recv in routers and is_server_file and route.startswith("/") or (recv in _router_vars(src)):
                names = [_arg_name(a) for a in args]
                handlers = names[-1:] if names else []
                middleware = names[:-1]
                endpoints.append(Endpoint(
                    method=method, path=route or "/", line=line, framework="express", handlers=handlers,
                    middleware=middleware, router=recv,
                    auth=any(AUTH_RX.search(x) for x in middleware),
                    validation=any(VALIDATION_RX.search(x) for x in middleware),
                ))
            elif CLIENT_RECEIVERS.match(recv) or recv.lower().endswith(("api", "client")):
                calls.append(ApiCall(method=method, path=_normalise_path(route), line=line, client=recv))
        for m in ROUTE_CHAIN.finditer(src):
            recv, route = m.group(1), m.group(3)
            tail_start = m.end()
            stmt_end = src.find(";", tail_start)
            stmt = src[tail_start : stmt_end if stmt_end != -1 else tail_start + 3000]
            for cm in CHAIN_METHOD.finditer(stmt):
                o = tail_start + cm.end() - 1
                args = _split_args(src[o + 1 : _match_paren(src, o)])
                names = [_arg_name(a) for a in args]
                endpoints.append(Endpoint(
                    method=cm.group(1).upper(), path=route, line=_line_of(src, m.start()), framework="express",
                    handlers=names[-1:], middleware=names[:-1], router=recv,
                    auth=any(AUTH_RX.search(x) for x in names[:-1]),
                    validation=any(VALIDATION_RX.search(x) for x in names[:-1]),
                ))
        for m in MOUNT.finditer(src):
            targets = [_arg_name(a) for a in _split_args(m.group(5))]
            if targets:
                mounts.append(Mount(prefix=m.group(4), target=targets[-1].rstrip("()"), line=_line_of(src, m.start())))
        for m in FETCH_CALL.finditer(src):
            url = m.group(2)
            if url.startswith(("/", "http", "${")):
                mm = re.search(r"method\s*:\s*['\"](\w+)['\"]", m.group(3))
                calls.append(ApiCall(method=(mm.group(1) if mm else "GET").upper(), path=_normalise_path(url),
                                     line=_line_of(src, m.start()), client="fetch"))
        # NestJS
        ctrl = NEST_CONTROLLER.search(src)
        if ctrl:
            base = "/" + (ctrl.group(1) or "").strip("/")
            for m in NEST_ROUTE.finditer(src):
                after = src[m.end() : m.end() + 400]
                hm = re.search(r"(?:async\s+)?(\w+)\s*\(", after)
                sub = (m.group(2) or "").strip("/")
                endpoints.append(Endpoint(
                    method=m.group(1).upper(), path=(base.rstrip("/") + "/" + sub).rstrip("/") or "/",
                    line=_line_of(src, m.start()), framework="nestjs", handlers=[hm.group(1)] if hm else [],
                    auth=bool(re.search(r"@UseGuards", src[max(0, m.start() - 300) : m.start()])),
                ))
        # Next.js route handlers (app router)
        norm = path.replace("\\", "/")
        if re.search(r"(^|/)app/.*route\.(t|j)sx?$", norm):
            route = "/" + re.sub(r"^.*?(?:^|/)app/", "", norm).rsplit("/", 1)[0]
            route = re.sub(r"\(([^)]+)\)/?", "", route)
            route = re.sub(r"\[\.\.\.(\w+)\]", r":\1*", re.sub(r"\[(\w+)\]", r":\1", route))
            for m in NEXT_HANDLER.finditer(src):
                endpoints.append(Endpoint(method=m.group(1), path=route or "/", line=_line_of(src, m.start()),
                                          framework="nextjs", handlers=[m.group(1)],
                                          auth=bool(AUTH_RX.search(src[m.end() : m.end() + 1500]))))
        elif re.search(r"(^|/)pages/api/", norm):
            route = "/api/" + re.sub(r"^.*?pages/api/", "", norm).rsplit(".", 1)[0]
            route = re.sub(r"/index$", "", re.sub(r"\[(\w+)\]", r":\1", route))
            if "export default" in src:
                endpoints.append(Endpoint(method="ALL", path=route, line=1, framework="nextjs-pages",
                                          handlers=["default"], auth=bool(AUTH_RX.search(src))))

    elif language == "python":
        lines = src.split("\n")
        for i, line in enumerate(lines):
            m = FASTAPI_ROUTE.search(line)
            fm = FLASK_ROUTE.search(line) if not m else None
            if not (m or fm):
                continue
            handler = ""
            for nxt in lines[i + 1 : i + 8]:
                hm = re.match(r"\s*(?:async\s+)?def\s+(\w+)\s*\((.*)", nxt)
                if hm:
                    handler = hm.group(1)
                    sig = hm.group(2)
                    break
            else:
                sig = ""
            window = line + " " + sig + " " + " ".join(lines[i + 1 : i + 6])
            if m:
                endpoints.append(Endpoint(
                    method=m.group(2).upper(), path=m.group(3) or "/", line=i + 1, framework="fastapi",
                    handlers=[handler] if handler else [], router=m.group(1),
                    auth=bool(re.search(r"Depends\(\s*\w*(auth|current_user|verify|token)", window, re.I)),
                    validation=bool(re.search(r":\s*[A-Z]\w+(Model|Schema|Request|In|Create|Update)\b", window)),
                ))
            else:
                methods = re.findall(r"['\"](\w+)['\"]", re.search(r"methods\s*=\s*\[([^\]]*)\]", fm.group(3)).group(1)) \
                    if "methods" in fm.group(3) else ["GET"]
                for meth in methods:
                    endpoints.append(Endpoint(
                        method=meth.upper(), path=fm.group(2), line=i + 1, framework="flask",
                        handlers=[handler] if handler else [], router=fm.group(1),
                        auth=any(AUTH_RX.search(x) for x in lines[max(0, i - 3) : i + 3]),
                    ))
        for m in INCLUDE_ROUTER.finditer(src):
            mounts.append(Mount(prefix=m.group(2) or "", target=m.group(1).split(".")[-1], line=_line_of(src, m.start())))
        for m in re.finditer(rf"\b(requests|httpx|client|session)\.({HTTP})\s*\(\s*f?['\"]([^'\"]+)['\"]", src):
            calls.append(ApiCall(method=m.group(2).upper(), path=_normalise_path(m.group(3)),
                                 line=_line_of(src, m.start()), client=m.group(1)))

    return endpoints, calls, mounts
