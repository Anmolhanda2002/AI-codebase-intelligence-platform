'use client';
import { Check, Copy } from 'lucide-react';
import { Highlight, themes } from 'prism-react-renderer';
import * as React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/lib/store';

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      type="button"
      className={cn('rounded-md p-1.5 text-muted transition-colors hover:bg-elevated hover:text-fg', className)}
      aria-label="Copy"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
    </button>
  );
}

const PRISM_LANG: Record<string, string> = { ts: 'tsx', typescript: 'tsx', tsx: 'tsx', js: 'jsx', javascript: 'jsx', jsx: 'jsx', py: 'python', python: 'python', json: 'json', diff: 'diff', bash: 'bash', sh: 'bash', sql: 'sql', yaml: 'yaml', go: 'go', mermaid: 'markdown' };

/** Syntax-highlighted code block with optional starting line number. */
export function CodeBlock({ code, language = 'tsx', startLine, highlightLine, title, className, maxHeight = 420 }: {
  code: string; language?: string; startLine?: number; highlightLine?: number; title?: React.ReactNode; className?: string; maxHeight?: number;
}) {
  const theme = useAppStore((s) => s.theme);
  return (
    <div className={cn('overflow-hidden rounded-lg border bg-bg/70', className)}>
      {title !== undefined && (
        <div className="flex items-center justify-between border-b bg-elevated/50 px-3 py-1.5">
          <span className="truncate font-mono text-[11px] text-muted">{title}</span>
          <CopyButton text={code} />
        </div>
      )}
      <Highlight code={code.replace(/\n$/, '')} language={PRISM_LANG[language] ?? 'tsx'} theme={theme === 'dark' ? themes.nightOwl : themes.github}>
        {({ tokens, getLineProps, getTokenProps }) => (
          <pre className="overflow-auto py-2 font-mono text-[12.5px] leading-5" style={{ maxHeight, background: 'transparent' }}>
            {tokens.map((line, i) => {
              const n = startLine !== undefined ? startLine + i : undefined;
              const { key: _k, ...lineProps } = getLineProps({ line });
              return (
                <div key={i} {...lineProps} className={cn('flex px-3', n !== undefined && n === highlightLine && 'bg-warning/10 shadow-[inset_2px_0_0_rgb(var(--warning))]')}>
                  {n !== undefined && <span className="mr-4 w-8 shrink-0 select-none text-right text-muted/50">{n}</span>}
                  <span className="whitespace-pre">{line.map((token, k) => { const { key: _t, ...tp } = getTokenProps({ token }); return <span key={k} {...tp} />; })}</span>
                </div>
              );
            })}
          </pre>
        )}
      </Highlight>
    </div>
  );
}

/** Renders AI Markdown with GFM tables and highlighted code. Citations [S1] become clickable chips. */
export function Markdown({ children, onCitation, className }: { children: string; onCitation?: (id: string) => void; className?: string }) {
  const withCitations = onCitation ? children.replace(/\[S(\d+)\]/g, '[S$1](#cite-S$1)') : children;
  return (
    <div className={cn('prose-cm', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children: c }) {
            if (href?.startsWith('#cite-') && onCitation) {
              return <button type="button" onClick={() => onCitation(href.slice(6))} className="mx-0.5 inline-flex items-center rounded border border-primary/30 bg-primary/10 px-1 font-mono text-[10.5px] text-primary no-underline hover:bg-primary/20">{c}</button>;
            }
            return <a href={href} target="_blank" rel="noopener noreferrer">{c}</a>;
          },
          code({ className: cls, children: c }) {
            const lang = /language-(\w+)/.exec(cls ?? '')?.[1];
            const text = String(c);
            if (!lang && !text.includes('\n')) return <code>{c}</code>;
            return <CodeBlock code={text} language={lang} title={lang ?? 'code'} className="my-3" />;
          },
          pre({ children: c }) {
            return <>{c}</>;
          },
        }}
      >
        {withCitations}
      </ReactMarkdown>
    </div>
  );
}

/** Unified diff viewer with add/remove colouring. */
export function DiffView({ diff, className }: { diff: string; className?: string }) {
  return (
    <div className={cn('overflow-auto rounded-lg border bg-bg/70 font-mono text-[12.5px] leading-5', className)}>
      {diff.split('\n').map((l, i) => (
        <div
          key={i}
          className={cn('whitespace-pre px-3',
            l.startsWith('+++') || l.startsWith('---') ? 'bg-elevated/60 font-semibold text-muted'
              : l.startsWith('@@') ? 'bg-accent/10 text-accent'
              : l.startsWith('+') ? 'bg-success/10 text-success'
              : l.startsWith('-') ? 'bg-danger/10 text-danger' : 'text-fg/80')}
        >
          {l || ' '}
        </div>
      ))}
    </div>
  );
}
