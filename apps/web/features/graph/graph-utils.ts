import {
  AlertTriangle, Box, Boxes, Braces, Component, Database, FileCode2, Globe, Layers, Package, type LucideIcon,
} from 'lucide-react';
import type { GraphEdge, GraphNode } from '@/lib/types';

/** Visual config per node type. `color` is a CSS color built from theme tokens (used by the MiniMap). */
export interface NodeTypeStyle { label: string; icon: LucideIcon; text: string; bg: string; border: string; color: string }

const tone = (token: string, label: string, icon: LucideIcon): NodeTypeStyle => ({
  label, icon, text: `text-${token}`, bg: `bg-${token}/10`, border: `border-${token}/40`, color: `rgb(var(--${token}))`,
});

// Full class strings must appear literally for Tailwind's JIT; keep them listed here.
// text-secondary bg-secondary/10 border-secondary/40 text-accent bg-accent/10 border-accent/40 text-primary bg-primary/10 border-primary/40
// text-success bg-success/10 border-success/40 text-muted bg-muted/10 border-muted/40 text-danger bg-danger/10 border-danger/40
// text-warning bg-warning/10 border-warning/40
export const NODE_STYLES: Record<string, NodeTypeStyle> = {
  component: tone('secondary', 'Component', Component),
  file: tone('muted', 'File', FileCode2),
  api: tone('accent', 'API endpoint', Globe),
  class: tone('primary', 'Class', Boxes),
  function: tone('primary', 'Function', Braces),
  method: tone('primary', 'Method', Braces),
  model: tone('success', 'Model', Layers),
  collection: tone('warning', 'Collection', Database),
  external: tone('muted', 'External package', Package),
  unresolved: tone('danger', 'Unresolved', AlertTriangle),
};
const FALLBACK = tone('muted', 'Entity', Box);
export const nodeStyle = (type?: string) => NODE_STYLES[type ?? ''] ?? FALLBACK;

export const FRONTEND_PURPOSES = new Set(['component', 'page', 'hook', 'api-client']);
const FRONTEND_EXT = /\.(tsx|jsx|vue|svelte)$/;

/** Architectural column for a node: component → frontend file → api → route → controller/service → class → model → collection → external. */
export function architectureColumn(n: GraphNode): number {
  switch (n.type) {
    case 'component': return 0;
    case 'api': return 2;
    case 'class': case 'function': case 'method': return 5;
    case 'model': return 6;
    case 'collection': return 7;
    case 'external': return 8;
    case 'unresolved': return 9;
    case 'file': {
      const purpose = n.meta?.purpose as string | undefined;
      if ((purpose && FRONTEND_PURPOSES.has(purpose)) || FRONTEND_EXT.test(n.filePath ?? '')) return 1;
      if (purpose === 'route' || purpose === 'middleware') return 3;
      return 4;
    }
    default: return 5;
  }
}

const TYPE_ORDER = ['component', 'file', 'api', 'class', 'function', 'method', 'model', 'collection', 'external', 'unresolved'];
export const typeRank = (t: string) => { const i = TYPE_ORDER.indexOf(t); return i === -1 ? TYPE_ORDER.length : i; };

export const NODE_W = 220;
export const NODE_H = 46;

/**
 * Deterministic layered layout: nodes grouped into columns by `columnOf`, sorted within a column,
 * long columns wrapped into sub-columns so the canvas stays navigable. Empty columns collapse.
 */
export function layeredLayout(nodes: GraphNode[], columnOf: (n: GraphNode) => number, maxRows = 28) {
  const cols = new Map<number, GraphNode[]>();
  for (const n of nodes) {
    const c = columnOf(n);
    if (!cols.has(c)) cols.set(c, []);
    cols.get(c)!.push(n);
  }
  const positions = new Map<string, { x: number; y: number }>();
  const COL_GAP = 90;
  const ROW_GAP = 18;
  let x = 0;
  for (const c of [...cols.keys()].sort((a, b) => a - b)) {
    const list = cols.get(c)!.sort((a, b) => typeRank(a.type) - typeRank(b.type) || (a.filePath ?? a.label).localeCompare(b.filePath ?? b.label) || a.id.localeCompare(b.id));
    const sub = Math.ceil(list.length / maxRows);
    const rows = Math.min(list.length, maxRows);
    const offsetY = -((rows * (NODE_H + ROW_GAP)) / 2);
    list.forEach((n, i) => {
      const sc = Math.floor(i / maxRows);
      const r = i % maxRows;
      positions.set(n.id, { x: x + sc * (NODE_W + 30), y: offsetY + r * (NODE_H + ROW_GAP) });
    });
    x += sub * (NODE_W + 30) + COL_GAP;
  }
  return positions;
}

/** Adds placeholder nodes for edge endpoints missing from the node list (so edges never dangle). */
export function ensureNodes(nodes: GraphNode[], edges: GraphEdge[]): GraphNode[] {
  const ids = new Set(nodes.map((n) => n.id));
  const extra: GraphNode[] = [];
  for (const e of edges) {
    for (const id of [e.source, e.target]) {
      if (ids.has(id)) continue;
      ids.add(id);
      const prefix = id.split(':')[0];
      const type = prefix === 'pkg' ? 'external' : prefix === 'unresolved' ? 'unresolved' : prefix === 'file' ? 'file' : 'unresolved';
      extra.push({ id, type, label: id.slice(prefix.length + 1) || id, meta: { placeholder: true } });
    }
  }
  return extra.length ? [...nodes, ...extra] : nodes;
}

export const isUnresolvedNode = (n: GraphNode) => n.type === 'unresolved' || Boolean(n.meta?.placeholder);

export const edgeKey = (e: GraphEdge) => `${e.source}|${e.target}|${e.type}`;

export function groupBy<T>(items: T[], key: (t: T) => string) {
  const out = new Map<string, T[]>();
  for (const i of items) {
    const k = key(i);
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push(i);
  }
  return out;
}

export function sourceFileHref(repositoryId: string, filePath?: string, line?: number) {
  if (!filePath) return undefined;
  return `/repositories/${repositoryId}?file=${encodeURIComponent(filePath)}${line ? `&line=${line}` : ''}`;
}

export const humanEdge = (t: string) => t.replace(/_/g, ' ').toLowerCase();

export function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
