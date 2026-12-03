# CodeMind AI

CodeMind AI is a codebase intelligence platform. You connect a GitHub repository or upload a ZIP archive, and it indexes the code. Then you can:

- ask questions and get answers that cite real files and lines;
- scan for bugs, security vulnerabilities and performance problems;
- trace dependencies from the UI through the API to the database, and check the impact of a change before you make it;
- generate tests and documentation;
- review AI-proposed fixes as diffs. Fixes are never pushed without explicit approval.

| | |
|---|---|
| **Web** (`apps/web`) | Next.js 15, React 19, TypeScript, Tailwind, Radix UI, TanStack Query, Zustand, React Hook Form + Zod, Recharts, Monaco, React Flow |
| **API** (`apps/api`) | Express, TypeScript, MongoDB/Mongoose, BullMQ/Redis, Socket.IO, GitHub OAuth/REST, S3-compatible storage |
| **AI engine** (`apps/ai-engine`) | FastAPI, LangGraph, Tree-sitter, NetworkX, Qdrant, SQLite FTS5, Anthropic / OpenAI / Gemini adapters |

The docs folder has the design documentation:

- [Architecture](docs/PROJECT_ARCHITECTURE.md)
- [Database schema](docs/DATABASE_SCHEMA.md)
- [API reference](docs/API_DOCUMENTATION.md) (interactive version at `/api/docs`)
- [RAG pipeline](docs/RAG_PIPELINE.md)
- [Agents](docs/AGENT_ARCHITECTURE.md)
- [Security](docs/SECURITY_DESIGN.md)
- [Testing](docs/TESTING_STRATEGY.md)
- [Progress, test report and known limitations](docs/IMPLEMENTATION_PROGRESS.md)

## Quick start with Docker (recommended)

```bash
cp .env.example .env
# Required: ENCRYPTION_KEY, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, AI_ENGINE_SERVICE_TOKEN
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # use for ENCRYPTION_KEY
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"      # use for each JWT secret / service token
# Recommended: ANTHROPIC_API_KEY (LLM) and OPENAI_API_KEY + EMBEDDING_PROVIDER=openai (semantic embeddings)
docker compose up --build
```

Open http://localhost:3000. Compose starts MongoDB, Redis, Qdrant, MinIO, the AI engine, the API and the web app.

## Local development without Docker

You need Node 20+ and Python 3.12+. MongoDB is also required: run it locally or point `MONGODB_URI` at an Atlas cluster. Redis and Qdrant are optional in development:

- Without `REDIS_URL`, jobs run in an in-process queue.
- Without `QDRANT_URL`, Qdrant runs in embedded local mode under `QDRANT_PATH`.

```bash
npm install
npm run build -w @codemind/shared-types

# AI engine
cd apps/ai-engine
python -m venv .venv
.venv/Scripts/pip install -r requirements-dev.txt   # Windows; use .venv/bin/pip on macOS/Linux
.venv/Scripts/python -m uvicorn app.main:app --port 8000

# API (new terminal, repository root)
npm run dev:api        # http://localhost:4000, OpenAPI docs at /api/docs

# Web (new terminal)
npm run dev:web        # http://localhost:3000 (proxies /api and /socket.io to the API)
```

## Configuration

Every setting is listed in [`.env.example`](.env.example) and validated at startup. In production, a service refuses to start if a required secret is missing or a test-only provider is configured.

| Capability | Configure | If not configured |
|---|---|---|
| LLM answers, AI review, test and patch generation, narrative docs | `LLM_PROVIDER` + matching API key. The default is Anthropic `claude-opus-5-5`. | The assistant runs in **evidence-only mode**: it shows retrieved code without a generated explanation. Test and patch generation return `LLM_NOT_CONFIGURED`. Static scans, the graph, impact scores and reference docs still work. |
| Semantic embeddings | `EMBEDDING_PROVIDER=openai` (or `fastembed` for local BGE) | `hash`, a lexical embedding for development only that is rejected in production |
| GitHub import, private repos, branch comparison, PRs | A GitHub OAuth app with callback `${API_URL}/api/v1/auth/github/callback`, plus `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` | The UI says so. ZIP upload still works. |
| Push-triggered re-indexing | `GITHUB_WEBHOOK_SECRET` and a GitHub webhook pointing at `/api/v1/webhooks/github` | Use manual re-index |
| Running generated tests | `SANDBOX_DRIVER=docker` (needs a Docker daemon) | Tests are reported as **not run**, never as passed |
| Email | `SMTP_*` | In development, emails (verification and reset links) are written to the API log |

## Tests

```bash
cd apps/ai-engine && .venv/Scripts/python -m pytest -q   # engine: parsers, graph, RAG eval, analyzers, API
npm test -w @codemind/api                                # API integration (real MongoDB + real AI engine)
npm test -w @codemind/web                                # web unit tests
npm run e2e -w @codemind/web                             # Playwright, full stack
```

## Deployment

- Build the three images from `infrastructure/docker/`. In production, run MongoDB, Redis and Qdrant as managed services or with persistent volumes, and use S3 for archives (`STORAGE_DRIVER=s3`).
- Put the web app and the API behind one origin, or set `CORS_ORIGINS`. Set `TRUST_PROXY=true` behind a load balancer.
- The API process runs the HTTP server and the BullMQ workers. To scale workers, run more API replicas; they share the Redis queue. When running more than one replica, configure a shared rate-limit store.
- Liveness and readiness probes:
  - API: `/health/live` and `/health/ready`
  - AI engine: `/health/live` and `/health/ready`
- CI is defined in `.github/workflows/ci.yml`: engine tests and Bandit, API typecheck and integration tests, web typecheck/tests/build, and Playwright E2E.

## Safety guarantees

- Connected repositories are never modified.
- Patches are applied only to isolated workspace copies, with rollback.
- Pull requests are opened as drafts and only after explicit admin confirmation. They are never merged.
- Untrusted code is never executed outside the Docker sandbox.
- GitHub tokens are encrypted at rest (AES-256-GCM) and never sent to the browser.
- All retrieval is scoped to one repository and one branch, after an authorization check.
