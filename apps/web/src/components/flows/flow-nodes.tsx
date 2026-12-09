'use client';

import { createContext, memo, useContext } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { FlowNode, FlowNodeStatsDto, FlowNodeType, FlowTriggerDef } from '@replymate/shared';
import {
  Bot,
  ClipboardList,
  CornerDownRight,
  Shuffle,
  StickyNote,
  Zap,
  Clock3,
  FileText,
  GitBranch,
  Headset,
  HelpCircle,
  ListOrdered,
  MessageSquareText,
  Play,
  Tag,
  Webhook,
} from 'lucide-react';
import { IconTile } from '@/components/ui/list';
import { cn } from '@/lib/utils';

type Tone = 'blue' | 'green' | 'orange' | 'indigo' | 'pink' | 'gray' | 'teal' | 'purple' | 'yellow';

export const NODE_META: Record<FlowNodeType, { label: string; hint: string; icon: typeof Play; tone: Tone }> = {
  start: { label: 'Start', hint: 'When the flow begins', icon: Play, tone: 'green' },
  message: { label: 'Message', hint: 'Send text, an image or a file', icon: MessageSquareText, tone: 'blue' },
  menu: { label: 'Menu', hint: 'Numbered choices', icon: ListOrdered, tone: 'indigo' },
  question: { label: 'Question', hint: 'Ask and save the answer', icon: HelpCircle, tone: 'teal' },
  form: { label: 'Form', hint: 'Collect details one by one', icon: ClipboardList, tone: 'purple' },
  webhook: { label: 'Webhook', hint: 'Send answers to another app', icon: Webhook, tone: 'yellow' },
  condition: { label: 'Condition', hint: 'Go one way or another', icon: GitBranch, tone: 'orange' },
  tag: { label: 'Tag', hint: 'Label the customer', icon: Tag, tone: 'pink' },
  wait: { label: 'Wait', hint: 'Pause, then follow up', icon: Clock3, tone: 'gray' },
  handoff: { label: 'Talk to team', hint: 'Pass the chat to a person', icon: Headset, tone: 'orange' },
  ai: { label: 'AI takes over', hint: 'The assistant answers from here', icon: Bot, tone: 'indigo' },
  actions: { label: 'Actions', hint: 'Tag, save a field, set stage, alert team', icon: Zap, tone: 'orange' },
  randomizer: { label: 'Randomizer', hint: 'Split customers to test versions', icon: Shuffle, tone: 'purple' },
  startFlow: { label: 'Start another flow', hint: 'Continue in a different flow', icon: CornerDownRight, tone: 'green' },
  comment: { label: 'Comment', hint: 'A note for your team on the canvas', icon: StickyNote, tone: 'yellow' },
};

/** Step stats shown on the canvas when "Show stats" is on. */
export const FlowStatsContext = createContext<{ show: boolean; nodes: Record<string, FlowNodeStatsDto> }>({ show: false, nodes: {} });
/** Names of other flows, for "Start another flow" cards. */
export const FlowNamesContext = createContext<Record<string, string>>({});

function useStats(id: string) {
  const ctx = useContext(FlowStatsContext);
  return ctx.show ? (ctx.nodes[id] ?? { count: 0, handles: {} }) : null;
}

function pct(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '0%';
}

export const KEYCAPS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];

export const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  city: 'City',
  interest: 'Interest',
  budget: 'Budget',
  quantity: 'Quantity',
  preferredTime: 'Preferred time',
  notes: 'Notes',
  variable: 'Custom field',
  lastAnswer: 'Last answer',
  tag: 'Tags',
};

const OPERATOR_LABELS: Record<string, string> = {
  contains: 'contains',
  equals: 'is',
  is_empty: 'is empty',
  not_empty: 'is not empty',
};

function triggerLabel(t: FlowTriggerDef): string {
  if (t.type === 'NEW_CUSTOMER') return 'New customer’s first message';
  if (t.type === 'GENERAL') return 'General message, like “hi” or “salam”';
  const words = t.keywords.split(',').map((k) => k.trim()).filter(Boolean);
  const how = t.match === 'exact' ? 'is' : t.match === 'starts' ? 'starts with' : 'contains';
  return words.length ? `Message ${how} ${words.slice(0, 3).map((w) => `“${w}”`).join(', ')}${words.length > 3 ? '…' : ''}` : 'Keyword not set';
}

/** Data stored on canvas nodes: the step's own data plus the flow's triggers for Start. */
export type CanvasNodeData = FlowNode['data'] & { triggerList?: FlowTriggerDef[] };
export type CanvasNode = Node<CanvasNodeData, FlowNodeType>;

