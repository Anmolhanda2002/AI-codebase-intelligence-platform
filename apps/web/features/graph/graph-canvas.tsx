'use client';
import '@xyflow/react/dist/style.css';
import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider,
  useNodesState, useReactFlow, type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import * as React from 'react';
import { useAppStore } from '@/lib/store';
import type { GraphEdge, GraphNode } from '@/lib/types';
import { cn } from '@/lib/utils';
import { NODE_H, NODE_W, edgeKey, isUnresolvedNode, layeredLayout, nodeStyle } from './graph-utils';

interface CmNodeData extends Record<string, unknown> {
  node: GraphNode;
  selected: boolean;
  highlighted: boolean;
  dimmed: boolean;
  root: boolean;
}
type CmNode = Node<CmNodeData, 'cm'>;

const CmNodeView = React.memo(function CmNodeView({ data }: NodeProps<CmNode>) {
  const { node, selected, highlighted, dimmed, root } = data;
  const s = nodeStyle(node.type);
  const Icon = s.icon;
  const unresolved = isUnresolvedNode(node);
  const sub = node.type === 'file' ? (node.meta?.purpose as string | undefined) : node.type === 'api' ? undefined : node.filePath?.split('/').pop();
  return (
    <div
      title={node.filePath ? `${node.label}\n${node.filePath}${node.startLine ? `:${node.startLine}` : ''}` : node.label}
      style={{ width: NODE_W, height: NODE_H }}
      className={cn(
        'flex items-center gap-2 rounded-md border bg-card px-2.5 text-left shadow-card transition-[opacity,box-shadow] duration-150',
        s.border, unresolved && 'border-dashed',
        selected && 'ring-2 ring-primary', root && !selected && 'ring-2 ring-accent/70',
        highlighted && !selected && 'ring-2 ring-warning', dimmed && 'opacity-30',
      )}
    >
      <Handle type="target" position={Position.Left} className="!size-1.5 !min-h-0 !min-w-0 !border-0 !bg-border" isConnectable={false} />
      <span className={cn('shrink-0 rounded p-1', s.bg, s.text)}><Icon className="size-3.5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium text-fg">{node.type === 'file' ? node.filePath?.split('/').pop() ?? node.label : node.label}</span>
        <span className="block truncate text-[10px] text-muted">{sub ? `${s.label} · ${sub}` : s.label}</span>
      </span>
      <Handle type="source" position={Position.Right} className="!size-1.5 !min-h-0 !min-w-0 !border-0 !bg-border" isConnectable={false} />
    </div>
  );
});

const nodeTypes = { cm: CmNodeView };

export interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  columnOf: (n: GraphNode) => number;
  selectedId?: string | null;
  rootId?: string | null;
  /** Nodes matching a search; others are dimmed when non-empty. */
  highlightIds?: Set<string>;
  /** Node to pan/zoom to whenever this value changes. */
  focusId?: string | null;
  focusNonce?: number;
  onSelect?: (id: string | null) => void;
  showEdgeLabels?: boolean;
  className?: string;
}

/** Interactive dependency graph (zoom/pan/minimap/controls) with a deterministic layered layout. */
export function GraphCanvas(props: GraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <Inner {...props} />
    </ReactFlowProvider>
  );
}

