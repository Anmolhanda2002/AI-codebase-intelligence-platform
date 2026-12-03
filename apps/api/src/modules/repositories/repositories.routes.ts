import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env';
import { membershipFor, requireRepoAccess, userOrganizationIds } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { CodeSymbol, DependencyNode, IndexedFile, Repository, RepositoryBranch, RepositoryIndex } from '../../models';
import { GitHubClient } from '../../services/github';
import { storage } from '../../services/storage';
import { audit } from '../../services/usage';
import { branchWorkspace, readWorkspaceFile } from '../../services/workspace';
import { AppError, badRequest, forbidden, notFound } from '../../utils/errors';
import { asyncHandler, escapeRegex, ok, pageQuery, paginated } from '../../utils/http';
import { roleRank } from '@codemind/shared-types';
import { deleteRepository, enqueueIndex } from './repositories.service';

const router = Router();
const branchName = z.string().min(1).max(255).regex(/^[\w./-]+$/, 'Invalid branch name').refine((s) => !s.includes('..'), 'Invalid branch name');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 10 },
  fileFilter: (_req, file, cb) => {
    const okType = /\.zip$/i.test(file.originalname) && ['application/zip', 'application/x-zip-compressed', 'application/octet-stream', 'multipart/x-zip'].includes(file.mimetype);
    if (okType) cb(null, true);
    else cb(new AppError(400, 'INVALID_FILE_TYPE', 'Only .zip archives are accepted'));
  },
});

async function resolveOrg(userId: string, organizationId: string | undefined, minRole: 'developer' | 'viewer' = 'developer') {
  const orgId = organizationId ?? String((await userOrganizationIds(userId))[0] ?? '');
  const m = await membershipFor(userId, orgId);
  if (!m) throw notFound('Organization');
  if (roleRank(m.role) < roleRank(minRole)) throw forbidden(`Requires ${minRole} role or higher`);
  return m;
}

router.get('/', validate({ query: pageQuery.extend({ organizationId: z.string().optional(), q: z.string().max(100).optional(), status: z.string().optional() }) }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, organizationId, q, status } = req.validated!.query;
    const orgIds = await userOrganizationIds(req.auth!.userId);
    const filter: Record<string, unknown> = { deletedAt: null, organizationId: { $in: organizationId ? orgIds.filter((o) => String(o) === organizationId) : orgIds } };
    if (q) filter.fullName = { $regex: escapeRegex(q), $options: 'i' };
    if (status) filter.status = status;
    const [items, total] = await Promise.all([
      Repository.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      Repository.countDocuments(filter),
    ]);
    const latest = await RepositoryIndex.aggregate([
      { $match: { repositoryId: { $in: items.map((i) => i._id) } } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$repositoryId', doc: { $first: '$$ROOT' } } },
    ]);
    const byRepo = new Map(latest.map((l) => [String(l._id), l.doc]));
    paginated(res, items.map((r) => {
      const l = byRepo.get(String(r._id));
      return { ...r, latestIndex: l ? { id: l._id, status: l.status, stage: l.stage, progress: l.progress, branch: l.branch, error: l.error } : null };
    }), page, pageSize, total);
  }));

router.post('/import', validate({ body: z.object({ organizationId: z.string().optional(), fullName: z.string().regex(/^[\w.-]+\/[\w.-]+$/), branch: branchName.optional() }) }),
  asyncHandler(async (req, res) => {
    const { organizationId, fullName, branch } = req.validated!.body;
    const m = await resolveOrg(req.auth!.userId, organizationId);
    const gh = await GitHubClient.forUser(req.auth!.userId);
    const meta = await gh.repo(fullName); // verifies the user's token can access this repository
    const exists = await Repository.findOne({ organizationId: m.organizationId, provider: 'github', fullName: meta.full_name, deletedAt: null });
    if (exists) throw new AppError(409, 'ALREADY_IMPORTED', 'This repository is already connected to the organization');
    const targetBranch = branch ?? meta.default_branch;
    await gh.branch(meta.full_name, targetBranch);
    const repo = await Repository.create({
      organizationId: m.organizationId, name: meta.name, fullName: meta.full_name, provider: 'github', githubRepoId: meta.id, owner: meta.owner.login,
      private: meta.private, description: meta.description?.slice(0, 1000), defaultBranch: meta.default_branch, language: meta.language,
      htmlUrl: meta.html_url, connectedBy: req.auth!.userId,
    });
    const idx = await enqueueIndex(repo, targetBranch, req.auth!.userId, 'import');
    await audit(req, 'repository.imported', { organizationId: m.organizationId, resourceType: 'repository', resourceId: repo._id, metadata: { fullName: meta.full_name, private: meta.private } });
    ok(res, { repository: repo, indexId: idx._id }, 201);
  }));

