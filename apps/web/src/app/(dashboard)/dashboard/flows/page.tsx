'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { FlowDto, FlowFolderDto, FlowSummaryDto } from '@replymate/shared';
import {
  ArchiveRestore,
  Copy,
  Folder,
  FolderInput,
  FolderPlus,
  Hand,
  Loader2,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserPlus,
  Workflow,
  Zap,
} from 'lucide-react';
import { triggerText } from '@/components/flows/trigger-text';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { IconTile } from '@/components/ui/list';
import { Menu } from '@/components/ui/menu';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

type View = { kind: 'all' } | { kind: 'folder'; id: string } | { kind: 'trash' };

export default function FlowsPage() {
  const router = useRouter();
  const [view, setView] = useState<View>({ kind: 'all' });
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [trigger, setTrigger] = useState('');
  const [state, setState] = useState('');
  const [flows, setFlows] = useState<FlowSummaryDto[] | null>(null);
  const [folders, setFolders] = useState<FlowFolderDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [folderDialog, setFolderDialog] = useState<{ id?: string; name: string } | null>(null);
  const [moving, setMoving] = useState<FlowSummaryDto | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(() => {
    const q = new URLSearchParams();
    if (debounced) q.set('search', debounced);
    if (trigger) q.set('trigger', trigger);
    if (state) q.set('state', state);
    if (view.kind === 'folder') q.set('folderId', view.id);
    if (view.kind === 'trash') q.set('trash', 'true');
    apiFetch<FlowSummaryDto[]>(`/flows?${q.toString()}`)
      .then((f) => {
        setFlows(f);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load flows.'));
  }, [debounced, trigger, state, view]);
  const loadFolders = useCallback(() => {
    apiFetch<FlowFolderDto[]>('/flows/folders').then(setFolders).catch(() => {});
  }, []);

  useEffect(load, [load]);
  useEffect(loadFolders, [loadFolders]);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) setNotice(done);
      load();
      loadFolders();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t work. Please try again.');
    }
  };

  async function create(starter: boolean) {
    setCreating(true);
    try {
      const flow = await apiFetch<FlowDto>('/flows', {
        method: 'POST',
        body: JSON.stringify({
          name: starter ? 'Main menu' : 'New flow',
          starter,
          folderId: view.kind === 'folder' ? view.id : null,
        }),
      });
      router.push(`/dashboard/flows/${flow.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the flow.');
      setCreating(false);
    }
  }

  async function toggle(f: FlowSummaryDto, enabled: boolean) {
    setFlows((prev) => prev?.map((x) => (x.id === f.id ? { ...x, enabled } : x)) ?? prev);
    await act(() => apiFetch(`/flows/${f.id}/enabled`, { method: 'PATCH', body: JSON.stringify({ enabled }) }));
  }

  const currentFolder = view.kind === 'folder' ? folders.find((f) => f.id === view.id) : null;
  const isTrash = view.kind === 'trash';
  const filtering = !!(debounced || trigger || state);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title={isTrash ? 'Trash' : currentFolder ? currentFolder.name : 'Flows'}
        description={
          isTrash
            ? 'Flows here are stopped. Restore them, or they’re deleted for good after 30 days.'
            : 'Menus, questions, forms and follow-ups that run before your assistant.'
        }
        actions={
          isTrash ? (
            <>
              <Button variant="ghost" onClick={() => setView({ kind: 'all' })}>
                Back to flows
              </Button>
              {!!flows?.length && (
                <Button
                  variant="destructive"
                  onClick={() =>
                    window.confirm('Delete every flow in Trash for good? This can’t be undone.') &&
                    void act(() => apiFetch('/flows/trash', { method: 'DELETE' }), 'Trash emptied.')
                  }
                >
                  <Trash2 className="h-4 w-4" /> Empty trash
                </Button>
              )}
            </>
          ) : (
            <>
              {currentFolder && (
                <Menu
                  label="Folder options"
                  trigger={
                    <span className="flex h-10 w-10 items-center justify-center">
                      <MoreHorizontal className="h-5 w-5" />
                    </span>
                  }
                  items={[
                    { label: 'Rename folder', icon: Pencil, onSelect: () => setFolderDialog({ id: currentFolder.id, name: currentFolder.name }) },
                    {
                      label: 'Delete folder',
                      icon: Trash2,
                      destructive: true,
                      onSelect: () => {
                        if (!window.confirm(`Delete the folder “${currentFolder.name}”? Its flows are kept.`)) return;
                        void act(() => apiFetch(`/flows/folders/${currentFolder.id}`, { method: 'DELETE' }), 'Folder deleted.');
                        setView({ kind: 'all' });
                      },
                    },
                  ]}
                />
              )}
              <Menu
                label="New flow"
                trigger={
                  <span className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-[0.9375rem] font-medium text-primary-foreground shadow-[inset_0_1px_0_hsl(0_0%_100%/0.25),0_6px_16px_-6px_hsl(var(--primary)/0.55)]">
                    {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                    New flow
                  </span>
                }
                items={[
                  { label: 'Start from a sample menu', icon: Workflow, onSelect: () => void create(true) },
                  { label: 'Start blank', icon: Plus, onSelect: () => void create(false) },
                ]}
              />
            </>
          )
        }
      />

      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      {!isTrash && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[12rem] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label="Search flows" placeholder="Search flows" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Select aria-label="Trigger" className="w-auto" value={trigger} onChange={(e) => setTrigger(e.target.value)}>
              <option value="">Any trigger</option>
              <option value="NEW_CUSTOMER">New customer</option>
              <option value="GENERAL">General message</option>
              <option value="KEYWORD">Keyword</option>
              <option value="NONE">Started by other flows</option>
            </Select>
            <Select aria-label="State" className="w-auto" value={state} onChange={(e) => setState(e.target.value)}>
              <option value="">On and off</option>
              <option value="live">On</option>
              <option value="off">Off</option>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <FolderChip label="All flows" active={view.kind === 'all'} onClick={() => setView({ kind: 'all' })} />
            {folders.map((f) => (
              <FolderChip
                key={f.id}
                label={f.name}
                count={f.flowsCount}
                active={view.kind === 'folder' && view.id === f.id}
                onClick={() => setView({ kind: 'folder', id: f.id })}
              />
            ))}
            <button
              type="button"
              onClick={() => setFolderDialog({ name: '' })}
              className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-primary/40 px-3.5 py-1.5 text-[0.8125rem] font-medium text-primary transition-colors hover:bg-primary/8"
            >
              <FolderPlus className="h-4 w-4" /> New folder
            </button>
            <button
              type="button"
              onClick={() => setView({ kind: 'trash' })}
              className="ml-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.8125rem] text-muted-foreground transition-colors hover:text-foreground"
            >
              <Trash2 className="h-4 w-4" /> Trash
            </button>
          </div>
        </>
      )}

      {flows === null ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : flows.length === 0 ? (
        <div className="glass flex flex-col items-center rounded-[1.375rem] px-6 py-14 text-center">
          <IconTile icon={isTrash ? Trash2 : Workflow} tone={isTrash ? 'gray' : 'indigo'} />
          <p className="mt-4 text-[1.0625rem] font-semibold">
            {isTrash ? 'Trash is empty' : filtering ? 'No flows match' : currentFolder ? 'This folder is empty' : 'No flows yet'}
          </p>
          <p className="mt-1 max-w-sm text-[0.875rem] leading-snug text-muted-foreground">
            {isTrash
              ? 'Flows you delete wait here for 30 days.'
              : filtering
                ? 'Try another search or filter.'
                : 'Start from a ready-made menu: prices, place an order, and talk to your team.'}
          </p>
          {!isTrash && !filtering && (
            <Button className="mt-5" onClick={() => void create(true)} disabled={creating}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Create a flow
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="hidden grid-cols-[minmax(0,1fr)_5rem_5.5rem_6.5rem_5.5rem] gap-3 px-5 text-[0.75rem] text-muted-foreground md:grid">
            <span>Name</span>
            <span className="text-right">Runs</span>
            <span className="text-right">Click rate</span>
            <span className="text-right">Changed</span>
            <span />
          </div>
          {flows.map((f) => (
            <FlowCard
              key={f.id}
              flow={f}
              trash={isTrash}
              folders={folders}
              onToggle={(v) => void toggle(f, v)}
              onDuplicate={() => void act(() => apiFetch(`/flows/${f.id}/duplicate`, { method: 'POST' }), `Duplicated “${f.name}”.`)}
              onMove={() => setMoving(f)}
              onTrash={() => void act(() => apiFetch(`/flows/${f.id}`, { method: 'DELETE' }), `Moved “${f.name}” to Trash.`)}
              onRestore={() => void act(() => apiFetch(`/flows/${f.id}/restore`, { method: 'POST' }), `Restored “${f.name}”. Turn it on when you’re ready.`)}
              onPurge={() => {
                if (!window.confirm(`Delete “${f.name}” for good? This can’t be undone.`)) return;
                void act(() => apiFetch(`/flows/${f.id}/forever`, { method: 'DELETE' }), 'Deleted for good.');
              }}
            />
          ))}
        </div>
      )}

      <FolderDialog
        value={folderDialog}
        onClose={() => setFolderDialog(null)}
        onSaved={(id) => {
          setFolderDialog(null);
          loadFolders();
          if (id) setView({ kind: 'folder', id });
        }}
      />
      <MoveDialog
        flow={moving}
        folders={folders}
        onClose={() => setMoving(null)}
        onMove={(folderId) => {
          const f = moving!;
          setMoving(null);
          void act(
            () => apiFetch(`/flows/${f.id}/folder`, { method: 'PATCH', body: JSON.stringify({ folderId }) }),
            folderId ? `Moved “${f.name}” to ${folders.find((x) => x.id === folderId)?.name}.` : `Moved “${f.name}” out of its folder.`,
          );
        }}
      />
    </div>
  );
}

function FolderChip({ label, count, active, onClick }: { label: string; count?: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[0.8125rem] font-medium transition-colors',
        active ? 'bg-primary text-primary-foreground' : 'glass text-foreground hover:bg-[hsl(var(--glass-bg)/0.9)]',
      )}
    >
      {label !== 'All flows' && <Folder className="h-4 w-4 opacity-70" />}
      {label}
      {count !== undefined && <span className={cn('tabular-nums', active ? 'opacity-80' : 'text-muted-foreground')}>{count}</span>}
    </button>
  );
}

function FlowCard({
  flow: f,
  trash,
  folders,
  onToggle,
  onDuplicate,
  onMove,
  onTrash,
  onRestore,
  onPurge,
}: {
  flow: FlowSummaryDto;
  trash: boolean;
  folders: FlowFolderDto[];
  onToggle: (v: boolean) => void;
  onDuplicate: () => void;
  onMove: () => void;
  onTrash: () => void;
  onRestore: () => void;
  onPurge: () => void;
}) {
  const folder = folders.find((x) => x.id === f.folderId);
  const neverPublished = !f.publishedAt && f.hasDraft;
  const body = (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        {trash ? (
          <span className="shrink-0 rounded-md bg-fill/15 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-muted-foreground">IN TRASH</span>
        ) : f.enabled ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-success/15 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[hsl(135_60%_32%)] dark:text-success">
            <span className="h-1.5 w-1.5 rounded-full bg-success" /> LIVE
          </span>
        ) : (
          <span className="shrink-0 rounded-md bg-fill/15 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-muted-foreground">
            {neverPublished ? 'DRAFT' : 'OFF'}
          </span>
        )}
        <span className="truncate text-[0.9375rem] font-semibold">{f.name}</span>
        {f.hasDraft && !neverPublished && !trash && (
          <span className="hidden shrink-0 rounded-md bg-warning/15 px-1.5 py-0.5 text-[0.6875rem] font-medium text-[hsl(30_100%_38%)] dark:text-warning sm:inline">
            Unpublished changes
          </span>
        )}
        {folder && <span className="hidden shrink-0 text-[0.75rem] text-muted-foreground sm:inline">in {folder.name}</span>}
      </div>
      <ul className="mt-2 space-y-1">
        {f.triggers.length === 0 ? (
          <li className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
            <Zap className="h-3.5 w-3.5" /> Started only by other flows
          </li>
        ) : (
          f.triggers.slice(0, 4).map((t) => (
            <li key={t.id} className="flex min-w-0 items-center gap-2 text-[0.8125rem] text-muted-foreground">
              {t.type === 'NEW_CUSTOMER' ? (
                <UserPlus className="h-3.5 w-3.5 shrink-0" />
              ) : t.type === 'GENERAL' ? (
                <Hand className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <MessageSquareText className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">{triggerText(t)}</span>
            </li>
          ))
        )}
        {f.triggers.length > 4 && <li className="pl-5 text-[0.75rem] text-muted-foreground">+{f.triggers.length - 4} more triggers</li>}
      </ul>
    </>
  );

  return (
    <div className="glass grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 rounded-[1.25rem] px-5 py-4 md:grid-cols-[minmax(0,1fr)_5rem_5.5rem_6.5rem_5.5rem] md:items-center">
      {trash ? (
        <div className="min-w-0">{body}</div>
      ) : (
        <Link href={`/dashboard/flows/${f.id}`} className="group min-w-0 rounded-lg">
          {body}
        </Link>
      )}
      <span className="hidden text-right text-[0.9375rem] font-semibold tabular-nums md:block">{f.runsCount.toLocaleString()}</span>
      <span className="hidden text-right text-[0.9375rem] tabular-nums text-muted-foreground md:block">
        {f.clickRate === null ? '–' : `${Math.round(f.clickRate * 100)}%`}
      </span>
      <span className="hidden text-right text-[0.8125rem] text-muted-foreground md:block">{timeAgo(f.updatedAt)}</span>
      <div className="flex items-center justify-end gap-1.5">
        {trash ? (
          <>
            <Button variant="ghost" size="sm" onClick={onRestore}>
              <ArchiveRestore className="h-4 w-4" /> Restore
            </Button>
            <Button variant="destructive" size="icon" aria-label="Delete for good" onClick={onPurge}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </>
        ) : (
          <>
            <Switch aria-label={`Turn ${f.name} on or off`} checked={f.enabled} disabled={neverPublished} onCheckedChange={onToggle} />
            <Menu
              label={`More for ${f.name}`}
              trigger={
                <span className="flex h-8 w-8 items-center justify-center">
                  <MoreHorizontal className="h-5 w-5" />
                </span>
              }
              items={[
                { label: 'Duplicate', icon: Copy, onSelect: onDuplicate },
                { label: 'Move to folder', icon: FolderInput, onSelect: onMove },
                'separator',
                { label: 'Move to Trash', icon: Trash2, destructive: true, onSelect: onTrash },
              ]}
            />
          </>
        )}
      </div>
    </div>
  );
}

function FolderDialog({
  value,
  onClose,
  onSaved,
}: {
  value: { id?: string; name: string } | null;
  onClose: () => void;
  onSaved: (newId?: string) => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setName(value?.name ?? '');
    setError(null);
  }, [value]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (value?.id) {
        await apiFetch(`/flows/folders/${value.id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
        onSaved();
      } else {
        const f = await apiFetch<FlowFolderDto>('/flows/folders', { method: 'POST', body: JSON.stringify({ name }) });
        onSaved(f.id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the folder.');
    }
  }

  return (
    <Dialog
      open={!!value}
      onClose={onClose}
      title={value?.id ? 'Rename folder' : 'New folder'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="folder-form" disabled={!name.trim()}>
            {value?.id ? 'Rename' : 'Create folder'}
          </Button>
        </>
      }
    >
      <form id="folder-form" onSubmit={save} className="space-y-3">
        {error && <Notice tone="error">{error}</Notice>}
        <Input aria-label="Folder name" placeholder="e.g. Sales, Support, Ads" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </form>
    </Dialog>
  );
}

function MoveDialog({
  flow,
  folders,
  onClose,
  onMove,
}: {
  flow: FlowSummaryDto | null;
  folders: FlowFolderDto[];
  onClose: () => void;
  onMove: (folderId: string | null) => void;
}) {
  return (
    <Dialog open={!!flow} onClose={onClose} title="Move to folder" description={flow?.name}>
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => onMove(null)}
          className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[0.9375rem] hover:bg-fill/10', !flow?.folderId && 'text-primary')}
        >
          <Workflow className="h-4 w-4" /> No folder
        </button>
        {folders.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => onMove(f.id)}
            className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[0.9375rem] hover:bg-fill/10', flow?.folderId === f.id && 'text-primary')}
          >
            <Folder className="h-4 w-4" /> {f.name}
          </button>
        ))}
        {folders.length === 0 && <p className="px-3 py-2 text-[0.875rem] text-muted-foreground">No folders yet. Create one with “New folder”.</p>}
      </div>
    </Dialog>
  );
}
