import { type ReactNode, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, Link, useParams } from 'react-router-dom';
import { Loader2, Clock, Ban, ShieldAlert } from 'lucide-react';
import { ThemeProvider } from './contexts/ThemeContext.tsx';
import { AuthProvider, getOnboardingRouteForMembership, useAuth } from './contexts/AuthContext.tsx';
import { authFetch } from './lib/firebase.ts';
import {
  ROUTE_ACCESS_LABELS,
  canAccessRoute,
  resolveStaffPermissions,
  type WorkspaceRouteKey,
} from './domain/permissions.ts';
import { LandingPage } from './pages/LandingPage.tsx';
import { ForgotPasswordPage, LoginPage, SignupPage } from './pages/AuthPages.tsx';
import {
  OnboardingPackagePage,
  OnboardingPaymentPage,
  OnboardingStatusPage,
} from './pages/OnboardingPages.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { MembersPage } from './pages/MembersPage.tsx';
import { MemberDetailPage } from './pages/MemberDetailPage.tsx';
import { StaffPage } from './pages/StaffPage.tsx';
import { NotificationsPage } from './pages/NotificationsPage.tsx';
import { PlansPage } from './pages/PlansPage.tsx';
import { SubscriptionsPage } from './pages/SubscriptionsPage.tsx';
import { PaymentsPage } from './pages/PaymentsPage.tsx';
import { AttendancePage } from './pages/AttendancePage.tsx';
import {
  PlatformBillingPage,
  PortalPage,
  ReportsPage,
  SettingsPage,
} from './pages/ReportsSettingsPages.tsx';
import { AiStudioPage } from './pages/AiStudioPage.tsx';
import { BrandMark } from './components/BrandMark.tsx';

function AuthLoadingScreen() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--canvas)] text-[var(--text)] gap-4">
      <BrandMark size="md" />
      <div className="flex items-center gap-2 text-sm text-[var(--muted)]">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>بنتأكد من حسابك...</span>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <AuthLoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RequireActiveGym({ children }: { children: ReactNode }) {
  const { user, memberships, loading, signOutUser } = useAuth();
  const { tenant = '' } = useParams();

  if (loading) return <AuthLoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;

  const membership = memberships.find((m) => m.tenantSlug === tenant);
  if (!membership) {
    if (memberships.length > 0) {
      const fallback = memberships[0];
      return (
        <Navigate
          to={fallback.active ? `/app/${fallback.tenantSlug}/dashboard` : getOnboardingRouteForMembership(fallback)}
          replace
        />
      );
    }
    return <Navigate to="/signup" replace />;
  }

  if (membership.suspended) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--canvas)] text-[var(--text)] p-6 text-center gap-4">
        <BrandMark size="md" />
        <div className="w-12 h-12 rounded-2xl bg-[var(--danger)]/10 border border-[var(--danger)]/30 flex items-center justify-center">
          <Ban className="w-6 h-6 text-[var(--danger)]" />
        </div>
        <h1 className="text-2xl font-bold">حساب الجيم موقوف مؤقتًا</h1>
        <p className="text-sm text-[var(--muted)] max-w-md leading-relaxed">
          إدارة المنصة وقفت الدخول على <strong>{membership.tenantName}</strong> دلوقتي. لو عاوز تراجع السبب أو ترجّع الحساب تواصل مع الدعم الفني.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 mt-2">
          <Link
            to="/"
            className="inline-flex items-center justify-center min-h-[44px] px-6 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-sm font-semibold hover:brightness-95"
          >
            ارجع للرئيسية
          </Link>
          <button
            type="button"
            onClick={() => signOutUser()}
            className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm font-semibold hover:bg-[var(--warm)]"
          >
            خروج
          </button>
        </div>
      </div>
    );
  }

  if (!membership.active) {
    if (membership.role === 'owner') {
      return <Navigate to={getOnboardingRouteForMembership(membership)} replace />;
    }
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--canvas)] text-[var(--text)] p-6 text-center gap-4">
        <BrandMark size="md" />
        <div className="w-12 h-12 rounded-2xl bg-[var(--warm)] border border-[var(--border)] flex items-center justify-center">
          <Clock className="w-6 h-6 text-[var(--chart-line)]" />
        </div>
        <h1 className="text-2xl font-bold">الجيم لسه مستني يتفعّل</h1>
        <p className="text-sm text-[var(--muted)] max-w-md leading-relaxed">
          باقة <strong>{membership.tenantName}</strong> لسه ما اتفعّلتش. كلّم صاحب الجيم يخلّص التحويل ويرفع الإيصال عشان السيستم يفتح للفريق كله.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 mt-2">
          <Link
            to="/"
            className="inline-flex items-center justify-center min-h-[44px] px-6 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-sm font-semibold hover:brightness-95"
          >
            ارجع للرئيسية
          </Link>
          <button
            type="button"
            onClick={() => signOutUser()}
            className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm font-semibold hover:bg-[var(--warm)]"
          >
            خروج
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

