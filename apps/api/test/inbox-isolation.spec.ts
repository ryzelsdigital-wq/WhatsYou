import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { createTenantScopedClient, runWithTenantContext } from '@replymate/database';
import { InboxService } from '../src/modules/inbox/inbox.service';

describe('InboxService Tenant Isolation', () => {
  const actorA = {
    id: 'agent-A',
    email: 'agent@a.test',
    name: 'Agent A',
    role: 'CLIENT_AGENT' as const,
    tenantId: 'tenant-A',
  };

  it('prevents Tenant A from reading, handing off, or resuming Tenant B conversations', async () => {
    const convB = {
      id: 'conv-B',
      tenantId: 'tenant-B',
      remoteJid: '923001234567@s.whatsapp.net',
      mode: 'AI',
      unreadCount: 2,
      lead: {
        id: 'lead-B',
        name: 'Secret Lead',
        phoneNumber: '923001234567',
        status: 'NEW',
        score: 'COLD',
        interest: null,
        city: null,
        summary: null,
      },
      assignedAgent: null,
    };

    const rawBase = {
      conversation: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          const andList = (where.AND as Array<Record<string, unknown>>) ?? [where];
          const id = andList.find((w) => 'id' in w)?.id;
          const tenantId = andList.find((w) => 'tenantId' in w)?.tenantId;
          return id === convB.id && tenantId === convB.tenantId ? convB : null;
        }),
      },
      $extends: (ext: {
        query: {
          $allModels: {
            $allOperations: (p: {
              model: string;
              operation: string;
              args: unknown;
              query: (a: unknown) => Promise<unknown>;
            }) => Promise<unknown>;
          };
        };
      }) => {
        const handler = ext.query.$allModels.$allOperations;
        return new Proxy(
          {},
          {
            get(_t, prop: string) {
              const model = prop.charAt(0).toUpperCase() + prop.slice(1);
              return new Proxy(
                {},
                {
                  get(_m, op: string) {
                    return (args: unknown) =>
                      handler({
                        model,
                        operation: op,
                        args,
                        query: async () => null,
                      });
                  },
                },
              );
            },
          },
        );
      },
    };

    const scoped = createTenantScopedClient(rawBase as never);
    const service = new InboxService(
      { scoped, raw: rawBase } as never,
      { enqueueOutgoingMessage: vi.fn() } as never,
      {} as never,
      { publish: vi.fn(async () => undefined) } as never,
    );

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_AGENT' }, async () => {
      await expect(service.getConversation('conv-B')).rejects.toThrow(NotFoundException);
      await expect(service.handoffToHuman(actorA, 'conv-B', {})).rejects.toThrow(NotFoundException);
      await expect(service.resumeAi(actorA, 'conv-B')).rejects.toThrow(NotFoundException);
      await expect(service.sendHumanReply(actorA, 'conv-B', { text: 'Hi' })).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
