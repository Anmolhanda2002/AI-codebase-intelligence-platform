import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { roleRank } from '@codemind/shared-types';
import { aiLimiter } from '../../middleware/rateLimit';
import { membershipFor, requireRepoAccess } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { CodePatch, IndexedFile, RepositoryBranch, TestGeneration } from '../../models';
import { aiEngine } from '../../services/aiEngine';
import { existingTests, manifests, relatedFiles } from '../../services/context';
import { runInSandbox } from '../../services/sandbox';
import { assertQuota, audit, recordUsage } from '../../services/usage';
import { branchWorkspace, copyDir, patchWorkspace, readWorkspaceFile } from '../../services/workspace';
import { badRequest, forbidden, notFound } from '../../utils/errors';
import { asyncHandler, ok, pageQuery, paginated } from '../../utils/http';
import fs from 'node:fs/promises';
import path from 'node:path';

const router = Router();

async function loadOwned(req: any, id: string, minRole: 'viewer' | 'developer' = 'viewer') {
  if (!isValidObjectId(id)) throw notFound('Test generation');
  const t = await TestGeneration.findById(id);
  const m = t && (await membershipFor(req.auth.userId, String(t.organizationId)));
  if (!t || !m) throw notFound('Test generation');
  if (roleRank(m.role) < roleRank(minRole)) throw forbidden(`Requires ${minRole} role or higher`);
  return t;
}

router.post('/generate', aiLimiter, validate({ body: z.object({
  repositoryId: z.string(), branch: z.string().max(255).optional(), filePath: z.string().min(1).max(1000), symbol: z.string().max(200).optional(),
  kinds: z.array(z.enum(['unit', 'integration', 'api', 'edge', 'regression'])).min(1).default(['unit', 'edge']),
}) }), requireRepoAccess('developer', 'body', 'repositoryId'), asyncHandler(async (req, res) => {
  const repo = req.repository!;
  const { filePath, symbol, kinds } = req.validated!.body;
  const branch = req.validated!.body.branch ?? repo.defaultBranch;
  const b = await RepositoryBranch.findOne({ repositoryId: repo._id, name: branch }).lean();
  if (!b?.lastIndexedSha) throw badRequest(`Branch "${branch}" has not been indexed yet`);
  if (!(await IndexedFile.exists({ repositoryId: repo._id, branch, path: filePath }))) throw notFound('File');
  await assertQuota(req.auth!.userId);
  const root = branchWorkspace(String(repo._id), branch);
  const content = await readWorkspaceFile(root, filePath);
  const result = await aiEngine.post<any>('/v1/tests/generate', {
    filePath, content, symbol, kinds,
    related: await relatedFiles(repo._id, branch, root, filePath),
    existingTests: await existingTests(repo._id, branch, root, filePath),
    manifests: await manifests(root, filePath),
  }, { requestId: String(req.id) });
  const gen = await TestGeneration.create({
    repositoryId: repo._id, organizationId: repo.organizationId, userId: req.auth!.userId, branch, commitSha: b.lastIndexedSha, filePath, symbol, kinds,
    framework: result.framework, testFilePath: result.testFilePath, code: result.code, originalCode: result.code, tests: result.tests,
    coverageGaps: result.coverageGaps, usage: result.usage,
  });
  await recordUsage({ userId: req.auth!.userId, organizationId: repo.organizationId, repositoryId: repo._id, action: 'tests.generate', usage: result.usage });
  await audit(req, 'tests.generated', { resourceType: 'test_generation', resourceId: gen._id, metadata: { filePath } });
  ok(res, gen, 201);
}));

router.get('/', validate({ query: pageQuery.extend({ repositoryId: z.string() }) }), requireRepoAccess('viewer', 'query', 'repositoryId'), asyncHandler(async (req, res) => {
  const { page, pageSize } = req.validated!.query;
  const filter = { repositoryId: req.repository!._id };
  const [items, total] = await Promise.all([
    TestGeneration.find(filter).select('-code -originalCode').sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
    TestGeneration.countDocuments(filter),
  ]);
  paginated(res, items, page, pageSize, total);
}));

