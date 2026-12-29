// All business calendar dates are strictly YYYY-MM-DD in Africa/Cairo timezone.
// Half-open ranges [startsOn, endsBefore) are used everywhere in the domain.

const CAIRO_TZ = 'Africa/Cairo';

export function getCairoToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(dateStr: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    throw new Error(`صيغة التاريخ غير صالحة: ${dateStr}`);
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new Error(`تاريخ غير صحيح: ${dateStr}`);
  }
  return { y, m, d };
}

export function formatIsoDateUtc(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr: string, days: number): string {
  const { y, m, d } = parseIsoDate(dateStr);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return formatIsoDateUtc(dt);
}

export function diffDays(fromDateStr: string, toDateStr: string): number {
  const a = parseIsoDate(fromDateStr);
  const b = parseIsoDate(toDateStr);
  const msA = Date.UTC(a.y, a.m - 1, a.d);
  const msB = Date.UTC(b.y, b.m - 1, b.d);
  return Math.round((msB - msA) / 86_400_000);
}

export function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function addMonthsClamped(dateStr: string, months: number): string {
  const { y, m, d } = parseIsoDate(dateStr);
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = daysInMonth(targetYear, targetMonth);
  const targetDay = Math.min(d, maxDay);
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

export type DurationUnit = 'day' | 'week' | 'month';

/**
 * Computes exclusive `ends_before` date for half-open range [startsOn, endsBefore).
 * - 1 day starting 2026-12-25 => endsBefore 2026-12-26 (inclusive end: 2026-12-25)
 * - 1 week starting 2026-12-25 => +7 days
 * - 1 month starting 2026-01-31 => 2026-02-28 (clamped in non-leap year)
 */
export function computeEndsBefore(startsOn: string, count: number, unit: DurationUnit): string {
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error('مدة الاشتراك يجب أن تكون رقمًا صحيحًا موجبًا.');
  }
  if (unit === 'day') return addDays(startsOn, count);
  if (unit === 'week') return addDays(startsOn, count * 7);
  return addMonthsClamped(startsOn, count);
}

export function inclusiveEndDate(endsBefore: string): string {
  return addDays(endsBefore, -1);
}

export function maxDate(a: string, b: string): string {
  return a >= b ? a : b;
}

export function formatArabicDate(dateStr: string): string {
  try {
    const { y, m, d } = parseIsoDate(dateStr);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: CAIRO_TZ,
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(dt);
  } catch {
    return dateStr;
  }
}

export function formatArabicDateTime(isoInstant: string | Date): string {
  try {
    const dt = typeof isoInstant === 'string' ? new Date(isoInstant) : isoInstant;
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: CAIRO_TZ,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(dt);
  } catch {
    return String(isoInstant);
  }
}

export function getCairoMonthKey(dateStr: string): string {
  return dateStr.slice(0, 7);
}

export function getCairoLastMonths(referenceDate: string, count: number): string[] {
  const { y, m } = parseIsoDate(referenceDate);
  const result: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const total = y * 12 + (m - 1) - i;
    const ty = Math.floor(total / 12);
    const tm = (total % 12) + 1;
    result.push(`${ty}-${String(tm).padStart(2, '0')}`);
  }
  return result;
}

export function formatMonthLabelArabic(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, 15, 12, 0, 0));
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: CAIRO_TZ,
    month: 'short',
    year: '2-digit',
  }).format(dt);
}

/**
 * Converts a Cairo YYYY-MM-DD local day start into exact UTC Date instant.
 * Correctly handles Cairo DST transitions by iteratively finding offset.
 */
export function cairoLocalDayStartUtc(dateStr: string): Date {
  const { y, m, d } = parseIsoDate(dateStr);
  const guess = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  const getOffsetMinutes = (utcDate: Date): number => {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: CAIRO_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = dtf.formatToParts(utcDate);
    const vals: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== 'literal') vals[p.type] = Number(p.value);
    }
    const hour = vals.hour === 24 ? 0 : vals.hour;
    const localAsUtc = Date.UTC(vals.year, vals.month - 1, vals.day, hour, vals.minute, vals.second);
    return Math.round((localAsUtc - utcDate.getTime()) / 60_000);
  };
  const offset1 = getOffsetMinutes(guess);
  const candidate = new Date(guess.getTime() - offset1 * 60_000);
  const offset2 = getOffsetMinutes(candidate);
  return new Date(guess.getTime() - offset2 * 60_000);
}
