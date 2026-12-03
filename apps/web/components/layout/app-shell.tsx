'use client';
import {
  Activity, BookOpen, Boxes, Bug, Building2, Check, ChevronsUpDown, FlaskConical, GitCompare, Gauge, LayoutDashboard, LogOut, Menu, MessageSquareCode,
  Moon, Network, Radar, Settings, ShieldAlert, Sparkles, Sun, Waypoints, X, FolderGit2, AlertTriangle,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { useCurrentOrg, useMe } from '@/hooks/queries';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Skeleton } from '@/components/ui/primitives';

export const NAV = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/repositories', label: 'Repositories', icon: FolderGit2 },
  { href: '/assistant', label: 'AI Code Assistant', icon: MessageSquareCode },
  { href: '/bugs', label: 'Bug Intelligence', icon: Bug },
  { href: '/security', label: 'Security Scanner', icon: ShieldAlert },
  { href: '/performance', label: 'Performance Analyzer', icon: Gauge },
  { href: '/architecture', label: 'Architecture Explorer', icon: Network },
  { href: '/dependencies', label: 'Dependency Graph', icon: Waypoints },
  { href: '/impact', label: 'Impact Analysis', icon: Radar },
  { href: '/tests', label: 'Test Generator', icon: FlaskConical },
  { href: '/documentation', label: 'Documentation', icon: BookOpen },
  { href: '/branches', label: 'Branch Comparison', icon: GitCompare },
  { href: '/activity', label: 'Activity History', icon: Activity },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

function Brand() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 px-2">
      <span className="flex size-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary via-secondary to-accent shadow-glow">
        <Sparkles className="size-4 text-white" />
      </span>
      <span className="text-[15px] font-semibold tracking-tight">CodeMind <span className="text-gradient">AI</span></span>
    </Link>
  );
}

function OrgSwitcher() {
  const { org, orgs } = useCurrentOrg();
  const setOrganization = useAppStore((s) => s.setOrganization);
  if (!org) return <Skeleton className="h-10 w-full" />;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center gap-2 rounded-lg border bg-card/60 px-2.5 py-2 text-left text-sm hover:bg-elevated" aria-label="Switch organization">
        <Building2 className="size-4 text-muted" />
        <span className="min-w-0 flex-1 truncate font-medium">{org.name}</span>
        <ChevronsUpDown className="size-3.5 text-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>Organizations</DropdownMenuLabel>
        {orgs.map((o) => (
          <DropdownMenuItem key={o.id} onSelect={() => setOrganization(o.id)}>
            <span className="flex-1 truncate">{o.name}</span>
            <span className="text-[10px] uppercase text-muted">{o.role}</span>
            {o.id === org.id && <Check className="!text-primary" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link href="/settings?tab=organization">Manage organizations</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <div className="flex h-full flex-col gap-4 p-3">
      <div className="pt-1"><Brand /></div>
      <OrgSwitcher />
      <nav className="flex-1 space-y-0.5 overflow-y-auto" aria-label="Main">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              className={cn('group relative flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-[13px] transition-colors',
                active ? 'bg-primary/10 font-medium text-fg' : 'text-muted hover:bg-elevated hover:text-fg')}
              aria-current={active ? 'page' : undefined}
            >
              {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-primary" />}
              <Icon className={cn('size-4', active ? 'text-primary' : 'text-muted group-hover:text-fg')} />
              {label}
            </Link>
          );
        })}
      </nav>
      <p className="px-2 text-[11px] text-muted/70">Answers cite repository evidence. AI output may be wrong — review before acting.</p>
    </div>
  );
}

function UserMenu() {
  const me = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const { theme, setTheme } = useAppStore();
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    qc.clear();
    router.replace('/login');
  };
  const u = me.data?.user;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-2 rounded-full p-0.5 hover:ring-2 hover:ring-border" aria-label="Account menu">
        {u?.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={u.avatarUrl} alt="" className="size-8 rounded-full" />
        ) : (
          <span className="flex size-8 items-center justify-center rounded-full bg-gradient-to-br from-primary to-secondary text-xs font-semibold text-white">{u?.name?.[0]?.toUpperCase() ?? '?'}</span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <div className="px-2 py-1.5"><p className="truncate text-sm font-medium">{u?.name}</p><p className="truncate text-xs text-muted">{u?.email}</p></div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun /> : <Moon />}{theme === 'dark' ? 'Light theme' : 'Dark theme'}</DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/settings"><Settings />Settings</Link></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={logout} className="text-danger"><LogOut className="!text-danger" />Log out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function VerifyBanner() {
  const me = useMe();
  const [sent, setSent] = React.useState(false);
  if (!me.data || me.data.user.emailVerified) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs text-warning">
      <AlertTriangle className="size-3.5" />Verify your email address to secure your account.
      <button className="font-medium underline underline-offset-2" disabled={sent}
        onClick={async () => { await api('/auth/resend-verification', { method: 'POST' }); setSent(true); toast.success('Verification email sent'); }}>
        {sent ? 'Sent' : 'Resend link'}
      </button>
    </div>
  );
}

export function AppShell({ children, topbar }: { children: React.ReactNode; topbar?: React.ReactNode }) {
  const { sidebarOpen, setSidebarOpen } = useAppStore();
  const pathname = usePathname();
  React.useEffect(() => setSidebarOpen(false), [pathname, setSidebarOpen]);
  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className="hidden w-[248px] shrink-0 border-r bg-sidebar lg:block"><SidebarContent /></aside>
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/60" onClick={() => setSidebarOpen(false)} />
          <aside className="relative h-full w-[272px] border-r bg-sidebar animate-fade-in">
            <button className="absolute right-3 top-4 rounded-md p-1 text-muted hover:bg-elevated" onClick={() => setSidebarOpen(false)} aria-label="Close navigation"><X className="size-4" /></button>
            <SidebarContent onNavigate={() => setSidebarOpen(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-bg/80 px-4 backdrop-blur">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setSidebarOpen(true)} aria-label="Open navigation"><Menu /></Button>
          <div className="min-w-0 flex-1">{topbar}</div>
          <Link href="/repositories" className="hidden text-xs text-muted hover:text-fg sm:block"><Boxes className="mr-1 inline size-3.5" />Repositories</Link>
          <UserMenu />
        </header>
        <VerifyBanner />
        <main className="flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
