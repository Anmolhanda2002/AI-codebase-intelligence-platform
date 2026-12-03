import fs from 'node:fs/promises';
import path from 'node:path';
import yauzl from 'yauzl';
import { env } from '../config/env';
import { AppError } from '../utils/errors';

export const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', 'coverage', '.venv', 'venv', 'env', '__pycache__',
  '.pytest_cache', '.mypy_cache', 'target', 'vendor', '.idea', '.vscode', '.turbo', '.cache', 'bower_components',
  '.gradle', 'bin', 'obj', '.terraform', '.serverless', 'storybook-static', '.svelte-kit', '.parcel-cache',
]);

const BINARY_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.psd', '.svgz', '.pdf', '.zip', '.gz', '.tgz', '.rar', '.7z',
  '.jar', '.war', '.class', '.exe', '.dll', '.so', '.dylib', '.bin', '.o', '.a', '.lib', '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.mp4', '.mov', '.avi', '.webm', '.wav', '.flac', '.ogg', '.sqlite', '.db', '.pyc', '.pyo', '.wasm', '.map', '.lock',
  '.min.js', '.min.css', '.parquet', '.pkl', '.h5', '.onnx', '.pt', '.ckpt', '.npy', '.iso', '.dmg', '.deb', '.rpm',
]);
const IGNORED_FILES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'poetry.lock', 'Cargo.lock', 'composer.lock', 'Gemfile.lock', '.DS_Store']);
const SENSITIVE_FILES = /(^|\/)(\.env(\.[\w-]+)?|id_rsa|id_ed25519|.*\.pem|.*\.key|.*\.p12|.*\.pfx|credentials\.json)$/i;

export interface FileFilterResult {
  include: boolean;
  reason?: 'ignored-dir' | 'binary' | 'lockfile' | 'too-large' | 'sensitive';
}

/** Decides whether a repository file should be indexed. `.env.example` style files are kept; real .env files are not. */
export function classifyPath(relPath: string, size: number): FileFilterResult {
  const parts = relPath.split('/');
  if (parts.some((p) => IGNORED_DIRS.has(p))) return { include: false, reason: 'ignored-dir' };
  const name = parts[parts.length - 1];
  if (IGNORED_FILES.has(name)) return { include: false, reason: 'lockfile' };
  if (SENSITIVE_FILES.test(relPath) && !/\.(example|sample|template)$/i.test(name)) return { include: false, reason: 'sensitive' };
  const lower = name.toLowerCase();
  if ([...BINARY_EXT].some((ext) => lower.endsWith(ext))) return { include: false, reason: 'binary' };
  if (size > env.MAX_FILE_KB * 1024) return { include: false, reason: 'too-large' };
  return { include: true };
}

export function looksBinary(buf: Buffer): boolean {
  const sample = buf.subarray(0, 8000);
  return sample.includes(0);
}

/** yauzl itself rejects absolute and '..' entry names; surface those as unsafe rather than corrupt. */
function archiveError(err: Error | null): AppError {
  if (err && /invalid relative path|absolute path|invalid characters in fileName/i.test(err.message)) {
    return new AppError(400, 'UNSAFE_ARCHIVE', 'Archive contains an unsafe path');
  }
  return new AppError(400, 'INVALID_ARCHIVE', 'The file is not a valid ZIP archive');
}

export interface ExtractStats {
  extracted: number;
  skipped: Record<string, number>;
  totalBytes: number;
  rootPrefix: string;
}

/**
 * Safely extracts a ZIP archive:
 *  - rejects absolute paths, drive letters, '..' segments and anything resolving outside `dest` (zip-slip)
 *  - skips symlinks and special entries
 *  - enforces per-file, total uncompressed and entry-count limits (zip-bomb protection) while streaming
 *  - applies the index file filter so irrelevant/binary/secret files are never written
 *  - strips a single common top-level directory (GitHub zipballs wrap content in one)
 */
