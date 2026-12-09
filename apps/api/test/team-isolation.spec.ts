import { ForbiddenException, BadRequestException } from '@nestjs/common';
import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { createTenantScopedClient, runWithTenantContext } from '@replymate/database';
import { ROLES_KEY } from '../src/common/decorators/roles.decorator';
import { TeamController } from '../src/modules/team/team.controller';
import { TeamService } from '../src/modules/team/team.service';

describe('Phase 6 TeamService Quota & Protection', () => {
  const ownerA = {
    id: 'owner-A',
    email: 'owner@a.test',
    name: 'Owner A',
    role: 'CLIENT_OWNER' as const,
    tenantId: 'tenant-A',
  };

  it('enforces Plan.maxTeamMembers limit when inviting new agents', async () => {
    const rawBase = {
      tenant: {
        findUniqueOrThrow: vi.fn(async () => ({
          id: 'tenant-A',
          businessName: 'Bakery A',
          plan: { maxTeamMembers: 2 },
        })),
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
                      handler({ model, operation: op, args, query: async () => 2 });
                  },
                },
              );
            },
          },
        );
      },
    };

    const scoped = createTenantScopedClient(rawBase as never);
    const teamService = new TeamService({ scoped, raw: rawBase } as never, {} as never);

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await expect(
        teamService.inviteMember(ownerA, { name: 'Agent 3', email: 'agent3@a.test' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  it('prevents removing or suspending the workspace owner', async () => {
    const rawBase = {
      user: {
        findFirst: vi.fn(async () => ({
          id: 'owner-A',
          role: 'CLIENT_OWNER',
          tenantId: 'tenant-A',
        })),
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
                      handler({ model, operation: op, args, query: async () => null });
                  },
                },
              );
            },
          },
        );
      },
    };

    const scoped = createTenantScopedClient(rawBase as never);
    const teamService = new TeamService({ scoped, raw: rawBase } as never, {} as never);

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      await expect(teamService.removeMember(ownerA, 'owner-A')).rejects.toThrow(BadRequestException);
      await expect(
        teamService.updateMemberStatus(ownerA, 'owner-A', { status: 'SUSPENDED' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  it('lets workspace owners (not agents) manage their own team', () => {
    const proto = TeamController.prototype;
    for (const method of ['listMembers', 'inviteMember', 'resendInvite', 'updateStatus', 'removeMember']) {
      const roles = Reflect.getMetadata(ROLES_KEY, proto[method as keyof typeof proto]);
      expect(roles).toEqual(['SUPER_ADMIN', 'CLIENT_OWNER']);
      expect(roles).not.toContain('CLIENT_AGENT');
    }
  });
});
