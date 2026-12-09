'use client';

import { memo, useRef, useState } from 'react';
import {
  FLOW_LEAD_FIELDS,
  FLOW_STAGES,
  FORM_FIELD_TYPES,
  type FlowMedia,
  type FlowNode,
  type FlowStepAction,
  type FlowTriggerDef,
  type FormField,
  type TestWebhookResultDto,
} from '@replymate/shared';
import { ChevronDown, ChevronUp, FileText, Loader2, Paperclip, Plus, Send, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { ApiError, API_BASE, apiFetch } from '@/lib/api-client';
import { FIELD_LABELS, FIELD_TYPE_LABELS, KEYCAPS, NODE_META } from './flow-nodes';

type AnyData = FlowNode['data'];

function rid(prefix: string): string {
  return `${prefix}${Math.random().toString(36).slice(2, 8)}`;
}

const STAGE_LABELS: Record<string, string> = {
  NEW: 'New',
  INTERESTED: 'Interested',
  FOLLOW_UP: 'Follow up',
  CONVERTED: 'Converted',
  LOST: 'Lost',
};

function TriggersEditor({ triggers, onChange }: { triggers: FlowTriggerDef[]; onChange: (t: FlowTriggerDef[]) => void }) {
  const update = (i: number, patch: Partial<FlowTriggerDef>) => onChange(triggers.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  return (
    <div className="space-y-3">
      {triggers.map((t, i) => (
        <div key={t.id} className="space-y-2.5 rounded-2xl bg-fill/8 p-3">
          <div className="flex items-center gap-2">
            <Select aria-label="Trigger type" value={t.type} onChange={(e) => update(i, { type: e.target.value as FlowTriggerDef['type'] })}>
              <option value="KEYWORD">Keyword</option>
              <option value="GENERAL">General message</option>
              <option value="NEW_CUSTOMER">New customer</option>
            </Select>
            <Button variant="ghost" size="icon" className="ml-auto" aria-label="Remove trigger" onClick={() => onChange(triggers.filter((_, j) => j !== i))}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          {t.type === 'KEYWORD' ? (
            <>
              <Select aria-label="How the message matches" value={t.match} onChange={(e) => update(i, { match: e.target.value as FlowTriggerDef['match'] })}>
                <option value="exact">Message is exactly</option>
                <option value="contains">Message contains</option>
                <option value="starts">Message starts with</option>
              </Select>
              <Input
                aria-label="Keywords"
                value={t.keywords}
                placeholder="menu, start, price list"
                maxLength={500}
                onChange={(e) => update(i, { keywords: e.target.value })}
              />
            </>
          ) : t.type === 'GENERAL' ? (
            <p className="text-[0.75rem] leading-snug text-muted-foreground">
              Runs when someone just says hi, hello, salam or how are you. Real questions still go to your assistant. Only one live flow
              can use this.
            </p>
          ) : (
            <p className="text-[0.75rem] leading-snug text-muted-foreground">
              Runs on someone’s first message. Only one live flow can use this.
            </p>
          )}
        </div>
      ))}
      {triggers.length < 20 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange([...triggers, { id: rid('t'), type: 'KEYWORD', keywords: '', match: 'exact' }])}
        >
          <Plus className="h-4 w-4" /> Add trigger
        </Button>
      )}
      <p className="text-[0.75rem] leading-snug text-muted-foreground">
        Separate keywords with commas. With no triggers, this flow only runs when another flow starts it.
      </p>
    </div>
  );
}

