#!/usr/bin/env node
/**
 * Starts a complete, self-contained CodeMind stack for end-to-end tests:
 *   MongoDB (mongodb-memory-server) · AI engine (uvicorn, deterministic mock LLM) · API (tsx) · Web (next dev)
 * Prints "E2E_STACK_READY" once every service is healthy; stops everything on SIGINT/SIGTERM.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'apps/api/package.json'));
const { MongoMemoryServer } = require('mongodb-memory-server');

const PORTS = { engine: 8100, api: 4100, web: 3100 };
const TOKEN = 'e2e-service-token-0123456789abcdef';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codemind-e2e-'));
const children = [];

const engineDir = path.join(root, 'apps/ai-engine');
const python = [path.join(engineDir, '.venv/Scripts/python.exe'), path.join(engineDir, '.venv/bin/python')].find((p) => fs.existsSync(p)) ?? 'python';

function run(name, cmd, args, opts) {
  // Windows .cmd shims (tsx, next) can only be launched through a shell.
  const shell = process.platform === 'win32' && (cmd.endsWith('.cmd') || !path.isAbsolute(cmd));
  const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'], shell });
  const log = fs.createWriteStream(path.join(tmp, `${name}.log`));
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.on('exit', (code) => code && code !== 0 && console.error(`[e2e] ${name} exited with ${code}; see ${path.join(tmp, `${name}.log`)}`));
  children.push(child);
  return child;
}

async function waitFor(url, label, timeoutMs = 240_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch { /* not ready */ }
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error(`${label} did not become ready (${url}). Logs: ${tmp}`);
}

function shutdown() {
  for (const c of children) {
    try { c.kill(); } catch { /* ignore */ }
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const mongo = await MongoMemoryServer.create();
const fixtures = path.join(tmp, 'mock-llm.json');
fs.writeFileSync(fixtures, JSON.stringify({
  'directly as a MongoDB query': JSON.stringify({
    summary: 'Build the search filter from validated fields', explanation: 'Only string `status` and `origin` values are accepted, so operator objects such as `{"$ne": null}` are rejected.', risk: 'low',
    edits: [{ filePath: 'server/src/controllers/loadController.js', search: '  const loads = await Load.find(req.body);',
      replace: "  const { status, origin } = req.body;\n  const filter = {};\n  if (typeof status === 'string') filter.status = status;\n  if (typeof origin === 'string') filter.origin = origin;\n  const loads = await Load.find(filter);" }],
  }),
  'Framework: jest': JSON.stringify({
    tests: [{ title: 'rejects non-positive weight', description: 'Validation of weightKg', sourceFunction: 'createLoad', type: 'unit', expectedBehavior: 'Throws', edgeCases: ['0', '-5'], mocks: ['Load.create'] }],
    code: "jest.mock('../src/models/Load');\nconst { createLoad } = require('../src/services/loadService');\n\ndescribe('createLoad', () => {\n  it('rejects zero weight', async () => {\n    await expect(createLoad({ weightKg: 0 }, 'u1')).rejects.toThrow('weightKg must be positive');\n  });\n});\n",
    coverageGaps: ['updateStatus when load is missing'],
  }),
}));

run('ai-engine', python, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(PORTS.engine)], {
  cwd: engineDir,
  env: { ...process.env, NODE_ENV: 'test', LLM_PROVIDER: 'mock', EMBEDDING_PROVIDER: 'hash', QDRANT_URL: '', QDRANT_PATH: ':memory:',
    KEYWORD_INDEX_PATH: path.join(tmp, 'kw.sqlite'), AI_ENGINE_SERVICE_TOKEN: TOKEN, MOCK_LLM_FIXTURES: fixtures },
});
await waitFor(`http://127.0.0.1:${PORTS.engine}/health/live`, 'AI engine');

const tsx = path.join(root, 'node_modules/.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
run('api', tsx, ['src/index.ts'], {
  cwd: path.join(root, 'apps/api'),
  shell: process.platform === 'win32',
  env: { ...process.env, NODE_ENV: 'development', PORT: String(PORTS.api), MONGODB_URI: `${mongo.getUri()}codemind_e2e`, REDIS_URL: '',
    AI_ENGINE_URL: `http://127.0.0.1:${PORTS.engine}`, AI_ENGINE_SERVICE_TOKEN: TOKEN, WEB_URL: `http://localhost:${PORTS.web}`, API_URL: `http://localhost:${PORTS.api}`,
    WORKSPACE_DIR: path.join(tmp, 'workspaces'), STORAGE_LOCAL_DIR: path.join(tmp, 'storage'), LOG_LEVEL: 'warn', GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '', SMTP_HOST: '' },
});
await waitFor(`http://127.0.0.1:${PORTS.api}/health/live`, 'API');

const next = path.join(root, 'node_modules/.bin', process.platform === 'win32' ? 'next.cmd' : 'next');
run('web', next, ['dev', '-p', String(PORTS.web)], {
  cwd: path.join(root, 'apps/web'),
  shell: process.platform === 'win32',
  env: { ...process.env, API_URL: `http://127.0.0.1:${PORTS.api}`, NEXT_TELEMETRY_DISABLED: '1' },
});
await waitFor(`http://localhost:${PORTS.web}/login`, 'Web');

console.log(`E2E_STACK_READY logs=${tmp}`);
setInterval(() => {}, 1 << 30);
