'use client';

import { useRef, useState } from 'react';
import { FLOW_LEAD_FIELDS, type FlowMedia, type FlowNode, type FlowTrigger } from '@replymate/shared';
import { FileText, Loader2, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { ApiError, API_BASE, apiFetch } from '@/lib/api-client';
import { FIELD_LABELS, KEYCAPS, NODE_META } from './flow-nodes';

type AnyData = FlowNode['data'];

export interface TriggerSettings {
  trigger: FlowTrigger;
  keywords: string;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[0.8125rem]">{label}</Label>
      {children}
      {hint && <p className="text-[0.75rem] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

function MediaPicker({ media, onChange }: { media?: FlowMedia | null; onChange: (m: FlowMedia | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      onChange(await apiFetch<FlowMedia>('/flows/media', { method: 'POST', body: form }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="space-y-2">
      {media ? (
        <div className="overflow-hidden rounded-xl border border-[hsl(var(--hairline))]">
          {media.mimeType.startsWith('image/') && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`${API_BASE}/flows/media?key=${encodeURIComponent(media.storageKey)}`}
              alt=""
              className="max-h-40 w-full bg-fill/10 object-contain"
            />
          )}
          <div className="flex items-center gap-2 px-3 py-2 text-[0.8125rem]">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="flex-1 truncate">{media.fileName}</span>
            <button
              type="button"
              aria-label="Remove file"
              className="rounded-full p-1 text-muted-foreground hover:bg-fill/15 hover:text-foreground"
              onClick={() => onChange(null)}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => input.current?.click()}>
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
          Attach image or file
        </Button>
      )}
      <input
        ref={input}
        type="file"
        className="hidden"
        accept="image/jpeg,image/png,image/webp,video/mp4,application/pdf,.doc,.docx,.xls,.xlsx"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />
      {error && <Notice tone="error">{error}</Notice>}
      <p className="text-[0.75rem] text-muted-foreground">Images, MP4 video, PDF, Word or Excel, up to 16 MB.</p>
    </div>
  );
}

const FIELD_OPTIONS = [...FLOW_LEAD_FIELDS, 'variable'] as const;

export function FlowInspector({
  node,
  onChange,
  onDelete,
  onRemoveOption,
  trigger,
  onTriggerChange,
}: {
  node: FlowNode | null;
  onChange: (data: AnyData) => void;
  onDelete: () => void;
  onRemoveOption: (optionId: string) => void;
  trigger: TriggerSettings;
  onTriggerChange: (t: TriggerSettings) => void;
}) {
  if (!node) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 py-10 text-center">
        <p className="text-[0.9375rem] font-semibold">Select a step</p>
        <p className="mt-1 text-[0.8125rem] leading-snug text-muted-foreground">
          Click a step on the canvas to edit it. Drag from a dot on the right to connect it to the next step.
        </p>
      </div>
    );
  }

  const meta = NODE_META[node.type];
  const set = (patch: Partial<AnyData>) => onChange({ ...node.data, ...patch } as AnyData);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-[hsl(var(--hairline))] px-5 py-4">
        <div>
          <p className="text-[1.0625rem] font-semibold tracking-[-0.01em]">{meta.label}</p>
          <p className="text-[0.8125rem] text-muted-foreground">{meta.hint}</p>
        </div>
        {node.type !== 'start' && (
          <Button variant="destructive" size="icon" aria-label="Delete step" onClick={onDelete}>
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {node.type === 'start' && (
          <>
            <Field label="Start this flow when">
              <Segmented
                aria-label="Start this flow when"
                value={trigger.trigger}
                onChange={(v) => onTriggerChange({ ...trigger, trigger: v })}
                options={[
                  { value: 'NEW_CUSTOMER', label: 'New customer' },
                  { value: 'KEYWORD', label: 'Keyword' },
                ]}
              />
            </Field>
            {trigger.trigger === 'KEYWORD' ? (
              <Field label="Keywords" hint="Separate with commas. The flow starts when a message is one of these words, any time.">
                <Input
                  value={trigger.keywords}
                  placeholder="menu, start, price list"
                  maxLength={500}
                  onChange={(e) => onTriggerChange({ ...trigger, keywords: e.target.value })}
                />
              </Field>
            ) : (
              <p className="text-[0.8125rem] leading-snug text-muted-foreground">
                Runs on someone’s first message. Only one new-customer flow can be on at a time.
              </p>
            )}
          </>
        )}

        {node.type === 'message' && (
          <>
            <Field label="Message">
              <Textarea
                rows={5}
                value={node.data.text}
                maxLength={1500}
                placeholder="Here is our latest price list 👇"
                onChange={(e) => set({ text: e.target.value })}
              />
            </Field>
            <Field label="Attachment">
              <MediaPicker media={node.data.media} onChange={(media) => set({ media })} />
            </Field>
          </>
        )}

        {node.type === 'menu' && (
          <>
            <Field label="Message" hint="The numbered choices are added below it automatically.">
              <Textarea
                rows={3}
                value={node.data.text}
                maxLength={1500}
                placeholder="How can we help you?"
                onChange={(e) => set({ text: e.target.value })}
              />
            </Field>
            <Field label="Choices" hint="Customers reply with the number or the words. Anything else gets an AI answer, then the menu again.">
              <div className="space-y-2">
                {node.data.options.map((o, i) => (
                  <div key={o.id} className="flex items-center gap-2">
                    <span className="w-6 shrink-0 text-center">{KEYCAPS[i]}</span>
                    <Input
                      value={o.label}
                      maxLength={80}
                      aria-label={`Choice ${i + 1}`}
                      onChange={(e) =>
                        set({ options: node.data.options.map((x) => (x.id === o.id ? { ...x, label: e.target.value } : x)) })
                      }
                    />
                    <button
                      type="button"
                      aria-label={`Remove choice ${i + 1}`}
                      disabled={node.data.options.length <= 1}
                      className="rounded-full p-1.5 text-muted-foreground hover:bg-fill/15 hover:text-foreground disabled:opacity-30"
                      onClick={() => onRemoveOption(o.id)}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                {node.data.options.length < 10 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      set({
                        options: [
                          ...node.data.options,
                          { id: `o${Date.now().toString(36)}`, label: `Choice ${node.data.options.length + 1}` },
                        ],
                      })
                    }
                  >
                    <Plus className="h-4 w-4" /> Add choice
                  </Button>
                )}
              </div>
            </Field>
          </>
        )}

        {node.type === 'question' && (
          <>
            <Field label="Question">
              <Textarea
                rows={3}
                value={node.data.text}
                maxLength={1500}
                placeholder="What is your name?"
                onChange={(e) => set({ text: e.target.value })}
              />
            </Field>
            <Field label="Save the answer to" hint="Saved answers appear on the customer in Leads.">
              <Select
                value={node.data.saveTo}
                onChange={(e) => set({ saveTo: e.target.value as (typeof FIELD_OPTIONS)[number] })}
              >
                {FIELD_OPTIONS.map((f) => (
                  <option key={f} value={f}>
                    {FIELD_LABELS[f]}
                  </option>
                ))}
              </Select>
            </Field>
            {node.data.saveTo === 'variable' && (
              <Field label="Custom field name" hint="Letters, numbers and _ only. Use it later in a Condition.">
                <Input
                  value={node.data.variable ?? ''}
                  placeholder="order_number"
                  maxLength={40}
                  onChange={(e) => set({ variable: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })}
                />
              </Field>
            )}
          </>
        )}

        {node.type === 'condition' && (
          <>
            <Field label="Check">
              <Select
                value={node.data.field}
                onChange={(e) => set({ field: e.target.value as typeof node.data.field })}
              >
                {[...FLOW_LEAD_FIELDS, 'variable', 'lastAnswer', 'tag'].map((f) => (
                  <option key={f} value={f}>
                    {FIELD_LABELS[f]}
                  </option>
                ))}
              </Select>
            </Field>
            {node.data.field === 'variable' && (
              <Field label="Custom field name">
                <Input
                  value={node.data.variable ?? ''}
                  placeholder="order_number"
                  maxLength={40}
                  onChange={(e) => set({ variable: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })}
                />
              </Field>
            )}
            <Field label="Rule">
              <Select
                value={node.data.operator}
                onChange={(e) => set({ operator: e.target.value as typeof node.data.operator })}
              >
                <option value="contains">{node.data.field === 'tag' ? 'has a tag containing' : 'contains'}</option>
                <option value="equals">{node.data.field === 'tag' ? 'has the tag' : 'is exactly'}</option>
                <option value="is_empty">{node.data.field === 'tag' ? 'has no tags' : 'is empty'}</option>
                <option value="not_empty">{node.data.field === 'tag' ? 'has any tag' : 'is not empty'}</option>
              </Select>
            </Field>
            {(node.data.operator === 'contains' || node.data.operator === 'equals') && (
              <Field label="Value" hint="Not case-sensitive.">
                <Input
                  value={node.data.value}
                  maxLength={200}
                  placeholder="lahore"
                  onChange={(e) => set({ value: e.target.value })}
                />
              </Field>
            )}
          </>
        )}

        {node.type === 'tag' && (
          <Field label="Tag" hint="Added to the customer in Leads, and usable in Conditions.">
            <Input value={node.data.tag} maxLength={40} placeholder="VIP" onChange={(e) => set({ tag: e.target.value })} />
          </Field>
        )}

        {node.type === 'wait' && (
          <>
            <Field label="Wait for">
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={1}
                  max={10000}
                  className="w-24 tabular-nums"
                  value={node.data.amount}
                  onChange={(e) => set({ amount: Math.max(1, Math.min(10000, Math.round(Number(e.target.value) || 1))) })}
                />
                <Select
                  value={node.data.unit}
                  onChange={(e) => set({ unit: e.target.value as typeof node.data.unit })}
                >
                  <option value="minutes">minutes</option>
                  <option value="hours">hours</option>
                  <option value="days">days</option>
                </Select>
              </div>
            </Field>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-[0.875rem] font-medium">Stop if the customer replies</p>
                <p className="text-[0.75rem] text-muted-foreground">Good for “are you still interested?” follow-ups</p>
              </div>
              <Switch
                aria-label="Stop if the customer replies"
                checked={node.data.cancelOnReply}
                onCheckedChange={(v) => set({ cancelOnReply: v })}
              />
            </div>
            <p className="text-[0.75rem] leading-snug text-muted-foreground">
              Follow-ups wait for your opening hours if they’re set.
            </p>
          </>
        )}

        {node.type === 'handoff' && (
          <Field label="Message to the customer" hint="Optional. Your assistant stops and you get a “human reply needed” alert.">
            <Textarea
              rows={3}
              value={node.data.text ?? ''}
              maxLength={1500}
              placeholder="Sure! Someone from our team will reply here shortly."
              onChange={(e) => set({ text: e.target.value })}
            />
          </Field>
        )}

        {node.type === 'ai' && (
          <p className="text-[0.875rem] leading-relaxed text-muted-foreground">
            The flow ends and your assistant answers from here, using your business info and Knowledge. If the customer just picked a
            menu choice, the assistant answers about that choice.
          </p>
        )}
      </div>
    </div>
  );
}
