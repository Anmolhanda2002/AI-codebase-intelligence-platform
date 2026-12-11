<div align="center">

<img src="docs/assets/banner.svg" alt="CodeMind AI: a senior engineer that has read every line of your codebase" width="100%"/>

# CodeMind AI

**Codebase intelligence platform: index a repository, then ask questions with cited answers, scan for bugs and vulnerabilities, trace dependencies, measure the impact of a change, and review AI-proposed fixes as diffs.**

![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express-API-000000?logo=express&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-AI_engine-009688?logo=fastapi&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.12+-3776AB?logo=python&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose-47A248?logo=mongodb&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-BullMQ-DC382D?logo=redis&logoColor=white)
![Qdrant](https://img.shields.io/badge/Qdrant-vectors-DC244C)
![LangGraph](https://img.shields.io/badge/LangGraph-agents-1C3C3C)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

[Demo](#-demo) · [Features](#-features) · [Screenshots](#-screenshots) · [Architecture](#-architecture) · [Quick start](#-quick-start) · [Environment](#-environment-variables) · [API](#-api-reference) · [Testing](#-testing)

</div>

---

## 🎬 Demo

<div align="center">
<img src="docs/assets/demo.gif" alt="CodeMind AI tour: register, upload, indexing, assistant, scans, architecture, impact, docs, dashboard" width="100%"/>
<br/><sub>A 30-second tour of the real app: upload → index → ask → scan → trace → analyze impact → generate docs</sub>
</div>

## 📑 Table of contents

- [About](#-about)
- [Features](#-features)
- [Screenshots](#-screenshots)
- [Tech stack](#-tech-stack)
- [Architecture](#-architecture)
- [How the intelligence works](#-how-the-intelligence-works)
- [Project structure](#-project-structure)
- [Quick start](#-quick-start)
- [Environment variables](#-environment-variables)
- [What works without API keys](#-what-works-without-api-keys)
- [Scripts](#-scripts)
- [API reference](#-api-reference)
- [Testing](#-testing)
- [Security and safety guarantees](#-security-and-safety-guarantees)
- [Deployment](#-deployment)
- [Troubleshooting](#-troubleshooting)
- [Documentation](#-documentation)

## 💡 About

Large codebases are hard to understand: the answer to *"where is authentication enforced?"* or *"what breaks if I change this model?"* is spread across dozens of files. CodeMind AI reads the whole repository once and builds:

- a **semantic + keyword index** of every function, class, route and model (Tree-sitter, Qdrant, SQLite FTS5);
- an **architecture graph** linking UI components → API calls → endpoints → services → database models (NetworkX);
- **evidence-labelled findings** from deterministic rules, OSV.dev advisories, Bandit and Semgrep, optionally reviewed by an LLM.

Everything the AI says is **grounded**: answers cite `[S1]…[Sn]` sources with file and line ranges, citations the model invents are detected and flagged, and AI findings that don't match the cited line are discarded.

It is a monorepo of three services: a **Next.js** web app, an **Express** API (auth, RBAC, jobs, GitHub) and a **FastAPI** AI engine (parsing, retrieval, LangGraph agents).

> **Status:** all 9 implementation phases are done. 123 automated tests across four layers are recorded as passing in [`docs/IMPLEMENTATION_PROGRESS.md`](docs/IMPLEMENTATION_PROGRESS.md). Docker Compose and the CI workflow are written but have not been run on real infrastructure yet.

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

### 📦 Repository integration
- **GitHub import** via OAuth (private repos, branch picker)
- **ZIP upload** with zip-bomb, path-traversal and binary guards
- **10-stage indexing** on a BullMQ queue, live progress over Socket.IO, cancellable
- **Incremental re-index**: unchanged chunks keep their vectors
- **Push webhooks** for automatic re-indexing
- Monaco **file viewer** with history tab

### 🤖 AI Code Assistant
- Ask anything about the selected repository and branch
- **Hybrid retrieval**: vector + BM25 → RRF fusion → rerank
- Graph facts appended with `[verified]` / `[inferred]` tags
- **Clickable citations** (`server/src/middleware/auth.js:6-16`)
- Saved conversations, Markdown export
- **Evidence-only mode** when no LLM key is configured

### 🛡️ Bug, security and performance scanners
- Bug Intelligence: async, runtime, error-handling, memory issues
- Security: OWASP-mapped rules, CWE IDs, **OSV.dev**, **Bandit**, **Semgrep**
- Performance: N+1 queries, missing indexes, blocking I/O, bundle size
- Evidence labels: *Verified · Static analysis · AI-inferred*
- Scan history, scan-to-scan diff, export

</td>
<td width="50%" valign="top">

### 🕸️ Architecture and dependencies
- **Architecture Explorer** (React Flow): components, files, endpoints, classes, models, collections, packages
- **Dependency Graph**: trace "depends on" / "depended on by", up to N levels
- Cycle and unresolved-import detection

### 🎯 Impact analysis
- Pick any file, endpoint, model or function, describe the change
- **Structural impact score** (0–100) from graph traversal
- Direct vs indirect dependents, affected endpoints, frontend files and tests

### 🧪 Generation (with review)
- **Test Generator**: framework-aware, matches existing test style; coverage-gap report
- **Documentation**: README, architecture, API reference, DB, modules, onboarding, env, deployment
- **Patches**: search/replace edits → unified diff → Tree-sitter syntax check → approve → apply in an **isolated workspace** → rollback / `.patch` export / **draft PR**
- Generated tests run only in a **Docker sandbox**

### 🏢 Teams and accounts
- Organizations, members, roles: **owner › admin › developer › viewer**
- Email sign-up codes, password reset, session list, GitHub sign-in
- Activity/audit history, daily AI quota, usage and cost estimates
- Dark and light themes, responsive layout

</td>
</tr>
</table>

## 📸 Screenshots

> Captured from the running app with the bundled sample repository [`fixtures/sample-repo`](fixtures/sample-repo) (a small freight app with deliberately planted bugs), with no LLM key configured.

<table>
<tr>
<td width="50%"><b>Dashboard</b><br/><img src="docs/assets/screenshots/dashboard.png" alt="Dashboard"/></td>
<td width="50%"><b>AI Code Assistant with cited sources</b><br/><img src="docs/assets/screenshots/assistant.png" alt="AI assistant"/></td>
</tr>
<tr>
<td><b>Indexing pipeline (completed)</b><br/><img src="docs/assets/screenshots/repository-indexed.png" alt="Repository indexed"/></td>
<td><b>File viewer (Monaco)</b><br/><img src="docs/assets/screenshots/file-viewer.png" alt="File viewer"/></td>
</tr>
<tr>
<td><b>Security Scanner</b><br/><img src="docs/assets/screenshots/security.png" alt="Security scanner"/></td>
<td><b>Finding detail: evidence, why, fix, test</b><br/><img src="docs/assets/screenshots/security-finding.png" alt="Security finding"/></td>
</tr>
<tr>
<td><b>Bug Intelligence</b><br/><img src="docs/assets/screenshots/bugs.png" alt="Bug intelligence"/></td>
<td><b>Performance Analyzer</b><br/><img src="docs/assets/screenshots/performance.png" alt="Performance analyzer"/></td>
</tr>
<tr>
<td><b>Architecture Explorer</b><br/><img src="docs/assets/screenshots/architecture.png" alt="Architecture explorer"/></td>
<td><b>Dependency Graph trace</b><br/><img src="docs/assets/screenshots/dependencies.png" alt="Dependency graph"/></td>
</tr>
<tr>
<td><b>Impact Analysis (score 92/100)</b><br/><img src="docs/assets/screenshots/impact.png" alt="Impact analysis"/></td>
<td><b>Documentation generator (API reference)</b><br/><img src="docs/assets/screenshots/documentation.png" alt="Documentation"/></td>
</tr>
<tr>
<td><b>Test Generator</b><br/><img src="docs/assets/screenshots/tests.png" alt="Test generator"/></td>
<td><b>Branch Comparison</b><br/><img src="docs/assets/screenshots/branches.png" alt="Branch comparison"/></td>
</tr>
<tr>
<td><b>Upload a ZIP</b><br/><img src="docs/assets/screenshots/upload-dialog.png" alt="Upload dialog"/></td>
<td><b>Repositories</b><br/><img src="docs/assets/screenshots/repositories.png" alt="Repositories"/></td>
</tr>
<tr>
<td><b>Activity history</b><br/><img src="docs/assets/screenshots/activity.png" alt="Activity"/></td>
<td><b>Settings</b><br/><img src="docs/assets/screenshots/settings.png" alt="Settings"/></td>
</tr>
<tr>
<td><b>Sign in</b><br/><img src="docs/assets/screenshots/login.png" alt="Login"/></td>
<td><b>Email verification code</b><br/><img src="docs/assets/screenshots/verify-code.png" alt="Verify code"/></td>
</tr>
</table>

<details>
<summary><b>🌗 Light theme and 📱 mobile</b></summary>
<br/>
<div align="center">
<img src="docs/assets/themes.gif" alt="Dark and light themes" width="80%"/>
<br/><br/>
<table>
<tr>
<td width="40%"><img src="docs/assets/screenshots/dashboard-light.png" alt="Dashboard light"/><br/><br/><img src="docs/assets/screenshots/security-light.png" alt="Security light"/></td>
<td width="20%"><img src="docs/assets/screenshots/mobile-assistant.png" alt="Mobile assistant"/></td>
</tr>
</table>
</div>
</details>

## 🧰 Tech stack

| Layer | Technologies |
|---|---|
| **Web** (`apps/web`) | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Radix UI, TanStack Query, Zustand, React Hook Form + Zod, Recharts, Monaco Editor, React Flow (`@xyflow/react`), Framer Motion, Socket.IO client |
| **API** (`apps/api`) | Express 4, TypeScript, MongoDB / Mongoose 8, BullMQ + ioredis, Socket.IO, Zod, JWT (httpOnly cookies), bcrypt, Helmet, express-rate-limit, Multer + yauzl, AWS SDK S3, Nodemailer, pino, Swagger UI |
| **AI engine** (`apps/ai-engine`) | FastAPI, Pydantic Settings, LangGraph, Tree-sitter (language pack), NetworkX, Qdrant client, SQLite FTS5, Anthropic / OpenAI / Gemini adapters, SSE |
| **Shared** (`packages/shared-types`) | Types shared by web and API (index stages, statuses, API envelopes, citations) |
| **Infra** | Docker Compose (Mongo, Redis, Qdrant, MinIO), three Dockerfiles, GitHub Actions CI |
| **Testing** | pytest, Vitest + Supertest + mongodb-memory-server, Vitest + React Testing Library, Playwright |

## 🏗️ Architecture

<div align="center">
<img src="docs/assets/architecture-flow.svg" alt="Animated architecture: web, API, AI engine and data stores" width="100%"/>
</div>

```mermaid
flowchart LR
  B[Browser] -->|/api, /socket.io same-origin proxy| W[Web · Next.js :3000]
  W --> A[API · Express :4000]
  A <-->|service token| E[AI engine · FastAPI :8000]
  A --> M[(MongoDB)]
  A --> R[(Redis · BullMQ)]
  A --> S[(Storage · disk / S3)]
  A --> G[GitHub OAuth · REST · webhooks]
  A --> X[Docker sandbox]
  E --> Q[(Qdrant vectors)]
  E --> F[(SQLite FTS5)]
  E --> L[LLM · Anthropic / OpenAI / Gemini]
```

| Design decision | Why |
|---|---|
| **Web proxies `/api` and `/socket.io`** to the API | Auth cookies stay first-party and CSRF rules apply uniformly |
| **API owns users, tenancy and jobs; engine is stateless per request** | The engine never sees a user; every call carries a repository + branch scope and the service token |
| **BullMQ workers inside the API process** | Scale by adding API replicas that share one Redis queue; dev falls back to an in-process queue |
| **Hybrid retrieval (vectors + BM25)** | Code questions mix semantics ("how is auth done") and identifiers (`requireRole`) |
| **Deterministic first, LLM second** | Scans, graph, impact scores and reference docs work with no LLM; the LLM adds narrative and review |
| **Patches never touch the repository** | Applied only to isolated workspace copies, with rollback; PRs are drafts and never merged |

## 🧠 How the intelligence works

<div align="center">
<img src="docs/assets/indexing-pipeline.svg" alt="Animated indexing pipeline: ten stages" width="100%"/>
</div>

**1. Parse: seven layers per file** ([`docs/RAG_PIPELINE.md`](docs/RAG_PIPELINE.md))

| Layer | Extracted |
|---|---|
| File | language, purpose (route / controller / service / model / component / test…), imports, exports |
| Symbols | functions, classes, methods, interfaces, types, params, docstrings, call sites, line ranges |
| API | Express, NestJS, Next.js route handlers, FastAPI, Flask, plus **client calls** (axios / fetch) matched to endpoints |
| Database | Mongoose schemas, SQL `CREATE TABLE`, Prisma, SQLAlchemy / Django models and their usages |
| Dependencies | `package.json`, `requirements*.txt`, `pyproject.toml`, `go.mod`; circular and unused deps |
| Git history | recent commits, authors, hot files, files touched by fix commits |
| Graph | nodes + edges: `IMPORTS`, `CALLS`, `USES_MODEL`, `EXPOSES_ENDPOINT`, `PERSISTS_TO`, `EXTENDS`… |

Supported languages include TypeScript/TSX, JavaScript, Python, Go, Java, Kotlin, Ruby, Rust, PHP, C#, C/C++, Swift, Scala, Vue, Svelte, SQL, Prisma and GraphQL.

**2. Retrieve:** vector search (Qdrant, top 40) and BM25 (SQLite FTS5, top 40), both filtered by repository **and** branch → Reciprocal Rank Fusion → rerank (lexical or cross-encoder) → overlap de-duplication → context up to `MAX_CONTEXT_CHARS`, numbered `[S1]…[Sn]`.

**3. Reason:** LangGraph agents.

| Agent | Flow | Works without an LLM? |
|---|---|---|
| Repository Q&A | `route_intent → retrieve → expand_graph → generate → verify_citations` | ✅ evidence-only answers |
| Bug / Security / Performance | `static_rules → external_tools → llm_review → consolidate` | ✅ rules + advisories |
| Impact analysis | graph traversal → grounded narrative | ✅ score and affected entities |
| Documentation | deterministic reference sections + optional narrative | ✅ partially |
| Branch comparison | structural diff + optional summary | ✅ |
| Test generation | framework detection → grounded generation | ❌ `LLM_NOT_CONFIGURED` (coverage gaps still work) |
| Fix recommendation | search/replace edits → validate → diff → syntax check | ❌ |

## 📁 Project structure

```text
codemind-ai/
├── apps/
│   ├── web/                     # Next.js 15 frontend
│   │   ├── app/(auth)/          # login, register, verify-email, forgot/reset-password
│   │   ├── app/(app)/           # dashboard, repositories, assistant, bugs, security, performance,
│   │   │                        # architecture, dependencies, impact, tests, documentation,
│   │   │                        # branches, activity, settings, patches/[id]
│   │   ├── components/ features/ hooks/ lib/
│   │   ├── middleware.ts        # protected-route redirect
│   │   ├── e2e/                 # Playwright full-stack workflow
│   │   └── tests/               # Vitest + RTL
│   ├── api/                     # Express API
│   │   ├── src/config/env.ts    # zod-validated environment
│   │   ├── src/modules/         # auth, account, repositories, ai, analysis, generation, insights, webhooks
│   │   ├── src/services/        # indexing, scanning, github, storage, sandbox, workspace, email, realtime…
│   │   ├── src/middleware/      # authenticate, csrf, rbac, rateLimit, validate, errors
│   │   ├── src/models/          # identity, repository, analysis (Mongoose)
│   │   ├── src/jobs/            # BullMQ / in-process queue
│   │   └── tests/               # Vitest + Supertest integration tests
│   └── ai-engine/               # FastAPI AI engine
│       ├── app/config.py        # pydantic-settings, fails fast
│       ├── app/parsers/         # Tree-sitter extraction, API + model + dependency extractors
│       ├── app/rag/             # chunker, indexer, vector store, keyword index, retriever
│       ├── app/graph/           # NetworkX graph builder + impact
│       ├── app/agents/          # chat, scan, impact, docs, test, patch, compare (LangGraph)
│       ├── app/analyzers/       # static rules + Bandit / Semgrep / OSV.dev
│       ├── app/llm/ app/embeddings/ app/evaluation/
│       └── tests/               # pytest
├── packages/shared-types/       # shared TypeScript types
├── fixtures/sample-repo/        # demo repository with planted bugs (used by tests and screenshots)
├── infrastructure/
│   ├── docker/                  # web / api / ai-engine Dockerfiles
│   └── scripts/dev.mjs          # one-command local dev launcher
├── docs/                        # architecture, schema, API, RAG, agents, security, testing, progress
├── docker-compose.yml
├── .env.example
└── .github/workflows/ci.yml
```

## 🚀 Quick start

### Prerequisites

- **Node.js 20+** and npm
- **Python 3.12+** (for the AI engine)
- **MongoDB**: local, Atlas, or nothing (the dev launcher can start a bundled one)
- Optional: Redis, Qdrant, Docker (all have development fallbacks)

### Option A: one command (recommended for development)

```bash
git clone <your-fork-url> codemind-ai && cd codemind-ai
cp .env.example .env            # defaults work; add an LLM key for generated answers
npm install
npm run build -w @codemind/shared-types

# AI engine virtualenv (once)
cd apps/ai-engine
python -m venv .venv
.venv/Scripts/pip install -r requirements-dev.txt    # Windows
# .venv/bin/pip install -r requirements-dev.txt      # macOS / Linux
cd ../..

npm run dev
```

`npm run dev` starts the **AI engine, API and web app** in one terminal with coloured `[service]` prefixes and prints the URL when everything is ready:

```text
  CodeMind AI is running:  http://localhost:3000
  API docs:                http://localhost:4000/api/docs
```

- **MongoDB:** it uses `MONGODB_URI` from `.env`, else a local MongoDB on `:27017`, else starts a bundled MongoDB with data in `data/mongo`.
- **Ports:** if 3000 / 4000 / 8000 is busy it picks the next free port.
- **Stopping:** Ctrl+C stops everything.

### Option B: Docker Compose (full stack)

```bash
cp .env.example .env
# Fill in: ENCRYPTION_KEY, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, AI_ENGINE_SERVICE_TOKEN
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # ENCRYPTION_KEY
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"      # each JWT secret / service token
docker compose up --build
```

Starts MongoDB, Redis, Qdrant, MinIO (S3) + bucket init, the AI engine, the API and the web app. Open **http://localhost:3000** (MinIO console at http://localhost:9001).

### Option C: separate terminals

```bash
# 1. AI engine
cd apps/ai-engine && .venv/Scripts/python -m uvicorn app.main:app --port 8000

# 2. API (repository root)
npm run dev:api        # http://localhost:4000, OpenAPI docs at /api/docs

# 3. Web (repository root)
npm run dev:web        # http://localhost:3000, proxies /api and /socket.io to the API
```

### First run

1. Open http://localhost:3000 and **create an account**. Without SMTP, the 6-digit code is printed in the API log and saved under `apps/api/data/emails/`.
2. Click **Upload ZIP** and upload any project, for example a zip of [`fixtures/sample-repo`](fixtures/sample-repo).
3. Watch the 10-stage pipeline finish, then open the **AI Code Assistant** or run a **Security scan**.

## 🔐 Environment variables

Every setting lives in **one root `.env`** read by all services. The template [`.env.example`](.env.example) lists all of them and is validated at startup: zod in the API ([`apps/api/src/config/env.ts`](apps/api/src/config/env.ts)) and pydantic-settings in the engine ([`apps/ai-engine/app/config.py`](apps/ai-engine/app/config.py)). In production a service **refuses to start** if a required secret is missing or a test-only provider is configured.

<details>
<summary><b>📄 Full <code>.env.example</code></b></summary>

```env
# ---------- Shared ----------
NODE_ENV=development
WEB_URL=http://localhost:3000
API_URL=http://localhost:4000
AI_ENGINE_URL=http://localhost:8000
AI_ENGINE_SERVICE_TOKEN=change-me-to-a-long-random-string

# ---------- API (apps/api) ----------
PORT=4000
# CORS_ORIGINS=https://app.example.com,https://admin.example.com
TRUST_PROXY=false
LOG_LEVEL=info
MONGODB_URI=mongodb://localhost:27017/codemind
REDIS_URL=redis://localhost:6379

ENCRYPTION_KEY=
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=

STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=./data/storage
WORKSPACE_DIR=./data/workspaces
S3_ENDPOINT=
S3_REGION=us-east-1
S3_BUCKET=codemind
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=

GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITHUB_WEBHOOK_SECRET=
GITHUB_API_URL=https://api.github.com

SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
EMAIL_FROM="CodeMind Team <no-reply@example.com>"

MAX_UPLOAD_MB=50
MAX_EXTRACTED_MB=300
MAX_REPO_FILES=5000
MAX_FILE_KB=512
INDEX_CONCURRENCY=2
DAILY_AI_REQUEST_QUOTA=500

SANDBOX_DRIVER=disabled
SANDBOX_IMAGE_NODE=node:20-alpine
SANDBOX_IMAGE_PYTHON=python:3.12-alpine

# ---------- AI engine (apps/ai-engine) ----------
LLM_PROVIDER=anthropic
LLM_MODEL=claude-opus-5-5
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
GEMINI_API_KEY=
LLM_TIMEOUT_S=120
LLM_MAX_OUTPUT_TOKENS=8000
MAX_CONTEXT_CHUNKS=12
MAX_CONTEXT_CHARS=48000
EMBEDDING_PROVIDER=hash
EMBEDDING_MODEL=text-embedding-3-small
QDRANT_URL=
QDRANT_API_KEY=
QDRANT_PATH=./data/qdrant
KEYWORD_INDEX_PATH=./data/keyword.sqlite
RERANKER=lexical

# ---------- Web (apps/web, build time) ----------
NEXT_OUTPUT=
```

</details>

#### Shared

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | `development` · `test` · `production`. Production enables strict checks |
| `WEB_URL` | `http://localhost:3000` | Public URL of the web app (email links, default CORS origin) |
| `API_URL` | `http://localhost:4000` | Public API URL; also used by `next.config.mjs` as the proxy target |
| `AI_ENGINE_URL` | `http://localhost:8000` | Where the API reaches the AI engine |
| `AI_ENGINE_SERVICE_TOKEN` | – | **Required in prod (≥ 24 chars).** Shared secret for API → engine calls |

#### API: server, database, secrets

| Variable | Default | Description |
|---|---|---|
| `PORT` | `4000` | API port |
| `CORS_ORIGINS` | `WEB_URL` | Comma-separated allowed origins. Leave commented out to allow only `WEB_URL` |
| `TRUST_PROXY` | `false` | `true` behind a load balancer (correct client IPs for rate limits) |
| `LOG_LEVEL` | `info` | pino level |
| `MONGODB_URI` | `mongodb://localhost:27017/codemind` | MongoDB connection string |
| `REDIS_URL` | – | BullMQ queue. **Required in prod**; empty in dev = in-process queue |
| `ENCRYPTION_KEY` | dev key | **Required in prod.** 32 bytes, base64. Encrypts GitHub tokens (AES-256-GCM) |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | dev fallback | **Required in prod**, ≥ 32 characters each |

#### API: storage, GitHub, email

| Variable | Default | Description |
|---|---|---|
| `STORAGE_DRIVER` | `local` | `local` or `s3` (S3, MinIO, R2…) for uploaded archives |
| `STORAGE_LOCAL_DIR` | `./data/storage` | Archive folder when `local` |
| `WORKSPACE_DIR` | `./data/workspaces` | Isolated copies where patches and tests are applied |
| `S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` | – / `us-east-1` / `codemind` | S3-compatible target |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | – | S3 credentials |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | – | GitHub OAuth app. Callback: `${API_URL}/api/v1/auth/github/callback` |
| `GITHUB_WEBHOOK_SECRET` | – | Verifies push webhooks at `/api/v1/webhooks/github` |
| `GITHUB_API_URL` | `https://api.github.com` | Change for GitHub Enterprise Server |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` | – / `587` | Email delivery. Empty in dev = emails logged and saved as HTML previews |
| `EMAIL_FROM` | `CodeMind Team <no-reply@example.com>` | Sender |

#### API: limits and sandbox

| Variable | Default | Description |
|---|---|---|
| `MAX_UPLOAD_MB` | `50` | Max ZIP upload size |
| `MAX_EXTRACTED_MB` | `300` | Max total uncompressed size (zip-bomb guard) |
| `MAX_REPO_FILES` | `5000` | Max files indexed per repository |
| `MAX_FILE_KB` | `512` | Larger files are skipped |
| `INDEX_CONCURRENCY` | `2` | Parallel indexing jobs |
| `DAILY_AI_REQUEST_QUOTA` | `500` | AI requests per organization per day |
| `SANDBOX_DRIVER` | `disabled` | `docker` runs generated tests in containers; `disabled` reports them as **not run** |
| `SANDBOX_IMAGE_NODE` / `SANDBOX_IMAGE_PYTHON` | `node:20-alpine` / `python:3.12-alpine` | Sandbox images |

#### AI engine

| Variable | Default | Description |
|---|---|---|
| `LLM_PROVIDER` | `anthropic` | `anthropic` · `openai` · `gemini` · `none` (`mock` is test-only, rejected in prod) |
| `LLM_MODEL` | `claude-opus-5-5` | Model name for the chosen provider |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` | – | Key for the selected provider |
| `LLM_TIMEOUT_S` | `120` | Per-request LLM timeout |
| `LLM_MAX_OUTPUT_TOKENS` | `8000` | Output token cap |
| `MAX_CONTEXT_CHUNKS` / `MAX_CONTEXT_CHARS` | `12` / `48000` | Retrieval budget per answer |
| `EMBEDDING_PROVIDER` | `hash` | `openai` · `fastembed` (local BGE) · `hash` (lexical, dev only, **rejected in prod**) |
| `EMBEDDING_MODEL` | `text-embedding-3-small` | Embedding model |
| `QDRANT_URL` / `QDRANT_API_KEY` | – | Qdrant server. Empty = embedded local mode |
| `QDRANT_PATH` | `./data/qdrant` | Embedded Qdrant storage |
| `KEYWORD_INDEX_PATH` | `./data/keyword.sqlite` | SQLite FTS5 keyword index |
| `RERANKER` | `lexical` | `none` · `lexical` · `cross-encoder` (needs `sentence-transformers`) |

#### Web (build time)

| Variable | Default | Description |
|---|---|---|
| `API_URL` | `http://localhost:4000` | Target of the `/api` and `/socket.io` rewrites |
| `NEXT_OUTPUT` | – | `standalone` for the Docker image (set by `web.Dockerfile`) |

**Generate secrets:**

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # ENCRYPTION_KEY
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"      # JWT secrets, AI_ENGINE_SERVICE_TOKEN
```

## 🔌 What works without API keys

| Capability | Configure | If not configured |
|---|---|---|
| LLM answers, AI review, test and patch generation, narrative docs | `LLM_PROVIDER` + matching key | **Evidence-only mode**: retrieved code without generated prose. Test/patch generation return `LLM_NOT_CONFIGURED`. Scans, graph, impact scores and reference docs still work |
| Semantic embeddings | `EMBEDDING_PROVIDER=openai` or `fastembed` | `hash` lexical embeddings (development only) |
| GitHub import, private repos, branch comparison, PRs | GitHub OAuth app | The UI says so; ZIP upload still works |
| Push-triggered re-indexing | `GITHUB_WEBHOOK_SECRET` + webhook | Manual re-index |
| Running generated tests | `SANDBOX_DRIVER=docker` | Tests are reported as **not run**, never as passed |
| Email | `SMTP_*` | Dev: codes and links written to the API log and `apps/api/data/emails/` |

## 📜 Scripts

| Command (repo root) | What it does |
|---|---|
| `npm run dev` | Engine + API + web in one terminal (`infrastructure/scripts/dev.mjs`) |
| `npm run dev:api` / `npm run dev:web` | Run one service |
| `npm run build` | Build shared types, API and web |
| `npm run typecheck` | `tsc --noEmit` for API and web |
| `npm test` | API integration + web unit tests |
| `npm run e2e` | Playwright end-to-end (full stack) |
| `npm run migrate -w @codemind/api` | Database migrations / indexes |

## 📡 API reference

Base URL `/api/v1`. Responses use one envelope: `{ success: true, data, meta? }` or `{ success: false, error: { code, message, requestId } }`. Interactive docs: **`/api/docs`** (Swagger UI), spec at `/api/openapi.json`. Mutating requests need the `X-CSRF-Token` header (double-submit cookie, from `GET /auth/csrf`).

<details>
<summary><b>Auth: <code>/auth</code></b></summary>

| Method | Path | Description |
|---|---|---|
| POST | `/auth/register` | Start sign-up, emails a 6-digit code |
| POST | `/auth/register/verify` | Verify the code and create the account |
| POST | `/auth/register/resend` | Resend the code |
| POST | `/auth/login` · `/auth/logout` · `/auth/refresh` | Session (httpOnly cookies, rotating refresh token) |
| GET | `/auth/csrf` · `/auth/me` | CSRF token · current user |
| POST | `/auth/verify-email` · `/auth/resend-verification` | Email verification |
| POST | `/auth/forgot-password` · `/auth/reset-password` | Password reset |
| GET | `/auth/github` · `/auth/github/callback` | GitHub OAuth |
</details>

<details>
<summary><b>Account, organizations, GitHub</b></summary>

| Method | Path | Description |
|---|---|---|
| PATCH | `/users/me` | Update profile |
| POST | `/users/me/password` | Change password |
| GET / DELETE | `/users/me/sessions` · `/users/me/sessions/:sessionId` | List / revoke sessions |
| GET | `/users/me/usage` | AI usage and cost estimate |
| GET / POST | `/organizations` | List / create organizations |
| GET / POST / PATCH / DELETE | `/organizations/:orgId/members[/:userId]` | Manage members and roles |
| GET | `/github/status` · `/github/repositories` · `/github/repositories/:owner/:repo/branches` | GitHub connection |
| DELETE | `/github/connection` | Disconnect GitHub |
</details>

<details>
<summary><b>Repositories: <code>/repositories</code></b></summary>

| Method | Path | Description |
|---|---|---|
| GET | `/repositories` | List repositories |
| POST | `/repositories/import` · `/repositories/upload` | Import from GitHub · upload a ZIP |
| GET / DELETE | `/repositories/:id` | Details / delete |
| POST | `/repositories/:id/index` | Start (re)indexing |
| GET | `/repositories/:id/index-status` · `/repositories/:id/indexes` | Progress · index runs |
| POST | `/repositories/:id/indexes/:indexId/cancel` | Cancel a run |
| GET | `/repositories/:id/branches` · `/files` · `/files/content` · `/symbols` · `/history` | Browse indexed code |
</details>

<details>
<summary><b>AI, analysis, generation, insights</b></summary>

| Method | Path | Description |
|---|---|---|
| POST | `/ai/chat` | Ask the assistant (cited answer) |
| GET / DELETE | `/ai/conversations[/:id]` · GET `/ai/conversations/:id/export` | Conversations |
| GET | `/analysis/scans` · `/analysis/scans/:scanId` · `/analysis/scans-compare` | Scans and scan diff |
| GET / PATCH | `/analysis/findings` · `/analysis/findings/:findingId` · `/findings/summary` · `/findings/export` | Findings |
| GET | `/analysis/architecture` · `/analysis/dependencies/trace` · `/analysis/dependencies/summary` | Graph |
| POST / GET | `/analysis/impact` · `/analysis/history[/:analysisId]` | Impact analysis |
| POST / GET / PATCH | `/tests/generate` · `/tests` · `/tests/coverage-gaps` · `/tests/:id` | Test generation |
| POST | `/tests/:id/approve` · `/tests/:id/apply` · `/tests/:id/run` · GET `/tests/:id/download` | Test review and sandbox run |
| POST / GET | `/patches/generate` · `/patches` · `/patches/:id` | Fix patches |
| POST | `/patches/:id/approve` · `reject` · `apply` · `rollback` · `pull-request` · GET `/patches/:id/export` | Patch lifecycle |
| POST / GET | `/documentation/generate` · `/documentation` · `/documentation/:id` · `/documentation/:id/export` | Docs |
| POST / GET | `/branches/compare` · `/branches/comparisons[/:id]` | Branch comparison |
| GET | `/dashboard/overview` · `/activity` | Dashboard and audit log |
| POST | `/webhooks/github` | GitHub push webhook (signature-verified, raw body) |
</details>

**Health probes:** `GET /health/live` and `GET /health/ready` on the API (reports Mongo, AI engine and queue mode) and on the AI engine.

**AI engine (internal, service token):** `POST /parse`, `/index`, `/index/delete`, `/graph/build`, `/graph/impact`, `/retrieve`, `/chat`, `/analyze`, `/tests/generate`, `/tests/coverage-gaps`, `/docs/generate`, `/patches/generate`, `/syntax-check`, `/compare/analyze`.

**Rate limits:** auth 30 / 15 min, sensitive auth 10 / hour, API 300 / min per user, AI 20 / min per user.

## 🧪 Testing

```bash
cd apps/ai-engine && .venv/Scripts/python -m pytest -q   # engine: parsers, graph, RAG eval, analyzers, API
npm run typecheck                                        # API + web
npm test -w @codemind/api                                # API integration (real MongoDB in memory + real AI engine)
npm test -w @codemind/web                                # web unit tests
npm run e2e -w @codemind/web                             # Playwright, full stack
```

| Suite | Tool | Result (run 2026-12-11, Windows 11, Node 24, Python 3.14) |
|---|---|---|
| AI engine: parsers, graph, RAG evaluation and isolation, analyzers, HTTP API, hallucination and prompt-injection | pytest | ✅ **47 passed** |
| API typecheck / web typecheck | `tsc --noEmit` | ✅ **0 errors** / ✅ **0 errors** |
| API integration: auth, authorization, archives, repositories, intelligence, generation | Vitest + Supertest + mongodb-memory-server | ✅ **54 passed** ¹ |
| Web unit | Vitest + React Testing Library | ✅ **16 passed** |
| End-to-end, full stack | Playwright | 11 passed (last recorded run, see [progress report](docs/IMPLEMENTATION_PROGRESS.md)) |

¹ The API tests read the root `.env`. If it contains real `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`, the test *"reports GitHub OAuth as unconfigured"* fails by design. Run them with those values blanked: `GITHUB_CLIENT_ID= GITHUB_CLIENT_SECRET= npm test -w @codemind/api`.

The E2E workflow covers: protected-route redirect → registration with validation → honest "GitHub not configured" state → ZIP upload and live indexing → file viewer → assistant answer with sources → security scan and finding detail → patch generate / approve / apply / export → test generation → branch comparison → dashboard metrics and logout.

## 🔒 Security and safety guarantees

- **Connected repositories are never modified.** Patches go to isolated workspace copies, with rollback.
- **Pull requests are drafts**, opened only after explicit admin confirmation, and never merged.
- **Untrusted code never runs** outside the Docker sandbox.
- **GitHub tokens** are encrypted at rest (AES-256-GCM, tamper detected) and never sent to the browser.
- **Tenant isolation:** all retrieval is scoped to one repository and one branch after an authorization check; non-members get 404.
- **Auth:** bcrypt with lockout after 5 failures, httpOnly cookies, double-submit CSRF, refresh-token rotation with reuse detection, single-use tokens, no account enumeration.
- **Untrusted input:** path traversal, non-ZIP uploads, binaries, real `.env` files and private keys are rejected or skipped. Repository text never reaches the system prompt (prompt-injection tested).
- **Grounding:** made-up citations are flagged; AI findings that don't match the cited line are discarded; generated docs exclude secret values.
- **Hardening:** Helmet, security headers on the web app, rate limiting, request IDs, audit log, no stack traces in error responses.

Full design: [`docs/SECURITY_DESIGN.md`](docs/SECURITY_DESIGN.md).

## ☁️ Deployment

- Build the three images from [`infrastructure/docker/`](infrastructure/docker). In production run MongoDB, Redis and Qdrant as managed services or with persistent volumes, and use S3 for archives (`STORAGE_DRIVER=s3`).
- Serve the web app and API from **one origin**, or set `CORS_ORIGINS`. Set `TRUST_PROXY=true` behind a load balancer.
- The API process runs both the HTTP server and the BullMQ workers. Scale workers by adding API replicas that share the Redis queue. With more than one replica, configure a shared rate-limit store.
- Liveness/readiness: `/health/live` and `/health/ready` on both API and engine.
- CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): engine tests + Bandit, API typecheck and integration tests, web typecheck/tests/build, Playwright E2E.

**Production checklist:** `NODE_ENV=production` · strong `ENCRYPTION_KEY`, JWT secrets and `AI_ENGINE_SERVICE_TOKEN` · `REDIS_URL` · `EMBEDDING_PROVIDER=openai` or `fastembed` · an LLM key · `STORAGE_DRIVER=s3` · SMTP · HTTPS.

## 🩺 Troubleshooting

| Problem | Fix |
|---|---|
| `CodeMind is already running (process N)` | Another `npm run dev` is active. Stop it with Ctrl+C. A stale `data/dev.lock` is ignored automatically when its process is gone |
| No sign-up email arrives | Without SMTP the code is in the API log and `apps/api/data/emails/`. Gmail needs an **App Password**, not your normal password |
| Assistant shows code but no explanation | Evidence-only mode: set `LLM_PROVIDER` and its API key |
| "Generate fix" / test generation fails with `LLM_NOT_CONFIGURED` | These features need an LLM key |
| "GitHub OAuth is not configured" | Create an OAuth app, set `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`, callback `${API_URL}/api/v1/auth/github/callback` |
| Generated tests say **not run** | Set `SANDBOX_DRIVER=docker` with a running Docker daemon |
| API exits with `ENCRYPTION_KEY must be 32 bytes` | Generate it with the base64 command above |
| Production start fails on `EMBEDDING_PROVIDER=hash` | Use `openai` or `fastembed` in production |
| Port already in use | `npm run dev` picks the next free port and prints the URL |

## 📚 Documentation

| Document | Contents |
|---|---|
| [Project architecture](docs/PROJECT_ARCHITECTURE.md) | Services, data flow, scaling |
| [Database schema](docs/DATABASE_SCHEMA.md) | Collections, indexes, relationships |
| [API documentation](docs/API_DOCUMENTATION.md) | Endpoints and payloads (interactive at `/api/docs`) |
| [RAG pipeline](docs/RAG_PIPELINE.md) | Parsing layers, chunking, retrieval, grounding, evaluation |
| [Agent architecture](docs/AGENT_ARCHITECTURE.md) | The LangGraph agents |
| [Security design](docs/SECURITY_DESIGN.md) | Threat model and controls |
| [Testing strategy](docs/TESTING_STRATEGY.md) | What is tested and how |
| [Implementation progress](docs/IMPLEMENTATION_PROGRESS.md) | Phase status, test report, known limitations |

<div align="center">
<sub>Built with Next.js, Express, FastAPI and LangGraph · AI output may be wrong: review before acting.</sub>
</div>
