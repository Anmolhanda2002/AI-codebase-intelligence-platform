'use client';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertOctagon, Bug, Code2, FileCode2, FolderGit2, Gauge, LayoutDashboard, ShieldAlert, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import { api, qs } from '@/lib/api';
import { formatNumber, timeAgo } from '@/lib/utils';
import type { Severity } from '@/lib/types';
import { useCurrentOrg } from '@/hooks/queries';
import { Page } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, ErrorState, Skeleton } from '@/components/ui/primitives';
import { EvidenceBadge, HealthRing, PageHeader, SEVERITY_COLOR, SeverityBadge, StatCard, StatusDot } from '@/components/ui/domain';

interface Overview {
  totals: { repositories: number; indexedFiles: number; functions: number; bugs: number; vulnerabilities: number; performanceIssues: number; critical: number; healthScore: number | null };
  usage: { requests: number; inputTokens: number; outputTokens: number; cost: number; daily: { _id: string; requests: number }[] };
  severityBreakdown: { severity: Severity; count: number }[];
  findingsTrend: { date: string; kind: string; count: number }[];
  recentScans: { _id: string; kind: string; status: string; repository?: string; createdAt: string; counts?: { total?: number; new?: number } }[];
  recentActivity: { _id: string; action: string; createdAt: string; userId?: { name: string } }[];
  repositories: { id: string; fullName: string; status: string; healthScore: number | null; lastIndexedAt?: string; stats?: { files: number } }[];
  recommendations: { _id: string; title: string; severity: Severity; kind: string; filePath: string; line: number; repository?: string; recommendation?: string; evidenceType: 'static_analysis' | 'verified' | 'ai_inferred' | 'runtime_confirmed' }[];
  activeIndexing: number;
}

