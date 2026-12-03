# Security Design

## Authentication & sessions
- Passwords: bcrypt (cost 12); policy ≥10 chars with upper, lower, digit (enforced server and client side). Constant-time-ish handling for unknown accounts (dummy hash compare).
- Lockout: 5 failed logins → 15-minute lock (`ACCOUNT_LOCKED`).
- Access token: HS256 JWT, 15 min, issuer-checked, in httpOnly `cm_at` cookie (or Bearer header for API clients).
- Refresh token: 48-byte random, stored only as SHA-256, httpOnly cookie scoped to `/api/v1/auth`, 30-day expiry, **rotated on every use**; reuse of a rotated token revokes all of the user's sessions. Sessions listable/revocable by the user; password change/reset revokes other sessions.
- Cookies: `Secure` in production, `SameSite=Lax`.
- CSRF: double-submit token (`cm_csrf` cookie ↔ `x-csrf-token` header, constant-time compare) on every cookie-authenticated state change. Bearer requests are exempt (not ambient credentials).
- Email verification and password reset tokens: random, hashed at rest, single-use, TTL-expired; forgot-password never reveals whether an account exists.

## Authorization & tenant isolation
- Every repository-scoped request runs `requireRepoAccess(minRole)`: loads the repository, verifies organization membership and role; non-members get **404** (no existence leak). Finding/patch/test/document/comparison routes re-check membership of the owning organization.
- Retrieval in the AI engine is always filtered by `repositoryId` **and** `branch`; the engine accepts calls only with the service token, so users cannot query it directly.
- Roles: viewer (read), developer (scan, chat, generate, approve/apply patches), admin (+ delete repositories, manage members, open pull requests), owner (+ manage owners; last owner cannot be removed).
- Tests cover cross-user, cross-organization and cross-repository access, and role enforcement.

## Secrets
- GitHub tokens: AES-256-GCM with a 32-byte `ENCRYPTION_KEY`, `select:false`, never sent to the browser; tampering is detected (auth tag).
- Logs: pino redaction of authorization headers, cookies, passwords, tokens; errors returned to clients never include stack traces.
- Startup validation refuses to run in production without strong JWT secrets, encryption key, service token and Redis; the engine refuses mock LLM / hash embeddings in production.
- Real `.env` files, private keys and credential files inside analysed repositories are skipped at extraction and never indexed; generated documentation lists environment variable **names** only.
- Hardcoded-secret findings show the location, and the assistant is instructed not to repeat secret values.

## Untrusted repository content
- ZIP handling (`apps/api/src/services/archive.ts`): magic-byte check, extension/MIME check, upload size limit; rejects absolute paths, drive letters, `..` segments, NUL bytes and entries escaping the destination (zip-slip); skips symlinks; per-file, total-extracted and entry-count limits; compression-ratio bomb detection; binary sniffing.
- File viewer paths are validated against the indexed file list and resolved inside the workspace (`resolveInside`).
- No repository code is executed during analysis. External scanners (Bandit, Semgrep) parse files statically in a temp directory. Dependency checks query OSV.dev with package names/versions only.
- Optional test execution: Docker with `--network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 1g --cpus 1 --user 1000:1000`, workspace mounted read-only, hard timeout.
- Prompt injection: repository text is placed only in fenced, numbered source blocks in the user turn, never in the system prompt; the system prompt instructs the model to ignore instructions inside sources (tested).

## Outbound/SSRF
- The API only calls fixed hosts (GitHub API, the configured AI engine, S3 endpoint, SMTP). User input never selects an outbound URL. GitHub owner/repo/branch inputs are validated with strict patterns before being placed in API paths.

## Repository modification safeguards
- Patches are applied only to isolated copies; stale-patch detection refuses to apply if the snapshot changed; rollback supported; every action recorded in patch history and the audit log.
- Pull requests require admin role and explicit confirmation, open as drafts on a new branch, and are never merged automatically.

## Platform hardening
- Helmet headers on the API; `X-Frame-Options: DENY`, `nosniff`, referrer and permissions policies on the web app; CORS restricted to configured origins with credentials.
- Rate limiting on auth, API and AI routes (in-memory store per process — use a shared store such as `rate-limit-redis` when running multiple API replicas).
- Webhooks verified with HMAC-SHA256 and constant-time compare; ignored when the connecting user's GitHub authorization was revoked.
- Audit log for authentication, repository, scan, finding, patch, test, member and GitHub events.

## Security testing performed
See `docs/TESTING_STRATEGY.md` and `docs/IMPLEMENTATION_PROGRESS.md` for the executed results: unauthorized access, CSRF, refresh-token reuse, lockout, cross-tenant access to repos/findings/graph/impact/patches/conversations, ZIP traversal variants, binary/secret filtering, token encryption tampering, prompt injection, hallucinated citations, webhook signatures, sandbox refusal. Bandit (high severity) runs on the engine in CI.
