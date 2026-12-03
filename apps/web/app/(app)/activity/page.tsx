'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import { Activity, Bug, Building2, FlaskConical, FolderGit2, GitCompare, GitPullRequest, Plug, KeyRound, Radar, ScrollText, ShieldCheck, Trash2, User } from 'lucide-react';
import * as React from 'react';
import { Page } from '@/components/layout/page';
import { PageHeader } from '@/components/ui/domain';
import { Select } from '@/components/ui/form';
import { Badge, Card, EmptyState, ErrorState, Pagination, Skeleton, Tooltip } from '@/components/ui/primitives';
import { useCurrentOrg } from '@/hooks/queries';
import { apiPage, qs } from '@/lib/api';
import { cn, timeAgo } from '@/lib/utils';

interface AuditItem {
  _id: string; action: string; resourceType?: string; resourceId?: string; metadata?: Record<string, unknown>;
  userId?: { _id: string; name: string; email: string; avatarUrl?: string } | null; createdAt: string; ip?: string;
}

const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.register': 'Created an account',
  'auth.password_reset': 'Reset password',
  'user.password_changed': 'Changed password',
  'repository.imported': 'Imported repository',
  'repository.uploaded': 'Uploaded repository archive',
  'repository.deleted': 'Deleted repository',
  'repository.index_requested': 'Requested indexing',
  'repository.webhook_push': 'Received push webhook',
  'scan.started': 'Started scan',
  'finding.resolved': 'Resolved finding',
  'finding.ignored': 'Ignored finding',
  'finding.open': 'Reopened finding',
  'patch.proposed': 'Proposed patch',
  'patch.approved': 'Approved patch',
  'patch.rejected': 'Rejected patch',
  'patch.applied_to_workspace': 'Applied patch to workspace',
  'patch.rolled_back': 'Rolled back patch',
  'patch.pull_request_opened': 'Opened pull request',
  'tests.generated': 'Generated tests',
  'tests.approved': 'Approved tests',
  'tests.applied_to_workspace': 'Applied tests to workspace',
  'branches.compared': 'Compared branches',
  'github.connected': 'Connected GitHub',
  'github.disconnected': 'Disconnected GitHub',
  'organization.created': 'Created organization',
  'organization.member_added': 'Added member',
  'organization.member_removed': 'Removed member',
  'organization.member_role_changed': 'Changed member role',
  'conversation.deleted': 'Deleted conversation',
};