function Inner({ nodes, edges, columnOf, selectedId, rootId, highlightIds, focusId, focusNonce, onSelect, showEdgeLabels, className }: GraphCanvasProps) {
  const theme = useAppStore((s) => s.theme);
  const rf = useReactFlow();
  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<CmNode>([]);
  const nodeIds = React.useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);

  // Re-layout only when the graph data changes (keeps user drags across selection changes).
  React.useEffect(() => {
    const pos = layeredLayout(nodes, columnOf);
    setRfNodes(nodes.map((n) => ({
      id: n.id, type: 'cm', position: pos.get(n.id) ?? { x: 0, y: 0 }, width: NODE_W, height: NODE_H,
      data: { node: n, selected: false, highlighted: false, dimmed: false, root: false },
    })));
    const t = setTimeout(() => rf.fitView({ padding: 0.15, duration: 300, maxZoom: 1.2 }), 30);
    return () => clearTimeout(t);
  }, [nodes, columnOf, setRfNodes, rf]);

  const searching = Boolean(highlightIds && highlightIds.size > 0);
  React.useEffect(() => {
    setRfNodes((cur) => cur.map((n) => {
      const selected = n.id === selectedId;
      const highlighted = Boolean(highlightIds?.has(n.id));
      const dimmed = searching && !highlighted && !selected;
      const root = n.id === rootId;
      const d = n.data;
      if (d.selected === selected && d.highlighted === highlighted && d.dimmed === dimmed && d.root === root) return n;
      return { ...n, data: { ...d, selected, highlighted, dimmed, root } };
    }));
  }, [selectedId, highlightIds, searching, rootId, setRfNodes, nodes]);

  React.useEffect(() => {
    if (!focusId) return;
    const n = rf.getNode(focusId);
    if (n) rf.setCenter(n.position.x + NODE_W / 2, n.position.y + NODE_H / 2, { zoom: 1.15, duration: 450 });
  }, [focusId, focusNonce, rf]);

  const rfEdges = React.useMemo<Edge[]>(() => {
    const seen = new Set<string>();
    const out: Edge[] = [];
    for (const e of edges) {
      const id = edgeKey(e);
      if (seen.has(id) || !nodeIds.has(e.source) || !nodeIds.has(e.target)) continue;
      seen.add(id);
      const active = selectedId != null && (e.source === selectedId || e.target === selectedId);
      const stroke = !e.resolved ? 'rgb(var(--warning))' : active ? 'rgb(var(--primary))' : 'rgb(var(--muted) / 0.45)';
      out.push({
        id, source: e.source, target: e.target, type: 'default',
        zIndex: active ? 10 : 0,
        animated: active && e.confidence === 'inferred',
        label: showEdgeLabels || active ? e.type : undefined,
        labelStyle: { fontSize: 10, fill: 'rgb(var(--muted))' },
        labelBgStyle: { fill: 'rgb(var(--card))' },
        style: { stroke, strokeWidth: active ? 1.8 : 1.1, strokeDasharray: e.confidence === 'inferred' ? '5 4' : undefined, opacity: selectedId && !active ? 0.35 : 1 },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 14, height: 14 },
      });
    }
    return out;
  }, [edges, nodeIds, selectedId, showEdgeLabels]);

  return (
    <div className={cn('relative h-full min-h-[520px] w-full overflow-hidden rounded-lg border bg-bg/60', className)}>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => onSelect?.(n.id)}
        onPaneClick={() => onSelect?.(null)}
        nodesConnectable={false}
        edgesFocusable={false}
        minZoom={0.05}
        maxZoom={2.5}
        onlyRenderVisibleElements
        forceColorMode={theme === 'dark' ? 'dark' : 'light'}
        proOptions={{ hideAttribution: true }}
        style={{ background: 'transparent' }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="rgb(var(--border))" />
        <Controls showInteractive={false} className="!overflow-hidden !rounded-md !border !border-border !shadow-none" />
        <MiniMap
          pannable
          zoomable
          className="!hidden !rounded-md !border !border-border !bg-card sm:!block"
          maskColor="rgb(var(--bg) / 0.6)"
          nodeColor={(n) => nodeStyle((n.data as CmNodeData | undefined)?.node.type).color}
          nodeStrokeWidth={0}
        />
      </ReactFlow>
    </div>
  );
}

/** Small legend of node types / edge styles shown beneath a canvas. */
export function GraphLegend({ types }: { types: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-muted">
      {types.map((t) => {
        const s = nodeStyle(t);
        const Icon = s.icon;
        return <span key={t} className="inline-flex items-center gap-1.5"><Icon className={cn('size-3.5', s.text)} />{s.label}</span>;
      })}
      <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t border-muted" />verified</span>
      <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t border-dashed border-muted" />inferred</span>
      <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t border-warning" />unresolved</span>
    </div>
  );
}
