import { Schema, model } from 'mongoose';
import { EVIDENCE_TYPES, FINDING_STATUSES, SEVERITIES } from '@codemind/shared-types';

const scoped = {
  repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
  organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
};

const conversationSchema = new Schema(
  {
    ...scoped,
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    branch: { type: String, required: true },
    title: { type: String, default: 'New conversation', maxlength: 200 },
    messageCount: { type: Number, default: 0 },
    lastMessageAt: { type: Date, default: Date.now },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
conversationSchema.index({ userId: 1, repositoryId: 1, lastMessageAt: -1 });
export const Conversation = model('Conversation', conversationSchema);

const messageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 200_000 },
    citations: { type: [Schema.Types.Mixed], default: [] },
    unverifiedCitations: { type: [String], default: [] },
    intent: String,
    mode: { type: String, enum: ['llm', 'evidence-only', null], default: null },
    usage: { type: Schema.Types.Mixed, default: null },
    error: String,
  },
  { timestamps: true },
);
messageSchema.index({ conversationId: 1, createdAt: 1 });
export const Message = model('Message', messageSchema);

const aiAnalysisSchema = new Schema(
  {
    ...scoped,
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    branch: String,
    type: { type: String, enum: ['impact', 'documentation', 'architecture'], required: true },
    title: String,
    input: { type: Schema.Types.Mixed, default: {} },
    result: { type: Schema.Types.Mixed, default: {} },
    usage: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);
aiAnalysisSchema.index({ repositoryId: 1, type: 1, createdAt: -1 });
export const AIAnalysis = model('AIAnalysis', aiAnalysisSchema);

/** Base finding schema; BugFinding / SecurityFinding / PerformanceFinding are discriminators on `kind`. */
const findingSchema = new Schema(
  {
    ...scoped,
    branch: { type: String, required: true },
    ruleId: { type: String, required: true },
    category: String,
    title: { type: String, required: true, maxlength: 300 },
    description: String,
    severity: { type: String, enum: SEVERITIES, required: true },
    confidence: { type: String, enum: ['high', 'medium', 'low'], required: true },
    filePath: { type: String, required: true },
    line: Number,
    endLine: Number,
    snippet: String,
    why: String,
    recommendation: String,
    suggestedTest: String,
    reproduction: String,
    detectionMethod: String,
    evidenceType: { type: String, enum: EVIDENCE_TYPES, required: true },
    fingerprint: { type: String, required: true },
    cwe: String,
    owasp: String,
    meta: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: FINDING_STATUSES, default: 'open' },
    statusReason: { type: String, maxlength: 1000 },
    statusChangedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    statusChangedAt: Date,
    resolution: { type: String, enum: ['manual', 'not_detected', null], default: null },
    regressed: { type: Boolean, default: false },
    firstSeenScanId: { type: Schema.Types.ObjectId, ref: 'ScanHistory' },
    lastSeenScanId: { type: Schema.Types.ObjectId, ref: 'ScanHistory' },
    firstSeenAt: Date,
    lastSeenAt: Date,
    occurrences: { type: Number, default: 1 },
  },
  { timestamps: true, discriminatorKey: 'kind', collection: 'findings' },
);
findingSchema.index({ repositoryId: 1, branch: 1, fingerprint: 1 }, { unique: true });
findingSchema.index({ repositoryId: 1, kind: 1, status: 1, severity: 1 });
findingSchema.index({ organizationId: 1, kind: 1, status: 1 });
findingSchema.index({ title: 'text', description: 'text', filePath: 'text' });
export const Finding = model('Finding', findingSchema);
export const BugFinding = Finding.discriminator('bug', new Schema({}));
export const SecurityFinding = Finding.discriminator('security', new Schema({}));
export const PerformanceFinding = Finding.discriminator('performance', new Schema({}));
export const findingModelFor = (kind: 'bug' | 'security' | 'performance') =>
  ({ bug: BugFinding, security: SecurityFinding, performance: PerformanceFinding })[kind];