router.get('/coverage-gaps', validate({ query: z.object({ repositoryId: z.string(), branch: z.string().optional() }) }), requireRepoAccess('viewer', 'query', 'repositoryId'),
  asyncHandler(async (req, res) => {
    const branch = req.validated!.query.branch ?? req.repository!.defaultBranch;
    const files = await IndexedFile.find({ repositoryId: req.repository!._id, branch }).select('+analysis').lean();
    const root = branchWorkspace(String(req.repository!._id), branch);
    const testContents: Record<string, string> = {};
    for (const f of files.filter((x) => x.isTest)) testContents[f.path] = await readWorkspaceFile(root, f.path).catch(() => '');
    const r = await aiEngine.post<{ gaps: unknown[] }>('/v1/tests/coverage-gaps', { analyses: files.map((f) => f.analysis).filter(Boolean), testContents });
    ok(res, { gaps: r.gaps, testFiles: Object.keys(testContents).length, note: 'Static estimate: exported symbols never referenced by name in any test file. Not measured coverage.' });
  }));

router.get('/:id', asyncHandler(async (req, res) => ok(res, await loadOwned(req, req.params.id))));

router.patch('/:id', validate({ body: z.object({ code: z.string().min(1).max(500_000) }) }), asyncHandler(async (req, res) => {
  const t = await loadOwned(req, req.params.id, 'developer');
  if (t.status === 'applied') throw badRequest('Applied tests cannot be edited; generate a new version');
  t.code = req.validated!.body.code;
  t.status = 'draft';
  await t.save();
  ok(res, t);
}));

router.post('/:id/approve', asyncHandler(async (req, res) => {
  const t = await loadOwned(req, req.params.id, 'developer');
  t.status = 'approved';
  await t.save();
  await audit(req, 'tests.approved', { organizationId: t.organizationId, resourceType: 'test_generation', resourceId: t._id });
  ok(res, t);
}));

router.get('/:id/download', asyncHandler(async (req, res) => {
  const t = await loadOwned(req, req.params.id);
  res.setHeader('content-type', 'text/plain; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="${path.basename(t.testFilePath ?? 'generated.test.ts')}"`);
  res.send(t.code);
}));

/** Writes the approved test into a separate patch workspace (never the original repository) as a 'test' patch. */
router.post('/:id/apply', asyncHandler(async (req, res) => {
  const t = await loadOwned(req, req.params.id, 'developer');
  if (t.status !== 'approved') throw badRequest('Approve the generated tests before applying them');
  const rel = t.testFilePath!;
  if (!/^[\w./-]+$/.test(rel) || rel.includes('..')) throw badRequest('Invalid test file path');
  const root = branchWorkspace(String(t.repositoryId), t.branch!);
  const before = await readWorkspaceFile(root, rel).catch(() => '');
  const header = before ? `--- a/${rel}\n+++ b/${rel}\n` : `--- /dev/null\n+++ b/${rel}\n`;
  const lines = t.code!.split('\n');
  const diff = before ? `${header}@@ -1,${before.split('\n').length} +1,${lines.length} @@\n${before.split('\n').map((l) => `-${l}`).join('\n')}\n${lines.map((l) => `+${l}`).join('\n')}\n`
    : `${header}@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;
  const patch = await CodePatch.create({
    repositoryId: t.repositoryId, organizationId: t.organizationId, userId: req.auth!.userId, branch: t.branch, commitSha: t.commitSha, type: 'test',
    testGenerationId: t._id, summary: `Add generated tests for ${t.filePath}`, diff, files: [{ path: rel, before, after: t.code }], status: 'approved',
    approvedBy: req.auth!.userId, approvedAt: new Date(), history: [{ action: 'created_from_tests', by: req.auth!.userId, at: new Date() }],
  });
  const ws = patchWorkspace(String(patch._id));
  await copyDir(root, ws);
  await fs.mkdir(path.dirname(path.join(ws, rel)), { recursive: true });
  await fs.writeFile(path.join(ws, rel), t.code!);
  patch.status = 'applied';
  patch.appliedAt = new Date();
  patch.workspacePath = ws;
  patch.history.push({ action: 'applied', by: req.auth!.userId as never, at: new Date() });
  await patch.save();
  t.status = 'applied';
  await t.save();
  await audit(req, 'tests.applied_to_workspace', { organizationId: t.organizationId, resourceType: 'code_patch', resourceId: patch._id });
  ok(res, { patchId: patch._id, testFilePath: rel });
}));

router.post('/:id/run', aiLimiter, asyncHandler(async (req, res) => {
  const t = await loadOwned(req, req.params.id, 'developer');
  const patch = await CodePatch.findOne({ testGenerationId: t._id, status: 'applied' }).select('+workspacePath');
  if (!patch?.workspacePath) throw badRequest('Apply the tests to a patch workspace before running them');
  const started = new Date();
  const result = await runInSandbox(patch.workspacePath, t.framework ?? 'jest', t.testFilePath!);
  t.runs.push({ ...result, startedAt: started, finishedAt: new Date() });
  await t.save();
  ok(res, result);
}));

export default router;
