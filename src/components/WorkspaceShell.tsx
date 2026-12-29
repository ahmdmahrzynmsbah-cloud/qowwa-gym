import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AnimatedIcon } from './AnimatedIcon.tsx';
import { LordIconBadge, type LordIconName } from './LordIconBadge.tsx';
import { BrandMark } from './BrandMark.tsx';
import { useTheme } from '../contexts/ThemeContext.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { authFetch, readApiJson } from '../lib/firebase.ts';
import { ensureGsapRegistered, gsap, prefersReducedMotion } from '../lib/gsap-motion.ts';
import {
  canAccessRoute,
  resolveStaffPermissions,
  type StaffPermissions,
} from '../domain/permissions.ts';

export function WorkspaceShell({
  title,
  breadcrumb,
  role,
  permissions: permissionsProp,
  children,
}: {
  title: string;
  breadcrumb?: string;
  role: 'owner' | 'trainer' | 'receptionist';
  permissions?: StaffPermissions;
  children: ReactNode;
}) {
  const { tenant = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { resolvedTheme, toggleTheme } = useTheme();
  const { profile, signOutUser } = useAuth();

  const [menuOpen, setMenuOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadedPerms, setLoadedPerms] = useState<StaffPermissions | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const bottomNavRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (permissionsProp || role === 'owner' || !tenant) {
      setLoadedPerms(null);
      return;
    }
    let cancelled = false;
    authFetch(`/api/app/${tenant}/context`)
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => {
        if (!cancelled && d?.permissions) {
          setLoadedPerms(resolveStaffPermissions(role, d.permissions));
        }
      })
      .catch(() => {
        // silent fallback to role defaults
      });
    return () => {
      cancelled = true;
    };
  }, [tenant, role, permissionsProp]);

  const effectivePermissions = resolveStaffPermissions(role, permissionsProp ?? loadedPerms);
  const canSee = (key: keyof StaffPermissions) => role === 'owner' || Boolean(effectivePermissions[key]);

  // Subtle native-like GSAP entrance when navigating between workspace pages
  useEffect(() => {
    ensureGsapRegistered();
    if (!mainRef.current || prefersReducedMotion()) return;
    const tween = gsap.fromTo(
      mainRef.current,
      { y: 14, opacity: 0.45 },
      { y: 0, opacity: 1, duration: 0.36, ease: 'power2.out', clearProps: 'transform,opacity' },
    );
    return () => {
      tween.kill();
    };
  }, [location.pathname]);

  // Subtle mount entrance for bottom desktop navigation bar
  useEffect(() => {
    ensureGsapRegistered();
    if (!bottomNavRef.current || prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap.from('[data-gsap="nav-item"]', {
        y: 8,
        opacity: 0,
        duration: 0.38,
        stagger: 0.035,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      });
    }, bottomNavRef);
    return () => ctx.revert();
  }, []);

  const canSeeNotifications = canSee('viewNotifications');

  const loadNotifications = async () => {
    if (!tenant || !canSeeNotifications) {
      setUnreadCount(0);
      return;
    }
    try {
      const res = await authFetch(`/api/app/${tenant}/notifications`);
      if (res.ok) {
        const d = await readApiJson<{ unreadCount?: number }>(res, 'تعذر تحميل الإشعارات.');
        setUnreadCount(d.unreadCount ?? 0);
      }
    } catch {
      // silent
    }
  };

  useEffect(() => {
    loadNotifications();
    const interval = window.setInterval(loadNotifications, 60_000);
    const onFocus = () => loadNotifications();
    const onUpdated = () => loadNotifications();
    window.addEventListener('focus', onFocus);
    window.addEventListener('qowwa:notifications-updated', onUpdated);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('qowwa:notifications-updated', onUpdated);
    };
  }, [tenant, canSeeNotifications]);

  const onNotificationsPage = location.pathname === `/app/${tenant}/notifications`;

  const rawNavItems: Array<{ to: string; label: string; icon: LordIconName; show: boolean }> = [
    { to: `/app/${tenant}/dashboard`, label: 'الرئيسية', icon: 'home', show: canAccessRoute(role, effectivePermissions, 'dashboard') },
    { to: `/app/${tenant}/members`, label: 'المشتركين', icon: 'users', show: canAccessRoute(role, effectivePermissions, 'members') },
    {
      to: `/app/${tenant}/staff`,
      label: role === 'owner' ? 'المدربين' : canSee('viewAllSchedules') ? 'جدول المدربين' : 'جدول حصصي',
      icon: 'users',
      show: canAccessRoute(role, effectivePermissions, 'staff'),
    },
    { to: `/app/${tenant}/plans`, label: 'الباقات', icon: 'plans', show: canAccessRoute(role, effectivePermissions, 'plans') },
    {
      to: `/app/${tenant}/subscriptions`,
      label: 'الاشتراكات',
      icon: 'calendar',
      show: canAccessRoute(role, effectivePermissions, 'subscriptions'),
    },
    {
      to: `/app/${tenant}/payments`,
      label: 'الفلوس والإيصالات',
      icon: 'coins',
      show: canAccessRoute(role, effectivePermissions, 'payments'),
    },
    { to: `/app/${tenant}/attendance`, label: 'الحضور', icon: 'check', show: canAccessRoute(role, effectivePermissions, 'attendance') },
    { to: `/app/${tenant}/reports`, label: 'التقارير', icon: 'reports', show: canAccessRoute(role, effectivePermissions, 'reports') },
    { to: `/app/${tenant}/ai-studio`, label: 'أدوات الذكاء', icon: 'ai', show: canAccessRoute(role, effectivePermissions, 'ai_studio') },
    {
      to: role === 'owner' ? `/app/${tenant}/settings/gym` : `/app/${tenant}/settings/profile`,
      label: 'الإعدادات',
      icon: 'settings',
      show: true,
    },
  ];
  const navItems = rawNavItems.filter((item) => item.show);

  const isActive = (to: string) =>
    location.pathname === to ||
    (to.includes('/settings') && location.pathname.includes('/settings')) ||
    (to.endsWith('/members') && location.pathname.startsWith(`/app/${tenant}/members/`));

  const initials = (profile?.displayName ?? 'م')
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('');

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchText.trim()) return;
    setMenuOpen(false);
    navigate(`/app/${tenant}/members?search=${encodeURIComponent(searchText.trim())}`);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--canvas)] text-[var(--text)]">
      {/* Top Sticky Header (Full-Width, No Side Rail) */}
      <header className="sticky top-0 z-40">
        {/* Primary Brand & Utilities Bar */}
        <div className="h-16 bg-[var(--ink)] text-white border-b border-white/10">
          <div className="max-w-[1440px] mx-auto h-full px-4 sm:px-6 lg:px-10 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label={menuOpen ? 'إغلاق القائمة' : 'فتح القائمة'}
                aria-expanded={menuOpen}
                className="lg:hidden p-2 rounded-lg text-white/85 hover:bg-white/10 hover:text-[var(--brand)] active:scale-90 transition-all duration-200"
              >
                {menuOpen ? <AnimatedIcon name="close" className="w-5 h-5" /> : <AnimatedIcon name="menu" className="w-5 h-5" />}
              </button>

              <Link
                to={`/app/${tenant}/dashboard`}
                className="shrink-0 inline-flex transition-opacity duration-200 hover:opacity-90 active:scale-[0.97]"
              >
                <BrandMark tone="lime" size="sm" />
              </Link>

              <span className="hidden sm:block h-5 w-px bg-white/15 shrink-0" aria-hidden="true" />
              <div className="hidden sm:flex items-center gap-2 text-xs text-white/70 min-w-0">
                <span className="truncate font-medium text-white/90">{breadcrumb ?? 'لوحة إدارة الجيم'}</span>
                <span className="opacity-40">/</span>
                <span className="truncate">{title}</span>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5">
              <form onSubmit={handleQuickSearch} className="hidden md:flex items-center relative group">
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                  <LordIconBadge name="search" className="w-[18px] h-[18px]" tone="on-dark" target="form" />
                </span>
                <input
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="دوّر على مشترك..."
                  className="h-9 w-48 xl:w-64 focus:w-56 xl:focus:w-72 pr-9 pl-3 rounded-lg border border-white/15 bg-white/10 text-sm text-white placeholder:text-white/50 hover:border-white/30 hover:bg-white/[0.13] focus:outline-none focus:border-[var(--brand)]/75 focus:ring-2 focus:ring-[var(--brand)]/25 focus:bg-white/15 transition-all duration-300 ease-out caret-[var(--brand)]"
                />
              </form>

              {role === 'owner' && (
                <Link
                  to="/onboarding/status"
                  className="group hidden lg:inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-white/15 bg-white/10 text-xs font-semibold text-white/90 hover:border-[var(--brand)]/60 hover:bg-white/15 hover:text-[var(--brand)] active:scale-95 transition-colors duration-200 whitespace-nowrap shrink-0"
                >
                  <img
                    src="/assets/aistudio/wired-lineal-298-coins-hover-jump_bc1b5422.gif"
                    alt=""
                    aria-hidden="true"
                    className="w-5 h-5 object-contain shrink-0"
                  />
                  <span>حالة الباقة</span>
                </Link>
              )}

              <button
                type="button"
                onClick={toggleTheme}
                aria-label={resolvedTheme === 'dark' ? 'التبديل للوضع الفاتح' : 'التبديل للوضع الداكن'}
                title={resolvedTheme === 'dark' ? 'التبديل للوضع الفاتح' : 'التبديل للوضع الداكن'}
                className="group p-2 rounded-lg border border-white/15 text-white/85 hover:bg-white/10 hover:border-[var(--brand)]/50 hover:text-[var(--brand)] active:scale-90 transition-colors duration-200"
              >
                {resolvedTheme === 'dark' ? (
                  <AnimatedIcon name="sunLoop" className="w-[18px] h-[18px]" />
                ) : (
                  <AnimatedIcon name="moonLoop" className="w-[18px] h-[18px]" />
                )}
              </button>

              {/* Notifications Page Link */}
              {canSeeNotifications && (
                <Link
                  to={`/app/${tenant}/notifications`}
                  aria-label="إشعارات الجيم"
                  title="الإشعارات"
                  className={`group relative p-2 rounded-lg border transition-colors duration-200 inline-flex items-center justify-center ${
                    onNotificationsPage
                      ? 'bg-white/15 border-[var(--brand)]/60 text-[var(--brand)]'
                      : 'border-white/15 text-white/85 hover:bg-white/10 hover:border-[var(--brand)]/50 hover:text-[var(--brand)]'
                  }`}
                >
                  <LordIconBadge
                    name="bell"
                    className="w-[19px] h-[19px]"
                    tone="on-dark"
                    trigger={unreadCount > 0 ? 'loop' : 'hover'}
                    target="a"
                  />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--danger)] text-white text-[10px] font-bold flex items-center justify-center tabular-nums ring-2 ring-[var(--ink)]">
                      {unreadCount}
                    </span>
                  )}
                </Link>
              )}

              <div
                className="w-9 h-9 rounded-full bg-[var(--brand)] text-[var(--on-brand)] text-xs font-bold flex items-center justify-center shrink-0 cursor-default select-none transition-shadow duration-200 hover:ring-2 hover:ring-[var(--brand)]/50 hover:ring-offset-2 hover:ring-offset-[var(--ink)]"
                title={profile?.displayName ?? ''}
              >
                {initials}
              </div>

              <button
                type="button"
                aria-label="خروج"
                title="خروج"
                onClick={async () => {
                  await signOutUser();
                  navigate('/');
                }}
                className="group hidden sm:inline-flex items-center justify-center p-2 rounded-lg border border-white/15 text-white/75 hover:bg-[var(--danger)]/15 hover:border-[var(--danger)]/50 hover:text-[#FF9696] active:scale-90 transition-colors duration-200"
              >
                <AnimatedIcon name="logout" className="w-[18px] h-[18px]" />
              </button>
            </div>
          </div>
        </div>



        {/* Mobile Dropdown Navigation Menu */}
        {menuOpen && (
          <div className="animate-popover-enter lg:hidden bg-[var(--paper)] border-b border-[var(--border)] overlay-shadow">
            <div className="p-4 space-y-3">
              <form onSubmit={handleQuickSearch} className="relative group">
                <span className="text-[var(--muted)] group-focus-within:text-[var(--text)] dark:group-focus-within:text-[var(--brand)] transition-colors absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                  <LordIconBadge name="search" className="w-[18px] h-[18px]" target="form" />
                </span>
                <input
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="دوّر على مشترك..."
                  className="w-full h-11 pr-9 pl-3 rounded-lg border border-[var(--border)] bg-[var(--canvas)] text-sm focus:outline-none focus:border-[var(--ink)] focus:ring-[3px] focus:ring-[var(--brand)]/35 dark:focus:border-[var(--brand)] dark:focus:ring-[var(--brand)]/20 transition-all"
                />
              </form>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {navItems.map((item) => {
                  const active = isActive(item.to);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMenuOpen(false)}
                      className={`group flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm transition-all duration-200 active:scale-[0.95] ${
                        active
                          ? 'bg-[var(--brand)] text-[var(--on-brand)] font-semibold'
                          : 'bg-[var(--warm)] text-[var(--text)] font-medium hover:bg-[var(--row-hover)]'
                      }`}
                    >
                      <LordIconBadge name={item.icon} className="w-5 h-5" tone={active ? 'on-brand' : 'auto'} target="a" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
                <div className="flex flex-wrap items-center gap-2">
                  {role === 'owner' && (
                    <Link
                      to="/onboarding/status"
                      onClick={() => setMenuOpen(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-[var(--warm)] text-[var(--text)] active:scale-95 transition-transform"
                    >
                      <img
                        src="/assets/aistudio/wired-lineal-298-coins-hover-jump_bc1b5422.gif"
                        alt=""
                        aria-hidden="true"
                        className="w-5 h-5 object-contain shrink-0"
                      />
                      <span>حالة باقة الجيم</span>
                    </Link>
                  )}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await signOutUser();
                    navigate('/');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger)]/10 active:scale-95 transition-all"
                >
                  <AnimatedIcon name="logout" className="w-4 h-4" />
                  <span>خروج</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Full-Width Centered Main Content */}
      <main ref={mainRef} className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-6 lg:py-8">
        {children}
      </main>

      {/* Sticky Full-Width Bottom Navigation Bar (Desktop) */}
      <nav
        ref={bottomNavRef}
        aria-label="التنقل الرئيسي"
        className="hidden lg:block sticky bottom-0 z-40 w-full bg-[var(--paper)]/92 backdrop-blur-md border-t border-[var(--border)]"
      >
        <div className="max-w-[1440px] mx-auto px-4 lg:px-6 xl:px-10 h-[56px] flex items-center justify-center gap-1 xl:gap-1.5 overflow-x-auto no-scrollbar">
          {navItems.map((item) => {
            const active = isActive(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                data-gsap="nav-item"
                className={`group inline-flex items-center gap-1.5 xl:gap-2 px-2.5 xl:px-3.5 py-2 rounded-lg text-xs xl:text-sm whitespace-nowrap shrink-0 transition-all duration-200 ease-out active:scale-[0.95] ${
                  active
                    ? 'animate-pill-pop bg-[var(--brand)] text-[var(--on-brand)] font-semibold'
                    : 'nav-tab-underline text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--warm)] font-medium'
                }`}
              >
                <LordIconBadge name={item.icon} className="w-5 h-5" tone={active ? 'on-brand' : 'auto'} target="a" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
