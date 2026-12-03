import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { roleRank, type Role } from '@codemind/shared-types';
import { aiLimiter } from '../../middleware/rateLimit';
import { membershipFor, requireRepoAccess } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { CodePatch, Finding, Repository, RepositoryBranch } from '../../models';
import { aiEngine } from '../../services/aiEngine';
import { relatedFiles } from '../../services/context';
import { GitHubClient } from '../../services/github';
import { assertQuota, audit, recordUsage } from '../../services/usage';
import { branchWorkspace, copyDir, patchWorkspace, readWorkspaceFile } from '../../services/workspace';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../utils/errors';
import { asyncHandler, ok, pageQuery, paginated } from '../../utils/http';

const router = Router();

async function loadPatch(req: any, id: string, minRole: Role = 'viewer', withWorkspace = false) {
  if (!isValidObjectId(id)) throw notFound('Patch');
  const q = CodePatch.findById(id);
  if (withWorkspace) q.select('+workspacePath');
  const p = await q;
  const m = p && (await membershipFor(req.auth.userId, String(p.organizationId)));
  if (!p || !m) throw notFound('Patch');
  if (roleRank(m.role) < roleRank(minRole)) throw forbidden(`Requires ${minRole} role or higher`);
  req.membership = m;
  return p;
}

function writeHistory(p: any, action: string, userId: string, note?: string) {
  p.history.push({ action, by: userId, at: new Date(), note });
}

router.post('/generate', aiLimiter, validate({ body: z.object({ findingId: z.string(), instructions: z.string().max(4000).default('') }) }), asyncHandler(async (req, res) => {
  const { findingId, instructions } = req.validated!.body;
  if (!isValidObjectId(findingId)) throw notFound('Finding');
  const finding = await Finding.findById(findingId).lean();
  const m = finding && (await membershipFor(req.auth!.userId, String(finding.organizationId)));
  if (!finding || !m) throw notFound('Finding');
  if (roleRank(m.role) < roleRank('developer')) throw forbidden('Requires developer role or higher');
  const branch = await RepositoryBranch.findOne({ repositoryId: finding.repositoryId, name: finding.branch }).lean();
  if (!branch?.lastIndexedSha) throw badRequest('The finding\'s branch is not indexed');
  await assertQuota(req.auth!.userId);
  const root = branchWorkspace(String(finding.repositoryId), finding.branch);
  const content = await readWorkspaceFile(root, finding.filePath);
  const result = await aiEngine.post<any>('/v1/patches/generate', {
    finding, files: { [finding.filePath]: content }, related: await relatedFiles(finding.repositoryId, finding.branch, root, finding.filePath), instructions,
  }, { requestId: String(req.id) });
  const patch = await CodePatch.create({
    repositoryId: finding.repositoryId, organizationId: finding.organizationId, userId: req.auth!.userId, branch: finding.branch,
    commitSha: branch.lastIndexedSha, findingId: finding._id, summary: result.summary, explanation: result.explanation, risk: result.risk,
    diff: result.diff, files: result.filesChanged.map((p: string) => ({ path: p, before: result.before[p] ?? '', after: result.after[p] })),
    testCode: result.testCode, testFilePath: result.testFilePath, staticChecks: result.staticChecks, usage: result.usage,
    history: [{ action: 'proposed', by: req.auth!.userId, at: new Date() }],
  });
  await recordUsage({ userId: req.auth!.userId, organizationId: finding.organizationId, repositoryId: finding.repositoryId, action: 'patch.generate', usage: result.usage });
  await audit(req, 'patch.proposed', { organizationId: finding.organizationId, resourceType: 'code_patch', resourceId: patch._id, metadata: { findingId } });
  ok(res, patch, 201);
}));

router.get('/', validate({ query: pageQuery.extend({ repositoryId: z.string(), status: z.string().optional() }) }), requireRepoAccess('viewer', 'query', 'repositoryId'),
  asyncHandler(async (req, res) => {
    const { page, pageSize, status } = req.validated!.query;
    const filter: Record<string, unknown> = { repositoryId: req.repository!._id };
    if (status) filter.status = status;
    const [items, total] = await Promise.all([
      CodePatch.find(filter).select('-files').sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      CodePatch.countDocuments(filter),
    ]);
    paginated(res, items, page, pageSize, total);
  }));

router.get('/:id', asyncHandler(async (req, res) => ok(res, await loadPatch(req, req.params.id))));

router.post('/:id/approve', asyncHandler(async (req, res) => {
  const p = await loadPatch(req, req.params.id, 'developer');
  if (p.status !== 'proposed') throw conflict(`Patch is ${p.status}`);
  if (p.staticChecks.some((c: any) => !c.ok)) throw badRequest('Patch failed static checks (syntax errors); it cannot be approved');
  p.status = 'approved';
  p.approvedBy = req.auth!.userId as never;
  p.approvedAt = new Date();
  writeHistory(p, 'approved', req.auth!.userId);
  await p.save();
  await audit(req, 'patch.approved', { resourceType: 'code_patch', resourceId: p._id });
  ok(res, p);
}));

router.post('/:id/reject', validate({ body: z.object({ reason: z.string().max(1000).optional() }) }), asyncHandler(async (req, res) => {
  const p = await loadPatch(req, req.params.id, 'developer');
  if (!['proposed', 'approved'].includes(p.status)) throw conflict(`Patch is ${p.status}`);
  p.status = 'rejected';
  writeHistory(p, 'rejected', req.auth!.userId, req.validated!.body.reason);
  await p.save();
  await audit(req, 'patch.rejected', { resourceType: 'code_patch', resourceId: p._id });
  ok(res, p);
}));

