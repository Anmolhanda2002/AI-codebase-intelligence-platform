import { env } from '../config/env';
import { logger } from '../config/logger';
import { AppError, dependencyFailed, unavailable } from '../utils/errors';

/** HTTP client for the Python AI engine (service-to-service, bearer token). */
export class AiEngineClient {
  constructor(private readonly baseUrl = env.AI_ENGINE_URL, private readonly token = env.AI_ENGINE_SERVICE_TOKEN) {}

  private headers(requestId?: string) {
    return {
      'content-type': 'application/json',
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      ...(requestId ? { 'x-request-id': requestId } : {}),
    };
  }

  async post<T>(path: string, body: unknown, opts: { timeoutMs?: number; requestId?: string } = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: this.headers(opts.requestId),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 300_000),
      });
    } catch (err) {
      logger.error({ err, path }, 'AI engine unreachable');
      throw unavailable('AI_ENGINE_UNAVAILABLE', 'The AI engine is unavailable. Please try again shortly.');
    }
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { detail?: { code?: string; message?: string } | string };
      const detail = typeof payload.detail === 'object' ? payload.detail : { message: String(payload.detail ?? res.statusText) };
      if (res.status === 424) throw dependencyFailed(detail.code ?? 'LLM_NOT_CONFIGURED', detail.message ?? 'LLM not configured');
      if (res.status === 404) throw new AppError(404, detail.code ?? 'NOT_FOUND', detail.message ?? 'Not found');
      if (res.status === 422) throw new AppError(422, detail.code ?? 'AI_INVALID_OUTPUT', detail.message ?? 'The AI produced an invalid result');
      if (res.status === 502) throw new AppError(502, detail.code ?? 'LLM_PROVIDER_ERROR', detail.message ?? 'AI provider error');
      logger.error({ status: res.status, path, detail }, 'AI engine error');
      throw new AppError(502, 'AI_ENGINE_ERROR', 'The AI engine failed to process the request');
    }
    return (await res.json()) as T;
  }

  /** Opens an SSE stream (used for chat). Caller consumes the body. */
  async stream(path: string, body: unknown, signal: AbortSignal, requestId?: string): Promise<Response> {
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { ...this.headers(requestId), accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal,
      });
      if (!res.ok || !res.body) throw new Error(`status ${res.status}`);
      return res;
    } catch (err) {
      logger.error({ err, path }, 'AI engine stream failed');
      throw unavailable('AI_ENGINE_UNAVAILABLE', 'The AI engine is unavailable. Please try again shortly.');
    }
  }

  async ready(): Promise<{ ok: boolean; checks?: unknown }> {
    try {
      const res = await fetch(`${this.baseUrl}/health/ready`, { signal: AbortSignal.timeout(3000) });
      return { ok: res.ok, checks: (await res.json().catch(() => null)) as unknown };
    } catch {
      return { ok: false };
    }
  }
}

export const aiEngine = new AiEngineClient();
