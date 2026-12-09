import 'reflect-metadata';
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { workspaceCanReply } from '@replymate/shared';
import { verifyPaddleSignature } from '../src/modules/billing/paddle.client';
import { MCP_TOOLS } from '../src/modules/mcp/mcp.tools';

const sign = (body: string, secret: string, ts = Math.floor(Date.now() / 1000)) =>
  `ts=${ts};h1=${createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex')}`;

describe('Paddle webhook signature', () => {
  const body = '{"event_id":"evt_1","event_type":"subscription.created"}';
  it('accepts a correct signature', () => {
    expect(verifyPaddleSignature(Buffer.from(body), sign(body, 'pdl_secret'), 'pdl_secret')).toBe(true);
  });
  it('rejects a wrong secret, a changed body, an old timestamp and a missing header', () => {
    expect(verifyPaddleSignature(body, sign(body, 'other'), 'pdl_secret')).toBe(false);
    expect(verifyPaddleSignature(body + ' ', sign(body, 'pdl_secret'), 'pdl_secret')).toBe(false);
    expect(verifyPaddleSignature(body, sign(body, 'pdl_secret', Math.floor(Date.now() / 1000) - 3600), 'pdl_secret')).toBe(false);
    expect(verifyPaddleSignature(body, undefined, 'pdl_secret')).toBe(false);
  });
});

describe('workspaceCanReply', () => {
  const now = new Date('2026-12-09T00:00:00Z');
  it('stops replies after the trial ends', () => {
    expect(workspaceCanReply({ status: 'TRIAL', trialEndsAt: '2026-12-10T00:00:00Z', subscriptionStatus: null }, now)).toBe(true);
    expect(workspaceCanReply({ status: 'TRIAL', trialEndsAt: '2026-12-01T00:00:00Z', subscriptionStatus: null }, now)).toBe(false);
  });
  it('follows the subscription, and keeps hand-managed workspaces working', () => {
    expect(workspaceCanReply({ status: 'TRIAL', trialEndsAt: '2026-12-01T00:00:00Z', subscriptionStatus: 'active' }, now)).toBe(true);
    expect(workspaceCanReply({ status: 'ACTIVE', trialEndsAt: null, subscriptionStatus: 'canceled' }, now)).toBe(false);
    expect(workspaceCanReply({ status: 'ACTIVE', trialEndsAt: null, subscriptionStatus: null }, now)).toBe(true);
    expect(workspaceCanReply({ status: 'SUSPENDED', trialEndsAt: null, subscriptionStatus: 'active' }, now)).toBe(false);
  });
});

describe('MCP tools', () => {
  it('have unique names and object input schemas', () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of MCP_TOOLS) {
      expect(t.name).toMatch(/^[a-z_]{3,64}$/);
      expect(t.inputSchema.type).toBe('object');
    }
  });
  it('need chat access for anything that reads or sends chats', () => {
    for (const t of MCP_TOOLS.filter((x) => x.name.startsWith('inbox_'))) expect(t.scope).toBe('chats');
  });
});
