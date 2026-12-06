'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { Logo, LogoMark } from '@/components/brand/logo';
import { ThemeToggle } from '@/components/brand/theme-toggle';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  exact?: boolean;
}

function isActive(pathname: string, item: NavItem) {
  return item.exact ? pathname === item.href : pathname.startsWith(item.href);
}

export function AppShell({
  nav,
  workspaceName,
  workspaceMeta,
  userEmail,
  onSignOut,
  sidebarExtra,
  banner,
  children,
}: {
  nav: NavItem[];
  workspaceName: string;
  workspaceMeta?: React.ReactNode;
  userEmail: string;
  onSignOut: () => void;
  sidebarExtra?: React.ReactNode;
  banner?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen lg:pl-[17.5rem]">
      {/* Floating glass sidebar (desktop) */}
      <aside className="glass-strong fixed inset-y-3 left-3 z-30 hidden w-[16.25rem] flex-col rounded-3xl lg:flex">
        <div className="px-5 pb-4 pt-5">
          <Logo />
        </div>

        <div className="mx-3 flex items-center gap-3 rounded-2xl bg-fill/8 px-3 py-2.5">
          <Avatar name={workspaceName} size={34} />
          <div className="min-w-0">
            <p className="truncate text-[0.875rem] font-semibold leading-tight">{workspaceName}</p>
            {workspaceMeta && <div className="truncate text-[0.75rem] text-muted-foreground">{workspaceMeta}</div>}
          </div>
        </div>

        <nav className="scroll-soft mt-3 flex-1 space-y-0.5 overflow-y-auto px-3" aria-label="Main">
          {nav.map((item) => {
            const Icon = item.icon;
            const active = isActive(pathname, item);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'group flex h-10 items-center gap-3 rounded-xl px-3 text-[0.9375rem] transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground shadow-[inset_0_1px_0_hsl(0_0%_100%/0.25),0_6px_16px_-8px_hsl(var(--primary)/0.7)]'
                    : 'text-foreground/80 hover:bg-fill/10 hover:text-foreground',
                )}
              >
                <Icon className={cn('h-[18px] w-[18px]', active ? '' : 'text-muted-foreground group-hover:text-foreground')} />
                <span className="font-medium">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="space-y-3 p-3">
          {sidebarExtra}
          <div className="flex items-center justify-between gap-2 px-1">
            <ThemeToggle />
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-medium text-muted-foreground transition-colors hover:bg-fill/10 hover:text-foreground"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
          <p className="truncate px-1 text-[0.75rem] text-muted-foreground" title={userEmail}>
            {userEmail}
          </p>
        </div>
      </aside>

      {/* Compact glass top bar (mobile and tablet) */}
      <header className="glass-strong sticky top-0 z-30 rounded-b-2xl lg:hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <span className="inline-flex items-center gap-2">
            <LogoMark size={28} />
            <span className="max-w-[45vw] truncate text-[0.9375rem] font-semibold">{workspaceName}</span>
          </span>
          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-fill/10"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
        <nav className="scroll-soft flex gap-1 overflow-x-auto px-3 pb-3" aria-label="Main">
          {nav.map((item) => {
            const Icon = item.icon;
            const active = isActive(pathname, item);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-medium',
                  active ? 'bg-primary text-primary-foreground' : 'bg-fill/10 text-foreground/80',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      <div className="flex min-h-screen flex-col">
        {banner}
        <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">{children}</main>
      </div>
    </div>
  );
}

/** Full-screen loading state with the brand mark. */
export function ShellLoading({ label }: { label: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4">
      <LogoMark size={52} className="animate-pulse" />
      <p className="text-[0.875rem] text-muted-foreground">{label}</p>
    </div>
  );
}
