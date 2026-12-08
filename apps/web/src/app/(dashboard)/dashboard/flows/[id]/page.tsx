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
import type { FlowDto, FlowGraph, FlowNode, FlowNodeType } from '@replymate/shared';
import { ChevronLeft, Loader2, Trash2 } from 'lucide-react';
import { FlowInspector, type TriggerSettings } from '@/components/flows/flow-inspector';
import { NODE_META, nodeTypes, type CanvasNode, type CanvasNodeData } from '@/components/flows/flow-nodes';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

const ADDABLE: FlowNodeType[] = ['message', 'menu', 'question', 'form', 'webhook', 'condition', 'tag', 'wait', 'handoff', 'ai'];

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
    default:
      return {};
  }
}

function triggerSummary(t: TriggerSettings): string {
  if (t.trigger === 'NEW_CUSTOMER') return 'A new customer sends their first message';
  const words = t.keywords.split(',').map((k) => k.trim()).filter(Boolean);
  return words.length ? `Someone sends “${words.join('”, “')}”` : 'Add a keyword';
}

function toCanvas(graph: FlowGraph, trigger: TriggerSettings): { nodes: CanvasNode[]; edges: Edge[] } {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: n.position,
      data: (n.type === 'start' ? { ...n.data, triggerSummary: triggerSummary(trigger) } : n.data) as CanvasNodeData,
      deletable: n.type !== 'start',
    })),
    edges: graph.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? null })),
  };
}

