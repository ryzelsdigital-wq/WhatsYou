import { describe, expect, it } from 'vitest';
import { Writable } from 'node:stream';
import {
  buildOtpAuthUri,
  createRedactedLogger,
  decryptAes256Gcm,
  encryptAes256Gcm,
  generateNumericOtp,
  generateRandomToken,
  generateTotpCode,
  generateTotpSecret,
  safeEqualHex,
  sha256Hex,
  verifyTotpCode,
} from '../src';

const TEST_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Core crypto & redaction', () => {
  it('encrypts and decrypts payloads using AES-256-GCM and rejects tampering', () => {
    const encrypted = encryptAes256Gcm('sk-live-secret-key-1234', TEST_MASTER_KEY);
    expect(encrypted.ciphertext).not.toContain('sk-live-secret-key-1234');

    const decrypted = decryptAes256Gcm(encrypted, TEST_MASTER_KEY);
    expect(decrypted).toBe('sk-live-secret-key-1234');

    const tampered = { ...encrypted, authTag: Buffer.from('tampered-tag-1234').toString('base64') };
    expect(() => decryptAes256Gcm(tampered, TEST_MASTER_KEY)).toThrow();
  });

  it('generates 6-digit OTPs, random tokens, and performs timing-safe hash comparisons', () => {
    const otp = generateNumericOtp(6);
    expect(otp).toMatch(/^\d{6}$/);

    const token = generateRandomToken();
    expect(token.length).toBeGreaterThanOrEqual(32);

    const hashA = sha256Hex(otp);
    const hashB = sha256Hex(otp);
    expect(safeEqualHex(hashA, hashB)).toBe(true);
    expect(safeEqualHex(hashA, sha256Hex('000000'))).toBe(false);
  });

  it('redacts secrets, OTPs, API keys, and message bodies from logs', () => {
    const lines: string[] = [];
    const destination = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString('utf8'));
        cb();
      },
    });

    const logger = createRedactedLogger('test-service', { level: 'info' }, destination);
    logger.info(
      {
        tenantId: 'tenant-1',
        apiKey: 'sk-super-secret',
        otpCode: '482910',
        password: 'MySecretPassword1!',
        content: 'Private customer WhatsApp message text',
      },
      'Audit event',
    );

    const output = lines.join('');
    expect(output).toContain('"tenantId":"tenant-1"');
    expect(output).not.toContain('sk-super-secret');
    expect(output).not.toContain('482910');
    expect(output).not.toContain('MySecretPassword1!');
    expect(output).not.toContain('Private customer WhatsApp message text');
    expect(output).toContain('[REDACTED]');
  });

  it('generates RFC 6238 TOTP secrets, otpauth links, and verifies time-window codes', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);

    const uri = buildOtpAuthUri({ secret, email: 'user@company.com', issuer: 'ReplyMate' });
    expect(uri).toContain('otpauth://totp/ReplyMate:user%40company.com?');
    expect(uri).toContain(`secret=${secret}`);

    const now = 1_700_000_000_000;
    const code = generateTotpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code, 1, now)).toBe(true);
    expect(verifyTotpCode(secret, code, 1, now + 30_000)).toBe(true);
    expect(verifyTotpCode(secret, '000000', 0, now) && code !== '000000').toBe(false);
  });
});
