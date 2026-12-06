'use client';

import { useEffect, useState } from 'react';
import type { GuardDefaultsInput, GuardTotalsDto } from '@replymate/shared';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ListGroup, ListRow } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';

const KIND_LABELS: Record<string, string> = {
  OFF_TOPIC: 'Off-topic questions',
  CODE_REQUEST: 'Code requests',
  INJECTION: 'Attempts to change the assistant',
  CHECK_FAILED: 'Blocked to be safe (check unavailable)',
  OUTPUT_FILTERED: 'Unsafe replies replaced',
  RATE_LIMITED: 'Customers over the hourly limit',
  TOO_LONG: 'Messages over the length limit',
  MUTED: 'Customers paused after repeat off-topic',
};

export default function AdminProtectionPage() {
  const [defaults, setDefaults] = useState<GuardDefaultsInput | null>(null);
  const [totals, setTotals] = useState<GuardTotalsDto | null>(null);
  const [days, setDays] = useState<'7' | '30'>('7');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ defaults: GuardDefaultsInput; totals: GuardTotalsDto }>(`/admin/guard?days=${days}`)
      .then((r) => {
        setDefaults((prev) => prev ?? r.defaults);
        setTotals(r.totals);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load protection settings.'));
  }, [days]);

  function set<K extends keyof GuardDefaultsInput>(key: K, value: GuardDefaultsInput[K]) {
    setDefaults((prev) => (prev ? { ...prev, [key]: value } : prev));
    setMessage(null);
  }

  async function save() {
    if (!defaults) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await apiFetch<GuardDefaultsInput>('/admin/guard', {
        method: 'PATCH',
        body: JSON.stringify({ ...defaults, offTopicReply: defaults.offTopicReply?.trim() || null }),
      });
      setDefaults(updated);
      setMessage('Saved. New defaults apply within a minute.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  const num = (v: string, fallback: number) => (Number.isFinite(Number(v)) && v !== '' ? Math.round(Number(v)) : fallback);

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <PageHeader
        title="Protection"
        description="Keeps every business's assistant on its own topics. You see totals only; message text is never stored."
      />

      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}

      <ListGroup
        title={
          <span className="flex items-center justify-between">
            <span>Totals across all businesses</span>
            <Segmented
              size="sm"
              aria-label="Period"
              value={days}
              onChange={setDays}
              options={[
                { value: '7', label: '7 days' },
                { value: '30', label: '30 days' },
              ]}
            />
          </span>
        }
      >
        {totals ? (
          <>
            <ListRow label="Messages handled by protection">
              <span className="text-[0.9375rem] font-semibold tabular-nums">{totals.total}</span>
            </ListRow>
            {Object.keys(KIND_LABELS).map((k) => (
              <ListRow key={k} label={KIND_LABELS[k]}>
                <span className="tabular-nums text-muted-foreground">{totals.byKind[k] ?? 0}</span>
              </ListRow>
            ))}
            <ListRow label="Businesses with protection on">
              <span className="tabular-nums text-muted-foreground">{totals.businessesProtected}</span>
            </ListRow>
            <ListRow label="Businesses that blocked something">
              <span className="tabular-nums text-muted-foreground">{totals.businessesWithBlocks}</span>
            </ListRow>
          </>
        ) : (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
      </ListGroup>

      {defaults && (
        <>
          <ListGroup
            title="Defaults for every business"
            footer="Businesses can turn protection off, change strictness, or write their own reply in Assistant settings."
          >
            <ListRow label="Protection on by default">
              <Switch aria-label="Protection on by default" checked={defaults.enabled} onCheckedChange={(v) => set('enabled', v)} />
            </ListRow>
            <ListRow label="Default strictness">
              <Segmented
                size="sm"
                aria-label="Default strictness"
                value={defaults.strictness}
                onChange={(v) => set('strictness', v)}
                options={[
                  { value: 'strict', label: 'Strict' },
                  { value: 'relaxed', label: 'Relaxed' },
                ]}
              />
            </ListRow>
            <ListRow stacked label="Default off-topic reply" description="Leave empty for the built-in reply in the customer's language. Use {business} for the business name.">
              <Input
                aria-label="Default off-topic reply"
                maxLength={500}
                value={defaults.offTopicReply ?? ''}
                onChange={(e) => set('offTopicReply', e.target.value)}
              />
            </ListRow>
          </ListGroup>

          <ListGroup title="Spam limits" footer="Apply to every customer of every business.">
            <ListRow label="Longest message (characters)">
              <Input
                type="number"
                className="h-9 w-28 tabular-nums"
                aria-label="Longest message"
                value={defaults.maxMessageLength}
                onChange={(e) => set('maxMessageLength', num(e.target.value, defaults.maxMessageLength))}
              />
            </ListRow>
            <ListRow label="Messages per customer per hour">
              <Input
                type="number"
                className="h-9 w-28 tabular-nums"
                aria-label="Messages per customer per hour"
                value={defaults.messagesPerHour}
                onChange={(e) => set('messagesPerHour', num(e.target.value, defaults.messagesPerHour))}
              />
            </ListRow>
            <ListRow label="Off-topic messages before pausing" description="Within one hour">
              <Input
                type="number"
                className="h-9 w-28 tabular-nums"
                aria-label="Off-topic messages before pausing"
                value={defaults.strikeLimit}
                onChange={(e) => set('strikeLimit', num(e.target.value, defaults.strikeLimit))}
              />
            </ListRow>
            <ListRow label="Pause length (minutes)">
              <Input
                type="number"
                className="h-9 w-28 tabular-nums"
                aria-label="Pause length"
                value={defaults.muteMinutes}
                onChange={(e) => set('muteMinutes', num(e.target.value, defaults.muteMinutes))}
              />
            </ListRow>
          </ListGroup>

          <div className="flex justify-end">
            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save defaults
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
