'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Bot, Download, PanelLeft, Plus, Sparkles, Square } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Page, RequireIndexedRepo } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/domain';
import { Textarea } from '@/components/ui/form';
import { ErrorState, Skeleton } from '@/components/ui/primitives';
import { CitationDialog } from '@/features/assistant/citation-dialog';
import { ConversationList, conversationsKey } from '@/features/assistant/conversation-list';
import { MessageBubble, type ChatMessage } from '@/features/assistant/message-bubble';
import { useSelection } from '@/hooks/queries';
import { api, download, errorMessage, qs } from '@/lib/api';
import { postStream } from '@/lib/stream';
import type { Citation, GraphNode } from '@/lib/types';
import { cn } from '@/lib/utils';

interface ServerMessage {
  _id: string; role: 'user' | 'assistant'; content: string; citations?: Citation[]; unverifiedCitations?: string[];
  intent?: string; mode?: 'llm' | 'evidence-only' | null; error?: string;
}

const toChat = (m: ServerMessage): ChatMessage => ({
  id: m._id, role: m.role, content: m.content, citations: m.citations ?? [], unverifiedCitations: m.unverifiedCitations ?? [],
  intent: m.intent, mode: m.mode, error: m.error,
});

export default function AssistantPage() {
  return (
    <Page wide className="flex flex-col pb-4">
      <PageHeader icon={Bot} title="AI Code Assistant"
        description="Ask questions about the selected repository. Every answer is grounded in retrieved code and cites the files and lines it relies on." />
      <RequireIndexedRepo><Assistant /></RequireIndexedRepo>
    </Page>
  );
}

