import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { FINDING_KINDS, FINDING_STATUSES, SEVERITIES } from '@codemind/shared-types';
import { jobQueue } from '../../jobs/queue';
import { aiLimiter } from '../../middleware/rateLimit';
import { membershipFor, requireRepoAccess, userOrganizationIds } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { AIAnalysis, DependencyEdge, DependencyNode, Finding, RepositoryBranch, RepositoryIndex, ScanHistory, oid } from '../../models';
import { aiEngine } from '../../services/aiEngine';
import { updateHealthScore } from '../../services/scanning';
import { assertQuota, audit, recordUsage } from '../../services/usage';
import { badRequest, conflict, forbidden, notFound } from '../../utils/errors';
import { asyncHandler, escapeRegex, ok, pageQuery, paginated } from '../../utils/http';
import { roleRank } from '@codemind/shared-types';

const router = Router();
const SEV_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

async function requireIndexedBranch(repositoryId: unknown, branch: string) {
  const b = await RepositoryBranch.findOne({ repositoryId, name: branch }).lean();
  if (!b?.lastIndexedSha) throw badRequest(`Branch "${branch}" has not been indexed yet`);
  return b;
}

// ---------------------------------------------------------------- scans
const scanBody = z.object({ repositoryId: z.string(), branch: z.string().max(255).optional(), useLlm: z.boolean().default(true) });
for (const [path, kind] of [['bugs', 'bug'], ['security', 'security'], ['performance', 'performance']] as const) {
  router.post(`/${path}`, aiLimiter, validate({ body: scanBody }), requireRepoAccess('developer', 'body', 'repositoryId'), asyncHandler(async (req, res) => {
    const repo = req.repository!;
    const branch = req.validated!.body.branch ?? repo.defaultBranch;
    await requireIndexedBranch(repo._id, branch);
    if (await ScanHistory.exists({ repositoryId: repo._id, branch, kind, status: { $in: ['queued', 'running'] } })) {
      throw conflict(`A ${kind} scan is already running for this branch`);
    }
    if (req.validated!.body.useLlm) await assertQuota(req.auth!.userId);
    const scan = await ScanHistory.create({
      repositoryId: repo._id, organizationId: repo.organizationId, branch, kind, triggeredBy: req.auth!.userId, useLlm: req.validated!.body.useLlm,
    });
    await jobQueue.add('scan', { scanId: String(scan._id) }, `scan:${scan._id}`);
    await audit(req, 'scan.started', { resourceType: 'scan', resourceId: scan._id, metadata: { kind, branch } });
    ok(res, { scanId: scan._id, status: scan.status }, 202);
  }));
}

router.get('/scans', validate({ query: pageQuery.extend({ repositoryId: z.string(), kind: z.enum(FINDING_KINDS).optional() }) }),
  requireRepoAccess('viewer', 'query', 'repositoryId'), asyncHandler(async (req, res) => {
    const { page, pageSize, kind } = req.validated!.query;
    const filter: Record<string, unknown> = { repositoryId: req.repository!._id };
    if (kind) filter.kind = kind;
    const [items, total] = await Promise.all([
      ScanHistory.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      ScanHistory.countDocuments(filter),
    ]);
    paginated(res, items, page, pageSize, total);
  }));

router.get('/scans/:scanId', asyncHandler(async (req, res) => {
  if (!isValidObjectId(req.params.scanId)) throw notFound('Scan');
  const scan = await ScanHistory.findById(req.params.scanId).lean();
  if (!scan || !(await membershipFor(req.auth!.userId, String(scan.organizationId)))) throw notFound('Scan');
  ok(res, scan);
}));

// ---------------------------------------------------------------- findings
const findingQuery = pageQuery.extend({
  repositoryId: z.string().optional(),
  kind: z.enum(FINDING_KINDS).optional(),
  severity: z.string().optional(), // comma-separated
  category: z.string().max(100).optional(),
  status: z.enum(FINDING_STATUSES).optional(),
  evidenceType: z.string().optional(),
  branch: z.string().max(255).optional(),
  q: z.string().max(200).optional(),
  sort: z.enum(['severity', 'newest', 'oldest', 'file']).default('severity'),
});

