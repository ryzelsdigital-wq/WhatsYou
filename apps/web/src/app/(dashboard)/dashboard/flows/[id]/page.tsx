'use client';

import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
} from '@xyflow/react';
import type {
  FlowDto,
  FlowGraph,
  FlowMetricsDto,
  FlowNode,
  FlowNodeType,
  FlowSummaryDto,
  FlowTriggerDef,
  SimulateFlowResultDto,
} from '@replymate/shared';
import {
  BarChart3,
  Check,
  ChevronLeft,
  CloudOff,
  Loader2,
  MoreHorizontal,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Send,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { FlowInspector } from '@/components/flows/flow-inspector';
import {
  FlowNamesContext,
  FlowStatsContext,
  NODE_META,
  nodeTypes,
  type CanvasNode,
  type CanvasNodeData,
} from '@/components/flows/flow-nodes';
import { Button } from '@/components/ui/button';
import { Menu } from '@/components/ui/menu';
import { Notice } from '@/components/ui/notice';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const STEP_GROUPS: Array<{ title: string; types: FlowNodeType[] }> = [
  { title: 'Send', types: ['message', 'menu'] },
  { title: 'Collect', types: ['question', 'form', 'webhook'] },
  { title: 'Logic', types: ['condition', 'randomizer', 'wait', 'actions', 'tag'] },
  { title: 'Hand over', types: ['ai', 'handoff', 'startFlow'] },
  { title: 'Canvas', types: ['comment'] },
];

const SINGLE_EXIT = ['start', 'message', 'question', 'form', 'tag', 'wait', 'actions'];

function newId(prefix: string): string {
  return `${prefix}${Math.random().toString(36).slice(2, 8)}`;
}

function defaultData(type: FlowNodeType): FlowNode['data'] {
  switch (type) {
    case 'message':
      return { text: '', media: null };
    case 'menu':
      return { text: 'How can we help you?', options: [{ id: newId('o'), label: 'Choice 1' }, { id: newId('o'), label: 'Choice 2' }] };
    case 'question':
      return { text: '', saveTo: 'name' };
    case 'condition':
      return { field: 'city', operator: 'contains', value: '' };
    case 'tag':
      return { tag: '' };
    case 'wait':
      return { amount: 2, unit: 'hours', cancelOnReply: true };
    case 'form':
      return {
        intro: '',
        fields: [
          { id: newId('f'), label: 'What’s your name?', key: 'name', type: 'text', required: true, saveTo: 'name' },
          { id: newId('f'), label: 'What’s your email?', key: 'email', type: 'email', required: true, saveTo: null },
        ],
        doneText: 'Thank you! We’ve got your details.',
      };
    case 'webhook':
      return { method: 'POST', url: '', headers: [], body: [], includeAll: true };
    case 'handoff':
      return { text: '' };
    case 'actions':
      return { actions: [{ type: 'addTag', tag: '' }] };
    case 'randomizer':
      return {
        branches: [
          { id: newId('b'), label: 'A', weight: 50 },
          { id: newId('b'), label: 'B', weight: 50 },
        ],
      };
    case 'startFlow':
      return { flowId: '' };
    case 'comment':
      return { text: '', color: 'yellow' };
    default:
      return {};
  }
}

function toCanvas(graph: FlowGraph, triggers: FlowTriggerDef[]): { nodes: CanvasNode[]; edges: Edge[] } {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: n.position,
      data: (n.type === 'start' ? { ...n.data, triggerList: triggers } : n.data) as CanvasNodeData,
      deletable: n.type !== 'start',
    })),
    edges: graph.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? null })),
  };
}

function toGraph(nodes: CanvasNode[], edges: Edge[]): FlowGraph {
  return {
    nodes: nodes.map((n) => {
      const { triggerList: _omit, ...data } = n.data;
      return { id: n.id, type: n.type, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, data } as FlowNode;
    }),
    edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? null })),
  };
}

