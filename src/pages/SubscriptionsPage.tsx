import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Snowflake, PlayCircle, RefreshCw } from 'lucide-react';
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
import { authFetch } from '../lib/firebase.ts';
import { type CoverageState } from '../domain/coverage.ts';
import { formatPiastresToEgp } from '../domain/money.ts';
import { formatArabicDate } from '../domain/cairo.ts';

interface SubRow {
  id: string;
  memberId: string;
  memberName: string;
  memberPhone: string | null;
  planName: string;
  startsOn: string;
  endsOn: string;
  recordState: 'valid' | 'cancelled';
  coverageState: CoverageState;
  netCents: string;
  collectedCents: string;
  dueCents: string;
  openFreeze: { id: string; startOn: string; plannedResumeOn: string } | null;
  renewedFromId: string | null;
}

export function SubscriptionsPage() {
  const { tenantSlug, ctx, role, permissions, can, todayCairo } = useTenantContext();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rows, setRows] = useState<SubRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const [freezeSub, setFreezeSub] = useState<SubRow | null>(null);
  const [freezeForm, setFreezeForm] = useState({ startOn: '', plannedResumeOn: '', reason: '' });
  const [saving, setSaving] = useState(false);

  const loadSubs = async () => {
    if (!tenantSlug) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      const res = await authFetch(`/api/app/${tenantSlug}/subscriptions?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل سجل الاشتراكات.');
      setRows(json.subscriptions ?? []);
    } catch (err: any) {
      setError(err?.message ?? 'في مشكلة في الاتصال بالسيرفر.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSubs();
  }, [tenantSlug, from, to]);

  const handleFreeze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!freezeSub) return;
    setSaving(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/subscriptions/${freezeSub.id}/freeze`, {
        method: 'POST',
        body: JSON.stringify(freezeForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نجمّد الاشتراك.');
      setToast({ type: 'success', message: `تم تجميد الاشتراك لمدة ${json.freezeDays} يوم.` });
      setFreezeSub(null);
      await loadSubs();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSaving(false);
    }
  };

  const handleResume = async (subId: string) => {
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/subscriptions/${subId}/resume`, {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نفكّ تجميد الاشتراك.');
      setToast({ type: 'success', message: 'تمام، اتفكّ تجميد الاشتراك ورجع شغّال.' });
      await loadSubs();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    }
  };

  return (
    <WorkspaceShell title="الاشتراكات" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div className="space-y-5">
        <div>
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/doodle-outline-56-file-text-hover-pinch_7f8b12a1.gif"
              alt=""
              aria-hidden="true"
              className="w-9 h-9 object-contain shrink-0 dark:invert"
            />
            <h1 className="text-2xl md:text-[28px] font-bold">كل الاشتراكات</h1>
          </div>
          <p className="text-sm text-[var(--muted)] mt-1">
            تابع كل الاشتراكات الجديدة والمتجددة، وجمّد أو فكّ التجميد بسهولة.
          </p>
        </div>

        {/* Date Filter explicitly labeled تاريخ بداية الاشتراك */}
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-4 flex flex-wrap items-end gap-4">
          <div className="text-xs font-bold text-[var(--muted)] pb-3">تاريخ بداية الاشتراك:</div>
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1">من</label>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-10 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1">لحد</label>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-10 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm"
            />
          </div>
          {(from || to) && (
            <button
              type="button"
              onClick={() => {
                setFrom('');
                setTo('');
              }}
              className={secondaryBtnClass}
            >
              امسح الفلتر
            </button>
          )}
        </div>

        {error && <ErrorBanner message={error} onRetry={loadSubs} />}

        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-5">
              <SkeletonRows rows={6} cols={6} />
            </div>
          ) : rows.length === 0 ? (
            <div className="p-6">
              <EmptyState title="مفيش اشتراكات في الفترة دي" description="غيّر التاريخ أو ضيف مشترك جديد من صفحة المشتركين." />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-start">
                <thead className="bg-[var(--warm)] border-b border-[var(--border)] text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-3.5 px-4 text-start font-semibold">المشترك</th>
                    <th className="py-3.5 px-4 text-start font-semibold">الباقة</th>
                    <th className="py-3.5 px-4 text-start font-semibold">المدة</th>
                    <th className="py-3.5 px-4 text-start font-semibold">الحالة</th>
                    <th className="py-3.5 px-4 text-start font-semibold">السعر / الباقي</th>
                    <th className="py-3.5 px-4 text-start font-semibold">تعمل إيه</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {rows.map((s) => (
                    <tr key={s.id} className="hover:bg-[var(--row-hover)] transition-colors">
                      <td className="py-3.5 px-4">
                        <Link to={`/app/${tenantSlug}/members/${s.memberId}`} className="font-semibold hover:underline">
                          {s.memberName}
                        </Link>
                        {s.renewedFromId && (
                          <span className="ms-2 text-[10px] px-2 py-0.5 rounded-full bg-[var(--lime-soft)] text-[var(--on-brand)] font-semibold">
                            تجديد
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs">{s.planName}</td>
                      <td className="py-3.5 px-4 text-xs tabular-nums">
                        {formatArabicDate(s.startsOn)} ← {formatArabicDate(s.endsOn)}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge state={s.coverageState} />
                      </td>
                      <td className="py-3.5 px-4 text-xs tabular-nums">
                        <div><bdi dir="ltr">{formatPiastresToEgp(s.netCents)}</bdi></div>
                        {BigInt(s.dueCents) > 0n && (
                          <div className="text-[var(--danger)] font-semibold">
                            عليه: <bdi dir="ltr">{formatPiastresToEgp(s.dueCents)}</bdi>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/app/${tenantSlug}/members/${s.memberId}`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--focus)] hover:underline"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>افتح</span>
                          </Link>
                          {can('freezeSubscriptions') && s.recordState === 'valid' && !s.openFreeze && s.coverageState !== 'expired' && (
                            <button
                              type="button"
                              onClick={() => {
                                setFreezeSub(s);
                                setFreezeForm({ startOn: todayCairo, plannedResumeOn: '', reason: '' });
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted)] hover:text-[var(--text)]"
                            >
                              <Snowflake className="w-3.5 h-3.5" />
                              <span>جمّد</span>
                            </button>
                          )}
                          {can('freezeSubscriptions') && s.openFreeze && (
                            <button
                              type="button"
                              onClick={() => handleResume(s.id)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4E6E] dark:text-[#9CD1F3] hover:underline"
                            >
                              <PlayCircle className="w-3.5 h-3.5" />
                              <span>فكّ التجميد</span>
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
      </div>

      <Modal open={Boolean(freezeSub)} onClose={() => setFreezeSub(null)} title={`تجميد اشتراك: ${freezeSub?.memberName ?? ''}`}>
        <form onSubmit={handleFreeze} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>هيبدأ التجميد من يوم *</label>
              <input type="date" required value={freezeForm.startOn} onChange={(e) => setFreezeForm({ ...freezeForm, startOn: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>ناوي يرجع يوم *</label>
              <input type="date" required value={freezeForm.plannedResumeOn} onChange={(e) => setFreezeForm({ ...freezeForm, plannedResumeOn: e.target.value })} className={inputClass} />
            </div>
          </div>
          <div>
            <label className={labelClass}>سبب التجميد *</label>
            <input required value={freezeForm.reason} onChange={(e) => setFreezeForm({ ...freezeForm, reason: e.target.value })} placeholder="مثلاً: مسافر أو عنده إصابة" className={inputClass} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setFreezeSub(null)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={saving} className={primaryBtnClass}>أكّد التجميد</button>
          </div>
        </form>
      </Modal>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}
