import crypto from 'node:crypto';
import express, { Router } from 'express';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { GitHubInstallation, Repository, RepositoryBranch } from '../../models';
import { audit } from '../../services/usage';
import { safeEqual } from '../../utils/crypto';
import { asyncHandler } from '../../utils/http';
import { enqueueIndex } from '../repositories/repositories.service';

const router = Router();

/**
 * GitHub push webhook → incremental re-index of tracked branches.
 * Configure in the GitHub repository settings: payload URL ${API_URL}/api/v1/webhooks/github,
 * content type application/json, secret = GITHUB_WEBHOOK_SECRET, event: push.
 */
router.post('/github', express.raw({ type: 'application/json', limit: '5mb' }), asyncHandler(async (req, res) => {
  if (!env.GITHUB_WEBHOOK_SECRET) return res.status(503).json({ success: false, error: { code: 'WEBHOOKS_DISABLED', message: 'Webhook secret not configured' } });
  const signature = req.header('x-hub-signature-256') ?? '';
  const expected = `sha256=${crypto.createHmac('sha256', env.GITHUB_WEBHOOK_SECRET).update(req.body as Buffer).digest('hex')}`;
  if (!safeEqual(signature, expected)) return res.status(401).json({ success: false, error: { code: 'INVALID_SIGNATURE', message: 'Invalid signature' } });
  const event = req.header('x-github-event');
  if (event === 'ping') return res.json({ success: true, data: { pong: true } });
  if (event !== 'push') return res.status(202).json({ success: true, data: { ignored: event } });

  const payload = JSON.parse((req.body as Buffer).toString('utf8')) as { ref: string; after: string; deleted?: boolean; repository: { id: number; full_name: string } };
  if (payload.deleted || !payload.ref.startsWith('refs/heads/')) return res.status(202).json({ success: true, data: { ignored: 'not a branch push' } });
  const branch = payload.ref.slice('refs/heads/'.length);
  const repos = await Repository.find({ githubRepoId: payload.repository.id, provider: 'github', deletedAt: null });
  let queued = 0;
  for (const repo of repos) {
    const tracked = await RepositoryBranch.findOne({ repositoryId: repo._id, name: branch });
    if (!tracked) continue;
    // Re-index with the connecting user's authorization; skip if that authorization was revoked.
    const inst = await GitHubInstallation.findOne({ userId: repo.connectedBy, revokedAt: null }).lean();
    if (!inst) {
      logger.warn({ repositoryId: String(repo._id) }, 'webhook ignored: GitHub authorization revoked');
      continue;
    }
    await enqueueIndex(repo, branch, String(repo.connectedBy), 'webhook');
    await audit(null, 'repository.webhook_push', { organizationId: repo.organizationId, userId: String(repo.connectedBy), resourceType: 'repository', resourceId: repo._id, metadata: { branch, sha: payload.after } });
    queued++;
  }
  res.status(202).json({ success: true, data: { queued } });
}));

export default router;
