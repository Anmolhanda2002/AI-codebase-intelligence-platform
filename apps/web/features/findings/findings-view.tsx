'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, ExternalLink, FileCode2, History, Info, Play, RotateCcw, ShieldCheck, Sparkles, Wand2, EyeOff, CheckCircle2, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { api, apiPage, download, errorMessage, qs } from '@/lib/api';
import { cn, timeAgo } from '@/lib/utils';
import type { Finding, Scan, Severity } from '@/lib/types';
import { canWrite, useSelection } from '@/hooks/queries';
import { useRepoEvents } from '@/hooks/use-repo-events';
import { Page, RequireIndexedRepo } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Field, SearchInput, Select, Textarea } from '@/components/ui/form';
import {
  Badge, Card, CardHeader, Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, ErrorState, Pagination, Skeleton, Table, TBody, THead, TR,
} from '@/components/ui/primitives';
import { CodeBlock } from '@/components/ui/code';
import { EvidenceBadge, PageHeader, SEVERITY_COLOR, SeverityBadge, StatusDot } from '@/components/ui/domain';

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const SCAN_PATH = { bug: 'bugs', security: 'security', performance: 'performance' } as const;

interface Props {
  kind: Finding['kind'];
  title: string;
  description: string;
  icon: LucideIcon;
  notice?: React.ReactNode;
}

