'use client';
import { useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import * as React from 'react';
import { Input } from '@/components/ui/form';
import { Spinner } from '@/components/ui/primitives';
import { api, errorMessage, qs } from '@/lib/api';
import { cn } from '@/lib/utils';
import { nodeStyle } from './graph-utils';

export interface SymbolResult { nodeId: string; type: string; label: string; filePath?: string; line?: number }

function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Searchable picker for graph entities (files, endpoints, models, functions, classes, components…). */
export function EntityPicker({ repositoryId, branch, value, valueLabel, onChange, placeholder = 'Search files, endpoints, models, functions…', id, className }: {
  repositoryId: string;
  branch: string;
  value: string | null;
  valueLabel?: string;
  onChange: (item: SymbolResult | null) => void;
  placeholder?: string;
  id?: string;
  className?: string;
}) {
  const [q, setQ] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const dq = useDebounced(q.trim());
  const listId = React.useId();
  const wrapRef = React.useRef<HTMLDivElement>(null);

  const results = useQuery({
    queryKey: ['symbols', repositoryId, branch, dq],
    queryFn: () => api<SymbolResult[]>(`/repositories/${repositoryId}/symbols${qs({ branch, q: dq, limit: 20 })}`),
    enabled: open,
    staleTime: 30_000,
  });
  const items = results.data ?? [];

  React.useEffect(() => setActive(0), [dq]);
  React.useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const pick = (item: SymbolResult) => {
    onChange(item);
    setQ('');
    setOpen(false);
  };

  if (value && !open) {
    return (
      <div className={cn('flex h-9 min-w-0 items-center gap-2 rounded-md border bg-bg/60 pl-3 pr-1 text-sm', className)}>
        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={value}>{valueLabel ?? value}</span>
        <button type="button" className="rounded px-2 py-1 text-xs text-muted hover:bg-elevated hover:text-fg" onClick={() => setOpen(true)}>Change</button>
        <button type="button" aria-label="Clear selection" className="rounded p-1 text-muted hover:bg-elevated hover:text-fg" onClick={() => onChange(null)}><X className="size-3.5" /></button>
      </div>
    );
  }

  return (
    <div ref={wrapRef} className={cn('relative min-w-0', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
      <Input
        id={id}
        value={q}
        autoFocus={Boolean(value)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && items[active]) { e.preventDefault(); pick(items[active]); }
          else if (e.key === 'Escape') setOpen(false);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        className="pl-8"
      />
      {open && (
        <div id={listId} role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-lg border bg-card p-1 shadow-xl">
          {results.isLoading ? <div className="p-3"><Spinner label="Searching…" /></div>
            : results.isError ? <p className="p-3 text-xs text-danger">{errorMessage(results.error)}</p>
            : items.length === 0 ? <p className="p-3 text-xs text-muted">No matching entities{dq ? ` for “${dq}”` : ''}.</p>
            : items.map((it, i) => {
              const s = nodeStyle(it.type);
              const Icon = s.icon;
              return (
                <button
                  key={`${it.nodeId}-${i}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(it)}
                  className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left', i === active && 'bg-elevated')}
                >
                  <span className={cn('shrink-0 rounded p-1', s.bg, s.text)}><Icon className="size-3.5" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">{it.label}</span>
                    {it.filePath && <span className="block truncate font-mono text-[10px] text-muted">{it.filePath}{it.line ? `:${it.line}` : ''}</span>}
                  </span>
                  <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted">{it.type}</span>
                </button>
              );
            })}
        </div>
      )}
    </div>
  );
}