const handleClass =
  '!h-3 !w-3 !border-2 !border-[hsl(var(--glass-bg))] !bg-primary transition-transform hover:!scale-125';

function Shell({
  type,
  selected,
  children,
  hasInput = true,
  statsId,
}: {
  type: FlowNodeType;
  selected?: boolean;
  children?: React.ReactNode;
  hasInput?: boolean;
  statsId?: string;
}) {
  const meta = NODE_META[type];
  const stats = useStats(statsId ?? '');
  return (
    <div
      className={cn(
        'w-64 rounded-2xl border bg-[hsl(var(--glass-bg))] text-left shadow-[0_1px_2px_hsl(var(--shadow-tint)/0.08),0_8px_24px_-12px_hsl(var(--shadow-tint)/0.35)] transition-[box-shadow,border-color]',
        'border-[hsl(var(--hairline))]',
        selected && 'border-primary/60 ring-[3px] ring-primary/25',
      )}
    >
      {hasInput && <Handle type="target" position={Position.Left} className={handleClass} />}
      <div className="flex items-center gap-2.5 px-3.5 pb-2 pt-3">
        <IconTile icon={meta.icon} tone={meta.tone} />
        <span className="text-[0.875rem] font-semibold tracking-[-0.01em]">{meta.label}</span>
        {stats && statsId && (
          <span className="ml-auto rounded-full bg-primary/12 px-2 py-0.5 text-[0.6875rem] font-semibold tabular-nums text-primary" title="Times this step ran">
            {stats.count.toLocaleString()}
          </span>
        )}
      </div>
      {children && <div className="px-3.5 pb-3.5 text-[0.8125rem] leading-snug text-muted-foreground">{children}</div>}
    </div>
  );
}

function Preview({ text, empty }: { text?: string; empty: string }) {
  return text?.trim() ? (
    <p className="line-clamp-3 whitespace-pre-wrap break-words text-foreground/85">{text}</p>
  ) : (
    <p className="italic">{empty}</p>
  );
}

/** A row with its own exit handle on the right edge of the card. */
function ExitRow({ id, children, stat }: { id: string; children: React.ReactNode; stat?: string | null }) {
  return (
    <div className="relative -mx-3.5 flex items-center gap-2 border-t border-[hsl(var(--hairline))] px-3.5 py-2 text-foreground/90">
      {children}
      {stat && <span className="ml-auto pr-1 text-[0.6875rem] font-semibold tabular-nums text-primary">{stat}</span>}
      <Handle id={id} type="source" position={Position.Right} className={cn(handleClass, '!-right-1.5')} />
    </div>
  );
}

function SingleExit() {
  return <Handle type="source" position={Position.Right} className={handleClass} />;
}

export const StartNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const triggers = data.triggerList ?? [];
  return (
    <Shell type="start" selected={selected} hasInput={false}>
      {triggers.length === 0 ? (
        <p>Started only by other flows</p>
      ) : (
        <ul className="space-y-1.5">
          {triggers.slice(0, 6).map((t) => (
            <li key={t.id} className="rounded-lg bg-success/10 px-2 py-1 text-[0.75rem] leading-snug text-foreground/85">
              {triggerLabel(t)}
            </li>
          ))}
          {triggers.length > 6 && <li className="text-[0.75rem]">+{triggers.length - 6} more</li>}
        </ul>
      )}
      <SingleExit />
    </Shell>
  );
});
StartNode.displayName = 'StartNode';

export const MessageNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'message' }>['data'];
  return (
    <Shell type="message" selected={selected} statsId={id}>
      <Preview text={d.text} empty={d.media ? '' : 'Write a message'} />
      {d.media && (
        <span className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-lg bg-fill/12 px-2 py-1 text-[0.75rem] text-foreground/85">
          <FileText className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{d.media.fileName}</span>
        </span>
      )}
      <SingleExit />
    </Shell>
  );
});
MessageNode.displayName = 'MessageNode';

export const MenuNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'menu' }>['data'];
  const stats = useStats(id);
  return (
    <Shell type="menu" selected={selected} statsId={id}>
      <Preview text={d.text} empty="Write the menu message" />
      <div className="mt-2.5">
        {d.options.map((o, i) => (
          <ExitRow key={o.id} id={o.id} stat={stats ? pct(stats.handles[o.id] ?? 0, stats.count) : null}>
            <span className="text-[0.8125rem]">{KEYCAPS[i]}</span>
            <span className="truncate">{o.label}</span>
          </ExitRow>
        ))}
      </div>
    </Shell>
  );
});
MenuNode.displayName = 'MenuNode';

