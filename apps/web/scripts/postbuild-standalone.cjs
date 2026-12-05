#!/usr/bin/env node
/**
 * With outputFileTracingRoot set to the monorepo root, Next.js writes the
 * standalone server to .next/standalone/apps/web/server.js. This script:
 *  - copies static assets next to that server (Next does not do it itself)
 *  - installs the /api/v1 in-process HTTP bridge into the server entry
 *  - adds .next/standalone/server.js, a shim so hosts that start the
 *    standalone root (like Hostinger) still find the entry point.
 */
const fs = require('node:fs');
const path = require('node:path');

const webDir = path.resolve(__dirname, '..');
const standaloneDir = path.join(webDir, '.next', 'standalone');
const appDir = path.join(standaloneDir, 'apps', 'web');

if (!fs.existsSync(path.join(appDir, 'server.js'))) {
  console.warn('[postbuild] No monorepo standalone server found, nothing to do.');
  process.exit(0);
}

const copy = (from, to) => {
  if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true });
};

copy(path.join(webDir, '.next', 'static'), path.join(appDir, '.next', 'static'));
copy(path.join(webDir, 'public'), path.join(appDir, 'public'));

// Route /api/v1/* to the embedded API in-process (see http-bridge.cjs)
fs.copyFileSync(path.join(__dirname, 'http-bridge.cjs'), path.join(appDir, 'replymate-http-bridge.cjs'));
const serverFile = path.join(appDir, 'server.js');
const serverSource = fs.readFileSync(serverFile, 'utf8');
if (!serverSource.includes('replymate-http-bridge')) {
  fs.writeFileSync(serverFile, "require('./replymate-http-bridge.cjs');\n" + serverSource);
}

fs.writeFileSync(
  path.join(standaloneDir, 'server.js'),
  "// Entry shim: the real standalone server lives in apps/web (monorepo layout)\nrequire('./apps/web/server.js');\n",
);

console.info('[postbuild] Standalone output ready (apps/web/server.js + root shim).');
