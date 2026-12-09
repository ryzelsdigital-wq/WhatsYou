'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AuthUserDto } from '@replymate/shared';
import {
  BookOpen,
  Contact,
  ChartNoAxesColumn,
  House,
  MessageCircle,
  MessagesSquare,
  Sparkles,
  Users,
  Workflow,
} from 'lucide-react';
import { AppShell, ShellLoading, type NavItem } from '@/components/shell/app-shell';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Home', icon: House, exact: true },
  { href: '/dashboard/inbox', label: 'Inbox', icon: MessagesSquare },
  { href: '/dashboard/contacts', label: 'Contacts', icon: Contact },
  { href: '/dashboard/leads', label: 'Leads', icon: Users },
  { href: '/dashboard/knowledge-base', label: 'Knowledge', icon: BookOpen },
  { href: '/dashboard/agent-settings', label: 'Assistant', icon: Sparkles },
  { href: '/dashboard/flows', label: 'Flows', icon: Workflow },
  { href: '/dashboard/whatsapp', label: 'WhatsApp', icon: MessageCircle },
  { href: '/dashboard/analytics', label: 'Analytics', icon: ChartNoAxesColumn },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    apiFetch<AuthUserDto>('/auth/me')
      .then((me) => {
        if (me.role === 'SUPER_ADMIN') {
          router.replace('/admin/tenants');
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

  if (checking || !user || !user.tenant) {
    return <ShellLoading label="Opening your workspace" />;
  }

  const { tenant } = user;
  const used = tenant.usage.aiRepliesUsed;
  const limit = tenant.limits.monthlyReplies;
  const usagePct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  const limitReached = used >= limit;

  return (
    <AppShell
      nav={NAV_ITEMS}
      workspaceName={tenant.businessName}
      workspaceMeta={`${tenant.plan.name} plan`}
      userEmail={user.email}
      onSignOut={() => void handleLogout()}
      sidebarExtra={
        <div className="rounded-2xl bg-fill/8 px-3.5 py-3">
          <p className="text-[0.75rem] text-muted-foreground">AI replies this month</p>
          <p className={cn('mt-0.5 text-[0.9375rem] font-semibold tabular-nums', limitReached && 'text-destructive')}>
            {used.toLocaleString()}
            <span className="font-normal text-muted-foreground"> of {limit.toLocaleString()}</span>
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-fill/15">
            <div
              className={cn('h-full rounded-full transition-[width] duration-500', limitReached ? 'bg-destructive' : 'bg-primary')}
              style={{ width: `${usagePct}%` }}
            />
          </div>
        </div>
      }
      banner={
        limitReached ? (
          <div className="mx-4 mt-4 rounded-2xl bg-destructive/10 px-4 py-3 text-[0.875rem] text-destructive sm:mx-6 lg:mx-10">
            You've used all {limit.toLocaleString()} AI replies for this month. The assistant is paused until your plan renews or is upgraded. You can still reply yourself from the Inbox.
          </div>
        ) : undefined
      }
    >
      {children}
    </AppShell>
  );
}
