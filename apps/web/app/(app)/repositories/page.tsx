'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileArchive, FolderGit2, Lock, Plus, RefreshCw, Upload } from 'lucide-react';
import { Github } from '@/components/ui/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import { api, ApiError, errorMessage, qs } from '@/lib/api';
import { formatNumber, timeAgo } from '@/lib/utils';
import { useCurrentOrg, useMe, useRepositories } from '@/hooks/queries';
import { Page } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Field, Input, SearchInput, Select } from '@/components/ui/form';
import { Badge, Card, Dialog, DialogContent, EmptyState, ErrorState, Pagination, Progress, Skeleton } from '@/components/ui/primitives';
import { HealthRing, PageHeader, StatusDot } from '@/components/ui/domain';

interface GhRepo { id: number; fullName: string; private: boolean; description: string | null; defaultBranch: string; language: string | null; updatedAt: string }

function ImportGitHubDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const me = useMe();
  const { org } = useCurrentOrg();
  const router = useRouter();
  const qc = useQueryClient();
  const [q, setQ] = React.useState('');
  const [debounced, setDebounced] = React.useState('');
  const [picked, setPicked] = React.useState<GhRepo | null>(null);
  const [branch, setBranch] = React.useState('');
  React.useEffect(() => { const t = setTimeout(() => setDebounced(q), 350); return () => clearTimeout(t); }, [q]);
  const connected = me.data?.github.connected;
  const repos = useQuery({ queryKey: ['gh-repos', debounced], queryFn: () => api<GhRepo[]>(`/github/repositories${qs({ q: debounced })}`), enabled: open && Boolean(connected) });
  const branches = useQuery({
    queryKey: ['gh-branches', picked?.fullName],
    queryFn: () => api<{ name: string; sha: string }[]>(`/github/repositories/${picked!.fullName}/branches`),
    enabled: Boolean(picked),
  });
  React.useEffect(() => { if (picked) setBranch(picked.defaultBranch); }, [picked]);
  const importRepo = useMutation({
    mutationFn: () => api<{ repository: { _id: string } }>('/repositories/import', { method: 'POST', body: { organizationId: org?.id, fullName: picked!.fullName, branch } }),
    onSuccess: (r) => {
      toast.success(`Importing ${picked!.fullName} — indexing started`);
      qc.invalidateQueries({ queryKey: ['repositories'] });
      onOpenChange(false);
      router.push(`/repositories/${r.repository._id}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setPicked(null); }}>
      <DialogContent title="Import from GitHub" description="Only repositories your GitHub authorization can access are listed. Private repositories require that you granted access." wide>
        {!me.data?.features.githubOAuth ? (
          <EmptyState icon={Github} title="GitHub OAuth is not configured" description="Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET on the API server to enable GitHub import. You can upload a ZIP archive instead." />
        ) : !connected ? (
          <EmptyState icon={Github} title="Connect your GitHub account" description="CodeMind stores the token encrypted on the server; it is never sent to your browser."
            action={<Button asChild><a href="/api/v1/auth/github?mode=connect"><Github />Connect GitHub</a></Button>} />
        ) : picked ? (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-lg border bg-elevated/50 p-3">
              <Github className="size-5 text-muted" />
              <div className="min-w-0 flex-1"><p className="truncate font-medium">{picked.fullName}</p><p className="truncate text-xs text-muted">{picked.description ?? 'No description'}</p></div>
              {picked.private && <Badge><Lock className="size-3" />Private</Badge>}
            </div>
            <Field label="Branch to analyze">
              <Select className="w-full" value={branch} onChange={(e) => setBranch(e.target.value)} disabled={branches.isLoading}>
                {(branches.data ?? [{ name: picked.defaultBranch, sha: '' }]).map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
              </Select>
            </Field>
            <div className="flex justify-between gap-2">
              <Button variant="ghost" onClick={() => setPicked(null)}>Back</Button>
              <Button loading={importRepo.isPending} onClick={() => importRepo.mutate()}>Import & index</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <SearchInput value={q} onChange={setQ} placeholder="Search your repositories" />
            <div className="max-h-[420px] divide-y overflow-y-auto rounded-lg border">
              {!repos.data && !repos.isError ? [0, 1, 2, 3].map((i) => <div key={i} className="p-3"><Skeleton className="h-9" /></div>)
                : repos.isError ? <ErrorState error={repos.error} onRetry={() => repos.refetch()} />
                : repos.data!.length === 0 ? <EmptyState title="No repositories found" />
                : repos.data!.map((r) => (
                  <button key={r.id} onClick={() => setPicked(r)} className="flex w-full items-center gap-3 p-3 text-left hover:bg-elevated/50">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{r.fullName}</p>
                      <p className="truncate text-xs text-muted">{r.language ?? '—'} · updated {timeAgo(r.updatedAt)}</p>
                    </div>
                    {r.private && <Lock className="size-3.5 text-muted" />}
                  </button>
                ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function UploadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { org } = useCurrentOrg();
  const router = useRouter();
  const qc = useQueryClient();
  const [file, setFile] = React.useState<File | null>(null);
  const [name, setName] = React.useState('');
  const upload = useMutation({
    mutationFn: async () => {
      const fd = new FormData();
      fd.append('file', file!);
      if (org) fd.append('organizationId', org.id);
      if (name) fd.append('name', name);
      return api<{ repository: { _id: string } }>('/repositories/upload', { method: 'POST', body: fd });
    },
    onSuccess: (r) => {
      toast.success('Archive uploaded — indexing started');
      qc.invalidateQueries({ queryKey: ['repositories'] });
      onOpenChange(false);
      router.push(`/repositories/${r.repository._id}`);
    },
    onError: (e) => toast.error(e instanceof ApiError && e.status === 413 ? 'The archive is too large' : errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Upload a ZIP archive" description="Archives are validated and extracted safely. node_modules, build output, binaries, lockfiles and .env files are skipped.">
        <div className="space-y-4">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed bg-elevated/30 px-4 py-8 text-center hover:border-primary/50">
            <FileArchive className="mb-2 size-7 text-muted" />
            <span className="text-sm font-medium">{file ? file.name : 'Choose a .zip file'}</span>
            <span className="mt-1 text-xs text-muted">{file ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : 'Up to the server upload limit'}</span>
            <input type="file" accept=".zip,application/zip" className="sr-only" onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !name) setName(f.name.replace(/\.zip$/i, ''));
            }} />
          </label>
          <Field label="Project name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button disabled={!file} loading={upload.isPending} onClick={() => upload.mutate()}><Upload />Upload & index</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RepositoriesInner() {
  const params = useSearchParams();
  const [q, setQ] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [importOpen, setImportOpen] = React.useState(params.get('github') === 'connected');
  const [uploadOpen, setUploadOpen] = React.useState(false);
  const repos = useRepositories({ q: q || undefined, page, pageSize: 12 });
  React.useEffect(() => setPage(1), [q]);

  return (
    <Page>
      <PageHeader icon={FolderGit2} title="Repositories" description="Connected repositories and their indexing status."
        actions={<>
          <Button variant="secondary" onClick={() => setUploadOpen(true)}><Upload />Upload ZIP</Button>
          <Button onClick={() => setImportOpen(true)}><Github />Import from GitHub</Button>
        </>} />
      {params.get('welcome') && (
        <Card className="mb-4 border-primary/30 bg-primary/5 p-4 text-sm">Welcome! Connect a repository to start. Indexing runs in the background — you can watch each stage live.</Card>
      )}
      <div className="mb-4 max-w-sm"><SearchInput value={q} onChange={setQ} placeholder="Filter repositories" /></div>
      {repos.isError ? <ErrorState error={repos.error} onRetry={() => repos.refetch()} />
        : !repos.data ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}</div>
        : repos.data!.data.length === 0 ? (
          <Card><EmptyState icon={FolderGit2} title={q ? 'No matching repositories' : 'No repositories yet'} description="Import from GitHub or upload a ZIP archive to begin."
            action={!q && <Button onClick={() => setImportOpen(true)}><Plus />Connect repository</Button>} /></Card>
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {repos.data!.data.map((r) => {
                const active = r.latestIndex && ['queued', 'running'].includes(r.latestIndex.status);
                return (
                  <Link key={r._id} href={`/repositories/${r._id}`} className="surface group flex flex-col p-4 transition-colors hover:border-primary/40">
                    <div className="flex items-start gap-3">
                      <span className="rounded-lg border bg-elevated p-2">{r.provider === 'github' ? <Github className="size-4" /> : <FileArchive className="size-4" />}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold group-hover:text-primary">{r.fullName}</p>
                        <p className="mt-0.5 line-clamp-1 text-xs text-muted">{r.description ?? (r.provider === 'upload' ? 'Uploaded archive' : 'No description')}</p>
                      </div>
                      <HealthRing score={r.healthScore} size={40} />
                    </div>
                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <Badge tone={r.status === 'ready' ? 'success' : r.status === 'failed' ? 'danger' : 'accent'}><StatusDot status={r.status} />{r.status}</Badge>
                      {r.private && <Badge><Lock className="size-3" />private</Badge>}
                      {r.language && <Badge>{r.language}</Badge>}
                      <span className="ml-auto">{formatNumber(r.stats?.files)} files · {formatNumber(r.stats?.functions)} fns</span>
                    </div>
                    {active ? (
                      <div className="mt-3"><Progress value={r.latestIndex!.progress} /><p className="mt-1.5 text-[11px] text-muted"><RefreshCw className="mr-1 inline size-3 animate-spin" />{r.latestIndex!.stage} · {r.latestIndex!.progress}%</p></div>
                    ) : r.latestIndex?.status === 'failed' ? (
                      <p className="mt-3 truncate text-[11px] text-danger">Last indexing failed: {r.latestIndex.error?.message}</p>
                    ) : (
                      <p className="mt-3 text-[11px] text-muted">Indexed {timeAgo(r.lastIndexedAt)}{r.lastIndexedCommit ? ` · ${r.lastIndexedCommit.slice(0, 7)}` : ''}</p>
                    )}
                  </Link>
                );
              })}
            </div>
            <Pagination page={page} totalPages={repos.data!.meta.totalPages} total={repos.data!.meta.total} onPage={setPage} />
          </>
        )}
      <ImportGitHubDialog open={importOpen} onOpenChange={setImportOpen} />
      <UploadDialog open={uploadOpen} onOpenChange={setUploadOpen} />
    </Page>
  );
}

export default function RepositoriesPage() {
  return <React.Suspense><RepositoriesInner /></React.Suspense>;
}
