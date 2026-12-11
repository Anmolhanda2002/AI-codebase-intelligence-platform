import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE, signAccessToken } from '../../middleware/auth';
import { Organization, PendingRegistration, Session, User, VerificationToken, type UserDoc } from '../../models';
import { sendEmail } from '../../services/email';
import { resetPasswordEmail, signupCodeEmail, verifyLinkEmail, welcomeEmail } from '../../services/emailTemplates';
import { randomToken, safeEqual, sha256 } from '../../utils/crypto';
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

// ------------------------------------------------------------ sign-up with emailed one-time code

export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60_000;
const PENDING_TTL_MS = 24 * 3600_000;

const otpHash = (email: string, code: string) => sha256(`${email}:${code}:${env.jwtAccessSecret}`);
const generateOtp = () => String(crypto.randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');

function retryAfterSeconds(lastSentAt: Date): number {
  return Math.max(0, Math.ceil((lastSentAt.getTime() + OTP_RESEND_COOLDOWN_MS - Date.now()) / 1000));
}

function pendingSummary(email: string, lastSentAt: Date) {
  return { email, codeLength: OTP_LENGTH, expiresInSeconds: OTP_TTL_MS / 1000, resendInSeconds: retryAfterSeconds(lastSentAt) };
}

/**
 * Step 1 of sign-up: validates the email is free, stores a pending sign-up and emails a one-time code.
 * No User or workspace exists until the code is verified.
 */
export async function startRegistration(name: string, rawEmail: string, password: string) {
  const email = rawEmail.trim().toLowerCase();
  if (await User.exists({ email })) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Log in instead.');
  const existing = await PendingRegistration.findOne({ email });
  if (existing) {
    const wait = retryAfterSeconds(existing.lastSentAt);
    if (wait > 0) throw new AppError(429, 'OTP_COOLDOWN', `A code was just sent to this email. You can request a new one in ${wait} seconds.`, { retryAfterSeconds: wait });
  }
  const code = generateOtp();
  const now = new Date();
  await PendingRegistration.findOneAndUpdate(
    { email },
    {
      email, name, passwordHash: await hashPassword(password), codeHash: otpHash(email, code), attempts: 0,
      lastSentAt: now, codeExpiresAt: new Date(now.getTime() + OTP_TTL_MS), expiresAt: new Date(now.getTime() + PENDING_TTL_MS),
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
  await deliverCode(email, signupCodeEmail({ name, email, code, minutes: OTP_TTL_MS / 60_000 }), () => PendingRegistration.deleteOne({ email }));
  return pendingSummary(email, now);
}

/** Sends a sign-up code; if the mail server refuses it, undoes the send so the user can retry straight away. */
async function deliverCode(email: string, message: Parameters<typeof sendEmail>[1], undo: () => Promise<unknown>) {
  try {
    await sendEmail(email, message);
  } catch (err) {
    logger.error({ err, to: email }, 'sign-up code email could not be sent');
    await undo().catch(() => undefined);
    throw new AppError(503, 'EMAIL_SEND_FAILED', 'We could not send the verification email right now. Please try again in a moment.');
  }
}

/** Sends a fresh code for a pending sign-up (respecting the cooldown). The previous code stops working. */
export async function resendRegistrationCode(rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  const pending = await PendingRegistration.findOne({ email });
  if (!pending) throw new AppError(404, 'REGISTRATION_NOT_FOUND', 'This sign-up has expired. Please register again.');
  const wait = retryAfterSeconds(pending.lastSentAt);
  if (wait > 0) throw new AppError(429, 'OTP_COOLDOWN', `Please wait ${wait} seconds before requesting a new code.`, { retryAfterSeconds: wait });
  const code = generateOtp();
  const now = new Date();
  await PendingRegistration.updateOne(
    { _id: pending._id },
    { codeHash: otpHash(email, code), attempts: 0, lastSentAt: now, codeExpiresAt: new Date(now.getTime() + OTP_TTL_MS) },
  );
  await deliverCode(email, signupCodeEmail({ name: pending.name, email, code, minutes: OTP_TTL_MS / 60_000 }),
    () => PendingRegistration.updateOne({ _id: pending._id }, { lastSentAt: new Date(0) }));
  return pendingSummary(email, now);
}

/** Step 2 of sign-up: checks the code and, only then, creates the verified account and its workspace. */
export async function completeRegistration(rawEmail: string, code: string) {
  const email = rawEmail.trim().toLowerCase();
  const pending = await PendingRegistration.findOne({ email }).select('+codeHash +passwordHash');
  if (!pending) throw new AppError(404, 'REGISTRATION_NOT_FOUND', 'This sign-up has expired. Please register again.');
  if (pending.attempts >= OTP_MAX_ATTEMPTS) {
    throw new AppError(429, 'OTP_LOCKED', 'Too many incorrect codes. Request a new code to try again.');
  }
  if (pending.codeExpiresAt < new Date()) throw new AppError(400, 'OTP_EXPIRED', 'This code has expired. Request a new code.');
  if (!safeEqual(otpHash(email, code), pending.codeHash)) {
    const updated = await PendingRegistration.findOneAndUpdate({ _id: pending._id }, { $inc: { attempts: 1 } }, { new: true });
    const left = Math.max(0, OTP_MAX_ATTEMPTS - (updated?.attempts ?? OTP_MAX_ATTEMPTS));
    throw new AppError(400, 'OTP_INVALID', left > 0
      ? `That code is incorrect. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`
      : 'That code is incorrect. Request a new code to try again.', { attemptsLeft: left });
  }
  // Claim the pending sign-up atomically so the same code can only create one account.
  const claimed = await PendingRegistration.findOneAndDelete({ _id: pending._id, codeHash: pending.codeHash }).select('+passwordHash');
  if (!claimed) throw new AppError(400, 'OTP_INVALID', 'This code has already been used. Request a new code.');
  if (await User.exists({ email })) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Log in instead.');
  const user = await User.create({ name: claimed.name, email, passwordHash: claimed.passwordHash, emailVerified: true });
  await createPersonalOrganization(user);
  sendEmail(email, welcomeEmail({ name: user.name, email })).catch((err) => logger.warn({ err }, 'welcome email failed'));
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
  await sendEmail(user.email, verifyLinkEmail({ name: user.name, email: user.email, url: `${env.WEB_URL}/verify-email?token=${token}` }));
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
  await sendEmail(user.email, resetPasswordEmail({ name: user.name, email: user.email, url: `${env.WEB_URL}/reset-password?token=${token}` }));
}
