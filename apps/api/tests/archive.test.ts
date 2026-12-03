import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyPath, resolveInside, safeExtractZip } from '../src/services/archive';
import { decrypt, encrypt } from '../src/utils/crypto';
import { zipFrom } from './helpers';

/** Builds a ZIP whose central directory contains an arbitrary (malicious) entry name. */
function rawZip(name: string, content = 'pwned'): Buffer {
  const data = Buffer.from(content);
  const nameBuf = Buffer.from(name);
  const crc = (() => {
    let c, crcVal = 0 ^ -1;
    for (const b of data) {
      c = (crcVal ^ b) & 0xff;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
      crcVal = (crcVal >>> 8) ^ c;
    }
    return (crcVal ^ -1) >>> 0;
  })();
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28);
  const localPart = Buffer.concat([local, nameBuf, data]);
  const centralPart = Buffer.concat([central, nameBuf]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(centralPart.length, 12); end.writeUInt32LE(localPart.length, 16);
  return Buffer.concat([localPart, centralPart, end]);
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cm-zip-'));

describe('safe archive extraction', () => {
  it('extracts normal archives, strips the top-level folder and filters irrelevant files', async () => {
    const zip = await zipFrom({
      'src/index.js': 'console.log(1)', 'node_modules/x/index.js': 'x', 'dist/out.js': 'x', 'logo.png': 'x', '.env': 'SECRET=1',
      '.env.example': 'SECRET=', 'package-lock.json': '{}',
    }, { prefix: 'repo-abc123/' });
    const dir = tmp();
    const stats = await safeExtractZip(zip, dir);
    expect(stats.rootPrefix).toBe('repo-abc123/');
    expect(fs.existsSync(path.join(dir, 'src/index.js'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.env.example'))).toBe(true);
    for (const p of ['node_modules', 'dist', 'logo.png', '.env', 'package-lock.json']) expect(fs.existsSync(path.join(dir, p))).toBe(false);
    expect(stats.skipped).toMatchObject({ 'ignored-dir': 2, binary: 1, sensitive: 1, lockfile: 1 });
  });

  it.each(['../evil.js', '../../etc/passwd', 'a/../../evil.js', '/abs/evil.js', 'C:/Windows/evil.js'])('rejects path traversal entry %s', async (name) => {
    const dir = tmp();
    await expect(safeExtractZip(rawZip(name), dir)).rejects.toMatchObject({ code: 'UNSAFE_ARCHIVE' });
    expect(fs.existsSync(path.join(dir, '..', 'evil.js'))).toBe(false);
  });

  it('rejects non-zip data', async () => {
    await expect(safeExtractZip(Buffer.from('not a zip at all'), tmp())).rejects.toMatchObject({ code: 'INVALID_ARCHIVE' });
  });

  it('skips binary content even with a source extension', async () => {
    const zip = await zipFrom({ 'src/a.js': 'ok', 'src/b.js': 'bin\u0000ary' });
    const dir = tmp();
    const stats = await safeExtractZip(zip, dir);
    expect(stats.extracted).toBe(1);
    expect(stats.skipped.binary).toBe(1);
  });

  it('classifies paths', () => {
    expect(classifyPath('src/app.ts', 100).include).toBe(true);
    expect(classifyPath('a/node_modules/b.js', 100).reason).toBe('ignored-dir');
    expect(classifyPath('keys/server.pem', 100).reason).toBe('sensitive');
    expect(classifyPath('big.js', 10 * 1024 * 1024).reason).toBe('too-large');
  });

  it('resolveInside blocks traversal', () => {
    expect(() => resolveInside('/srv/ws', '../etc/passwd')).toThrow();
    expect(resolveInside(path.resolve('/srv/ws'), 'src/a.js')).toBe(path.resolve('/srv/ws/src/a.js'));
  });
});

describe('token encryption at rest', () => {
  it('round-trips and detects tampering', () => {
    const c = encrypt('gho_secret_token');
    expect(c).not.toContain('gho_secret_token');
    expect(decrypt(c)).toBe('gho_secret_token');
    const parts = c.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decrypt(parts.join('.'))).toThrow();
  });
});
