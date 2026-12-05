'use client';

import { FormEvent, useEffect, useState } from 'react';
import {
  WEEK_DAY_KEYS,
  type BusinessHoursMap,
  type TestAiKeyResultDto,
  type WeekDayKey,
} from '@replymate/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiFetch } from '@/lib/api-client';

interface AiSettingsState {
  provider: 'OPENAI' | 'GEMINI' | 'ANTHROPIC';
  chatModel: string;
  useOwnApiKey: boolean;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  agentName: string;
  primaryGoal: string;
  botDisclosureLine: string;
  tone: string;
  emojiPolicy: string;
  closingInstructions: string;
  discountRules: string;
  contactInfo: string | null;
  customInstructions: string | null;
  fallbackMessage: string;
  similarityThreshold: number;
  minConfidenceThreshold: number;
  autoReplyEnabled: boolean;
  businessHoursEnabled: boolean;
  timezone: string;
  businessHoursJson: BusinessHoursMap | null;
  awayMessage: string;
  ownerAlertPhone: string | null;
  dailySummaryEnabled: boolean;
  dailySummaryTime: string;
}

const DEFAULT_SCHEDULE: Record<WeekDayKey, { enabled: boolean; open: string; close: string }> = {
  mon: { enabled: true, open: '09:00', close: '18:00' },
  tue: { enabled: true, open: '09:00', close: '18:00' },
  wed: { enabled: true, open: '09:00', close: '18:00' },
  thu: { enabled: true, open: '09:00', close: '18:00' },
  fri: { enabled: true, open: '09:00', close: '18:00' },
  sat: { enabled: true, open: '10:00', close: '16:00' },
  sun: { enabled: false, open: '09:00', close: '18:00' },
};

const DAY_LABELS: Record<WeekDayKey, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

const DEFAULT_MODELS: Record<AiSettingsState['provider'], string> = {
  OPENAI: 'gpt-4o-mini',
  GEMINI: 'gemini-2.5-flash',
  ANTHROPIC: 'claude-3-5-haiku-latest',
};

