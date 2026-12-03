# Implementation Progress, Test Report and Known Limitations

_Last updated: 2026-12-01._ This report includes only test runs that were actually executed in the development environment: Windows 11, Node 24.16, Python 3.14.7.

## Phase status

| Phase | Status | Notes |
|---|---|---|
| 1. Architecture & planning | ✅ | `docs/PROJECT_ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_DOCUMENTATION.md` |
| 2. Foundation (monorepo, Next.js, Express, FastAPI, Mongo/Redis/Qdrant, Compose) | ✅ | Compose and Dockerfiles are written but have **not** been run, because Docker is not installed here. See Limitations. |
| 3. Authentication & dashboard | ✅ | Register, login, logout, email verification, forgot/reset password, GitHub OAuth, protected routes, sessions, RBAC, design system, dashboard driven by the database |
| 4. Repository integration | ✅ | GitHub import (OAuth plus zipball), ZIP upload, branch selection, BullMQ indexing, Socket.IO progress, cancellation, webhooks |
| 5. Code intelligence engine | ✅ | Tree-sitter, all seven layers, multi-layer chunking, embeddings, hybrid retrieval, reranking, architecture graph |
| 6. AI agents | ✅ | Repository, bug, security, performance, test, documentation and impact agents, plus fix recommendation (LangGraph where multi-step) |
| 7. Advanced functionality | ✅ | Branch comparison, dependency explorer, patches in isolated workspaces, Docker sandbox runner, draft PRs |
| 8. Testing & security | ✅ | 123 automated tests across four layers, all passing (below) |
| 9. Production readiness | ✅ / ⚠️ | Logging, request IDs, health/readiness probes, audit log, CI workflow, docs. CI and Docker images have not yet been run on real infrastructure. |

## Test execution report

| Suite | Command | Result |
|---|---|---|
| AI engine (pytest): parsers, graph, RAG evaluation and isolation, analyzers, HTTP API incl. hallucination and prompt-injection tests | `apps/ai-engine: .venv/Scripts/python -m pytest -q` | **47 passed**, 0 failed |
| AI engine static security (Bandit) | `bandit -r app -lll` | **0 high, 0 medium**, 5 low. All 5 lows are intentional `subprocess` calls that run Bandit/Semgrep on a temp copy. |
| API typecheck | `tsc --noEmit` (TypeScript 7.0.2) | **0 errors** |
| API integration (Vitest + Supertest, real MongoDB via mongodb-memory-server, real AI engine) | `npm test -w @codemind/api` | **51 passed** in 6 files, 0 failed |
| Web typecheck | `tsc --noEmit` (TypeScript 6.0.3) | **0 errors** |
| Web unit (Vitest + RTL) | `npm test -w @codemind/web` | **14 passed**, 0 failed |
| Web production build | `next build` | **Succeeded**: 23 routes plus middleware, lint and type validation passed |
| End-to-end (Playwright, full stack, Chrome) | `PW_CHANNEL=chrome npm run e2e -w @codemind/web` | **11 passed**, 0 failed |

The E2E run covers:
- protected-route redirect
- registration with validation
- the honest "GitHub not configured" state
- ZIP upload, live indexing to completion, and the file viewer
- an assistant answer with source references
- a security scan and the finding detail view
- patch generate → approve → apply → `.patch` export
- test generation
- branch-comparison requirements
- dashboard metrics and logout

### Defects found by the tests and fixed during this phase

1. **Tree-sitter Python grammar change:** docstrings now parse as a `docstring` node, so they were not being read. Fixed by handling the new node.
2. **CommonJS exports:** symbols exported via `module.exports = {…}` were not marked exported. This affected coverage gaps and breaking-change detection. Fixed.
3. **ZIP traversal error code:** yauzl's own rejection of `..` and absolute paths was reported as a corrupt archive instead of an unsafe one. Fixed.
4. **Rate limiter:** the express-rate-limit key generator was not IPv6-safe. Fixed.
5. **Analysis pages crashed before a repository was selected.** A disabled query has no data, but the page still dereferenced `data!`. Found by E2E and fixed.
6. **Dialogs were off-center and their action buttons were unreachable.** The fade-in animation's `transform` overrode the centering transform. Found by E2E and fixed.
7. **OSV network calls leaked into module-scoped unit-test fixtures.** The stub is now session-scoped.

## Security report (summary)

The full design is in `docs/SECURITY_DESIGN.md`. These controls are verified by tests that ran:

- **Authentication:**
  - bcrypt hashing and lockout after 5 failures
  - httpOnly cookies
  - double-submit CSRF, enforced (a request without the header gets 403)
  - refresh-token rotation, with all sessions revoked when a rotated token is reused
  - single-use verification and reset tokens
  - password reset revokes sessions
  - no account enumeration via forgot-password
