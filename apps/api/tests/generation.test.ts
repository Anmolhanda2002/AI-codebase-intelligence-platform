import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CodePatch, Finding } from '../src/models';
import { branchWorkspace, patchWorkspace } from '../src/services/workspace';
import { Client, drain, signup, uploadSample } from './helpers';

describe('patches & test generation', () => {
  let client: Client;
  let repoId: string;
  let findingId: string;

  beforeAll(async () => {
    const s = await signup();
    client = s.client;
    repoId = await uploadSample(client, s.orgId);
    await client.post('/api/v1/analysis/security', { repositoryId: repoId, useLlm: false });
    await drain();
    findingId = String((await Finding.findOne({ repositoryId: repoId, ruleId: 'sec.nosql-injection' }).lean())!._id);
  });

  it('proposes, approves and applies a patch in an isolated workspace without touching the original', async () => {
    const gen = await client.post('/api/v1/patches/generate', { findingId });
    expect(gen.status).toBe(201);
    const patch = gen.body.data;
    expect(patch.status).toBe('proposed');
    expect(patch.diff).toContain('-  const loads = await Load.find(req.body);');
    expect(patch.staticChecks[0].ok).toBe(true);

    expect((await client.post(`/api/v1/patches/${patch._id}/apply`)).status).toBe(409); // must be approved first
    expect((await client.post(`/api/v1/patches/${patch._id}/approve`)).body.data.status).toBe('approved');
    const applied = await client.post(`/api/v1/patches/${patch._id}/apply`);
    expect(applied.body.data.status).toBe('applied');
    expect(applied.body.data.testRun.status).toBe('not_run'); // sandbox disabled → honestly reported

    const original = fs.readFileSync(path.join(branchWorkspace(repoId, 'main'), 'server/src/controllers/loadController.js'), 'utf8');
    const isolated = fs.readFileSync(path.join(patchWorkspace(patch._id), 'server/src/controllers/loadController.js'), 'utf8');
    expect(original).toContain('Load.find(req.body)');
    expect(isolated).not.toContain('Load.find(req.body)');

    const exp = await client.get(`/api/v1/patches/${patch._id}/export`);
    expect(exp.text).toContain('--- a/server/src/controllers/loadController.js');

    const rb = await client.post(`/api/v1/patches/${patch._id}/rollback`);
    expect(rb.body.data.status).toBe('rolled_back');
    expect(fs.readFileSync(path.join(patchWorkspace(patch._id), 'server/src/controllers/loadController.js'), 'utf8')).toBe(original);
    const history = (await CodePatch.findById(patch._id).lean())!.history.map((h) => h.action);
    expect(history).toEqual(['proposed', 'approved', 'applied', 'rolled_back']);
  });

  it('requires explicit confirmation and a GitHub repository to open a pull request', async () => {
    const gen = await client.post('/api/v1/patches/generate', { findingId });
    await client.post(`/api/v1/patches/${gen.body.data._id}/approve`);
    expect((await client.post(`/api/v1/patches/${gen.body.data._id}/pull-request`, {})).status).toBe(400);
    const res = await client.post(`/api/v1/patches/${gen.body.data._id}/pull-request`, { confirm: true });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/GitHub repositories/);
  });

  it('generates tests in the detected framework, allows editing, and never overwrites originals', async () => {
    const gen = await client.post('/api/v1/tests/generate', { repositoryId: repoId, filePath: 'server/src/services/loadService.js', symbol: 'createLoad' });
    expect(gen.status).toBe(201);
    const t = gen.body.data;
    expect(t.framework).toBe('jest');
    expect(t.testFilePath).toBe('server/tests/loadService.test.js');
    expect(t.code).toContain("describe('createLoad'");
    const edited = await client.patch(`/api/v1/tests/${t._id}`, { code: `${t.code}\n// reviewed` });
    expect(edited.body.data.code).toContain('// reviewed');
    expect((await client.post(`/api/v1/tests/${t._id}/apply`)).status).toBe(400); // must approve first
    await client.post(`/api/v1/tests/${t._id}/approve`);
    const applied = await client.post(`/api/v1/tests/${t._id}/apply`);
    expect(applied.status).toBe(200);
    const originalTest = fs.readFileSync(path.join(branchWorkspace(repoId, 'main'), 'server/tests/loadService.test.js'), 'utf8');
    expect(originalTest).not.toContain('// reviewed');
    const run = await client.post(`/api/v1/tests/${t._id}/run`);
    expect(run.status).toBe(424);
    expect(run.body.error.code).toBe('SANDBOX_UNAVAILABLE');
    const dl = await client.get(`/api/v1/tests/${t._id}/download`);
    expect(dl.text).toContain('// reviewed');
  });

  it('reports static coverage gaps', async () => {
    const res = await client.get(`/api/v1/tests/coverage-gaps?repositoryId=${repoId}`);
    const symbols = res.body.data.gaps.map((g: { symbol: string }) => g.symbol);
    expect(symbols).toContain('listLoadsWithCarriers');
    expect(symbols).not.toContain('createLoad');
    expect(res.body.data.note).toMatch(/Not measured coverage/);
  });
});

describe('GitHub webhook', () => {
  const sign = (body: string) => `sha256=${crypto.createHmac('sha256', 'webhook-test-secret').update(body).digest('hex')}`;

  it('rejects invalid signatures and accepts valid ones', async () => {
    const c = new Client();
    const body = JSON.stringify({ ref: 'refs/heads/main', after: 'abc', repository: { id: 999, full_name: 'a/b' } });
    const bad = await c.agent.post('/api/v1/webhooks/github').set('content-type', 'application/json').set('x-github-event', 'push').set('x-hub-signature-256', 'sha256=deadbeef').send(body);
    expect(bad.status).toBe(401);
    const good = await c.agent.post('/api/v1/webhooks/github').set('content-type', 'application/json').set('x-github-event', 'push').set('x-hub-signature-256', sign(body)).send(body);
    expect(good.status).toBe(202);
    expect(good.body.data.queued).toBe(0);
  });
});
