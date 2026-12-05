import type { BusinessHoursMap, WeekDayKey } from '@replymate/shared';

export interface BusinessHoursEval {
  isOpen: boolean;
  windowKey: string;
}

const WEEKDAY_MAP: Record<string, WeekDayKey> = {
  Mon: 'mon',
  Tue: 'tue',
  Wed: 'wed',
  Thu: 'thu',
  Fri: 'fri',
  Sat: 'sat',
  Sun: 'sun',
};

function parseMinutes(hhmm: string | undefined): number | null {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function resolveZonedParts(now: Date, rawTimeZone: string) {
  const tz = rawTimeZone || 'UTC';
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }

  const parts = formatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }

  const dayKey = WEEKDAY_MAP[map.weekday ?? 'Mon'] ?? 'mon';
  const year = map.year ?? '1970';
  const month = map.month ?? '01';
  const day = map.day ?? '01';
  const hour = Number(map.hour ?? '0') % 24;
  const minute = Number(map.minute ?? '0');

  return {
    dayKey,
    dateKey: `${year}-${month}-${day}`,
    minutesOfDay: hour * 60 + minute,
  };
}

/**
 * Evaluates whether the business is open in the tenant's configured timezone.
 * Returns a deterministic `windowKey` per closed span so away messages are sent once per closed window.
 */
export function evaluateBusinessHours(params: {
  enabled: boolean;
  timezone: string;
  businessHoursJson: unknown;
  now?: Date;
}): BusinessHoursEval {
  if (!params.enabled || !params.businessHoursJson || typeof params.businessHoursJson !== 'object') {
    return { isOpen: true, windowKey: 'always-open' };
  }

  const schedule = params.businessHoursJson as BusinessHoursMap;
  const { dayKey, dateKey, minutesOfDay } = resolveZonedParts(
    params.now ?? new Date(),
    params.timezone,
  );
  const today = schedule[dayKey];

  if (!today || !today.enabled) {
    return { isOpen: false, windowKey: `closed:${dateKey}:dayoff` };
  }

  const openMin = parseMinutes(today.open);
  const closeMin = parseMinutes(today.close);
  if (openMin === null || closeMin === null) {
    return { isOpen: true, windowKey: 'invalid-schedule-open' };
  }

  if (openMin === closeMin) {
    return { isOpen: true, windowKey: '24h-open' };
  }

  if (openMin < closeMin) {
    if (minutesOfDay >= openMin && minutesOfDay < closeMin) {
      return { isOpen: true, windowKey: `open:${dateKey}` };
    }
    const span = minutesOfDay < openMin ? 'before-open' : 'after-close';
    return { isOpen: false, windowKey: `closed:${dateKey}:${span}` };
  }

  // Overnight shift (e.g. 18:00 -> 02:00)
  if (minutesOfDay >= openMin || minutesOfDay < closeMin) {
    return { isOpen: true, windowKey: `open:${dateKey}` };
  }
  return { isOpen: false, windowKey: `closed:${dateKey}:overnight-off` };
}
