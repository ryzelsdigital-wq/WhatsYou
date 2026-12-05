#!/usr/bin/env node
/**
 * Syncs the Prisma schema to the MySQL database and runs the idempotent seed
 * (plans + Super Admin) as part of the build, so the app starts on a ready database.
 *
 * - Uses `prisma db push` without --accept-data-loss: additive changes apply,
 *   anything that would drop data fails the build instead of deleting it.
 * - Skipped when DATABASE_URL is missing or SKIP_DB_DEPLOY=true.
 */
const { execSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

if (process.env.SKIP_DB_DEPLOY === 'true') {
  console.info('[db-deploy] SKIP_DB_DEPLOY=true, skipping schema sync and seed.');
  process.exit(0);
}

if (!process.env.DATABASE_URL) {
  console.warn('[db-deploy] DATABASE_URL is not set, skipping schema sync and seed.');
  process.exit(0);
}

if (!/^mysql:\/\//.test(process.env.DATABASE_URL)) {
  console.error('[db-deploy] DATABASE_URL must be a mysql:// URL (Hostinger MySQL).');
  process.exit(1);
}

const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit', env: process.env });

console.info('[db-deploy] Syncing schema to MySQL...');
run('pnpm --filter @replymate/database db:push');

console.info('[db-deploy] Seeding plans and Super Admin...');
run('pnpm --filter @replymate/database db:seed');

console.info('[db-deploy] Database is up to date.');