const humanize = (action: string) => {
  const [, rest = action] = action.split(/\.(.+)/);
  const s = rest.replace(/[._]/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const labelFor = (a: string) => ACTION_LABELS[a] ?? humanize(a);

const PREFIXES: { id: string; label: string; icon: LucideIcon; tone: string }[] = [
  { id: 'auth', label: 'Authentication', icon: KeyRound, tone: 'text-primary bg-primary/10' },
  { id: 'user', label: 'Account', icon: User, tone: 'text-primary bg-primary/10' },
  { id: 'repository', label: 'Repositories', icon: FolderGit2, tone: 'text-accent bg-accent/10' },
  { id: 'scan', label: 'Scans', icon: Radar, tone: 'text-warning bg-warning/10' },
  { id: 'finding', label: 'Findings', icon: Bug, tone: 'text-danger bg-danger/10' },
  { id: 'patch', label: 'Patches', icon: GitPullRequest, tone: 'text-success bg-success/10' },
  { id: 'tests', label: 'Tests', icon: FlaskConical, tone: 'text-secondary bg-secondary/10' },
  { id: 'branches', label: 'Branch comparisons', icon: GitCompare, tone: 'text-accent bg-accent/10' },
  { id: 'github', label: 'GitHub', icon: Plug, tone: 'text-fg bg-elevated' },
  { id: 'organization', label: 'Organization', icon: Building2, tone: 'text-secondary bg-secondary/10' },
];
const FILTERS = PREFIXES.filter((p) => ['auth', 'repository', 'scan', 'finding', 'patch', 'tests', 'github', 'organization', 'branches'].includes(p.id));

function metaSummary(item: AuditItem): string | null {
  const m = item.metadata ?? {};
  const parts: string[] = [];
  if (typeof m.fullName === 'string') parts.push(m.fullName);
  if (typeof m.filePath === 'string') parts.push(m.filePath);
  if (typeof m.base === 'string' && typeof m.head === 'string') parts.push(`${m.base} → ${m.head}`);
  if (typeof m.branch === 'string') parts.push(`branch ${m.branch}`);
  if (typeof m.kind === 'string') parts.push(m.kind);
  if (typeof m.role === 'string') parts.push(`role ${m.role}`);
  if (typeof m.reason === 'string' && m.reason) parts.push(`“${m.reason}”`);
  if (typeof m.sha === 'string') parts.push(m.sha.slice(0, 7));
  if (typeof m.url === 'string') parts.push(m.url);
  return parts.length ? parts.join(' · ') : null;
}

export default function ActivityPage() {
  const { org } = useCurrentOrg();
  const [page, setPage] = React.useState(1);
  const [action, setAction] = React.useState('');
  const [scope, setScope] = React.useState<'org' | 'all'>('org');
  const organizationId = scope === 'org' ? org?.id : undefined;

  const list = useQuery({
    queryKey: ['activity', organizationId ?? 'all', action, page],
    queryFn: () => apiPage<AuditItem>(`/activity${qs({ page, pageSize: 25, action, organizationId })}`),
    enabled: scope === 'all' || Boolean(org),
    placeholderData: keepPreviousData,
  });

  return (
    <Page>
      <PageHeader icon={Activity} title="Activity History" description="An audit trail of sign-ins, repository changes, scans, patches and organization events."
        actions={
          <>
            <Select aria-label="Scope" value={scope} onChange={(e) => { setScope(e.target.value as 'org' | 'all'); setPage(1); }}>
              <option value="org">{org ? org.name : 'This workspace'}</option>
              <option value="all">All workspaces</option>
            </Select>
            <Select aria-label="Filter by event type" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }}>
              <option value="">All events</option>
              {FILTERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </Select>
          </>
        } />
      <Card className={cn(list.isFetching && !list.isLoading && 'opacity-80 transition-opacity')}>
        {list.isLoading ? (
          <div className="divide-y">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="flex gap-3 px-4 py-3"><Skeleton className="size-8 rounded-md" /><div className="flex-1 space-y-1.5"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-1/2" /></div></div>)}</div>
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.data.length ? (
          <EmptyState icon={ScrollText} title={action ? 'No matching events' : 'No activity yet'} description={action ? 'Try a different event type or scope.' : 'Events appear here as you and your team work in CodeMind.'} />
        ) : (
          <>
            <ol className="divide-y">
              {list.data.data.map((item) => {
                const prefix = PREFIXES.find((p) => item.action.startsWith(`${p.id}.`));
                const Icon = item.action.endsWith('deleted') ? Trash2 : item.action.endsWith('approved') ? ShieldCheck : prefix?.icon ?? Activity;
                const meta = metaSummary(item);
                return (
                  <li key={item._id} className="flex gap-3 px-4 py-3">
                    <span className={cn('mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md', prefix?.tone ?? 'bg-elevated text-muted')}><Icon className="size-4" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <p className="text-sm font-medium">{labelFor(item.action)}</p>
                        {item.resourceType && <Badge className="font-mono">{item.resourceType}</Badge>}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {item.userId ? <span title={item.userId.email} className="text-fg/80">{item.userId.name}</span> : <span>System</span>}
                        {meta && <> · <span className="font-mono">{meta}</span></>}
                        {item.ip && <span className="hidden sm:inline"> · {item.ip}</span>}
                      </p>
                    </div>
                    <Tooltip content={new Date(item.createdAt).toLocaleString()}>
                      <time dateTime={item.createdAt} className="shrink-0 text-xs tabular-nums text-muted">{timeAgo(item.createdAt)}</time>
                    </Tooltip>
                  </li>
                );
              })}
            </ol>
            <div className="border-t"><Pagination page={list.data.meta.page} totalPages={list.data.meta.totalPages} total={list.data.meta.total} onPage={setPage} /></div>
          </>
        )}
      </Card>
    </Page>
  );
}
