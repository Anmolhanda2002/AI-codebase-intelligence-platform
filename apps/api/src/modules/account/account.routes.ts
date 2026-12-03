import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { roleRank, ROLES } from '@codemind/shared-types';
import { requireOrgRole } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { GitHubInstallation, Organization, Session, UsageLog, User, oid } from '../../models';
import { GitHubClient } from '../../services/github';
import { audit } from '../../services/usage';
import { randomToken } from '../../utils/crypto';
import { AppError, badRequest, forbidden, notFound } from '../../utils/errors';
import { asyncHandler, ok } from '../../utils/http';
import { passwordSchema } from '../auth/auth.routes';
import { hashPassword } from '../auth/auth.service';

const router = Router();

// ---------------------------------------------------------------- profile & sessions
router.patch('/users/me', validate({ body: z.object({ name: z.string().trim().min(1).max(120).optional(), avatarUrl: z.string().url().max(500).optional() }) }),
  asyncHandler(async (req, res) => {
    const user = await User.findByIdAndUpdate(req.auth!.userId, req.validated!.body, { new: true });
    ok(res, { user });
  }));

router.post('/users/me/password', validate({ body: z.object({ currentPassword: z.string().optional(), newPassword: passwordSchema }) }),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.auth!.userId).select('+passwordHash');
    if (!user) throw notFound('User');
    if (user.passwordHash && !(await bcrypt.compare(req.validated!.body.currentPassword ?? '', user.passwordHash))) {
      throw new AppError(400, 'INVALID_PASSWORD', 'Current password is incorrect');
    }
    user.passwordHash = await hashPassword(req.validated!.body.newPassword);
    await user.save();
    await Session.updateMany({ userId: user._id, revokedAt: null, _id: { $ne: req.auth!.sessionId } }, { revokedAt: new Date() });
    await audit(req, 'user.password_changed');
    ok(res, { changed: true });
  }));

router.get('/users/me/sessions', asyncHandler(async (req, res) => {
  const sessions = await Session.find({ userId: req.auth!.userId, revokedAt: null, expiresAt: { $gt: new Date() } })
    .select('userAgent ip createdAt lastUsedAt expiresAt').sort({ createdAt: -1 }).lean();
  ok(res, sessions.map((s) => ({ ...s, current: String(s._id) === req.auth!.sessionId })));
}));

router.delete('/users/me/sessions/:sessionId', asyncHandler(async (req, res) => {
  const r = await Session.updateOne({ _id: req.params.sessionId, userId: req.auth!.userId }, { revokedAt: new Date() });
  if (!r.matchedCount) throw notFound('Session');
  ok(res, { revoked: true });
}));

router.get('/users/me/usage', asyncHandler(async (req, res) => {
  const since = new Date(Date.now() - 30 * 24 * 3600_000);
  const daily = await UsageLog.aggregate([
    { $match: { userId: oid(req.auth!.userId), createdAt: { $gte: since } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, requests: { $sum: 1 },
      inputTokens: { $sum: '$inputTokens' }, outputTokens: { $sum: '$outputTokens' }, cost: { $sum: '$estimatedCostUsd' } } },
    { $sort: { _id: 1 } },
  ]);
  const last24h = await UsageLog.countDocuments({ userId: oid(req.auth!.userId), createdAt: { $gte: new Date(Date.now() - 24 * 3600_000) } });
  ok(res, { daily, last24h, quota: Number(process.env.DAILY_AI_REQUEST_QUOTA ?? 500) });
}));

// ---------------------------------------------------------------- organizations & members
router.get('/organizations', asyncHandler(async (req, res) => {
  const orgs = await Organization.find({ deletedAt: null, 'members.userId': oid(req.auth!.userId) }).lean();
  ok(res, orgs.map((o) => ({ id: o._id, name: o.name, slug: o.slug, personal: o.personal, memberCount: o.members.length,
    role: o.members.find((m) => String(m.userId) === req.auth!.userId)?.role })));
}));

