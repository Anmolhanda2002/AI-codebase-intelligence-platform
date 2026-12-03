"""Deterministic static-analysis rules (regex + lightweight structure).

Findings produced here are labelled evidenceType="static_analysis" and never claimed as confirmed
vulnerabilities; confidence reflects how specific the pattern is.
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from typing import Callable, Iterable

from ..schemas import FileAnalysis, Finding

JS = {"javascript", "typescript", "tsx"}
PY = {"python"}
ALL = JS | PY | {"go", "java", "ruby", "php", "csharp", "kotlin", "rust"}


@dataclass(frozen=True)
class Rule:
    id: str
    kind: str
    category: str
    title: str
    severity: str
    confidence: str
    languages: frozenset
    pattern: re.Pattern
    why: str
    fix: str
    test: str = ""
    cwe: str | None = None
    owasp: str | None = None
    skip_tests: bool = True
    exclude: re.Pattern | None = None


def R(id, kind, category, title, severity, confidence, langs, pattern, why, fix, test="", cwe=None, owasp=None,
      skip_tests=True, exclude=None, flags=0) -> Rule:
    return Rule(id, kind, category, title, severity, confidence, frozenset(langs), re.compile(pattern, flags), why, fix,
                test, cwe, owasp, skip_tests, re.compile(exclude, re.I) if exclude else None)


SECRET_EXCLUDE = r"process\.env|os\.environ|getenv|config\.|settings\.|example|placeholder|changeme|change-me|your[-_]|xxx|<|\$\{|test|dummy|sample|\*\*\*"

RULES: list[Rule] = [
    # ---------------- security
    R("sec.hardcoded-secret", "security", "hardcoded-secrets", "Hardcoded credential or secret", "high", "medium", ALL,
      r"""(?i)\b(?:[\w]*(?:secret|passwd|password|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?token|jwt[_-]?key|signing[_-]?key))\b\s*[:=]\s*['"][^'"\s]{8,}['"]""",
      "Secrets committed to source control can be read by anyone with repository access and are hard to rotate.",
      "Load the value from an environment variable or secret manager and rotate the exposed secret.",
      "Assert the module reads the secret from configuration and fails fast when it is missing.",
      cwe="CWE-798", owasp="A07:2021", exclude=SECRET_EXCLUDE),
    R("sec.aws-key", "security", "hardcoded-secrets", "AWS access key ID in source", "critical", "high", ALL | {"json", "yaml", "text"},
      r"\bAKIA[0-9A-Z]{16}\b", "An AWS access key in source grants account access to anyone who reads it.",
      "Revoke the key in IAM immediately and load credentials from the environment or an instance role.", cwe="CWE-798", owasp="A07:2021",
      skip_tests=False),
    R("sec.private-key", "security", "hardcoded-secrets", "Private key material in source", "critical", "high", ALL | {"text", "yaml", "json"},
      r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----", "Private keys in a repository compromise every system trusting them.",
      "Remove the key, rotate it, and store it in a secret manager.", cwe="CWE-321", owasp="A02:2021", skip_tests=False),
    R("sec.nosql-injection", "security", "nosql-injection", "User input passed directly as a MongoDB query", "high", "high", JS,
      r"\.(?:find|findOne|findOneAndUpdate|findOneAndDelete|updateOne|updateMany|deleteOne|deleteMany|countDocuments|where)\s*\(\s*req\.(?:body|query|params)\s*[,)]",
      "Request bodies can contain operators such as {\"$ne\": null} or {\"$where\": ...}, letting callers bypass filters or read other records.",
      "Build the filter from explicitly validated fields (e.g. with zod) and reject keys starting with '$'.",
      "Send a body like {\"$where\": \"1\"} or {\"status\": {\"$ne\": null}} and assert the request is rejected.",
      cwe="CWE-943", owasp="A03:2021"),
    R("sec.sql-injection", "security", "sql-injection", "SQL built with string concatenation/interpolation", "high", "medium", ALL,
      r"""(?i)(?:query|execute|raw|exec)\s*\(\s*(?:f?['"`][^'"`]*\b(?:select|insert|update|delete)\b[^'"`]*(?:\$\{|['"`]\s*\+|\{[a-z_]+\}|%s['"]\s*%))""",
      "Interpolating values into SQL lets attackers change the query structure.",
      "Use parameterised queries / prepared statements.", "Pass a value containing a quote and `OR 1=1` and assert it is treated as data.",
      cwe="CWE-89", owasp="A03:2021"),
    R("sec.command-injection", "security", "command-injection", "Shell command built from variable input", "high", "medium", JS,
      r"\b(?:exec|execSync)\s*\(\s*(?:['\"`][^'\"`]*['\"`]\s*\+|`[^`]*\$\{)",
      "exec() runs through a shell; concatenated input can inject additional commands.",
      "Use execFile/spawn with an argument array and validate inputs against an allow-list.",
      "Call the function with a value like `x; touch /tmp/pwned` and assert no shell metacharacters reach the command.",
      cwe="CWE-78", owasp="A03:2021"),
    R("sec.py-shell-true", "security", "command-injection", "subprocess called with shell=True", "high", "medium", PY,
      r"subprocess\.\w+\([^)]*shell\s*=\s*True", "shell=True passes the string to a shell, enabling injection when any part is user-controlled.",
      "Pass an argument list and keep shell=False.", cwe="CWE-78", owasp="A03:2021"),
    R("sec.eval", "security", "code-injection", "Dynamic code evaluation", "high", "medium", JS | PY,
      r"(?<![\w.])(?:eval|new\s+Function)\s*\(", "Evaluating strings as code allows arbitrary code execution if any input reaches it.",
      "Replace eval with explicit parsing (JSON.parse, ast.literal_eval) or a lookup table.", cwe="CWE-95", owasp="A03:2021"),
    R("sec.path-traversal", "security", "path-traversal", "File path built from request input", "high", "medium", JS,
      r"\b(?:fs\.\w+|readFile\w*|createReadStream|sendFile|path\.(?:join|resolve))\s*\([^)]*req\.(?:query|params|body)",
      "Values such as ../../etc/passwd can escape the intended directory.",
      "Resolve the path, then verify it starts with the allowed base directory; prefer an allow-list of names.",
      "Request name=../../package.json and assert a 400/404 response.", cwe="CWE-22", owasp="A01:2021"),
    R("sec.ssrf", "security", "ssrf", "Outbound request to a user-controlled URL", "high", "medium", JS | PY,
      r"(?:fetch|axios(?:\.\w+)?|got|request|http\.get|https\.get|requests\.\w+|httpx\.\w+)\s*\(\s*(?:req\.(?:query|body|params)|request\.(?:args|json|form))",
      "Server-side requests to arbitrary URLs can reach internal services and cloud metadata endpoints.",
      "Validate the URL against an allow-list of hosts and block private/link-local address ranges.", cwe="CWE-918", owasp="A10:2021"),
    R("sec.weak-hash", "security", "weak-cryptography", "Weak hash algorithm (MD5/SHA-1)", "medium", "high", JS | PY,
      r"""createHash\(\s*['"](?:md5|sha1)['"]\)|hashlib\.(?:md5|sha1)\(""",
      "MD5 and SHA-1 are broken for collision resistance and unsuitable for passwords.",
      "Use bcrypt/argon2/scrypt for passwords and SHA-256+ for integrity checks.", cwe="CWE-327", owasp="A02:2021"),
    R("sec.insecure-random", "security", "weak-cryptography", "Math.random() used for a security-sensitive value", "medium", "medium", JS,
      r"(?i)(?:token|secret|password|otp|nonce|salt|key)\w*\s*[:=][^;\n]*Math\.random\(",
      "Math.random() is predictable and must not generate secrets.", "Use crypto.randomBytes / crypto.randomUUID.", cwe="CWE-338", owasp="A02:2021"),
    R("sec.cors-wildcard", "security", "cors-misconfiguration", "CORS allows any origin", "medium", "high", JS,
      r"""cors\(\s*\{[^}]*origin\s*:\s*(?:['"]\*['"]|true)""",
      "A wildcard origin lets any website call the API from a victim's browser; combined with credentials it exposes user data.",
      "Restrict origin to an explicit allow-list of trusted front-end URLs.", cwe="CWE-942", owasp="A05:2021"),
    R("sec.xss-sink", "security", "xss", "Unsanitised HTML injection sink", "medium", "medium", JS,
      r"dangerouslySetInnerHTML\s*=\s*\{\{\s*__html\s*:\s*(?!DOMPurify|sanitize)|\.innerHTML\s*=\s*(?!['\"`]\s*['\"`])",
      "Rendering untrusted strings as HTML enables cross-site scripting.",
      "Render as text, or sanitise with DOMPurify before injecting HTML.", "Render a value containing <img src=x onerror=alert(1)> and assert it is escaped.",
      cwe="CWE-79", owasp="A03:2021"),
    R("sec.reflected-xss", "security", "xss", "Request input echoed into the response", "medium", "low", JS,
      r"res\.send\(\s*(?:`[^`]*\$\{\s*)?req\.(?:query|params|body)", "Echoing input in HTML responses can lead to reflected XSS.",
      "Return JSON or HTML-encode values before sending.", cwe="CWE-79", owasp="A03:2021"),
    R("sec.tls-disabled", "security", "insecure-transport", "TLS certificate verification disabled", "high", "high", JS | PY,
      r"rejectUnauthorized\s*:\s*false|verify\s*=\s*False|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['\"]?0",
      "Disabling certificate checks allows man-in-the-middle attacks.", "Keep verification on; configure the proper CA bundle instead.",
      cwe="CWE-295", owasp="A02:2021"),
    R("sec.jwt-none", "security", "insecure-authentication", "JWT verification allows the 'none' algorithm", "critical", "high", JS | PY,
      r"""algorithms\s*[:=]\s*\[[^\]]*['"]none['"]""", "Accepting alg=none lets anyone forge tokens.",
      "Pin the expected algorithm, e.g. algorithms: ['HS256'].", cwe="CWE-347", owasp="A07:2021"),
    R("sec.jwt-decode", "security", "insecure-authentication", "JWT decoded without signature verification", "high", "medium", JS,
      r"jwt\.decode\(", "jwt.decode() does not verify the signature; trusting its claims allows forgery.",
      "Use jwt.verify() with a pinned algorithm before trusting claims.", cwe="CWE-345", owasp="A07:2021"),
    R("sec.unsafe-deserialization", "security", "unsafe-deserialization", "Unsafe deserialisation", "high", "high", PY | JS,
      r"pickle\.loads?\(|yaml\.load\((?![^)]*SafeLoader)|node-serialize|unserialize\(",
      "Deserialising untrusted data can execute arbitrary code.", "Use json or yaml.safe_load; never unpickle untrusted input.",
      cwe="CWE-502", owasp="A08:2021"),
    R("sec.upload-no-limits", "security", "insecure-file-upload", "File upload without size limit or type filter", "medium", "low", JS,
      r"multer\(\s*\{(?![^}]*(?:limits|fileFilter))[^}]*\}\s*\)|multer\(\s*\)",
      "Unrestricted uploads allow storage exhaustion and dangerous file types.",
      "Configure limits.fileSize and a fileFilter allow-list.", cwe="CWE-434", owasp="A04:2021"),
    R("sec.debug-enabled", "security", "security-misconfiguration", "Debug mode enabled", "medium", "medium", PY,
      r"(?:app\.run\([^)]*debug\s*=\s*True|^DEBUG\s*=\s*True)", "Debug mode leaks stack traces and may expose an interactive console.",
      "Disable debug in production via configuration.", cwe="CWE-489", owasp="A05:2021", flags=re.M),
    R("sec.stack-leak", "security", "sensitive-data-exposure", "Error details returned to the client", "low", "medium", JS,
      r"res\.(?:status\(\s*5\d\d\s*\)\.)?(?:json|send)\(\s*(?:\{[^}]*(?:err|error)\.stack|err\.stack|error\.stack)",
      "Stack traces reveal internals that help attackers.", "Log the stack server-side and return a generic message.", cwe="CWE-209", owasp="A05:2021"),

    # ---------------- bugs
    R("bug.async-foreach", "bug", "async-errors", "async callback inside forEach is not awaited", "medium", "high", JS,
      r"\.forEach\(\s*async\b",
      "forEach ignores returned promises: the caller continues before the work finishes and rejections are unhandled.",
      "Use `for...of` with await, or `await Promise.all(items.map(async ...))`.",
      "Assert that the function resolves only after every item has been processed and that a rejection propagates.",
      skip_tests=False),
    R("bug.empty-catch", "bug", "error-handling", "Empty catch block swallows errors", "low", "high", JS,
      r"catch\s*(?:\(\s*\w*\s*\))?\s*\{\s*\}", "Silently ignoring errors hides failures and corrupts state.",
      "Log the error with context, rethrow, or handle it explicitly."),
    R("bug.py-bare-except", "bug", "error-handling", "Bare or silent exception handler", "low", "high", PY,
      r"^\s*except\s*:|^\s*except\s+Exception\s*:\s*pass\b", "Catching everything (including KeyboardInterrupt) hides real failures.",
      "Catch the specific exceptions you expect and log unexpected ones.", flags=re.M),
    R("bug.py-mutable-default", "bug", "logic", "Mutable default argument", "medium", "high", PY,
      r"def\s+\w+\([^)]*=\s*(?:\[\]|\{\}|set\(\))", "Default values are created once and shared between calls.",
      "Default to None and create the list/dict inside the function."),
    R("bug.loose-equality", "bug", "logic", "Loose equality comparison", "info", "low", {"javascript"},
      r"[^=!]==[^=]|!=[^=]", "== performs type coercion which causes surprising comparisons.", "Use === and !==.",
      exclude=r"==\s*null|null\s*=="),
    R("bug.then-no-catch", "bug", "async-errors", "Promise chain without rejection handler", "low", "low", JS,
      r"\.then\((?![^;]*\.catch\()[^;]*;?\s*$", "A rejected promise without .catch() becomes an unhandled rejection.",
      "Add .catch() or convert to async/await inside try/catch."),
    R("bug.parse-int-radix", "bug", "logic", "parseInt without radix", "info", "medium", JS,
      r"parseInt\(\s*[^,()]+\)", "Without a radix, some inputs parse unexpectedly.", "Pass a radix: parseInt(value, 10)."),

    # ---------------- performance
    R("perf.sync-fs", "performance", "blocking-io", "Synchronous filesystem call in server code", "medium", "medium", JS,
      r"\bfs\.(?:readFileSync|writeFileSync|existsSync|readdirSync|statSync)\(",
      "Sync I/O blocks the event loop and stalls every concurrent request.", "Use the fs/promises API.",
      exclude=r"config|\.config\.|scripts?/"),
    R("perf.json-deep-clone", "performance", "repeated-computation", "Deep clone via JSON serialisation", "low", "high", JS,
      r"JSON\.parse\(\s*JSON\.stringify\(", "Serialising to clone is slow and drops Dates/Maps/undefined.", "Use structuredClone()."),
    R("perf.full-lodash", "performance", "bundle-size", "Whole lodash library imported", "low", "high", JS,
      r"""import\s+_\s+from\s+['"]lodash['"]|require\(\s*['"]lodash['"]\s*\)""",
      "Importing all of lodash adds ~70KB to client bundles.", "Import individual functions (lodash/groupBy) or use native methods."),
    R("perf.moment", "performance", "bundle-size", "moment.js imported", "low", "high", JS,
      r"""from\s+['"]moment['"]|require\(\s*['"]moment['"]\s*\)""", "moment is large and not tree-shakeable.",
      "Use date-fns, dayjs or Intl.DateTimeFormat."),
    R("perf.select-star", "performance", "database-query", "SELECT * query", "low", "medium", ALL | {"sql"},
      r"(?i)\bselect\s+\*\s+from\b", "Fetching every column increases I/O and breaks when columns change.", "Select only needed columns."),
    R("perf.requests-no-timeout", "performance", "network", "HTTP request without timeout", "medium", "medium", PY,
      r"requests\.(?:get|post|put|patch|delete)\((?![^)]*timeout)", "A hung remote server blocks the worker indefinitely.",
      "Always pass timeout=..."),
    R("perf.nested-scan", "performance", "inefficient-loop", "Nested linear scan (O(n²))", "low", "low", JS,
      r"\.(?:map|forEach|filter)\([^)]*=>[^;\n]*\.(?:find|filter|includes|indexOf|some)\(",
      "Searching an array inside a loop over another array is quadratic.", "Build a Map/Set lookup once before the loop."),
]


def _fingerprint(rule_id: str, path: str, line_text: str) -> str:
    norm = re.sub(r"\s+", " ", line_text.strip())
    return hashlib.sha1(f"{rule_id}|{path}|{norm}".encode(), usedforsecurity=False).hexdigest()


def _snippet(lines: list[str], line: int, ctx: int = 2) -> str:
    s, e = max(1, line - ctx), min(len(lines), line + ctx)
    return "\n".join(f"{i:>4} | {lines[i - 1]}" for i in range(s, e + 1))


def _is_comment(text: str) -> bool:
    t = text.strip()
    return t.startswith(("//", "#", "*", "/*", "<!--"))


def make_finding(rule: Rule | None, fa: FileAnalysis, lines: list[str], line: int, **override) -> Finding:
    base = dict(
        ruleId=rule.id if rule else override.get("ruleId"), kind=rule.kind if rule else override["kind"],
        category=rule.category if rule else override["category"], title=rule.title if rule else override["title"],
        description=override.pop("description", None) or (rule.title if rule else ""),
        severity=rule.severity if rule else override["severity"], confidence=rule.confidence if rule else override["confidence"],
        filePath=fa.path, line=line, endLine=line, snippet=_snippet(lines, line),
        why=rule.why if rule else override.get("why", ""), recommendation=rule.fix if rule else override.get("recommendation", ""),
        suggestedTest=rule.test if rule else override.get("suggestedTest", ""),
        detectionMethod="static-rule", evidenceType="static_analysis",
        fingerprint=_fingerprint(rule.id if rule else override["ruleId"], fa.path, lines[line - 1] if 0 < line <= len(lines) else ""),
        cwe=rule.cwe if rule else override.get("cwe"), owasp=rule.owasp if rule else override.get("owasp"),
    )
    base.update(override)
    return Finding(**base)


# --------------------------------------------------------------------- multi-line detectors

def _block_end(lines: list[str], start: int) -> int:
    """Index (0-based, exclusive) where an indented block opened at `start` ends."""
    indent = len(lines[start]) - len(lines[start].lstrip())
    depth = lines[start].count("{") - lines[start].count("}")
    j = start + 1
    while j < len(lines):
        l = lines[j]
        if "{" in lines[start]:
            depth += l.count("{") - l.count("}")
            if depth <= 0:
                return j + 1
        elif l.strip() and len(l) - len(l.lstrip()) <= indent:
            return j
        j += 1
    return j


LOOP_RX = re.compile(r"^\s*(?:for\s*\(|for\s+\w+\s+in\b|for\s+await|while\s*\(|.*\.(?:forEach|map)\(\s*(?:async\s*)?\(?\w*\)?\s*=>)")
DB_CALL_RX = re.compile(r"await\s+[\w.]*\b(?:find\w*|create|update\w*|delete\w*|save|query|execute|aggregate|count\w*|get|fetch|axios\.\w+)\s*\(", re.I)


def detect_n_plus_one(fa: FileAnalysis, lines: list[str]) -> Iterable[Finding]:
    if fa.language not in JS | PY:
        return
    for i, l in enumerate(lines):
        if not LOOP_RX.match(l):
            continue
        end = _block_end(lines, i)
        for j in range(i + 1, min(end, i + 40)):
            if DB_CALL_RX.search(lines[j]) or (fa.language == "python" and re.search(r"\.(?:objects\.get|query\.get|execute)\(", lines[j])):
                yield make_finding(None, fa, lines, j + 1, ruleId="perf.n-plus-one", kind="performance", category="n-plus-one",
                                   title="Database/API call inside a loop (N+1 pattern)", severity="medium", confidence="medium",
                                   description=f"A query is executed once per iteration of the loop starting on line {i + 1}.",
                                   why="Each iteration makes a round trip; latency grows linearly with the number of items.",
                                   recommendation="Fetch related records in one query ($in / populate / JOIN / batch endpoint) and join in memory.",
                                   suggestedTest="With N items, assert the data layer is called a constant number of times (e.g. spy on the model).",
                                   meta={"loopLine": i + 1})
                break


def detect_effect_leaks(fa: FileAnalysis, lines: list[str]) -> Iterable[Finding]:
    if fa.language not in JS:
        return
    for i, l in enumerate(lines):
        if "useEffect(" not in l:
            continue
        end = _block_end(lines, i)
        body = "\n".join(lines[i:end])
        for kw, cleanup in (("setInterval(", "clearInterval"), ("addEventListener(", "removeEventListener"), ("setTimeout(", "clearTimeout")):
            if kw in body and cleanup not in body:
                rel = next((k for k in range(i, end) if kw in lines[k]), i)
                sev = "medium" if kw != "setTimeout(" else "low"
                yield make_finding(None, fa, lines, rel + 1, ruleId="bug.effect-leak", kind="bug", category="memory-issues",
                                   title=f"{kw[:-1]} in useEffect without cleanup", severity=sev, confidence="high",
                                   description="The effect registers a timer/listener but never returns a cleanup function.",
                                   why="When the component unmounts or re-renders the callback keeps running, leaking memory and updating unmounted state.",
                                   recommendation=f"Return a cleanup from the effect that calls {cleanup}.",
                                   suggestedTest="Render and unmount the component with fake timers; assert the callback is no longer invoked.")
        if re.search(r"useEffect\(\s*(?:async\s*)?\(\)\s*=>", l):
            close = "\n".join(lines[i:end])
            if not re.search(r"\}\s*,\s*\[", close) and not re.search(r"\)\s*,\s*\[", close):
                yield make_finding(None, fa, lines, i + 1, ruleId="perf.effect-no-deps", kind="performance", category="react-rendering",
                                   title="useEffect without dependency array", severity="low", confidence="low",
                                   description="The effect runs after every render.",
                                   why="Effects without dependencies re-run on every render and can trigger render loops or repeated fetches.",
                                   recommendation="Pass the dependency array the effect actually uses.")


def detect_missing_auth(fa: FileAnalysis, lines: list[str], router_has_global_auth: bool) -> Iterable[Finding]:
    if router_has_global_auth:
        return
    authed = [e for e in fa.endpoints if e.auth]
    for e in fa.endpoints:
        if e.method in ("POST", "PUT", "PATCH", "DELETE") and not e.auth:
            conf = "medium" if authed else "low"
            yield make_finding(None, fa, lines, e.line, ruleId="sec.missing-auth", kind="security", category="broken-access-control",
                               title=f"State-changing endpoint without detected auth: {e.method} {e.path}", severity="high" if authed else "medium",
                               confidence=conf,
                               description=("Other routes in this router use authentication middleware but this one does not."
                                            if authed else "No authentication middleware was detected on this state-changing route."),
                               why="Unauthenticated callers may be able to modify or delete data.",
                               recommendation="Add the authentication/authorization middleware used elsewhere, or document why the route is public.",
                               suggestedTest=f"Call {e.method} {e.path} without credentials and assert 401/403.",
                               cwe="CWE-862", owasp="A01:2021",
                               meta={"endpoint": f"{e.method} {e.path}", "middleware": e.middleware})


def detect_missing_validation(fa: FileAnalysis, lines: list[str]) -> Iterable[Finding]:
    for e in fa.endpoints:
        if e.method in ("POST", "PUT", "PATCH") and not e.validation and e.framework in ("express",):
            yield make_finding(None, fa, lines, e.line, ruleId="sec.missing-validation", kind="security", category="input-validation",
                               title=f"No request validation detected: {e.method} {e.path}", severity="low", confidence="low",
                               description="No validation middleware was found on this route; the handler may validate internally.",
                               why="Unvalidated bodies allow unexpected types/fields (mass assignment, operator injection).",
                               recommendation="Validate the body with a schema (zod/joi/celebrate) before the handler.",
                               cwe="CWE-20", owasp="A03:2021")


def detect_unused_imports(fa: FileAnalysis, lines: list[str]) -> Iterable[Finding]:
    for name in fa.unusedImports:
        if name == "React":
            continue
        imp = next((i for i in fa.imports if name in i.names), None)
        if imp:
            yield make_finding(None, fa, lines, imp.line, ruleId="bug.unused-import", kind="bug", category="code-quality",
                               title=f"Unused import '{name}'", severity="info", confidence="medium",
                               description=f"'{name}' is imported from '{imp.source}' but never referenced.",
                               why="Dead imports add bundle weight and confuse readers.", recommendation="Remove the import.")


DETECTORS: list[Callable] = [detect_n_plus_one, detect_effect_leaks, detect_missing_validation, detect_unused_imports]


def run_rules(fa: FileAnalysis, content: str, kinds: set[str], global_auth_files: set[str] | None = None) -> list[Finding]:
    lines = content.split("\n")
    out: list[Finding] = []
    for rule in RULES:
        if rule.kind not in kinds or fa.language not in rule.languages:
            continue
        if rule.skip_tests and fa.isTest:
            continue
        if rule.exclude and rule.exclude.search(fa.path):
            continue
        for i, l in enumerate(lines, 1):
            if len(l) > 2000 or _is_comment(l):
                continue
            if rule.pattern.search(l) and not (rule.exclude and rule.exclude.search(l)):
                out.append(make_finding(rule, fa, lines, i))
    if fa.isTest:
        return [f for f in out if f.kind in kinds]
    for det in DETECTORS:
        out.extend(f for f in det(fa, lines) if f.kind in kinds)
    if "security" in kinds:
        out.extend(detect_missing_auth(fa, lines, fa.path in (global_auth_files or set())))
    return out


def global_auth_files(analyses: list[FileAnalysis], contents: dict[str, str]) -> set[str]:
    """Files whose router applies auth middleware to all routes (router.use(auth))."""
    out = set()
    for fa in analyses:
        c = contents.get(fa.path, "")
        if re.search(r"\b\w+\.use\(\s*(?:\w+\.)?(?:requireAuth|authenticate|auth\w*|protect|verifyToken|passport\.authenticate)", c, re.I):
            out.add(fa.path)
    # app.use('/prefix', auth, router): mark the mounted router file too
    return out


def detect_unindexed_queries(analyses: list[FileAnalysis], contents: dict[str, str]) -> list[Finding]:
    """Cross-file: query filters on model fields that have no index (Mongoose/Prisma/ORM)."""
    models = {m.name: m for fa in analyses for m in fa.models}
    out = []
    for fa in analyses:
        lines = contents.get(fa.path, "").split("\n")
        for u in fa.modelUsages:
            m = models.get(u.model)
            if not m:
                continue
            indexed = {f.name for f in m.fields if f.index or f.unique} | {"_id", "id"}
            for idx in m.indexes:
                first = re.match(r"\s*['\"]?(\w+)", idx)
                if first:
                    indexed.add(first.group(1))
            for field in u.queryFields:
                root = field.split(".")[0]
                if root not in indexed and any(f.name == root for f in m.fields):
                    out.append(make_finding(None, fa, lines, u.line, ruleId="perf.missing-index", kind="performance",
                                            category="missing-index", title=f"Query on non-indexed field {u.model}.{root}",
                                            severity="medium", confidence="medium",
                                            description=f"`{u.model}.{u.operation}` filters on `{root}`, which has no index (as leading key) in the model definition.",
                                            why="Without an index the database scans the whole collection; cost grows with data size (static estimate, not measured).",
                                            recommendation=f"Add an index on `{root}` (e.g. Schema.index({{ {root}: 1 }})) if this query is frequent.",
                                            meta={"model": u.model, "field": root}))
    return out
