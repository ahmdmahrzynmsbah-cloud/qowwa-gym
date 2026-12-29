import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CreditCard, RotateCcw } from 'lucide-react';
import { LordIconBadge } from '../components/LordIconBadge.tsx';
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
import { authFetch } from '../lib/firebase.ts';
import { formatPiastresToEgp } from '../domain/money.ts';
import { formatShortReceiptNo } from '../domain/receipt.ts';
import { formatArabicDate, formatArabicDateTime } from '../domain/cairo.ts';
import { PdfExportButton } from '../components/PdfExportButton.tsx';
import {
  ReceiptIconButton,
  ReceiptPrintModal,
  type PrintableReceiptData,
} from '../components/ReceiptPrintModal.tsx';

export function PaymentsPage() {
  const { tenantSlug, ctx, role, permissions, can } = useTenantContext();
  const [tab, setTab] = useState<'ledger' | 'outstanding'>('ledger');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [method, setMethod] = useState('all');

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const pdfRef = useRef<HTMLDivElement>(null);

  const [collectRow, setCollectRow] = useState<any>(null);
  const [collectForm, setCollectForm] = useState({
    amountEgp: '',
    method: 'cash' as 'cash' | 'card' | 'bank_transfer' | 'mobile_wallet',
    reference: '',
    note: '',
  });
  const [refundRow, setRefundRow] = useState<any>(null);
  const [refundForm, setRefundForm] = useState({ amountEgp: '', reason: '', reference: '' });
  const [receiptData, setReceiptData] = useState<PrintableReceiptData | null>(null);
  const [saving, setSaving] = useState(false);

  const loadPayments = async () => {
    if (!tenantSlug) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      if (method) qs.set('method', method);
      const res = await authFetch(`/api/app/${tenantSlug}/payments?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل بيانات الفلوس.');
      setData(json);
    } catch (err: any) {
      setError(err?.message ?? 'في مشكلة في الاتصال بالسيرفر.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPayments();
  }, [tenantSlug, from, to, method]);

  const handleCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectRow) return;
    setSaving(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          subscriptionId: collectRow.subscriptionId,
          amountEgp: collectForm.amountEgp,
          method: collectForm.method,
          reference: collectForm.reference || null,
          note: collectForm.note || null,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نسجّل الدفعة.');
      setToast({ type: 'success', message: 'تمام، اتسجّلت الدفعة.' });
      setCollectRow(null);
      await loadPayments();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSaving(false);
    }
  };

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundRow) return;
    setSaving(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/payments/${refundRow.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({
          amountEgp: refundForm.amountEgp,
          reason: refundForm.reason,
          reference: refundForm.reference || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نرجّع المبلغ.');
      setToast({ type: 'success', message: 'تمام، اتسجّل ردّ المبلغ.' });
      setRefundRow(null);
      await loadPayments();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkspaceShell title="المدفوعات" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/wired-lineal-298-coins-hover-jump_bc1b5422.gif"
              alt=""
              aria-hidden="true"
              className="w-9 h-9 object-contain shrink-0"
            />
            <h1 className="text-2xl md:text-[28px] font-bold">الفلوس والمستحقات</h1>
          </div>
          <PdfExportButton
            targetRef={pdfRef}
            fileName={`qowwa-payments-${tab}.pdf`}
            label="نزّل PDF"
            disabled={loading || !data}
            meta={{
              title: tab === 'ledger' ? 'كشف الفلوس واللي اتحصّل' : 'كشف الفلوس اللي لسه عليك للتحصيل',
              subtitle:
                tab === 'ledger'
                  ? 'تفاصيل الإيصالات والتحصيل وصافي الفلوس بعد أي مرتجعات.'
                  : 'الاشتراكات اللي لسه عليها فلوس متبقية لحد النهاردة.',
              categoryLabel: 'تقرير مالي',
              gymName: ctx?.tenant.name,
              periodLabel: from && to ? `من ${from} لحد ${to}` : 'لحد النهاردة',
              preparedBy: role === 'owner' ? 'صاحب الجيم' : 'الاستقبال',
            }}
            onSuccess={(message) => setToast({ type: 'success', message })}
            onError={(message) => setToast({ type: 'error', message })}
          />
        </div>

        {error && <ErrorBanner message={error} onRetry={loadPayments} />}

        <div ref={pdfRef} className="space-y-6">
        {/* 3 KPI Cards */}
        {data && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-[var(--paper)] dark:bg-[var(--revenue-card)] border border-[var(--border)] dark:border-white/10 rounded-2xl p-5 flex flex-col">
              <div className="flex items-center justify-between min-h-[28px] text-[var(--muted)] dark:text-white/75 text-xs font-medium">
                <span>اللي دخل في الفترة دي</span>
                <img
                  src="/assets/aistudio/wired-lineal-298-coins-hover-jump_bc1b5422.gif"
                  alt=""
                  aria-hidden="true"
                  className="w-7 h-7 object-contain shrink-0"
                />
              </div>
              <p className="mt-3 text-3xl font-bold tabular-nums text-[#1D5421] dark:text-[var(--brand)]">
                <bdi dir="ltr">{formatPiastresToEgp(data.kpis.periodCollectedCents)}</bdi>
              </p>
            </div>

            <div className="lord-kpi bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
              <div className="flex items-center justify-between min-h-[28px] text-[var(--muted)] text-xs font-medium">
                <span>إجمالي اللي ليك بره</span>
                <LordIconBadge name="alert" className="w-6 h-6" tone="danger" target=".lord-kpi" />
              </div>
              <p className="mt-3 text-3xl font-bold tabular-nums text-[var(--danger)]">
                <bdi dir="ltr">{formatPiastresToEgp(data.kpis.totalOutstandingCents)}</bdi>
              </p>
            </div>

            <div className="lord-kpi bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200">
              <div className="flex items-center justify-between min-h-[28px] text-[var(--muted)] text-xs font-medium">
                <span>مشتركين عليهم فلوس</span>
                <LordIconBadge name="users" className="w-6 h-6" target=".lord-kpi" />
              </div>
              <p className="mt-3 text-3xl font-bold tabular-nums">{data.kpis.membersWithBalance}</p>
            </div>
          </div>
        )}

        {/* Tabs + Filters */}
        <div data-pdf-ignore="true" className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-[var(--border)] pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
                tab === 'ledger' ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]' : 'bg-[var(--paper)] border border-[var(--border)] text-[var(--text)] hover:bg-[var(--warm)]'
              }`}
            >
              سجل الفلوس
            </button>
            <button
              type="button"
              onClick={() => setTab('outstanding')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
                tab === 'outstanding' ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]' : 'bg-[var(--paper)] border border-[var(--border)] text-[var(--text)] hover:bg-[var(--warm)]'
              }`}
            >
              اللي ليك بره (لحد النهاردة)
            </button>
          </div>

          {tab === 'ledger' && (
            <div className="flex flex-wrap items-center gap-2">
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="من تاريخ" className="h-10 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs" />
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="لحد تاريخ" className="h-10 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs" />
              <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="طريقة الدفع" className="h-10 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs">
                <option value="all">كل الطرق</option>
                <option value="cash">كاش</option>
                <option value="card">فيزا / كارت</option>
                <option value="bank_transfer">تحويل بنكي</option>
                <option value="mobile_wallet">محفظة</option>
              </select>
            </div>
          )}
        </div>

        {/* Table */}
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-5">
              <SkeletonRows rows={6} cols={6} />
            </div>
          ) : tab === 'ledger' ? (
            data?.ledger?.length === 0 ? (
              <div className="p-6"><EmptyState title="مفيش دفعات في الفترة دي" /></div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-start">
                  <thead className="bg-[var(--warm)] border-b border-[var(--border)] text-xs text-[var(--muted)]">
                    <tr>
                      <th className="py-3.5 px-4 text-start font-semibold">الإيصال</th>
                      <th className="py-3.5 px-4 text-start font-semibold">المشترك</th>
                      <th className="py-3.5 px-4 text-start font-semibold">الباقة</th>
                      <th className="py-3.5 px-4 text-start font-semibold">المبلغ</th>
                      <th className="py-3.5 px-4 text-start font-semibold">الطريقة / المرجع</th>
                      <th className="py-3.5 px-4 text-start font-semibold">التاريخ</th>
                      <th data-pdf-ignore="true" className="py-3.5 px-4 text-center font-semibold">الإيصال / إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {data?.ledger?.map((p: any) => (
                      <tr key={p.id} className="hover:bg-[var(--row-hover)] transition-colors">
                        <td className="py-3.5 px-4 text-xs font-semibold tabular-nums whitespace-nowrap"><bdi dir="ltr">{formatShortReceiptNo(p.receiptNo)}</bdi></td>
                        <td className="py-3.5 px-4 font-semibold">
                          <Link to={`/app/${tenantSlug}/members/${p.memberId}`} className="hover:underline">{p.memberName}</Link>
                        </td>
                        <td className="py-3.5 px-4 text-xs">{p.planName}</td>
                        <td className="py-3.5 px-4 text-xs font-bold tabular-nums">
                          <bdi dir="ltr">{formatPiastresToEgp(p.amountCents)}</bdi>
                          {BigInt(p.refundedCents) > 0n && (
                            <span className="block text-[var(--danger)] font-normal">
                              اترجع: <bdi dir="ltr">{formatPiastresToEgp(p.refundedCents)}</bdi>
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs">
                          <span>{p.methodLabel}</span>
                          {p.reference && <span className="block text-[var(--muted)]"><bdi dir="ltr">{p.reference}</bdi></span>}
                        </td>
                        <td className="py-3.5 px-4 text-xs">{formatArabicDateTime(p.paidAt)}</td>
                        <td data-pdf-ignore="true" className="py-3.5 px-4">
                          <div className="flex items-center justify-center gap-2">
                            <ReceiptIconButton
                              title={`اطبع إيصال ${formatShortReceiptNo(p.receiptNo)}`}
                              onClick={() =>
                                setReceiptData({
                                  id: p.id,
                                  receiptNo: p.receiptNo,
                                  memberName: p.memberName,
                                  planName: p.planName,
                                  amountCents: p.amountCents,
                                  refundedCents: p.refundedCents,
                                  methodLabel: p.methodLabel,
                                  reference: p.reference,
                                  note: p.note,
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
                                  setRefundRow(p);
                                  setRefundForm({ amountEgp: String(Number(BigInt(p.refundableCents)) / 100), reason: '', reference: '' });
                                }}
                                title="رجّع الفلوس"
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--danger)] hover:underline whitespace-nowrap"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>رجّع</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : data?.outstanding?.length === 0 ? (
            <div className="p-6"><EmptyState title="كل الاشتراكات متسددة تمام!" description="مفيش حد عليه فلوس دلوقتي." /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-start">
                <thead className="bg-[var(--warm)] border-b border-[var(--border)] text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-3.5 px-4 text-start font-semibold">المشترك</th>
                    <th className="py-3.5 px-4 text-start font-semibold">الباقة</th>
                    <th className="py-3.5 px-4 text-start font-semibold">بيخلص يوم</th>
                    <th className="py-3.5 px-4 text-start font-semibold">الإجمالي</th>
                    <th className="py-3.5 px-4 text-start font-semibold">الباقي</th>
                    <th className="py-3.5 px-4 text-start font-semibold">تحصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {data?.outstanding?.map((o: any) => (
                    <tr key={o.subscriptionId} className="hover:bg-[var(--row-hover)] transition-colors">
                      <td className="py-3.5 px-4 font-semibold">
                        <Link to={`/app/${tenantSlug}/members/${o.memberId}`} className="hover:underline">{o.memberName}</Link>
                      </td>
                      <td className="py-3.5 px-4 text-xs">{o.planName}</td>
                      <td className="py-3.5 px-4 text-xs tabular-nums">{formatArabicDate(o.endsOn)}</td>
                      <td className="py-3.5 px-4 text-xs tabular-nums"><bdi dir="ltr">{formatPiastresToEgp(o.netBilledCents)}</bdi></td>
                      <td className="py-3.5 px-4 text-xs font-bold text-[var(--danger)] tabular-nums">
                        <bdi dir="ltr">{formatPiastresToEgp(o.dueCents)}</bdi>
                      </td>
                      <td className="py-3.5 px-4">
                        {can('collectPayments') ? (
                          <button
                            type="button"
                            onClick={() => {
                              setCollectRow(o);
                              setCollectForm({ amountEgp: String(Number(BigInt(o.dueCents)) / 100), method: 'cash', reference: '', note: '' });
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-xs font-semibold hover:brightness-95"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            <span>حصّل دفعة</span>
                          </button>
                        ) : (
                          <span className="text-xs text-[var(--muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Collect Modal */}
      <Modal open={Boolean(collectRow)} onClose={() => setCollectRow(null)} title={`تحصيل دفعة: ${collectRow?.memberName ?? ''}`}>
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
            <button type="button" onClick={() => setCollectRow(null)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={saving} className={primaryBtnClass}>سجّل التحصيل</button>
          </div>
        </form>
      </Modal>

      {/* Refund Modal */}
      <Modal open={Boolean(refundRow)} onClose={() => setRefundRow(null)} title={`رجّع فلوس الإيصال: ${formatShortReceiptNo(refundRow?.receiptNo)}`}>
        <form onSubmit={handleRefund} className="space-y-4">
          <div>
            <label className={labelClass}>المبلغ اللي هيرجع (ج.م) *</label>
            <input required dir="ltr" value={refundForm.amountEgp} onChange={(e) => setRefundForm({ ...refundForm, amountEgp: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>السبب *</label>
            <input required value={refundForm.reason} onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })} className={inputClass} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRefundRow(null)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={saving} className="min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold">أكّد الترجيع</button>
          </div>
        </form>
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
