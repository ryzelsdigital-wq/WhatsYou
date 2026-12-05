# ReplyMate

Multi-tenant AI-powered WhatsApp customer-service and sales agent for SMBs.

## Monorepo Layout

- `apps/web` — Next.js 14 App Router, TypeScript, Tailwind CSS, shadcn/ui components (`/login`, `/admin/*`, `/dashboard/*`)
- `apps/api` — NestJS REST API with httpOnly JWT/refresh cookies, Email OTP, Redis auth rate-limiting, RBAC, SSE events, and tenant context middleware
- `apps/worker` — BullMQ background workers (Baileys WhatsApp sockets + anti-ban outbound guard, KB document ingestion/crawling, RAG query rewrite + replies, Whisper/Gemini audio transcription, AI lead extraction, CSV/XLSX exports, Google Sheets sync, daily owner summaries, and SMTP email dispatch)
- `packages/database` — Complete Prisma schema (PostgreSQL + `pgvector` + FTS `tsvector`), migrations, seed script, and fail-closed Prisma `$extends` multi-tenancy guard
- `packages/shared` — Shared Zod schemas, constants, queue definitions, and DTO types
- `packages/core` — Redacted Pino logger, AES-256-GCM / SHA-256 cryptography, SMTP email templates, and versioned prompt templates

## Prerequisites (Hostinger VPS / Local Native Setup — No Docker)

- Node.js >= 20
- `pnpm` (or `corepack pnpm`)
- PostgreSQL 16 with `pgvector` extension (`postgresql-16-pgvector` on Ubuntu/Debian)
- Redis (`redis-server`)
- SMTP credentials (e.g. Hostinger email SMTP, Postmark, or Resend)

## Hostinger VPS / Native Ubuntu Setup

1. **Install PostgreSQL 16 + `pgvector` and Redis:**
   ```bash
   sudo apt update
   sudo apt install -y postgresql postgresql-contrib postgresql-16-pgvector redis-server
   sudo systemctl enable --now postgresql redis-server
   ```
   Create the database and user:
   ```bash
   sudo -u postgres psql -c "CREATE USER replymate WITH PASSWORD 'change_me_strong';"
   sudo -u postgres psql -c "CREATE DATABASE replymate OWNER replymate;"
   sudo -u postgres psql -d replymate -c "CREATE EXTENSION IF NOT EXISTS vector;"
   ```

2. **Install dependencies:**
   ```bash
   pnpm install
   ```

3. **Configure environment:**
   ```bash
   cp .env.example .env
   ```
   Fill in `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_MASTER_KEY`, SMTP settings, and `APP_URL`/`CORS_ORIGIN` (and set `COOKIE_SECURE=true` behind HTTPS in production).

4. **Generate Prisma client, apply migrations, and seed plans + Super Admin:**
   ```bash
   pnpm db:generate
   pnpm db:migrate:deploy
   pnpm db:seed
   ```
   Default seeded Super Admin credentials come from `SEED_SUPER_ADMIN_EMAIL` and `SEED_SUPER_ADMIN_PASSWORD` in `.env`.

5. **Run in development:**
   ```bash
   pnpm dev:api
   pnpm dev:worker
   pnpm dev:web
   ```
   - Web UI: `http://localhost:3000`
   - API health: `http://localhost:4000/api/v1/health`

6. **Build & run in production on Hostinger VPS (with PM2 — No Docker):**
   ```bash
   pnpm build
   pm2 start ecosystem.config.cjs
   pm2 save
   ```
   Use the provided [docs/nginx-hostinger.conf](docs/nginx-hostinger.conf) Nginx config (SSE buffering disabled for `/api/v1/whatsapp/events` & `/api/v1/inbox/events`, 55MB body limit) with Certbot Let's Encrypt SSL, and never set `DEV_STATIC_OTP` in production `.env`.

## Hostinger Node.js Web Hosting (single app, GitHub auto-deploy)

On Hostinger's managed Node.js hosting only one app runs, so the web app also starts the API and worker:

- `apps/web/src/instrumentation.ts` starts the NestJS API on `127.0.0.1:API_PORT` and the BullMQ worker inside the Next.js server process.
- `next.config.mjs` proxies `/api/v1/*` to that internal API, so set `NEXT_PUBLIC_API_URL=https://<your-domain>/api/v1`.
- `pnpm build` runs `scripts/db-deploy.cjs` (Prisma `migrate deploy` + idempotent seed) before building the web app. Set `DIRECT_URL` for migrations if `DATABASE_URL` is a Supabase transaction pooler (port 6543); otherwise the script switches 6543 to the session pooler port 5432. Set `SKIP_DB_DEPLOY=true` to skip it.
- `DATABASE_URL` (Supabase Postgres with `vector`) and `REDIS_URL` (a hosted Redis such as Upstash, `rediss://...`) must point to services reachable from Hostinger.
- On a VPS with PM2 (`ecosystem.config.cjs`), set `EMBEDDED_BACKEND=false` for the web app so the API and worker are not started twice.

## Verification & Tests

```bash
pnpm typecheck
pnpm build
pnpm test
```
