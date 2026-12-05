#!/usr/bin/env node
/**
 * Applies Prisma migrations and runs the idempotent seed (plans + Super Admin)
 * as part of the build, so a fresh database is ready when the app starts.
 *
 * - Skipped when DATABASE_URL is missing or SKIP_DB_DEPLOY=true.
 * - Uses DIRECT_URL for migrations when set. Otherwise, a Supabase transaction
 *   pooler URL (port 6543) is switched to the session pooler (port 5432),
 *   because `prisma migrate` cannot run through a transaction pooler.
 */
const { execSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

if (process.env.SKIP_DB_DEPLOY === 'true') {
  console.info('[db-deploy] SKIP_DB_DEPLOY=true, skipping migrations and seed.');
  process.exit(0);
}

const runtimeUrl = process.env.DATABASE_URL;
if (!runtimeUrl) {
  console.warn('[db-deploy] DATABASE_URL is not set, skipping migrations and seed.');
  process.exit(0);
}

function toMigrationUrl(raw) {
  if (process.env.DIRECT_URL) return process.env.DIRECT_URL;
  try {
    const url = new URL(raw);
    if (url.port === '6543') {
      url.port = '5432';
      url.searchParams.delete('pgbouncer');
    }
    return url.toString();
  } catch {
    return raw;
  }
}

const env = { ...process.env, DATABASE_URL: toMigrationUrl(runtimeUrl) };
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit', env });

console.info('[db-deploy] Applying Prisma migrations...');
run('pnpm --filter @replymate/database db:migrate:deploy');

console.info('[db-deploy] Seeding plans and Super Admin...');
run('pnpm --filter @replymate/database db:seed');

console.info('[db-deploy] Database is up to date.');
