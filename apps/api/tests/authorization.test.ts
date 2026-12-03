import { beforeAll, describe, expect, it } from 'vitest';
import { Client, signup, uploadSample } from './helpers';

describe('authorization & data isolation', () => {
  let owner: Client;
  let ownerOrg: string;
  let repoId: string;
  let outsider: Client;

  beforeAll(async () => {
    ({ client: owner, orgId: ownerOrg } = await signup());
    repoId = await uploadSample(owner, ownerOrg);
    ({ client: outsider } = await signup());
  });

  it('hides other organizations\' repositories (404, not 403)', async () => {
    expect((await outsider.get(`/api/v1/repositories/${repoId}`)).status).toBe(404);
    expect((await outsider.get('/api/v1/repositories')).body.data).toHaveLength(0);
    expect((await outsider.get(`/api/v1/repositories/${repoId}/files/content?path=server/src/app.js`)).status).toBe(404);
  });

  it('prevents cross-tenant retrieval through the AI assistant', async () => {
    const res = await outsider.post('/api/v1/ai/chat', { repositoryId: repoId, message: 'How does auth work?' });
    expect(res.status).toBe(404);
  });

  it('prevents cross-tenant access to findings, graph and impact analysis', async () => {
    await owner.post('/api/v1/analysis/security', { repositoryId: repoId, useLlm: false });
    const { drain } = await import('./helpers');
    await drain();
    const own = await owner.get(`/api/v1/analysis/findings?repositoryId=${repoId}`);
    expect(own.body.meta.total).toBeGreaterThan(0);
    const other = await outsider.get(`/api/v1/analysis/findings?repositoryId=${repoId}`);
    expect(other.body.meta.total).toBe(0);
    const fid = own.body.data[0]._id;
    expect((await outsider.get(`/api/v1/analysis/findings/${fid}`)).status).toBe(404);
    expect((await outsider.patch(`/api/v1/analysis/findings/${fid}`, { status: 'resolved' })).status).toBe(404);
    expect((await outsider.get(`/api/v1/analysis/architecture?repositoryId=${repoId}`)).status).toBe(404);
    expect((await outsider.post('/api/v1/analysis/impact', { repositoryId: repoId, target: 'model:Load' })).status).toBe(404);
    expect((await outsider.post('/api/v1/patches/generate', { findingId: fid })).status).toBe(404);
  });

  it('enforces role permissions inside an organization', async () => {
    const team = await owner.post('/api/v1/organizations', { name: 'Team' });
    const teamId = team.body.data.id;
    const viewer = await signup();
    const dev = await signup();
    expect((await owner.post(`/api/v1/organizations/${teamId}/members`, { email: viewer.email, role: 'viewer' })).status).toBe(201);
    expect((await owner.post(`/api/v1/organizations/${teamId}/members`, { email: dev.email, role: 'developer' })).status).toBe(201);
    const teamRepo = await uploadSample(owner, teamId, 'team-repo');

    // Viewer: read-only
    expect((await viewer.client.get(`/api/v1/repositories/${teamRepo}`)).status).toBe(200);
    expect((await viewer.client.post('/api/v1/analysis/bugs', { repositoryId: teamRepo, useLlm: false })).status).toBe(403);
    expect((await viewer.client.post(`/api/v1/repositories/${teamRepo}/index`, {})).status).toBe(403);
    expect((await viewer.client.post(`/api/v1/organizations/${teamId}/members`, { email: dev.email, role: 'admin' })).status).toBe(403);

    // Developer: can analyse but cannot delete repositories or manage members
    expect((await dev.client.post('/api/v1/analysis/bugs', { repositoryId: teamRepo, useLlm: false })).status).toBe(202);
    expect((await dev.client.delete(`/api/v1/repositories/${teamRepo}`)).status).toBe(403);
    expect((await dev.client.patch(`/api/v1/organizations/${teamId}/members/${viewer.user._id}`, { role: 'admin' })).status).toBe(403);

    // Owner cannot be removed if last owner
    expect((await owner.delete(`/api/v1/organizations/${teamId}/members/${(await owner.get('/api/v1/auth/me')).body.data.user._id}`)).status).toBe(400);
    const { drain } = await import('./helpers');
    await drain();
  });

  it('keeps conversations private to their author', async () => {
    const res = await owner.post('/api/v1/ai/chat', { repositoryId: repoId, message: 'Where is the Load model?' });
    const convId = res.text.match(/"conversationId":"(\w+)"/)![1];
    expect((await owner.get(`/api/v1/ai/conversations/${convId}`)).status).toBe(200);
    expect((await outsider.get(`/api/v1/ai/conversations/${convId}`)).status).toBe(404);
  });

  it('rejects malformed ids without leaking internals', async () => {
    const res = await owner.get('/api/v1/repositories/not-an-id');
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toMatch(/stack|mongoose|at \w+ \(/i);
    expect(res.body.error.requestId).toBeTruthy();
  });
});
