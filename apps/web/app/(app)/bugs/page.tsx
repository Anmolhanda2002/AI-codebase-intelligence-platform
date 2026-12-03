'use client';
import { Bug } from 'lucide-react';
import { FindingsView } from '@/features/findings/findings-view';

export default function BugsPage() {
  return (
    <FindingsView kind="bug" icon={Bug} title="Bug Intelligence"
      description="Logic, async, runtime, error-handling and memory issues detected by deterministic rules and (optionally) AI review validated against the cited code." />
  );
}
