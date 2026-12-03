'use client';
import { FileCode2 } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { Badge, EmptyState, TBody, THead, TR, Table, Tooltip } from '@/components/ui/primitives';
import { nodeStyle, sourceFileHref } from '@/features/graph/graph-utils';
import type { Citation } from '@/lib/types';
import { cn } from '@/lib/utils';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export interface AffectedEntity {
  id: string; distance: number; via: string; confidence: 'verified' | 'inferred'; type?: string; label?: string; filePath?: string; startLine?: number; path?: string[]; purpose?: string;
}
export interface AffectedFile { filePath: string; distance: number; confidence: 'verified' | 'inferred' }
export interface ImpactResult {
  id: string;
  target: { id: string; type: string; label: string; filePath?: string; startLine?: number };
  score: number;
  riskLevel: RiskLevel;
  formula: string;
  rawScore: number;
  counts: { direct: number; indirect: number; endpoints: number; models: number; frontendFiles: number; tests: number; files: number };
  affected: AffectedEntity[];
  affectedFiles: AffectedFile[];
  affectedEndpoints: { id: string; label: string; confidence: 'verified' | 'inferred' }[];
  affectedModels: { id: string; label: string; confidence: 'verified' | 'inferred' }[];
  frontendFiles: AffectedFile[];
  affectedTests: AffectedFile[];
  narrative: string | null;
  citations?: Citation[];
}

export const RISK_TONE: Record<RiskLevel, 'success' | 'warning' | 'danger'> = { low: 'success', medium: 'warning', high: 'danger', critical: 'danger' };
const RISK_STROKE: Record<RiskLevel, string> = { low: 'rgb(var(--success))', medium: 'rgb(var(--warning))', high: 'rgb(var(--danger))', critical: 'rgb(var(--danger))' };

export function RiskBadge({ level }: { level: RiskLevel }) {
  return <Badge tone={RISK_TONE[level]} className={cn('uppercase tracking-wide', level === 'critical' && 'border-danger bg-danger text-white')}>{level} risk</Badge>;
}

/** Semicircular 0–100 structural impact gauge. */
export function ScoreGauge({ score, level }: { score: number; level: RiskLevel }) {
  const r = 52;
  const len = Math.PI * r;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  return (
    <div className="relative h-[78px] w-[140px]" role="img" aria-label={`Impact score ${score} of 100, ${level} risk`}>
      <svg viewBox="0 0 128 70" className="h-full w-full">
        <path d="M 12 64 A 52 52 0 0 1 116 64" fill="none" stroke="rgb(var(--elevated))" strokeWidth="10" strokeLinecap="round" />
        <path d="M 12 64 A 52 52 0 0 1 116 64" fill="none" stroke={RISK_STROKE[level]} strokeWidth="10" strokeLinecap="round"
          strokeDasharray={len} strokeDashoffset={len * (1 - pct)} className="transition-[stroke-dashoffset] duration-700" />
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <span className="text-2xl font-semibold tabular-nums">{score}</span><span className="text-xs text-muted">/100</span>
      </div>
    </div>
  );
}

export function ConfidenceBadge({ c }: { c: 'verified' | 'inferred' }) {
  return c === 'verified'
    ? <Tooltip content="Reached only through edges confirmed by static analysis (imports, calls, route bindings)."><span><Badge tone="success">Verified</Badge></span></Tooltip>
    : <Tooltip content="Reached through at least one heuristic edge (e.g. name matching or file-level import). Verify manually."><span><Badge tone="purple">Inferred</Badge></span></Tooltip>;
}

export interface Row {
  key: string; label: string; type?: string; filePath?: string; line?: number; distance?: number; via?: string; confidence: 'verified' | 'inferred'; path?: string;
}

