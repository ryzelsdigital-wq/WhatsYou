'use client';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ContactTagsDto,
  ConversationDetailDto,
  ConversationSummaryDto,
  InboxAgentDto,
  InboxCountsDto,
  InboxRealtimeEvent,
  InboxView,
} from '@replymate/shared';
import {
  AlertCircle,
  ArrowDownUp,
  ArrowUp,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Clock3,
  FileText,
  Hand,
  ImageIcon,
  Inbox as InboxIcon,
  Loader2,
  Mail,
  MessagesSquare,
  Mic,
  MoonStar,
  MoreHorizontal,
  PanelRight,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  User,
  UserX,
  X,
} from 'lucide-react';
import { ContactPanel } from '@/components/inbox/contact-panel';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Menu } from '@/components/ui/menu';
import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/utils';
import { ApiError, apiFetch } from '@/lib/api-client';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

const VIEWS: Array<{ value: InboxView; label: string; icon: React.ComponentType<{ className?: string }>; count: keyof InboxCountsDto | null }> = [
  { value: 'all', label: 'All chats', icon: InboxIcon, count: 'all' },
  { value: 'needs_you', label: 'Needs you', icon: Hand, count: 'needsYou' },
  { value: 'unread', label: 'Unread', icon: Mail, count: 'unread' },
  { value: 'mine', label: 'Assigned to me', icon: User, count: 'mine' },
  { value: 'unassigned', label: 'Unassigned', icon: UserX, count: 'unassigned' },
  { value: 'ai', label: 'Assistant replying', icon: Bot, count: null },
  { value: 'closed', label: 'Closed', icon: CheckCircle2, count: 'closed' },
];

function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px)');
    const update = () => setWide(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return wide;
}

