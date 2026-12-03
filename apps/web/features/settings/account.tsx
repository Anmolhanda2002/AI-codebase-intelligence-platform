'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Laptop, MailWarning, Monitor, Moon, Smartphone, Sun } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { Badge, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, Skeleton } from '@/components/ui/primitives';
import { useMe } from '@/hooks/queries';
import { api, errorMessage } from '@/lib/api';
import { useAppStore } from '@/lib/store';
import { passwordRule } from '@/lib/validation';
import { cn, timeAgo } from '@/lib/utils';

// ---------------------------------------------------------------- Profile
const profileSchema = z.object({ name: z.string().trim().min(1, 'Name is required').max(120) });

export function ProfileSection() {
  const me = useMe();
  const qc = useQueryClient();
  const form = useForm<z.infer<typeof profileSchema>>({ resolver: zodResolver(profileSchema), values: { name: me.data?.user.name ?? '' } });
  const save = useMutation({
    mutationFn: (v: z.infer<typeof profileSchema>) => api('/users/me', { method: 'PATCH', body: v }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['me'] }); toast.success('Profile updated'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (me.isLoading) return <Card className="space-y-3 p-4"><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></Card>;
  if (me.isError || !me.data) return <Card><ErrorState error={me.error} onRetry={() => me.refetch()} /></Card>;
  const u = me.data.user;
  return (
    <Card>
      <CardHeader title="Profile" description="How you appear to teammates in activity and reviews." />
      <form className="space-y-4 p-4" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        <Field label="Name" htmlFor="name" error={form.formState.errors.name?.message}>
          <Input id="name" autoComplete="name" className="max-w-md" {...form.register('name')} />
        </Field>
        <Field label="Email" htmlFor="email">
          <div className="flex max-w-md flex-wrap items-center gap-2">
            <Input id="email" value={u.email} readOnly disabled className="flex-1" />
            {u.emailVerified ? <Badge tone="success"><BadgeCheck className="size-3" />Verified</Badge> : <Badge tone="warning"><MailWarning className="size-3" />Not verified</Badge>}
          </div>
        </Field>
        <div className="flex justify-end border-t pt-4">
          <Button type="submit" size="sm" disabled={!form.formState.isDirty} loading={save.isPending}>Save changes</Button>
        </div>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------- Security
const passwordSchema = z.object({
  currentPassword: z.string().max(200),
  newPassword: passwordRule,
  confirm: z.string(),
}).refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });

interface SessionItem { _id: string; userAgent?: string; ip?: string; createdAt: string; lastUsedAt?: string; expiresAt: string; current: boolean }

function describeAgent(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ua ? 'Browser' : 'Unknown client';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) && !/Mobile/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  const mobile = /Mobile|Android|iPhone/.test(ua);
  return { label: os ? `${browser} on ${os}` : browser, Icon: mobile ? Smartphone : ua ? Laptop : Monitor };
}

export function SecuritySection() {
  const qc = useQueryClient();
  const form = useForm<z.infer<typeof passwordSchema>>({ resolver: zodResolver(passwordSchema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });
  const change = useMutation({
    mutationFn: (v: z.infer<typeof passwordSchema>) => api('/users/me/password', { method: 'POST', body: { currentPassword: v.currentPassword || undefined, newPassword: v.newPassword } }),
    onSuccess: () => {
      form.reset();
      qc.invalidateQueries({ queryKey: ['sessions'] });
      toast.success('Password changed. Other sessions were signed out.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api<SessionItem[]>('/users/me/sessions') });
  const [revoking, setRevoking] = React.useState<SessionItem | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/users/me/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => { setRevoking(null); qc.invalidateQueries({ queryKey: ['sessions'] }); toast.success('Session revoked'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const err = form.formState.errors;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Change password" description="Changing your password signs out all other sessions." />
        <form className="grid gap-4 p-4 sm:max-w-md" onSubmit={form.handleSubmit((v) => change.mutate(v))}>
          <Field label="Current password" htmlFor="currentPassword" error={err.currentPassword?.message} hint="Leave blank if you signed up with GitHub and never set a password.">
            <Input id="currentPassword" type="password" autoComplete="current-password" {...form.register('currentPassword')} />
          </Field>
          <Field label="New password" htmlFor="newPassword" error={err.newPassword?.message} hint="At least 10 characters with upper- and lowercase letters and a number.">
            <Input id="newPassword" type="password" autoComplete="new-password" {...form.register('newPassword')} />
          </Field>
          <Field label="Confirm new password" htmlFor="confirm" error={err.confirm?.message}>
            <Input id="confirm" type="password" autoComplete="new-password" {...form.register('confirm')} />
          </Field>
          <div><Button type="submit" size="sm" loading={change.isPending}>Update password</Button></div>
        </form>
      </Card>

      <Card>
        <CardHeader title="Active sessions" description="Devices currently signed in to your account." />
        {sessions.isLoading ? <div className="space-y-2 p-4">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
          : sessions.isError ? <ErrorState error={sessions.error} onRetry={() => sessions.refetch()} />
          : !sessions.data?.length ? <EmptyState title="No active sessions" />
          : (
            <ul className="divide-y">
              {sessions.data.map((s) => {
                const { label, Icon } = describeAgent(s.userAgent);
                return (
                  <li key={s._id} className="flex items-center gap-3 px-4 py-3">
                    <span className="rounded-md border bg-elevated p-2"><Icon className="size-4 text-muted" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm">{label}{s.current && <Badge tone="success">This device</Badge>}</p>
                      <p className="truncate text-xs text-muted">{s.ip ?? 'Unknown IP'} · signed in {timeAgo(s.createdAt)} · last active {timeAgo(s.lastUsedAt ?? s.createdAt)}</p>
                    </div>
                    {!s.current && <Button variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={() => setRevoking(s)}>Revoke</Button>}
                  </li>
                );
              })}
            </ul>
          )}
      </Card>
      <ConfirmDialog open={Boolean(revoking)} onOpenChange={(o) => !o && setRevoking(null)} title="Revoke this session?" confirmLabel="Revoke session" loading={revoke.isPending}
        description={`${describeAgent(revoking?.userAgent).label} (${revoking?.ip ?? 'unknown IP'}) will be signed out immediately.`} onConfirm={() => revoking && revoke.mutate(revoking._id)} />
    </div>
  );
}

// ---------------------------------------------------------------- Appearance
export function AppearanceSection() {
  const { theme, setTheme } = useAppStore();
  const options = [{ id: 'dark', label: 'Dark', icon: Moon }, { id: 'light', label: 'Light', icon: Sun }] as const;
  return (
    <Card>
      <CardHeader title="Appearance" description="Theme preference is stored on this device." />
      <div className="grid max-w-md grid-cols-2 gap-3 p-4" role="radiogroup" aria-label="Theme">
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={theme === o.id} onClick={() => setTheme(o.id)}
            className={cn('flex flex-col items-start gap-3 rounded-lg border p-3 text-left text-sm transition-colors', theme === o.id ? 'border-primary/60 bg-primary/5' : 'hover:bg-elevated/60')}>
            <span className={cn('flex h-14 w-full items-end gap-1 rounded-md border p-1.5', o.id === 'dark' ? 'bg-slate-950' : 'bg-white')}>
              <span className={cn('h-full w-1/4 rounded-sm', o.id === 'dark' ? 'bg-white/10' : 'bg-black/5')} />
              <span className="flex h-full flex-1 flex-col gap-1">
                <span className={cn('h-2 w-2/3 rounded-sm', o.id === 'dark' ? 'bg-white/20' : 'bg-black/10')} />
                <span className="h-2 w-1/3 rounded-sm bg-primary/70" />
              </span>
            </span>
            <span className="flex items-center gap-1.5 font-medium"><o.icon className="size-3.5" />{o.label}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}
