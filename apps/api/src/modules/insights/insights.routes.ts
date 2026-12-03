import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { aiLimiter } from '../../middleware/rateLimit';
import { membershipFor, requireRepoAccess, userOrganizationIds } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import {
  AuditLog, BranchComparison, Finding, Repository, RepositoryIndex, ScanHistory, UsageLog, CodeSymbol, AIAnalysis, oid,
} from '../../models';
import { aiEngine } from '../../services/aiEngine';
import { GitHubClient } from '../../services/github';
import { assertQuota, audit, recordUsage } from '../../services/usage';
import { badRequest, notFound } from '../../utils/errors';
import { asyncHandler, ok, pageQuery, paginated } from '../../utils/http';

const router = Router();
const CODE_RX = /\.(t|j)sx?$|\.py$|\.go$|\.java$|\.prisma$|\.sql$|(^|\/)package\.json$|requirements[\w-]*\.txt$/;

// ---------------------------------------------------------------- branch comparison
router.post('/branches/compare', aiLimiter, validate({ body: z.object({ repositoryId: z.string(), base: z.string().min(1).max(255), head: z.string().min(1).max(255), summarize: z.boolean().default(true) }) }),
  requireRepoAccess('viewer', 'body', 'repositoryId'), asyncHandler(async (req, res) => {
    const repo = req.repository!;
    const { base, head, summarize } = req.validated!.body;
    if (repo.provider !== 'github') throw badRequest('Branch comparison requires a GitHub repository');
    if (base === head) throw badRequest('Choose two different branches');
    const gh = await GitHubClient.forUser(req.auth!.userId);
    const [b, h] = await Promise.all([gh.branch(repo.fullName, base), gh.branch(repo.fullName, head)]);
    const cached = await BranchComparison.findOne({ repositoryId: repo._id, baseSha: b.commit.sha, headSha: h.commit.sha, status: 'completed' }).lean();
    if (cached) return ok(res, { ...cached, cached: true });
    if (summarize) await assertQuota(req.auth!.userId);
    const comparison = await BranchComparison.create({
      repositoryId: repo._id, organizationId: repo.organizationId, userId: req.auth!.userId, base, head, baseSha: b.commit.sha, headSha: h.commit.sha,
    });
    try {
      // Compare exact commit SHAs so the result is reproducible even if the branches move later.
      const cmp = await gh.compare(repo.fullName, b.commit.sha, h.commit.sha);
      const files = (cmp.files ?? []).slice(0, 300);
      const withContent = await Promise.all(files.map(async (f, i) => {
        const entry: Record<string, unknown> = { filename: f.filename, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch, previousFilename: f.previous_filename };
        if (i < 80 && CODE_RX.test(f.filename)) {
          const mergeBase = cmp.merge_base_commit.sha;
          entry.baseContent = f.status === 'added' ? null : await gh.fileAt(repo.fullName, f.previous_filename ?? f.filename, mergeBase);
          entry.headContent = f.status === 'removed' ? null : await gh.fileAt(repo.fullName, f.filename, h.commit.sha);
        }
        return entry;
      }));
      const result = await aiEngine.post<any>('/v1/compare/analyze', { base, head, files: withContent, summarize }, { requestId: String(req.id) });
      const { summary, usage, ...rest } = result;
      comparison.result = { ...rest, aheadBy: cmp.ahead_by, behindBy: cmp.behind_by, commits: cmp.commits.length, truncated: (cmp.files ?? []).length > 300 };
      comparison.summary = summary;
      comparison.usage = usage;
      comparison.status = 'completed';
      await comparison.save();
      if (usage?.inputTokens) await recordUsage({ userId: req.auth!.userId, organizationId: repo.organizationId, repositoryId: repo._id, action: 'branches.compare', usage });
      await audit(req, 'branches.compared', { resourceType: 'branch_comparison', resourceId: comparison._id, metadata: { base, head } });
      ok(res, comparison, 201);
    } catch (e) {
      comparison.status = 'failed';
      comparison.error = (e as Error).message.slice(0, 500);
      await comparison.save();
      throw e;
    }
  }));

router.get('/branches/comparisons', validate({ query: pageQuery.extend({ repositoryId: z.string() }) }), requireRepoAccess('viewer', 'query', 'repositoryId'),
  asyncHandler(async (req, res) => {
    const { page, pageSize } = req.validated!.query;
    const filter = { repositoryId: req.repository!._id };
    const [items, total] = await Promise.all([
      BranchComparison.find(filter).select('-result').sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      BranchComparison.countDocuments(filter),
    ]);
    paginated(res, items, page, pageSize, total);
  }));

router.get('/branches/comparisons/:id', asyncHandler(async (req, res) => {
  if (!isValidObjectId(req.params.id)) throw notFound('Comparison');
  const c = await BranchComparison.findById(req.params.id).lean();
  if (!c || !(await membershipFor(req.auth!.userId, String(c.organizationId)))) throw notFound('Comparison');
  ok(res, c);
}));

