import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { env } from '../../config/env';
import { ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE, signAccessToken } from '../../middleware/auth';
import { Organization, Session, User, VerificationToken, type UserDoc } from '../../models';
import { sendEmail } from '../../services/email';
import { randomToken, sha256 } from '../../utils/crypto';
import { AppError, unauthorized } from '../../utils/errors';

const REFRESH_TTL_MS = 30 * 24 * 3600_000;
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60_000;

export const hashPassword = (pw: string) => bcrypt.hash(pw, 12);
// Used to equalise timing when the account does not exist.
const DUMMY_HASH = bcrypt.hash('codemind-timing-equaliser', 12);

function cookieBase() {
  return { secure: env.isProd, sameSite: 'lax' as const };
}

export function setCsrfCookie(res: Response): string {
  const token = randomToken(24);
  res.cookie(CSRF_COOKIE, token, { ...cookieBase(), httpOnly: false, maxAge: REFRESH_TTL_MS, path: '/' });
  return token;
}

export async function startSession(req: Request, res: Response, userId: string) {
  const refresh = randomToken(48);
  const session = await Session.create({
    userId, refreshTokenHash: sha256(refresh), userAgent: req.get('user-agent')?.slice(0, 400), ip: req.ip,
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });
  issueCookies(res, userId, String(session._id), refresh);
  await User.updateOne({ _id: userId }, { lastLoginAt: new Date() });
  return session;
}

function issueCookies(res: Response, userId: string, sessionId: string, refresh: string) {
  res.cookie(ACCESS_COOKIE, signAccessToken(userId, sessionId), { ...cookieBase(), httpOnly: true, maxAge: 15 * 60_000, path: '/' });
  res.cookie(REFRESH_COOKIE, refresh, { ...cookieBase(), httpOnly: true, maxAge: REFRESH_TTL_MS, path: '/api/v1/auth' });
  setCsrfCookie(res);
}

export function clearCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { path: '/' });
  res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
}

/** Rotates the refresh token. Re-use of an already-rotated token revokes every session of that user. */
export async function rotateRefresh(req: Request, res: Response) {
  const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
  if (!token) throw unauthorized('No refresh token');
  const session = await Session.findOne({ refreshTokenHash: sha256(token) });
  if (!session || session.expiresAt < new Date()) throw unauthorized('Session expired');
  if (session.revokedAt) {
    if (session.replacedBy) await Session.updateMany({ userId: session.userId, revokedAt: null }, { revokedAt: new Date() });
    throw unauthorized('Session revoked');
  }
  const user = await User.findOne({ _id: session.userId, deletedAt: null });
  if (!user) throw unauthorized();
  const refresh = randomToken(48);
  const next = await Session.create({
    userId: session.userId, refreshTokenHash: sha256(refresh), userAgent: req.get('user-agent')?.slice(0, 400), ip: req.ip,
    expiresAt: session.expiresAt,
  });
  session.revokedAt = new Date();
  session.replacedBy = next._id;
  await session.save();
  issueCookies(res, String(session.userId), String(next._id), refresh);
}

export async function revokeCurrentSession(req: Request) {
  const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
  if (token) await Session.updateOne({ refreshTokenHash: sha256(token) }, { revokedAt: new Date() });
  if (req.auth?.sessionId) await Session.updateOne({ _id: req.auth.sessionId }, { revokedAt: new Date() });
}

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'org';
}

export async function createPersonalOrganization(user: UserDoc) {
  const org = await Organization.create({
    name: `${user.name}'s workspace`, slug: `${slugify(user.name)}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '')}`,
    personal: true, members: [{ userId: user._id, role: 'owner' }],
  });
  user.defaultOrganizationId = org._id;
  await user.save();
  return org;
}

export async function registerUser(name: string, email: string, password: string) {
  if (await User.exists({ email: email.toLowerCase() })) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
  const user = await User.create({ name, email, passwordHash: await hashPassword(password) });
  await createPersonalOrganization(user);
  await sendVerificationEmail(user);
  return user;
}

export async function verifyCredentials(email: string, password: string) {
  const user = await User.findOne({ email: email.toLowerCase(), deletedAt: null }).select('+passwordHash');
  const invalid = new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  if (!user) {
    await bcrypt.compare(password, await DUMMY_HASH);
    throw invalid;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError(423, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again in a few minutes.');
  }
  if (!user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
    user.failedLogins = (user.failedLogins ?? 0) + 1;
    if (user.failedLogins >= MAX_FAILED) {
      user.lockedUntil = new Date(Date.now() + LOCK_MS);
      user.failedLogins = 0;
    }
    await user.save();
    throw invalid;
  }
  if (user.failedLogins || user.lockedUntil) {
    user.failedLogins = 0;
    user.lockedUntil = undefined;
    await user.save();
  }
  return user;
}

async function issueToken(userId: unknown, type: 'verify_email' | 'reset_password', ttlMs: number) {
  const token = randomToken(32);
  await VerificationToken.create({ userId, type, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlMs) });
  return token;
}

export async function sendVerificationEmail(user: UserDoc) {
  const token = await issueToken(user._id, 'verify_email', 24 * 3600_000);
  await sendEmail(user.email, 'Verify your CodeMind AI email', `Verify your email address: ${env.WEB_URL}/verify-email?token=${token}\n\nThe link expires in 24 hours.`);
}

export async function consumeToken(token: string, type: 'verify_email' | 'reset_password') {
  const doc = await VerificationToken.findOneAndUpdate(
    { tokenHash: sha256(token), type, usedAt: null, expiresAt: { $gt: new Date() } },
    { usedAt: new Date() },
  );
  if (!doc) throw new AppError(400, 'INVALID_TOKEN', 'This link is invalid or has expired');
  return doc;
}

export async function sendPasswordReset(email: string) {
  const user = await User.findOne({ email: email.toLowerCase(), deletedAt: null });
  if (!user) return; // do not reveal whether the account exists
  const token = await issueToken(user._id, 'reset_password', 3600_000);
  await sendEmail(user.email, 'Reset your CodeMind AI password', `Reset your password: ${env.WEB_URL}/reset-password?token=${token}\n\nThe link expires in 1 hour. If you did not request this, ignore this email.`);
}
