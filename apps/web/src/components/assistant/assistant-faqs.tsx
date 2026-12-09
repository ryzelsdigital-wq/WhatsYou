'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AssistantFaqDto, AssistantFaqListDto } from '@replymate/shared';
import { Check, Loader2, MessageCircleQuestion, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { IconTile } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

function FaqForm({
  initial,
  draft,
  busy,
  onSave,
  onCancel,
  autoFocus,
}: {
  /** Editing an existing FAQ. */
  initial?: { question: string; answer: string };
  /** A new FAQ started with this question. */
  draft?: string;
  busy: boolean;
  onSave: (v: { question: string; answer: string }) => Promise<boolean>;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [question, setQuestion] = useState(initial?.question ?? draft ?? '');
  const [answer, setAnswer] = useState(initial?.answer ?? '');

  return (
    <form
      className="space-y-2.5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await onSave({ question, answer })) {
          if (!initial) {
            setQuestion('');
            setAnswer('');
          }
        }
      }}
    >
      <Input
        aria-label="Question"
        placeholder="Question, e.g. Do you deliver to Haripur?"
        value={question}
        maxLength={400}
        autoFocus={autoFocus}
        onChange={(e) => setQuestion(e.target.value)}
      />
      <Textarea
        aria-label="Answer"
        rows={3}
        placeholder="The answer the assistant should give"
        value={answer}
        maxLength={3000}
        onChange={(e) => setAnswer(e.target.value)}
      />
      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" size="sm" disabled={busy || question.trim().length < 3 || !answer.trim()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : initial ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          {initial ? 'Save FAQ' : 'Add FAQ'}
        </Button>
      </div>
    </form>
  );
}

const STATUS: Record<AssistantFaqListDto['indexStatus'], { text: string; cls: string } | null> = {
  NONE: null,
  PENDING: { text: 'Updating knowledge…', cls: 'text-muted-foreground' },
  PROCESSING: { text: 'Updating knowledge…', cls: 'text-muted-foreground' },
  READY: { text: 'In use by the assistant', cls: 'text-[hsl(135_60%_30%)] dark:text-success' },
  FAILED: { text: 'Couldn’t update knowledge. Save an FAQ again to retry.', cls: 'text-destructive' },
};

/** Questions and the exact answers the owner wants given. Indexed into knowledge. */
export function AssistantFaqs({ prefillQuestion, onPrefillUsed }: { prefillQuestion?: string | null; onPrefillUsed?: () => void }) {
  const [data, setData] = useState<AssistantFaqListDto | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | undefined>(undefined);

  const load = useCallback(() => {
    apiFetch<AssistantFaqListDto>('/assistant/faqs')
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load FAQs.'));
  }, []);
  useEffect(load, [load]);

  // Refresh while the knowledge is being updated
  useEffect(() => {
    if (data?.indexStatus !== 'PENDING' && data?.indexStatus !== 'PROCESSING') return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [data, load]);

  useEffect(() => {
    if (prefillQuestion) {
      setDraft(prefillQuestion);
      onPrefillUsed?.();
    }
  }, [prefillQuestion, onPrefillUsed]);

  const save = async (id: string | null, v: { question: string; answer: string }) => {
    setBusy(id ?? 'new');
    setError(null);
    try {
      await apiFetch(id ? `/assistant/faqs/${id}` : '/assistant/faqs', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(v) });
      setEditing(null);
      if (!id) setDraft(undefined);
      load();
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the FAQ.');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const remove = async (f: AssistantFaqDto) => {
    if (!window.confirm('Delete this FAQ?')) return;
    setBusy(f.id);
    try {
      await apiFetch(`/assistant/faqs/${f.id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete the FAQ.');
    } finally {
      setBusy(null);
    }
  };

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = data?.items ?? [];
    return q ? list.filter((f) => f.question.toLowerCase().includes(q) || f.answer.toLowerCase().includes(q)) : list;
  }, [data, search]);
  const status = data ? STATUS[data.indexStatus] : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[1.0625rem] font-semibold">FAQs</h2>
          <p className="mt-0.5 max-w-xl text-[0.875rem] text-muted-foreground">
            Questions customers ask and the exact answers you want. The assistant finds these with your other knowledge and uses your wording.
          </p>
        </div>
        {status && (
          <span className={cn('inline-flex items-center gap-1.5 text-[0.8125rem] font-medium', status.cls)}>
            {(data?.indexStatus === 'PENDING' || data?.indexStatus === 'PROCESSING') && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {status.text}
          </span>
        )}
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      <div className="glass rounded-[1.25rem] p-4 sm:p-5">
        <p className="mb-3 text-[0.875rem] font-semibold">Add an FAQ</p>
        <FaqForm key={draft ?? 'blank'} draft={draft} busy={busy === 'new'} onSave={(v) => save(null, v)} autoFocus={!!draft} />
      </div>

      {data && data.items.length > 4 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search FAQs" placeholder="Search FAQs" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}

      {!data ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : data.items.length === 0 ? (
        <div className="glass flex flex-col items-center rounded-[1.25rem] px-6 py-10 text-center">
          <IconTile icon={MessageCircleQuestion} tone="indigo" />
          <p className="mt-3 text-[0.9375rem] font-semibold">No FAQs yet</p>
          <p className="mt-1 max-w-sm text-[0.8125rem] text-muted-foreground">
            Add the questions you get most, like delivery, prices or opening hours. Tip: in Assistant Debugging, use “Add as FAQ” on a chat that
            went to your team.
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {items.map((f) => (
            <li key={f.id} className="glass rounded-[1.25rem] p-4">
              {editing === f.id ? (
                <FaqForm initial={{ question: f.question, answer: f.answer }} busy={busy === f.id} onSave={(v) => save(f.id, v)} onCancel={() => setEditing(null)} />
              ) : (
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[0.9375rem] font-semibold">{f.question}</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-[0.875rem] text-foreground/80">{f.answer}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button variant="ghost" size="icon" aria-label="Edit FAQ" onClick={() => setEditing(f.id)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label="Delete FAQ" disabled={busy === f.id} onClick={() => void remove(f)}>
                      {busy === f.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
          {items.length === 0 && (
            <li className="flex items-center justify-center gap-2 py-6 text-[0.875rem] text-muted-foreground">
              <X className="h-4 w-4" /> No FAQs match “{search}”.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
