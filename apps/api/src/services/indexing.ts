import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { IndexStage } from '@codemind/shared-types';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { PermanentJobError } from '../jobs/queue';
import {
  CodeSymbol, DependencyEdge, DependencyNode, IndexedFile, Repository, RepositoryBranch, RepositoryIndex, type RepositoryIndexDoc,
} from '../models';
import { AppError } from '../utils/errors';
import { aiEngine } from './aiEngine';
import { listWorkspaceFiles, safeExtractZip } from './archive';
import { GitHubClient } from './github';
import { emitRepo } from './realtime';
import { storage } from './storage';
import { branchWorkspace, swapWorkspace } from './workspace';

const STAGE_PROGRESS: Record<IndexStage, number> = {
  validation: 2, metadata: 5, discovery: 10, filtering: 15, parsing: 20, embedding: 70, graph: 80, history: 90, quality: 95, complete: 100,
};
const BATCH_FILES = 40;
const BATCH_BYTES = 3 * 1024 * 1024;

class Cancelled extends PermanentJobError {
  constructor() {
    super('CANCELLED', 'Indexing was cancelled');
  }
}

interface EngineFile {
  path: string;
  language: string;
  size: number;
  lines: number;
  contentHash: string;
  purpose: string;
  isTest: boolean;
  parseErrors: boolean;
  chunkCount: number;
  symbols: { name: string; kind: string; parent?: string | null; startLine: number; endLine: number; signature: string; exported: boolean }[];
  [k: string]: unknown;
}

class IndexRun {
  constructor(private readonly idx: RepositoryIndexDoc) {}

  get repoId() {
    return String(this.idx.repositoryId);
  }

  async stage(name: IndexStage, message?: string) {
    const fresh = await RepositoryIndex.findById(this.idx._id, { cancelRequested: 1 }).lean();
    if (fresh?.cancelRequested) throw new Cancelled();
    const now = new Date();
    for (const s of this.idx.stages) {
      if (s.status === 'running') {
        s.status = 'done';
        s.finishedAt = now;
      }
      if (s.name === name) {
        s.status = 'running';
        s.startedAt = now;
        s.message = message;
      }
    }
    this.idx.stage = name;
    this.idx.progress = STAGE_PROGRESS[name];
    await this.idx.save();
    this.emit(message);
  }

  async progress(pct: number, message?: string) {
    this.idx.progress = Math.round(pct);
    await RepositoryIndex.updateOne({ _id: this.idx._id }, { progress: this.idx.progress });
    this.emit(message);
  }

  log(level: 'info' | 'warn' | 'error', message: string) {
    this.idx.logs.push({ at: new Date(), level, message });
    logger[level]({ indexId: String(this.idx._id), repositoryId: this.repoId }, message);
  }

  emit(message?: string) {
    emitRepo(this.repoId, 'index:progress', {
      repositoryId: this.repoId, indexId: String(this.idx._id), branch: this.idx.branch, status: this.idx.status,
      stage: this.idx.stage, progress: this.idx.progress, message,
    });
  }
}

/** Retrieves the source snapshot into a fresh directory and returns it with the commit SHA. */
async function fetchSource(run: IndexRun, idx: RepositoryIndexDoc, repo: any): Promise<{ dir: string; sha: string }> {
  const tmp = path.resolve(env.WORKSPACE_DIR, 'tmp', `${idx._id}-${crypto.randomBytes(4).toString('hex')}`);
  const maxArchive = env.MAX_UPLOAD_MB * 1024 * 1024 * 4;
  let zip: Buffer;
  let sha: string;
  if (repo.provider === 'github') {
    const gh = await GitHubClient.forUser(String(idx.triggeredBy ?? repo.connectedBy));
    const branch = await gh.branch(repo.fullName, idx.branch);
    sha = branch.commit.sha;
    await RepositoryBranch.updateOne({ repositoryId: repo._id, name: idx.branch }, { headSha: sha }, { upsert: true });
    idx.commitSha = sha;
    await run.stage('discovery', `Downloading ${repo.fullName}@${sha.slice(0, 7)}`);
    zip = await gh.zipball(repo.fullName, sha, maxArchive);
  } else {
    const withKey = await Repository.findById(repo._id).select('+archiveKey').lean();
    if (!withKey?.archiveKey) throw new PermanentJobError('ARCHIVE_MISSING', 'Uploaded archive not found');
    zip = await storage.get(withKey.archiveKey);
    sha = `upload-${crypto.createHash('sha256').update(zip).digest('hex').slice(0, 12)}`;
    idx.commitSha = sha;
    await run.stage('discovery', 'Extracting uploaded archive');
  }
  try {
    const stats = await safeExtractZip(zip, tmp);
    run.log('info', `Extracted ${stats.extracted} files; skipped ${JSON.stringify(stats.skipped)}`);
    idx.stats = { ...(idx.stats ?? {}), extracted: stats.extracted, skipped: stats.skipped, bytes: stats.totalBytes };
  } catch (e) {
    await fs.rm(tmp, { recursive: true, force: true });
    if (e instanceof AppError) throw new PermanentJobError(e.code, e.message);
    throw e;
  }
  return { dir: tmp, sha };
}

