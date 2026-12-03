# Testing Strategy

All automated tests use **deterministic** components: the mock LLM (`LLM_PROVIDER=mock`, canned responses via `MOCK_LLM_FIXTURES`), hash embeddings, in-memory Qdrant, `mongodb-memory-server` (a real `mongod`), and stubbed OSV calls in engine unit tests. Real-provider evaluations are run separately (below). The shared fixture `fixtures/sample-repo` is a small Express/Mongoose/React app with deliberately planted bugs and vulnerabilities, so every layer asserts against known ground truth.

| Layer | Location | Runner | What it covers |
|---|---|---|---|
| AI engine unit/integration | `apps/ai-engine/tests` | pytest | parsers (JS/TS/Python, endpoints, mounts, Mongoose/SQLAlchemy models, usages, chunk ranges, malformed input), graph (request chain, mount prefixes, unresolved/circular imports, impact traversal & scoring), RAG (evaluation thresholds, metadata, **repository & branch isolation**, incremental indexing, stale deletion, duplicate suppression), analyzers (expected findings, evidence labels, dedupe stability, fingerprint stability across line shifts, AI findings must match evidence), HTTP API (service auth, SSE chat with citations, **hallucinated citation flagging**, graph facts in context, **prompt-injection containment**, impact, patches valid/invalid, docs without secrets, branch-compare breaking changes) |
| RAG evaluation | `app/evaluation/dataset.json`, `runner.py` | pytest + CLI | precision@k, recall@k, MRR over labelled queries |
| API integration | `apps/api/tests` | Vitest + Supertest; global setup starts MongoDB and the **real AI engine** | auth (cookies, CSRF, lockout, refresh rotation & reuse detection, email verification, reset, sessions, GitHub-not-configured), authorization & isolation (404 across tenants for repos, chat, findings, graph, impact, patches, conversations; viewer/developer/admin/owner rules), upload & indexing pipeline (all stages, idempotent re-index, embedding reuse, failure path, deletion), file viewer traversal, archive security (zip-slip variants, binaries, secrets), token encryption, chat SSE + persistence + export, scans + dedupe + ignore/resolve/regression lifecycle + exports, impact, architecture/trace, documentation, dashboard numbers vs DB, patch propose/approve/apply in isolated workspace/rollback/export/PR guard, test generation/edit/apply/sandbox refusal, coverage gaps, webhook signatures |
| Web unit | `apps/web/tests` | Vitest + React Testing Library (jsdom) | design-system components, citation chips, diff colouring, pagination, empty/error states, login/register validation and server errors, API client (CSRF header, refresh-and-retry, typed errors), route-protection middleware |
| End-to-end | `apps/web/e2e` | Playwright; `infrastructure/scripts/e2e-stack.mjs` boots MongoDB + AI engine + API + Next | register (with validation), honest GitHub-not-configured state, ZIP upload, live indexing to completion, file viewer, AI question with source references, security scan, finding detail, patch generate → approve → apply → export, test generation, branch comparison requirement, dashboard, logout & protected routes |

## Running

```bash
# AI engine
cd apps/ai-engine && python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt   # (bin/ on Linux/macOS)
.venv/Scripts/python -m pytest -q

# API (needs the engine venv above; starts MongoDB + engine automatically)
npm run build -w @codemind/shared-types && npm test -w @codemind/api

# Web unit tests
npm test -w @codemind/web

# End-to-end (installs browsers once)
npx playwright install chromium && npm run e2e -w @codemind/web
```

## Real-provider evaluations (not in CI)

With real keys (`LLM_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`, `EMBEDDING_PROVIDER=openai`), index `fixtures/sample-repo` (or a representative internal repository) and run `python -m app.evaluation.runner <repositoryId> <branch>`; review answer faithfulness on the dataset questions manually or with an LLM judge. These cost money and are non-deterministic, so they are intentionally excluded from CI.

## Policy

A feature is complete only when its tests ran and passed. Reports in `IMPLEMENTATION_PROGRESS.md` list only executed runs; anything not executed is listed as such.
