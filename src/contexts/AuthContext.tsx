import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, authFetch, logOut, signInWithGoogle } from '../lib/firebase.ts';

import { type StaffPermissions } from '../domain/permissions.ts';

export interface ProfileSummary {
  id: string;
  email: string;
  displayName: string;
  phoneE164: string | null;
  preferredTheme: string | null;
  isPlatformReviewer: boolean;
}

export interface TenantMembership {
  staffId: string;
  role: 'owner' | 'trainer' | 'receptionist';
  state: 'active' | 'suspended';
  permissions?: StaffPermissions;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  suspended?: boolean;
  active: boolean;
  entitlementEndsAt: string | null;
  latestOrderState: string | null;
  latestOrderId: string | null;
}

export function getOnboardingRouteForMembership(m: Pick<TenantMembership, 'latestOrderState' | 'latestOrderId'>): string {
  if (m.latestOrderState === 'under_review' || m.latestOrderState === 'rejected') {
    return '/onboarding/status';
  }
  if (m.latestOrderState === 'awaiting_transfer' && m.latestOrderId) {
    return `/onboarding/payment?orderId=${encodeURIComponent(m.latestOrderId)}`;
  }
  return '/onboarding/package';
}

export interface PortalMembership {
  memberId: string;
  tenantSlug: string;
  tenantName: string;
  displayName: string;
}

interface AuthContextValue {
  user: User | null;
  profile: ProfileSummary | null;
  memberships: TenantMembership[];
  portalMemberships: PortalMembership[];
  loading: boolean;
  refreshMe: () => Promise<void>;
  syncMembershipPermissions: (
    tenantSlug: string,
    role: 'owner' | 'trainer' | 'receptionist',
    permissions: StaffPermissions,
  ) => void;
  signInGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  platformToken: string | null;
  platformAdminUsername: string | null;
  setPlatformSession: (token: string, username: string) => void;
  clearPlatformSession: () => void;
  platformFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [memberships, setMemberships] = useState<TenantMembership[]>([]);
  const [portalMemberships, setPortalMemberships] = useState<PortalMembership[]>([]);
  const [loading, setLoading] = useState(true);
  const [platformToken, setPlatformToken] = useState<string | null>(null);
  const [platformAdminUsername, setPlatformAdminUsername] = useState<string | null>(null);

  const setPlatformSession = useCallback((token: string, username: string) => {
    setPlatformToken(token);
    setPlatformAdminUsername(username);
  }, []);

  const clearPlatformSession = useCallback(() => {
    setPlatformToken(null);
    setPlatformAdminUsername(null);
  }, []);

  const platformFetch = useCallback(
    async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (platformToken) {
        headers.set('Authorization', `Bearer ${platformToken}`);
      }
      if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return fetch(input, { ...init, headers });
    },
    [platformToken],
  );

  const refreshMe = useCallback(async () => {
    if (!auth.currentUser) {
      setProfile(null);
      setMemberships([]);
      setPortalMemberships([]);
      return;
    }
    try {
      const res = await authFetch('/api/me');
      if (!res.ok) throw new Error('failed');
      const data = await res.json();
      setProfile(data.profile ?? null);
      setMemberships(data.memberships ?? []);
      setPortalMemberships(data.portalMemberships ?? []);
    } catch (err) {
      console.error('Failed to sync profile:', err);
    }
  }, []);

  const syncMembershipPermissions = useCallback(
    (tenantSlug: string, role: 'owner' | 'trainer' | 'receptionist', permissions: StaffPermissions) => {
      setMemberships((prev) =>
        prev.map((m) =>
          m.tenantSlug === tenantSlug ? { ...m, role, permissions } : m,
        ),
      );
    },
    [],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        await refreshMe();
      } else {
        setProfile(null);
        setMemberships([]);
        setPortalMemberships([]);
      }
      setLoading(false);
    });
    return unsub;
  }, [refreshMe]);

  const signInGoogle = async () => {
    await signInWithGoogle();
    await refreshMe();
  };

  const signOutUser = async () => {
    await logOut();
    setProfile(null);
    setMemberships([]);
    setPortalMemberships([]);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        memberships,
        portalMemberships,
        loading,
        refreshMe,
        syncMembershipPermissions,
        signInGoogle,
        signOutUser,
        platformToken,
        platformAdminUsername,
        setPlatformSession,
        clearPlatformSession,
        platformFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
