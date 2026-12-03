'use client';
import Editor from '@monaco-editor/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, FileCode2, FlaskConical, Info, Play, Save, ShieldCheck, Wand2 } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/code';
import { Badge, Card, CardHeader, ConfirmDialog, EmptyState, Tabs, TabsContent, TabsList, TabsTrigger, Tooltip } from '@/components/ui/primitives';
import { ApiError, api, download, errorMessage } from '@/lib/api';
import { useAppStore } from '@/lib/store';
import type { TestGenerationItem } from '@/lib/types';
import { cn, timeAgo } from '@/lib/utils';

const EXT_LANG: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', py: 'python', go: 'go', java: 'java', rb: 'ruby' };
const languageFor = (p?: string) => EXT_LANG[(p ?? '').split('.').pop()?.toLowerCase() ?? ''] ?? 'plaintext';

const STATUS_TONE = { draft: 'neutral', approved: 'success', applied: 'accent' } as const;
const RUN_TONE: Record<string, 'success' | 'danger' | 'warning'> = { passed: 'success', failed: 'danger', error: 'danger', timeout: 'warning' };

export function TestResult({ item, writable }: { item: TestGenerationItem; writable: boolean }) {
  const qc = useQueryClient();
  const theme = useAppStore((s) => s.theme);
  const [code, setCode] = React.useState(item.code);
  const [applyOpen, setApplyOpen] = React.useState(false);
  const [patchId, setPatchId] = React.useState<string | null>(null);
  const [sandboxNotice, setSandboxNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    setCode(item.code);
    setPatchId(null);
    setSandboxNotice(null);
  }, [item._id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = code !== item.code;
  const locked = item.status === 'applied';
  const update = (t: TestGenerationItem) => {
    qc.setQueryData(['test-generation', t._id], t);
    qc.invalidateQueries({ queryKey: ['test-generations'] });
  };

  const save = useMutation({
    mutationFn: () => api<TestGenerationItem>(`/tests/${item._id}`, { method: 'PATCH', body: { code } }),
    onSuccess: (t) => { update(t); toast.success('Test code saved'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const approve = useMutation({
    mutationFn: () => api<TestGenerationItem>(`/tests/${item._id}/approve`, { method: 'POST' }),
    onSuccess: (t) => { update(t); toast.success('Tests approved'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const apply = useMutation({
    mutationFn: () => api<{ patchId: string; testFilePath: string }>(`/tests/${item._id}/apply`, { method: 'POST' }),
    onSuccess: (r) => {
      setPatchId(r.patchId);
      setApplyOpen(false);
      qc.invalidateQueries({ queryKey: ['test-generation', item._id] });
      qc.invalidateQueries({ queryKey: ['test-generations'] });
      qc.invalidateQueries({ queryKey: ['patches'] });
      toast.success(`Written to an isolated patch workspace: ${r.testFilePath}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const run = useMutation({
    mutationFn: () => api<{ status: string; output: string; durationMs: number }>(`/tests/${item._id}/run`, { method: 'POST' }),
    onMutate: () => setSandboxNotice(null),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['test-generation', item._id] });
      if (r.status === 'passed') toast.success('Tests passed in the sandbox');
      else toast.error(`Sandbox run ${r.status}`);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 424 && e.code === 'SANDBOX_UNAVAILABLE') {
        setSandboxNotice('Sandboxed execution is not configured — tests were not run.');
      } else toast.error(errorMessage(e));
    },
  });

  const onDownload = async () => {
    try { await download(`/tests/${item._id}/download`, item.testFilePath.split('/').pop() ?? 'generated.test.ts'); }
    catch (e) { toast.error(errorMessage(e)); }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="purple"><FlaskConical className="size-3" />{item.framework}</Badge>
              <Badge tone={STATUS_TONE[item.status]} className="capitalize">{item.status}</Badge>
              <span className="text-xs text-muted">{timeAgo(item.createdAt)}</span>
            </div>
            <p className="truncate font-mono text-xs text-muted">
              {item.filePath}{item.symbol ? <span className="text-fg"> › {item.symbol}</span> : null}
            </p>
            <p className="flex items-center gap-1.5 truncate font-mono text-xs"><FileCode2 className="size-3.5 shrink-0 text-primary" />{item.testFilePath}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={onDownload}><Download />Download</Button>
            {writable && (
              <>
                <Button variant="secondary" size="sm" disabled={!dirty || locked} loading={save.isPending} onClick={() => save.mutate()}><Save />Save</Button>
                <Tooltip content={dirty ? 'Save your edits before approving' : item.status !== 'draft' ? `Already ${item.status}` : 'Mark these tests as reviewed'}>
                  <span><Button variant="secondary" size="sm" disabled={dirty || item.status !== 'draft'} loading={approve.isPending} onClick={() => approve.mutate()}><CheckCircle2 />Approve</Button></span>
                </Tooltip>
                <Tooltip content={item.status === 'approved' ? 'Write the test file into an isolated patch workspace' : item.status === 'applied' ? 'Already applied' : 'Approve the tests first'}>
                  <span><Button size="sm" disabled={item.status !== 'approved' || dirty} onClick={() => setApplyOpen(true)}><Wand2 />Apply to patch workspace</Button></span>
                </Tooltip>
                <Tooltip content={item.status === 'applied' ? 'Run the test file in an isolated sandbox container' : 'Apply the tests to a patch workspace first'}>
                  <span><Button variant="secondary" size="sm" disabled={item.status !== 'applied'} loading={run.isPending} onClick={() => run.mutate()}><Play />Run in sandbox</Button></span>
                </Tooltip>
              </>
            )}
          </div>
        </div>
        {(patchId || locked) && (
          <div className="flex flex-wrap items-center gap-2 border-t bg-success/5 px-4 py-2 text-xs">
            <ShieldCheck className="size-3.5 text-success" />
            <span className="text-muted">Applied to an isolated patch workspace — the original repository was not modified.</span>
            <Link className="font-medium text-primary hover:underline" href={patchId ? `/patches/${patchId}` : '/patches'}>{patchId ? 'Open patch' : 'View patches'}</Link>
          </div>
        )}
        {sandboxNotice && (
          <div role="status" className="flex items-start gap-2 border-t bg-primary/5 px-4 py-2 text-xs text-muted">
            <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <span><span className="font-medium text-fg">{sandboxNotice}</span> An administrator can enable Docker-based sandboxing (SANDBOX_DRIVER=docker). No pass/fail result was recorded.</span>
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Test code" description={locked ? 'Applied tests are read-only — generate a new version to make changes.' : writable ? 'Review and edit before approving.' : 'Read-only: your role cannot edit tests.'}
          action={dirty ? <Badge tone="warning">Unsaved changes</Badge> : undefined} />
        <div className="h-[420px]">
          <Editor
            height="100%"
            language={languageFor(item.testFilePath)}
            theme={theme === 'dark' ? 'vs-dark' : 'light'}
            value={code}
            onChange={(v) => setCode(v ?? '')}
            options={{ readOnly: !writable || locked, minimap: { enabled: false }, fontSize: 12.5, scrollBeyondLastLine: false, automaticLayout: true, padding: { top: 8 } }}
            loading={<div className="p-4 text-sm text-muted">Loading editor…</div>}
          />
        </div>
      </Card>

      <Card>
        <Tabs defaultValue="cases">
          <div className="border-b px-4 py-2.5">
            <TabsList>
              <TabsTrigger value="cases">Test cases ({item.tests.length})</TabsTrigger>
              <TabsTrigger value="gaps">Coverage gaps ({item.coverageGaps.length})</TabsTrigger>
              <TabsTrigger value="runs">Runs ({item.runs.length})</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="cases" className="divide-y">
            {item.tests.length === 0 ? <EmptyState title="No test cases described" className="py-8" /> : item.tests.map((t, i) => (
              <div key={i} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{t.title}</p>
                  {t.type && <Badge tone="primary">{t.type}</Badge>}
                  {t.sourceFunction && <Badge className="font-mono">{t.sourceFunction}</Badge>}
                </div>
                {t.description && <p className="text-sm text-muted">{t.description}</p>}
                {t.expectedBehavior && <p className="text-xs"><span className="text-muted">Expected: </span>{t.expectedBehavior}</p>}
                {(t.edgeCases.length > 0 || t.mocks.length > 0) && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {t.edgeCases.length > 0 && <ListBlock label="Edge cases" items={t.edgeCases} />}
                    {t.mocks.length > 0 && <ListBlock label="Mocks" items={t.mocks} mono />}
                  </div>
                )}
              </div>
            ))}
          </TabsContent>
          <TabsContent value="gaps" className="px-4 py-3">
            {item.coverageGaps.length === 0 ? <p className="text-sm text-muted">The generator reported no remaining gaps for this target.</p> : (
              <ul className="space-y-1.5 text-sm">{item.coverageGaps.map((g, i) => <li key={i} className="flex gap-2"><span className="mt-2 size-1 shrink-0 rounded-full bg-warning" />{g}</li>)}</ul>
            )}
          </TabsContent>
          <TabsContent value="runs" className="space-y-3 px-4 py-3">
            {item.runs.length === 0 ? <p className="text-sm text-muted">No sandbox runs yet. Tests are only executed inside an isolated sandbox after being applied to a patch workspace.</p>
              : [...item.runs].reverse().map((r, i) => (
                <div key={i} className="space-y-2">
                  <div className="flex items-center gap-2 text-xs">
                    <Badge tone={RUN_TONE[r.status] ?? 'neutral'} className="capitalize">{r.status}</Badge>
                    <span className="text-muted">{(r.durationMs / 1000).toFixed(1)}s</span>
                  </div>
                  <CodeBlock code={r.output || '(no output)'} language="bash" title="output" maxHeight={260} />
                </div>
              ))}
          </TabsContent>
        </Tabs>
      </Card>

      <ConfirmDialog open={applyOpen} onOpenChange={setApplyOpen} tone="primary" confirmLabel="Apply to workspace" loading={apply.isPending} onConfirm={() => apply.mutate()}
        title="Apply tests to a patch workspace?"
        description={`CodeMind copies the indexed branch into a separate, isolated patch workspace and writes ${item.testFilePath} there. Your original repository is never modified; you can review the resulting test patch and optionally open a pull request from it.`} />
    </div>
  );
}

function ListBlock({ label, items, mono }: { label: string; items: string[]; mono?: boolean }) {
  return (
    <div className="rounded-md border bg-bg/40 px-3 py-2">
      <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
      <ul className={cn('space-y-0.5 text-xs', mono && 'font-mono')}>{items.map((x, i) => <li key={i}>• {x}</li>)}</ul>
    </div>
  );
}
