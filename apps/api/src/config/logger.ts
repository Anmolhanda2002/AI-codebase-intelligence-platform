import pino from 'pino';
import { env } from './env';

/** Structured JSON logger. Secrets are redacted by path. */
export const logger = pino({
  level: env.isTest ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', '*.password', '*.passwordHash',
      '*.token', '*.accessToken', '*.refreshToken', '*.encryptedToken', '*.secret', 'headers.authorization',
    ],
    censor: '[REDACTED]',
  },
  base: { service: 'codemind-api' },
});
