'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import type {
  ConversationDetailDto,
  ConversationSummaryDto,
  InboxRealtimeEvent,
} from '@replymate/shared';
import {
  AlertCircle,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronLeft,
  Clock3,
  Hand,
  ImageIcon,
  Loader2,
  MessagesSquare,
  Mic,
  RefreshCw,
  Search,
  Sparkles,
  Trash2, FileText } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { Notice } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { cn } from '@/lib/utils';
import { ApiError, apiFetch } from '@/lib/api-client';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

const SCORE_BADGE: Record<
  ConversationSummaryDto['leadScore'],
  { label: string; variant: 'destructive' | 'warning' | 'secondary' }
> = {
  HOT: { label: 'Hot', variant: 'destructive' },
  WARM: { label: 'Warm', variant: 'warning' },
  COLD: { label: 'Cold', variant: 'secondary' },
};

export default function InboxPage() {
  const [conversations, setConversations] = useState<ConversationSummaryDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Opened from Contacts with ?c=<conversationId>
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get('c');
    if (c) setSelectedId(c);
  }, []);
  const [detail, setDetail] = useState<ConversationDetailDto | null>(null);
  const [modeFilter, setModeFilter] = useState<'ALL' | 'HUMAN' | 'AI'>('ALL');
  const [search, setSearch] = useState('');

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [mobileThread, setMobileThread] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  // Keep the newest message in view
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [detail]);
  const [error, setError] = useState<string | null>(null);

  const loadConversations = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (modeFilter !== 'ALL') qs.set('mode', modeFilter);
      if (search.trim()) qs.set('search', search.trim());
      const list = await apiFetch<ConversationSummaryDto[]>(
        `/inbox/conversations?${qs.toString()}`,
      );
      setConversations(list);
      setSelectedId((prev) => {
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load inbox conversations.');
    } finally {
      setLoadingList(false);
    }
  }, [modeFilter, search]);

  const loadDetail = useCallback(async (conversationId: string) => {
    setLoadingDetail(true);
    try {
      const data = await apiFetch<ConversationDetailDto>(
        `/inbox/conversations/${conversationId}`,
      );
      setDetail(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load conversation thread.');
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  // Real-time SSE updates from Worker + API Inbox events
  useEffect(() => {
    const source = new EventSource(`${API_BASE}/inbox/events`, { withCredentials: true });
    source.addEventListener('inbox', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as InboxRealtimeEvent;
        if (parsed.type === 'deleted' && parsed.conversationId === selectedId) {
          setSelectedId(null);
        }
        void loadConversations();
        if (parsed.type !== 'deleted' && parsed.conversationId === selectedId) {
          void loadDetail(parsed.conversationId);
        }
      } catch {
        // Ignore malformed keepalive/event payload
      }
    });
    return () => {
      source.close();
    };
  }, [selectedId, loadConversations, loadDetail]);

  async function handleSendReply(e: FormEvent) {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    setError(null);
    setSending(true);
    try {
      await apiFetch(`/inbox/conversations/${selectedId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text: replyText.trim() }),
      });
      setReplyText('');
      await Promise.all([loadConversations(), loadDetail(selectedId)]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send reply.');
    } finally {
      setSending(false);
    }
  }

  async function handleTakeOver() {
    if (!selectedId) return;
    setError(null);
    setToggling(true);
    try {
      await apiFetch(`/inbox/conversations/${selectedId}/handoff`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Agent took over manually from Inbox' }),
      });
      await Promise.all([loadConversations(), loadDetail(selectedId)]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to switch to human mode.');
    } finally {
      setToggling(false);
    }
  }

  async function handleDeleteChat() {
    if (!selectedId || !detail) return;
    const who = detail.conversation.customerName || `+${detail.conversation.phoneNumber}`;
    const ok = window.confirm(
      `Delete the chat with ${who}? All messages in this chat will be permanently removed. The lead is kept.`,
    );
    if (!ok) return;
    setError(null);
    setDeleting(true);
    try {
      await apiFetch(`/inbox/conversations/${selectedId}`, { method: 'DELETE' });
      setDetail(null);
      setSelectedId(null);
      await loadConversations();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete the chat.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleResumeAi() {
    if (!selectedId) return;
    setError(null);
    setToggling(true);
    try {
      await apiFetch(`/inbox/conversations/${selectedId}/resume-ai`, { method: 'POST' });
      await Promise.all([loadConversations(), loadDetail(selectedId)]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to resume AI replies.');
    } finally {
      setToggling(false);
    }
  }

  const filtered = conversations;
  const conv = detail?.conversation;
  const title = (c: { customerName: string | null; phoneNumber: string }) => c.customerName || `+${c.phoneNumber}`;

  return (
    <div className="flex h-[calc(100dvh-9.5rem)] min-h-[34rem] flex-col lg:h-[calc(100dvh-4.5rem)]">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <h1 className="large-title">Inbox</h1>
        <div className="flex items-center gap-2">
          <Segmented
            aria-label="Filter chats"
            value={modeFilter}
            onChange={setModeFilter}
            options={[
              { value: 'ALL', label: 'All' },
              { value: 'HUMAN', label: 'Needs you' },
              { value: 'AI', label: 'AI' },
            ]}
          />
          <Button
            variant="outline"
            size="icon"
            aria-label="Refresh"
            onClick={() => {
              void loadConversations();
              if (selectedId) void loadDetail(selectedId);
            }}
          >
            <RefreshCw />
          </Button>
        </div>
      </header>

      {error && (
        <Notice tone="error" className="mb-3">
          {error}
        </Notice>
      )}

      <div className="glass flex min-h-0 flex-1 overflow-hidden rounded-3xl">
        {/* Chat list */}
        <aside
          className={cn(
            'flex w-full min-w-0 flex-col border-r border-[hsl(var(--hairline))] md:w-[22rem] md:shrink-0',
            mobileThread && 'hidden md:flex',
          )}
        >
          <div className="p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-9 rounded-full pl-9"
                placeholder="Search"
                aria-label="Search chats by name or phone"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="scroll-soft flex-1 overflow-y-auto px-2 pb-2">
            {loadingList ? (
              <div className="space-y-2 p-2" aria-busy="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-3 rounded-2xl p-2.5">
                    <div className="h-12 w-12 animate-pulse rounded-full bg-fill/15" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3 w-1/2 animate-pulse rounded bg-fill/15" />
                      <div className="h-3 w-3/4 animate-pulse rounded bg-fill/10" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-16 text-center">
                <MessagesSquare className="h-9 w-9 text-muted-foreground/50" />
                <p className="mt-3 text-[0.9375rem] font-medium">
                  {modeFilter === 'HUMAN' ? 'Nothing needs you' : 'No chats yet'}
                </p>
                <p className="mt-1 text-[0.8125rem] text-muted-foreground">
                  {modeFilter === 'HUMAN'
                    ? 'Chats the assistant hands over to you will appear here.'
                    : 'When customers message your WhatsApp number, their chats appear here.'}
                </p>
              </div>
            ) : (
              <ul className="space-y-0.5">
                {filtered.map((c) => {
                  const active = c.id === selectedId;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(c.id);
                          setMobileThread(true);
                        }}
                        className={cn(
                          'flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition-colors',
                          active ? 'bg-primary/12' : 'hover:bg-fill/8',
                        )}
                      >
                        <div className="relative">
                          <Avatar name={title(c)} size={48} />
                          {c.mode === 'HUMAN' && (
                            <span
                              className="absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-warning ring-2 ring-[hsl(var(--card))]"
                              title="Needs you"
                            >
                              <Hand className="h-2.5 w-2.5 text-white" />
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className={cn('truncate text-[0.9375rem]', c.unreadCount > 0 ? 'font-semibold' : 'font-medium')}>
                              {title(c)}
                            </span>
                            <span className={cn('shrink-0 text-[0.75rem] tabular-nums', c.unreadCount > 0 ? 'font-medium text-primary' : 'text-muted-foreground')}>
                              {c.lastMessageAt ? shortTime(c.lastMessageAt) : ''}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <span className="truncate text-[0.8125rem] text-muted-foreground">
                              {c.lastMessagePreview || `+${c.phoneNumber}`}
                            </span>
                            {c.unreadCount > 0 && (
                              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[0.6875rem] font-semibold text-white tabular-nums">
                                {c.unreadCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Thread */}
        <section className={cn('flex min-w-0 flex-1 flex-col', !mobileThread && 'hidden md:flex')}>
          {!conv ? (
            <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
              {loadingDetail ? (
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              ) : (
                <>
                  <div className="flex h-16 w-16 items-center justify-center rounded-[1.25rem] bg-primary/10 text-primary">
                    <MessagesSquare className="h-8 w-8" />
                  </div>
                  <p className="mt-4 text-[1.0625rem] font-semibold">Pick a chat</p>
                  <p className="mt-1 max-w-[34ch] text-[0.875rem] text-muted-foreground">
                    Read what customers said, see how the assistant replied, and step in whenever you want.
                  </p>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-[hsl(var(--hairline))] px-4 py-3">
                <Button variant="ghost" size="icon" className="md:hidden" aria-label="Back to chats" onClick={() => setMobileThread(false)}>
                  <ChevronLeft />
                </Button>
                <Avatar name={title(conv)} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-[1rem] font-semibold leading-tight">{title(conv)}</p>
                    <Badge variant={SCORE_BADGE[conv.leadScore].variant}>{SCORE_BADGE[conv.leadScore].label}</Badge>
                  </div>
                  <p className="truncate text-[0.8125rem] text-muted-foreground">
                    +{conv.phoneNumber}
                    {conv.leadCity ? `, ${conv.leadCity}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {conv.mode === 'AI' ? (
                    <Button variant="outline" size="sm" disabled={toggling} onClick={() => void handleTakeOver()}>
                      <Hand />
                      Take over
                    </Button>
                  ) : (
                    <Button size="sm" disabled={toggling} onClick={() => void handleResumeAi()}>
                      <Sparkles />
                      Let AI reply
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Delete chat"
                    title="Delete chat"
                    disabled={deleting}
                    onClick={() => void handleDeleteChat()}
                    className="text-destructive hover:bg-destructive/10"
                  >
                    {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />}
                  </Button>
                </div>
              </div>

              {(conv.mode === 'HUMAN' || conv.leadSummary) && (
                <div className="space-y-2 px-4 pt-3">
                  {conv.mode === 'HUMAN' && (
                    <div className="flex items-start gap-2 rounded-2xl bg-warning/12 px-3.5 py-2.5 text-[0.8125rem] text-[hsl(30_100%_32%)] dark:text-warning">
                      <Hand className="mt-[1px] h-4 w-4 shrink-0" />
                      <span>
                        <span className="font-semibold">You're handling this chat.</span> The assistant won't reply until you let it.
                        {conv.handoffReason ? ` Reason: ${conv.handoffReason}` : ''}
                      </span>
                    </div>
                  )}
                  {conv.leadSummary && (
                    <div className="flex items-start gap-2 rounded-2xl bg-fill/8 px-3.5 py-2.5 text-[0.8125rem] text-muted-foreground">
                      <Sparkles className="mt-[1px] h-4 w-4 shrink-0 text-primary" />
                      <span>{conv.leadSummary}</span>
                    </div>
                  )}
                </div>
              )}

              <div ref={threadRef} className="scroll-soft flex-1 space-y-1 overflow-y-auto px-4 py-4 sm:px-6">
                {detail.messages.map((msg, idx) => {
                  const prev = detail.messages[idx - 1];
                  const showDay = !prev || dayKey(prev.createdAt) !== dayKey(msg.createdAt);
                  const inbound = msg.direction === 'INBOUND';
                  const sameSender = prev && !showDay && prev.direction === msg.direction && prev.senderType === msg.senderType;
                  const isAi = msg.senderType === 'AI';
                  const isHuman = msg.senderType === 'HUMAN_AGENT';
                  return (
                    <div key={msg.id}>
                      {showDay && (
                        <div className="my-3 flex justify-center">
                          <span className="rounded-full bg-fill/12 px-3 py-1 text-[0.75rem] font-medium text-muted-foreground">
                            {dayLabel(msg.createdAt)}
                          </span>
                        </div>
                      )}
                      <div className={cn('flex', inbound ? 'justify-start' : 'justify-end', !sameSender && 'pt-2')}>
                        <div className={cn('flex max-w-[min(78%,34rem)] flex-col', inbound ? 'items-start' : 'items-end')}>
                          {!sameSender && !inbound && (
                            <span className="mb-1 inline-flex items-center gap-1 px-1 text-[0.6875rem] font-medium text-muted-foreground">
                              {isAi ? (
                                <>
                                  <Sparkles className="h-3 w-3 text-primary" /> Assistant
                                </>
                              ) : isHuman ? (
                                msg.senderUserName || 'You'
                              ) : (
                                'System'
                              )}
                            </span>
                          )}
                          <div
                            className={cn(
                              'rounded-[1.25rem] px-3.5 py-2 text-[0.9375rem] leading-[1.4] shadow-bubble',
                              inbound && 'bg-[hsl(var(--bubble-in))] text-foreground',
                              inbound && !sameSender && 'rounded-bl-[0.4rem]',
                              isAi && 'bg-[hsl(var(--bubble-out))] text-[hsl(var(--bubble-out-fg))]',
                              !inbound && !isAi && 'bg-[hsl(240_3%_24%)] text-white dark:bg-[hsl(240_3%_32%)]',
                              !inbound && !sameSender && 'rounded-br-[0.4rem]',
                            )}
                          >
                            {msg.messageType === 'AUDIO' ? (
                              <div className="space-y-1">
                                <span className={cn('inline-flex items-center gap-1.5 text-[0.8125rem] font-medium', inbound ? 'text-primary' : '')}>
                                  <Mic className="h-3.5 w-3.5" /> Voice message
                                </span>
                                {msg.transcript && <p className="italic opacity-90">“{msg.transcript}”</p>}
                              </div>
                            ) : msg.messageType === 'IMAGE' ? (
                              <span className="inline-flex items-center gap-1.5">
                                <ImageIcon className="h-4 w-4" /> {msg.content || 'Photo'}
                              </span>
                            ) : msg.messageType === 'DOCUMENT' || msg.messageType === 'VIDEO' ? (
                              <span className="inline-flex items-center gap-1.5 break-all">
                                <FileText className="h-4 w-4 shrink-0" /> {msg.content || 'File'}
                              </span>
                            ) : (
                              <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                            )}
                            <span
                              className={cn(
                                'float-right ml-2.5 mt-1.5 inline-flex translate-y-0.5 items-center gap-0.5 text-[0.6875rem] tabular-nums',
                                inbound ? 'text-muted-foreground' : 'text-white/75',
                              )}
                            >
                              {new Date(msg.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                              {!inbound && <DeliveryTicks status={msg.status} />}
                            </span>
                          </div>
                          {msg.status === 'FAILED' && (
                            <span className="mt-1 px-1 text-[0.75rem] text-destructive">Not delivered{msg.errorMessage ? `: ${msg.errorMessage}` : ''}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <form onSubmit={handleSendReply} className="px-3 pb-3 pt-1 sm:px-4 sm:pb-4">
                <div className="field flex items-end gap-2 rounded-[1.4rem] py-1.5 pl-4 pr-1.5">
                  <textarea
                    rows={1}
                    aria-label="Message"
                    placeholder={conv.mode === 'AI' ? 'Write a reply. The assistant pauses for this chat.' : 'Write a reply'}
                    className="max-h-32 min-h-[2.25rem] flex-1 resize-none bg-transparent py-2 text-[0.9375rem] leading-[1.35] outline-none placeholder:text-muted-foreground/75"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                  <Button
                    type="submit"
                    size="icon"
                    aria-label="Send"
                    className="h-9 w-9 shrink-0"
                    disabled={sending || !replyText.trim()}
                  >
                    {sending ? <Loader2 className="animate-spin" /> : <ArrowUp strokeWidth={2.5} />}
                  </Button>
                </div>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function dayKey(iso: string): string {
  return new Date(iso).toDateString();
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

function shortTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const diffDays = (now.getTime() - d.getTime()) / 86_400_000;
  if (diffDays < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** WhatsApp-style delivery state for outgoing messages. */
function DeliveryTicks({ status }: { status: ConversationDetailDto['messages'][number]['status'] }) {
  if (status === 'QUEUED') return <Clock3 className="ml-0.5 h-3 w-3" aria-label="Sending" />;
  if (status === 'FAILED') return <AlertCircle className="ml-0.5 h-3 w-3 text-red-200" aria-label="Failed" />;
  if (status === 'SENT') return <Check className="ml-0.5 h-3.5 w-3.5" aria-label="Sent" />;
  return (
    <CheckCheck
      className={cn('ml-0.5 h-3.5 w-3.5', status === 'READ' && 'text-[#9be7ff]')}
      aria-label={status === 'READ' ? 'Read' : 'Delivered'}
    />
  );
}
