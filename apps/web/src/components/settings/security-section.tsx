'use client';

import { useCallback, useEffect, useState } from 'react';
import { Laptop, Smartphone } from 'lucide-react';
import type { AccountSessionDto } from '@replymate/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ListGroup, ListRow } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { ApiError, apiFetch } from '@/lib/api-client';

/** Turns a browser's user agent into something like "Chrome on Windows". */
export function describeDevice(ua: string | null): { label: string; mobile: boolean } {
  if (!ua) return { label: 'Unknown device', mobile: false };
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'another system';
  return { label: `${browser} on ${os}`, mobile: /Android|iPhone|iPad|Mobile/.test(ua) };
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function SecuritySection() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [sessions, setSessions] = useState<AccountSessionDto[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<AccountSessionDto[]>('/account/sessions').then(setSessions).catch(() => setSessions([]));
  }, []);
  useEffect(load, [load]);

  async function changePassword() {
    setMessage(null);
    if (next !== confirm) {
      setMessage({ tone: 'error', text: 'The new passwords don’t match.' });
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/account/password', { method: 'POST', body: JSON.stringify({ currentPassword: current, newPassword: next }) });
      setCurrent('');
      setNext('');
      setConfirm('');
      setMessage({ tone: 'success', text: 'Password changed. You were signed out on your other devices.' });
      load();
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not change your password.' });
    } finally {
      setSaving(false);
    }
  }

  async function signOut(id: string | 'others') {
    setBusy(id);
    try {
      if (id === 'others') await apiFetch('/account/sessions/sign-out-others', { method: 'POST' });
      else await apiFetch(`/account/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      load();
    } finally {
      setBusy(null);
    }
  }

  const others = sessions?.filter((s) => !s.current).length ?? 0;

  return (
    <div className="space-y-7">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <ListGroup title="Change password" footer="At least 10 characters, with an upper case letter, a lower case letter and a number.">
        <ListRow label="Current password" htmlFor="pw-current" stacked>
          <Input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </ListRow>
        <ListRow label="New password" htmlFor="pw-new" stacked>
          <Input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </ListRow>
        <ListRow label="Type it again" htmlFor="pw-confirm" stacked>
          <Input id="pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </ListRow>
      </ListGroup>
      <div className="flex justify-end">
        <Button disabled={saving || !current || !next || !confirm} onClick={() => void changePassword()}>
          {saving ? 'Changing…' : 'Change password'}
        </Button>
      </div>

      <ListGroup title="Two-step sign-in" footer="Every sign-in asks for a code from your authenticator app. It can’t be turned off.">
        <ListRow label="Authenticator app">
          <Badge variant="success">On</Badge>
        </ListRow>
      </ListGroup>

      <ListGroup
        title="Where you’re signed in"
        footer={others > 0 ? 'Sign out of any device you don’t recognise, then change your password.' : undefined}
      >
        {sessions === null && <ListRow label="Loading…" />}
        {sessions?.length === 0 && <ListRow label="No other sign-ins." />}
        {sessions?.map((s) => {
          const device = describeDevice(s.userAgent);
          const Icon = device.mobile ? Smartphone : Laptop;
          return (
            <ListRow
              key={s.id}
              icon={
                <div className="flex h-8 w-8 items-center justify-center rounded-[0.6rem] bg-fill/12 text-muted-foreground">
                  <Icon className="h-4 w-4" />
                </div>
              }
              label={
                <span className="flex items-center gap-2">
                  {device.label}
                  {s.current && <Badge>This device</Badge>}
                </span>
              }
              description={`Signed in ${when(s.createdAt)}${s.ipAddress ? ` · ${s.ipAddress}` : ''}`}
            >
              {!s.current && (
                <Button size="sm" variant="destructive" disabled={busy === s.id} onClick={() => void signOut(s.id)}>
                  Sign out
                </Button>
              )}
            </ListRow>
          );
        })}
      </ListGroup>
      {others > 0 && (
        <div className="flex justify-end">
          <Button variant="outline" disabled={busy === 'others'} onClick={() => void signOut('others')}>
            Sign out everywhere else
          </Button>
        </div>
      )}
    </div>
  );
}
