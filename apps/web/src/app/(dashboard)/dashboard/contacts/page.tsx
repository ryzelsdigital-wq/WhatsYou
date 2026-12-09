'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type {
  BulkContactsInput,
  ContactDetailDto,
  ContactImportResultDto,
  ContactItemDto,
  ContactListDto,
  ContactTagsDto,
} from '@replymate/shared';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { TagInput } from '@/components/contacts/tag-input';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const STAGES: Record<ContactItemDto['stage'], { label: string; dot: string }> = {
  NEW: { label: 'New', dot: 'bg-[#0A84FF]' },
  INTERESTED: { label: 'Interested', dot: 'bg-[#AF52DE]' },
  FOLLOW_UP: { label: 'Follow up', dot: 'bg-[#FF9F0A]' },
  CONVERTED: { label: 'Customer', dot: 'bg-[#34C759]' },
  LOST: { label: 'Lost', dot: 'bg-[#8E8E93]' },
};
const SOURCES: Record<string, string> = { WHATSAPP: 'WhatsApp', MANUAL: 'Added by you', IMPORT: 'Imported' };

function timeAgo(iso: string | null): string {
  if (!iso) return '–';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatPhone(p: string): string {
  return `+${p}`;
}

type Filters = { search: string; tag: string | null; untagged: boolean; stage: string; source: string; added: string };
const EMPTY: Filters = { search: '', tag: null, untagged: false, stage: '', source: '', added: '' };

export default function ContactsPage() {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<ContactListDto | null>(null);
  const [tags, setTags] = useState<ContactTagsDto | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  // Opened from the Inbox with ?search=<phone>
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('search');
    if (q) setFilters((f) => ({ ...f, search: q }));
  }, []);
  const [bulkTag, setBulkTag] = useState<'addTag' | 'removeTag' | null>(null);
  const [tagEdit, setTagEdit] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(filters.search.trim()), 300);
    return () => clearTimeout(t);
  }, [filters.search]);

  const query = useMemo(() => {
    const q = new URLSearchParams({ page: String(page), pageSize: '50' });
    if (debounced) q.set('search', debounced);
    if (filters.tag) q.set('tag', filters.tag);
    if (filters.untagged) q.set('untagged', 'true');
    if (filters.stage) q.set('stage', filters.stage);
    if (filters.source) q.set('source', filters.source);
    if (filters.added) q.set('addedWithinDays', filters.added);
    return q.toString();
  }, [page, debounced, filters.tag, filters.untagged, filters.stage, filters.source, filters.added]);

  const load = useCallback(() => {
    apiFetch<ContactListDto>(`/contacts?${query}`)
      .then((l) => {
        setList(l);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load contacts.'));
  }, [query]);
  const loadTags = useCallback(() => {
    apiFetch<ContactTagsDto>('/contacts/tags').then(setTags).catch(() => {});
  }, []);

  useEffect(load, [load]);
  useEffect(loadTags, [loadTags]);
  useEffect(() => setSelected(new Set()), [query]);

  const refresh = () => {
    load();
    loadTags();
  };

  const setFilter = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  const items = list?.items ?? [];
  const allOnPage = items.length > 0 && items.every((c) => selected.has(c.id));
  const tagNames = tags?.tags.map((t) => t.tag) ?? [];
  const filtering = !!(debounced || filters.tag || filters.untagged || filters.stage || filters.source || filters.added);

  async function runBulk(input: BulkContactsInput, done: string) {
    try {
      const res = await apiFetch<{ affected: number }>('/contacts/bulk', { method: 'POST', body: JSON.stringify(input) });
      setNotice(done.replace('{n}', String(res.affected)));
      setSelected(new Set());
      refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t work. Please try again.');
    }
  }

  function bulkAction(value: string) {
    const ids = [...selected];
    if (!ids.length) return;
    if (value === 'addTag' || value === 'removeTag') setBulkTag(value);
    else if (value === 'delete') {
      if (window.confirm(`Delete ${ids.length} ${ids.length === 1 ? 'contact' : 'contacts'}? Their chat history is deleted too. This can’t be undone.`)) {
        void runBulk({ action: 'delete', ids }, 'Deleted {n} contacts.');
      }
    } else if (value.startsWith('stage:')) {
      void runBulk({ action: 'setStage', ids, stage: value.slice(6) as ContactItemDto['stage'] }, 'Updated {n} contacts.');
    }
  }

  function exportCsv() {
    const rows = [['Name', 'Phone', 'Tags', 'Stage', 'Source', 'City', 'Added']];
    for (const c of items.filter((i) => selected.size === 0 || selected.has(i.id))) {
      rows.push([c.displayName, `+${c.phoneNumber}`, c.tags.join('; '), STAGES[c.stage].label, SOURCES[c.source] ?? c.source, c.city ?? '', c.createdAt.slice(0, 10)]);
    }
    const csv = rows.map((r) => r.map((f) => `"${f.replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'contacts.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Contacts"
        description="Everyone who has messaged you, plus people you add or import."
        actions={
          <>
            <Button variant="outline" onClick={() => setImporting(true)}>
              <Upload className="h-4 w-4" /> Import
            </Button>
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> New contact
            </Button>
          </>
        }
      />

      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        {/* Tags */}
        <aside className="min-w-0">
          <p className="mb-2 px-1 text-[0.8125rem] font-medium text-muted-foreground">Tags</p>
          <nav className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] lg:glass lg:flex-col lg:gap-0 lg:overflow-visible lg:rounded-[1.25rem] lg:p-1.5">
            <TagRow label="All contacts" count={tags?.totalContacts} active={!filters.tag && !filters.untagged} onClick={() => setFilter({ tag: null, untagged: false })} />
            {(tags?.tags ?? []).map((t) => (
              <TagRow
                key={t.tag}
                label={t.tag}
                count={t.count}
                active={filters.tag === t.tag}
                onClick={() => setFilter({ tag: t.tag, untagged: false })}
                onEdit={() => setTagEdit(t.tag)}
              />
            ))}
            {!!tags?.untagged && (
              <TagRow label="No tags" count={tags.untagged} muted active={filters.untagged} onClick={() => setFilter({ tag: null, untagged: true })} />
            )}
          </nav>
          {tags && tags.tags.length === 0 && (
            <p className="mt-3 hidden px-1 text-[0.75rem] leading-snug text-muted-foreground lg:block">
              Tag contacts here, or let your flows tag them automatically.
            </p>
          )}
        </aside>

        <section className="min-w-0 space-y-3">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[12rem] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search contacts"
                placeholder="Search name, number or city"
                className="pl-9"
                value={filters.search}
                onChange={(e) => setFilter({ search: e.target.value })}
              />
            </div>
            <Select aria-label="Stage" className="w-auto" value={filters.stage} onChange={(e) => setFilter({ stage: e.target.value })}>
              <option value="">Any stage</option>
              {Object.entries(STAGES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </Select>
            <Select aria-label="Source" className="w-auto" value={filters.source} onChange={(e) => setFilter({ source: e.target.value })}>
              <option value="">Any source</option>
              {Object.entries(SOURCES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            <Select aria-label="Added" className="w-auto" value={filters.added} onChange={(e) => setFilter({ added: e.target.value })}>
              <option value="">Added any time</option>
              <option value="1">Last 24 hours</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
            </Select>
            {filtering && (
              <Button variant="ghost" size="sm" onClick={() => setFilters(EMPTY)}>
                Clear filters
              </Button>
            )}
          </div>

          {/* Selection bar */}
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 px-1">
            <p className="text-[0.8125rem] text-muted-foreground">
              {selected.size > 0 ? (
                <>
                  <span className="font-medium text-foreground">{selected.size} selected</span> of {list?.total ?? 0}
                </>
              ) : (
                <>
                  {list?.total ?? '–'} {list?.total === 1 ? 'contact' : 'contacts'}
                  {filters.tag && <> tagged “{filters.tag}”</>}
                </>
              )}
            </p>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={exportCsv} disabled={items.length === 0}>
                <Download className="h-4 w-4" /> {selected.size ? 'Export selected' : 'Export page'}
              </Button>
              {selected.size > 0 && (
                <Select
                  aria-label="Bulk actions"
                  className="h-8 w-auto text-[0.8125rem]"
                  value=""
                  onChange={(e) => bulkAction(e.target.value)}
                >
                  <option value="">Bulk actions</option>
                  <option value="addTag">Add a tag</option>
                  <option value="removeTag">Remove a tag</option>
                  <optgroup label="Set stage">
                    {Object.entries(STAGES).map(([k, v]) => (
                      <option key={k} value={`stage:${k}`}>
                        {v.label}
                      </option>
                    ))}
                  </optgroup>
                  <option value="delete">Delete</option>
                </Select>
              )}
            </div>
          </div>

          {/* Table */}
          <div className="glass overflow-hidden rounded-[1.25rem]">
            {list === null ? (
              <div className="flex justify-center py-16">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-16 text-center">
                <Users className="h-8 w-8 text-muted-foreground/60" />
                <p className="mt-3 text-[1rem] font-semibold">{filtering ? 'No contacts match' : 'No contacts yet'}</p>
                <p className="mt-1 max-w-sm text-[0.875rem] text-muted-foreground">
                  {filtering
                    ? 'Try a different search or clear the filters.'
                    : 'People appear here when they message your WhatsApp. You can also add or import them.'}
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-[0.875rem]">
                <thead className="border-b border-[hsl(var(--hairline))] text-[0.75rem] text-muted-foreground">
                  <tr>
                    <th className="w-10 py-2.5 pl-4">
                      <input
                        type="checkbox"
                        aria-label="Select all on this page"
                        className="h-4 w-4 accent-[hsl(var(--primary))]"
                        checked={allOnPage}
                        onChange={() =>
                          setSelected((s) => {
                            const next = new Set(s);
                            if (allOnPage) items.forEach((c) => next.delete(c.id));
                            else items.forEach((c) => next.add(c.id));
                            return next;
                          })
                        }
                      />
                    </th>
                    <th className="py-2.5 font-medium">Name</th>
                    <th className="hidden py-2.5 font-medium md:table-cell">Tags</th>
                    <th className="hidden py-2.5 font-medium sm:table-cell">Stage</th>
                    <th className="hidden py-2.5 font-medium xl:table-cell">Source</th>
                    <th className="py-2.5 pr-4 text-right font-medium">Last active</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((c) => (
                    <tr
                      key={c.id}
                      className={cn(
                        'cursor-pointer border-b border-[hsl(var(--hairline))] transition-colors last:border-0 hover:bg-fill/8',
                        selected.has(c.id) && 'bg-primary/[0.06]',
                      )}
                      onClick={() => setOpenId(c.id)}
                    >
                      <td className="py-3 pl-4" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${c.displayName}`}
                          className="h-4 w-4 accent-[hsl(var(--primary))]"
                          checked={selected.has(c.id)}
                          onChange={() =>
                            setSelected((s) => {
                              const next = new Set(s);
                              if (next.has(c.id)) next.delete(c.id);
                              else next.add(c.id);
                              return next;
                            })
                          }
                        />
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={c.displayName} size={36} />
                          <div className="min-w-0">
                            <p className="truncate font-medium">{c.displayName}</p>
                            <p className="truncate text-[0.75rem] text-muted-foreground tabular-nums">{formatPhone(c.phoneNumber)}</p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden py-3 pr-3 md:table-cell">
                        <div className="flex flex-wrap gap-1">
                          {c.tags.slice(0, 3).map((t) => (
                            <span key={t} className="rounded-full bg-fill/14 px-2 py-0.5 text-[0.75rem]">
                              {t}
                            </span>
                          ))}
                          {c.tags.length > 3 && <span className="text-[0.75rem] text-muted-foreground">+{c.tags.length - 3}</span>}
                        </div>
                      </td>
                      <td className="hidden py-3 pr-3 sm:table-cell">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <span className={cn('h-2 w-2 rounded-full', STAGES[c.stage].dot)} />
                          {STAGES[c.stage].label}
                        </span>
                      </td>
                      <td className="hidden py-3 pr-3 text-muted-foreground xl:table-cell">{SOURCES[c.source] ?? c.source}</td>
                      <td className="whitespace-nowrap py-3 pr-4 text-right text-muted-foreground">{timeAgo(c.lastMessageAt ?? c.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {list && list.total > list.pageSize && (
            <div className="flex items-center justify-end gap-2 text-[0.8125rem] text-muted-foreground">
              <span>
                {(list.page - 1) * list.pageSize + 1}–{Math.min(list.page * list.pageSize, list.total)} of {list.total}
              </span>
              <Button variant="ghost" size="icon" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Next page"
                disabled={list.page * list.pageSize >= list.total}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </section>
      </div>

      <ContactPanel
        id={openId}
        tagSuggestions={tagNames}
        onClose={() => setOpenId(null)}
        onChanged={refresh}
      />
      <CreateContactDialog open={creating} tagSuggestions={tagNames} onClose={() => setCreating(false)} onCreated={(id) => { refresh(); setOpenId(id); }} />
      <ImportDialog open={importing} onClose={() => setImporting(false)} onDone={refresh} />
      <BulkTagDialog
        mode={bulkTag}
        count={selected.size}
        suggestions={tagNames}
        onClose={() => setBulkTag(null)}
        onApply={(tag) => {
          const ids = [...selected];
          const mode = bulkTag!;
          setBulkTag(null);
          void runBulk({ action: mode, ids, tag }, mode === 'addTag' ? `Tagged {n} contacts “${tag}”.` : `Removed “${tag}” from {n} contacts.`);
        }}
      />
      <TagEditDialog
        tag={tagEdit}
        onClose={() => setTagEdit(null)}
        onDone={(msg, renamedTo) => {
          setTagEdit(null);
          setNotice(msg);
          if (filters.tag === tagEdit) setFilter({ tag: renamedTo });
          refresh();
        }}
      />
    </div>
  );
}

function TagRow({
  label,
  count,
  active,
  muted,
  onClick,
  onEdit,
}: {
  label: string;
  count?: number;
  active: boolean;
  muted?: boolean;
  onClick: () => void;
  onEdit?: () => void;
}) {
  return (
    <div
      className={cn(
        'group flex shrink-0 items-center rounded-full transition-colors lg:rounded-xl',
        active ? 'bg-primary text-primary-foreground lg:bg-primary/12 lg:text-primary' : 'glass lg:bg-transparent lg:shadow-none lg:[backdrop-filter:none] lg:border-transparent hover:bg-fill/10',
      )}
    >
      <button type="button" onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-[0.875rem]">
        {label !== 'All contacts' && label !== 'No tags' && <Tag className="hidden h-3.5 w-3.5 shrink-0 opacity-60 lg:block" />}
        <span className={cn('truncate', muted && !active && 'text-muted-foreground')}>{label}</span>
        <span className={cn('ml-auto pl-2 text-[0.75rem] tabular-nums', active ? 'opacity-80' : 'text-muted-foreground')}>{count ?? ''}</span>
      </button>
      {onEdit && (
        <button
          type="button"
          aria-label={`Rename or delete ${label}`}
          onClick={onEdit}
          className="mr-1 hidden rounded-full p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-fill/15 hover:text-foreground focus:opacity-100 group-hover:opacity-100 lg:block"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[0.8125rem]">{label}</Label>
      {children}
      {hint && <p className="text-[0.75rem] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ContactPanel({
  id,
  tagSuggestions,
  onClose,
  onChanged,
}: {
  id: string | null;
  tagSuggestions: string[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [c, setC] = useState<ContactDetailDto | null>(null);
  const [draft, setDraft] = useState<ContactDetailDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setC(null);
    setDraft(null);
    setError(null);
    if (!id) return;
    apiFetch<ContactDetailDto>(`/contacts/${id}`)
      .then((d) => {
        setC(d);
        setDraft(d);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load this contact.'));
  }, [id]);

  const dirty = !!c && !!draft && JSON.stringify(c) !== JSON.stringify(draft);
  const set = <K extends keyof ContactDetailDto>(k: K, v: ContactDetailDto[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await apiFetch<ContactDetailDto>(`/contacts/${draft.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: draft.name?.trim() || null,
          tags: draft.tags,
          status: draft.stage,
          city: draft.city?.trim() || null,
          interest: draft.interest?.trim() || null,
          budget: draft.budget?.trim() || null,
          notes: draft.notes?.trim() || null,
        }),
      });
      setC(updated);
      setDraft(updated);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!c) return;
    if (!window.confirm(`Delete ${c.displayName}? Their chat history is deleted too. This can’t be undone.`)) return;
    try {
      await apiFetch(`/contacts/${c.id}`, { method: 'DELETE' });
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete.');
    }
  }

  return (
    <Dialog
      side
      open={!!id}
      onClose={onClose}
      title={c ? c.displayName : 'Contact'}
      description={c ? formatPhone(c.phoneNumber) : undefined}
      footer={
        draft && (
          <>
            <Button variant="destructive" size="icon" aria-label="Delete contact" className="mr-auto" onClick={remove}>
              <Trash2 className="h-4 w-4" />
            </Button>
            {c?.conversationId && (
              <Link href={`/dashboard/inbox?c=${c.conversationId}`}>
                <Button variant="outline">
                  <MessageSquare className="h-4 w-4" /> Open chat
                </Button>
              </Link>
            )}
            <Button onClick={save} disabled={!dirty || saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {dirty ? 'Save' : 'Saved'}
            </Button>
          </>
        )
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!draft ? (
        !error && (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-3">
            <Avatar name={draft.displayName} size={52} />
            <div className="min-w-0 text-[0.8125rem] text-muted-foreground">
              <p>{SOURCES[draft.source] ?? draft.source}</p>
              <p>Added {timeAgo(draft.createdAt)}</p>
              {draft.savedName && <p className="truncate">Saved in your phone as “{draft.savedName}”</p>}
            </div>
          </div>
          <Field label="Name">
            <Input value={draft.name ?? ''} maxLength={120} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label="Tags">
            <TagInput value={draft.tags} onChange={(t) => set('tags', t)} suggestions={tagSuggestions} />
          </Field>
          <Field label="Stage">
            <Select value={draft.stage} onChange={(e) => set('stage', e.target.value as ContactItemDto['stage'])}>
              {Object.entries(STAGES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="City">
              <Input value={draft.city ?? ''} maxLength={120} onChange={(e) => set('city', e.target.value)} />
            </Field>
            <Field label="Budget">
              <Input value={draft.budget ?? ''} maxLength={120} onChange={(e) => set('budget', e.target.value)} />
            </Field>
          </div>
          <Field label="Interested in">
            <Input value={draft.interest ?? ''} maxLength={300} onChange={(e) => set('interest', e.target.value)} />
          </Field>
          <Field label="Notes">
            <Textarea rows={4} value={draft.notes ?? ''} maxLength={4000} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}

function CreateContactDialog({
  open,
  tagSuggestions,
  onClose,
  onCreated,
}: {
  open: boolean;
  tagSuggestions: string[];
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName('');
      setPhone('');
      setTags([]);
      setError(null);
    }
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const c = await apiFetch<ContactDetailDto>('/contacts', {
        method: 'POST',
        body: JSON.stringify({ name, phoneNumber: phone, tags }),
      });
      onClose();
      onCreated(c.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not add the contact.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New contact"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="new-contact" disabled={saving || !name.trim() || !phone.trim()}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Add contact
          </Button>
        </>
      }
    >
      <form id="new-contact" className="space-y-4" onSubmit={submit}>
        {error && <Notice tone="error">{error}</Notice>}
        <Field label="Name">
          <Input value={name} maxLength={120} placeholder="Ali Khan" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="WhatsApp number" hint="With country code. Numbers starting with 0 are treated as Pakistan (+92).">
          <Input value={phone} maxLength={30} inputMode="tel" placeholder="+92 300 1234567" onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="Tags">
          <TagInput value={tags} onChange={setTags} suggestions={tagSuggestions} />
        </Field>
      </form>
    </Dialog>
  );
}

function ImportDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File | null>(null);
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ContactImportResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setChosen(null);
      setTag('');
      setResult(null);
      setError(null);
    }
  }, [open]);

  async function run() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', chosen);
      if (tag.trim()) form.append('tag', tag.trim());
      setResult(await apiFetch<ContactImportResultDto>('/contacts/import', { method: 'POST', body: form }));
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  }

  function sample() {
    const csv = 'Name,Phone,Tags,City\r\nAli Khan,+92 300 1234567,VIP; Lahore,Lahore\r\nSara Ahmed,03331112222,Price Inquiry,Karachi\r\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'contacts-sample.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Import contacts"
      description="From a CSV file. Existing numbers are updated, not duplicated."
      footer={
        result ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={run} disabled={!chosen || busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Import
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">
          <Notice tone="success">
            {result.created} added, {result.updated} updated{result.skipped ? `, ${result.skipped} skipped` : ''}.
          </Notice>
          {result.problems.length > 0 && (
            <ul className="space-y-1 text-[0.8125rem] text-muted-foreground">
              {result.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {error && <Notice tone="error">{error}</Notice>}
          <button
            type="button"
            onClick={() => file.current?.click()}
            className="field flex w-full flex-col items-center gap-1.5 rounded-2xl border-dashed px-4 py-7 text-center transition-colors hover:bg-fill/8"
          >
            <Upload className="h-5 w-5 text-muted-foreground" />
            <span className="text-[0.9375rem] font-medium">{chosen ? chosen.name : 'Choose a CSV file'}</span>
            <span className="text-[0.75rem] text-muted-foreground">Columns: Name, Phone, Tags, City, Notes. Only Phone is required.</span>
          </button>
          <input
            ref={file}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => setChosen(e.target.files?.[0] ?? null)}
          />
          <Field label="Tag everyone in this file (optional)">
            <Input value={tag} maxLength={40} placeholder="Imported Dec 2026" onChange={(e) => setTag(e.target.value)} />
          </Field>
          <p className="text-[0.75rem] leading-snug text-muted-foreground">
            From Excel or Google Sheets use File, then Download or Save as CSV. Separate several tags with “;”.{' '}
            <button type="button" className="text-primary hover:underline" onClick={sample}>
              Download a sample
            </button>
          </p>
        </div>
      )}
    </Dialog>
  );
}

function BulkTagDialog({
  mode,
  count,
  suggestions,
  onClose,
  onApply,
}: {
  mode: 'addTag' | 'removeTag' | null;
  count: number;
  suggestions: string[];
  onClose: () => void;
  onApply: (tag: string) => void;
}) {
  const [tags, setTags] = useState<string[]>([]);
  useEffect(() => setTags([]), [mode]);
  const tag = tags[0];
  return (
    <Dialog
      open={!!mode}
      onClose={onClose}
      title={mode === 'removeTag' ? 'Remove a tag' : 'Add a tag'}
      description={`${count} selected ${count === 1 ? 'contact' : 'contacts'}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!tag} onClick={() => tag && onApply(tag)}>
            {mode === 'removeTag' ? 'Remove tag' : 'Add tag'}
          </Button>
        </>
      }
    >
      <TagInput value={tags} onChange={(t) => setTags(t.slice(-1))} suggestions={suggestions} placeholder="Type or pick a tag" autoFocus />
    </Dialog>
  );
}

function TagEditDialog({
  tag,
  onClose,
  onDone,
}: {
  tag: string | null;
  onClose: () => void;
  onDone: (message: string, renamedTo: string | null) => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setName(tag ?? '');
    setError(null);
  }, [tag]);

  async function rename() {
    if (!tag || !name.trim() || name.trim() === tag) return;
    setBusy(true);
    try {
      await apiFetch('/contacts/tags/rename', { method: 'PATCH', body: JSON.stringify({ from: tag, to: name.trim() }) });
      onDone(`Renamed “${tag}” to “${name.trim()}”.`, name.trim());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not rename.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!tag || !window.confirm(`Remove the tag “${tag}” from every contact? The contacts stay.`)) return;
    setBusy(true);
    try {
      await apiFetch('/contacts/tags/delete', { method: 'POST', body: JSON.stringify({ tag }) });
      onDone(`Deleted the tag “${tag}”.`, null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={!!tag}
      onClose={onClose}
      title="Edit tag"
      footer={
        <>
          <Button variant="destructive" className="mr-auto" onClick={remove} disabled={busy}>
            <Trash2 className="h-4 w-4" /> Delete tag
          </Button>
          <Button onClick={rename} disabled={busy || !name.trim() || name.trim() === tag}>
            Rename
          </Button>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      <Field label="Tag name" hint="Flows that add or check this tag use the old name until you update them.">
        <Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </Field>
    </Dialog>
  );
}