async function findingFilter(userId: string, q: z.infer<typeof findingQuery>) {
  const orgs = await userOrganizationIds(userId);
  const filter: Record<string, unknown> = { organizationId: { $in: orgs } };
  if (q.repositoryId) {
    if (!isValidObjectId(q.repositoryId)) throw badRequest('Invalid repositoryId');
    filter.repositoryId = oid(q.repositoryId);
  }
  if (q.kind) filter.kind = q.kind;
  if (q.severity) filter.severity = { $in: q.severity.split(',').filter((s) => (SEVERITIES as readonly string[]).includes(s)) };
  if (q.category) filter.category = q.category;
  if (q.status) filter.status = q.status;
  if (q.branch) filter.branch = q.branch;
  if (q.evidenceType) filter.evidenceType = { $in: q.evidenceType.split(',') };
  if (q.q) {
    const rx = { $regex: escapeRegex(q.q), $options: 'i' };
    filter.$or = [{ title: rx }, { filePath: rx }, { description: rx }, { ruleId: rx }];
  }
  return filter;
}

router.get('/findings', validate({ query: findingQuery }), asyncHandler(async (req, res) => {
  const q = req.validated!.query as z.infer<typeof findingQuery>;
  const filter = await findingFilter(req.auth!.userId, q);
  const total = await Finding.countDocuments(filter);
  let items;
  if (q.sort === 'severity') {
    items = await Finding.aggregate([
      { $match: filter },
      { $addFields: { _sev: { $indexOfArray: [[...SEVERITIES], '$severity'] } } },
      { $sort: { _sev: 1, lastSeenAt: -1, _id: 1 } },
      { $skip: (q.page - 1) * q.pageSize },
      { $limit: q.pageSize },
      { $project: { _sev: 0 } },
    ]);
  } else {
    const sort: Record<string, 1 | -1> = q.sort === 'newest' ? { firstSeenAt: -1 } : q.sort === 'oldest' ? { firstSeenAt: 1 } : { filePath: 1, line: 1 };
    items = await Finding.find(filter).sort(sort).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean();
  }
  paginated(res, items, q.page, q.pageSize, total);
}));

router.get('/findings/summary', validate({ query: z.object({ repositoryId: z.string().optional(), kind: z.enum(FINDING_KINDS).optional() }) }),
  asyncHandler(async (req, res) => {
    const filter = await findingFilter(req.auth!.userId, { ...req.validated!.query, page: 1, pageSize: 1, sort: 'severity' } as never);
    const [bySeverity, byCategory, byStatus] = await Promise.all(['severity', 'category', 'status'].map((field) =>
      Finding.aggregate([{ $match: field === 'status' ? filter : { ...filter, status: 'open' } }, { $group: { _id: `$${field}`, count: { $sum: 1 } } }, { $sort: { count: -1 } }])));
    ok(res, { bySeverity, byCategory, byStatus });
  }));

router.get('/findings/export', validate({ query: findingQuery.extend({ format: z.enum(['json', 'csv', 'md']).default('json') }) }), asyncHandler(async (req, res) => {
  const q = req.validated!.query as z.infer<typeof findingQuery> & { format: string };
  const items = (await Finding.find(await findingFilter(req.auth!.userId, q)).limit(5000).lean())
    .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  const name = `codemind-findings-${new Date().toISOString().slice(0, 10)}`;
  if (q.format === 'csv') {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/\n/g, ' ')}"`;
    const cols = ['kind', 'severity', 'confidence', 'status', 'title', 'filePath', 'line', 'category', 'evidenceType', 'detectionMethod', 'cwe', 'recommendation'];
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${name}.csv"`);
    return res.send([cols.join(','), ...items.map((f: any) => cols.map((c) => esc(f[c])).join(','))].join('\n'));
  }
  if (q.format === 'md') {
    const md = [`# CodeMind AI findings report`, `Generated ${new Date().toISOString()} · ${items.length} findings`, ''];
    for (const f of items as any[]) {
      md.push(`## [${f.severity.toUpperCase()}] ${f.title}`, `- **Location:** \`${f.filePath}:${f.line}\``, `- **Kind / category:** ${f.kind} / ${f.category}`,
        `- **Confidence:** ${f.confidence} · **Evidence:** ${f.evidenceType} (${f.detectionMethod}) · **Status:** ${f.status}`, '',
        f.description ?? '', '', '```', f.snippet ?? '', '```', '', `**Why it matters:** ${f.why ?? ''}`, '', `**Recommendation:** ${f.recommendation ?? ''}`, '');
    }
    res.setHeader('content-type', 'text/markdown; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${name}.md"`);
    return res.send(md.join('\n'));
  }
  res.setHeader('content-disposition', `attachment; filename="${name}.json"`);
  res.json({ generatedAt: new Date().toISOString(), count: items.length, findings: items });
}));