router.post('/organizations', validate({ body: z.object({ name: z.string().trim().min(2).max(120) }) }), asyncHandler(async (req, res) => {
  const slug = `${req.validated!.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  const org = await Organization.create({ name: req.validated!.body.name, slug, members: [{ userId: req.auth!.userId, role: 'owner' }] });
  await audit(req, 'organization.created', { organizationId: org._id, resourceType: 'organization', resourceId: org._id });
  ok(res, { id: org._id, name: org.name, slug: org.slug, role: 'owner' }, 201);
}));

router.get('/organizations/:orgId/members', requireOrgRole('viewer'), asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.params.orgId).populate<{ members: { userId: { _id: string; name: string; email: string; avatarUrl?: string }; role: string; joinedAt: Date }[] }>('members.userId', 'name email avatarUrl').lean();
  ok(res, org!.members.map((m) => ({ user: m.userId, role: m.role, joinedAt: m.joinedAt })));
}));

router.post('/organizations/:orgId/members', requireOrgRole('admin'),
  validate({ body: z.object({ email: z.string().email(), role: z.enum(ROLES) }) }), asyncHandler(async (req, res) => {
    const { email, role } = req.validated!.body;
    if (role === 'owner' && req.membership!.role !== 'owner') throw forbidden('Only owners can add owners');
    const user = await User.findOne({ email: email.toLowerCase(), deletedAt: null });
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'No CodeMind account exists for that email. Ask them to sign up first.');
    const org = await Organization.findById(req.params.orgId);
    if (org!.personal) throw badRequest('Personal workspaces cannot have additional members; create an organization instead');
    if (org!.members.some((m) => String(m.userId) === String(user._id))) throw new AppError(409, 'ALREADY_MEMBER', 'User is already a member');
    org!.members.push({ userId: user._id, role, joinedAt: new Date() });
    await org!.save();
    await audit(req, 'organization.member_added', { resourceType: 'user', resourceId: user._id, metadata: { role } });
    ok(res, { added: true }, 201);
  }));

router.patch('/organizations/:orgId/members/:userId', requireOrgRole('admin'), validate({ body: z.object({ role: z.enum(ROLES) }) }),
  asyncHandler(async (req, res) => {
    const org = await Organization.findById(req.params.orgId);
    const member = org!.members.find((m) => String(m.userId) === req.params.userId);
    if (!member) throw notFound('Member');
    const newRole = req.validated!.body.role;
    if ((member.role === 'owner' || newRole === 'owner') && req.membership!.role !== 'owner') throw forbidden('Only owners can change owner roles');
    if (member.role === 'owner' && newRole !== 'owner' && org!.members.filter((m) => m.role === 'owner').length === 1) {
      throw badRequest('An organization must keep at least one owner');
    }
    member.role = newRole;
    await org!.save();
    await audit(req, 'organization.member_role_changed', { resourceType: 'user', resourceId: req.params.userId, metadata: { role: newRole } });
    ok(res, { updated: true });
  }));

router.delete('/organizations/:orgId/members/:userId', requireOrgRole('viewer'), asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.params.orgId);
  const member = org!.members.find((m) => String(m.userId) === req.params.userId);
  if (!member) throw notFound('Member');
  const self = req.params.userId === req.auth!.userId;
  if (!self && roleRank(req.membership!.role) < roleRank('admin')) throw forbidden();
  if (member.role === 'owner' && !self && req.membership!.role !== 'owner') throw forbidden('Only owners can remove owners');
  if (member.role === 'owner' && org!.members.filter((m) => m.role === 'owner').length === 1) throw badRequest('Cannot remove the last owner');
  org!.set("members", org!.members.filter((m) => String(m.userId) !== req.params.userId));
  await org!.save();
  await audit(req, 'organization.member_removed', { resourceType: 'user', resourceId: req.params.userId });
  ok(res, { removed: true });
}));

// ---------------------------------------------------------------- GitHub connection
router.get('/github/status', asyncHandler(async (req, res) => {
  const gh = await GitHubInstallation.findOne({ userId: req.auth!.userId, revokedAt: null }).lean();
  ok(res, gh ? { connected: true, login: gh.login, scopes: gh.scopes, connectedAt: gh.updatedAt } : { connected: false });
}));

router.get('/github/repositories', validate({ query: z.object({ page: z.coerce.number().int().min(1).max(50).default(1), q: z.string().max(100).optional() }) }),
  asyncHandler(async (req, res) => {
    const gh = await GitHubClient.forUser(req.auth!.userId);
    const { page, q } = req.validated!.query;
    let repos;
    if (q) {
      const inst = await GitHubInstallation.findOne({ userId: req.auth!.userId }).lean();
      const all = await gh.listRepos(1, 100);
      const ql = q.toLowerCase();
      repos = all.filter((r) => r.full_name.toLowerCase().includes(ql));
      if (repos.length === 0 && inst) repos = (await gh.searchRepos(q, inst.login)).items;
    } else {
      repos = await gh.listRepos(page, 50);
    }
    ok(res, repos.map((r) => ({ id: r.id, fullName: r.full_name, name: r.name, owner: r.owner.login, private: r.private, description: r.description,
      defaultBranch: r.default_branch, language: r.language, updatedAt: r.updated_at, htmlUrl: r.html_url })));
  }));

router.get('/github/repositories/:owner/:repo/branches', asyncHandler(async (req, res) => {
  const gh = await GitHubClient.forUser(req.auth!.userId);
  const full = `${req.params.owner}/${req.params.repo}`;
  if (!/^[\w.-]+\/[\w.-]+$/.test(full)) throw badRequest('Invalid repository name');
  const branches = await gh.branches(full);
  ok(res, branches.map((b) => ({ name: b.name, sha: b.commit.sha, protected: b.protected })));
}));

router.delete('/github/connection', asyncHandler(async (req, res) => {
  await GitHubInstallation.updateOne({ userId: req.auth!.userId }, { revokedAt: new Date(), encryptedToken: 'revoked' });
  await audit(req, 'github.disconnected');
  ok(res, { disconnected: true });
}));

export default router;
