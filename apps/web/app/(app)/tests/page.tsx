'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FileCode2, FlaskConical, History, Info, Sparkles, Target } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Page, RequireIndexedRepo } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Field, SearchInput, Select } from '@/components/ui/form';
import { Badge, Card, CardHeader, EmptyState, ErrorState, Pagination, Skeleton, Spinner } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/domain';
import { TestResult } from '@/features/tests/test-result';
import { canWrite, useSelection } from '@/hooks/queries';
import { ApiError, api, apiPage, errorMessage, qs } from '@/lib/api';
import type { TestGenerationItem } from '@/lib/types';
import { cn, timeAgo } from '@/lib/utils';

type RepoFile = { path: string; language?: string; purpose?: string; isTest?: boolean };
type FileContent = { content: string; symbols: { name: string; kind: string; startLine: number }[] };
type Gaps = { gaps: { filePath: string; symbol: string; line: number }[]; testFiles: number; note: string };

const KINDS = [
  { id: 'unit', label: 'Unit' }, { id: 'integration', label: 'Integration' }, { id: 'api', label: 'API' },
  { id: 'edge', label: 'Edge cases' }, { id: 'regression', label: 'Regression' },
] as const;
type Kind = (typeof KINDS)[number]['id'];

export default function TestsPage() {
  return (
    <Page wide>
      <PageHeader icon={FlaskConical} title="Test Generator"
        description="Generate framework-aware tests for any indexed file or function. Review and edit, approve, then apply to an isolated patch workspace and run in a sandbox." />
      <RequireIndexedRepo><TestGenerator /></RequireIndexedRepo>
    </Page>
  );
}

function TestGenerator() {
  const { repositoryId, branch, role } = useSelection();
  const writable = canWrite(role);
  const qc = useQueryClient();
  const [filePath, setFilePath] = React.useState('');
  const [symbol, setSymbol] = React.useState('');
  const [kinds, setKinds] = React.useState<Kind[]>(['unit', 'edge']);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [llmMissing, setLlmMissing] = React.useState<string | null>(null);

  React.useEffect(() => { setFilePath(''); setSymbol(''); setSelectedId(null); }, [repositoryId, branch]);

  const generate = useMutation({
    mutationFn: () => api<TestGenerationItem>('/tests/generate', { method: 'POST', body: { repositoryId, branch, filePath, symbol: symbol || undefined, kinds } }),
    onMutate: () => setLlmMissing(null),
    onSuccess: (t) => {
      qc.setQueryData(['test-generation', t._id], t);
      qc.invalidateQueries({ queryKey: ['test-generations', repositoryId] });
      setSelectedId(t._id);
      toast.success(`Generated ${t.tests.length} test case${t.tests.length === 1 ? '' : 's'}`);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 424 && e.code === 'LLM_NOT_CONFIGURED') setLlmMissing(e.message);
      else toast.error(errorMessage(e));
    },
  });

  const selected = useQuery({ queryKey: ['test-generation', selectedId], queryFn: () => api<TestGenerationItem>(`/tests/${selectedId}`), enabled: Boolean(selectedId) });

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card>
          <CardHeader title="Target" description={`Branch ${branch}`} />
          <div className="space-y-4 p-4">
            <FilePicker repositoryId={repositoryId!} branch={branch} value={filePath} onChange={(p) => { setFilePath(p); setSymbol(''); }} />
            <SymbolPicker repositoryId={repositoryId!} branch={branch} path={filePath} value={symbol} onChange={setSymbol} />
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted">Test kinds</p>
              <div className="flex flex-wrap gap-1.5">
                {KINDS.map((k) => {
                  const on = kinds.includes(k.id);
                  return (
                    <button key={k.id} type="button" aria-pressed={on}
                      onClick={() => setKinds((prev) => (on ? prev.filter((x) => x !== k.id) : [...prev, k.id]))}
                      className={cn('rounded-full border px-2.5 py-1 text-xs transition-colors', on ? 'border-primary/40 bg-primary/10 text-primary' : 'text-muted hover:bg-elevated hover:text-fg')}>
                      {k.label}
                    </button>
                  );
                })}
              </div>
            </div>
            {writable ? (
              <Button className="w-full" disabled={!filePath || kinds.length === 0} loading={generate.isPending} onClick={() => generate.mutate()}>
                <Sparkles />Generate tests
              </Button>
            ) : <p className="rounded-md border bg-elevated/50 px-3 py-2 text-xs text-muted">Generating tests requires the developer role or higher.</p>}
            {llmMissing && (
              <div role="alert" className="flex gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span><span className="font-medium">An LLM provider must be configured</span> on the server to generate tests. {llmMissing}</span>
              </div>
            )}
          </div>
        </Card>
        <HistoryCard repositoryId={repositoryId!} selectedId={selectedId} onSelect={setSelectedId} />
        <CoverageGapsCard repositoryId={repositoryId!} branch={branch} onPick={(g) => { setFilePath(g.filePath); setSymbol(g.symbol); }} />
      </div>

      <div className="min-w-0">
        {generate.isPending ? (
          <Card className="p-6"><Spinner label="Analyzing the file, related code and existing tests…" /><div className="mt-4 space-y-2"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-[360px] w-full" /></div></Card>
        ) : !selectedId ? (
          <Card><EmptyState icon={FlaskConical} title="No test generation selected" description="Pick a file (and optionally a function), choose test kinds and generate — or reopen a previous generation from the history." /></Card>
        ) : selected.isLoading ? (
          <div className="space-y-3"><Skeleton className="h-20 w-full" /><Skeleton className="h-[420px] w-full" /></div>
        ) : selected.isError ? (
          <Card><ErrorState error={selected.error} onRetry={() => selected.refetch()} /></Card>
        ) : selected.data ? <TestResult item={selected.data} writable={writable} /> : null}
      </div>
    </div>
  );
}

