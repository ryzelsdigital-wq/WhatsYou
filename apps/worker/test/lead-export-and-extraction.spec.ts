import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { generateLeadExportBuffer, buildLeadExportRow } from '../src/processors/lead-export.processor';
import { processLeadExtractionJob } from '../src/processors/lead-extraction.processor';

describe('Phase 5 Lead Export & Extraction Workers', () => {
  it('generates valid CSV and XLSX workbooks for tenant leads', async () => {
    const row = buildLeadExportRow({
      phoneNumber: '923001234567',
      name: 'Zainab',
      city: 'Karachi',
      interest: 'Wedding Cake',
      budget: '15000 PKR',
      quantity: '1',
      preferredTime: 'Saturday',
      status: 'INTERESTED',
      score: 'HOT',
      summary: 'Hot lead for Saturday wedding cake.',
      notes: null,
      nextFollowUpAt: new Date('2026-12-05T00:00:00Z'),
      lastMessageAt: new Date('2026-12-03T12:00:00Z'),
      createdAt: new Date('2026-12-03T12:00:00Z'),
    });

    const csvOut = await generateLeadExportBuffer('CSV', [row]);
    expect(csvOut.buffer.toString('utf8')).toContain('923001234567,Zainab,Karachi');

    const xlsxOut = await generateLeadExportBuffer('XLSX', [row]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxOut.buffer as unknown as ArrayBuffer);
    const sheet = wb.getWorksheet('Leads');
    expect(sheet?.getRow(2).getCell(1).value).toBe('923001234567');
    expect(sheet?.getRow(2).getCell(2).value).toBe('Zainab');
  });

  it('extracts lead fields, logs AI usage, and queues Google Sheets sync when enabled', async () => {
    const updatedLeads: Array<Record<string, unknown>> = [];
    const sheetsJobs: Array<Record<string, unknown>> = [];

    const prismaMock: Record<string, unknown> = {
      tenant: {
        findUnique: vi.fn(async () => ({ id: 't-1', businessName: 'Sweet Shop' })),
      },
      tenantAiSettings: {
        upsert: vi.fn(async () => ({
          provider: 'OPENAI',
          chatModel: 'gpt-4o-mini',
          promptVersion: 'v1',
          useOwnApiKey: false,
          encryptedApiKey: null,
          apiKeyIv: null,
          apiKeyAuthTag: null,
        })),
      },
      lead: {
        findFirst: vi.fn(async () => ({
          id: 'lead-1',
          name: 'Hamza',
          city: null,
          interest: null,
          budget: null,
          quantity: null,
          preferredTime: null,
          status: 'NEW',
          score: 'COLD',
          nextFollowUpAt: null,
          summary: null,
        })),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          updatedLeads.push(data);
          return data;
        }),
      },
      message: {
        findMany: vi.fn(async () => [
          { direction: 'INBOUND', senderType: 'CUSTOMER', content: 'I want 3 boxes in Islamabad' },
        ]),
      },
      googleSheetIntegration: {
        findUnique: vi.fn(async () => ({
          isEnabled: true,
          encryptedRefreshToken: 'enc',
          spreadsheetId: 'sheet-123',
        })),
      },
      leadActivity: { create: vi.fn(async () => ({})) },
      aiUsageLog: { create: vi.fn(async () => ({})) },
      tenantUsage: { upsert: vi.fn(async () => ({})) },
    };
    prismaMock.$transaction = vi.fn(async (cb: (tx: typeof prismaMock) => Promise<unknown>) => cb(prismaMock));

    const leadIntelMock = {
      extractLeadFromConversation: vi.fn(async () => ({
        merged: {
          name: 'Hamza',
          city: 'Islamabad',
          interest: 'Gift Boxes',
          budget: null,
          quantity: '3',
          preferredTime: null,
          status: 'INTERESTED' as const,
          score: 'HOT' as const,
          nextFollowUpAt: null,
          summary: 'Hamza wants 3 Gift Boxes in Islamabad.',
        },
        tokensInput: 180,
        tokensOutput: 55,
        costMicros: 60,
        modelUsed: 'gpt-4o-mini',
      })),
    };

    const res = await processLeadExtractionJob(
      {
        prisma: prismaMock as never,
        leadIntel: leadIntelMock as never,
        sheetsSyncQueue: {
          add: vi.fn(async (_n, d) => {
            sheetsJobs.push(d as unknown as Record<string, unknown>);
            return {} as never;
          }),
        },
        platformKeys: { openaiApiKey: 'test', masterKeyHex: '0'.repeat(64) },
      },
      { tenantId: 't-1', conversationId: 'conv-1', leadId: 'lead-1' },
    );

    expect(res).toEqual({ updated: true, status: 'INTERESTED', score: 'HOT' });
    expect(updatedLeads[0]).toMatchObject({
      name: 'Hamza',
      city: 'Islamabad',
      quantity: '3',
      status: 'INTERESTED',
      score: 'HOT',
      sheetSyncPending: true,
    });
    expect(sheetsJobs).toHaveLength(1);
  });
});
