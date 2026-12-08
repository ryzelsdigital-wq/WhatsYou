'use client';

import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { FlowNode, FlowNodeType } from '@replymate/shared';
import {
  Bot,
  ClipboardList,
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
};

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

/** Data stored on canvas nodes: the step's own data plus the flow's trigger text for Start. */
export type CanvasNodeData = FlowNode['data'] & { triggerSummary?: string };
export type CanvasNode = Node<CanvasNodeData, FlowNodeType>;

const handleClass =
  '!h-3 !w-3 !border-2 !border-[hsl(var(--glass-bg))] !bg-primary transition-transform hover:!scale-125';

function Shell({
  type,
  selected,
  children,
  hasInput = true,
}: {
  type: FlowNodeType;
  selected?: boolean;
  children?: React.ReactNode;
  hasInput?: boolean;
}) {
  const meta = NODE_META[type];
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
function ExitRow({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <div className="relative -mx-3.5 flex items-center gap-2 border-t border-[hsl(var(--hairline))] px-3.5 py-2 text-foreground/90">
      {children}
      <Handle id={id} type="source" position={Position.Right} className={cn(handleClass, '!-right-1.5')} />
    </div>
  );
}

function SingleExit() {
  return <Handle type="source" position={Position.Right} className={handleClass} />;
}

export const StartNode = memo(({ data, selected }: NodeProps<CanvasNode>) => (
  <Shell type="start" selected={selected} hasInput={false}>
    <p className="text-foreground/85">{data.triggerSummary || 'Choose when this flow starts'}</p>
    <SingleExit />
  </Shell>
));
StartNode.displayName = 'StartNode';

export const MessageNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'message' }>['data'];
  return (
    <Shell type="message" selected={selected}>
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

export const MenuNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'menu' }>['data'];
  return (
    <Shell type="menu" selected={selected}>
      <Preview text={d.text} empty="Write the menu message" />
      <div className="mt-2.5">
        {d.options.map((o, i) => (
          <ExitRow key={o.id} id={o.id}>
            <span className="text-[0.8125rem]">{KEYCAPS[i]}</span>
            <span className="truncate">{o.label}</span>
          </ExitRow>
        ))}
      </div>
    </Shell>
  );
});
MenuNode.displayName = 'MenuNode';

export const QuestionNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'question' }>['data'];
  const target = d.saveTo === 'variable' ? d.variable || 'a custom field' : FIELD_LABELS[d.saveTo];
  return (
    <Shell type="question" selected={selected}>
      <Preview text={d.text} empty="Write the question" />
      <p className="mt-2 text-[0.75rem]">Saves answer to {target}</p>
      <SingleExit />
    </Shell>
  );
});
QuestionNode.displayName = 'QuestionNode';

export const ConditionNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'condition' }>['data'];
  const field = d.field === 'variable' ? d.variable || 'custom field' : FIELD_LABELS[d.field];
  const needsValue = d.operator === 'contains' || d.operator === 'equals';
  return (
    <Shell type="condition" selected={selected}>
      <p className="text-foreground/85">
        If {field} {OPERATOR_LABELS[d.operator]}
        {needsValue && <> “{d.value || '…'}”</>}
      </p>
      <div className="mt-2.5">
        <ExitRow id="yes">
          <span className="h-2 w-2 rounded-full bg-success" /> Yes
        </ExitRow>
        <ExitRow id="no">
          <span className="h-2 w-2 rounded-full bg-destructive" /> No
        </ExitRow>
      </div>
    </Shell>
  );
});
ConditionNode.displayName = 'ConditionNode';

export const TagNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'tag' }>['data'];
  return (
    <Shell type="tag" selected={selected}>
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

export const WaitNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'wait' }>['data'];
  const unit = d.amount === 1 ? d.unit.replace(/s$/, '') : d.unit;
  return (
    <Shell type="wait" selected={selected}>
      <p className="text-foreground/85">
        Wait {d.amount} {unit}
      </p>
      {d.cancelOnReply && <p className="mt-1 text-[0.75rem]">Stops if the customer replies</p>}
      <SingleExit />
    </Shell>
  );
});
WaitNode.displayName = 'WaitNode';

export const HandoffNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'handoff' }>['data'];
  return (
    <Shell type="handoff" selected={selected}>
      <Preview text={d.text} empty="Your team takes the chat" />
    </Shell>
  );
});
HandoffNode.displayName = 'HandoffNode';

export const AiNode = memo(({ selected }: NodeProps<CanvasNode>) => (
  <Shell type="ai" selected={selected}>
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

export const FormNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'form' }>['data'];
  return (
    <Shell type="form" selected={selected}>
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

export const WebhookNode = memo(({ data, selected }: NodeProps<CanvasNode>) => {
  const d = data as Extract<FlowNode, { type: 'webhook' }>['data'];
  const host = hostOf(d.url);
  return (
    <Shell type="webhook" selected={selected}>
      <p className="flex items-center gap-1.5 text-foreground/85">
        <span className="rounded-md bg-fill/15 px-1.5 py-0.5 text-[0.6875rem] font-semibold">{d.method}</span>
        <span className="truncate">{host || 'Add the address'}</span>
      </p>
      <div className="mt-2.5">
        <ExitRow id="success">
          <span className="h-2 w-2 rounded-full bg-success" /> Sent
        </ExitRow>
        <ExitRow id="failed">
          <span className="h-2 w-2 rounded-full bg-destructive" /> Failed
        </ExitRow>
      </div>
    </Shell>
  );
});
WebhookNode.displayName = 'WebhookNode';

export const nodeTypes = {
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
