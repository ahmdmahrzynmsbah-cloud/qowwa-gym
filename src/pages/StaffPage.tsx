import { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  Copy,
  PauseCircle,
  PlayCircle,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { WorkspaceShell } from '../components/WorkspaceShell.tsx';
import { TrainerScheduleBoard } from '../components/TrainerScheduleBoard.tsx';
import { PermissionsEditor } from '../components/PermissionsEditor.tsx';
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
import { STAFF_ROLE_LABELS } from '../domain/coverage.ts';
import { formatArabicDate } from '../domain/cairo.ts';
import {
  countEnabledPermissions,
  getDefaultPermissionsForRole,
  resolveStaffPermissions,
  summarizePermissionsShort,
  type StaffPermissions,
} from '../domain/permissions.ts';

interface StaffRow {
  id: string;
  userId: string;
  role: 'owner' | 'trainer' | 'receptionist';
  state: 'active' | 'suspended';
  permissions: StaffPermissions;
  displayName: string;
  email: string;
  phone: string | null;
  branchIds: string[];
  branchNames: string[];
  createdAt: string;
}

interface InviteRow {
  id: string;
  emailNormalized: string;
  role: 'trainer' | 'receptionist';
  permissions: StaffPermissions;
  expiresAt: string;
  expired: boolean;
  branchIds: string[];
  branchNames: string[];
  createdAt: string;
}

interface BranchOption {
  id: string;
  name: string;
}

interface StaffResponse {
  staff: StaffRow[];
  invites: InviteRow[];
  branches: BranchOption[];
  counts: {
    all: number;
    trainers: number;
    receptionists: number;
    owners: number;
    pendingInvites: number;
  };
}

export function StaffPage() {
  const { tenantSlug, ctx, role, permissions, can, branches: ctxBranches } = useTenantContext();
  const [data, setData] = useState<StaffResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'trainer' | 'receptionist' | 'invites'>('all');
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Add / Invite Modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    email: '',
    role: 'trainer' as 'trainer' | 'receptionist',
    branchIds: [] as string[],
    permissions: getDefaultPermissionsForRole('trainer'),
  });

  // Edit Modal
  const [editTarget, setEditTarget] = useState<StaffRow | null>(null);
  const [editForm, setEditForm] = useState({
    role: 'trainer' as 'trainer' | 'receptionist',
    state: 'active' as 'active' | 'suspended',
    branchIds: [] as string[],
    permissions: getDefaultPermissionsForRole('trainer'),
  });

  // Confirm delete / revoke
  const [activeTab, setActiveTab] = useState<'schedule' | 'team'>('schedule');
  const [createSessionTrigger, setCreateSessionTrigger] = useState(0);
  const [scheduleReloadKey, setScheduleReloadKey] = useState(0);
  const [removeTarget, setRemoveTarget] = useState<StaffRow | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<InviteRow | null>(null);
  const [busy, setBusy] = useState(false);

  const branchOptions = data?.branches?.length ? data.branches : ctxBranches;

  const loadStaff = async () => {
    if (!tenantSlug || role !== 'owner') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/staff`);
      const json = await readApiJson<StaffResponse & { error?: string }>(res, 'معرفناش نحمّل قايمة المدربين والفريق.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل قايمة المدربين والفريق.');
      setData(json);
    } catch (err: any) {
      setError(err?.message ?? 'حصلت مشكلة في تحميل البيانات.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStaff();
  }, [tenantSlug, role]);

  const openInviteModal = (defaultRole: 'trainer' | 'receptionist' = 'trainer') => {
    setInviteForm({
      email: '',
      role: defaultRole,
      branchIds: branchOptions.map((b) => b.id),
      permissions: getDefaultPermissionsForRole(defaultRole),
    });
    setInviteOpen(true);
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inviteForm.branchIds.length === 0) {
      setToast({ type: 'error', message: 'اختار فرع واحد على الأقل.' });
      return;
    }
    setBusy(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/staff/invite`, {
        method: 'POST',
        body: JSON.stringify(inviteForm),
      });
      const json = await readApiJson(res, 'معرفناش نعمل الدعوة.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نعمل الدعوة.');
      setInviteOpen(false);
      setToast({
        type: 'success',
        message: `تمام، اتضاف ${inviteForm.role === 'trainer' ? 'المدرب' : 'موظف الاستقبال'} للدعوات بصلاحياته المحددة. أول ما يسجّل دخول بإيميله هيدخل الجيم تلقائي.`,
      });
      await loadStaff();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setBusy(false);
    }
  };

  const openEditModal = (s: StaffRow) => {
    if (s.role === 'owner') return;
    setEditTarget(s);
    setEditForm({
      role: s.role,
      state: s.state,
      branchIds: s.branchIds.length > 0 ? s.branchIds : branchOptions.map((b) => b.id),
      permissions: resolveStaffPermissions(s.role, s.permissions),
    });
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    if (editForm.branchIds.length === 0) {
      setToast({ type: 'error', message: 'اختار فرع واحد على الأقل.' });
      return;
    }
    setBusy(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/staff/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editForm),
      });
      const json = await readApiJson(res, 'معرفناش نعدّل بياناته.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نعدّل بياناته.');
      setEditTarget(null);
      setToast({ type: 'success', message: 'تمام، اتعدّلت الصلاحيات والفروع.' });
      await loadStaff();
      setScheduleReloadKey((k) => k + 1);
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setBusy(false);
    }
  };

  const toggleSuspend = async (s: StaffRow) => {
    const nextState = s.state === 'active' ? 'suspended' : 'active';
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/staff/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ state: nextState }),
      });
      const json = await readApiJson(res, 'معرفناش نغيّر الحالة.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نغيّر الحالة.');
      setToast({
        type: 'success',
        message: nextState === 'active' ? `رجّعنا تفعيل ${s.displayName}.` : `اتوقف حساب ${s.displayName}.`,
      });
      await loadStaff();
      setScheduleReloadKey((k) => k + 1);
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/staff/${removeTarget.id}`, {
        method: 'DELETE',
      });
      const json = await readApiJson(res, 'معرفناش نحذف الشخص ده.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحذف الشخص ده.');
      setRemoveTarget(null);
      setToast({ type: 'success', message: json.message ?? 'تم التحديث.' });
      await loadStaff();
      setScheduleReloadKey((k) => k + 1);
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/staff/invites/${revokeTarget.id}`, {
        method: 'DELETE',
      });
      const json = await readApiJson(res, 'معرفناش نلغي الدعوة.');
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نلغي الدعوة.');
      setRevokeTarget(null);
      setToast({ type: 'success', message: 'اتلغت الدعوة.' });
      await loadStaff();
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setBusy(false);
    }
  };

  const copyInviteLink = async (inv: InviteRow) => {
    const loginUrl = `${window.location.origin}/login`;
    const roleLabel = inv.role === 'trainer' ? 'مدرب (كوتش)' : 'موظف استقبال';
    const text = `أهلاً! اتدعيت تنضم لـ ${ctx?.tenant.name ?? 'الجيم'} بدور ${roleLabel}. ادخل بحساب Google (${inv.emailNormalized}) من هنا:\n${loginUrl}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(inv.id);
      setToast({ type: 'success', message: 'اتنسخت رسالة الدخول، ابعتها له على واتساب.' });
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setToast({ type: 'error', message: 'معرفناش ننسخ الرابط، جرّب تاني.' });
    }
  };

  const toggleBranch = (list: string[], id: string): string[] =>
    list.includes(id) ? list.filter((b) => b !== id) : [...list, id];

  const filteredStaff = useMemo(() => {
    if (!data) return [];
    if (filter === 'trainer') return data.staff.filter((s) => s.role === 'trainer');
    if (filter === 'receptionist') return data.staff.filter((s) => s.role === 'receptionist');
    if (filter === 'invites') return [];
    return data.staff;
  }, [data, filter]);

  const roleBadgeClass = (r: StaffRow['role'] | InviteRow['role']) => {
    if (r === 'owner') return 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]';
    if (r === 'trainer') return 'bg-[#E5F2DC] text-[#1D5421] dark:bg-[#1B331D] dark:text-[#9BE3A0]';
    return 'bg-[#E4EDF4] text-[#1D4E6E] dark:bg-[#162C3B] dark:text-[#9CD1F3]';
  };

  if (role !== 'owner') {
    const pageTitle = can('viewAllSchedules') ? 'جدول المدربين اليومي' : 'جدول حصصي اليومية';
    return (
      <WorkspaceShell title={pageTitle} breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
        <div className="space-y-6">
          <h1 className="text-2xl md:text-[28px] font-bold">{pageTitle}</h1>
          <TrainerScheduleBoard tenantSlug={tenantSlug} reloadKey={scheduleReloadKey} />
        </div>
      </WorkspaceShell>
    );
  }

  return (
    <WorkspaceShell title="المدربين" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <h1 className="text-2xl md:text-[28px] font-bold">المدربين وجدول الحصص</h1>
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'schedule' ? (
              <>
                <button type="button" onClick={() => openInviteModal('trainer')} className={secondaryBtnClass}>
                  <Plus className="w-4 h-4" />
                  <span>ضيف مدرب</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCreateSessionTrigger((n) => n + 1)}
                  className={primaryBtnClass}
                >
                  <Plus className="w-4 h-4" />
                  <span>حصة جديدة</span>
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => openInviteModal('receptionist')} className={secondaryBtnClass}>
                  <Plus className="w-4 h-4" />
                  <span>ضيف استقبال</span>
                </button>
                <button type="button" onClick={() => openInviteModal('trainer')} className={primaryBtnClass}>
                  <Plus className="w-4 h-4" />
                  <span>ضيف مدرب</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Top View Switcher */}
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--warm)] border border-[var(--border)]">
          <button
            type="button"
            onClick={() => setActiveTab('schedule')}
            className={`inline-flex items-center gap-2 h-10 px-4 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'schedule'
                ? 'bg-[var(--paper)] text-[var(--text)] border border-[var(--border)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            <CalendarDays className="w-4 h-4" />
            <span>جدول الحصص اليومية</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('team')}
            className={`inline-flex items-center gap-2 h-10 px-4 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'team'
                ? 'bg-[var(--paper)] text-[var(--text)] border border-[var(--border)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>إدارة الفريق</span>
            <span className="tabular-nums text-xs opacity-75">{data?.counts.all ?? 0}</span>
          </button>
        </div>

        {activeTab === 'schedule' ? (
          <TrainerScheduleBoard
            tenantSlug={tenantSlug}
            onInviteTrainer={() => openInviteModal('trainer')}
            externalCreateTrigger={createSessionTrigger}
            reloadKey={scheduleReloadKey}
          />
        ) : (
          <div className="space-y-6">
            {error && <ErrorBanner message={error} onRetry={loadStaff} />}

        {/* 4 Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col">
            <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
              <span>المدربين</span>
              <Users className="w-5 h-5 text-[#1D5421] dark:text-[var(--brand)]" />
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums">{data?.counts.trainers ?? 0}</p>
          </div>
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col">
            <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
              <span>الاستقبال</span>
              <UserCheck className="w-5 h-5 text-[#1D4E6E] dark:text-[#9CD1F3]" />
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums">{data?.counts.receptionists ?? 0}</p>
          </div>
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col">
            <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
              <span>كل الفريق</span>
              <Users className="w-5 h-5 text-[var(--muted)]" />
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums">{data?.counts.all ?? 0}</p>
          </div>
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 flex flex-col">
            <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
              <span>دعوات مستنية</span>
              <Copy className="w-5 h-5 text-[#784A06] dark:text-[#F6D37C]" />
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums">{data?.counts.pendingInvites ?? 0}</p>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { key: 'all' as const, label: 'الكل', count: data?.counts.all ?? 0 },
            { key: 'trainer' as const, label: 'مدربين', count: data?.counts.trainers ?? 0 },
            { key: 'receptionist' as const, label: 'استقبال', count: data?.counts.receptionists ?? 0 },
            { key: 'invites' as const, label: 'دعوات مستنية', count: data?.invites.length ?? 0 },
          ].map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                filter === t.key
                  ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]'
                  : 'bg-[var(--warm)] text-[var(--text)] border border-[var(--border)] hover:bg-[var(--row-hover)]'
              }`}
            >
              <span>{t.label}</span>
              <span className="tabular-nums opacity-80">{t.count}</span>
            </button>
          ))}
        </div>

        {/* Active Staff Table */}
        {filter !== 'invites' && (
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
            {loading ? (
              <div className="p-5">
                <SkeletonRows rows={4} cols={5} />
              </div>
            ) : filteredStaff.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title={filter === 'trainer' ? 'لسه مفيش مدربين' : 'لسه مفيش حد هنا'}
                  description="ضيف مدرب أو موظف استقبال بإيميل Google بتاعه وأول ما يسجّل دخول هينضم للجيم فوراً."
                  actionLabel={filter === 'receptionist' ? 'ضيف استقبال' : 'ضيف مدرب'}
                  onAction={() => openInviteModal(filter === 'receptionist' ? 'receptionist' : 'trainer')}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-start">
                  <thead className="bg-[var(--warm)] border-b border-[var(--border)] text-xs text-[var(--muted)]">
                    <tr>
                      <th className="py-3.5 px-4 font-semibold text-start">الاسم</th>
                      <th className="py-3.5 px-4 font-semibold text-start">الدور</th>
                      <th className="py-3.5 px-4 font-semibold text-start">الصلاحيات</th>
                      <th className="py-3.5 px-4 font-semibold text-start">الفروع</th>
                      <th className="py-3.5 px-4 font-semibold text-start">الحالة</th>
                      <th className="py-3.5 px-4 font-semibold text-center w-44">تحكم</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {filteredStaff.map((s) => {
                      const resolvedPerms = resolveStaffPermissions(s.role, s.permissions);
                      const permTags = summarizePermissionsShort(resolvedPerms);
                      const enabledCount = countEnabledPermissions(resolvedPerms);
                      return (
                        <tr key={s.id} className="hover:bg-[var(--row-hover)] transition-colors">
                          <td className="py-3.5 px-4">
                            <p className="font-semibold text-[var(--text)]">{s.displayName}</p>
                            <p className="text-xs text-[var(--muted)]">
                              <bdi dir="ltr">{s.email}</bdi>
                            </p>
                          </td>
                          <td className="py-3.5 px-4">
                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${roleBadgeClass(s.role)}`}>
                              {s.role === 'trainer' ? 'مدرب' : STAFF_ROLE_LABELS[s.role] ?? s.role}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            {s.role === 'owner' ? (
                              <span className="text-xs font-semibold text-[var(--muted)]">كامل الصلاحيات</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openEditModal(s)}
                                className="group/perm flex flex-wrap items-center gap-1 text-start"
                                title="اضغط لتعديل الصلاحيات"
                              >
                                {permTags.length === 0 ? (
                                  <span className="text-xs text-[var(--muted)]">بدون صلاحيات</span>
                                ) : (
                                  <>
                                    {permTags.slice(0, 3).map((tag) => (
                                      <span
                                        key={tag}
                                        className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--warm)] border border-[var(--border)] text-[var(--text)] group-hover/perm:border-[var(--brand)]/60"
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                    {permTags.length > 3 && (
                                      <span className="text-[11px] font-semibold tabular-nums text-[var(--muted)]">
                                        +{permTags.length - 3}
                                      </span>
                                    )}
                                  </>
                                )}
                                <span className="text-[10px] font-semibold tabular-nums text-[var(--focus)] opacity-80 group-hover/perm:opacity-100">
                                  ({enabledCount})
                                </span>
                              </button>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-[var(--muted)]">
                            {s.role === 'owner'
                              ? 'كل الفروع'
                              : s.branchNames.length > 0
                                ? s.branchNames.join('، ')
                                : '—'}
                          </td>
                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${
                                s.state === 'active'
                                  ? 'bg-[#E5F2DC] text-[#1D5421] dark:bg-[#1B331D] dark:text-[#9BE3A0]'
                                  : 'bg-[#FBE4E4] text-[#A92324] dark:bg-[#3B1718] dark:text-[#FF9696]'
                              }`}
                            >
                              {s.state === 'active' ? 'شغّال' : 'موقوف'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            {s.role === 'owner' ? (
                              <span className="block text-center text-xs text-[var(--muted)]">—</span>
                            ) : (
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(s)}
                                  title="تعديل الصلاحيات والفروع"
                                  aria-label="تعديل الصلاحيات والفروع"
                                  className="h-9 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] inline-flex items-center gap-1 text-xs font-semibold text-[var(--text)]"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5 text-[#1D5421] dark:text-[var(--brand)] shrink-0" />
                                  <span className="hidden sm:inline">صلاحيات</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleSuspend(s)}
                                  title={s.state === 'active' ? 'إيقاف الحساب' : 'تفعيل الحساب'}
                                  aria-label={s.state === 'active' ? 'إيقاف الحساب' : 'تفعيل الحساب'}
                                  className="h-9 w-9 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] inline-flex items-center justify-center text-[var(--text)]"
                                >
                                  {s.state === 'active' ? (
                                    <PauseCircle className="w-4 h-4 text-[#784A06] dark:text-[#F6D37C]" />
                                  ) : (
                                    <PlayCircle className="w-4 h-4 text-[#1D5421] dark:text-[#9BE3A0]" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRemoveTarget(s)}
                                  title={`حذف ${s.displayName}`}
                                  aria-label={`حذف ${s.displayName}`}
                                  className="h-9 w-9 rounded-lg border border-[var(--danger)]/25 bg-[var(--danger)]/5 hover:bg-[var(--danger)]/15 inline-flex items-center justify-center text-[var(--danger)]"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Pending Invites Section */}
        {(filter === 'invites' || (data?.invites?.length ?? 0) > 0) && (
          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between">
              <h2 className="font-bold text-base">دعوات مستنية قبول ({data?.invites.length ?? 0})</h2>
              <button type="button" onClick={() => openInviteModal('trainer')} className="text-xs font-semibold text-[var(--focus)] hover:underline">
                + دعوة جديدة
              </button>
            </div>
            {(data?.invites?.length ?? 0) === 0 ? (
              <div className="p-6 text-center text-sm text-[var(--muted)]">
                مفيش دعوات مستنية دلوقتي.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {data?.invites.map((inv) => (
                  <div key={inv.id} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm truncate" dir="ltr">{inv.emailNormalized}</span>
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${roleBadgeClass(inv.role)}`}>
                          {inv.role === 'trainer' ? 'مدرب' : 'استقبال'}
                        </span>
                        {inv.expired && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FBE4E4] text-[#A92324] dark:bg-[#3B1718] dark:text-[#FF9696]">
                            انتهت الصلاحية
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--muted)]">
                        الفروع: {inv.branchNames.length > 0 ? inv.branchNames.join('، ') : '—'} · تنتهي: {formatArabicDate(inv.expiresAt.slice(0, 10))}
                      </p>
                      <p className="text-[11px] text-[var(--muted)]">
                        الصلاحيات: {summarizePermissionsShort(resolveStaffPermissions(inv.role, inv.permissions)).slice(0, 4).join(' · ') || 'مخصصة'} ({countEnabledPermissions(resolveStaffPermissions(inv.role, inv.permissions))})
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyInviteLink(inv)}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--warm)] hover:bg-[var(--row-hover)] text-xs font-semibold"
                      >
                        {copiedId === inv.id ? <Check className="w-3.5 h-3.5 text-[#1D5421] dark:text-[#9BE3A0]" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === inv.id ? 'اتنسخت' : 'انسخ رابط الدخول'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRevokeTarget(inv)}
                        title="إلغاء الدعوة"
                        aria-label="إلغاء الدعوة"
                        className="h-9 w-9 rounded-lg border border-[var(--danger)]/25 bg-[var(--danger)]/5 hover:bg-[var(--danger)]/15 inline-flex items-center justify-center text-[var(--danger)]"
                      >
                        <XCircle className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
          </div>
        )}
      </div>

      {/* Add / Invite Trainer or Receptionist Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => !busy && setInviteOpen(false)}
        title={inviteForm.role === 'trainer' ? 'ضيف مدرب جديد' : 'ضيف موظف استقبال'}
      >
        <form onSubmit={handleInviteSubmit} className="space-y-4">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--warm)] p-3.5 text-xs text-[var(--muted)] leading-relaxed">
            اكتب إيميل Google بتاعه واختار دوره والفروع. أول ما يفتح الموقع ويسجّل دخول بالإيميل ده هيدخل الجيم تلقائي بصلاحياته من غير أي خطوات إضافية.
          </div>

          <div>
            <label className={labelClass}>الدور *</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { key: 'trainer' as const, label: 'مدرب (كوتش)', hint: 'يشوف المشتركين ويسجّل حضور ويدير حصصه' },
                { key: 'receptionist' as const, label: 'استقبال', hint: 'مشتركين، اشتراكات، تحصيل، حضور' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() =>
                    setInviteForm({
                      ...inviteForm,
                      role: opt.key,
                      permissions: getDefaultPermissionsForRole(opt.key),
                    })
                  }
                  className={`p-3 rounded-xl border text-start transition-colors ${
                    inviteForm.role === opt.key
                      ? 'border-[var(--ink)] bg-[var(--brand)]/25 dark:border-[var(--brand)]'
                      : 'border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)]'
                  }`}
                >
                  <p className="font-bold text-sm">{opt.label}</p>
                  <p className="text-[11px] text-[var(--muted)] mt-0.5">{opt.hint}</p>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className={labelClass}>إيميل Google *</label>
            <input
              type="email"
              required
              dir="ltr"
              placeholder="coach@gmail.com"
              value={inviteForm.email}
              onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass}>الفروع المسموح يدخلها *</label>
            <div className="flex flex-wrap gap-2">
              {branchOptions.map((b) => {
                const selected = inviteForm.branchIds.includes(b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setInviteForm({ ...inviteForm, branchIds: toggleBranch(inviteForm.branchIds, b.id) })}
                    className={`px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                      selected
                        ? 'bg-[var(--ink)] text-[var(--brand)] border-[var(--ink)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] dark:border-[var(--brand)]'
                        : 'bg-[var(--paper)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--warm)]'
                    }`}
                  >
                    {b.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-1 border-t border-[var(--border)]">
            <PermissionsEditor
              value={inviteForm.permissions}
              onChange={(next) => setInviteForm({ ...inviteForm, permissions: next })}
              defaultOpenGroups={['members', 'subscriptions']}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setInviteOpen(false)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={busy} className={primaryBtnClass}>
              {busy ? 'بنضيف...' : 'احفظ وابعت الدعوة'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Staff Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => !busy && setEditTarget(null)}
        title={`تعديل صلاحيات ${editTarget?.displayName ?? ''}`}
      >
        <form onSubmit={handleEditSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>الدور</label>
              <select
                value={editForm.role}
                onChange={(e) => {
                  const nextRole = e.target.value as 'trainer' | 'receptionist';
                  setEditForm({
                    ...editForm,
                    role: nextRole,
                    permissions: getDefaultPermissionsForRole(nextRole),
                  });
                }}
                className={inputClass}
              >
                <option value="trainer">مدرب (كوتش)</option>
                <option value="receptionist">استقبال</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>الحالة</label>
              <select
                value={editForm.state}
                onChange={(e) => setEditForm({ ...editForm, state: e.target.value as 'active' | 'suspended' })}
                className={inputClass}
              >
                <option value="active">شغّال</option>
                <option value="suspended">موقوف</option>
              </select>
            </div>
          </div>

          <div>
            <label className={labelClass}>الفروع</label>
            <div className="flex flex-wrap gap-2">
              {branchOptions.map((b) => {
                const selected = editForm.branchIds.includes(b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setEditForm({ ...editForm, branchIds: toggleBranch(editForm.branchIds, b.id) })}
                    className={`px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                      selected
                        ? 'bg-[var(--ink)] text-[var(--brand)] border-[var(--ink)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] dark:border-[var(--brand)]'
                        : 'bg-[var(--paper)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--warm)]'
                    }`}
                  >
                    {b.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--border)]">
            <PermissionsEditor
              value={editForm.permissions}
              onChange={(next) => setEditForm({ ...editForm, permissions: next })}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditTarget(null)} className={secondaryBtnClass}>إلغاء</button>
            <button type="submit" disabled={busy} className={primaryBtnClass}>
              {busy ? 'بنحفظ...' : 'احفظ التعديلات'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Remove Staff Modal */}
      <Modal
        open={Boolean(removeTarget)}
        onClose={() => !busy && setRemoveTarget(null)}
        title="تأكيد حذف من الفريق"
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/5 p-4 space-y-1.5 text-sm">
            <p className="font-bold text-[var(--danger)]">
              متأكد إنك عاوز تشيل «{removeTarget?.displayName}» من الفريق؟
            </p>
            <p className="text-[var(--text)] leading-relaxed">
              لو ليه سجل حضور أو تحصيل قبل كده، حسابه هيتوقف وتتسحب صلاحياته مع الاحتفاظ بسجل الشغل القديم.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setRemoveTarget(null)} className={secondaryBtnClass}>إلغاء</button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirmRemove}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>{busy ? 'بننفذ...' : 'أيوه، شيله'}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Confirm Revoke Invite Modal */}
      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => !busy && setRevokeTarget(null)}
        title="إلغاء الدعوة"
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text)] leading-relaxed">
            متأكد إنك عاوز تلغي دعوة <strong dir="ltr">{revokeTarget?.emailNormalized}</strong>؟
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setRevokeTarget(null)} className={secondaryBtnClass}>رجوع</button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirmRevoke}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <span>{busy ? 'بنلغي...' : 'أيوه، الغي الدعوة'}</span>
            </button>
          </div>
        </div>
      </Modal>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}
