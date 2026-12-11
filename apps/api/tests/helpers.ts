import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import yazl from 'yazl';
import { createApp } from '../src/app';
import { jobQueue } from '../src/jobs/queue';
import { testOutbox } from '../src/services/email';

export const app = createApp();
export const FIXTURE = path.resolve(__dirname, '../../../fixtures/sample-repo');

let counter = 0;

/** A supertest agent that keeps cookies and sends the CSRF header like the browser client does. */
export class Client {
  agent = request.agent(app);
  csrf = '';

  private capture(res: request.Response) {
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const c = cookies.find((x) => x.startsWith('cm_csrf='));
    if (c) this.csrf = decodeURIComponent(c.split(';')[0].split('=')[1]);
    return res;
  }

  async get(url: string) {
    return this.capture(await this.agent.get(url));
  }
  async post(url: string, body?: object) {
    return this.capture(await this.agent.post(url).set('x-csrf-token', this.csrf).send(body ?? {}));
  }
  async patch(url: string, body?: object) {
    return this.capture(await this.agent.patch(url).set('x-csrf-token', this.csrf).send(body ?? {}));
  }
  async delete(url: string) {
    return this.capture(await this.agent.delete(url).set('x-csrf-token', this.csrf));
  }
  async upload(url: string, zip: Buffer, name = 'project.zip', fields: Record<string, string> = {}) {
    let r = this.agent.post(url).set('x-csrf-token', this.csrf);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return this.capture(await r.attach('file', zip, { filename: name, contentType: 'application/zip' }));
  }
}

/** The most recent sign-up code emailed to this address (from the test outbox). */
export function signupCode(email: string): string {
  const mail = [...testOutbox].reverse().find((m) => m.to === email.toLowerCase() && m.subject.includes('verification code'));
  const code = mail?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error(`no sign-up code was emailed to ${email}`);
  return code;
}

export async function signup(overrides: Partial<{ name: string; email: string; password: string }> = {}) {
  const c = new Client();
  const email = overrides.email ?? `user${Date.now()}${counter++}@example.com`;
  const password = overrides.password ?? 'Str0ngPassw0rd!';
  const start = await c.post('/api/v1/auth/register', { name: overrides.name ?? 'Test User', email, password });
  if (start.status !== 202) throw new Error(`signup failed: ${start.status} ${JSON.stringify(start.body)}`);
  const res = await c.post('/api/v1/auth/register/verify', { email, code: signupCode(email) });
  if (res.status !== 201) throw new Error(`signup verification failed: ${res.status} ${JSON.stringify(res.body)}`);
  const me = await c.get('/api/v1/auth/me');
  return { client: c, email, password, user: res.body.data.user, orgId: me.body.data.organizations[0].id as string };
}

export function zipFrom(files: Record<string, string>, opts: { prefix?: string; rawNames?: boolean } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    for (const [name, content] of Object.entries(files)) {
      zip.addBuffer(Buffer.from(content), `${opts.prefix ?? ''}${name}`, { compress: true });
    }
    zip.end();
    const chunks: Buffer[] = [];
    zip.outputStream.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
  });
}

export function fixtureFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else out[path.relative(FIXTURE, abs).split(path.sep).join('/')] = fs.readFileSync(abs, 'utf8');
    }
  };
  walk(FIXTURE);
  return out;
}

export const drain = () => jobQueue.drain();

/** Uploads the sample repository and waits for indexing to finish. */
export async function uploadSample(c: Client, orgId: string, name = 'freight') {
  const zip = await zipFrom(fixtureFiles(), { prefix: 'freight-main/' });
  const res = await c.upload('/api/v1/repositories/upload', zip, 'freight.zip', { organizationId: orgId, name });
  if (res.status !== 201) throw new Error(`upload failed ${res.status} ${JSON.stringify(res.body)}`);
  await drain();
  return res.body.data.repository._id as string;
}
