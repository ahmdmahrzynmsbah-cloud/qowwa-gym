import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  TrendingUp,
  ArrowUpLeft,
  Database,
  BellRing,
  RefreshCw,
  MessageCircle,
} from 'lucide-react';
import { LordIconBadge } from '../components/LordIconBadge.tsx';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { WorkspaceShell } from '../components/WorkspaceShell.tsx';
import {
  EmptyState,
  ErrorBanner,
  Modal,
  SkeletonRows,
  Toast,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../components/UiPrimitives.tsx';
import { useTenantContext } from '../hooks/useTenantContext.ts';
import { authFetch, readApiJson } from '../lib/firebase.ts';
import { formatPiastresToEgp } from '../domain/money.ts';
import { formatArabicDateTime } from '../domain/cairo.ts';
import { animateCounter, ensureGsapRegistered, gsap, prefersReducedMotion } from '../lib/gsap-motion.ts';

interface DashboardResponse {
  snapshotDate: string;
  canSeeFinancials: boolean;
  kpis: {
    activeMembers: number;
    monthRevenueCents: string;
    todayAttendance: number;
    totalOutstandingCents: string;
  };
  legend: {
    active: number;
    expiring: number;
    frozen: number;
    expired: number;
    scheduled: number;
    none: number;
  };
  revenueSeries: Array<{ month: string; label: string; revenueEgp: number; revenueCents: string }>;
  subscriptionsSeries: Array<{ month: string; label: string; newCount: number; renewedCount: number }>;
  expiringTotal?: number;
  expiringSoon: Array<{
    memberId: string;
    displayName: string;
    phoneE164: string | null;
    planName: string;
    endsOn: string;
    daysLeft: number;
  }>;
  recentlyExpired: Array<{
    memberId: string;
    displayName: string;
    phoneE164: string | null;
    planName: string;
    endsOn: string;
    daysAgo: number;
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    entityType: string;
    occurredAt: string;
  }>;
  hasData: boolean;
}

interface PlanOption {
  id: string;
  name: string;
  priceCents: string;
  durationCount: number;
  durationUnit: string;
  availableForNew: boolean;
}

const AUDIT_LABELS: Record<string, string> = {
  'tenant.created': 'عمل الجيم',
  'member.created': 'مشترك جديد انضاف',
  'member.deleted': 'مشترك اتحذف نهائي',
  'plan.created': 'باقة جديدة انضافت',
  'subscription.renewed': 'تجديد اشتراك',
  'subscription.frozen': 'تجميد اشتراك',
  'payment.collected': 'تحصيل فلوس',
  'payment.refunded': 'استرداد فلوس',
  'attendance.marked_absent': 'تسجيل غياب مشترك',
  'staff.invited': 'دعوة مدرب أو موظف',
  'staff.invite_accepted': 'انضمام مدرب أو موظف للجيم',
  'staff.invite_revoked': 'إلغاء دعوة موظف',
  'staff.updated': 'تعديل صلاحيات موظف',
  'staff.removed': 'حذف موظف من الفريق',
  'trainer_session.created': 'إضافة حصة لمدرب',
  'trainer_session.updated': 'تعديل حصة في جدول المدربين',
  'trainer_session.deleted': 'حذف حصة من جدول المدربين',
  'saas.order_created': 'طلب اشتراك جديد للمنصة',
  'saas.receipt_submitted': 'رفع إيصال التحويل',
  'saas.receipt_verified': 'فحص إيصال التحويل',
  'saas.order_approved': 'اعتماد الدفع وتفعيل الجيم',
  'saas.order_auto_approved': 'تفعيل الجيم تلقائي بعد مطابقة الإيصال',
  'saas.order_rejected': 'رفض إيصال التحويل',
  'saas.order_auto_rejected': 'رفض الإيصال تلقائي',
};

export function DashboardPage() {
  const { tenantSlug, ctx, role, permissions, can, branches, todayCairo } = useTenantContext();
  const [branchId, setBranchId] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [syncingAlerts, setSyncingAlerts] = useState(false);
  const [showAllExpiring, setShowAllExpiring] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Quick Add Member modal state
  const [addOpen, setAddOpen] = useState(false);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [form, setForm] = useState({
    displayName: '',
    phone: '',
    department: 'men' as 'men' | 'women' | 'unspecified',
    planId: '',
    initialPaymentEgp: '',
    paymentMethod: 'cash' as 'cash' | 'card' | 'bank_transfer' | 'mobile_wallet',
    paymentReference: '',
  });
  // All Activity full-page state
  const [activityOpen, setActivityOpen] = useState(false);
  const [allActivity, setAllActivity] = useState<DashboardResponse['recentActivity']>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);

  const openAllActivity = async () => {
    setActivityOpen(true);
    setActivityLoading(true);
    setActivityError(null);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/activity?limit=150`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل سجل النشاط.');
      setAllActivity(json.activity ?? []);
    } catch (err: any) {
      setActivityError(err?.message ?? 'في مشكلة في الاتصال بالسيرفر.');
    } finally {
      setActivityLoading(false);
    }
  };

  const loadDashboard = async () => {
    if (!tenantSlug) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (branchId) qs.set('branchId', branchId);
      if (dateFilter) qs.set('date', dateFilter);
      const res = await authFetch(`/api/app/${tenantSlug}/dashboard?${qs.toString()}`);
      const json = await readApiJson<DashboardResponse & { error?: string }>(res, 'معرفناش نحمّل الرئيسية.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل الرئيسية.');
      setData(json);
      if (can('viewNotifications')) {
        window.setTimeout(() => {
          window.dispatchEvent(new Event('qowwa:notifications-updated'));
        }, 700);
      }
    } catch (err: any) {
      setError(err?.message ?? 'في مشكلة في الاتصال بالسيرفر.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [tenantSlug, branchId, dateFilter]);

  const openQuickAdd = async () => {
    setAddOpen(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/plans`);
      if (res.ok) {
        const json = await res.json();
        setPlans((json.plans ?? []).filter((p: PlanOption) => p.availableForNew));
      }
    } catch {
      // ignore
    }
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/seed-demo`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش ننزّل بيانات تجريبية.');
      setToast({ type: 'success', message: `نزّلنا ${json.count} مشتركين للتجربة.` });
      await loadDashboard();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSeeding(false);
    }
  };

  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/members`, {
        method: 'POST',
        body: JSON.stringify({
          displayName: form.displayName,
          phone: form.phone || null,
          department: form.department,
          branchId: branchId || branches[0]?.id,
          planId: form.planId || null,
          startsOn: todayCairo || undefined,
          initialPaymentEgp: form.initialPaymentEgp || null,
          paymentMethod: form.paymentMethod,
          paymentReference: form.paymentReference || null,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نضيف المشترك.');
      setToast({
        type: 'success',
        message: json.duplicateWarning ? `ضفناه تمام. ${json.duplicateWarning}` : 'المشترك انضاف تمام.',
      });
      setAddOpen(false);
      setForm({
        displayName: '',
        phone: '',
        department: 'men',
        planId: '',
        initialPaymentEgp: '',
        paymentMethod: 'cash',
        paymentReference: '',
      });
      await loadDashboard();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نحفظ البيانات.' });
    } finally {
      setSaving(false);
    }
  };

  const legendItems = data
    ? [
        { label: 'شغّال', count: data.legend.active, dot: 'bg-[#2E7D32]' },
        { label: 'قرّب يخلص', count: data.legend.expiring, dot: 'bg-[#C4820E]' },
        { label: 'متجمّد', count: data.legend.frozen, dot: 'bg-[#2B6CB0]' },
        { label: 'خلص', count: data.legend.expired, dot: 'bg-[var(--danger)]' },
        { label: 'متجدول', count: data.legend.scheduled, dot: 'bg-[#94A50C]' },
        { label: 'من غير باقة', count: data.legend.none, dot: 'bg-[#7A8273]' },
      ]
    : [];

  const dashRef = useRef<HTMLDivElement>(null);
  const activeCountRef = useRef<HTMLParagraphElement>(null);
  const attendanceCountRef = useRef<HTMLParagraphElement>(null);
  const expiringCountRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (loading || !data?.hasData || !dashRef.current || prefersReducedMotion()) return;
    ensureGsapRegistered();
    const ctx = gsap.context(() => {
      gsap.from('[data-gsap="dash-kpi"]', {
        y: 22,
        opacity: 0,
        scale: 0.97,
        duration: 0.55,
        stagger: 0.08,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });
      gsap.from('[data-gsap="dash-panel"]', {
        y: 20,
        opacity: 0,
        duration: 0.6,
        stagger: 0.1,
        delay: 0.18,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      });
      if (activeCountRef.current) {
        animateCounter(activeCountRef.current, data.kpis.activeMembers, { duration: 0.9 });
      }
      if (attendanceCountRef.current) {
        animateCounter(attendanceCountRef.current, data.kpis.todayAttendance, { duration: 0.85 });
      }
      if (expiringCountRef.current) {
        animateCounter(expiringCountRef.current, data.legend.expiring, { duration: 0.85 });
      }
    }, dashRef);
    return () => ctx.revert();
  }, [loading, data]);

  return (
    <WorkspaceShell title="الرئيسية" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div ref={dashRef} className="space-y-6">
        {/* Header & Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <h1 className="text-2xl md:text-[28px] font-bold tracking-normal">الرئيسية</h1>
          <div className="flex flex-wrap items-center gap-2.5">
            {branches.length > 1 && (
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="h-11 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm"
                aria-label="فلتر بالفرع"
              >
                <option value="">كل الفروع</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              aria-label="تاريخ التقرير"
              className="h-11 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm"
            />
            {can('manageMembers') && (
              <button type="button" onClick={openQuickAdd} className={primaryBtnClass}>
                <LordIconBadge name="users" className="w-5 h-5" tone="on-brand" target="button" />
                <span>ضيف مشترك</span>
              </button>
            )}
          </div>
        </div>

        {error && <ErrorBanner message={error} onRetry={loadDashboard} />}

        {loading && !data ? (
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6">
            <SkeletonRows rows={6} cols={4} />
          </div>
        ) : data && !data.hasData ? (
          <div className="space-y-4">
            <EmptyState
              title="لسه مفيش مشتركين في الجيم"
              description="ضيف أول مشترك بنفسك، أو نزّل بيانات تجريبية تشوف بيها الرسومات والتقارير على طول."
              actionLabel={can('manageMembers') ? 'ضيف أول مشترك' : undefined}
              onAction={can('manageMembers') ? openQuickAdd : undefined}
            />
            {role === 'owner' && (
              <div className="flex justify-center">
                <button type="button" onClick={handleSeedDemo} disabled={seeding} className={secondaryBtnClass}>
                  <Database className="w-4 h-4" />
                  <span>{seeding ? 'بنحمّل البيانات...' : 'نزّل بيانات تجريبية (8 مشتركين)'}</span>
                </button>
              </div>
            )}
          </div>
        ) : data ? (
          <>
            {/* KPI Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div data-gsap="dash-kpi" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col justify-between hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
                <div className="flex items-center justify-between min-h-[28px] text-[var(--muted)] text-xs font-medium">
                  <span>المشتركين الشغّالين</span>
                  <LordIconBadge name="users" className="w-6 h-6" target="[data-gsap='dash-kpi']" />
                </div>
                <p ref={activeCountRef} className="mt-3 text-3xl font-bold tabular-nums">{data.kpis.activeMembers}</p>
              </div>

              {data.canSeeFinancials ? (
                <div data-gsap="dash-kpi" className="bg-[var(--paper)] dark:bg-[var(--revenue-card)] border border-[var(--border)] dark:border-white/10 rounded-2xl p-5 flex flex-col justify-between hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
                  <div className="flex items-center justify-between min-h-[28px] text-[var(--muted)] dark:text-white/75 text-xs font-medium">
                    <span>دخل الشهر</span>
                    <img
                      src="/assets/aistudio/wired-lineal-298-coins-hover-jump_bc1b5422.gif"
                      alt=""
                      aria-hidden="true"
                      className="w-7 h-7 object-contain shrink-0"
                    />
                  </div>
                  <p className="mt-3 text-3xl font-bold tabular-nums text-[#1D5421] dark:text-[var(--brand)]">
                    <bdi dir="ltr">{formatPiastresToEgp(data.kpis.monthRevenueCents)}</bdi>
                  </p>
                </div>
              ) : (
                <div data-gsap="dash-kpi" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col justify-between hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
                  <div className="flex items-center justify-between min-h-[28px] text-[var(--muted)] text-xs font-medium">
                    <span>قرّب يخلص</span>
                    <LordIconBadge name="clock" className="w-6 h-6" target="[data-gsap='dash-kpi']" />
                  </div>
                  <p ref={expiringCountRef} className="mt-3 text-3xl font-bold tabular-nums">{data.legend.expiring}</p>
                </div>
              )}

              <div data-gsap="dash-kpi" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col justify-between hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
                <div className="flex items-center justify-between min-h-[28px] text-[var(--muted)] text-xs font-medium">
                  <span>حضور النهارده</span>
                  <LordIconBadge name="check" className="w-6 h-6" target="[data-gsap='dash-kpi']" />
                </div>
                <p ref={attendanceCountRef} className="mt-3 text-3xl font-bold tabular-nums">{data.kpis.todayAttendance}</p>
              </div>

              {data.canSeeFinancials && (
                <div data-gsap="dash-kpi" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col justify-between hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
                  <div className="flex items-center justify-between min-h-[28px] text-[var(--muted)] text-xs font-medium">
                    <span>فلوس لسه ليك</span>
                    <LordIconBadge name="alert" className="w-6 h-6" tone="danger" target="[data-gsap='dash-kpi']" />
                  </div>
                  <p className="mt-3 text-3xl font-bold tabular-nums text-[var(--danger)]">
                    <bdi dir="ltr">{formatPiastresToEgp(data.kpis.totalOutstandingCents)}</bdi>
                  </p>
                </div>
              )}
            </div>

            {/* Automatic Weekly Expiring-Subscription Alert Panel for Supervisors */}
            {can('viewNotifications') && data.expiringSoon.length > 0 && (() => {
              const totalExpiring = data.expiringTotal ?? data.expiringSoon.length;
              const itemsToShow = showAllExpiring ? data.expiringSoon : data.expiringSoon.slice(0, 5);
              const headingText =
                totalExpiring === 1
                  ? 'تنبيه تلقائي: في اشتراك هيخلص خلال الأسبوع الجاي'
                  : totalExpiring === 2
                    ? 'تنبيه تلقائي: في اشتراكين هيخلصوا خلال الأسبوع الجاي'
                    : `تنبيه تلقائي: ${totalExpiring} اشتراكات هتخلص خلال الأسبوع الجاي`;

              const buildWhatsappUrl = (phone: string, name: string, planName: string, endsOn: string, daysLeft: number) => {
                const digits = phone.replace(/\D/g, '');
                const timing =
                  daysLeft <= 0 ? 'النهارده' : daysLeft === 1 ? 'بكرة' : `خلال ${daysLeft} أيام`;
                const text = `أهلاً يا ${name}، بنفكّرك إن اشتراكك في ${ctx?.tenant.name ?? 'الجيم'} (${planName}) هيخلص ${timing} (${endsOn}). تحب نجدّدلك قبل ما يخلص؟`;
                return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
              };

              const handleSyncAlerts = async () => {
                setSyncingAlerts(true);
                try {
                  const res = await authFetch(`/api/app/${tenantSlug}/notifications/generate`, { method: 'POST' });
                  const json = await readApiJson<{ created?: number; expiringCount?: number; error?: string }>(
                    res,
                    'معرفناش نحدّث التنبيهات.',
                  );
                  if (!res.ok) throw new Error(json.error ?? 'معرفناش نحدّث التنبيهات.');
                  window.dispatchEvent(new Event('qowwa:notifications-updated'));
                  setToast({
                    type: 'success',
                    message:
                      (json.created ?? 0) > 0
                        ? `تمام، بعتنا ${json.created} تنبيه جديد لجرس الإشعارات للمشرفين.`
                        : 'كل تنبيهات الأسبوع الجاي متحدثة ومبعوتة بالفعل.',
                  });
                } catch (err: any) {
                  setToast({ type: 'error', message: err?.message ?? 'معرفناش نحدّث التنبيهات.' });
                } finally {
                  setSyncingAlerts(false);
                }
              };

              return (
                <section
                  data-gsap="dash-panel"
                  aria-label="تنبيهات الاشتراكات اللي هتخلص خلال الأسبوع الجاي"
                  className="bg-[#FFF9EA] dark:bg-[#2A220D] border border-[#E7C983] dark:border-[#6A4F14] rounded-2xl overflow-hidden"
                >
                  <div className="px-5 py-3.5 border-b border-[#E7C983]/70 dark:border-[#6A4F14]/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <BellRing className="w-5 h-5 text-[#9A6304] dark:text-[#F6D37C] shrink-0" />
                      <h2 className="text-sm md:text-base font-bold text-[#5A3902] dark:text-[#FCE7B2]">
                        {headingText}
                      </h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleSyncAlerts}
                        disabled={syncingAlerts}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#D9B664] dark:border-[#7C5D19] bg-white/80 dark:bg-[#1E190B] text-xs font-semibold text-[#5A3902] dark:text-[#FCE7B2] hover:bg-white dark:hover:bg-[#26200E] disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncingAlerts ? 'animate-spin' : ''}`} />
                        <span>{syncingAlerts ? 'بنفحص...' : 'ابعت تنبيه للمشرفين'}</span>
                      </button>
                      <Link
                        to={`/app/${tenantSlug}/members?status=expiring`}
                        className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-[#5A3902] text-[#FFF9EA] dark:bg-[#F6D37C] dark:text-[#2A220D] text-xs font-semibold hover:opacity-90"
                      >
                        <span>شوف الكل</span>
                        <ArrowUpLeft className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  </div>
                  <div className="divide-y divide-[#E7C983]/50 dark:divide-[#6A4F14]/60">
                    {itemsToShow.map((item) => (
                      <div
                        key={item.memberId}
                        className="px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <Link
                            to={`/app/${tenantSlug}/members/${item.memberId}`}
                            className="text-sm font-bold text-[#3B2501] dark:text-[#FFF2CC] hover:underline"
                          >
                            {item.displayName}
                          </Link>
                          <p className="text-xs text-[#7A510A] dark:text-[#E5CA88] mt-0.5">
                            {item.planName} · آخر يوم: <span className="tabular-nums">{item.endsOn}</span>
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span
                            className={`text-xs font-bold whitespace-nowrap tabular-nums ${
                              item.daysLeft <= 0
                                ? 'text-[var(--danger)]'
                                : 'text-[#8C5604] dark:text-[#F6D37C]'
                            }`}
                          >
                            {item.daysLeft <= 0
                              ? 'هيخلص النهارده'
                              : item.daysLeft === 1
                                ? 'هيخلص بكرة'
                                : `باقي ${item.daysLeft} أيام`}
                          </span>
                          {item.phoneE164 && (
                            <a
                              href={buildWhatsappUrl(item.phoneE164, item.displayName, item.planName, item.endsOn, item.daysLeft)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#D9B664] dark:border-[#7C5D19] bg-white/85 dark:bg-[#1E190B] text-xs font-semibold text-[#1D5421] dark:text-[#9BE3A0] hover:bg-white dark:hover:bg-[#26200E]"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>واتساب</span>
                            </a>
                          )}
                          <Link
                            to={`/app/${tenantSlug}/members/${item.memberId}`}
                            className="inline-flex items-center gap-1 h-8 px-3 rounded-lg border border-[#D9B664] dark:border-[#7C5D19] bg-white/85 dark:bg-[#1E190B] text-xs font-semibold text-[#3B2501] dark:text-[#FCE7B2] hover:bg-white dark:hover:bg-[#26200E]"
                          >
                            <span>تجديد</span>
                          </Link>
                        </div>
                      </div>
                    ))}
                  </div>
                  {data.expiringSoon.length > 5 && (
                    <div className="px-5 py-2.5 border-t border-[#E7C983]/60 dark:border-[#6A4F14]/60 text-center">
                      <button
                        type="button"
                        onClick={() => setShowAllExpiring((v) => !v)}
                        className="text-xs font-semibold text-[#5A3902] dark:text-[#F6D37C] hover:underline"
                      >
                        {showAllExpiring
                          ? 'إخفاء'
                          : `عرض باقي الاشتراكات (${data.expiringSoon.length - 5})`}
                      </button>
                    </div>
                  )}
                </section>
              );
            })()}

            {/* Status Legend */}
            <div data-gsap="dash-panel" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl px-5 py-3.5 flex flex-wrap items-center gap-x-6 gap-y-2.5 text-xs">
              <span className="font-semibold text-[var(--muted)]">حالة المشتركين:</span>
              {legendItems.map((item) => (
                <div key={item.label} className="flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${item.dot}`} />
                  <span className="text-[var(--text)]">{item.label}</span>
                  <span className="font-bold tabular-nums">{item.count}</span>
                </div>
              ))}
            </div>

            {/* Charts */}
            <div className={`grid grid-cols-1 ${data.canSeeFinancials ? 'lg:grid-cols-2' : ''} gap-5`}>
              {data.canSeeFinancials && (
                <div data-gsap="dash-panel" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-base font-bold">اللي دخللك (آخر 6 شهور)</h2>
                    <TrendingUp className="w-4 h-4 text-[var(--chart-line)]" />
                  </div>
                  <div className="h-[260px] w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.revenueSeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                        <YAxis tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--paper)',
                            border: '1px solid var(--border)',
                            borderRadius: 12,
                            direction: 'rtl',
                            color: 'var(--text)',
                          }}
                          labelStyle={{ color: 'var(--muted)', fontWeight: 600 }}
                          itemStyle={{ color: 'var(--text)' }}
                          cursor={{ stroke: 'var(--border)', strokeWidth: 1.5 }}
                          formatter={(val: any) => [`${val} ج.م`, 'الإيرادات']}
                        />
                        <Line
                          type="monotone"
                          dataKey="revenueEgp"
                          stroke="var(--chart-line)"
                          strokeWidth={3}
                          dot={{ r: 4, fill: 'var(--chart-line)' }}
                          activeDot={{ r: 6 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              <div data-gsap="dash-panel" className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
                <div className="mb-4">
                  <h2 className="text-base font-bold">الجديد مقابل التجديد</h2>
                </div>
                <div className="h-[260px] w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.subscriptionsSeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                      <YAxis allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--paper)',
                          border: '1px solid var(--border)',
                          borderRadius: 12,
                          direction: 'rtl',
                          color: 'var(--text)',
                        }}
                        labelStyle={{ color: 'var(--muted)', fontWeight: 600 }}
                        itemStyle={{ color: 'var(--text)' }}
                        cursor={{ fill: 'color-mix(in srgb, var(--brand) 10%, transparent)' }}
                      />
                      <Legend wrapperStyle={{ color: 'var(--text)', fontSize: 12 }} />
                      <Bar dataKey="newCount" name="جديد" fill="var(--chart-bar)" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="renewedCount" name="مجدد" fill="var(--brand)" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* Follow-up Section: وقت المتابعة */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">وقت المتابعة</h2>
                <Link to={`/app/${tenantSlug}/members`} className="text-xs font-semibold text-[var(--focus)] hover:underline inline-flex items-center gap-1">
                  <span>شوف كل المشتركين</span>
                  <ArrowUpLeft className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Expiring soon */}
                <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
                  <h3 className="text-sm font-bold mb-3">قرّب يخلص (خلال 7 أيام)</h3>
                  {data.expiringSoon.length === 0 ? (
                    <p className="text-xs text-[var(--muted)] py-6 text-center">مفيش اشتراكات قربت تخلص دلوقتي.</p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {data.expiringSoon.map((item) => (
                        <Link
                          key={item.memberId}
                          to={`/app/${tenantSlug}/members/${item.memberId}`}
                          className="flex items-center justify-between py-2.5 hover:bg-[var(--row-hover)] -mx-2 px-2 rounded-lg transition"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{item.displayName}</p>
                            <p className="text-xs text-[var(--muted)]">{item.planName}</p>
                          </div>
                          <span className="text-xs font-bold text-[#784A06] dark:text-[#F6D37C] whitespace-nowrap">
                            باقي {item.daysLeft} يوم
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recently expired */}
                <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
                  <h3 className="text-sm font-bold mb-3">خلص قريب</h3>
                  {data.recentlyExpired.length === 0 ? (
                    <p className="text-xs text-[var(--muted)] py-6 text-center">مفيش اشتراكات خلصت قريب.</p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {data.recentlyExpired.map((item) => (
                        <Link
                          key={item.memberId}
                          to={`/app/${tenantSlug}/members/${item.memberId}`}
                          className="flex items-center justify-between py-2.5 hover:bg-[var(--row-hover)] -mx-2 px-2 rounded-lg transition"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{item.displayName}</p>
                            <p className="text-xs text-[var(--muted)]">{item.planName}</p>
                          </div>
                          <span className="text-xs font-bold text-[var(--danger)] whitespace-nowrap">
                            خلص من {item.daysAgo} يوم
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Activity */}
                <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h3 className="text-sm font-bold">آخر اللي حصل</h3>
                    {data.recentActivity.length > 0 && (
                      <button
                        type="button"
                        onClick={openAllActivity}
                        className="text-xs font-semibold text-[var(--focus)] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>عرض الكل</span>
                        <ArrowUpLeft className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {data.recentActivity.length === 0 ? (
                    <p className="text-xs text-[var(--muted)] py-6 text-center">مفيش حاجة اتسجّلت قريب.</p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {data.recentActivity.slice(0, 3).map((act) => (
                        <div key={act.id} className="py-2.5 flex items-center justify-between gap-2">
                          <span className="text-xs font-medium">{AUDIT_LABELS[act.action] ?? act.action}</span>
                          <span className="text-[11px] text-[var(--muted)] whitespace-nowrap">
                            {formatArabicDateTime(act.occurredAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>

      {/* Quick Add Member Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="ضيف مشترك جديد"
        description="تقدر تضيف المشترك بس أو تشترك له وتسجّل الدفعة الأولى مرة واحدة."
      >
        <form onSubmit={handleQuickAddSubmit} className="space-y-4">
          <div>
            <label className={labelClass}>اسم المشترك *</label>
            <input
              required
              value={form.displayName}
              onChange={(e) => setForm({ ...form, displayName: e.target.value })}
              placeholder="مثلاً: كريم محمود"
              className={inputClass}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>رقم الموبايل</label>
              <input
                dir="ltr"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="01012345678"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>القسم</label>
              <select
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value as any })}
                className={inputClass}
              >
                <option value="men">رجالة</option>
                <option value="women">ستات</option>
                <option value="unspecified">مش متحدد</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelClass}>أول اشتراك (اختياري)</label>
            <select
              value={form.planId}
              onChange={(e) => setForm({ ...form, planId: e.target.value })}
              className={inputClass}
            >
              <option value="">من غير اشتراك دلوقتي</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {formatPiastresToEgp(p.priceCents)}
                </option>
              ))}
            </select>
          </div>
          {form.planId && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[var(--warm)] border border-[var(--border)]">
              <div>
                <label className={labelClass}>المدفوع دلوقتي (ج.م)</label>
                <input
                  dir="ltr"
                  value={form.initialPaymentEgp}
                  onChange={(e) => setForm({ ...form, initialPaymentEgp: e.target.value })}
                  placeholder="0"
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>طريقة الدفع</label>
                <select
                  value={form.paymentMethod}
                  onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as any })}
                  className={inputClass}
                >
                  <option value="cash">كاش</option>
                  <option value="card">فيزا / كارت</option>
                  <option value="bank_transfer">تحويل بنكي</option>
                  <option value="mobile_wallet">محفظة</option>
                </select>
              </div>
              {(form.paymentMethod === 'bank_transfer' || form.paymentMethod === 'mobile_wallet') && (
                <div className="sm:col-span-2">
                  <label className={labelClass}>رقم المرجع *</label>
                  <input
                    required
                    dir="ltr"
                    value={form.paymentReference}
                    onChange={(e) => setForm({ ...form, paymentReference: e.target.value })}
                    placeholder="رقم عملية التحويل"
                    className={inputClass}
                  />
                </div>
              )}
            </div>
          )}
          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className={secondaryBtnClass}>
              إلغاء
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClass}>
              {saving ? 'بنحفظ...' : 'احفظ المشترك'}
            </button>
          </div>
        </form>
      </Modal>

      {/* All Activity Full Page */}
      <Modal
        open={activityOpen}
        onClose={() => setActivityOpen(false)}
        title="كل اللي حصل"
        maxWidth="max-w-3xl"
      >
        {activityLoading ? (
          <SkeletonRows rows={6} cols={2} />
        ) : activityError ? (
          <ErrorBanner message={activityError} onRetry={openAllActivity} />
        ) : allActivity.length === 0 ? (
          <EmptyState title="لسه مفيش حاجة اتسجّلت" />
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {allActivity.map((act) => (
              <div key={act.id} className="py-3.5 flex items-center justify-between gap-4">
                <span className="text-sm font-medium">{AUDIT_LABELS[act.action] ?? act.action}</span>
                <span className="text-xs text-[var(--muted)] whitespace-nowrap">
                  {formatArabicDateTime(act.occurredAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}
