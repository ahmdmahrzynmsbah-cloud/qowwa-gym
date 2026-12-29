import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { and, desc, eq, gt } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import {
  profiles,
  saasEntitlements,
  saasOrders,
  staff,
  staffBranchGrants,
  tenants,
} from '../db/schema.ts';

import {
  resolveStaffPermissions,
  type PermissionKey,
  type StaffPermissions,
} from '../domain/permissions.ts';

export interface AuthContext {
  decoded: DecodedIdToken;
  profile: typeof profiles.$inferSelect;
}

export interface TenantAuthContext extends AuthContext {
  tenant: typeof tenants.$inferSelect;
  staffMember: typeof staff.$inferSelect;
  grantedBranchIds: string[]; // empty means ALL only when role === 'owner'
  permissions: StaffPermissions;
  activeEntitlement: typeof saasEntitlements.$inferSelect;
}

export interface AuthRequest extends Request {
  authCtx?: AuthContext;
  tenantCtx?: TenantAuthContext;
}

function isReviewerEmail(email: string | undefined): boolean {
  if (!email) return false;
  const list = (process.env['PLATFORM_REVIEWER_EMAILS'] ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.toLowerCase());
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'غير مسموح لك بالوصول. يرجى تسجيل الدخول.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'رمز التحقق مفقود.' });
    return;
  }

  let decoded: DecodedIdToken;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (err) {
    console.error('Auth verification failed:', err);
    res.status(401).json({ error: 'جلسة الدخول خلصت أو مش صالحة. جرّب تسجّل دخول تاني.', code: 'AUTH_INVALID' });
    return;
  }

  const email = (decoded.email ?? '').toLowerCase();
  const displayName = decoded.name || (email ? email.split('@')[0] : 'مستخدم');
  const shouldBeReviewer = isReviewerEmail(email);

  const loadOrCreateProfile = async (): Promise<typeof profiles.$inferSelect> => {
    const existing = await db
      .select()
      .from(profiles)
      .where(eq(profiles.authUid, decoded.uid))
      .limit(1);

    if (existing.length > 0) {
      let profile = existing[0];
      if (email && (profile.email !== email || (shouldBeReviewer && !profile.isPlatformReviewer))) {
        const updated = await db
          .update(profiles)
          .set({
            email,
            isPlatformReviewer: shouldBeReviewer ? true : profile.isPlatformReviewer,
            updatedAt: new Date(),
          })
          .where(eq(profiles.id, profile.id))
          .returning();
        profile = updated[0];
      }
      return profile;
    }

    const inserted = await db
      .insert(profiles)
      .values({
        authUid: decoded.uid,
        email,
        displayName,
        preferredTheme: 'light',
        isPlatformReviewer: shouldBeReviewer,
      })
      .onConflictDoUpdate({
        target: profiles.authUid,
        set: { email, updatedAt: new Date() },
      })
      .returning();
    return inserted[0];
  };

  try {
    let profile: typeof profiles.$inferSelect;
    try {
      profile = await loadOrCreateProfile();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (/ECONNRESET|ETIMEDOUT|Connection terminated|57P01|08006|EPIPE|timeout/i.test(msg)) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        profile = await loadOrCreateProfile();
      } else {
        throw firstErr;
      }
    }

    req.authCtx = { decoded, profile };
    next();
  } catch (err) {
    console.error('Auth profile lookup failed:', err);
    res.status(503).json({ error: 'في مشكلة لحظية في الاتصال بقاعدة البيانات. جرّب تاني بعد ثواني.', code: 'DB_UNAVAILABLE' });
  }
}

