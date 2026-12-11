import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../../config/env';
import { authenticate } from '../../middleware/auth';
import { authLimiter, strictAuthLimiter } from '../../middleware/rateLimit';
import { validate } from '../../middleware/validate';
import { GitHubInstallation, Organization, Session, User, oid } from '../../models';
import { GitHubClient, exchangeOAuthCode } from '../../services/github';
import { audit } from '../../services/usage';
import { encrypt } from '../../utils/crypto';
import { AppError, badRequest, unavailable } from '../../utils/errors';
import { asyncHandler, ok } from '../../utils/http';
import * as svc from './auth.service';

export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128)
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/[0-9]/, 'Password must contain a number');

const registerSchema = z.object({ name: z.string().trim().min(1).max(120), email: z.string().trim().email().max(254), password: passwordSchema });
const loginSchema = z.object({ email: z.string().trim().email(), password: z.string().min(1).max(128) });

const router = Router();

const emailOnly = z.object({ email: z.string().trim().email().max(254) });
const verifySchema = emailOnly.extend({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the email') });

// Step 1: emails a one-time code. Nothing is created until the code is verified.
router.post('/register', authLimiter, validate({ body: registerSchema }), asyncHandler(async (req, res) => {
  const { name, email, password } = req.validated!.body;
  ok(res, { pending: true, ...(await svc.startRegistration(name, email, password)) }, 202);
}));

// Step 2: verifies the code, then creates the account and signs the user in.
router.post('/register/verify', authLimiter, validate({ body: verifySchema }), asyncHandler(async (req, res) => {
  const user = await svc.completeRegistration(req.validated!.body.email, req.validated!.body.code);
  await svc.startSession(req, res, String(user._id));
  await audit(req, 'auth.register', { userId: String(user._id), organizationId: user.defaultOrganizationId, resourceType: 'user', resourceId: user._id });
  ok(res, { user }, 201);
}));

router.post('/register/resend', strictAuthLimiter, validate({ body: emailOnly }), asyncHandler(async (req, res) => {
  ok(res, { pending: true, ...(await svc.resendRegistrationCode(req.validated!.body.email)) });
}));

router.post('/login', authLimiter, validate({ body: loginSchema }), asyncHandler(async (req, res) => {
  const user = await svc.verifyCredentials(req.validated!.body.email, req.validated!.body.password);
  await svc.startSession(req, res, String(user._id));
  await audit(req, 'auth.login', { userId: String(user._id), organizationId: user.defaultOrganizationId });
  ok(res, { user });
}));

router.post('/refresh', authLimiter, asyncHandler(async (req, res) => {
  await svc.rotateRefresh(req, res);
  ok(res, { refreshed: true });
}));

router.post('/logout', asyncHandler(async (req, res) => {
  await svc.revokeCurrentSession(req);
  svc.clearCookies(res);
  ok(res, { loggedOut: true });
}));

router.get('/csrf', (req, res) => ok(res, { csrfToken: svc.setCsrfCookie(res) }));

router.post('/verify-email', validate({ body: z.object({ token: z.string().min(10).max(200) }) }), asyncHandler(async (req, res) => {
  const t = await svc.consumeToken(req.validated!.body.token, 'verify_email');
  await User.updateOne({ _id: t.userId }, { emailVerified: true });
  ok(res, { verified: true });
}));

router.post('/resend-verification', authenticate, strictAuthLimiter, asyncHandler(async (req, res) => {
  const user = await User.findById(req.auth!.userId);
  if (user && !user.emailVerified) await svc.sendVerificationEmail(user);
  ok(res, { sent: true });
}));

router.post('/forgot-password', strictAuthLimiter, validate({ body: z.object({ email: z.string().trim().email() }) }), asyncHandler(async (req, res) => {
  await svc.sendPasswordReset(req.validated!.body.email);
  ok(res, { message: 'If an account exists for that email, a reset link has been sent.' });
}));

router.post('/reset-password', strictAuthLimiter, validate({ body: z.object({ token: z.string().min(10).max(200), password: passwordSchema }) }),
  asyncHandler(async (req, res) => {
    const t = await svc.consumeToken(req.validated!.body.token, 'reset_password');
    await User.updateOne({ _id: t.userId }, { passwordHash: await svc.hashPassword(req.validated!.body.password), failedLogins: 0, lockedUntil: null });
    await Session.updateMany({ userId: t.userId, revokedAt: null }, { revokedAt: new Date() });
    await audit(req, 'auth.password_reset', { userId: String(t.userId) });
    ok(res, { reset: true });
  }));

router.get('/me', authenticate, asyncHandler(async (req, res) => {
  const user = await User.findOne({ _id: req.auth!.userId, deletedAt: null });
  if (!user) throw new AppError(401, 'UNAUTHORIZED', 'Account not found');
  const orgs = await Organization.find({ deletedAt: null, 'members.userId': oid(req.auth!.userId) }).lean();
  const gh = await GitHubInstallation.findOne({ userId: user._id, revokedAt: null }).lean();
  ok(res, {
    user,
    organizations: orgs.map((o) => ({ id: o._id, name: o.name, slug: o.slug, personal: o.personal, role: o.members.find((m) => String(m.userId) === req.auth!.userId)?.role })),
    github: gh ? { connected: true, login: gh.login, scopes: gh.scopes } : { connected: false },
    features: { githubOAuth: env.githubConfigured },
  });
}));

// ---------------------------------------------------------------- GitHub OAuth

const STATE_COOKIE = 'cm_gh_state';

router.get('/github', authLimiter, asyncHandler(async (req, res) => {
  if (!env.githubConfigured) throw unavailable('GITHUB_NOT_CONFIGURED', 'GitHub OAuth is not configured on this server (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET).');
  const mode = req.query.mode === 'connect' ? 'connect' : 'login';
  let userId: string | undefined;
  if (mode === 'connect') {
    try {
      userId = (jwt.verify(req.cookies?.cm_at ?? '', env.jwtAccessSecret, { algorithms: ['HS256'], issuer: 'codemind-api' }) as { sub: string }).sub;
    } catch {
      throw badRequest('Log in before connecting GitHub');
    }
  }
  const nonce = svc.setCsrfCookie(res).slice(0, 16) + Date.now().toString(36);
  const state = jwt.sign({ nonce, mode, userId }, env.jwtAccessSecret, { expiresIn: '10m', algorithm: 'HS256' });
  res.cookie(STATE_COOKIE, nonce, { httpOnly: true, sameSite: 'lax', secure: env.isProd, maxAge: 600_000, path: '/api/v1/auth/github' });
  const params = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID, redirect_uri: `${env.API_URL}/api/v1/auth/github/callback`, scope: 'read:user user:email repo', state, allow_signup: 'true',
  });
  res.redirect(`https://github.com/login/oauth/authorize?${params}`);
}));

