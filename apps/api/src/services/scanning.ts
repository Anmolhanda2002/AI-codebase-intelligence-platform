import { Finding, Repository, RepositoryBranch, ScanHistory, findingModelFor, oid } from '../models';
import { PermanentJobError } from '../jobs/queue';
import { aiEngine } from './aiEngine';
import { emitRepo } from './realtime';
import { recordUsage } from './usage';
import { branchWorkspace, loadWorkspaceFiles } from './workspace';

const KIND_TO_ENGINE = { bug: 'bugs', security: 'security', performance: 'performance' } as const;

interface EngineFinding {
  ruleId: string; kind: 'bug' | 'security' | 'performance'; fingerprint: string; severity: string; [k: string]: unknown;
}

/**
 * Runs a scan and reconciles findings with previous scans:
 *  - same fingerprint & open      -> updated (lastSeen, occurrences)
 *  - same fingerprint & ignored   -> stays ignored (user decision is respected)
 *  - same fingerprint & resolved  -> reopened and flagged as regressed
 *  - previously open, not seen    -> resolved automatically (resolution: not_detected)
 */
export async function processScanJob(scanId: string) {
  const scan = await ScanHistory.findById(scanId);
  if (!scan || scan.status === 'completed') return;
  const repo = await Repository.findOne({ _id: scan.repositoryId, deletedAt: null });
  if (!repo) throw new PermanentJobError('REPO_DELETED', 'Repository no longer exists');
  scan.status = 'running';
  scan.startedAt = new Date();
  await scan.save();
  emitRepo(String(repo._id), 'scan:progress', { scanId, kind: scan.kind, status: 'running' });

  const branch = await RepositoryBranch.findOne({ repositoryId: repo._id, name: scan.branch }).lean();
  scan.commitSha = branch?.lastIndexedSha ?? undefined;
  const files = await loadWorkspaceFiles(branchWorkspace(String(repo._id), scan.branch));
  const res = await aiEngine.post<{ findings: EngineFinding[]; tools: Record<string, string>; usage: Record<string, number> }>(
    '/v1/analyze', { kind: KIND_TO_ENGINE[scan.kind], files, useLlm: scan.useLlm }, { timeoutMs: 900_000 },
  );

  const now = new Date();
  const Model = findingModelFor(scan.kind);
  const seen = new Set<string>();
  let created = 0;
  let existingCount = 0;
  let reopened = 0;
  for (const f of res.findings) {
    seen.add(f.fingerprint);
    const prev = await Finding.findOne({ repositoryId: repo._id, branch: scan.branch, fingerprint: f.fingerprint });
    const data = { ...f, kind: undefined };
    delete (data as Record<string, unknown>).kind;
    if (!prev) {
      await Model.create({
        ...data, repositoryId: repo._id, organizationId: repo.organizationId, branch: scan.branch, status: 'open',
        firstSeenScanId: scan._id, lastSeenScanId: scan._id, firstSeenAt: now, lastSeenAt: now,
      });
      created++;
    } else {
      existingCount++;
      const update: Record<string, unknown> = { ...data, lastSeenScanId: scan._id, lastSeenAt: now, $inc: { occurrences: 1 } };
      if (prev.status === 'resolved') {
        Object.assign(update, { status: 'open', regressed: true, resolution: null, statusReason: 'Re-detected after being resolved' });
        reopened++;
      }
      const { $inc, ...set } = update;
      await Finding.updateOne({ _id: prev._id }, { $set: set, $inc: $inc as Record<string, number> });
    }
  }
  const fixed = await Finding.updateMany(
    { repositoryId: repo._id, branch: scan.branch, kind: scan.kind, status: 'open', fingerprint: { $nin: [...seen] } },
    { $set: { status: 'resolved', resolution: 'not_detected', statusReason: 'No longer detected by scan', statusChangedAt: now } },
  );
  const bySeverity: Record<string, number> = {};
  for (const f of res.findings) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
  scan.counts = { total: res.findings.length, new: created, existing: existingCount, reopened, fixed: fixed.modifiedCount, bySeverity, filesScanned: files.length };
  scan.tools = res.tools;
  scan.usage = res.usage;
  scan.status = 'completed';
  scan.finishedAt = new Date();
  await scan.save();
  if (res.usage && (res.usage.inputTokens || res.usage.outputTokens) && scan.triggeredBy) {
    await recordUsage({ userId: String(scan.triggeredBy), organizationId: repo.organizationId, repositoryId: repo._id, action: `scan:${scan.kind}`, usage: res.usage });
  }
  await updateHealthScore(String(repo._id));
  emitRepo(String(repo._id), 'scan:progress', { scanId, kind: scan.kind, status: 'completed', counts: scan.counts });
}

export async function onScanFailure(scanId: string, err: Error) {
  await ScanHistory.updateOne({ _id: scanId }, { status: 'failed', error: err.message.slice(0, 500), finishedAt: new Date() });
  const scan = await ScanHistory.findById(scanId).lean();
  if (scan) emitRepo(String(scan.repositoryId), 'scan:progress', { scanId, kind: scan.kind, status: 'failed', error: scan.error });
}

/**
 * Health score (0–100): 100 minus weighted open findings (critical 15, high 8, medium 3, low 1), floored at 0.
 * A transparent heuristic over static findings — not a quality guarantee.
 */
export async function updateHealthScore(repositoryId: string) {
  const agg = await Finding.aggregate<{ _id: string; n: number }>([
    { $match: { repositoryId: oid(repositoryId), status: 'open' } },
    { $group: { _id: '$severity', n: { $sum: 1 } } },
  ]);
  const w: Record<string, number> = { critical: 15, high: 8, medium: 3, low: 1, info: 0 };
  const penalty = agg.reduce((s, a) => s + (w[a._id] ?? 0) * a.n, 0);
  await Repository.updateOne({ _id: repositoryId }, { healthScore: Math.max(0, 100 - penalty) });
}
