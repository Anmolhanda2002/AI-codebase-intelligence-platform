"""Integrations with deterministic external scanners.

- OSV.dev API for dependency vulnerabilities (npm, PyPI, Go) — network call, no code execution.
- Bandit / Semgrep when installed on PATH — they parse files statically and never execute repository code.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import httpx

from ..parsers.deps import clean_version
from ..schemas import Dependency, Finding

OSV_BATCH = "https://api.osv.dev/v1/querybatch"
OSV_VULN = "https://api.osv.dev/v1/vulns/"


def _sev_from_osv(v: dict) -> str:
    db = (v.get("database_specific") or {}).get("severity", "")
    m = {"CRITICAL": "critical", "HIGH": "high", "MODERATE": "medium", "MEDIUM": "medium", "LOW": "low"}
    return m.get(str(db).upper(), "medium")


async def osv_scan(deps: list[Dependency], timeout: float = 20.0) -> tuple[list[Finding], str | None]:
    """Returns (findings, error). Errors are reported, never silently treated as 'no vulnerabilities'."""
    queries, used = [], []
    for d in deps:
        ver = clean_version(d.version)
        if not ver:
            continue
        queries.append({"package": {"name": d.name, "ecosystem": d.ecosystem}, "version": ver})
        used.append((d, ver))
    if not queries:
        return [], None
    findings: list[Finding] = []
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            r = await client.post(OSV_BATCH, json={"queries": queries[:1000]})
            r.raise_for_status()
            results = r.json().get("results", [])
            for (dep, ver), res in zip(used, results):
                for vref in (res.get("vulns") or [])[:10]:
                    vid = vref["id"]
                    detail = {}
                    try:
                        dr = await client.get(OSV_VULN + vid)
                        if dr.status_code == 200:
                            detail = dr.json()
                    except httpx.HTTPError:
                        pass
                    summary = detail.get("summary") or vid
                    fixed = []
                    for aff in detail.get("affected", []):
                        for rng in aff.get("ranges", []):
                            fixed += [e["fixed"] for e in rng.get("events", []) if "fixed" in e]
                    findings.append(Finding(
                        ruleId=f"dep.{vid}", kind="security", category="dependency-vulnerability",
                        title=f"{dep.name}@{ver}: {summary}"[:200], description=(detail.get("details") or summary)[:2000],
                        severity=_sev_from_osv(detail), confidence="high", filePath=dep.manifest, line=1, endLine=1,
                        snippet=f'"{dep.name}": "{dep.version}"', why="A published advisory affects the declared version.",
                        recommendation=(f"Upgrade {dep.name} to {fixed[0]} or later." if fixed else f"Review advisory {vid} and upgrade {dep.name}."),
                        detectionMethod="osv.dev", evidenceType="verified",
                        fingerprint=hashlib.sha1(f"dep|{dep.manifest}|{dep.name}|{vid}".encode(), usedforsecurity=False).hexdigest(),
                        meta={"advisory": vid, "aliases": detail.get("aliases", []), "package": dep.name, "version": ver,
                              "fixedVersions": fixed[:5], "url": f"https://osv.dev/vulnerability/{vid}"},
                    ))
    except httpx.HTTPError as e:
        return findings, f"OSV query failed: {type(e).__name__}"
    return findings, None


def _write_tree(files: dict[str, str], root: Path) -> None:
    for rel, content in files.items():
        dest = (root / rel).resolve()
        if not str(dest).startswith(str(root.resolve())):
            continue  # defensive: never write outside the temp dir
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(content, encoding="utf-8")


def bandit_scan(files: dict[str, str]) -> tuple[list[Finding], str | None]:
    py = {k: v for k, v in files.items() if k.endswith(".py")}
    exe = shutil.which("bandit")
    if not py:
        return [], None
    if not exe:
        return [], "bandit not installed"
    out: list[Finding] = []
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        _write_tree(py, root)
        proc = subprocess.run([exe, "-r", str(root), "-f", "json", "-q"], capture_output=True, text=True, timeout=120,
                              env={**os.environ, "PYTHONWARNINGS": "ignore"})
        try:
            data = json.loads(proc.stdout or "{}")
        except json.JSONDecodeError:
            return [], "bandit produced unparseable output"
        sev = {"HIGH": "high", "MEDIUM": "medium", "LOW": "low"}
        for r in data.get("results", []):
            rel = Path(r["filename"]).resolve().relative_to(root.resolve()).as_posix()
            out.append(Finding(
                ruleId=f"bandit.{r['test_id']}", kind="security", category=r.get("test_name", "bandit"),
                title=r["issue_text"][:200], description=r["issue_text"], severity=sev.get(r["issue_severity"], "low"),
                confidence={"HIGH": "high", "MEDIUM": "medium"}.get(r["issue_confidence"], "low"), filePath=rel,
                line=r["line_number"], endLine=r.get("end_col_offset") and r["line_number"] or r["line_number"],
                snippet=r.get("code", ""), why=r["issue_text"], recommendation=f"See {r.get('more_info', 'Bandit docs')}",
                detectionMethod="bandit", evidenceType="static_analysis",
                fingerprint=hashlib.sha1(f"bandit|{r['test_id']}|{rel}|{r.get('code', '').strip()}".encode(), usedforsecurity=False).hexdigest(),
                cwe=f"CWE-{r['issue_cwe']['id']}" if r.get("issue_cwe") else None,
            ))
    return out, None


def semgrep_scan(files: dict[str, str]) -> tuple[list[Finding], str | None]:
    exe = shutil.which("semgrep")
    if not exe:
        return [], "semgrep not installed"
    out: list[Finding] = []
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        _write_tree(files, root)
        proc = subprocess.run([exe, "scan", "--config", "p/owasp-top-ten", "--json", "--quiet", "--metrics", "off", str(root)],
                              capture_output=True, text=True, timeout=300)
        try:
            data = json.loads(proc.stdout or "{}")
        except json.JSONDecodeError:
            return [], "semgrep produced unparseable output"
        sev = {"ERROR": "high", "WARNING": "medium", "INFO": "low"}
        for r in data.get("results", []):
            rel = Path(r["path"]).resolve().relative_to(root.resolve()).as_posix()
            msg = r["extra"].get("message", r["check_id"])
            out.append(Finding(
                ruleId=f"semgrep.{r['check_id']}", kind="security", category="semgrep", title=msg[:200], description=msg,
                severity=sev.get(r["extra"].get("severity"), "medium"), confidence="medium", filePath=rel,
                line=r["start"]["line"], endLine=r["end"]["line"], snippet=r["extra"].get("lines", ""),
                why=msg, recommendation="See the Semgrep rule documentation.", detectionMethod="semgrep",
                evidenceType="static_analysis",
                fingerprint=hashlib.sha1(f"semgrep|{r['check_id']}|{rel}|{r['extra'].get('lines', '').strip()}".encode(), usedforsecurity=False).hexdigest(),
            ))
    return out, None
