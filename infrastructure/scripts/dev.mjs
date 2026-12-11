#!/usr/bin/env node
/**
 * One-command local development: `npm run dev`
 *   MongoDB  · uses MONGODB_URI if set (or a local mongod on :27017); otherwise starts a bundled
 *              MongoDB whose data persists in ./data/mongo
 *   AI engine (uvicorn :8000) · API (tsx watch :4000) · Web (next dev :3000)
 * All output is shown in this one terminal with a [service] prefix. Ctrl+C stops everything.
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const isWin = process.platform === 'win32';
const children = [];
const COLORS = { mongo: 32, 'ai-engine': 35, api: 36, web: 33 };

// ---- .env (only to find MONGODB_URI; each service loads .env itself) ----
const envFile = path.join(root, '.env');
const dotenv = {};
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) dotenv[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
}

function log(name, text) {
  const tag = `\x1b[${COLORS[name] ?? 37}m[${name}]\x1b[0m`;
  for (const line of String(text).split(/\r?\n/)) if (line.trim()) console.log(`${tag} ${line}`);
}

function run(name, cmd, args, opts) {
  const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'], shell: isWin });
  child.stdout.on('data', (d) => log(name, d));
  child.stderr.on('data', (d) => log(name, d));
  child.on('exit', (code) => { if (!stopping) log(name, `exited with code ${code}`); });
  children.push(child);
  return child;
}

function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = net.connect({ port, host });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.setTimeout(1000, () => { s.destroy(); resolve(false); });
  });
}

async function waitFor(url, label, timeoutMs = 300_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* not ready yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${label} did not start (${url}). Check its [${label}] lines above.`);
}

let stopping = false;
let mongoServer;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log('\nStopping all services...');
  for (const c of children) {
    try {
      if (isWin) execSync(`taskkill /pid ${c.pid} /T /F`, { stdio: 'ignore' });
      else c.kill('SIGTERM');
    } catch { /* already gone */ }
  }
  if (mongoServer) await mongoServer.stop({ doCleanup: false }).catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Only one copy may run: two Next.js dev servers sharing apps/web/.next corrupt it.
const lockFile = path.join(root, 'data/dev.lock');
fs.mkdirSync(path.dirname(lockFile), { recursive: true });
if (fs.existsSync(lockFile)) {
  const pid = Number(fs.readFileSync(lockFile, 'utf8'));
  let alive = false;
  try { process.kill(pid, 0); alive = true; } catch { /* stale lock */ }
  if (alive) {
    console.error(`CodeMind is already running (process ${pid}) in another terminal. Use that one, or stop it with Ctrl+C first.`);
    process.exit(1);
  }
}
fs.writeFileSync(lockFile, String(process.pid));
process.on('exit', () => { try { if (fs.readFileSync(lockFile, 'utf8') === String(process.pid)) fs.unlinkSync(lockFile); } catch { /* ignore */ } });

// Use the default ports when free; otherwise take the next free one (other projects may be running).
async function freePort(preferred, label) {
  for (let p = preferred; p < preferred + 50; p++) {
    if (!(await portOpen(p)) && !(await portOpen(p, '::1').catch(() => false))) {
      if (p !== preferred) console.log(`Port ${preferred} is busy, so ${label} will use port ${p}.`);
      return p;
    }
  }
  throw new Error(`No free port found near ${preferred} for ${label}.`);
}
const PORTS = {
  engine: await freePort(8000, 'the AI engine'),
  api: await freePort(4000, 'the API'),
  web: await freePort(3000, 'the web app'),
};

// ---- MongoDB ----
let mongoUri = process.env.MONGODB_URI || dotenv.MONGODB_URI;
if (mongoUri) {
  log('mongo', `using MONGODB_URI from .env`);
} else if (await portOpen(27017)) {
  mongoUri = 'mongodb://localhost:27017/codemind';
  log('mongo', 'using local MongoDB on port 27017');
} else {
  const require = createRequire(path.join(root, 'apps/api/package.json'));
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const dbPath = path.join(root, 'data/mongo');
  fs.mkdirSync(dbPath, { recursive: true });
  log('mongo', 'no MongoDB found, starting bundled MongoDB (data kept in data/mongo)...');
  mongoServer = await MongoMemoryServer.create({ instance: { dbPath, storageEngine: 'wiredTiger', port: 27018 } });
  mongoUri = `${mongoServer.getUri()}codemind`;
  log('mongo', `ready at ${mongoServer.getUri()}`);
}

// ---- AI engine ----
const engineDir = path.join(root, 'apps/ai-engine');
const python = [path.join(engineDir, '.venv/Scripts/python.exe'), path.join(engineDir, '.venv/bin/python')].find((p) => fs.existsSync(p));
if (!python) {
  console.error('AI engine Python environment not found. Create it first (see README: "Local development without Docker").');
  await shutdown();
}
run('ai-engine', `"${python}"`, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(PORTS.engine)], { cwd: engineDir, env: process.env });

// ---- API ----
run('api', 'npm', ['run', 'dev'], {
  cwd: path.join(root, 'apps/api'),
  env: { ...process.env, MONGODB_URI: mongoUri, PORT: String(PORTS.api), AI_ENGINE_URL: `http://127.0.0.1:${PORTS.engine}`,
    WEB_URL: `http://localhost:${PORTS.web}`, API_URL: `http://localhost:${PORTS.api}` },
});

// ---- Web ----
run('web', 'npx', ['next', 'dev', '-p', String(PORTS.web)], {
  cwd: path.join(root, 'apps/web'),
  env: { ...process.env, API_URL: `http://127.0.0.1:${PORTS.api}`, NEXT_TELEMETRY_DISABLED: '1' },
});

try {
  await waitFor(`http://127.0.0.1:${PORTS.engine}/health/live`, 'ai-engine');
  await waitFor(`http://127.0.0.1:${PORTS.api}/health/live`, 'api');
  await waitFor(`http://localhost:${PORTS.web}/login`, 'web');
  console.log(`\n\x1b[1;32m  CodeMind AI is running:  http://localhost:${PORTS.web}\x1b[0m`);
  console.log(`  API docs:                http://localhost:${PORTS.api}/api/docs`);
  console.log('  Press Ctrl+C to stop everything.\n');
} catch (err) {
  console.error(String(err.message ?? err));
  await shutdown();
}
