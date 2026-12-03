"""HTTP routes. Thin layer: validation + delegation to agents/services (no orchestration logic here)."""
from __future__ import annotations

import functools
import json
import logging

from fastapi import APIRouter, Depends, HTTPException
from sse_starlette.sse import EventSourceResponse

from ..agents.chat_agent import run_chat
from ..agents.compare_agent import analyze_comparison, summarize_comparison
from ..agents.docs_agent import generate_documentation
from ..agents.graph_context import delete_graph, load_graph, save_graph
from ..agents.impact_agent import run_impact
from ..agents.patch_agent import PatchValidationError, generate_patch, static_check
from ..agents.scan_agent import run_scan
from ..agents.test_agent import generate_tests, missing_coverage
from ..graph.builder import GraphBuilder
from ..llm.base import LLMNotConfigured, LLMProviderError
from ..parsers.deps import is_manifest, parse_manifest
from ..parsers.pipeline import analyze_file
from ..rag import indexer
from ..rag.retriever import hybrid_search
from ..schemas import Dependency, FileAnalysis
from ..services.security import require_service_token
from . import models as m

log = logging.getLogger("codemind.ai")
router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


def _llm_errors(fn):
    @functools.wraps(fn)
    async def wrapper(*args, **kwargs):
        try:
            return await fn(*args, **kwargs)
        except LLMNotConfigured as e:
            raise HTTPException(424, {"code": "LLM_NOT_CONFIGURED", "message": str(e)})
        except LLMProviderError as e:
            raise HTTPException(502, {"code": "LLM_PROVIDER_ERROR", "message": str(e)})
        except (PatchValidationError, ValueError) as e:
            raise HTTPException(422, {"code": "INVALID_MODEL_OUTPUT", "message": str(e)})
    return wrapper


def _lite(fa: FileAnalysis) -> dict:
    d = fa.model_dump(exclude={"chunks"})
    d["chunkCount"] = len(fa.chunks)
    return d


@router.post("/parse")
async def parse(body: m.IndexRequest):
    analyses = [analyze_file(f.path, f.content) for f in body.files]
    deps = [d.model_dump() for f in body.files if is_manifest(f.path) for d in parse_manifest(f.path, f.content)]
    return {"files": [_lite(a) for a in analyses], "dependencies": deps}


@router.post("/index")
async def index(body: m.IndexRequest):
    """Parses a batch of files, embeds new/changed chunks and removes stale ones (incremental)."""
    analyses = [analyze_file(f.path, f.content) for f in body.files]
    stats = await indexer.index_files(body.repositoryId, body.projectId, body.branch, body.commitSha, analyses)
    deps = [d.model_dump() for f in body.files if is_manifest(f.path) for d in parse_manifest(f.path, f.content)]
    return {"files": [_lite(a) for a in analyses], "dependencies": deps, "stats": stats}


@router.post("/index/delete")
async def delete(body: m.DeleteRequest):
    if body.filePaths:
        indexer.delete_files(body.repositoryId, body.branch, body.filePaths)
    else:
        indexer.delete_scope(body.repositoryId, None if body.allBranches else body.branch)
        delete_graph(body.repositoryId, None if body.allBranches else body.branch)
    return {"ok": True}


@router.post("/graph/build")
async def graph_build(body: m.GraphBuildRequest):
    files = [FileAnalysis(**{**f, "chunks": []}) for f in body.files]
    deps = [Dependency(**d) for d in body.dependencies]
    graph = GraphBuilder(files, deps, body.repositoryName).build()
    save_graph(body.repositoryId, body.branch, graph)
    return graph


@router.post("/graph/impact")
@_llm_errors
async def graph_impact(body: m.ImpactRequest):
    nodes, edges = body.nodes, body.edges
    if nodes is None or edges is None:
        g = load_graph(body.repositoryId, body.branch)
        if not g:
            raise HTTPException(404, {"code": "GRAPH_NOT_FOUND", "message": "Architecture graph not built for this branch"})
        nodes, edges = g["nodes"], g["edges"]
    try:
        return await run_impact(body.repositoryId, body.branch, nodes, edges, body.target, body.change, body.maxDepth)
    except KeyError:
        raise HTTPException(404, {"code": "TARGET_NOT_FOUND", "message": f"Entity {body.target} not found in graph"})


@router.post("/retrieve")
async def retrieve(body: m.RetrieveRequest):
    items = await hybrid_search(body.query, body.repositoryId, body.branch, body.k, body.filePaths, body.chunkTypes)
    return {"results": [{**i.citation(n).model_dump(), "sources": i.sources} for n, i in enumerate(items, 1)]}


@router.post("/chat")
async def chat(body: m.ChatRequest):
    async def events():
        try:
            async for ev in run_chat(body.repositoryId, body.branch, body.question,
                                     [h.model_dump() for h in body.history], body.filePaths):
                yield {"event": ev["type"], "data": json.dumps(ev)}
        except LLMProviderError as e:
            yield {"event": "error", "data": json.dumps({"type": "error", "code": "LLM_PROVIDER_ERROR", "message": str(e)})}
        except Exception:  # never leak internals to the client
            log.exception("chat failed")
            yield {"event": "error", "data": json.dumps({"type": "error", "code": "CHAT_FAILED", "message": "The assistant failed to answer."})}
    return EventSourceResponse(events(), ping=15)


@router.post("/analyze")
async def analyze(body: m.AnalyzeRequest):
    return await run_scan(body.kind, {f.path: f.content for f in body.files}, body.useLlm)


@router.post("/tests/generate")
@_llm_errors
async def tests_generate(body: m.TestGenRequest):
    return await generate_tests(body.filePath, body.content, body.symbol, body.related, body.existingTests, body.manifests, body.kinds)


@router.post("/tests/coverage-gaps")
async def tests_coverage(body: m.CoverageRequest):
    return {"gaps": missing_coverage(body.analyses, body.testContents)}


@router.post("/docs/generate")
@_llm_errors
async def docs_generate(body: m.DocsRequest):
    return await generate_documentation(body.docType, body.repositoryId, body.branch, body.repositoryName, body.analyses,
                                        body.endpoints, body.models, body.dependencies, body.files)


@router.post("/patches/generate")
@_llm_errors
async def patches_generate(body: m.PatchRequest):
    return await generate_patch(body.finding, body.files, body.related, body.instructions)


@router.post("/syntax-check")
async def syntax_check(body: m.SyntaxCheckRequest):
    return {"results": static_check(body.files)}


@router.post("/compare/analyze")
@_llm_errors
async def compare(body: m.CompareRequest):
    analysis = analyze_comparison(body.files)
    summary, usage = (await summarize_comparison(body.base, body.head, analysis, body.files)) if body.summarize else (None, {})
    return {**analysis, "summary": summary, "usage": usage}