function FilePicker({ repositoryId, branch, value, onChange }: { repositoryId: string; branch: string; value: string; onChange: (p: string) => void }) {
  const [q, setQ] = React.useState('');
  const files = useQuery({
    queryKey: ['repo-files', repositoryId, branch],
    queryFn: () => api<RepoFile[]>(`/repositories/${repositoryId}/files${qs({ branch })}`),
    staleTime: 60_000,
  });
  const source = React.useMemo(() => (files.data ?? []).filter((f) => !f.isTest), [files.data]);
  const matches = React.useMemo(() => {
    const ql = q.toLowerCase();
    return source.filter((f) => !ql || f.path.toLowerCase().includes(ql)).slice(0, 150);
  }, [source, q]);

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted">Source file</p>
      {value && <p className="flex items-center gap-1.5 truncate rounded-md border border-primary/30 bg-primary/5 px-2 py-1.5 font-mono text-xs"><FileCode2 className="size-3.5 shrink-0 text-primary" />{value}</p>}
      <SearchInput value={q} onChange={setQ} placeholder="Search files…" />
      <div className="max-h-56 overflow-y-auto rounded-md border">
        {files.isLoading ? <div className="space-y-1.5 p-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-6 w-full" />)}</div>
          : files.isError ? <ErrorState error={files.error} onRetry={() => files.refetch()} />
          : matches.length === 0 ? <p className="p-3 text-xs text-muted">{source.length === 0 ? 'No non-test source files indexed.' : 'No files match.'}</p>
          : matches.map((f) => (
            <button key={f.path} type="button" onClick={() => onChange(f.path)} title={f.purpose}
              className={cn('block w-full truncate px-2.5 py-1.5 text-left font-mono text-xs transition-colors hover:bg-elevated', f.path === value && 'bg-primary/10 text-primary')}>
              {f.path}
            </button>
          ))}
      </div>
      {source.length > matches.length && <p className="text-[11px] text-muted">Showing {matches.length} of {source.length} — refine the search.</p>}
    </div>
  );
}

