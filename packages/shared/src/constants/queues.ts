export const QUEUE_NAMES = {
  EMAIL: 'email',
  WHATSAPP_CONTROL: 'whatsapp-control',
  INCOMING_MESSAGES: 'incoming-messages',
  OUTGOING_MESSAGES: 'outgoing-messages',
  KNOWLEDGE_INGESTION: 'knowledge-ingestion',
  RAG_REPLY: 'rag-reply',
  LEAD_EXTRACTION: 'lead-extraction',
  SHEETS_SYNC: 'sheets-sync',
  LEAD_EXPORT: 'lead-export',
  DAILY_SUMMARY: 'daily-summary',
  FLOW_TIMERS: 'flow-timers',
} as const;

export const EMAIL_JOB_NAMES = {
  SEND_INVITE: 'send-invite',
  SEND_LOGIN_OTP: 'send-login-otp',
  SEND_USAGE_LIMIT_ALERT: 'send-usage-limit-alert',
  SEND_WHATSAPP_LOGGED_OUT_ALERT: 'send-whatsapp-logged-out-alert',
} as const;