export default function AgentSettingsPage() {
  const [settings, setSettings] = useState<AiSettingsState | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<AiSettingsState>('/knowledge-base/ai-settings')
      .then(setSettings)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Failed to load settings.'));
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await apiFetch<AiSettingsState>('/knowledge-base/ai-settings', {
        method: 'PATCH',
        body: JSON.stringify({
          provider: settings.provider,
          chatModel: settings.chatModel,
          useOwnApiKey: settings.useOwnApiKey,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
          agentName: settings.agentName,
          primaryGoal: settings.primaryGoal,
          botDisclosureLine: settings.botDisclosureLine,
          tone: settings.tone,
          emojiPolicy: settings.emojiPolicy,
          closingInstructions: settings.closingInstructions,
          discountRules: settings.discountRules,
          contactInfo: settings.contactInfo?.trim() || null,
          customInstructions: settings.customInstructions?.trim() || null,
          fallbackMessage: settings.fallbackMessage,
          similarityThreshold: settings.similarityThreshold,
          minConfidenceThreshold: settings.minConfidenceThreshold,
          autoReplyEnabled: settings.autoReplyEnabled,
          businessHoursEnabled: settings.businessHoursEnabled,
          timezone: settings.timezone,
          businessHoursJson: settings.businessHoursJson ?? DEFAULT_SCHEDULE,
          awayMessage: settings.awayMessage,
          ownerAlertPhone: settings.ownerAlertPhone?.trim() || null,
          dailySummaryEnabled: settings.dailySummaryEnabled,
          dailySummaryTime: settings.dailySummaryTime || '20:00',
        }),
      });
      setSettings(updated);
      setApiKeyInput('');
      setMessage('Agent settings saved (API key encrypted with AES-256-GCM at rest).');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleClearApiKey() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await apiFetch<AiSettingsState>('/knowledge-base/ai-settings', {
        method: 'PATCH',
        body: JSON.stringify({ clearApiKey: true }),
      });
      setSettings(updated);
      setApiKeyInput('');
      setMessage('Saved API key removed; switched back to platform key.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to clear API key.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestApiKey() {
    if (!settings) return;
    setTestingKey(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<TestAiKeyResultDto>('/knowledge-base/ai-settings/test-key', {
        method: 'POST',
        body: JSON.stringify({
          provider: settings.provider,
          chatModel: settings.chatModel,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
        }),
      });
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'API key verification failed.');
    } finally {
      setTestingKey(false);
    }
  }

  if (!settings) {
    return <p className="text-sm text-muted-foreground">{error ?? 'Loading AI settings...'}</p>;
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Agent & LLM Settings</h1>
        <p className="text-sm text-muted-foreground">
          Choose your LLM provider (OpenAI, Gemini, or Anthropic) and optionally bring your own encrypted API key.
        </p>
      </div>

      {message && (
        <div className="rounded-md border border-primary/30 bg-primary/10 px-4 py-2 text-sm text-primary">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>LLM Provider & Persona</CardTitle>
          <CardDescription>
            Used by both Knowledge Base indexing/Test Bot and live WhatsApp replies.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>LLM Provider</Label>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
                  value={settings.provider}
                  onChange={(e) => {
                    const provider = e.target.value as AiSettingsState['provider'];
                    setSettings({
                      ...settings,
                      provider,
                      chatModel: DEFAULT_MODELS[provider],
                    });
                  }}
                >
                  <option value="OPENAI">OpenAI</option>
                  <option value="GEMINI">Google Gemini</option>
                  <option value="ANTHROPIC">Anthropic Claude</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label>Chat Model</Label>
                <Input
                  value={settings.chatModel}
                  onChange={(e) => setSettings({ ...settings, chatModel: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>
                  Your API Key{' '}
                  {settings.hasApiKey && settings.apiKeyLast4
                    ? `(saved: ••••${settings.apiKeyLast4})`
                    : '(stored encrypted with AES-256-GCM)'}
                </Label>
                {settings.hasApiKey && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleClearApiKey()}
                    className="text-xs font-medium text-destructive hover:underline"
                  >
                    Remove saved key
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <Input
                  type="password"
                  placeholder={
                    settings.hasApiKey
                      ? 'Leave blank to keep existing key'
                      : 'Paste your OpenAI / Gemini / Anthropic API key...'
                  }
                  value={apiKeyInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setApiKeyInput(val);
                    if (val.trim() && !settings.useOwnApiKey) {
                      setSettings({ ...settings, useOwnApiKey: true });
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={testingKey || (!apiKeyInput.trim() && !settings.hasApiKey)}
                  onClick={() => void handleTestApiKey()}
                >
                  {testingKey ? 'Testing...' : 'Test Key'}
                </Button>
              </div>
              {settings.provider === 'ANTHROPIC' && (
                <p className="text-xs text-amber-700">
                  Anthropic handles chat replies only. Choose OpenAI or Google Gemini if your workspace provides its own key for Knowledge Base search and voice notes.
                </p>
              )}
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={settings.useOwnApiKey}
                onChange={(e) => setSettings({ ...settings, useOwnApiKey: e.target.checked })}
              />
              Use my own API key (uncheck only if using platform default)
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Agent Name</Label>
                <Input
                  value={settings.agentName}
                  onChange={(e) => setSettings({ ...settings, agentName: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Tone</Label>
                <Input
                  value={settings.tone}
                  onChange={(e) => setSettings({ ...settings, tone: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Primary Sales/Support Goal</Label>
              <Input
                value={settings.primaryGoal}
                onChange={(e) => setSettings({ ...settings, primaryGoal: e.target.value })}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Emoji Policy</Label>
                <Input
                  value={settings.emojiPolicy}
                  onChange={(e) => setSettings({ ...settings, emojiPolicy: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Discount Rules</Label>
                <Input
                  value={settings.discountRules}
                  onChange={(e) => setSettings({ ...settings, discountRules: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Bot Disclosure Line (when asked if AI)</Label>
              <Input
                value={settings.botDisclosureLine}
                onChange={(e) => setSettings({ ...settings, botDisclosureLine: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Closing / Next Step Instructions</Label>
              <Input
                value={settings.closingInstructions}
                onChange={(e) => setSettings({ ...settings, closingInstructions: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Location & Contact Info</Label>
              <Input
                placeholder="e.g. Shop 14, Liberty Market Lahore • 0300-1234567"
                value={settings.contactInfo ?? ''}
                onChange={(e) => setSettings({ ...settings, contactInfo: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Extra Owner Instructions (optional)</Label>
              <textarea
                rows={3}
                className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
                placeholder="Special rules, delivery times, warranty notes..."
                value={settings.customInstructions ?? ''}
                onChange={(e) => setSettings({ ...settings, customInstructions: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Fallback Message (when knowledge is missing)</Label>
              <Input
                value={settings.fallbackMessage}
                onChange={(e) => setSettings({ ...settings, fallbackMessage: e.target.value })}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Min Retrieval Similarity (0–1)</Label>
                <Input
                  type="number"
                  step="0.05"
                  min={0}
                  max={1}
                  value={settings.similarityThreshold}
                  onChange={(e) =>
                    setSettings({ ...settings, similarityThreshold: Number(e.target.value) })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Min Confidence Threshold (0–1)</Label>
                <Input
                  type="number"
                  step="0.05"
                  min={0}
                  max={1}
                  value={settings.minConfidenceThreshold}
                  onChange={(e) =>
                    setSettings({ ...settings, minConfidenceThreshold: Number(e.target.value) })
                  }
                />
              </div>
            </div>

            <div className="space-y-4 border-t pt-4">
              <h3 className="text-sm font-semibold">WhatsApp Auto-Reply, Handoff Alerts & Business Hours</h3>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.autoReplyEnabled}
                  onChange={(e) => setSettings({ ...settings, autoReplyEnabled: e.target.checked })}
                />
                Enable automated AI replies on incoming WhatsApp messages
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Owner Alert WhatsApp Phone (for handoffs & summaries)</Label>
                  <Input
                    placeholder="e.g. +923001234567"
                    value={settings.ownerAlertPhone ?? ''}
                    onChange={(e) => setSettings({ ...settings, ownerAlertPhone: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Timezone (IANA)</Label>
                  <Input
                    placeholder="e.g. Asia/Karachi or UTC"
                    value={settings.timezone}
                    onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid items-center gap-4 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={settings.dailySummaryEnabled}
                    onChange={(e) =>
                      setSettings({ ...settings, dailySummaryEnabled: e.target.checked })
                    }
                  />
                  Send daily WhatsApp summary to owner
                </label>
                {settings.dailySummaryEnabled && (
                  <div className="space-y-1">
                    <Label className="text-xs">Daily Summary Time</Label>
                    <Input
                      type="time"
                      value={settings.dailySummaryTime}
                      onChange={(e) =>
                        setSettings({ ...settings, dailySummaryTime: e.target.value })
                      }
                    />
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.businessHoursEnabled}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      businessHoursEnabled: e.target.checked,
                      businessHoursJson: settings.businessHoursJson ?? DEFAULT_SCHEDULE,
                    })
                  }
                />
                Enforce business hours (send closed-hours away message once outside schedule)
              </label>

              {settings.businessHoursEnabled && (
                <div className="space-y-3 rounded-md border bg-slate-50 p-3">
                  <div className="space-y-2">
                    {WEEK_DAY_KEYS.map((dayKey) => {
                      const dayCfg =
                        settings.businessHoursJson?.[dayKey] ?? DEFAULT_SCHEDULE[dayKey];
                      const updateDay = (patch: Partial<typeof dayCfg>) => {
                        const base = settings.businessHoursJson ?? { ...DEFAULT_SCHEDULE };
                        setSettings({
                          ...settings,
                          businessHoursJson: {
                            ...base,
                            [dayKey]: { ...dayCfg, ...patch },
                          },
                        });
                      };
                      return (
                        <div key={dayKey} className="grid grid-cols-12 items-center gap-2 text-xs">
                          <label className="col-span-4 flex items-center gap-2 font-medium">
                            <input
                              type="checkbox"
                              checked={dayCfg.enabled}
                              onChange={(e) => updateDay({ enabled: e.target.checked })}
                            />
                            {DAY_LABELS[dayKey]}
                          </label>
                          <Input
                            type="time"
                            className="col-span-4 h-8 text-xs"
                            disabled={!dayCfg.enabled}
                            value={dayCfg.open}
                            onChange={(e) => updateDay({ open: e.target.value })}
                          />
                          <Input
                            type="time"
                            className="col-span-4 h-8 text-xs"
                            disabled={!dayCfg.enabled}
                            value={dayCfg.close}
                            onChange={(e) => updateDay({ close: e.target.value })}
                          />
                        </div>
                      );
                    })}
                  </div>

                  <div className="space-y-1.5">
                    <Label>Closed-Hours Away Message</Label>
                    <Input
                      value={settings.awayMessage}
                      onChange={(e) => setSettings({ ...settings, awayMessage: e.target.value })}
                    />
                  </div>
                </div>
              )}
            </div>

            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Agent Settings'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
