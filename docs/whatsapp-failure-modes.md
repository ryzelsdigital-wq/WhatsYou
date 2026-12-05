# WhatsApp (Baileys) Failure Modes & Mitigations

ReplyMate manages one persistent `@whiskeysockets/baileys` WebSocket per tenant inside `apps/worker` (`WhatsAppSessionManager`), with encrypted session credentials persisted in PostgreSQL (`WhatsAppAuthState`) and live state coordinated via Redis.

## 1. Split-Brain / Stream Conflict (`440 connectionReplaced`)
- **Cause:** Two worker instances or an external WhatsApp Web session open the same WhatsApp credentials concurrently.
- **Mitigation:** Each worker acquires a Redis distributed lease (`wa:lease:<tenantId> -> workerId`, 45s TTL, renewed every 15s via atomic Lua script) before starting a socket. Outbound/logout requests targeting a tenant owned by another shard are routed via `wa:ctrl:<workerOwnerId>`.
- **Recovery:** Only the lease holder runs the socket; if a lease expires due to worker crash, another worker safely restores the session after TTL expiry.

## 2. Remote Logout / Revoked Linked Device (`401 loggedOut`, `403 forbidden`, `500 badSession`)
- **Cause:** The business owner unlinked ReplyMate from their phone's Linked Devices, or WhatsApp invalidated the session.
- **Mitigation:** `WhatsAppSessionManager` stops auto-reconnect immediately (preventing infinite reconnect ban loops), wipes encrypted `WhatsAppAuthState` rows, clears `phoneNumber`/`jid`/`pushName`, sets `status = LOGGED_OUT`, creates an in-app `Notification`, and queues an owner alert email (`SEND_WHATSAPP_LOGGED_OUT_ALERT`).

## 3. Transient Network Drops & `515 restartRequired`
- **Cause:** Hostinger/upstream network blip, server restart, or WhatsApp requesting socket handshake restart after pairing.
- **Mitigation:** Auto-reconnect runs with exponential backoff (`min(300s, 2s * 2^attempt) + randomJitter`) while tracking `reconnectAttempts`. On worker boot, `restoreActiveSessions()` queries persisted `CONNECTED` / `CONNECTING` / `DISCONNECTED` sessions and staggers startup by `400ms` per tenant to avoid a thundering herd.

## 4. QR Code Expiry / Unscanned QR Loop
- **Cause:** Client clicks Connect and closes the browser or never scans the QR within ~60s.
- **Mitigation:** Baileys rotates QR strings with `qrExpiresAt` pushed over Redis Pub/Sub -> API SSE (`GET /api/v1/whatsapp/events`). If not scanned after Baileys closes with `timedOut`/`loggedOut`, status transitions cleanly without corrupting auth state.

## 5. Signal Key Desync (`Bad MAC`) / Buffer Corruption
- **Cause:** Plain `JSON.stringify` corrupts `Buffer`/`Uint8Array` Signal keys, or concurrent `keys.set` writes overwrite newer pre-keys.
- **Mitigation:** `pg-auth-state.ts` serializes all Signal keys using Baileys' `BufferJSON.replacer` / `BufferJSON.reviver`, encrypts each entry with AES-256-GCM before PostgreSQL upsert, and serializes writes per session via an async write chain.

## 6. Inbound Media & Reconnect Replay Duplicates
- **Cause:** Reconnecting replays recent notifications, or R2/network drops occur during voice-note/image download.
- **Mitigation:** Inbound jobs enqueue onto `"incoming-messages"` with deterministic `jobId = "<tenantId>_<whatsappMessageId>"` for BullMQ deduplication. Media download/upload failures are caught cleanly so text/caption context still proceeds without crashing the socket listener.

## 7. Account Ban / Rate-Limit Protection
- **Cause:** Cold outreach, group/broadcast spam, or burst sending from an unofficial WhatsApp Web client.
- **Mitigation:**
  - Groups (`@g.us`), `status@broadcast`, channels (`@newsletter`), and `fromMe` echoes are ignored.
  - Bulk payloads and unsolicited contacts (without a prior `WhatsAppContact` inbound record) are rejected at both the API and worker (`AntiBanViolationError`).
  - Per-tenant Redis sliding rate limit (`20 msg/min`, minimum `2s` spacing) + atomic daily send cap per WhatsApp number (`WhatsAppDailyQuota`) + proportional `composing` typing presence (`1.5–6s` + jitter).
