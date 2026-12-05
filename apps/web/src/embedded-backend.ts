/**
 * Starts the ReplyMate NestJS API and background worker inside the Next.js server
 * process. Hostinger's Node.js hosting runs a single app, so the API listens on
 * 127.0.0.1:API_PORT and Next.js proxies /api/v1/* to it (see next.config.mjs).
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
      await startApi(Number(process.env.REPLYMATE_INTERNAL_API_PORT ?? process.env.API_PORT ?? 4000));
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
