import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  MessageCircle,
  Snowflake,
  PlayCircle,
  CreditCard,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { LordIconBadge } from '../components/LordIconBadge.tsx';
import { WorkspaceShell } from '../components/WorkspaceShell.tsx';
import {
  ErrorBanner,
  Modal,
  SkeletonRows,
  StatusBadge,
  Toast,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../components/UiPrimitives.tsx';
import { useTenantContext } from '../hooks/useTenantContext.ts';
import { authFetch, readApiJson } from '../lib/firebase.ts';
import { DEPARTMENT_LABELS, PAYMENT_METHOD_LABELS, type CoverageState } from '../domain/coverage.ts';
import { formatPiastresToEgp } from '../domain/money.ts';
import { formatShortReceiptNo } from '../domain/receipt.ts';
import {
  computeEndsBefore,
  formatArabicDate,
  formatArabicDateTime,
  inclusiveEndDate,
  maxDate,
  type DurationUnit,
} from '../domain/cairo.ts';
import { buildWhatsAppLink } from '../domain/phone.ts';
import {
  ReceiptIconButton,
  ReceiptPrintModal,
  type PrintableReceiptData,
} from '../components/ReceiptPrintModal.tsx';

interface PlanOption {
  id: string;
  name: string;
  durationCount: number;
  durationUnit: DurationUnit;
  priceCents: string;
  availableForNew: boolean;
}

export function MemberDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { tenantSlug, ctx, role, permissions, can, todayCairo } = useTenantContext();

  const [detail, setDetail] = useState<any>(null);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'subs' | 'payments' | 'attendance'>('subs');
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [receiptData, setReceiptData] = useState<PrintableReceiptData | null>(null);

  // Modals
  const [renewOpen, setRenewOpen] = useState(false);
  const [renewForm, setRenewForm] = useState({
    planId: '',
    discountCode: '',
    initialPaymentEgp: '',
    paymentMethod: 'cash' as 'cash' | 'card' | 'bank_transfer' | 'mobile_wallet',
    paymentReference: '',
  });

  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    displayName: '',
    phone: '',
    email: '',
    department: 'men' as 'men' | 'women' | 'unspecified',
    notes: '',
  });

  const [freezeSubId, setFreezeSubId] = useState<string | null>(null);
  const [freezeForm, setFreezeForm] = useState({ startOn: '', plannedResumeOn: '', reason: '' });

  const [collectSub, setCollectSub] = useState<any>(null);
  const [collectForm, setCollectForm] = useState({
    amountEgp: '',
    method: 'cash' as 'cash' | 'card' | 'bank_transfer' | 'mobile_wallet',
    reference: '',
    note: '',
  });

  const [refundPay, setRefundPay] = useState<any>(null);
  const [refundForm, setRefundForm] = useState({ amountEgp: '', reason: '', reference: '' });

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadDetail = async () => {
    if (!tenantSlug || !id) return;
    setLoading(true);
    setError(null);
    try {
      const [detRes, planRes] = await Promise.all([
        authFetch(`/api/app/${tenantSlug}/members/${id}`),
        authFetch(`/api/app/${tenantSlug}/plans`),
      ]);
      const detJson = await readApiJson(detRes, 'معرفناش نجيب ملف المشترك.');
      if (!detRes.ok) throw new Error(detJson.error ?? 'معرفناش نجيب ملف المشترك.');
      setDetail(detJson);
      if (planRes.ok) {
        const pJson = await readApiJson(planRes, 'معرفناش نجيب الباقات.');
        setPlans((pJson.plans ?? []).filter((p: PlanOption) => p.availableForNew));
      }
    } catch (err: any) {
      setError(err?.message ?? 'معرفناش نحمّل البيانات.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [tenantSlug, id]);

  const latestSub = detail?.subscriptions?.find((s: any) => s.recordState === 'valid') ?? null;
  const member = detail?.member;
  const whatsappUrl = member?.phoneE164
    ? buildWhatsAppLink(
        member.phoneE164,
        `أهلاً ${member.displayName}، بنفكّرك تتابع اشتراكك في ${ctx?.tenant.name ?? 'الجيم'}.`,
      )
    : null;

  const selectedRenewPlan = plans.find((p) => p.id === renewForm.planId);
  const previewStart = latestSub && todayCairo ? maxDate(todayCairo, latestSub.endsBefore) : todayCairo;
  const previewEnd =
    selectedRenewPlan && previewStart
      ? inclusiveEndDate(computeEndsBefore(previewStart, selectedRenewPlan.durationCount, selectedRenewPlan.durationUnit))
      : null;

  const handleRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/subscriptions/renew`, {
        method: 'POST',
        body: JSON.stringify({
          memberId: id,
          planId: renewForm.planId,
          discountCode: renewForm.discountCode || null,
          initialPaymentEgp: renewForm.initialPaymentEgp || null,
          paymentMethod: renewForm.paymentMethod,
          paymentReference: renewForm.paymentReference || null,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = await readApiJson(res, 'معرفناش نجدّد الاشتراك.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نجدّد الاشتراك.');
      setToast({ type: 'success', message: 'الاشتراك اتجدّد تمام.' });
      setRenewOpen(false);
      await loadDetail();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/members/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: editForm.displayName,
          phone: editForm.phone || null,
          email: editForm.email || null,
          department: editForm.department,
          notes: editForm.notes || null,
        }),
      });
      const json = await readApiJson(res, 'معرفناش نعدّل بيانات المشترك.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نعدّل بيانات المشترك.');
      setToast({ type: 'success', message: 'بيانات المشترك اتعدّلت تمام.' });
      setEditOpen(false);
      await loadDetail();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFreeze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!freezeSubId) return;
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/subscriptions/${freezeSubId}/freeze`, {
        method: 'POST',
        body: JSON.stringify(freezeForm),
      });
      const json = await readApiJson(res, 'معرفناش نجمّد الاشتراك.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نجمّد الاشتراك.');
      setToast({ type: 'success', message: `الاشتراك اتجمّد ${json.freezeDays} يوم.` });
      setFreezeSubId(null);
      await loadDetail();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResume = async (subId: string) => {
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/subscriptions/${subId}/resume`, {
        method: 'POST',
      });
      const json = await readApiJson(res, 'معرفناش نرجّع الاشتراك.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نرجّع الاشتراك.');
      setToast({ type: 'success', message: 'الاشتراك رجع شغّال وتاريخ النهاية اتحدّث.' });
      await loadDetail();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    }
  };

  const handleCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectSub) return;
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          subscriptionId: collectSub.id,
          amountEgp: collectForm.amountEgp,
          method: collectForm.method,
          reference: collectForm.reference || null,
          note: collectForm.note || null,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = await readApiJson(res, 'معرفناش نسجّل الدفعة.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نسجّل الدفعة.');
      setToast({ type: 'success', message: 'استلمنا الدفعة والإيصال جاهز.' });
      setCollectSub(null);
      await loadDetail();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundPay) return;
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/payments/${refundPay.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({
          amountEgp: refundForm.amountEgp,
          reason: refundForm.reason,
          reference: refundForm.reference || null,
        }),
      });
      const json = await readApiJson(res, 'معرفناش نرجّع الفلوس.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نرجّع الفلوس.');
      setToast({ type: 'success', message: 'المبلغ اترد تمام.' });
      setRefundPay(null);
      await loadDetail();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckIn = async () => {
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/attendance/checkin`, {
        method: 'POST',
        body: JSON.stringify({ memberId: id }),
      });
      const json = await readApiJson(res, 'معرفناش نسجّل الحضور.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نسجّل الحضور.');
      setToast({ type: json.status === 'already_checked_in' ? 'info' : 'success', message: json.message });
      await loadDetail();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نسجّل الحضور.' });
    }
  };

  const handleDeleteMember = async () => {
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/members/${id}`, {
        method: 'DELETE',
      });
      const json = await readApiJson(res, 'معرفناش نحذف المشترك.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحذف المشترك.');
      setDeleteOpen(false);
      navigate(`/app/${tenantSlug}/members`, { replace: true });
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نحذف المشترك.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <WorkspaceShell title={member?.displayName ?? 'ملف المشترك'} breadcrumb="المشتركين" role={role} permissions={permissions}>
      <div className="space-y-5">
        <Link
          to={`/app/${tenantSlug}/members`}
          className="inline-flex items-center gap-1.5 text-sm text-[var(--muted)] hover:text-[var(--text)]"
        >
          <ArrowRight className="w-4 h-4" />
          <span>ارجع للمشتركين</span>
        </Link>

        {error && <ErrorBanner message={error} onRetry={loadDetail} />}

        {loading || !member ? (
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6">
            <SkeletonRows rows={5} cols={4} />
          </div>
        ) : (
          <>
            {/* Profile Header Card */}
            <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="text-2xl font-bold">{member.displayName}</h1>
                  <StatusBadge state={(latestSub?.coverageState ?? 'none') as CoverageState} />
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-[var(--muted)]">
                  <span>القسم: {DEPARTMENT_LABELS[member.department]}</span>
                  <span>اشترك من: {formatArabicDate(member.joinedOn)}</span>
                  {member.phoneE164 && (
                    <span>
                      الموبايل: <bdi dir="ltr">{member.phoneE164}</bdi>
                    </span>
                  )}
                </div>
                {member.notes && <p className="text-xs text-[var(--muted)] bg-[var(--warm)] px-3 py-2 rounded-lg">{member.notes}</p>}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {can('recordAttendance') && (
                  <button type="button" onClick={handleCheckIn} className={secondaryBtnClass}>
                    <LordIconBadge name="check" className="w-5 h-5" target="button" />
                    <span>سجّل حضور</span>
                  </button>
                )}
                {whatsappUrl && (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={secondaryBtnClass}
                  >
                    <MessageCircle className="w-4 h-4 text-[#1D5421] dark:text-[#9BE3A0]" />
                    <span>ابعت واتساب</span>
                  </a>
                )}
                {can('manageMembers') && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditForm({
                        displayName: member.displayName,
                        phone: member.phoneE164 ?? '',
                        email: member.email ?? '',
                        department: member.department,
                        notes: member.notes ?? '',
                      });
                      setEditOpen(true);
                    }}
                    className={secondaryBtnClass}
                  >
                    <LordIconBadge name="edit" className="w-5 h-5" target="button" />
                    <span>عدّل</span>
                  </button>
                )}
                {can('renewSubscriptions') && (
                  <button
                    type="button"
                    onClick={() => {
                      setRenewForm({
                        planId: plans[0]?.id ?? '',
                        discountCode: '',
                        initialPaymentEgp: '',
                        paymentMethod: 'cash',
                        paymentReference: '',
                      });
                      setRenewOpen(true);
                    }}
                    className={primaryBtnClass}
                  >
                    <LordIconBadge name="refresh" className="w-5 h-5" tone="on-brand" target="button" />
                    <span>جدّد الاشتراك</span>
                  </button>
                )}
                {role === 'owner' && (
                  <button
                    type="button"
                    onClick={() => setDeleteOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger)]/5 text-[var(--danger)] text-sm font-semibold hover:bg-[var(--danger)]/10 transition whitespace-nowrap"
                    title="احذف المشترك نهائياً"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>حذف</span>
                  </button>
                )}
              </div>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-2 border-b border-[var(--border)]">
              <button
                type="button"
                onClick={() => setTab('subs')}
                className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition ${
                  tab === 'subs'
                    ? 'border-[var(--focus)] text-[var(--text)]'
                    : 'border-transparent text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                الاشتراكات ({detail.subscriptions.length})
              </button>
              {detail.canSeeFinancials && (
                <button
                  type="button"
                  onClick={() => setTab('payments')}
                  className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition ${
                    tab === 'payments'
                      ? 'border-[var(--focus)] text-[var(--text)]'
                      : 'border-transparent text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  الفلوس ({detail.payments.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setTab('attendance')}
                className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition ${
                  tab === 'attendance'
                    ? 'border-[var(--focus)] text-[var(--text)]'
                    : 'border-transparent text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                سجل الحضور ({detail.attendance.length})
              </button>
            </div>

            {/* Tab Content */}
            {tab === 'subs' && (
              <div className="space-y-3">
                {detail.subscriptions.length === 0 ? (
                  <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-8 text-center text-sm text-[var(--muted)]">
                    لسه مفيش اشتراكات للمشترك ده.
                  </div>
                ) : (
                  detail.subscriptions.map((s: any) => {
                    const openFreeze = s.freezes?.find((f: any) => f.state === 'open');
                    return (
                      <div
                        key={s.id}
                        className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2.5">
                            <h3 className="font-bold text-base">{s.planNameSnapshot}</h3>
                            <StatusBadge state={s.coverageState} />
                          </div>
                          <p className="text-xs text-[var(--muted)]">
                            من {formatArabicDate(s.startsOn)} لحد {formatArabicDate(s.endsOn)}
                          </p>
                          {detail.canSeeFinancials && (
                            <p className="text-xs">
                              الإجمالي: <bdi dir="ltr" className="font-semibold">{formatPiastresToEgp(s.netBilledCents)}</bdi> ·
                              دفع: <bdi dir="ltr" className="font-semibold">{formatPiastresToEgp(s.netCollectedCents)}</bdi> ·
                              باقي:{' '}
                              <bdi dir="ltr" className={`font-bold ${BigInt(s.dueCents) > 0n ? 'text-[var(--danger)]' : 'text-[#1D5421] dark:text-[#9BE3A0]'}`}>
                                {formatPiastresToEgp(s.dueCents)}
                              </bdi>
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {detail.canSeeFinancials && can('collectPayments') && BigInt(s.dueCents) > 0n && s.recordState === 'valid' && (
                            <button
                              type="button"
                              onClick={() => {
                                setCollectSub(s);
                                setCollectForm({
                                  amountEgp: String(Number(BigInt(s.dueCents)) / 100),
                                  method: 'cash',
                                  reference: '',
                                  note: '',
                                });
                              }}
                              className={primaryBtnClass}
                            >
                              <CreditCard className="w-4 h-4" />
                              <span>حصّل فلوس</span>
                            </button>
                          )}
                          {can('freezeSubscriptions') && s.recordState === 'valid' && !openFreeze && s.coverageState !== 'expired' && (
                            <button
                              type="button"
                              onClick={() => {
                                setFreezeSubId(s.id);
                                setFreezeForm({ startOn: todayCairo, plannedResumeOn: '', reason: '' });
                              }}
                              className={secondaryBtnClass}
                            >
                              <Snowflake className="w-4 h-4" />
                              <span>جمّد الاشتراك</span>
                            </button>
                          )}
                          {can('freezeSubscriptions') && openFreeze && (
                            <button type="button" onClick={() => handleResume(s.id)} className={secondaryBtnClass}>
                              <PlayCircle className="w-4 h-4" />
                              <span>فكّ التجميد</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {tab === 'payments' && detail.canSeeFinancials && (
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
                {detail.payments.length === 0 ? (
                  <div className="p-8 text-center text-sm text-[var(--muted)]">لسه مفيش دفعات متسجّلة.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-[var(--warm)] border-b border-[var(--border)] text-xs text-[var(--muted)]">
                        <tr>
                          <th className="py-3 px-4 text-start font-semibold">رقم الإيصال</th>
                          <th className="py-3 px-4 text-start font-semibold">المبلغ</th>
                          <th className="py-3 px-4 text-start font-semibold">الطريقة</th>
                          <th className="py-3 px-4 text-start font-semibold">التاريخ</th>
                          <th className="py-3 px-4 text-start font-semibold">المرجوع</th>
                          <th className="py-3 px-4 text-center font-semibold">الإيصال / إجراء</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {detail.payments.map((p: any) => (
                          <tr key={p.id}>
                            <td className="py-3 px-4 text-xs font-semibold tabular-nums whitespace-nowrap">
                              <bdi dir="ltr">{formatShortReceiptNo(p.receiptNo)}</bdi>
                            </td>
                            <td className="py-3 px-4 text-xs font-bold tabular-nums">
                              <bdi dir="ltr">{formatPiastresToEgp(p.amountCents)}</bdi>
                            </td>
                            <td className="py-3 px-4 text-xs">{PAYMENT_METHOD_LABELS[p.method] ?? p.method}</td>
                            <td className="py-3 px-4 text-xs">{formatArabicDateTime(p.paidAt)}</td>
                            <td className="py-3 px-4 text-xs tabular-nums">
                              {BigInt(p.refundedCents) > 0n ? (
                                <bdi dir="ltr" className="text-[var(--danger)]">{formatPiastresToEgp(p.refundedCents)}</bdi>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center justify-center gap-2">
                                <ReceiptIconButton
                                  title={`اطبع إيصال ${formatShortReceiptNo(p.receiptNo)}`}
                                  onClick={() =>
                                    setReceiptData({
                                      id: p.id,
                                      receiptNo: p.receiptNo,
                                      memberName: detail.member?.displayName ?? 'مشترك',
                                      planName: p.planName ?? null,
                                      amountCents: p.amountCents,
                                      refundedCents: p.refundedCents,
                                      methodLabel: PAYMENT_METHOD_LABELS[p.method] ?? p.method,
                                      reference: p.reference ?? null,
                                      note: p.note ?? null,
                                      paidAt: p.paidAt,
                                      gymName: ctx?.tenant.name,
                                      gymPhone: (ctx?.tenant as any)?.phone ?? null,
                                      gymAddress: (ctx?.tenant as any)?.address ?? null,
                                      issuedBy: role === 'owner' ? 'صاحب الجيم' : 'الاستقبال',
                                    })
                                  }
                                />
                                {can('refundPayments') && BigInt(p.refundableCents) > 0n && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRefundPay(p);
                                      setRefundForm({
                                        amountEgp: String(Number(BigInt(p.refundableCents)) / 100),
                                        reason: '',
                                        reference: '',
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--danger)] hover:underline whitespace-nowrap"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>رجّع فلوس</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {tab === 'attendance' && (
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
                {detail.attendance.length === 0 ? (
                  <div className="p-8 text-center text-sm text-[var(--muted)]">لسه ما حضرش ولا مرة.</div>
                ) : (
                  <ul className="divide-y divide-[var(--border)]">
                    {detail.attendance.map((v: any) => (
                      <li key={v.id} className="px-5 py-3.5 flex items-center justify-between text-sm">
                        <span>{formatArabicDate(v.localDay)}</span>
                        <span className="text-xs text-[var(--muted)]">
                          {v.state === 'voided' ? `ملغي: ${v.voidReason}` : formatArabicDateTime(v.checkedInAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Renew Modal */}
      <Modal open={renewOpen} onClose={() => setRenewOpen(false)} title="جدّد الاشتراك">
        <form onSubmit={handleRenew} className="space-y-4">
          <div>
            <label className={labelClass}>اختار الباقة *</label>
            <select
              required
              value={renewForm.planId}
              onChange={(e) => setRenewForm({ ...renewForm, planId: e.target.value })}
              className={inputClass}
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {formatPiastresToEgp(p.priceCents)}
                </option>
              ))}
            </select>
          </div>
          {previewStart && previewEnd && (
            <div className="p-3 rounded-xl bg-[var(--warm)] border border-[var(--border)] text-xs space-y-1">
              <p className="font-semibold">المدة بتوقيت القاهرة:</p>
              <p className="text-[var(--muted)]">
                من {formatArabicDate(previewStart)} لحد {formatArabicDate(previewEnd)}
              </p>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>كود خصم (اختياري)</label>
              <input
                dir="ltr"
                value={renewForm.discountCode}
                onChange={(e) => setRenewForm({ ...renewForm, discountCode: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>المدفوع دلوقتي (ج.م)</label>
              <input
                dir="ltr"
                value={renewForm.initialPaymentEgp}
                onChange={(e) => setRenewForm({ ...renewForm, initialPaymentEgp: e.target.value })}
                placeholder="0"
                className={inputClass}
              />
            </div>
          </div>
          <div>
            <label className={labelClass}>طريقة الدفع</label>
            <select
              value={renewForm.paymentMethod}
              onChange={(e) => setRenewForm({ ...renewForm, paymentMethod: e.target.value as any })}
              className={inputClass}
            >
              <option value="cash">كاش</option>
              <option value="card">فيزا / كارت</option>
              <option value="bank_transfer">تحويل بنكي</option>
              <option value="mobile_wallet">محفظة</option>
            </select>
          </div>
          {(renewForm.paymentMethod === 'bank_transfer' || renewForm.paymentMethod === 'mobile_wallet') && (
            <div>
              <label className={labelClass}>رقم المرجع *</label>
              <input
                required
                dir="ltr"
                value={renewForm.paymentReference}
                onChange={(e) => setRenewForm({ ...renewForm, paymentReference: e.target.value })}
                className={inputClass}
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRenewOpen(false)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={submitting} className={primaryBtnClass}>
              {submitting ? 'بنجدّد...' : 'أكّد التجديد'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Modal */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="عدّل بيانات المشترك">
        <form onSubmit={handleEdit} className="space-y-4">
          <div>
            <label className={labelClass}>الاسم *</label>
            <input required value={editForm.displayName} onChange={(e) => setEditForm({ ...editForm, displayName: e.target.value })} className={inputClass} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>الموبايل</label>
              <input dir="ltr" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>القسم</label>
              <select value={editForm.department} onChange={(e) => setEditForm({ ...editForm, department: e.target.value as any })} className={inputClass}>
                <option value="men">رجالة</option>
                <option value="women">ستات</option>
                <option value="unspecified">مش متحدد</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelClass}>الإيميل</label>
            <input type="email" dir="ltr" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>ملاحظات</label>
            <textarea rows={2} value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} className="w-full p-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditOpen(false)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={submitting} className={primaryBtnClass}>احفظ التعديلات</button>
          </div>
        </form>
      </Modal>

      {/* Freeze Modal */}
      <Modal open={Boolean(freezeSubId)} onClose={() => setFreezeSubId(null)} title="جمّد الاشتراك">
        <form onSubmit={handleFreeze} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>يبدأ تجميد يوم *</label>
              <input type="date" required value={freezeForm.startOn} onChange={(e) => setFreezeForm({ ...freezeForm, startOn: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>يرجع يوم *</label>
              <input type="date" required value={freezeForm.plannedResumeOn} onChange={(e) => setFreezeForm({ ...freezeForm, plannedResumeOn: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>السبب *</label>
            <input required value={freezeForm.reason} onChange={(e) => setFreezeForm({ ...freezeForm, reason: e.target.value })} placeholder="مثلاً: سفر أو إصابة" className={inputClass} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setFreezeSubId(null)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={submitting} className={primaryBtnClass}>أكّد التجميد</button>
          </div>
        </form>
      </Modal>

      {/* Collect Payment Modal */}
      <Modal open={Boolean(collectSub)} onClose={() => setCollectSub(null)} title="حصّل دفعة">
        <form onSubmit={handleCollect} className="space-y-4">
          <div>
            <label className={labelClass}>المبلغ (ج.م) *</label>
            <input required dir="ltr" value={collectForm.amountEgp} onChange={(e) => setCollectForm({ ...collectForm, amountEgp: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>طريقة الدفع</label>
            <select value={collectForm.method} onChange={(e) => setCollectForm({ ...collectForm, method: e.target.value as any })} className={inputClass}>
              <option value="cash">كاش</option>
              <option value="card">فيزا / كارت</option>
              <option value="bank_transfer">تحويل بنكي</option>
              <option value="mobile_wallet">محفظة</option>
            </select>
          </div>
          {(collectForm.method === 'bank_transfer' || collectForm.method === 'mobile_wallet') && (
            <div>
              <label className={labelClass}>رقم المرجع *</label>
              <input required dir="ltr" value={collectForm.reference} onChange={(e) => setCollectForm({ ...collectForm, reference: e.target.value })} className={inputClass} />
            </div>
          )}
          <div>
            <label className={labelClass}>ملاحظة</label>
            <input value={collectForm.note} onChange={(e) => setCollectForm({ ...collectForm, note: e.target.value })} className={inputClass} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCollectSub(null)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={submitting} className={primaryBtnClass}>سجّل التحصيل</button>
          </div>
        </form>
      </Modal>

      {/* Refund Modal */}
      <Modal open={Boolean(refundPay)} onClose={() => setRefundPay(null)} title="رجّع فلوس">
        <form onSubmit={handleRefund} className="space-y-4">
          <div>
            <label className={labelClass}>المبلغ اللي هيرجع (ج.م) *</label>
            <input required dir="ltr" value={refundForm.amountEgp} onChange={(e) => setRefundForm({ ...refundForm, amountEgp: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>السبب *</label>
            <input required value={refundForm.reason} onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>رقم المرجع</label>
            <input dir="ltr" value={refundForm.reference} onChange={(e) => setRefundForm({ ...refundForm, reference: e.target.value })} className={inputClass} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRefundPay(null)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={submitting} className="min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold">
              أكّد الترجيع
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={deleteOpen} onClose={() => !submitting && setDeleteOpen(false)} title="تأكيد حذف المشترك نهائياً">
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/5 p-4 space-y-2 text-sm">
            <p className="font-bold text-[var(--danger)]">
              متأكد إنك عاوز تحذف «{member?.displayName}» نهائياً؟
            </p>
            <p className="text-[var(--text)] leading-relaxed">
              الحذف ده نهائي ومينفعش ترجع فيه — هيتحذف معاه كل اشتراكاته ({detail?.subscriptions?.length ?? 0})،
              الدفعات والإيصالات ({detail?.payments?.length ?? 0})، وسجل الحضور ({detail?.attendance?.length ?? 0}).
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setDeleteOpen(false)}
              className={secondaryBtnClass}
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleDeleteMember}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>{submitting ? 'بنحذف...' : 'أيوه، احذف نهائي'}</span>
            </button>
          </div>
        </div>
      </Modal>

      <ReceiptPrintModal
        receipt={receiptData}
        onClose={() => setReceiptData(null)}
        onToast={(t) => setToast(t)}
      />

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}
