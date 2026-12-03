import type { Role } from '@codemind/shared-types';
import type { Types } from 'mongoose';

declare global {
  namespace Express {
    interface Request {
      id: string;
      auth?: { userId: string; sessionId?: string; via: 'cookie' | 'bearer' };
      membership?: { organizationId: Types.ObjectId; role: Role };
      repository?: import('../models/repository').RepositoryDoc;
      validated?: { body?: any; query?: any; params?: any };
    }
  }
}

export {};
