'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import { BookOpen, Boxes, Database, Download, FileText, GraduationCap, History, Info, KeyRound, Network, Rocket, Sparkles, Webhook } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Page, RequireIndexedRepo } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { CodeBlock, CopyButton, Markdown } from '@/components/ui/code';
import { PageHeader } from '@/components/ui/domain';
import { Badge, Card, CardHeader, EmptyState, ErrorState, Pagination, Skeleton, Spinner, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { canWrite, useSelection } from '@/hooks/queries';
import { ApiError, api, apiPage, download, errorMessage, qs } from '@/lib/api';
import { cn, timeAgo } from '@/lib/utils';

type DocType = 'readme' | 'architecture' | 'api' | 'database' | 'modules' | 'onboarding' | 'environment' | 'deployment';
const DOC_TYPES: { id: DocType; label: string; icon: LucideIcon; description: string }[] = [
  { id: 'readme', label: 'README', icon: FileText, description: 'Project overview, stack, setup and scripts.' },
  { id: 'architecture', label: 'Architecture', icon: Network, description: 'Layers, modules and how they connect.' },
  { id: 'api', label: 'API reference', icon: Webhook, description: 'Endpoints with methods, handlers and locations.' },
  { id: 'database', label: 'Database', icon: Database, description: 'Models, fields and relationships.' },
  { id: 'modules', label: 'Modules', icon: Boxes, description: 'Per-module purpose and key exports.' },
  { id: 'onboarding', label: 'Onboarding', icon: GraduationCap, description: 'Guide for new contributors.' },
  { id: 'environment', label: 'Environment', icon: KeyRound, description: 'Required variables — names only, never values.' },
  { id: 'deployment', label: 'Deployment', icon: Rocket, description: 'Build, containers and runtime requirements.' },
];

type DocResult = { id: string; title: string; markdown: string; llmUsed: boolean; docType?: string; createdAt?: string };
type DocListItem = { _id: string; title: string; input: { docType: DocType }; branch: string; createdAt: string };
type DocDetail = { _id: string; title: string; input: { docType: DocType }; branch: string; createdAt: string; result: { title: string; markdown: string; llmUsed: boolean } };

export default function DocumentationPage() {
  return (
    <Page wide>
      <PageHeader icon={BookOpen} title="Documentation"
        description="Generate Markdown documentation from the indexed code. Reference sections (endpoints, models, env variables) are extracted deterministically; narrative sections use the configured LLM." />
      <RequireIndexedRepo><DocGenerator /></RequireIndexedRepo>
    </Page>
  );
}

function DocGenerator() {
  const { repositoryId, branch, role } = useSelection();
  const writable = canWrite(role);
  const qc = useQueryClient();
  const [docType, setDocType] = React.useState<DocType>('readme');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  React.useEffect(() => setSelectedId(null), [repositoryId]);

  const generate = useMutation({
    mutationFn: () => api<DocResult>('/documentation/generate', { method: 'POST', body: { repositoryId, branch, docType } }),
    onSuccess: (d) => {
      qc.setQueryData<DocDetail>(['documentation', d.id], { _id: d.id, title: d.title, input: { docType }, branch, createdAt: new Date().toISOString(), result: { title: d.title, markdown: d.markdown, llmUsed: d.llmUsed } });
      qc.invalidateQueries({ queryKey: ['documentation-list', repositoryId] });
      setSelectedId(d.id);
      toast.success(`${d.title} generated`);
    },
    onError: (e) => toast.error(e instanceof ApiError && e.code === 'LLM_NOT_CONFIGURED' ? 'An LLM provider must be configured on the server for this document.' : errorMessage(e)),
  });

  const doc = useQuery({ queryKey: ['documentation', selectedId], queryFn: () => api<DocDetail>(`/documentation/${selectedId}`), enabled: Boolean(selectedId) });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Document type" description={`Generated from branch ${branch}`}
          action={writable ? <Button size="sm" loading={generate.isPending} onClick={() => generate.mutate()}><Sparkles />Generate</Button> : <Badge>Read-only</Badge>} />
        <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
          {DOC_TYPES.map((t) => {
            const on = t.id === docType;
            return (
              <button key={t.id} type="button" aria-pressed={on} onClick={() => setDocType(t.id)}
                className={cn('flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors', on ? 'border-primary/50 bg-primary/5' : 'hover:bg-elevated/60')}>
                <span className={cn('rounded-md border p-1.5', on ? 'border-primary/30 bg-primary/10 text-primary' : 'bg-elevated text-muted')}><t.icon className="size-4" /></span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{t.label}</span>
                  <span className="block text-xs text-muted">{t.description}</span>
                </span>
              </button>
            );
          })}
        </div>
        {!writable && <p className="border-t px-4 py-2 text-xs text-muted">Generating documentation requires the developer role or higher. You can still open previous documents.</p>}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          {generate.isPending ? (
            <Card className="p-6"><Spinner label="Extracting reference sections and writing documentation…" /><div className="mt-4 space-y-2"><Skeleton className="h-7 w-1/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-64 w-full" /></div></Card>
          ) : !selectedId ? (
            <Card><EmptyState icon={BookOpen} title="No document open" description="Choose a document type and generate it, or reopen a previous document from the history." /></Card>
          ) : doc.isLoading ? (
            <Card className="space-y-2 p-6"><Skeleton className="h-7 w-1/3" /><Skeleton className="h-80 w-full" /></Card>
          ) : doc.isError ? (
            <Card><ErrorState error={doc.error} onRetry={() => doc.refetch()} /></Card>
          ) : doc.data ? <DocViewer doc={doc.data} /> : null}
        </div>
        <DocHistory repositoryId={repositoryId!} selectedId={selectedId} onSelect={setSelectedId} />
      </div>
    </div>
  );
}

