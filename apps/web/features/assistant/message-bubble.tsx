'use client';
import { AlertTriangle, Bot, Sparkles, User } from 'lucide-react';
import * as React from 'react';
import { CopyButton, Markdown } from '@/components/ui/code';
import { Badge, Tooltip } from '@/components/ui/primitives';
import type { Citation } from '@/lib/types';
import { SourcesList } from './citation-dialog';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  intent?: string;
  mode?: 'llm' | 'evidence-only' | null;
  unverifiedCitations?: string[];
  error?: string;
  streaming?: boolean;
  stopped?: boolean;
}

export function MessageBubble({ message, onCitation }: { message: ChatMessage; onCitation: (c: Citation) => void }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end gap-3">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-lg rounded-tr-sm bg-primary/15 px-3.5 py-2 text-sm">{message.content}</div>
        <span className="mt-0.5 hidden size-7 shrink-0 items-center justify-center rounded-full border bg-elevated sm:flex"><User className="size-3.5 text-muted" /></span>
      </div>
    );
  }

  const openById = (id: string) => {
    const c = message.citations.find((x) => x.id === id);
    if (c) onCitation(c);
  };
  const waiting = message.streaming && !message.content;
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 hidden size-7 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/10 sm:flex"><Bot className="size-3.5 text-primary" /></span>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {message.intent && <Badge tone="accent"><Sparkles className="size-3" />{message.intent.replace(/_/g, ' ')}</Badge>}
          {message.mode === 'evidence-only' && (
            <Tooltip content="No LLM provider is configured, so the answer lists the retrieved code evidence instead of a generated explanation.">
              <span><Badge tone="warning">Evidence-only (no LLM configured)</Badge></span>
            </Tooltip>
          )}
          {message.stopped && <Badge>Stopped</Badge>}
          {!message.streaming && message.content && <CopyButton text={message.content} className="ml-auto" />}
        </div>

        <div className="rounded-lg rounded-tl-sm border bg-card px-4 py-3">
          {waiting ? (
            <span className="inline-flex items-center gap-1 text-sm text-muted" role="status" aria-label="Generating answer">
              {message.citations.length ? `Reading ${message.citations.length} sources` : 'Searching the codebase'}
              <span className="inline-flex gap-0.5">{[0, 1, 2].map((i) => <span key={i} className="size-1 animate-pulse rounded-full bg-muted" style={{ animationDelay: `${i * 150}ms` }} />)}</span>
            </span>
          ) : (
            <>
              <Markdown onCitation={openById}>{message.content}</Markdown>
              {message.streaming && <span aria-hidden className="mt-1 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-primary align-middle" />}
            </>
          )}
          {message.error && (
            <p role="alert" className="mt-2 flex items-start gap-1.5 rounded-md border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-xs text-danger">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{message.error}
            </p>
          )}
        </div>

        {message.unverifiedCitations && message.unverifiedCitations.length > 0 && (
          <p className="flex items-start gap-1.5 rounded-md border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-xs text-warning">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span>Some references could not be verified against the retrieved sources ({message.unverifiedCitations.join(', ')}). Treat those claims with caution.</span>
          </p>
        )}

        <SourcesList citations={message.citations} onOpen={onCitation} unverified={message.unverifiedCitations} />
      </div>
    </div>
  );
}
