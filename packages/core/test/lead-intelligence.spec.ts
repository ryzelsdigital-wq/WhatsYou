import { describe, expect, it } from 'vitest';
import { buildGoogleOAuthConsentUrl, mergeExtractedLeadData } from '../src';

describe('Lead Intelligence Merge & Google OAuth URL', () => {
  it('merges extracted lead data without overwriting known non-null fields with null', () => {
    const merged = mergeExtractedLeadData(
      {
        name: 'Ayesha',
        city: 'Lahore',
        interest: 'Red Velvet Cake',
        budget: null,
        quantity: null,
        preferredTime: null,
        status: 'INTERESTED',
        score: 'WARM',
        nextFollowUpAt: null,
        summary: 'Asked price of Red Velvet Cake',
      },
      {
        name: null,
        city: null,
        interest: '2 Tier Red Velvet Cake',
        budget: '5000 PKR',
        quantity: '2',
        preferred_time: 'Friday 6 PM',
        status: 'CONVERTED',
        score: 'hot',
        next_follow_up_in_days: 2,
        summary: 'Confirmed order for 2 Red Velvet Cakes in Lahore for Friday.',
      },
      new Date('2026-12-03T12:00:00Z'),
    );

    expect(merged.name).toBe('Ayesha');
    expect(merged.city).toBe('Lahore');
    expect(merged.interest).toBe('2 Tier Red Velvet Cake');
    expect(merged.budget).toBe('5000 PKR');
    expect(merged.quantity).toBe('2');
    expect(merged.preferredTime).toBe('Friday 6 PM');
    expect(merged.status).toBe('CONVERTED');
    expect(merged.score).toBe('HOT');
    expect(merged.nextFollowUpAt?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
  });

  it('builds Google OAuth consent URL with offline refresh token prompt', () => {
    const url = buildGoogleOAuthConsentUrl({
      clientId: 'client-123',
      redirectUri: 'http://localhost:4000/api/v1/sheets/oauth/callback',
      state: 'signed-state',
    });
    expect(url).toContain('access_type=offline');
    expect(url).toContain('prompt=consent');
    expect(url).toContain('spreadsheets');
  });
});
