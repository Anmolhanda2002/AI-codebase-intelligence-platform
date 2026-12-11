/** OpenAPI 3.1 description of the public REST API (served at /api/docs). */
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const okResponse = (schema: object = { type: 'object' }) => ({
  200: { description: 'OK', content: { 'application/json': { schema: { type: 'object', properties: { success: { const: true }, data: schema } } } } },
  default: { description: 'Error', content: { 'application/json': { schema: ref('Error') } } },
});
const body = (properties: Record<string, object>, required: string[] = []) => ({
  required: true, content: { 'application/json': { schema: { type: 'object', properties, required } } },
});
const s = { type: 'string' } as const;
const b = { type: 'boolean' } as const;

type Op = { summary: string; tags: string[]; requestBody?: object; parameters?: object[]; responses?: object };
const q = (name: string, required = false) => ({ name, in: 'query', required, schema: s });
const p = (name: string) => ({ name, in: 'path', required: true, schema: s });

const paths: Record<string, Record<string, Op>> = {
  '/auth/register': { post: { summary: 'Start sign-up: emails a 6-digit code (202). No account is created yet.', tags: ['Auth'], requestBody: body({ name: s, email: s, password: s }, ['name', 'email', 'password']) } },
  '/auth/register/verify': { post: { summary: 'Verify the emailed code, create the account and sign in (201)', tags: ['Auth'], requestBody: body({ email: s, code: s }, ['email', 'code']) } },
  '/auth/register/resend': { post: { summary: 'Send a new sign-up code (60 s cooldown)', tags: ['Auth'], requestBody: body({ email: s }, ['email']) } },
  '/auth/login': { post: { summary: 'Log in (sets httpOnly session cookies)', tags: ['Auth'], requestBody: body({ email: s, password: s }, ['email', 'password']) } },
  '/auth/logout': { post: { summary: 'Log out and revoke the session', tags: ['Auth'] } },
  '/auth/refresh': { post: { summary: 'Rotate the refresh token', tags: ['Auth'] } },
  '/auth/me': { get: { summary: 'Current user, organizations and GitHub status', tags: ['Auth'] } },
  '/auth/verify-email': { post: { summary: 'Verify email with token', tags: ['Auth'], requestBody: body({ token: s }, ['token']) } },
  '/auth/forgot-password': { post: { summary: 'Request a password reset email', tags: ['Auth'], requestBody: body({ email: s }, ['email']) } },
  '/auth/reset-password': { post: { summary: 'Reset password with token', tags: ['Auth'], requestBody: body({ token: s, password: s }, ['token', 'password']) } },
  '/auth/github': { get: { summary: 'Start GitHub OAuth (mode=login|connect)', tags: ['Auth'], parameters: [q('mode')] } },
  '/users/me/sessions': { get: { summary: 'List active sessions', tags: ['Account'] } },
  '/users/me/password': { post: { summary: 'Change password', tags: ['Account'], requestBody: body({ currentPassword: s, newPassword: s }, ['newPassword']) } },
  '/organizations': { get: { summary: 'List organizations', tags: ['Account'] }, post: { summary: 'Create organization', tags: ['Account'], requestBody: body({ name: s }, ['name']) } },
  '/organizations/{orgId}/members': { get: { summary: 'List members', tags: ['Account'], parameters: [p('orgId')] }, post: { summary: 'Add member (admin)', tags: ['Account'], parameters: [p('orgId')], requestBody: body({ email: s, role: { enum: ['viewer', 'developer', 'admin', 'owner'] } }, ['email', 'role']) } },
  '/github/repositories': { get: { summary: 'List repositories the GitHub token can access', tags: ['GitHub'], parameters: [q('page'), q('q')] } },
  '/github/repositories/{owner}/{repo}/branches': { get: { summary: 'List branches', tags: ['GitHub'], parameters: [p('owner'), p('repo')] } },
  '/repositories': { get: { summary: 'List repositories (paginated)', tags: ['Repositories'], parameters: [q('organizationId'), q('q'), q('page'), q('pageSize')] } },
  '/repositories/import': { post: { summary: 'Import a GitHub repository and queue indexing', tags: ['Repositories'], requestBody: body({ organizationId: s, fullName: s, branch: s }, ['fullName']) } },
  '/repositories/upload': { post: { summary: 'Upload a ZIP archive (multipart field "file")', tags: ['Repositories'] } },
  '/repositories/{id}': { get: { summary: 'Repository details', tags: ['Repositories'], parameters: [p('id')] }, delete: { summary: 'Delete repository and derived data (admin)', tags: ['Repositories'], parameters: [p('id')] } },
  '/repositories/{id}/index': { post: { summary: 'Queue (re-)indexing', tags: ['Repositories'], parameters: [p('id')], requestBody: body({ branch: s, force: b }) } },
  '/repositories/{id}/index-status': { get: { summary: 'Latest indexing job', tags: ['Repositories'], parameters: [p('id'), q('branch')] } },
  '/repositories/{id}/indexes/{indexId}/cancel': { post: { summary: 'Cancel an indexing job', tags: ['Repositories'], parameters: [p('id'), p('indexId')] } },
  '/repositories/{id}/files': { get: { summary: 'Indexed files', tags: ['Repositories'], parameters: [p('id'), q('branch')] } },
  '/repositories/{id}/files/content': { get: { summary: 'File content from the indexed snapshot', tags: ['Repositories'], parameters: [p('id'), q('path', true), q('branch')] } },
  '/repositories/{id}/symbols': { get: { summary: 'Search symbols, APIs, models, files', tags: ['Repositories'], parameters: [p('id'), q('q'), q('branch')] } },
  '/ai/chat': { post: { summary: 'Ask a question (Server-Sent Events stream)', tags: ['AI'], requestBody: body({ repositoryId: s, branch: s, conversationId: s, message: s }, ['repositoryId', 'message']) } },
  '/ai/conversations': { get: { summary: 'List conversations', tags: ['AI'], parameters: [q('repositoryId')] } },
  '/ai/conversations/{id}': { get: { summary: 'Conversation with messages', tags: ['AI'], parameters: [p('id')] }, delete: { summary: 'Delete conversation', tags: ['AI'], parameters: [p('id')] } },
  '/analysis/bugs': { post: { summary: 'Start a bug scan', tags: ['Analysis'], requestBody: body({ repositoryId: s, branch: s, useLlm: b }, ['repositoryId']) } },
  '/analysis/security': { post: { summary: 'Start a security scan', tags: ['Analysis'], requestBody: body({ repositoryId: s, branch: s, useLlm: b }, ['repositoryId']) } },
  '/analysis/performance': { post: { summary: 'Start a performance scan', tags: ['Analysis'], requestBody: body({ repositoryId: s, branch: s, useLlm: b }, ['repositoryId']) } },
  '/analysis/findings': { get: { summary: 'Search findings', tags: ['Analysis'], parameters: ['repositoryId', 'kind', 'severity', 'category', 'status', 'q', 'sort', 'page', 'pageSize'].map((n) => q(n)) } },
  '/analysis/findings/{findingId}': { patch: { summary: 'Resolve / ignore / reopen', tags: ['Analysis'], parameters: [p('findingId')], requestBody: body({ status: { enum: ['open', 'resolved', 'ignored'] }, reason: s }, ['status']) } },
  '/analysis/findings/export': { get: { summary: 'Export findings (json|csv|md)', tags: ['Analysis'], parameters: [q('format'), q('repositoryId'), q('kind')] } },
  '/analysis/impact': { post: { summary: 'Impact analysis for an entity', tags: ['Analysis'], requestBody: body({ repositoryId: s, branch: s, target: s, change: s }, ['repositoryId', 'target']) } },
  '/analysis/architecture': { get: { summary: 'Architecture graph', tags: ['Analysis'], parameters: [q('repositoryId', true), q('branch'), q('types'), q('q')] } },
  '/analysis/dependencies/trace': { get: { summary: 'Trace dependencies from a node', tags: ['Analysis'], parameters: [q('repositoryId', true), q('nodeId', true), q('direction'), q('depth')] } },
  '/tests/generate': { post: { summary: 'Generate tests for a file/symbol', tags: ['Tests'], requestBody: body({ repositoryId: s, branch: s, filePath: s, symbol: s }, ['repositoryId', 'filePath']) } },
  '/tests/{id}/run': { post: { summary: 'Run applied tests in the Docker sandbox', tags: ['Tests'], parameters: [p('id')] } },
  '/patches/generate': { post: { summary: 'Propose a fix for a finding', tags: ['Patches'], requestBody: body({ findingId: s, instructions: s }, ['findingId']) } },
  '/patches/{id}/approve': { post: { summary: 'Approve a proposed patch', tags: ['Patches'], parameters: [p('id')] } },
  '/patches/{id}/apply': { post: { summary: 'Apply to an isolated workspace + static checks', tags: ['Patches'], parameters: [p('id')] } },
  '/patches/{id}/rollback': { post: { summary: 'Roll back an applied patch', tags: ['Patches'], parameters: [p('id')] } },
  '/patches/{id}/export': { get: { summary: 'Download .patch file', tags: ['Patches'], parameters: [p('id')] } },
  '/patches/{id}/pull-request': { post: { summary: 'Open a draft PR (admin, requires confirm=true; never merges)', tags: ['Patches'], parameters: [p('id')], requestBody: body({ confirm: { const: true }, title: s, body: s }, ['confirm']) } },
  '/documentation/generate': { post: { summary: 'Generate documentation', tags: ['Documentation'], requestBody: body({ repositoryId: s, branch: s, docType: { enum: ['readme', 'architecture', 'api', 'database', 'modules', 'onboarding', 'environment', 'deployment'] } }, ['repositoryId', 'docType']) } },
  '/documentation/{id}': { get: { summary: 'Get generated document', tags: ['Documentation'], parameters: [p('id')] } },
  '/branches/compare': { post: { summary: 'Compare two branches (by commit SHA)', tags: ['Branches'], requestBody: body({ repositoryId: s, base: s, head: s, summarize: b }, ['repositoryId', 'base', 'head']) } },
  '/dashboard/overview': { get: { summary: 'Dashboard metrics (computed from stored data)', tags: ['Dashboard'], parameters: [q('organizationId')] } },
  '/activity': { get: { summary: 'Audit/activity log', tags: ['Dashboard'], parameters: [q('organizationId'), q('page')] } },
  '/webhooks/github': { post: { summary: 'GitHub push webhook (HMAC verified)', tags: ['Webhooks'] } },
};

for (const ops of Object.values(paths)) for (const op of Object.values(ops)) op.responses = okResponse();

export const openapiSpec = {
  openapi: '3.1.0',
  info: { title: 'CodeMind AI API', version: '1.0.0', description: 'All responses use `{ success, data, meta? }` or `{ success: false, error: { code, message, requestId } }`. Browser clients authenticate with httpOnly cookies and must send the `x-csrf-token` header (value of the `cm_csrf` cookie) on state-changing requests. API clients may use `Authorization: Bearer <access token>`.' },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: { cookieAuth: { type: 'apiKey', in: 'cookie', name: 'cm_at' }, bearerAuth: { type: 'http', scheme: 'bearer' } },
    schemas: {
      Error: { type: 'object', properties: { success: { const: false }, error: { type: 'object', properties: { code: s, message: s, requestId: s, details: {} } } } },
    },
  },
  security: [{ cookieAuth: [] }, { bearerAuth: [] }],
  paths,
};
