import pytest

from app.graph.builder import GraphBuilder
from app.graph.impact import analyze_impact
from app.parsers.deps import is_manifest, parse_manifest
from app.parsers.pipeline import analyze_file
from app.schemas import FileAnalysis


@pytest.fixture(scope="module")
def graph(repo_files):
    analyses = [analyze_file(p, c) for p, c in repo_files.items()]
    deps = [d for p, c in repo_files.items() if is_manifest(p) for d in parse_manifest(p, c)]
    return GraphBuilder(analyses, deps, "sample").build()


def _edges(graph, etype):
    return {(e["source"], e["target"]) for e in graph["edges"] if e["type"] == etype}


def test_mount_prefix_resolved(graph):
    paths = {(e["method"], e["path"]) for e in graph["endpoints"]}
    assert ("POST", "/api/loads") in paths and ("DELETE", "/api/loads/:id") in paths


def test_full_request_chain(graph):
    calls = _edges(graph, "CALLS")
    assert ("api:POST /api/loads", "sym:server/src/controllers/loadController.js#createLoad@4") in calls
    assert ("sym:server/src/controllers/loadController.js#createLoad@4", "sym:server/src/services/loadService.js#createLoad@4") in calls
    uses = _edges(graph, "USES_MODEL")
    assert ("sym:server/src/services/loadService.js#createLoad@4", "model:Load") in uses
    refs = {(e["source"], e["target"]): e for e in graph["edges"] if e["type"] == "REFERENCES"}
    http = refs[("sym:client/src/api/loads.ts#createLoad@17", "api:POST /api/loads")]
    assert http["confidence"] == "inferred"  # URL matching is heuristic and labelled as such
    assert ("model:Load", "model:Carrier") in refs


def test_imports_resolve_and_externals(graph):
    imports = _edges(graph, "IMPORTS")
    assert ("file:server/src/routes/loads.js", "file:server/src/controllers/loadController.js") in imports
    assert ("file:server/src/app.js", "pkg:express") in imports
    assert graph["metrics"]["unresolvedImports"] == 0


def test_unresolved_imports_are_flagged():
    fa = analyze_file("src/a.js", "const x = require('./missing'); module.exports = x;")
    g = GraphBuilder([fa]).build()
    un = [e for e in g["edges"] if e["target"] == "unresolved:./missing"]
    assert un and un[0]["resolved"] is False


def test_circular_dependency_detection():
    a = analyze_file("src/a.js", "const b = require('./b');\nmodule.exports = { a: 1 };")
    b = analyze_file("src/b.js", "const a = require('./a');\nmodule.exports = { b: 2 };")
    g = GraphBuilder([a, b]).build()
    assert g["cycles"] and set(g["cycles"][0]) == {"src/a.js", "src/b.js"}


def test_impact_of_model_change(graph):
    r = analyze_impact(graph["nodes"], graph["edges"], "model:Load")
    labels = {a["label"] for a in r["affected"]}
    assert {"createLoad", "updateStatus", "searchLoads"} <= labels
    eps = {e["label"] for e in r["affectedEndpoints"]}
    assert "POST /api/loads" in eps and "DELETE /api/loads/:id" in eps
    assert any(f["filePath"] == "client/src/api/loads.ts" for f in r["affectedFiles"])
    assert r["affectedTests"] and r["affectedTests"][0]["filePath"] == "server/tests/loadService.test.js"
    assert 0 <= r["score"] <= 100 and r["riskLevel"] in ("low", "medium", "high", "critical")
    assert "not a probability" in r["formula"]


def test_impact_leaf_function_is_low(graph):
    sid = next(n["id"] for n in graph["nodes"] if n["label"] == "sendEmail")
    r = analyze_impact(graph["nodes"], graph["edges"], sid)
    assert r["riskLevel"] == "low"
    assert [a["label"] for a in r["affected"] if a["distance"] == 1] == ["notifyCarriers"]


def test_impact_unknown_target(graph):
    with pytest.raises(KeyError):
        analyze_impact(graph["nodes"], graph["edges"], "sym:nope")


def test_graph_roundtrip_from_lite_dicts(repo_files):
    lite = [analyze_file(p, c).model_dump(exclude={"chunks"}) for p, c in repo_files.items()]
    g = GraphBuilder([FileAnalysis(**{**f, "chunks": []}) for f in lite]).build()
    assert g["metrics"]["endpoints"] == 7
