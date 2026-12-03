'use client';
import Editor from '@monaco-editor/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronRight, Circle, CircleDashed, FileCode2, FolderGit2, GitBranch, GitCommit, Loader2, Play, RefreshCw, Square, Trash2, XCircle } from 'lucide-react';
import { Github } from '@/components/ui/icons';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import { api, apiPage, errorMessage, qs } from '@/lib/api';
import { useAppStore } from '@/lib/store';
import { cn, formatNumber, LANGUAGE_FOR_MONACO, timeAgo } from '@/lib/utils';
import type { RepositoryIndex } from '@/lib/types';
import { useRepository } from '@/hooks/queries';
import { useRepoEvents } from '@/hooks/use-repo-events';
import { Page } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { SearchInput, Select } from '@/components/ui/form';
import { Badge, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, Progress, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { HealthRing, PageHeader, StatCard, StatusDot } from '@/components/ui/domain';

const STAGE_LABEL: Record<string, string> = {
  validation: 'Repository validation', metadata: 'Metadata & commit', discovery: 'Source retrieval', filtering: 'File discovery & filtering', parsing: 'AST parsing, symbols, APIs, models',
  embedding: 'Chunks, embeddings & stale cleanup', graph: 'Architecture graph', history: 'Git history', quality: 'Quality checks', complete: 'Index complete',
};

function StageIcon({ status }: { status: string }) {
  if (status === 'done') return <CheckCircle2 className="size-4 text-success" />;
  if (status === 'running') return <Loader2 className="size-4 animate-spin text-accent" />;
  if (status === 'failed') return <XCircle className="size-4 text-danger" />;
  if (status === 'skipped') return <CircleDashed className="size-4 text-muted" />;
  return <Circle className="size-4 text-muted/50" />;
}

function IndexPanel({ repoId, index, canWrite, provider, branches }: { repoId: string; index: RepositoryIndex | null; canWrite: boolean; provider: string; branches: string[] }) {
  const qc = useQueryClient();
  const live = useRepoEvents(repoId);
  const [branch, setBranch] = React.useState<string>('');
  const status = useQuery({
    queryKey: ['index-status', repoId, index?._id],
    queryFn: () => api<RepositoryIndex>(`/repositories/${repoId}/index-status`),
    initialData: index ?? undefined,
    refetchInterval: (q) => (q.state.data && ['queued', 'running'].includes(q.state.data.status) ? 2500 : false),
  });
  const idx = status.data;
  const running = idx && ['queued', 'running'].includes(idx.status);
  const reindex = useMutation({
    mutationFn: (force: boolean) => api(`/repositories/${repoId}/index`, { method: 'POST', body: { branch: branch || undefined, force } }),
    onSuccess: () => { toast.success('Indexing queued'); qc.invalidateQueries({ queryKey: ['index-status', repoId] }); qc.invalidateQueries({ queryKey: ['repository', repoId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const cancel = useMutation({
    mutationFn: () => api(`/repositories/${repoId}/indexes/${idx!._id}/cancel`, { method: 'POST' }),
    onSuccess: () => toast.message('Cancellation requested'),
    onError: (e) => toast.error(errorMessage(e)),
  });
  React.useEffect(() => { if (live) qc.invalidateQueries({ queryKey: ['index-status', repoId] }); }, [live, qc, repoId]);
  const progress = live && live.indexId === idx?._id ? live.progress : idx?.progress ?? 0;

  return (
    <Card>
      <CardHeader title="Indexing pipeline" description={idx ? `${idx.branch}${idx.commitSha ? ` @ ${idx.commitSha.slice(0, 7)}` : ''} · ${idx.trigger} · ${timeAgo(idx.createdAt)}` : 'Not indexed yet'}
        action={canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            {running ? <Button size="sm" variant="secondary" loading={cancel.isPending} onClick={() => cancel.mutate()}><Square />Cancel</Button> : (
              <>
                {provider === 'github' && (
                  <Select aria-label="Branch to index" className="h-8 text-xs" value={branch} onChange={(e) => setBranch(e.target.value)}>
                    <option value="">Default branch</option>
                    {branches.map((b) => <option key={b} value={b}>{b}</option>)}
                  </Select>
                )}
                <Button size="sm" variant="secondary" loading={reindex.isPending} onClick={() => reindex.mutate(false)}><RefreshCw />Re-index</Button>
              </>
            )}
          </div>
        )} />
      {idx ? (
        <div className="p-4">
          <div className="mb-4 flex items-center gap-3">
            <Badge tone={idx.status === 'completed' ? 'success' : idx.status === 'failed' ? 'danger' : idx.status === 'cancelled' ? 'neutral' : 'accent'}><StatusDot status={idx.status} />{idx.status}</Badge>
            <Progress value={progress} className="flex-1" tone={idx.status === 'failed' ? 'danger' : idx.status === 'completed' ? 'success' : 'primary'} />
            <span className="w-10 text-right text-xs tabular-nums text-muted">{progress}%</span>
          </div>
          {idx.error && <div role="alert" className="mb-4 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{idx.error.code}: {idx.error.message}</div>}
          <ol className="grid gap-1.5 sm:grid-cols-2">
            {idx.stages.map((s) => (
              <li key={s.name} className={cn('flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm', s.status === 'running' && 'bg-accent/5')}>
                <StageIcon status={s.status} />
                <span className={cn(s.status === 'pending' && 'text-muted')}>{STAGE_LABEL[s.name] ?? s.name}</span>
                {s.status === 'running' && live?.message && <span className="ml-auto truncate text-xs text-muted">{live.message}</span>}
              </li>
            ))}
          </ol>
          {idx.stats && Object.keys(idx.stats).length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2 text-xs text-muted">
              {['files', 'changed', 'removed', 'chunks', 'embedded', 'reused', 'deleted'].filter((k) => idx.stats![k] !== undefined).map((k) => (
                <Badge key={k}>{k}: {formatNumber(idx.stats![k])}</Badge>
              ))}
            </div>
          )}
          {idx.logs && idx.logs.length > 0 && (
            <details className="mt-4 text-xs">
              <summary className="cursor-pointer text-muted">Structured logs ({idx.logs.length})</summary>
              <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-md border bg-bg/60 p-2 font-mono">
                {idx.logs.map((l, i) => <div key={i} className={cn(l.level === 'error' ? 'text-danger' : l.level === 'warn' ? 'text-warning' : 'text-muted')}>[{new Date(l.at).toLocaleTimeString()}] {l.level}: {l.message}</div>)}
              </div>
            </details>
          )}
        </div>
      ) : <EmptyState title="No indexing runs yet" />}
    </Card>
  );
}

interface FileItem { path: string; language: string; lines: number; purpose: string; isTest: boolean; parseErrors: boolean }

function FileExplorer({ repoId, branch }: { repoId: string; branch: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const theme = useAppStore((s) => s.theme);
  const [filter, setFilter] = React.useState('');
  const selected = params.get('file');
  const line = Number(params.get('line') ?? 0) || undefined;
  const files = useQuery({ queryKey: ['files', repoId, branch], queryFn: () => api<FileItem[]>(`/repositories/${repoId}/files${qs({ branch })}`) });
  const content = useQuery({
    queryKey: ['file', repoId, branch, selected],
    queryFn: () => api<{ content: string; language: string; symbols: { name: string; kind: string; startLine: number; parent?: string }[] }>(`/repositories/${repoId}/files/content${qs({ branch, path: selected! })}`),
    enabled: Boolean(selected),
  });
  const editorRef = React.useRef<any>(null);
  React.useEffect(() => {
    if (editorRef.current && line && content.data) {
      editorRef.current.revealLineInCenter(line);
      editorRef.current.setSelection({ startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1000 });
    }
  }, [line, content.data]);
  const open = (path: string, l?: number) => router.replace(`/repositories/${repoId}?tab=files&file=${encodeURIComponent(path)}${l ? `&line=${l}` : ''}`, { scroll: false });
  const list = (files.data ?? []).filter((f) => f.path.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
      <Card className="flex max-h-[680px] flex-col">
        <div className="border-b p-2"><SearchInput value={filter} onChange={setFilter} placeholder="Filter files" /></div>
        <div className="flex-1 overflow-y-auto py-1">
          {files.isLoading ? <div className="space-y-2 p-3">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-5" />)}</div>
            : list.length === 0 ? <EmptyState title="No files" className="py-8" />
            : list.map((f) => (
              <button key={f.path} onClick={() => open(f.path)} title={f.path}
                className={cn('flex w-full items-center gap-2 px-3 py-1 text-left font-mono text-xs hover:bg-elevated', selected === f.path && 'bg-primary/10 text-primary')}>
                <FileCode2 className="size-3.5 shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate">{f.path}</span>
                {f.isTest && <span className="text-[10px] text-success">test</span>}
              </button>
            ))}
        </div>
        <p className="border-t px-3 py-2 text-[11px] text-muted">{files.data?.length ?? 0} indexed files</p>
      </Card>
      <Card className="min-h-[500px] overflow-hidden">
        {!selected ? <EmptyState icon={FileCode2} title="Select a file" description="Browse the exact snapshot CodeMind indexed. Citations from the assistant open here at the referenced line." />
          : content.isError ? <ErrorState error={content.error} />
          : (
            <div className="flex h-full flex-col">
              <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{selected}{line ? `:${line}` : ''}</span>
                {content.data && content.data.symbols.length > 0 && (
                  <Select aria-label="Jump to symbol" className="h-7 text-xs" value="" onChange={(e) => e.target.value && open(selected, Number(e.target.value))}>
                    <option value="">Jump to symbol…</option>
                    {content.data.symbols.map((s, i) => <option key={i} value={s.startLine}>{s.kind} {s.parent ? `${s.parent}.` : ''}{s.name} (L{s.startLine})</option>)}
                  </Select>
                )}
              </div>
              <div className="h-[620px]">
                {content.isLoading ? <Skeleton className="m-3 h-[580px]" /> : (
                  <Editor
                    value={content.data?.content}
                    language={LANGUAGE_FOR_MONACO[content.data?.language ?? ''] ?? 'plaintext'}
                    theme={theme === 'dark' ? 'vs-dark' : 'light'}
                    onMount={(ed) => { editorRef.current = ed; if (line) { ed.revealLineInCenter(line); ed.setSelection({ startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1000 }); } }}
                    options={{ readOnly: true, minimap: { enabled: false }, fontSize: 12.5, scrollBeyondLastLine: false, renderLineHighlight: 'all', domReadOnly: true }}
                  />
                )}
              </div>
            </div>
          )}
      </Card>
    </div>
  );
}

function HistoryTab({ repoId, branch }: { repoId: string; branch: string }) {
  const hist = useQuery({ queryKey: ['git-history', repoId, branch], queryFn: () => api<null | { commits: { sha: string; message: string; author: string; date: string }[]; hotspots: { name: string; count: number }[]; bugFixHotspots: { name: string; count: number }[]; authors: { name: string; count: number }[]; sampledCommits: number }>(`/repositories/${repoId}/history${qs({ branch })}`) });
  const indexes = useQuery({ queryKey: ['indexes', repoId], queryFn: () => apiPage<RepositoryIndex>(`/repositories/${repoId}/indexes?pageSize=10`) });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="Indexing runs" />
        <div className="divide-y">
          {indexes.isLoading ? <div className="p-4"><Skeleton className="h-24" /></div> : indexes.data?.data.map((i) => (
            <div key={i._id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <StatusDot status={i.status} /><span className="w-20 text-xs capitalize">{i.status}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted">{i.branch}{i.commitSha ? `@${i.commitSha.slice(0, 7)}` : ''}</span>
              <span className="text-xs text-muted">{i.trigger}</span><span className="w-16 text-right text-xs text-muted">{timeAgo(i.createdAt)}</span>
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <CardHeader title="Git history intelligence" description={hist.data ? `From the Git provider API (${hist.data.sampledCommits} commits sampled for file changes)` : undefined} />
        {hist.isLoading ? <div className="p-4"><Skeleton className="h-32" /></div> : !hist.data ? (
          <EmptyState icon={GitCommit} title="No Git history available" description="History is only available for GitHub repositories (uploaded archives have none)." className="py-8" />
        ) : (
          <div className="space-y-4 p-4 text-sm">
            <div>
              <p className="mb-2 text-xs font-medium text-muted">Frequently modified files</p>
              {hist.data.hotspots.slice(0, 8).map((h) => <div key={h.name} className="flex justify-between py-0.5 font-mono text-xs"><span className="truncate">{h.name}</span><span className="text-muted">{h.count}</span></div>)}
            </div>
            {hist.data.bugFixHotspots.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-medium text-muted">Files touched by fix/bug commits</p>
                {hist.data.bugFixHotspots.slice(0, 6).map((h) => <div key={h.name} className="flex justify-between py-0.5 font-mono text-xs"><span className="truncate">{h.name}</span><span className="text-warning">{h.count}</span></div>)}
              </div>
            )}
            <div>
              <p className="mb-2 text-xs font-medium text-muted">Recent commits</p>
              {hist.data.commits.slice(0, 8).map((c) => <div key={c.sha} className="flex gap-2 py-0.5 text-xs"><span className="font-mono text-accent">{c.sha.slice(0, 7)}</span><span className="min-w-0 flex-1 truncate">{c.message}</span><span className="text-muted">{c.author}</span></div>)}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function RepoDetail() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const setRepository = useAppStore((s) => s.setRepository);
  const repo = useRepository(id);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [tab, setTab] = React.useState(params.get('file') ? 'files' : params.get('tab') ?? 'overview');
  const del = useMutation({
    mutationFn: () => api(`/repositories/${id}`, { method: 'DELETE' }),
    onSuccess: () => { toast.success('Repository disconnected and its index deleted'); qc.invalidateQueries({ queryKey: ['repositories'] }); router.replace('/repositories'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (repo.isError) return <Page><ErrorState error={repo.error} onRetry={() => repo.refetch()} /></Page>;
  if (repo.isLoading || !repo.data) return <Page><Skeleton className="mb-4 h-12 w-1/2" /><Skeleton className="h-64" /></Page>;
  const { repository: r, branches, latestIndex, role } = repo.data;
  const canWrite = ['developer', 'admin', 'owner'].includes(role);
  const isAdmin = ['admin', 'owner'].includes(role);
  const indexedBranch = branches.find((b) => b.lastIndexedSha)?.name ?? r.defaultBranch;

  return (
    <Page>
      <div className="mb-3 flex items-center gap-1 text-xs text-muted"><Link href="/repositories" className="hover:text-fg">Repositories</Link><ChevronRight className="size-3" />{r.name}</div>
      <PageHeader icon={r.provider === 'github' ? Github : FolderGit2} title={r.fullName} description={r.description ?? (r.provider === 'upload' ? 'Uploaded archive snapshot' : undefined)}
        actions={<>
          {r.htmlUrl && <Button variant="secondary" size="sm" asChild><a href={r.htmlUrl} target="_blank" rel="noopener noreferrer"><Github />GitHub</a></Button>}
          <Button size="sm" onClick={() => { setRepository(r._id, indexedBranch); router.push('/assistant'); }} disabled={!r.lastIndexedAt}><Play />Ask the assistant</Button>
          {isAdmin && <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)} aria-label="Delete repository"><Trash2 className="text-danger" /></Button>}
        </>} />
      <Tabs value={tab} onValueChange={(v) => { setTab(v); router.replace(`/repositories/${id}?tab=${v}`, { scroll: false }); }}>
        <TabsList className="mb-4">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="files" disabled={!r.lastIndexedAt}>Files</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatCard label="Files" value={formatNumber(r.stats.files)} icon={FileCode2} />
            <StatCard label="Functions" value={formatNumber(r.stats.functions)} icon={FileCode2} tone="purple" />
            <StatCard label="API endpoints" value={formatNumber(r.stats.endpoints)} icon={FileCode2} tone="accent" />
            <StatCard label="DB models" value={formatNumber(r.stats.models)} icon={FileCode2} tone="warning" />
            <Card className="flex items-center gap-3 p-4"><HealthRing score={r.healthScore} /><div><p className="text-xs text-muted">Health score</p><p className="text-[11px] text-muted">Based on open findings</p></div></Card>
          </div>
          <IndexPanel repoId={r._id} index={latestIndex} canWrite={canWrite} provider={r.provider} branches={branches.map((b) => b.name)} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Branches" description="Each branch is indexed and retrieved in isolation" />
              <div className="divide-y">
                {branches.map((b) => (
                  <div key={b._id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <GitBranch className="size-4 text-muted" /><span className="font-medium">{b.name}</span>{b.isDefault && <Badge tone="primary">default</Badge>}
                    <span className="ml-auto font-mono text-xs text-muted">{b.lastIndexedSha ? b.lastIndexedSha.slice(0, 7) : 'not indexed'}</span>
                    <StatusDot status={b.status === 'not_indexed' ? 'pending' : b.status} />
                  </div>
                ))}
              </div>
            </Card>
            <Card>
              <CardHeader title="Languages" />
              <div className="space-y-2 p-4">
                {Object.entries(r.stats.languages ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([lang, n]) => (
                  <div key={lang} className="flex items-center gap-3 text-sm">
                    <span className="w-24 text-xs">{lang}</span>
                    <div className="h-1.5 flex-1 rounded-full bg-elevated"><div className="h-full rounded-full bg-primary" style={{ width: `${(n / Math.max(1, r.stats.files)) * 100}%` }} /></div>
                    <span className="w-8 text-right text-xs tabular-nums text-muted">{n}</span>
                  </div>
                ))}
                {!Object.keys(r.stats.languages ?? {}).length && <p className="text-sm text-muted">Available after indexing.</p>}
              </div>
            </Card>
          </div>
        </TabsContent>
        <TabsContent value="files"><FileExplorer repoId={r._id} branch={indexedBranch} /></TabsContent>
        <TabsContent value="history"><HistoryTab repoId={r._id} branch={indexedBranch} /></TabsContent>
      </Tabs>
      <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} title={`Disconnect ${r.fullName}?`} confirmLabel="Disconnect & delete data" loading={del.isPending} onConfirm={() => del.mutate()}
        description="This removes the index, embeddings, findings, conversations and patches for this repository from CodeMind. Your source repository is not modified." />
    </Page>
  );
}

export default function RepositoryPage() {
  return <React.Suspense><RepoDetail /></React.Suspense>;
}
