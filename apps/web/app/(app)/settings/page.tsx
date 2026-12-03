'use client';
import { BarChart3, Building2, Palette, Plug, Settings, Shield, User } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { Page } from '@/components/layout/page';
import { PageHeader } from '@/components/ui/domain';
import { Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { AppearanceSection, ProfileSection, SecuritySection } from '@/features/settings/account';
import { IntegrationsSection, OrganizationSection, UsageSection } from '@/features/settings/workspace';

const TABS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'organization', label: 'Organization', icon: Building2 },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'usage', label: 'Usage', icon: BarChart3 },
  { id: 'appearance', label: 'Appearance', icon: Palette },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function SettingsPage() {
  return (
    <Page className="max-w-5xl">
      <PageHeader icon={Settings} title="Settings" description="Manage your profile, security, organization members, integrations and usage." />
      <React.Suspense fallback={<div className="space-y-3"><Skeleton className="h-9 w-full max-w-xl" /><Skeleton className="h-64 w-full" /></div>}>
        <SettingsTabs />
      </React.Suspense>
    </Page>
  );
}

function SettingsTabs() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requested = params.get('tab');
  const tab: TabId = TABS.some((t) => t.id === requested) ? (requested as TabId) : 'profile';

  const onChange = (v: string) => {
    const next = new URLSearchParams(params.toString());
    next.set('tab', v);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  return (
    <Tabs value={tab} onValueChange={onChange}>
      <div className="-mx-4 mb-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <TabsList>
          {TABS.map((t) => <TabsTrigger key={t.id} value={t.id}><t.icon />{t.label}</TabsTrigger>)}
        </TabsList>
      </div>
      <TabsContent value="profile"><ProfileSection /></TabsContent>
      <TabsContent value="security"><SecuritySection /></TabsContent>
      <TabsContent value="organization"><OrganizationSection /></TabsContent>
      <TabsContent value="integrations"><IntegrationsSection /></TabsContent>
      <TabsContent value="usage"><UsageSection /></TabsContent>
      <TabsContent value="appearance"><AppearanceSection /></TabsContent>
    </Tabs>
  );
}
