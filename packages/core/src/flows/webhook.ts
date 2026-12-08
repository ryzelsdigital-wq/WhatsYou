import { assertSafePublicUrl } from '../security/ssrf';
import type { WebhookRequest } from './flow-engine';

const WEBHOOK_TIMEOUT_MS = 10_000;

/**
 * Calls a business's webhook. Only public https addresses are allowed (no internal
 * network), redirects are not followed, and the response body is ignored.
 */
export async function callWebhook(req: WebhookRequest, httpFetch: typeof fetch = fetch): Promise<{ ok: boolean; status: number | null; error?: string }> {
  try {
    const url = await assertSafePublicUrl(req.url);
    if (url.protocol !== 'https:') return { ok: false, status: null, error: 'Only https:// addresses are allowed.' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
    try {
      const res = await httpFetch(url.toString(), {
        method: req.method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'Ryzels-Flows/1.0',
          ...(req.method === 'GET' ? {} : { 'content-type': 'application/json' }),
          ...req.headers,
        },
        ...(req.method === 'GET' ? {} : { body: JSON.stringify(req.payload) }),
      });
      return { ok: res.status >= 200 && res.status < 300, status: res.status };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return { ok: false, status: null, error: err instanceof Error ? err.message : 'Request failed' };
  }
}
