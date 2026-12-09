'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, MoreHorizontal, UserPlus } from 'lucide-react';
import type { TeamMemberDto, TeamSummaryDto } from '@replymate/shared';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ListGroup, ListRow } from '@/components/ui/list';
import { Menu } from '@/components/ui/menu';
import { Notice } from '@/components/ui/notice';
import { ApiError, apiFetch } from '@/lib/api-client';

const STATUS: Record<TeamMemberDto['status'], { label: string; variant: 'success' | 'warning' | 'secondary' }> = {
  ACTIVE: { label: 'Active', variant: 'success' },
  PENDING_INVITE: { label: 'Invited', variant: 'warning' },
  SUSPENDED: { label: 'Paused', variant: 'secondary' },
};

export function TeamSection({ meId }: { meId: string }) {
  const [team, setTeam] = useState<TeamSummaryDto | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [form, setForm] = useState({ name: '', email: '' });
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [removing, setRemoving] = useState<TeamMemberDto | null>(null);

  const load = useCallback(() => {
    apiFetch<TeamSummaryDto>('/team/members')
      .then(setTeam)
      .catch(() => setMessage({ tone: 'error', text: 'Could not load your team.' }));
  }, []);
  useEffect(load, [load]);

  async function invite() {
    setInviting(true);
    setInviteError(null);
    try {
      const res = await apiFetch<{ member: TeamMemberDto; inviteUrl: string }>('/team/invite', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setInviteOpen(false);
      setLink({ email: res.member.email, url: res.inviteUrl });
      setForm({ name: '', email: '' });
      load();
    } catch (err) {
      setInviteError(err instanceof ApiError ? err.message : 'Could not send the invite.');
    } finally {
      setInviting(false);
    }
  }

  async function act(member: TeamMemberDto, action: 'resend' | 'pause' | 'resume' | 'remove') {
    setMessage(null);
    try {
      if (action === 'resend') {
        const res = await apiFetch<{ inviteUrl: string }>(`/team/members/${member.id}/resend-invite`, { method: 'POST' });
        setLink({ email: member.email, url: res.inviteUrl });
      } else if (action === 'remove') {
        await apiFetch(`/team/members/${member.id}`, { method: 'DELETE' });
        setMessage({ tone: 'success', text: `${member.name} was removed.` });
      } else {
        await apiFetch(`/team/members/${member.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: action === 'pause' ? 'SUSPENDED' : 'ACTIVE' }),
        });
      }
      load();
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'That didn’t work. Try again.' });
    }
  }

  if (!team) return message ? <Notice tone="error">{message.text}</Notice> : <p className="text-sm text-muted-foreground">Loading…</p>;
  const full = team.members.length >= team.maxTeamMembers;

  return (
    <div className="space-y-7">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {link && (
        <Notice tone="success">
          <p>Invite sent to {link.email}. You can also share this link with them (it works once):</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md bg-background/70 px-2 py-1 text-[0.75rem] text-foreground">{link.url}</code>
            <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(link.url)}>
              <Copy /> Copy
            </Button>
          </div>
        </Notice>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[0.9375rem] text-muted-foreground">
          {team.members.length} of {team.maxTeamMembers} seats used. Team members can handle chats; only owners can change settings, billing and connections.
        </p>
        <Button disabled={full} onClick={() => setInviteOpen(true)} title={full ? 'Your plan has no free seats' : undefined}>
          <UserPlus /> Invite
        </Button>
      </div>

      <ListGroup>
        {team.members.map((m) => {
          const s = STATUS[m.status];
          const owner = m.role === 'CLIENT_OWNER';
          return (
            <ListRow
              key={m.id}
              icon={<Avatar name={m.name} size={36} />}
              label={
                <span className="flex flex-wrap items-center gap-2">
                  {m.name}
                  {m.id === meId && <span className="text-muted-foreground">(you)</span>}
                  <Badge variant={owner ? 'default' : 'secondary'}>{owner ? 'Owner' : 'Team member'}</Badge>
                  <Badge variant={s.variant}>{s.label}</Badge>
                </span>
              }
              description={`${m.email}${m.lastLoginAt ? ` · last signed in ${new Date(m.lastLoginAt).toLocaleDateString()}` : ''}`}
            >
              {!owner && m.id !== meId && (
                <Menu
                  label={`Options for ${m.name}`}
                  trigger={
                    <span className="flex h-9 w-9 items-center justify-center">
                      <MoreHorizontal className="h-5 w-5" />
                    </span>
                  }
                  items={[
                    ...(m.status === 'PENDING_INVITE' ? [{ label: 'Send invite again', onSelect: () => void act(m, 'resend') }] : []),
                    ...(m.status === 'ACTIVE' ? [{ label: 'Pause access', onSelect: () => void act(m, 'pause') }] : []),
                    ...(m.status === 'SUSPENDED' ? [{ label: 'Give access back', onSelect: () => void act(m, 'resume') }] : []),
                    { label: 'Remove', destructive: true, onSelect: () => setRemoving(m) },
                  ]}
                />
              )}
            </ListRow>
          );
        })}
      </ListGroup>

      <Dialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite a team member"
        description="They get an email with a link to set their password and authenticator."
        footer={
          <>
            <Button variant="ghost" onClick={() => setInviteOpen(false)}>
              Cancel
            </Button>
            <Button disabled={inviting || form.name.trim().length < 2 || !form.email.includes('@')} onClick={() => void invite()}>
              {inviting ? 'Sending…' : 'Send invite'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {inviteError && <Notice tone="error">{inviteError}</Notice>}
          <div className="space-y-1.5">
            <label htmlFor="inv-name" className="text-[0.875rem] font-medium">
              Name
            </label>
            <Input id="inv-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="inv-email" className="text-[0.875rem] font-medium">
              Email
            </label>
            <Input id="inv-email" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
          </div>
        </div>
      </Dialog>

      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name ?? ''}?`}
        description="They are signed out right away and can’t sign in again. Chats they handled stay in the Inbox."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive-solid"
              onClick={() => {
                const m = removing;
                setRemoving(null);
                if (m) void act(m, 'remove');
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        <span />
      </Dialog>
    </div>
  );
}