/** Table of affected entities with distance, edge, evidence and a link to the source. */
export function AffectedTable({ rows, repositoryId, empty }: { rows: Row[]; repositoryId: string; empty: string }) {
  if (rows.length === 0) return <EmptyState title={empty} className="py-10" />;
  return (
    <Table>
      <THead><tr><th>Entity</th><th className="w-20 text-center">Distance</th><th className="hidden md:table-cell">Via</th><th className="w-24">Evidence</th></tr></THead>
      <TBody>
        {rows.map((r) => {
          const s = nodeStyle(r.type);
          const Icon = s.icon;
          const href = sourceFileHref(repositoryId, r.filePath, r.line);
          return (
            <TR key={r.key}>
              <td className="max-w-0">
                <div className="flex min-w-0 items-center gap-2">
                  {r.type ? <Icon className={cn('size-3.5 shrink-0', s.text)} /> : <FileCode2 className="size-3.5 shrink-0 text-muted" />}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium" title={r.path ? `Path: ${r.path}` : r.label}>{r.label}</p>
                    {href && r.filePath !== r.label && (
                      <Link href={href} className="block truncate font-mono text-[10.5px] text-muted hover:text-primary">{r.filePath}{r.line ? `:${r.line}` : ''}</Link>
                    )}
                    {href && r.filePath === r.label && <Link href={href} className="text-[10.5px] text-primary hover:underline">Open file</Link>}
                    <p className="truncate font-mono text-[10px] text-muted md:hidden">{r.via}</p>
                  </div>
                </div>
              </td>
              <td className="text-center tabular-nums text-xs">{r.distance ?? '—'}</td>
              <td className="hidden font-mono text-[11px] text-muted md:table-cell">{r.via ?? '—'}</td>
              <td><ConfidenceBadge c={r.confidence} /></td>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

const SYMBOL_EXCLUDE = new Set(['file', 'api', 'model', 'collection', 'external', 'unresolved', 'directory', 'repository']);

/** Derives the per-tab rows from an impact result. */
export function buildRows(r: ImpactResult) {
  const labelOf = new Map<string, string>([[r.target.id, r.target.label], ...r.affected.map((a) => [a.id, a.label ?? a.id] as [string, string])]);
  const pathText = (p?: string[]) => (p && p.length ? p.map((id) => labelOf.get(id) ?? id).join(' → ') : undefined);
  const entityRow = (a: AffectedEntity): Row => ({
    key: a.id, label: a.label ?? a.id, type: a.type, filePath: a.filePath, line: a.startLine, distance: a.distance, via: a.via, confidence: a.confidence, path: pathText(a.path),
  });
  // Closest affected entity per file, to show the edge a file was reached through.
  const viaForFile = new Map<string, AffectedEntity>();
  for (const a of r.affected) if (a.filePath && (!viaForFile.has(a.filePath) || a.distance < viaForFile.get(a.filePath)!.distance)) viaForFile.set(a.filePath, a);
  const fileRow = (f: AffectedFile): Row => {
    const a = viaForFile.get(f.filePath);
    return { key: f.filePath, label: f.filePath, filePath: f.filePath, distance: f.distance, via: a?.via, confidence: f.confidence, path: pathText(a?.path) };
  };
  const byId = new Map(r.affected.map((a) => [a.id, a]));
  const listRow = (e: { id: string; label: string; confidence: 'verified' | 'inferred' }, type: string): Row => {
    const a = byId.get(e.id);
    if (a) return entityRow(a);
    const isTarget = e.id === r.target.id;
    return { key: e.id, label: e.label, type, confidence: e.confidence, distance: isTarget ? 0 : undefined, via: isTarget ? 'target' : undefined, filePath: isTarget ? r.target.filePath : undefined, line: isTarget ? r.target.startLine : undefined };
  };
  return {
    files: r.affectedFiles.map(fileRow),
    functions: r.affected.filter((a) => a.type && !SYMBOL_EXCLUDE.has(a.type)).map(entityRow),
    endpoints: r.affectedEndpoints.map((e) => listRow(e, 'api')),
    models: r.affectedModels.map((e) => listRow(e, 'model')),
    tests: r.affectedTests.map(fileRow),
  };
}
