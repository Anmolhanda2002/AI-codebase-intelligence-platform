'use client';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeftRight, CheckCircle2, CircleSlash, GitFork, Package, Repeat, Route } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { Page, RequireIndexedRepo } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/domain';
import { Label, SearchInput, Select } from '@/components/ui/form';
import { Badge, Card, CardHeader, EmptyState, ErrorState, Skeleton, TBody, THead, TR, Table, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { EntityPicker } from '@/features/graph/entity-picker';
import { GraphCanvas, GraphLegend } from '@/features/graph/graph-canvas';
import { ensureNodes, sourceFileHref } from '@/features/graph/graph-utils';
import { NodePanel } from '@/features/graph/node-panel';
import { TraceChain } from '@/features/graph/trace-chain';
import { useSelection } from '@/hooks/queries';
import { ApiError, api, qs } from '@/lib/api';
import type { GraphEdge, GraphNode } from '@/lib/types';
import { cn, formatNumber } from '@/lib/utils';

interface Summary {
  external: { id: string; name: string; version: string | null; ecosystem: string | null; dev: boolean; importers: number }[];
  unresolved: { id: string; spec: string; from?: string }[];
  cycles: string[][];
  metrics: Record<string, any>;
}
interface Trace { root: string; direction: 'in' | 'out'; nodes: GraphNode[]; edges: GraphEdge[]; unresolved: number }

export default function DependenciesPage() {
  return (
    <Page wide>
      <PageHeader icon={GitFork} title="Dependency Graph"
        description="Trace what an entity depends on, or what depends on it, across imports, calls, endpoints and models. Review external packages, cycles and unresolved imports." />
      <RequireIndexedRepo>
        <React.Suspense fallback={<Skeleton className="h-96 w-full" />}><Explorer /></React.Suspense>
      </RequireIndexedRepo>
    </Page>
  );
}

const stripPrefix = (id: string) => id.replace(/^(file|pkg|unresolved):/, '');

function Explorer() {
  const { repositoryId, branch } = useSelection();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const nodeId = params.get('node');
  const [tab, setTab] = React.useState('trace');

  const summary = useQuery({
    queryKey: ['dependency-summary', repositoryId, branch],
    queryFn: () => api<Summary>(`/analysis/dependencies/summary${qs({ repositoryId, branch })}`),
    enabled: Boolean(repositoryId),
    staleTime: 60_000,
  });

  const setNode = (id: string | null) => {
    const p = new URLSearchParams(params.toString());
    if (id) p.set('node', id); else p.delete('node');
    router.replace(`${pathname}${p.toString() ? `?${p}` : ''}`, { scroll: false });
    setTab('trace');
  };

  const s = summary.data;
  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-4">
      <div className="-mx-1 overflow-x-auto px-1">
        <TabsList>
          <TabsTrigger value="trace"><Route />Trace</TabsTrigger>
          <TabsTrigger value="external"><Package />External packages{s && <span className="text-muted">{s.external.length}</span>}</TabsTrigger>
          <TabsTrigger value="cycles"><Repeat />Circular dependencies{s && <span className={cn(s.cycles.length ? 'text-warning' : 'text-muted')}>{s.cycles.length}</span>}</TabsTrigger>
          <TabsTrigger value="unresolved"><CircleSlash />Unresolved imports{s && <span className={cn(s.unresolved.length ? 'text-warning' : 'text-muted')}>{s.unresolved.length}</span>}</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="trace"><TracePanel repositoryId={repositoryId!} branch={branch} nodeId={nodeId} onNode={setNode} /></TabsContent>
      <TabsContent value="external"><SummaryGate q={summary}>{s && <ExternalTable items={s.external} />}</SummaryGate></TabsContent>
      <TabsContent value="cycles"><SummaryGate q={summary}>{s && <Cycles cycles={s.cycles} repositoryId={repositoryId!} />}</SummaryGate></TabsContent>
      <TabsContent value="unresolved"><SummaryGate q={summary}>{s && <Unresolved items={s.unresolved} repositoryId={repositoryId!} />}</SummaryGate></TabsContent>
    </Tabs>
  );
}

function SummaryGate({ q, children }: { q: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown }; children: React.ReactNode }) {
  if (q.isLoading) return <Card className="space-y-2 p-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</Card>;
  if (q.isError) return <Card><ErrorState title="Could not load the dependency summary" error={q.error} onRetry={() => q.refetch()} /></Card>;
  return <>{children}</>;
}

