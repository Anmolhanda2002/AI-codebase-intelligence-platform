import { describe, expect, it, vi } from 'vitest';
import { api, ApiError, qs } from '@/lib/api';
import { middleware } from '@/middleware';
import { NextRequest } from 'next/server';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('api client', () => {
  it('sends the CSRF token from the cookie on mutations and includes credentials', async () => {
    document.cookie = 'cm_csrf=tok123';
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { success: true, data: { ok: 1 } }));
    await api('/organizations', { method: 'POST', body: { name: 'x' } });
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe('/api/v1/organizations');
    expect((init!.headers as Record<string, string>)['x-csrf-token']).toBe('tok123');
    expect(init!.credentials).toBe('include');
  });

  it('refreshes the session once on 401 and retries', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(401, { success: false, error: { code: 'UNAUTHORIZED', message: 'expired' } }))
      .mockResolvedValueOnce(json(200, { success: true, data: { refreshed: true } }))
      .mockResolvedValueOnce(json(200, { success: true, data: [1, 2] }));
    await expect(api('/repositories')).resolves.toEqual([1, 2]);
    expect(spy.mock.calls.map((c) => c[0])).toEqual(['/api/v1/repositories', '/api/v1/auth/refresh', '/api/v1/repositories']);
  });

  it('throws typed ApiErrors with the server code and request id', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(404, { success: false, error: { code: 'NOT_FOUND', message: 'Repository not found', requestId: 'r1' } }));
    const err = await api('/repositories/x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 404, code: 'NOT_FOUND', requestId: 'r1' });
  });

  it('builds query strings and skips empty values', () => {
    expect(qs({ a: 1, b: '', c: undefined, d: 'x y' })).toBe('?a=1&d=x+y');
    expect(qs({})).toBe('');
  });
});

describe('route protection middleware', () => {
  it('redirects anonymous users to login and keeps the target', () => {
    const res = middleware(new NextRequest('http://localhost/security'));
    expect(res.headers.get('location')).toBe('http://localhost/login?next=%2Fsecurity');
  });

  it('lets authenticated users through and sends them away from login', () => {
    const req = new NextRequest('http://localhost/security', { headers: { cookie: 'cm_at=abc' } });
    expect(middleware(req).headers.get('location')).toBeNull();
    const login = new NextRequest('http://localhost/login', { headers: { cookie: 'cm_rt=abc' } });
    expect(middleware(login).headers.get('location')).toBe('http://localhost/dashboard');
  });
});
