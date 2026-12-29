import { useEffect, useState } from 'react';
import { Plus, Edit3, Check } from 'lucide-react';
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
import { DURATION_UNIT_LABELS } from '../domain/coverage.ts';

interface GymPlan {
  id: string;
  name: string;
  durationCount: number;
  durationUnit: 'day' | 'week' | 'month';
  priceCents: string;
  benefits: string[];
  availableForNew: boolean;
}

export function PlansPage() {
  const { tenantSlug, ctx, role, permissions, can } = useTenantContext();
  const [plans, setPlans] = useState<GymPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<GymPlan | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: '',
    durationCount: 1,
    durationUnit: 'month' as 'day' | 'week' | 'month',
    priceEgp: '',
    benefitsText: '',
    availableForNew: true,
  });

  const loadPlans = async () => {
    if (!tenantSlug) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/plans`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل الباقات.');
      setPlans(json.plans ?? []);
    } catch (err: any) {
      setError(err?.message ?? 'في مشكلة في الاتصال بالسيرفر.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPlans();
  }, [tenantSlug]);

  const openNew = () => {
    setEditing(null);
    setFormError(null);
    setForm({
      name: '',
      durationCount: 1,
      durationUnit: 'month',
      priceEgp: '',
      benefitsText: '',
      availableForNew: true,
    });
    setDialogOpen(true);
  };

  const openEdit = (plan: GymPlan) => {
    setEditing(plan);
    setFormError(null);
    setForm({
      name: plan.name,
      durationCount: plan.durationCount,
      durationUnit: plan.durationUnit,
      priceEgp: String(Number(BigInt(plan.priceCents)) / 100),
      benefitsText: (plan.benefits ?? []).join('\n'),
      availableForNew: plan.availableForNew,
    });
    setDialogOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const benefits = form.benefitsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const url = editing
        ? `/api/app/${tenantSlug}/plans/${editing.id}`
        : `/api/app/${tenantSlug}/plans`;
      const method = editing ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify({
          name: form.name,
          durationCount: Number(form.durationCount),
          durationUnit: form.durationUnit,
          priceEgp: form.priceEgp,
          benefits,
          availableForNew: form.availableForNew,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFormError(json.error ?? 'معرفناش نحفظ الباقة.');
        return; // Preserve user input on validation failure
      }
      setToast({
        type: 'success',
        message: editing ? 'الباقة اتعدّلت تمام (الاشتراكات القديمة فضلت بسعرها).' : 'الباقة انضافت تمام.',
      });
      setDialogOpen(false);
      await loadPlans();
    } catch (err: any) {
      setFormError(err?.message ?? 'في مشكلة في الاتصال بالسيرفر.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkspaceShell title="الباقات" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-[28px] font-bold">الباقات</h1>
            <p className="text-sm text-[var(--muted)] mt-1">
              أي تعديل في السعر أو المدة بيمشي على الاشتراكات الجديدة بس، والقدام بيفضلوا بسعرهم.
            </p>
          </div>
          {can('managePlans') && (
            <button type="button" onClick={openNew} className={primaryBtnClass}>
              <Plus className="w-4 h-4" />
              <span>باقة جديدة</span>
            </button>
          )}
        </div>

        {error && <ErrorBanner message={error} onRetry={loadPlans} />}

        {loading ? (
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6">
            <SkeletonRows rows={3} cols={3} />
          </div>
        ) : plans.length === 0 ? (
          <EmptyState
            title="لسه مفيش باقات"
            description="ضيف أول باقة للجيم عشان الاستقبال يقدر يسجّل مشتركين ويجدّد اشتراكاتهم."
            actionLabel={can('managePlans') ? 'باقة جديدة' : undefined}
            onAction={can('managePlans') ? openNew : undefined}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {plans.map((p) => (
              <div
                key={p.id}
                className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6 flex flex-col justify-between gap-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold">{p.name}</h2>
                      <p className="text-xs text-[var(--muted)] mt-0.5">
                        المدة: {p.durationCount} {DURATION_UNIT_LABELS[p.durationUnit] ?? p.durationUnit}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                        p.availableForNew
                          ? 'bg-[var(--lime-soft)] text-[var(--on-brand)]'
                          : 'bg-[#EAEBE6] text-[#51594A] dark:bg-[#272B23] dark:text-[#AFB7A5]'
                      }`}
                    >
                      {p.availableForNew ? 'مفتوحة للجديد' : 'موقوفة للجديد'}
                    </span>
                  </div>

                  <p className="mt-5 text-3xl font-bold tabular-nums">
                    <bdi dir="ltr">{formatPiastresToEgp(p.priceCents)}</bdi>
                  </p>

                  {p.benefits && p.benefits.length > 0 && (
                    <ul className="mt-5 space-y-2 text-sm text-[var(--muted)]">
                      {p.benefits.map((b, i) => (
                        <li key={i} className="flex items-center gap-2">
                          <Check className="w-4 h-4 text-[var(--focus)] shrink-0" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {can('managePlans') && (
                  <button type="button" onClick={() => openEdit(p)} className={`${secondaryBtnClass} w-full`}>
                    <Edit3 className="w-4 h-4" />
                    <span>عدّل الباقة</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal: باقة جديدة */}
      <Modal
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editing ? 'عدّل الباقة' : 'باقة جديدة'}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <div>
            <label className={labelClass}>اسم الباقة *</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="مثلاً: شهري شامل"
              className={inputClass}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>المدة *</label>
              <input
                type="number"
                min={1}
                max={365}
                required
                value={form.durationCount}
                onChange={(e) => setForm({ ...form, durationCount: Number(e.target.value) })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>الوحدة *</label>
              <select
                value={form.durationUnit}
                onChange={(e) => setForm({ ...form, durationUnit: e.target.value as any })}
                className={inputClass}
              >
                <option value="day">يوم</option>
                <option value="week">أسبوع</option>
                <option value="month">شهر</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelClass}>السعر (ج.م) *</label>
            <input
              required
              dir="ltr"
              value={form.priceEgp}
              onChange={(e) => setForm({ ...form, priceEgp: e.target.value })}
              placeholder="500"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>المميزات (كل ميزة في سطر)</label>
            <textarea
              rows={3}
              value={form.benefitsText}
              onChange={(e) => setForm({ ...form, benefitsText: e.target.value })}
              placeholder={'صالة حديد\nكارديو كامل\nلوكر يومي'}
              className="w-full p-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm focus:outline-none focus:border-[var(--ink)] focus:ring-[3px] focus:ring-[var(--brand)]/35 dark:focus:border-[var(--brand)] dark:focus:ring-[var(--brand)]/20 transition-all"
            />
          </div>
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={form.availableForNew}
              onChange={(e) => setForm({ ...form, availableForNew: e.target.checked })}
              className="w-4 h-4 accent-[var(--focus)]"
            />
            <span>متاحة للاشتراكات الجديدة</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setDialogOpen(false)} className={secondaryBtnClass}>
              إلغاء
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClass}>
              {saving ? 'بنحفظ...' : editing ? 'احفظ التعديلات' : 'ضيف الباقة'}
            </button>
          </div>
        </form>
      </Modal>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}
