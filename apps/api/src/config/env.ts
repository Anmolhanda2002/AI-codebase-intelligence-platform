import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';

// Load the monorepo .env (if present) without adding a dependency.
for (const file of [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../../.env')]) {
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
    }
    break;
  }
}

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const csv = z.string().transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean));

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    WEB_URL: z.string().url().default('http://localhost:3000'),
    API_URL: z.string().url().default('http://localhost:4000'),
    CORS_ORIGINS: csv.optional(),
    MONGODB_URI: z.string().min(1).default('mongodb://localhost:27017/codemind'),
    REDIS_URL: z.string().optional().default(''),
    AI_ENGINE_URL: z.string().url().default('http://localhost:8000'),
    AI_ENGINE_SERVICE_TOKEN: z.string().default(''),
    ENCRYPTION_KEY: z.string().default(''),
    JWT_ACCESS_SECRET: z.string().default(''),
    JWT_REFRESH_SECRET: z.string().default(''),
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('./data/storage'),
    WORKSPACE_DIR: z.string().default('./data/workspaces'),
    S3_ENDPOINT: z.string().optional().default(''),
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET: z.string().default('codemind'),
    S3_ACCESS_KEY_ID: z.string().optional().default(''),
    S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
    GITHUB_CLIENT_ID: z.string().optional().default(''),
    GITHUB_CLIENT_SECRET: z.string().optional().default(''),
    GITHUB_WEBHOOK_SECRET: z.string().optional().default(''),
    GITHUB_API_URL: z.string().url().default('https://api.github.com'),
    SMTP_HOST: z.string().optional().default(''),
    SMTP_PORT: z.coerce.number().default(587),
    SMTP_USER: z.string().optional().default(''),
    SMTP_PASSWORD: z.string().optional().default(''),
    EMAIL_FROM: z.string().default('CodeMind Team <no-reply@example.com>'),
    MAX_UPLOAD_MB: z.coerce.number().positive().default(50),
    MAX_REPO_FILES: z.coerce.number().positive().default(5000),
    MAX_FILE_KB: z.coerce.number().positive().default(512),
    MAX_EXTRACTED_MB: z.coerce.number().positive().default(300),
    INDEX_CONCURRENCY: z.coerce.number().int().positive().default(2),
    DAILY_AI_REQUEST_QUOTA: z.coerce.number().int().positive().default(500),
    SANDBOX_DRIVER: z.enum(['docker', 'disabled']).default('disabled'),
    SANDBOX_IMAGE_NODE: z.string().default('node:20-alpine'),
    SANDBOX_IMAGE_PYTHON: z.string().default('python:3.12-alpine'),
    LOG_LEVEL: z.string().default('info'),
    TRUST_PROXY: bool.default('false'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    const required: (keyof typeof env)[] = ['ENCRYPTION_KEY', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'AI_ENGINE_SERVICE_TOKEN', 'REDIS_URL'];
    for (const key of required) {
      if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required in production` });
    }
    if (env.JWT_ACCESS_SECRET.length < 32 || env.JWT_REFRESH_SECRET.length < 32) {
      ctx.addIssue({ code: 'custom', path: ['JWT_ACCESS_SECRET'], message: 'JWT secrets must be at least 32 characters' });
    }
  });

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

const raw = parsed.data;

/** Development-only fallbacks so the app starts locally; production refuses to start without real values. */
function devSecret(value: string, name: string): string {
  if (value) return value;
  if (raw.NODE_ENV === 'production') throw new Error(`${name} missing`);
  return `dev-insecure-${name}-do-not-use-in-production-0000000000`;
}

const encryptionKey = (() => {
  if (raw.ENCRYPTION_KEY) {
    const buf = Buffer.from(raw.ENCRYPTION_KEY, 'base64');
    if (buf.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes, base64-encoded');
    return buf;
  }
  if (raw.NODE_ENV === 'production') throw new Error('ENCRYPTION_KEY missing');
  return Buffer.alloc(32, 7); // deterministic dev/test key
})();

export const env = {
  ...raw,
  isProd: raw.NODE_ENV === 'production',
  isTest: raw.NODE_ENV === 'test',
  corsOrigins: raw.CORS_ORIGINS ?? [raw.WEB_URL],
  jwtAccessSecret: devSecret(raw.JWT_ACCESS_SECRET, 'jwt-access'),
  jwtRefreshSecret: devSecret(raw.JWT_REFRESH_SECRET, 'jwt-refresh'),
  encryptionKey,
  githubConfigured: Boolean(raw.GITHUB_CLIENT_ID && raw.GITHUB_CLIENT_SECRET),
  // A host with a username but no password is treated as unconfigured (development falls back to logged previews).
  smtpConfigured: Boolean(raw.SMTP_HOST && (!raw.SMTP_USER || raw.SMTP_PASSWORD)),
};

export type Env = typeof env;