export async function processIndexJob(indexId: string, attempt: number) {
  const idx = await RepositoryIndex.findById(indexId);
  if (!idx || idx.status === 'completed' || idx.status === 'cancelled') return;
  const run = new IndexRun(idx);
  const repo = await Repository.findOne({ _id: idx.repositoryId, deletedAt: null });
  if (!repo) {
    idx.status = 'cancelled';
    await idx.save();
    return;
  }
  idx.status = 'running';
  idx.attempts = attempt;
  idx.startedAt = idx.startedAt ?? new Date();
  idx.error = undefined as never;
  await idx.save();
  await Repository.updateOne({ _id: repo._id }, { status: 'indexing' });
  await RepositoryBranch.updateOne({ repositoryId: repo._id, name: idx.branch }, { status: 'indexing' }, { upsert: true });

  await run.stage('validation', 'Validating repository access');
  await run.stage('metadata', 'Resolving branch and commit');
  const { dir, sha } = await fetchSource(run, idx, repo);

  // Idempotency: skip work if this exact commit is already indexed (unless forced).
  const branchDoc = await RepositoryBranch.findOne({ repositoryId: repo._id, name: idx.branch });
  if (!idx.force && branchDoc?.lastIndexedSha === sha) {
    await fs.rm(dir, { recursive: true, force: true });
    run.log('info', `Commit ${sha} already indexed; nothing to do`);
    await finish(run, idx, repo, sha, { unchanged: true });
    return;
  }

  await run.stage('filtering', 'Filtering source files');
  const files = await listWorkspaceFiles(dir);
  if (files.length === 0) throw new PermanentJobError('NO_SOURCE_FILES', 'No indexable source files were found in the repository');

  const existing = new Map((await IndexedFile.find({ repositoryId: repo._id, branch: idx.branch }, { path: 1, contentHash: 1 }).lean()).map((f) => [f.path, f.contentHash]));
  const contents = new Map<string, string>();
  const changed: string[] = [];
  for (const f of files) {
    const content = await fs.readFile(path.join(dir, f.path), 'utf8');
    contents.set(f.path, content);
    const hash = crypto.createHash('sha256').update(content).digest('hex');
    if (idx.force || existing.get(f.path) !== hash) changed.push(f.path);
  }
  const current = new Set(files.map((f) => f.path));
  const removed = [...existing.keys()].filter((p) => !current.has(p));
  run.log('info', `${files.length} files: ${changed.length} new/changed, ${removed.length} removed, ${files.length - changed.length} unchanged`);

  await run.stage('parsing', `Parsing and embedding ${changed.length} changed files`);
  const totals = { chunks: 0, embedded: 0, reused: 0, deleted: 0 };
  let done = 0;
  let batch: { path: string; content: string }[] = [];
  let batchBytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    const res = await aiEngine.post<{ files: EngineFile[]; stats: typeof totals }>('/v1/index', {
      repositoryId: String(repo._id), projectId: String(repo.organizationId), branch: idx.branch, commitSha: sha, files: batch,
    });
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += res.stats[k] ?? 0;
    const now = new Date();
    await IndexedFile.bulkWrite(res.files.map((fa) => ({
      updateOne: {
        filter: { repositoryId: repo._id, branch: idx.branch, path: fa.path },
        update: {
          $set: {
            language: fa.language, size: fa.size, lines: fa.lines, contentHash: fa.contentHash, purpose: fa.purpose, isTest: fa.isTest,
            parseErrors: fa.parseErrors, chunkCount: fa.chunkCount, commitSha: sha, analysis: fa, indexedAt: now,
          },
        },
        upsert: true,
      },
    })));
    const paths = res.files.map((f) => f.path);
    await CodeSymbol.deleteMany({ repositoryId: repo._id, branch: idx.branch, filePath: { $in: paths } });
    const symbols = res.files.flatMap((fa) => fa.symbols.map((s) => ({
      repositoryId: repo._id, branch: idx.branch, filePath: fa.path, name: s.name, kind: s.kind, parent: s.parent ?? undefined,
      startLine: s.startLine, endLine: s.endLine, signature: s.signature, exported: s.exported,
      nodeId: `sym:${fa.path}#${s.parent ? `${s.parent}.${s.name}` : s.name}@${s.startLine}`,
    })));
    if (symbols.length) await CodeSymbol.insertMany(symbols, { ordered: false });
    done += batch.length;
    await run.progress(STAGE_PROGRESS.parsing + (STAGE_PROGRESS.embedding - STAGE_PROGRESS.parsing) * (done / Math.max(1, changed.length)),
      `Indexed ${done}/${changed.length} files`);
    const fresh = await RepositoryIndex.findById(idx._id, { cancelRequested: 1 }).lean();
    if (fresh?.cancelRequested) throw new Cancelled();
    batch = [];
    batchBytes = 0;
  };
  for (const p of changed) {
    const content = contents.get(p)!;
    if (batch.length >= BATCH_FILES || batchBytes + content.length > BATCH_BYTES) await flush();
    batch.push({ path: p, content });
    batchBytes += content.length;
  }
  await flush();

  await run.stage('embedding', 'Removing stale entities');
  if (removed.length) {
    await aiEngine.post('/v1/index/delete', { repositoryId: String(repo._id), branch: idx.branch, filePaths: removed });
    await IndexedFile.deleteMany({ repositoryId: repo._id, branch: idx.branch, path: { $in: removed } });
    await CodeSymbol.deleteMany({ repositoryId: repo._id, branch: idx.branch, filePath: { $in: removed } });
  }

  await run.stage('graph', 'Building architecture graph');
  const analyses = await IndexedFile.find({ repositoryId: repo._id, branch: idx.branch }).select('+analysis').lean();
  const manifestPaths = files.filter((f) => /(^|\/)(package\.json|requirements[\w-]*\.txt|pyproject\.toml|go\.mod)$/.test(f.path)).map((f) => f.path);
  const parsed = manifestPaths.length
    ? await aiEngine.post<{ dependencies: unknown[] }>('/v1/parse', {
        repositoryId: String(repo._id), branch: idx.branch, files: manifestPaths.map((p) => ({ path: p, content: contents.get(p)! })),
      })
    : { dependencies: [] };
  const graph = await aiEngine.post<{
    nodes: any[]; edges: any[]; endpoints: any[]; cycles: string[][]; metrics: Record<string, any>;
  }>('/v1/graph/build', {
    repositoryId: String(repo._id), branch: idx.branch, repositoryName: repo.fullName,
    files: analyses.map((a) => a.analysis).filter(Boolean), dependencies: parsed.dependencies,
  });
  await DependencyNode.deleteMany({ repositoryId: repo._id, branch: idx.branch });
  await DependencyEdge.deleteMany({ repositoryId: repo._id, branch: idx.branch });
  for (let i = 0; i < graph.nodes.length; i += 2000) {
    await DependencyNode.insertMany(graph.nodes.slice(i, i + 2000).map((n) => ({
      repositoryId: repo._id, branch: idx.branch, nodeId: n.id, type: n.type, label: n.label, filePath: n.filePath ?? undefined,
      startLine: n.startLine ?? undefined, endLine: n.endLine ?? undefined, meta: n.meta ?? {},
    })), { ordered: false });
  }
  for (let i = 0; i < graph.edges.length; i += 5000) {
    await DependencyEdge.insertMany(graph.edges.slice(i, i + 5000).map((e) => ({
      repositoryId: repo._id, branch: idx.branch, source: e.source, target: e.target, type: e.type, resolved: e.resolved,
      confidence: e.confidence, meta: e.meta ?? {},
    })), { ordered: false });
  }
  idx.graphMetrics = graph.metrics;
  idx.cycles = graph.cycles as never;

  await run.stage('history', repo.provider === 'github' ? 'Analysing commit history' : 'No Git history for uploaded archives');
  if (repo.provider === 'github') {
    try {
      idx.history = await gitHistory(String(idx.triggeredBy ?? repo.connectedBy), repo.fullName, sha);
    } catch (e) {
      run.log('warn', `Commit history unavailable: ${(e as Error).message}`);
    }
  } else {
    const s = idx.stages.find((x) => x.name === 'history');
    if (s) s.status = 'skipped';
  }

  await run.stage('quality', 'Running quality checks');
  const parseErrors = analyses.filter((a) => a.parseErrors).length;
  if (parseErrors) run.log('warn', `${parseErrors} files contained syntax the parser could not fully understand`);
  if (graph.metrics.unresolvedImports) run.log('info', `${graph.metrics.unresolvedImports} internal imports could not be resolved (shown as unresolved nodes)`);

  await swapWorkspace(branchWorkspace(String(repo._id), idx.branch), dir);
  const languages: Record<string, number> = {};
  for (const a of analyses) languages[a.language ?? 'text'] = (languages[a.language ?? 'text'] ?? 0) + 1;
  idx.stats = {
    ...(idx.stats ?? {}), files: files.length, changed: changed.length, removed: removed.length, parseErrors, ...totals,
  };
  await finish(run, idx, repo, sha, {
    files: files.length,
    symbols: await CodeSymbol.countDocuments({ repositoryId: repo._id, branch: idx.branch }),
    functions: await CodeSymbol.countDocuments({ repositoryId: repo._id, branch: idx.branch, kind: { $in: ['function', 'method', 'component'] } }),
    endpoints: graph.metrics.endpoints ?? 0,
    models: graph.metrics.models ?? 0,
    chunks: analyses.reduce((n, a) => n + (a.chunkCount ?? 0), 0),
    languages,
  });
}

