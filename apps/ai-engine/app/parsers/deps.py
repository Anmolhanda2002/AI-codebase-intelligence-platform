"""Layer 5: dependency manifests (package.json, requirements.txt, pyproject.toml, go.mod)."""
from __future__ import annotations

import json
import re
import tomllib
from pathlib import PurePosixPath

from ..schemas import Dependency

MANIFESTS = {"package.json", "requirements.txt", "pyproject.toml", "go.mod", "Pipfile"}


def is_manifest(path: str) -> bool:
    name = PurePosixPath(path).name
    return name in MANIFESTS or re.match(r"requirements[-\w]*\.txt$", name) is not None


def parse_manifest(path: str, content: str) -> list[Dependency]:
    name = PurePosixPath(path).name
    out: list[Dependency] = []
    try:
        if name == "package.json":
            data = json.loads(content)
            for section, dev in (("dependencies", False), ("devDependencies", True), ("peerDependencies", False)):
                for pkg, ver in (data.get(section) or {}).items():
                    out.append(Dependency(name=pkg, version=str(ver), ecosystem="npm", dev=dev, manifest=path))
        elif name.startswith("requirements") and name.endswith(".txt"):
            for line in content.splitlines():
                line = line.split("#", 1)[0].strip()
                if not line or line.startswith("-"):
                    continue
                m = re.match(r"([A-Za-z0-9_.\-\[\]]+)\s*(?:(==|>=|~=|<=|>|<)\s*([\w.\-*]+))?", line)
                if m:
                    out.append(Dependency(name=re.sub(r"\[.*\]", "", m.group(1)), version=(m.group(3) or ""),
                                          ecosystem="PyPI", dev="dev" in name, manifest=path))
        elif name == "pyproject.toml":
            data = tomllib.loads(content)
            reqs = list(data.get("project", {}).get("dependencies", []))
            for spec in reqs:
                m = re.match(r"([A-Za-z0-9_.\-]+)(?:\[.*\])?\s*(?:[=<>~!]=?\s*([\w.\-*]+))?", spec)
                if m:
                    out.append(Dependency(name=m.group(1), version=m.group(2) or "", ecosystem="PyPI", manifest=path))
            for pkg, ver in (data.get("tool", {}).get("poetry", {}).get("dependencies", {}) or {}).items():
                if pkg.lower() != "python":
                    out.append(Dependency(name=pkg, version=str(ver if isinstance(ver, str) else ver.get("version", "")),
                                          ecosystem="PyPI", manifest=path))
        elif name == "go.mod":
            for m in re.finditer(r"^\s*([\w./\-]+)\s+(v[\w.\-+]+)", content, re.M):
                if m.group(1) not in ("module", "go"):
                    out.append(Dependency(name=m.group(1), version=m.group(2), ecosystem="Go", manifest=path))
    except (ValueError, KeyError, tomllib.TOMLDecodeError):
        return []
    return out


def clean_version(v: str) -> str:
    m = re.search(r"\d+(\.\d+){0,3}([\-+][\w.]+)?", v)
    return m.group(0) if m else ""
