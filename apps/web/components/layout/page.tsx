'use client';
import { FolderGit2, Loader2 } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { useSelection } from '@/hooks/queries';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeleton } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

export function Page({ children, className, wide }: { children: React.ReactNode; className?: string; wide?: boolean }) {
  return <div className={cn('mx-auto w-full px-4 py-6 sm:px-6 lg:px-8', wide ? 'max-w-[1600px]' : 'max-w-7xl', className)}>{children}</div>;
}

/** Guards analysis pages: requires a connected, indexed repository/branch. */
export function RequireIndexedRepo({ children }: { children: React.ReactNode }) {
  const s = useSelection();
  if (s.isLoading) return <div className="space-y-3"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-64 w-full" /></div>;
  if (!s.hasRepos) {
    return (
      <EmptyState icon={FolderGit2} title="Connect a repository to get started"
        description="Import a GitHub repository or upload a ZIP archive. CodeMind indexes the code so every answer can cite real files and lines."
        action={<Button asChild><Link href="/repositories">Connect repository</Link></Button>} />
    );
  }
  if (!s.isIndexed) {
    const indexing = s.repository?.status === 'indexing' || s.repository?.latestIndex?.status === 'running' || s.repository?.latestIndex?.status === 'queued';
    return (
      <EmptyState icon={indexing ? Loader2 : FolderGit2} title={indexing ? 'Indexing in progress' : `Branch "${s.branch}" is not indexed yet`}
        description={indexing ? 'Analysis becomes available once indexing completes. Results are never shown for partially indexed code.' : 'Run indexing for this branch from the repository page.'}
        action={<Button variant="secondary" asChild><Link href={`/repositories/${s.repositoryId}`}>Open repository</Link></Button>} />
    );
  }
  return <>{children}</>;
}
