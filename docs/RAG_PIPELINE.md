# Multi-layer RAG Pipeline

Code: `apps/ai-engine/app/{parsers,rag,graph,embeddings}`.

## Layers extracted per file (`parsers/pipeline.py`)

| Layer | What | How |
|---|---|---|
| 1 File | path, extension, size, language, purpose (route/controller/service/model/component/hook/test/config/api-client…), imports, exports, unused imports, leading content | `languages.py`, Tree-sitter |
| 2 Symbols | functions, function expressions, arrow functions (incl. wrapped `asyncHandler(async () => …)`), classes, methods, class-field arrow methods, interfaces, types, enums, exported constants, params, return types, docstrings/leading comments, line ranges, call sites, `extends`/`implements` | `treesitter_extractor.py` (dedicated JS/TS/TSX and Python walkers; generic walker for Go, Java, Rust, Ruby, PHP, C#, Kotlin) |
| 3 API | Express (`router.get`, `router.route().get().post()`), mounts (`app.use('/api/x', router)`), NestJS decorators, Next.js app-router `route.ts` and `pages/api`, FastAPI, Flask; handlers, middleware, auth & validation detection; **client calls** (axios/fetch/requests) | `api_extractor.py` |
| 4 Database | Mongoose schemas & models (types, required, unique, index, enum, ref, default, compound indexes, collection), SQL `CREATE TABLE`, Prisma, SQLAlchemy/Django; model usages with queried fields | `model_extractor.py` |
| 5 Dependencies | package.json, requirements*.txt, pyproject.toml, go.mod; internal vs external imports; circular deps; unused declared deps | `deps.py`, `graph/builder.py` |
| 6 Git history | recent commits, authors, frequently modified files, files touched by fix commits | API service via GitHub REST (`services/indexing.ts`) — only what the provider exposes |
| 7 Graph | repository, directory, file, function, class, component, api, model, collection, external, unresolved nodes; IMPORTS, CALLS, EXPORTS, USES_MODEL, EXPOSES_ENDPOINT, DEPENDS_ON, EXTENDS, IMPLEMENTS, REFERENCES, CONTAINS, DEFINES_MODEL, PERSISTS_TO edges | `graph/builder.py` (NetworkX for cycles/centrality) |

**Resolution & confidence.** Relative/alias (`@/`, `~/`) JS imports and Python modules resolve to files; calls resolve through local symbols → imported module exports → `this/self` → unique global name (marked `inferred`). Router mount prefixes propagate through imports, so `router.post('/')` in `routes/loads.js` mounted at `/api/loads` becomes `POST /api/loads`. Client calls are matched to endpoints by method + path pattern (`/api/loads/${id}` ↔ `/api/loads/:id`) and labelled `inferred`. Unresolvable internal imports create `unresolved:` nodes instead of being dropped.

## Chunking (`rag/chunker.py`)

Every chunk text starts with `// path:start-end [type name] (language)` so the model always sees provenance.

- `file` — summary (purpose, imports, exports, symbol list, endpoints, models) + first 30 lines
- `symbol` — one per function/method/class (classes > 160 lines contribute a header chunk; their methods are chunked separately; long functions split into overlapping windows)
- `api` — endpoint descriptor (method, path, handlers, middleware, auth/validation flags) + surrounding code
- `model` — schema descriptor (fields with types/required/unique/indexed/enum/ref) + source
- `window` — 80-line windows over code not covered by any symbol/model chunk

## Indexing (`rag/indexer.py`) — incremental

Point id = UUIDv5(`repositoryId|branch|filePath|chunkKey`). For each file: load existing points → unchanged `contentHash` + same `embeddingModel` → **reuse** (only `commitSha`/`lastIndexedAt` refreshed) → changed/new → embed in batches of 64 → upsert; ids no longer produced → **deleted** from Qdrant and FTS. Removed files are deleted by filter. The API additionally skips unchanged files entirely using its own SHA-256 per file.

Payload on every vector: `repositoryId, projectId, branch, commitSha, filePath, language, chunkType, symbolName, startLine, endLine, contentHash, embeddingModel, lastIndexedAt` (+ `text`, `purpose`).

## Embeddings (`embeddings/providers.py`)

`EMBEDDING_PROVIDER=openai` (text-embedding-3-small/large) · `fastembed` (local BGE via ONNX, optional install) · `hash` (deterministic signed feature hashing over identifier tokens — **tests/offline only; rejected in production**). Collections are namespaced by embedder name and dimension, so switching models never mixes vector spaces.

## Retrieval (`rag/retriever.py`)

1. Vector search (Qdrant, top 40) and BM25 search (SQLite FTS5 over camelCase/snake_case-split tokens, top 40) — both filtered by `repositoryId` **and** `branch` (+ optional `filePath`/`chunkType` metadata filters).
2. Reciprocal Rank Fusion (k = 60).
3. Reranking: `lexical` (identifier overlap, symbol/path name hits, chunk-type prior) by default, or a cross-encoder (`cross-encoder/ms-marco-MiniLM-L-6-v2`, optional dependency).
4. Overlap de-duplication: chunks covering ≥ 80 % of an already selected range in the same file are dropped.
5. Context assembly up to `MAX_CONTEXT_CHARS`, numbered `[S1]…[Sn]`; graph relationship facts (`agents/graph_context.py`) are appended with `[verified]`/`[inferred]` tags.

## Grounding & citation verification

The system prompt forbids inventing files/lines, requires inline `[S#]` citations, separates Verified vs Inferred, and treats repository text as untrusted data (prompt-injection guard). After generation, `validate_citations` keeps only cited ids that were actually retrieved and flags unknown ids to the user. With no LLM configured, the assistant returns the retrieved evidence itself (evidence-only mode).

## Evaluation (`app/evaluation/`)

`dataset.json` — labelled queries over `fixtures/sample-repo` with expected files. `runner.py` computes precision@k, recall@k and MRR (`python -m app.evaluation.runner <repoId> <branch>`). CI asserts minimum thresholds with the deterministic hash embedder (recall@5 ≥ 0.85, MRR ≥ 0.7); real embedders should exceed these. Additional tests cover repository isolation, branch isolation, incremental indexing, stale deletion, duplicate suppression, hallucinated-citation detection and prompt-injection containment.
