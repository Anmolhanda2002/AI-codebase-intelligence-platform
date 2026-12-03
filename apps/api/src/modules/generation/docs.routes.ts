import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { aiLimiter } from '../../middleware/rateLimit';
import { membershipFor, requireRepoAccess } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { AIAnalysis, DependencyNode, IndexedFile, RepositoryBranch } from '../../models';
import { aiEngine } from '../../services/aiEngine';
import { assertQuota, recordUsage } from '../../services/usage';
import { branchWorkspace, loadWorkspaceFiles } from '../../services/workspace';
import { badRequest, notFound } from '../../utils/errors';
import { asyncHandler, ok, pageQuery, paginated } from '../../utils/http';

const router = Router();
const DOC_TYPES = ['readme', 'architecture', 'api', 'database', 'modules', 'onboarding', 'environment', 'deployment'] as const;

router.post('/generate', aiLimiter, validate({ body: z.object({ repositoryId: z.string(), branch: z.string().max(255).optional(), docType: z.enum(DOC_TYPES) }) }),
  requireRepoAccess('developer', 'body', 'repositoryId'), asyncHandler(async (req, res) => {
    const repo = req.repository!;
    const { docType } = req.validated!.body;
    const branch = req.validated!.body.branch ?? repo.defaultBranch;
    if (!(await RepositoryBranch.exists({ repositoryId: repo._id, name: branch, lastIndexedSha: { $exists: true } }))) throw badRequest(`Branch "${branch}" has not been indexed yet`);
    await assertQuota(req.auth!.userId);
    const [files, nodes] = await Promise.all([
      IndexedFile.find({ repositoryId: repo._id, branch }).select('+analysis').lean(),
      DependencyNode.find({ repositoryId: repo._id, branch, type: { $in: ['api', 'model'] } }).lean(),
    ]);
    // Only files relevant to environment documentation are sent in full; generated docs never include values.
    const envFiles = await loadWorkspaceFiles(branchWorkspace(String(repo._id), branch), 8 * 1024 * 1024,
      (p) => /\.(t|j)sx?$|\.py$|\.env\.(example|sample|template)$|docker-compose|Dockerfile/i.test(p));
    const relevant = Object.fromEntries(envFiles.filter((f) => /process\.env|os\.environ|getenv|\.env\.|docker/i.test(f.path + f.content)).map((f) => [f.path, f.content]));
    const manifestFiles = envFiles.filter((f) => /(^|\/)package\.json$|requirements[\w-]*\.txt$|pyproject\.toml$/.test(f.path));
    const parsed = manifestFiles.length
      ? await aiEngine.post<{ dependencies: unknown[] }>('/v1/parse', { repositoryId: String(repo._id), branch, files: manifestFiles })
      : { dependencies: [] as unknown[] };
    const result = await aiEngine.post<{ title: string; markdown: string; usage: any; llmUsed: boolean }>('/v1/docs/generate', {
      repositoryId: String(repo._id), branch, docType, repositoryName: repo.fullName,
      analyses: files.map((f) => f.analysis).filter(Boolean),
      endpoints: nodes.filter((n) => n.type === 'api').map((n) => ({ ...n.meta, id: n.nodeId, filePath: n.filePath, line: n.startLine })),
      models: nodes.filter((n) => n.type === 'model').map((n) => ({ ...n.meta, name: n.label, filePath: n.filePath, line: n.startLine })),
      dependencies: parsed.dependencies, files: relevant,
    }, { requestId: String(req.id) });
    const doc = await AIAnalysis.create({
      repositoryId: repo._id, organizationId: repo.organizationId, userId: req.auth!.userId, branch, type: 'documentation',
      title: result.title, input: { docType }, result, usage: result.usage,
    });
    if (result.llmUsed) await recordUsage({ userId: req.auth!.userId, organizationId: repo.organizationId, repositoryId: repo._id, action: 'docs.generate', usage: result.usage });
    ok(res, { id: doc._id, ...result }, 201);
  }));

router.get('/', validate({ query: pageQuery.extend({ repositoryId: z.string() }) }), requireRepoAccess('viewer', 'query', 'repositoryId'), asyncHandler(async (req, res) => {
  const { page, pageSize } = req.validated!.query;
  const filter = { repositoryId: req.repository!._id, type: 'documentation' };
  const [items, total] = await Promise.all([
    AIAnalysis.find(filter).select('title input branch createdAt userId').sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
    AIAnalysis.countDocuments(filter),
  ]);
  paginated(res, items, page, pageSize, total);
}));

async function loadDoc(userId: string, id: string) {
  if (!isValidObjectId(id)) throw notFound('Document');
  const d = await AIAnalysis.findOne({ _id: id, type: 'documentation' }).lean();
  if (!d || !(await membershipFor(userId, String(d.organizationId)))) throw notFound('Document');
  return d;
}

router.get('/:id', asyncHandler(async (req, res) => ok(res, await loadDoc(req.auth!.userId, req.params.id))));

router.get('/:id/export', asyncHandler(async (req, res) => {
  const d = await loadDoc(req.auth!.userId, req.params.id);
  res.setHeader('content-type', 'text/markdown; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="${String((d.input as any).docType ?? 'doc').toUpperCase()}.md"`);
  res.send((d.result as any).markdown);
}));

export default router;
