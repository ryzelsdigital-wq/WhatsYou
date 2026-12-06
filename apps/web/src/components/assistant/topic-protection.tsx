'use client';

import { useState } from 'react';
import {
  GUARD_PRESETS,
  type GuardSuggestionDto,
  type TestGuardResultDto,
} from '@replymate/shared';
import { Ban, CheckCircle2, Loader2, MessageSquareQuote, ShieldCheck, Sparkles, Tags, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { IconTile, ListGroup, ListRow } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

export interface TopicSettings {
  guardEnabled: boolean;
  guardStrictness: 'strict' | 'relaxed';
  guardSummary: string | null;
  guardAllowedTopics: string | null;
  guardAvoidTopics: string | null;
  guardOffTopicReply: string | null;
  guardDefaultReply: string;
}

type PresetKey = keyof typeof GUARD_PRESETS;

/**
 * "Topics your assistant can talk about" section of the Assistant page.
 * Everything here is optional: with nothing filled in, topics are worked out from the business info.
 */
export function TopicProtection({
  value,
  onChange,
  canEdit = true,
}: {
  value: TopicSettings;
  onChange: <K extends keyof TopicSettings>(key: K, v: TopicSettings[K]) => void;
  canEdit?: boolean;
}) {
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [testText, setTestText] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestGuardResultDto | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  function applyPreset(key: PresetKey | '') {
    if (!key) return;
    const p = GUARD_PRESETS[key];
    onChange('guardSummary', p.summary);
    onChange('guardAllowedTopics', p.allowed);
    onChange('guardAvoidTopics', p.avoid);
  }

  async function suggest() {
    setSuggesting(true);
    setSuggestError(null);
    try {
      const s = await apiFetch<GuardSuggestionDto>('/knowledge-base/ai-settings/guard/suggest', { method: 'POST' });
      if (s.summary) onChange('guardSummary', s.summary);
      if (s.allowedTopics) onChange('guardAllowedTopics', s.allowedTopics);
      if (s.avoidTopics) onChange('guardAvoidTopics', s.avoidTopics);
    } catch (err) {
      setSuggestError(err instanceof ApiError ? err.message : 'Could not suggest topics right now.');
    } finally {
      setSuggesting(false);
    }
  }

  async function runTest() {
    if (!testText.trim()) return;
    setTesting(true);
    setTestError(null);
    setResult(null);
    try {
      setResult(
        await apiFetch<TestGuardResultDto>('/knowledge-base/ai-settings/guard/test', {
          method: 'POST',
          body: JSON.stringify({ message: testText.trim() }),
        }),
      );
    } catch (err) {
      setTestError(err instanceof ApiError ? err.message : 'Could not run the test.');
    } finally {
      setTesting(false);
    }
  }

  return (
    <>
      <ListGroup
        title="Topics your assistant can talk about"
        footer={
          value.guardEnabled
            ? 'Questions outside your business, requests for code, and attempts to change how the assistant works get a short polite reply instead. Leave the boxes empty and topics are worked out from your business info and Knowledge.'
            : 'Protection is off. Your assistant may try to answer anything customers ask.'
        }
      >
        <ListRow
          label="Stay on topic"
          description="Only talk about your business"
          icon={<IconTile icon={ShieldCheck} tone="green" />}
        >
          <Switch
            aria-label="Stay on topic"
            checked={value.guardEnabled}
            disabled={!canEdit}
            onCheckedChange={(v) => onChange('guardEnabled', v)}
          />
        </ListRow>

        {value.guardEnabled && (
          <>
            <ListRow label="How careful" description={value.guardStrictness === 'strict' ? 'Declines anything unrelated' : 'Allows light small talk too'}>
              <Segmented
                aria-label="How careful"
                size="sm"
                value={value.guardStrictness}
                onChange={(v) => onChange('guardStrictness', v)}
                options={[
                  { value: 'strict', label: 'Strict' },
                  { value: 'relaxed', label: 'Relaxed' },
                ]}
              />
            </ListRow>

            <ListRow label="Start from" description="Fill the boxes below with a ready-made set">
              <div className="flex items-center gap-2">
                <Select
                  aria-label="Start from a preset"
                  className="h-9 w-44"
                  value=""
                  disabled={!canEdit}
                  onChange={(e) => applyPreset(e.target.value as PresetKey | '')}
                >
                  <option value="">Business type</option>
                  {(Object.keys(GUARD_PRESETS) as PresetKey[]).map((k) => (
                    <option key={k} value={k}>
                      {GUARD_PRESETS[k].label}
                    </option>
                  ))}
                </Select>
                <Button variant="outline" size="sm" onClick={suggest} disabled={suggesting || !canEdit}>
                  {suggesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  Suggest topics
                </Button>
              </div>
            </ListRow>

            {suggestError && (
              <div className="px-4 py-3">
                <Notice tone="error">{suggestError}</Notice>
              </div>
            )}

            <ListRow stacked label="Your business in one line" icon={<IconTile icon={MessageSquareQuote} tone="blue" />}>
              <Input
                aria-label="Your business in one line"
                placeholder="e.g. Paint shop in Lahore with home delivery"
                value={value.guardSummary ?? ''}
                onChange={(e) => onChange('guardSummary', e.target.value)}
              />
            </ListRow>
            <ListRow stacked label="Topics it can talk about" icon={<IconTile icon={Tags} tone="teal" />}>
              <Textarea
                rows={2}
                aria-label="Topics it can talk about"
                placeholder="Products, prices, orders, delivery, timings, location, complaints…"
                value={value.guardAllowedTopics ?? ''}
                onChange={(e) => onChange('guardAllowedTopics', e.target.value)}
              />
            </ListRow>
            <ListRow stacked label="Topics to avoid" icon={<IconTile icon={Ban} tone="orange" />}>
              <Textarea
                rows={2}
                aria-label="Topics to avoid"
                placeholder="Politics, other shops, medical advice…"
                value={value.guardAvoidTopics ?? ''}
                onChange={(e) => onChange('guardAvoidTopics', e.target.value)}
              />
            </ListRow>
            <ListRow
              stacked
              label="Reply to off-topic messages"
              description="Leave empty to reply automatically in the customer's language."
            >
              <Input
                aria-label="Reply to off-topic messages"
                placeholder={value.guardDefaultReply}
                value={value.guardOffTopicReply ?? ''}
                maxLength={500}
                onChange={(e) => onChange('guardOffTopicReply', e.target.value)}
              />
            </ListRow>
          </>
        )}
      </ListGroup>

      {value.guardEnabled && (
        <ListGroup
          title="Test your assistant"
          footer="Uses your saved settings. Save first if you changed something above. Test messages are not stored."
        >
          <div className="space-y-3 px-4 py-3.5">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void runTest();
              }}
            >
              <Input
                aria-label="Test message"
                placeholder='Try "aap ka rate kya hai?" or "write me a Python script"'
                value={testText}
                maxLength={2000}
                onChange={(e) => {
                  setTestText(e.target.value);
                  setResult(null);
                }}
              />
              <Button type="submit" size="sm" className="h-10 shrink-0" disabled={testing || !testText.trim()}>
                {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Test'}
              </Button>
            </form>

            {testError && <Notice tone="error">{testError}</Notice>}

            {result && (
              <div
                className={cn(
                  'rounded-xl px-3.5 py-3 text-[0.875rem] leading-snug',
                  result.allowed ? 'bg-success/10' : 'bg-destructive/10',
                )}
              >
                <div className="flex items-start gap-2">
                  {result.allowed ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  )}
                  <span className="font-medium">{result.verdict}</span>
                </div>
                {result.reply && (
                  <p className="mt-2 pl-6 text-muted-foreground">
                    Customer gets: <span className="text-foreground">“{result.reply}”</span>
                  </p>
                )}
              </div>
            )}
          </div>
        </ListGroup>
      )}
    </>
  );
}
