"""Language detection and file classification."""
from __future__ import annotations

import re
from pathlib import PurePosixPath

EXT_LANG = {
    ".ts": "typescript", ".mts": "typescript", ".cts": "typescript",
    ".tsx": "tsx", ".jsx": "javascript", ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".py": "python", ".go": "go", ".java": "java", ".kt": "kotlin", ".rb": "ruby", ".rs": "rust",
    ".php": "php", ".cs": "csharp", ".c": "c", ".h": "c", ".cpp": "cpp", ".hpp": "cpp", ".swift": "swift",
    ".scala": "scala", ".vue": "vue", ".svelte": "svelte",
    ".sql": "sql", ".prisma": "prisma", ".graphql": "graphql", ".gql": "graphql",
    ".json": "json", ".yaml": "yaml", ".yml": "yaml", ".toml": "toml", ".md": "markdown",
    ".sh": "bash", ".dockerfile": "dockerfile", ".html": "html", ".css": "css", ".scss": "scss",
}
SPECIAL_NAMES = {"Dockerfile": "dockerfile", "Makefile": "make", "requirements.txt": "requirements"}

# Languages for which tree-sitter symbol extraction is wired up.
TREE_SITTER_LANGS = {"typescript", "tsx", "javascript", "python", "go", "java", "rust", "ruby", "php", "csharp", "kotlin"}
CODE_LANGS = TREE_SITTER_LANGS | {"c", "cpp", "swift", "scala", "vue", "svelte", "sql", "prisma", "graphql", "bash"}

_TEST_RE = re.compile(r"(^|/)(__tests__|tests?|spec|e2e)(/|$)|\.(test|spec)\.[a-z]+$|(^|/)test_[^/]+\.py$|_test\.(py|go)$")


def detect_language(path: str) -> str:
    p = PurePosixPath(path)
    if p.name in SPECIAL_NAMES:
        return SPECIAL_NAMES[p.name]
    return EXT_LANG.get(p.suffix.lower(), "text")


def is_test_file(path: str) -> bool:
    return bool(_TEST_RE.search(path.replace("\\", "/")))


_PURPOSE_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("test", _TEST_RE),
    ("route", re.compile(r"(^|/)(routes?|routers?|api)(/|\.|$)|/route\.(t|j)sx?$", re.I)),
    ("controller", re.compile(r"controllers?(/|\.)", re.I)),
    ("service", re.compile(r"services?(/|\.)", re.I)),
    ("model", re.compile(r"(models?|schemas?|entities|entity)(/|\.)|\.prisma$", re.I)),
    ("middleware", re.compile(r"middlewares?(/|\.)", re.I)),
    ("component", re.compile(r"components?/|\.(tsx|jsx|vue|svelte)$", re.I)),
    ("hook", re.compile(r"(^|/)hooks?/|(^|/)use[A-Z]\w*\.(t|j)sx?$")),
    ("page", re.compile(r"(^|/)(pages|app)/.*(page|layout)\.(t|j)sx?$")),
    ("config", re.compile(r"(^|/)(config|settings)(/|\.)|\.config\.(t|j)s$|(^|/)\.env", re.I)),
    ("migration", re.compile(r"migrations?/", re.I)),
    ("utility", re.compile(r"(utils?|helpers?|lib)/", re.I)),
    ("infrastructure", re.compile(r"(Dockerfile|docker-compose|\.github/workflows|terraform|k8s|helm)", re.I)),
    ("documentation", re.compile(r"\.md$", re.I)),
]


def classify_purpose(path: str) -> str:
    for name, rx in _PURPOSE_RULES:
        if rx.search(path):
            return name
    return "source"
