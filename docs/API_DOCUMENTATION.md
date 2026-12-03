# API Documentation

Interactive OpenAPI docs: **`GET /api/docs`** (spec at `/api/openapi.json`), generated from `apps/api/src/openapi.ts`.

## Conventions

- Base path `/api/v1`. JSON in/out.
- Success: `{ "success": true, "data": …, "meta"?: { page, pageSize, total, totalPages } }`
- Error: `{ "success": false, "error": { "code", "message", "details"?, "requestId" } }` — no stack traces.
- Every response carries `x-request-id`.
- **Auth**: browsers use httpOnly cookies `cm_at` (15-min JWT) and `cm_rt` (rotating refresh token, path `/api/v1/auth`). State-changing requests with cookies must send `x-csrf-token` equal to the `cm_csrf` cookie. API clients may send `Authorization: Bearer <access JWT>` (CSRF not required).
- **Authorization**: repository-scoped routes require membership of the repository's organization; resources in other organizations return **404**. Role ladder: viewer < developer < admin < owner.
- **Rate limits** (per user/IP): auth 30/15 min, password-reset 10/h, API 300/min, AI endpoints 20/min. AI usage also counts against `DAILY_AI_REQUEST_QUOTA`.
- Pagination: `?page=1&pageSize=20` (max 100).

## Endpoints

### Auth `/auth`
| Method | Path | Notes |
|---|---|---|
| POST | /register | {name, email, password} → user; creates a personal organization; sends verification email |
| POST | /login | {email, password}; account locks for 15 min after 5 failures |
| POST | /refresh | rotates refresh token; reuse of a rotated token revokes all sessions |
| POST | /logout | revokes current session |
| GET | /me | user, organizations (with role), GitHub connection, feature flags |
| POST | /verify-email · /resend-verification | single-use token, 24 h |
| POST | /forgot-password · /reset-password | always 200 for unknown emails; reset revokes all sessions |
| GET | /github?mode=login\|connect · /github/callback | OAuth with signed state + nonce cookie; 503 if not configured |

### Account
`PATCH /users/me` · `POST /users/me/password` · `GET /users/me/sessions` · `DELETE /users/me/sessions/:id` · `GET /users/me/usage`
`GET|POST /organizations` · `GET|POST /organizations/:orgId/members` · `PATCH|DELETE /organizations/:orgId/members/:userId`
`GET /github/status` · `GET /github/repositories?q&page` · `GET /github/repositories/:owner/:repo/branches` · `DELETE /github/connection`

### Repositories `/repositories`
| Method | Path | Role |
|---|---|---|
| GET | / (`organizationId`, `q`, `status`, page) | viewer |
| POST | /import {organizationId?, fullName, branch?} | developer |
| POST | /upload (multipart `file`, `organizationId?`, `name?`) | developer |
| GET / DELETE | /:id | viewer / admin |
| POST | /:id/index {branch?, force?} → 202 {indexId} | developer |
| GET | /:id/index-status?branch · /:id/indexes | viewer |
| POST | /:id/indexes/:indexId/cancel | developer |
| GET | /:id/branches?remote=true · /:id/files?branch · /:id/files/content?path&branch · /:id/symbols?q · /:id/history | viewer |

### AI `/ai`
- `POST /chat` (SSE) `{repositoryId, branch?, conversationId?, message, filePaths?}` → events `conversation`, `meta {intent, citations}`, `token {text}`, `done {citations, unverifiedCitations, mode, usage, messageId}`, `error`.
- `GET /conversations?repositoryId` · `GET /conversations/:id` · `GET /conversations/:id/export` (Markdown) · `DELETE /conversations/:id`

### Analysis `/analysis`
- `POST /bugs` · `POST /security` · `POST /performance` `{repositoryId, branch?, useLlm}` → 202 `{scanId}` (developer)
- `GET /scans?repositoryId&kind` · `GET /scans/:scanId` · `GET /scans-compare?a&b`
- `GET /findings?repositoryId&kind&severity=critical,high&category&status&evidenceType&q&sort=severity|newest|oldest|file`
- `GET /findings/summary` · `GET /findings/export?format=json|csv|md` · `GET /findings/:id`
- `PATCH /findings/:id {status: open|resolved|ignored, reason}` — ignoring requires a reason (developer)
- `POST /impact {repositoryId, branch?, target (graph node id), change, maxDepth}` → score, riskLevel, **formula**, affected entities with verified/inferred labels, narrative
- `GET /architecture?repositoryId&branch&types&edgeTypes&q&limit` · `GET /dependencies/trace?nodeId&direction=in|out&depth` · `GET /dependencies/summary`
- `GET /history?repositoryId&type` · `GET /history/:id`

### Tests `/tests`
`POST /generate {repositoryId, branch?, filePath, symbol?, kinds[]}` · `GET /?repositoryId` · `GET /coverage-gaps` · `GET|PATCH /:id` · `POST /:id/approve` · `GET /:id/download` · `POST /:id/apply` (isolated workspace) · `POST /:id/run` (424 `SANDBOX_UNAVAILABLE` unless `SANDBOX_DRIVER=docker`)

### Patches `/patches`
`POST /generate {findingId, instructions?}` · `GET /?repositoryId` · `GET /:id` · `POST /:id/approve|reject|apply|rollback` · `GET /:id/export` · `POST /:id/pull-request {confirm: true, title?, body?}` (admin, GitHub only, draft PR, never merges)

### Documentation `/documentation`
`POST /generate {repositoryId, branch?, docType ∈ readme|architecture|api|database|modules|onboarding|environment|deployment}` · `GET /?repositoryId` · `GET /:id` · `GET /:id/export`

### Insights
`POST /branches/compare {repositoryId, base, head, summarize}` (GitHub; compares commit SHAs, cached per SHA pair) · `GET /branches/comparisons` · `GET /branches/comparisons/:id` · `GET /dashboard/overview?organizationId` · `GET /activity`

### Webhooks
`POST /webhooks/github` — HMAC-SHA256 (`x-hub-signature-256`) with `GITHUB_WEBHOOK_SECRET`; `push` to a tracked branch queues incremental re-indexing.

### Health
`GET /health/live` · `GET /health/ready` (Mongo, AI engine, queue mode)

## AI engine internal API (service-to-service only)

Bearer `AI_ENGINE_SERVICE_TOKEN`. `POST /v1/parse`, `/v1/index`, `/v1/index/delete`, `/v1/graph/build`, `/v1/graph/impact`, `/v1/retrieve`, `/v1/chat` (SSE), `/v1/analyze`, `/v1/tests/generate`, `/v1/tests/coverage-gaps`, `/v1/docs/generate`, `/v1/patches/generate`, `/v1/syntax-check`, `/v1/compare/analyze`; `GET /health/live|ready`. FastAPI docs at `/docs` outside production.

## Error codes (selection)
`UNAUTHORIZED`, `CSRF_INVALID`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`/`BAD_REQUEST`, `CONFLICT`, `RATE_LIMITED`, `QUOTA_EXCEEDED`, `ACCOUNT_LOCKED`, `INVALID_CREDENTIALS`, `INVALID_TOKEN`, `UNSAFE_ARCHIVE`, `INVALID_ARCHIVE`, `REPO_TOO_LARGE`, `GITHUB_NOT_CONNECTED`, `GITHUB_NOT_CONFIGURED`, `GITHUB_TOKEN_INVALID`, `LLM_NOT_CONFIGURED` (424), `LLM_PROVIDER_ERROR`, `AI_ENGINE_UNAVAILABLE`, `SANDBOX_UNAVAILABLE` (424), `PATCH_STALE`.
