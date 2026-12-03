import http from 'node:http';
import mongoose from 'mongoose';
import { env } from './config/env';
import { logger } from './config/logger';
import { runMigrations } from './db/migrate';
import { createApp } from './app';
import { jobQueue } from './jobs/queue';
import { startWorkers } from './jobs/worker';
import { initRealtime } from './services/realtime';

async function main() {
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
  logger.info('connected to MongoDB');
  await runMigrations();
  const app = createApp();
  const server = http.createServer(app);
  server.requestTimeout = 0; // SSE chat streams are long-lived; per-route timeouts apply upstream
  server.headersTimeout = 65_000;
  initRealtime(server);
  startWorkers();
  server.listen(env.PORT, () => logger.info({ port: env.PORT, queue: jobQueue.mode }, 'CodeMind API listening'));

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    server.close();
    await jobQueue.close().catch(() => undefined);
    await mongoose.disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});
