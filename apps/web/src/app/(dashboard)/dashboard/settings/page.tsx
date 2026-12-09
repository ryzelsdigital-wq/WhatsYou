'use client';

import { useEffect, useState } from 'react';
import type { AuthUserDto } from '@replymate/shared';
import { PageHeader } from '@/components/ui/page-header';
import { BillingSection } from '@/components/settings/billing-section';
import { DevelopersSection } from '@/components/settings/developers-section';
import { ProfileSection } from '@/components/settings/profile-section';
import { SecuritySection } from '@/components/settings/security-section';
import { TeamSection } from '@/components/settings/team-section';
import { WorkspaceSection } from '@/components/settings/workspace-section';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const TABS = [
  { key: 'profile', label: 'Profile', owner: false },
  { key: 'workspace', label: 'Workspace', owner: false },
  { key: 'team', label: 'Team', owner: true },
  { key: 'billing', label: 'Plan and billing', owner: false },
  { key: 'developers', label: 'Claude and MCP', owner: true },
  { key: 'security', label: 'Security', owner: false },
] as const;
type TabKey = (typeof TABS)[number]['key'];

export default function SettingsPage() {
  const [me, setMe] = useState<AuthUserDto | null>(null);
  const [tab, setTab] = useState<TabKey>('profile');

  useEffect(() => {
    apiFetch<AuthUserDto>('/auth/me').then(setMe).catch(() => {});
    const readHash = () => {
      const fromHash = window.location.hash.replace('#', '') as TabKey;
      if (TABS.some((t) => t.key === fromHash)) setTab(fromHash);
    };
    readHash();
    window.addEventListener('hashchange', readHash);
    return () => window.removeEventListener('hashchange', readHash);
  }, []);

  const isOwner = me?.role === 'CLIENT_OWNER';
  const tabs = TABS.filter((t) => !t.owner || isOwner);
  const active = tabs.some((t) => t.key === tab) ? tab : 'profile';
  const select = (key: TabKey) => {
    setTab(key);
    window.history.replaceState(null, '', `#${key}`);
  };

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Settings" description="Your profile, workspace, team, plan and connections." />

      <nav aria-label="Settings sections" className="-mx-1 mb-7 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        <div role="tablist" className="glass inline-flex min-w-max gap-0.5 rounded-full p-1">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active === t.key}
              onClick={() => select(t.key)}
              className={cn(
                'rounded-full px-4 py-1.5 text-[0.875rem] font-medium transition-colors',
                active === t.key
                  ? 'bg-[hsl(var(--glass-bg))] text-foreground shadow-[0_1px_3px_hsl(var(--shadow-tint)/0.18)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      {!me ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div role="tabpanel">
          {active === 'profile' && <ProfileSection user={me} onSaved={(name) => setMe({ ...me, name })} />}
          {active === 'workspace' && (
            <WorkspaceSection
              isOwner={isOwner}
              onSaved={(businessName) => {
                setMe({ ...me, tenant: me.tenant ? { ...me.tenant, businessName } : me.tenant });
                window.dispatchEvent(new Event('ryzels:workspace-updated'));
              }}
            />
          )}
          {active === 'team' && <TeamSection meId={me.id} />}
          {active === 'billing' && <BillingSection isOwner={isOwner} />}
          {active === 'developers' && <DevelopersSection />}
          {active === 'security' && <SecuritySection />}
        </div>
      )}
    </div>
  );
}
