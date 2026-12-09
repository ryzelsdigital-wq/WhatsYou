'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { HandoffKind, HandoffLogDto, HandoffLogListDto } from '@replymate/shared';
import {
  AlertTriangle,
  BellOff,
  BellRing,
  Bot,
  CheckCircle2,
  Clock3,
  FileImage,
  Hand,
  Lightbulb,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  SearchX,
  Sparkles,
  Workflow,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconTile } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

type Tone = 'blue' | 'green' | 'orange' | 'indigo' | 'pink' | 'gray' | 'teal' | 'purple' | 'yellow';

const KINDS: Record<HandoffKind, { label: string; icon: React.ComponentType<{ className?: string }>; tone: Tone; tip?: string }> = {
  LOW_CONFIDENCE: {
    label: 'Assistant wasn’t sure',
    icon: Bot,
    tone: 'orange',
    tip: 'Add this answer to Knowledge (an FAQ works well), or lower “Confidence needed to reply” in the Advanced tab.',
  },
  NO_ANSWER: {
    label: 'No answer in Knowledge',
    icon: SearchX,
    tone: 'pink',
    tip: 'Add this answer to Knowledge as an FAQ so the assistant can reply next time.',
  },
  AI_HANDOFF: { label: 'Assistant asked for a person', icon: Hand, tone: 'teal', tip: 'Usually the customer asked for a person, or wanted something only your team can do.' },
  VOICE_NOTE: { label: 'Voice note', icon: Mic, tone: 'purple', tip: 'Voice notes always go to your team, so they cost no AI.' },
  MEDIA: { label: 'Picture without text', icon: FileImage, tone: 'indigo' },
  FLOW: { label: 'Chosen in a flow', icon: Workflow, tone: 'green' },
  FLOW_TIMER: { label: 'Flow follow-up', icon: Clock3, tone: 'green' },
  TEAM: { label: 'Team took over', icon: Hand, tone: 'gray' },
};

function when(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }),
    time: d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
  };
}

function AlertLine({ item }: { item: HandoffLogDto }) {
  const map = {
    SENT: { icon: BellRing, text: 'Alert sent to your WhatsApp', cls: 'text-[hsl(135_60%_30%)] dark:text-success' },
    QUEUED: { icon: Loader2, text: 'Alert waiting to send', cls: 'text-muted-foreground' },
    FAILED: { icon: XCircle, text: 'Alert not sent', cls: 'text-destructive' },
    NO_NUMBER: { icon: BellOff, text: 'No alert: add your number in Alerts', cls: 'text-[hsl(30_100%_34%)] dark:text-warning' },
    NOT_NEEDED: { icon: CheckCircle2, text: 'No alert needed', cls: 'text-muted-foreground' },
  }[item.alertStatus];
  const Icon = map.icon;
  return (
    <div className="space-y-1">
      <p className={cn('flex items-center gap-1.5 text-[0.8125rem] font-medium', map.cls)}>
        <Icon className={cn('h-4 w-4 shrink-0', item.alertStatus === 'QUEUED' && 'animate-spin')} />
        {map.text}
      </p>
      {item.alertNote && (
        <p className="flex items-start gap-1.5 text-[0.75rem] leading-snug text-muted-foreground">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
          {item.alertNote}
        </p>
      )}
    </div>
  );
}

