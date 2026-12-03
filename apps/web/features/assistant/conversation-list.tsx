'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Plus, Trash2 } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, EmptyState, ErrorState, Skeleton } from '@/components/ui/primitives';
import { api, apiPage, errorMessage, qs } from '@/lib/api';
import { cn, timeAgo } from '@/lib/utils';

export interface ConversationSummary { _id: string; title: string; branch: string; messageCount: number; lastMessageAt: string; repositoryId: string }

export const conversationsKey = (repositoryId?: string) => ['conversations', repositoryId] as const;

/** Sidebar list of the user's conversations for the selected repository. */
export function ConversationList({ repositoryId, activeId, onSelect, onNew, onDeleted, className }: {
  repositoryId: string; activeId: string | null; onSelect: (id: string) => void; onNew: () => void; onDeleted: (id: string) => void; className?: string;
}) {
  const qc = useQueryClient();
  const [pendingDelete, setPendingDelete] = React.useState<ConversationSummary | null>(null);
  const list = useQuery({
    queryKey: conversationsKey(repositoryId),
    queryFn: () => apiPage<ConversationSummary>(`/ai/conversations${qs({ repositoryId, pageSize: 100 })}`),
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/ai/conversations/${id}`, { method: 'DELETE' }),
    onSuccess: (_, id) => {
      toast.success('Conversation deleted');
      setPendingDelete(null);
      onDeleted(id);
      qc.invalidateQueries({ queryKey: conversationsKey(repositoryId) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const items = list.data?.data ?? [];
  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div className="flex items-center justify-between gap-2 border-b p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Conversations</p>
        <Button size="sm" variant="secondary" onClick={onNew}><Plus />New chat</Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {list.isLoading ? (
          <div className="space-y-2 p-1">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-11 w-full" />)}</div>
        ) : list.isError ? (
          <ErrorState title="Could not load conversations" error={list.error} onRetry={() => list.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon={MessageSquare} title="No conversations yet" description="Ask a question about this repository to start one." className="py-10" />
        ) : (
          <ul className="space-y-0.5">
            {items.map((c) => (
              <li key={c._id} className="group relative">
                <button
                  type="button"
                  onClick={() => onSelect(c._id)}
                  aria-current={activeId === c._id ? 'true' : undefined}
                  className={cn('w-full rounded-md px-2.5 py-2 pr-9 text-left transition-colors hover:bg-elevated', activeId === c._id && 'bg-elevated')}
                >
                  <span className="block truncate text-sm">{c.title}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted">{c.branch} · {timeAgo(c.lastMessageAt)}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Delete conversation “${c.title}”`}
                  onClick={() => setPendingDelete(c)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted opacity-100 transition-opacity hover:bg-danger/10 hover:text-danger focus:opacity-100 lg:opacity-0 lg:group-hover:opacity-100"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(o) => !o && setPendingDelete(null)}
        title="Delete conversation?"
        description={`“${pendingDelete?.title ?? ''}” and its messages will be removed from your history.`}
        confirmLabel="Delete"
        loading={del.isPending}
        onConfirm={() => pendingDelete && del.mutate(pendingDelete._id)}
      />
    </div>
  );
}
