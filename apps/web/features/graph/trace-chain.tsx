'use client';
import { AlertTriangle, CornerDownRight } from 'lucide-react';
import * as React from 'react';
import { Badge } from '@/components/ui/primitives';
import type { GraphEdge, GraphNode } from '@/lib/types';
import { cn } from '@/lib/utils';
import { isUnresolvedNode, nodeStyle, typeRank } from './graph-utils';

interface TreeItem { node: GraphNode; edge?: GraphEdge; children: TreeItem[] }

/** Builds a spanning tree (first discovery wins) from the root following the trace direction. */
function buildTree(rootId: string, nodesById: Map<string, GraphNode>, edges: GraphEdge[], direction: 'in' | 'out'): TreeItem | null {
  const root = nodesById.get(rootId);
  if (!root) return null;
  const adj = new Map<string, GraphEdge[]>();
  for (const e of edges) {
    const from = direction === 'out' ? e.source : e.target;
    if (!adj.has(from)) adj.set(from, []);
    adj.get(from)!.push(e);
  }
  const seen = new Set([rootId]);
  const top: TreeItem = { node: root, children: [] };
  let frontier: TreeItem[] = [top];
  while (frontier.length) {
    const next: TreeItem[] = [];
    for (const item of frontier) {
      const out = (adj.get(item.node.id) ?? []).slice().sort((a, b) => {
        const na = nodesById.get(direction === 'out' ? a.target : a.source);
        const nb = nodesById.get(direction === 'out' ? b.target : b.source);
        return typeRank(na?.type ?? '') - typeRank(nb?.type ?? '') || (na?.label ?? '').localeCompare(nb?.label ?? '');
      });
      for (const e of out) {
        const otherId = direction === 'out' ? e.target : e.source;
        if (seen.has(otherId)) continue;
        seen.add(otherId);
        const n = nodesById.get(otherId) ?? { id: otherId, type: 'unresolved', label: otherId };
        const child: TreeItem = { node: n, edge: e, children: [] };
        item.children.push(child);
        next.push(child);
      }
    }
    frontier = next;
  }
  return top;
}

/** Indented chain view of a dependency trace (e.g. Component → API → Controller → Service → Model → Collection). */
export function TraceChain({ rootId, nodes, edges, direction, selectedId, onSelect }: {
  rootId: string; nodes: GraphNode[]; edges: GraphEdge[]; direction: 'in' | 'out'; selectedId?: string | null; onSelect: (id: string) => void;
}) {
  const nodesById = React.useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const tree = React.useMemo(() => buildTree(rootId, nodesById, edges, direction), [rootId, nodesById, edges, direction]);
  if (!tree) return null;
  return (
    <ul className="space-y-0.5 text-xs" role="tree">
      <Row item={tree} depth={0} selectedId={selectedId} onSelect={onSelect} direction={direction} />
    </ul>
  );
}

const MAX_CHILDREN = 40;

function Row({ item, depth, selectedId, onSelect, direction }: { item: TreeItem; depth: number; selectedId?: string | null; onSelect: (id: string) => void; direction: 'in' | 'out' }) {
  const [showAll, setShowAll] = React.useState(false);
  const s = nodeStyle(item.node.type);
  const Icon = s.icon;
  const unresolved = isUnresolvedNode(item.node) || (item.edge && !item.edge.resolved);
  const kids = showAll ? item.children : item.children.slice(0, MAX_CHILDREN);
  return (
    <li role="treeitem" aria-selected={selectedId === item.node.id}>
      <button
        type="button"
        onClick={() => onSelect(item.node.id)}
        style={{ paddingLeft: depth * 18 + 6 }}
        className={cn('flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left hover:bg-elevated', selectedId === item.node.id && 'bg-primary/10')}
      >
        {depth > 0 && <CornerDownRight className="size-3 shrink-0 text-muted/60" />}
        {item.edge && (
          <span className="shrink-0 rounded border bg-elevated px-1 font-mono text-[10px] text-muted" title={direction === 'out' ? 'depends via' : 'used via'}>{item.edge.type}</span>
        )}
        <Icon className={cn('size-3.5 shrink-0', s.text)} />
        <span className={cn('min-w-0 flex-1 truncate', depth === 0 && 'font-semibold')} title={item.node.filePath ?? item.node.label}>
          {item.node.label}
          {item.node.filePath && item.node.type !== 'file' && <span className="ml-1.5 font-mono text-[10px] text-muted">{item.node.filePath.split('/').pop()}</span>}
        </span>
        {item.edge && (item.edge.confidence === 'verified' ? <Badge tone="success">Verified</Badge> : <Badge tone="purple">Inferred</Badge>)}
        {unresolved && <Badge tone="warning"><AlertTriangle className="size-3" />Unresolved</Badge>}
      </button>
      {item.children.length > 0 && (
        <ul role="group">
          {kids.map((c) => <Row key={c.node.id} item={c} depth={depth + 1} selectedId={selectedId} onSelect={onSelect} direction={direction} />)}
          {!showAll && item.children.length > MAX_CHILDREN && (
            <li style={{ paddingLeft: (depth + 1) * 18 + 6 }}>
              <button type="button" className="py-1 text-primary hover:underline" onClick={() => setShowAll(true)}>Show {item.children.length - MAX_CHILDREN} more</button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}
