import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env';

const common = {
  standardHeaders: 'draft-7' as const,
  legacyHeaders: false,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later.' } },
};

// Note: the default in-memory store is per-process. Behind multiple API replicas, configure a shared
// store (e.g. rate-limit-redis) — see docs/SECURITY_DESIGN.md.
export const authLimiter = rateLimit({ ...common, windowMs: 15 * 60_000, limit: env.isTest ? 1000 : 30 });
export const strictAuthLimiter = rateLimit({ ...common, windowMs: 60 * 60_000, limit: env.isTest ? 1000 : 10 });
export const apiLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: env.isTest ? 10_000 : 300,
  keyGenerator: (req) => req.auth?.userId ?? ipKeyGenerator(req.ip ?? '0.0.0.0'),
});
export const aiLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: env.isTest ? 10_000 : 20,
  keyGenerator: (req) => req.auth?.userId ?? ipKeyGenerator(req.ip ?? '0.0.0.0'),
});