router.get('/findings/:findingId', asyncHandler(async (req, res) => {
  if (!isValidObjectId(req.params.findingId)) throw notFound('Finding');
  const f = await Finding.findById(req.params.findingId).lean();
  if (!f || !(await membershipFor(req.auth!.userId, String(f.organizationId)))) throw notFound('Finding');
  ok(res, f);
}));

router.patch('/findings/:findingId', validate({ body: z.object({ status: z.enum(FINDING_STATUSES), reason: z.string().trim().max(1000).optional() }) }),
  asyncHandler(async (req, res) => {
    if (!isValidObjectId(req.params.findingId)) throw notFound('Finding');
    const f = await Finding.findById(req.params.findingId);
    const m = f && (await membershipFor(req.auth!.userId, String(f.organizationId)));
    if (!f || !m) throw notFound('Finding');
    if (roleRank(m.role) < roleRank('developer')) throw forbidden('Requires developer role or higher');
    const { status, reason } = req.validated!.body;
    if (status === 'ignored' && !reason) throw badRequest('A reason is required to ignore a finding');
    f.status = status;
    f.statusReason = reason ?? (status === 'open' ? 'Reopened' : undefined);
    f.statusChangedBy = oid(req.auth!.userId);
    f.statusChangedAt = new Date();
    f.resolution = status === 'resolved' ? 'manual' : null;
    if (status === 'open') f.regressed = false;
    await f.save();
    await updateHealthScore(String(f.repositoryId));
    await audit(req, `finding.${status}`, { organizationId: f.organizationId, resourceType: 'finding', resourceId: f._id, metadata: { reason } });
    ok(res, f);
  }));

router.get('/scans-compare', validate({ query: z.object({ a: z.string(), b: z.string() }) }), asyncHandler(async (req, res) => {
  const [a, b] = await Promise.all([ScanHistory.findById(req.validated!.query.a).lean(), ScanHistory.findById(req.validated!.query.b).lean()]);
  if (!a || !b || String(a.repositoryId) !== String(b.repositoryId) || !(await membershipFor(req.auth!.userId, String(a.organizationId)))) throw notFound('Scan');
  const [older, newer] = a.createdAt! < b.createdAt! ? [a, b] : [b, a];
  const introduced = await Finding.find({ repositoryId: newer.repositoryId, firstSeenScanId: newer._id }).select('title severity filePath line kind').lean();
  const fixed = await Finding.find({ repositoryId: older.repositoryId, lastSeenScanId: older._id, resolution: 'not_detected' }).select('title severity filePath line kind').lean();
  ok(res, { older, newer, introduced, fixed });
}));

// ---------------------------------------------------------------- architecture & dependency graph
const graphQuery = z.object({
  repositoryId: z.string(), branch: z.string().max(255).optional(),
  types: z.string().optional(), edgeTypes: z.string().optional(), q: z.string().max(200).optional(), limit: z.coerce.number().int().min(10).max(5000).default(800),
});

