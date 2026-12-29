import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bell,
  Check,
  CheckCheck,
  MessageCircle,
  RefreshCw,
  Search,
  Settings,
  ArrowUpLeft,
} from 'lucide-react';
import { WorkspaceShell } from '../components/WorkspaceShell.tsx';
import {
  EmptyState,
  ErrorBanner,
  SkeletonRows,
  Toast,
  inputClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../components/UiPrimitives.tsx';
import { useTenantContext } from '../hooks/useTenantContext.ts';
import { authFetch, readApiJson } from '../lib/firebase.ts';
import { formatArabicDateTime } from '../domain/cairo.ts';

interface NotificationRow {
  notificationId: string;
  kind: 'expiring' | 'expired' | 'payment_due' | 'system';
  title: string;
  body: string;
  memberId: string | null;
  subscriptionId: string | null;
  branchId: string | null;
  memberName: string | null;
  memberPhone: string | null;
  createdAt: string;
  readAt: string | null;
}

const KIND_LABELS: Record<NotificationRow['kind'], string> = {
  expiring: 'قرّب يخلص',
  expired: 'انتهى',
  payment_due: 'فلوس مستحقة',
  system: 'تنبيه عام',
};

export function NotificationsPage() {
  const { tenantSlug, ctx, role, permissions, can } = useTenantContext();
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const [kindFilter, setKindFilter] = useState<'all' | 'expiring' | 'expired' | 'other'>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [search, setSearch] = useState('');

  const loadNotifications = async (silent = false) => {
    if (!tenantSlug) return;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/notifications`);
      const json = await readApiJson<{ notifications?: NotificationRow[]; error?: string }>(
        res,
        'معرفناش نحمّل الإشعارات.',
      );
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل الإشعارات.');
      setRows(json.notifications ?? []);
    } catch (err: any) {
      setError(err?.message ?? 'حصلت مشكلة في تحميل الإشعارات.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadNotifications();
  }, [tenantSlug]);

  const handleSync = async () => {
    if (!tenantSlug || syncing) return;
    setSyncing(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/notifications/generate`, { method: 'POST' });
      const json = await readApiJson<{ created?: number; expiringCount?: number; error?: string }>(
        res,
        'معرفناش نفحص الاشتراكات.',
      );
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نفحص الاشتراكات.');
      await loadNotifications(true);
      window.dispatchEvent(new Event('qowwa:notifications-updated'));
      setToast({
        type: 'success',
        message:
          (json.created ?? 0) > 0
            ? `تمام، ظهر ${json.created} إشعار جديد للاشتراكات اللي قربت تخلص.`
            : 'كل التنبيهات محدثة ومفيش اشتراكات جديدة هتخلص الأسبوع الجاي.',
      });
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setSyncing(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (!tenantSlug || markingAll) return;
    setMarkingAll(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/notifications/read-all`, { method: 'POST' });
      if (!res.ok) throw new Error('معرفناش نعلّم الكل مقروء.');
      const nowIso = new Date().toISOString();
      setRows((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? nowIso })));
      window.dispatchEvent(new Event('qowwa:notifications-updated'));
      setToast({ type: 'success', message: 'تمام، كل الإشعارات بقت مقروءة.' });
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setMarkingAll(false);
    }
  };

  const markSingleRead = async (n: NotificationRow) => {
    if (n.readAt) return;
    const nowIso = new Date().toISOString();
    setRows((prev) =>
      prev.map((item) => (item.notificationId === n.notificationId ? { ...item, readAt: nowIso } : item)),
    );
    try {
      await authFetch(`/api/app/${tenantSlug}/notifications/${n.notificationId}/read`, { method: 'POST' });
      window.dispatchEvent(new Event('qowwa:notifications-updated'));
    } catch {
      // ignore transient error
    }
  };

  const buildWhatsappUrl = (n: NotificationRow) => {
    if (!n.memberPhone) return null;
    const digits = n.memberPhone.replace(/\D/g, '');
    const name = n.memberName ?? 'يا بطل';
    const gym = ctx?.tenant.name ?? 'الجيم';
    const text =
      n.kind === 'expired'
        ? `أهلاً يا ${name}، اشتراكك في ${gym} خلص. تحب نجدّدلك ونرجعك التمرين؟`
        : `أهلاً يا ${name}، بنفكّرك إن اشتراكك في ${gym} قرّب يخلص (${n.body}). تحب نجدّدلك قبل ما يخلص؟`;
    return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
  };

  const counts = useMemo(() => {
    return {
      all: rows.length,
      unread: rows.filter((r) => !r.readAt).length,
      expiring: rows.filter((r) => r.kind === 'expiring').length,
      expired: rows.filter((r) => r.kind === 'expired').length,
      other: rows.filter((r) => r.kind !== 'expiring' && r.kind !== 'expired').length,
    };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((n) => {
      if (unreadOnly && n.readAt) return false;
      if (kindFilter === 'expiring' && n.kind !== 'expiring') return false;
      if (kindFilter === 'expired' && n.kind !== 'expired') return false;
      if (kindFilter === 'other' && (n.kind === 'expiring' || n.kind === 'expired')) return false;
      if (q) {
        const hay = `${n.title} ${n.body} ${n.memberName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, kindFilter, unreadOnly, search]);

  return (
    <WorkspaceShell title="الإشعارات" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <h1 className="text-2xl md:text-[28px] font-bold">الإشعارات والتنبيهات</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/app/${tenantSlug}/settings/notifications`}
              className={secondaryBtnClass}
              title="إعدادات الإشعارات"
            >
              <Settings className="w-4 h-4" />
              <span>الإعدادات</span>
            </Link>
            {can('viewNotifications') && (
              <button type="button" onClick={handleSync} disabled={syncing} className={secondaryBtnClass}>
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'بنفحص...' : 'فحص الاشتراكات'}</span>
              </button>
            )}
            {counts.unread > 0 && (
              <button type="button" onClick={handleMarkAllRead} disabled={markingAll} className={primaryBtnClass}>
                <CheckCheck className="w-4 h-4" />
                <span>خلّي الكل مقروء</span>
              </button>
            )}
          </div>
        </div>

        {error && <ErrorBanner message={error} onRetry={() => loadNotifications()} />}

        {/* Compact Summary Strip (hairline divided, no nested cards) */}
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-[var(--border)]">
          <div className="p-4 flex flex-col justify-between gap-1">
            <span className="text-xs font-medium text-[var(--muted)]">كل الإشعارات</span>
            <span className="text-2xl font-bold tabular-nums text-[var(--text)]">{counts.all}</span>
          </div>
          <div className="p-4 flex flex-col justify-between gap-1">
            <span className="text-xs font-medium text-[var(--muted)]">لسه متقرتش</span>
            <span className="text-2xl font-bold tabular-nums text-[var(--danger)]">{counts.unread}</span>
          </div>
          <div className="p-4 flex flex-col justify-between gap-1">
            <span className="text-xs font-medium text-[var(--muted)]">قرّب يخلص (7 أيام)</span>
            <span className="text-2xl font-bold tabular-nums text-[#8C5604] dark:text-[#F6D37C]">
              {counts.expiring}
            </span>
          </div>
          <div className="p-4 flex flex-col justify-between gap-1">
            <span className="text-xs font-medium text-[var(--muted)]">انتهى قريب</span>
            <span className="text-2xl font-bold tabular-nums text-[var(--text)]">{counts.expired}</span>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { key: 'all' as const, label: 'الكل', count: counts.all },
              { key: 'expiring' as const, label: 'قرّب يخلص', count: counts.expiring },
              { key: 'expired' as const, label: 'انتهى', count: counts.expired },
              { key: 'other' as const, label: 'تنبيهات تانية', count: counts.other },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setKindFilter(tab.key)}
                className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                  kindFilter === tab.key
                    ? 'bg-[var(--ink)] text-[var(--brand)] border-[var(--ink)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] dark:border-[var(--brand)]'
                    : 'bg-[var(--paper)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--warm)]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="tabular-nums opacity-75">{tab.count}</span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => setUnreadOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                unreadOnly
                  ? 'bg-[var(--brand)]/25 text-[var(--text)] border-[var(--ink)]/40 dark:border-[var(--brand)]'
                  : 'bg-[var(--paper)] text-[var(--muted)] border-[var(--border)] hover:bg-[var(--warm)] hover:text-[var(--text)]'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span>غير المقروء فقط</span>
            </button>
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-[var(--muted)] absolute top-1/2 -translate-y-1/2 right-3 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="دوّر باسم المشترك أو الباقة..."
              aria-label="بحث في الإشعارات"
              className={`${inputClass} pr-9 h-10`}
            />
          </div>
        </div>

        {/* Notifications List */}
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-5">
              <SkeletonRows rows={5} cols={3} />
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-8">
              <EmptyState
                title={rows.length === 0 ? 'مفيش إشعارات دلوقتي' : 'مفيش نتائج مطابقة للفلتر'}
                description={
                  rows.length === 0
                    ? 'أول ما يكون في اشتراكات هتخلص خلال الأسبوع الجاي هتظهرلك هنا تلقائياً.'
                    : 'جرّب تغيّر الفلتر أو تمسح كلمة البحث عشان تشوف كل الإشعارات.'
                }
                actionLabel={
                  rows.length === 0 && can('viewNotifications')
                    ? 'فحص الاشتراكات دلوقتي'
                    : undefined
                }
                onAction={rows.length === 0 && can('viewNotifications') ? handleSync : undefined}
              />
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {filtered.map((n) => {
                const isUnread = !n.readAt;
                const waUrl = buildWhatsappUrl(n);
                return (
                  <div
                    key={n.notificationId}
                    className={`px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 transition-colors hover:bg-[var(--row-hover)] ${
                      isUnread ? 'bg-[var(--warm)]/60' : ''
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span
                          className={`font-semibold ${
                            n.kind === 'expiring'
                              ? 'text-[#8C5604] dark:text-[#F6D37C]'
                              : n.kind === 'expired'
                                ? 'text-[var(--danger)]'
                                : 'text-[var(--muted)]'
                          }`}
                        >
                          {KIND_LABELS[n.kind] ?? 'تنبيه'}
                        </span>
                        {isUnread && (
                          <>
                            <span aria-hidden="true" className="text-[var(--muted)]">·</span>
                            <span className="font-bold text-[var(--text)]">جديد</span>
                          </>
                        )}
                        <span aria-hidden="true" className="text-[var(--muted)]">·</span>
                        <span className="text-[var(--muted)] tabular-nums">
                          {formatArabicDateTime(n.createdAt)}
                        </span>
                      </div>

                      {n.memberId ? (
                        <Link
                          to={`/app/${tenantSlug}/members/${n.memberId}`}
                          onClick={() => markSingleRead(n)}
                          className="block font-bold text-sm text-[var(--text)] hover:underline"
                        >
                          {n.title}
                        </Link>
                      ) : (
                        <p className="font-bold text-sm text-[var(--text)]">{n.title}</p>
                      )}
                      <p className="text-xs text-[var(--muted)]">{n.body}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {waUrl && (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => markSingleRead(n)}
                          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] text-xs font-semibold text-[#1D5421] dark:text-[#9BE3A0]"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>واتساب</span>
                        </a>
                      )}
                      {n.memberId && (
                        <Link
                          to={`/app/${tenantSlug}/members/${n.memberId}`}
                          onClick={() => markSingleRead(n)}
                          className="inline-flex items-center gap-1 h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] text-xs font-semibold text-[var(--text)]"
                        >
                          <span>{n.kind === 'expiring' || n.kind === 'expired' ? 'تجديد' : 'ملف المشترك'}</span>
                          <ArrowUpLeft className="w-3.5 h-3.5" />
                        </Link>
                      )}
                      {isUnread && (
                        <button
                          type="button"
                          onClick={() => markSingleRead(n)}
                          title="تحديد كمقروء"
                          aria-label="تحديد كمقروء"
                          className="h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)] hover:text-[var(--text)]"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>مقروء</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}
