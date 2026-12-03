import { env } from '../config/env';
import { GitHubInstallation } from '../models';
import { decrypt } from '../utils/crypto';
import { AppError, dependencyFailed } from '../utils/errors';

export interface GhRepo {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  description: string | null;
  default_branch: string;
  language: string | null;
  html_url: string;
  owner: { login: string };
  updated_at: string;
  permissions?: { admin: boolean; push: boolean; pull: boolean };
}

/** Thin GitHub REST client bound to one user's OAuth token. Tokens never leave the server. */
export class GitHubClient {
  constructor(private readonly token: string, private readonly base = env.GITHUB_API_URL) {}

  static async forUser(userId: string): Promise<GitHubClient> {
    const inst = await GitHubInstallation.findOne({ userId, revokedAt: null }).select('+encryptedToken').lean();
    if (!inst) throw dependencyFailed('GITHUB_NOT_CONNECTED', 'Connect your GitHub account first.');
    return new GitHubClient(decrypt(inst.encryptedToken));
  }

  async request<T>(method: string, path: string, body?: unknown, accept = 'application/vnd.github+json'): Promise<T> {
    const res = await fetch(path.startsWith('http') ? path : `${this.base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'codemind-ai',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 401) {
      throw new AppError(401, 'GITHUB_TOKEN_INVALID', 'GitHub authorization was revoked or expired. Reconnect GitHub.');
    }
    if (res.status === 404) throw new AppError(404, 'GITHUB_NOT_FOUND', 'Repository or ref not found, or access was not granted.');
    if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') throw new AppError(429, 'GITHUB_RATE_LIMIT', 'GitHub API rate limit reached.');
    if (!res.ok) {
      const msg = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? res.statusText;
      throw new AppError(502, 'GITHUB_ERROR', `GitHub API error: ${msg}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  user() {
    return this.request<{ id: number; login: string; name: string | null; email: string | null; avatar_url: string }>('GET', '/user');
  }

  primaryEmail() {
    return this.request<{ email: string; primary: boolean; verified: boolean }[]>('GET', '/user/emails');
  }

  listRepos(page = 1, perPage = 50) {
    return this.request<GhRepo[]>('GET', `/user/repos?per_page=${perPage}&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`);
  }

  searchRepos(q: string, login: string) {
    return this.request<{ items: GhRepo[] }>('GET', `/search/repositories?q=${encodeURIComponent(`${q} user:${login} fork:true`)}&per_page=30`);
  }

  repo(fullName: string) {
    return this.request<GhRepo>('GET', `/repos/${fullName}`);
  }

  branches(fullName: string) {
    return this.request<{ name: string; commit: { sha: string }; protected: boolean }[]>('GET', `/repos/${fullName}/branches?per_page=100`);
  }

  branch(fullName: string, name: string) {
    return this.request<{ name: string; commit: { sha: string } }>('GET', `/repos/${fullName}/branches/${encodeURIComponent(name)}`);
  }

  /** Downloads the zipball for a commit; returns raw bytes. Size-limited by the caller. */
  async zipball(fullName: string, ref: string, maxBytes: number): Promise<Buffer> {
    const res = await fetch(`${this.base}/repos/${fullName}/zipball/${encodeURIComponent(ref)}`, {
      headers: { authorization: `Bearer ${this.token}`, 'user-agent': 'codemind-ai', accept: 'application/vnd.github+json' },
      redirect: 'follow',
      signal: AbortSignal.timeout(300_000),
    });
    if (!res.ok || !res.body) throw new AppError(502, 'GITHUB_DOWNLOAD_FAILED', `Could not download repository archive (${res.status})`);
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len && len > maxBytes) throw new AppError(413, 'REPO_TOO_LARGE', 'Repository archive exceeds the size limit');
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.length;
      if (total > maxBytes) throw new AppError(413, 'REPO_TOO_LARGE', 'Repository archive exceeds the size limit');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  commits(fullName: string, sha: string, perPage = 50) {
    return this.request<{ sha: string; commit: { message: string; author: { name: string; date: string } }; author: { login: string } | null }[]>(
      'GET', `/repos/${fullName}/commits?sha=${encodeURIComponent(sha)}&per_page=${perPage}`);
  }

  commit(fullName: string, sha: string) {
    return this.request<{ sha: string; files?: { filename: string; status: string; additions: number; deletions: number }[] }>(
      'GET', `/repos/${fullName}/commits/${sha}`);
  }

  compare(fullName: string, base: string, head: string) {
    return this.request<{
      base_commit: { sha: string };
      merge_base_commit: { sha: string };
      commits: { sha: string }[];
      files?: { filename: string; status: string; additions: number; deletions: number; patch?: string; previous_filename?: string }[];
      ahead_by: number;
      behind_by: number;
    }>('GET', `/repos/${fullName}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`);
  }

  async fileAt(fullName: string, path: string, ref: string): Promise<string | null> {
    try {
      const res = await this.request<{ content?: string; encoding?: string; size: number }>(
        'GET', `/repos/${fullName}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
      if (!res.content || res.size > 512 * 1024) return null;
      return Buffer.from(res.content, 'base64').toString('utf8');
    } catch (e) {
      if (e instanceof AppError && e.status === 404) return null;
      throw e;
    }
  }

  // --- Pull request creation (Git Data API). Only invoked after explicit user approval.
  createBlob(fullName: string, content: string) {
    return this.request<{ sha: string }>('POST', `/repos/${fullName}/git/blobs`, { content, encoding: 'utf-8' });
  }
  getCommit(fullName: string, sha: string) {
    return this.request<{ tree: { sha: string } }>('GET', `/repos/${fullName}/git/commits/${sha}`);
  }
  createTree(fullName: string, baseTree: string, tree: { path: string; mode: '100644'; type: 'blob'; sha: string }[]) {
    return this.request<{ sha: string }>('POST', `/repos/${fullName}/git/trees`, { base_tree: baseTree, tree });
  }
  createCommit(fullName: string, message: string, tree: string, parent: string) {
    return this.request<{ sha: string }>('POST', `/repos/${fullName}/git/commits`, { message, tree, parents: [parent] });
  }
  createRef(fullName: string, ref: string, sha: string) {
    return this.request<{ ref: string }>('POST', `/repos/${fullName}/git/refs`, { ref: `refs/heads/${ref}`, sha });
  }
  createPull(fullName: string, title: string, head: string, base: string, body: string) {
    return this.request<{ number: number; html_url: string }>('POST', `/repos/${fullName}/pulls`, { title, head, base, body, draft: true });
  }
}

export async function exchangeOAuthCode(code: string): Promise<{ token: string; scopes: string[] }> {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json()) as { access_token?: string; scope?: string; error_description?: string };
  if (!data.access_token) throw new AppError(400, 'GITHUB_OAUTH_FAILED', data.error_description ?? 'GitHub authorization failed');
  return { token: data.access_token, scopes: (data.scope ?? '').split(',').filter(Boolean) };
}