function AccessDeniedScreen({ tenantSlug, routeKey }: { tenantSlug: string; routeKey: WorkspaceRouteKey }) {
  const pageLabel = ROUTE_ACCESS_LABELS[routeKey] ?? 'الصفحة دي';
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--canvas)] text-[var(--text)] p-6 text-center gap-4">
      <BrandMark size="md" />
      <div className="w-12 h-12 rounded-2xl bg-[var(--danger)]/10 border border-[var(--danger)]/30 flex items-center justify-center">
        <ShieldAlert className="w-6 h-6 text-[var(--danger)]" />
      </div>
      <h1 className="text-2xl font-bold">الصفحة دي مش متاحة ليك</h1>
      <p className="text-sm text-[var(--muted)] max-w-md leading-relaxed">
        حسب صلاحيات حسابك الحالية في الجيم، معندكش صلاحية تدخل صفحة <strong>{pageLabel}</strong>. لو محتاج توصل لها كلّم صاحب الجيم يعدّل صلاحياتك.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3 mt-2">
        <Link
          to={`/app/${tenantSlug}/dashboard`}
          className="inline-flex items-center justify-center min-h-[44px] px-6 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-sm font-semibold hover:brightness-95"
        >
          ارجع للرئيسية
        </Link>
        <Link
          to={`/app/${tenantSlug}/staff`}
          className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm font-semibold hover:bg-[var(--warm)]"
        >
          جدول حصصي
        </Link>
      </div>
    </div>
  );
}

function RequirePermission({
  routeKey,
  children,
}: {
  routeKey: WorkspaceRouteKey;
  children: ReactNode;
}) {
  const { memberships, syncMembershipPermissions } = useAuth();
  const { tenant = '' } = useParams();
  const membership = memberships.find((m) => m.tenantSlug === tenant);

  const [checking, setChecking] = useState<boolean>(Boolean(membership && membership.role !== 'owner'));
  const [liveAllowed, setLiveAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    if (!membership || membership.role === 'owner' || !tenant) {
      setChecking(false);
      setLiveAllowed(true);
      return;
    }

    let cancelled = false;
    setChecking(true);
    authFetch(`/api/app/${tenant}/context`)
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => {
        if (cancelled) return;
        if (d?.role) {
          const freshPerms = resolveStaffPermissions(d.role, d.permissions);
          syncMembershipPermissions(tenant, d.role, freshPerms);
          setLiveAllowed(canAccessRoute(d.role, freshPerms, routeKey));
        } else {
          const fallbackPerms = resolveStaffPermissions(membership.role, membership.permissions);
          setLiveAllowed(canAccessRoute(membership.role, fallbackPerms, routeKey));
        }
      })
      .catch(() => {
        if (cancelled) return;
        const fallbackPerms = resolveStaffPermissions(membership.role, membership.permissions);
        setLiveAllowed(canAccessRoute(membership.role, fallbackPerms, routeKey));
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tenant, routeKey, membership?.staffId, membership?.role, syncMembershipPermissions]);

  if (!membership) return null;
  if (membership.role === 'owner') return <>{children}</>;

  if (checking || liveAllowed === null) {
    return <AuthLoadingScreen />;
  }

  if (!liveAllowed) {
    return <AccessDeniedScreen tenantSlug={tenant} routeKey={routeKey} />;
  }

  return <>{children}</>;
}

function SettingsIndexRedirect() {
  const { memberships } = useAuth();
  const { tenant = '' } = useParams();
  const membership = memberships.find((m) => m.tenantSlug === tenant);
  const target = membership?.role === 'owner' ? 'gym' : 'profile';
  return <Navigate to={`/app/${tenant}/settings/${target}`} replace />;
}

function SettingsTabGuard({ children }: { children: ReactNode }) {
  const { tab = 'profile' } = useParams();
  const routeKey: WorkspaceRouteKey =
    tab === 'gym'
      ? 'settings_gym'
      : tab === 'branches'
        ? 'settings_branches'
        : tab === 'staff'
          ? 'settings_staff'
          : tab === 'notifications'
            ? 'settings_notifications'
            : 'settings_profile';
  return <RequirePermission routeKey={routeKey}>{children}</RequirePermission>;
}

