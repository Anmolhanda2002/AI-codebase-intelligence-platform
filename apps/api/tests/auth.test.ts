import { describe, expect, it } from 'vitest';
import { PendingRegistration, User } from '../src/models';
import { testOutbox } from '../src/services/email';
import { Client, signup, signupCode } from './helpers';

const link = (to: string, kind: string) => {
  const mail = [...testOutbox].reverse().find((m) => m.to === to && m.text.includes(kind));
  return mail?.text.match(/token=([\w-]+)/)?.[1];
};

describe('authentication', () => {
  it('emails a code on sign-up and creates the account only after the code is verified', async () => {
    const c = new Client();
    const start = await c.post('/api/v1/auth/register', { name: 'Ada Lovelace', email: 'Ada@Example.com', password: 'Str0ngPassw0rd!' });
    expect(start.status).toBe(202);
    expect(start.body.data).toMatchObject({ pending: true, email: 'ada@example.com', codeLength: 6 });
    expect(([] as string[]).concat(start.headers['set-cookie'] ?? []).find((x) => x.startsWith('cm_at='))).toBeUndefined();
    expect(await User.exists({ email: 'ada@example.com' })).toBeNull(); // no account yet

    const mail = [...testOutbox].reverse().find((m) => m.to === 'ada@example.com')!;
    expect(mail.subject).toMatch(/^\d{6} is your CodeMind AI verification code$/);
    expect(mail.html).toContain('The CodeMind Team');
    expect(mail.html).toContain('Hi Ada,');
    const code = signupCode('ada@example.com');
    expect(mail.html).toContain(code);

    const res = await c.post('/api/v1/auth/register/verify', { email: 'ada@example.com', code });
    expect(res.status).toBe(201);
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(res.body.data.user.emailVerified).toBe(true);
    expect(testOutbox.some((m) => m.to === 'ada@example.com' && m.subject.startsWith('Welcome to CodeMind AI'))).toBe(true);
    // the code is single use
    expect((await new Client().post('/api/v1/auth/register/verify', { email: 'ada@example.com', code })).status).toBe(404);
    const cookies = ([] as string[]).concat(res.headers['set-cookie']);
    expect(cookies.find((x) => x.startsWith('cm_at='))).toMatch(/HttpOnly/);
    expect(cookies.find((x) => x.startsWith('cm_rt='))).toMatch(/HttpOnly/);
    expect(cookies.find((x) => x.startsWith('cm_csrf='))).not.toMatch(/HttpOnly/);
    const me = await c.get('/api/v1/auth/me');
    expect(me.body.data.organizations[0].role).toBe('owner');
  });

  it('rejects wrong codes, limits attempts, and lets the user request a new code', async () => {
    const email = `otp${Date.now()}@example.com`;
    const c = new Client();
    expect((await c.post('/api/v1/auth/register', { name: 'Otto', email, password: 'Str0ngPassw0rd!' })).status).toBe(202);
    const real = signupCode(email);
    const wrong = real === '000000' ? '111111' : '000000';

    const bad = await c.post('/api/v1/auth/register/verify', { email, code: wrong });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('OTP_INVALID');
    expect(bad.body.error.message).toContain('4 attempts left');
    expect((await c.post('/api/v1/auth/register/verify', { email, code: '12ab' })).status).toBe(400); // format

    // resend is blocked during the cooldown
    const early = await c.post('/api/v1/auth/register/resend', { email });
    expect(early.status).toBe(429);
    expect(early.body.error.code).toBe('OTP_COOLDOWN');

    for (let i = 0; i < 4; i++) await c.post('/api/v1/auth/register/verify', { email, code: wrong });
    const locked = await c.post('/api/v1/auth/register/verify', { email, code: real });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('OTP_LOCKED');
    expect(await User.exists({ email })).toBeNull();

    // after the cooldown a new code works and the old one does not
    await PendingRegistration.updateOne({ email }, { lastSentAt: new Date(Date.now() - 120_000) });
    expect((await c.post('/api/v1/auth/register/resend', { email })).status).toBe(200);
    const fresh = signupCode(email);
    if (fresh !== real) expect((await c.post('/api/v1/auth/register/verify', { email, code: real })).status).toBe(400);
    expect((await c.post('/api/v1/auth/register/verify', { email, code: fresh })).status).toBe(201);
  });

  it('rejects expired codes', async () => {
    const email = `exp${Date.now()}@example.com`;
    const c = new Client();
    await c.post('/api/v1/auth/register', { name: 'Exp', email, password: 'Str0ngPassw0rd!' });
    await PendingRegistration.updateOne({ email }, { codeExpiresAt: new Date(Date.now() - 1000) });
    const res = await c.post('/api/v1/auth/register/verify', { email, code: signupCode(email) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('OTP_EXPIRED');
  });

  it('escapes user-supplied names in the email HTML', async () => {
    const email = `xss${Date.now()}@example.com`;
    await new Client().post('/api/v1/auth/register', { name: '<script>alert(1)</script>', email, password: 'Str0ngPassw0rd!' });
    const mail = [...testOutbox].reverse().find((m) => m.to === email)!;
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
  });

  it('rejects weak passwords and duplicate emails', async () => {
    const c = new Client();
    const weak = await c.post('/api/v1/auth/register', { name: 'W', email: 'weak@example.com', password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('BAD_REQUEST');
    const { email } = await signup();
    const dup = await new Client().post('/api/v1/auth/register', { name: 'D', email, password: 'Str0ngPassw0rd!' });
    expect(dup.status).toBe(409);
  });

  it('logs in with valid credentials and rejects invalid ones with a generic message', async () => {
    const { email, password } = await signup();
    const c = new Client();
    expect((await c.post('/api/v1/auth/login', { email, password })).status).toBe(200);
    const bad = await new Client().post('/api/v1/auth/login', { email, password: 'wrong' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.message).toBe('Invalid email or password');
    const unknown = await new Client().post('/api/v1/auth/login', { email: 'nobody@example.com', password: 'x' });
    expect(unknown.body.error.message).toBe('Invalid email or password');
  });

  it('locks the account after repeated failures', async () => {
    const { email, password } = await signup();
    for (let i = 0; i < 5; i++) await new Client().post('/api/v1/auth/login', { email, password: 'nope' });
    const locked = await new Client().post('/api/v1/auth/login', { email, password });
    expect(locked.status).toBe(423);
  });

  it('protects routes and enforces CSRF on cookie-authenticated mutations', async () => {
    expect((await new Client().get('/api/v1/repositories')).status).toBe(401);
    const { client } = await signup();
    const noCsrf = await client.agent.post('/api/v1/organizations').send({ name: 'Acme' });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe('CSRF_INVALID');
    expect((await client.post('/api/v1/organizations', { name: 'Acme' })).status).toBe(201);
  });

  it('rotates refresh tokens and revokes all sessions when a rotated token is reused', async () => {
    const { client } = await signup();
    const oldRt = ([] as string[]).concat((await client.post('/api/v1/auth/refresh')).headers['set-cookie']).find((c) => c.startsWith('cm_rt='))!;
    expect(oldRt).toBeTruthy();
    const stolenCookie = oldRt.split(';')[0];
    const second = await client.post('/api/v1/auth/refresh');
    expect(second.status).toBe(200);
    // Replay the already-rotated token
    const replay = await new Client().agent.post('/api/v1/auth/refresh').set('Cookie', `${stolenCookie}; cm_csrf=x`).set('x-csrf-token', 'x');
    expect(replay.status).toBe(401);
    // Legitimate client's latest token is now revoked too (reuse detection)
    expect((await client.post('/api/v1/auth/refresh')).status).toBe(401);
  });

  it('logs out and clears the session', async () => {
    const { client } = await signup();
    expect((await client.post('/api/v1/auth/logout')).status).toBe(200);
    expect((await client.get('/api/v1/auth/me')).status).toBe(401);
  });

  it('verifies email via the emailed link (accounts that are not yet verified)', async () => {
    const { client, email } = await signup();
    await User.updateOne({ email }, { emailVerified: false });
    expect((await client.post('/api/v1/auth/resend-verification')).status).toBe(200);
    const token = link(email, 'verify-email');
    expect(token).toBeTruthy();
    expect((await new Client().post('/api/v1/auth/verify-email', { token })).status).toBe(200);
    expect((await client.get('/api/v1/auth/me')).body.data.user.emailVerified).toBe(true);
    expect((await new Client().post('/api/v1/auth/verify-email', { token })).status).toBe(400); // single use
  });

  it('resets the password and revokes existing sessions; does not reveal unknown emails', async () => {
    const { client, email } = await signup();
    const unknown = await new Client().post('/api/v1/auth/forgot-password', { email: 'ghost@example.com' });
    expect(unknown.status).toBe(200);
    await new Client().post('/api/v1/auth/forgot-password', { email });
    const token = link(email, 'reset-password');
    expect((await new Client().post('/api/v1/auth/reset-password', { token, password: 'N3wStrongPassword' })).status).toBe(200);
    expect((await client.post('/api/v1/auth/refresh')).status).toBe(401);
    expect((await new Client().post('/api/v1/auth/login', { email, password: 'N3wStrongPassword' })).status).toBe(200);
  });

  it('lists and revokes sessions, and changes password', async () => {
    const { client, password } = await signup();
    const sessions = await client.get('/api/v1/users/me/sessions');
    expect(sessions.body.data.some((s: { current: boolean }) => s.current)).toBe(true);
    const wrong = await client.post('/api/v1/users/me/password', { currentPassword: 'bad', newPassword: 'An0therStrongOne' });
    expect(wrong.status).toBe(400);
    expect((await client.post('/api/v1/users/me/password', { currentPassword: password, newPassword: 'An0therStrongOne' })).status).toBe(200);
  });

  it('reports GitHub OAuth as unconfigured instead of faking it', async () => {
    const res = await new Client().get('/api/v1/auth/github');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('GITHUB_NOT_CONFIGURED');
  });
});