function toGraph(nodes: CanvasNode[], edges: Edge[]): FlowGraph {
  return {
    nodes: nodes.map((n) => {
      const { triggerSummary: _omit, ...data } = n.data;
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

function Editor({ flow }: { flow: FlowDto }) {
  const router = useRouter();
  const dark = useDarkMode();
  const rf = useReactFlow<CanvasNode, Edge>();
  const canvasRef = useRef<HTMLDivElement>(null);

  const [name, setName] = useState(flow.name);
  const [enabled, setEnabled] = useState(flow.enabled);
  const [trigger, setTrigger] = useState<TriggerSettings>({ trigger: flow.trigger, keywords: flow.keywords ?? '' });
  const initial = useMemo(() => toCanvas(flow.graph, { trigger: flow.trigger, keywords: flow.keywords ?? '' }), [flow]);
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const touch = useCallback(() => {
    setDirty(true);
    setMessage(null);
  }, []);

  // Keep the Start card's trigger text in step with the settings
  useEffect(() => {
    setNodes((ns) => ns.map((n) => (n.type === 'start' ? { ...n, data: { ...n.data, triggerSummary: triggerSummary(trigger) } } : n)));
  }, [trigger, setNodes]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const selected = nodes.find((n) => n.id === selectedId) ?? null;
  // Names collected by forms and questions, offered as {{name}} in webhooks
  const availableKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const n of nodes) {
      const d = n.data as Record<string, unknown>;
      if (n.type === 'form') for (const f of (d.fields as Array<{ key: string }>) ?? []) keys.add(f.key);
      if (n.type === 'question' && d.saveTo === 'variable' && typeof d.variable === 'string' && d.variable) keys.add(d.variable);
    }
    for (const k of ['phone', 'name', 'city', 'interest', 'budget', 'last_answer', 'tags']) keys.delete(k);
    return [...keys];
  }, [nodes]);
  const selectedStep: FlowNode | null = selected ? (toGraph([selected], []).nodes[0] ?? null) : null;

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
      touch();
    },
    [setEdges, touch],
  );

  function addStep(type: FlowNodeType) {
    const rect = canvasRef.current?.getBoundingClientRect();
    const center = rect
      ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: 200, y: 200 };
    const id = newId('n');
    let position = { x: center.x - 128 + (Math.random() * 40 - 20), y: center.y - 60 + (Math.random() * 40 - 20) };

    // Place it to the right of the selected step and connect a free plain exit
    const from = selected;
    const singleExit = from && ['start', 'message', 'question', 'form', 'tag', 'wait'].includes(from.type);
    if (from) position = { x: from.position.x + 330, y: from.position.y };

    setNodes((ns) => [
      ...ns.map((n) => ({ ...n, selected: false })),
      { id, type, position, data: defaultData(type) as CanvasNodeData, selected: true },
    ]);
    if (from && singleExit && !edges.some((e) => e.source === from.id && !e.sourceHandle)) {
      setEdges((es) => [...es, { id: newId('e'), source: from.id, target: id, sourceHandle: null }]);
    }
    setSelectedId(id);
    touch();
  }

  function updateSelected(data: FlowNode['data']) {
    if (!selectedId) return;
    setNodes((ns) => ns.map((n) => (n.id === selectedId ? { ...n, data: { ...(data as CanvasNodeData), triggerSummary: n.data.triggerSummary } } : n)));
    touch();
  }

  function deleteSelected() {
    if (!selected || selected.type === 'start') return;
    setNodes((ns) => ns.filter((n) => n.id !== selected.id));
    setEdges((es) => es.filter((e) => e.source !== selected.id && e.target !== selected.id));
    setSelectedId(null);
    touch();
  }

  function removeOption(optionId: string) {
    if (!selected || selected.type !== 'menu') return;
    const data = selected.data as Extract<FlowNode, { type: 'menu' }>['data'];
    updateSelected({ ...data, options: data.options.filter((o) => o.id !== optionId) });
    setEdges((es) => es.filter((e) => !(e.source === selected.id && e.sourceHandle === optionId)));
  }

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      await apiFetch<FlowDto>(`/flows/${flow.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: name.trim() || 'Untitled flow',
          enabled,
          trigger: trigger.trigger,
          keywords: trigger.keywords.trim() || null,
          graph: toGraph(nodes, edges),
        }),
      });
      setDirty(false);
      setMessage({ tone: 'success', text: enabled ? 'Saved. This flow is live.' : 'Saved. Turn it on when you’re ready.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not save.' });
    } finally {
      setSaving(false);
    }
  }

  async function removeFlow() {
    if (!window.confirm(`Delete “${flow.name}”? This can’t be undone.`)) return;
    setDeleting(true);
    try {
      await apiFetch(`/flows/${flow.id}`, { method: 'DELETE' });
      router.push('/dashboard/flows');
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not delete.' });
      setDeleting(false);
    }
  }

  return (
    <div className="flex h-[calc(100dvh-9.5rem)] min-h-[36rem] flex-col lg:h-[calc(100dvh-4.5rem)]">
      <header className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link
          href="/dashboard/flows"
          className="inline-flex items-center gap-0.5 rounded-full py-1 pr-2 text-[0.9375rem] text-primary hover:opacity-80"
        >
          <ChevronLeft className="h-5 w-5" /> Flows
        </Link>
        <input
          aria-label="Flow name"
          value={name}
          maxLength={120}
          onChange={(e) => {
            setName(e.target.value);
            touch();
          }}
          className="min-w-0 flex-1 basis-48 rounded-lg bg-transparent px-2 py-1 text-[1.375rem] font-bold tracking-[-0.02em] outline-none transition-colors hover:bg-fill/10 focus:bg-fill/12"
        />
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-[0.875rem] font-medium">
            <Switch
              aria-label="Flow on"
              checked={enabled}
              onCheckedChange={(v) => {
                setEnabled(v);
                touch();
              }}
            />
            {enabled ? 'On' : 'Off'}
          </label>
          <Button variant="ghost" size="icon" aria-label="Delete flow" onClick={removeFlow} disabled={deleting}>
            <Trash2 className="h-4 w-4" />
          </Button>
          <Button onClick={save} disabled={saving || !dirty}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {dirty ? 'Save' : 'Saved'}
          </Button>
        </div>
      </header>

      {message && (
        <div className="mb-3">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
        <div ref={canvasRef} className="glass relative min-h-[24rem] flex-1 overflow-hidden rounded-[1.375rem]">
          <div className="absolute left-3 right-3 top-3 z-10 flex flex-wrap gap-1 rounded-2xl bg-[hsl(var(--glass-bg)/0.9)] p-1.5 shadow-[0_4px_16px_-8px_hsl(var(--shadow-tint)/0.4)] backdrop-blur-xl sm:right-auto">
            {ADDABLE.map((t) => {
              const meta = NODE_META[t];
              const Icon = meta.icon;
              return (
                <button
                  key={t}
                  type="button"
                  title={meta.hint}
                  onClick={() => addStep(t)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[0.8125rem] font-medium text-foreground/90 transition-colors hover:bg-fill/15"
                >
                  <Icon className="h-4 w-4 text-muted-foreground" />
                  {meta.label}
                </button>
              );
            })}
          </div>

          <ReactFlow<CanvasNode, Edge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={(c) => {
              onNodesChange(c);
              if (c.some((x) => x.type === 'position' && x.dragging === false) || c.some((x) => x.type === 'remove')) touch();
            }}
            onEdgesChange={(c) => {
              onEdgesChange(c);
              if (c.some((x) => x.type === 'remove')) touch();
            }}
            onConnect={onConnect}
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
          {!selectedStep && (
            <p className="pointer-events-none absolute bottom-4 right-4 hidden max-w-xs rounded-xl bg-[hsl(var(--glass-bg)/0.85)] px-3 py-2 text-right text-[0.75rem] leading-snug text-muted-foreground backdrop-blur sm:block">
              Click a step to edit it. Drag from a dot on its right to connect the next step.
            </p>
          )}
        </div>

        <aside
          className={cn(
            'glass-strong shrink-0 overflow-hidden rounded-[1.375rem] max-lg:max-h-[60vh] lg:w-[22rem]',
            !selectedStep && 'hidden',
          )}
        >
          <FlowInspector
            node={selectedStep}
            onChange={updateSelected}
            onDelete={deleteSelected}
            onRemoveOption={removeOption}
            trigger={trigger}
            availableKeys={availableKeys}
            onTriggerChange={(t) => {
              setTrigger(t);
              touch();
            }}
          />
        </aside>
      </div>
    </div>
  );
}

export default function FlowEditorPage() {
  const params = useParams<{ id: string }>();
  const [flow, setFlow] = useState<FlowDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<FlowDto>(`/flows/${params.id}`)
      .then(setFlow)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load this flow.'));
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
      <Editor flow={flow} />
    </ReactFlowProvider>
  );
}
