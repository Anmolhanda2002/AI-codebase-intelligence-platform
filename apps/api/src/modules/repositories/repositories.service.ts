import fs from 'node:fs/promises';
import type { Types } from 'mongoose';
import { jobQueue } from '../../jobs/queue';
import {
  AIAnalysis, BranchComparison, CodePatch, CodeSymbol, Conversation, DependencyEdge, DependencyNode, Finding, IndexedFile,
  Repository, RepositoryBranch, RepositoryIndex, ScanHistory, TestGeneration, type RepositoryDoc,
} from '../../models';
import { aiEngine } from '../../services/aiEngine';
import { storage } from '../../services/storage';
import { branchWorkspace } from '../../services/workspace';
import { conflict } from '../../utils/errors';
import { logger } from '../../config/logger';

export async function enqueueIndex(repo: RepositoryDoc, branch: string, userId: string, trigger: 'import' | 'manual' | 'webhook' | 'upload', force = false) {
  const running = await RepositoryIndex.findOne({ repositoryId: repo._id, branch, status: { $in: ['queued', 'running'] } });
  if (running) {
    if (trigger === 'webhook') return running;
    throw conflict('An indexing job for this branch is already in progress');
  }
  await RepositoryBranch.updateOne({ repositoryId: repo._id, name: branch }, { $setOnInsert: { isDefault: branch === repo.defaultBranch } }, { upsert: true });
  const idx = await RepositoryIndex.create({
    repositoryId: repo._id, organizationId: repo.organizationId, branch, trigger, triggeredBy: userId, force,
  });
  await jobQueue.add('index', { indexId: String(idx._id) }, `index:${idx._id}`);
  return idx;
}

/** Soft-deletes a repository and removes all derived data (vectors, graph, files, workspaces). */
export async function deleteRepository(repo: RepositoryDoc) {
  const id = repo._id as Types.ObjectId;
  await RepositoryIndex.updateMany({ repositoryId: id, status: { $in: ['queued', 'running'] } }, { cancelRequested: true });
  repo.deletedAt = new Date();
  repo.status = 'pending';
  await repo.save();
  try {
    await aiEngine.post('/v1/index/delete', { repositoryId: String(id), branch: repo.defaultBranch, allBranches: true });
  } catch (err) {
    logger.error({ err, repositoryId: String(id) }, 'vector cleanup failed; will be orphaned until re-run');
  }
  const branches = await RepositoryBranch.find({ repositoryId: id }).lean();
  await Promise.all([
    IndexedFile.deleteMany({ repositoryId: id }), CodeSymbol.deleteMany({ repositoryId: id }), DependencyNode.deleteMany({ repositoryId: id }),
    DependencyEdge.deleteMany({ repositoryId: id }), Finding.deleteMany({ repositoryId: id }), ScanHistory.deleteMany({ repositoryId: id }),
    TestGeneration.deleteMany({ repositoryId: id }), CodePatch.deleteMany({ repositoryId: id }), AIAnalysis.deleteMany({ repositoryId: id }),
    BranchComparison.deleteMany({ repositoryId: id }), Conversation.updateMany({ repositoryId: id }, { deletedAt: new Date() }),
    RepositoryBranch.deleteMany({ repositoryId: id }),
  ]);
  for (const b of branches) await fs.rm(branchWorkspace(String(id), b.name), { recursive: true, force: true });
  const withKey = await Repository.findById(id).select('+archiveKey').lean();
  if (withKey?.archiveKey) await storage.delete(withKey.archiveKey).catch(() => undefined);
}