export async function safeExtractZip(zip: Buffer, dest: string): Promise<ExtractStats> {
  const maxTotal = env.MAX_EXTRACTED_MB * 1024 * 1024;
  const maxEntries = env.MAX_REPO_FILES * 4;
  const destAbs = path.resolve(dest);
  await fs.mkdir(destAbs, { recursive: true });

  const zipfile = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.fromBuffer(zip, { lazyEntries: true, validateEntrySizes: true, strictFileNames: false }, (err, zf) =>
      err || !zf ? reject(archiveError(err)) : resolve(zf)),
  );

  const entries: yauzl.Entry[] = [];
  await new Promise<void>((resolve, reject) => {
    zipfile.on('entry', (e: yauzl.Entry) => {
      entries.push(e);
      if (entries.length > maxEntries) {
        zipfile.close();
        reject(new AppError(413, 'ARCHIVE_TOO_MANY_ENTRIES', 'Archive contains too many entries'));
        return;
      }
      zipfile.readEntry();
    });
    zipfile.on('end', () => resolve());
    zipfile.on('error', (err: Error) => reject(archiveError(err)));
    zipfile.readEntry();
  });

  const fileNames = entries.filter((e) => !e.fileName.endsWith('/')).map((e) => e.fileName.replace(/\\/g, '/'));
  const firstSeg = fileNames[0]?.split('/')[0];
  const rootPrefix = firstSeg && fileNames.length > 0 && fileNames.every((n) => n.startsWith(`${firstSeg}/`)) ? `${firstSeg}/` : '';

  const stats: ExtractStats = { extracted: 0, skipped: {}, totalBytes: 0, rootPrefix };
  const skip = (r: string) => (stats.skipped[r] = (stats.skipped[r] ?? 0) + 1);

  // Re-open to stream entry contents.
  const zf2 = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.fromBuffer(zip, { lazyEntries: true, validateEntrySizes: true, strictFileNames: false }, (err, z) => (err || !z ? reject(err) : resolve(z))),
  );

  await new Promise<void>((resolve, reject) => {
    const fail = (e: unknown) => {
      zf2.close();
      reject(e);
    };
    zf2.on('error', () => fail(new AppError(400, 'INVALID_ARCHIVE', 'Corrupted ZIP archive')));
    zf2.on('end', () => resolve());
    zf2.on('entry', (entry: yauzl.Entry) => {
      const name = entry.fileName.replace(/\\/g, '/');
      const next = () => zf2.readEntry();
      if (name.endsWith('/')) return next();
      // Unix mode bits live in the high 16 bits of externalFileAttributes; 0o120000 = symlink.
      const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (mode === 0o120000) {
        skip('symlink');
        return next();
      }
      if (name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.split('/').includes('..') || name.includes('\0')) {
        return fail(new AppError(400, 'UNSAFE_ARCHIVE', `Archive contains an unsafe path: ${name.slice(0, 100)}`));
      }
      const rel = rootPrefix && name.startsWith(rootPrefix) ? name.slice(rootPrefix.length) : name;
      if (!rel) return next();
      const target = path.resolve(destAbs, rel);
      if (!target.startsWith(destAbs + path.sep)) return fail(new AppError(400, 'UNSAFE_ARCHIVE', 'Archive entry escapes the extraction directory'));
      const filter = classifyPath(rel, entry.uncompressedSize);
      if (!filter.include) {
        skip(filter.reason!);
        return next();
      }
      if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > 200 && entry.uncompressedSize > 1024 * 1024) {
        return fail(new AppError(413, 'ARCHIVE_BOMB', 'Archive compression ratio is suspicious'));
      }
      if (stats.extracted >= env.MAX_REPO_FILES) {
        skip('file-limit');
        return next();
      }
      zf2.openReadStream(entry, (err, stream) => {
        if (err || !stream) return fail(new AppError(400, 'INVALID_ARCHIVE', 'Could not read archive entry'));
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on('data', (c: Buffer) => {
          size += c.length;
          if (size > env.MAX_FILE_KB * 1024) stream.destroy(new Error('file too large'));
          else chunks.push(c);
        });
        stream.on('error', () => {
          skip('too-large');
          next();
        });
        stream.on('end', async () => {
          try {
            const buf = Buffer.concat(chunks);
            if (looksBinary(buf)) {
              skip('binary');
              return next();
            }
            stats.totalBytes += buf.length;
            if (stats.totalBytes > maxTotal) return fail(new AppError(413, 'REPO_TOO_LARGE', 'Extracted repository exceeds the size limit'));
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, buf, { mode: 0o644 });
            stats.extracted++;
            next();
          } catch (e) {
            fail(e);
          }
        });
      });
    });
    zf2.readEntry();
  });
  return stats;
}

/** Lists files (relative POSIX paths) under a directory, applying the index filter. */
export async function listWorkspaceFiles(root: string): Promise<{ path: string; size: number }[]> {
  const out: { path: string; size: number }[] = [];
  async function walk(dir: string) {
    for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
      if (ent.isSymbolicLink()) continue;
      const abs = path.join(dir, ent.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (ent.isDirectory()) {
        if (!IGNORED_DIRS.has(ent.name)) await walk(abs);
      } else if (ent.isFile()) {
        const st = await fs.stat(abs);
        if (classifyPath(rel, st.size).include) out.push({ path: rel, size: st.size });
      }
    }
  }
  await walk(root);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Resolves a user-supplied relative path inside a workspace, rejecting traversal. */
export function resolveInside(root: string, rel: string): string {
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(path.resolve(root) + path.sep)) throw new AppError(400, 'INVALID_PATH', 'Invalid file path');
  return abs;
}
