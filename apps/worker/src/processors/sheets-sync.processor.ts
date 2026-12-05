import { Job, Worker } from '@replymate/database';
import type { ConnectionOptions } from '@replymate/database';
import {
  createRedactedLogger,
  decryptAes256Gcm,
  refreshGoogleAccessToken,
  upsertLeadsToGoogleSheet,
} from '@replymate/core';
import { getRawPrismaClient, runWithTenantContext } from '@replymate/database';
import { QUEUE_NAMES, sheetsSyncJobSchema } from '@replymate/shared';
import type { WorkerEnv } from '../config/env.schema';

const logger = createRedactedLogger('worker-sheets-sync');

export function createSheetsSyncWorker(connection: ConnectionOptions, env: WorkerEnv): Worker {
  const rawPrisma = getRawPrismaClient();

  const worker = new Worker(
    QUEUE_NAMES.SHEETS_SYNC,
    async (job: Job) => {
      const payload = sheetsSyncJobSchema.parse(job.data);
      const { tenantId } = payload;

      return runWithTenantContext({ tenantId, role: 'SYSTEM_WORKER' }, async () => {
        const integration = await rawPrisma.googleSheetIntegration.findUnique({
          where: { tenantId },
        });

        if (
          !integration ||
          !integration.isEnabled ||
          !integration.spreadsheetId ||
          !integration.encryptedRefreshToken ||
          !integration.tokenIv ||
          !integration.tokenAuthTag
        ) {
          return { skipped: true };
        }

        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
          throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be configured.');
        }

        await rawPrisma.googleSheetIntegration.update({
          where: { tenantId },
          data: { lastSyncStatus: 'SYNCING', lastSyncError: null },
        });

        try {
          const refreshToken = decryptAes256Gcm(
            {
              ciphertext: integration.encryptedRefreshToken,
              iv: integration.tokenIv,
              authTag: integration.tokenAuthTag,
            },
            env.ENCRYPTION_MASTER_KEY,
          );

          const accessToken = await refreshGoogleAccessToken({
            refreshToken,
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          });

          const leads = await rawPrisma.lead.findMany({
            where: {
              tenantId,
              ...(payload.leadId
                ? { id: payload.leadId }
                : payload.fullSync
                  ? {}
                  : { sheetSyncPending: true }),
            },
            orderBy: { createdAt: 'asc' },
            take: 1000,
          });

          if (leads.length === 0) {
            await rawPrisma.googleSheetIntegration.update({
              where: { tenantId },
              data: { lastSyncStatus: 'SUCCESS', lastSyncAt: new Date(), lastSyncError: null },
            });
            return { synced: 0 };
          }

          const rowMap = await upsertLeadsToGoogleSheet({
            accessToken,
            spreadsheetId: integration.spreadsheetId,
            sheetTabName: integration.sheetTabName || 'Leads',
            leads,
          });

          const now = new Date();
          await rawPrisma.$transaction(async (tx) => {
            for (const [id, rowNumber] of rowMap.entries()) {
              await tx.lead.update({
                where: { id },
                data: {
                  sheetRowNumber: rowNumber,
                  sheetSyncPending: false,
                  lastSheetSyncedAt: now,
                },
              });
            }

            await tx.googleSheetIntegration.update({
              where: { tenantId },
              data: {
                lastSyncStatus: 'SUCCESS',
                lastSyncAt: now,
                lastSyncError: null,
              },
            });
          });

          logger.info({ tenantId, synced: leads.length }, 'Synced leads to Google Sheets');
          return { synced: leads.length };
        } catch (err) {
          const message = err instanceof Error ? err.message.slice(0, 350) : 'Sync failed';
          await rawPrisma.googleSheetIntegration.update({
            where: { tenantId },
            data: { lastSyncStatus: 'FAILED', lastSyncError: message },
          });
          throw err;
        }
      });
    },
    {
      connection,
      concurrency: 3,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, errMessage: err.message }, 'Google Sheets sync failed');
  });

  return worker;
}
