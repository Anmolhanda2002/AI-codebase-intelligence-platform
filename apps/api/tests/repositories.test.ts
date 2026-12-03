import { beforeAll, describe, expect, it } from 'vitest';
import { CodeSymbol, DependencyEdge, IndexedFile, RepositoryIndex } from '../src/models';
import { Client, drain, fixtureFiles, signup, uploadSample, zipFrom } from './helpers';

describe('repository upload & indexing pipeline', () => {
  let client: Client;
  let orgId: string;
  let repoId: string;

  beforeAll(async () => {
    ({ client, orgId } = await signup());
    repoId = await uploadSample(client, orgId);
  });

  it('completes all indexing stages and stores files, symbols and graph', async () => {
    const status = await client.get(`/api/v1/repositories/${repoId}/index-status`);
    expect(status.body.data.status).toBe('completed');
    expect(status.body.data.progress).toBe(100);
    const stageStates = Object.fromEntries(status.body.data.stages.map((s: { name: string; status: string }) => [s.name, s.status]));
    expect(stageStates).toMatchObject({ parsing: 'done', graph: 'done', complete: 'done', history: 'skipped' });
    expect(await IndexedFile.countDocuments({ repositoryId: repoId })).toBe(Object.keys(fixtureFiles()).length);
    expect(await CodeSymbol.exists({ repositoryId: repoId, name: 'listLoadsWithCarriers' })).toBeTruthy();
    expect(await DependencyEdge.exists({ repositoryId: repoId, type: 'USES_MODEL', target: 'model:Load' })).toBeTruthy();
    const repo = await client.get(`/api/v1/repositories/${repoId}`);
    expect(repo.body.data.repository).toMatchObject({ status: 'ready', provider: 'upload' });
    expect(repo.body.data.repository.stats.endpoints).toBe(7);
    expect(repo.body.data.repository.archiveKey).toBeUndefined();
  });

  it('lists repositories with pagination', async () => {
    const res = await client.get('/api/v1/repositories?page=1&pageSize=5');
    expect(res.body.meta).toMatchObject({ page: 1, pageSize: 5, total: 1 });
    expect(res.body.data[0].latestIndex.status).toBe('completed');
  });

  it('serves file content and symbols from the indexed snapshot', async () => {
    const f = await client.get(`/api/v1/repositories/${repoId}/files/content?path=server/src/models/Load.js`);
    expect(f.body.data.content).toContain("mongoose.model('Load'");
    const syms = await client.get(`/api/v1/repositories/${repoId}/symbols?q=Load`);
    expect(syms.body.data.some((s: { nodeId: string }) => s.nodeId === 'model:Load')).toBe(true);
  });

  it('rejects path traversal and unknown files in the file viewer', async () => {
    expect((await client.get(`/api/v1/repositories/${repoId}/files/content?path=../../../../etc/passwd`)).status).toBe(404);
    expect((await client.get(`/api/v1/repositories/${repoId}/files/content?path=nope.js`)).status).toBe(404);
  });

  it('re-indexing an unchanged snapshot is idempotent (no duplicate work)', async () => {
    const res = await client.post(`/api/v1/repositories/${repoId}/index`, {});
    expect(res.status).toBe(202);
    await drain();
    const idx = await RepositoryIndex.findById(res.body.data.indexId).lean();
    expect(idx!.status).toBe('completed');
    expect(idx!.logs.some((l) => /already indexed/.test(l.message ?? ''))).toBe(true);
  });

  it('forced re-index reuses embeddings for unchanged chunks', async () => {
    const res = await client.post(`/api/v1/repositories/${repoId}/index`, { force: true });
    await drain();
    const idx = await RepositoryIndex.findById(res.body.data.indexId).lean();
    expect(idx!.status).toBe('completed');
    expect((idx!.stats as { embedded: number; reused: number }).embedded).toBe(0);
    expect((idx!.stats as { reused: number }).reused).toBeGreaterThan(0);
  });

  it('rejects non-zip uploads', async () => {
    const res = await client.upload('/api/v1/repositories/upload', Buffer.from('hello'), 'evil.zip', { organizationId: orgId });
    expect(res.status).toBe(400);
    const wrongExt = await client.upload('/api/v1/repositories/upload', Buffer.from('PK\u0003\u0004'), 'evil.exe', { organizationId: orgId });
    expect(wrongExt.status).toBe(400);
  });

  it('marks indexing failed (not complete) for an archive with no source files', async () => {
    const zip = await zipFrom({ 'image.png': 'x', 'node_modules/a.js': 'x' });
    const res = await client.upload('/api/v1/repositories/upload', zip, 'empty.zip', { organizationId: orgId, name: 'empty' });
    await drain();
    const idx = await RepositoryIndex.findById(res.body.data.indexId).lean();
    expect(idx!.status).toBe('failed');
    expect(idx!.error?.code).toBe('NO_SOURCE_FILES');
  });

  it('deletes a repository and its derived data', async () => {
    const zip = await zipFrom({ 'a.js': 'function a() { return 1 }\nmodule.exports = { a };' });
    const up = await client.upload('/api/v1/repositories/upload', zip, 'tmp.zip', { organizationId: orgId, name: 'tmp' });
    await drain();
    const id = up.body.data.repository._id;
    expect((await client.delete(`/api/v1/repositories/${id}`)).status).toBe(200);
    expect((await client.get(`/api/v1/repositories/${id}`)).status).toBe(404);
    expect(await IndexedFile.countDocuments({ repositoryId: id })).toBe(0);
  });
});
