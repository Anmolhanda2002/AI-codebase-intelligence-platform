'use client';
import { ExternalLink, FileCode2 } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/code';
import { Badge, Dialog, DialogContent } from '@/components/ui/primitives';
import type { Citation } from '@/lib/types';
import { cn } from '@/lib/utils';

const EXT_LANG: Record<string, string> = { ts: 'tsx', tsx: 'tsx', js: 'jsx', jsx: 'jsx', mjs: 'jsx', cjs: 'jsx', py: 'python', json: 'json', go: 'go', sql: 'sql', yml: 'yaml', yaml: 'yaml', sh: 'bash' };
export const languageForPath = (p: string) => EXT_LANG[p.split('.').pop()?.toLowerCase() ?? ''] ?? 'tsx';

export const citationRange = (c: Citation) => `${c.filePath}:${c.startLine}${c.endLine && c.endLine !== c.startLine ? `-${c.endLine}` : ''}`;

/** Shows the cited code snippet with line numbers and a link into the repository file viewer. */
export function CitationDialog({ citation, repositoryId, onOpenChange }: { citation: Citation | null; repositoryId?: string; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={Boolean(citation)} onOpenChange={onOpenChange}>
      {citation && (
        <DialogContent wide title={`Source ${citation.id}`} description={citation.symbolName ? `${citation.symbolName} · ${citation.chunkType}` : citation.chunkType}>
          <CodeBlock code={citation.snippet || '(snippet unavailable)'} language={languageForPath(citation.filePath)} startLine={citation.startLine} title={citationRange(citation)} maxHeight={460} />
          {repositoryId && (
            <div className="mt-4 flex justify-end">
              <Button asChild variant="secondary" size="sm">
                <Link href={`/repositories/${repositoryId}?file=${encodeURIComponent(citation.filePath)}&line=${citation.startLine}`}><ExternalLink />Open in repository</Link>
              </Button>
            </div>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}

/** Compact list of sources (citations) with click-to-preview. */
export function SourcesList({ citations, onOpen, unverified, className }: { citations: Citation[]; onOpen: (c: Citation) => void; unverified?: string[]; className?: string }) {
  if (!citations.length) return null;
  return (
    <div className={cn('rounded-lg border bg-bg/40', className)}>
      <p className="border-b px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">Sources · {citations.length}</p>
      <ul className="divide-y">
        {citations.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onOpen(c)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-elevated/60">
              <span className="shrink-0 rounded border border-primary/30 bg-primary/10 px-1 font-mono text-[10.5px] text-primary">{c.id}</span>
              <FileCode2 className="size-3.5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={citationRange(c)}>{citationRange(c)}</span>
              {c.symbolName && <span className="hidden max-w-[30%] truncate text-muted sm:inline">{c.symbolName}</span>}
              <Badge className="shrink-0">{c.chunkType}</Badge>
              {unverified?.includes(c.id) && <Badge tone="warning" className="shrink-0">unverified</Badge>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