- **Tenant isolation:**
  - A non-member gets 404 for repositories, files, chat, findings (list, detail and update), the graph, impact analysis, patch generation and conversations.
  - Role ladder enforced: a viewer can't scan or index, a developer can't delete repositories or manage members, and the last owner can't be removed.
  - The vector store and keyword index isolate data per repository and per branch.
- **Untrusted content:**
  - Path traversal (`../`, nested `..`, absolute paths, drive letters), non-ZIP uploads, binary files, real `.env` files and private keys are all rejected or skipped.
  - The file viewer rejects path traversal.
  - Text inside the repository never reaches the system prompt (prompt-injection test).
  - Citations the model makes up are detected and flagged.
  - AI findings that don't match the cited line are discarded.
- **Secrets:**
  - GitHub tokens are encrypted with AES-256-GCM, and tampering is detected.
  - Generated docs exclude hardcoded secret values (tested with the planted JWT secret).
  - Error responses never contain stack traces.
- **Safety:**
  - Patches apply only to an isolated copy; the original snapshot is verified unchanged.
  - Rollback restores the original content.
  - Opening a pull request needs `confirm: true`, admin role and a GitHub repository.
  - Without a configured sandbox, running tests is refused (424) rather than reported as passed.
  - Webhook HMAC signatures are verified.
- **Dependency scanning:** findings come from the live OSV.dev database. During the visual review it flagged real advisories for the sample repo's lodash 4.17.15 and mongoose 5.13.0.

## Known limitations

1. **Docker not run here.** `docker-compose.yml` and the three Dockerfiles have not been run on this machine, which has no Docker. The CI workflow has not been run on GitHub yet.
2. **No real LLM or embedding provider was exercised.** All automated tests use the deterministic mock LLM and the lexical `hash` embedder by design. The Anthropic, OpenAI and Gemini adapters, OpenAI embeddings and the optional fastembed/cross-encoder paths are implemented but need real keys to evaluate (see `TESTING_STRATEGY.md`). Real retrieval quality depends on the embedding model chosen.
3. **GitHub paths not run end to end.** These are implemented against the GitHub REST API but not exercised here, because no OAuth app or token was available: OAuth login/connect, repository listing and import, zipball download, Git history, branch comparison, PR creation and webhook-triggered re-indexing (only the signature check is tested). The UI and API report "not configured" rather than simulating success.
4. **Sandboxed test execution is untested.** It requires `SANDBOX_DRIVER=docker` and has not been run. The container also has no network, so the repository's dependencies must already be present in the patch workspace (for example a vendored `node_modules`). Otherwise the test run will report failure.
5. **ESLint is not integrated as a scanner.** It needs each repository's own configuration and installed plugins. Semgrep and Bandit run only if installed on the AI-engine host; the Docker image includes Bandit. Semgrep's registry rules need network access.
6. **Static analysis is heuristic.**
   - Rules are pattern- and structure-based, so false positives and negatives occur. Findings are labelled with their evidence type and confidence for that reason.
   - Performance findings are static estimates only.
   - The impact score and health score are documented heuristics, not probabilities.
7. **Symbol extraction depth varies by language.** Dedicated, deep walkers exist for JS/TS/TSX and Python. Go, Java, Rust, Ruby, PHP, C# and Kotlin use a generic Tree-sitter walker with shallower extraction. Other languages get file and window chunks only.
8. **Graph resolution uses heuristics in places.** Call resolution for dynamic dispatch, dependency injection and re-export chains is best-effort and labelled `inferred`. TypeScript path aliases other than `@/` and `~/` are not yet read from `tsconfig.json`.
9. **Scaling caveats.**
   - The in-memory rate-limit store is per process; use a shared store with multiple API replicas.
   - The engine's graph cache and SQLite FTS index are local to each engine instance. Run one engine replica per volume, or move keyword search to Qdrant sparse vectors or a shared store.
   - Very large repositories are bounded by `MAX_REPO_FILES`, `MAX_FILE_KB` and `MAX_EXTRACTED_MB`.
10. **Workspaces are kept as plain records.** The `Workspace` model exists, but repositories are grouped by organization in the UI. Workspace-level grouping is not surfaced.
11. **Toolchain notes.**
    - The web app pins TypeScript 6 because Next 15 cannot use the TypeScript 7 native compiler API. The API uses TypeScript 7.
    - Next resolves the `@/` alias through an explicit webpack alias.
    - The E2E suite was run against installed Google Chrome (`PW_CHANNEL=chrome`). CI uses Playwright's bundled Chromium.

## Suggested next steps

1. Run `docker compose up --build` and the CI workflow on real infrastructure.
2. Configure Anthropic and OpenAI keys, then run the retrieval and answer-faithfulness evaluation against a real repository.
3. Register a GitHub OAuth app and exercise import, branch comparison and the PR flow end to end.
4. Enable the Docker sandbox and validate test execution with a dependency-install strategy.
5. Add a shared rate-limit store, and consider moving keyword search into Qdrant for horizontal engine scaling.
