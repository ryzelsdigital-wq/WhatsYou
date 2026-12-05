import { describe, expect, it } from 'vitest';
import {
  acceptInviteSchema,
  createTenantSchema,
  emailJobPayloadSchema,
  loginSchema,
  verifyOtpSchema,
} from '../src';

describe('Shared Zod Schemas', () => {
  it('validates login and 6-digit OTP payloads', () => {
    expect(loginSchema.parse({ email: '  Owner@Test.com ', password: 'secret' }).email).toBe(
      'owner@test.com',
    );
    expect(() => verifyOtpSchema.parse({ challengeToken: 'x'.repeat(20), code: '12ab56' })).toThrow();
    expect(verifyOtpSchema.parse({ challengeToken: 'x'.repeat(20), code: '123456' }).code).toBe(
      '123456',
    );
  });

  it('enforces strong password policy on invite acceptance', () => {
    expect(() =>
      acceptInviteSchema.parse({ token: 't'.repeat(24), password: 'weak' }),
    ).toThrow();
    expect(() =>
      acceptInviteSchema.parse({ token: 't'.repeat(24), password: 'alllowercase123' }),
    ).toThrow();
    expect(
      acceptInviteSchema.parse({ token: 't'.repeat(24), password: 'StrongPassword1' }),
    ).toBeTruthy();
  });

  it('validates tenant creation and email queue discriminated payloads', () => {
    const tenant = createTenantSchema.parse({
      name: 'Acme Store',
      businessName: 'Acme Store Pvt',
      planId: 'plan_starter',
      ownerName: 'Zain',
      ownerEmail: 'zain@acme.pk',
    });
    expect(tenant.status).toBe('ACTIVE');

    const job = emailJobPayloadSchema.parse({
      kind: 'SEND_USAGE_LIMIT_ALERT',
      tenantId: 't-1',
      toEmail: 'zain@acme.pk',
      ownerName: 'Zain',
      businessName: 'Acme Store Pvt',
      periodKey: '2026-12',
      usedReplies: 1000,
      monthlyLimit: 1000,
      dashboardUrl: 'http://localhost:3000/dashboard',
    });
    expect(job.kind).toBe('SEND_USAGE_LIMIT_ALERT');
  });
});
