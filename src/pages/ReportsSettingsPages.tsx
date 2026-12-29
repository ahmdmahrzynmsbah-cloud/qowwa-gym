import { useEffect, useRef, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  Building2,
  Users,
  Bell,
  User,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  FileText,
  ScanSearch,
  RefreshCw,
  Settings,
  Loader2,
  Clock,
  ChevronDown,
  ChevronUp,
  Save,
  LogOut,
  KeyRound,
  Ban,
  RotateCcw,
  Trash2,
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
  primaryBtnClass,
  secondaryBtnClass,
} from '../components/UiPrimitives.tsx';
import { useTenantContext } from '../hooks/useTenantContext.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import { authFetch } from '../lib/firebase.ts';
import { formatPiastresToEgp } from '../domain/money.ts';
import { formatArabicDate, formatArabicDateTime } from '../domain/cairo.ts';
import { SAAS_ORDER_LABELS, SAAS_PAYMENT_METHOD_LABELS, STAFF_ROLE_LABELS } from '../domain/coverage.ts';
import { BrandMark } from '../components/BrandMark.tsx';
import { PdfExportButton } from '../components/PdfExportButton.tsx';
import { formatShortReceiptNo } from '../domain/receipt.ts';

// =============================================================================
// ReportsPage
// =============================================================================
export function ReportsPage() {
  const { tenantSlug, ctx, role, permissions } = useTenantContext();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const reportRef = useRef<HTMLDivElement>(null);

  const loadReports = async () => {
    if (!tenantSlug) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      const res = await authFetch(`/api/app/${tenantSlug}/reports?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل التقرير.');
      setData(json);
    } catch (err: any) {
      setError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReports();
  }, [tenantSlug, from, to]);

  return (
    <WorkspaceShell title="التقارير" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/doodle-outline-56-file-text-hover-pinch_7f8b12a1.gif"
              alt=""
              aria-hidden="true"
              className="w-9 h-9 object-contain shrink-0 dark:invert"
            />
            <h1 className="text-2xl md:text-[28px] font-bold">التقارير والأرقام</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="من تاريخ" className="h-10 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs" />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="لحد تاريخ" className="h-10 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs" />
            <PdfExportButton
              targetRef={reportRef}
              fileName={`qowwa-report-${from || 'latest'}-${to || 'today'}.pdf`}
              label="نزّل PDF"
              disabled={loading || !data}
              meta={{
                title: 'تقرير الأرقام والفلوس',
                subtitle: 'ملخص صافي الفلوس اللي دخلت، المرتجعات، الاشتراكات الجديدة والمتجددة، والزيارات.',
                categoryLabel: 'تقرير مالي وتشغيلي',
                gymName: ctx?.tenant.name,
                periodLabel: data?.range ? `من ${data.range.from} لحد ${data.range.to}` : undefined,
                preparedBy: role === 'owner' ? 'صاحب الجيم' : 'إدارة الجيم',
              }}
              onSuccess={(message) => setToast({ type: 'success', message })}
              onError={(message) => setToast({ type: 'error', message })}
            />
          </div>
        </div>

        {error && <ErrorBanner message={error} onRetry={loadReports} />}

        {loading || !data ? (
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6"><SkeletonRows rows={5} cols={4} /></div>
        ) : (
          <div ref={reportRef} className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[var(--paper)] dark:bg-[var(--revenue-card)] border border-[var(--border)] dark:border-white/10 rounded-2xl p-5">
                <p className="text-xs text-[var(--muted)] dark:text-white/70">صافي الفلوس اللي دخلت</p>
                <p className="mt-2 text-2xl font-bold tabular-nums text-[#1D5421] dark:text-[var(--brand)]">
                  <bdi dir="ltr">{formatPiastresToEgp(data.summary.netCashInflowCents)}</bdi>
                </p>
              </div>
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
                <p className="text-xs text-[var(--muted)]">إجمالي اللي اترجع</p>
                <p className="mt-2 text-2xl font-bold tabular-nums text-[var(--danger)]">
                  <bdi dir="ltr">{formatPiastresToEgp(data.summary.totalRefundedCents)}</bdi>
                </p>
              </div>
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
                <p className="text-xs text-[var(--muted)]">الاشتراكات (جديد / متجدد)</p>
                <p className="mt-2 text-2xl font-bold tabular-nums">
                  {data.summary.newSubsCount} / {data.summary.renewedSubsCount}
                </p>
              </div>
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
                <p className="text-xs text-[var(--muted)]">عدد الزيارات</p>
                <p className="mt-2 text-2xl font-bold tabular-nums">{data.summary.totalVisits}</p>
              </div>
            </div>

            <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6">
              <h2 className="text-base font-bold mb-1">الفلوس حسب طريقة الدفع</h2>
              <p className="text-xs text-[var(--muted)] mb-4">
                الفترة: {formatArabicDate(data.range.from)} — {formatArabicDate(data.range.to)} · {data.range.currency}
              </p>
              {data.paymentMethods.length === 0 ? (
                <p className="text-sm text-[var(--muted)] py-8 text-center">مفيش دفعات في الفترة دي.</p>
              ) : (
                <div className="h-[260px] w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.paymentMethods}>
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
                        cursor={{ fill: 'color-mix(in srgb, var(--brand) 10%, transparent)' }}
                        formatter={(val: any) => [`${val} ج.م`, 'المبلغ']}
                      />
                      <Bar dataKey="amountEgp" fill="var(--chart-bar)" radius={[8, 8, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}

// =============================================================================
// SettingsPage
// =============================================================================
export function SettingsPage() {
  const { tab = 'gym' } = useParams();
  const { tenantSlug, ctx, role, permissions, can, branches, reload } = useTenantContext();
  const { profile, refreshMe } = useAuth();
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const [gymForm, setGymForm] = useState({ name: '', phone: '', address: '' });
  const [profileForm, setProfileForm] = useState({ displayName: '', phone: '' });
  const [branchForm, setBranchForm] = useState({ name: '', address: '' });
  const [staffData, setStaffData] = useState<{ staff: any[]; invites: any[] }>({ staff: [], invites: [] });
  const [inviteForm, setInviteForm] = useState({ email: '', role: 'receptionist' as 'receptionist' | 'trainer', branchIds: [] as string[] });
  const [notifPrefs, setNotifPrefs] = useState<any[]>([
    { kind: 'expiring', label: 'الاشتراكات اللي قربت تخلص', inAppEnabled: true, whatsappOptIn: false },
    { kind: 'expired', label: 'الاشتراكات اللي خلصت', inAppEnabled: true, whatsappOptIn: false },
    { kind: 'payment_due', label: 'الفلوس المتبقية على المشتركين', inAppEnabled: true, whatsappOptIn: false },
    { kind: 'system', label: 'تنبيهات النظام', inAppEnabled: true, whatsappOptIn: false },
  ]);

  useEffect(() => {
    if (ctx?.tenant) {
      setGymForm({
        name: ctx.tenant.name ?? '',
        phone: ctx.tenant.phoneE164 ?? '',
        address: ctx.tenant.address ?? '',
      });
    }
    if (profile) {
      setProfileForm({
        displayName: profile.displayName ?? '',
        phone: profile.phoneE164 ?? '',
      });
    }
  }, [ctx, profile]);

  useEffect(() => {
    if (branches.length > 0 && inviteForm.branchIds.length === 0) {
      setInviteForm((prev) => ({ ...prev, branchIds: [branches[0].id] }));
    }
  }, [branches]);

  useEffect(() => {
    if (!tenantSlug) return;
    if (tab === 'staff' && role === 'owner') {
      authFetch(`/api/app/${tenantSlug}/staff`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setStaffData(d));
    }
    if (tab === 'notifications' && (role === 'owner' || can('viewNotifications'))) {
      authFetch(`/api/app/${tenantSlug}/settings/notifications`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.preferences?.length) {
            setNotifPrefs((prev) =>
              prev.map((item) => {
                const match = d.preferences.find((p: any) => p.kind === item.kind);
                return match ? { ...item, inAppEnabled: match.inAppEnabled, whatsappOptIn: match.whatsappOptIn } : item;
              }),
            );
          }
        });
    }
  }, [tenantSlug, tab, role, permissions.viewNotifications]);

  const saveGym = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch(`/api/app/${tenantSlug}/settings/gym`, {
      method: 'PATCH',
      body: JSON.stringify(gymForm),
    });
    const json = await res.json();
    if (!res.ok) setToast({ type: 'error', message: json.error ?? 'معرفناش نحفظ.' });
    else {
      setToast({ type: 'success', message: 'تمام، اتحدّثت بيانات الجيم.' });
      await reload();
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/me/preferences', {
      method: 'PATCH',
      body: JSON.stringify(profileForm),
    });
    const json = await res.json();
    if (!res.ok) setToast({ type: 'error', message: json.error ?? 'معرفناش نحفظ.' });
    else {
      setToast({ type: 'success', message: 'تمام، اتحدّث حسابك.' });
      await refreshMe();
    }
  };

  const addBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch(`/api/app/${tenantSlug}/branches`, {
      method: 'POST',
      body: JSON.stringify(branchForm),
    });
    const json = await res.json();
    if (!res.ok) setToast({ type: 'error', message: json.error ?? 'معرفناش نضيف الفرع.' });
    else {
      setToast({ type: 'success', message: 'تمام، الفرع اتضاف.' });
      setBranchForm({ name: '', address: '' });
      await reload();
    }
  };

  const sendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch(`/api/app/${tenantSlug}/staff/invite`, {
      method: 'POST',
      body: JSON.stringify(inviteForm),
    });
    const json = await res.json();
    if (!res.ok) setToast({ type: 'error', message: json.error ?? 'معرفناش نبعت الدعوة.' });
    else {
      setToast({ type: 'success', message: 'تمام، الدعوة اتعملت.' });
      setInviteForm({ email: '', role: 'receptionist', branchIds: branches[0] ? [branches[0].id] : [] });
      const r = await authFetch(`/api/app/${tenantSlug}/staff`);
      if (r.ok) setStaffData(await r.json());
    }
  };

  const saveNotifs = async () => {
    const res = await authFetch(`/api/app/${tenantSlug}/settings/notifications`, {
      method: 'PUT',
      body: JSON.stringify({
        items: notifPrefs.map(({ kind, inAppEnabled, whatsappOptIn }) => ({
          kind,
          inAppEnabled,
          whatsappOptIn,
        })),
      }),
    });
    if (res.ok) setToast({ type: 'success', message: 'تمام، اتحفظت إعدادات الإشعارات.' });
    else setToast({ type: 'error', message: 'معرفناش نحفظ الإعدادات.' });
  };

  const tabs = [
    { key: 'gym', label: 'بيانات الجيم', icon: Building2, show: role === 'owner' },
    { key: 'profile', label: 'حسابي', icon: User, show: true },
    { key: 'branches', label: 'الفروع', icon: Building2, show: role === 'owner' },
    { key: 'staff', label: 'الفريق والصلاحيات', icon: Users, show: role === 'owner' },
    { key: 'notifications', label: 'الإشعارات', icon: Bell, show: role === 'owner' || can('viewNotifications') },
  ].filter((t) => t.show);

  return (
    <WorkspaceShell title="الإعدادات" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div className="space-y-6">
        <h1 className="text-2xl md:text-[28px] font-bold">الإعدادات</h1>
        <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <Link
                key={t.key}
                to={`/app/${tenantSlug}/settings/${t.key}`}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition ${
                  tab === t.key ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]' : 'bg-[var(--paper)] border border-[var(--border)] hover:bg-[var(--warm)]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{t.label}</span>
              </Link>
            );
          })}
        </div>

        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6 max-w-2xl">
          {tab === 'gym' && role === 'owner' && (
            <form onSubmit={saveGym} className="space-y-4">
              <div>
                <label className={labelClass}>اسم الجيم</label>
                <input required value={gymForm.name} onChange={(e) => setGymForm({ ...gymForm, name: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>تليفون الجيم</label>
                <input dir="ltr" value={gymForm.phone} onChange={(e) => setGymForm({ ...gymForm, phone: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>العنوان</label>
                <input value={gymForm.address} onChange={(e) => setGymForm({ ...gymForm, address: e.target.value })} className={inputClass} />
              </div>
              <button type="submit" className={primaryBtnClass}>احفظ بيانات الجيم</button>
            </form>
          )}

          {tab === 'profile' && (
            <form onSubmit={saveProfile} className="space-y-4">
              <div>
                <label className={labelClass}>الاسم</label>
                <input required value={profileForm.displayName} onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>رقم التليفون</label>
                <input dir="ltr" value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} className={inputClass} />
              </div>
              <button type="submit" className={primaryBtnClass}>احفظ بياناتي</button>
            </form>
          )}

          {tab === 'branches' && role === 'owner' && (
            <div className="space-y-6">
              <div className="divide-y divide-[var(--border)]">
                {branches.map((b) => (
                  <div key={b.id} className="py-3">
                    <p className="font-semibold text-sm">{b.name}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={addBranch} className="space-y-3 pt-4 border-t border-[var(--border)]">
                <h3 className="text-sm font-bold">ضيف فرع جديد</h3>
                <input required placeholder="اسم الفرع" value={branchForm.name} onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })} className={inputClass} />
                <input placeholder="العنوان (اختياري)" value={branchForm.address} onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })} className={inputClass} />
                <button type="submit" className={primaryBtnClass}>ضيف الفرع</button>
              </form>
            </div>
          )}

          {tab === 'staff' && role === 'owner' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border)]">
                <div>
                  <h3 className="text-sm font-bold">المدربين والفريق</h3>
                </div>
                <Link to={`/app/${tenantSlug}/staff`} className={primaryBtnClass}>
                  افتح صفحة المدربين والفريق
                </Link>
              </div>

              <div>
                <h3 className="text-sm font-bold mb-2">الفريق اللي شغّال معاك ({staffData.staff.length})</h3>
                <div className="divide-y divide-[var(--border)]">
                  {staffData.staff.map((st) => (
                    <div key={st.id} className="py-3 flex items-center justify-between">
                      <div>
                        <p className="font-semibold text-sm">{st.displayName}</p>
                        <p className="text-xs text-[var(--muted)]"><bdi dir="ltr">{st.email}</bdi></p>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-[var(--warm)] border border-[var(--border)] text-xs font-semibold">
                        {st.role === 'trainer' ? 'مدرب' : STAFF_ROLE_LABELS[st.role] ?? st.role}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {staffData.invites.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold mb-2">دعوات مستنية ({staffData.invites.length})</h3>
                  <div className="divide-y divide-[var(--border)]">
                    {staffData.invites.map((inv: any) => (
                      <div key={inv.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                        <span dir="ltr" className="font-medium truncate">{inv.emailNormalized}</span>
                        <span className="px-2 py-0.5 rounded-full bg-[var(--warm)] border border-[var(--border)] font-semibold">
                          {inv.role === 'trainer' ? 'مدرب' : 'استقبال'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={sendInvite} className="space-y-3 pt-4 border-t border-[var(--border)]">
                <h3 className="text-sm font-bold">دعوة سريعة لمدرب أو موظف استقبال</h3>
                <input type="email" required dir="ltr" placeholder="coach@gmail.com" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} className={inputClass} />
                <select value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as any })} className={inputClass}>
                  <option value="trainer">مدرب (كوتش)</option>
                  <option value="receptionist">استقبال</option>
                </select>
                <button type="submit" className={primaryBtnClass}>ابعت الدعوة</button>
              </form>
            </div>
          )}

          {tab === 'notifications' && (
            <div className="space-y-4">
              {notifPrefs.map((pref, idx) => (
                <div key={pref.kind} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 py-3 border-b border-[var(--border)]">
                  <span className="text-sm font-medium">{pref.label}</span>
                  <div className="flex items-center gap-4 text-xs">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pref.inAppEnabled}
                        onChange={(e) => {
                          const next = [...notifPrefs];
                          next[idx] = { ...pref, inAppEnabled: e.target.checked };
                          setNotifPrefs(next);
                        }}
                        className="accent-[var(--focus)]"
                      />
                      <span>جوه الموقع</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pref.whatsappOptIn}
                        onChange={(e) => {
                          const next = [...notifPrefs];
                          next[idx] = { ...pref, whatsappOptIn: e.target.checked };
                          setNotifPrefs(next);
                        }}
                        className="accent-[var(--focus)]"
                      />
                      <span>على واتساب</span>
                    </label>
                  </div>
                </div>
              ))}
              <button type="button" onClick={saveNotifs} className={primaryBtnClass}>احفظ الإعدادات</button>
            </div>
          )}
        </div>
      </div>
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}

// =============================================================================
// PortalPage (/portal/:tenant) - Read-only Member Self-Service
// =============================================================================
export function PortalPage() {
  const { tenant = '' } = useParams();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    authFetch(`/api/portal/${tenant}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل صفحتك.');
        setData(json);
      })
      .catch((err) => setError(err?.message ?? 'حصلت مشكلة.'))
      .finally(() => setLoading(false));
  }, [tenant]);

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--text)] p-4 md:p-8">
      <div className="max-w-3xl mx-auto space-y-6">
        <header className="flex items-center justify-between">
          <Link to="/"><BrandMark size="sm" /></Link>
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-[var(--lime-soft)] text-[var(--on-brand)]">
            صفحة المشترك
          </span>
        </header>

        {error && <ErrorBanner message={error} />}
        {loading ? (
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6"><SkeletonRows rows={4} cols={3} /></div>
        ) : data ? (
          <div className="space-y-5">
            <div className="bg-[var(--ink)] text-white rounded-2xl p-6">
              <p className="text-xs text-[var(--brand)] font-semibold">{data.tenant.name}</p>
              <h1 className="text-2xl font-bold mt-1">أهلاً يا {data.member.displayName}</h1>
              <p className="text-xs text-white/70 mt-1">مشترك معانا من: {formatArabicDate(data.member.joinedOn)}</p>
            </div>

            <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
              <h2 className="font-bold text-base mb-3">اشتراكاتي</h2>
              {data.subscriptions.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">مفيش اشتراكات.</p>
              ) : (
                <div className="space-y-3">
                  {data.subscriptions.map((s: any) => (
                    <div key={s.id} className="p-3.5 rounded-xl bg-[var(--warm)] flex items-center justify-between">
                      <div>
                        <p className="font-semibold text-sm">{s.planName}</p>
                        <p className="text-xs text-[var(--muted)]">
                          {formatArabicDate(s.startsOn)} — {formatArabicDate(s.endsOn)}
                        </p>
                      </div>
                      <StatusBadge state={s.coverageState} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5">
              <h2 className="font-bold text-base mb-3">إيصالات الدفع</h2>
              {data.receipts.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">لسه مفيش إيصالات.</p>
              ) : (
                <div className="divide-y divide-[var(--border)]">
                  {data.receipts.map((r: any) => (
                    <div key={r.receiptNo} className="py-2.5 flex items-center justify-between text-sm">
                      <div>
                        <p className="font-semibold tabular-nums"><bdi dir="ltr">{formatShortReceiptNo(r.receiptNo)}</bdi></p>
                        <p className="text-xs text-[var(--muted)]">{r.methodLabel} · {formatArabicDateTime(r.paidAt)}</p>
                      </div>
                      <span className="font-bold tabular-nums"><bdi dir="ltr">{formatPiastresToEgp(r.amountCents)}</bdi></span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// =============================================================================
// PlatformBillingPage (/platform/billing) - Restricted Platform Reviewer Queue
// =============================================================================
interface PlatformBillingSettingsForm {
  instapayHandle: string;
  walletNumber: string;
  bankName: string;
  bankAccount: string;
  bankIban: string;
  accountHolder: string;
  autoApproveOnMatch: boolean;
}

export function PlatformBillingPage() {
  const navigate = useNavigate();
  const {
    platformToken,
    platformAdminUsername,
    setPlatformSession,
    clearPlatformSession,
    platformFetch,
  } = useAuth();

  const [accessLoading, setAccessLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [credentialSource, setCredentialSource] = useState<'env' | 'db' | 'none'>('db');

  const [orders, setOrders] = useState<any[]>([]);
  const [gyms, setGyms] = useState<any[]>([]);
  const [adminTab, setAdminTab] = useState<'orders' | 'gyms'>('orders');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'under_review' | 'approved' | 'rejected'>('under_review');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reverifyingId, setReverifyingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [preview, setPreview] = useState<{ url: string; isPdf: boolean; title: string } | null>(null);
  const [rejectModal, setRejectModal] = useState<{ orderId: string; gymName: string } | null>(null);
  const [rejectReason, setRejectReason] = useState('الصورة مش واضحة أو رقم المرجع مش باين. ابعت سكرين تحويل أوضح.');
  const [suspendModal, setSuspendModal] = useState<{ id: string; name: string } | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [deleteModal, setDeleteModal] = useState<{ id: string; name: string } | null>(null);
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [gymBusyId, setGymBusyId] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiReady, setAiReady] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsForm, setSettingsForm] = useState<PlatformBillingSettingsForm>({
    instapayHandle: '',
    walletNumber: '',
    bankName: '',
    bankAccount: '',
    bankIban: '',
    accountHolder: '',
    autoApproveOnMatch: false,
  });

  const [credForm, setCredForm] = useState({ currentPassword: '', newUsername: 'admin', newPassword: '' });
  const [savingCreds, setSavingCreds] = useState(false);

  const loadOrders = async () => {
    setLoading(true);
    setError(null);
    try {
      const [ordRes, gymRes] = await Promise.all([
        platformFetch('/api/platform/orders'),
        platformFetch('/api/platform/tenants'),
      ]);
      if (ordRes.status === 401) {
        clearPlatformSession();
        navigate('/login', { replace: true });
        return;
      }
      const json = await ordRes.json();
      if (!ordRes.ok) throw new Error(json.error ?? 'مش مسموح لك تدخل هنا.');
      setOrders(json.orders ?? []);
      if (gymRes.ok) {
        const gymJson = await gymRes.json();
        setGyms(gymJson.tenants ?? []);
      }
    } catch (err: any) {
      setError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setLoading(false);
    }
  };

  const loadSettings = async () => {
    try {
      const res = await platformFetch('/api/platform/settings');
      if (!res.ok) return;
      const json = await res.json();
      const s = json.settings ?? {};
      setAiReady(Boolean(json.aiVerificationReady));
      if (json.credentialSource) setCredentialSource(json.credentialSource);
      if (json.adminUsername) setCredForm((c) => ({ ...c, newUsername: json.adminUsername }));
      const next: PlatformBillingSettingsForm = {
        instapayHandle: s.instapayHandle ?? '',
        walletNumber: s.walletNumber ?? '',
        bankName: s.bankName ?? '',
        bankAccount: s.bankAccount ?? '',
        bankIban: s.bankIban ?? '',
        accountHolder: s.accountHolder ?? '',
        autoApproveOnMatch: Boolean(s.autoApproveOnMatch),
      };
      setSettingsForm(next);
      if (!next.instapayHandle && !next.walletNumber && !next.bankAccount && !next.bankIban) {
        setSettingsOpen(true);
      }
    } catch {
      // Non-blocking settings load failure
    }
  };

  const initPlatform = async () => {
    if (!platformToken) {
      navigate('/login', { replace: true });
      return;
    }
    setAccessLoading(true);
    setError(null);
    try {
      const res = await platformFetch('/api/platform/access');
      if (res.status === 401) {
        clearPlatformSession();
        navigate('/login', { replace: true });
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.isAdmin) {
        clearPlatformSession();
        navigate('/login', { replace: true });
        return;
      }
      setIsAdmin(true);
      if (json.credentialSource) setCredentialSource(json.credentialSource);
      await Promise.all([loadOrders(), loadSettings()]);
    } catch (err: any) {
      setError(err?.message ?? 'معرفناش نحمّل لوحة المراجعة.');
      setLoading(false);
    } finally {
      setAccessLoading(false);
    }
  };

  useEffect(() => {
    initPlatform();
  }, [platformToken]);

  const saveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCreds(true);
    try {
      const res = await platformFetch('/api/platform/admin/credentials', {
        method: 'POST',
        body: JSON.stringify(credForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحدّث بيانات الدخول.');
      if (json.token) {
        setPlatformSession(json.token, json.username);
      }
      setCredForm((c) => ({ ...c, currentPassword: '', newPassword: '' }));
      setToast({ type: 'success', message: 'تمام، اتحدّثت بيانات دخول الإدارة.' });
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة وإحنا بنحدّث.' });
    } finally {
      setSavingCreds(false);
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await platformFetch('/api/platform/settings', {
        method: 'PUT',
        body: JSON.stringify(settingsForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحفظ الإعدادات.');
      setToast({ type: 'success', message: 'تمام، اتحفظت إعدادات التحويل والتفعيل التلقائي.' });
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة وإحنا بنحفظ.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const reverifyOrder = async (orderId: string) => {
    setReverifyingId(orderId);
    try {
      const res = await platformFetch(`/api/platform/orders/${orderId}/reverify`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نعيد الفحص.');
      setToast({
        type: 'info',
        message:
          json.verification?.verdict === 'matched'
            ? 'الفحص التلقائي: الإيصال مطابق للطلب.'
            : json.verification?.verdict === 'mismatch'
              ? 'الفحص التلقائي: في حاجة مش مطابقة في الإيصال.'
              : 'الفحص التلقائي: الإيصال محتاج بصّة سريعة منك.',
      });
      await loadOrders();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نعيد الفحص التلقائي.' });
    } finally {
      setReverifyingId(null);
    }
  };

  const closePreview = () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  const reviewOrder = async (orderId: string, decision: 'approve' | 'reject', reason?: string) => {
    setBusyId(orderId);
    try {
      const res = await platformFetch(`/api/platform/orders/${orderId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          reason: decision === 'reject' ? (reason?.trim() || 'ارفع سكرين تحويل أوضح.') : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setToast({ type: 'error', message: json.error ?? 'معرفناش نراجع الطلب.' });
      } else {
        setToast({
          type: 'success',
          message: decision === 'approve' ? 'تمام، اعتمدنا الدفع وفعّلنا الجيم.' : 'تمام، اترفض الإيصال وبعتنا السبب لصاحب الجيم.',
        });
        setRejectModal(null);
        await loadOrders();
      }
    } finally {
      setBusyId(null);
    }
  };

  const openReceipt = async (row: any) => {
    try {
      const res = await platformFetch(`/api/platform/receipts/${row.receiptId}`);
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(json?.error ?? 'معرفناش نفتح الإيصال.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setPreview({
        url,
        isPdf: row.receiptFileType === 'application/pdf',
        title: `إيصال دفع — ${row.tenantName} (${row.packageName})`,
      });
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'معرفناش نفتح الإيصال.' });
    }
  };

  const suspendGym = async (gymId: string, reason: string) => {
    setGymBusyId(gymId);
    try {
      const res = await platformFetch(`/api/platform/tenants/${gymId}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحظر الجيم.');
      setToast({ type: 'success', message: 'تمام، الجيم اتحظر وميقدرش يدخل اللوحة.' });
      setSuspendModal(null);
      setSuspendReason('');
      await loadOrders();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة وإحنا بنحظر.' });
    } finally {
      setGymBusyId(null);
    }
  };

  const restoreGym = async (gymId: string) => {
    setGymBusyId(gymId);
    try {
      const res = await platformFetch(`/api/platform/tenants/${gymId}/restore`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نفك الحظر.');
      setToast({ type: 'success', message: 'تمام، اتفك حظر الجيم ورجع يدخل عادي.' });
      await loadOrders();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة وإحنا بنفك الحظر.' });
    } finally {
      setGymBusyId(null);
    }
  };

  const deleteGym = async (gymId: string) => {
    setGymBusyId(gymId);
    try {
      const res = await platformFetch(`/api/platform/tenants/${gymId}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحذف الجيم.');
      setToast({ type: 'success', message: 'تمام، الجيم اتمسح نهائي بكل بياناته.' });
      setDeleteModal(null);
      setDeleteConfirmed(false);
      await loadOrders();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة وإحنا بنمسح.' });
    } finally {
      setGymBusyId(null);
    }
  };

  const counts = {
    all: orders.length,
    under_review: orders.filter((r) => r.order.state === 'under_review').length,
    approved: orders.filter((r) => r.order.state === 'approved').length,
    rejected: orders.filter((r) => r.order.state === 'rejected').length,
  };

  const filtered = filter === 'all' ? orders : orders.filter((r) => r.order.state === filter);

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--text)] p-4 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-6 h-6 text-[var(--focus)]" />
            <div>
              <h1 className="text-xl font-bold">مراجعة فواتير وإيصالات المنصة</h1>
              <p className="text-xs text-[var(--muted)]">ظبّط حسابات التحويل، الفحص التلقائي، وتفعيل الجيمات.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <>
                <span className="hidden sm:inline-flex items-center px-2.5 py-1.5 rounded-lg bg-[var(--warm)] border border-[var(--border)] text-xs font-semibold">
                  {platformAdminUsername ?? 'admin'}
                </span>
                <button
                  type="button"
                  onClick={() => setSettingsOpen((prev) => !prev)}
                  className={secondaryBtnClass}
                >
                  <Settings className="w-4 h-4" />
                  <span>إعدادات الدفع</span>
                  {settingsOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearPlatformSession();
                    navigate('/login', { replace: true });
                  }}
                  className="min-h-[44px] px-3.5 rounded-lg border border-[var(--danger)]/35 bg-[var(--paper)] text-[var(--danger)] hover:bg-[var(--danger)]/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition"
                >
                  <LogOut className="w-4 h-4" />
                  <span>خروج</span>
                </button>
              </>
            )}
            <Link to="/" className={secondaryBtnClass}>الرئيسية</Link>
          </div>
        </header>

        {error && <ErrorBanner message={error} onRetry={initPlatform} />}

        {accessLoading || !isAdmin ? (
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-8 flex items-center justify-center gap-2 text-sm text-[var(--muted)]">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>بنراجع صلاحية الدخول...</span>
          </div>
        ) : (
          <>
            {/* In-App Payment Channel & Auto-Approve Settings Panel */}
            {settingsOpen && (
              <div className="space-y-4">
              <form
                onSubmit={saveSettings}
                className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border)]">
                  <div>
                    <h2 className="text-base font-bold">إعدادات التحويل والتفعيل التلقائي</h2>
                    <p className="text-xs text-[var(--muted)] mt-0.5">
                      البيانات دي بتظهر للعميل في صفحة الدفع وكمان بنطابق بيها الإيصالات تلقائي.
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full border ${
                      aiReady
                        ? 'bg-[#1D5421]/10 border-[#1D5421]/30 text-[#1D5421] dark:text-[var(--brand)]'
                        : 'bg-[var(--warm)] border-[var(--border)] text-[var(--muted)]'
                    }`}
                  >
                    <ScanSearch className="w-3.5 h-3.5" />
                    <span>{aiReady ? 'الفحص التلقائي للإيصالات شغّال' : 'الفحص التلقائي مش متاح دلوقتي'}</span>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="cfgAccountHolder" className={labelClass}>اسم صاحب الحساب المستلم</label>
                    <input
                      id="cfgAccountHolder"
                      type="text"
                      value={settingsForm.accountHolder}
                      onChange={(e) => setSettingsForm((s) => ({ ...s, accountHolder: e.target.value }))}
                      placeholder="مثلاً: شركة قوة للبرمجيات"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfgInstapay" className={labelClass}>عنوان InstaPay</label>
                    <input
                      id="cfgInstapay"
                      type="text"
                      dir="ltr"
                      value={settingsForm.instapayHandle}
                      onChange={(e) => setSettingsForm((s) => ({ ...s, instapayHandle: e.target.value }))}
                      placeholder="name@instapay"
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfgWallet" className={labelClass}>رقم فودافون كاش / المحفظة</label>
                    <input
                      id="cfgWallet"
                      type="text"
                      dir="ltr"
                      value={settingsForm.walletNumber}
                      onChange={(e) => setSettingsForm((s) => ({ ...s, walletNumber: e.target.value }))}
                      placeholder="010XXXXXXXX"
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfgBankName" className={labelClass}>اسم البنك</label>
                    <input
                      id="cfgBankName"
                      type="text"
                      value={settingsForm.bankName}
                      onChange={(e) => setSettingsForm((s) => ({ ...s, bankName: e.target.value }))}
                      placeholder="مثال: البنك الأهلي المصري"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfgBankAccount" className={labelClass}>رقم الحساب البنكي</label>
                    <input
                      id="cfgBankAccount"
                      type="text"
                      dir="ltr"
                      value={settingsForm.bankAccount}
                      onChange={(e) => setSettingsForm((s) => ({ ...s, bankAccount: e.target.value }))}
                      placeholder="XXXXXXXXXXXXXX"
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfgBankIban" className={labelClass}>IBAN</label>
                    <input
                      id="cfgBankIban"
                      type="text"
                      dir="ltr"
                      value={settingsForm.bankIban}
                      onChange={(e) => setSettingsForm((s) => ({ ...s, bankIban: e.target.value }))}
                      placeholder="EG..."
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                </div>

                <label className="flex items-start gap-3 p-4 rounded-xl bg-[var(--warm)] border border-[var(--border)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsForm.autoApproveOnMatch}
                    onChange={(e) => setSettingsForm((s) => ({ ...s, autoApproveOnMatch: e.target.checked }))}
                    className="mt-1 w-4 h-4 accent-[var(--focus)]"
                  />
                  <div className="text-xs sm:text-sm space-y-0.5">
                    <span className="font-bold block">فعّل الجيم تلقائي أول ما الإيصال يطابق</span>
                    <span className="text-[var(--muted)] text-xs block leading-relaxed">
                      لو فعّلت ده، أي إيصال يطلع مطابق في المبلغ والرقم المرجعي ومش مكرر هيتقبل والجيم يتفتح لوحده. الإيصالات المش واضحة أو المش مطابقة هتستناك تراجعها بنفسك.
                    </span>
                  </div>
                </label>

                <div className="flex items-center justify-end gap-2">
                  <button type="submit" disabled={savingSettings} className={primaryBtnClass}>
                    {savingSettings ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>بنحفظ...</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4" />
                        <span>احفظ الإعدادات</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {credentialSource === 'env' ? (
                <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-4 flex items-center gap-2.5 text-xs text-[var(--muted)]">
                  <KeyRound className="w-4 h-4 shrink-0 text-[var(--focus)]" />
                  <span>بيانات دخول لوحة الإدارة متظبطة من إعدادات السيرفر.</span>
                </div>
              ) : (
                <form
                  onSubmit={saveCredentials}
                  className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm"
                >
                  <div className="flex items-center gap-2 pb-3 border-b border-[var(--border)]">
                    <KeyRound className="w-4 h-4 text-[var(--focus)]" />
                    <div>
                      <h3 className="text-sm font-bold">غيّر اسم المستخدم وكلمة سر الإدارة</h3>
                      <p className="text-xs text-[var(--muted)]">
                        لما تغيّرهم، أي جلسة دخول قديمة هتتقفل لوحدها.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="credCurrentPass" className={labelClass}>كلمة السر الحالية *</label>
                      <input
                        id="credCurrentPass"
                        type="password"
                        required
                        autoComplete="current-password"
                        value={credForm.currentPassword}
                        onChange={(e) => setCredForm((c) => ({ ...c, currentPassword: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="credNewUser" className={labelClass}>اسم المستخدم الجديد *</label>
                      <input
                        id="credNewUser"
                        type="text"
                        required
                        autoComplete="username"
                        value={credForm.newUsername}
                        onChange={(e) => setCredForm((c) => ({ ...c, newUsername: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="credNewPass" className={labelClass}>كلمة السر الجديدة *</label>
                      <input
                        id="credNewPass"
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={credForm.newPassword}
                        onChange={(e) => setCredForm((c) => ({ ...c, newPassword: e.target.value }))}
                        placeholder="8 حروف على الأقل"
                        className={inputClass}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end">
                    <button type="submit" disabled={savingCreds} className={secondaryBtnClass}>
                      {savingCreds ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>بنحدّث...</span>
                        </>
                      ) : (
                        <>
                          <KeyRound className="w-4 h-4" />
                          <span>حدّث بيانات الدخول</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
              </div>
            )}

            {/* Admin Overview KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-4 space-y-1">
                <p className="text-xs text-[var(--muted)]">مستنية مراجعة</p>
                <p className="text-2xl font-bold tabular-nums">{counts.under_review}</p>
              </div>
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-4 space-y-1">
                <p className="text-xs text-[var(--muted)]">كل الجيمات</p>
                <p className="text-2xl font-bold tabular-nums">{gyms.length}</p>
              </div>
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-4 space-y-1">
                <p className="text-xs text-[var(--muted)]">جيمات شغّالة</p>
                <p className="text-2xl font-bold tabular-nums text-[#1D5421] dark:text-[var(--brand)]">
                  {gyms.filter((g) => g.isActive && !g.suspended).length}
                </p>
              </div>
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-4 space-y-1">
                <p className="text-xs text-[var(--muted)]">إجمالي الاشتراكات المعتمدة</p>
                <p className="text-xl sm:text-2xl font-bold tabular-nums">
                  <bdi dir="ltr">
                    {formatPiastresToEgp(
                      orders
                        .filter((r) => r.order.state === 'approved')
                        .reduce((sum, r) => sum + BigInt(r.order.priceCentsSnapshot ?? 0), 0n),
                    )}
                  </bdi>
                </p>
              </div>
            </div>

            {/* Primary Admin Section Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAdminTab('orders')}
                  className={`px-4 py-2 rounded-lg text-sm font-bold transition ${
                    adminTab === 'orders'
                      ? 'bg-[var(--ink)] text-white dark:bg-[var(--brand)] dark:text-[var(--on-brand)]'
                      : 'bg-[var(--paper)] border border-[var(--border)] text-[var(--text)] hover:bg-[var(--warm)]'
                  }`}
                >
                  طلبات الدفع والإيصالات ({counts.all})
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab('gyms')}
                  className={`px-4 py-2 rounded-lg text-sm font-bold transition ${
                    adminTab === 'gyms'
                      ? 'bg-[var(--ink)] text-white dark:bg-[var(--brand)] dark:text-[var(--on-brand)]'
                      : 'bg-[var(--paper)] border border-[var(--border)] text-[var(--text)] hover:bg-[var(--warm)]'
                  }`}
                >
                  الجيمات المسجّلة ({gyms.length})
                </button>
              </div>

              <button type="button" onClick={loadOrders} className={secondaryBtnClass}>
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                <span>حدّث</span>
              </button>
            </div>

            {adminTab === 'gyms' ? (
              loading ? (
                <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6"><SkeletonRows rows={4} cols={4} /></div>
              ) : gyms.length === 0 ? (
                <EmptyState title="مفيش جيمات مسجّلة لسه" />
              ) : (
                <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-x-auto">
                  <table className="w-full text-sm min-w-[780px]">
                    <thead>
                      <tr className="border-b border-[var(--border)] bg-[var(--warm)] text-xs text-[var(--muted)] text-right">
                        <th className="py-3 px-4 font-semibold">اسم الجيم</th>
                        <th className="py-3 px-4 font-semibold">المالك</th>
                        <th className="py-3 px-4 font-semibold">الحالة</th>
                        <th className="py-3 px-4 font-semibold">انتهاء الباقة</th>
                        <th className="py-3 px-4 font-semibold">الطلبات</th>
                        <th className="py-3 px-4 font-semibold">تاريخ التسجيل</th>
                        <th className="py-3 px-4 font-semibold">تعمل إيه</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {gyms.map((g) => (
                        <tr key={g.id} className="hover:bg-[var(--row-hover)] transition-colors">
                          <td className="py-3.5 px-4">
                            <p className="font-bold">{g.name}</p>
                            {g.suspended && g.suspensionReason && (
                              <p className="text-[11px] text-[var(--danger)] mt-0.5 max-w-[200px] truncate" title={g.suspensionReason}>
                                سبب الحظر: {g.suspensionReason}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <p className="font-medium">{g.ownerName}</p>
                            <p className="text-xs text-[var(--muted)]"><bdi dir="ltr">{g.ownerEmail}</bdi></p>
                          </td>
                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap ${
                                g.suspended
                                  ? 'bg-[var(--danger)]/15 text-[var(--danger)]'
                                  : g.isActive
                                    ? 'bg-[#1D5421]/15 text-[#1D5421] dark:text-[var(--brand)]'
                                    : g.latestOrderState === 'under_review'
                                      ? 'bg-[var(--brand)]/20 text-[var(--on-brand)] dark:text-[var(--brand)]'
                                      : 'bg-[var(--warm)] text-[var(--muted)] border border-[var(--border)]'
                              }`}
                            >
                              {g.suspended
                                ? 'محظور'
                                : g.isActive
                                  ? 'شغّال'
                                  : g.latestOrderState === 'under_review'
                                    ? 'مستني مراجعة'
                                    : g.latestOrderState === 'rejected'
                                      ? 'إيصال مرفوض'
                                      : 'مش مفعّل'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-xs text-[var(--muted)] whitespace-nowrap">
                            {g.entitlementEndsAt ? formatArabicDate(String(g.entitlementEndsAt).slice(0, 10)) : '—'}
                          </td>
                          <td className="py-3.5 px-4 tabular-nums font-semibold">{g.ordersCount}</td>
                          <td className="py-3.5 px-4 text-xs text-[var(--muted)] whitespace-nowrap">
                            {g.createdAt ? formatArabicDate(String(g.createdAt).slice(0, 10)) : '—'}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-1.5">
                              {g.suspended ? (
                                <button
                                  type="button"
                                  disabled={gymBusyId === g.id}
                                  onClick={() => restoreGym(g.id)}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-[#1D5421]/30 bg-[#1D5421]/10 text-[#1D5421] dark:text-[var(--brand)] dark:border-[var(--brand)]/35 hover:opacity-90 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition disabled:opacity-50"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>فك الحظر</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={gymBusyId === g.id}
                                  onClick={() => {
                                    setSuspendReason('');
                                    setSuspendModal({ id: g.id, name: g.name });
                                  }}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:opacity-90 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition disabled:opacity-50"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  <span>احظر</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={gymBusyId === g.id}
                                onClick={() => {
                                  setDeleteConfirmed(false);
                                  setDeleteModal({ id: g.id, name: g.name });
                                }}
                                className="min-h-[34px] px-2.5 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger)]/10 text-[var(--danger)] hover:bg-[var(--danger)] hover:text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>امسح</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
            <>
            <div className="flex flex-wrap items-center gap-2">
              {([
                { key: 'under_review', label: 'مستنية مراجعة', count: counts.under_review },
                { key: 'approved', label: 'شغّال', count: counts.approved },
                { key: 'rejected', label: 'مرفوض', count: counts.rejected },
                { key: 'all', label: 'الكل', count: counts.all },
              ] as const).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition border ${
                    filter === tab.key
                      ? 'bg-[var(--brand)] text-[var(--on-brand)] border-[var(--brand)]'
                      : 'bg-[var(--paper)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--warm)]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="tabular-nums opacity-75">({tab.count})</span>
                </button>
              ))}
            </div>

            {loading ? (
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6"><SkeletonRows rows={5} cols={4} /></div>
            ) : filtered.length === 0 ? (
              <EmptyState title="مفيش طلبات هنا دلوقتي" />
            ) : (
              <div className="space-y-4">
                {filtered.map((row) => {
                  const td = row.transferDetails ?? {};
                  const methodLabel = td.paymentMethod
                    ? SAAS_PAYMENT_METHOD_LABELS[td.paymentMethod] ?? td.paymentMethod
                    : 'غير محدد';
                  const v = row.verification ?? null;

                  return (
                    <div
                      key={row.order.id}
                      className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 space-y-4"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-bold text-base">{row.tenantName} — {row.packageName}</p>
                            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--warm)] border border-[var(--border)]">
                              {SAAS_ORDER_LABELS[row.order.state] ?? row.order.state}
                            </span>
                            {v && (
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                                  v.verdict === 'matched'
                                    ? 'bg-[#1D5421]/15 text-[#1D5421] dark:text-[var(--brand)]'
                                    : v.verdict === 'mismatch'
                                      ? 'bg-[var(--danger)]/15 text-[var(--danger)]'
                                      : 'bg-[var(--warm)] text-[var(--text)] border border-[var(--border)]'
                                }`}
                              >
                                <ScanSearch className="w-3 h-3" />
                                <span>
                                  {v.verdict === 'matched'
                                    ? 'مطابق آليًا'
                                    : v.verdict === 'mismatch'
                                      ? 'غير مطابق'
                                      : 'يحتاج مراجعة'}
                                </span>
                                {v.aiStatus === 'ok' && <span className="tabular-nums">({v.confidence}%)</span>}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[var(--muted)]">
                            المالك: <strong className="text-[var(--text)]">{row.ownerName}</strong> (<bdi dir="ltr">{row.ownerEmail}</bdi>)
                          </p>
                          <p className="text-xs text-[var(--muted)] flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span>المبلغ: <strong className="text-[var(--text)] tabular-nums"><bdi dir="ltr">{formatPiastresToEgp(row.order.priceCentsSnapshot)}</bdi></strong></span>
                            <span>المدة: {row.order.daysSnapshot} يوم</span>
                            <span>الطريقة: <strong className="text-[var(--text)]">{methodLabel}</strong></span>
                            {td.senderInfo && <span>من: <strong className="text-[var(--text)]">{td.senderInfo}</strong></span>}
                            {td.referenceNo && <span>مرجع: <strong className="font-mono text-[var(--text)]" dir="ltr">{td.referenceNo}</strong></span>}
                          </p>
                          {td.note && (
                            <p className="text-xs text-[var(--muted)] bg-[var(--warm)] px-3 py-1.5 rounded-lg inline-block">
                              ملاحظة المالك: {td.note}
                            </p>
                          )}
                          {row.order.reviewReason && (
                            <p className="text-xs text-[var(--danger)]">سبب الرفض: {row.order.reviewReason}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {row.receiptId && (
                            <>
                              <button type="button" onClick={() => openReceipt(row)} className={secondaryBtnClass}>
                                <FileText className="w-4 h-4" />
                                <span>معاينة الإيصال</span>
                              </button>
                              <button
                                type="button"
                                disabled={reverifyingId === row.order.id}
                                onClick={() => reverifyOrder(row.order.id)}
                                className={secondaryBtnClass}
                              >
                                <RefreshCw className={`w-4 h-4 ${reverifyingId === row.order.id ? 'animate-spin' : ''}`} />
                                <span>إعادة الفحص الآلي</span>
                              </button>
                            </>
                          )}
                          {row.order.state === 'under_review' && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === row.order.id}
                                onClick={() => reviewOrder(row.order.id, 'approve')}
                                className={primaryBtnClass}
                              >
                                <CheckCircle2 className="w-4 h-4" />
                                <span>اعتماد وتفعيل</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === row.order.id}
                                onClick={() => {
                                  setRejectReason('الصورة مش واضحة أو رقم المرجع مش باين. ابعت سكرين تحويل أوضح.');
                                  setRejectModal({ orderId: row.order.id, gymName: row.tenantName });
                                }}
                                className="min-h-[44px] px-4 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition disabled:opacity-60"
                              >
                                <XCircle className="w-4 h-4" />
                                <span>ارفض</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Automatic Verification Details Strip */}
                      {v && (
                        <div className="p-3.5 rounded-xl bg-[var(--canvas)] border border-[var(--border)] space-y-2.5 text-xs">
                          <p className="text-[var(--text)] leading-relaxed">{v.summaryAr}</p>
                          {(v.extracted?.amountEgp != null || v.extracted?.referenceNo || v.extracted?.recipient || v.extracted?.dateText) && (
                            <p className="text-[var(--muted)] flex flex-wrap items-center gap-x-4 gap-y-1">
                              {v.extracted?.amountEgp != null && (
                                <span>المبلغ اللي قريناه: <strong className="text-[var(--text)] tabular-nums">{v.extracted.amountEgp} ج.م</strong></span>
                              )}
                              {v.extracted?.referenceNo && (
                                <span>المرجع اللي قريناه: <strong className="font-mono text-[var(--text)]" dir="ltr">{v.extracted.referenceNo}</strong></span>
                              )}
                              {v.extracted?.recipient && (
                                <span>المستلم اللي قريناه: <strong className="text-[var(--text)]">{v.extracted.recipient}</strong></span>
                              )}
                              {v.extracted?.dateText && (
                                <span>التاريخ: <strong className="text-[var(--text)]">{v.extracted.dateText}</strong></span>
                              )}
                            </p>
                          )}
                          {v.checks && (
                            <div className="flex flex-wrap items-center gap-2">
                              {[
                                { label: 'إيصال تحويل', val: v.checks.isPaymentReceipt },
                                { label: 'واضح', val: v.checks.isReadable },
                                { label: 'مش متعدّل', val: v.checks.looksAuthentic },
                                { label: 'المبلغ مطابق', val: v.checks.amountMatches },
                                { label: 'المرجع مطابق', val: v.checks.referenceMatches },
                                { label: 'مش مكرر', val: v.checks.notDuplicate },
                                ...(v.checks.recipientMatches !== null
                                  ? [{ label: 'المستلم مطابق', val: v.checks.recipientMatches }]
                                  : []),
                              ].map((chk) => (
                                <span
                                  key={chk.label}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--paper)] border border-[var(--border)] font-medium"
                                >
                                  {chk.val === true ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[#1D5421] dark:text-[var(--brand)] shrink-0" />
                                  ) : chk.val === false ? (
                                    <XCircle className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" />
                                  ) : (
                                    <Clock className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
                                  )}
                                  <span className={chk.val === false ? 'text-[var(--danger)]' : ''}>{chk.label}</span>
                                </span>
                              ))}
                            </div>
                          )}
                          {Array.isArray(v.redFlags) && v.redFlags.length > 0 && (
                            <ul className="list-disc list-inside text-[var(--danger)] space-y-0.5 pt-1">
                              {v.redFlags.map((flag: string, i: number) => (
                                <li key={i}>{flag}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            </>
            )}
          </>
        )}
      </div>

      <Modal open={Boolean(preview)} title={preview?.title ?? 'معاينة الإيصال'} onClose={closePreview} maxWidth="max-w-3xl">
        {preview && (
          preview.isPdf ? (
            <iframe
              src={preview.url}
              title="ملف إيصال التحويل PDF"
              className="w-full h-[72vh] rounded-xl border border-[var(--border)] bg-white"
            />
          ) : (
            <img
              src={preview.url}
              alt="إيصال التحويل"
              className="w-full max-h-[75vh] object-contain rounded-xl border border-[var(--border)] bg-[var(--warm)]"
            />
          )
        )}
      </Modal>

      <Modal
        open={Boolean(rejectModal)}
        title={`رفض إيصال الدفع — ${rejectModal?.gymName ?? ''}`}
        onClose={() => setRejectModal(null)}
        maxWidth="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!rejectModal) return;
            reviewOrder(rejectModal.orderId, 'reject', rejectReason);
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="rejectReasonInput" className={labelClass}>
              سبب الرفض (هيظهر لصاحب الجيم عشان يصلّحه) *
            </label>
            <textarea
              id="rejectReasonInput"
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className={`${inputClass} h-auto py-2.5`}
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setRejectModal(null)} className={secondaryBtnClass}>
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busyId === rejectModal?.orderId}
              className="min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold hover:opacity-90 transition disabled:opacity-60"
            >
              أكّد الرفض
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(suspendModal)}
        title={`حظر الجيم — ${suspendModal?.name ?? ''}`}
        onClose={() => setSuspendModal(null)}
        maxWidth="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!suspendModal) return;
            suspendGym(suspendModal.id, suspendReason);
          }}
          className="space-y-4"
        >
          <p className="text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
            هنوقف دخول صاحب الجيم والموظفين والمشتركين لحساب <strong>{suspendModal?.name}</strong> فورًا، بس كل البيانات هتفضل موجودة وتقدر تفك الحظر في أي وقت.
          </p>
          <div>
            <label htmlFor="suspendReasonInput" className={labelClass}>
              سبب الحظر (اختياري)
            </label>
            <textarea
              id="suspendReasonInput"
              rows={3}
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="مثلاً: مخالفة الشروط أو الفترة التجريبية خلصت..."
              className={`${inputClass} h-auto py-2.5`}
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setSuspendModal(null)} className={secondaryBtnClass}>
              إلغاء
            </button>
            <button
              type="submit"
              disabled={gymBusyId === suspendModal?.id}
              className="min-h-[44px] px-5 rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 transition disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <Ban className="w-4 h-4" />
              <span>أكّد الحظر</span>
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteModal)}
        title={`حذف الجيم نهائي — ${deleteModal?.name ?? ''}`}
        onClose={() => setDeleteModal(null)}
        maxWidth="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!deleteModal || !deleteConfirmed) return;
            deleteGym(deleteModal.id);
          }}
          className="space-y-4"
        >
          <div className="p-3.5 rounded-xl bg-[var(--danger)]/10 border border-[var(--danger)]/30 text-xs sm:text-sm text-[var(--danger)] leading-relaxed">
            خلّي بالك: جيم <strong>{deleteModal?.name}</strong> هيتمسح نهائي بكل اللي فيه (الفروع، المشتركين، الاشتراكات، الفلوس، الإيصالات، والسجلات) ومش هينفع ترجّعه تاني.
          </div>
          <label className="flex items-start gap-2.5 text-xs sm:text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={deleteConfirmed}
              onChange={(e) => setDeleteConfirmed(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[var(--danger)]"
            />
            <span>أيوة، متأكد إني عاوز أمسح الجيم ده وكل بياناته نهائي.</span>
          </label>
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setDeleteModal(null)} className={secondaryBtnClass}>
              إلغاء
            </button>
            <button
              type="submit"
              disabled={!deleteConfirmed || gymBusyId === deleteModal?.id}
              className="min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold hover:opacity-90 transition disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" />
              <span>امسح نهائي</span>
            </button>
          </div>
        </form>
      </Modal>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
