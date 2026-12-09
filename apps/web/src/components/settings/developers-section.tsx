'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Plus } from 'lucide-react';
import type { ApiTokenDto, CreateApiTokenInput, CreatedApiTokenDto } from '@replymate/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ListGroup, ListRow } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';

function mcpUrl(): string {
  return `${window.location.origin}/api/v1/mcp`;
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[0.8125rem] font-medium text-muted-foreground">{label}</p>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            void navigator.clipboard?.writeText(text);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <pre className="overflow-x-auto whitespace-pre rounded-xl bg-fill/10 px-3.5 py-3 text-[0.8125rem] leading-relaxed">{text}</pre>
    </div>
  );
}

function snippets(url: string, token: string) {
  return {
    code: `claude mcp add --transport http ryzels ${url} \\\n  --header "Authorization: Bearer ${token}"`,
    desktop: JSON.stringify(
      {
        mcpServers: {
          ryzels: {
            command: 'npx',
            args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${RYZELS_AUTH}'],
            env: { RYZELS_AUTH: `Bearer ${token}` },
          },
        },
      },
      null,
      2,
    ),
  };
}

const scopeLabel = (s: ApiTokenDto['scopes']) =>
  [s.includes('write') ? 'Full access' : 'Read only', s.includes('chats') ? 'chats' : null].filter(Boolean).join(' + ');

