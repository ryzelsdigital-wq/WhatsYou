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
}
