import { diffDays, inclusiveEndDate } from './cairo.ts';

export type CoverageState =
  | 'scheduled'
  | 'active'
  | 'expiring'
  | 'frozen'
  | 'expired'
  | 'cancelled'
  | 'none';

export interface FreezeWindowLike {
  startOn: string;
  plannedResumeOn: string;
  resumedOn: string | null;
  state: 'open' | 'completed' | 'voided';
}

export interface SubscriptionLike {
  startsOn: string;
  endsBefore: string;
  recordState: 'valid' | 'cancelled';
  freezes?: FreezeWindowLike[];
}

export function isFrozenOnDate(freezes: FreezeWindowLike[] | undefined, dateStr: string): boolean {
  if (!freezes || freezes.length === 0) return false;
  return freezes.some((f) => {
    if (f.state === 'voided') return false;
    const endExclusive = f.resumedOn ?? f.plannedResumeOn;
    return dateStr >= f.startOn && dateStr < endExclusive;
  });
}

/**
 * Pure coverage state computation based on Cairo date, freeze windows, and record_state.
 * - cancelled: recordState === 'cancelled'
 * - scheduled: today < startsOn
 * - expired: today >= endsBefore
 * - frozen: active window overlaps a non-voided freeze [startOn, resumedOn ?? plannedResumeOn)
 * - expiring: eligible and 0..7 days left until inclusive last covered day
 * - active: eligible and >7 days remaining
 */
export function computeCoverageState(sub: SubscriptionLike | null | undefined, todayCairo: string): CoverageState {
  if (!sub) return 'none';
  if (sub.recordState === 'cancelled') return 'cancelled';
  if (todayCairo < sub.startsOn) return 'scheduled';
  if (todayCairo >= sub.endsBefore) return 'expired';
  if (isFrozenOnDate(sub.freezes, todayCairo)) return 'frozen';
  const lastDay = inclusiveEndDate(sub.endsBefore);
  const daysLeft = diffDays(todayCairo, lastDay);
  if (daysLeft >= 0 && daysLeft <= 7) return 'expiring';
  return 'active';
}

/**
 * Active KPI includes both 'active' and 'expiring' eligible states,
 * while legend badges stay mutually exclusive.
 */
export function isEligibleForAttendance(state: CoverageState): boolean {
  return state === 'active' || state === 'expiring';
}

export const COVERAGE_STATE_LABELS: Record<CoverageState, string> = {
  scheduled: 'لسه هيبدأ',
  active: 'شغال',
  expiring: 'قريب يخلص',
  frozen: 'مجمّد',
  expired: 'خلّص',
  cancelled: 'ملغي',
  none: 'من غير اشتراك',
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'كاش',
  card: 'فيزا / بطاقة',
  bank_transfer: 'تحويل بنكي',
  mobile_wallet: 'محفظة (فودافون كاش وغيره)',
  other: 'طريقة تانية',
};

export const DEPARTMENT_LABELS: Record<string, string> = {
  men: 'الرجالي',
  women: 'الحريمي',
  unspecified: 'مش متحدد',
};

export const DURATION_UNIT_LABELS: Record<string, string> = {
  day: 'يوم',
  week: 'أسبوع',
  month: 'شهر',
};

export const STAFF_ROLE_LABELS: Record<string, string> = {
  owner: 'صاحب الجيم',
  receptionist: 'ريسبشن',
  trainer: 'كابتن / مدرب',
};

export const SAAS_ORDER_LABELS: Record<string, string> = {
  awaiting_transfer: 'مستني التحويل',
  under_review: 'الإيصال بيتراجع',
  rejected: 'محتاج تعيد رفع الإيصال',
  approved: 'الحساب شغال ومفعّل',
  cancelled: 'ملغي',
};

export const SAAS_PAYMENT_METHOD_LABELS: Record<string, string> = {
  instapay: 'إنستاباي (InstaPay)',
  vodafone_cash: 'محفظة إلكترونية (فودافون كاش)',
  bank_transfer: 'تحويل بنكي',
  other: 'طريقة تحويل تانية',
};