router.get('/architecture', validate({ query: graphQuery }), requireRepoAccess('viewer', 'query', 'repositoryId'), asyncHandler(async (req, res) => {
  const { types, edgeTypes, q, limit } = req.validated!.query;
  const branch = req.validated!.query.branch ?? req.repository!.defaultBranch;
  const nodeFilter: Record<string, unknown> = { repositoryId: req.repository!._id, branch };
  const t = types ? types.split(',') : ['file', 'api', 'model', 'class', 'component', 'external', 'collection'];
  nodeFilter.type = { $in: t };
  if (q) nodeFilter.$or = [{ label: { $regex: escapeRegex(q), $options: 'i' } }, { filePath: { $regex: escapeRegex(q), $options: 'i' } }];
  const nodes = await DependencyNode.find(nodeFilter).limit(limit).lean();
  const ids = nodes.map((n) => n.nodeId);
  const et = edgeTypes ? edgeTypes.split(',') : ['IMPORTS', 'CALLS', 'USES_MODEL', 'EXPOSES_ENDPOINT', 'REFERENCES', 'EXTENDS', 'IMPLEMENTS', 'PERSISTS_TO', 'DEFINES_MODEL'];
  const edges = await DependencyEdge.find({ repositoryId: req.repository!._id, branch, type: { $in: et }, source: { $in: ids }, target: { $in: ids } }).limit(limit * 4).lean();
  const idx = await RepositoryIndex.findOne({ repositoryId: req.repository!._id, branch, status: 'completed' }).sort({ createdAt: -1 }).select('graphMetrics cycles commitSha').lean();
  const totalNodes = await DependencyNode.countDocuments({ repositoryId: req.repository!._id, branch });
  ok(res, {
    nodes: nodes.map((n) => ({ id: n.nodeId, type: n.type, label: n.label, filePath: n.filePath, startLine: n.startLine, endLine: n.endLine, meta: n.meta })),
    edges: edges.map((e) => ({ source: e.source, target: e.target, type: e.type, confidence: e.confidence, resolved: e.resolved })),
    metrics: idx?.graphMetrics ?? {}, cycles: idx?.cycles ?? [], commitSha: idx?.commitSha, truncated: nodes.length >= limit, totalNodes,
  });
}));

/** Directed traversal from a node: direction=out (what it depends on) | in (what depends on it). */
router.get('/dependencies/trace', validate({ query: z.object({ repositoryId: z.string(), branch: z.string().optional(), nodeId: z.string().min(1).max(1000), direction: z.enum(['in', 'out']).default('out'), depth: z.coerce.number().int().min(1).max(6).default(4) }) }),
  requireRepoAccess('viewer', 'query', 'repositoryId'), asyncHandler(async (req, res) => {
    const { nodeId, direction, depth } = req.validated!.query;
    const branch = req.validated!.query.branch ?? req.repository!.defaultBranch;
    const root = await DependencyNode.findOne({ repositoryId: req.repository!._id, branch, nodeId }).lean();
    if (!root) throw notFound('Graph node');
    const types = ['IMPORTS', 'CALLS', 'USES_MODEL', 'REFERENCES', 'EXPOSES_ENDPOINT', 'PERSISTS_TO', 'EXTENDS', 'IMPLEMENTS'];
    const seen = new Set([nodeId]);
    let frontier = [nodeId];
    const edges: any[] = [];
    const levels: Record<string, number> = { [nodeId]: 0 };
    for (let d = 1; d <= depth && frontier.length; d++) {
      const key = direction === 'out' ? 'source' : 'target';
      const other = direction === 'out' ? 'target' : 'source';
      const found = await DependencyEdge.find({ repositoryId: req.repository!._id, branch, type: { $in: types }, [key]: { $in: frontier } }).limit(3000).lean();
      const next: string[] = [];
      for (const e of found) {
        edges.push({ source: e.source, target: e.target, type: e.type, confidence: e.confidence, resolved: e.resolved });
        const o = (e as any)[other] as string;
        if (!seen.has(o)) {
          seen.add(o);
          levels[o] = d;
          next.push(o);
        }
      }
      frontier = next;
    }
    const nodes = await DependencyNode.find({ repositoryId: req.repository!._id, branch, nodeId: { $in: [...seen] } }).lean();
    ok(res, {
      root: nodeId, direction,
      nodes: nodes.map((n) => ({ id: n.nodeId, type: n.type, label: n.label, filePath: n.filePath, startLine: n.startLine, level: levels[n.nodeId], meta: n.meta })),
      edges, unresolved: nodes.filter((n) => n.type === 'unresolved').length,
    });
  }));