export function DevelopersSection() {
  const [tokens, setTokens] = useState<ApiTokenDto[] | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<CreateApiTokenInput>({ name: 'Claude', access: 'full', chats: false, expiresInDays: 90 });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedApiTokenDto | null>(null);
  const [revoking, setRevoking] = useState<ApiTokenDto | null>(null);
  const [client, setClient] = useState<'code' | 'desktop'>('desktop');

  const load = useCallback(() => {
    apiFetch<ApiTokenDto[]>('/account/api-tokens').then(setTokens).catch(() => setTokens([]));
  }, []);
  useEffect(load, [load]);

  async function create() {
    setCreating(true);
    setError(null);
    try {
      const res = await apiFetch<CreatedApiTokenDto>('/account/api-tokens', { method: 'POST', body: JSON.stringify(form) });
      setOpen(false);
      setCreated(res);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the token.');
    } finally {
      setCreating(false);
    }
  }

  async function revoke(t: ApiTokenDto) {
    setRevoking(null);
    await apiFetch(`/account/api-tokens/${t.id}`, { method: 'DELETE' }).catch(() => {});
    load();
  }

  const url = created?.mcpUrl ?? (typeof window === 'undefined' ? '' : mcpUrl());
  const s = snippets(url, created?.token ?? 'YOUR_TOKEN');

  return (
    <div className="space-y-7">
      <div className="glass rounded-2xl p-5">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.9rem] bg-gradient-to-br from-[#6E6CF7] via-[#0A84FF] to-[#3FD0F2] text-white">
            <KeyRound className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[1.0625rem] font-semibold">Connect Claude</p>
            <p className="mt-1 max-w-[62ch] text-[0.9375rem] text-muted-foreground">
              Let Claude Desktop or Claude Code work in this workspace for you: add knowledge, write FAQs, build and test flows, update
              contacts and check why chats were handed over. It uses the Model Context Protocol (MCP) with a token you create here.
            </p>
          </div>
        </div>
      </div>

      {created && (
        <Notice tone="success">
          <p className="font-medium">Token created. Copy it now: it won’t be shown again.</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md bg-background/70 px-2 py-1 text-[0.8125rem] text-foreground">{created.token}</code>
            <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(created.token)}>
              <Copy /> Copy
            </Button>
          </div>
        </Notice>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="px-1 text-[1.0625rem] font-semibold">Set up</h2>
          <Segmented
            size="sm"
            aria-label="Claude app"
            value={client}
            onChange={setClient}
            options={[
              { value: 'desktop', label: 'Claude Desktop' },
              { value: 'code', label: 'Claude Code' },
            ]}
          />
        </div>
        <div className="glass space-y-4 rounded-2xl p-5">
          <CopyBlock label="Server address" text={url} />
          {client === 'code' ? (
            <>
              <CopyBlock label="Run this in your terminal" text={s.code} />
              <p className="text-[0.8125rem] text-muted-foreground">Then start Claude Code and type /mcp to check that “ryzels” is connected.</p>
            </>
          ) : (
            <>
              <CopyBlock label="Add this to claude_desktop_config.json (Settings → Developer → Edit config)" text={s.desktop} />
              <p className="text-[0.8125rem] text-muted-foreground">
                Needs Node.js installed. Restart Claude Desktop afterwards; “ryzels” appears in the tools menu.
              </p>
            </>
          )}
          {!created && <p className="text-[0.8125rem] text-muted-foreground">Create a token below and the snippet fills in for you.</p>}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="px-1 text-[1.0625rem] font-semibold">Tokens</h2>
          <Button onClick={() => { setError(null); setOpen(true); }}>
            <Plus /> Create token
          </Button>
        </div>
        <ListGroup footer="Anyone with a token can act as the workspace owner within its access. Revoke tokens you no longer use.">
          {tokens === null && <ListRow label="Loading…" />}
          {tokens?.length === 0 && <ListRow label="No tokens yet." />}
          {tokens?.map((t) => {
            const expired = t.expiresAt && new Date(t.expiresAt).getTime() < Date.now();
            return (
              <ListRow
                key={t.id}
                label={
                  <span className="flex flex-wrap items-center gap-2">
                    {t.name}
                    <code className="text-[0.75rem] text-muted-foreground">{t.prefix}…</code>
                    <Badge variant={t.scopes.includes('write') ? 'default' : 'secondary'}>{scopeLabel(t.scopes)}</Badge>
                    {expired && <Badge variant="destructive">Expired</Badge>}
                  </span>
                }
                description={[
                  `Created by ${t.createdBy} ${new Date(t.createdAt).toLocaleDateString()}`,
                  t.lastUsedAt ? `last used ${new Date(t.lastUsedAt).toLocaleString()}` : 'never used',
                  t.expiresAt ? `${expired ? 'expired' : 'expires'} ${new Date(t.expiresAt).toLocaleDateString()}` : 'never expires',
                ].join(' · ')}
              >
                <Button size="sm" variant="destructive" onClick={() => setRevoking(t)}>
                  Revoke
                </Button>
              </ListRow>
            );
          })}
        </ListGroup>
      </section>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Create a token"
        description="Claude uses it to sign in to this workspace."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={creating || form.name.trim().length < 2} onClick={() => void create()}>
              {creating ? 'Creating…' : 'Create token'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {error && <Notice tone="error">{error}</Notice>}
          <div className="space-y-1.5">
            <label htmlFor="tok-name" className="text-[0.875rem] font-medium">
              Name
            </label>
            <Input id="tok-name" value={form.name} maxLength={80} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <p className="text-[0.875rem] font-medium">Access</p>
            <Segmented
              aria-label="Access"
              value={form.access}
              onChange={(v) => setForm((f) => ({ ...f, access: v }))}
              options={[
                { value: 'full', label: 'Look and change' },
                { value: 'read', label: 'Look only' },
              ]}
            />
          </div>
          <div className="flex items-start justify-between gap-4 rounded-xl bg-fill/8 px-3.5 py-3">
            <div>
              <p className="text-[0.9375rem]">Chats</p>
              <p className="text-[0.8125rem] text-muted-foreground">Let Claude read customer chats and send replies. Leave off unless you need it.</p>
            </div>
            <Switch aria-label="Allow chats" checked={form.chats} onCheckedChange={(v) => setForm((f) => ({ ...f, chats: v }))} />
          </div>
          <div className="space-y-1.5">
            <p className="text-[0.875rem] font-medium">Expires</p>
            <Segmented
              aria-label="Expires"
              value={String(form.expiresInDays ?? 'never')}
              onChange={(v) => setForm((f) => ({ ...f, expiresInDays: v === 'never' ? null : (Number(v) as 30 | 90 | 365) }))}
              options={[
                { value: '30', label: '30 days' },
                { value: '90', label: '90 days' },
                { value: '365', label: '1 year' },
                { value: 'never', label: 'Never' },
              ]}
            />
          </div>
        </div>
      </Dialog>

      <Dialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title={`Revoke “${revoking?.name ?? ''}”?`}
        description="Anything using this token stops working right away."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRevoking(null)}>
              Cancel
            </Button>
            <Button variant="destructive-solid" onClick={() => revoking && void revoke(revoking)}>
              Revoke
            </Button>
          </>
        }
      >
        <span />
      </Dialog>
    </div>
  );
}
