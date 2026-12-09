'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AssistantImprovementDto, ImprovementKind } from '@replymate/shared';
import { ArrowRight, Check, Lightbulb, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { IconTile } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';

type Draft = { kind: ImprovementKind; phrase: string; text: string };

function ImprovementForm({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  initial?: Draft;
  busy: boolean;
  onSave: (v: Draft) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [v, setV] = useState<Draft>(initial ?? { kind: 'ALIAS', phrase: '', text: '' });
  const ready = v.text.trim().length >= 2 && (v.kind === 'NOTE' || v.phrase.trim().length > 0);

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if ((await onSave(v)) && !initial) setV({ kind: v.kind, phrase: '', text: '' });
      }}
    >
      <Segmented
        aria-label="Type of improvement"
        value={v.kind}
        onChange={(kind) => setV({ ...v, kind })}
        options={[
          { value: 'ALIAS', label: 'Customer wording' },
          { value: 'NOTE', label: 'Instruction' },
        ]}
      />
      {v.kind === 'ALIAS' ? (
        <div className="grid gap-2.5 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
          <Input
            aria-label="Customers say"
            placeholder="Customers say, e.g. weathershield, weather shield"
            value={v.phrase}
            maxLength={120}
            onChange={(e) => setV({ ...v, phrase: e.target.value })}
          />
          <ArrowRight className="hidden h-4 w-4 text-muted-foreground sm:block" />
          <Input
            aria-label="They mean"
            placeholder="They mean, e.g. Ace Weather Defender (exterior paint)"
            value={v.text}
            maxLength={600}
            onChange={(e) => setV({ ...v, text: e.target.value })}
          />
        </div>
      ) : (
        <Textarea
          aria-label="Instruction"
          rows={2}
          placeholder="e.g. Always ask the customer’s city before giving a price."
          value={v.text}
          maxLength={600}
          onChange={(e) => setV({ ...v, text: e.target.value })}
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[0.75rem] text-muted-foreground">
          {v.kind === 'ALIAS' ? 'Separate different words with commas.' : 'Keep it short and specific.'}
        </p>
        <div className="flex gap-2">
          {onCancel && (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" size="sm" disabled={busy || !ready}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : initial ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {initial ? 'Save' : 'Add improvement'}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Standing corrections the owner adds over time; every reply follows them. */
export function AssistantImprovements() {
  const [items, setItems] = useState<AssistantImprovementDto[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<AssistantImprovementDto[]>('/assistant/improvements')
      .then(setItems)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load improvements.'));
  }, []);
  useEffect(load, [load]);

  const save = async (id: string | null, v: Draft & { enabled?: boolean }) => {
    setBusy(id ?? 'new');
    setError(null);
    try {
      await apiFetch(id ? `/assistant/improvements/${id}` : '/assistant/improvements', {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify({ kind: v.kind, phrase: v.kind === 'ALIAS' ? v.phrase : null, text: v.text, enabled: v.enabled }),
      });
      setEditing(null);
      load();
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save.');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const remove = async (i: AssistantImprovementDto) => {
    if (!window.confirm('Delete this improvement?')) return;
    setBusy(i.id);
    try {
      await apiFetch(`/assistant/improvements/${i.id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[1.0625rem] font-semibold">Improvements</h2>
        <p className="mt-0.5 max-w-xl text-[0.875rem] text-muted-foreground">
          Teach the assistant things it got wrong. Add the words your customers use, or a short instruction. Every reply follows these, and they
          win over your other knowledge when the two disagree.
        </p>
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      <div className="glass rounded-[1.25rem] p-4 sm:p-5">
        <ImprovementForm busy={busy === 'new'} onSave={(v) => save(null, v)} />
      </div>

      {!items ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : items.length === 0 ? (
        <div className="glass flex flex-col items-center rounded-[1.25rem] px-6 py-10 text-center">
          <IconTile icon={Lightbulb} tone="yellow" />
          <p className="mt-3 text-[0.9375rem] font-semibold">No improvements yet</p>
          <p className="mt-1 max-w-sm text-[0.8125rem] text-muted-foreground">
            When the assistant misunderstands a customer, add it here. For example, customers say “weathershield” but mean your exterior paint.
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {items.map((i) => (
            <li key={i.id} className="glass rounded-[1.25rem] p-4">
              {editing === i.id ? (
                <ImprovementForm
                  initial={{ kind: i.kind, phrase: i.phrase ?? '', text: i.text }}
                  busy={busy === i.id}
                  onSave={(v) => save(i.id, v)}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <div className="flex items-start gap-3">
                  <div className={`min-w-0 flex-1 ${i.enabled ? '' : 'opacity-55'}`}>
                    <p className="text-[0.75rem] font-medium text-muted-foreground">{i.kind === 'ALIAS' ? 'Customer wording' : 'Instruction'}</p>
                    {i.kind === 'ALIAS' ? (
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.9375rem]">
                        <span className="font-semibold">
                          {(i.phrase ?? '')
                            .split(',')
                            .map((p) => p.trim())
                            .filter(Boolean)
                            .map((p) => `“${p}”`)
                            .join(', ')}
                        </span>
                        <ArrowRight className="h-4 w-4 text-muted-foreground" />
                        <span>{i.text}</span>
                      </p>
                    ) : (
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[0.9375rem]">{i.text}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Switch
                      aria-label={i.enabled ? 'Turn off' : 'Turn on'}
                      checked={i.enabled}
                      disabled={busy === i.id}
                      onCheckedChange={(enabled) =>
                        void save(i.id, { kind: i.kind, phrase: i.phrase ?? '', text: i.text, enabled })
                      }
                    />
                    <Button variant="ghost" size="icon" aria-label="Edit" onClick={() => setEditing(i.id)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label="Delete" disabled={busy === i.id} onClick={() => void remove(i)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
