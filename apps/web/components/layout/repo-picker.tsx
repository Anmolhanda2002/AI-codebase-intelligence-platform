'use client';
import { FolderGit2, GitBranch } from 'lucide-react';
import { useSelection } from '@/hooks/queries';
import { Select } from '@/components/ui/form';
import { Skeleton } from '@/components/ui/primitives';

/** Repository + branch selector shown in the top bar of analysis pages. */
export function RepoPicker() {
  const s = useSelection();
  if (s.isLoading) return <Skeleton className="h-9 w-64" />;
  if (!s.hasRepos) return <span className="text-sm text-muted">No repositories connected</span>;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="relative min-w-0">
        <FolderGit2 className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
        <Select aria-label="Repository" className="max-w-[260px] pl-8" value={s.repositoryId ?? ''} onChange={(e) => {
          const r = s.all.find((x) => x._id === e.target.value);
          s.setRepository(e.target.value, r?.defaultBranch ?? null);
        }}>
          {s.all.map((r) => <option key={r._id} value={r._id}>{r.fullName}{r.status !== 'ready' ? ` (${r.status})` : ''}</option>)}
        </Select>
      </div>
      <div className="relative hidden sm:block">
        <GitBranch className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
        <Select aria-label="Branch" className="max-w-[180px] pl-8" value={s.branch} onChange={(e) => s.setBranch(e.target.value)} disabled={!s.branches.length}>
          {s.branches.length ? s.branches.map((b) => <option key={b._id} value={b.name}>{b.name}</option>) : <option value={s.branch}>{s.branch} (not indexed)</option>}
        </Select>
      </div>
    </div>
  );
}