async function finish(run: IndexRun, idx: RepositoryIndexDoc, repo: any, sha: string, stats: Record<string, unknown>) {
  await run.stage('complete', 'Indexing complete');
  for (const s of idx.stages) if (s.status === 'running') Object.assign(s, { status: 'done', finishedAt: new Date() });
  idx.status = 'completed';
  idx.progress = 100;
  idx.finishedAt = new Date();
  await idx.save();
  const update: Record<string, unknown> = { status: 'ready', lastIndexedCommit: sha, lastIndexedAt: new Date() };
  if (!('unchanged' in stats)) update.stats = stats;
  if (idx.branch === repo.defaultBranch || !repo.lastIndexedAt) await Repository.updateOne({ _id: repo._id }, update);
  else await Repository.updateOne({ _id: repo._id }, { status: 'ready' });
  await RepositoryBranch.updateOne(
    { repositoryId: repo._id, name: idx.branch },
    { status: 'ready', lastIndexedSha: sha, lastIndexedAt: new Date(), headSha: sha },
    { upsert: true },
  );
  run.emit('Indexing complete');
}

export async function onIndexFailure(indexId: string, err: Error) {
  const idx = await RepositoryIndex.findById(indexId);
  if (!idx) return;
  const cancelled = err instanceof Cancelled;
  idx.status = cancelled ? 'cancelled' : 'failed';
  idx.error = { code: (err as PermanentJobError).code ?? 'INDEX_FAILED', message: err.message.slice(0, 500) };
  idx.finishedAt = new Date();
  for (const s of idx.stages) if (s.status === 'running') s.status = cancelled ? 'skipped' : 'failed';
  idx.logs.push({ at: new Date(), level: 'error', message: err.message.slice(0, 500) });
  await idx.save();
  const anyReady = await RepositoryBranch.exists({ repositoryId: idx.repositoryId, status: 'ready' });
  await Repository.updateOne({ _id: idx.repositoryId }, { status: anyReady ? 'ready' : 'failed' });
  await RepositoryBranch.updateOne({ repositoryId: idx.repositoryId, name: idx.branch }, { status: anyReady ? 'ready' : 'failed' });
  await fs.rm(path.resolve(env.WORKSPACE_DIR, 'tmp'), { recursive: true, force: true }).catch(() => undefined);
  emitRepo(String(idx.repositoryId), 'index:progress', {
    repositoryId: String(idx.repositoryId), indexId, branch: idx.branch, status: idx.status, stage: idx.stage, progress: idx.progress,
    message: idx.error.message,
  });
}

