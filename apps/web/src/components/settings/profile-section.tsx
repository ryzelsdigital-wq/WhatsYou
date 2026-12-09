'use client';

import { useState } from 'react';
import type { AuthUserDto } from '@replymate/shared';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ListGroup, ListRow } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { ApiError, apiFetch } from '@/lib/api-client';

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
    </div>
  );
}