function DocViewer({ doc }: { doc: DocDetail }) {
  const md = doc.result?.markdown ?? '';
  const onExport = async () => {
    try { await download(`/documentation/${doc._id}/export`, `${doc.input.docType.toUpperCase()}.md`); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  return (
    <Card className="overflow-hidden">
      <Tabs defaultValue="preview">
        <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{doc.result?.title ?? doc.title}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <Badge tone="success">Reference sections extracted from code</Badge>
              {doc.result?.llmUsed && <Badge tone="purple">AI narrative</Badge>}
              <span>{doc.branch} · {timeAgo(doc.createdAt)}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <TabsList><TabsTrigger value="preview">Preview</TabsTrigger><TabsTrigger value="raw">Raw Markdown</TabsTrigger></TabsList>
            <CopyButton text={md} className="border" />
            <Button variant="secondary" size="sm" onClick={onExport}><Download />Export</Button>
          </div>
        </div>
        {doc.result && !doc.result.llmUsed && (
          <p className="flex gap-2 border-b bg-primary/5 px-4 py-2 text-xs text-muted">
            <Info className="mt-px size-3.5 shrink-0 text-primary" />No LLM was used: this document contains only sections extracted directly from code. Narrative sections (overviews, explanations) require an LLM provider to be configured.
          </p>
        )}
        <TabsContent value="preview" className="px-5 py-4">
          {md ? <Markdown>{md}</Markdown> : <p className="text-sm text-muted">This document is empty.</p>}
        </TabsContent>
        <TabsContent value="raw" className="p-3">
          <CodeBlock code={md} language="markdown" title={`${doc.input.docType.toUpperCase()}.md`} maxHeight={640} />
        </TabsContent>
      </Tabs>
    </Card>
  );
}

function DocHistory({ repositoryId, selectedId, onSelect }: { repositoryId: string; selectedId: string | null; onSelect: (id: string) => void }) {
  const [page, setPage] = React.useState(1);
  const list = useQuery({
    queryKey: ['documentation-list', repositoryId, page],
    queryFn: () => apiPage<DocListItem>(`/documentation${qs({ repositoryId, page, pageSize: 10 })}`),
  });
  return (
    <Card className="h-fit">
      <CardHeader title={<span className="flex items-center gap-1.5"><History className="size-3.5 text-muted" />History</span>} />
      {list.isLoading ? <div className="space-y-2 p-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} />
        : !list.data?.data.length ? <p className="px-4 py-5 text-center text-xs text-muted">No documents generated yet.</p>
        : (
          <>
            <ul className="divide-y">
              {list.data.data.map((d) => {
                const Icon = DOC_TYPES.find((t) => t.id === d.input?.docType)?.icon ?? FileText;
                return (
                  <li key={d._id}>
                    <button type="button" onClick={() => onSelect(d._id)} className={cn('flex w-full items-start gap-2.5 px-4 py-2.5 text-left hover:bg-elevated/60', selectedId === d._id && 'bg-primary/5')}>
                      <Icon className="mt-0.5 size-3.5 shrink-0 text-muted" />
                      <span className="min-w-0">
                        <span className="block truncate text-sm">{d.title}</span>
                        <span className="block text-[11px] text-muted">{d.branch} · {timeAgo(d.createdAt)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <Pagination page={list.data.meta.page} totalPages={list.data.meta.totalPages} onPage={setPage} />
          </>
        )}
    </Card>
  );
}
