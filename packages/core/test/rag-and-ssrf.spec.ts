import { describe, expect, it } from 'vitest';
import {
  assertSafePublicUrl,
  estimateTokenCostMicros,
  evaluateBusinessHours,
  isConversationalGreetingOrSmallTalk,
  isPrivateOrReservedIp,
  renderPromptTemplate,
  SsrfBlockedError,
} from '../src';

describe('SSRF Guard & Prompt Template Loader', () => {
  it('blocks private, loopback, link-local IPs and non-HTTP protocols', async () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('10.10.1.5')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.0.10')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);

    await expect(assertSafePublicUrl('http://127.0.0.1:4000')).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafePublicUrl('http://[::1]:4000')).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafePublicUrl('http://localhost:3000')).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafePublicUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow(
      SsrfBlockedError,
    );
    await expect(assertSafePublicUrl('file:///etc/passwd')).rejects.toThrow(SsrfBlockedError);
  });

  it('loads and renders versioned Markdown prompt templates', () => {
    const rendered = renderPromptTemplate('system-reply', {
      agent_name: 'Sara',
      business_name: 'Crescent Dental',
      business_description: 'Dental clinic in Lahore',
      primary_goal: 'booking an appointment',
      bot_disclosure_line: 'I am an AI assistant.',
      tone: 'friendly',
      emoji_policy: 'sparingly',
      discount_rules: 'no discounts',
      business_hours: '9am-6pm',
      contact_info: 'Gulberg III',
      custom_instructions: 'None',
      retrieved_chunks: 'Scaling costs Rs 3,500.',
    });

    expect(rendered).toContain('Crescent Dental');
    expect(rendered).toContain('Scaling costs Rs 3,500.');
    expect(rendered).not.toContain('{{business_name}}');
    expect(rendered).toContain('give one clear next step towards booking an appointment');
  });

  it('evaluates business hours in tenant timezone and estimates token cost', () => {
    const schedule = {
      mon: { enabled: true, open: '09:00', close: '18:00' },
      sun: { enabled: false, open: '09:00', close: '18:00' },
    };

    // Monday 2026-12-07 10:00 UTC => 15:00 PKT (open in Asia/Karachi)
    const openEval = evaluateBusinessHours({
      enabled: true,
      timezone: 'Asia/Karachi',
      businessHoursJson: schedule,
      now: new Date('2026-12-07T10:00:00Z'),
    });
    expect(openEval.isOpen).toBe(true);

    // Monday 2026-12-07 15:00 UTC => 20:00 PKT (after close in Asia/Karachi)
    const closedEval = evaluateBusinessHours({
      enabled: true,
      timezone: 'Asia/Karachi',
      businessHoursJson: schedule,
      now: new Date('2026-12-07T15:00:00Z'),
    });
    expect(closedEval.isOpen).toBe(false);
    expect(closedEval.windowKey).toBe('closed:2026-12-07:after-close');

    // Sunday disabled => closed all day
    const sundayEval = evaluateBusinessHours({
      enabled: true,
      timezone: 'UTC',
      businessHoursJson: schedule,
      now: new Date('2026-12-06T12:00:00Z'),
    });
    expect(sundayEval.isOpen).toBe(false);

    expect(
      estimateTokenCostMicros({ model: 'gpt-4o-mini', tokensInput: 1000, tokensOutput: 500 }),
    ).toBe(450);

    expect(isConversationalGreetingOrSmallTalk('Hey')).toBe(true);
    expect(isConversationalGreetingOrSmallTalk('How are you')).toBe(true);
    expect(isConversationalGreetingOrSmallTalk('Assalam o Alaikum')).toBe(true);
    expect(isConversationalGreetingOrSmallTalk('What is the price of root canal?')).toBe(false);
  });
});
