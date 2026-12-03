'use client';
import { motion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/lib/utils';
import type { Finding, Severity } from '@/lib/types';
import { Badge, Card, Skeleton, Tooltip } from './primitives';

export const SEVERITY_TONE: Record<Severity, 'danger' | 'warning' | 'primary' | 'neutral' | 'accent'> = {
  critical: 'danger', high: 'danger', medium: 'warning', low: 'primary', info: 'neutral',
};
export const SEVERITY_COLOR: Record<Severity, string> = { critical: '#EF4444', high: '#F97316', medium: '#F59E0B', low: '#6366F1', info: '#64748B' };

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <Badge tone={SEVERITY_TONE[severity]} className={cn('uppercase tracking-wide', severity === 'critical' && 'bg-danger text-white border-danger')}>
      <span className="size-1.5 rounded-full" style={{ background: severity === 'critical' ? '#fff' : SEVERITY_COLOR[severity] }} />{severity}
    </Badge>
  );
}

const EVIDENCE: Record<Finding['evidenceType'], { label: string; tone: 'success' | 'primary' | 'purple' | 'accent'; tip: string }> = {
  verified: { label: 'Verified', tone: 'success', tip: 'Confirmed by an authoritative source (e.g. a published advisory for the declared version).' },
  static_analysis: { label: 'Static analysis', tone: 'primary', tip: 'Detected by a deterministic rule. Not confirmed exploitable at runtime.' },
  ai_inferred: { label: 'AI-inferred', tone: 'purple', tip: 'Suggested by the AI model and validated against the cited line. Treat as a lead to verify.' },
  runtime_confirmed: { label: 'Runtime-confirmed', tone: 'accent', tip: 'Reproduced by executing tests in the sandbox.' },
};
export function EvidenceBadge({ type }: { type: Finding['evidenceType'] }) {
  const e = EVIDENCE[type];
  return <Tooltip content={e.tip}><span><Badge tone={e.tone}>{e.label}</Badge></span></Tooltip>;
}

export function StatCard({ label, value, icon: Icon, hint, tone = 'primary', loading, delay = 0 }: {
  label: string; value: React.ReactNode; icon: LucideIcon; hint?: React.ReactNode; tone?: 'primary' | 'accent' | 'danger' | 'warning' | 'success' | 'purple'; loading?: boolean; delay?: number;
}) {
  const tones = { primary: 'text-primary bg-primary/10', accent: 'text-accent bg-accent/10', danger: 'text-danger bg-danger/10', warning: 'text-warning bg-warning/10', success: 'text-success bg-success/10', purple: 'text-secondary bg-secondary/10' };
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, delay }}>
      <Card className="p-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-muted">{label}</p>
          <span className={cn('rounded-md p-1.5', tones[tone])}><Icon className="size-3.5" /></span>
        </div>
        {loading ? <Skeleton className="mt-3 h-7 w-20" /> : <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>}
        {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
      </Card>
    </motion.div>
  );
}

export function PageHeader({ title, description, actions, icon: Icon }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; icon?: React.ElementType<{ className?: string }> }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          {Icon && <span className="rounded-lg border bg-elevated p-1.5"><Icon className="size-4 text-primary" /></span>}
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        </div>
        {description && <p className="mt-1.5 max-w-3xl text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatusDot({ status }: { status: string }) {
  const map: Record<string, string> = { ready: 'bg-success', completed: 'bg-success', indexing: 'bg-accent animate-pulse', running: 'bg-accent animate-pulse', queued: 'bg-warning', pending: 'bg-warning', failed: 'bg-danger', cancelled: 'bg-muted' };
  return <span className={cn('inline-block size-2 rounded-full', map[status] ?? 'bg-muted')} />;
}

export function HealthRing({ score, size = 56 }: { score: number | null; size?: number }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const pct = score ?? 0;
  const color = score === null ? 'rgb(var(--muted))' : pct >= 80 ? 'rgb(var(--success))' : pct >= 50 ? 'rgb(var(--warning))' : 'rgb(var(--danger))';
  return (
    <div className="relative" style={{ width: size, height: size }} aria-label={`Health score ${score ?? 'not available'}`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgb(var(--elevated))" strokeWidth="5" fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth="5" fill="none" strokeDasharray={c} strokeDashoffset={c - (c * pct) / 100} strokeLinecap="round" className="transition-all duration-700" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-semibold tabular-nums">{score ?? '—'}</span>
    </div>
  );
}
