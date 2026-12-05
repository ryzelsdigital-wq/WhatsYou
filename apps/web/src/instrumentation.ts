/**
 * Next.js startup hook. The backend import sits inside the NEXT_RUNTIME check
 * so it is only compiled for the Node.js server, never for the edge runtime.
 *
 * The backend is started without awaiting: Next.js does not serve requests
 * until register() resolves, so a slow database or Redis must not block the site.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    void import('./embedded-backend')
      .then(({ startEmbeddedBackend }) => startEmbeddedBackend())
      .catch((err: unknown) => {
        console.error('[replymate] Embedded backend failed:', err instanceof Error ? err.message : err);
      });
  }
}