function FindingDetail({ finding, onClose, writable }: { finding: Finding; onClose: () => void; writable: boolean }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [ignoreReason, setIgnoreReason] = React.useState('');
  const [ignoring, setIgnoring] = React.useState(false);
  const update = useMutation({
    mutationFn: (body: { status: Finding['status']; reason?: string }) => api<Finding>(`/analysis/findings/${finding._id}`, { method: 'PATCH', body }),
    onSuccess: (f) => { toast.success(`Finding ${f.status === 'open' ? 'reopened' : f.status}`); qc.invalidateQueries({ queryKey: ['findings'] }); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const fix = useMutation({
    mutationFn: () => api<{ _id: string }>('/patches/generate', { method: 'POST', body: { findingId: finding._id } }),
    onSuccess: (p) => router.push(`/patches/${p._id}`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const snippetStart = Number(finding.snippet?.match(/^\s*(\d+)\s\|/)?.[1] ?? finding.line);
  const snippetCode = (finding.snippet ?? '').split('\n').map((l) => l.replace(/^\s*\d+\s\|\s?/, '')).join('\n');

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={finding.title} description={`${finding.filePath}:${finding.line} · ${finding.category}`} wide>
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={finding.severity} />
            <EvidenceBadge type={finding.evidenceType} />
            <Badge>confidence: {finding.confidence}</Badge>
            <Badge>{finding.detectionMethod}</Badge>
            {finding.cwe && <Badge tone="purple">{finding.cwe}</Badge>}
            {finding.owasp && <Badge tone="purple">OWASP {finding.owasp}</Badge>}
            {finding.regressed && <Badge tone="danger">regressed</Badge>}
            <Badge tone={finding.status === 'open' ? 'warning' : finding.status === 'resolved' ? 'success' : 'neutral'}>{finding.status}</Badge>
          </div>
          {finding.description && <p className="text-fg/90">{finding.description}</p>}
          {finding.snippet && <CodeBlock code={snippetCode} startLine={snippetStart} highlightLine={finding.line} title={`${finding.filePath}:${finding.line}`} />}
          <div className="grid gap-3 md:grid-cols-2">
            {finding.why && <Card className="p-3"><p className="mb-1 text-xs font-medium text-muted">Why it is a problem</p><p>{finding.why}</p></Card>}
            {finding.recommendation && <Card className="p-3"><p className="mb-1 text-xs font-medium text-muted">Recommended fix</p><p>{finding.recommendation}</p></Card>}
            {finding.reproduction && <Card className="p-3"><p className="mb-1 text-xs font-medium text-muted">Reproduction conditions</p><p>{finding.reproduction}</p></Card>}
            {finding.suggestedTest && <Card className="p-3"><p className="mb-1 text-xs font-medium text-muted">Suggested test</p><p>{finding.suggestedTest}</p></Card>}
          </div>
          {finding.meta?.url && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={finding.meta.url} target="_blank" rel="noopener noreferrer">Advisory {finding.meta.advisory}<ExternalLink className="size-3" /></a>}
          <p className="text-xs text-muted">First seen {timeAgo(finding.firstSeenAt)} · last seen {timeAgo(finding.lastSeenAt)} · detected {finding.occurrences}× · branch {finding.branch}{finding.statusReason ? ` · ${finding.statusReason}` : ''}</p>
          {ignoring && (
            <Field label="Reason for ignoring (required)"><Textarea value={ignoreReason} onChange={(e) => setIgnoreReason(e.target.value)} placeholder="e.g. False positive: value comes from a trusted config file" /></Field>
          )}
          <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
            <Button variant="secondary" size="sm" asChild><Link href={`/repositories/${finding.repositoryId}?file=${encodeURIComponent(finding.filePath)}&line=${finding.line}`}><FileCode2 />Open file</Link></Button>
            {writable && (
              <div className="flex flex-wrap gap-2">
                {finding.status !== 'open' ? (
                  <Button variant="secondary" size="sm" loading={update.isPending} onClick={() => update.mutate({ status: 'open' })}><RotateCcw />Reopen</Button>
                ) : ignoring ? (
                  <Button variant="secondary" size="sm" disabled={!ignoreReason.trim()} loading={update.isPending} onClick={() => update.mutate({ status: 'ignored', reason: ignoreReason })}><EyeOff />Confirm ignore</Button>
                ) : (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setIgnoring(true)}><EyeOff />Ignore…</Button>
                    <Button variant="secondary" size="sm" loading={update.isPending} onClick={() => update.mutate({ status: 'resolved' })}><CheckCircle2 />Mark resolved</Button>
                  </>
                )}
                {finding.status === 'open' && !finding.ruleId.startsWith('dep.') && (
                  <Button size="sm" loading={fix.isPending} onClick={() => fix.mutate()}><Wand2 />Generate fix</Button>
                )}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ScanHistory({ repositoryId, kind }: { repositoryId: string; kind: Finding['kind'] }) {
  const [pick, setPick] = React.useState<string[]>([]);
  const scans = useQuery({ queryKey: ['scans', repositoryId, kind], queryFn: () => apiPage<Scan>(`/analysis/scans${qs({ repositoryId, kind, pageSize: 10 })}`) });
  const cmp = useQuery({
    queryKey: ['scan-compare', pick],
    queryFn: () => api<{ introduced: Finding[]; fixed: Finding[] }>(`/analysis/scans-compare${qs({ a: pick[0], b: pick[1] })}`),
    enabled: pick.length === 2,
  });
  return (
    <Card>
      <CardHeader title="Scan history" description="Select two scans to compare introduced and fixed findings" action={<History className="size-4 text-muted" />} />
      <div className="divide-y">
        {!scans.data ? <div className="p-4"><Skeleton className="h-16" /></div> : scans.data!.data.length === 0 ? <EmptyState title="No scans yet" className="py-6" /> : scans.data!.data.map((s) => (
          <label key={s._id} className="flex cursor-pointer items-center gap-3 px-4 py-2 text-xs hover:bg-elevated/40">
            <input type="checkbox" className="accent-[rgb(var(--primary))]" checked={pick.includes(s._id)} disabled={s.status !== 'completed'}
              onChange={(e) => setPick((p) => (e.target.checked ? [...p, s._id].slice(-2) : p.filter((x) => x !== s._id)))} />
            <StatusDot status={s.status} />
            <span className="flex-1">{timeAgo(s.createdAt)} · {s.branch}{s.useLlm ? ' · +AI review' : ''}</span>
            <span className="text-muted">{s.counts?.total ?? '—'} total{s.counts?.new ? ` · ${s.counts.new} new` : ''}{s.counts?.fixed ? ` · ${s.counts.fixed} fixed` : ''}</span>
          </label>
        ))}
      </div>
      {cmp.data && (
        <div className="grid gap-3 border-t p-4 text-xs md:grid-cols-2">
          <div><p className="mb-1 font-medium text-danger">Introduced ({cmp.data.introduced.length})</p>{cmp.data.introduced.slice(0, 8).map((f) => <p key={f._id} className="truncate">{f.title}</p>)}</div>
          <div><p className="mb-1 font-medium text-success">Fixed ({cmp.data.fixed.length})</p>{cmp.data.fixed.slice(0, 8).map((f) => <p key={f._id} className="truncate">{f.title}</p>)}</div>
        </div>
      )}
    </Card>
  );
}

function FindingsInner({ kind, title, description, icon, notice }: Props) {
  const sel = useSelection();
  const params = useSearchParams();
  const qc = useQueryClient();
  useRepoEvents(sel.repositoryId);
  const [severity, setSeverity] = React.useState<string>('');
  const [status, setStatus] = React.useState<Finding['status'] | ''>('open');
  const [evidence, setEvidence] = React.useState('');
  const [category, setCategory] = React.useState('');
  const [q, setQ] = React.useState('');
  const [sort, setSort] = React.useState('severity');
  const [page, setPage] = React.useState(1);
  const [useLlm, setUseLlm] = React.useState(true);
  const [openId, setOpenId] = React.useState<string | null>(params.get('finding'));
  React.useEffect(() => setPage(1), [severity, status, evidence, category, q, sort, sel.repositoryId]);

  const filters = { repositoryId: sel.repositoryId, branch: sel.branch, kind, severity, status, evidenceType: evidence, category, q, sort, page, pageSize: 20 };
  const findings = useQuery({ queryKey: ['findings', filters], queryFn: () => apiPage<Finding>(`/analysis/findings${qs(filters)}`), enabled: Boolean(sel.repositoryId), placeholderData: keepPreviousData });
  const summary = useQuery({
    queryKey: ['findings', 'summary', sel.repositoryId, kind],
    queryFn: () => api<{ bySeverity: { _id: Severity; count: number }[]; byCategory: { _id: string; count: number }[]; byStatus: { _id: string; count: number }[] }>(`/analysis/findings/summary${qs({ repositoryId: sel.repositoryId, kind })}`),
    enabled: Boolean(sel.repositoryId),
  });
  const latestScan = useQuery({
    queryKey: ['scans', sel.repositoryId, kind, 'latest'],
    queryFn: () => apiPage<Scan>(`/analysis/scans${qs({ repositoryId: sel.repositoryId, kind, pageSize: 1 })}`),
    enabled: Boolean(sel.repositoryId),
    refetchInterval: (qq) => (qq.state.data?.data[0] && ['queued', 'running'].includes(qq.state.data.data[0].status) ? 2500 : false),
  });
  const scan = latestScan.data?.data[0];
  const scanning = scan && ['queued', 'running'].includes(scan.status);
  const prevStatus = React.useRef(scan?.status);
  React.useEffect(() => {
    if (prevStatus.current && ['queued', 'running'].includes(prevStatus.current) && scan?.status === 'completed') {
      toast.success(`Scan complete: ${scan.counts?.total ?? 0} findings (${scan.counts?.new ?? 0} new)`);
      qc.invalidateQueries({ queryKey: ['findings'] });
    }
    if (prevStatus.current && ['queued', 'running'].includes(prevStatus.current) && scan?.status === 'failed') toast.error(`Scan failed: ${scan.error}`);
    prevStatus.current = scan?.status;
  }, [scan, qc]);
  const run = useMutation({
    mutationFn: () => api(`/analysis/${SCAN_PATH[kind]}`, { method: 'POST', body: { repositoryId: sel.repositoryId, branch: sel.branch, useLlm } }),
    onSuccess: () => { toast.message('Scan started'); qc.invalidateQueries({ queryKey: ['scans', sel.repositoryId, kind] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const openFinding = findings.data?.data.find((f) => f._id === openId);
  const detailQuery = useQuery({ queryKey: ['finding', openId], queryFn: () => api<Finding>(`/analysis/findings/${openId}`), enabled: Boolean(openId) && !openFinding });
  const detail = openFinding ?? detailQuery.data;
  const writable = canWrite(sel.role);
  const exportAs = (format: string) => download(`/analysis/findings/export${qs({ ...filters, page: undefined, pageSize: undefined, format })}`, `findings.${format}`).catch((e) => toast.error(errorMessage(e)));

  return (
    <Page wide>
      <PageHeader icon={icon} title={title} description={description}
        actions={<>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="secondary" size="sm"><Download />Export</Button></DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => exportAs('md')}>Markdown report</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => exportAs('csv')}>CSV</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => exportAs('json')}>JSON</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {writable && (
            <>
              <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={useLlm} onChange={(e) => setUseLlm(e.target.checked)} className="accent-[rgb(var(--primary))]" /><Sparkles className="size-3.5" />AI review</label>
              <Button size="sm" loading={run.isPending || Boolean(scanning)} disabled={!sel.isIndexed} onClick={() => run.mutate()}><Play />{scanning ? 'Scanning…' : 'Run scan'}</Button>
            </>
          )}
        </>} />
      <RequireIndexedRepo>
        {notice}
        {scan && (
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted">
            <StatusDot status={scan.status} />Last scan {timeAgo(scan.createdAt)} on <span className="font-mono">{scan.branch}</span> · {scan.status}
            {scan.tools && Object.entries(scan.tools).map(([t, s]) => (
              <Badge key={t} tone={String(s).startsWith('ok') ? 'success' : 'neutral'} title={String(s)}>{t}: {String(s).split(' ')[0]}</Badge>
            ))}
          </div>
        )}
        <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
          <Card className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 border-b p-3">
              <SearchInput value={q} onChange={setQ} placeholder="Search title, file, rule" className="w-full sm:w-64" />
              <Select aria-label="Severity" value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">All severities</option>{SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}<option value="critical,high">critical + high</option></Select>
              <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as Finding['status'])}><option value="">Any status</option><option value="open">Open</option><option value="resolved">Resolved</option><option value="ignored">Ignored</option></Select>
              <Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{summary.data?.byCategory.map((c) => <option key={c._id} value={c._id}>{c._id} ({c.count})</option>)}</Select>
              <Select aria-label="Evidence" value={evidence} onChange={(e) => setEvidence(e.target.value)}><option value="">Any evidence</option><option value="verified">Verified</option><option value="static_analysis">Static analysis</option><option value="ai_inferred">AI-inferred</option><option value="runtime_confirmed">Runtime-confirmed</option></Select>
              <Select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} className="ml-auto"><option value="severity">Severity</option><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="file">File</option></Select>
            </div>
            {findings.isError ? <ErrorState error={findings.error} onRetry={() => findings.refetch()} />
              : !findings.data ? <div className="space-y-2 p-4">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12" />)}</div>
              : findings.data!.data.length === 0 ? (
                <EmptyState icon={ShieldCheck} title={scan ? 'No findings match these filters' : 'No scans yet'} description={scan ? 'Try clearing filters.' : 'Run a scan to analyse the indexed code.'} />
              ) : (
                <>
                  <Table>
                    <THead><tr><th>Severity</th><th>Finding</th><th className="hidden md:table-cell">Location</th><th className="hidden lg:table-cell">Evidence</th><th className="hidden sm:table-cell">Status</th></tr></THead>
                    <TBody>
                      {findings.data!.data.map((f) => (
                        <TR key={f._id} className={cn('cursor-pointer', findings.isFetching && 'opacity-70')} onClick={() => setOpenId(f._id)}>
                          <td className="w-28"><SeverityBadge severity={f.severity} /></td>
                          <td className="max-w-[420px]"><p className="truncate font-medium">{f.title}</p><p className="truncate text-xs text-muted">{f.category} · {f.confidence} confidence{f.regressed ? ' · regressed' : ''}</p></td>
                          <td className="hidden max-w-[260px] md:table-cell"><span className="block truncate font-mono text-xs text-muted">{f.filePath}:{f.line}</span></td>
                          <td className="hidden lg:table-cell"><EvidenceBadge type={f.evidenceType} /></td>
                          <td className="hidden sm:table-cell"><Badge tone={f.status === 'open' ? 'warning' : f.status === 'resolved' ? 'success' : 'neutral'}>{f.status}</Badge></td>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                  <Pagination page={page} totalPages={findings.data!.meta.totalPages} total={findings.data!.meta.total} onPage={setPage} />
                </>
              )}
          </Card>
          <div className="space-y-4">
            <Card>
              <CardHeader title="Open by severity" />
              <div className="h-44 p-3">
                {summary.data && (
                  <ResponsiveContainer>
                    <BarChart data={SEVERITIES.map((s) => ({ severity: s, count: summary.data!.bySeverity.find((x) => x._id === s)?.count ?? 0 }))} margin={{ left: -24 }}>
                      <XAxis dataKey="severity" tick={{ fill: 'rgb(var(--muted))', fontSize: 10 }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fill: 'rgb(var(--muted))', fontSize: 10 }} axisLine={false} tickLine={false} />
                      <RTooltip contentStyle={{ background: 'rgb(var(--card))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 12 }} cursor={{ fill: 'rgb(var(--elevated))' }} />
                      <Bar dataKey="count" radius={[4, 4, 0, 0]}>{SEVERITIES.map((s) => <Cell key={s} fill={SEVERITY_COLOR[s]} />)}</Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>
            {sel.repositoryId && <ScanHistory repositoryId={sel.repositoryId} kind={kind} />}
            <Card className="p-3 text-xs text-muted">
              <p className="mb-1 flex items-center gap-1.5 font-medium text-fg"><Info className="size-3.5" />Evidence labels</p>
              Verified = authoritative source (e.g. advisory database). Static analysis = deterministic rule match. AI-inferred = model suggestion validated against the cited line. None are claimed exploitable without runtime confirmation.
            </Card>
          </div>
        </div>
      </RequireIndexedRepo>
      {detail && <FindingDetail finding={detail} writable={writable} onClose={() => setOpenId(null)} />}
    </Page>
  );
}

export function FindingsView(props: Props) {
  return <React.Suspense><FindingsInner {...props} /></React.Suspense>;
}