export async function requireTenantStaff(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.authCtx) {
    res.status(401).json({ error: 'غير مسموح لك بالوصول.' });
    return;
  }

  const slug = String(req.params['tenant'] ?? '').trim();
  if (!slug) {
    res.status(400).json({ error: 'معرف النادي مطلوب.' });
    return;
  }

  try {
    const tenantRows = await db
      .select()
      .from(tenants)
      .where(eq(tenants.slug, slug))
      .limit(1);

    if (tenantRows.length === 0) {
      res.status(404).json({ error: 'النادي غير موجود.' });
      return;
    }

    const tenant = tenantRows[0];
    if (tenant.archivedAt) {
      res.status(403).json({
        error: 'تم حظر حساب هذا الجيم من قِبل إدارة المنصة. يرجى التواصل مع الدعم الفني.',
        code: 'TENANT_SUSPENDED',
        tenantSlug: tenant.slug,
        tenantName: tenant.name,
      });
      return;
    }
    const staffRows = await db
      .select()
      .from(staff)
      .where(
        and(
          eq(staff.tenantId, tenant.id),
          eq(staff.userId, req.authCtx.profile.id),
          eq(staff.state, 'active'),
        ),
      )
      .limit(1);

    if (staffRows.length === 0) {
      res.status(403).json({ error: 'غير مسموح لك بالوصول إلى هذا النادي.' });
      return;
    }

    const staffMember = staffRows[0];

    // Authoritative server-side activation gate: no gym may access operational
    // APIs before a platform-approved paid entitlement is active.
    const now = new Date();
    const entRows = await db
      .select()
      .from(saasEntitlements)
      .where(and(eq(saasEntitlements.tenantId, tenant.id), gt(saasEntitlements.endsAt, now)))
      .orderBy(desc(saasEntitlements.endsAt))
      .limit(1);

    if (entRows.length === 0) {
      const latestOrders = await db
        .select({ id: saasOrders.id, state: saasOrders.state })
        .from(saasOrders)
        .where(eq(saasOrders.tenantId, tenant.id))
        .orderBy(desc(saasOrders.createdAt))
        .limit(1);

      res.status(402).json({
        error: 'حساب الجيم غير مفعّل بعد. يُرجى اختيار باقة وإتمام الدفع ورفع إيصال التحويل للتفعيل.',
        code: 'PAYMENT_REQUIRED',
        tenantSlug: tenant.slug,
        tenantName: tenant.name,
        role: staffMember.role,
        latestOrderState: latestOrders[0]?.state ?? null,
        latestOrderId: latestOrders[0]?.id ?? null,
      });
      return;
    }

    let grantedBranchIds: string[] = [];
    if (staffMember.role !== 'owner') {
      const grants = await db
        .select({ branchId: staffBranchGrants.branchId })
        .from(staffBranchGrants)
        .where(
          and(
            eq(staffBranchGrants.tenantId, tenant.id),
            eq(staffBranchGrants.staffId, staffMember.id),
          ),
        );
      grantedBranchIds = grants.map((g) => g.branchId);
    }

    const permissions = resolveStaffPermissions(staffMember.role, staffMember.permissions);

    req.tenantCtx = {
      ...req.authCtx,
      tenant,
      staffMember,
      grantedBranchIds,
      permissions,
      activeEntitlement: entRows[0],
    };
    next();
  } catch (err) {
    console.error('Tenant staff resolution failed:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء التحقق من الصلاحيات.' });
  }
}

export function canAccessBranch(ctx: TenantAuthContext, branchId: string): boolean {
  if (ctx.staffMember.role === 'owner') return true;
  return ctx.grantedBranchIds.includes(branchId);
}

export function hasPermission(ctx: TenantAuthContext, key: PermissionKey): boolean {
  if (ctx.staffMember.role === 'owner') return true;
  return Boolean(ctx.permissions[key]);
}

export function requirePermission(key: PermissionKey, errorMessage = 'مش مسموح لك بالإجراء ده حسب صلاحياتك.') {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const ctx = req.tenantCtx;
    if (!ctx) {
      res.status(401).json({ error: 'غير مسموح لك بالوصول.' });
      return;
    }
    if (!hasPermission(ctx, key)) {
      res.status(403).json({ error: errorMessage });
      return;
    }
    next();
  };
}
