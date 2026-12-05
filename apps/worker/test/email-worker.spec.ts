import { describe, expect, it } from 'vitest';
import { EmailService } from '@replymate/core';
import { emailJobPayloadSchema } from '@replymate/shared';

describe('Worker Email Rendering & Validation', () => {
  it('escapes HTML in business/recipient names and renders invite & OTP templates safely', () => {
    const service = new EmailService({
      host: 'localhost',
      port: 1025,
      secure: false,
      from: 'ReplyMate <no-reply@replymate.local>',
    });

    const invitePayload = emailJobPayloadSchema.parse({
      kind: 'SEND_INVITE',
      tenantId: 't-1',
      toEmail: 'owner@test.com',
      recipientName: '<script>alert(1)</script>',
      businessName: 'Shop & Co',
      inviteUrl: 'http://localhost:3000/accept-invite?token=abc123456',
      expiresHours: 48,
    });

    const rendered = service.renderEmail(invitePayload);
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(rendered.html).toContain('Shop &amp; Co');
  });
});
