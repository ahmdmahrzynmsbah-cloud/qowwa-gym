import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  XCircle,
  Search,
  AlertCircle,
  Loader2,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  History,
  Ban,
  Clock,
} from 'lucide-react';
import { WorkspaceShell } from '../components/WorkspaceShell.tsx';
import {
  EmptyState,
  ErrorBanner,
  Modal,
  SkeletonRows,
  StatusBadge,
  Toast,
  inputClass,
  labelClass,
  secondaryBtnClass,
} from '../components/UiPrimitives.tsx';
import { useTenantContext } from '../hooks/useTenantContext.ts';
import { authFetch } from '../lib/firebase.ts';
import { normalizeArabic } from '../domain/arabic.ts';
import {
  COVERAGE_STATE_LABELS,
  DEPARTMENT_LABELS,
  isEligibleForAttendance,
  type CoverageState,
} from '../domain/coverage.ts';
import { addDays, formatArabicDate, formatArabicDateTime } from '../domain/cairo.ts';
import { buildCsvWithBom } from '../domain/export-sanitize.ts';
import { PdfExportButton } from '../components/PdfExportButton.tsx';
import { LordIconBadge } from '../components/LordIconBadge.tsx';
import { ensureGsapRegistered, gsap, prefersReducedMotion } from '../lib/gsap-motion.ts';

interface RosterMember {
  id: string;
  displayName: string;
  phoneE164: string | null;
  department: 'men' | 'women' | 'unspecified';
  planName: string | null;
  startsOn: string | null;
  endsOn: string | null;
  coverageState: CoverageState;
}

interface VisitItem {
  id: string;
  memberId: string;
  memberName: string;
  planName: string;
  checkedInAt: string;
  localDay: string;
  state: 'valid' | 'voided';
  voidReason: string | null;
}

type AttendanceStatus = 'present' | 'unmarked' | 'absent' | 'blocked';
type RosterFilter = 'all' | 'present' | 'unmarked' | 'absent' | 'blocked';
type DeptFilter = 'all' | 'men' | 'women';

const CAIRO_TIME_FMT = new Intl.DateTimeFormat('ar-EG', {
  timeZone: 'Africa/Cairo',
  hour: '2-digit',
  minute: '2-digit',
});

function formatCairoTimeOnly(iso: string): string {
  try {
    return CAIRO_TIME_FMT.format(new Date(iso));
  } catch {
    return '';
  }
}

