import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * Starts real dependencies once for the whole API test run:
 *  - MongoDB (mongodb-memory-server, a real mongod binary)
 *  - the Python AI engine (uvicorn) with the deterministic mock LLM and hash embeddings
 */
const ENGINE_DIR = path.resolve(__dirname, '../../ai-engine');
const RUNTIME = path.resolve(__dirname, '.runtime.json');
const TOKEN = 'api-test-service-token-0123456789';

let mongo: MongoMemoryServer;
let engine: ChildProcess;

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });
}

function pythonBin() {
  const win = path.join(ENGINE_DIR, '.venv', 'Scripts', 'python.exe');
  const nix = path.join(ENGINE_DIR, '.venv', 'bin', 'python');
  if (fs.existsSync(win)) return win;
  if (fs.existsSync(nix)) return nix;
  return process.env.PYTHON ?? 'python';
}

async function waitFor(url: string, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`AI engine did not become ready at ${url}`);
}

export async function setup() {
  mongo = await MongoMemoryServer.create();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codemind-api-test-'));
  const fixtures = path.join(tmp, 'mock-llm.json');
  fs.writeFileSync(fixtures, JSON.stringify({
    // Patch generation for the NoSQL-injection finding in the sample repo
    'directly as a MongoDB query': JSON.stringify({
      summary: 'Build the search filter from validated fields', explanation: 'Only status and origin are accepted, as strings, so operator objects are rejected.', risk: 'low',
      edits: [{ filePath: 'server/src/controllers/loadController.js', search: '  const loads = await Load.find(req.body);',
        replace: '  const { status, origin } = req.body;\n  const filter = {};\n  if (typeof status === \'string\') filter.status = status;\n  if (typeof origin === \'string\') filter.origin = origin;\n  const loads = await Load.find(filter);' }],
      testCode: "it('rejects operator injection', () => {});", testFilePath: 'server/tests/searchLoads.test.js',
    }),
    // Test generation
    'Framework: jest': JSON.stringify({
      tests: [{ title: 'createLoad rejects non-positive weight', description: 'validation', sourceFunction: 'createLoad', type: 'unit', expectedBehavior: 'throws', edgeCases: ['0', '-1'], mocks: ['Load.create'] }],
      code: "jest.mock('../src/models/Load');\nconst { createLoad } = require('../src/services/loadService');\n\ndescribe('createLoad', () => {\n  it('rejects zero weight', async () => {\n    await expect(createLoad({ weightKg: 0 }, 'u1')).rejects.toThrow();\n  });\n});\n",
      coverageGaps: ['updateStatus null load'],
    }),
  }));
  const port = await freePort();
  engine = spawn(pythonBin(), ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: ENGINE_DIR,
    env: {
      ...process.env, NODE_ENV: 'test', LLM_PROVIDER: 'mock', EMBEDDING_PROVIDER: 'hash', QDRANT_URL: '', QDRANT_PATH: ':memory:',
      KEYWORD_INDEX_PATH: path.join(tmp, 'kw.sqlite'), AI_ENGINE_SERVICE_TOKEN: TOKEN, MOCK_LLM_FIXTURES: fixtures, RERANKER: 'lexical',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  engine.stderr?.on('data', (d) => (stderr = (stderr + d.toString()).slice(-4000)));
  try {
    await waitFor(`http://127.0.0.1:${port}/health/live`, 60_000);
  } catch (e) {
    engine.kill();
    throw new Error(`${(e as Error).message}\n${stderr}`);
  }
  fs.writeFileSync(RUNTIME, JSON.stringify({ mongoUri: mongo.getUri(), aiUrl: `http://127.0.0.1:${port}`, token: TOKEN, tmp }));
}

export async function teardown() {
  engine?.kill();
  await mongo?.stop();
  fs.rmSync(RUNTIME, { force: true });
}
