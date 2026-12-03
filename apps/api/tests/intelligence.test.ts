import { beforeAll, describe, expect, it } from 'vitest';
import { Finding } from '../src/models';
import { Client, drain, signup, uploadSample } from './helpers';

function sse(text: string) {
  return text.replace(/\r\n/g, '\n').split('\n\n').filter(Boolean).map((block) => {
    const event = block.match(/^event: (.+)$/m)?.[1];
    const data = block.match(/^data: (.+)$/m)?.[1];
    return { event, data: data ? JSON.parse(data) : null };
  });
}

describe('AI assistant, scans, impact, graph', () => {
  let client: Client;
  let repoId: string;

  beforeAll(async () => {
    const s = await signup();
    client = s.client;
    repoId = await uploadSample(client, s.orgId);
  });

  it('streams a grounded chat answer with citations and persists the conversation', async () => {
    const res = await client.post('/api/v1/ai/chat', { repositoryId: repoId, message: 'How does user authentication work?' });
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const events = sse(res.text);
    const meta = events.find((e) => e.event === 'meta')!.data;
    expect(meta.citations.some((c: { filePath: string }) => c.filePath === 'server/src/middleware/auth.js')).toBe(true);
    expect(events.filter((e) => e.event === 'token').length).toBeGreaterThan(3);
    const done = events.find((e) => e.event === 'done')!.data;
    expect(done.citations.length).toBeGreaterThan(0);
    for (const c of done.citations) expect(c.startLine).toBeGreaterThan(0);
    const conv = await client.get(`/api/v1/ai/conversations/${done.conversationId}`);
    expect(conv.body.data.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    expect(conv.body.data.messages[1].citations.length).toBe(done.citations.length);
    const exported = await client.get(`/api/v1/ai/conversations/${done.conversationId}/export`);
    expect(exported.text).toContain('**Sources**');
  });

  it('runs a security scan, stores findings with evidence labels, and dedupes repeat scans', async () => {
    const start = await client.post('/api/v1/analysis/security', { repositoryId: repoId, useLlm: false });
    expect(start.status).toBe(202);
    await drain();
    const scan = await client.get(`/api/v1/analysis/scans/${start.body.data.scanId}`);
    expect(scan.body.data.status).toBe('completed');
    const first = await Finding.countDocuments({ repositoryId: repoId, kind: 'security' });
    expect(first).toBeGreaterThan(5);
    const list = await client.get(`/api/v1/analysis/findings?repositoryId=${repoId}&kind=security&severity=high,critical`);
    expect(list.body.data.every((f: { severity: string }) => ['high', 'critical'].includes(f.severity))).toBe(true);
    expect(list.body.data[0]).toMatchObject({ evidenceType: expect.stringMatching(/static_analysis|verified/) });
    expect(list.body.data.some((f: { ruleId: string; filePath: string }) => f.ruleId === 'sec.nosql-injection' && f.filePath.endsWith('loadController.js'))).toBe(true);

    await client.post('/api/v1/analysis/security', { repositoryId: repoId, useLlm: false });
    await drain();
    expect(await Finding.countDocuments({ repositoryId: repoId, kind: 'security' })).toBe(first);
    const scans = await client.get(`/api/v1/analysis/scans?repositoryId=${repoId}&kind=security`);
    expect(scans.body.data[0].counts).toMatchObject({ new: 0, existing: first });
  });

  it('manages finding lifecycle: ignore requires reason, resolved → regressed on re-detection', async () => {
    const f = await Finding.findOne({ repositoryId: repoId, ruleId: 'sec.weak-hash' }).lean();
    expect((await client.patch(`/api/v1/analysis/findings/${f!._id}`, { status: 'ignored' })).status).toBe(400);
    expect((await client.patch(`/api/v1/analysis/findings/${f!._id}`, { status: 'ignored', reason: 'Legacy checksum, not a password' })).status).toBe(200);
    const g = await Finding.findOne({ repositoryId: repoId, ruleId: 'sec.cors-wildcard' }).lean();
    await client.patch(`/api/v1/analysis/findings/${g!._id}`, { status: 'resolved' });
    await client.post('/api/v1/analysis/security', { repositoryId: repoId, useLlm: false });
    await drain();
    expect((await Finding.findById(f!._id).lean())!.status).toBe('ignored'); // user decision respected
    const regressed = await Finding.findById(g!._id).lean();
    expect(regressed).toMatchObject({ status: 'open', regressed: true });
  });

  it('exports findings as CSV and Markdown', async () => {
    const csv = await client.get(`/api/v1/analysis/findings/export?repositoryId=${repoId}&format=csv`);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.split('\n')[0]).toContain('severity');
    const md = await client.get(`/api/v1/analysis/findings/export?repositoryId=${repoId}&format=md`);
    expect(md.text).toContain('# CodeMind AI findings report');
  });

  it('runs bug and performance scans', async () => {
    await client.post('/api/v1/analysis/bugs', { repositoryId: repoId, useLlm: false });
    await client.post('/api/v1/analysis/performance', { repositoryId: repoId, useLlm: false });
    await drain();
    expect(await Finding.exists({ repositoryId: repoId, ruleId: 'bug.async-foreach' })).toBeTruthy();
    expect(await Finding.exists({ repositoryId: repoId, ruleId: 'perf.n-plus-one' })).toBeTruthy();
    const summary = await client.get(`/api/v1/analysis/findings/summary?repositoryId=${repoId}`);
    expect(summary.body.data.bySeverity.length).toBeGreaterThan(0);
  });

  it('computes impact analysis with an explained score', async () => {
    const res = await client.post('/api/v1/analysis/impact', { repositoryId: repoId, target: 'model:Load', change: 'Change status from String to enum' });
    expect(res.status).toBe(200);
    expect(res.body.data.affectedEndpoints.map((e: { label: string }) => e.label)).toContain('POST /api/loads');
    expect(res.body.data.formula).toMatch(/not a probability/);
    expect(res.body.data.narrative).toMatch(/^\[mock-llm\]/);
    const missing = await client.post('/api/v1/analysis/impact', { repositoryId: repoId, target: 'model:DoesNotExist' });
    expect(missing.status).toBe(404);
  });

  it('serves architecture graph and dependency traces', async () => {
    const arch = await client.get(`/api/v1/analysis/architecture?repositoryId=${repoId}`);
    expect(arch.body.data.nodes.some((n: { type: string }) => n.type === 'api')).toBe(true);
    expect(arch.body.data.edges.length).toBeGreaterThan(5);
    const trace = await client.get(`/api/v1/analysis/dependencies/trace?repositoryId=${repoId}&nodeId=${encodeURIComponent('api:POST /api/loads')}&direction=out`);
    const labels = trace.body.data.nodes.map((n: { label: string }) => n.label);
    expect(labels).toEqual(expect.arrayContaining(['createLoad', 'Load']));
    const summary = await client.get(`/api/v1/analysis/dependencies/summary?repositoryId=${repoId}`);
    expect(summary.body.data.external.find((e: { name: string }) => e.name === 'express').version).toBe('4.17.1');
  });

  it('generates documentation without leaking secrets', async () => {
    const res = await client.post('/api/v1/documentation/generate', { repositoryId: repoId, docType: 'api' });
    expect(res.status).toBe(201);
    expect(res.body.data.markdown).toContain('/api/loads/search');
    expect(res.body.data.markdown).not.toContain('super-secret-signing-key');
    const exp = await client.get(`/api/v1/documentation/${res.body.data.id}/export`);
    expect(exp.headers['content-disposition']).toMatch(/API\.md/);
  });

  it('dashboard metrics come from the database', async () => {
    const d = await client.get('/api/v1/dashboard/overview');
    expect(d.body.data.totals.repositories).toBe(1);
    expect(d.body.data.totals.vulnerabilities).toBe(await Finding.countDocuments({ repositoryId: repoId, kind: 'security', status: 'open' }));
    expect(d.body.data.totals.indexedFiles).toBeGreaterThan(10);
    expect(d.body.data.usage.requests).toBeGreaterThan(0);
  });
});
