import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { authFetch } from '../lib/firebase.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  resolveStaffPermissions,
  type PermissionKey,
  type StaffPermissions,
} from '../domain/permissions.ts';

export interface TenantInfo {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  phoneE164: string | null;
  address: string | null;
}

export interface BranchInfo {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  address: string | null;
}

export interface TenantContextData {
  tenant: TenantInfo;
  role: 'owner' | 'receptionist' | 'trainer';
  staffId?: string;
  permissions?: StaffPermissions;
  branches: BranchInfo[];
  todayCairo: string;
}

export function useTenantContext() {
  const { tenant = '' } = useParams();
  const { syncMembershipPermissions } = useAuth();
  const [data, setData] = useState<TenantContextData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    if (!tenant) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/app/${tenant}/context`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'تعذر تحميل بيانات الجيم.');
      setData(json);
      if (json.role) {
        syncMembershipPermissions(
          tenant,
          json.role,
          resolveStaffPermissions(json.role, json.permissions),
        );
      }
    } catch (err: any) {
      setError(err?.message ?? 'تعذر الاتصال بالخادم.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    reload();
  }, [tenant]);

  const role = data?.role ?? 'owner';
  const permissions = useMemo(
    () => resolveStaffPermissions(role, data?.permissions),
    [role, data?.permissions],
  );

  const can = (key: PermissionKey) => Boolean(data && (data.role === 'owner' || permissions[key]));

  return {
    tenantSlug: tenant,
    ctx: data,
    role,
    staffId: data?.staffId ?? '',
    permissions,
    can,
    branches: data?.branches ?? [],
    todayCairo: data?.todayCairo ?? '',
    loading,
    error,
    reload,
  };
}
