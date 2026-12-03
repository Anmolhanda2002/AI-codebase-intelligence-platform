'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, ArrowRight, FileDiff, FolderGit2, GitCommitHorizontal, GitCompare, History, Info, Minus, Plus, ShieldAlert, Sparkles } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { Page } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Markdown } from '@/components/ui/code';
import { PageHeader, SeverityBadge, StatCard } from '@/components/ui/domain';
import { Field, Select } from '@/components/ui/form';
import { Badge, Card, CardHeader, EmptyState, ErrorState, Pagination, Skeleton, Spinner, Table, TBody, THead, TR, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { useSelection } from '@/hooks/queries';
import { api, apiPage, errorMessage, qs } from '@/lib/api';
import type { Branch, Severity } from '@/lib/types';
import { cn, timeAgo } from '@/lib/utils';

type Change = 'added' | 'removed' | 'modified' | string;
interface ComparisonResult {
  addedFiles: string[]; deletedFiles: string[]; modifiedFiles: string[]; renamedFiles: { from?: string; to: string }[];
  changedFunctions: { filePath: string; symbol: string; change: Change; kind: string }[];
  changedApis: { method: string; path: string; change: Change; filePath: string }[];
  changedFields: { model: string; field: string; change: Change; filePath?: string }[];
  dependencyChanges: { name: string; before?: string | null; after?: string | null; manifest?: string }[];
  breakingChanges: { type: string; filePath: string; detail: string; severity: Severity }[];
  missingTests: string[];
  potentialRegressions: { filePath: string; symbol: string; reason: string }[];
  stats: { files: number; additions: number; deletions: number };
  aheadBy: number; behindBy: number; commits: number; truncated: boolean;
}
interface BranchComparison {
  _id: string; base: string; head: string; baseSha: string; headSha: string; status: 'running' | 'completed' | 'failed';
  summary?: string | null; error?: string; result: ComparisonResult | null; createdAt: string; cached?: boolean;
}

const short = (sha?: string) => (sha ? sha.slice(0, 7) : '—');
const SEV_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export default function BranchesPage() {
  const s = useSelection();
  return (
    <Page wide>
      <PageHeader icon={GitCompare} title="Branch Comparison"
        description="Compare two branches at exact commit SHAs: changed files, functions, APIs, database fields and dependencies, with breaking-change detection and an AI summary." />
      {s.isLoading ? <div className="space-y-3"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-64 w-full" /></div>
        : !s.hasRepos || !s.repository ? (
          <Card><EmptyState icon={FolderGit2} title="Connect a repository to get started" description="Branch comparison works with GitHub-connected repositories."
            action={<Button asChild><Link href="/repositories">Connect repository</Link></Button>} /></Card>
        ) : s.repository.provider !== 'github' ? (
          <Card><EmptyState icon={GitCompare} title="Branch comparison needs a GitHub-connected repository"
            description={`"${s.repository.fullName}" was uploaded as a ZIP archive, which has no branch history. Import the repository from GitHub to compare branches.`}
            action={<Button variant="secondary" asChild><Link href="/repositories">Manage repositories</Link></Button>} /></Card>
        ) : <Comparer repositoryId={s.repository._id} defaultBranch={s.repository.defaultBranch} />}
    </Page>
  );
}

function Comparer({ repositoryId, defaultBranch }: { repositoryId: string; defaultBranch: string }) {
  const qc = useQueryClient();
  const [base, setBase] = React.useState('');
  const [head, setHead] = React.useState('');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const branches = useQuery({
    queryKey: ['repo-branches-remote', repositoryId],
    queryFn: () => api<{ tracked: Branch[]; remote: { name: string; sha: string }[] }>(`/repositories/${repositoryId}/branches${qs({ remote: true })}`),
    staleTime: 60_000,
  });
  const names = React.useMemo(() => {
    const set = new Set<string>([...(branches.data?.remote ?? []).map((b) => b.name), ...(branches.data?.tracked ?? []).map((b) => b.name)]);
    return [...set].sort((a, b) => (a === defaultBranch ? -1 : b === defaultBranch ? 1 : a.localeCompare(b)));
  }, [branches.data, defaultBranch]);

  React.useEffect(() => { setBase(''); setHead(''); setSelectedId(null); }, [repositoryId]);
  React.useEffect(() => {
    if (!names.length) return;
    if (!base || !names.includes(base)) setBase(names.includes(defaultBranch) ? defaultBranch : names[0]);
    if (!head || !names.includes(head)) setHead(names.find((n) => n !== (base || defaultBranch)) ?? '');
  }, [names, defaultBranch, base, head]);

  const compare = useMutation({
    mutationFn: () => api<BranchComparison>('/branches/compare', { method: 'POST', body: { repositoryId, base, head } }),
    onSuccess: (c) => {
      qc.setQueryData(['branch-comparison', c._id], c);
      qc.invalidateQueries({ queryKey: ['branch-comparisons', repositoryId] });
      setSelectedId(c._id);
      toast.success(c.cached ? 'Loaded cached comparison for these exact commits' : 'Comparison complete');
    },
    onError: (e) => { toast.error(errorMessage(e)); qc.invalidateQueries({ queryKey: ['branch-comparisons', repositoryId] }); },
  });
  const detail = useQuery({
    queryKey: ['branch-comparison', selectedId],
    queryFn: () => api<BranchComparison>(`/branches/comparisons/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  return (
    <div className="space-y-4">
      <Card>
        {branches.isLoading ? <div className="flex gap-3 p-4"><Skeleton className="h-9 flex-1" /><Skeleton className="h-9 flex-1" /><Skeleton className="h-9 w-28" /></div>
          : branches.isError ? <ErrorState title="Could not load branches from GitHub" error={branches.error} onRetry={() => branches.refetch()} />
          : names.length < 2 ? <EmptyState icon={GitCompare} title="Only one branch found" description="Push another branch to GitHub to compare it against the default branch." className="py-8" />
          : (
            <form className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); compare.mutate(); }}>
              <div className="flex-1"><Field label="Base" htmlFor="base"><Select id="base" className="w-full" value={base} onChange={(e) => setBase(e.target.value)}>{names.map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field></div>
              <ArrowRight className="mx-auto hidden size-4 shrink-0 text-muted sm:mb-2.5 sm:block" />
              <div className="flex-1"><Field label="Compare (head)" htmlFor="head"><Select id="head" className="w-full" value={head} onChange={(e) => setHead(e.target.value)}>{names.map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field></div>
              <Button type="submit" disabled={!base || !head || base === head} loading={compare.isPending}><GitCompare />Compare</Button>
            </form>
          )}
        {base && head && base === head && <p className="border-t px-4 py-2 text-xs text-warning">Choose two different branches.</p>}
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          {compare.isPending ? (
            <Card className="p-6"><Spinner label="Fetching commits and analyzing changes…" /><div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div><Skeleton className="mt-4 h-56 w-full" /></Card>
          ) : !selectedId ? (
            <Card><EmptyState icon={GitCompare} title="No comparison selected" description="Choose a base and head branch and run a comparison, or reopen one from the history." /></Card>
          ) : detail.isLoading ? (
            <div className="space-y-3"><Skeleton className="h-20 w-full" /><Skeleton className="h-72 w-full" /></div>
          ) : detail.isError ? (
            <Card><ErrorState error={detail.error} onRetry={() => detail.refetch()} /></Card>
          ) : detail.data ? <ComparisonView c={detail.data} /> : null}
        </div>
        <ComparisonHistory repositoryId={repositoryId} selectedId={selectedId} onSelect={setSelectedId} />
      </div>
    </div>
  );
}

function ComparisonView({ c }: { c: BranchComparison }) {
  const r = c.result;
  const header = (
    <Card className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
      <span className="flex items-center gap-1.5"><Badge>{c.base}</Badge><code className="font-mono text-xs text-muted">{short(c.baseSha)}</code></span>
      <ArrowRight className="size-3.5 text-muted" />
      <span className="flex items-center gap-1.5"><Badge tone="primary">{c.head}</Badge><code className="font-mono text-xs text-muted">{short(c.headSha)}</code></span>
      <span className="text-xs text-muted">{timeAgo(c.createdAt)}</span>
      {c.cached && <Badge tone="accent">Cached for these commits</Badge>}
    </Card>
  );
  if (c.status === 'failed') return <div className="space-y-4">{header}<Card><ErrorState title="This comparison failed" error={c.error} /></Card></div>;
  if (!r) return <div className="space-y-4">{header}<Card><EmptyState icon={GitCompare} title="Comparison still running" description="Refresh in a moment to see the result." /></Card></div>;

  const breaking = [...r.breakingChanges].sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity));
  const categories = [
    { name: 'Functions', count: r.changedFunctions.length },
    { name: 'APIs', count: r.changedApis.length },
    { name: 'DB fields', count: r.changedFields.length },
    { name: 'Deps', count: r.dependencyChanges.length },
    { name: 'Breaking', count: r.breakingChanges.length },
    { name: 'No tests', count: r.missingTests.length },
  ];

  return (
    <div className="space-y-4">
      {header}
      {r.truncated && <p className="flex gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs"><Info className="mt-px size-3.5 shrink-0 text-warning" />More than 300 files changed — only the first 300 were analyzed.</p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Files changed" value={r.stats.files} icon={FileDiff} hint={`${r.addedFiles.length} added · ${r.deletedFiles.length} deleted`} />
        <StatCard label="Additions" value={`+${r.stats.additions}`} icon={Plus} tone="success" delay={0.03} />
        <StatCard label="Deletions" value={`−${r.stats.deletions}`} icon={Minus} tone="danger" delay={0.06} />
        <StatCard label="Commits" value={r.commits} icon={GitCommitHorizontal} tone="accent" hint={`${r.aheadBy} ahead · ${r.behindBy} behind`} delay={0.09} />
      </div>

      <Card className={cn(breaking.length && 'border-danger/40')}>
        <CardHeader title={<span className="flex items-center gap-1.5"><AlertOctagon className={cn('size-4', breaking.length ? 'text-danger' : 'text-muted')} />Breaking changes</span>}
          description="Detected statically from the diff between the merge base and head." action={<Badge tone={breaking.length ? 'danger' : 'success'}>{breaking.length}</Badge>} />
        {breaking.length === 0 ? <p className="px-4 py-4 text-sm text-muted">No breaking changes detected.</p> : (
          <ul className="divide-y">
            {breaking.map((b, i) => (
              <li key={i} className="flex flex-col gap-1.5 px-4 py-2.5 sm:flex-row sm:items-start sm:gap-3">
                <SeverityBadge severity={b.severity} />
                <div className="min-w-0">
                  <p className="text-sm">{b.detail}</p>
                  <p className="truncate font-mono text-[11px] text-muted">{b.type} · {b.filePath}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
        <Card>
          <CardHeader title={<span className="flex items-center gap-1.5"><Sparkles className="size-3.5 text-secondary" />AI summary</span>} />
          <div className="px-4 py-3">
            {c.summary ? <Markdown>{c.summary}</Markdown> : <p className="text-sm text-muted">No AI summary for this comparison (no LLM provider configured or summarization skipped). The structured analysis below is computed from the code diff.</p>}
          </div>
        </Card>
        <Card>
          <CardHeader title="Change categories" description="Number of changed items per category" />
          <div className="h-56 px-2 py-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categories} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }} barCategoryGap={6}>
                <CartesianGrid horizontal={false} stroke="rgb(var(--border))" strokeDasharray="3 3" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: 'rgb(var(--muted))' }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={70} tick={{ fontSize: 11, fill: 'rgb(var(--muted))' }} axisLine={false} tickLine={false} />
                <ChartTooltip cursor={{ fill: 'rgb(var(--elevated))' }} contentStyle={{ background: 'rgb(var(--card))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 12 }} labelStyle={{ color: 'rgb(var(--fg))' }} itemStyle={{ color: 'rgb(var(--fg))' }} />
                <Bar dataKey="count" name="Items" fill="rgb(var(--primary))" radius={[0, 4, 4, 0]} maxBarSize={14} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <Card>
        <Tabs defaultValue="files">
          <div className="overflow-x-auto border-b px-4 py-2.5">
            <TabsList>
              <TabsTrigger value="files">Files ({r.stats.files})</TabsTrigger>
              <TabsTrigger value="functions">Functions ({r.changedFunctions.length})</TabsTrigger>
              <TabsTrigger value="apis">APIs ({r.changedApis.length})</TabsTrigger>
              <TabsTrigger value="fields">DB fields ({r.changedFields.length})</TabsTrigger>
              <TabsTrigger value="deps">Dependencies ({r.dependencyChanges.length})</TabsTrigger>
              <TabsTrigger value="tests">Missing tests ({r.missingTests.length})</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="files">
            <ul className="divide-y font-mono text-xs">
              {r.addedFiles.map((f) => <FileRow key={`a${f}`} change="added" path={f} />)}
              {r.modifiedFiles.map((f) => <FileRow key={`m${f}`} change="modified" path={f} />)}
              {r.renamedFiles.map((f) => <FileRow key={`r${f.to}`} change="renamed" path={`${f.from ?? '?'} → ${f.to}`} />)}
              {r.deletedFiles.map((f) => <FileRow key={`d${f}`} change="removed" path={f} />)}
            </ul>
            {r.stats.files === 0 && <Empty text="No file changes." />}
          </TabsContent>
          <TabsContent value="functions">
            {r.changedFunctions.length === 0 ? <Empty text="No function-level changes detected." /> : (
              <Table><THead><tr><th>Change</th><th>Symbol</th><th>Kind</th><th>File</th></tr></THead>
                <TBody>{r.changedFunctions.map((f, i) => <TR key={i}><td><ChangeBadge change={f.change} /></td><td className="font-mono text-xs">{f.symbol}</td><td className="text-xs text-muted">{f.kind}</td><td className="font-mono text-xs text-muted">{f.filePath}</td></TR>)}</TBody>
              </Table>
            )}
            {r.potentialRegressions.length > 0 && (
              <div className="border-t px-4 py-3">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-warning"><ShieldAlert className="size-3.5" />Potential regressions ({r.potentialRegressions.length})</p>
                <ul className="space-y-1 text-xs">{r.potentialRegressions.map((p, i) => <li key={i}><span className="font-mono">{p.symbol}</span> <span className="text-muted">in {p.filePath} — {p.reason}</span></li>)}</ul>
              </div>
            )}
          </TabsContent>
          <TabsContent value="apis">
            {r.changedApis.length === 0 ? <Empty text="No API endpoint changes detected." /> : (
              <Table><THead><tr><th>Change</th><th>Endpoint</th><th>File</th></tr></THead>
                <TBody>{r.changedApis.map((a, i) => <TR key={i}><td><ChangeBadge change={a.change} /></td><td className="font-mono text-xs"><span className="font-semibold text-primary">{a.method.toUpperCase()}</span> {a.path}</td><td className="font-mono text-xs text-muted">{a.filePath}</td></TR>)}</TBody>
              </Table>
            )}
          </TabsContent>
          <TabsContent value="fields">
            {r.changedFields.length === 0 ? <Empty text="No database model field changes detected." /> : (
              <Table><THead><tr><th>Change</th><th>Model</th><th>Field</th></tr></THead>
                <TBody>{r.changedFields.map((f, i) => <TR key={i}><td><ChangeBadge change={f.change} /></td><td className="font-mono text-xs">{f.model}</td><td className="font-mono text-xs">{f.field}</td></TR>)}</TBody>
              </Table>
            )}
          </TabsContent>
          <TabsContent value="deps">
            {r.dependencyChanges.length === 0 ? <Empty text="No dependency changes." /> : (
              <Table><THead><tr><th>Package</th><th>Before</th><th>After</th></tr></THead>
                <TBody>{r.dependencyChanges.map((d, i) => <TR key={i}><td className="font-mono text-xs">{d.name}</td><td className="font-mono text-xs text-muted">{d.before ?? '—'}</td><td className="font-mono text-xs">{d.after ?? <span className="text-danger">removed</span>}</td></TR>)}</TBody>
              </Table>
            )}
          </TabsContent>
          <TabsContent value="tests">
            {r.missingTests.length === 0 ? <Empty text="Every changed source file has a matching test change." /> : (
              <>
                <p className="border-b px-4 py-2 text-xs text-muted">Changed source files with no correspondingly named test file changed in this diff.</p>
                <ul className="divide-y font-mono text-xs">{r.missingTests.map((f) => <li key={f} className="px-4 py-2">{f}</li>)}</ul>
              </>
            )}
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}

const Empty = ({ text }: { text: string }) => <p className="px-4 py-6 text-center text-sm text-muted">{text}</p>;

function ChangeBadge({ change }: { change: Change }) {
  const tone = change === 'added' ? 'success' : change === 'removed' ? 'danger' : change === 'renamed' ? 'accent' : 'warning';
  return <Badge tone={tone} className="capitalize">{change}</Badge>;
}
function FileRow({ change, path }: { change: Change; path: string }) {
  return <li className="flex items-center gap-3 px-4 py-2"><ChangeBadge change={change} /><span className="min-w-0 truncate">{path}</span></li>;
}

function ComparisonHistory({ repositoryId, selectedId, onSelect }: { repositoryId: string; selectedId: string | null; onSelect: (id: string) => void }) {
  const [page, setPage] = React.useState(1);
  const list = useQuery({
    queryKey: ['branch-comparisons', repositoryId, page],
    queryFn: () => apiPage<BranchComparison>(`/branches/comparisons${qs({ repositoryId, page, pageSize: 10 })}`),
  });
  return (
    <Card className="h-fit">
      <CardHeader title={<span className="flex items-center gap-1.5"><History className="size-3.5 text-muted" />History</span>} />
      {list.isLoading ? <div className="space-y-2 p-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} />
        : !list.data?.data.length ? <p className="px-4 py-5 text-center text-xs text-muted">No comparisons yet.</p>
        : (
          <>
            <ul className="divide-y">
              {list.data.data.map((c) => (
                <li key={c._id}>
                  <button type="button" onClick={() => onSelect(c._id)} className={cn('w-full px-4 py-2.5 text-left hover:bg-elevated/60', selectedId === c._id && 'bg-primary/5')}>
                    <p className="flex items-center gap-1.5 truncate text-sm"><span className="truncate">{c.base}</span><ArrowRight className="size-3 shrink-0 text-muted" /><span className="truncate">{c.head}</span></p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                      <code className="font-mono">{short(c.baseSha)}…{short(c.headSha)}</code><span>·</span><span>{timeAgo(c.createdAt)}</span>
                      {c.status !== 'completed' && <Badge tone={c.status === 'failed' ? 'danger' : 'warning'} className="capitalize">{c.status}</Badge>}
                    </p>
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
