import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { INDEX_STAGES } from '@codemind/shared-types';

const repositorySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', default: null },
    name: { type: String, required: true, maxlength: 200 },
    fullName: { type: String, required: true, maxlength: 300 },
    provider: { type: String, enum: ['github', 'upload'], required: true },
    githubRepoId: Number,
    owner: String,
    private: { type: Boolean, default: false },
    description: { type: String, maxlength: 1000 },
    defaultBranch: { type: String, default: 'main' },
    language: String,
    htmlUrl: String,
    connectedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['pending', 'indexing', 'ready', 'failed'], default: 'pending' },
    lastIndexedCommit: String,
    lastIndexedAt: Date,
    archiveKey: { type: String, select: false },
    stats: {
      files: { type: Number, default: 0 },
      symbols: { type: Number, default: 0 },
      functions: { type: Number, default: 0 },
      endpoints: { type: Number, default: 0 },
      models: { type: Number, default: 0 },
      chunks: { type: Number, default: 0 },
      languages: { type: Schema.Types.Mixed, default: {} },
    },
    healthScore: { type: Number, default: null },
    webhookEnabled: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
repositorySchema.index({ organizationId: 1, provider: 1, fullName: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } });
repositorySchema.index({ organizationId: 1, updatedAt: -1 });
repositorySchema.index({ githubRepoId: 1 });
export const Repository = model('Repository', repositorySchema);
export type RepositoryDoc = HydratedDocument<InferSchemaType<typeof repositorySchema>>;

const branchSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    name: { type: String, required: true, maxlength: 255 },
    isDefault: { type: Boolean, default: false },
    headSha: String,
    lastIndexedSha: String,
    lastIndexedAt: Date,
    status: { type: String, enum: ['not_indexed', 'indexing', 'ready', 'failed'], default: 'not_indexed' },
  },
  { timestamps: true },
);
branchSchema.index({ repositoryId: 1, name: 1 }, { unique: true });
export const RepositoryBranch = model('RepositoryBranch', branchSchema);

const stageSchema = new Schema(
  {
    name: { type: String, enum: INDEX_STAGES },
    status: { type: String, enum: ['pending', 'running', 'done', 'failed', 'skipped'], default: 'pending' },
    startedAt: Date,
    finishedAt: Date,
    message: String,
  },
  { _id: false },
);

const indexSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branch: { type: String, required: true },
    commitSha: String,
    status: { type: String, enum: ['queued', 'running', 'completed', 'failed', 'cancelled'], default: 'queued' },
    stage: { type: String, enum: INDEX_STAGES, default: 'validation' },
    progress: { type: Number, default: 0 },
    stages: { type: [stageSchema], default: () => INDEX_STAGES.map((name) => ({ name })) },
    trigger: { type: String, enum: ['import', 'manual', 'webhook', 'upload'], default: 'manual' },
    triggeredBy: { type: Schema.Types.ObjectId, ref: 'User' },
    force: { type: Boolean, default: false },
    attempts: { type: Number, default: 0 },
    cancelRequested: { type: Boolean, default: false },
    error: { code: String, message: String },
    stats: { type: Schema.Types.Mixed, default: {} },
    graphMetrics: { type: Schema.Types.Mixed, default: {} },
    cycles: { type: [[String]], default: [] },
    history: { type: Schema.Types.Mixed, default: null },
    workspacePath: { type: String, select: false },
    logs: { type: [{ at: Date, level: String, message: String, _id: false }], default: [] },
    startedAt: Date,
    finishedAt: Date,
  },
  { timestamps: true },
);
indexSchema.index({ repositoryId: 1, branch: 1, createdAt: -1 });
indexSchema.index({ status: 1 });
export const RepositoryIndex = model('RepositoryIndex', indexSchema);
export type RepositoryIndexDoc = HydratedDocument<InferSchemaType<typeof indexSchema>>;

const indexedFileSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    branch: { type: String, required: true },
    path: { type: String, required: true },
    language: String,
    size: Number,
    lines: Number,
    contentHash: String,
    purpose: String,
    isTest: Boolean,
    parseErrors: Boolean,
    chunkCount: Number,
    commitSha: String,
    analysis: { type: Schema.Types.Mixed, select: false },
    indexedAt: Date,
  },
  { timestamps: true },
);
indexedFileSchema.index({ repositoryId: 1, branch: 1, path: 1 }, { unique: true });
export const IndexedFile = model('IndexedFile', indexedFileSchema);

const symbolSchema = new Schema({
  repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
  branch: { type: String, required: true },
  filePath: { type: String, required: true },
  name: { type: String, required: true },
  kind: String,
  parent: String,
  startLine: Number,
  endLine: Number,
  signature: String,
  exported: Boolean,
  nodeId: String,
});
symbolSchema.index({ repositoryId: 1, branch: 1, name: 1 });
symbolSchema.index({ repositoryId: 1, branch: 1, filePath: 1 });
export const CodeSymbol = model('CodeSymbol', symbolSchema);

const depNodeSchema = new Schema({
  repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
  branch: { type: String, required: true },
  nodeId: { type: String, required: true },
  type: { type: String, required: true },
  label: String,
  filePath: String,
  startLine: Number,
  endLine: Number,
  meta: { type: Schema.Types.Mixed, default: {} },
});
depNodeSchema.index({ repositoryId: 1, branch: 1, nodeId: 1 }, { unique: true });
depNodeSchema.index({ repositoryId: 1, branch: 1, type: 1 });
export const DependencyNode = model('DependencyNode', depNodeSchema);

const depEdgeSchema = new Schema({
  repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
  branch: { type: String, required: true },
  source: { type: String, required: true },
  target: { type: String, required: true },
  type: { type: String, required: true },
  resolved: { type: Boolean, default: true },
  confidence: { type: String, enum: ['verified', 'inferred'], default: 'verified' },
  meta: { type: Schema.Types.Mixed, default: {} },
});
depEdgeSchema.index({ repositoryId: 1, branch: 1, source: 1 });
depEdgeSchema.index({ repositoryId: 1, branch: 1, target: 1 });
export const DependencyEdge = model('DependencyEdge', depEdgeSchema);