// ---------------------------------------------------------------- dashboard (all values computed from the database)
router.get('/dashboard/overview', validate({ query: z.object({ organizationId: z.string().optional() }) }), asyncHandler(async (req, res) => {
  let orgIds = await userOrganizationIds(req.auth!.userId);
  if (req.validated!.query.organizationId) orgIds = orgIds.filter((o) => String(o) === req.validated!.query.organizationId);
  const repos = await Repository.find({ organizationId: { $in: orgIds }, deletedAt: null }).lean();
  const repoIds = repos.map((r) => r._id);
  const since30 = new Date(Date.now() - 30 * 24 * 3600_000);
  const [findingAgg, functions, usage, usageDaily, recentScans, recentActivity, trend, recommendations] = await Promise.all([
    Finding.aggregate([{ $match: { repositoryId: { $in: repoIds }, status: 'open' } }, { $group: { _id: { kind: '$kind', severity: '$severity' }, n: { $sum: 1 } } }]),
    CodeSymbol.countDocuments({ repositoryId: { $in: repoIds }, kind: { $in: ['function', 'method', 'component'] } }),
    UsageLog.aggregate([{ $match: { organizationId: { $in: orgIds }, createdAt: { $gte: since30 } } }, { $group: { _id: null, requests: { $sum: 1 }, inputTokens: { $sum: '$inputTokens' }, outputTokens: { $sum: '$outputTokens' }, cost: { $sum: '$estimatedCostUsd' } } }]),
    UsageLog.aggregate([{ $match: { organizationId: { $in: orgIds }, createdAt: { $gte: since30 } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, requests: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    ScanHistory.find({ repositoryId: { $in: repoIds } }).sort({ createdAt: -1 }).limit(8).lean(),
    AuditLog.find({ organizationId: { $in: orgIds } }).sort({ createdAt: -1 }).limit(10).populate('userId', 'name email').lean(),
    Finding.aggregate([{ $match: { repositoryId: { $in: repoIds }, firstSeenAt: { $gte: since30 } } }, { $group: { _id: { d: { $dateToString: { format: '%Y-%m-%d', date: '$firstSeenAt' } }, kind: '$kind' }, n: { $sum: 1 } } }, { $sort: { '_id.d': 1 } }]),
    Finding.find({ repositoryId: { $in: repoIds }, status: 'open', severity: { $in: ['critical', 'high'] } }).sort({ lastSeenAt: -1 }).limit(5).select('title severity kind filePath line repositoryId recommendation evidenceType').lean(),
  ]);
  const count = (kind?: string, sev?: string[]) => findingAgg.filter((f) => (!kind || f._id.kind === kind) && (!sev || sev.includes(f._id.severity))).reduce((s, f) => s + f.n, 0);
  const scored = repos.filter((r) => typeof r.healthScore === 'number');
  ok(res, {
    totals: {
      repositories: repos.length,
      indexedFiles: repos.reduce((s, r) => s + (r.stats?.files ?? 0), 0),
      functions,
      bugs: count('bug'),
      vulnerabilities: count('security'),
      performanceIssues: count('performance'),
      critical: count(undefined, ['critical']),
      healthScore: scored.length ? Math.round(scored.reduce((s, r) => s + (r.healthScore ?? 0), 0) / scored.length) : null,
    },
    usage: { ...(usage[0] ?? { requests: 0, inputTokens: 0, outputTokens: 0, cost: 0 }), daily: usageDaily },
    severityBreakdown: ['critical', 'high', 'medium', 'low', 'info'].map((s) => ({ severity: s, count: count(undefined, [s]) })),
    findingsTrend: trend.map((t) => ({ date: t._id.d, kind: t._id.kind, count: t.n })),
    recentScans: recentScans.map((s) => ({ ...s, repository: repos.find((r) => String(r._id) === String(s.repositoryId))?.fullName })),
    recentActivity,
    repositories: repos.slice(0, 8).map((r) => ({ id: r._id, fullName: r.fullName, status: r.status, healthScore: r.healthScore, lastIndexedAt: r.lastIndexedAt, stats: r.stats })),
    recommendations: recommendations.map((f) => ({ ...f, repository: repos.find((r) => String(r._id) === String(f.repositoryId))?.fullName })),
    activeIndexing: await RepositoryIndex.countDocuments({ repositoryId: { $in: repoIds }, status: { $in: ['queued', 'running'] } }),
    analyses: await AIAnalysis.countDocuments({ repositoryId: { $in: repoIds } }),
  });
}));

router.get('/activity', validate({ query: pageQuery.extend({ organizationId: z.string().optional(), action: z.string().max(100).optional() }) }), asyncHandler(async (req, res) => {
  const { page, pageSize, organizationId, action } = req.validated!.query;
  let orgIds = await userOrganizationIds(req.auth!.userId);
  if (organizationId) orgIds = orgIds.filter((o) => String(o) === organizationId);
  const filter: Record<string, unknown> = { $or: [{ organizationId: { $in: orgIds } }, { userId: oid(req.auth!.userId), organizationId: null }] };
  if (action) filter.action = { $regex: `^${action.replace(/[^\w.]/g, '')}` };
  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).populate('userId', 'name email avatarUrl').lean(),
    AuditLog.countDocuments(filter),
  ]);
  paginated(res, items, page, pageSize, total);
}));

export default router;
