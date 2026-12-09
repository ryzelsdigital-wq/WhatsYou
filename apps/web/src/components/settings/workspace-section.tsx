'use client';

import { useEffect, useMemo, useState } from 'react';
import type { WorkspaceDto } from '@replymate/shared';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { ListGroup, ListRow } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { ApiError, apiFetch } from '@/lib/api-client';

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'roman_ur', label: 'Roman Urdu' },
  { value: 'ur', label: 'Urdu' },
  { value: 'ar', label: 'Arabic' },
  { value: 'hi', label: 'Hindi' },
] as const;

function timeZones(current: string): string[] {
  let zones: string[] = [];
  try {
    zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    zones = [];
  }
  if (!zones.length) zones = ['UTC', 'Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Europe/London', 'America/New_York'];
  return zones.includes(current) ? zones : [current, ...zones];
}

export function WorkspaceSection({ isOwner, onSaved }: { isOwner: boolean; onSaved: (businessName: string) => void }) {
  const [ws, setWs] = useState<WorkspaceDto | null>(null);
  const [form, setForm] = useState({ businessName: '', timezone: 'UTC', defaultLanguage: 'en' });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    apiFetch<WorkspaceDto>('/account/workspace')
      .then((w) => {
        setWs(w);
        setForm({ businessName: w.businessName, timezone: w.timezone, defaultLanguage: w.defaultLanguage });
      })
      .catch(() => setMessage({ tone: 'error', text: 'Could not load the workspace.' }));
  }, []);
  const zones = useMemo(() => timeZones(form.timezone), [form.timezone]);

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const w = await apiFetch<WorkspaceDto>('/account/workspace', { method: 'PATCH', body: JSON.stringify(form) });
      setWs(w);
      onSaved(w.businessName);
      setMessage({ tone: 'success', text: 'Workspace saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not save the workspace.' });
    } finally {
      setSaving(false);
    }
  }

  if (!ws) return message ? <Notice tone="error">{message.text}</Notice> : <p className="text-sm text-muted-foreground">Loading…</p>;
  const changed =
    form.businessName.trim() !== ws.businessName || form.timezone !== ws.timezone || form.defaultLanguage !== ws.defaultLanguage;

  return (
    <div className="space-y-7">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {!isOwner && <Notice>Only the workspace owner can change these.</Notice>}

      <ListGroup title="Business" footer="The business name is used in replies, alerts and emails.">
        <ListRow label="Business name" htmlFor="ws-name" stacked>
          <Input
            id="ws-name"
            value={form.businessName}
            maxLength={120}
            disabled={!isOwner}
            onChange={(e) => setForm((f) => ({ ...f, businessName: e.target.value }))}
          />
        </ListRow>
      </ListGroup>

      <ListGroup title="Region" footer="Dates in reports and daily summaries use this time zone. Business hours have their own time zone in Assistant → Hours.">
        <ListRow label="Time zone" htmlFor="ws-tz">
          <Select
            id="ws-tz"
            className="w-56"
            value={form.timezone}
            disabled={!isOwner}
            onChange={(e) => setForm((f) => ({ ...f, timezone: e.target.value }))}
          >
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>
        </ListRow>
        <ListRow label="Main customer language" description="The assistant still replies in the language each customer writes in." htmlFor="ws-lang">
          <Select
            id="ws-lang"
            className="w-44"
            value={form.defaultLanguage}
            disabled={!isOwner}
            onChange={(e) => setForm((f) => ({ ...f, defaultLanguage: e.target.value }))}
          >
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
            {!LANGUAGES.some((l) => l.value === form.defaultLanguage) && <option value={form.defaultLanguage}>{form.defaultLanguage}</option>}
          </Select>
        </ListRow>
      </ListGroup>

      <ListGroup title="About">
        <ListRow label="Workspace ID" description="Support may ask for this.">
          <code className="rounded-md bg-fill/10 px-2 py-1 text-[0.8125rem]">{ws.id}</code>
        </ListRow>
        <ListRow label="Created">
          <span className="text-[0.9375rem] text-muted-foreground">{new Date(ws.createdAt).toLocaleDateString(undefined, { dateStyle: 'long' })}</span>
        </ListRow>
      </ListGroup>

      {isOwner && (
        <div className="flex justify-end">
          <Button disabled={!changed || saving || form.businessName.trim().length < 2} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save workspace'}
          </Button>
        </div>
      )}
    </div>
  );
}