function useDarkMode(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const el = document.documentElement;
    const update = () => setDark(el.classList.contains('dark'));
    update();
    const obs = new MutationObserver(update);
    obs.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

interface Snapshot {
  graph: FlowGraph;
  triggers: FlowTriggerDef[];
}

type SaveState = { kind: 'saved' } | { kind: 'saving' } | { kind: 'error'; text: string };

function Editor({ initialFlow, allFlows }: { initialFlow: FlowDto; allFlows: FlowSummaryDto[] }) {
  const router = useRouter();
  const dark = useDarkMode();
  const rf = useReactFlow<CanvasNode, Edge>();
  const canvasRef = useRef<HTMLDivElement>(null);

  const [flow, setFlow] = useState(initialFlow);
  const [name, setName] = useState(initialFlow.name);
  const [triggers, setTriggers] = useState<FlowTriggerDef[]>(initialFlow.triggers);
  const initial = useMemo(() => toCanvas(initialFlow.graph, initialFlow.triggers), [initialFlow]);
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: 'saved' });
  const [busy, setBusy] = useState<'publish' | 'discard' | 'trash' | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [metrics, setMetrics] = useState<FlowMetricsDto | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  // --- Snapshots for autosave and undo/redo ---
  const snapshot = useCallback((): Snapshot => ({ graph: toGraph(nodes, edges), triggers }), [nodes, edges, triggers]);
  const key = (s: Snapshot, n: string) => JSON.stringify([n.trim(), s.graph, s.triggers]);
  const savedKey = useRef(key({ graph: initialFlow.graph, triggers: initialFlow.triggers }, initialFlow.name));
  const committed = useRef<Snapshot>({ graph: initialFlow.graph, triggers: initialFlow.triggers });
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const [, setHistoryTick] = useState(0);

  const applySnapshot = useCallback(
    (s: Snapshot) => {
      const c = toCanvas(s.graph, s.triggers);
      setNodes(c.nodes);
      setEdges(c.edges);
      setTriggers(s.triggers);
      setSelectedId(null);
    },
    [setNodes, setEdges],
  );

  /** Record the current state as an undo step when it differs from the last one. */
  const commitHistory = useCallback(() => {
    const now = snapshot();
    if (JSON.stringify(now) === JSON.stringify(committed.current)) return;
    past.current = [...past.current.slice(-49), committed.current];
    future.current = [];
    committed.current = now;
    setHistoryTick((t) => t + 1);
  }, [snapshot]);

  const undo = useCallback(() => {
    commitHistory();
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(committed.current);
    committed.current = prev;
    applySnapshot(prev);
    setHistoryTick((t) => t + 1);
  }, [commitHistory, applySnapshot]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(committed.current);
    committed.current = next;
    applySnapshot(next);
    setHistoryTick((t) => t + 1);
  }, [applySnapshot]);

  const saveDraft = useCallback(async (): Promise<boolean> => {
    const s = snapshot();
    const k = key(s, name);
    if (k === savedKey.current) return true;
    setSave({ kind: 'saving' });
    try {
      const updated = await apiFetch<FlowDto>(`/flows/${flow.id}`, {
        method: 'PUT',
        body: JSON.stringify({ name: name.trim() || 'Untitled flow', triggers: s.triggers, graph: s.graph, folderId: flow.folderId }),
      });
      savedKey.current = k;
      setFlow((f) => ({ ...f, hasDraft: updated.hasDraft, updatedAt: updated.updatedAt, name: updated.name }));
      setSave({ kind: 'saved' });
      return true;
    } catch (err) {
      setSave({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not save.' });
      return false;
    }
  }, [snapshot, name, flow.id, flow.folderId]);

  // Debounced: record undo steps and save the draft after edits settle
  useEffect(() => {
    const t = setTimeout(() => {
      commitHistory();
      void saveDraft();
    }, 900);
    return () => clearTimeout(t);
  }, [nodes, edges, triggers, name, commitHistory, saveDraft]);

  // Keep the Start card's trigger list in step with the settings
  useEffect(() => {
    setNodes((ns) => ns.map((n) => (n.type === 'start' ? { ...n, data: { ...n.data, triggerList: triggers } } : n)));
  }, [triggers, setNodes]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (save.kind !== 'saved') e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [save]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  const loadMetrics = useCallback(() => {
    apiFetch<FlowMetricsDto>(`/flows/${flow.id}/metrics`).then(setMetrics).catch(() => setMetrics(null));
  }, [flow.id]);
  useEffect(() => {
    if (showStats) loadMetrics();
  }, [showStats, loadMetrics]);

  const selected = nodes.find((n) => n.id === selectedId) ?? null;
  // Names collected by forms and questions, offered as {{name}} in webhooks
  const availableKeysText = useMemo(() => {
    const keys = new Set<string>();
    for (const n of nodes) {
      const d = n.data as Record<string, unknown>;
      if (n.type === 'form') for (const f of (d.fields as Array<{ key: string }>) ?? []) keys.add(f.key);
      if (n.type === 'question' && d.saveTo === 'variable' && typeof d.variable === 'string' && d.variable) keys.add(d.variable);
    }
    for (const k of ['phone', 'name', 'city', 'interest', 'budget', 'last_answer', 'tags']) keys.delete(k);
    return [...keys].join('\n');
  }, [nodes]);
  // Stable values so dragging other steps doesn't re-render the side panel
  const availableKeys = useMemo(() => (availableKeysText ? availableKeysText.split('\n') : []), [availableKeysText]);
  const selectedStep: FlowNode | null = useMemo(() => (selected ? (toGraph([selected], []).nodes[0] ?? null) : null), [selected]);
  const flowNames = useMemo(() => Object.fromEntries(allFlows.map((f) => [f.id, f.name])), [allFlows]);
  const otherFlows = useMemo(() => allFlows.filter((f) => f.id !== flow.id).map((f) => ({ id: f.id, name: f.name })), [allFlows, flow.id]);
  const statsValue = useMemo(() => ({ show: showStats, nodes: metrics?.nodes ?? {} }), [showStats, metrics]);

  const onConnect = useCallback(
    (c: Connection) => {
      if (c.source === c.target) return;
      // One connection per exit: a new one replaces the old
      setEdges((es) =>
        addEdge(
          { ...c, id: newId('e') },
          es.filter((e) => !(e.source === c.source && (e.sourceHandle ?? null) === (c.sourceHandle ?? null))),
        ),
      );
    },
    [setEdges],
  );

  function addStep(type: FlowNodeType) {
    setAdding(false);
    const rect = canvasRef.current?.getBoundingClientRect();
    const center = rect
      ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: 200, y: 200 };
    const id = newId('n');
    let position = { x: center.x - 128 + (Math.random() * 40 - 20), y: center.y - 60 + (Math.random() * 40 - 20) };

    // Place it to the right of the selected step and connect a free plain exit
    const from = type === 'comment' ? null : selected;
    const singleExit = from && SINGLE_EXIT.includes(from.type);
    if (from) position = { x: from.position.x + 330, y: from.position.y };

    setNodes((ns) => [
      ...ns.map((n) => ({ ...n, selected: false })),
      { id, type, position, data: defaultData(type) as CanvasNodeData, selected: true },
    ]);
    if (from && singleExit && !edges.some((e) => e.source === from.id && !e.sourceHandle)) {
      setEdges((es) => [...es, { id: newId('e'), source: from.id, target: id, sourceHandle: null }]);
    }
    setSelectedId(id);
  }

  function updateSelected(data: FlowNode['data']) {
    if (!selectedId) return;
    setNodes((ns) => ns.map((n) => (n.id === selectedId ? { ...n, data: { ...(data as CanvasNodeData), triggerList: n.data.triggerList } } : n)));
  }

  function deleteSelected() {
    if (!selected || selected.type === 'start') return;
    setNodes((ns) => ns.filter((n) => n.id !== selected.id));
    setEdges((es) => es.filter((e) => e.source !== selected.id && e.target !== selected.id));
    setSelectedId(null);
  }

  function removeOption(optionId: string) {
    if (!selected) return;
    if (selected.type === 'menu') {
      const data = selected.data as Extract<FlowNode, { type: 'menu' }>['data'];
      updateSelected({ ...data, options: data.options.filter((o) => o.id !== optionId) });
    } else if (selected.type === 'randomizer') {
      const data = selected.data as Extract<FlowNode, { type: 'randomizer' }>['data'];
      updateSelected({ ...data, branches: data.branches.filter((b) => b.id !== optionId) });
    } else return;
    setEdges((es) => es.filter((e) => !(e.source === selected.id && e.sourceHandle === optionId)));
  }

  const handlers = useRef({ updateSelected, deleteSelected, removeOption });
  handlers.current = { updateSelected, deleteSelected, removeOption };
  const onInspectorChange = useCallback((d: FlowNode['data']) => handlers.current.updateSelected(d), []);
  const onInspectorDelete = useCallback(() => handlers.current.deleteSelected(), []);
  const onInspectorRemoveOption = useCallback((id: string) => handlers.current.removeOption(id), []);

  async function publish() {
    setBusy('publish');
    setMessage(null);
    try {
      if (!(await saveDraft())) return;
      const updated = await apiFetch<FlowDto>(`/flows/${flow.id}/publish`, { method: 'POST' });
      setFlow(updated);
      setMessage({ tone: 'success', text: 'Published. This flow is live for your customers.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not publish.' });
    } finally {
      setBusy(null);
    }
  }

  async function discard() {
    if (!window.confirm('Throw away your unpublished changes and go back to the live version?')) return;
    setBusy('discard');
    setMessage(null);
    try {
      const updated = await apiFetch<FlowDto>(`/flows/${flow.id}/discard`, { method: 'POST' });
      setFlow(updated);
      setName(updated.name);
      const snap = { graph: updated.graph, triggers: updated.triggers };
      savedKey.current = key(snap, updated.name);
      committed.current = snap;
      past.current = [];
      future.current = [];
      applySnapshot(snap);
      setMessage({ tone: 'success', text: 'Changes discarded. You’re looking at the live version.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not discard the changes.' });
    } finally {
      setBusy(null);
    }
  }

  async function setLive(enabled: boolean) {
    setMessage(null);
    const prev = flow.enabled;
    setFlow((f) => ({ ...f, enabled }));
    try {
      await apiFetch(`/flows/${flow.id}/enabled`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
    } catch (err) {
      setFlow((f) => ({ ...f, enabled: prev }));
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not change this.' });
    }
  }

  async function moveToTrash() {
    if (!window.confirm(`Move “${flow.name}” to Trash? It stops running. You can restore it for 30 days.`)) return;
    setBusy('trash');
    try {
      await apiFetch(`/flows/${flow.id}`, { method: 'DELETE' });
      router.push('/dashboard/flows');
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not move it to Trash.' });
      setBusy(null);
    }
  }

  const neverPublished = !flow.publishedAt;
  const status = neverPublished
    ? { label: 'Draft', tone: 'muted' as const }
    : flow.hasDraft
      ? { label: 'Unpublished changes', tone: 'warning' as const }
      : { label: flow.enabled ? 'Live' : 'Published, off', tone: flow.enabled ? ('success' as const) : ('muted' as const) };

  return (
    <FlowNamesContext.Provider value={flowNames}>
      <FlowStatsContext.Provider value={statsValue}>
        <div className="flex h-[calc(100dvh-8.5rem)] min-h-[36rem] flex-col lg:h-[calc(100dvh-1.5rem)]">
          <header className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Link
              href="/dashboard/flows"
              className="inline-flex items-center gap-0.5 rounded-full py-1 pr-2 text-[0.9375rem] text-primary hover:opacity-80"
            >
              <ChevronLeft className="h-5 w-5" /> Flows
            </Link>
            <div className="flex min-w-0 flex-1 basis-56 items-center gap-2">
              <input
                aria-label="Flow name"
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
                className="min-w-0 flex-1 rounded-lg bg-transparent px-2 py-1 text-[1.375rem] font-bold tracking-[-0.02em] outline-none transition-colors hover:bg-fill/10 focus:bg-fill/12"
              />
              <span
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.75rem] font-medium',
                  status.tone === 'success' && 'bg-success/15 text-[hsl(135_60%_30%)] dark:text-success',
                  status.tone === 'warning' && 'bg-warning/15 text-[hsl(30_100%_36%)] dark:text-warning',
                  status.tone === 'muted' && 'bg-fill/15 text-muted-foreground',
                )}
              >
                {status.tone === 'success' && <span className="h-1.5 w-1.5 rounded-full bg-success" />}
                {status.label}
              </span>
              <span className="hidden shrink-0 items-center gap-1 text-[0.75rem] text-muted-foreground sm:inline-flex" aria-live="polite">
                {save.kind === 'saving' && (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving
                  </>
                )}
                {save.kind === 'saved' && (
                  <>
                    <Check className="h-3.5 w-3.5" /> Draft saved
                  </>
                )}
                {save.kind === 'error' && (
                  <span className="inline-flex items-center gap-1 text-destructive" title={save.text}>
                    <CloudOff className="h-3.5 w-3.5" /> Not saved
                  </span>
                )}
              </span>
            </div>
            <div className="flex w-full items-center gap-1.5 sm:w-auto">
              <Button variant="ghost" size="icon" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={undo} disabled={past.current.length === 0}>
                <Undo2 className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" onClick={redo} disabled={future.current.length === 0}>
                <Redo2 className="h-4 w-4" />
              </Button>
              <Button
                variant={showStats ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={showStats}
                aria-label="Stats"
                onClick={() => setShowStats((v) => !v)}
              >
                <BarChart3 className="h-4 w-4" /> <span className="hidden sm:inline">Stats</span>
              </Button>
              <Button variant="ghost" size="sm" aria-label="Preview" onClick={() => setPreviewOpen(true)}>
                <Play className="h-4 w-4" /> <span className="hidden sm:inline">Preview</span>
              </Button>
              <label className="ml-1 flex items-center gap-2 text-[0.875rem] font-medium" title={neverPublished ? 'Publish first' : undefined}>
                <Switch aria-label="Flow live" checked={flow.enabled} disabled={neverPublished} onCheckedChange={(v) => void setLive(v)} />
                <span className="hidden sm:inline">{flow.enabled ? 'On' : 'Off'}</span>
              </label>
              <Menu
                label="More"
                trigger={
                  <span className="flex h-9 w-9 items-center justify-center">
                    <MoreHorizontal className="h-5 w-5" />
                  </span>
                }
                items={[
                  {
                    label: 'Discard unpublished changes',
                    icon: RotateCcw,
                    disabled: neverPublished || !flow.hasDraft || busy !== null,
                    onSelect: () => void discard(),
                  },
                  'separator',
                  { label: 'Move to Trash', icon: Trash2, destructive: true, disabled: busy !== null, onSelect: () => void moveToTrash() },
                ]}
              />
              <Button className="ml-auto sm:ml-0" onClick={publish} disabled={busy !== null || (!flow.hasDraft && !neverPublished && save.kind === 'saved')}>
                {busy === 'publish' && <Loader2 className="h-4 w-4 animate-spin" />}
                Publish
              </Button>
            </div>
          </header>

          {save.kind === 'error' && (
            <div className="mb-3">
              <Notice tone="warning">Your latest edit isn’t saved yet: {save.text}</Notice>
            </div>
          )}
          {message && (
            <div className="mb-3">
              <Notice tone={message.tone}>{message.text}</Notice>
            </div>
          )}

          {showStats && (
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                ['Runs', metrics?.runs],
                ['People', metrics?.uniqueContacts],
                ['Finished', metrics?.finished],
                ['Passed to team', metrics?.handedToTeam],
                ['In progress', metrics?.inProgress],
              ].map(([label, v]) => (
                <div key={label as string} className="solid-surface rounded-2xl px-4 py-2.5">
                  <p className="text-[0.75rem] text-muted-foreground">{label}</p>
                  <p className="text-[1.25rem] font-semibold tabular-nums">{v === undefined ? '–' : (v as number).toLocaleString()}</p>
                </div>
              ))}
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
            <div ref={canvasRef} className="solid-surface relative min-h-[24rem] flex-1 overflow-hidden rounded-[1.375rem]">
              <div className="absolute left-3 top-3 z-10">
                <Button size="sm" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
                  {adding ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />} Add step
                </Button>
                {adding && (
                  <div className="solid-surface mt-2 max-h-[min(30rem,70vh)] overscroll-contain w-[min(22rem,calc(100vw-3rem))] overflow-y-auto rounded-2xl p-2 shadow-[0_16px_40px_-16px_hsl(var(--shadow-tint)/0.5)]">
                    {STEP_GROUPS.map((g) => (
                      <div key={g.title} className="py-1">
                        <p className="px-2.5 pb-1 pt-1.5 text-[0.75rem] font-medium text-muted-foreground">{g.title}</p>
                        {g.types.map((t) => {
                          const meta = NODE_META[t];
                          const Icon = meta.icon;
                          return (
                            <button
                              key={t}
                              type="button"
                              onClick={() => addStep(t)}
                              className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-fill/12"
                            >
                              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                              <span className="min-w-0">
                                <span className="block text-[0.875rem] font-medium">{meta.label}</span>
                                <span className="block text-[0.75rem] leading-snug text-muted-foreground">{meta.hint}</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <ReactFlow<CanvasNode, Edge>
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                onPaneClick={() => setAdding(false)}
                onSelectionChange={({ nodes: sel }) => setSelectedId(sel[0]?.id ?? null)}
                onNodesDelete={() => setSelectedId(null)}
                colorMode={dark ? 'dark' : 'light'}
                defaultEdgeOptions={{ type: 'smoothstep', style: { strokeWidth: 2 } }}
                fitView
                fitViewOptions={{ padding: 0.2, minZoom: 0.6, maxZoom: 1 }}
                minZoom={0.25}
                maxZoom={1.5}
                proOptions={{ hideAttribution: true }}
                className="ryzels-flow"
              >
                <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} />
                <Controls showInteractive={false} position="bottom-left" />
              </ReactFlow>
              {!selectedStep && !adding && (
                <p className="pointer-events-none absolute bottom-4 right-4 hidden max-w-xs rounded-xl bg-[hsl(var(--card)/0.92)] px-3 py-2 text-right text-[0.75rem] leading-snug text-muted-foreground sm:block">
                  Click a step to edit it. Drag from a dot on its right to connect the next step. Changes save as a draft until you publish.
                </p>
              )}
            </div>

            <aside
              className={cn(
                'solid-surface shrink-0 overflow-hidden rounded-[1.375rem] max-lg:max-h-[60vh] lg:w-[22rem]',
                !selectedStep && 'hidden',
              )}
            >
              <FlowInspector
                node={selectedStep}
                onChange={onInspectorChange}
                onDelete={onInspectorDelete}
                onRemoveOption={onInspectorRemoveOption}
                triggers={triggers}
                onTriggersChange={setTriggers}
                otherFlows={otherFlows}
                availableKeys={availableKeys}
              />
            </aside>
          </div>
        </div>

        <PreviewPanel open={previewOpen} onClose={() => setPreviewOpen(false)} getGraph={() => toGraph(nodes, edges)} />
      </FlowStatsContext.Provider>
    </FlowNamesContext.Provider>
  );
}

interface ChatLine {
  from: 'you' | 'bot' | 'system';
  text: string;
  fileName?: string;
}

/** Try the flow as a customer. Nothing is sent and nothing is saved. */
function PreviewPanel({ open, onClose, getGraph }: { open: boolean; onClose: () => void; getGraph: () => FlowGraph }) {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [state, setState] = useState<SimulateFlowResultDto['state'] | null>(null);
  const [ended, setEnded] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const run = useCallback(
    async (text?: string) => {
      setBusy(true);
      setError(null);
      try {
        const res = await apiFetch<SimulateFlowResultDto>('/flows/simulate', {
          method: 'POST',
          body: JSON.stringify(text === undefined ? { graph: getGraph() } : { graph: getGraph(), state, input: text }),
        });
        setLines((l) => [...(text === undefined ? [] : l), ...(text !== undefined ? [{ from: 'you' as const, text }] : []), ...res.messages]);
        setState(res.state);
        setEnded(res.ended);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Preview didn’t work. Check the steps for missing text.');
      } finally {
        setBusy(false);
      }
    },
    [getGraph, state],
  );

  useEffect(() => {
    if (open) {
      setLines([]);
      setState(null);
      setEnded(false);
      void run();
    }
    // Restart only when the panel opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [lines]);

  if (!open) return null;
  const canReply = !ended && state?.status === 'AWAITING';

  return (
    <div className="fixed inset-0 z-[100] flex justify-end bg-black/25 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex h-full w-full max-w-sm flex-col bg-background shadow-2xl sm:m-3 sm:h-[calc(100%-1.5rem)] sm:rounded-[1.375rem]">
        <div className="flex items-center gap-2 border-b border-[hsl(var(--hairline))] px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-[1rem] font-semibold">Preview</p>
            <p className="text-[0.75rem] text-muted-foreground">Try it as a customer. Nothing is sent.</p>
          </div>
          <Button variant="ghost" size="icon" aria-label="Start over" title="Start over" onClick={() => void run()} disabled={busy}>
            <RotateCcw className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Close preview" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto bg-[hsl(var(--fill)/0.05)] px-3 py-4">
          {lines.map((l, i) =>
            l.from === 'system' ? (
              <p key={i} className="mx-auto max-w-[90%] rounded-lg bg-fill/12 px-2.5 py-1 text-center text-[0.75rem] leading-snug text-muted-foreground">
                {l.text}
              </p>
            ) : (
              <div key={i} className={cn('flex', l.from === 'you' ? 'justify-end' : 'justify-start')}>
                <div
                  className={cn(
                    'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-[0.875rem] leading-snug',
                    l.from === 'you' ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-[hsl(var(--glass-bg))] shadow-sm',
                  )}
                >
                  {l.fileName && <p className="mb-1 text-[0.75rem] font-medium opacity-80">📎 {l.fileName}</p>}
                  {l.text}
                </div>
              </div>
            ),
          )}
          {busy && <Loader2 className="mx-auto h-4 w-4 animate-spin text-muted-foreground" />}
          {ended && !busy && (
            <p className="pt-2 text-center text-[0.75rem] text-muted-foreground">The flow has ended. Tap start over to try again.</p>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          <div ref={endRef} />
        </div>
        <form
          className="flex items-center gap-2 border-t border-[hsl(var(--hairline))] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const t = input.trim();
            if (!t || !canReply) return;
            setInput('');
            void run(t);
          }}
        >
          <input
            aria-label="Reply as the customer"
            value={input}
            disabled={!canReply || busy}
            onChange={(e) => setInput(e.target.value)}
            placeholder={canReply ? 'Type a reply' : 'Waiting for the flow'}
            className="h-10 min-w-0 flex-1 rounded-full bg-fill/10 px-4 text-[0.875rem] outline-none focus:bg-fill/15 disabled:opacity-60"
          />
          <Button type="submit" size="icon" aria-label="Send" disabled={!canReply || busy || !input.trim()}>
            <Send className="h-4 w-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}

export default function FlowEditorPage() {
  const params = useParams<{ id: string }>();
  const [flow, setFlow] = useState<FlowDto | null>(null);
  const [allFlows, setAllFlows] = useState<FlowSummaryDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<FlowDto>(`/flows/${params.id}`)
      .then(setFlow)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load this flow.'));
    apiFetch<FlowSummaryDto[]>('/flows')
      .then(setAllFlows)
      .catch(() => {});
  }, [params.id]);

  if (error) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-10">
        <Notice tone="error">{error}</Notice>
        <Link href="/dashboard/flows" className="text-primary">
          Back to Flows
        </Link>
      </div>
    );
  }
  if (!flow) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  return (
    <ReactFlowProvider>
      <Editor initialFlow={flow} allFlows={allFlows} />
    </ReactFlowProvider>
  );
}
