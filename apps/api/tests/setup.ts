import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll } from 'vitest';

const runtime = JSON.parse(fs.readFileSync(path.resolve(__dirname, '.runtime.json'), 'utf8')) as { mongoUri: string; aiUrl: string; token: string; tmp: string };
const dbName = `codemind_test_${crypto.randomBytes(4).toString('hex')}`;
const work = path.join(runtime.tmp, dbName);

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: runtime.mongoUri.replace(/\/?(\?|$)/, `/${dbName}$1`),
  AI_ENGINE_URL: runtime.aiUrl,
  AI_ENGINE_SERVICE_TOKEN: runtime.token,
  REDIS_URL: '',
  WORKSPACE_DIR: path.join(work, 'workspaces'),
  STORAGE_LOCAL_DIR: path.join(work, 'storage'),
  GITHUB_WEBHOOK_SECRET: 'webhook-test-secret',
  DAILY_AI_REQUEST_QUOTA: '1000',
  SANDBOX_DRIVER: 'disabled',
});

beforeAll(async () => {
  const mongoose = (await import('mongoose')).default;
  await mongoose.connect(process.env.MONGODB_URI!);
  const { runMigrations } = await import('../src/db/migrate');
  await runMigrations();
  const { startWorkers } = await import('../src/jobs/worker');
  startWorkers();
});

afterAll(async () => {
  const { jobQueue } = await import('../src/jobs/queue');
  await jobQueue.drain();
  const mongoose = (await import('mongoose')).default;
  await mongoose.connection.dropDatabase().catch(() => undefined);
  await mongoose.disconnect();
  fs.rmSync(work, { recursive: true, force: true });
});
