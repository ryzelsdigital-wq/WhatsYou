'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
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
  Settings,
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
  { href: '/dashboard/settings', label: 'Settings', icon: Settings },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const load = () =>
      apiFetch<AuthUserDto>('/auth/me')
        .then((me) => {
          if (me.role !== 'SUPER_ADMIN') setUser(me);
        })
        .catch(() => {});
    // Settings changes (like the business name) refresh the sidebar
    window.addEventListener('ryzels:workspace-updated', load);
    return () => window.removeEventListener('ryzels:workspace-updated', load);
  }, []);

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
  const trialDaysLeft =
    tenant.status === 'TRIAL' && tenant.trialEndsAt
      ? Math.ceil((new Date(tenant.trialEndsAt).getTime() - Date.now()) / 86_400_000)
      : null;
  const planStopped = tenant.canReply === false;
  const isOwner = user.role === 'CLIENT_OWNER';

  return (
    <AppShell
      nav={NAV_ITEMS}
      workspaceName={tenant.businessName}
      workspaceMeta={trialDaysLeft !== null && trialDaysLeft > 0 ? `${tenant.plan.name} · trial` : `${tenant.plan.name} plan`}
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
        planStopped ? (
          <div className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-destructive/10 px-4 py-3 text-[0.875rem] text-destructive sm:mx-6 lg:mx-10">
            <span>
              {tenant.status === 'TRIAL'
                ? 'Your free trial has ended, so the assistant has stopped replying.'
                : 'Your subscription isn’t active, so the assistant has stopped replying.'}{' '}
              Your chats, contacts and knowledge are kept.
            </span>
            {isOwner && (
              <Link href="/dashboard/settings#billing" className="font-semibold underline underline-offset-2">
                Choose a plan
              </Link>
            )}
          </div>
        ) : limitReached ? (
          <div className="mx-4 mt-4 rounded-2xl bg-destructive/10 px-4 py-3 text-[0.875rem] text-destructive sm:mx-6 lg:mx-10">
            You've used all {limit.toLocaleString()} AI replies for this month. The assistant is paused until your plan renews or is upgraded. You can still reply yourself from the Inbox.
          </div>
        ) : trialDaysLeft !== null && trialDaysLeft <= 7 ? (
          <div className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-primary/10 px-4 py-3 text-[0.875rem] text-primary sm:mx-6 lg:mx-10">
            <span>
              Free trial: {trialDaysLeft} day{trialDaysLeft === 1 ? '' : 's'} left.
            </span>
            {isOwner && (
              <Link href="/dashboard/settings#billing" className="font-semibold underline underline-offset-2">
                See plans
              </Link>
            )}
          </div>
        ) : undefined
      }
    >
      {children}
    </AppShell>
  );
}