const scanSchema = new Schema(
  {
    ...scoped,
    branch: { type: String, required: true },
    commitSha: String,
    kind: { type: String, enum: ['bug', 'security', 'performance'], required: true },
    status: { type: String, enum: ['queued', 'running', 'completed', 'failed'], default: 'queued' },
    triggeredBy: { type: Schema.Types.ObjectId, ref: 'User' },
    useLlm: { type: Boolean, default: true },
    counts: { type: Schema.Types.Mixed, default: {} },
    tools: { type: Schema.Types.Mixed, default: {} },
    usage: { type: Schema.Types.Mixed, default: null },
    error: String,
    startedAt: Date,
    finishedAt: Date,
  },
  { timestamps: true },
);
scanSchema.index({ repositoryId: 1, kind: 1, createdAt: -1 });
export const ScanHistory = model('ScanHistory', scanSchema);

const testGenSchema = new Schema(
  {
    ...scoped,
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    branch: String,
    commitSha: String,
    filePath: { type: String, required: true },
    symbol: String,
    kinds: [String],
    framework: String,
    testFilePath: String,
    code: { type: String, maxlength: 500_000 },
    originalCode: String,
    tests: { type: [Schema.Types.Mixed], default: [] },
    coverageGaps: { type: [String], default: [] },
    status: { type: String, enum: ['draft', 'approved', 'applied'], default: 'draft' },
    runs: { type: [Schema.Types.Mixed], default: [] },
    usage: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);
testGenSchema.index({ repositoryId: 1, createdAt: -1 });
export const TestGeneration = model('TestGeneration', testGenSchema);

const patchSchema = new Schema(
  {
    ...scoped,
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    branch: { type: String, required: true },
    commitSha: String,
    type: { type: String, enum: ['fix', 'test'], default: 'fix' },
    findingId: { type: Schema.Types.ObjectId, ref: 'Finding' },
    testGenerationId: { type: Schema.Types.ObjectId, ref: 'TestGeneration' },
    summary: String,
    explanation: String,
    risk: String,
    diff: { type: String, required: true },
    files: { type: [{ path: String, before: String, after: String, _id: false }], default: [] },
    testCode: String,
    testFilePath: String,
    status: { type: String, enum: ['proposed', 'approved', 'rejected', 'applied', 'rolled_back', 'failed'], default: 'proposed' },
    staticChecks: { type: [Schema.Types.Mixed], default: [] },
    testRun: { type: Schema.Types.Mixed, default: null },
    workspacePath: { type: String, select: false },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    appliedAt: Date,
    rolledBackAt: Date,
    pullRequest: { number: Number, url: String, branch: String, createdAt: Date },
    history: { type: [{ action: String, by: Schema.Types.ObjectId, at: Date, note: String, _id: false }], default: [] },
    usage: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);
patchSchema.index({ repositoryId: 1, createdAt: -1 });
export const CodePatch = model('CodePatch', patchSchema);

const comparisonSchema = new Schema(
  {
    ...scoped,
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    base: { type: String, required: true },
    head: { type: String, required: true },
    baseSha: String,
    headSha: String,
    status: { type: String, enum: ['running', 'completed', 'failed'], default: 'running' },
    result: { type: Schema.Types.Mixed, default: null },
    summary: String,
    error: String,
    usage: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);
comparisonSchema.index({ repositoryId: 1, baseSha: 1, headSha: 1 });
export const BranchComparison = model('BranchComparison', comparisonSchema);

const usageSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization' },
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository' },
    action: { type: String, required: true },
    provider: String,
    model: String,
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    estimatedCostUsd: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
usageSchema.index({ userId: 1, createdAt: -1 });
usageSchema.index({ organizationId: 1, createdAt: -1 });
export const UsageLog = model('UsageLog', usageSchema);

const auditSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization' },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    action: { type: String, required: true },
    resourceType: String,
    resourceId: String,
    metadata: { type: Schema.Types.Mixed, default: {} },
    ip: String,
    requestId: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
auditSchema.index({ organizationId: 1, createdAt: -1 });
auditSchema.index({ userId: 1, createdAt: -1 });
export const AuditLog = model('AuditLog', auditSchema);