export default function InboxPage() {
  const [conversations, setConversations] = useState<ConversationSummaryDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileThread, setMobileThread] = useState(false);
  // Opened from Contacts with ?c=<conversationId>
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get('c');
    if (c) {
      setSelectedId(c);
      setMobileThread(true);
    }
  }, []);
  const [detail, setDetail] = useState<ConversationDetailDto | null>(null);
  const [view, setView] = useState<InboxView>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [counts, setCounts] = useState<InboxCountsDto | null>(null);
  const [agents, setAgents] = useState<InboxAgentDto[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [viewMenu, setViewMenu] = useState(false);
  const viewMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!viewMenu) return;
    const onDown = (e: MouseEvent) => {
      if (viewMenuRef.current && !viewMenuRef.current.contains(e.target as Node)) setViewMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewMenu(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [viewMenu]);

  const wide = useWide();
  const [panelOpen, setPanelOpen] = useState(true);
  const [drawer, setDrawer] = useState(false);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  const lastThreadKey = useRef<string>('');

  // Keep the newest message in view when the chat changes or a message arrives
  useEffect(() => {
    const el = threadRef.current;
    const key = detail ? `${detail.conversation.id}:${detail.messages.length}` : '';
    if (el && key !== lastThreadKey.current) el.scrollTop = el.scrollHeight;
    lastThreadKey.current = key;
  }, [detail]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const loadConversations = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ view, sort });
      if (tagFilter) qs.set('tag', tagFilter);
      if (debounced) qs.set('search', debounced);
      const list = await apiFetch<ConversationSummaryDto[]>(`/inbox/conversations?${qs.toString()}`);
      setConversations(list);
      setSelectedId((prev) => {
        if (prev) return prev;
        return window.matchMedia('(min-width: 768px)').matches ? (list[0]?.id ?? null) : null;
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your chats.');
    } finally {
      setLoadingList(false);
    }
  }, [view, sort, tagFilter, debounced]);

  const loadSide = useCallback(() => {
    apiFetch<InboxCountsDto>('/inbox/counts').then(setCounts).catch(() => {});
    apiFetch<ContactTagsDto>('/contacts/tags')
      .then((t) => setAllTags(t.tags.map((x) => x.tag)))
      .catch(() => {});
  }, []);

  const loadDetail = useCallback(async (conversationId: string, quiet = false) => {
    if (!quiet) setLoadingDetail(true);
    try {
      const data = await apiFetch<ConversationDetailDto>(`/inbox/conversations/${conversationId}`);
      setDetail(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load this chat.');
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const refreshAll = useCallback(() => {
    void loadConversations();
    loadSide();
    if (selectedId) void loadDetail(selectedId, true);
  }, [loadConversations, loadSide, loadDetail, selectedId]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);
  useEffect(() => {
    loadSide();
    apiFetch<InboxAgentDto[]>('/inbox/agents').then(setAgents).catch(() => {});
  }, [loadSide]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  // Real-time updates from the worker and API
  useEffect(() => {
    const source = new EventSource(`${API_BASE}/inbox/events`, { withCredentials: true });
    source.addEventListener('inbox', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as InboxRealtimeEvent;
        if (parsed.type === 'deleted' && parsed.conversationId === selectedId) setSelectedId(null);
        void loadConversations();
        loadSide();
        if (parsed.type !== 'deleted' && parsed.conversationId === selectedId) void loadDetail(parsed.conversationId, true);
      } catch {
        // Ignore malformed keepalive/event payload
      }
    });
    return () => source.close();
  }, [selectedId, loadConversations, loadDetail, loadSide]);

  const run = async (fn: () => Promise<unknown>, fallback: string) => {
    setError(null);
    setToggling(true);
    try {
      await fn();
      refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : fallback);
    } finally {
      setToggling(false);
    }
  };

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
      refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send your reply.');
    } finally {
      setSending(false);
    }
  }

  const takeOver = () =>
    run(
      () =>
        apiFetch(`/inbox/conversations/${selectedId}/handoff`, {
          method: 'POST',
          body: JSON.stringify({ reason: 'Taken over from the Inbox' }),
        }),
      'Could not take over this chat.',
    );
  const resumeAi = () => run(() => apiFetch(`/inbox/conversations/${selectedId}/resume-ai`, { method: 'POST' }), 'Could not turn the assistant back on.');
  const assign = (userId: string | null) =>
    run(() => apiFetch(`/inbox/conversations/${selectedId}/assign`, { method: 'PATCH', body: JSON.stringify({ userId }) }), 'Could not assign this chat.');
  const setClosed = (closed: boolean) =>
    run(async () => {
      await apiFetch(`/inbox/conversations/${selectedId}/closed`, { method: 'PATCH', body: JSON.stringify({ closed }) });
      if (closed && view !== 'closed') {
        setSelectedId(null);
        setMobileThread(false);
      }
    }, closed ? 'Could not close this chat.' : 'Could not reopen this chat.');

  async function handleDeleteChat() {
    if (!selectedId || !detail) return;
    const who = detail.conversation.customerName || `+${detail.conversation.phoneNumber}`;
    if (!window.confirm(`Delete the chat with ${who}? All messages in this chat are removed for good. The contact is kept.`)) return;
    setError(null);
    setDeleting(true);
    try {
      await apiFetch(`/inbox/conversations/${selectedId}`, { method: 'DELETE' });
      setDetail(null);
      setSelectedId(null);
      setMobileThread(false);
      refreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete the chat.');
    } finally {
      setDeleting(false);
    }
  }

  const conv = detail?.conversation;
  const title = (c: { customerName: string | null; phoneNumber: string }) => c.customerName || `+${c.phoneNumber}`;
  const currentView = VIEWS.find((v) => v.value === view)!;
  const showPanel = !!conv && wide && panelOpen;
  const agentName = useMemo(() => Object.fromEntries(agents.map((a) => [a.id, a.name])), [agents]);

  const panel = conv ? (
    <ContactPanel
      conv={conv}
      agents={agents}
      allTags={allTags}
      busy={toggling}
      onClose={wide ? () => setPanelOpen(false) : () => setDrawer(false)}
      onChanged={refreshAll}
      onError={setError}
      onTakeOver={() => void takeOver()}
      onResumeAi={() => void resumeAi()}
      onAssign={(id) => void assign(id)}
    />
  ) : null;

  return (
    <div className="flex h-[calc(100dvh-9.5rem)] min-h-[34rem] flex-col lg:h-[calc(100dvh-4.5rem)]">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <h1 className="large-title">Inbox</h1>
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
            'flex w-full min-w-0 flex-col border-r border-[hsl(var(--hairline))] md:w-[21rem] md:shrink-0',
            mobileThread && 'hidden md:flex',
          )}
        >
          <div className="space-y-2 p-3">
            <div className="relative" ref={viewMenuRef}>
              <button
                type="button"
                onClick={() => setViewMenu((v) => !v)}
                aria-expanded={viewMenu}
                className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-fill/10"
              >
                <currentView.icon className="h-4 w-4 text-muted-foreground" />
                <span className="text-[1rem] font-semibold">{currentView.label}</span>
                {currentView.count && counts && (
                  <span className="text-[0.875rem] tabular-nums text-muted-foreground">{counts[currentView.count]}</span>
                )}
                {tagFilter && (
                  <span className="inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-primary/12 px-2 py-0.5 text-[0.75rem] font-medium text-primary">
                    <Tag className="h-3 w-3 shrink-0" /> {tagFilter}
                  </span>
                )}
                <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
              {viewMenu && (
                <>
                  <div className="absolute left-0 right-0 top-full z-30 mt-1 bg-background ring-1 ring-[hsl(var(--hairline))] max-h-[26rem] overflow-y-auto rounded-2xl p-1.5 shadow-[0_16px_40px_-16px_hsl(var(--shadow-tint)/0.5)]">
                    {VIEWS.map((v) => (
                      <button
                        key={v.value}
                        type="button"
                        onClick={() => {
                          setView(v.value);
                          setViewMenu(false);
                          setSelectedId(null);
                        }}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[0.875rem] transition-colors hover:bg-fill/12',
                          view === v.value && 'bg-primary/10 font-medium text-primary',
                        )}
                      >
                        <v.icon className="h-4 w-4" />
                        <span className="flex-1">{v.label}</span>
                        {v.count && counts && (
                          <span className={cn('tabular-nums', view === v.value ? '' : 'text-muted-foreground')}>{counts[v.count]}</span>
                        )}
                      </button>
                    ))}
                    {allTags.length > 0 && (
                      <>
                        <p className="px-2.5 pb-1 pt-3 text-[0.75rem] font-medium text-muted-foreground">Tags</p>
                        {tagFilter && (
                          <button
                            type="button"
                            onClick={() => {
                              setTagFilter(null);
                              setViewMenu(false);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[0.875rem] hover:bg-fill/12"
                          >
                            <X className="h-4 w-4" /> Any tag
                          </button>
                        )}
                        {allTags.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => {
                              setTagFilter(t);
                              setViewMenu(false);
                              setSelectedId(null);
                            }}
                            className={cn(
                              'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[0.875rem] transition-colors hover:bg-fill/12',
                              tagFilter === t && 'bg-primary/10 font-medium text-primary',
                            )}
                          >
                            <Tag className="h-4 w-4" /> <span className="truncate">{t}</span>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="h-9 rounded-full pl-9"
                  placeholder="Search name, phone, tag"
                  aria-label="Search chats"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9 shrink-0"
                aria-label={sort === 'newest' ? 'Showing newest first' : 'Showing oldest first'}
                title={sort === 'newest' ? 'Newest first' : 'Oldest first'}
                onClick={() => setSort((s) => (s === 'newest' ? 'oldest' : 'newest'))}
              >
                <ArrowDownUp className={cn('h-4 w-4', sort === 'oldest' && 'text-primary')} />
              </Button>
            </div>
          </div>

          <div className="scroll-soft flex-1 overflow-y-auto px-2 pb-2">
            {loadingList ? (
              <div className="space-y-2 p-2" aria-busy="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-3 rounded-2xl p-2.5">
                    <div className="h-11 w-11 animate-pulse rounded-full bg-fill/15" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3 w-1/2 animate-pulse rounded bg-fill/15" />
                      <div className="h-3 w-3/4 animate-pulse rounded bg-fill/10" />
                    </div>
                  </div>
                ))}
              </div>
            ) : conversations.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-16 text-center">
                <MessagesSquare className="h-9 w-9 text-muted-foreground/50" />
                <p className="mt-3 text-[0.9375rem] font-medium">
                  {debounced || tagFilter ? 'No chats match' : view === 'needs_you' ? 'Nothing needs you' : view === 'closed' ? 'No closed chats' : 'No chats here'}
                </p>
                <p className="mt-1 text-[0.8125rem] text-muted-foreground">
                  {debounced || tagFilter
                    ? 'Try another search or tag.'
                    : view === 'needs_you'
                      ? 'Chats the assistant hands over to you appear here.'
                      : view === 'all'
                        ? 'When customers message your WhatsApp number, their chats appear here.'
                        : 'Chats appear here when they match this view.'}
                </p>
              </div>
            ) : (
              <ul className="space-y-0.5">
                {conversations.map((c) => {
                  const active = c.id === selectedId;
                  const unread = c.unreadCount > 0;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(c.id);
                          setMobileThread(true);
                        }}
                        className={cn(
                          'flex w-full items-start gap-3 rounded-2xl px-2.5 py-2.5 text-left transition-colors',
                          active ? 'bg-primary/12' : 'hover:bg-fill/8',
                        )}
                      >
                        <div className="relative mt-0.5">
                          <Avatar name={title(c)} size={44} />
                          {(c.mode === 'HUMAN' || c.aiMutedUntil) && (
                            <span
                              className={cn(
                                'absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full ring-2 ring-[hsl(var(--card))]',
                                c.mode === 'HUMAN' ? 'bg-warning' : 'bg-[hsl(240_5%_55%)]',
                              )}
                              title={c.mode === 'HUMAN' ? 'Needs you' : 'Assistant paused'}
                            >
                              {c.mode === 'HUMAN' ? <Hand className="h-2.5 w-2.5 text-white" /> : <MoonStar className="h-2.5 w-2.5 text-white" />}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className={cn('truncate text-[0.9375rem]', unread ? 'font-semibold' : 'font-medium')}>{title(c)}</span>
                            <span className={cn('shrink-0 text-[0.75rem] tabular-nums', unread ? 'font-medium text-primary' : 'text-muted-foreground')}>
                              {c.lastMessageAt ? shortTime(c.lastMessageAt) : ''}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <span className={cn('truncate text-[0.8125rem]', unread ? 'text-foreground/85' : 'text-muted-foreground')}>
                              {c.lastMessagePreview || `+${c.phoneNumber}`}
                            </span>
                            {unread && (
                              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[0.6875rem] font-semibold text-white tabular-nums">
                                {c.unreadCount}
                              </span>
                            )}
                          </div>
                          {(c.tags.length > 0 || c.assignedAgentId) && (
                            <div className="mt-1.5 flex min-w-0 items-center gap-1">
                              {c.tags.slice(0, 2).map((t) => (
                                <span key={t} className="max-w-[7rem] truncate rounded-full bg-fill/12 px-2 py-0.5 text-[0.6875rem] font-medium text-foreground/75">
                                  {t}
                                </span>
                              ))}
                              {c.tags.length > 2 && <span className="text-[0.6875rem] text-muted-foreground">+{c.tags.length - 2}</span>}
                              {c.assignedAgentId && (
                                <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[0.6875rem] text-muted-foreground" title="Assigned to">
                                  <User className="h-3 w-3" />
                                  {(c.assignedAgentName ?? agentName[c.assignedAgentId] ?? '').split(' ')[0]}
                                </span>
                              )}
                            </div>
                          )}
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
          {!conv || !detail ? (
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
              <div className="flex items-center gap-2.5 border-b border-[hsl(var(--hairline))] px-3 py-2.5 sm:px-4">
                <Button variant="ghost" size="icon" className="md:hidden" aria-label="Back to chats" onClick={() => setMobileThread(false)}>
                  <ChevronLeft />
                </Button>
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl text-left"
                  onClick={() => (wide ? setPanelOpen(true) : setDrawer(true))}
                  title="Contact details"
                >
                  <Avatar name={title(conv)} size={38} />
                  <div className="min-w-0">
                    <p className="truncate text-[0.9375rem] font-semibold leading-tight">{title(conv)}</p>
                    <p className="truncate text-[0.75rem] text-muted-foreground">
                      {conv.assignedAgentName ? `Assigned to ${conv.assignedAgentName}` : 'Unassigned'}
                      {conv.isClosed ? ' · Closed' : ''}
                    </p>
                  </div>
                </button>
                <div className="flex items-center gap-1">
                  {conv.mode === 'AI' && !conv.aiMutedUntil ? (
                    <Button variant="outline" size="sm" disabled={toggling} onClick={() => void takeOver()}>
                      <Hand /> <span className="hidden sm:inline">Take over</span>
                    </Button>
                  ) : (
                    <Button size="sm" disabled={toggling} onClick={() => void resumeAi()}>
                      <Sparkles /> <span className="hidden sm:inline">Let AI reply</span>
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={conv.isClosed ? 'Reopen chat' : 'Close chat'}
                    title={conv.isClosed ? 'Reopen chat' : 'Mark as done'}
                    disabled={toggling}
                    onClick={() => void setClosed(!conv.isClosed)}
                  >
                    {conv.isClosed ? <RotateCcw className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                  </Button>
                  <Button
                    variant={showPanel ? 'secondary' : 'ghost'}
                    size="icon"
                    aria-label="Contact details"
                    title="Contact details"
                    onClick={() => (wide ? setPanelOpen((v) => !v) : setDrawer(true))}
                  >
                    <PanelRight className="h-4 w-4" />
                  </Button>
                  <Menu
                    label="More"
                    trigger={
                      <span className="flex h-9 w-9 items-center justify-center">
                        {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-5 w-5" />}
                      </span>
                    }
                    items={[{ label: 'Delete chat', icon: Trash2, destructive: true, onSelect: () => void handleDeleteChat() }]}
                  />
                </div>
              </div>

              {(conv.mode === 'HUMAN' || conv.aiMutedUntil) && (
                <div className="px-4 pt-3">
                  {conv.mode === 'HUMAN' ? (
                    <div className="flex items-start gap-2 rounded-2xl bg-warning/12 px-3.5 py-2.5 text-[0.8125rem] text-[hsl(30_100%_32%)] dark:text-warning">
                      <Hand className="mt-[1px] h-4 w-4 shrink-0" />
                      <span>
                        <span className="font-semibold">You’re handling this chat.</span> The assistant won’t reply until you let it.
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl bg-fill/10 px-3.5 py-2.5 text-[0.8125rem]">
                      <MoonStar className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold">Assistant paused</span> after repeated off-topic messages. It starts again at{' '}
                        {new Date(conv.aiMutedUntil!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
                      </span>
                      <Button size="sm" variant="outline" disabled={toggling} onClick={() => void resumeAi()}>
                        Turn on now
                      </Button>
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
                    placeholder={conv.mode === 'AI' ? 'Write a reply (the assistant pauses)' : 'Write a reply'}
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
                  <Button type="submit" size="icon" aria-label="Send" className="h-9 w-9 shrink-0" disabled={sending || !replyText.trim()}>
                    {sending ? <Loader2 className="animate-spin" /> : <ArrowUp strokeWidth={2.5} />}
                  </Button>
                </div>
              </form>
            </>
          )}
        </section>

        {showPanel && <aside className="hidden w-[19rem] shrink-0 border-l border-[hsl(var(--hairline))] xl:block">{panel}</aside>}
      </div>

      {drawer && conv && !wide && (
        <div className="fixed inset-0 z-[100] flex justify-end bg-black/25 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && setDrawer(false)}>
          <div className="h-full w-full max-w-sm bg-background shadow-2xl sm:m-3 sm:h-[calc(100%-1.5rem)] sm:overflow-hidden sm:rounded-[1.375rem]">{panel}</div>
        </div>
      )}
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