export function AttendancePage() {
  const { tenantSlug, ctx, role, permissions, can, todayCairo } = useTenantContext();
  const [selectedDate, setSelectedDate] = useState('');
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [visits, setVisits] = useState<VisitItem[]>([]);
  const [explicitAbsentIds, setExplicitAbsentIds] = useState<string[]>([]);
  const [serverTodayCairo, setServerTodayCairo] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<RosterFilter>('all');
  const [deptFilter, setDeptFilter] = useState<DeptFilter>('all');
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'present' | 'absent' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const [voidVisit, setVoidVisit] = useState<VisitItem | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidSaving, setVoidSaving] = useState(false);
  const [showLog, setShowLog] = useState(false);

  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const pdfRef = useRef<HTMLDivElement>(null);
  const pageWrapRef = useRef<HTMLDivElement>(null);
  const tableCardRef = useRef<HTMLDivElement>(null);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const logWrapRef = useRef<HTMLDivElement>(null);
  const bulkBtnRef = useRef<HTMLButtonElement>(null);
  const progressFillRef = useRef<HTMLDivElement>(null);
  const presentNumRef = useRef<HTMLParagraphElement>(null);
  const unmarkedNumRef = useRef<HTMLParagraphElement>(null);
  const absentNumRef = useRef<HTMLParagraphElement>(null);
  const blockedNumRef = useRef<HTMLParagraphElement>(null);
  const pctNumRef = useRef<HTMLSpanElement>(null);
  const filteredBadgeRef = useRef<HTMLSpanElement>(null);
  const dayDirRef = useRef<number>(0);
  const prevCountsRef = useRef({ present: 0, unmarked: 0, absent: 0, blocked: 0, pct: 0, initialized: false });
  const lastActionRef = useRef<{ kind: 'present' | 'absent' | 'bulk'; memberIds: string[] } | null>(null);

  const effectiveTodayCairo = serverTodayCairo || todayCairo;
  const activeDate = selectedDate || effectiveTodayCairo;
  const isViewingToday = !selectedDate || (Boolean(effectiveTodayCairo) && selectedDate === effectiveTodayCairo);
  const isPastDay = Boolean(effectiveTodayCairo && activeDate && activeDate < effectiveTodayCairo);
  const canUndoAttendance = can('voidAttendance');

  const loadData = async (silent = false) => {
    if (!tenantSlug) return;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const attUrl = selectedDate
        ? `/api/app/${tenantSlug}/attendance?date=${encodeURIComponent(selectedDate)}`
        : `/api/app/${tenantSlug}/attendance`;
      const res = await authFetch(attUrl);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل كشف الحضور.');
      setVisits(json.visits ?? []);
      setExplicitAbsentIds(Array.isArray(json.explicitAbsentMemberIds) ? json.explicitAbsentMemberIds : []);
      if (typeof json.todayCairo === 'string' && json.todayCairo) {
        setServerTodayCairo(json.todayCairo);
      }
      if (Array.isArray(json.roster)) {
        setRoster(json.roster);
      } else {
        // Fallback safety if roster field is absent
        const memRes = await authFetch(`/api/app/${tenantSlug}/members?pageSize=100&sort=name`);
        const memJson = await memRes.json();
        setRoster(memJson.members ?? []);
      }
    } catch (err: any) {
      setError(err?.message ?? 'في مشكلة في الاتصال بالسيرفر.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [tenantSlug, selectedDate]);

  const validVisitByMember = useMemo(() => {
    const map = new Map<string, VisitItem>();
    for (const v of visits) {
      if (v.state === 'valid' && !map.has(v.memberId)) {
        map.set(v.memberId, v);
      }
    }
    return map;
  }, [visits]);

  const explicitAbsentSet = useMemo(() => new Set(explicitAbsentIds), [explicitAbsentIds]);

  const getMemberStatus = (m: RosterMember): AttendanceStatus => {
    if (validVisitByMember.has(m.id)) return 'present';
    if (!isEligibleForAttendance(m.coverageState)) return 'blocked';
    if (explicitAbsentSet.has(m.id) || isPastDay) return 'absent';
    return 'unmarked';
  };

  const counts = useMemo(() => {
    let eligible = 0;
    let present = 0;
    let unmarked = 0;
    let absent = 0;
    let blocked = 0;
    for (const m of roster) {
      const status = getMemberStatus(m);
      if (status !== 'blocked') eligible++;
      if (status === 'present') present++;
      else if (status === 'unmarked') unmarked++;
      else if (status === 'absent') absent++;
      else blocked++;
    }
    return {
      all: roster.length,
      eligible,
      present,
      unmarked,
      absent,
      blocked,
    };
  }, [roster, validVisitByMember, explicitAbsentSet, isPastDay]);

  const attendancePct = counts.eligible > 0 ? Math.round((counts.present / counts.eligible) * 100) : 0;

  const filteredRoster = useMemo(() => {
    const normQ = normalizeArabic(query.trim());
    const digitsQ = query.replace(/\D/g, '');

    return roster.filter((m) => {
      if (deptFilter !== 'all' && m.department !== deptFilter) return false;

      const status = getMemberStatus(m);
      if (filter !== 'all' && status !== filter) return false;

      if (!normQ && !digitsQ) return true;
      const matchName = normQ && normalizeArabic(m.displayName).includes(normQ);
      const matchPhone = digitsQ && (m.phoneE164 ?? '').includes(digitsQ);
      return Boolean(matchName || matchPhone);
    });
  }, [roster, validVisitByMember, explicitAbsentSet, isPastDay, filter, deptFilter, query]);

  const eligibleAbsentIds = useMemo(() => {
    return roster
      .filter((m) => isEligibleForAttendance(m.coverageState) && !validVisitByMember.has(m.id))
      .map((m) => m.id);
  }, [roster, validVisitByMember]);

  const goToDate = (nextDate: string) => {
    if (!nextDate) {
      setSelectedDate('');
      return;
    }
    if (effectiveTodayCairo && nextDate > effectiveTodayCairo) {
      setToast({ type: 'info', message: 'مينفعش تشوف أو تسجّل حضور ليوم لسه ما جاش.' });
      return;
    }
    setSelectedDate(nextDate === effectiveTodayCairo ? '' : nextDate);
  };

  const stepDay = (delta: number) => {
    if (!activeDate) return;
    dayDirRef.current = delta;
    const next = addDays(activeDate, delta);
    goToDate(next);
  };

  const handleMarkPresent = async (member: RosterMember) => {
    if (validVisitByMember.has(member.id)) return;
    setBusyMemberId(member.id);
    setBusyAction('present');
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/attendance/checkin`, {
        method: 'POST',
        body: JSON.stringify({ memberId: member.id, date: activeDate }),
      });
      const json = await res.json();
      if (!res.ok) {
        setToast({ type: 'error', message: `${member.displayName}: ${json.error}` });
        return;
      }
      setToast({
        type: json.status === 'already_checked_in' ? 'info' : 'success',
        message: `${member.displayName}: اتسجّل حاضر`,
      });
      lastActionRef.current = { kind: 'present', memberIds: [member.id] };
      await loadData(true);
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نسجّل الحضور.' });
    } finally {
      setBusyMemberId(null);
      setBusyAction(null);
    }
  };

  const handleMarkAbsent = async (member: RosterMember, visit?: VisitItem) => {
    if (visit) {
      if (!canUndoAttendance) {
        setToast({ type: 'info', message: 'إلغاء أو تعديل الحضور المسجّل مش متاح حسب صلاحياتك.' });
        return;
      }
      setBusyMemberId(member.id);
      setBusyAction('absent');
      try {
        const res = await authFetch(`/api/app/${tenantSlug}/attendance/${visit.id}/void`, {
          method: 'POST',
          body: JSON.stringify({ reason: 'اتسجّل غياب من جدول الحضور' }),
        });
        const json = await res.json();
        if (!res.ok) {
          setToast({ type: 'error', message: `${member.displayName}: ${json.error}` });
          return;
        }
        setToast({
          type: 'info',
          message: `${member.displayName}: اتغيّر لغائب`,
        });
        lastActionRef.current = { kind: 'absent', memberIds: [member.id] };
        await loadData(true);
      } catch (err: any) {
        setToast({ type: 'error', message: err?.message ?? 'معرفناش نغيّر حالة الحضور.' });
      } finally {
        setBusyMemberId(null);
        setBusyAction(null);
      }
      return;
    }

    setBusyMemberId(member.id);
    setBusyAction('absent');
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/attendance/mark-absent`, {
        method: 'POST',
        body: JSON.stringify({ memberId: member.id, date: activeDate }),
      });
      const json = await res.json();
      if (!res.ok) {
        setToast({ type: 'error', message: `${member.displayName}: ${json.error}` });
        return;
      }
      setToast({
        type: 'info',
        message: `${member.displayName}: اتسجّل غائب`,
      });
      lastActionRef.current = { kind: 'absent', memberIds: [member.id] };
      await loadData(true);
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نسجّل الغياب.' });
    } finally {
      setBusyMemberId(null);
      setBusyAction(null);
    }
  };

  const handleBulkMarkPresent = async () => {
    if (eligibleAbsentIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/attendance/bulk-checkin`, {
        method: 'POST',
        body: JSON.stringify({ date: activeDate, memberIds: eligibleAbsentIds }),
      });
      const json = await res.json();
      if (!res.ok) {
        setToast({ type: 'error', message: json.error ?? 'معرفناش نحضّر الكل.' });
        return;
      }
      const affectedIds = [...eligibleAbsentIds];
      setToast({ type: 'success', message: json.message ?? 'حضّرنا كل المشتركين اللي ليهم دخول.' });
      lastActionRef.current = { kind: 'bulk', memberIds: affectedIds };
      await loadData(true);
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نحضّر الكل.' });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleVoidWithReason = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidVisit) return;
    setVoidSaving(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/attendance/${voidVisit.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نلغي الحضور.');
      setToast({ type: 'success', message: `لغينا حضور ${voidVisit.memberName}.` });
      setVoidVisit(null);
      setVoidReason('');
      await loadData(true);
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setVoidSaving(false);
    }
  };

  const handleExportCsv = () => {
    const headers = ['#', 'اسم المشترك', 'رقم الموبايل', 'القسم', 'الباقة', 'تاريخ الانتهاء', 'حالة الاشتراك', 'الحضور', 'وقت التسجيل'];
    const rows = filteredRoster.map((m, idx) => {
      const visit = validVisitByMember.get(m.id);
      const status = getMemberStatus(m);
      const statusLabel =
        status === 'present'
          ? 'حاضر'
            : status === 'unmarked'
              ? 'لسه ما اتسجّلش'
              : status === 'absent'
                ? isPastDay && !explicitAbsentSet.has(m.id)
                  ? 'غائب (تلقائي)'
                  : 'غائب'
                : 'مش مسموح له';
      return [
        idx + 1,
        m.displayName,
        m.phoneE164 ?? '',
        DEPARTMENT_LABELS[m.department] ?? m.department,
        m.planName ?? 'من غير باقة',
        m.endsOn ?? '',
        COVERAGE_STATE_LABELS[m.coverageState] ?? m.coverageState,
        statusLabel,
        visit ? formatCairoTimeOnly(visit.checkedInAt) : '',
      ];
    });
    const csv = buildCsvWithBom(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendance-${activeDate || 'today'}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setToast({ type: 'success', message: `كشف حضور ${activeDate} نزل تمام.` });
  };

  const initialsOf = (name: string) =>
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0])
      .join('');

  const blockedReasonOf = (state: CoverageState) => {
    if (state === 'frozen') return 'اشتراكه متجمّد';
    if (state === 'expired') return 'اشتراكه خلص';
    if (state === 'scheduled') return 'لسه ما بدأش';
    if (state === 'cancelled') return 'اشتراكه اتلغى';
    return 'من غير باقة';
  };

  const filterTabs: Array<{ key: RosterFilter; label: string; count: number }> = [
    { key: 'all', label: 'الكل', count: counts.all },
    { key: 'present', label: 'حاضر', count: counts.present },
    { key: 'unmarked', label: 'لسه', count: counts.unmarked },
    { key: 'absent', label: 'غائب', count: counts.absent },
    { key: 'blocked', label: 'موقوف', count: counts.blocked },
  ];

  const isNextDisabled = Boolean(effectiveTodayCairo && activeDate >= effectiveTodayCairo);

  // GSAP: Smooth KPI delta count-ups + progress bar tween whenever stats update
  useEffect(() => {
    if (loading) return;
    const prev = prevCountsRef.current;
    const tweenNum = (el: HTMLElement | null, fromVal: number, toVal: number, suffix = '') => {
      if (!el) return;
      if (prefersReducedMotion()) {
        el.textContent = `${toVal}${suffix}`;
        return;
      }
      if (!prev.initialized) {
        const obj = { v: 0 };
        gsap.to(obj, {
          v: toVal,
          duration: 0.72,
          ease: 'power2.out',
          onUpdate: () => {
            el.textContent = `${Math.round(obj.v)}${suffix}`;
          },
          onComplete: () => {
            el.textContent = `${toVal}${suffix}`;
          },
        });
      } else if (fromVal !== toVal) {
        const obj = { v: fromVal };
        gsap.to(obj, {
          v: toVal,
          duration: 0.48,
          ease: 'power2.out',
          onUpdate: () => {
            el.textContent = `${Math.round(obj.v)}${suffix}`;
          },
          onComplete: () => {
            el.textContent = `${toVal}${suffix}`;
          },
        });
        gsap.fromTo(
          el,
          { scale: 1.18 },
          { scale: 1, duration: 0.42, ease: 'back.out(2)', clearProps: 'transform' },
        );
      }
    };

    ensureGsapRegistered();
    tweenNum(presentNumRef.current, prev.present, counts.present);
    tweenNum(unmarkedNumRef.current, prev.unmarked, counts.unmarked);
    tweenNum(absentNumRef.current, prev.absent, counts.absent);
    tweenNum(blockedNumRef.current, prev.blocked, counts.blocked);
    tweenNum(pctNumRef.current, prev.pct, attendancePct, '%');

    if (progressFillRef.current) {
      if (prefersReducedMotion()) {
        progressFillRef.current.style.width = `${attendancePct}%`;
      } else {
        gsap.to(progressFillRef.current, {
          width: `${attendancePct}%`,
          duration: 0.58,
          ease: 'power3.out',
        });
      }
    }

    prevCountsRef.current = {
      present: counts.present,
      unmarked: counts.unmarked,
      absent: counts.absent,
      blocked: counts.blocked,
      pct: attendancePct,
      initialized: true,
    };
  }, [loading, counts.present, counts.unmarked, counts.absent, counts.blocked, attendancePct]);

  // GSAP: KPI card reveal & directional table slide when date loads
  useEffect(() => {
    if (loading || prefersReducedMotion() || !pageWrapRef.current) return;
    ensureGsapRegistered();
    const ctx = gsap.context(() => {
      gsap.from('[data-gsap="att-kpi"]', {
        y: 18,
        opacity: 0,
        scale: 0.97,
        duration: 0.48,
        stagger: 0.07,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });
      if (tableCardRef.current && dayDirRef.current !== 0) {
        const offset = dayDirRef.current > 0 ? -20 : 20;
        gsap.fromTo(
          tableCardRef.current,
          { x: offset, opacity: 0.55 },
          { x: 0, opacity: 1, duration: 0.42, ease: 'power3.out', clearProps: 'transform,opacity' },
        );
        dayDirRef.current = 0;
      }
    }, pageWrapRef);
    return () => ctx.revert();
  }, [loading, activeDate]);

  // GSAP: Staggered row entrance on filter/department/search/date change
  useEffect(() => {
    if (loading || prefersReducedMotion() || !tbodyRef.current) return;
    ensureGsapRegistered();
    const rows = Array.from(tbodyRef.current.querySelectorAll<HTMLTableRowElement>('tr'));
    if (rows.length === 0) return;

    const staggerStep = Math.min(0.032, 0.34 / rows.length);
    const tween = gsap.fromTo(
      rows,
      { y: 12, opacity: 0 },
      {
        y: 0,
        opacity: 1,
        duration: 0.36,
        stagger: staggerStep,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      },
    );
    if (filteredBadgeRef.current) {
      gsap.fromTo(
        filteredBadgeRef.current,
        { scale: 0.88, opacity: 0.6 },
        { scale: 1, opacity: 1, duration: 0.28, ease: 'back.out(1.8)', clearProps: 'transform,opacity' },
      );
    }
    return () => {
      tween.kill();
    };
  }, [loading, activeDate, filter, deptFilter, query]);

  // GSAP: Row highlight pulse + avatar elastic pop on single or bulk attendance toggle
  useEffect(() => {
    const action = lastActionRef.current;
    if (!action || !tbodyRef.current || prefersReducedMotion()) return;
    lastActionRef.current = null;
    ensureGsapRegistered();

    const isDark = document.documentElement.classList.contains('dark');
    const flashColor =
      action.kind === 'absent'
        ? isDark
          ? 'rgba(220, 38, 38, 0.22)'
          : 'rgba(254, 226, 226, 0.95)'
        : isDark
          ? 'rgba(211, 232, 16, 0.22)'
          : 'rgba(211, 232, 16, 0.36)';

    const targetRows: HTMLTableRowElement[] = [];
    action.memberIds.forEach((id) => {
      const row = tbodyRef.current?.querySelector<HTMLTableRowElement>(`tr[data-member-id="${id}"]`);
      if (row) targetRows.push(row);
    });
    if (targetRows.length === 0) return;

    if (action.kind === 'bulk') {
      const step = Math.min(0.055, 0.55 / targetRows.length);
      gsap.fromTo(
        targetRows,
        { backgroundColor: flashColor, scale: 0.992 },
        {
          backgroundColor: 'rgba(0,0,0,0)',
          scale: 1,
          duration: 0.72,
          stagger: step,
          ease: 'power2.out',
          clearProps: 'backgroundColor,transform',
        },
      );
      targetRows.forEach((row, idx) => {
        const avatar = row.querySelector<HTMLElement>('[data-gsap="att-avatar"]');
        if (avatar) {
          gsap.fromTo(
            avatar,
            { scale: 0.65, rotate: -14 },
            {
              scale: 1,
              rotate: 0,
              duration: 0.5,
              delay: idx * step,
              ease: 'back.out(2.2)',
              clearProps: 'transform',
            },
          );
        }
      });
    } else {
      const row = targetRows[0];
      gsap.fromTo(
        row,
        { backgroundColor: flashColor },
        {
          backgroundColor: 'rgba(0,0,0,0)',
          duration: 0.85,
          ease: 'power2.out',
          clearProps: 'backgroundColor',
        },
      );
      const avatar = row.querySelector<HTMLElement>('[data-gsap="att-avatar"]');
      if (avatar) {
        gsap.fromTo(
          avatar,
          { scale: 0.6, rotate: action.kind === 'present' ? -18 : 14 },
          { scale: 1, rotate: 0, duration: 0.52, ease: 'back.out(2.4)', clearProps: 'transform' },
        );
      }
      const badge = row.querySelector<HTMLElement>('[data-gsap="att-status"]');
      if (badge) {
        gsap.fromTo(
          badge,
          { y: -6, opacity: 0.35, scale: 0.9 },
          { y: 0, opacity: 1, scale: 1, duration: 0.38, ease: 'back.out(1.8)', clearProps: 'transform,opacity' },
        );
      }
    }
  }, [visits, explicitAbsentIds]);

  // GSAP: Smooth expand animation for collapsible audit log drawer
  useEffect(() => {
    if (!showLog || !logWrapRef.current || prefersReducedMotion()) return;
    ensureGsapRegistered();
    const wrap = logWrapRef.current;
    const rows = Array.from(wrap.querySelectorAll<HTMLTableRowElement>('tbody tr'));
    const ctx = gsap.context(() => {
      gsap.fromTo(
        wrap,
        { height: 0, opacity: 0 },
        { height: 'auto', opacity: 1, duration: 0.36, ease: 'power2.out', clearProps: 'height,opacity' },
      );
      if (rows.length > 0) {
        gsap.from(rows, {
          y: 10,
          opacity: 0,
          duration: 0.32,
          stagger: Math.min(0.03, 0.25 / rows.length),
          delay: 0.08,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
      }
    }, wrap);
    return () => ctx.revert();
  }, [showLog]);

  return (
    <WorkspaceShell title="الحضور" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div ref={pageWrapRef} className="space-y-5">
        {/* Page Header with Day Stepper & Export */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl md:text-[28px] font-bold">الحضور اليومي</h1>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                  isViewingToday
                    ? 'bg-[var(--brand)] text-[var(--on-brand)]'
                    : 'bg-[var(--warm)] text-[var(--muted)] border border-[var(--border)]'
                }`}
              >
                {isViewingToday ? 'النهارده' : 'يوم فات'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented Date Stepper */}
            <div className="inline-flex items-center rounded-xl border border-[var(--border)] bg-[var(--paper)] p-1 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <button
                type="button"
                onClick={() => stepDay(-1)}
                title="اليوم اللي فات"
                aria-label="اليوم اللي فات"
                className="h-9 px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold hover:bg-[var(--warm)] active:scale-95 transition"
              >
                <ChevronRight className="w-4 h-4" />
                <span className="hidden sm:inline">اللي فات</span>
              </button>

              <input
                type="date"
                value={activeDate}
                max={effectiveTodayCairo || undefined}
                onChange={(e) => goToDate(e.target.value)}
                aria-label="تاريخ كشف الحضور"
                className="h-9 px-2.5 bg-transparent text-xs font-semibold tabular-nums text-center focus:outline-none border-x border-[var(--border)] mx-0.5"
              />

              <button
                type="button"
                disabled={isNextDisabled}
                onClick={() => stepDay(1)}
                title="اليوم اللي بعده"
                aria-label="اليوم اللي بعده"
                className="h-9 px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold hover:bg-[var(--warm)] active:scale-95 transition disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <span className="hidden sm:inline">اللي بعده</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>

            {!isViewingToday && (
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="h-11 px-3.5 rounded-xl bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] text-xs font-bold hover:opacity-90 active:scale-[0.98] transition"
              >
                ارجع للنهارده
              </button>
            )}

            <PdfExportButton
              targetRef={pdfRef}
              fileName={`qowwa-attendance-${activeDate || 'today'}.pdf`}
              label="تحميل PDF"
              disabled={loading || filteredRoster.length === 0}
              className="!h-11 !w-11 !min-h-[44px] !rounded-xl"
              meta={{
                title: 'كشف الحضور والغياب اليومي',
                subtitle: `حضر ${counts.present}${counts.unmarked > 0 ? ` · لسه ${counts.unmarked}` : ''} · غائب ${counts.absent} · موقوف ${counts.blocked} (نسبة الحضور ${attendancePct}%)`,
                categoryLabel: 'كشف حضور رسمي',
                gymName: ctx?.tenant.name,
                periodLabel: activeDate ? formatArabicDate(activeDate) : undefined,
                preparedBy: role === 'owner' ? 'صاحب الجيم' : role === 'trainer' ? 'المدرب' : 'الاستقبال',
              }}
              onSuccess={(message) => setToast({ type: 'success', message })}
              onError={(message) => setToast({ type: 'error', message })}
            />

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredRoster.length === 0}
              title="تصدير كشف اليوم CSV"
              aria-label="تصدير كشف اليوم CSV"
              className="h-11 w-11 rounded-xl border border-[#0F766E]/25 bg-[#F0FDFA] hover:bg-[#CCFBF1] text-[#0F766E] dark:bg-[#0F2A28] dark:border-[#2DD4BF]/35 dark:text-[#5EEAD4] inline-flex items-center justify-center transition-colors active:scale-90 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span className="px-1.5 py-0.5 rounded bg-[#0F766E] text-white text-[9px] font-black tracking-tight leading-none">
                CSV
              </span>
            </button>

            <button
              type="button"
              onClick={() => loadData()}
              aria-label="تحديث القائمة"
              title="تحديث القائمة"
              className={`${secondaryBtnClass} !h-11 !min-h-[44px] !px-3`}
            >
              <LordIconBadge
                name="refresh"
                className="w-5 h-5"
                trigger={loading ? 'loop' : 'hover'}
                target="button"
              />
            </button>
          </div>
        </div>

        <div ref={pdfRef} className="space-y-5">
        {/* 4 Live KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div data-gsap="att-kpi" className="bg-[var(--paper)] dark:bg-[var(--revenue-card)] border border-[var(--border)] dark:border-white/10 rounded-2xl p-5 flex flex-col justify-between hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
            <div>
              <div className="flex items-center justify-between min-h-[24px] text-[var(--muted)] dark:text-white/75 text-xs font-medium">
                <span>حضر {isViewingToday ? 'النهارده' : 'اليوم ده'}</span>
                <LordIconBadge name="check" className="w-6 h-6" tone="success" target="[data-gsap='att-kpi']" />
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <p ref={presentNumRef} className="text-3xl font-bold tabular-nums text-[#1D5421] dark:text-[var(--brand)]">{counts.present}</p>
                <span ref={pctNumRef} className="text-xs font-bold tabular-nums text-[#1D5421] dark:text-white/80">
                  {attendancePct}%
                </span>
              </div>
            </div>
            <div className="mt-3 h-1.5 rounded-full bg-[#E5F2DC] dark:bg-white/15 overflow-hidden">
              <div
                ref={progressFillRef}
                className="h-full rounded-full bg-[#1D5421] dark:bg-[var(--brand)]"
                style={{ width: `${attendancePct}%` }}
              />
            </div>
          </div>

          <div data-gsap="att-kpi" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
            <div className="flex items-center justify-between min-h-[24px] text-[var(--muted)] text-xs font-medium">
              <span>لسه ما اتسجّلش</span>
              <LordIconBadge name="clock" className="w-6 h-6" tone="muted" target="[data-gsap='att-kpi']" />
            </div>
            <p ref={unmarkedNumRef} className="mt-3 text-3xl font-bold tabular-nums">{counts.unmarked}</p>
          </div>

          <div data-gsap="att-kpi" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
            <div className="flex items-center justify-between min-h-[24px] text-[var(--muted)] text-xs font-medium">
              <span>غائب</span>
              <LordIconBadge name="users" className="w-6 h-6" tone="amber" target="[data-gsap='att-kpi']" />
            </div>
            <p ref={absentNumRef} className="mt-3 text-3xl font-bold tabular-nums">{counts.absent}</p>
          </div>

          <div data-gsap="att-kpi" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
            <div className="flex items-center justify-between min-h-[24px] text-[var(--muted)] text-xs font-medium">
              <span>موقوف</span>
              <LordIconBadge name="alert" className="w-6 h-6" tone="danger" target="[data-gsap='att-kpi']" />
            </div>
            <p ref={blockedNumRef} className="mt-3 text-3xl font-bold tabular-nums text-[var(--danger)]">{counts.blocked}</p>
          </div>
        </div>

        {error && <ErrorBanner message={error} onRetry={() => loadData()} />}

        {/* Main Full-Roster Table Card */}
        <div ref={tableCardRef} className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
          {/* Toolbar */}
          <div data-pdf-ignore="true" className="p-4 border-b border-[var(--border)] space-y-3">
            <div className="flex flex-col xl:flex-row xl:items-center gap-3">
              <div className="relative flex-1 group">
                <Search className="w-4 h-4 text-[var(--muted)] group-focus-within:text-[var(--text)] dark:group-focus-within:text-[var(--brand)] transition-colors absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="دوّر بالاسم أو رقم الموبايل..."
                  className={`${inputClass} pr-10 !h-10 !min-h-[40px]`}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value as DeptFilter)}
                  aria-label="فلتر بالقسم"
                  className="h-10 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs font-semibold focus:outline-none focus:border-[var(--ink)] focus:ring-[3px] focus:ring-[var(--brand)]/35 dark:focus:border-[var(--brand)] dark:focus:ring-[var(--brand)]/20"
                >
                  <option value="all">كل الأقسام</option>
                  <option value="men">رجالة</option>
                  <option value="women">ستات</option>
                </select>

                <button
                  ref={bulkBtnRef}
                  type="button"
                  disabled={bulkBusy || eligibleAbsentIds.length === 0 || loading}
                  onClick={handleBulkMarkPresent}
                  className="h-10 px-4 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-xs font-bold hover:brightness-95 active:scale-[0.98] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {bulkBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <LordIconBadge name="check" className="w-5 h-5" tone="on-brand" trigger="loop-on-hover" target="button" />
                  )}
                  <span>
                    {bulkBusy
                      ? 'بنحضّر الكل...'
                      : eligibleAbsentIds.length > 0
                        ? `حضّر الكل (${eligibleAbsentIds.length})`
                        : 'الكل حضروا تمام'}
                  </span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {filterTabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setFilter(t.key)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors duration-200 whitespace-nowrap active:scale-95 ${
                      filter === t.key
                        ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] shadow-sm'
                        : 'bg-[var(--warm)] text-[var(--text)] hover:bg-[var(--row-hover)] border border-[var(--border)]'
                    }`}
                  >
                    <span>{t.label}</span>
                    <span className="tabular-nums opacity-80">{t.count}</span>
                  </button>
                ))}
              </div>

              <span ref={filteredBadgeRef} className="inline-block text-[11px] text-[var(--muted)] tabular-nums">
                معروض {filteredRoster.length} من {roster.length}
              </span>
            </div>
          </div>

          {/* Table */}
          {loading ? (
            <div className="p-5">
              <SkeletonRows rows={6} cols={6} />
            </div>
          ) : roster.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="لسه مفيش مشتركين في الجيم"
                description="ضيف مشتركين الأول من صفحة المشتركين عشان يظهروا كلهم هنا."
              />
            </div>
          ) : filteredRoster.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="مفيش نتائج بنفس البحث"
                description="جرّب تغيّر البحث أو دوس على الكل عشان تشوف الجميع."
                actionLabel="شوف الكل"
                onAction={() => {
                  setQuery('');
                  setFilter('all');
                  setDeptFilter('all');
                }}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm text-start border-collapse">
                <thead>
                  <tr className="bg-[var(--warm)] border-b border-[var(--border)] text-[11px] font-bold text-[var(--muted)]">
                    <th className="py-3 px-4 text-start w-12">#</th>
                    <th className="py-3 px-4 text-start">المشترك</th>
                    <th className="py-3 px-4 text-start">القسم</th>
                    <th className="py-3 px-4 text-start">الباقة</th>
                    <th className="py-3 px-4 text-start">حالة الاشتراك</th>
                    <th className="py-3 px-4 text-start">
                      حضور <span className="tabular-nums">{activeDate}</span>
                    </th>
                    <th className="py-3 px-4 text-center w-[210px]">حاضر / غياب</th>
                  </tr>
                </thead>
                <tbody ref={tbodyRef} className="divide-y divide-[var(--border)]">
                  {filteredRoster.map((m, idx) => {
                    const visit = validVisitByMember.get(m.id);
                    const status = getMemberStatus(m);
                    const canEnter = isEligibleForAttendance(m.coverageState);
                    const isBusy = busyMemberId === m.id;
                    const isPresent = status === 'present';
                    const isAbsent = status === 'absent';
                    const isAutoAbsent = isAbsent && isPastDay && !explicitAbsentSet.has(m.id);

                    return (
                      <tr
                        key={m.id}
                        data-member-id={m.id}
                        className={`transition-colors ${
                          isPresent
                            ? 'bg-[#F4FAEE]/75 hover:bg-[#EAF5DF] dark:bg-[#142215]/70 dark:hover:bg-[#192B1B]'
                            : !canEnter
                              ? 'bg-[var(--warm)]/35 hover:bg-[var(--row-hover)]'
                              : 'hover:bg-[var(--row-hover)]'
                        }`}
                      >
                        {/* Row # */}
                        <td className="py-3.5 px-4 text-xs text-[var(--muted)] tabular-nums font-medium">
                          {idx + 1}
                        </td>

                        {/* Member Name + Phone */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              data-gsap="att-avatar"
                              className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                                isPresent
                                  ? 'bg-[#1D5421] text-white dark:bg-[#9BE3A0] dark:text-[#0F2411]'
                                  : canEnter
                                    ? 'bg-[var(--ink)] text-[var(--brand)] dark:border dark:border-[var(--brand)]/35'
                                    : 'bg-[var(--border)] text-[var(--muted)]'
                              }`}
                            >
                              {isPresent ? <CheckCircle2 className="w-4 h-4" /> : initialsOf(m.displayName)}
                            </div>
                            <div className="min-w-0">
                              <Link
                                to={`/app/${tenantSlug}/members/${m.id}`}
                                className="font-bold text-sm hover:underline block truncate"
                              >
                                {m.displayName}
                              </Link>
                              <p className="text-[11px] text-[var(--muted)] mt-0.5">
                                {m.phoneE164 ? (
                                  <bdi dir="ltr" className="tabular-nums">{m.phoneE164}</bdi>
                                ) : (
                                  'من غير رقم'
                                )}
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* Department */}
                        <td className="py-3.5 px-4 text-xs font-medium text-[var(--text)] whitespace-nowrap">
                          {DEPARTMENT_LABELS[m.department] ?? m.department}
                        </td>

                        {/* Plan + End Date */}
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <p className="text-xs font-semibold text-[var(--text)]">
                            {m.planName ?? 'من غير باقة'}
                          </p>
                          {m.endsOn && (
                            <p className="text-[11px] text-[var(--muted)] tabular-nums mt-0.5">
                              لحد {formatArabicDate(m.endsOn)}
                            </p>
                          )}
                        </td>

                        {/* Coverage Status */}
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <StatusBadge state={m.coverageState} />
                        </td>

                        {/* Attendance Status for Selected Date */}
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div data-gsap="att-status" className="inline-flex">
                            {visit ? (
                              <div className="inline-flex flex-col">
                                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D5421] dark:text-[#9BE3A0]">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>حاضر</span>
                                </span>
                                <span className="text-[10px] text-[var(--muted)] tabular-nums mt-0.5">
                                  اتسجّل {formatCairoTimeOnly(visit.checkedInAt)}
                                </span>
                              </div>
                            ) : status === 'unmarked' ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[var(--warm)] text-[var(--muted)] border border-[var(--border)]">
                                <Clock className="w-3.5 h-3.5 shrink-0" />
                                <span>لسه</span>
                              </span>
                            ) : isAbsent ? (
                              <div className="inline-flex flex-col items-start">
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-300">
                                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>غائب</span>
                                </span>
                                {isAutoAbsent && (
                                  <span className="text-[10px] text-[var(--muted)] mt-0.5 pr-1">
                                    غياب تلقائي
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--danger)]">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>{blockedReasonOf(m.coverageState)}</span>
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 1-Click Present / Absent Toggle */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-center">
                            {canEnter || visit ? (
                              <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--canvas)] p-0.5 gap-0.5">
                                <button
                                  type="button"
                                  disabled={isBusy || isPresent}
                                  onClick={() => handleMarkPresent(m)}
                                  className={`h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1 transition active:scale-95 ${
                                    isPresent
                                      ? 'bg-[#1D5421] text-white dark:bg-[#9BE3A0] dark:text-[#0F2411] shadow-sm cursor-default'
                                      : 'text-[var(--muted)] hover:text-[#1D5421] hover:bg-[#E5F2DC] dark:hover:text-[#9BE3A0] dark:hover:bg-[#1B331D]'
                                  } disabled:opacity-90`}
                                >
                                  {isBusy && busyAction === 'present' ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  )}
                                  <span>حاضر</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isBusy || isAbsent || (isPresent && !canUndoAttendance)}
                                  onClick={() => handleMarkAbsent(m, visit)}
                                  title={
                                    isPresent && !canUndoAttendance
                                      ? 'متاح لصاحب الجيم والاستقبال بس'
                                      : isAbsent
                                        ? isAutoAbsent
                                          ? 'غياب تلقائي بعد ما اليوم خلص'
                                          : 'اتسجّل غائب'
                                        : 'سجّل غياب'
                                  }
                                  className={`h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1 transition active:scale-95 ${
                                    isAbsent
                                      ? 'bg-[var(--danger)]/15 text-[var(--danger)] cursor-default'
                                      : 'text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger)]/10'
                                  } disabled:cursor-not-allowed ${isPresent && !canUndoAttendance ? 'opacity-40' : ''}`}
                                >
                                  {isBusy && busyAction === 'absent' ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <XCircle className="w-3.5 h-3.5" />
                                  )}
                                  <span>غياب</span>
                                </button>
                              </div>
                            ) : (
                              <Link
                                to={`/app/${tenantSlug}/members/${m.id}`}
                                className="inline-flex items-center gap-1 h-8 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs font-semibold text-[var(--text)] hover:bg-[var(--warm)] transition whitespace-nowrap"
                              >
                                <span>جدّد / ملفه</span>
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        </div>

        {/* Collapsible Audit Log for Selected Date */}
        {visits.length > 0 && (
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowLog((prev) => !prev)}
              className="w-full px-5 py-3.5 flex items-center justify-between text-start hover:bg-[var(--warm)]/50 transition-colors"
            >
              <span className="inline-flex items-center gap-2 text-sm font-bold">
                <History className="w-4 h-4 text-[var(--muted)]" />
                <span>سجل الحركات ليوم {activeDate} ({visits.length})</span>
              </span>
              <span className="text-xs font-semibold text-[var(--muted)]">
                {showLog ? 'خبّي' : 'شوف السجل'}
              </span>
            </button>

            {showLog && (
              <div ref={logWrapRef} className="overflow-x-auto overflow-y-hidden border-t border-[var(--border)]">
                <table className="w-full text-sm text-start">
                  <thead className="bg-[var(--warm)] border-b border-[var(--border)] text-xs text-[var(--muted)]">
                    <tr>
                      <th className="py-2.5 px-4 text-start font-semibold">المشترك</th>
                      <th className="py-2.5 px-4 text-start font-semibold">الباقة</th>
                      <th className="py-2.5 px-4 text-start font-semibold">الوقت</th>
                      <th className="py-2.5 px-4 text-start font-semibold">الحالة</th>
                      {canUndoAttendance && <th className="py-2.5 px-4 text-start font-semibold">إجراء</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {visits.map((v) => (
                      <tr key={v.id} className="hover:bg-[var(--row-hover)] transition-colors">
                        <td className="py-2.5 px-4 font-semibold">
                          <Link to={`/app/${tenantSlug}/members/${v.memberId}`} className="hover:underline">
                            {v.memberName}
                          </Link>
                        </td>
                        <td className="py-2.5 px-4 text-xs text-[var(--muted)]">{v.planName}</td>
                        <td className="py-2.5 px-4 text-xs tabular-nums">{formatArabicDateTime(v.checkedInAt)}</td>
                        <td className="py-2.5 px-4 text-xs">
                          {v.state === 'valid' ? (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#E5F2DC] text-[#1D5421] dark:bg-[#1B331D] dark:text-[#9BE3A0] font-semibold">
                              حاضر (ساري)
                            </span>
                          ) : (
                            <span className="text-[var(--danger)] font-medium">
                              ملغي ({v.voidReason || 'من غير سبب'})
                            </span>
                          )}
                        </td>
                        {canUndoAttendance && (
                          <td className="py-2.5 px-4">
                            {v.state === 'valid' && (
                              <button
                                type="button"
                                onClick={() => setVoidVisit(v)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--danger)] hover:underline"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>الغي بسبب</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(voidVisit)}
        onClose={() => setVoidVisit(null)}
        title={`الغي حضور: ${voidVisit?.memberName ?? ''}`}
      >
        <form onSubmit={handleVoidWithReason} className="space-y-4">
          <div>
            <label className={labelClass}>ليه بتلغيه؟ *</label>
            <input
              required
              minLength={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="مثلاً: اتسجّل بالغلط"
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setVoidVisit(null)} className={secondaryBtnClass}>
              رجوع
            </button>
            <button
              type="submit"
              disabled={voidSaving}
              className="min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold disabled:opacity-50"
            >
              {voidSaving ? 'بنلغي...' : 'أكّد الإلغاء'}
            </button>
          </div>
        </form>
      </Modal>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}
