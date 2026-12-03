import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { logger } from './config/logger';
import { jobQueue } from './jobs/queue';
import { authenticate, csrfProtection } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/error';
import { apiLimiter } from './middleware/rateLimit';
import { requestId } from './middleware/requestContext';
import accountRoutes from './modules/account/account.routes';
import aiRoutes from './modules/ai/ai.routes';
import analysisRoutes from './modules/analysis/analysis.routes';
import authRoutes from './modules/auth/auth.routes';
import docsRoutes from './modules/generation/docs.routes';
import patchRoutes from './modules/generation/patches.routes';
import testRoutes from './modules/generation/tests.routes';
import insightsRoutes from './modules/insights/insights.routes';
import repositoryRoutes from './modules/repositories/repositories.routes';
import webhookRoutes from './modules/webhooks/webhooks.routes';
import { openapiSpec } from './openapi';
import { aiEngine } from './services/aiEngine';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', 1);
  app.use(requestId);
  app.use(pinoHttp({ logger, genReqId: (req) => (req as express.Request).id, autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false } }));
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({ origin: env.corsOrigins, credentials: true, exposedHeaders: ['x-request-id', 'content-disposition'] }));

  // Health probes (unauthenticated)
  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    const mongo = mongoose.connection.readyState === 1;
    const ai = await aiEngine.ready();
    const body = { status: mongo ? (ai.ok ? 'ready' : 'degraded') : 'unavailable', checks: { mongo: mongo ? 'ok' : 'down', aiEngine: ai.ok ? 'ok' : 'down', queue: jobQueue.mode } };
    res.status(mongo ? 200 : 503).json(body);
  });

  // Webhooks need the raw body for signature verification → mounted before the JSON parser.
  app.use('/api/v1/webhooks', webhookRoutes);
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/openapi.json', (_req, res) => res.json(openapiSpec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec as never));

  const v1 = Router();
  v1.use(csrfProtection);
  v1.use('/auth', authRoutes);
  // Everything below requires authentication.
  v1.use(authenticate, apiLimiter);
  v1.use('/', accountRoutes);
  v1.use('/repositories', repositoryRoutes);
  v1.use('/ai', aiRoutes);
  v1.use('/analysis', analysisRoutes);
  v1.use('/tests', testRoutes);
  v1.use('/patches', patchRoutes);
  v1.use('/documentation', docsRoutes);
  v1.use('/', insightsRoutes);
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
