'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type {
  AiSettingsDto,
  AnalyticsDashboardDto,
  AuthUserDto,
  NotificationDto,
  WhatsAppSessionDto,
} from '@replymate/shared';
import { BookOpen, Check, ChevronRight, MessageCircle, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListGroup } from '@/components/ui/list';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Good evening';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Smooth area sparkline for the 7-day message volume. */
function Sparkline({ values }: { values: number[] }) {
  const w = 320;
  const h = 72;
  const max = Math.max(1, ...values);
  const min = Math.min(...values, max);
  // Scale between min and max so day-to-day changes are visible
  const range = Math.max(1, max - min * 0.85);
  const floor = min * 0.85;
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => [i * step, h - 6 - ((v - floor) / range) * (h - 14)] as const);
  const line = pts
    .map(([x, y], i) => {
      if (i === 0) return `M${x},${y}`;
      const [px, py] = pts[i - 1]!;
      const cx = (px + x) / 2;
      return `C${cx},${py} ${cx},${y} ${x},${y}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-[72px] w-full" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="hsl(var(--primary))" stopOpacity="0.28" />
          <stop offset="1" stopColor="hsl(var(--primary))" stopOpacity="0" />
        </linearGradient>
      </defs>
      {values.length > 1 && (
        <>
          <path d={`${line} L${w},${h} L0,${h} Z`} fill="url(#spark-fill)" />
          <path d={line} fill="none" stroke="hsl(var(--primary))" strokeWidth="2.25" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[0.8125rem] text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-[1.75rem] font-semibold leading-none tracking-[-0.025em] tabular-nums">{value}</p>
      {sub && <p className="mt-1.5 text-[0.75rem] text-muted-foreground">{sub}</p>}
    </div>
  );
}

export default function DashboardOverviewPage() {
  const [me, setMe] = useState<AuthUserDto | null>(null);
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [aiSettings, setAiSettings] = useState<AiSettingsDto | null>(null);
  const [waSession, setWaSession] = useState<WhatsAppSessionDto | null>(null);
  const [stats, setStats] = useState<AnalyticsDashboardDto | null>(null);

  useEffect(() => {
    void Promise.all([
      apiFetch<AuthUserDto>('/auth/me'),
      apiFetch<NotificationDto[]>('/tenant/notifications').catch(() => []),
      apiFetch<AiSettingsDto>('/knowledge-base/ai-settings').catch(() => null),
      apiFetch<WhatsAppSessionDto>('/whatsapp/session').catch(() => null),
      apiFetch<AnalyticsDashboardDto>('/analytics/summary?days=7').catch(() => null),
    ]).then(([user, notifs, settings, session, summary]) => {
      setMe(user);
      setNotifications(notifs);
      setAiSettings(settings);
      setWaSession(session);
      setStats(summary);
    });
  }, []);

  async function markRead(id: string) {
    await apiFetch(`/tenant/notifications/${id}/read`, { method: 'PATCH' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
  }

  const series = useMemo(() => stats?.dailySeries.map((d) => d.inbound + d.outbound) ?? [], [stats]);

  if (!me?.tenant) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-9 w-72 animate-pulse rounded-xl bg-fill/12" />
        <div className="h-44 animate-pulse rounded-3xl bg-fill/10" />
      </div>
    );
  }

  const { usage } = me.tenant;
  const hasKey = Boolean(aiSettings?.hasApiKey);
  const waConnected = waSession?.status === 'CONNECTED';
  const hasDocs = usage.documentsCount > 0;
  const autoReply = aiSettings?.autoReplyEnabled ?? false;
  const live = waConnected && autoReply && hasKey;
  const firstName = (me.name || me.email).split(/[\s@]/)[0];

  const steps = [
    {
      done: hasKey,
      title: 'Choose your AI',
      text: hasKey ? `${aiSettings?.provider === 'GEMINI' ? 'Gemini' : aiSettings?.provider === 'ANTHROPIC' ? 'Claude' : 'OpenAI'} key added` : 'Add an OpenAI or Gemini key so the assistant can think.',
      href: '/dashboard/agent-settings',
      icon: Sparkles,
    },
    {
      done: hasDocs,
      title: 'Teach it your business',
      text: hasDocs ? `${usage.documentsCount} source${usage.documentsCount === 1 ? '' : 's'} added` : 'Upload a price list, catalog or your website.',
      href: '/dashboard/knowledge-base',
      icon: BookOpen,
    },
    {
      done: waConnected,
      title: 'Connect WhatsApp',
      text: waConnected ? `+${waSession?.phoneNumber ?? ''} connected` : 'Scan a QR code with your business phone.',
      href: '/dashboard/whatsapp',
      icon: MessageCircle,
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[0.9375rem] text-muted-foreground">
            {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
          <h1 className="large-title mt-1">
            {greeting()}, {firstName}
          </h1>
        </div>
        <Link
          href="/dashboard/agent-settings"
          className="glass inline-flex items-center gap-2.5 rounded-full py-2 pl-3 pr-4 text-[0.875rem] font-medium"
        >
          <span className="relative flex h-2.5 w-2.5">
            {live && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />}
            <span className={cn('relative inline-flex h-2.5 w-2.5 rounded-full', live ? 'bg-success' : 'bg-fill/50')} />
          </span>
          {live ? 'Assistant is replying' : 'Assistant is off'}
        </Link>
      </header>

      {doneCount < steps.length && (
        <Card className="overflow-hidden rounded-3xl p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 pb-2 pt-6">
            <div>
              <h2 className="font-display text-[1.25rem] font-semibold tracking-[-0.02em]">Get your assistant live</h2>
              <p className="mt-0.5 text-[0.875rem] text-muted-foreground">
                {doneCount} of {steps.length} done
              </p>
            </div>
            <div className="h-1.5 w-40 overflow-hidden rounded-full bg-fill/15">
              <div className="h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
            </div>
          </div>
          <ol className="grid gap-px p-3 md:grid-cols-3">
            {steps.map((s, i) => {
              const Icon = s.icon;
              return (
                <li key={s.title}>
                  <Link
                    href={s.href}
                    className="group flex h-full items-start gap-3.5 rounded-2xl p-4 transition-colors hover:bg-fill/8"
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
                        s.done ? 'bg-success text-white' : 'bg-primary/12 text-primary',
                      )}
                    >
                      {s.done ? <Check className="h-[18px] w-[18px]" strokeWidth={2.5} /> : <Icon className="h-[18px] w-[18px]" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[0.9375rem] font-semibold">
                        <span className="text-muted-foreground">{i + 1}.</span> {s.title}
                      </span>
                      <span className="mt-0.5 block text-[0.8125rem] leading-snug text-muted-foreground">{s.text}</span>
                    </span>
                    <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                </li>
              );
            })}
          </ol>
        </Card>
      )}

      <section aria-label="Last 7 days" className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card className="rounded-3xl p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-[1.0625rem] font-semibold tracking-[-0.015em]">Messages</h2>
              <p className="text-[0.8125rem] text-muted-foreground">Last 7 days</p>
            </div>
            <Link href="/dashboard/analytics" className="text-[0.875rem] font-medium text-primary hover:underline">
              Analytics
            </Link>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Conversations" value={stats?.overview.totalConversations ?? '–'} />
            <Stat label="Handled by AI" value={stats?.overview.aiActiveChats ?? '–'} />
            <Stat label="Needed you" value={stats?.overview.humanHandoffs ?? '–'} />
            <Stat label="Off-topic blocked" value={stats?.overview.blockedMessages ?? '–'} />
          </div>
          <div className="-mx-1 mt-5">
            <Sparkline values={series} />
          </div>
        </Card>

        <Card className="flex flex-col rounded-3xl p-6">
          <h2 className="font-display text-[1.0625rem] font-semibold tracking-[-0.015em]">Leads</h2>
          <p className="text-[0.8125rem] text-muted-foreground">Last 7 days</p>
          <div className="mt-5 grid grid-cols-2 gap-4">
            <Stat label="New leads" value={stats?.overview.totalLeads ?? '–'} />
            <Stat
              label="Converted"
              value={stats?.overview.convertedLeads ?? '–'}
              sub={stats ? `${stats.overview.conversionRatePct}% conversion` : undefined}
            />
          </div>
          <div className="mt-auto pt-6">
            {(() => {
              const hot = stats?.leadsByScore.HOT ?? 0;
              const warm = stats?.leadsByScore.WARM ?? 0;
              const cold = stats?.leadsByScore.COLD ?? 0;
              const total = Math.max(1, hot + warm + cold);
              const parts = [
                { label: 'Hot', n: hot, cls: 'bg-destructive' },
                { label: 'Warm', n: warm, cls: 'bg-warning' },
                { label: 'Cold', n: cold, cls: 'bg-fill/35' },
              ];
              return (
                <>
                  <div className="flex h-2 gap-1 overflow-hidden rounded-full">
                    {parts.map((pt) => (
                      <div key={pt.label} className={cn('h-full rounded-full', pt.cls)} style={{ width: `${(pt.n / total) * 100}%` }} />
                    ))}
                  </div>
                  <div className="mt-2.5 flex gap-4 text-[0.8125rem] text-muted-foreground">
                    {parts.map((pt) => (
                      <span key={pt.label} className="inline-flex items-center gap-1.5">
                        <span className={cn('h-2 w-2 rounded-full', pt.cls)} />
                        {pt.label} <span className="font-medium text-foreground tabular-nums">{pt.n}</span>
                      </span>
                    ))}
                  </div>
                </>
              );
            })()}
          </div>
        </Card>
      </section>

      <ListGroup title="Notifications">
        {notifications.length === 0 ? (
          <div className="px-4 py-8 text-center text-[0.875rem] text-muted-foreground">
            You're all caught up. Handoffs and alerts will show up here.
          </div>
        ) : (
          notifications.slice(0, 8).map((n) => (
            <div key={n.id} className="flex items-start gap-3 px-4 py-3.5">
              <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.isRead ? 'bg-transparent' : 'bg-primary')} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <p className={cn('truncate text-[0.9375rem]', !n.isRead && 'font-semibold')}>{n.title}</p>
                  <span className="shrink-0 text-[0.75rem] text-muted-foreground">{relativeTime(n.createdAt)}</span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-[0.8125rem] text-muted-foreground">{n.body}</p>
              </div>
              {!n.isRead && (
                <Button variant="ghost" size="sm" onClick={() => void markRead(n.id)}>
                  Mark read
                </Button>
              )}
            </div>
          ))
        )}
      </ListGroup>
    </div>
  );
}
