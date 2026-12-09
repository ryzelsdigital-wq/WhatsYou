'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { ConversationDetailDto, InboxAgentDto } from '@replymate/shared';
import { Copy, Hand, Loader2, MoonStar, Sparkles, Users, X } from 'lucide-react';
import { TagInput } from '@/components/contacts/tag-input';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';

type Conv = ConversationDetailDto['conversation'];

const STAGES: Array<{ value: Conv['leadStatus']; label: string }> = [
  { value: 'NEW', label: 'New' },
  { value: 'INTERESTED', label: 'Interested' },
  { value: 'FOLLOW_UP', label: 'Follow up' },
  { value: 'CONVERTED', label: 'Converted' },
  { value: 'LOST', label: 'Lost' },
];

const SCORE: Record<Conv['leadScore'], { label: string; variant: 'destructive' | 'warning' | 'secondary' }> = {
  HOT: { label: 'Hot', variant: 'destructive' },
  WARM: { label: 'Warm', variant: 'warning' },
  COLD: { label: 'Cold', variant: 'secondary' },
};

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="border-t border-[hsl(var(--hairline))] px-5 py-4">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="text-[0.8125rem] font-semibold text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A text field that saves when it loses focus, if it changed. */
function SaveOnBlur({
  label,
  value,
  placeholder,
  multiline,
  maxLength,
  onSave,
}: {
  label: string;
  value: string | null;
  placeholder?: string;
  multiline?: boolean;
  maxLength: number;
  onSave: (v: string | null) => Promise<void>;
}) {
  const [text, setText] = useState(value ?? '');
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(value ?? ''), [value]);
  const commit = async () => {
    const next = text.trim() || null;
    if (next === (value ?? null)) return;
    setSaving(true);
    try {
      await onSave(next);
    } finally {
      setSaving(false);
    }
  };
  const common = {
    'aria-label': label,
    value: text,
    placeholder,
    maxLength,
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setText(e.target.value),
    onBlur: () => void commit(),
  };
  return (
    <label className="block space-y-1">
      <span className="flex items-center gap-1.5 text-[0.75rem] text-muted-foreground">
        {label}
        {saving && <Loader2 className="h-3 w-3 animate-spin" />}
      </span>
      {multiline ? <Textarea rows={4} {...common} /> : <Input className="h-9" {...common} />}
    </label>
  );
}

