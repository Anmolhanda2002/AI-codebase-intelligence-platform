import type { Server as HttpServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ACCESS_COOKIE } from '../middleware/auth';
import { membershipFor } from '../middleware/rbac';
import { Repository } from '../models';

let io: Server | null = null;

/** Socket.IO for real-time indexing/scan progress. Clients join per-repository rooms after an access check. */
export function initRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: env.corsOrigins, credentials: true }, path: '/socket.io' });
  io.use((socket, next) => {
    try {
      const raw = socket.handshake.headers.cookie ?? '';
      const cookies = Object.fromEntries(raw.split(';').map((c) => c.trim().split('=').map(decodeURIComponent)).filter((p) => p.length === 2));
      const token = (socket.handshake.auth?.token as string | undefined) ?? cookies[ACCESS_COOKIE];
      if (!token) return next(new Error('unauthorized'));
      const claims = jwt.verify(token, env.jwtAccessSecret, { algorithms: ['HS256'], issuer: 'codemind-api' }) as { sub: string };
      socket.data.userId = claims.sub;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });
  io.on('connection', (socket) => {
    socket.on('subscribe', async (repositoryId: string, ack?: (ok: boolean) => void) => {
      try {
        const repo = await Repository.findOne({ _id: repositoryId, deletedAt: null }, { organizationId: 1 }).lean();
        const m = repo && (await membershipFor(socket.data.userId, String(repo.organizationId)));
        if (!m) return ack?.(false);
        await socket.join(`repo:${repositoryId}`);
        ack?.(true);
      } catch {
        ack?.(false);
      }
    });
    socket.on('unsubscribe', (repositoryId: string) => socket.leave(`repo:${repositoryId}`));
  });
  logger.info('realtime initialised');
  return io;
}

export function emitRepo(repositoryId: string, event: string, payload: unknown) {
  io?.to(`repo:${repositoryId}`).emit(event, payload);
}