export function AssistantDebugging({
  onAddFaq,
  onAddImprovement,
}: {
  onAddFaq?: (question: string) => void;
  onAddImprovement?: () => void;
} = {}) {
  const [data, setData] = useState<HandoffLogListDto | null>(null);
  const [kind, setKind] = useState<HandoffKind | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (cursor?: string) => {
      const qs = new URLSearchParams({ limit: '30' });
      if (kind) qs.set('kind', kind);
      if (cursor) qs.set('cursor', cursor);
      try {
        const res = await apiFetch<HandoffLogListDto>(`/assistant-debug/handoffs?${qs.toString()}`);
        setData((prev) => (cursor && prev ? { ...res, items: [...prev.items, ...res.items] } : res));
        setError(null);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Could not load the log.');
      }
    },
    [kind],
  );

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const total = data ? Object.values(data.lastWeek).reduce((s, n) => s + (n ?? 0), 0) : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[1.0625rem] font-semibold">Why chats went to your team</h2>
          <p className="mt-0.5 max-w-xl text-[0.875rem] text-muted-foreground">
            Every time the assistant stops and passes a chat to a person, it’s listed here with the reason and whether you got an alert. Kept for 30
            days.
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        >
          <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} /> Refresh
        </Button>
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      {data && !data.alertPhoneSet && (
        <Notice tone="warning">You haven’t added your WhatsApp number in Alerts, so you don’t get a message when a chat needs you.</Notice>
      )}
      {data?.alertPhoneIsBusinessNumber && (
        <Notice tone="warning">
          Your alert number is the same number the assistant runs on. WhatsApp puts those alerts in your own “Message yourself” chat without a
          notification, so they’re easy to miss. Use a different number in Alerts, like your personal WhatsApp.
        </Notice>
      )}

      {data && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setKind(null)}
            className={cn(
              'rounded-full px-3.5 py-1.5 text-[0.8125rem] font-medium transition-colors',
              kind === null ? 'bg-primary text-primary-foreground' : 'glass hover:bg-fill/10',
            )}
          >
            Last 7 days <span className="tabular-nums opacity-80">{total}</span>
          </button>
          {(Object.keys(KINDS) as HandoffKind[])
            .filter((k) => data.lastWeek[k] || kind === k)
            .map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(kind === k ? null : k)}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-[0.8125rem] font-medium transition-colors',
                  kind === k ? 'bg-primary text-primary-foreground' : 'glass hover:bg-fill/10',
                )}
              >
                {KINDS[k].label} <span className="tabular-nums opacity-70">{data.lastWeek[k] ?? 0}</span>
              </button>
            ))}
        </div>
      )}

      {!data ? (
        <div className="flex justify-center py-14">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : data.items.length === 0 ? (
        <div className="glass flex flex-col items-center rounded-[1.375rem] px-6 py-12 text-center">
          <IconTile icon={CheckCircle2} tone="green" />
          <p className="mt-3 text-[1rem] font-semibold">Nothing here yet</p>
          <p className="mt-1 max-w-sm text-[0.875rem] text-muted-foreground">When the assistant passes a chat to your team, you’ll see why here.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {data.items.map((item) => {
            const meta = KINDS[item.kind] ?? KINDS.LOW_CONFIDENCE;
            const t = when(item.createdAt);
            const who = item.contactName || (item.phoneNumber ? `+${item.phoneNumber}` : 'Customer');
            return (
              <li key={item.id} className="glass rounded-[1.25rem] p-4 sm:p-5">
                <div className="flex flex-wrap items-start gap-3">
                  <IconTile icon={meta.icon} tone={meta.tone} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-[0.9375rem] font-semibold">{meta.label}</span>
                      <span className="text-[0.8125rem] text-muted-foreground">
                        {t.date}, {t.time}
                      </span>
                    </div>
                    <Link href={`/dashboard/inbox?c=${item.conversationId}`} className="text-[0.875rem] font-medium text-primary hover:underline">
                      {who}
                      {item.contactName && item.phoneNumber ? <span className="font-normal text-muted-foreground"> · +{item.phoneNumber}</span> : null}
                    </Link>
                  </div>
                  <div className="w-full sm:w-auto sm:max-w-[16rem]">
                    <AlertLine item={item} />
                  </div>
                </div>

                <div className="mt-3 space-y-2.5 sm:pl-[3.25rem]">
                  {item.question && (
                    <div className="rounded-2xl bg-fill/8 px-3.5 py-2.5">
                      <p className="text-[0.75rem] text-muted-foreground">Customer said</p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[0.875rem]">{item.question}</p>
                    </div>
                  )}
                  <p className="text-[0.875rem] leading-snug">
                    <span className="text-muted-foreground">What happened: </span>
                    {item.reason}
                  </p>
                  {(item.confidence !== null || item.sourcesFound !== null) && (
                    <div className="flex flex-wrap gap-2 text-[0.75rem]">
                      {item.confidence !== null && (
                        <span className="rounded-full bg-fill/10 px-2.5 py-1">Assistant was {Math.round(item.confidence * 100)}% sure</span>
                      )}
                      {item.sourcesFound !== null && (
                        <span className={cn('rounded-full px-2.5 py-1', item.sourcesFound === 0 ? 'bg-destructive/10 text-destructive' : 'bg-fill/10')}>
                          {item.sourcesFound === 0
                            ? 'Nothing matched in Knowledge'
                            : `${item.sourcesFound} Knowledge ${item.sourcesFound === 1 ? 'match' : 'matches'}`}
                          {item.topScore !== null && item.sourcesFound > 0 ? `, best ${Math.round(item.topScore * 100)}%` : ''}
                        </span>
                      )}
                    </div>
                  )}
                  {item.question && item.kind !== 'TEAM' && item.kind !== 'VOICE_NOTE' && item.kind !== 'MEDIA' && (onAddFaq || onAddImprovement) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {onAddFaq && (
                        <Button size="sm" variant="outline" onClick={() => onAddFaq(item.question!)}>
                          <Plus className="h-4 w-4" /> Add as FAQ
                        </Button>
                      )}
                      {onAddImprovement && (
                        <Button size="sm" variant="ghost" onClick={onAddImprovement}>
                          <Sparkles className="h-4 w-4" /> Add an improvement
                        </Button>
                      )}
                    </div>
                  )}
                  {meta.tip && (
                    <p className="flex items-start gap-1.5 text-[0.75rem] leading-snug text-muted-foreground">
                      <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                      {meta.tip}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {data?.nextCursor && (
        <div className="flex justify-center">
          <Button
            variant="ghost"
            disabled={loadingMore}
            onClick={async () => {
              setLoadingMore(true);
              await load(data.nextCursor!);
              setLoadingMore(false);
            }}
          >
            {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />} Show older
          </Button>
        </div>
      )}
    </div>
  );
}
