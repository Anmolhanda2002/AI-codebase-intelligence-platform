'use client';
import { ArrowDownLeft, ArrowUpRight, FileCode2, GitFork, Radar, X } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import type { GraphEdge, GraphNode } from '@/lib/types';
import { cn } from '@/lib/utils';
import { groupBy, humanEdge, isUnresolvedNode, nodeStyle, sourceFileHref } from './graph-utils';

const HIDDEN_META = new Set(['fields', 'placeholder']);

function MetaValue({ v }: { v: unknown }) {
  if (v === null || v === undefined || v === '') return <span className="text-muted">—</span>;
  if (typeof v === 'boolean') return <span>{v ? 'yes' : 'no'}</span>;
  if (typeof v === 'object') return <span className="break-all font-mono text-[11px]">{JSON.stringify(v)}</span>;
  return <span className="break-all">{String(v)}</span>;
}

/** Details for a graph node: metadata, grouped incoming/outgoing relationships and navigation actions. */
export function NodePanel({ node, edges, nodesById, repositoryId, onSelect, onClose, extraActions, className }: {
  node: GraphNode;
  edges: GraphEdge[];
  nodesById: Map<string, GraphNode>;
  repositoryId: string;
  onSelect: (id: string) => void;
  onClose?: () => void;
  extraActions?: React.ReactNode;
  className?: string;
}) {
  const s = nodeStyle(node.type);
  const Icon = s.icon;
  const incoming = edges.filter((e) => e.target === node.id);
  const outgoing = edges.filter((e) => e.source === node.id);
  const href = sourceFileHref(repositoryId, node.filePath, node.startLine);
  const meta = Object.entries(node.meta ?? {}).filter(([k]) => !HIDDEN_META.has(k));
  const fields = Array.isArray(node.meta?.fields) ? (node.meta!.fields as { name?: string; type?: string }[]) : [];

  return (
    <div className={cn('surface flex min-h-0 flex-col', className)}>
      <div className="flex items-start gap-2.5 border-b p-4">
        <span className={cn('mt-0.5 shrink-0 rounded-md p-1.5', s.bg, s.text)}><Icon className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold">{node.label}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge>{s.label}</Badge>
            {isUnresolvedNode(node) && <Badge tone="warning">Unresolved</Badge>}
          </div>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close details" className="rounded-md p-1 text-muted hover:bg-elevated hover:text-fg"><X className="size-4" /></button>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        {node.filePath && (
          <div>
            <p className="mb-1 font-medium text-muted">Location</p>
            <p className="break-all font-mono text-[11px]">{node.filePath}{node.startLine ? `:${node.startLine}` : ''}</p>
          </div>
        )}

        <div className="flex flex-col gap-2">
          {href && <Button asChild size="sm" variant="secondary" className="justify-start"><Link href={href}><FileCode2 />Open source file</Link></Button>}
          <Button asChild size="sm" variant="secondary" className="justify-start"><Link href={`/dependencies?node=${encodeURIComponent(node.id)}`}><GitFork />Trace dependencies</Link></Button>
          <Button asChild size="sm" variant="secondary" className="justify-start"><Link href={`/impact?target=${encodeURIComponent(node.id)}`}><Radar />Analyze impact</Link></Button>
          {extraActions}
        </div>

        {meta.length > 0 && (
          <div>
            <p className="mb-1.5 font-medium text-muted">Metadata</p>
            <dl className="divide-y rounded-md border">
              {meta.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[96px_1fr] gap-2 px-2.5 py-1.5">
                  <dt className="truncate text-muted">{k}</dt>
                  <dd className="min-w-0"><MetaValue v={v} /></dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {fields.length > 0 && (
          <div>
            <p className="mb-1.5 font-medium text-muted">Fields ({fields.length})</p>
            <ul className="divide-y rounded-md border font-mono text-[11px]">
              {fields.slice(0, 40).map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex justify-between gap-2 px-2.5 py-1"><span className="truncate">{f.name}</span><span className="shrink-0 text-muted">{f.type}</span></li>
              ))}
            </ul>
          </div>
        )}

        <RelationList title="Incoming" icon={ArrowDownLeft} edges={incoming} other={(e) => e.source} nodesById={nodesById} onSelect={onSelect} />
        <RelationList title="Outgoing" icon={ArrowUpRight} edges={outgoing} other={(e) => e.target} nodesById={nodesById} onSelect={onSelect} />
      </div>
    </div>
  );
}

function RelationList({ title, icon: Icon, edges, other, nodesById, onSelect }: {
  title: string; icon: React.ElementType; edges: GraphEdge[]; other: (e: GraphEdge) => string; nodesById: Map<string, GraphNode>; onSelect: (id: string) => void;
}) {
  const groups = [...groupBy(edges, (e) => e.type).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return (
    <div>
      <p className="mb-1.5 flex items-center gap-1.5 font-medium text-muted"><Icon className="size-3.5" />{title} ({edges.length})</p>
      {edges.length === 0 ? <p className="text-muted/70">None in the loaded graph.</p> : (
        <div className="space-y-2.5">
          {groups.map(([type, list]) => (
            <div key={type}>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted/80">{humanEdge(type)} · {list.length}</p>
              <ul className="space-y-0.5">
                {list.slice(0, 50).map((e) => {
                  const id = other(e);
                  const n = nodesById.get(id);
                  const st = nodeStyle(n?.type);
                  const I = st.icon;
                  return (
                    <li key={`${e.source}|${e.target}|${e.type}`}>
                      <button type="button" onClick={() => onSelect(id)} className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-elevated">
                        <I className={cn('size-3 shrink-0', st.text)} />
                        <span className="min-w-0 flex-1 truncate">{n?.label ?? id}</span>
                        {e.confidence === 'inferred' && <span className="shrink-0 text-[10px] text-secondary">inferred</span>}
                        {!e.resolved && <span className="shrink-0 text-[10px] text-warning">unresolved</span>}
                      </button>
                    </li>
                  );
                })}
                {list.length > 50 && <li className="px-1.5 text-muted">+{list.length - 50} more</li>}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
