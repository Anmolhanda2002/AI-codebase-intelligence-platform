'use client';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronLeft, ChevronRight, Download, Network, RefreshCw } from 'lucide-react';
import * as React from 'react';
import { RequireIndexedRepo, Page } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/domain';
import { SearchInput, Select } from '@/components/ui/form';
import { Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/primitives';
import { GraphCanvas, GraphLegend } from '@/features/graph/graph-canvas';
import { architectureColumn, downloadJson, ensureNodes, nodeStyle } from '@/features/graph/graph-utils';
import { NodePanel } from '@/features/graph/node-panel';
import { useSelection } from '@/hooks/queries';
import { api, qs } from '@/lib/api';
import type { GraphEdge, GraphNode } from '@/lib/types';
import { cn, formatNumber } from '@/lib/utils';

interface ArchitectureResponse {
  nodes: GraphNode[];
  edges: GraphEdge[];
  metrics: Record<string, any>;
  cycles: string[][];
  truncated: boolean;
  totalNodes: number;
  commitSha?: string;
}

const ALL_TYPES = ['component', 'file', 'api', 'class', 'function', 'model', 'collection', 'external'] as const;
const DEFAULT_TYPES = ['component', 'file', 'api', 'class', 'model', 'collection', 'external'];

export default function ArchitecturePage() {
  return (
    <Page wide>
      <PageHeader icon={Network} title="Architecture Explorer"
        description="How the code fits together: components, files, endpoints, classes, models and packages derived from the indexed dependency graph. Dashed edges are inferred." />
      <RequireIndexedRepo><Explorer /></RequireIndexedRepo>
    </Page>
  );
}

function Explorer() {
  const { repositoryId, branch } = useSelection();
  const [types, setTypes] = React.useState<string[]>(DEFAULT_TYPES);
  const [limit, setLimit] = React.useState(800);
  const [search, setSearch] = React.useState('');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [matchIdx, setMatchIdx] = React.useState(0);
  const [focus, setFocus] = React.useState<{ id: string | null; n: number }>({ id: null, n: 0 });

  const query = useQuery({
    queryKey: ['architecture', repositoryId, branch, types.slice().sort().join(','), limit],
    queryFn: () => api<ArchitectureResponse>(`/analysis/architecture${qs({ repositoryId, branch, types: types.join(','), limit })}`),
    enabled: Boolean(repositoryId) && types.length > 0,
    staleTime: 60_000,
  });

  const data = query.data;
  const nodes = React.useMemo(() => (data ? ensureNodes(data.nodes, data.edges) : []), [data]);
  const edges = data?.edges ?? [];
  const nodesById = React.useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const matches = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [] as GraphNode[];
    return nodes.filter((n) => n.label.toLowerCase().includes(q) || (n.filePath ?? '').toLowerCase().includes(q));
  }, [nodes, search]);
  const highlightIds = React.useMemo(() => new Set(matches.map((m) => m.id)), [matches]);

  React.useEffect(() => {
    setMatchIdx(0);
    if (matches[0]) setFocus((f) => ({ id: matches[0].id, n: f.n + 1 }));
  }, [matches]);

  const select = React.useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) setFocus((f) => ({ id, n: f.n + 1 }));
  }, []);
  const step = (d: number) => {
    if (!matches.length) return;
    const i = (matchIdx + d + matches.length) % matches.length;
    setMatchIdx(i);
    select(matches[i].id);
  };

  React.useEffect(() => { if (selectedId && !nodesById.has(selectedId)) setSelectedId(null); }, [nodesById, selectedId]);
  const selected = selectedId ? nodesById.get(selectedId) : undefined;

  const toggleType = (t: string) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  const m = data?.metrics ?? {};

  return (
    <div className="space-y-4">
      {/* Metrics strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ['Files', m.files],
          ['Endpoints', m.endpoints],
          ['Models', m.models],
          ['External packages', m.externalPackages],
          ['Unresolved imports', m.unresolvedImports, (m.unresolvedImports ?? 0) > 0],
          ['Cycles', data?.cycles.length, (data?.cycles.length ?? 0) > 0],
        ].map(([label, value, warn]) => (
          <Card key={label as string} className="px-3 py-2.5">
            <p className="text-[11px] text-muted">{label as string}</p>
            {query.isLoading ? <Skeleton className="mt-1 h-5 w-10" /> : (
              <p className={cn('text-lg font-semibold tabular-nums', warn ? 'text-warning' : '')}>{formatNumber(value as number | undefined)}</p>
            )}
          </Card>
        ))}
      </div>

      {/* Toolbar */}
      <Card className="flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <legend className="sr-only">Node types</legend>
          {ALL_TYPES.map((t) => {
            const s = nodeStyle(t);
            const Icon = s.icon;
            return (
              <label key={t} className="inline-flex cursor-pointer select-none items-center gap-1.5 text-xs">
                <input type="checkbox" className="size-3.5 accent-[rgb(var(--primary))]" checked={types.includes(t)} onChange={() => toggleType(t)} />
                <Icon className={cn('size-3.5', s.text)} />{s.label}
              </label>
            );
          })}
        </fieldset>
        <div className="flex flex-1 flex-wrap items-center gap-2 lg:justify-end">
          <div className="flex min-w-0 flex-1 items-center gap-1 sm:max-w-sm">
            <SearchInput value={search} onChange={setSearch} placeholder="Search nodes…" className="min-w-0 flex-1" />
            {search && (
              <>
                <span className="shrink-0 px-1 text-xs tabular-nums text-muted">{matches.length ? `${matchIdx + 1}/${matches.length}` : '0'}</span>
                <Button variant="ghost" size="icon" aria-label="Previous match" disabled={!matches.length} onClick={() => step(-1)}><ChevronLeft /></Button>
                <Button variant="ghost" size="icon" aria-label="Next match" disabled={!matches.length} onClick={() => step(1)}><ChevronRight /></Button>
              </>
            )}
          </div>
          <Select aria-label="Maximum nodes" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            {[200, 800, 2000, 5000].map((n) => <option key={n} value={n}>Max {n} nodes</option>)}
          </Select>
          <Button variant="secondary" size="icon" aria-label="Reload graph" onClick={() => query.refetch()} disabled={query.isFetching}>
            <RefreshCw className={cn(query.isFetching && 'animate-spin')} />
          </Button>
          <Button variant="secondary" disabled={!data}
            onClick={() => data && downloadJson({ repositoryId, branch, commitSha: data.commitSha, nodes: data.nodes, edges: data.edges, metrics: data.metrics, cycles: data.cycles }, `architecture-${branch}.json`)}>
            <Download />Export JSON
          </Button>
        </div>
      </Card>

      {data?.truncated && (
        <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>Showing {formatNumber(data.nodes.length)} of {formatNumber(data.totalNodes)} graph nodes. Deselect node types or raise the node limit to see more.</span>
        </div>
      )}

      {/* Canvas + panel */}
      {types.length === 0 ? (
        <Card><EmptyState icon={Network} title="No node types selected" description="Select at least one node type to render the architecture graph." /></Card>
      ) : query.isLoading ? (
        <Skeleton className="h-[560px] w-full" />
      ) : query.isError ? (
        <Card><ErrorState title="Could not load the architecture graph" error={query.error} onRetry={() => query.refetch()} /></Card>
      ) : nodes.length === 0 ? (
        <Card><EmptyState icon={Network} title="No entities found" description="The dependency graph for this branch has no nodes of the selected types." /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-2">
            <GraphCanvas
              nodes={nodes}
              edges={edges}
              columnOf={architectureColumn}
              selectedId={selectedId}
              highlightIds={highlightIds}
              focusId={focus.id}
              focusNonce={focus.n}
              onSelect={select}
              className="h-[calc(100dvh-22rem)]"
            />
            <GraphLegend types={[...new Set(nodes.map((n) => n.type))]} />
          </div>
          {selected ? (
            <NodePanel node={selected} edges={edges} nodesById={nodesById} repositoryId={repositoryId!} onSelect={select} onClose={() => setSelectedId(null)}
              className="lg:max-h-[calc(100dvh-22rem)] lg:min-h-[520px]" />
          ) : (
            <Card className="hidden lg:block">
              <EmptyState icon={Network} title="Select a node" description="Click any node to inspect its metadata and relationships, open its source, trace dependencies or analyze impact." />
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