router.post('/upload', upload.single('file'), asyncHandler(async (req, res) => {
  const body = z.object({ organizationId: z.string().optional(), name: z.string().trim().min(1).max(100).regex(/^[\w .-]+$/).optional() }).safeParse(req.body);
  if (!body.success) throw badRequest('Invalid upload fields');
  if (!req.file) throw badRequest('A .zip file is required (field "file")');
  if (req.file.buffer.subarray(0, 4).toString('hex') !== '504b0304') throw new AppError(400, 'INVALID_FILE_TYPE', 'The file is not a ZIP archive');
  const m = await resolveOrg(req.auth!.userId, body.data.organizationId);
  const name = body.data.name ?? (req.file.originalname.replace(/\.zip$/i, '').replace(/[^\w .-]/g, '').slice(0, 100) || 'uploaded-project');
  const fullName = `upload/${name}-${crypto.randomBytes(3).toString('hex')}`;
  const key = `archives/${String(m.organizationId)}/${crypto.randomUUID()}.zip`;
  await storage.put(key, req.file.buffer, 'application/zip');
  const repo = await Repository.create({
    organizationId: m.organizationId, name, fullName, provider: 'upload', private: true, defaultBranch: 'main', connectedBy: req.auth!.userId, archiveKey: key,
  });
  const idx = await enqueueIndex(repo, 'main', req.auth!.userId, 'upload');
  await audit(req, 'repository.uploaded', { organizationId: m.organizationId, resourceType: 'repository', resourceId: repo._id, metadata: { bytes: req.file.size } });
  ok(res, { repository: repo, indexId: idx._id }, 201);
}));

router.get('/:id', requireRepoAccess('viewer'), asyncHandler(async (req, res) => {
  const repo = req.repository!;
  const branches = await RepositoryBranch.find({ repositoryId: repo._id }).sort({ isDefault: -1, name: 1 }).lean();
  const latest = await RepositoryIndex.findOne({ repositoryId: repo._id }).sort({ createdAt: -1 }).lean();
  ok(res, { repository: repo, branches, latestIndex: latest, role: req.membership!.role });
}));

router.delete('/:id', requireRepoAccess('admin'), asyncHandler(async (req, res) => {
  await deleteRepository(req.repository!);
  await audit(req, 'repository.deleted', { resourceType: 'repository', resourceId: req.repository!._id, metadata: { fullName: req.repository!.fullName } });
  ok(res, { deleted: true });
}));

router.post('/:id/index', requireRepoAccess('developer'), validate({ body: z.object({ branch: branchName.optional(), force: z.boolean().default(false) }) }),
  asyncHandler(async (req, res) => {
    const repo = req.repository!;
    const branch = req.validated!.body.branch ?? repo.defaultBranch;
    if (repo.provider === 'upload' && branch !== 'main') throw badRequest('Uploaded projects only have a single "main" snapshot');
    const idx = await enqueueIndex(repo, branch, req.auth!.userId, 'manual', req.validated!.body.force);
    await audit(req, 'repository.index_requested', { resourceType: 'repository', resourceId: repo._id, metadata: { branch } });
    ok(res, { indexId: idx._id, status: idx.status }, 202);
  }));

router.get('/:id/index-status', requireRepoAccess('viewer'), asyncHandler(async (req, res) => {
  const filter: Record<string, unknown> = { repositoryId: req.repository!._id };
  if (typeof req.query.branch === 'string') filter.branch = req.query.branch;
  const idx = await RepositoryIndex.findOne(filter).sort({ createdAt: -1 }).lean();
  ok(res, idx);
}));