router.get('/dependencies/summary', validate({ query: z.object({ repositoryId: z.string(), branch: z.string().optional() }) }),
  requireRepoAccess('viewer', 'query', 'repositoryId'), asyncHandler(async (req, res) => {
    const branch = req.validated!.query.branch ?? req.repository!.defaultBranch;
    const rid = req.repository!._id;
    const [external, unresolved, idx] = await Promise.all([
      DependencyNode.find({ repositoryId: rid, branch, type: 'external' }).lean(),
      DependencyNode.find({ repositoryId: rid, branch, type: 'unresolved' }).lean(),
      RepositoryIndex.findOne({ repositoryId: rid, branch, status: 'completed' }).sort({ createdAt: -1 }).select('graphMetrics cycles').lean(),
    ]);
    const usage = await DependencyEdge.aggregate([
      { $match: { repositoryId: rid, branch, type: 'IMPORTS', target: { $in: external.map((e) => e.nodeId) } } },
      { $group: { _id: '$target', importers: { $sum: 1 } } },
    ]);
    const counts = new Map(usage.map((u) => [u._id, u.importers]));
    ok(res, {
      external: external.map((e) => ({ id: e.nodeId, name: e.label, version: e.meta?.version ?? null, ecosystem: e.meta?.ecosystem ?? null, dev: e.meta?.dev ?? false, importers: counts.get(e.nodeId) ?? 0 }))
        .sort((a, b) => b.importers - a.importers),
      unresolved: unresolved.map((u) => ({ id: u.nodeId, spec: u.label, from: u.meta?.from })),
      cycles: idx?.cycles ?? [], metrics: idx?.graphMetrics ?? {},
    });
  }));

// ---------------------------------------------------------------- impact analysis
router.post('/impact', aiLimiter, validate({ body: z.object({ repositoryId: z.string(), branch: z.string().optional(), target: z.string().min(1).max(1000), change: z.string().max(2000).default(''), maxDepth: z.number().int().min(1).max(8).default(4) }) }),
  requireRepoAccess('viewer', 'body', 'repositoryId'), asyncHandler(async (req, res) => {
    const repo = req.repository!;
    const { target, change, maxDepth } = req.validated!.body;
    const branch = req.validated!.body.branch ?? repo.defaultBranch;
    await requireIndexedBranch(repo._id, branch);
    await assertQuota(req.auth!.userId);
    if (!(await DependencyNode.exists({ repositoryId: repo._id, branch, nodeId: target }))) throw notFound('Entity');
    const [nodes, edges] = await Promise.all([
      DependencyNode.find({ repositoryId: repo._id, branch }).lean(),
      DependencyEdge.find({ repositoryId: repo._id, branch }).lean(),
    ]);
    const result = await aiEngine.post<any>('/v1/graph/impact', {
      repositoryId: String(repo._id), branch, target, change, maxDepth,
      nodes: nodes.map((n) => ({ id: n.nodeId, type: n.type, label: n.label, filePath: n.filePath, startLine: n.startLine, endLine: n.endLine, meta: n.meta })),
      edges: edges.map((e) => ({ source: e.source, target: e.target, type: e.type, resolved: e.resolved, confidence: e.confidence })),
    }, { requestId: String(req.id) });
    const analysis = await AIAnalysis.create({
      repositoryId: repo._id, organizationId: repo.organizationId, userId: req.auth!.userId, branch, type: 'impact',
      title: `Impact of changing ${result.target?.label ?? target}`, input: { target, change, maxDepth }, result, usage: result.usage,
    });
    await recordUsage({ userId: req.auth!.userId, organizationId: repo.organizationId, repositoryId: repo._id, action: 'impact', usage: result.usage });
    ok(res, { id: analysis._id, ...result });
  }));

router.get('/history', validate({ query: pageQuery.extend({ repositoryId: z.string(), type: z.enum(['impact', 'documentation', 'architecture']).optional() }) }),
  requireRepoAccess('viewer', 'query', 'repositoryId'), asyncHandler(async (req, res) => {
    const { page, pageSize, type } = req.validated!.query;
    const filter: Record<string, unknown> = { repositoryId: req.repository!._id };
    if (type) filter.type = type;
    const [items, total] = await Promise.all([
      AIAnalysis.find(filter).select('-result').sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      AIAnalysis.countDocuments(filter),
    ]);
    paginated(res, items, page, pageSize, total);
  }));

router.get('/history/:analysisId', asyncHandler(async (req, res) => {
  if (!isValidObjectId(req.params.analysisId)) throw notFound('Analysis');
  const a = await AIAnalysis.findById(req.params.analysisId).lean();
  if (!a || !(await membershipFor(req.auth!.userId, String(a.organizationId)))) throw notFound('Analysis');
  ok(res, a);
}));

export default router;