function ActionsEditor({ actions, onChange }: { actions: FlowStepAction[]; onChange: (a: FlowStepAction[]) => void }) {
  const update = (i: number, a: FlowStepAction) => onChange(actions.map((x, j) => (j === i ? a : x)));
  const blank = (type: FlowStepAction['type']): FlowStepAction => {
    switch (type) {
      case 'addTag':
      case 'removeTag':
        return { type, tag: '' };
      case 'setField':
        return { type, field: 'interest', value: '' };
      case 'setStage':
        return { type, stage: 'INTERESTED' };
      default:
        return { type: 'notifyTeam', text: 'A customer needs attention: {{name}} ({{phone}})' };
    }
  };
  return (
    <div className="space-y-3">
      {actions.map((a, i) => (
        <div key={i} className="space-y-2 rounded-2xl bg-fill/8 p-3">
          <div className="flex items-center gap-2">
            <Select aria-label="Action" value={a.type} onChange={(e) => update(i, blank(e.target.value as FlowStepAction['type']))}>
              <option value="addTag">Add a tag</option>
              <option value="removeTag">Remove a tag</option>
              <option value="setField">Save a field</option>
              <option value="setStage">Set the stage</option>
              <option value="notifyTeam">Alert your team</option>
            </Select>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Remove action"
              disabled={actions.length === 1}
              onClick={() => onChange(actions.filter((_, j) => j !== i))}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          {(a.type === 'addTag' || a.type === 'removeTag') && (
            <Input aria-label="Tag" value={a.tag} placeholder="hot-lead" maxLength={40} onChange={(e) => update(i, { ...a, tag: e.target.value })} />
          )}
          {a.type === 'setField' && (
            <>
              <Select aria-label="Field" value={a.field} onChange={(e) => update(i, { ...a, field: e.target.value as typeof a.field })}>
                {FIELD_OPTIONS.map((f) => (
                  <option key={f} value={f}>
                    {f === 'variable' ? 'Custom field' : (FIELD_LABELS[f] ?? f)}
                  </option>
                ))}
              </Select>
              {a.field === 'variable' && (
                <Input
                  aria-label="Custom field name"
                  value={a.variable ?? ''}
                  placeholder="order_size"
                  maxLength={40}
                  onChange={(e) => update(i, { ...a, variable: e.target.value.replace(/[^a-zA-Z0-9_]/g, '_') })}
                />
              )}
              <Input aria-label="Value" value={a.value} placeholder="e.g. Wholesale or {{last_answer}}" maxLength={500} onChange={(e) => update(i, { ...a, value: e.target.value })} />
            </>
          )}
          {a.type === 'setStage' && (
            <Select aria-label="Stage" value={a.stage} onChange={(e) => update(i, { ...a, stage: e.target.value as typeof a.stage })}>
              {FLOW_STAGES.map((st) => (
                <option key={st} value={st}>
                  {STAGE_LABELS[st]}
                </option>
              ))}
            </Select>
          )}
          {a.type === 'notifyTeam' && (
            <>
              <Textarea aria-label="Alert text" rows={3} value={a.text} maxLength={500} onChange={(e) => update(i, { ...a, text: e.target.value })} />
              <p className="text-[0.75rem] leading-snug text-muted-foreground">Shows in your notifications, and on WhatsApp if an alert number is set in Settings.</p>
            </>
          )}
        </div>
      ))}
      {actions.length < 10 && (
        <Button variant="ghost" size="sm" onClick={() => onChange([...actions, blank('addTag')])}>
          <Plus className="h-4 w-4" /> Add action
        </Button>
      )}
      <p className="text-[0.75rem] text-muted-foreground">Actions run silently: the customer doesn’t see them.</p>
    </div>
  );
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


function toKey(label: string, taken: string[]): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d)/, 'f_$1')
      .slice(0, 30) || 'field';
  let key = base;
  for (let i = 2; taken.includes(key); i++) key = `${base}_${i}`;
  return key;
}

