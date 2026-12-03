import mongoose from 'mongoose';
import { logger } from '../config/logger';
import * as models from '../models';
import { env } from '../config/env';

/** Versioned migrations. Each runs once and is recorded in the `migrations` collection. */
const MIGRATIONS: { id: string; up: () => Promise<void> }[] = [
  {
    id: '001-sync-indexes',
    up: async () => {
      for (const m of Object.values(models)) {
        if (typeof m === 'function' && 'syncIndexes' in m && (m as typeof mongoose.Model).modelName) {
          await (m as typeof mongoose.Model).syncIndexes();
        }
      }
    },
  },
  {
    id: '002-backfill-finding-occurrences',
    up: async () => {
      await models.Finding.updateMany({ occurrences: { $exists: false } }, { $set: { occurrences: 1 } });
    },
  },
];

export async function runMigrations() {
  const col = mongoose.connection.collection('migrations');
  for (const m of MIGRATIONS) {
    if (await col.findOne({ _id: m.id as never })) continue;
    logger.info({ migration: m.id }, 'running migration');
    await m.up();
    await col.insertOne({ _id: m.id as never, appliedAt: new Date() });
  }
}

if (require.main === module) {
  (async () => {
    await mongoose.connect(env.MONGODB_URI);
    await runMigrations();
    await mongoose.disconnect();
  })();
}