const tooltipStyle = { background: 'rgb(var(--card))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 12 };
const KIND_HREF: Record<string, string> = { bug: '/bugs', security: '/security', performance: '/performance' };

export default function DashboardPage() {
  const { org } = useCurrentOrg();
  const q = useQuery({ queryKey: ['dashboard', org?.id], queryFn: () => api<Overview>(`/dashboard/overview${qs({ organizationId: org?.id })}`), enabled: Boolean(org), refetchInterval: 30_000 });
  const d = q.data;
  const loading = q.isLoading || !org;

  if (q.isError) return <Page><ErrorState error={q.error} onRetry={() => q.refetch()} /></Page>;
  if (d && d.totals.repositories === 0) {
    return (
      <Page>
        <PageHeader icon={LayoutDashboard} title="Overview" />
        <Card><EmptyState icon={FolderGit2} title="Welcome to CodeMind AI" description="Connect a GitHub repository or upload a ZIP archive. Once indexed you can ask questions, scan for bugs and vulnerabilities, and analyse the impact of changes."
          action={<Button asChild><Link href="/repositories">Connect your first repository</Link></Button>} /></Card>
      </Page>
    );
  }

  const trend = (() => {
    const byDate: Record<string, Record<string, number>> = {};
    for (const t of d?.findingsTrend ?? []) (byDate[t.date] ??= {})[t.kind] = t.count;
    return Object.entries(byDate).map(([date, v]) => ({ date: date.slice(5), bug: v.bug ?? 0, security: v.security ?? 0, performance: v.performance ?? 0 }));
  })();

  return (
    <Page>
      <PageHeader icon={LayoutDashboard} title="Overview" description={`Code health across ${org?.name ?? 'your organization'}. All metrics are computed from your indexed repositories and scans.`}
        actions={d?.activeIndexing ? <Badge tone="accent"><StatusDot status="indexing" />{d.activeIndexing} indexing job{d.activeIndexing > 1 ? 's' : ''} running</Badge> : null} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Repositories" value={formatNumber(d?.totals.repositories)} icon={FolderGit2} loading={loading} />
        <StatCard label="Indexed files" value={formatNumber(d?.totals.indexedFiles)} icon={FileCode2} tone="accent" loading={loading} delay={0.03} />
        <StatCard label="Functions analyzed" value={formatNumber(d?.totals.functions)} icon={Code2} tone="purple" loading={loading} delay={0.06} />
        <StatCard label="Critical issues" value={formatNumber(d?.totals.critical)} icon={AlertOctagon} tone="danger" loading={loading} delay={0.09} hint="Open, across all scans" />
        <StatCard label="Bugs detected" value={formatNumber(d?.totals.bugs)} icon={Bug} tone="warning" loading={loading} delay={0.12} />
        <StatCard label="Security vulnerabilities" value={formatNumber(d?.totals.vulnerabilities)} icon={ShieldAlert} tone="danger" loading={loading} delay={0.15} />
        <StatCard label="Performance issues" value={formatNumber(d?.totals.performanceIssues)} icon={Gauge} tone="accent" loading={loading} delay={0.18} />
        <StatCard label="AI requests (30d)" value={formatNumber(d?.usage.requests)} icon={Sparkles} tone="purple" loading={loading} delay={0.21}
          hint={d ? `${formatNumber(d.usage.inputTokens + d.usage.outputTokens)} tokens · ~$${d.usage.cost.toFixed(2)} est.` : undefined} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="New findings (30 days)" description="By first detection date" />
          <div className="h-64 p-3">
            {loading ? <Skeleton className="h-full w-full" /> : trend.length === 0 ? <EmptyState title="No findings yet" description="Run a scan from Bug Intelligence, Security or Performance." className="py-10" /> : (
              <ResponsiveContainer>
                <AreaChart data={trend} margin={{ left: -20, right: 8, top: 8 }}>
                  <defs>
                    {(['bug', 'security', 'performance'] as const).map((k, i) => (
                      <linearGradient key={k} id={`g-${k}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={['#F59E0B', '#EF4444', '#22D3EE'][i]} stopOpacity={0.35} /><stop offset="100%" stopColor={['#F59E0B', '#EF4444', '#22D3EE'][i]} stopOpacity={0} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid stroke="rgb(var(--border))" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" tick={{ fill: 'rgb(var(--muted))', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: 'rgb(var(--muted))', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <RTooltip contentStyle={tooltipStyle} />
                  <Area type="monotone" dataKey="security" stroke="#EF4444" fill="url(#g-security)" strokeWidth={2} />
                  <Area type="monotone" dataKey="bug" stroke="#F59E0B" fill="url(#g-bug)" strokeWidth={2} />
                  <Area type="monotone" dataKey="performance" stroke="#22D3EE" fill="url(#g-performance)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Health score" description="100 − weighted open findings (static heuristic)" />
          <div className="flex items-center gap-5 p-4">
            {loading ? <Skeleton className="size-24 rounded-full" /> : <HealthRing score={d?.totals.healthScore ?? null} size={96} />}
            <div className="h-28 flex-1">
              {d && (
                <ResponsiveContainer>
                  <BarChart data={d.severityBreakdown} layout="vertical" margin={{ left: 4, right: 8 }}>
                    <XAxis type="number" hide allowDecimals={false} />
                    <YAxis type="category" dataKey="severity" width={60} tick={{ fill: 'rgb(var(--muted))', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <RTooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgb(var(--elevated))' }} />
                    <Bar dataKey="count" radius={[0, 4, 4, 0]} barSize={10}>{d.severityBreakdown.map((s) => <Cell key={s.severity} fill={SEVERITY_COLOR[s.severity]} />)}</Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Latest recommendations" description="Highest-severity open findings" action={<Button variant="ghost" size="sm" asChild><Link href="/security">View all</Link></Button>} />
          <div className="divide-y">
            {loading ? [0, 1, 2].map((i) => <div key={i} className="p-4"><Skeleton className="h-10" /></div>)
              : d!.recommendations.length === 0 ? <EmptyState title="No high-severity issues open" description="Great — or no scans have run yet." className="py-10" />
              : d!.recommendations.map((f) => (
                <Link key={f._id} href={`${KIND_HREF[f.kind]}?finding=${f._id}`} className="flex items-start gap-3 p-4 hover:bg-elevated/40">
                  <SeverityBadge severity={f.severity} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{f.title}</p>
                    <p className="mt-0.5 truncate font-mono text-xs text-muted">{f.repository} · {f.filePath}:{f.line}</p>
                  </div>
                  <EvidenceBadge type={f.evidenceType} />
                </Link>
              ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Repositories" action={<Button variant="ghost" size="sm" asChild><Link href="/repositories">All</Link></Button>} />
          <div className="divide-y">
            {loading ? <div className="p-4"><Skeleton className="h-24" /></div> : d!.repositories.map((r) => (
              <Link key={r.id} href={`/repositories/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-elevated/40">
                <StatusDot status={r.status} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{r.fullName}</p>
                  <p className="text-xs text-muted">{formatNumber(r.stats?.files)} files · indexed {timeAgo(r.lastIndexedAt)}</p>
                </div>
                <span className="text-sm font-semibold tabular-nums">{r.healthScore ?? '—'}</span>
              </Link>
            ))}
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Recent scans" />
          <div className="divide-y">
            {loading ? <div className="p-4"><Skeleton className="h-20" /></div> : d!.recentScans.length === 0 ? <EmptyState title="No scans yet" className="py-8" /> : d!.recentScans.map((s) => (
              <div key={s._id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <StatusDot status={s.status} />
                <span className="w-24 capitalize text-muted">{s.kind}</span>
                <span className="min-w-0 flex-1 truncate">{s.repository}</span>
                <span className="text-xs text-muted">{s.counts?.total ?? 0} findings{s.counts?.new ? ` · ${s.counts.new} new` : ''}</span>
                <span className="w-16 text-right text-xs text-muted">{timeAgo(s.createdAt)}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Recent activity" action={<Button variant="ghost" size="sm" asChild><Link href="/activity"><Activity />All</Link></Button>} />
          <div className="divide-y">
            {loading ? <div className="p-4"><Skeleton className="h-20" /></div> : d!.recentActivity.map((a) => (
              <div key={a._id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="font-mono text-xs text-accent">{a.action}</span>
                <span className="min-w-0 flex-1 truncate text-muted">{a.userId?.name ?? 'system'}</span>
                <span className="text-xs text-muted">{timeAgo(a.createdAt)}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </Page>
  );
}
