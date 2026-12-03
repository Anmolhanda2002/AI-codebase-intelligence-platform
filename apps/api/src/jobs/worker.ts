import { logger } from '../config/logger';
import { onIndexFailure, processIndexJob } from '../services/indexing';
import { onScanFailure, processScanJob } from '../services/scanning';
import { jobQueue } from './queue';

export function startWorkers() {
  jobQueue.start(
    async (name, data, attempt) => {
      if (name === 'index') return processIndexJob(data.indexId, attempt);
      if (name === 'scan') return processScanJob(data.scanId);
    },
    async (name, data, err) => {
      if (name === 'index') await onIndexFailure(data.indexId, err);
      if (name === 'scan') await onScanFailure(data.scanId, err);
    },
  );
  logger.info({ mode: jobQueue.mode }, 'job workers started');
}
