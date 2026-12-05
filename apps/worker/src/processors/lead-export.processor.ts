import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { Job, Worker } from 'bullmq';
import type { ConnectionOptions } from 'bullmq';
import { createRedactedLogger, ObjectStorageService } from '@replymate/core';
import { getRawPrismaClient, runWithTenantContext } from '@replymate/database';
import { leadExportJobSchema, QUEUE_NAMES } from '@replymate/shared';

const logger = createRedactedLogger('worker-lead-export');

const EXPORT_COLUMNS = [
  'Phone Number',
  'Name',
  'City',
  'Interest',
  'Budget',
  'Quantity',
  'Preferred Time',
  'Status',
  'Score',
  'Summary',
  'Notes',
  'Next Follow-Up',
  'Last Message At',
  'Created At',
] as const;

export function buildLeadExportRow(lead: {
  phoneNumber: string;
  name: string | null;
  city: string | null;
  interest: string | null;
  budget: string | null;
  quantity: string | null;
  preferredTime: string | null;
  status: string;
  score: string;
  summary: string | null;
  notes: string | null;
  nextFollowUpAt: Date | null;
  lastMessageAt: Date | null;
  createdAt: Date;
}): Record<(typeof EXPORT_COLUMNS)[number], string> {
  return {
    'Phone Number': lead.phoneNumber,
    Name: lead.name ?? '',
    City: lead.city ?? '',
    Interest: lead.interest ?? '',
    Budget: lead.budget ?? '',
    Quantity: lead.quantity ?? '',
    'Preferred Time': lead.preferredTime ?? '',
    Status: lead.status,
    Score: lead.score,
    Summary: lead.summary ?? '',
    Notes: lead.notes ?? '',
    'Next Follow-Up': lead.nextFollowUpAt ? lead.nextFollowUpAt.toISOString().slice(0, 10) : '',
    'Last Message At': lead.lastMessageAt ? lead.lastMessageAt.toISOString() : '',
    'Created At': lead.createdAt.toISOString(),
  };
}

export async function generateLeadExportBuffer(
  format: 'CSV' | 'XLSX',
  rows: Array<Record<(typeof EXPORT_COLUMNS)[number], string>>,
): Promise<{ buffer: Buffer; contentType: string; extension: 'csv' | 'xlsx' }> {
  if (format === 'CSV') {
    const csv = Papa.unparse(rows, { columns: [...EXPORT_COLUMNS] });
    return {
      buffer: Buffer.from('\uFEFF' + csv, 'utf8'),
      contentType: 'text/csv; charset=utf-8',
      extension: 'csv',
    };
  }

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Leads');
  sheet.addRow([...EXPORT_COLUMNS]);
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) {
    sheet.addRow(EXPORT_COLUMNS.map((col) => row[col]));
  }
  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extension: 'xlsx',
  };
}

export function createLeadExportWorker(
  connection: ConnectionOptions,
  storage: ObjectStorageService,
): Worker {
  const rawPrisma = getRawPrismaClient();

  const worker = new Worker(
    QUEUE_NAMES.LEAD_EXPORT,
    async (job: Job) => {
      const payload = leadExportJobSchema.parse(job.data);
      const { tenantId, exportJobId } = payload;

      return runWithTenantContext({ tenantId, role: 'SYSTEM_WORKER' }, async () => {
        const exportJob = await rawPrisma.exportJob.findFirst({
          where: { id: exportJobId, tenantId },
        });
        if (!exportJob) {
          return { skipped: true };
        }

        await rawPrisma.exportJob.update({
          where: { id: exportJob.id },
          data: { status: 'PROCESSING', errorMessage: null },
        });

        try {
          const filters = (exportJob.filters ?? {}) as {
            status?: string;
            score?: string;
            search?: string;
          };

          const leads = await rawPrisma.lead.findMany({
            where: {
              tenantId,
              ...(filters.status ? { status: filters.status as never } : {}),
              ...(filters.score ? { score: filters.score as never } : {}),
              ...(filters.search
                ? {
                    OR: [
                      { name: { contains: filters.search, mode: 'insensitive' } },
                      { phoneNumber: { contains: filters.search, mode: 'insensitive' } },
                      { city: { contains: filters.search, mode: 'insensitive' } },
                      { interest: { contains: filters.search, mode: 'insensitive' } },
                    ],
                  }
                : {}),
            },
            orderBy: { createdAt: 'desc' },
            take: 10000,
          });

          const mapped = leads.map(buildLeadExportRow);
          const { buffer, contentType, extension } = await generateLeadExportBuffer(
            exportJob.format,
            mapped,
          );
          const key = `tenants/${tenantId}/exports/${exportJob.id}.${extension}`;

          await storage.uploadBuffer({
            key,
            body: buffer,
            contentType,
          });

          const completedAt = new Date();
          const expiresAt = new Date(completedAt.getTime() + 24 * 60 * 60 * 1000);

          await rawPrisma.exportJob.update({
            where: { id: exportJob.id },
            data: {
              status: 'COMPLETED',
              storageKey: key,
              rowCount: leads.length,
              completedAt,
              expiresAt,
            },
          });

          logger.info(
            { tenantId, exportJobId: exportJob.id, rowCount: leads.length },
            'Completed lead export job',
          );
          return { completed: true, rowCount: leads.length };
        } catch (err) {
          const message = err instanceof Error ? err.message.slice(0, 350) : 'Export failed';
          await rawPrisma.exportJob.update({
            where: { id: exportJob.id },
            data: { status: 'FAILED', errorMessage: message },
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
    logger.error({ jobId: job?.id, errMessage: err.message }, 'Lead export job failed');
  });

  return worker;
}
