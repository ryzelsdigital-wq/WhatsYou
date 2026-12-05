'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { WhatsAppRealtimeEvent, WhatsAppSessionDto } from '@replymate/shared';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  LogOut,
  MessageCircle,
  QrCode,
  RefreshCw,
  Send,
  Smartphone,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiFetch } from '@/lib/api-client';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

const STATUS_BADGE: Record<
  WhatsAppSessionDto['status'],
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'warning' }
> = {
  CONNECTED: { label: 'Connected', variant: 'default' },
  QR_PENDING: { label: 'Scan QR Code', variant: 'warning' },
  CONNECTING: { label: 'Connecting...', variant: 'secondary' },
  DISCONNECTED: { label: 'Disconnected', variant: 'secondary' },
  LOGGED_OUT: { label: 'Logged Out', variant: 'destructive' },
};

export default function WhatsAppConnectionPage() {
  const [session, setSession] = useState<WhatsAppSessionDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedJid, setSelectedJid] = useState('');
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const fetchSession = useCallback(async () => {
    try {
      const data = await apiFetch<WhatsAppSessionDto>('/whatsapp/session');
      setSession(data);
      setError(null);
      if (data.recentContacts[0] && !selectedJid) {
        setSelectedJid(data.recentContacts[0].remoteJid);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load WhatsApp session.');
    } finally {
      setLoading(false);
    }
  }, [selectedJid]);

  useEffect(() => {
    void fetchSession();
  }, [fetchSession]);

  useEffect(() => {
    const source = new EventSource(`${API_BASE}/whatsapp/events`, {
      withCredentials: true,
    });

    source.addEventListener('whatsapp', (evt) => {
      try {
        const parsed = JSON.parse((evt as MessageEvent).data) as WhatsAppRealtimeEvent;
        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            status: parsed.status,
            qrCode: parsed.qrCode !== undefined ? parsed.qrCode ?? null : prev.qrCode,
            qrExpiresAt:
              parsed.qrExpiresAt !== undefined ? parsed.qrExpiresAt ?? null : prev.qrExpiresAt,
            phoneNumber:
              parsed.phoneNumber !== undefined ? parsed.phoneNumber ?? null : prev.phoneNumber,
            pushName: parsed.pushName !== undefined ? parsed.pushName ?? null : prev.pushName,
            disconnectReason:
              parsed.reason !== undefined ? parsed.reason ?? null : prev.disconnectReason,
          };
        });
        if (parsed.status === 'CONNECTED') {
          void fetchSession();
        }
      } catch {
        // Ignore malformed keepalive or JSON event
      }
    });

    return () => {
      source.close();
    };
  }, [fetchSession]);

  // Polling fallback while awaiting QR generation, QR scan, or post-scan handshake
  useEffect(() => {
    if (!session || (session.status !== 'CONNECTING' && session.status !== 'QR_PENDING')) {
      return;
    }
    const poll = setInterval(() => {
      void fetchSession();
    }, 2500);
    return () => clearInterval(poll);
  }, [session?.status, fetchSession]);

  // Countdown tick for displayed QR expiration
  useEffect(() => {
    if (session?.status !== 'QR_PENDING' || !session.qrExpiresAt) {
      return;
    }
    setNowMs(Date.now());
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [session?.status, session?.qrExpiresAt]);

  async function handleConnect() {
    setError(null);
    setNotice(null);
    setActionBusy(true);
    try {
      await apiFetch('/whatsapp/connect', { method: 'POST' });
      setSession((prev) => (prev ? { ...prev, status: 'CONNECTING', qrCode: null } : prev));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not start WhatsApp connection.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleLogout() {
    if (!window.confirm('Disconnect WhatsApp and delete stored session credentials?')) {
      return;
    }
    setError(null);
    setNotice(null);
    setActionBusy(true);
    try {
      await apiFetch('/whatsapp/logout', { method: 'POST' });
      setNotice('Logout requested. Credentials will be wiped cleanly.');
      setTimeout(() => void fetchSession(), 800);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to log out WhatsApp.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleSendReply(e: FormEvent) {
    e.preventDefault();
    if (!selectedJid || !replyText.trim()) return;
    setError(null);
    setNotice(null);
    setSending(true);
    try {
      await apiFetch('/whatsapp/messages', {
        method: 'POST',
        body: JSON.stringify({ remoteJid: selectedJid, text: replyText }),
      });
      setReplyText('');
      setNotice('Reply queued with anti-ban rate limit and human typing delay.');
      setTimeout(() => void fetchSession(), 1000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to queue reply.');
    } finally {
      setSending(false);
    }
  }

  if (loading || !session) {
    return <p className="text-sm text-muted-foreground">Loading WhatsApp status...</p>;
  }

  const badgeInfo = STATUS_BADGE[session.status];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">WhatsApp Connection</h1>
          <p className="text-sm text-muted-foreground">
            One dedicated Baileys session per workspace, with encrypted credentials stored in PostgreSQL.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={badgeInfo.variant}>{badgeInfo.label}</Badge>
          <Button variant="outline" size="sm" onClick={() => void fetchSession()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-primary/30 bg-primary/10 px-4 py-2 text-sm text-primary">
          {notice}
        </div>
      )}

      {session.status === 'LOGGED_OUT' && (
        <div className="flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            Your WhatsApp session was logged out ({session.disconnectReason ?? 'session ended'}). Click{' '}
            <strong>Connect WhatsApp</strong> below to scan a fresh QR code.
          </div>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Smartphone className="h-5 w-5" />
              Device Link
            </CardTitle>
            <CardDescription>
              Link your business WhatsApp using Linked Devices on your phone.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {session.status === 'CONNECTED' ? (
              <div className="space-y-4">
                <div className="flex items-center gap-3 rounded-lg border bg-slate-50 p-4">
                  <CheckCircle2 className="h-8 w-8 text-primary" />
                  <div>
                    <p className="font-semibold">
                      {session.pushName || 'Connected Business Account'}
                    </p>
                    <p className="font-mono text-sm text-muted-foreground">
                      +{session.phoneNumber ?? 'Unknown'}
                    </p>
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">
                  Last connected:{' '}
                  {session.lastConnectedAt
                    ? new Date(session.lastConnectedAt).toLocaleString()
                    : 'Just now'}
                </div>
                <Button
                  variant="destructive"
                  disabled={actionBusy}
                  onClick={() => void handleLogout()}
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  Logout & Delete Credentials
                </Button>
              </div>
            ) : session.status === 'QR_PENDING' && session.qrCode ? (
              (() => {
                const expiresAtMs = session.qrExpiresAt ? new Date(session.qrExpiresAt).getTime() : null;
                const secondsLeft = expiresAtMs ? Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000)) : null;
                const isExpired = secondsLeft !== null && secondsLeft <= 0;

                if (isExpired) {
                  return (
                    <div className="space-y-4">
                      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                        This QR code expired before it was scanned. Generate a fresh QR code below and scan within 60 seconds.
                      </div>
                      <Button disabled={actionBusy} onClick={() => void handleConnect()}>
                        <RefreshCw className="mr-2 h-4 w-4" />
                        {actionBusy ? 'Generating...' : 'Generate Fresh QR'}
                      </Button>
                    </div>
                  );
                }

                return (
                  <div className="flex flex-col items-center space-y-4">
                    <div className="rounded-xl border bg-white p-4 shadow-sm">
                      <QRCodeSVG value={session.qrCode} size={256} level="M" marginSize={4} />
                    </div>
                    <p className="text-center text-xs text-muted-foreground">
                      Open WhatsApp on your phone &rarr; Settings &rarr; Linked Devices &rarr; Link a Device.
                      {secondsLeft !== null ? ` QR expires in ${secondsLeft}s.` : ' QR refreshes automatically.'}
                    </p>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" disabled={actionBusy} onClick={() => void handleConnect()}>
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                        New QR
                      </Button>
                      <Button variant="outline" size="sm" disabled={actionBusy} onClick={() => void handleLogout()}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                );
              })()
            ) : session.status === 'CONNECTING' ? (
              <div className="flex flex-col items-center space-y-3 py-8 text-center">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm font-medium">Starting Baileys session & generating QR...</p>
                <Button variant="outline" size="sm" disabled={actionBusy} onClick={() => void handleConnect()}>
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  Retry Connection
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center gap-3 rounded-lg border border-dashed p-5 text-sm text-muted-foreground">
                  <QrCode className="h-8 w-8 shrink-0" />
                  <span>No active WhatsApp device linked to this workspace.</span>
                </div>
                <Button disabled={actionBusy} onClick={() => void handleConnect()}>
                  <MessageCircle className="mr-2 h-4 w-4" />
                  {actionBusy ? 'Starting...' : 'Connect WhatsApp'}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Anti-Ban Protection & Daily Quota</CardTitle>
            <CardDescription>
              Safeguards enforced automatically on every outbound queue job.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md bg-slate-50 p-4">
              <div className="flex items-center justify-between text-sm font-medium">
                <span>Daily Send Cap (Per Number)</span>
                <span className="font-mono">
                  {session.dailySendCount} / {session.dailySendCap}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-primary transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((session.dailySendCount / Math.max(1, session.dailySendCap)) * 100))}%`,
                  }}
                />
              </div>
            </div>

            <ul className="space-y-2 text-xs text-muted-foreground">
              <li>&bull; Outbound replies are blocked for contacts who have not messaged first.</li>
              <li>&bull; Group chats, status broadcasts, channels, and own echoes are ignored.</li>
              <li>&bull; Per-tenant rate limit + 1.5–6s proportional typing presence with jitter.</li>
            </ul>

            {session.status === 'CONNECTED' && (
              <form onSubmit={handleSendReply} className="space-y-3 border-t pt-4">
                <Label className="text-xs uppercase text-muted-foreground">
                  Reply to Inbound Contact
                </Label>
                {session.recentContacts.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Waiting for a customer to message your connected WhatsApp number first.
                  </p>
                ) : (
                  <>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
                      value={selectedJid}
                      onChange={(e) => setSelectedJid(e.target.value)}
                    >
                      {session.recentContacts.map((c) => (
                        <option key={c.remoteJid} value={c.remoteJid}>
                          {c.pushName ? `${c.pushName} (+${c.phoneNumber})` : `+${c.phoneNumber}`}
                        </option>
                      ))}
                    </select>
                    <Input
                      placeholder="Type a reply..."
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                    />
                    <Button type="submit" size="sm" disabled={sending || !replyText.trim()}>
                      <Send className="mr-1.5 h-3.5 w-3.5" />
                      {sending ? 'Queueing...' : 'Send Queued Reply'}
                    </Button>
                  </>
                )}
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
