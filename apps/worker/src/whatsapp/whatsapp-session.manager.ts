import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  WASocket,
} from '@whiskeysockets/baileys';
import { Queue } from '@replymate/database';
import { MemoryRedis as Redis } from '@replymate/database';
import { createRedactedLogger, ObjectStorageService } from '@replymate/core';
import { getRawPrismaClient, runWithTenantContext } from '@replymate/database';
import type {
  EmailJobPayload,
  IncomingMessageJobPayload,
  WhatsAppRealtimeEvent,
  WhatsAppSessionStatusType,
} from '@replymate/shared';
import type { WorkerEnv } from '../config/env.schema';
import { extractPhoneFromJid, handleInboundBaileysMessages, resolvePhoneNumber } from './inbound-normalizer';
import { clearPgAuthState, createPgAuthState } from './pg-auth-state';

const logger = createRedactedLogger('worker-wa-session-mgr');
const baileysSilentLogger = createRedactedLogger('baileys-socket', { level: 'silent' });

const LEASE_TTL_SECONDS = 45;
const LEASE_RENEW_INTERVAL_MS = 15_000;
const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 300_000;

interface ManagedTenantSession {
  tenantId: string;
  sessionId: string;
  sock: WASocket | null;
  status: WhatsAppSessionStatusType;
  reconnectTimer: NodeJS.Timeout | null;
  pendingCredsSave: Promise<void>;
  intentionalStop: boolean;
  intentionalLogout: boolean;
}

export function computeExponentialBackoffMs(attempt: number, randomFn = Math.random): number {
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempt));
  const jitter = Math.floor(randomFn() * 1000);
  return exp + jitter;
}

export function computeHumanTypingDelayMs(text: string, randomFn = Math.random): number {
  const proportional = Math.min(6000, Math.max(1500, 1200 + text.length * 35));
  const jitter = Math.floor(randomFn() * 400) - 150;
  return Math.min(6000, Math.max(1500, proportional + jitter));
}

