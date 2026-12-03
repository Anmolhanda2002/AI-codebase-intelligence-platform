'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, Download, ExternalLink, GitPullRequest, Hammer, RotateCcw, ShieldCheck, Wand2, X, AlertTriangle, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { toast } from 'sonner';
import { api, download, errorMessage } from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import type { CodePatch } from '@/lib/types';
import { useRepository } from '@/hooks/queries';
import { Page } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/form';
import { Badge, Card, CardHeader, ConfirmDialog, ErrorState, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { CodeBlock, DiffView, Markdown } from '@/components/ui/code';
import { PageHeader } from '@/components/ui/domain';

const STATUS_TONE: Record<string, 'neutral' | 'primary' | 'success' | 'danger' | 'warning'> = {
  proposed: 'primary', approved: 'warning', applied: 'success', rejected: 'neutral', rolled_back: 'neutral', failed: 'danger',
};
const STEPS = ['proposed', 'approved', 'applied'] as const;

export default function PatchPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const patch = useQuery({ queryKey: ['patch', id], queryFn: () => api<CodePatch>(`/patches/${id}`) });
  const repo = useRepository(patch.data?.repositoryId);
  const [confirm, setConfirm] = React.useState<null | 'reject' | 'pr' | 'rollback'>(null);
  const [prTitle, setPrTitle] = React.useState('');
  const [prBody, setPrBody] = React.useState('');

  const act = useMutation({
    mutationFn: (action: 'approve' | 'reject' | 'apply' | 'rollback') => api<CodePatch>(`/patches/${id}/${action}`, { method: 'POST', body: {} }),
    onSuccess: (p, action) => {
      qc.setQueryData(['patch', id], p);
      setConfirm(null);
      toast.success({ approve: 'Patch approved', reject: 'Patch rejected', apply: p.status === 'applied' ? 'Applied to the isolated workspace' : 'Static checks failed', rollback: 'Patch rolled back' }[action]);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const pr = useMutation({
    mutationFn: () => api<{ url: string; number: number }>(`/patches/${id}/pull-request`, { method: 'POST', body: { confirm: true, title: prTitle || undefined, body: prBody || undefined } }),
    onSuccess: (r) => { toast.success(`Draft pull request #${r.number} opened`); setConfirm(null); qc.invalidateQueries({ queryKey: ['patch', id] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (patch.isError) return <Page><ErrorState error={patch.error} onRetry={() => patch.refetch()} /></Page>;
  if (!patch.data) return <Page><Skeleton className="mb-4 h-12 w-1/2" /><Skeleton className="h-96" /></Page>;
  const p = patch.data;
  const role = repo.data?.role;
  const canWrite = role && ['developer', 'admin', 'owner'].includes(role);
  const isAdmin = role && ['admin', 'owner'].includes(role);
  const staticOk = p.staticChecks.every((c) => c.ok);
  const stepIndex = STEPS.indexOf(p.status as (typeof STEPS)[number]);

  return (
    <Page>
      <div className="mb-3 flex items-center gap-1 text-xs text-muted">
        <Link href={p.type === 'test' ? '/tests' : '/security'} className="hover:text-fg">{p.type === 'test' ? 'Tests' : 'Findings'}</Link><ChevronRight className="size-3" />Patch
      </div>
      <PageHeader icon={Wand2} title={p.summary ?? 'Proposed patch'} description={`${p.type === 'test' ? 'Generated tests' : 'AI-proposed fix'} · branch ${p.branch} · ${timeAgo(p.createdAt)}. Changes are only ever applied to an isolated workspace — never to your repository.`}
        actions={<Button variant="secondary" size="sm" onClick={() => download(`/patches/${id}/export`, `patch-${id}.patch`)}><Download />Export .patch</Button>} />

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Badge tone={STATUS_TONE[p.status] ?? 'neutral'} className="uppercase">{p.status.replace('_', ' ')}</Badge>
          {p.risk && <Badge tone={p.risk === 'high' ? 'danger' : p.risk === 'medium' ? 'warning' : 'success'}>risk: {p.risk}</Badge>}
          <Badge tone={staticOk ? 'success' : 'danger'}>{staticOk ? <CheckCircle2 className="size-3" /> : <AlertTriangle className="size-3" />}syntax check {staticOk ? 'passed' : 'failed'}</Badge>
          {p.pullRequest?.url && <a href={p.pullRequest.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><GitPullRequest className="size-3.5" />PR #{p.pullRequest.number}<ExternalLink className="size-3" /></a>}
          <ol className="ml-auto hidden items-center gap-2 text-xs text-muted md:flex">
            {STEPS.map((s, i) => (
              <li key={s} className="flex items-center gap-2">
                <span className={`flex size-5 items-center justify-center rounded-full border text-[10px] ${i <= stepIndex ? 'border-primary bg-primary text-white' : ''}`}>{i < stepIndex || (i === stepIndex && s === 'applied') ? <Check className="size-3" /> : i + 1}</span>
                <span className={i <= stepIndex ? 'text-fg' : ''}>{s}</span>{i < STEPS.length - 1 && <span className="h-px w-6 bg-border" />}
              </li>
            ))}
          </ol>
        </div>
        {canWrite && (
          <div className="mt-4 flex flex-wrap gap-2 border-t pt-4">
            {p.status === 'proposed' && <>
              <Button size="sm" disabled={!staticOk} loading={act.isPending && act.variables === 'approve'} onClick={() => act.mutate('approve')}><Check />Approve</Button>
              <Button size="sm" variant="secondary" onClick={() => setConfirm('reject')}><X />Reject</Button>
            </>}
            {p.status === 'approved' && <>
              <Button size="sm" loading={act.isPending && act.variables === 'apply'} onClick={() => act.mutate('apply')}><Hammer />Apply to isolated workspace</Button>
              <Button size="sm" variant="secondary" onClick={() => setConfirm('reject')}><X />Reject</Button>
            </>}
            {['applied', 'failed'].includes(p.status) && <Button size="sm" variant="secondary" onClick={() => setConfirm('rollback')}><RotateCcw />Roll back</Button>}
            {['approved', 'applied'].includes(p.status) && !p.pullRequest?.url && isAdmin && repo.data?.repository.provider === 'github' && (
              <Button size="sm" variant="secondary" onClick={() => setConfirm('pr')}><GitPullRequest />Create draft pull request…</Button>
            )}
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Tabs defaultValue="diff" className="min-w-0">
          <TabsList className="mb-3">
            <TabsTrigger value="diff">Unified diff</TabsTrigger>
            <TabsTrigger value="split">Before / after</TabsTrigger>
            {p.testCode && <TabsTrigger value="test">Regression test</TabsTrigger>}
          </TabsList>
          <TabsContent value="diff"><DiffView diff={p.diff} className="max-h-[640px]" /></TabsContent>
          <TabsContent value="split" className="space-y-4">
            {p.files.map((f) => (
              <div key={f.path} className="grid gap-3 xl:grid-cols-2">
                <CodeBlock code={f.before || '(new file)'} startLine={1} title={`before · ${f.path}`} maxHeight={520} />
                <CodeBlock code={f.after} startLine={1} title={`after · ${f.path}`} maxHeight={520} />
              </div>
            ))}
          </TabsContent>
          {p.testCode && <TabsContent value="test"><CodeBlock code={p.testCode} title={p.testFilePath || 'suggested test'} /></TabsContent>}
        </Tabs>
        <div className="space-y-4">
          {p.explanation && <Card><CardHeader title="Why this change" /><div className="p-4"><Markdown>{p.explanation}</Markdown></div></Card>}
          <Card>
            <CardHeader title="Checks" />
            <div className="space-y-2 p-4 text-sm">
              {p.staticChecks.map((c) => (
                <div key={c.filePath} className="flex items-start gap-2">
                  {c.ok ? <ShieldCheck className="mt-0.5 size-4 text-success" /> : <AlertTriangle className="mt-0.5 size-4 text-danger" />}
                  <div className="min-w-0"><p className="truncate font-mono text-xs">{c.filePath}</p><p className="text-xs text-muted">{c.ok ? 'Parses without syntax errors' : `Syntax errors on lines ${c.syntaxErrorLines.join(', ')}`}</p></div>
                </div>
              ))}
              <div className="rounded-md border bg-elevated/40 p-2 text-xs text-muted">
                Tests: {p.testRun?.status === 'not_run' ? p.testRun.reason : p.testRun ? `${p.testRun.status}` : 'not run yet (apply the patch first)'}
              </div>
            </div>
          </Card>
          <Card>
            <CardHeader title="History" />
            <ol className="space-y-2 p-4 text-xs">
              {p.history.map((h, i) => <li key={i} className="flex justify-between gap-2"><span className="capitalize">{h.action.replace(/_/g, ' ')}</span><span className="text-muted">{timeAgo(h.at)}</span></li>)}
            </ol>
          </Card>
        </div>
      </div>

      <ConfirmDialog open={confirm === 'reject'} onOpenChange={(o) => !o && setConfirm(null)} title="Reject this patch?" description="The patch will be kept for reference but cannot be applied." confirmLabel="Reject" loading={act.isPending} onConfirm={() => act.mutate('reject')} />
      <ConfirmDialog open={confirm === 'rollback'} onOpenChange={(o) => !o && setConfirm(null)} title="Roll back this patch?" description="The isolated workspace is restored to the original file contents." confirmLabel="Roll back" tone="primary" loading={act.isPending} onConfirm={() => act.mutate('rollback')} />
      <ConfirmDialog open={confirm === 'pr'} onOpenChange={(o) => !o && setConfirm(null)} tone="primary" confirmLabel="Open draft pull request" loading={pr.isPending} onConfirm={() => pr.mutate()}
        title="Create a pull request on GitHub?" description="This pushes a new branch with these changes to the GitHub repository and opens a DRAFT pull request using your GitHub authorization. Nothing is merged.">
        <div className="space-y-3">
          <Field label="Title (optional)"><Input value={prTitle} onChange={(e) => setPrTitle(e.target.value)} placeholder={`CodeMind AI: ${p.summary ?? 'proposed fix'}`} /></Field>
          <Field label="Description (optional)"><Textarea value={prBody} onChange={(e) => setPrBody(e.target.value)} /></Field>
        </div>
      </ConfirmDialog>
    </Page>
  );
}
