import { createHmac, timingSafeEqual } from 'node:crypto';

export class PaddleError extends Error {}

/** Minimal Paddle Billing API client (only what billing needs). */
export class PaddleClient {
  constructor(
    private readonly apiKey: string,
    private readonly environment: 'sandbox' | 'production',
  ) {}

  private get base(): string {
    return this.environment === 'production' ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com';
  }

  async request<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: T; error?: { detail?: string; code?: string } };
    if (!res.ok) throw new PaddleError(json.error?.detail || `Paddle request failed (${res.status}).`);
    return json.data as T;
  }

  createPortalSession(customerId: string, subscriptionIds: string[]) {
    return this.request<{ urls: { general: { overview: string }; subscriptions: Array<{ id: string; cancel_subscription: string; update_subscription_payment_method: string }> } }>(
      'POST',
      `/customers/${encodeURIComponent(customerId)}/portal-sessions`,
      { subscription_ids: subscriptionIds },
    );
  }

  changeSubscriptionPrice(subscriptionId: string, priceId: string) {
    return this.request('PATCH', `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      items: [{ price_id: priceId, quantity: 1 }],
      proration_billing_mode: 'prorated_immediately',
    });
  }

  getInvoiceUrl(transactionId: string) {
    return this.request<{ url: string }>('GET', `/transactions/${encodeURIComponent(transactionId)}/invoice`);
  }
}

/**
 * Checks a Paddle-Signature header ("ts=...;h1=...") against the raw body.
 * The signed text is `${ts}:${rawBody}`, HMAC-SHA256 with the destination's secret key.
 */
export function verifyPaddleSignature(rawBody: Buffer | string, header: string | undefined, secret: string, toleranceSeconds = 300): boolean {
  if (!header) return false;
  const parts = header.split(';').map((p) => p.split('='));
  const ts = parts.find(([k]) => k === 'ts')?.[1];
  const signatures = parts.filter(([k]) => k === 'h1').map(([, v]) => v ?? '');
  if (!ts || signatures.length === 0) return false;
  const age = Math.abs(Date.now() / 1000 - Number(ts));
  if (!Number.isFinite(age) || age > toleranceSeconds) return false;
  const expected = createHmac('sha256', secret).update(`${ts}:${rawBody.toString()}`).digest('hex');
  return signatures.some((sig) => sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected)));
}