function SymbolPicker({ repositoryId, branch, path, value, onChange }: { repositoryId: string; branch: string; path: string; value: string; onChange: (s: string) => void }) {
  const content = useQuery({
    queryKey: ['file-content', repositoryId, branch, path],
    queryFn: () => api<FileContent>(`/repositories/${repositoryId}/files/content${qs({ branch, path })}`),
    enabled: Boolean(path),
    staleTime: 60_000,
  });
  const symbols = (content.data?.symbols ?? []).filter((s) => ['function', 'method', 'component', 'class'].includes(s.kind));
  return (
    <Field label="Function (optional)" htmlFor="symbol" hint={path && content.isError ? errorMessage(content.error) : 'Leave empty to target the whole file.'}>
      <Select id="symbol" className="w-full" value={value} disabled={!path || content.isLoading} onChange={(e) => onChange(e.target.value)}>
        <option value="">{content.isLoading ? 'Loading symbols…' : 'Whole file'}</option>
        {value && !symbols.some((s) => s.name === value) && <option value={value}>{value}</option>}
        {symbols.map((s) => <option key={`${s.name}-${s.startLine}`} value={s.name}>{s.name} · {s.kind} · L{s.startLine}</option>)}
      </Select>
    </Field>
  );
}

function HistoryCard({ repositoryId, selectedId, onSelect }: { repositoryId: string; selectedId: string | null; onSelect: (id: string) => void }) {
  const [page, setPage] = React.useState(1);
  const list = useQuery({
    queryKey: ['test-generations', repositoryId, page],
    queryFn: () => apiPage<TestGenerationItem>(`/tests${qs({ repositoryId, page, pageSize: 8 })}`),
  });
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-1.5"><History className="size-3.5 text-muted" />Previous generations</span>} />
      {list.isLoading ? <div className="space-y-2 p-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} />
        : !list.data?.data.length ? <p className="px-4 py-5 text-center text-xs text-muted">No tests generated for this repository yet.</p>
        : (
          <>
            <ul className="divide-y">
              {list.data.data.map((t) => (
                <li key={t._id}>
                  <button type="button" onClick={() => onSelect(t._id)} className={cn('w-full px-4 py-2.5 text-left transition-colors hover:bg-elevated/60', selectedId === t._id && 'bg-primary/5')}>
                    <p className="truncate font-mono text-xs">{t.filePath}{t.symbol ? ` › ${t.symbol}` : ''}</p>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                      <Badge tone={t.status === 'approved' ? 'success' : t.status === 'applied' ? 'accent' : 'neutral'} className="capitalize">{t.status}</Badge>
                      <span>{t.framework}</span><span>·</span><span>{timeAgo(t.createdAt)}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            <Pagination page={list.data.meta.page} totalPages={list.data.meta.totalPages} onPage={setPage} />
          </>
        )}
    </Card>
  );
}

function CoverageGapsCard({ repositoryId, branch, onPick }: { repositoryId: string; branch: string; onPick: (g: Gaps['gaps'][number]) => void }) {
  const gaps = useQuery({
    queryKey: ['coverage-gaps', repositoryId, branch],
    queryFn: () => api<Gaps>(`/tests/coverage-gaps${qs({ repositoryId, branch })}`),
    staleTime: 5 * 60_000,
  });
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-1.5"><Target className="size-3.5 text-muted" />Coverage gaps</span>}
        action={gaps.data ? <Badge tone={gaps.data.gaps.length ? 'warning' : 'success'}>{gaps.data.gaps.length}{gaps.data.gaps.length >= 200 ? '+' : ''}</Badge> : undefined} />
      {gaps.isLoading ? <div className="space-y-2 p-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-7 w-full" />)}</div>
        : gaps.isError ? <ErrorState error={gaps.error} onRetry={() => gaps.refetch()} />
        : gaps.data ? (
          <>
            <p className="flex gap-1.5 border-b px-4 py-2 text-[11px] text-muted"><Info className="mt-px size-3 shrink-0" />{gaps.data.note} ({gaps.data.testFiles} test file{gaps.data.testFiles === 1 ? '' : 's'} scanned.)</p>
            {gaps.data.gaps.length === 0 ? <p className="px-4 py-4 text-xs text-muted">Every exported function is referenced by at least one test file.</p> : (
              <ul className="max-h-64 divide-y overflow-y-auto">
                {gaps.data.gaps.map((g) => (
                  <li key={`${g.filePath}:${g.symbol}:${g.line}`}>
                    <button type="button" onClick={() => onPick(g)} className="w-full px-4 py-2 text-left hover:bg-elevated/60" title="Use as generation target">
                      <p className="truncate font-mono text-xs text-fg">{g.symbol}</p>
                      <p className="truncate font-mono text-[11px] text-muted">{g.filePath}:{g.line}</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}
    </Card>
  );
}