export const QuestionNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'question' }>['data'];
  const target = d.saveTo === 'variable' ? d.variable || 'a custom field' : FIELD_LABELS[d.saveTo];
  return (
    <Shell type="question" selected={selected} statsId={id}>
      <Preview text={d.text} empty="Write the question" />
      <p className="mt-2 text-[0.75rem]">Saves answer to {target}</p>
      <SingleExit />
    </Shell>
  );
});
QuestionNode.displayName = 'QuestionNode';

export const ConditionNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'condition' }>['data'];
  const field = d.field === 'variable' ? d.variable || 'custom field' : FIELD_LABELS[d.field];
  const needsValue = d.operator === 'contains' || d.operator === 'equals';
  const stats = useStats(id);
  return (
    <Shell type="condition" selected={selected} statsId={id}>
      <p className="text-foreground/85">
        If {field} {OPERATOR_LABELS[d.operator]}
        {needsValue && <> “{d.value || '…'}”</>}
      </p>
      <div className="mt-2.5">
        <ExitRow id="yes" stat={stats ? (stats.handles.yes ?? 0).toLocaleString() : null}>
          <span className="h-2 w-2 rounded-full bg-success" /> Yes
        </ExitRow>
        <ExitRow id="no" stat={stats ? (stats.handles.no ?? 0).toLocaleString() : null}>
          <span className="h-2 w-2 rounded-full bg-destructive" /> No
        </ExitRow>
      </div>
    </Shell>
  );
});
ConditionNode.displayName = 'ConditionNode';

export const TagNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'tag' }>['data'];
  return (
    <Shell type="tag" selected={selected} statsId={id}>
      {d.tag ? (
        <span className="inline-flex rounded-full bg-[#FF2D55]/12 px-2.5 py-0.5 text-[0.75rem] font-medium text-[#FF2D55]">
          {d.tag}
        </span>
      ) : (
        <p className="italic">Name the tag</p>
      )}
      <SingleExit />
    </Shell>
  );
});
TagNode.displayName = 'TagNode';

export const WaitNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'wait' }>['data'];
  const unit = d.amount === 1 ? d.unit.replace(/s$/, '') : d.unit;
  return (
    <Shell type="wait" selected={selected} statsId={id}>
      <p className="text-foreground/85">
        Wait {d.amount} {unit}
      </p>
      {d.cancelOnReply && <p className="mt-1 text-[0.75rem]">Stops if the customer replies</p>}
      <SingleExit />
    </Shell>
  );
});
WaitNode.displayName = 'WaitNode';

export const HandoffNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'handoff' }>['data'];
  return (
    <Shell type="handoff" selected={selected} statsId={id}>
      <Preview text={d.text} empty="Your team takes the chat" />
    </Shell>
  );
});
HandoffNode.displayName = 'HandoffNode';

export const AiNode = memo(({ id, selected }: NodeProps<CanvasNode>) => (
  <Shell type="ai" selected={selected} statsId={id}>
    <p>Your assistant answers from your business info.</p>
  </Shell>
));
AiNode.displayName = 'AiNode';

const FIELD_TYPE_LABELS: Record<string, string> = {
  text: 'Text',
  number: 'Number',
  email: 'Email',
  phone: 'Phone',
  choice: 'Choice',
  yes_no: 'Yes / No',
};
export { FIELD_TYPE_LABELS };

export const FormNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'form' }>['data'];
  return (
    <Shell type="form" selected={selected} statsId={id}>
      {d.intro?.trim() && <Preview text={d.intro} empty="" />}
      <ul className={cn('space-y-1', d.intro?.trim() && 'mt-2')}>
        {d.fields.slice(0, 5).map((f) => (
          <li key={f.id} className="flex items-center justify-between gap-2">
            <span className="truncate text-foreground/85">{f.label}</span>
            <span className="shrink-0 text-[0.6875rem] text-muted-foreground">{FIELD_TYPE_LABELS[f.type]}</span>
          </li>
        ))}
        {d.fields.length > 5 && <li className="text-[0.75rem]">+{d.fields.length - 5} more</li>}
      </ul>
      <SingleExit />
    </Shell>
  );
});
FormNode.displayName = 'FormNode';

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