router.get('/github/callback', authLimiter, asyncHandler(async (req, res) => {
  const fail = (code: string) => res.redirect(`${env.WEB_URL}/login?error=${code}`);
  const { code, state } = req.query as { code?: string; state?: string };
  if (!code || !state) return fail('github_denied');
  let payload: { nonce: string; mode: 'login' | 'connect'; userId?: string };
  try {
    payload = jwt.verify(state, env.jwtAccessSecret, { algorithms: ['HS256'] }) as typeof payload;
  } catch {
    return fail('github_state');
  }
  if (!req.cookies?.[STATE_COOKIE] || req.cookies[STATE_COOKIE] !== payload.nonce) return fail('github_state');
  res.clearCookie(STATE_COOKIE, { path: '/api/v1/auth/github' });

  const { token, scopes } = await exchangeOAuthCode(code);
  const gh = new GitHubClient(token);
  const ghUser = await gh.user();
  let userId = payload.userId;
  if (payload.mode === 'login') {
    let user = await User.findOne({ githubId: String(ghUser.id), deletedAt: null });
    if (!user) {
      const emails = await gh.primaryEmail().catch(() => []);
      const primary = emails.find((e) => e.primary && e.verified)?.email ?? ghUser.email;
      if (!primary) return fail('github_no_email');
      user = await User.findOne({ email: primary.toLowerCase(), deletedAt: null });
      if (user) {
        // Only auto-link when GitHub verified the same email address.
        if (!emails.find((e) => e.email.toLowerCase() === primary.toLowerCase() && e.verified)) return fail('github_email_conflict');
        user.githubId = String(ghUser.id);
        user.avatarUrl = user.avatarUrl ?? ghUser.avatar_url;
        await user.save();
      } else {
        user = await User.create({ name: ghUser.name || ghUser.login, email: primary, githubId: String(ghUser.id), avatarUrl: ghUser.avatar_url, emailVerified: true });
        await svc.createPersonalOrganization(user);
      }
    }
    userId = String(user._id);
    await svc.startSession(req, res, userId);
  } else {
    const clash = await User.findOne({ githubId: String(ghUser.id), _id: { $ne: userId } });
    if (clash) return fail('github_already_linked');
    await User.updateOne({ _id: userId }, { githubId: String(ghUser.id) });
  }
  await GitHubInstallation.findOneAndUpdate(
    { userId },
    { userId, githubUserId: String(ghUser.id), login: ghUser.login, encryptedToken: encrypt(token), scopes, revokedAt: null },
    { upsert: true },
  );
  await audit(req, 'github.connected', { userId, metadata: { login: ghUser.login, scopes } });
  res.redirect(`${env.WEB_URL}${payload.mode === 'connect' ? '/repositories?github=connected' : '/dashboard'}`);
}));

export default router;
