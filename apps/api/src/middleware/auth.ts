import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { unauthorized } from '../utils/errors';
import { safeEqual } from '../utils/crypto';

export const ACCESS_COOKIE = 'cm_at';
export const REFRESH_COOKIE = 'cm_rt';
export const CSRF_COOKIE = 'cm_csrf';

interface AccessClaims {
  sub: string;
  sid?: string;
  typ: 'access';
}

export function signAccessToken(userId: string, sessionId?: string): string {
  return jwt.sign({ sub: userId, sid: sessionId, typ: 'access' } satisfies AccessClaims, env.jwtAccessSecret, {
    expiresIn: '15m',
    algorithm: 'HS256',
    issuer: 'codemind-api',
  });
}

function verify(token: string): AccessClaims {
  const claims = jwt.verify(token, env.jwtAccessSecret, { algorithms: ['HS256'], issuer: 'codemind-api' }) as AccessClaims;
  if (claims.typ !== 'access') throw new Error('wrong token type');
  return claims;
}

/** Authenticates via httpOnly cookie (browser) or Bearer token (API clients). */
export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.header('authorization');
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  const cookie = req.cookies?.[ACCESS_COOKIE] as string | undefined;
  const token = bearer || cookie;
  if (!token) return next(unauthorized());
  try {
    const claims = verify(token);
    req.auth = { userId: claims.sub, sessionId: claims.sid, via: bearer ? 'bearer' : 'cookie' };
    next();
  } catch {
    next(unauthorized('Session expired or invalid'));
  }
}

/** Double-submit CSRF protection for cookie-authenticated, state-changing requests. */
export function csrfProtection(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.header('authorization')?.startsWith('Bearer ')) return next(); // not cookie-based → not CSRF-able
  if (!req.cookies?.[ACCESS_COOKIE] && !req.cookies?.[REFRESH_COOKIE]) return next(); // unauthenticated request
  const cookie = req.cookies?.[CSRF_COOKIE] as string | undefined;
  const header = req.header('x-csrf-token');
  if (!cookie || !header || !safeEqual(cookie, header)) {
    return next(Object.assign(unauthorized('Invalid CSRF token'), { status: 403, code: 'CSRF_INVALID' }));
  }
  next();
}
