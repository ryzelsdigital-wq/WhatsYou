/**
 * Next.js startup hook. The backend import sits inside the NEXT_RUNTIME check
 * so it is only compiled for the Node.js server, never for the edge runtime.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startEmbeddedBackend } = await import('./embedded-backend');
    await startEmbeddedBackend();
  }
}
