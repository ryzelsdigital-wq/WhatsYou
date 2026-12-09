'use client';

import { useEffect, useState } from 'react';
import type { AuthUserDto } from '@replymate/shared';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ListGroup, ListRow } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { ApiError, apiFetch } from '@/lib/api-client';

type Effects = 'auto' | 'full' | 'lite';

/** Same rule as the early script in the root layout. */
function applyEffects(mode: Effects) {
  const n = navigator as Navigator & { deviceMemory?: number };
  const slow = (n.hardwareConcurrency ?? 8) <= 4 || (n.deviceMemory ?? 8) <= 4;
  document.documentElement.classList.toggle('fx-lite', mode === 'lite' || (mode === 'auto' && slow));
}

function EffectsSetting() {
  const [mode, setMode] = useState<Effects>('auto');
  useEffect(() => {
    try {
      const v = localStorage.getItem('ryzels-effects');
      if (v === 'full' || v === 'lite') setMode(v);
    } catch {
      /* storage blocked */
    }
  }, []);
  const change = (v: Effects) => {
    setMode(v);
    try {
      localStorage.setItem('ryzels-effects', v);
    } catch {
      /* storage blocked */
    }
    applyEffects(v);
  };
  return (
    <ListGroup
      title="Appearance"
      footer="Light turns off the frosted-glass blur, which makes scrolling and dragging smoother on slower computers. Auto picks for you. Saved on this device."
    >
      <ListRow label="Visual effects">
        <Segmented
          size="sm"
          aria-label="Visual effects"
          value={mode}
          onChange={change}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'full', label: 'Full' },
            { value: 'lite', label: 'Light' },
          ]}
        />
      </ListRow>
    </ListGroup>
  );
}

const ROLE_LABEL: Record<string, string> = { CLIENT_OWNER: 'Owner', CLIENT_AGENT: 'Team member', SUPER_ADMIN: 'Admin' };

export function ProfileSection({ user, onSaved }: { user: AuthUserDto; onSaved: (name: string) => void }) {
  const [name, setName] = useState(user.name);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const changed = name.trim() !== user.name && name.trim().length >= 2;

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await apiFetch<{ name: string }>('/account/profile', { method: 'PATCH', body: JSON.stringify({ name: name.trim() }) });
      onSaved(res.name);
      setMessage({ tone: 'success', text: 'Name saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not save your name.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-7">
      <div className="glass flex items-center gap-4 rounded-2xl px-4 py-4">
        <Avatar name={name || user.email} size={56} />
        <div className="min-w-0">
          <p className="truncate text-[1.0625rem] font-semibold">{name || user.email}</p>
          <p className="truncate text-[0.875rem] text-muted-foreground">
            {user.email} · {ROLE_LABEL[user.role] ?? user.role}
          </p>
        </div>
      </div>

      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <ListGroup title="Your details" footer="Your name shows on replies you send from the Inbox and in the team list.">
        <ListRow label="Name" htmlFor="profile-name" stacked>
          <Input id="profile-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </ListRow>
        <ListRow label="Email" description="Ask the workspace owner or support to change the email you sign in with.">
          <span className="text-[0.9375rem] text-muted-foreground">{user.email}</span>
        </ListRow>
      </ListGroup>

      <div className="flex justify-end">
        <Button disabled={!changed || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save name'}
        </Button>
      </div>

      <EffectsSetting />
    </div>
  );
}
