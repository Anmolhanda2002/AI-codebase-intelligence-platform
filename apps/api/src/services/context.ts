import fs from 'node:fs/promises';
import path from 'node:path';
import { DependencyEdge, IndexedFile } from '../models';
import { exists } from './workspace';

/** Collects read-only context for generation agents from the indexed workspace. */
export async function relatedFiles(repositoryId: unknown, branch: string, root: string, filePath: string, max = 4) {
  const edges = await DependencyEdge.find({ repositoryId, branch, type: 'IMPORTS', source: `file:${filePath}`, target: /^file:/ }).limit(max).lean();
  const out: Record<string, string> = {};
  for (const e of edges) {
    const rel = e.target.slice(5);
    const abs = path.join(root, rel);
    if (await exists(abs)) out[rel] = (await fs.readFile(abs, 'utf8')).slice(0, 8000);
  }
  return out;
}

export async function existingTests(repositoryId: unknown, branch: string, root: string, near: string, max = 2) {
  const tests = await IndexedFile.find({ repositoryId, branch, isTest: true }).select('path').lean();
  const dir = near.split('/').slice(0, -1).join('/');
  tests.sort((a, b) => Number(b.path.startsWith(dir.split('/')[0] ?? '')) - Number(a.path.startsWith(dir.split('/')[0] ?? '')));
  const out: Record<string, string> = {};
  for (const t of tests.slice(0, max)) out[t.path] = (await fs.readFile(path.join(root, t.path), 'utf8').catch(() => '')).slice(0, 6000);
  return out;
}

export async function manifests(root: string, near: string) {
  const out: Record<string, string> = {};
  const parts = near.split('/');
  for (let i = parts.length - 1; i >= 0; i--) {
    for (const name of ['package.json', 'pyproject.toml', 'requirements.txt']) {
      const rel = [...parts.slice(0, i), name].join('/');
      const abs = path.join(root, rel);
      if (!out[rel] && (await exists(abs))) out[rel] = (await fs.readFile(abs, 'utf8')).slice(0, 8000);
    }
  }
  return out;
}
