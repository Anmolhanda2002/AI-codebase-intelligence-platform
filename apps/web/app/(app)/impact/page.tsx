'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowRight, Calculator, ChevronDown, Database, FileCode2, FlaskConical, GitBranch, Globe, History, Layers, Monitor, Radar, Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import { Page, RequireIndexedRepo } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Markdown } from '@/components/ui/code';
import { PageHeader, StatCard } from '@/components/ui/domain';
import { Field, Textarea } from '@/components/ui/form';
import { Badge, Card, CardHeader, EmptyState, ErrorState, Pagination, Skeleton, Spinner, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { CitationDialog } from '@/features/assistant/citation-dialog';
import { EntityPicker, type SymbolResult } from '@/features/graph/entity-picker';
import { nodeStyle, sourceFileHref } from '@/features/graph/graph-utils';
import { AffectedTable, RiskBadge, ScoreGauge, buildRows, type ImpactResult } from '@/features/impact/impact-parts';
import { useSelection } from '@/hooks/queries';
import { ApiError, api, apiPage, errorMessage, qs } from '@/lib/api';
import type { Citation } from '@/lib/types';
import { cn, timeAgo } from '@/lib/utils';

interface HistoryItem { _id: string; title: string; branch: string; createdAt: string; input?: { target?: string; change?: string } }
interface HistoryDetail extends HistoryItem { result: Omit<ImpactResult, 'id'> }

export default function ImpactPage() {
  return (
    <Page wide>
      <PageHeader icon={Radar} title="Impact Analysis"
        description="Estimate the blast radius of a change before you make it. CodeMind walks the dependency graph from the entity you pick and scores the structural reach of the change." />
      <RequireIndexedRepo>
        <React.Suspense fallback={<Skeleton className="h-96 w-full" />}><Impact /></React.Suspense>
      </RequireIndexedRepo>
    </Page>
  );
}

function notFoundMessage(e: unknown, branch: string) {
  return e instanceof ApiError && e.status === 404
    ? `That entity is not in the dependency graph for branch “${branch}”. Pick one from the search results; the graph may also have changed since it was last indexed.`
    : errorMessage(e);
}

function Impact() {
  const { repositoryId, branch } = useSelection();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [target, setTarget] = React.useState<string | null>(params.get('target'));
  const [targetLabel, setTargetLabel] = React.useState<string | undefined>();
  const [change, setChange] = React.useState('');
  const [result, setResult] = React.useState<ImpactResult | null>(null);
  const [page, setPage] = React.useState(1);
  const [opening, setOpening] = React.useState<string | null>(null);

  React.useEffect(() => {
    const t = params.get('target');
    if (t) { setTarget(t); setTargetLabel(undefined); }
  }, [params]);

  const history = useQuery({
    queryKey: ['impact-history', repositoryId, page],
    queryFn: () => apiPage<HistoryItem>(`/analysis/history${qs({ repositoryId, type: 'impact', page, pageSize: 8 })}`),
    enabled: Boolean(repositoryId),
  });

  const analyze = useMutation({
    mutationFn: () => api<ImpactResult>('/analysis/impact', { method: 'POST', body: { repositoryId, branch, target, change: change.trim() } }),
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: ['impact-history', repositoryId] });
    },
    onError: (e) => toast.error(notFoundMessage(e, branch)),
  });

  const reopen = async (id: string) => {
    setOpening(id);
    try {
      const a = await qc.fetchQuery({ queryKey: ['impact-analysis', id], queryFn: () => api<HistoryDetail>(`/analysis/history/${id}`), staleTime: Infinity });
      setResult({ id: a._id, ...a.result });
      if (a.input?.target) { setTarget(a.input.target); setTargetLabel(a.result.target?.label); }
      setChange(a.input?.change ?? '');
      analyze.reset();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setOpening(null);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card>
          <CardHeader title="Proposed change" description="Pick the entity you plan to modify" />
          <form className="space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); if (target) analyze.mutate(); }}>
            <Field label="Entity" htmlFor="impact-target" hint="Files, API endpoints, models, functions, classes, components">
              <EntityPicker id="impact-target" repositoryId={repositoryId!} branch={branch} value={target} valueLabel={targetLabel}
                onChange={(it: SymbolResult | null) => { setTarget(it?.nodeId ?? null); setTargetLabel(it ? `${it.type} · ${it.label}` : undefined); analyze.reset(); }} />
            </Field>
            <Field label="Describe the change" htmlFor="impact-change" hint="Optional. Used to focus the AI narrative.">
              <Textarea id="impact-change" value={change} onChange={(e) => setChange(e.target.value)} maxLength={2000} rows={3}
                placeholder="e.g. Change Load.status from String to enum" />
            </Field>
            {analyze.isError && (
              <p role="alert" className="flex items-start gap-1.5 rounded-md border border-danger/30 bg-danger/10 px-2.5 py-2 text-xs text-danger">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{notFoundMessage(analyze.error, branch)}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={!target} loading={analyze.isPending}><Radar />Analyze impact</Button>
          </form>
        </Card>

        <Card>
          <CardHeader title="Previous analyses" description="Impact reports for this repository" />
          {history.isLoading ? (
            <div className="space-y-2 p-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
          ) : history.isError ? (
            <ErrorState title="Could not load history" error={history.error} onRetry={() => history.refetch()} />
          ) : (history.data?.data.length ?? 0) === 0 ? (
            <EmptyState icon={History} title="No analyses yet" description="Your impact reports will appear here." className="py-8" />
          ) : (
            <>
              <ul className="divide-y">
                {history.data!.data.map((h) => (
                  <li key={h._id}>
                    <button type="button" onClick={() => reopen(h._id)} disabled={opening !== null}
                      className={cn('flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-elevated/50 disabled:opacity-60', result?.id === h._id && 'bg-elevated/60')}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{h.title}</span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted">{h.input?.change || 'No change description'} · {h.branch} · {timeAgo(h.createdAt)}</span>
                      </span>
                      {opening === h._id ? <Spinner /> : <ArrowRight className="size-3.5 shrink-0 text-muted" />}
                    </button>
                  </li>
                ))}
              </ul>
              <Pagination page={page} totalPages={history.data!.meta.totalPages} total={history.data!.meta.total} onPage={setPage} />
            </>
          )}
        </Card>
      </div>

      <div className="min-w-0">
        {analyze.isPending ? (
          <div className="space-y-4">
            <Skeleton className="h-36 w-full" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
            <Skeleton className="h-72 w-full" />
          </div>
        ) : result ? (
          <ImpactReport result={result} repositoryId={repositoryId!} />
        ) : (
          <Card>
            <EmptyState icon={Radar} title="No analysis selected"
              description="Pick an entity and describe the change to see affected files, functions, endpoints, models and tests, or reopen a previous analysis." />
          </Card>
        )}
      </div>
    </div>
  );
}

function ImpactReport({ result, repositoryId }: { result: ImpactResult; repositoryId: string }) {
  const [citation, setCitation] = React.useState<Citation | null>(null);
  const rows = React.useMemo(() => buildRows(result), [result]);
  const t = result.target;
  const ts = nodeStyle(t.type);
  const TIcon = ts.icon;
  const c = result.counts;
  const targetHref = sourceFileHref(repositoryId, t.filePath, t.startLine);
  const cites = result.citations ?? [];

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <ScoreGauge score={result.score} level={result.riskLevel} />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <RiskBadge level={result.riskLevel} />
              <span className="text-xs text-muted">Structural impact score</span>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <span className={cn('shrink-0 rounded p-1', ts.bg, ts.text)}><TIcon className="size-3.5" /></span>
              <p className="min-w-0 truncate text-sm font-semibold" title={t.label}>{t.label}</p>
              <Badge className="shrink-0">{ts.label}</Badge>
            </div>
            {t.filePath && (
              targetHref
                ? <Link href={targetHref} className="block truncate font-mono text-[11px] text-muted hover:text-primary">{t.filePath}{t.startLine ? `:${t.startLine}` : ''}</Link>
                : null
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button asChild size="sm" variant="secondary"><Link href={`/dependencies?node=${encodeURIComponent(t.id)}`}><GitBranch />Trace dependencies</Link></Button>
            </div>
          </div>
        </div>
        <details className="group mt-4 rounded-md border bg-bg/40">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
            <Calculator className="size-3.5" />How is this calculated?
            <ChevronDown className="ml-auto size-3.5 transition-transform group-open:rotate-180" />
          </summary>
          <div className="space-y-2 border-t px-3 py-2.5 text-xs">
            <p className="whitespace-pre-wrap font-mono text-[11.5px] leading-5 text-fg/90">{result.formula}</p>
            <p className="text-muted">Raw weighted score for this change: <span className="font-mono text-fg">{result.rawScore}</span> → normalized to {result.score}/100.</p>
          </div>
        </details>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Direct" value={c.direct} icon={ArrowRight} hint="Distance 1" tone="danger" />
        <StatCard label="Indirect" value={c.indirect} icon={Layers} hint="Distance 2+" tone="warning" delay={0.03} />
        <StatCard label="Endpoints" value={c.endpoints} icon={Globe} tone="accent" delay={0.06} />
        <StatCard label="Models" value={c.models} icon={Database} tone="success" delay={0.09} />
        <StatCard label="Files" value={c.files} icon={FileCode2} tone="primary" delay={0.12} />
        <StatCard label="Frontend files" value={c.frontendFiles} icon={Monitor} tone="purple" delay={0.15} />
        <StatCard label="Tests" value={c.tests} icon={FlaskConical} tone="primary" delay={0.18} hint={c.tests === 0 ? 'No covering tests found' : 'To review/update'} />
      </div>

      <Card>
        <Tabs defaultValue="files">
          <div className="overflow-x-auto border-b p-3">
            <TabsList>
              <TabsTrigger value="files">Files <span className="text-muted">{rows.files.length}</span></TabsTrigger>
              <TabsTrigger value="functions">Functions <span className="text-muted">{rows.functions.length}</span></TabsTrigger>
              <TabsTrigger value="endpoints">Endpoints <span className="text-muted">{rows.endpoints.length}</span></TabsTrigger>
              <TabsTrigger value="models">Models <span className="text-muted">{rows.models.length}</span></TabsTrigger>
              <TabsTrigger value="tests">Tests <span className="text-muted">{rows.tests.length}</span></TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="files"><AffectedTable rows={rows.files} repositoryId={repositoryId} empty="No affected files" /></TabsContent>
          <TabsContent value="functions"><AffectedTable rows={rows.functions} repositoryId={repositoryId} empty="No affected functions, classes or components" /></TabsContent>
          <TabsContent value="endpoints"><AffectedTable rows={rows.endpoints} repositoryId={repositoryId} empty="No affected API endpoints" /></TabsContent>
          <TabsContent value="models"><AffectedTable rows={rows.models} repositoryId={repositoryId} empty="No affected models" /></TabsContent>
          <TabsContent value="tests"><AffectedTable rows={rows.tests} repositoryId={repositoryId} empty="No tests reach this entity. Consider adding coverage before changing it." /></TabsContent>
        </Tabs>
      </Card>

      <Card>
        <CardHeader title={<span className="inline-flex items-center gap-1.5"><Sparkles className="size-3.5 text-primary" />AI impact narrative</span>}
          description="Grounded in the graph traversal and retrieved code; items are marked Verified or Inferred" />
        <div className="p-4">
          {result.narrative ? (
            <Markdown onCitation={(id) => { const ci = cites.find((x) => x.id === id); if (ci) setCitation(ci); }}>{result.narrative}</Markdown>
          ) : (
            <p className="text-sm text-muted">The narrative requires an LLM provider. No provider is configured, so only the deterministic graph analysis above is shown.</p>
          )}
        </div>
      </Card>
      <CitationDialog citation={citation} repositoryId={repositoryId} onOpenChange={(o) => !o && setCitation(null)} />
    </div>
  );
}
