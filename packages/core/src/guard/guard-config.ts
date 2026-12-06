import { getRawPrismaClient, type PrismaClient } from '@replymate/database';
import { DEFAULT_GUARD_DEFAULTS, type GuardDefaults } from './topic-guard';

export const GUARD_DEFAULTS_KEY = 'guard_defaults';

let cache: { value: GuardDefaults; at: number } | null = null;

function sanitize(raw: unknown): GuardDefaults {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<GuardDefaults>;
  const num = (v: unknown, min: number, max: number, d: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d;
  const d = DEFAULT_GUARD_DEFAULTS;
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    strictness: r.strictness === 'relaxed' ? 'relaxed' : 'strict',
    maxMessageLength: num(r.maxMessageLength, 100, 5000, d.maxMessageLength),
    messagesPerHour: num(r.messagesPerHour, 5, 500, d.messagesPerHour),
    strikeLimit: num(r.strikeLimit, 1, 50, d.strikeLimit),
    muteMinutes: num(r.muteMinutes, 5, 1440, d.muteMinutes),
    offTopicReply: typeof r.offTopicReply === 'string' && r.offTopicReply.trim() ? r.offTopicReply.trim().slice(0, 600) : null,
  };
}

/** Platform-wide guard defaults set by the super admin (cached for a minute). */
export async function loadGuardDefaults(prisma?: PrismaClient): Promise<GuardDefaults> {
  if (cache && Date.now() - cache.at < 60_000) return cache.value;
  try {
    const row = await (prisma ?? getRawPrismaClient()).platformSetting.findUnique({
      where: { key: GUARD_DEFAULTS_KEY },
    });
    const value = sanitize(row?.value);
    cache = { value, at: Date.now() };
    return value;
  } catch {
    return DEFAULT_GUARD_DEFAULTS;
  }
}

export async function saveGuardDefaults(input: Partial<GuardDefaults>, prisma?: PrismaClient): Promise<GuardDefaults> {
  const client = prisma ?? getRawPrismaClient();
  const current = await loadGuardDefaults(client);
  const next = sanitize({ ...current, ...input });
  await client.platformSetting.upsert({
    where: { key: GUARD_DEFAULTS_KEY },
    create: { key: GUARD_DEFAULTS_KEY, value: next as unknown as object },
    update: { value: next as unknown as object },
  });
  cache = { value: next, at: Date.now() };
  return next;
}

/** Effective settings for one business: its own choices over the platform defaults. */
export function resolveGuardSettings(
  defaults: GuardDefaults,
  tenant: {
    guardEnabled: boolean | null;
    guardStrictness: string | null;
    guardOffTopicReply: string | null;
  },
): { enabled: boolean; strictness: 'strict' | 'relaxed'; offTopicReply: string | null } {
  return {
    enabled: tenant.guardEnabled ?? defaults.enabled,
    strictness: tenant.guardStrictness === 'relaxed' ? 'relaxed' : tenant.guardStrictness === 'strict' ? 'strict' : defaults.strictness,
    offTopicReply: tenant.guardOffTopicReply?.trim() || defaults.offTopicReply,
  };
}
