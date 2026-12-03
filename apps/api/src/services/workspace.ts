import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env';
import { listWorkspaceFiles, resolveInside } from './archive';
import { notFound } from '../utils/errors';

const safe = (s: string) => s.replace(/[^\w.-]/g, '_');

/** Directory holding the extracted snapshot of a repository branch (read-only source for analysis). */
export function branchWorkspace(repositoryId: string, branch: string): string {
  return path.resolve(env.WORKSPACE_DIR, 'repos', safe(repositoryId), safe(branch));
}

/** Isolated copy used to apply patches; never the user's repository. */
export function patchWorkspace(patchId: string): string {
  return path.resolve(env.WORKSPACE_DIR, 'patches', safe(patchId));
}

export async function exists(p: string) {
  return fs.stat(p).then(() => true, () => false);
}

/** Atomically replaces the branch workspace with a freshly extracted directory. */
export async function swapWorkspace(target: string, fresh: string) {
  const old = `${target}.old-${Date.now()}`;
  if (await exists(target)) await fs.rename(target, old);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.rename(fresh, target);
  await fs.rm(old, { recursive: true, force: true });
}

export async function readWorkspaceFile(root: string, rel: string): Promise<string> {
  const abs = resolveInside(root, rel);
  try {
    return await fs.readFile(abs, 'utf8');
  } catch {
    throw notFound('File');
  }
}

/** Loads all indexable files of a workspace into memory, respecting a total byte budget. */
export async function loadWorkspaceFiles(root: string, maxBytes = 40 * 1024 * 1024, filter?: (p: string) => boolean) {
  if (!(await exists(root))) throw notFound('Indexed workspace (re-index the repository)');
  const files = await listWorkspaceFiles(root);
  const out: { path: string; content: string }[] = [];
  let total = 0;
  for (const f of files) {
    if (filter && !filter(f.path)) continue;
    if (total + f.size > maxBytes) break;
    out.push({ path: f.path, content: await fs.readFile(path.join(root, f.path), 'utf8') });
    total += f.size;
  }
  return out;
}

export async function copyDir(src: string, dest: string) {
  await fs.rm(dest, { recursive: true, force: true });
  await fs.cp(src, dest, { recursive: true, dereference: false, verbatimSymlinks: true });
}
