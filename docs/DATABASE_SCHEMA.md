# Database Schema (MongoDB / Mongoose)

Source: `apps/api/src/models/{identity,repository,analysis}.ts`. All collections have `createdAt/updatedAt` unless noted. Tenancy is enforced by `organizationId` on every repository-scoped document and checked in middleware (`requireRepoAccess`).

## Identity & tenancy

| Model | Key fields | Indexes / constraints |
|---|---|---|
| **User** | email, name, passwordHash (select:false, bcrypt 12), emailVerified, githubId, defaultOrganizationId, failedLogins, lockedUntil, deletedAt (soft delete) | `email` unique; `githubId` unique sparse |
| **Organization** | name, slug, personal, members[{userId, role ∈ viewer/developer/admin/owner, joinedAt}], deletedAt | `slug` unique; `members.userId` |
| **Workspace** | organizationId, name, description, deletedAt | (organizationId, name) unique where not deleted |
| **Session** | userId, refreshTokenHash (SHA-256), userAgent, ip, expiresAt, revokedAt, replacedBy | `refreshTokenHash` unique; TTL on `expiresAt` |
| **VerificationToken** | userId, type (verify_email / reset_password), tokenHash, expiresAt, usedAt | `tokenHash` unique; TTL |
| **GitHubInstallation** | userId, githubUserId, login, encryptedToken (AES-256-GCM, select:false), scopes, revokedAt | `userId` unique |

## Repositories & index

| Model | Key fields | Indexes |
|---|---|---|
| **Repository** | organizationId, workspaceId, name, fullName, provider (github/upload), githubRepoId, private, defaultBranch, status, lastIndexedCommit, archiveKey (select:false), stats{files,symbols,functions,endpoints,models,chunks,languages}, healthScore, deletedAt | (organizationId, provider, fullName) unique where not deleted; (organizationId, updatedAt) |
| **RepositoryBranch** | repositoryId, name, isDefault, headSha, lastIndexedSha, lastIndexedAt, status | (repositoryId, name) unique |
| **RepositoryIndex** | repositoryId, organizationId, branch, commitSha, status, stage, progress, stages[], trigger, attempts, cancelRequested, error, stats, graphMetrics, cycles, history (Git intelligence), logs[] | (repositoryId, branch, createdAt) |
| **IndexedFile** | repositoryId, branch, path, language, size, lines, contentHash, purpose, isTest, parseErrors, chunkCount, commitSha, analysis (full parse result, select:false) | (repositoryId, branch, path) unique |
| **CodeSymbol** | repositoryId, branch, filePath, name, kind, parent, startLine, endLine, signature, exported, nodeId | (repositoryId, branch, name); (repositoryId, branch, filePath) |
| **DependencyNode** | repositoryId, branch, nodeId, type (repository/directory/file/function/class/component/interface/type/api/model/collection/external/unresolved), label, filePath, lines, meta | (repositoryId, branch, nodeId) unique; (…, type) |
| **DependencyEdge** | repositoryId, branch, source, target, type (CONTAINS, IMPORTS, CALLS, EXPORTS, USES_MODEL, EXPOSES_ENDPOINT, DEPENDS_ON, EXTENDS, IMPLEMENTS, REFERENCES, DEFINES_MODEL, PERSISTS_TO), resolved, confidence (verified/inferred), meta | (…, source); (…, target) |

## Analysis & AI

| Model | Key fields | Indexes |
|---|---|---|
| **Conversation** | repositoryId, organizationId, userId, branch, title, messageCount, lastMessageAt, deletedAt | (userId, repositoryId, lastMessageAt) |
| **Message** | conversationId, role, content, citations[], unverifiedCitations[], intent, mode (llm / evidence-only), usage, error | (conversationId, createdAt) |
| **AIAnalysis** | repositoryId, organizationId, userId, branch, type (impact/documentation/architecture), input, result, usage | (repositoryId, type, createdAt) |
| **Finding** (base) → discriminators **BugFinding**, **SecurityFinding**, **PerformanceFinding** on `kind`; collection `findings` | ruleId, category, title, description, severity, confidence, filePath, line, snippet, why, recommendation, suggestedTest, reproduction, detectionMethod, evidenceType, fingerprint, cwe, owasp, status (open/resolved/ignored), statusReason, resolution (manual/not_detected), regressed, first/lastSeenScanId, occurrences | (repositoryId, branch, fingerprint) **unique** → no duplicates across scans; (repositoryId, kind, status, severity); text index |
| **ScanHistory** | repositoryId, organizationId, branch, commitSha, kind, status, counts{total,new,existing,reopened,fixed,bySeverity}, tools, usage, error | (repositoryId, kind, createdAt) |
| **TestGeneration** | repositoryId, filePath, symbol, framework, testFilePath, code, originalCode, tests[], coverageGaps, status (draft/approved/applied), runs[] | (repositoryId, createdAt) |
| **CodePatch** | repositoryId, findingId / testGenerationId, type (fix/test), summary, explanation, risk, diff, files[{path,before,after}], status (proposed/approved/rejected/applied/rolled_back/failed), staticChecks, testRun, workspacePath (select:false), pullRequest, history[] | (repositoryId, createdAt) |
| **BranchComparison** | repositoryId, base, head, baseSha, headSha, status, result, summary | (repositoryId, baseSha, headSha) — reproducible cache key |
| **UsageLog** | userId, organizationId, repositoryId, action, provider, model, input/outputTokens, estimatedCostUsd | (userId, createdAt); (organizationId, createdAt) |
| **AuditLog** | organizationId, userId, action, resourceType, resourceId, metadata, ip, requestId | (organizationId, createdAt); (userId, createdAt) |

## Migrations

`apps/api/src/db/migrate.ts` runs versioned migrations once each (recorded in the `migrations` collection) at startup or via `npm run migrate -w @codemind/api`:

- `001-sync-indexes` — creates/updates all indexes declared above.
- `002-backfill-finding-occurrences` — example data migration.

Add new structural changes as new numbered entries; never edit applied ones.

## Data outside MongoDB

| Store | Content | Rebuildable? |
|---|---|---|
| Qdrant collection `codemind_<embedder>_<dim>` | chunk vectors + payload (repositoryId, projectId, branch, commitSha, filePath, language, chunkType, symbolName, startLine, endLine, contentHash, embeddingModel, lastIndexedAt, text) | Yes (re-index) |
| SQLite FTS5 (`KEYWORD_INDEX_PATH`) | identifier-tokenised chunk text for BM25 | Yes |
| Engine graph cache (`data/graphs/*.json`) | copy of the graph for agent context expansion | Yes |
| Object storage (local or S3) | uploaded archives | No (source of uploads) |
| Workspaces (`WORKSPACE_DIR`) | extracted snapshot per branch; isolated patch workspaces | Yes / per patch |