export const WebhookNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'webhook' }>['data'];
  const host = hostOf(d.url);
  const stats = useStats(id);
  return (
    <Shell type="webhook" selected={selected} statsId={id}>
      <p className="flex items-center gap-1.5 text-foreground/85">
        <span className="rounded-md bg-fill/15 px-1.5 py-0.5 text-[0.6875rem] font-semibold">{d.method}</span>
        <span className="truncate">{host || 'Add the address'}</span>
      </p>
      <div className="mt-2.5">
        <ExitRow id="success" stat={stats ? (stats.handles.success ?? 0).toLocaleString() : null}>
          <span className="h-2 w-2 rounded-full bg-success" /> Sent
        </ExitRow>
        <ExitRow id="failed" stat={stats ? (stats.handles.failed ?? 0).toLocaleString() : null}>
          <span className="h-2 w-2 rounded-full bg-destructive" /> Failed
        </ExitRow>
      </div>
    </Shell>
  );
});
WebhookNode.displayName = 'WebhookNode';


const ACTION_TEXT: Record<string, (a: any) => string> = {
  addTag: (a) => `Add tag “${a.tag}”`,
  removeTag: (a) => `Remove tag “${a.tag}”`,
  setField: (a) => `Set ${a.field === 'variable' ? a.variable || 'field' : FIELD_LABELS[a.field] ?? a.field}${a.value ? ` to “${a.value}”` : ''}`,
  setStage: (a) => `Set stage to ${String(a.stage).toLowerCase().replace('_', ' ')}`,
  notifyTeam: () => 'Alert your team',
};

export const ActionsNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'actions' }>['data'];
  return (
    <Shell type="actions" selected={selected} statsId={id}>
      <ul className="space-y-1">
        {d.actions.slice(0, 5).map((a, i) => (
          <li key={i} className="truncate text-foreground/85">
            {ACTION_TEXT[a.type]?.(a)}
          </li>
        ))}
        {d.actions.length > 5 && <li className="text-[0.75rem]">+{d.actions.length - 5} more</li>}
      </ul>
      <SingleExit />
    </Shell>
  );
});
ActionsNode.displayName = 'ActionsNode';

export const RandomizerNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'randomizer' }>['data'];
  const total = d.branches.reduce((s, b) => s + b.weight, 0) || 1;
  const stats = useStats(id);
  return (
    <Shell type="randomizer" selected={selected} statsId={id}>
      <div>
        {d.branches.map((b) => (
          <ExitRow key={b.id} id={b.id} stat={stats ? (stats.handles[b.id] ?? 0).toLocaleString() : null}>
            <span className="truncate">{b.label}</span>
            <span className="text-[0.75rem] text-muted-foreground">{Math.round((b.weight / total) * 100)}%</span>
          </ExitRow>
        ))}
      </div>
    </Shell>
  );
});
RandomizerNode.displayName = 'RandomizerNode';

export const StartFlowNode = memo(({ id, data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'startFlow' }>['data'];
  const names = useContext(FlowNamesContext);
  return (
    <Shell type="startFlow" selected={selected} statsId={id}>
      <p className={cn('truncate', d.flowId ? 'font-medium text-foreground/90' : 'italic')}>
        {d.flowId ? (names[d.flowId] ?? 'A deleted flow') : 'Choose a flow'}
      </p>
    </Shell>
  );
});
StartFlowNode.displayName = 'StartFlowNode';

const NOTE_COLORS: Record<string, string> = {
  yellow: 'bg-[#FFF4B8] text-[#5C4A00] dark:bg-[#5C4A00]/60 dark:text-[#FFF4B8]',
  blue: 'bg-[#DCEBFF] text-[#0B3A73] dark:bg-[#0B3A73]/60 dark:text-[#DCEBFF]',
  green: 'bg-[#DDF6E3] text-[#155E2B] dark:bg-[#155E2B]/60 dark:text-[#DDF6E3]',
  pink: 'bg-[#FFE0EA] text-[#7A1236] dark:bg-[#7A1236]/60 dark:text-[#FFE0EA]',
};

export const CommentNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'comment' }>['data'];
  return (
    <div
      className={cn(
        'w-56 rounded-xl px-3.5 py-3 text-[0.8125rem] leading-snug shadow-[0_6px_18px_-10px_hsl(var(--shadow-tint)/0.5)]',
        NOTE_COLORS[d.color] ?? NOTE_COLORS.yellow,
        selected && 'ring-[3px] ring-primary/30',
      )}
    >
      <p className="whitespace-pre-wrap break-words">{d.text || 'Write a note…'}</p>
    </div>
  );
});
CommentNode.displayName = 'CommentNode';

export const nodeTypes = {
  actions: ActionsNode,
  randomizer: RandomizerNode,
  startFlow: StartFlowNode,
  comment: CommentNode,
  form: FormNode,
  webhook: WebhookNode,
  start: StartNode,
  message: MessageNode,
  menu: MenuNode,
  question: QuestionNode,
  condition: ConditionNode,
  tag: TagNode,
  wait: WaitNode,
  handoff: HandoffNode,
  ai: AiNode,
};
