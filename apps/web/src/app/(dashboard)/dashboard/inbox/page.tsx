'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import type {
  ConversationDetailDto,
  ConversationSummaryDto,
  InboxRealtimeEvent,
} from '@replymate/shared';
import {
  AlertTriangle,
  Bot,
  Loader2,
  MessageSquare,
  Mic,
  RefreshCw,
  Search,
  Send,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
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
  const [detail, setDetail] = useState<ConversationDetailDto | null>(null);
  const [modeFilter, setModeFilter] = useState<'ALL' | 'HUMAN' | 'AI'>('ALL');
  const [search, setSearch] = useState('');

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [deleting, setDeleting] = useState(false);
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Live Inbox & Human Handoff</h1>
          <p className="text-sm text-muted-foreground">
            Monitor WhatsApp AI conversations, take over chats manually, or resume automated replies.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void loadConversations();
            if (selectedId) void loadDetail(selectedId);
          }}
        >
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="flex h-[74vh] flex-col lg:col-span-4">
          <CardHeader className="space-y-3 border-b pb-3">
            <div className="flex items-center gap-1.5">
              {(['ALL', 'HUMAN', 'AI'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setModeFilter(tab)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                    modeFilter === tab
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-slate-100 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab === 'ALL' ? 'All Chats' : tab === 'HUMAN' ? 'Needs Human' : 'AI Active'}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="Search name, phone, message..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </CardHeader>

          <CardContent className="flex-1 overflow-y-auto p-0">
            {loadingList ? (
              <p className="p-4 text-sm text-muted-foreground">Loading chats...</p>
            ) : conversations.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                No WhatsApp conversations match this filter yet.
              </div>
            ) : (
              <div className="divide-y">
                {conversations.map((conv) => {
                  const active = conv.id === selectedId;
                  const scoreCfg = SCORE_BADGE[conv.leadScore];
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => setSelectedId(conv.id)}
                      className={`w-full px-4 py-3 text-left transition-colors ${
                        active ? 'bg-primary/5' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">
                          {conv.customerName || `+${conv.phoneNumber}`}
                        </span>
                        <div className="flex items-center gap-1">
                          {conv.unreadCount > 0 && (
                            <Badge variant="default" className="px-1.5 py-0 text-[10px]">
                              {conv.unreadCount}
                            </Badge>
                          )}
                          <Badge variant={conv.mode === 'HUMAN' ? 'warning' : 'outline'}>
                            {conv.mode === 'HUMAN' ? 'Human' : 'AI'}
                          </Badge>
                        </div>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="truncate">+{conv.phoneNumber}</span>
                        <Badge variant={scoreCfg.variant} className="text-[10px]">
                          {scoreCfg.label}
                        </Badge>
                      </div>
                      {conv.lastMessagePreview && (
                        <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
                          {conv.lastMessagePreview}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="flex h-[74vh] flex-col lg:col-span-8">
          {!detail ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-muted-foreground">
              <MessageSquare className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">
                {loadingDetail
                  ? 'Loading conversation...'
                  : 'Select a WhatsApp chat from the left to inspect messages or reply.'}
              </p>
            </div>
          ) : (
            <>
              <CardHeader className="border-b pb-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      {detail.conversation.customerName || `+${detail.conversation.phoneNumber}`}
                      <Badge variant={detail.conversation.mode === 'HUMAN' ? 'warning' : 'default'}>
                        {detail.conversation.mode === 'HUMAN' ? 'Human Takeover' : 'AI Auto-Reply'}
                      </Badge>
                    </CardTitle>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      +{detail.conversation.phoneNumber} &bull; Lead: {detail.conversation.leadStatus}
                      {detail.conversation.leadCity ? ` • ${detail.conversation.leadCity}` : ''}
                      {detail.conversation.leadInterest
                        ? ` • ${detail.conversation.leadInterest}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {detail.conversation.mode === 'AI' ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={toggling}
                        onClick={() => void handleTakeOver()}
                      >
                        <UserCheck className="mr-1.5 h-4 w-4" />
                        Take Over
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        disabled={toggling}
                        onClick={() => void handleResumeAi()}
                      >
                        <Bot className="mr-1.5 h-4 w-4" />
                        Resume AI
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={deleting}
                      onClick={() => void handleDeleteChat()}
                      className="text-red-600 hover:bg-red-50 hover:text-red-700"
                      title="Delete this chat"
                    >
                      {deleting ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="mr-1.5 h-4 w-4" />
                      )}
                      Delete
                    </Button>
                  </div>
                </div>

                {detail.conversation.mode === 'HUMAN' && (
                  <div className="mt-2 flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      AI auto-replies are paused for this chat.
                      {detail.conversation.handoffReason
                        ? ` Reason: ${detail.conversation.handoffReason}`
                        : ''}
                    </span>
                  </div>
                )}
              </CardHeader>

              <CardContent className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-4">
                {detail.messages.map((msg) => {
                  const isInbound = msg.direction === 'INBOUND';
                  const isSystem = msg.senderType === 'SYSTEM';
                  if (isSystem) {
                    return (
                      <div key={msg.id} className="flex justify-center">
                        <div className="max-w-md rounded-md border bg-white px-3 py-1.5 text-center text-xs text-muted-foreground">
                          {msg.content}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isInbound ? 'justify-start' : 'justify-end'}`}
                    >
                      <div
                        className={`max-w-[78%] rounded-xl px-3.5 py-2.5 text-sm shadow-sm ${
                          isInbound
                            ? 'border bg-white text-slate-900'
                            : msg.senderType === 'HUMAN_AGENT'
                              ? 'bg-slate-900 text-white'
                              : 'bg-emerald-600 text-white'
                        }`}
                      >
                        <div className="mb-1 flex items-center gap-2 text-[11px] opacity-80">
                          <span>
                            {isInbound
                              ? detail.conversation.customerName || 'Customer'
                              : msg.senderType === 'HUMAN_AGENT'
                                ? msg.senderUserName || 'Human Agent'
                                : 'AI Agent'}
                          </span>
                          {msg.messageType === 'AUDIO' && (
                            <span className="inline-flex items-center gap-0.5 font-medium">
                              <Mic className="h-3 w-3" /> Voice Note
                            </span>
                          )}
                        </div>
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                        <div className="mt-1.5 flex flex-wrap items-center justify-end gap-2 text-[10px] opacity-75">
                          {msg.confidenceScore !== null && (
                            <span>{Math.round(msg.confidenceScore * 100)}% conf</span>
                          )}
                          {!isInbound && <span>{msg.status}</span>}
                          <span>
                            {new Date(msg.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </CardContent>

              <form onSubmit={handleSendReply} className="flex gap-2 border-t bg-card p-3">
                <Input
                  placeholder="Type a human reply (automatically pauses AI for this chat)..."
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                />
                <Button type="submit" disabled={sending || !replyText.trim()}>
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <Send className="mr-1.5 h-4 w-4" />
                      Send
                    </>
                  )}
                </Button>
              </form>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
