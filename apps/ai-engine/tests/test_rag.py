import pytest

from app.evaluation.runner import evaluate
from app.parsers.pipeline import analyze_file
from app.rag import indexer
from app.rag.retriever import hybrid_search


async def _index(repo_id, branch, files, sha="c1"):
    analyses = [analyze_file(p, c) for p, c in files.items()]
    return await indexer.index_files(repo_id, "proj", branch, sha, analyses)


@pytest.fixture(scope="module")
async def indexed(repo_files):
    await _index("repoA", "main", repo_files)
    return "repoA"


async def test_retrieval_quality_meets_thresholds(indexed):
    res = await evaluate(indexed, "main")
    # Thresholds for the deterministic hash embedder + BM25 hybrid. Real embedders should exceed these.
    assert res["recall_at_k"] >= 0.85, res
    assert res["mrr"] >= 0.7, res
    assert res["precision_at_k"] >= 0.3, res


async def test_metadata_on_every_chunk(indexed):
    items = await hybrid_search("createLoad", indexed, "main", k=5)
    p = items[0].payload
    for key in ("repositoryId", "projectId", "branch", "commitSha", "filePath", "language", "chunkType", "symbolName",
                "startLine", "endLine", "contentHash", "embeddingModel", "lastIndexedAt"):
        assert key in p
    assert p["repositoryId"] == "repoA" and p["branch"] == "main"


async def test_repository_isolation(repo_files, indexed):
    other = {"lib/secret_feature.js": "function uniqueBillingReconciler() { return 42; }\nmodule.exports = { uniqueBillingReconciler };"}
    await _index("repoB", "main", other)
    a = await hybrid_search("uniqueBillingReconciler", indexed, "main", k=10)
    assert all(i.payload["repositoryId"] == "repoA" for i in a)
    assert not any("secret_feature" in i.payload["filePath"] for i in a)
    b = await hybrid_search("createLoad", "repoB", "main", k=10)
    assert all(i.payload["repositoryId"] == "repoB" for i in b)


async def test_branch_isolation(repo_files, indexed):
    feature = dict(repo_files)
    feature["server/src/services/invoiceService.js"] = "async function generateInvoicePdf(load) { return load; }\nmodule.exports = { generateInvoicePdf };"
    await _index("repoA", "feature/invoices", feature)
    main = await hybrid_search("generateInvoicePdf invoice", indexed, "main", k=10)
    assert not any("invoiceService" in i.payload["filePath"] for i in main)
    feat = await hybrid_search("generateInvoicePdf invoice", indexed, "feature/invoices", k=3)
    assert feat[0].payload["filePath"] == "server/src/services/invoiceService.js"


async def test_incremental_indexing_reuses_and_deletes(repo_files):
    files = {"src/x.js": "function alpha() { return 1; }\nfunction beta() { return 2; }\nmodule.exports = { alpha, beta };"}
    s1 = await _index("repoInc", "main", files, "c1")
    assert s1["embedded"] == s1["chunks"] and s1["reused"] == 0
    s2 = await _index("repoInc", "main", files, "c2")
    assert s2["embedded"] == 0 and s2["reused"] == s1["chunks"]
    files2 = {"src/x.js": "function alpha() { return 100; }\nmodule.exports = { alpha };"}
    s3 = await _index("repoInc", "main", files2, "c3")
    assert s3["deleted"] >= 1  # beta's chunk removed
    hits = await hybrid_search("beta", "repoInc", "main", k=10)
    assert not any(i.payload.get("symbolName") == "beta" for i in hits)


async def test_delete_files_removes_vectors(repo_files):
    await _index("repoDel", "main", {"a.js": "function gamma() {}", "b.js": "function delta() {}"})
    indexer.delete_files("repoDel", "main", ["a.js"])
    hits = await hybrid_search("gamma delta", "repoDel", "main", k=10)
    assert {i.payload["filePath"] for i in hits} == {"b.js"}


async def test_duplicate_overlap_suppression(indexed):
    items = await hybrid_search("listLoadsWithCarriers carrier findById", indexed, "main", k=10)
    ranges = [(i.payload["filePath"], i.payload["startLine"], i.payload["endLine"]) for i in items]
    assert len(ranges) == len(set(ranges))


async def test_unknown_topic_returns_no_strong_match(indexed):
    items = await hybrid_search("stripe webhook signature verification", indexed, "main", k=5)
    assert not any("stripe" in i.payload.get("text", "").lower() for i in items)
