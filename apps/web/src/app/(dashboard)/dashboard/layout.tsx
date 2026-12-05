'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { AuthUserDto } from '@replymate/shared';
import {
  BarChart3,
  BookOpen,
  Bot,
  Inbox,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/dashboard/whatsapp', label: 'WhatsApp', icon: MessageCircle },
  { href: '/dashboard/knowledge-base', label: 'Knowledge Base', icon: BookOpen },
  { href: '/dashboard/agent-settings', label: 'Agent Settings', icon: Bot },
  { href: '/dashboard/inbox', label: 'Inbox', icon: Inbox },
  { href: '/dashboard/leads', label: 'Leads', icon: Users },
  { href: '/dashboard/analytics', label: 'Analytics', icon: BarChart3 },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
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
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        Loading workspace...
      </div>
    );
  }

  const { tenant } = user;
  const used = tenant.usage.aiRepliesUsed;
  const limit = tenant.limits.monthlyReplies;
  const usagePct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  const limitReached = used >= limit;

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="flex w-64 flex-col border-r bg-card">
        <div className="border-b px-5 py-4">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-semibold">{tenant.businessName}</span>
            <Badge variant="secondary">{tenant.plan.name}</Badge>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{user.email}</p>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.exact
              ? pathname === item.href
              : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="space-y-3 border-t p-4">
          <div className="rounded-md bg-slate-50 p-3">
            <div className="flex items-center justify-between text-xs font-medium">
              <span>Monthly AI Replies</span>
              <span className={limitReached ? 'text-destructive' : ''}>
                {used} / {limit}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className={cn('h-full transition-all', limitReached ? 'bg-destructive' : 'bg-primary')}
                style={{ width: `${usagePct}%` }}
              />
            </div>
          </div>

          <div className="truncate text-xs text-muted-foreground">{user.email}</div>
          <Button variant="outline" size="sm" className="w-full" onClick={handleLogout}>
            <LogOut className="mr-2 h-3.5 w-3.5" />
            Sign Out
          </Button>
        </div>
      </aside>

      <div className="flex flex-1 flex-col">
        {limitReached && (
          <div className="border-b border-destructive/20 bg-destructive/10 px-8 py-2.5 text-sm text-destructive">
            Monthly AI reply limit reached ({used}/{limit}). Automated AI replies are paused until upgrade or renewal.
          </div>
        )}
        <main className="flex-1 p-8">{children}</main>
      </div>
    </div>
  );
}