function AppIndexRedirect() {
  const { user, memberships, portalMemberships, loading } = useAuth();
  if (loading) return <AuthLoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (memberships.length > 0) {
    const activeGym = memberships.find((m) => m.active);
    if (activeGym) {
      return <Navigate to={`/app/${activeGym.tenantSlug}/dashboard`} replace />;
    }
    const suspendedGym = memberships.find((m) => m.suspended);
    if (suspendedGym) {
      return <Navigate to={`/app/${suspendedGym.tenantSlug}/dashboard`} replace />;
    }
    return <Navigate to={getOnboardingRouteForMembership(memberships[0])} replace />;
  }
  if (portalMemberships.length > 0) {
    return <Navigate to={`/portal/${portalMemberships[0].tenantSlug}`} replace />;
  }
  return <Navigate to="/signup" replace />;
}

function NotFoundPage() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--canvas)] text-[var(--text)] p-6 text-center gap-4">
      <BrandMark size="md" />
      <h1 className="text-3xl font-bold">الصفحة دي مش موجودة</h1>
      <p className="text-sm text-[var(--muted)] max-w-md">
        الرابط اللي فاتحه مش شغّال أو اتغيّر مكانه.
      </p>
      <Link
        to="/"
        className="mt-2 inline-flex items-center justify-center min-h-[44px] px-6 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-sm font-semibold hover:brightness-95"
      >
        ارجع للرئيسية
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public Marketing */}
            <Route path="/" element={<LandingPage />} />

            {/* Auth */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />

            {/* Onboarding */}
            <Route
              path="/onboarding/package"
              element={
                <RequireAuth>
                  <OnboardingPackagePage />
                </RequireAuth>
              }
            />
            <Route
              path="/onboarding/payment"
              element={
                <RequireAuth>
                  <OnboardingPaymentPage />
                </RequireAuth>
              }
            />
            <Route
              path="/onboarding/status"
              element={
                <RequireAuth>
                  <OnboardingStatusPage />
                </RequireAuth>
              }
            />

            {/* Protected Platform Admin Console (strictly gated by admin username/password session) */}
            <Route path="/platform/billing" element={<PlatformBillingPage />} />

            {/* Smart Workspace Redirect */}
            <Route path="/app" element={<AppIndexRedirect />} />

            {/* Multi-Tenant Workspace (Strictly gated behind active paid entitlement) */}
            <Route
              path="/app/:tenant/dashboard"
              element={
                <RequireActiveGym>
                  <DashboardPage />
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/members"
              element={
                <RequireActiveGym>
                  <MembersPage />
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/members/:id"
              element={
                <RequireActiveGym>
                  <MemberDetailPage />
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/staff"
              element={
                <RequireActiveGym>
                  <StaffPage />
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/plans"
              element={
                <RequireActiveGym>
                  <RequirePermission routeKey="plans">
                    <PlansPage />
                  </RequirePermission>
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/subscriptions"
              element={
                <RequireActiveGym>
                  <RequirePermission routeKey="subscriptions">
                    <SubscriptionsPage />
                  </RequirePermission>
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/payments"
              element={
                <RequireActiveGym>
                  <RequirePermission routeKey="payments">
                    <PaymentsPage />
                  </RequirePermission>
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/attendance"
              element={
                <RequireActiveGym>
                  <RequirePermission routeKey="attendance">
                    <AttendancePage />
                  </RequirePermission>
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/notifications"
              element={
                <RequireActiveGym>
                  <RequirePermission routeKey="notifications">
                    <NotificationsPage />
                  </RequirePermission>
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/reports"
              element={
                <RequireActiveGym>
                  <RequirePermission routeKey="reports">
                    <ReportsPage />
                  </RequirePermission>
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/ai-studio"
              element={
                <RequireActiveGym>
                  <RequirePermission routeKey="ai_studio">
                    <AiStudioPage />
                  </RequirePermission>
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/settings"
              element={
                <RequireActiveGym>
                  <SettingsIndexRedirect />
                </RequireActiveGym>
              }
            />
            <Route
              path="/app/:tenant/settings/:tab"
              element={
                <RequireActiveGym>
                  <SettingsTabGuard>
                    <SettingsPage />
                  </SettingsTabGuard>
                </RequireActiveGym>
              }
            />

            {/* Member Self-Service Portal */}
            <Route
              path="/portal/:tenant"
              element={
                <RequireAuth>
                  <PortalPage />
                </RequireAuth>
              }
            />

            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