export function ContactPanel({
  conv,
  agents,
  allTags,
  busy,
  onClose,
  onChanged,
  onError,
  onTakeOver,
  onResumeAi,
  onAssign,
}: {
  conv: Conv;
  agents: InboxAgentDto[];
  allTags: string[];
  busy: boolean;
  onClose?: () => void;
  onChanged: () => void;
  onError: (msg: string) => void;
  onTakeOver: () => void;
  onResumeAi: () => void;
  onAssign: (userId: string | null) => void;
}) {
  const [tags, setTags] = useState(conv.tags);
  useEffect(() => setTags(conv.tags), [conv.id, conv.tags]);
  const [copied, setCopied] = useState(false);

  const patch = async (body: Record<string, unknown>) => {
    try {
      await apiFetch(`/contacts/${conv.leadId}`, { method: 'PATCH', body: JSON.stringify(body) });
      onChanged();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Could not save that change.');
      throw err;
    }
  };

  const name = conv.customerName || conv.savedName || `+${conv.phoneNumber}`;
  const muted = !!conv.aiMutedUntil && conv.mode === 'AI';
  const aiOn = conv.mode === 'AI' && !muted;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-5 pb-1 pt-4">
        <h2 className="text-[0.9375rem] font-semibold">Contact</h2>
        {onClose && (
          <Button variant="ghost" size="icon" aria-label="Close details" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      <div className="scroll-soft flex-1 overflow-y-auto">
        <div className="flex flex-col items-center px-5 pb-4 pt-2 text-center">
          <Avatar name={name} size={64} />
          <p className="mt-2.5 text-[1.0625rem] font-semibold leading-tight">{name}</p>
          <button
            type="button"
            className="mt-1 inline-flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground hover:text-foreground"
            onClick={() => {
              void navigator.clipboard?.writeText(`+${conv.phoneNumber}`);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            +{conv.phoneNumber} <Copy className="h-3.5 w-3.5" />
            {copied && <span className="text-primary">Copied</span>}
          </button>
          {conv.savedName && conv.customerName && conv.savedName !== conv.customerName && (
            <p className="mt-0.5 text-[0.75rem] text-muted-foreground">Saved in your phone as {conv.savedName}</p>
          )}
          <div className="mt-2">
            <Badge variant={SCORE[conv.leadScore].variant}>{SCORE[conv.leadScore].label} lead</Badge>
          </div>
        </div>

        <Section title="Assistant">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-[0.875rem] font-medium">
                {aiOn ? (
                  <>
                    <Sparkles className="h-4 w-4 text-primary" /> Replying to this customer
                  </>
                ) : muted ? (
                  <>
                    <MoonStar className="h-4 w-4 text-warning" /> Paused for off-topic messages
                  </>
                ) : (
                  <>
                    <Hand className="h-4 w-4 text-warning" /> Paused, your team is replying
                  </>
                )}
              </p>
              <p className="mt-0.5 text-[0.75rem] leading-snug text-muted-foreground">
                {aiOn
                  ? 'Turn off to reply yourself.'
                  : muted
                    ? `Starts again at ${new Date(conv.aiMutedUntil!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, or turn it on now.`
                    : 'Turn on to let the assistant answer again.'}
              </p>
            </div>
            <Switch
              aria-label="Assistant replies"
              checked={aiOn}
              disabled={busy}
              onCheckedChange={(v) => (v ? onResumeAi() : onTakeOver())}
            />
          </div>
        </Section>

        <Section title="Assigned to">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
            <Select
              aria-label="Assigned to"
              className="h-9"
              value={conv.assignedAgentId ?? ''}
              onChange={(e) => onAssign(e.target.value || null)}
            >
              <option value="">Nobody</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </div>
        </Section>

        <Section title="Tags">
          <TagInput
            value={tags}
            suggestions={allTags}
            onChange={(next) => {
              const prev = tags;
              setTags(next);
              patch({ tags: next }).catch(() => setTags(prev));
            }}
          />
        </Section>

        <Section title="Stage">
          <Select aria-label="Stage" className="h-9" value={conv.leadStatus} onChange={(e) => void patch({ status: e.target.value }).catch(() => {})}>
            {STAGES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </Section>

        <Section title="Details">
          <div className="space-y-3">
            <SaveOnBlur key={`n${conv.id}`} label="Name" value={conv.customerName} maxLength={120} placeholder={conv.savedName ?? 'Customer name'} onSave={(v) => patch({ name: v })} />
            <SaveOnBlur key={`c${conv.id}`} label="City" value={conv.leadCity} maxLength={120} onSave={(v) => patch({ city: v })} />
            <SaveOnBlur key={`i${conv.id}`} label="Interested in" value={conv.leadInterest} maxLength={300} onSave={(v) => patch({ interest: v })} />
            <SaveOnBlur key={`b${conv.id}`} label="Budget" value={conv.leadBudget} maxLength={120} onSave={(v) => patch({ budget: v })} />
          </div>
        </Section>

        <Section title="Notes">
          <SaveOnBlur
            key={`no${conv.id}`}
            label="Team notes"
            value={conv.leadNotes}
            multiline
            maxLength={4000}
            placeholder="Only your team sees this"
            onSave={(v) => patch({ notes: v })}
          />
        </Section>

        {conv.leadSummary && (
          <Section title="Summary">
            <p className="flex items-start gap-2 text-[0.8125rem] leading-snug text-muted-foreground">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              {conv.leadSummary}
            </p>
          </Section>
        )}

        <div className="px-5 pb-5 pt-1">
          <Link href={`/dashboard/contacts?search=${conv.phoneNumber}`} className="text-[0.8125rem] font-medium text-primary hover:underline">
            Open in Contacts
          </Link>
        </div>
      </div>
    </div>
  );
}
