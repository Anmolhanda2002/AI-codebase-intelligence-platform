import { apiFetch, ApiError } from './api';

export interface StreamEvent {
  event: string;
  data: any;
}

/** POSTs and consumes a Server-Sent Events response (EventSource cannot POST). */
export async function postStream(path: string, body: unknown, onEvent: (e: StreamEvent) => void, signal?: AbortSignal) {
  const res = await apiFetch(path, { method: 'POST', body, signal });
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
    throw new ApiError(res.status, err?.error?.code ?? 'HTTP_ERROR', err?.error?.message ?? 'Request failed');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let i: number;
    while ((i = buf.indexOf('\n\n')) !== -1) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const event = block.match(/^event: (.*)$/m)?.[1] ?? 'message';
      const data = block.match(/^data: (.*)$/m)?.[1];
      if (data) {
        try {
          onEvent({ event, data: JSON.parse(data) });
        } catch {
          /* ignore malformed frame */
        }
      }
    }
  }
}
