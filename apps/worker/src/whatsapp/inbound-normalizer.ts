import { downloadMediaMessage, proto, WAMessage, WASocket } from '@whiskeysockets/baileys';
import { Queue } from '@replymate/database';
import { createRedactedLogger, ObjectStorageService } from '@replymate/core';
import { getRawPrismaClient, runWithTenantContext } from '@replymate/database';
import type { IncomingMessageJobPayload } from '@replymate/shared';

const logger = createRedactedLogger('worker-wa-inbound');

export function isIgnoredRemoteJid(jid: string | null | undefined): boolean {
  if (!jid) return true;
  if (jid === 'status@broadcast') return true;
  if (jid.endsWith('@g.us')) return true;
  if (jid.endsWith('@broadcast')) return true;
  if (jid.endsWith('@newsletter')) return true;
  return false;
}

export function extractPhoneFromJid(jid: string): string {
  const userPart = jid.split('@')[0] ?? jid;
  const baseNumber = userPart.split(':')[0] ?? userPart;
  const digits = baseNumber.replace(/\D/g, '');
  return digits || baseNumber;
}

/**
 * WhatsApp may address 1:1 chats by a privacy LID (`<id>@lid`) instead of the
 * phone number. Resolve the real number from the message's alternate JID or
 * Baileys' LID->PN mapping; fall back to the JID digits only if both are missing.
 */
export async function resolvePhoneNumber(
  sock: Pick<WASocket, 'signalRepository'> | null | undefined,
  remoteJid: string,
  altJid?: string | null,
): Promise<string> {
  if (!remoteJid.endsWith('@lid')) return extractPhoneFromJid(remoteJid);
  if (altJid && altJid.endsWith('@s.whatsapp.net')) return extractPhoneFromJid(altJid);
  try {
    const lidMapping = (sock?.signalRepository as { lidMapping?: { getPNForLID(lid: string): Promise<string | null> } } | undefined)
      ?.lidMapping;
    const pn = await lidMapping?.getPNForLID(remoteJid);
    if (pn) return extractPhoneFromJid(pn);
  } catch {
    // Mapping not available yet; fall through
  }
  return extractPhoneFromJid(remoteJid);
}

function unwrapMessageContent(message: proto.IMessage | null | undefined): proto.IMessage | null {
  if (!message) return null;
  if (message.ephemeralMessage?.message) {
    return unwrapMessageContent(message.ephemeralMessage.message);
  }
  if (message.viewOnceMessage?.message) {
    return unwrapMessageContent(message.viewOnceMessage.message);
  }
  if (message.viewOnceMessageV2?.message) {
    return unwrapMessageContent(message.viewOnceMessageV2.message);
  }
  if (message.documentWithCaptionMessage?.message) {
    return unwrapMessageContent(message.documentWithCaptionMessage.message);
  }
  return message;
}

export interface NormalizedInboundBase {
  whatsappMessageId: string;
  remoteJid: string;
  phoneNumber: string;
  pushName: string | null;
  messageType: 'TEXT' | 'IMAGE' | 'AUDIO';
  text: string;
  mimeType: string | null;
  needsMediaDownload: boolean;
}

export function normalizeBaileysMessage(msg: WAMessage): NormalizedInboundBase | null {
  if (!msg.key || msg.key.fromMe) return null;

  const remoteJid = msg.key.remoteJid;
  if (isIgnoredRemoteJid(remoteJid)) return null;

  const unwrapped = unwrapMessageContent(msg.message);
  if (!unwrapped) return null;

  const whatsappMessageId = msg.key.id;
  if (!whatsappMessageId || !remoteJid) return null;

  const phoneNumber = extractPhoneFromJid(remoteJid);
  const pushName = msg.pushName?.trim() || null;

  const textBody =
    unwrapped.conversation ??
    unwrapped.extendedTextMessage?.text ??
    null;

  if (textBody && textBody.trim().length > 0) {
    return {
      whatsappMessageId,
      remoteJid,
      phoneNumber,
      pushName,
      messageType: 'TEXT',
      text: textBody.trim(),
      mimeType: null,
      needsMediaDownload: false,
    };
  }

  if (unwrapped.imageMessage) {
    return {
      whatsappMessageId,
      remoteJid,
      phoneNumber,
      pushName,
      messageType: 'IMAGE',
      text: (unwrapped.imageMessage.caption ?? '').trim(),
      mimeType: unwrapped.imageMessage.mimetype ?? 'image/jpeg',
      needsMediaDownload: true,
    };
  }

  if (unwrapped.audioMessage) {
    return {
      whatsappMessageId,
      remoteJid,
      phoneNumber,
      pushName,
      messageType: 'AUDIO',
      text: '',
      mimeType: unwrapped.audioMessage.mimetype ?? 'audio/ogg; codecs=opus',
      needsMediaDownload: true,
    };
  }

  return null;
}

