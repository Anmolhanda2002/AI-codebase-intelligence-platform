# Project Architecture

CodeMind AI is a three-service monorepo with clear boundaries:

```
┌────────────┐  same-origin /api, /socket.io  ┌──────────────────────────┐  bearer service token  ┌──────────────────────────┐
│  apps/web  │ ─────────────────────────────▶ │        apps/api          │ ─────────────────────▶ │      apps/ai-engine      │
│ Next.js 15 │ ◀── SSE (chat), Socket.IO ──── │ Express · Mongoose ·     │ ◀── JSON / SSE ─────── │ FastAPI · LangGraph ·    │
│ App Router │                                │ BullMQ workers · RBAC    │                        │ Tree-sitter · NetworkX · │
└────────────┘                                └──────────┬───────────────┘                        │ Qdrant · SQLite FTS5     │
                                                         │                                        └───────────┬──────────────┘
                                   MongoDB (system of record) · Redis (queues) · S3/local (archives)          │ LLM / embedding providers
                                                                                                              ▼ (Anthropic, OpenAI, Gemini)
```

| Service | Owns | Does NOT own |
|---|---|---|
| **web** (`apps/web`) | UI, client state (Zustand), server state cache (TanStack Query), route guard | Any authorization decision (API is the source of truth) |
| **api** (`apps/api`) | Users, orgs, RBAC, sessions, GitHub OAuth & tokens, repositories, archives, indexing/scan jobs, findings lifecycle, patches & isolated workspaces, audit/usage logs, OpenAPI | Parsing, embeddings, LLM calls |
| **ai-engine** (`apps/ai-engine`) | Parsing (Tree-sitter), chunking, embeddings, vector + keyword indexes, hybrid retrieval, graph analysis, agents (LangGraph), static analyzers, LLM adapters | User identity, permissions, persistence of business data |

The API authorizes **every** request before calling the engine and passes only `repositoryId` + `branch` scopes; the engine filters all retrieval by both.

## Request lifecycles

**Repository indexing** (`apps/api/src/services/indexing.ts`) — a BullMQ job (inline in-process queue when `REDIS_URL` is empty, development only):

1. validation → 2. metadata (resolve branch → commit SHA) → 3. source retrieval (GitHub zipball via the user's encrypted token, or the uploaded archive from storage) → hardened ZIP extraction → 4. filtering (ignored dirs, binaries, lockfiles, secrets, size limits) → incremental diff by SHA-256 against `IndexedFile` → 5. batched `POST /v1/index` to the engine (parse + chunk + embed only changed chunks) → persist `IndexedFile`/`CodeSymbol` → 6. stale cleanup → 7. `POST /v1/graph/build` → persist `DependencyNode`/`DependencyEdge` → 8. Git history (GitHub API) → 9. quality checks → 10. atomic workspace swap, complete.

Progress is persisted per stage and pushed over Socket.IO (`index:progress`). Retries use exponential backoff; permanent errors (invalid archive, no source files, cancellation) skip retries; failed jobs remain in BullMQ's failed set (dead-letter) and the `RepositoryIndex` records the error. Re-indexing the same commit is a no-op unless forced.

**Chat** — `POST /api/v1/ai/chat` (SSE) → API checks membership, quota, indexed branch → streams `POST /v1/chat` from the engine → LangGraph: `route_intent → retrieve (hybrid) → expand_graph (relationship facts) → generate (streamed) → verify_citations` → API persists the conversation, citations and token usage.

**Scans** — `POST /api/v1/analysis/{bugs|security|performance}` → job → engine `POST /v1/analyze` (LangGraph: `static_rules → external_tools → llm_review → consolidate`) → API reconciles findings by fingerprint (dedupe, regressions, auto-resolve) → health score.

**Patches** — finding → engine proposes search/replace edits → unified diff + syntax check → user approves → API copies the indexed snapshot into an **isolated patch workspace** and applies the change there → static checks → optional sandboxed tests (Docker) → export `.patch` or open a **draft** PR after explicit confirmation by an admin.

## Directory map

```
apps/web         app/(auth) app/(app) components/ui components/layout features/* hooks lib e2e tests
apps/api         src/{config,middleware,models,modules/*,services,jobs,db,utils} tests
apps/ai-engine   app/{api,agents,rag,parsers,graph,embeddings,analyzers,llm,evaluation,services} tests
packages/shared-types   domain constants & DTOs shared by web and api
fixtures/sample-repo    realistic Express/Mongoose/React repo with planted issues (used by all test layers)
infrastructure          Dockerfiles, e2e stack script
```

## Key design decisions

- **GitHub content via zipball, not `git clone`**: one hardened extraction path for uploads and GitHub; no git binary runs against untrusted repositories; respects token scope.
- **Engine is stateless w.r.t. business data**: vectors/keyword index/graph cache are derived data and can be rebuilt by re-indexing.
- **Hybrid retrieval** (Qdrant vectors + SQLite FTS5 BM25, RRF fusion, reranking, overlap de-duplication) because identifier-heavy code queries need lexical matching.
- **Evidence labelling everywhere**: `verified`, `static_analysis`, `ai_inferred`, `runtime_confirmed` on findings; `verified`/`inferred` on every graph edge.
- **Honest degradation**: no LLM key → assistant answers in *evidence-only* mode; no Docker sandbox → tests are reported as "not run"; no GitHub OAuth app → UI says so. Nothing is faked.
