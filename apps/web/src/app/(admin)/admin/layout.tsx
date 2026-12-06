'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AuthUserDto } from '@replymate/shared';
import { Building2, Layers3, ShieldCheck } from 'lucide-react';
import { AppShell, ShellLoading, type NavItem } from '@/components/shell/app-shell';
import { apiFetch } from '@/lib/api-client';

const NAV_ITEMS: NavItem[] = [
  { href: '/admin/tenants', label: 'Businesses', icon: Building2 },
  { href: '/admin/plans', label: 'Plans', icon: Layers3 },
  { href: '/admin/protection', label: 'Protection', icon: ShieldCheck },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    apiFetch<AuthUserDto>('/auth/me')
      .then((me) => {
        if (me.role !== 'SUPER_ADMIN') {
          router.replace('/dashboard');
          return;
        }
        setUser(me);
      })
      .catch(() => {
        router.replace('/login');
      })
      .finally(() => setChecking(false));
  }, [router]);

  async function handleLogout() {
    await apiFetch('/auth/logout', { method: 'POST', skipAuthRefresh: true }).catch(() => {});
    router.replace('/login');
  }

  if (checking || !user) {
    return <ShellLoading label="Opening admin" />;
  }

  return (
    <AppShell
      nav={NAV_ITEMS}
      workspaceName="Ryzels Admin"
      workspaceMeta="Platform owner"
      userEmail={user.email}
      onSignOut={() => void handleLogout()}
    >
      {children}
    </AppShell>
  );
}