router.get('/:id/indexes', requireRepoAccess('viewer'), validate({ query: pageQuery }), asyncHandler(async (req, res) => {
  const { page, pageSize } = req.validated!.query;
  const filter = { repositoryId: req.repository!._id };
  const [items, total] = await Promise.all([
    RepositoryIndex.find(filter).select('-logs -history').sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
    RepositoryIndex.countDocuments(filter),
  ]);
  paginated(res, items, page, pageSize, total);
}));

router.post('/:id/indexes/:indexId/cancel', requireRepoAccess('developer'), asyncHandler(async (req, res) => {
  const idx = await RepositoryIndex.findOneAndUpdate(
    { _id: req.params.indexId, repositoryId: req.repository!._id, status: { $in: ['queued', 'running'] } }, { cancelRequested: true }, { new: true });
  if (!idx) throw notFound('Active indexing job');
  ok(res, { cancelRequested: true });
}));

router.get('/:id/branches', requireRepoAccess('viewer'), asyncHandler(async (req, res) => {
  const repo = req.repository!;
  const tracked = await RepositoryBranch.find({ repositoryId: repo._id }).lean();
  let remote: { name: string; sha: string }[] = [];
  if (repo.provider === 'github' && req.query.remote === 'true') {
    const gh = await GitHubClient.forUser(req.auth!.userId);
    remote = (await gh.branches(repo.fullName)).map((b) => ({ name: b.name, sha: b.commit.sha }));
  }
  ok(res, { tracked, remote });
}));

router.get('/:id/files', requireRepoAccess('viewer'), asyncHandler(async (req, res) => {
  const branch = typeof req.query.branch === 'string' ? req.query.branch : req.repository!.defaultBranch;
  const files = await IndexedFile.find({ repositoryId: req.repository!._id, branch }).select('path language size lines purpose isTest parseErrors chunkCount').sort({ path: 1 }).lean();
  ok(res, files);
}));

router.get('/:id/files/content', requireRepoAccess('viewer'), validate({ query: z.object({ branch: branchName.optional(), path: z.string().min(1).max(1000) }) }),
  asyncHandler(async (req, res) => {
    const branch = req.validated!.query.branch ?? req.repository!.defaultBranch;
    const rel = req.validated!.query.path;
    const known = await IndexedFile.findOne({ repositoryId: req.repository!._id, branch, path: rel }).select('+analysis').lean();
    if (!known) throw notFound('File');
    const content = await readWorkspaceFile(branchWorkspace(String(req.repository!._id), branch), rel);
    ok(res, { path: rel, language: known.language, content, symbols: (known.analysis as { symbols?: unknown[] })?.symbols ?? [] });
  }));

router.get('/:id/symbols', requireRepoAccess('viewer'), validate({ query: z.object({ branch: branchName.optional(), q: z.string().max(100).default(''), limit: z.coerce.number().int().min(1).max(100).default(30) }) }),
  asyncHandler(async (req, res) => {
    const { q, limit } = req.validated!.query;
    const branch = req.validated!.query.branch ?? req.repository!.defaultBranch;
    const rx = { $regex: escapeRegex(q), $options: 'i' };
    const [symbols, entities] = await Promise.all([
      CodeSymbol.find({ repositoryId: req.repository!._id, branch, ...(q ? { name: rx } : {}) }).limit(limit).lean(),
      DependencyNode.find({ repositoryId: req.repository!._id, branch, type: { $in: ['api', 'model', 'file'] }, ...(q ? { label: rx } : {}) }).limit(limit).lean(),
    ]);
    ok(res, [
      ...entities.map((n) => ({ nodeId: n.nodeId, type: n.type, label: n.type === 'file' ? n.filePath : n.label, filePath: n.filePath, line: n.startLine })),
      ...symbols.map((s) => ({ nodeId: s.nodeId, type: s.kind, label: s.parent ? `${s.parent}.${s.name}` : s.name, filePath: s.filePath, line: s.startLine })),
    ].slice(0, limit * 2));
  }));

router.get('/:id/history', requireRepoAccess('viewer'), asyncHandler(async (req, res) => {
  const branch = typeof req.query.branch === 'string' ? req.query.branch : req.repository!.defaultBranch;
  const idx = await RepositoryIndex.findOne({ repositoryId: req.repository!._id, branch, status: 'completed', history: { $ne: null } }).sort({ createdAt: -1 }).lean();
  ok(res, idx?.history ?? null);
}));

export default router;
