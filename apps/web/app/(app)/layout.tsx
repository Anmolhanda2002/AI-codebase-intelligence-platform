'use client';
import { usePathname } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { RepoPicker } from '@/components/layout/repo-picker';
import { useMe } from '@/hooks/queries';
import { Spinner } from '@/components/ui/primitives';

const NO_PICKER = ['/dashboard', '/repositories', '/activity', '/settings'];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const pathname = usePathname();
  if (me.isLoading) {
    return <div className="flex h-dvh items-center justify-center"><Spinner label="Loading workspace…" /></div>;
  }
  const showPicker = !NO_PICKER.some((p) => pathname.startsWith(p)) || pathname.startsWith('/patches');
  return <AppShell topbar={showPicker ? <RepoPicker /> : null}>{children}</AppShell>;
}
