/**
 * Starts the ReplyMate NestJS API and background worker inside the Next.js server
 * process. Hostinger's Node.js hosting runs a single app on one socket, so the API
 * does not listen on a port: /api/v1/* requests are handed to it in-process by
 * scripts/http-bridge.cjs.
 *
 * Set EMBEDDED_BACKEND=false to disable this (e.g. when the API and worker run
 * as separate PM2 processes on a VPS).
 */
export async function startEmbeddedBackend(): Promise<void> {
  if (process.env.EMBEDDED_BACKEND === 'false') return;

  // Guard against double start (dev-mode reloads)
  const g = globalThis as typeof globalThis & { __replymateBackendStarted?: boolean };
  if (g.__replymateBackendStarted) return;
  g.__replymateBackendStarted = true;

  process.env.EMBEDDED_BACKEND = 'true';

  const api = (async () => {
    try {
      const { startApi } = await import('@replymate/api');
      await startApi();
      console.info('[replymate] Embedded API started');
    } catch (err) {
      console.error('[replymate] Embedded API failed to start:', err instanceof Error ? err.message : err);
    }
  })();

  // Worker starts independently so a database or WhatsApp delay never holds up the API
  const worker = (async () => {
    if (process.env.EMBEDDED_WORKER === 'false') return;
    try {
      const { startWorker } = await import('@replymate/worker');
      await startWorker();
      console.info('[replymate] Embedded worker started');
    } catch (err) {
      console.error('[replymate] Embedded worker failed to start:', err instanceof Error ? err.message : err);
    }
  })();

  await Promise.all([api, worker]);
  startKeepAlive();
}

/**
 * Hostinger's web server stops a Node.js app after 5 minutes without requests
 * ("lsnode: no request in 300 seconds, exit"), which would also stop WhatsApp replies.
 * Pinging our own public URL every 4 minutes keeps the app, and the bot, awake.
 */
function startKeepAlive(): void {
  const base = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base) || /localhost|127\.0\.0\.1/.test(base)) {
    console.info('[replymate] Keep-alive off: APP_URL is not a public address');
    return;
  }
  const ping = () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    fetch(`${base}/api/v1/health`, { signal: controller.signal, headers: { 'user-agent': 'ryzels-keepalive' } })
      .catch(() => {})
      .finally(() => clearTimeout(timer));
  };
  setInterval(ping, 4 * 60 * 1000);
  console.info('[replymate] Keep-alive on');
}
