'use client';
import { Gauge, Info } from 'lucide-react';
import { FindingsView } from '@/features/findings/findings-view';

export default function PerformancePage() {
  return (
    <FindingsView kind="performance" icon={Gauge} title="Performance Analyzer"
      description="N+1 queries, missing indexes, blocking I/O, expensive loops, bundle-size risks and React rendering issues."
      notice={
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2 text-xs text-muted">
          <Info className="mt-0.5 size-3.5 shrink-0 text-accent" />
          All performance findings are <strong className="text-fg">static estimates</strong> derived from code structure. No runtime measurements or benchmarks are implied.
        </div>
      } />
  );
}
