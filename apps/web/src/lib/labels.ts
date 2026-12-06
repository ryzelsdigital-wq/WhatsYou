/** Human-readable labels for status enums shown in the UI. */
const LABELS: Record<string, string> = {
  NEW: 'New',
  INTERESTED: 'Interested',
  FOLLOW_UP: 'Follow up',
  CONVERTED: 'Converted',
  LOST: 'Lost',
  HOT: 'Hot',
  WARM: 'Warm',
  COLD: 'Cold',
  NO_CHUNKS: 'Not in knowledge',
  LOW_SIMILARITY: 'Weak match',
  LLM_FALLBACK: 'Unsure answer',
  HUMAN_HANDOFF: 'Handed to you',
  WHATSAPP: 'WhatsApp',
  TEST_BOT: 'Test chat',
  OPEN: 'Open',
  RESOLVED: 'Resolved',
  IGNORED: 'Ignored',
  PENDING: 'Waiting',
  PROCESSING: 'Processing',
  COMPLETED: 'Ready',
  FAILED: 'Failed',
};

export function humanize(value: string | null | undefined): string {
  if (!value) return '';
  return LABELS[value] ?? value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');
}
