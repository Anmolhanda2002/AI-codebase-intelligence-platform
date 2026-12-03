import type { Request } from 'express';
import { env } from '../config/env';
import { AuditLog, UsageLog, oid } from '../models';
import { tooMany } from '../utils/errors';
import { logger } from '../config/logger';

// Approximate list prices (USD per 1M tokens) used only for cost *estimates* shown to users.
const PRICES: Record<string, [number, number]> = {
  'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5],
};

export interface UsageInfo {
  inputTokens?: number;
  outputTokens?: number;
  provider?: string;
  model?: string;
}

export async function assertQuota(userId: string) {
  const since = new Date(Date.now() - 24 * 3600_000);
  const count = await UsageLog.countDocuments({ userId: oid(userId), createdAt: { $gte: since } });
  if (count >= env.DAILY_AI_REQUEST_QUOTA) throw tooMany(`Daily AI request quota of ${env.DAILY_AI_REQUEST_QUOTA} reached. Try again later.`);
}

export async function recordUsage(params: { userId: string; organizationId?: unknown; repositoryId?: unknown; action: string; usage?: UsageInfo | null }) {
  const u = params.usage ?? {};
  const price = (u.model && PRICES[u.model]) || null;
  const cost = price ? ((u.inputTokens ?? 0) * price[0] + (u.outputTokens ?? 0) * price[1]) / 1_000_000 : 0;
  await UsageLog.create({
    userId: params.userId, organizationId: params.organizationId, repositoryId: params.repositoryId, action: params.action,
    provider: u.provider, model: u.model, inputTokens: u.inputTokens ?? 0, outputTokens: u.outputTokens ?? 0, estimatedCostUsd: cost,
  });
}

export async function audit(req: Request | null, action: string, opts: { organizationId?: unknown; userId?: string; resourceType?: string; resourceId?: unknown; metadata?: Record<string, unknown> } = {}) {
  try {
    await AuditLog.create({
      organizationId: opts.organizationId ?? req?.membership?.organizationId,
      userId: opts.userId ?? req?.auth?.userId,
      action,
      resourceType: opts.resourceType,
      resourceId: opts.resourceId ? String(opts.resourceId) : undefined,
      metadata: opts.metadata ?? {},
      ip: req?.ip,
      requestId: req?.id,
    });
  } catch (err) {
    logger.error({ err, action }, 'audit log write failed');
  }
}
