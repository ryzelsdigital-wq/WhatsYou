import type { FlowTriggerDef } from '@replymate/shared';

const MATCH_TEXT: Record<FlowTriggerDef['match'], string> = {
  exact: 'is',
  contains: 'contains',
  starts: 'starts with',
};

/** Plain description of a trigger, e.g. Message is “menu”, “start”. */
export function triggerText(t: FlowTriggerDef): string {
  if (t.type === 'NEW_CUSTOMER') return 'New customer’s first message';
  if (t.type === 'GENERAL') return 'General message, like “hi” or “salam”';
  const words = t.keywords
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  if (!words.length) return 'Keyword not set';
  const shown = words.slice(0, 4).map((w) => `“${w}”`).join(', ');
  return `Message ${MATCH_TEXT[t.match]} ${shown}${words.length > 4 ? ` +${words.length - 4}` : ''}`;
}