/**
 * Applies an approved patch to an ISOLATED copy of the indexed snapshot (never the connected repository),
 * verifies the snapshot still matches the patch's "before" content, then runs static checks.
 */
router.post('/:id/apply', asyncHandler(async (req, res) => {
  const p = await loadPatch(req, req.params.id, 'developer', true);
  if (p.status !== 'approved') throw conflict('Only approved patches can be applied');
  const root = branchWorkspace(String(p.repositoryId), p.branch);
  for (const f of p.files) {
    const current = await readWorkspaceFile(root, f.path!).catch(() => '');
    if (current !== f.before) throw new AppError(409, 'PATCH_STALE', `${f.path} changed since the patch was generated; regenerate the patch`);
  }
  const ws = patchWorkspace(String(p._id));
  await copyDir(root, ws);
  for (const f of p.files) {
    const abs = path.resolve(ws, f.path!);
    if (!abs.startsWith(ws + path.sep)) throw badRequest('Invalid patch path');
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, f.after!);
  }
  const checks = await aiEngine.post<{ results: any[] }>('/v1/syntax-check', { files: Object.fromEntries(p.files.map((f) => [f.path, f.after])) });
  p.staticChecks = checks.results;
  p.status = checks.results.every((c) => c.ok) ? 'applied' : 'failed';
  p.appliedAt = new Date();
  p.workspacePath = ws;
  p.testRun = { status: 'not_run', reason: 'Test execution requires the Docker sandbox (SANDBOX_DRIVER=docker); static checks were run.' };
  writeHistory(p, p.status === 'applied' ? 'applied' : 'apply_failed_static_checks', req.auth!.userId);
  await p.save();
  await audit(req, 'patch.applied_to_workspace', { resourceType: 'code_patch', resourceId: p._id });
  ok(res, p);
}));

router.post('/:id/rollback', asyncHandler(async (req, res) => {
  const p = await loadPatch(req, req.params.id, 'developer', true);
  if (!['applied', 'failed'].includes(p.status) || !p.workspacePath) throw conflict('Only applied patches can be rolled back');
  for (const f of p.files) {
    const abs = path.resolve(p.workspacePath, f.path!);
    if (f.before) await fs.writeFile(abs, f.before);
    else await fs.rm(abs, { force: true });
  }
  p.status = 'rolled_back';
  p.rolledBackAt = new Date();
  writeHistory(p, 'rolled_back', req.auth!.userId);
  await p.save();
  await audit(req, 'patch.rolled_back', { resourceType: 'code_patch', resourceId: p._id });
  ok(res, p);
}));

router.get('/:id/export', asyncHandler(async (req, res) => {
  const p = await loadPatch(req, req.params.id);
  res.setHeader('content-type', 'text/x-diff; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="codemind-patch-${p._id}.patch"`);
  const header = `From: CodeMind AI\nSubject: [PATCH] ${p.summary ?? 'CodeMind AI patch'}\n\n${(p.explanation ?? '').slice(0, 2000)}\n---\n`;
  res.send(header + p.diff);
}));

/** Opens a DRAFT pull request. Requires admin role and explicit confirmation; never merges. */
router.post('/:id/pull-request', validate({ body: z.object({ confirm: z.literal(true), title: z.string().min(3).max(200).optional(), body: z.string().max(10_000).optional() }) }),
  asyncHandler(async (req, res) => {
    const p = await loadPatch(req, req.params.id, 'admin');
    if (!['approved', 'applied'].includes(p.status)) throw conflict('Only approved or applied patches can be proposed as pull requests');
    if (p.pullRequest?.url) throw conflict(`A pull request already exists: ${p.pullRequest.url}`);
    const repo = await Repository.findById(p.repositoryId).lean();
    if (repo?.provider !== 'github') throw badRequest('Pull requests are only available for GitHub repositories');
    const gh = await GitHubClient.forUser(req.auth!.userId);
    const baseSha = p.commitSha!;
    const baseCommit = await gh.getCommit(repo.fullName, baseSha);
    const tree = [];
    for (const f of p.files) {
      const blob = await gh.createBlob(repo.fullName, f.after!);
      tree.push({ path: f.path!, mode: '100644' as const, type: 'blob' as const, sha: blob.sha });
    }
    const newTree = await gh.createTree(repo.fullName, baseCommit.tree.sha, tree);
    const title = req.validated!.body.title ?? `CodeMind AI: ${p.summary ?? 'proposed fix'}`;
    const commit = await gh.createCommit(repo.fullName, title, newTree.sha, baseSha);
    const branchName = `codemind/patch-${String(p._id).slice(-8)}`;
    await gh.createRef(repo.fullName, branchName, commit.sha);
    const body = req.validated!.body.body ?? `${p.explanation ?? ''}\n\n---\nGenerated by CodeMind AI and approved by a team member. Review carefully before merging.`;
    const pr = await gh.createPull(repo.fullName, title, branchName, p.branch, body);
    p.pullRequest = { number: pr.number, url: pr.html_url, branch: branchName, createdAt: new Date() };
    writeHistory(p, 'pull_request_opened', req.auth!.userId, pr.html_url);
    await p.save();
    await audit(req, 'patch.pull_request_opened', { resourceType: 'code_patch', resourceId: p._id, metadata: { url: pr.html_url } });
    ok(res, p.pullRequest, 201);
  }));

export default router;
