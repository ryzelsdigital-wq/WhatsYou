/**
 * Routes /api/v1/* requests to the embedded NestJS API inside the same process,
 * without a second listening port. Shared hosts (Hostinger LiteSpeed) only let the
 * app accept connections on its own socket, so a separate API port is unreachable.
 *
 * Loaded before the Next.js standalone server (postbuild-standalone.cjs prepends it).
 * The API registers its Express handler on globalThis.__replymateApiHandler when ready.
 */
const http = require('node:http');

const API_PREFIX = '/api/v1';
const originalCreateServer = http.createServer;

function wrapListener(listener) {
  return function replymateBridge(req, res) {
    const url = req.url || '';
    if (url === API_PREFIX || url.startsWith(`${API_PREFIX}/`) || url.startsWith(`${API_PREFIX}?`)) {
      const handler = globalThis.__replymateApiHandler;
      if (typeof handler === 'function') return handler(req, res);
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Retry-After', '5');
      res.end(JSON.stringify({ statusCode: 503, message: 'Service is starting, please retry in a few seconds.' }));
      return undefined;
    }
    return listener(req, res);
  };
}

http.createServer = function createServer(...args) {
  const idx = args.findIndex((a) => typeof a === 'function');
  if (idx !== -1) args[idx] = wrapListener(args[idx]);
  return originalCreateServer.apply(this, args);
};
