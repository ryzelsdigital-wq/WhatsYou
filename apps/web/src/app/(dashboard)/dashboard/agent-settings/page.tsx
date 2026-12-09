'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  WEEK_DAY_KEYS,
  type BusinessHoursMap,
  type TestAiKeyResultDto,
  type WeekDayKey,
} from '@replymate/shared';
import {
  BellRing,
  BrainCircuit,
  Briefcase,
  ChevronDown,
  Clock,
  KeyRound,
  Loader2,
  MessageCircleHeart,
  Smile,
  Sparkles,
  Target,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { IconTile, ListGroup, ListRow } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { TopicProtection, type TopicSettings } from '@/components/assistant/topic-protection';
import { AssistantDebugging } from '@/components/assistant/assistant-debugging';
import { AssistantFaqs } from '@/components/assistant/assistant-faqs';
import { AssistantImprovements } from '@/components/assistant/assistant-improvements';
import type { HandoffLogListDto } from '@replymate/shared';

interface AiSettingsState extends TopicSettings {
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
  answerCacheEnabled: boolean;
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

const DAY_SHORT: Record<WeekDayKey, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

const DEFAULT_MODELS: Record<AiSettingsState['provider'], string> = {
  OPENAI: 'gpt-4o-mini',
  GEMINI: 'gemini-2.5-flash',
  ANTHROPIC: 'claude-3-5-haiku-latest',
};

// Plain-language presets mapped to the prompt values the backend uses
const TONES = {
  warm: { label: 'Warm', value: 'warm, polite, and helpful', sample: 'Happy to help! What are you looking for today?' },
  professional: { label: 'Professional', value: 'professional, concise, and courteous', sample: 'Thank you for reaching out. How may I assist you?' },
  upbeat: { label: 'Upbeat', value: 'upbeat, friendly, and enthusiastic', sample: "Great to hear from you! Let's find exactly what you need." },
} as const;
type ToneKey = keyof typeof TONES | 'custom';

const EMOJI = {
  none: { label: 'None', value: 'never use emojis' },
  some: { label: 'A few', value: 'sparingly (max 1-2 per reply)' },
  lots: { label: 'Lots', value: 'freely, where they feel natural' },
} as const;
type EmojiKey = keyof typeof EMOJI | 'custom';

const TIMEZONES = [
  'Asia/Karachi',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Kolkata',
  'Asia/Dhaka',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];

function toneKey(v: string): ToneKey {
  return (Object.keys(TONES) as Array<keyof typeof TONES>).find((k) => TONES[k].value === v) ?? 'custom';
}
function emojiKey(v: string): EmojiKey {
  return (Object.keys(EMOJI) as Array<keyof typeof EMOJI>).find((k) => EMOJI[k].value === v) ?? 'custom';
}

/** Live WhatsApp-style preview of how the assistant introduces itself. */
const TABS = [
  { key: 'general', label: 'General' },
  { key: 'business', label: 'Business' },
  { key: 'topics', label: 'Topics' },
  { key: 'faqs', label: 'FAQs' },
  { key: 'improvements', label: 'Improvements' },
  { key: 'hours', label: 'Hours' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'ai', label: 'AI model' },
  { key: 'advanced', label: 'Advanced' },
  { key: 'debug', label: 'Assistant Debugging' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

/** Saved answers reused for repeated questions. Shows counts only, never the questions. */
function AnswerMemory({ enabled, onToggle }: { enabled: boolean; onToggle: (v: boolean) => void }) {
  const [stats, setStats] = useState<{ saved: number; reused: number } | null>(null);
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    apiFetch<{ saved: number; reused: number }>('/knowledge-base/answer-memory').then(setStats).catch(() => {});
  }, []);
  async function clear() {
    setClearing(true);
    try {
      await apiFetch('/knowledge-base/answer-memory', { method: 'DELETE' });
      setStats({ saved: 0, reused: 0 });
    } finally {
      setClearing(false);
    }
  }
  return (
    <ListGroup
      title="Answer memory"
      footer="When a customer asks something another customer already asked, the saved answer is sent without a new AI call. Only confident answers from your Knowledge are saved, never ones with a customer’s name or numbers. Memory resets when you change Knowledge or the assistant’s wording."
    >
      <ListRow
        label="Reuse answers to repeated questions"
        description="Faster replies, lower AI cost"
        icon={<IconTile icon={BrainCircuit} tone="purple" />}
      >
        <Switch aria-label="Reuse answers to repeated questions" checked={enabled} onCheckedChange={onToggle} />
      </ListRow>
      <ListRow
        label="Saved answers"
        description={stats ? `Reused ${stats.reused} ${stats.reused === 1 ? 'time' : 'times'}` : undefined}
      >
        <div className="flex items-center gap-3">
          <span className="text-[0.9375rem] font-semibold tabular-nums">{stats?.saved ?? '–'}</span>
          <Button variant="ghost" size="sm" onClick={clear} disabled={clearing || !stats?.saved}>
            {clearing ? <Loader2 className="animate-spin" /> : null}
            Clear
          </Button>
        </div>
      </ListRow>
    </ListGroup>
  );
}

function ChatPreview({ s }: { s: AiSettingsState }) {
  const tk = toneKey(s.tone);
  const sample = tk === 'custom' ? 'How can I help you today?' : TONES[tk].sample;
  const emoji = emojiKey(s.emojiPolicy) === 'none' ? '' : emojiKey(s.emojiPolicy) === 'lots' ? ' 👋✨' : ' 👋';
  const name = s.agentName.trim() || 'Assistant';
  const bubbleIn = 'self-start rounded-[1.1rem] rounded-bl-[0.35rem] bg-[hsl(var(--bubble-in))] px-3 py-1.5 shadow-bubble';
  const bubbleOut =
    'self-end rounded-[1.1rem] rounded-br-[0.35rem] bg-[hsl(var(--bubble-out))] px-3 py-1.5 text-white shadow-bubble';
  return (
    <div className="glass-strong mx-auto w-full max-w-[20rem] overflow-hidden rounded-[2.25rem] p-2">
      <div className="overflow-hidden rounded-[1.85rem] bg-[hsl(var(--background)/0.55)]">
        <div className="flex items-center gap-2.5 border-b border-[hsl(var(--hairline))] px-4 py-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#6E6CF7] to-[#0A84FF] text-white">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[0.875rem] font-semibold leading-tight">{name}</p>
            <p className="text-[0.6875rem] text-success">{s.autoReplyEnabled ? 'online' : 'paused'}</p>
          </div>
        </div>
        <div className="flex min-h-[20rem] flex-col gap-1.5 px-3 py-4 text-[0.8125rem] leading-snug">
          <span className={bubbleIn}>Hi, do you deliver to my area?</span>
          <span className={cn(bubbleOut, 'max-w-[85%]')}>
            Hi! I&apos;m {name}{emoji} {sample}
          </span>
          <span className={cn(bubbleIn, 'mt-2')}>Are you a real person?</span>
          <span className={cn(bubbleOut, 'max-w-[85%]')}>{s.botDisclosureLine || 'I am an AI assistant.'}</span>
          <span className={cn(bubbleIn, 'mt-2')}>Can you give me a special discount?</span>
          <span className={cn(bubbleOut, 'max-w-[85%] opacity-95')}>{s.fallbackMessage}</span>
        </div>
      </div>
    </div>
  );
}

export default function AgentSettingsPage() {
  const [settings, setSettings] = useState<AiSettingsState | null>(null);
  const [saved, setSaved] = useState<AiSettingsState | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [replacingKey, setReplacingKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('general');
  const [alertSameAsBusiness, setAlertSameAsBusiness] = useState(false);
  const [faqDraft, setFaqDraft] = useState<string | null>(null);
  // Warn when alerts go to the number the assistant itself runs on
  const savedAlertPhone = saved?.ownerAlertPhone ?? null;
  useEffect(() => {
    if (tab !== 'alerts') return;
    apiFetch<HandoffLogListDto>('/assistant-debug/handoffs?limit=1')
      .then((r) => setAlertSameAsBusiness(r.alertPhoneIsBusinessNumber))
      .catch(() => setAlertSameAsBusiness(false));
  }, [tab, savedAlertPhone]);
  // Remember the open tab in the address so links and refreshes land on it
  useEffect(() => {
    const fromHash = window.location.hash.replace('#', '') as TabKey;
    if (TABS.some((t) => t.key === fromHash)) setTab(fromHash);
  }, []);
  const selectTab = (key: TabKey) => {
    setTab(key);
    window.history.replaceState(null, '', `#${key}`);
  };
  const [customTone, setCustomTone] = useState(false);

  useEffect(() => {
    apiFetch<AiSettingsState>('/knowledge-base/ai-settings')
      .then((s) => {
        setSettings(s);
        setSaved(s);
        setCustomTone(toneKey(s.tone) === 'custom');
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load your assistant settings.'));
  }, []);

  const dirty = useMemo(
    () => Boolean(settings && saved && (JSON.stringify(settings) !== JSON.stringify(saved) || apiKeyInput.trim())),
    [settings, saved, apiKeyInput],
  );

  function set<K extends keyof AiSettingsState>(key: K, value: AiSettingsState[K]) {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));
    setMessage(null);
  }

  async function handleSave() {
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
          answerCacheEnabled: settings.answerCacheEnabled,
          dailySummaryTime: settings.dailySummaryTime || '20:00',
          guardEnabled: settings.guardEnabled,
          guardStrictness: settings.guardStrictness,
          guardSummary: settings.guardSummary?.trim() || null,
          guardAllowedTopics: settings.guardAllowedTopics?.trim() || null,
          guardAvoidTopics: settings.guardAvoidTopics?.trim() || null,
          guardOffTopicReply: settings.guardOffTopicReply?.trim() || null,
        }),
      });
      setSettings(updated);
      setSaved(updated);
      setApiKeyInput('');
      setReplacingKey(false);
      setMessage('Saved. Your assistant uses the new settings from the next message.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your changes.');
    } finally {
      setSaving(false);
    }
  }

  async function handleClearApiKey() {
    if (!window.confirm('Remove your saved API key? The assistant will stop replying until a key is added again.')) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await apiFetch<AiSettingsState>('/knowledge-base/ai-settings', {
        method: 'PATCH',
        body: JSON.stringify({ clearApiKey: true }),
      });
      setSettings(updated);
      setSaved(updated);
      setApiKeyInput('');
      setMessage('API key removed.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove the API key.');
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
      setError(err instanceof ApiError ? err.message : 'That key did not work. Check it and try again.');
    } finally {
      setTestingKey(false);
    }
  }

  if (!settings) {
    return error ? (
      <Notice tone="error">{error}</Notice>
    ) : (
      <div className="space-y-4" aria-busy="true">
        <div className="h-9 w-56 animate-pulse rounded-xl bg-fill/12" />
        <div className="h-64 animate-pulse rounded-3xl bg-fill/10" />
      </div>
    );
  }

  const tk: ToneKey = customTone ? 'custom' : toneKey(settings.tone);
  const ek = emojiKey(settings.emojiPolicy);
  const schedule = settings.businessHoursJson ?? DEFAULT_SCHEDULE;
  const providerName = settings.provider === 'GEMINI' ? 'Gemini' : settings.provider === 'ANTHROPIC' ? 'Claude' : 'OpenAI';
  const zones = TIMEZONES.includes(settings.timezone) ? TIMEZONES : [settings.timezone, ...TIMEZONES];

  return (
    <div className="pb-28">
      <PageHeader
        title="Assistant"
        description="Decide how your assistant sounds and what it should know. Changes apply to the next message it sends."
      />

      <div className={cn('grid gap-8', tab === 'general' && 'xl:grid-cols-[minmax(0,1fr)_20rem]')}>
        <div className="min-w-0 space-y-7">
          {message && <Notice tone="success">{message}</Notice>}
          {error && <Notice tone="error">{error}</Notice>}

          {/* Master switch */}
          <div className="glass flex items-center gap-4 rounded-2xl px-4 py-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.9rem] bg-gradient-to-br from-[#6E6CF7] via-[#0A84FF] to-[#3FD0F2] text-white shadow-[inset_0_1px_0_hsl(0_0%_100%/0.35)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[1rem] font-semibold">Reply to customers automatically</p>
              <p className="text-[0.8125rem] text-muted-foreground">
                {settings.autoReplyEnabled
                  ? `${settings.agentName || 'Your assistant'} answers new WhatsApp messages for you.`
                  : 'Paused. New messages wait in your Inbox.'}
              </p>
            </div>
            <Switch
              aria-label="Reply to customers automatically"
              checked={settings.autoReplyEnabled}
              onCheckedChange={(v) => set('autoReplyEnabled', v)}
            />
          </div>

          <nav aria-label="Assistant sections" className="-mx-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
            <div role="tablist" className="glass inline-flex min-w-max gap-0.5 rounded-full p-1">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => selectTab(t.key)}
                  className={cn(
                    'rounded-full px-4 py-1.5 text-[0.875rem] font-medium transition-colors',
                    tab === t.key
                      ? 'bg-[hsl(var(--glass-bg))] text-foreground shadow-[0_1px_3px_hsl(var(--shadow-tint)/0.18)]'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </nav>

          {tab === 'general' && (
            <>
          <ListGroup title="Identity">
            <ListRow label="Name" description="What it calls itself in chats." icon={<IconTile icon={Smile} tone="indigo" />}>
              <Input
                aria-label="Assistant name"
                className="w-44 text-right sm:w-56"
                value={settings.agentName}
                onChange={(e) => set('agentName', e.target.value)}
              />
            </ListRow>
            <ListRow
              stacked
              label="Main goal"
              description="What should every conversation work towards?"
              icon={<IconTile icon={Target} tone="pink" />}
            >
              <Textarea
                rows={2}
                aria-label="Main goal"
                placeholder="e.g. Help customers choose the right paint and place an order"
                value={settings.primaryGoal}
                onChange={(e) => set('primaryGoal', e.target.value)}
              />
            </ListRow>
          </ListGroup>

          <ListGroup title="Personality">
            <ListRow stacked label="Tone of voice" icon={<IconTile icon={MessageCircleHeart} tone="orange" />}>
              <div className="space-y-2.5">
                <Segmented
                  aria-label="Tone of voice"
                  className="w-full sm:w-auto"
                  value={tk}
                  onChange={(v) => {
                    if (v === 'custom') {
                      setCustomTone(true);
                    } else {
                      setCustomTone(false);
                      set('tone', TONES[v].value);
                    }
                  }}
                  options={[
                    { value: 'warm', label: 'Warm' },
                    { value: 'professional', label: 'Professional' },
                    { value: 'upbeat', label: 'Upbeat' },
                    { value: 'custom', label: 'Custom' },
                  ]}
                />
                {tk === 'custom' && (
                  <Input
                    aria-label="Describe the tone"
                    placeholder="e.g. calm, respectful, uses simple Urdu and English"
                    value={settings.tone}
                    onChange={(e) => set('tone', e.target.value)}
                  />
                )}
              </div>
            </ListRow>
            <ListRow label="Emojis" icon={<IconTile icon={Smile} tone="green" />}>
              <Segmented
                aria-label="Emojis"
                size="sm"
                value={ek === 'custom' ? 'some' : ek}
                onChange={(v) => set('emojiPolicy', EMOJI[v].value)}
                options={[
                  { value: 'none', label: 'None' },
                  { value: 'some', label: 'A few' },
                  { value: 'lots', label: 'Lots' },
                ]}
              />
            </ListRow>
          </ListGroup>
            </>
          )}

          {tab === 'business' && (
            <>
          <ListGroup
            title="Your business"
            footer="The assistant also learns from everything you add in Knowledge."
          >
            <ListRow stacked label="Address and contact" icon={<IconTile icon={Briefcase} tone="blue" />}>
              <Input
                aria-label="Address and contact"
                placeholder="e.g. Shop 14, Liberty Market, Lahore · 0300 1234567"
                value={settings.contactInfo ?? ''}
                onChange={(e) => set('contactInfo', e.target.value)}
              />
            </ListRow>
            <ListRow stacked label="Anything else it should know" icon={<IconTile icon={Sparkles} tone="teal" />}>
              <Textarea
                rows={3}
                aria-label="Anything else it should know"
                placeholder="Delivery times, warranty, payment methods, things it should never promise…"
                value={settings.customInstructions ?? ''}
                onChange={(e) => set('customInstructions', e.target.value)}
              />
            </ListRow>
          </ListGroup>
            </>
          )}

          {tab === 'topics' && (
            <>
          <TopicProtection value={settings} onChange={(k, v) => set(k, v as AiSettingsState[typeof k])} />
            </>
          )}

          {tab === 'hours' && (
            <>
          <ListGroup
            title="Opening hours"
            footer={settings.businessHoursEnabled ? 'Outside these hours, customers get the away message once, and the assistant keeps the chat for your team.' : undefined}
          >
            <ListRow
              label="Send an away message when closed"
              icon={<IconTile icon={Clock} tone="orange" />}
            >
              <Switch
                aria-label="Send an away message when closed"
                checked={settings.businessHoursEnabled}
                onCheckedChange={(v) => {
                  set('businessHoursEnabled', v);
                  if (v && !settings.businessHoursJson) set('businessHoursJson', DEFAULT_SCHEDULE);
                }}
              />
            </ListRow>
            {settings.businessHoursEnabled && (
              <>
                {WEEK_DAY_KEYS.map((day) => {
                  const cfg = schedule[day] ?? DEFAULT_SCHEDULE[day];
                  const update = (patch: Partial<typeof cfg>) =>
                    set('businessHoursJson', { ...schedule, [day]: { ...cfg, ...patch } });
                  return (
                    <div key={day} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="w-10 text-[0.9375rem]">{DAY_SHORT[day]}</span>
                      <Switch
                        aria-label={`Open on ${DAY_SHORT[day]}`}
                        checked={cfg.enabled}
                        onCheckedChange={(v) => update({ enabled: v })}
                        className="scale-[0.8]"
                      />
                      {cfg.enabled ? (
                        <div className="ml-auto flex items-center gap-2 text-[0.875rem] text-muted-foreground">
                          <Input
                            type="time"
                            aria-label={`${DAY_SHORT[day]} opens`}
                            className="h-9 w-[7.5rem] tabular-nums"
                            value={cfg.open}
                            onChange={(e) => update({ open: e.target.value })}
                          />
                          to
                          <Input
                            type="time"
                            aria-label={`${DAY_SHORT[day]} closes`}
                            className="h-9 w-[7.5rem] tabular-nums"
                            value={cfg.close}
                            onChange={(e) => update({ close: e.target.value })}
                          />
                        </div>
                      ) : (
                        <span className="ml-auto text-[0.875rem] text-muted-foreground">Closed</span>
                      )}
                    </div>
                  );
                })}
                <ListRow label="Time zone">
                  <Select
                    aria-label="Time zone"
                    className="w-48"
                    value={settings.timezone}
                    onChange={(e) => set('timezone', e.target.value)}
                  >
                    {zones.map((z) => (
                      <option key={z} value={z}>
                        {z.replace('_', ' ')}
                      </option>
                    ))}
                  </Select>
                </ListRow>
                <ListRow stacked label="Away message">
                  <Textarea
                    rows={2}
                    aria-label="Away message"
                    value={settings.awayMessage}
                    onChange={(e) => set('awayMessage', e.target.value)}
                  />
                </ListRow>
              </>
            )}
          </ListGroup>
            </>
          )}

          {tab === 'alerts' && (
            <>
          <ListGroup title="Alerts for you">
            <ListRow
              label="Your WhatsApp number"
              description="We message you when a customer needs a human."
              icon={<IconTile icon={BellRing} tone="pink" />}
            >
              <Input
                aria-label="Your WhatsApp number"
                inputMode="tel"
                placeholder="+92 300 1234567"
                className="w-44 sm:w-52"
                value={settings.ownerAlertPhone ?? ''}
                onChange={(e) => set('ownerAlertPhone', e.target.value)}
              />
            </ListRow>
            {alertSameAsBusiness && (
              <div className="px-4 pb-3">
                <Notice tone="warning">
                  This is the number your assistant runs on. WhatsApp puts alerts sent to it in your own chat without a notification. Use a
                  different number, like your personal WhatsApp.
                </Notice>
              </div>
            )}
            <ListRow label="Daily summary" description="A short recap of chats and new leads.">
              <div className="flex items-center gap-3">
                {settings.dailySummaryEnabled && (
                  <Input
                    type="time"
                    aria-label="Daily summary time"
                    className="h-9 w-[7.5rem] tabular-nums"
                    value={settings.dailySummaryTime}
                    onChange={(e) => set('dailySummaryTime', e.target.value)}
                  />
                )}
                <Switch
                  aria-label="Daily summary"
                  checked={settings.dailySummaryEnabled}
                  onCheckedChange={(v) => set('dailySummaryEnabled', v)}
                />
              </div>
            </ListRow>
          </ListGroup>
            </>
          )}

          {tab === 'ai' && (
            <>
          <ListGroup
            title="AI model"
            footer="Your key is encrypted and never shown again. OpenAI or Gemini also power Knowledge search."
          >
            <ListRow label="Provider" icon={<IconTile icon={Sparkles} tone="indigo" />}>
              <Segmented
                aria-label="AI provider"
                size="sm"
                value={settings.provider}
                onChange={(provider) =>
                  setSettings((prev) => (prev ? { ...prev, provider, chatModel: DEFAULT_MODELS[provider] } : prev))
                }
                options={[
                  { value: 'OPENAI', label: 'OpenAI' },
                  { value: 'GEMINI', label: 'Gemini' },
                  { value: 'ANTHROPIC', label: 'Claude' },
                ]}
              />
            </ListRow>
            <ListRow
              stacked={!settings.hasApiKey || replacingKey}
              label="API key"
              description={
                settings.hasApiKey && !replacingKey
                  ? `${providerName} key ending ${settings.apiKeyLast4 ?? '••••'}`
                  : `Paste your ${providerName} API key.`
              }
              icon={<IconTile icon={KeyRound} tone="gray" />}
            >
              {settings.hasApiKey && !replacingKey ? (
                <div className="flex items-center gap-1.5">
                  <Button variant="ghost" size="sm" disabled={testingKey} onClick={() => void handleTestApiKey()}>
                    {testingKey ? <Loader2 className="animate-spin" /> : null}
                    Test
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setReplacingKey(true)}>
                    Replace
                  </Button>
                  <Button variant="destructive" size="sm" disabled={saving} onClick={() => void handleClearApiKey()}>
                    Remove
                  </Button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Input
                    type="password"
                    autoComplete="off"
                    aria-label="API key"
                    placeholder={settings.provider === 'GEMINI' ? 'AIza…' : settings.provider === 'ANTHROPIC' ? 'sk-ant-…' : 'sk-…'}
                    value={apiKeyInput}
                    onChange={(e) => {
                      setApiKeyInput(e.target.value);
                      if (e.target.value.trim() && !settings.useOwnApiKey) set('useOwnApiKey', true);
                    }}
                  />
                  <Button
                    variant="secondary"
                    disabled={testingKey || !apiKeyInput.trim()}
                    onClick={() => void handleTestApiKey()}
                  >
                    {testingKey ? <Loader2 className="animate-spin" /> : null}
                    Test
                  </Button>
                </div>
              )}
            </ListRow>
            {settings.provider === 'ANTHROPIC' && (
              <div className="px-4 py-3">
                <Notice tone="warning">
                  Claude writes replies only. Knowledge search still needs an OpenAI or Gemini key on the platform.
                </Notice>
              </div>
            )}
          </ListGroup>
          <AnswerMemory
            enabled={settings.answerCacheEnabled}
            onToggle={(v) => set('answerCacheEnabled', v)}
          />
            </>
          )}

          {tab === 'faqs' && <AssistantFaqs prefillQuestion={faqDraft} onPrefillUsed={() => setFaqDraft(null)} />}

          {tab === 'improvements' && <AssistantImprovements />}

          {tab === 'debug' && (
            <AssistantDebugging
              onAddFaq={(q) => {
                setFaqDraft(q);
                selectTab('faqs');
              }}
              onAddImprovement={() => selectTab('improvements')}
            />
          )}

          {tab === 'advanced' && (
            <>
              <div className="space-y-7">
                <ListGroup title="Wording">
                  <ListRow stacked label="When it doesn't know the answer">
                    <Textarea rows={2} aria-label="When it doesn't know the answer" value={settings.fallbackMessage} onChange={(e) => set('fallbackMessage', e.target.value)} />
                  </ListRow>
                  <ListRow stacked label="When asked if it's a bot">
                    <Textarea rows={2} aria-label="When asked if it's a bot" value={settings.botDisclosureLine} onChange={(e) => set('botDisclosureLine', e.target.value)} />
                  </ListRow>
                  <ListRow stacked label="Discounts">
                    <Input aria-label="Discounts" value={settings.discountRules} onChange={(e) => set('discountRules', e.target.value)} />
                  </ListRow>
                </ListGroup>

                <ListGroup
                  title="Accuracy"
                  footer="Higher values mean the assistant replies less often but is more certain. Below the threshold, it hands the chat to you."
                >
                  <ListRow
                    stacked
                    label="Confidence needed to reply"
                    description={`${Math.round(settings.minConfidenceThreshold * 100)}%`}
                  >
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      aria-label="Confidence needed to reply"
                      className="w-full accent-[hsl(var(--primary))]"
                      value={settings.minConfidenceThreshold}
                      onChange={(e) => set('minConfidenceThreshold', Number(e.target.value))}
                    />
                  </ListRow>
                  <ListRow
                    stacked
                    label="How closely knowledge must match"
                    description={`${Math.round(settings.similarityThreshold * 100)}%`}
                  >
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      aria-label="How closely knowledge must match"
                      className="w-full accent-[hsl(var(--primary))]"
                      value={settings.similarityThreshold}
                      onChange={(e) => set('similarityThreshold', Number(e.target.value))}
                    />
                  </ListRow>
                </ListGroup>

                <ListGroup title="Model">
                  <ListRow label="Model name" description="Leave as is unless you know you need another model.">
                    <Input
                      aria-label="Model name"
                      className="w-52 font-mono text-[0.8125rem]"
                      value={settings.chatModel}
                      onChange={(e) => set('chatModel', e.target.value)}
                    />
                  </ListRow>
                  <ListRow label="Use my own API key" description="Turn off to use the platform's shared key, if your plan includes one.">
                    <Switch
                      aria-label="Use my own API key"
                      checked={settings.useOwnApiKey}
                      onCheckedChange={(v) => set('useOwnApiKey', v)}
                    />
                  </ListRow>
                </ListGroup>
              </div>
            </>
          )}
        </div>

        {/* Live preview */}
        <aside className={cn('hidden', tab === 'general' && 'xl:block')}>
          <div className="sticky top-9">
            <p className="mb-3 text-center text-[0.8125rem] font-medium text-muted-foreground">Preview</p>
            <ChatPreview s={settings} />
          </div>
        </aside>
      </div>

      {/* Save bar */}
      <div
        className={cn(
          'pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4 transition-all duration-300 lg:pl-[17.5rem]',
          dirty ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0',
        )}
      >
        <div className="glass-strong pointer-events-auto flex items-center gap-3 rounded-full py-2 pl-5 pr-2">
          <span className="text-[0.875rem] font-medium">Unsaved changes</span>
          <Button
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => {
              setSettings(saved);
              setApiKeyInput('');
              setReplacingKey(false);
              setCustomTone(saved ? toneKey(saved.tone) === 'custom' : false);
            }}
          >
            Discard
          </Button>
          <Button size="sm" disabled={saving} onClick={() => void handleSave()}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            {saving ? 'Saving' : 'Save changes'}
          </Button>
        </div>
      </div>
    </div>
  );
}
