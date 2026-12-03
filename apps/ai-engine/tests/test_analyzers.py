import pytest

from app.agents.scan_agent import run_scan


def _by_rule(findings):
    out = {}
    for f in findings:
        out.setdefault(f["ruleId"], []).append(f)
    return out


@pytest.fixture(scope="module")
async def security(repo_files):
    return await run_scan("security", repo_files, use_llm=False)


async def test_security_findings_detected(security):
    rules = _by_rule(security["findings"])
    assert any(f["filePath"] == "server/src/middleware/auth.js" and f["line"] == 4 for f in rules["sec.hardcoded-secret"])
    nosql = rules["sec.nosql-injection"][0]
    assert (nosql["filePath"], nosql["line"]) == ("server/src/controllers/loadController.js", 19)
    assert rules["sec.path-traversal"][0]["filePath"] == "server/src/utils/files.js"
    assert rules["sec.command-injection"][0]["line"] == 12
    assert rules["sec.weak-hash"] and rules["sec.cors-wildcard"] and rules["sec.xss-sink"]
    missing = {f["meta"]["endpoint"] for f in rules["sec.missing-auth"]}
    assert missing == {"POST /search", "DELETE /:id"}


async def test_findings_are_labelled_static_and_never_confirmed(security):
    for f in security["findings"]:
        assert f["evidenceType"] in ("static_analysis", "verified")
        assert f["snippet"] and f["fingerprint"] and f["detectionMethod"]


async def test_no_findings_in_test_files_for_secret_rules(security):
    assert not any(f["filePath"].startswith("server/tests/") and f["ruleId"].startswith("sec.") for f in security["findings"])


async def test_dedup_is_stable_across_runs(repo_files, security):
    again = await run_scan("security", repo_files, use_llm=False)
    assert {f["fingerprint"] for f in again["findings"]} == {f["fingerprint"] for f in security["findings"]}


async def test_fingerprint_survives_line_shift(repo_files):
    shifted = dict(repo_files)
    shifted["server/src/utils/files.js"] = "// header\n// another\n" + repo_files["server/src/utils/files.js"]
    a = await run_scan("security", repo_files, use_llm=False)
    b = await run_scan("security", shifted, use_llm=False)
    fa = {f["fingerprint"] for f in a["findings"] if f["filePath"].endswith("files.js")}
    fb = {f["fingerprint"] for f in b["findings"] if f["filePath"].endswith("files.js")}
    assert fa == fb


async def test_bug_findings(repo_files):
    res = await run_scan("bugs", repo_files, use_llm=False)
    rules = _by_rule(res["findings"])
    assert rules["bug.async-foreach"][0]["filePath"] == "server/src/services/loadService.js"
    leak = rules["bug.effect-leak"][0]
    assert leak["filePath"] == "client/src/components/LoadBoard.tsx" and "setInterval" in leak["title"]


async def test_performance_findings(repo_files):
    res = await run_scan("performance", repo_files, use_llm=False)
    rules = _by_rule(res["findings"])
    n1 = rules["perf.n-plus-one"][0]
    assert n1["filePath"] == "server/src/services/loadService.js" and n1["line"] == 16
    assert rules["perf.full-lodash"]
    idx = {f["meta"]["field"] for f in rules["perf.missing-index"]}
    assert "customerEmail" in idx and "status" not in idx  # status is the leading key of a compound index


async def test_llm_findings_require_matching_evidence(repo_files):
    from app.llm import mock_provider
    mock_provider.register("Review this file for bug issues", '''{"findings": [
      {"title": "Null dereference when load missing", "line": 24, "evidence": "load.status = status;", "severity": "medium",
       "confidence": "medium", "category": "null-safety", "description": "findById may return null", "why": "crash",
       "recommendation": "check for null", "suggestedTest": "", "reproduction": "unknown id"},
      {"title": "Hallucinated issue", "line": 3, "evidence": "this text does not exist anywhere", "severity": "high"}
    ]}''')
    res = await run_scan("bugs", {"server/src/services/loadService.js": repo_files["server/src/services/loadService.js"]}, use_llm=True)
    ai = [f for f in res["findings"] if f["evidenceType"] == "ai_inferred"]
    assert [f["title"] for f in ai] == ["Null dereference when load missing"]
    assert ai[0]["line"] == 24