function getPeriodKey(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export class WhatsAppSessionManager {
  private readonly sessions = new Map<string, ManagedTenantSession>();
  private readonly rawPrisma = getRawPrismaClient();
  private readonly leaseTimer: NodeJS.Timeout;
  private readonly pubRedis: Redis;
  private readonly subRedis: Redis;

  constructor(
    private readonly redis: Redis,
    private readonly env: WorkerEnv,
    private readonly incomingQueue: Queue<IncomingMessageJobPayload>,
    private readonly emailQueue: Queue<EmailJobPayload>,
    private readonly storage: ObjectStorageService,
  ) {
    this.pubRedis = redis.duplicate();
    this.subRedis = redis.duplicate();

    this.leaseTimer = setInterval(() => {
      void this.renewOwnedLeases();
    }, LEASE_RENEW_INTERVAL_MS);

    void this.initShardControlChannel();
  }

  get workerId(): string {
    return this.env.WORKER_ID;
  }

  getActiveSocket(tenantId: string): WASocket | null {
    const entry = this.sessions.get(tenantId);
    if (!entry || entry.status !== 'CONNECTED') return null;
    return entry.sock;
  }

  private async initShardControlChannel(): Promise<void> {
    const channel = `wa:ctrl:${this.workerId}`;
    await this.subRedis.subscribe(channel);
    this.subRedis.on('message', (msgChannel, rawPayload) => {
      if (msgChannel !== channel) return;
      try {
        const cmd = JSON.parse(rawPayload) as {
          action: 'LOGOUT' | 'STOP' | 'SEND';
          tenantId: string;
          remoteJid?: string;
          text?: string;
          media?: { storageKey: string; mimeType: string; fileName: string };
        };
        if (cmd.action === 'LOGOUT') {
          void this.logoutSession(cmd.tenantId);
        } else if (cmd.action === 'STOP') {
          void this.stopSession(cmd.tenantId);
        } else if (cmd.action === 'SEND' && cmd.remoteJid && (cmd.text || cmd.media)) {
          void this.sendTextMessage(cmd.tenantId, cmd.remoteJid, cmd.text ?? '', cmd.media);
        }
      } catch (err) {
        logger.warn(
          { errMessage: err instanceof Error ? err.message : 'Invalid shard ctrl message' },
          'Failed to process shard control command',
        );
      }
    });
  }

  async getLeaseOwner(tenantId: string): Promise<string | null> {
    return this.redis.get(`wa:lease:${tenantId}`);
  }

  async forwardShardCommand(
    ownerWorkerId: string,
    command: {
      action: 'LOGOUT' | 'STOP' | 'SEND';
      tenantId: string;
      remoteJid?: string;
      text?: string;
      media?: { storageKey: string; mimeType: string; fileName: string };
    },
  ): Promise<void> {
    await this.pubRedis.publish(`wa:ctrl:${ownerWorkerId}`, JSON.stringify(command));
  }

  private async acquireLease(tenantId: string): Promise<boolean> {
    const key = `wa:lease:${tenantId}`;
    const ok = await this.redis.set(key, this.workerId, 'EX', LEASE_TTL_SECONDS, 'NX');
    if (ok === 'OK') return true;

    const currentOwner = await this.redis.get(key);
    if (currentOwner === this.workerId) {
      await this.redis.expire(key, LEASE_TTL_SECONDS);
      return true;
    }
    return false;
  }

  private async releaseLease(tenantId: string): Promise<void> {
    const lua = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      end
      return 0
    `;
    await this.redis.eval(lua, 1, `wa:lease:${tenantId}`, this.workerId);
  }

  private async renewOwnedLeases(): Promise<void> {
    const lua = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("expire", KEYS[1], ARGV[2])
      end
      return 0
    `;
    for (const [tenantId, managed] of this.sessions.entries()) {
      if (managed.intentionalStop || managed.intentionalLogout) continue;
      await this.redis.eval(lua, 1, `wa:lease:${tenantId}`, this.workerId, LEASE_TTL_SECONDS);
    }
  }

  private async publishEvent(event: WhatsAppRealtimeEvent): Promise<void> {
    await this.pubRedis.publish(`wa:events:${event.tenantId}`, JSON.stringify(event));
  }

  async restoreActiveSessions(): Promise<void> {
    // Clear any stale unpaired QR_PENDING / CONNECTING sessions left over from a prior worker run
    await this.rawPrisma.whatsAppSession.updateMany({
      where: {
        OR: [
          { status: 'QR_PENDING' },
          { status: 'CONNECTING', authStates: { none: { keyType: 'creds' } } },
        ],
      },
      data: {
        status: 'DISCONNECTED',
        qrCode: null,
        qrExpiresAt: null,
        workerOwnerId: null,
        reconnectAttempts: 0,
      },
    });

    const candidates = await this.rawPrisma.whatsAppSession.findMany({
      where: {
        status: { in: ['CONNECTED', 'CONNECTING', 'DISCONNECTED'] },
        authStates: { some: { keyType: 'creds' } },
      },
      select: { tenantId: true },
    });

    logger.info({ count: candidates.length }, 'Restoring persisted WhatsApp sessions');
    for (const candidate of candidates) {
      await this.startSession(candidate.tenantId);
      // Stagger startup slightly so reconnects do not stampede WhatsApp servers
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  async startSession(tenantId: string, forceRestart = false): Promise<void> {
    const existing = this.sessions.get(tenantId);
    if (existing?.sock) {
      if (existing.status === 'CONNECTED') {
        return;
      }
      if (!forceRestart && (existing.status === 'CONNECTING' || existing.status === 'QR_PENDING')) {
        return;
      }
      existing.intentionalStop = true;
      try {
        existing.sock.end(undefined);
      } catch {
        // Ignore close error while restarting stale QR/connecting socket
      }
      this.sessions.delete(tenantId);
    }

    if (existing?.reconnectTimer) {
      clearTimeout(existing.reconnectTimer);
      existing.reconnectTimer = null;
    }

    const leased = await this.acquireLease(tenantId);
    if (!leased) {
      logger.info({ tenantId }, 'Session lease held by another worker shard; skipping start');
      return;
    }

    const sessionRecord = await runWithTenantContext({ tenantId, role: 'SYSTEM_WORKER' }, async () =>
      this.rawPrisma.whatsAppSession.upsert({
        where: { tenantId },
        create: {
          tenantId,
          status: 'CONNECTING',
          workerOwnerId: this.workerId,
          reconnectAttempts: 0,
        },
        update: {
          status: 'CONNECTING',
          workerOwnerId: this.workerId,
          qrCode: null,
          qrExpiresAt: null,
          disconnectReason: null,
          ...(forceRestart ? { reconnectAttempts: 0 } : {}),
        },
      }),
    );

    const managed: ManagedTenantSession = {
      tenantId,
      sessionId: sessionRecord.id,
      sock: null,
      status: 'CONNECTING',
      reconnectTimer: null,
      pendingCredsSave: Promise.resolve(),
      intentionalStop: false,
      intentionalLogout: false,
    };
    this.sessions.set(tenantId, managed);

    await this.publishEvent({
      type: 'status',
      tenantId,
      status: 'CONNECTING',
      qrCode: null,
      qrExpiresAt: null,
      timestamp: new Date().toISOString(),
    });

    const { state, saveCreds } = await createPgAuthState(
      this.rawPrisma,
      tenantId,
      sessionRecord.id,
      this.env.ENCRYPTION_MASTER_KEY,
    );

    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      printQRInTerminal: false,
      logger: baileysSilentLogger as never,
      browser: Browsers.ubuntu('ReplyMate'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
    });

    managed.sock = sock;

    sock.ev.on('creds.update', () => {
      managed.pendingCredsSave = managed.pendingCredsSave
        .then(() => saveCreds())
        .catch((err) => {
          logger.error(
            { tenantId, errMessage: err instanceof Error ? err.message : 'saveCreds failed' },
            'Failed saving Baileys credentials to PostgreSQL',
          );
        });
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') return;
      void handleInboundBaileysMessages({
        tenantId,
        sock,
        messages,
        incomingQueue: this.incomingQueue,
        storage: this.storage,
      });
    });

    // Names saved in the owner's phone contacts (synced to linked devices by WhatsApp)
    sock.ev.on('contacts.upsert', (contacts) => void this.applySavedContactNames(tenantId, contacts));
    sock.ev.on('contacts.update', (contacts) => void this.applySavedContactNames(tenantId, contacts));
    sock.ev.on('messaging-history.set', ({ contacts }) => void this.applySavedContactNames(tenantId, contacts));

    sock.ev.on('connection.update', (update) => {
      void this.handleConnectionUpdate(managed, update);
    });
  }

  private async handleConnectionUpdate(
    managed: ManagedTenantSession,
    update: {
      connection?: 'open' | 'close' | 'connecting';
      lastDisconnect?: { error?: unknown };
      qr?: string;
    },
  ): Promise<void> {
    const { tenantId } = managed;

    if (update.qr) {
      const qrExpiresAt = new Date(Date.now() + 60_000);
      managed.status = 'QR_PENDING';
      await this.rawPrisma.whatsAppSession.update({
        where: { tenantId },
        data: {
          status: 'QR_PENDING',
          qrCode: update.qr,
          qrExpiresAt,
        },
      });
      await this.publishEvent({
        type: 'qr',
        tenantId,
        status: 'QR_PENDING',
        qrCode: update.qr,
        qrExpiresAt: qrExpiresAt.toISOString(),
        timestamp: new Date().toISOString(),
      });
    }

    if (update.connection === 'open') {
      managed.status = 'CONNECTED';
      const userJid = managed.sock?.user?.id ?? null;
      const phoneNumber = userJid ? userJid.split('@')[0]?.split(':')[0] ?? null : null;
      const pushName = managed.sock?.user?.name ?? null;
      const periodKey = getPeriodKey();

      await this.rawPrisma.$transaction([
        this.rawPrisma.whatsAppSession.update({
          where: { tenantId },
          data: {
            status: 'CONNECTED',
            jid: userJid,
            phoneNumber,
            pushName,
            qrCode: null,
            qrExpiresAt: null,
            workerOwnerId: this.workerId,
            reconnectAttempts: 0,
            lastConnectedAt: new Date(),
            disconnectReason: null,
          },
        }),
        this.rawPrisma.tenantUsage.upsert({
          where: { tenantId_periodKey: { tenantId, periodKey } },
          create: { tenantId, periodKey, numbersCount: 1 },
          update: { numbersCount: 1 },
        }),
      ]);

      await this.publishEvent({
        type: 'connected',
        tenantId,
        status: 'CONNECTED',
        phoneNumber,
        pushName,
        qrCode: null,
        timestamp: new Date().toISOString(),
      });

      logger.info({ tenantId, phoneNumber }, 'WhatsApp session connected');
      // Correct chats stored under a WhatsApp LID once the LID->number mapping is available
      const sockForBackfill = managed.sock;
      setTimeout(() => void this.backfillLidPhoneNumbers(tenantId, sockForBackfill), 15_000).unref?.();
      return;
    }

    if (update.connection === 'close') {
      const prevStatus = managed.status;
      managed.sock = null;

      if (managed.intentionalLogout || managed.intentionalStop) {
        return;
      }

      const statusCode = (update.lastDisconnect?.error as { output?: { statusCode?: number } })?.output
        ?.statusCode;

      const isLoggedOut =
        statusCode === DisconnectReason.loggedOut ||
        statusCode === DisconnectReason.forbidden ||
        statusCode === DisconnectReason.badSession;

      const reasonLabel = statusCode ? `baileys_code_${statusCode}` : 'connection_closed';

      if (isLoggedOut) {
        await this.handleRemoteLogout(tenantId, reasonLabel);
        return;
      }

      // After a QR scan succeeds, WhatsApp immediately sends 515 restartRequired.
      // Flush pending creds save and reconnect immediately without exponential backoff!
      if (statusCode === DisconnectReason.restartRequired) {
        await managed.pendingCredsSave;
        await this.rawPrisma.whatsAppSession.update({
          where: { tenantId },
          data: {
            status: 'CONNECTING',
            qrCode: null,
            qrExpiresAt: null,
            reconnectAttempts: 0,
            disconnectReason: null,
          },
        });
        managed.status = 'CONNECTING';
        await this.publishEvent({
          type: 'status',
          tenantId,
          status: 'CONNECTING',
          qrCode: null,
          qrExpiresAt: null,
          timestamp: new Date().toISOString(),
        });
        logger.info({ tenantId }, 'Pairing restartRequired (515); reconnecting immediately');
        managed.reconnectTimer = setTimeout(() => {
          void this.startSession(tenantId, true);
        }, 150);
        return;
      }

      // If QR timed out (408) without scanning, stop background retries and let user request a fresh QR
      if (prevStatus === 'QR_PENDING' && statusCode === DisconnectReason.timedOut) {
        this.sessions.delete(tenantId);
        await this.releaseLease(tenantId);
        await this.rawPrisma.whatsAppSession.update({
          where: { tenantId },
          data: {
            status: 'DISCONNECTED',
            qrCode: null,
            qrExpiresAt: null,
            lastDisconnectedAt: new Date(),
            disconnectReason: 'qr_expired',
            reconnectAttempts: 0,
          },
        });
        await this.publishEvent({
          type: 'disconnected',
          tenantId,
          status: 'DISCONNECTED',
          qrCode: null,
          qrExpiresAt: null,
          reason: 'qr_expired',
          timestamp: new Date().toISOString(),
        });
        logger.info({ tenantId }, 'WhatsApp QR pairing timed out; awaiting manual reconnect');
        return;
      }

      // Transient disconnect -> exponential backoff reconnect
      const current = await this.rawPrisma.whatsAppSession.update({
        where: { tenantId },
        data: {
          status: 'DISCONNECTED',
          qrCode: null,
          qrExpiresAt: null,
          lastDisconnectedAt: new Date(),
          disconnectReason: reasonLabel,
          reconnectAttempts: { increment: 1 },
        },
      });
      managed.status = 'DISCONNECTED';

      await this.publishEvent({
        type: 'disconnected',
        tenantId,
        status: 'DISCONNECTED',
        qrCode: null,
        qrExpiresAt: null,
        reason: reasonLabel,
        timestamp: new Date().toISOString(),
      });

      const delayMs = computeExponentialBackoffMs(current.reconnectAttempts - 1);
      logger.warn(
        { tenantId, statusCode, attempt: current.reconnectAttempts, delayMs },
        'WhatsApp disconnected; scheduling exponential backoff reconnect',
      );

      managed.reconnectTimer = setTimeout(() => {
        void this.startSession(tenantId);
      }, delayMs);
    }
  }

  private async handleRemoteLogout(tenantId: string, reason: string): Promise<void> {
    const managed = this.sessions.get(tenantId);
    if (managed?.reconnectTimer) {
      clearTimeout(managed.reconnectTimer);
    }
    this.sessions.delete(tenantId);
    await this.releaseLease(tenantId);

    const periodKey = getPeriodKey();
    const tenant = await this.rawPrisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        users: {
          where: { role: 'CLIENT_OWNER', status: 'ACTIVE' },
          select: { id: true, email: true, name: true },
          take: 1,
        },
      },
    });
    const owner = tenant?.users[0] ?? null;

    await this.rawPrisma.$transaction(async (tx) => {
      await tx.whatsAppAuthState.deleteMany({ where: { tenantId } });
      await tx.whatsAppSession.update({
        where: { tenantId },
        data: {
          status: 'LOGGED_OUT',
          phoneNumber: null,
          jid: null,
          pushName: null,
          qrCode: null,
          qrExpiresAt: null,
          workerOwnerId: null,
          reconnectAttempts: 0,
          lastDisconnectedAt: new Date(),
          disconnectReason: reason,
        },
      });
      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: { tenantId, periodKey, numbersCount: 0 },
        update: { numbersCount: 0 },
      });
      await tx.notification.create({
        data: {
          tenantId,
          userId: owner?.id ?? null,
          type: 'WHATSAPP_LOGGED_OUT',
          title: 'WhatsApp session logged out',
          body: 'Your WhatsApp connection was logged out. Please open the WhatsApp page and rescan the QR code.',
          metadata: { reason },
        },
      });
    });

    if (owner && tenant) {
      await this.emailQueue.add('send-whatsapp-logged-out-alert', {
        kind: 'SEND_WHATSAPP_LOGGED_OUT_ALERT',
        tenantId,
        toEmail: owner.email,
        ownerName: owner.name,
        businessName: tenant.businessName,
        reason,
        dashboardUrl: `${this.env.APP_URL}/dashboard/whatsapp`,
      });
    }

    await this.publishEvent({
      type: 'status',
      tenantId,
      status: 'LOGGED_OUT',
      reason,
      timestamp: new Date().toISOString(),
    });

    logger.warn({ tenantId, reason }, 'WhatsApp session logged out; owner notified to rescan');
  }

  async stopSession(tenantId: string): Promise<void> {
    const managed = this.sessions.get(tenantId);
    if (managed) {
      managed.intentionalStop = true;
      if (managed.reconnectTimer) clearTimeout(managed.reconnectTimer);
      try {
        managed.sock?.end(undefined);
      } catch {
        // Ignore socket close error during shutdown
      }
      this.sessions.delete(tenantId);
    }
    await this.releaseLease(tenantId);
  }

  async logoutSession(tenantId: string): Promise<void> {
    const owner = await this.getLeaseOwner(tenantId);
    if (owner && owner !== this.workerId && !this.sessions.has(tenantId)) {
      await this.forwardShardCommand(owner, { action: 'LOGOUT', tenantId });
      return;
    }

    const managed = this.sessions.get(tenantId);
    if (managed) {
      managed.intentionalLogout = true;
      if (managed.reconnectTimer) clearTimeout(managed.reconnectTimer);
      try {
        if (managed.sock) {
          await managed.sock.logout();
          managed.sock.end(undefined);
        }
      } catch (err) {
        logger.warn(
          { tenantId, errMessage: err instanceof Error ? err.message : 'Logout close warning' },
          'Socket logout warning during clean disconnect',
        );
      }
      this.sessions.delete(tenantId);
    }

    await this.releaseLease(tenantId);
    const periodKey = getPeriodKey();

    await this.rawPrisma.$transaction(async (tx) => {
      await clearPgAuthState(tx as never, tenantId);
      await tx.whatsAppSession.upsert({
        where: { tenantId },
        create: {
          tenantId,
          status: 'LOGGED_OUT',
          disconnectReason: 'user_logout',
        },
        update: {
          status: 'LOGGED_OUT',
          phoneNumber: null,
          jid: null,
          pushName: null,
          qrCode: null,
          qrExpiresAt: null,
          workerOwnerId: null,
          reconnectAttempts: 0,
          lastDisconnectedAt: new Date(),
          disconnectReason: 'user_logout',
        },
      });
      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: { tenantId, periodKey, numbersCount: 0 },
        update: { numbersCount: 0 },
      });
    });

    await this.publishEvent({
      type: 'status',
      tenantId,
      status: 'LOGGED_OUT',
      reason: 'user_logout',
      timestamp: new Date().toISOString(),
    });

    logger.info({ tenantId }, 'WhatsApp session logged out cleanly and credentials deleted');
  }

  async sendTextMessage(
    tenantId: string,
    remoteJid: string,
    text: string,
    media?: { storageKey: string; mimeType: string; fileName: string },
  ): Promise<{ messageId: string | null }> {
    const sock = this.getActiveSocket(tenantId);
    if (!sock) {
      throw new Error(`WhatsApp socket is not connected on this worker for tenant ${tenantId}.`);
    }

    const delayMs = computeHumanTypingDelayMs(text);
    try {
      await sock.presenceSubscribe(remoteJid);
      await sock.sendPresenceUpdate('composing', remoteJid);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      await sock.sendPresenceUpdate('paused', remoteJid);
    } catch {
      // Presence errors should not abort sending a valid reply
    }

    if (media) {
      // Files must belong to this business: storage keys are always tenant-prefixed
      if (!media.storageKey.startsWith(`tenants/${tenantId}/`)) {
        throw new Error('Refusing to send a file that belongs to another business.');
      }
      const buffer = await this.storage.downloadBuffer(media.storageKey);
      const caption = text || undefined;
      const content = media.mimeType.startsWith('image/')
        ? { image: buffer, caption, mimetype: media.mimeType }
        : media.mimeType.startsWith('video/')
          ? { video: buffer, caption, mimetype: media.mimeType }
          : { document: buffer, mimetype: media.mimeType, fileName: media.fileName, caption };
      const sentMedia = await sock.sendMessage(remoteJid, content);
      return { messageId: sentMedia?.key?.id ?? null };
    }

    const sent = await sock.sendMessage(remoteJid, { text });
    return { messageId: sent?.key?.id ?? null };
  }

  async shutdownAll(): Promise<void> {
    clearInterval(this.leaseTimer);
    for (const tenantId of Array.from(this.sessions.keys())) {
      await this.stopSession(tenantId);
    }
    await this.subRedis.quit();
    await this.pubRedis.quit();
  }

  /**
   * Replaces LID-derived numbers on leads/contacts with the real phone number,
   * using Baileys' LID->PN mapping. Safe to run repeatedly.
   */
  private async backfillLidPhoneNumbers(
    tenantId: string,
    sock: WASocket | null | undefined,
  ): Promise<void> {
    if (!sock) return;
    try {
      const convs = await this.rawPrisma.conversation.findMany({
        where: { tenantId, remoteJid: { endsWith: '@lid' } },
        select: { remoteJid: true, lead: { select: { id: true, phoneNumber: true } } },
      });
      let fixed = 0;
      for (const conv of convs) {
        const lidDigits = extractPhoneFromJid(conv.remoteJid);
        const phone = await resolvePhoneNumber(sock, conv.remoteJid);
        if (phone === lidDigits) continue; // mapping not known yet
        if (conv.lead && conv.lead.phoneNumber !== phone) {
          const taken = await this.rawPrisma.lead.findUnique({
            where: { tenantId_phoneNumber: { tenantId, phoneNumber: phone } },
            select: { id: true },
          });
          if (!taken) {
            await this.rawPrisma.lead.update({ where: { id: conv.lead.id }, data: { phoneNumber: phone } });
            fixed++;
          }
        }
        await this.rawPrisma.whatsAppContact.updateMany({
          where: { tenantId, remoteJid: conv.remoteJid },
          data: { phoneNumber: phone },
        });
      }
      if (fixed > 0) logger.info({ tenantId, fixed }, 'Corrected LID-based phone numbers');
    } catch (err) {
      logger.warn(
        { tenantId, errMessage: err instanceof Error ? err.message : 'LID backfill failed' },
        'Failed to backfill LID phone numbers',
      );
    }
  }

  /**
   * Stores contact names saved in the owner's phone and applies them to existing
   * leads, so chats show "Faisal" (saved) instead of the customer's own profile name.
   */
  private async applySavedContactNames(
    tenantId: string,
    contacts: Array<{ id?: string | null; lid?: string | null; phoneNumber?: string | null; name?: string | null }>,
  ): Promise<void> {
    const named = contacts.filter((c) => typeof c.name === 'string' && c.name.trim().length > 0);
    if (named.length === 0) return;
    try {
      for (let i = 0; i < named.length; i += 200) {
        const batch = named.slice(i, i + 200);
        const rows = batch.flatMap((c) => {
          const name = c.name!.trim().slice(0, 255);
          return [c.id, c.lid, c.phoneNumber]
            .filter((j): j is string => typeof j === 'string' && j.includes('@'))
            .map((jid) => ({ tenantId, jid, name }));
        });
        if (rows.length === 0) continue;
        await this.rawPrisma.$transaction([
          this.rawPrisma.whatsAppSavedName.deleteMany({
            where: { tenantId, jid: { in: rows.map((r) => r.jid) } },
          }),
          this.rawPrisma.whatsAppSavedName.createMany({ data: rows, skipDuplicates: true }),
        ]);

        for (const c of batch) {
          const name = c.name!.trim().slice(0, 255);
          const jids = [c.id, c.lid, c.phoneNumber].filter((j): j is string => typeof j === 'string' && j.includes('@'));
          const pn = jids.find((j) => j.endsWith('@s.whatsapp.net'));
          await this.rawPrisma.lead.updateMany({
            where: {
              tenantId,
              OR: [
                { conversation: { remoteJid: { in: jids } } },
                ...(pn ? [{ phoneNumber: extractPhoneFromJid(pn) }] : []),
              ],
            },
            data: { name, contactName: name },
          });
        }
      }
    } catch (err) {
      logger.warn(
        { tenantId, errMessage: err instanceof Error ? err.message : 'saved name sync failed' },
        'Failed to apply saved contact names',
      );
    }
  }
}
