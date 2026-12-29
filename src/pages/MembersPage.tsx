import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Search, ChevronRight, ChevronLeft, Trash2 } from 'lucide-react';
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
  primaryBtnClass,
  secondaryBtnClass,
} from '../components/UiPrimitives.tsx';
import { useTenantContext } from '../hooks/useTenantContext.ts';
import { authFetch, readApiJson } from '../lib/firebase.ts';
import { DEPARTMENT_LABELS, type CoverageState } from '../domain/coverage.ts';
import { formatPiastresToEgp } from '../domain/money.ts';
import { formatArabicDate } from '../domain/cairo.ts';
import { PdfExportButton } from '../components/PdfExportButton.tsx';

interface MemberRow {
  id: string;
  displayName: string;
  phoneE164: string | null;
  department: 'men' | 'women' | 'unspecified';
  joinedOn: string;
  planName: string | null;
  endsOn: string | null;
  coverageState: CoverageState;
  dueCents: string;
}

interface PlanOption {
  id: string;
  name: string;
  priceCents: string;
  availableForNew: boolean;
}

export function MembersPage() {
  const { tenantSlug, ctx, role, permissions, can, branches, todayCairo } = useTenantContext();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState(searchParams.get('search') ?? '');
  const [department, setDepartment] = useState<'all' | 'men' | 'women' | 'unspecified'>('all');
  const [status, setStatus] = useState(searchParams.get('status') ?? 'all');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);

  const [rows, setRows] = useState<MemberRow[]>([]);
  const [counts, setCounts] = useState({ all: 0, men: 0, women: 0, unspecified: 0 });
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    displayName: '',
    phone: '',
    email: '',
    department: 'men' as 'men' | 'women' | 'unspecified',
    branchId: '',
    notes: '',
    planId: '',
    startsOn: '',
    discountCode: '',
    initialPaymentEgp: '',
    paymentMethod: 'cash' as 'cash' | 'card' | 'bank_transfer' | 'mobile_wallet',
    paymentReference: '',
  });

  const loadMembers = async () => {
    if (!tenantSlug) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        search,
        department,
        status,
        sort,
        page: String(page),
        pageSize: '12',
      });
      const res = await authFetch(`/api/app/${tenantSlug}/members?${qs.toString()}`);
      const json = await readApiJson(res, 'معرفناش نحمّل قايمة المشتركين.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل قايمة المشتركين.');
      setRows(json.members ?? []);
      setCounts(json.counts ?? { all: 0, men: 0, women: 0, unspecified: 0 });
      setTotalPages(json.pagination?.totalPages ?? 1);
    } catch (err: any) {
      setError(err?.message ?? 'في مشكلة في الاتصال بالسيرفر.');
    } finally {
      setLoading(false);
    }
  };

  const [deleteTarget, setDeleteTarget] = useState<MemberRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/members/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const json = await readApiJson(res, 'معرفناش نحذف المشترك.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحذف المشترك.');
      const deletedName = deleteTarget.displayName;
      setDeleteTarget(null);
      setToast({ type: 'success', message: `تم حذف «${deletedName}» نهائياً.` });
      await loadMembers();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نحذف المشترك.' });
    } finally {
      setDeleting(false);
    }
  };

  useEffect(() => {
    loadMembers();
  }, [tenantSlug, search, department, status, sort, page]);

  useEffect(() => {
    const fromUrl = searchParams.get('search');
    if (fromUrl !== null && fromUrl !== search) {
      setSearch(fromUrl);
      setPage(1);
    }
  }, [searchParams]);

  const openCreateModal = async () => {
    setForm((prev) => ({
      ...prev,
      branchId: branches[0]?.id ?? '',
      startsOn: todayCairo,
    }));
    setCreateOpen(true);
    const res = await authFetch(`/api/app/${tenantSlug}/plans`);
    if (res.ok) {
      const json = await res.json();
      setPlans((json.plans ?? []).filter((p: PlanOption) => p.availableForNew));
    }
  };

  const handleExport = async (format: 'csv' | 'xlsx') => {
    try {
      const qs = new URLSearchParams({ search, department, status, sort, format });
      const res = await authFetch(`/api/app/${tenantSlug}/members/export?${qs.toString()}`);
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? 'معرفناش نطلّع الملف.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `members.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setToast({ type: 'success', message: `ملف ${format.toUpperCase()} نزل تمام.` });
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نطلّع الملف.' });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/members`, {
        method: 'POST',
        body: JSON.stringify({
          displayName: form.displayName,
          phone: form.phone || null,
          email: form.email || null,
          department: form.department,
          branchId: form.branchId || branches[0]?.id,
          notes: form.notes || null,
          planId: form.planId || null,
          startsOn: form.startsOn || todayCairo || undefined,
          discountCode: form.discountCode || null,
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
        message: json.duplicateWarning ? `المشترك اتحفظ. ${json.duplicateWarning}` : 'المشترك انضاف تمام.',
      });
      setCreateOpen(false);
      setForm({
        displayName: '',
        phone: '',
        email: '',
        department: 'men',
        branchId: branches[0]?.id ?? '',
        notes: '',
        planId: '',
        startsOn: todayCairo,
        discountCode: '',
        initialPaymentEgp: '',
        paymentMethod: 'cash',
        paymentReference: '',
      });
      await loadMembers();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نحفظ المشترك.' });
    } finally {
      setSaving(false);
    }
  };

  const deptTabs = [
    { key: 'all' as const, label: 'الكل', count: counts.all },
    { key: 'men' as const, label: 'رجالة', count: counts.men },
    { key: 'women' as const, label: 'ستات', count: counts.women },
    { key: 'unspecified' as const, label: 'مش متحدد', count: counts.unspecified },
  ];

  return (
    <WorkspaceShell title="المشتركين" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <h1 className="text-2xl md:text-[28px] font-bold">المشتركين</h1>
          <div className="flex flex-wrap items-center gap-2">
            {can('exportMembers') && (
              <>
                <PdfExportButton
                  targetRef={tableRef}
                  fileName={`qowwa-members-${todayCairo || 'list'}.pdf`}
                  label="تحميل PDF"
                  disabled={loading || rows.length === 0}
                  className="!h-11 !w-11 !min-h-[44px]"
                  meta={{
                    title: 'كشف المشتركين وحالة الاشتراكات',
                    subtitle: `المعروضين: ${rows.length} مشترك · رجالة: ${counts.men} · ستات: ${counts.women}`,
                    categoryLabel: 'كشف أعضاء الجيم',
                    gymName: ctx?.tenant.name,
                    periodLabel: todayCairo ? formatArabicDate(todayCairo) : undefined,
                    preparedBy: role === 'owner' ? 'صاحب الجيم' : role === 'trainer' ? 'المدرب' : 'الاستقبال',
                  }}
                  onSuccess={(message) => setToast({ type: 'success', message })}
                  onError={(message) => setToast({ type: 'error', message })}
                />
                <button
                  type="button"
                  onClick={() => handleExport('csv')}
                  title="طلّع CSV"
                  aria-label="طلّع CSV"
                  className="h-11 w-11 rounded-xl border border-[#0F766E]/25 bg-[#F0FDFA] hover:bg-[#CCFBF1] text-[#0F766E] dark:bg-[#0F2A28] dark:border-[#2DD4BF]/35 dark:text-[#5EEAD4] inline-flex items-center justify-center transition-colors active:scale-90 shrink-0"
                >
                  <span className="px-1.5 py-0.5 rounded bg-[#0F766E] text-white text-[9px] font-black tracking-tight leading-none">
                    CSV
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('xlsx')}
                  title="طلّع Excel"
                  aria-label="طلّع Excel"
                  className="h-11 w-11 rounded-xl border border-[#15803D]/25 bg-[#F0FDF4] hover:bg-[#DCFCE7] text-[#15803D] dark:bg-[#102618] dark:border-[#4ADE80]/35 dark:text-[#86EFAC] inline-flex items-center justify-center transition-colors active:scale-90 shrink-0"
                >
                  <span className="px-1.5 py-0.5 rounded bg-[#15803D] text-white text-[9px] font-black tracking-tight leading-none">
                    XLS
                  </span>
                </button>
              </>
            )}
            {can('manageMembers') && (
              <button type="button" onClick={openCreateModal} className={primaryBtnClass}>
                <Plus className="w-4 h-4" />
                <span>ضيف مشترك</span>
              </button>
            )}
          </div>
        </div>

        {/* Filters bar */}
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[var(--muted)] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="دوّر بالاسم أو رقم الموبايل"
                className={`${inputClass} pr-10`}
              />
            </div>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              aria-label="فلتر بالحالة"
              className="h-11 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm"
            >
              <option value="all">كل الحالات</option>
              <option value="active">شغّال</option>
              <option value="expiring">قرّب يخلص</option>
              <option value="frozen">متجمّد</option>
              <option value="expired">خلص</option>
              <option value="scheduled">متجدول</option>
              <option value="none">من غير باقة</option>
            </select>
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              aria-label="الترتيب"
              className="h-11 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm"
            >
              <option value="newest">الأحدث</option>
              <option value="ending_soon">اللي هيخلص الأول</option>
              <option value="name">بالاسم</option>
              {can('viewFinancials') && <option value="due_desc">الأكتر باقي عليه فلوس</option>}
            </select>
          </div>

          {/* Segmented department filter */}
          <div className="flex flex-wrap items-center gap-2">
            {deptTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setDepartment(tab.key);
                  setPage(1);
                }}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition flex items-center gap-2 ${
                  department === tab.key
                    ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]'
                    : 'bg-[var(--warm)] text-[var(--text)] hover:bg-[var(--row-hover)] border border-[var(--border)]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="tabular-nums opacity-80">{tab.count}</span>
              </button>
            ))}
          </div>
        </div>

        {error && <ErrorBanner message={error} onRetry={loadMembers} />}

        {/* Table */}
        <div ref={tableRef} className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-5">
              <SkeletonRows rows={6} cols={6} />
            </div>
          ) : rows.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="مفيش مشتركين بنفس البحث"
                description="جرّب تغيّر البحث أو الفلتر، أو ضيف مشترك جديد."
                actionLabel={can('manageMembers') ? 'ضيف مشترك' : undefined}
                onAction={can('manageMembers') ? openCreateModal : undefined}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-start">
                <thead className="bg-[var(--warm)] border-b border-[var(--border)] text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-3.5 px-4 font-semibold text-start">المشترك</th>
                    <th className="py-3.5 px-4 font-semibold text-start">القسم</th>
                    <th className="py-3.5 px-4 font-semibold text-start">الباقة</th>
                    <th className="py-3.5 px-4 font-semibold text-start">تاريخ الانتهاء</th>
                    <th className="py-3.5 px-4 font-semibold text-start">الحالة</th>
                    {can('viewFinancials') && <th className="py-3.5 px-4 font-semibold text-start">الباقي عليه</th>}
                    {role === 'owner' && <th className="py-3.5 px-4 font-semibold text-center w-16" data-pdf-ignore="true">حذف</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {rows.map((m) => (
                    <tr key={m.id} className="hover:bg-[var(--row-hover)] transition-colors">
                      <td className="py-3.5 px-4">
                        <Link
                          to={`/app/${tenantSlug}/members/${m.id}`}
                          className="font-semibold text-[var(--text)] hover:underline block"
                        >
                          {m.displayName}
                        </Link>
                        {m.phoneE164 && (
                          <span className="text-xs text-[var(--muted)] tabular-nums">
                            <bdi dir="ltr">{m.phoneE164}</bdi>
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[var(--muted)]">{DEPARTMENT_LABELS[m.department]}</td>
                      <td className="py-3.5 px-4 text-xs">{m.planName ?? '—'}</td>
                      <td className="py-3.5 px-4 text-xs tabular-nums">
                        {m.endsOn ? formatArabicDate(m.endsOn) : '—'}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge state={m.coverageState} />
                      </td>
                      {can('viewFinancials') && (
                        <td className="py-3.5 px-4 text-xs font-semibold tabular-nums">
                          {BigInt(m.dueCents) > 0n ? (
                            <span className="text-[var(--danger)]">
                              <bdi dir="ltr">{formatPiastresToEgp(m.dueCents)}</bdi>
                            </span>
                          ) : (
                            <span className="text-[var(--muted)]">خالص</span>
                          )}
                        </td>
                      )}
                      {role === 'owner' && (
                        <td className="py-3.5 px-4 text-center" data-pdf-ignore="true">
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(m)}
                            title={`احذف ${m.displayName}`}
                            aria-label={`احذف ${m.displayName}`}
                            className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-[var(--danger)]/25 bg-[var(--danger)]/5 text-[var(--danger)] hover:bg-[var(--danger)]/15 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {!loading && totalPages > 1 && (
            <div className="px-4 py-3 border-t border-[var(--border)] flex items-center justify-between text-xs">
              <span className="text-[var(--muted)]">
                صفحة {page} من {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className={secondaryBtnClass}
                >
                  <ChevronRight className="w-4 h-4" />
                  <span>اللي فات</span>
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className={secondaryBtnClass}
                >
                  <span>اللي جاي</span>
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Create Member Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="ضيف مشترك جديد"
        description="المشترك وأول اشتراك والدفعة الأولى بيتحفظوا كلهم مرة واحدة."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className={labelClass}>اسم المشترك *</label>
              <input
                required
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                placeholder="الاسم ثلاثي"
                className={inputClass}
              />
            </div>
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
              <label className={labelClass}>الإيميل</label>
              <input
                type="email"
                dir="ltr"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="name@example.com"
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
            {branches.length > 0 && (
              <div>
                <label className={labelClass}>الفرع</label>
                <select
                  value={form.branchId}
                  onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                  className={inputClass}
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="p-4 rounded-xl bg-[var(--warm)] border border-[var(--border)] space-y-3">
            <h3 className="text-xs font-bold text-[var(--muted)]">أول اشتراك (اختياري)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>الباقة</label>
                <select
                  value={form.planId}
                  onChange={(e) => setForm({ ...form, planId: e.target.value })}
                  className={inputClass}
                >
                  <option value="">من غير باقة دلوقتي</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatPiastresToEgp(p.priceCents)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>يبدأ يوم</label>
                <input
                  type="date"
                  value={form.startsOn}
                  onChange={(e) => setForm({ ...form, startsOn: e.target.value })}
                  className={inputClass}
                />
              </div>
            </div>
            {form.planId && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelClass}>كود خصم</label>
                  <input
                    dir="ltr"
                    value={form.discountCode}
                    onChange={(e) => setForm({ ...form, discountCode: e.target.value })}
                    placeholder="SAVE10"
                    className={inputClass}
                  />
                </div>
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
                  <div className="sm:col-span-3">
                    <label className={labelClass}>رقم المرجع *</label>
                    <input
                      required
                      dir="ltr"
                      value={form.paymentReference}
                      onChange={(e) => setForm({ ...form, paymentReference: e.target.value })}
                      placeholder="رقم الإيصال أو التحويل"
                      className={inputClass}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <label className={labelClass}>ملاحظات</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full p-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm focus:outline-none focus:border-[var(--ink)] focus:ring-[3px] focus:ring-[var(--brand)]/35 dark:focus:border-[var(--brand)] dark:focus:ring-[var(--brand)]/20 transition-all"
              placeholder="أي ملاحظات صحية أو تمرين..."
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className={secondaryBtnClass}>
              إلغاء
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClass}>
              {saving ? 'بنحفظ...' : 'احفظ المشترك'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="تأكيد حذف المشترك نهائياً"
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/5 p-4 space-y-2 text-sm">
            <p className="font-bold text-[var(--danger)]">
              متأكد إنك عاوز تحذف «{deleteTarget?.displayName}» نهائياً؟
            </p>
            <p className="text-[var(--text)] leading-relaxed">
              الحذف ده نهائي ومينفعش ترجع فيه — هيتحذف معاه كل اشتراكاته، الدفعات والإيصالات، وسجل الحضور بتاعه.
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className={secondaryBtnClass}
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleConfirmDelete}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>{deleting ? 'بنحذف...' : 'أيوه، احذف نهائي'}</span>
            </button>
          </div>
        </div>
      </Modal>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}
