'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Building2, Coins, Info, Link2, Plus, Unplug, UserPlus, Users } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { StatCard } from '@/components/ui/domain';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, Card, CardHeader, ConfirmDialog, Dialog, DialogContent, EmptyState, ErrorState, Progress, Skeleton, Table, TBody, THead, TR } from '@/components/ui/primitives';
import { useCurrentOrg, useMe } from '@/hooks/queries';
import { api, errorMessage } from '@/lib/api';
import { useAppStore } from '@/lib/store';
import type { OrgSummary } from '@/lib/types';
import { formatNumber, timeAgo } from '@/lib/utils';

type Role = OrgSummary['role'];
const ROLES: Role[] = ['viewer', 'developer', 'admin', 'owner'];
const rank = (r?: string) => ROLES.indexOf(r as Role);
const ROLE_HINT: Record<Role, string> = { viewer: 'Read-only access', developer: 'Run analyses, generate tests and patches', admin: 'Manage members and repositories', owner: 'Full control, including owners' };

interface Member { user: { _id: string; name: string; email: string; avatarUrl?: string }; role: Role; joinedAt: string }

// ---------------------------------------------------------------- Organization
export function OrganizationSection() {
  const { org, isLoading } = useCurrentOrg();
  const me = useMe();
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [removing, setRemoving] = React.useState<Member | null>(null);
  const isAdmin = rank(org?.role) >= rank('admin');
  const isOwner = org?.role === 'owner';
  const myId = me.data?.user._id;

  const members = useQuery({
    queryKey: ['org-members', org?.id],
    queryFn: () => api<Member[]>(`/organizations/${org!.id}/members`),
    enabled: Boolean(org),
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['org-members', org?.id] });

  const changeRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) => api(`/organizations/${org!.id}/members/${userId}`, { method: 'PATCH', body: { role } }),
    onSuccess: (_d, v) => { invalidate(); if (v.userId === myId) qc.invalidateQueries({ queryKey: ['me'] }); toast.success('Role updated'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (userId: string) => api(`/organizations/${org!.id}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: (_d, userId) => {
      setRemoving(null);
      invalidate();
      if (userId === myId) { qc.invalidateQueries({ queryKey: ['me'] }); toast.success(`You left ${org?.name}`); }
      else toast.success('Member removed');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (isLoading) return <Card className="space-y-3 p-4"><Skeleton className="h-6 w-1/3" /><Skeleton className="h-40 w-full" /></Card>;
  if (!org) return <Card><EmptyState icon={Building2} title="No organization" action={<Button size="sm" onClick={() => setCreateOpen(true)}><Plus />Create organization</Button>} /><CreateOrgDialog open={createOpen} onOpenChange={setCreateOpen} /></Card>;

  const canManage = (m: Member) => isAdmin && (isOwner || m.role !== 'owner');

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title={org.name} description={<span className="font-mono">{org.slug}</span>}
          action={<div className="flex items-center gap-2">{org.personal && <Badge>Personal</Badge>}<Badge tone="primary" className="capitalize">{org.role}</Badge><Button size="sm" variant="secondary" onClick={() => setCreateOpen(true)}><Plus />New organization</Button></div>} />
        {org.personal && (
          <p className="flex gap-2 px-4 py-3 text-xs text-muted"><Info className="mt-px size-3.5 shrink-0 text-primary" />This is your personal workspace — it cannot have additional members. Create an organization to collaborate with your team.</p>
        )}
      </Card>

      {!org.personal && isAdmin && <AddMemberForm orgId={org.id} isOwner={isOwner} onAdded={invalidate} />}

      <Card>
        <CardHeader title={<span className="flex items-center gap-1.5"><Users className="size-3.5 text-muted" />Members</span>} description={!isAdmin ? 'Only admins and owners can manage members.' : undefined}
          action={members.data ? <Badge>{members.data.length}</Badge> : undefined} />
        {members.isLoading ? <div className="space-y-2 p-4">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
          : members.isError ? <ErrorState error={members.error} onRetry={() => members.refetch()} />
          : !members.data?.length ? <EmptyState icon={Users} title="No members" />
          : (
            <Table>
              <THead><tr><th>Member</th><th>Role</th><th className="hidden sm:table-cell">Joined</th><th className="w-0" /></tr></THead>
              <TBody>
                {members.data.map((m) => {
                  const self = m.user._id === myId;
                  return (
                    <TR key={m.user._id}>
                      <td className="min-w-[180px]">
                        <p className="flex items-center gap-2 text-sm font-medium">{m.user.name}{self && <Badge>You</Badge>}</p>
                        <p className="text-xs text-muted">{m.user.email}</p>
                      </td>
                      <td>
                        {canManage(m) && !org.personal ? (
                          <Select aria-label={`Role for ${m.user.name}`} className="h-8 text-xs" value={m.role} disabled={changeRole.isPending}
                            onChange={(e) => changeRole.mutate({ userId: m.user._id, role: e.target.value as Role })}>
                            {ROLES.filter((r) => isOwner || r !== 'owner').map((r) => <option key={r} value={r}>{r}</option>)}
                          </Select>
                        ) : <Badge className="capitalize">{m.role}</Badge>}
                      </td>
                      <td className="hidden text-xs text-muted sm:table-cell">{timeAgo(m.joinedAt)}</td>
                      <td className="text-right">
                        {!org.personal && (self || canManage(m)) && (
                          <Button variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={() => setRemoving(m)}>{self ? 'Leave' : 'Remove'}</Button>
                        )}
                      </td>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
      </Card>

      <ConfirmDialog open={Boolean(removing)} onOpenChange={(o) => !o && setRemoving(null)} loading={remove.isPending}
        title={removing?.user._id === myId ? `Leave ${org.name}?` : `Remove ${removing?.user.name}?`}
        confirmLabel={removing?.user._id === myId ? 'Leave organization' : 'Remove member'}
        description={removing?.user._id === myId ? 'You will lose access to this organization’s repositories and analyses.' : `${removing?.user.email} will immediately lose access to ${org.name} and its repositories.`}
        onConfirm={() => removing && remove.mutate(removing.user._id)} />
      <CreateOrgDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}

const addSchema = z.object({ email: z.string().trim().email('Enter a valid email'), role: z.enum(['viewer', 'developer', 'admin', 'owner']) });

function AddMemberForm({ orgId, isOwner, onAdded }: { orgId: string; isOwner: boolean; onAdded: () => void }) {
  const form = useForm<z.infer<typeof addSchema>>({ resolver: zodResolver(addSchema), defaultValues: { email: '', role: 'developer' } });
  const add = useMutation({
    mutationFn: (v: z.infer<typeof addSchema>) => api(`/organizations/${orgId}/members`, { method: 'POST', body: v }),
    onSuccess: (_d, v) => { form.reset({ email: '', role: v.role }); onAdded(); toast.success(`${v.email} added`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const role = form.watch('role');
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-1.5"><UserPlus className="size-3.5 text-muted" />Add member</span>} description="The person must already have a CodeMind account." />
      <form className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start" onSubmit={form.handleSubmit((v) => add.mutate(v))}>
        <div className="flex-1"><Field label="Email" htmlFor="member-email" error={form.formState.errors.email?.message}><Input id="member-email" type="email" placeholder="teammate@company.com" {...form.register('email')} /></Field></div>
        <div className="sm:w-44"><Field label="Role" htmlFor="member-role" hint={ROLE_HINT[role]}>
          <Select id="member-role" className="w-full" {...form.register('role')}>{ROLES.filter((r) => isOwner || r !== 'owner').map((r) => <option key={r} value={r}>{r}</option>)}</Select>
        </Field></div>
        <Button type="submit" className="sm:mt-[22px]" loading={add.isPending}><UserPlus />Add</Button>
      </form>
    </Card>
  );
}

const orgSchema = z.object({ name: z.string().trim().min(2, 'At least 2 characters').max(120) });

function CreateOrgDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const setOrganization = useAppStore((s) => s.setOrganization);
  const form = useForm<z.infer<typeof orgSchema>>({ resolver: zodResolver(orgSchema), defaultValues: { name: '' } });
  const create = useMutation({
    mutationFn: (v: z.infer<typeof orgSchema>) => api<{ id: string; name: string }>('/organizations', { method: 'POST', body: v }),
    onSuccess: async (o) => {
      await qc.invalidateQueries({ queryKey: ['me'] });
      setOrganization(o.id);
      form.reset();
      onOpenChange(false);
      toast.success(`Organization “${o.name}” created`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Create organization" description="Organizations let you share repositories and analyses with teammates. You will be the owner.">
        <form className="space-y-4" onSubmit={form.handleSubmit((v) => create.mutate(v))}>
          <Field label="Organization name" htmlFor="org-name" error={form.formState.errors.name?.message}><Input id="org-name" autoFocus placeholder="Acme Engineering" {...form.register('name')} /></Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={create.isPending}>Create</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Integrations
interface GithubStatus { connected: boolean; login?: string; scopes?: string[]; connectedAt?: string }

export function IntegrationsSection() {
  const me = useMe();
  const qc = useQueryClient();
  const [confirm, setConfirm] = React.useState(false);
  const status = useQuery({ queryKey: ['github-status'], queryFn: () => api<GithubStatus>('/github/status') });
  const disconnect = useMutation({
    mutationFn: () => api('/github/connection', { method: 'DELETE' }),
    onSuccess: () => {
      setConfirm(false);
      qc.invalidateQueries({ queryKey: ['github-status'] });
      qc.invalidateQueries({ queryKey: ['me'] });
      toast.success('GitHub disconnected');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const oauthEnabled = me.data?.features.githubOAuth;

  return (
    <Card>
      <CardHeader title="GitHub" description="Import repositories, compare branches and open pull requests from approved patches." />
      <div className="p-4">
        {status.isLoading || me.isLoading ? <Skeleton className="h-14 w-full" />
          : status.isError ? <ErrorState error={status.error} onRetry={() => status.refetch()} />
          : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <span className="rounded-lg border bg-elevated p-2"><Link2 className="size-4 text-muted" /></span>
                <div>
                  {status.data?.connected ? (
                    <>
                      <p className="flex items-center gap-2 text-sm font-medium">Connected as <span className="font-mono">@{status.data.login}</span><Badge tone="success">Active</Badge></p>
                      <p className="text-xs text-muted">{status.data.scopes?.length ? `Scopes: ${status.data.scopes.join(', ')}` : 'No scopes reported'}{status.data.connectedAt ? ` · updated ${timeAgo(status.data.connectedAt)}` : ''}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-medium">Not connected</p>
                      <p className="text-xs text-muted">Connect your GitHub account to import repositories.</p>
                    </>
                  )}
                </div>
              </div>
              {status.data?.connected ? (
                <Button variant="secondary" size="sm" className="text-danger" onClick={() => setConfirm(true)}><Unplug />Disconnect</Button>
              ) : oauthEnabled ? (
                <Button size="sm" asChild><a href="/api/v1/auth/github?mode=connect"><Link2 />Connect GitHub</a></Button>
              ) : null}
            </div>
          )}
        {!status.data?.connected && me.data && !oauthEnabled && (
          <p role="status" className="mt-3 flex gap-2 rounded-md border bg-elevated/50 px-3 py-2 text-xs text-muted">
            <Info className="mt-px size-3.5 shrink-0 text-primary" />GitHub OAuth is not configured on this server. An administrator must set the GitHub OAuth client credentials to enable connecting accounts.
          </p>
        )}
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Disconnect GitHub?" confirmLabel="Disconnect" loading={disconnect.isPending} onConfirm={() => disconnect.mutate()}
        description="CodeMind will revoke its stored token. Already-imported repositories stay indexed, but re-indexing, branch comparison and pull requests stop working until you reconnect." />
    </Card>
  );
}

// ---------------------------------------------------------------- Usage
interface Usage { daily: { _id: string; requests: number; inputTokens: number; outputTokens: number; cost: number }[]; last24h: number; quota: number }

export function UsageSection() {
  const usage = useQuery({ queryKey: ['my-usage'], queryFn: () => api<Usage>('/users/me/usage') });
  const series = React.useMemo(() => {
    const byDay = new Map((usage.data?.daily ?? []).map((d) => [d._id, d]));
    const out: { date: string; label: string; requests: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000);
      const key = d.toISOString().slice(0, 10);
      out.push({ date: key, label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }), requests: byDay.get(key)?.requests ?? 0 });
    }
    return out;
  }, [usage.data]);

  if (usage.isError) return <Card><ErrorState error={usage.error} onRetry={() => usage.refetch()} /></Card>;
  const d = usage.data;
  const totals = (d?.daily ?? []).reduce((a, x) => ({ requests: a.requests + x.requests, input: a.input + x.inputTokens, output: a.output + x.outputTokens, cost: a.cost + x.cost }), { requests: 0, input: 0, output: 0, cost: 0 });
  const pct = d && d.quota > 0 ? Math.round((d.last24h / d.quota) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="AI requests (30d)" value={formatNumber(totals.requests)} icon={Activity} loading={usage.isLoading} />
        <StatCard label="Input tokens (30d)" value={formatNumber(totals.input)} icon={Coins} tone="accent" loading={usage.isLoading} delay={0.03} />
        <StatCard label="Output tokens (30d)" value={formatNumber(totals.output)} icon={Coins} tone="purple" loading={usage.isLoading} delay={0.06} />
        <StatCard label="Cost (30d)" value={`$${totals.cost.toFixed(2)}`} icon={Coins} tone="warning" hint="Estimate based on provider list prices" loading={usage.isLoading} delay={0.09} />
      </div>
      <Card>
        <CardHeader title="Daily quota" description="AI requests in the last 24 hours" action={d ? <span className="text-xs tabular-nums text-muted">{d.last24h} / {d.quota}</span> : undefined} />
        <div className="px-4 py-4">{usage.isLoading ? <Skeleton className="h-1.5 w-full" /> : <Progress value={pct} tone={pct >= 90 ? 'danger' : 'primary'} />}
          {pct >= 90 && <p className="mt-2 text-xs text-danger">You are close to the daily limit; further AI requests may be rejected until the window resets.</p>}</div>
      </Card>
      <Card>
        <CardHeader title="AI requests per day" description="Last 30 days" />
        <div className="h-64 px-2 py-3">
          {usage.isLoading ? <Skeleton className="h-full w-full" /> : totals.requests === 0 ? (
            <EmptyState icon={Activity} title="No AI usage in the last 30 days" description="Requests appear here when you use the assistant, generate tests, documentation or patches." className="py-8" />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="usageFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="rgb(var(--primary))" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="rgb(var(--primary))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="rgb(var(--border))" strokeDasharray="3 3" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'rgb(var(--muted))' }} axisLine={false} tickLine={false} minTickGap={24} />
                <YAxis allowDecimals={false} width={32} tick={{ fontSize: 11, fill: 'rgb(var(--muted))' }} axisLine={false} tickLine={false} />
                <ChartTooltip cursor={{ stroke: 'rgb(var(--muted))', strokeDasharray: '3 3' }} contentStyle={{ background: 'rgb(var(--card))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 12 }} labelStyle={{ color: 'rgb(var(--fg))' }} itemStyle={{ color: 'rgb(var(--fg))' }} />
                <Area type="monotone" dataKey="requests" name="Requests" stroke="rgb(var(--primary))" strokeWidth={2} fill="url(#usageFill)" activeDot={{ r: 4, strokeWidth: 2, stroke: 'rgb(var(--card))' }} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>
    </div>
  );
}