/** Layer 6: commit history from the Git provider (only what the authorized API exposes). */
async function gitHistory(userId: string, fullName: string, sha: string) {
  const gh = await GitHubClient.forUser(userId);
  const commits = await gh.commits(fullName, sha, 50);
  const details = await Promise.all(commits.slice(0, 20).map((c) => gh.commit(fullName, c.sha).catch(() => null)));
  const fileChanges: Record<string, number> = {};
  const authors: Record<string, number> = {};
  const bugFixes: Record<string, number> = {};
  for (const c of commits) authors[c.author?.login ?? c.commit.author.name] = (authors[c.author?.login ?? c.commit.author.name] ?? 0) + 1;
  details.forEach((d, i) => {
    const isFix = /\b(fix|bug|hotfix|patch|regression)\b/i.test(commits[i].commit.message);
    for (const f of d?.files ?? []) {
      fileChanges[f.filename] = (fileChanges[f.filename] ?? 0) + 1;
      if (isFix) bugFixes[f.filename] = (bugFixes[f.filename] ?? 0) + 1;
    }
  });
  const top = (o: Record<string, number>, n = 15) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ name: k, count: v }));
  return {
    commits: commits.slice(0, 50).map((c) => ({ sha: c.sha, message: c.commit.message.split('\n')[0].slice(0, 200), author: c.author?.login ?? c.commit.author.name, date: c.commit.author.date })),
    hotspots: top(fileChanges),
    bugFixHotspots: top(bugFixes),
    authors: top(authors, 10),
    sampledCommits: details.filter(Boolean).length,
  };
}
