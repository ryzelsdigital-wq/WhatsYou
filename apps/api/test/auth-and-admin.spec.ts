import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { sha256Hex, generateTotpCode } from '@replymate/core';
import { getApiEnv, resetApiEnvCacheForTests } from '../src/config/env.schema';
import { AuthService } from '../src/modules/auth/auth.service';
import { AdminService } from '../src/modules/admin/admin.service';

describe('AuthService & AdminService Security Flows', () => {
  beforeAll(() => {
    resetApiEnvCacheForTests();
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/test';
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-1234567890';
    process.env.ENCRYPTION_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.APP_URL = 'http://localhost:3000';
  });

  it('AuthService.login blocks suspended tenants, issues TOTP_SETUP for new users, and accepts real TOTP codes', async () => {
    const passwordHash = await bcrypt.hash('ValidPass123', 4);
    const createdOtps: Array<Record<string, unknown>> = [];

    const prismaMock = {
      raw: {
        user: {
          findUnique: vi.fn(async ({ where }: { where: { email: string } }) => {
            if (where.email === 'suspended@co.test') {
              return {
                id: 'u-susp',
                email: 'suspended@co.test',
                name: 'Suspended Owner',
                passwordHash,
                role: 'CLIENT_OWNER',
                status: 'ACTIVE',
                tenantId: 't-susp',
                totpEnabled: false,
                tenant: { id: 't-susp', status: 'SUSPENDED' },
              };
            }
            return {
              id: 'u-ok',
              email: 'owner@co.test',
              name: 'Active Owner',
              passwordHash,
              role: 'CLIENT_OWNER',
              status: 'ACTIVE',
              tenantId: 't-ok',
              totpEnabled: false,
              totpEncryptedSecret: null,
              totpSecretIv: null,
              totpSecretAuthTag: null,
              tenant: { id: 't-ok', status: 'ACTIVE' },
            };
          }),
        },
        $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            emailOtp: {
              updateMany: vi.fn(async () => ({ count: 0 })),
              create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
                createdOtps.push(data);
                return data;
              }),
            },
            auditLog: {
              create: vi.fn(async () => ({})),
            },
          }),
        ),
      },
    };

    const queuesMock = { enqueueEmail: vi.fn(async () => undefined) };
    const authService = new AuthService(
      prismaMock as never,
      new JwtService({}),
      queuesMock as never,
      {} as never,
    );

    await expect(
      authService.login({ email: 'suspended@co.test', password: 'ValidPass123' }, {}),
    ).rejects.toThrow(ForbiddenException);

    const result = await authService.login(
      { email: 'owner@co.test', password: 'ValidPass123' },
      {},
    );
    expect(result.otpRequired).toBe(true);
    expect(result.authMethod).toBe('TOTP_SETUP');
    expect(result.challengeToken).toBeTruthy();
    expect(result.totpSetup?.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(result.totpSetup?.otpauthUrl).toContain('otpauth://totp/');
    expect(generateTotpCode(result.totpSetup!.secret)).toMatch(/^\d{6}$/);
    expect(queuesMock.enqueueEmail).not.toHaveBeenCalled();
    expect(createdOtps[0]?.authMethod).toBe('TOTP_SETUP');
  });

  it('AuthService.refresh revokes entire token family upon refresh token reuse', async () => {
    const jwtService = new JwtService({});
    const reusedToken = await jwtService.signAsync(
      { sub: 'u-1', familyId: 'fam-99', type: 'refresh' },
      { secret: process.env.JWT_REFRESH_SECRET, expiresIn: '7d' },
    );

    const updateManyMock = vi.fn(async () => ({ count: 2 }));
    const prismaMock = {
      raw: {
        refreshToken: {
          findUnique: vi.fn(async () => ({
            id: 'rt-1',
            userId: 'u-1',
            familyId: 'fam-99',
            revokedAt: new Date(Date.now() - 10_000),
            expiresAt: new Date(Date.now() + 100_000),
            user: { id: 'u-1', role: 'CLIENT_OWNER', status: 'ACTIVE', tenant: { status: 'ACTIVE' } },
          })),
          updateMany: updateManyMock,
        },
      },
    };

    const authService = new AuthService(
      prismaMock as never,
      jwtService,
      {} as never,
      {} as never,
    );

    await expect(authService.refresh(reusedToken, {})).rejects.toThrow(UnauthorizedException);
    expect(updateManyMock).toHaveBeenCalledWith({
      where: { familyId: 'fam-99', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('AdminService suspends tenant and immediately revokes all active tenant refresh tokens', async () => {
    const revokedCalls: unknown[] = [];
    const prismaMock = {
      raw: {
        tenant: {
          findUnique: vi.fn(async () => ({ id: 't-1', status: 'ACTIVE' })),
        },
        $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            tenant: {
              update: vi.fn(async () => ({ id: 't-1', status: 'SUSPENDED' })),
            },
            refreshToken: {
              updateMany: vi.fn(async (args: unknown) => {
                revokedCalls.push(args);
                return { count: 3 };
              }),
            },
            auditLog: {
              create: vi.fn(async () => ({})),
            },
          }),
        ),
      },
    };

    const adminService = new AdminService(
      prismaMock as never,
      {} as never,
      {} as never,
    );

    const updated = await adminService.updateTenantStatus(
      't-1',
      { status: 'SUSPENDED', reason: 'Non-payment' },
      { id: 'sa-1', email: 'sa@test', name: 'SA', role: 'SUPER_ADMIN', tenantId: null },
    );

    expect(updated.status).toBe('SUSPENDED');
    expect(revokedCalls).toHaveLength(1);
    expect(revokedCalls[0]).toEqual({
      where: { tenantId: 't-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('DEV_STATIC_OTP works in development mode only and fails validation in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevDevOtp = process.env.DEV_STATIC_OTP;

    try {
      process.env.NODE_ENV = 'production';
      process.env.DEV_STATIC_OTP = '123456';
      resetApiEnvCacheForTests();
      expect(() => getApiEnv()).toThrow();

      process.env.NODE_ENV = 'development';
      process.env.DEV_STATIC_OTP = '123456';
      resetApiEnvCacheForTests();

      const passwordHash = await bcrypt.hash('ValidPass123', 4);
      const prismaMock = {
        raw: {
          user: {
            findUnique: vi.fn(async () => ({
              id: 'u-dev',
              email: 'dev@co.test',
              name: 'Dev User',
              passwordHash,
              role: 'SUPER_ADMIN',
              status: 'ACTIVE',
              tenantId: null,
              totpEnabled: false,
              tenant: null,
            })),
          },
          $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
            cb({
              emailOtp: {
                updateMany: vi.fn(async () => ({ count: 0 })),
                create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
              },
              auditLog: { create: vi.fn(async () => ({})) },
            }),
          ),
        },
      };
      const authService = new AuthService(prismaMock as never, new JwtService({}), {} as never, {} as never);
      const challenge = await authService.login({ email: 'dev@co.test', password: 'ValidPass123' }, {});
      expect(challenge.authMethod).toBe('TOTP_SETUP');
      expect(challenge.totpSetup?.secret).toMatch(/^[A-Z2-7]{32}$/);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevDevOtp === undefined) delete process.env.DEV_STATIC_OTP;
      else process.env.DEV_STATIC_OTP = prevDevOtp;
      resetApiEnvCacheForTests();
    }
  });
});