function Assistant() {
  const { repositoryId, branch } = useSelection();
  const qc = useQueryClient();
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [input, setInput] = React.useState('');
  const [streaming, setStreaming] = React.useState(false);
  const [showList, setShowList] = React.useState(false);
  const [citation, setCitation] = React.useState<Citation | null>(null);
  const streamingRef = React.useRef(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);

  // Reset when the repository changes.
  React.useEffect(() => {
    abortRef.current?.abort();
    setActiveId(null);
    setMessages([]);
  }, [repositoryId]);
  React.useEffect(() => () => abortRef.current?.abort(), []);

  const convo = useQuery({
    queryKey: ['conversation', activeId],
    queryFn: () => api<{ conversation: { _id: string; title: string }; messages: ServerMessage[] }>(`/ai/conversations/${activeId}`),
    enabled: Boolean(activeId),
  });
  React.useEffect(() => {
    if (convo.data && !streamingRef.current) setMessages(convo.data.messages.map(toChat));
  }, [convo.data]);

  // A real model name for the "Find every API using…" suggestion.
  const models = useQuery({
    queryKey: ['architecture-models', repositoryId, branch],
    queryFn: () => api<{ nodes: GraphNode[] }>(`/analysis/architecture${qs({ repositoryId, branch, types: 'model', limit: 10 })}`),
    enabled: Boolean(repositoryId),
    staleTime: 5 * 60_000,
  });
  const modelName = models.data?.nodes[0]?.label;
  const suggestions = [
    'Explain the architecture of this repository',
    'How does user authentication work?',
    modelName ? `Find every API using the ${modelName} model` : 'Find every API that reads or writes the database',
    'Why is this endpoint potentially slow?',
    'Identify missing validation',
    'Generate tests for this controller',
  ];

  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom || !streamingRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const patchAssistant = (id: string, patch: Partial<ChatMessage> | ((m: ChatMessage) => Partial<ChatMessage>)) =>
    setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m)));

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || streamingRef.current || !repositoryId) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const assistantId = `pending-${Date.now()}`;
    let conversationId = activeId;
    setMessages((ms) => [
      ...ms,
      { id: `user-${Date.now()}`, role: 'user', content: text, citations: [] },
      { id: assistantId, role: 'assistant', content: '', citations: [], streaming: true },
    ]);
    setInput('');
    streamingRef.current = true;
    setStreaming(true);
    try {
      await postStream('/ai/chat', { repositoryId, branch, conversationId: conversationId ?? undefined, message: text }, (ev) => {
        switch (ev.event) {
          case 'conversation':
            if (!conversationId) {
              conversationId = ev.data.conversationId as string;
              setActiveId(conversationId);
              qc.invalidateQueries({ queryKey: conversationsKey(repositoryId) });
            }
            break;
          case 'meta':
            patchAssistant(assistantId, { intent: ev.data.intent, citations: ev.data.citations ?? [] });
            break;
          case 'token':
            patchAssistant(assistantId, (m) => ({ content: m.content + (ev.data.text ?? '') }));
            break;
          case 'done':
            patchAssistant(assistantId, (m) => ({
              citations: ev.data.citations ?? m.citations, mode: ev.data.mode ?? null, unverifiedCitations: ev.data.unverifiedCitations ?? [],
              intent: ev.data.intent ?? m.intent,
            }));
            break;
          case 'error':
            patchAssistant(assistantId, { error: ev.data.message ?? 'The assistant failed to answer.' });
            toast.error(ev.data.message ?? 'The assistant failed to answer.');
            break;
        }
      }, ctrl.signal);
    } catch (e) {
      if (ctrl.signal.aborted) {
        patchAssistant(assistantId, { stopped: true });
      } else {
        const msg = errorMessage(e);
        patchAssistant(assistantId, { error: msg });
        toast.error(msg);
      }
    } finally {
      patchAssistant(assistantId, { streaming: false });
      streamingRef.current = false;
      setStreaming(false);
      abortRef.current = null;
      qc.invalidateQueries({ queryKey: conversationsKey(repositoryId) });
      if (conversationId) qc.invalidateQueries({ queryKey: ['conversation', conversationId], refetchType: 'none' });
      inputRef.current?.focus();
    }
  };

  const stop = () => abortRef.current?.abort();
  const selectConversation = (id: string) => {
    setShowList(false);
    if (id === activeId) return;
    abortRef.current?.abort();
    setMessages([]);
    setActiveId(id);
  };
  const newChat = () => {
    abortRef.current?.abort();
    setShowList(false);
    setActiveId(null);
    setMessages([]);
    inputRef.current?.focus();
  };
  const exportConversation = async () => {
    if (!activeId) return;
    try {
      await download(`/ai/conversations/${activeId}/export`, `conversation-${activeId}.md`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const loadingHistory = Boolean(activeId) && convo.isLoading && messages.length === 0;
  const empty = !activeId && messages.length === 0;

  return (
    <div className="relative flex h-[calc(100dvh-13rem)] min-h-[520px] overflow-hidden rounded-lg border bg-card">
      {/* Conversation list: sidebar on lg+, overlay drawer below */}
      {showList && <button type="button" aria-label="Close conversations" className="absolute inset-0 z-10 bg-black/40 lg:hidden" onClick={() => setShowList(false)} />}
      <ConversationList
        repositoryId={repositoryId!}
        activeId={activeId}
        onSelect={selectConversation}
        onNew={newChat}
        onDeleted={(id) => id === activeId && newChat()}
        className={cn('z-20 w-72 shrink-0 border-r bg-sidebar', showList ? 'absolute inset-y-0 left-0 flex' : 'hidden', 'lg:static lg:flex')}
      />

      <section className="flex min-w-0 flex-1 flex-col" aria-label="Chat">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Show conversations" onClick={() => setShowList(true)}><PanelLeft /></Button>
          <p className="min-w-0 flex-1 truncate text-sm font-medium">{activeId ? convo.data?.conversation.title ?? 'Conversation' : 'New conversation'}</p>
          <span className="hidden font-mono text-[11px] text-muted sm:inline">{branch}</span>
          <Button variant="ghost" size="sm" onClick={exportConversation} disabled={!activeId || streaming} aria-label="Export conversation as Markdown"><Download /><span className="hidden sm:inline">Export</span></Button>
          <Button variant="ghost" size="icon" onClick={newChat} aria-label="New chat"><Plus /></Button>
        </div>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
          <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
            {loadingHistory ? (
              <div className="space-y-4"><Skeleton className="ml-auto h-10 w-2/3" /><Skeleton className="h-32 w-full" /><Skeleton className="ml-auto h-10 w-1/2" /></div>
            ) : activeId && convo.isError && messages.length === 0 ? (
              <ErrorState title="Could not load this conversation" error={convo.error} onRetry={() => convo.refetch()} />
            ) : empty ? (
              <div className="flex flex-col items-center pt-6 text-center sm:pt-12">
                <span className="mb-4 rounded-xl border border-primary/30 bg-primary/10 p-3"><Sparkles className="size-6 text-primary" /></span>
                <h2 className="text-base font-semibold">What would you like to know?</h2>
                <p className="mt-1 max-w-md text-sm text-muted">Answers cite real files and line ranges from <span className="font-mono text-fg">{branch}</span>. Click a citation to view the code.</p>
                <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
                  {suggestions.map((s) => (
                    <button key={s} type="button" onClick={() => send(s)}
                      className="rounded-lg border bg-elevated/40 px-3 py-2.5 text-left text-sm text-fg/90 transition-colors hover:border-primary/40 hover:bg-elevated">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => <MessageBubble key={m.id} message={m} onCitation={setCitation} />)
            )}
          </div>
        </div>

        <form
          className="shrink-0 border-t p-3"
          onSubmit={(e) => { e.preventDefault(); send(input); }}
        >
          <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-lg border bg-bg/60 p-1.5 focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/20">
            <Textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input); }
              }}
              rows={1}
              maxLength={8000}
              placeholder="Ask about this codebase…  (Enter to send, Shift+Enter for a new line)"
              aria-label="Message"
              className="max-h-40 min-h-[36px] resize-none border-0 bg-transparent py-2 focus:ring-0"
              style={{ height: `${Math.min(160, 36 + Math.max(0, input.split('\n').length - 1) * 20)}px` }}
            />
            {streaming ? (
              <Button type="button" variant="secondary" size="icon" onClick={stop} aria-label="Stop generating"><Square className="fill-current" /></Button>
            ) : (
              <Button type="submit" size="icon" disabled={!input.trim()} aria-label="Send message"><ArrowUp /></Button>
            )}
          </div>
        </form>
      </section>

      <CitationDialog citation={citation} repositoryId={repositoryId} onOpenChange={(o) => !o && setCitation(null)} />
    </div>
  );
}
