import { DelayedError, Job, Queue, Worker } from '@replymate/database';
import type { ConnectionOptions, MemoryRedis as Redis } from '@replymate/database';
import { createRedactedLogger, evaluateBusinessHours } from '@replymate/core';
import { getRawPrismaClient, runWithTenantContext } from '@replymate/database';
import { OutgoingMessageJobPayload, QUEUE_NAMES } from '@replymate/shared';
import { resumeWaitingRun, type FlowTimerJobPayload } from '../flows/flow-runner';

const logger = createRedactedLogger('worker-flow-timers');

/** When a follow-up falls outside business hours, try again after this long. */
const CLOSED_RETRY_MS = 30 * 60 * 1000;

/** Sends the next steps of a flow once its "wait" step is over. */
export function createFlowTimersWorker(params: {
  connection: ConnectionOptions;
  redis: Redis;
  outgoingQueue: Queue<OutgoingMessageJobPayload>;
  flowTimerQueue: Queue<FlowTimerJobPayload>;
}): Worker {
  const rawPrisma = getRawPrismaClient();

  const worker = new Worker(
    QUEUE_NAMES.FLOW_TIMERS,
    async (job: Job, token?: string) => {
      const data = job.data as FlowTimerJobPayload;
      if (!data?.tenantId || !data?.runId || !data?.resumeAt) return { resumed: false };

      return runWithTenantContext({ tenantId: data.tenantId, role: 'SYSTEM_WORKER' }, async () => {
        const [tenant, settings] = await Promise.all([
          rawPrisma.tenant.findUnique({ where: { id: data.tenantId }, select: { status: true, timezone: true } }),
          rawPrisma.tenantAiSettings.findUnique({
            where: { tenantId: data.tenantId },
            select: { businessHoursEnabled: true, businessHoursJson: true, timezone: true, autoReplyEnabled: true },
          }),
        ]);
        if (!tenant || tenant.status === 'SUSPENDED' || tenant.status === 'CANCELLED' || settings?.autoReplyEnabled === false) {
          return { resumed: false };
        }

        // Don't send follow-ups while the business is closed
        const hours = evaluateBusinessHours({
          enabled: settings?.businessHoursEnabled ?? false,
          timezone: settings?.timezone || tenant.timezone,
          businessHoursJson: settings?.businessHoursJson,
        });
        if (!hours.isOpen) {
          await job.moveToDelayed(Date.now() + CLOSED_RETRY_MS, token);
          throw new DelayedError();
        }

        const result = await resumeWaitingRun(
          {
            prisma: rawPrisma,
            outgoingQueue: params.outgoingQueue,
            flowTimerQueue: params.flowTimerQueue,
            notifyInbox: async (conversationId) => {
              await params.redis
                .publish(
                  `inbox:events:${data.tenantId}`,
                  JSON.stringify({ type: 'message', tenantId: data.tenantId, conversationId, timestamp: new Date().toISOString() }),
                )
                .catch(() => {});
            },
          },
          data,
        );

        if (result.handoff && result.target) {
          const { target } = result;
          if (result.handoff.text) {
            const msg = await rawPrisma.message.create({
              data: {
                tenantId: target.tenantId,
                conversationId: target.conversationId,
                direction: 'OUTBOUND',
                senderType: 'AI',
                messageType: 'TEXT',
                content: result.handoff.text,
                status: 'QUEUED',
                aiModelUsed: 'flow',
              },
            });
            await params.outgoingQueue.add('wa-outbound', {
              tenantId: target.tenantId,
              remoteJid: target.remoteJid,
              text: result.handoff.text,
              isOwnerSystemAlert: false,
              correlationId: `flow_handoff_${msg.id}`,
              messageId: msg.id,
              conversationId: target.conversationId,
            });
          }
          await rawPrisma.conversation.update({
            where: { id: target.conversationId },
            data: { mode: 'HUMAN', handedOffAt: new Date(), handoffReason: 'Automation flow passed the chat to the team' },
          });
          await rawPrisma.notification.create({
            data: {
              tenantId: target.tenantId,
              type: 'HUMAN_HANDOFF',
              title: 'Human reply needed',
              body: 'An automation flow passed a chat to your team.',
              metadata: { conversationId: target.conversationId, leadId: target.leadId },
            },
          });

          // Owner alert and Assistant Debugging record, like every other handoff
          const [settings, lead] = await Promise.all([
            rawPrisma.tenantAiSettings.findUnique({ where: { tenantId: target.tenantId }, select: { ownerAlertPhone: true } }).catch(() => null),
            rawPrisma.lead.findUnique({ where: { id: target.leadId }, select: { name: true, phoneNumber: true } }).catch(() => null),
          ]);
          const digits = settings?.ownerAlertPhone?.replace(/\D/g, '') ?? '';
          const reason = 'An automation flow passed the chat to your team after a follow-up step.';
          const log = await rawPrisma.handoffLog
            .create({
              data: {
                tenantId: target.tenantId,
                conversationId: target.conversationId,
                leadId: target.leadId,
                phoneNumber: (lead?.phoneNumber ?? '').slice(0, 32),
                contactName: lead?.name?.slice(0, 255) ?? null,
                kind: 'FLOW_TIMER',
                reason,
                alertStatus: digits.length >= 7 ? 'QUEUED' : 'NO_NUMBER',
              },
            })
            .catch(() => null);
          if (digits.length >= 7) {
            const who = lead?.name ? `${lead.name} (${lead.phoneNumber})` : (lead?.phoneNumber ?? 'A customer');
            await params.outgoingQueue.add('wa-outbound', {
              tenantId: target.tenantId,
              remoteJid: `${digits}@s.whatsapp.net`,
              text: `🔔 ${who} needs your team.\nWhy: ${reason}\nPlease reply in your Ryzels Inbox.`,
              isOwnerSystemAlert: true,
              correlationId: `owner_alert_${target.conversationId}_${Date.now()}`,
              ...(log ? { handoffLogId: log.id } : {}),
            });
          }
        }
        return { resumed: result.resumed };
      });
    },
    { connection: params.connection, concurrency: 5 },
  );

  worker.on('failed', (job, err) => {
    if (err instanceof DelayedError) return;
    logger.error({ jobId: job?.id, errMessage: err.message }, 'Flow timer job failed');
  });

  return worker;
}
