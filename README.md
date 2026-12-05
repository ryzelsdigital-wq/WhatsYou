# ReplyMate

Multi-tenant AI-powered WhatsApp customer-service and sales agent for SMBs.

## Monorepo Layout

- `apps/web` — Next.js 14 App Router, TypeScript, Tailwind CSS, shadcn/ui components (`/login`, `/admin/*`, `/dashboard/*`)
- `apps/api` — NestJS REST API with httpOnly JWT/refresh cookies, Email OTP, auth rate-limiting, RBAC, SSE events, and tenant context middleware
- `apps/worker` — Background workers (MySQL-backed queues) (Baileys WhatsApp sockets + anti-ban outbound guard, KB document ingestion/crawling, RAG query rewrite + replies, Whisper/Gemini audio transcription, AI lead extraction, CSV/XLSX exports, Google Sheets sync, daily owner summaries, and SMTP email dispatch)
- `packages/database` — Complete Prisma schema (MySQL, embeddings + FULLTEXT search, MySQL job queue), seed script, and fail-closed Prisma `$extends` multi-tenancy guard
- `packages/shared` — Shared Zod schemas, constants, queue definitions, and DTO types
- `packages/core` — Redacted Pino logger, AES-256-GCM / SHA-256 cryptography, SMTP email templates, and versioned prompt templates

## Prerequisites

- Node.js >= 20 and `pnpm`
- MySQL 8 / MariaDB 10.6+ (Hostinger MySQL works)
- SMTP credentials (e.g. Hostinger email SMTP)

No Redis and no PostgreSQL are needed: background jobs are stored in the `QueueJob` MySQL table
(`packages/database/src/runtime/queue.ts`, BullMQ-compatible API), pub/sub, rate limits and WhatsApp
leases run in-process (`runtime/memory-redis.ts`), and knowledge-base embeddings are stored as
float32 blobs and ranked in-process with MySQL FULLTEXT for keyword matching (`src/vector-search.ts`).

The web app starts the API and worker inside the same Node.js process
(`apps/web/src/instrumentation.ts`); `/api/v1/*` requests are handed to the API in-process by
`apps/web/scripts/http-bridge.cjs` (no second port, which shared hosts like Hostinger block).
Run exactly one instance of the app.

## Setup

1. `pnpm install`
2. `cp .env.example .env` and fill in `DATABASE_URL` (`mysql://user:pass@127.0.0.1:3306/db`),
   `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_MASTER_KEY`, SMTP, `APP_URL`/`CORS_ORIGIN`,
   `NEXT_PUBLIC_API_URL=https://<your-domain>/api/v1`, and the `SEED_SUPER_ADMIN_*` values.
3. `pnpm build` - builds all packages, syncs the schema (`prisma db push`, never drops data) and
   seeds plans + Super Admin, then builds the web app. Set `SKIP_DB_DEPLOY=true` to skip the DB step.
4. Start: `node apps/web/.next/standalone/server.js` (Hostinger runs this automatically).

## Hostinger (GitHub auto-deploy)

Push to `main`; Hostinger runs `pnpm run build` and restarts the app. Set the environment variables
above in hPanel for the website. The MySQL database must be on the same Hostinger account
(`DATABASE_URL` host `127.0.0.1`).

## Verification & Tests

```bash
pnpm typecheck
pnpm build
pnpm test
```