function FormFieldsEditor({ fields, onChange }: { fields: FormField[]; onChange: (f: FormField[]) => void }) {
  const update = (id: string, patch: Partial<FormField>) => onChange(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const move = (i: number, dir: -1 | 1) => {
    const next = [...fields];
    const [item] = next.splice(i, 1);
    next.splice(i + dir, 0, item!);
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {fields.map((f, i) => (
        <div key={f.id} className="space-y-2.5 rounded-xl border border-[hsl(var(--hairline))] p-3">
          <div className="flex items-center gap-1">
            <span className="flex-1 text-[0.75rem] font-medium text-muted-foreground">Field {i + 1}</span>
            <label className="mr-1 flex items-center gap-1.5 text-[0.75rem] text-muted-foreground">
              Required
              <Switch aria-label="Required" checked={f.required} onCheckedChange={(v) => update(f.id, { required: v })} />
            </label>
            <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="rounded-full p-1 text-muted-foreground hover:bg-fill/15 disabled:opacity-30">
              <ChevronUp className="h-4 w-4" />
            </button>
            <button type="button" aria-label="Move down" disabled={i === fields.length - 1} onClick={() => move(i, 1)} className="rounded-full p-1 text-muted-foreground hover:bg-fill/15 disabled:opacity-30">
              <ChevronDown className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={`Remove field ${i + 1}`}
              disabled={fields.length <= 1}
              onClick={() => onChange(fields.filter((x) => x.id !== f.id))}
              className="rounded-full p-1 text-muted-foreground hover:bg-fill/15 hover:text-destructive disabled:opacity-30"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <Input aria-label="Question" value={f.label} maxLength={300} placeholder="What’s your email?" onChange={(e) => update(f.id, { label: e.target.value })} />
          <div className="flex gap-2">
            <Select
              aria-label="Answer type"
              className="w-[7.75rem] shrink-0"
              value={f.type}
              onChange={(e) => update(f.id, { type: e.target.value as FormField['type'] })}
            >
              {FORM_FIELD_TYPES.map((t) => (
                <option key={t} value={t}>
                  {FIELD_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
            <Input
              aria-label="Field name"
              className="font-mono text-[0.8125rem]"
              value={f.key}
              maxLength={40}
              onChange={(e) => update(f.id, { key: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })}
            />
          </div>
          {f.type === 'choice' && (
            <Input
              aria-label="Choices"
              value={(f.options ?? []).join(', ')}
              placeholder="Small, Medium, Large"
              onChange={(e) =>
                update(f.id, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean).slice(0, 10) })
              }
            />
          )}
          <Select
            aria-label="Also save to"
            value={f.saveTo ?? ''}
            onChange={(e) => update(f.id, { saveTo: (e.target.value || null) as FormField['saveTo'] })}
          >
            <option value="">Don’t save on the lead</option>
            {FLOW_LEAD_FIELDS.map((k) => (
              <option key={k} value={k}>
                Also save as lead {FIELD_LABELS[k]}
              </option>
            ))}
          </Select>
        </div>
      ))}
      {fields.length < 20 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            onChange([
              ...fields,
              {
                id: `f${Date.now().toString(36)}`,
                label: '',
                key: toKey(`field ${fields.length + 1}`, fields.map((x) => x.key)),
                type: 'text',
                required: true,
                saveTo: null,
              },
            ])
          }
        >
          <Plus className="h-4 w-4" /> Add field
        </Button>
      )}
    </div>
  );
}

function PairsEditor({
  pairs,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
  addLabel,
  max,
}: {
  pairs: Array<{ key: string; value: string }>;
  onChange: (p: Array<{ key: string; value: string }>) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
  addLabel: string;
  max: number;
}) {
  return (
    <div className="space-y-2">
      {pairs.map((p, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            aria-label="Name"
            className="w-[38%] font-mono text-[0.8125rem]"
            value={p.key}
            maxLength={100}
            placeholder={keyPlaceholder}
            onChange={(e) => onChange(pairs.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}
          />
          <Input
            aria-label="Value"
            className="flex-1 font-mono text-[0.8125rem]"
            value={p.value}
            maxLength={1000}
            placeholder={valuePlaceholder}
            onChange={(e) => onChange(pairs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
          />
          <button
            type="button"
            aria-label="Remove"
            className="rounded-full p-1.5 text-muted-foreground hover:bg-fill/15 hover:text-foreground"
            onClick={() => onChange(pairs.filter((_, j) => j !== i))}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
      {pairs.length < max && (
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange([...pairs, { key: '', value: '' }])}>
          <Plus className="h-4 w-4" /> {addLabel}
        </Button>
      )}
    </div>
  );
}

function WebhookTester({ data }: { data: Extract<FlowNode, { type: 'webhook' }>['data'] }) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestWebhookResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setTesting(true);
    setError(null);
    setResult(null);
    try {
      setResult(
        await apiFetch<TestWebhookResultDto>('/flows/webhook-test', {
          method: 'POST',
          body: JSON.stringify({
            method: data.method,
            url: data.url,
            headers: data.headers.filter((h) => h.key.trim()),
            body: data.body.filter((b) => b.key.trim()),
            includeAll: data.includeAll,
          }),
        }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the test.');
    } finally {
      setTesting(false);
    }
  }
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="sm" onClick={run} disabled={testing || !data.url.trim()}>
        {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        Send a test
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
      {result && (
        <div className="space-y-2">
          <Notice tone={result.ok ? 'success' : 'error'}>{result.message}</Notice>
          {Object.keys(result.sent).length > 0 && (
            <pre className="max-h-40 overflow-auto rounded-xl bg-fill/10 p-3 text-[0.75rem] leading-snug">
              {JSON.stringify(result.sent, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

const FIELD_OPTIONS = [...FLOW_LEAD_FIELDS, 'variable'] as const;

export const FlowInspector = memo(function FlowInspector({
  node,
  onChange,
  onDelete,
  onRemoveOption,
  triggers,
  onTriggersChange,
  otherFlows = [],
  availableKeys = [],
}: {
  availableKeys?: string[];
  otherFlows?: Array<{ id: string; name: string }>;
  node: FlowNode | null;
  onChange: (data: AnyData) => void;
  onDelete: () => void;
  onRemoveOption: (optionId: string) => void;
  triggers: FlowTriggerDef[];
  onTriggersChange: (t: FlowTriggerDef[]) => void;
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
          <Field label="Start this flow when">
            <TriggersEditor triggers={triggers} onChange={onTriggersChange} />
          </Field>
        )}

        {node.type === 'actions' && <ActionsEditor actions={node.data.actions} onChange={(actions) => set({ actions })} />}

        {node.type === 'randomizer' && (
          <>
            <div className="space-y-2">
              {node.data.branches.map((b, i) => (
                <div key={b.id} className="flex items-center gap-2">
                  <Input
                    aria-label="Branch name"
                    value={b.label}
                    maxLength={40}
                    onChange={(e) => set({ branches: node.data.branches.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                  />
                  <Input
                    aria-label="Weight"
                    type="number"
                    min={1}
                    max={100}
                    className="w-20"
                    value={b.weight}
                    onChange={(e) =>
                      set({
                        branches: node.data.branches.map((x, j) =>
                          j === i ? { ...x, weight: Math.min(100, Math.max(1, Number(e.target.value) || 1)) } : x,
                        ),
                      })
                    }
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove branch"
                    disabled={node.data.branches.length <= 2}
                    onClick={() => onRemoveOption(b.id)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            {node.data.branches.length < 6 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  set({
                    branches: [
                      ...node.data.branches,
                      { id: rid('b'), label: String.fromCharCode(65 + node.data.branches.length), weight: 50 },
                    ],
                  })
                }
              >
                <Plus className="h-4 w-4" /> Add branch
              </Button>
            )}
            <p className="text-[0.75rem] leading-snug text-muted-foreground">
              Each customer goes down one branch at random. Bigger numbers get more customers. Use it to test two messages.
            </p>
          </>
        )}

        {node.type === 'startFlow' && (
          <Field label="Flow to start" hint="This flow ends and the chosen one starts from its beginning.">
            <Select aria-label="Flow to start" value={node.data.flowId} onChange={(e) => set({ flowId: e.target.value })}>
              <option value="">Choose a flow</option>
              {otherFlows.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </Field>
        )}

        {node.type === 'comment' && (
          <>
            <Field label="Note">
              <Textarea rows={5} value={node.data.text} maxLength={1000} placeholder="Explain this part for your team" onChange={(e) => set({ text: e.target.value })} />
            </Field>
            <Field label="Colour">
              <Segmented
                aria-label="Colour"
                value={node.data.color}
                onChange={(color) => set({ color })}
                options={[
                  { value: 'yellow', label: 'Yellow' },
                  { value: 'blue', label: 'Blue' },
                  { value: 'green', label: 'Green' },
                  { value: 'pink', label: 'Pink' },
                ]}
              />
            </Field>
            <p className="text-[0.75rem] text-muted-foreground">Customers never see notes.</p>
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

        {node.type === 'form' && (
          <>
            <Field label="Opening message" hint="Optional. Sent before the first question.">
              <Textarea
                rows={2}
                value={node.data.intro ?? ''}
                maxLength={1500}
                placeholder="Please share a few details so we can book you in."
                onChange={(e) => set({ intro: e.target.value })}
              />
            </Field>
            <Field
              label="Fields"
              hint="Asked one at a time. Wrong emails, phone numbers or choices are asked again. Field names are used in webhooks, like {{email}}."
            >
              <FormFieldsEditor fields={node.data.fields} onChange={(fields) => set({ fields })} />
            </Field>
            <Field label="Message when finished" hint="Optional.">
              <Textarea
                rows={2}
                value={node.data.doneText ?? ''}
                maxLength={1500}
                placeholder="Thank you! We’ve got your details."
                onChange={(e) => set({ doneText: e.target.value })}
              />
            </Field>
          </>
        )}

        {node.type === 'webhook' && (
          <>
            <Field label="Address" hint="Where the answers are sent, for example a Zapier, Make or Google Apps Script webhook.">
              <div className="flex gap-2">
                <Select
                  aria-label="Method"
                  className="w-[6.5rem] shrink-0"
                  value={node.data.method}
                  onChange={(e) => set({ method: e.target.value as 'POST' | 'PUT' | 'GET' })}
                >
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                  <option value="GET">GET</option>
                </Select>
                <Input
                  aria-label="Webhook address"
                  className="font-mono text-[0.8125rem]"
                  value={node.data.url}
                  maxLength={500}
                  placeholder="https://hooks.zapier.com/…"
                  onChange={(e) => set({ url: e.target.value.trim() })}
                />
              </div>
            </Field>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-[0.875rem] font-medium">Send all answers</p>
                <p className="text-[0.75rem] text-muted-foreground">Phone, name, lead details and every form field</p>
              </div>
              <Switch aria-label="Send all answers" checked={node.data.includeAll} onCheckedChange={(v) => set({ includeAll: v })} />
            </div>
            <Field label={node.data.includeAll ? 'Extra fields' : 'Fields to send'}>
              <PairsEditor
                pairs={node.data.body}
                onChange={(body) => set({ body })}
                keyPlaceholder="customer_email"
                valuePlaceholder="{{email}}"
                addLabel="Add field"
                max={40}
              />
            </Field>
            <div className="space-y-1.5">
              <p className="text-[0.75rem] text-muted-foreground">You can use:</p>
              <div className="flex flex-wrap gap-1.5">
                {['phone', 'name', 'city', 'interest', 'budget', 'last_answer', 'tags', ...availableKeys].map((k) => (
                  <code key={k} className="rounded-md bg-fill/12 px-1.5 py-0.5 text-[0.75rem]">{`{{${k}}}`}</code>
                ))}
              </div>
            </div>
            <Field label="Headers" hint="Optional, e.g. Authorization for your app.">
              <PairsEditor
                pairs={node.data.headers}
                onChange={(headers) => set({ headers })}
                keyPlaceholder="Authorization"
                valuePlaceholder="Bearer …"
                addLabel="Add header"
                max={10}
              />
            </Field>
            <WebhookTester data={node.data} />
            <p className="text-[0.75rem] leading-snug text-muted-foreground">
              Connect the <span className="font-medium text-foreground">Sent</span> exit for what happens next, and{' '}
              <span className="font-medium text-foreground">Failed</span> for a backup, like passing the chat to your team.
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
});