function extensionFromMime(mimeType: string | null, fallback: string): string {
  if (!mimeType) return fallback;
  const clean = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (clean.includes('png')) return 'png';
  if (clean.includes('webp')) return 'webp';
  if (clean.includes('jpeg') || clean.includes('jpg')) return 'jpg';
  if (clean.includes('ogg')) return 'ogg';
  if (clean.includes('mpeg') || clean.includes('mp3')) return 'mp3';
  if (clean.includes('mp4') || clean.includes('m4a')) return 'm4a';
  return fallback;
}

export async function handleInboundBaileysMessages(params: {
  tenantId: string;
  sock: WASocket;
  messages: WAMessage[];
  incomingQueue: Queue<IncomingMessageJobPayload>;
  storage: ObjectStorageService;
}): Promise<void> {
  const { tenantId, sock, messages, incomingQueue, storage } = params;
  const rawPrisma = getRawPrismaClient();

  for (const msg of messages) {
    const normalized = normalizeBaileysMessage(msg);
    if (!normalized) continue;
    normalized.phoneNumber = await resolvePhoneNumber(
      sock,
      normalized.remoteJid,
      (msg.key as { remoteJidAlt?: string | null }).remoteJidAlt,
    );

    let mediaStorageKey: string | null = null;
    if (normalized.needsMediaDownload) {
      try {
        const buffer = (await downloadMediaMessage(
          msg,
          'buffer',
          {},
          {
            logger: logger as never,
            reuploadRequest: sock.updateMediaMessage,
          },
        )) as Buffer;

        const ext = extensionFromMime(
          normalized.mimeType,
          normalized.messageType === 'AUDIO' ? 'ogg' : 'jpg',
        );
        const key = `tenants/${tenantId}/whatsapp/inbound/${normalized.whatsappMessageId}.${ext}`;
        await storage.uploadBuffer({
          key,
          body: buffer,
          contentType: normalized.mimeType ?? 'application/octet-stream',
        });
        mediaStorageKey = key;
      } catch (err) {
        logger.warn(
          {
            tenantId,
            messageType: normalized.messageType,
            errMessage: err instanceof Error ? err.message : 'Media download failed',
          },
          'Failed to download/upload inbound WhatsApp media',
        );
      }
    }

    await runWithTenantContext({ tenantId, role: 'SYSTEM_WORKER' }, async () => {
      await rawPrisma.whatsAppContact.upsert({
        where: {
          tenantId_remoteJid: {
            tenantId,
            remoteJid: normalized.remoteJid,
          },
        },
        create: {
          tenantId,
          remoteJid: normalized.remoteJid,
          phoneNumber: normalized.phoneNumber,
          pushName: normalized.pushName,
          firstInboundAt: new Date(),
          lastInboundAt: new Date(),
        },
        update: {
          lastInboundAt: new Date(),
          phoneNumber: normalized.phoneNumber,
          ...(normalized.pushName ? { pushName: normalized.pushName } : {}),
        },
      });
    });

    const timestampSeconds =
      typeof msg.messageTimestamp === 'number'
        ? msg.messageTimestamp
        : Number(msg.messageTimestamp ?? Math.floor(Date.now() / 1000));

    const payload: IncomingMessageJobPayload = {
      tenantId,
      whatsappMessageId: normalized.whatsappMessageId,
      remoteJid: normalized.remoteJid,
      phoneNumber: normalized.phoneNumber,
      pushName: normalized.pushName,
      messageType: normalized.messageType,
      text: normalized.text,
      mediaStorageKey,
      mimeType: normalized.mimeType,
      timestamp: new Date(timestampSeconds * 1000).toISOString(),
    };

    const safeJobId = `${tenantId}_${normalized.whatsappMessageId}`.replace(/:/g, '_');
    await incomingQueue.add('inbound-message', payload, {
      jobId: safeJobId,
      removeOnComplete: 500,
      removeOnFail: 1000,
    });

    logger.info(
      {
        tenantId,
        messageType: payload.messageType,
        hasMedia: Boolean(mediaStorageKey),
      },
      'Queued normalized inbound WhatsApp message',
    );
  }
}