// ---------------------------------------------------------------- trace
function TracePanel({ repositoryId, branch, nodeId, onNode }: { repositoryId: string; branch: string; nodeId: string | null; onNode: (id: string | null) => void }) {
  const [direction, setDirection] = React.useState<'in' | 'out'>('out');
  const [depth, setDepth] = React.useState(4);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [focus, setFocus] = React.useState<{ id: string | null; n: number }>({ id: null, n: 0 });

  const trace = useQuery({
    queryKey: ['dependency-trace', repositoryId, branch, nodeId, direction, depth],
    queryFn: () => api<Trace>(`/analysis/dependencies/trace${qs({ repositoryId, branch, nodeId, direction, depth })}`),
    enabled: Boolean(nodeId),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });
  const nodes = React.useMemo(() => (trace.data ? ensureNodes(trace.data.nodes, trace.data.edges) : []), [trace.data]);
  const edges = trace.data?.edges ?? [];
  const nodesById = React.useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const root = nodeId ? nodesById.get(nodeId) : undefined;
  const levelOf = React.useCallback((n: GraphNode) => n.level ?? 99, []);
  React.useEffect(() => setSelectedId(null), [nodeId]);

  const select = (id: string | null) => {
    setSelectedId(id);
    if (id) setFocus((f) => ({ id, n: f.n + 1 }));
  };
  const selected = selectedId ? nodesById.get(selectedId) : undefined;
  const unresolvedCount = nodes.filter((n) => n.type === 'unresolved' || n.meta?.placeholder).length + edges.filter((e) => !e.resolved && nodesById.get(e.target)?.type !== 'unresolved').length;

  return (
    <div className="space-y-4">
      <Card className="grid gap-3 p-3 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-end">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="trace-start">Start from</Label>
          <EntityPicker id="trace-start" repositoryId={repositoryId} branch={branch} value={nodeId} valueLabel={root ? `${root.label}${root.filePath && root.type !== 'file' ? ` · ${root.filePath}` : ''}` : undefined}
            onChange={(it) => onNode(it?.nodeId ?? null)} />
        </div>
        <div className="space-y-1.5">
          <Label>Direction</Label>
          <div role="radiogroup" aria-label="Trace direction" className="inline-flex h-9 rounded-md border bg-elevated/60 p-1">
            {([['out', 'Depends on'], ['in', 'Depended on by']] as const).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={direction === v} onClick={() => setDirection(v)}
                className={cn('rounded px-3 text-xs font-medium text-muted transition-colors', direction === v && 'bg-card text-fg shadow-sm')}>{label}</button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="trace-depth">Depth</Label>
          <Select id="trace-depth" value={depth} onChange={(e) => setDepth(Number(e.target.value))} className="w-full md:w-28">
            {[1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{d} level{d > 1 ? 's' : ''}</option>)}
          </Select>
        </div>
      </Card>

      {!nodeId ? (
        <Card><EmptyState icon={Route} title="Pick a starting point" description="Search for a file, API endpoint, model, function, class or component to trace its dependency chain. You can also open a trace from the Architecture Explorer." /></Card>
      ) : trace.isLoading ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]"><Skeleton className="h-[540px] w-full" /><Skeleton className="h-[540px] w-full" /></div>
      ) : trace.isError ? (
        <Card>
          {trace.error instanceof ApiError && trace.error.status === 404
            ? <EmptyState icon={AlertTriangle} title="Entity not found in this branch" description={`“${stripPrefix(nodeId)}” is not in the dependency graph for branch “${branch}”. Pick another entity from the search.`} action={<Button variant="secondary" onClick={() => onNode(null)}>Clear selection</Button>} />
            : <ErrorState title="Could not trace dependencies" error={trace.error} onRetry={() => trace.refetch()} />}
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <Badge tone="primary">{formatNumber(nodes.length - 1)} {direction === 'out' ? 'dependencies' : 'dependents'}</Badge>
            <Badge>{formatNumber(edges.length)} edges</Badge>
            {unresolvedCount > 0 && <Badge tone="warning"><AlertTriangle className="size-3" />{unresolvedCount} unresolved</Badge>}
            <span className="inline-flex items-center gap-1"><ArrowLeftRight className="size-3" />Columns are traversal levels from the start node.</span>
          </div>
          {nodes.length <= 1 ? (
            <Card><EmptyState icon={GitFork} title={direction === 'out' ? 'No outgoing dependencies' : 'Nothing depends on this entity'}
              description={direction === 'out' ? 'This entity does not import, call or reference anything in the graph.' : 'No imports, calls or references to this entity were found. Try the other direction.'} /></Card>
          ) : (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
              <div className="min-w-0 space-y-2">
                <GraphCanvas nodes={nodes} edges={edges} columnOf={levelOf} rootId={nodeId} selectedId={selectedId} focusId={focus.id} focusNonce={focus.n} onSelect={select}
                  showEdgeLabels={edges.length <= 60} className="h-[560px]" />
                <GraphLegend types={[...new Set(nodes.map((n) => n.type))]} />
              </div>
              <div className="min-w-0 space-y-4">
                {selected && selected.id !== nodeId && (
                  <NodePanel node={selected} edges={edges} nodesById={nodesById} repositoryId={repositoryId} onSelect={select} onClose={() => setSelectedId(null)} className="max-h-[420px]"
                    extraActions={<Button size="sm" className="justify-start" onClick={() => onNode(selected.id)}><Route />Trace from here</Button>} />
                )}
                <Card className="flex max-h-[560px] min-h-0 flex-col">
                  <CardHeader title="Dependency chain" description={direction === 'out' ? 'What the start node depends on, level by level' : 'What depends on the start node, level by level'} />
                  <div className="min-h-0 flex-1 overflow-auto p-2">
                    <TraceChain rootId={nodeId} nodes={nodes} edges={edges} direction={direction} selectedId={selectedId} onSelect={select} />
                  </div>
                </Card>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- summary tabs
function ExternalTable({ items }: { items: Summary['external'] }) {
  const [q, setQ] = React.useState('');
  const shown = items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
  if (items.length === 0) return <Card><EmptyState icon={Package} title="No external packages" description="No declared third-party dependencies were found in this branch's manifests." /></Card>;
  return (
    <Card>
      <CardHeader title="External packages" description="Declared dependencies and how many files import each" action={<SearchInput value={q} onChange={setQ} placeholder="Filter packages…" className="w-40 sm:w-56" />} />
      <Table>
        <THead><tr><th>Package</th><th>Version</th><th className="hidden sm:table-cell">Ecosystem</th><th className="text-right">Importers</th></tr></THead>
        <TBody>
          {shown.map((p) => (
            <TR key={p.id}>
              <td><span className="font-mono text-xs">{p.name}</span>{p.dev && <Badge className="ml-2">dev</Badge>}</td>
              <td className="font-mono text-xs text-muted">{p.version ?? '—'}</td>
              <td className="hidden text-xs text-muted sm:table-cell">{p.ecosystem ?? '—'}</td>
              <td className="text-right tabular-nums">
                {p.importers === 0 ? <span className="text-xs text-muted" title="Declared but not imported by any indexed file">0</span> : p.importers}
              </td>
            </TR>
          ))}
          {shown.length === 0 && <tr><td colSpan={4} className="text-center text-xs text-muted">No packages match “{q}”.</td></tr>}
        </TBody>
      </Table>
    </Card>
  );
}

function Cycles({ cycles, repositoryId }: { cycles: string[][]; repositoryId: string }) {
  if (cycles.length === 0) {
    return <Card><EmptyState icon={CheckCircle2} title="No circular dependencies" description="No import cycles were detected in the last completed index of this branch." /></Card>;
  }
  return (
    <Card>
      <CardHeader title={`${cycles.length} circular dependenc${cycles.length === 1 ? 'y' : 'ies'}`} description="Each cycle is a chain of imports that returns to its starting file" />
      <ul className="divide-y">
        {cycles.map((c, i) => (
          <li key={i} className="flex flex-wrap items-center gap-1.5 px-4 py-3 text-xs">
            <Badge tone="warning" className="mr-1"><Repeat className="size-3" />{c.length}</Badge>
            {[...c, c[0]].map((id, j) => {
              const path = stripPrefix(id);
              return (
                <React.Fragment key={j}>
                  {j > 0 && <span className="text-muted">→</span>}
                  <Link href={sourceFileHref(repositoryId, path) ?? '#'} className="break-all rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] hover:text-primary">{path}</Link>
                </React.Fragment>
              );
            })}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Unresolved({ items, repositoryId }: { items: Summary['unresolved']; repositoryId: string }) {
  if (items.length === 0) {
    return <Card><EmptyState icon={CheckCircle2} title="All imports resolved" description="Every import in this branch resolved to a file or a declared package." /></Card>;
  }
  return (
    <Card>
      <CardHeader title="Unresolved imports" description="Imports that could not be matched to a file or declared package (missing files, path aliases or undeclared dependencies)" />
      <Table>
        <THead><tr><th>Import</th><th>Imported from</th></tr></THead>
        <TBody>
          {items.map((u) => (
            <TR key={u.id}>
              <td><span className="inline-flex items-center gap-1.5 font-mono text-xs text-warning"><AlertTriangle className="size-3.5 shrink-0" />{u.spec}</span></td>
              <td>{u.from ? <Link href={sourceFileHref(repositoryId, u.from)!} className="break-all font-mono text-xs text-muted hover:text-primary">{u.from}</Link> : <span className="text-muted">—</span>}</td>
            </TR>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}
