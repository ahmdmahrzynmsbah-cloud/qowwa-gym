import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import multer from 'multer';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  attendance,
  auditEvents,
  branches,
  discountRedemptions,
  discounts,
  gymPlanPriceHistory,
  gymPlans,
  idempotencyKeys,
  memberEmbeddings,
  members,
  notificationPreferences,
  notificationReceipts,
  notifications,
  outbox,
  paymentRefunds,
  payments,
  profiles,
  saasEntitlements,
  saasOrders,
  saasPackages,
  saasTransferReceipts,
  staff,
  staffBranchGrants,
  staffInviteBranches,
  staffInvites,
  subscriptionFreezes,
  subscriptions,
  tenants,
  trainerSessions,
} from '../db/schema.ts';
import {
  canAccessBranch,
  hasPermission,
  requireAuth,
  requireTenantStaff,
  type AuthRequest,
} from '../middleware/auth.ts';
import {
  getDefaultPermissionsForRole,
  resolveStaffPermissions,
  sanitizePermissionsInput,
} from '../domain/permissions.ts';
import {
  addDays,
  cairoLocalDayStartUtc,
  computeEndsBefore,
  diffDays,
  formatArabicDate,
  formatMonthLabelArabic,
  getCairoLastMonths,
  getCairoMonthKey,
  getCairoToday,
  inclusiveEndDate,
  maxDate,
  parseIsoDate,
} from '../domain/cairo.ts';
import {
  computeDiscountCents,
  computeOutstanding,
  formatPiastresToEgp,
  parseEgpToPiastres,
  piastresToDecimalString,
} from '../domain/money.ts';
import { normalizeArabic, normalizeCode } from '../domain/arabic.ts';
import {
  computeCoverageState,
  COVERAGE_STATE_LABELS,
  DEPARTMENT_LABELS,
  isEligibleForAttendance,
  PAYMENT_METHOD_LABELS,
} from '../domain/coverage.ts';
import { buildCsvWithBom } from '../domain/export-sanitize.ts';
import { normalizePhoneE164 } from '../domain/phone.ts';
import {
  buildSafeXlsxBuffer,
  checkIdempotency,
  enqueueOutbox,
  generateReceiptNo,
  hashFingerprint,
  makeRequestId,
  recordAudit,
  saveIdempotency,
  serializeBigInt,
  slugifyGymName,
} from './gym-helpers.ts';
import {
  normalizeRef,
  verifyReceiptWithGemini,
  type PlatformChannelSnapshot,
} from './receipt-verifier.ts';
import {
  checkLoginRateLimit,
  clearFailedLogins,
  constantTimeStringEqual,
  extractPlatformToken,
  hashPassword,
  recordFailedLogin,
  signPlatformToken,
  verifyPassword,
  verifyPlatformToken,
  type PlatformAdminSession,
} from './platform-admin.ts';

const router = Router();
const PRIVATE_RECEIPTS_DIR = path.resolve(process.cwd(), 'private_receipts');
if (!fs.existsSync(PRIVATE_RECEIPTS_DIR)) {
  fs.mkdirSync(PRIVATE_RECEIPTS_DIR, { recursive: true });
}

const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const ALLOWED_RECEIPT_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

// -----------------------------------------------------------------------------
// Public Routes
// -----------------------------------------------------------------------------
router.get('/public/packages', async (_req, res) => {
  try {
    const pkgs = await db
      .select()
      .from(saasPackages)
      .where(eq(saasPackages.published, true))
      .orderBy(asc(saasPackages.sortOrder));
    res.json({ packages: serializeBigInt(pkgs) });
  } catch (err) {
    console.error('Failed to load packages:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء تحميل الباقات.' });
  }
});

// -----------------------------------------------------------------------------
// Authenticated Profile & Workspace Bootstrap
// -----------------------------------------------------------------------------
router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const profile = req.authCtx!.profile;
    const normalizedEmail = profile.email.trim().toLowerCase();

    // Auto-accept any active, non-expired, non-revoked staff invites matching this verified email
    if (normalizedEmail) {
      const nowForInvite = new Date();
      const pendingInvites = await db
        .select()
        .from(staffInvites)
        .where(
          and(
            eq(staffInvites.emailNormalized, normalizedEmail),
            isNull(staffInvites.revokedAt),
            isNull(staffInvites.acceptedAt),
            gt(staffInvites.expiresAt, nowForInvite),
          ),
        );

      for (const inv of pendingInvites) {
        try {
          await db.transaction(async (tx) => {
            const existingStaff = await tx
              .select()
              .from(staff)
              .where(and(eq(staff.tenantId, inv.tenantId), eq(staff.userId, profile.id)))
              .limit(1);

            let staffId: string;
            if (existingStaff.length > 0) {
              staffId = existingStaff[0].id;
              if (existingStaff[0].role !== 'owner') {
                await tx
                  .update(staff)
                  .set({
                    role: inv.role,
                    state: 'active',
                    permissions: inv.permissions ?? null,
                    updatedAt: new Date(),
                  })
                  .where(eq(staff.id, staffId));
              }
            } else {
              const [created] = await tx
                .insert(staff)
                .values({
                  tenantId: inv.tenantId,
                  userId: profile.id,
                  role: inv.role,
                  state: 'active',
                  permissions: inv.permissions ?? null,
                })
                .returning();
              staffId = created.id;
            }

            const invBranches = await tx
              .select({ branchId: staffInviteBranches.branchId })
              .from(staffInviteBranches)
              .where(and(eq(staffInviteBranches.tenantId, inv.tenantId), eq(staffInviteBranches.inviteId, inv.id)));

            for (const b of invBranches) {
              await tx
                .insert(staffBranchGrants)
                .values({
                  tenantId: inv.tenantId,
                  staffId,
                  branchId: b.branchId,
                  grantedByStaffId: inv.invitedByStaffId,
                })
                .onConflictDoNothing();
            }

            await tx
              .update(staffInvites)
              .set({ acceptedAt: new Date() })
              .where(eq(staffInvites.id, inv.id));

            await recordAudit(tx, {
              tenantId: inv.tenantId,
              actorUserId: profile.id,
              action: 'staff.invite_accepted',
              entityType: 'staff',
              entityId: staffId,
              after: { email: normalizedEmail, role: inv.role },
              requestId: makeRequestId(),
            });
          });
        } catch (invErr) {
          console.error('Failed to auto-accept staff invite:', inv.id, invErr);
        }
      }
    }

    const rawMemberships = await db
      .select({
        staffId: staff.id,
        role: staff.role,
        state: staff.state,
        permissions: staff.permissions,
        tenantId: tenants.id,
        tenantSlug: tenants.slug,
        tenantName: tenants.name,
        tenantArchivedAt: tenants.archivedAt,
      })
      .from(staff)
      .innerJoin(tenants, eq(tenants.id, staff.tenantId))
      .where(and(eq(staff.userId, profile.id), eq(staff.state, 'active')));

    const now = new Date();
    const tenantIds = rawMemberships.map((m) => m.tenantId);
    const activeEntMap = new Map<string, Date>();
    const latestOrderMap = new Map<string, { id: string; state: string }>();

    if (tenantIds.length > 0) {
      const ents = await db
        .select({
          tenantId: saasEntitlements.tenantId,
          endsAt: saasEntitlements.endsAt,
        })
        .from(saasEntitlements)
        .where(and(inArray(saasEntitlements.tenantId, tenantIds), gt(saasEntitlements.endsAt, now)))
        .orderBy(desc(saasEntitlements.endsAt));

      for (const e of ents) {
        if (!activeEntMap.has(e.tenantId)) {
          activeEntMap.set(e.tenantId, e.endsAt);
        }
      }

      const orders = await db
        .select({
          id: saasOrders.id,
          tenantId: saasOrders.tenantId,
          state: saasOrders.state,
          createdAt: saasOrders.createdAt,
        })
        .from(saasOrders)
        .where(inArray(saasOrders.tenantId, tenantIds))
        .orderBy(desc(saasOrders.createdAt));

      for (const o of orders) {
        if (!latestOrderMap.has(o.tenantId)) {
          latestOrderMap.set(o.tenantId, { id: o.id, state: o.state });
        }
      }
    }

    const memberships = rawMemberships.map((m) => {
      const endsAt = activeEntMap.get(m.tenantId) ?? null;
      const latestOrder = latestOrderMap.get(m.tenantId) ?? null;
      const suspended = Boolean(m.tenantArchivedAt);
      return {
        staffId: m.staffId,
        role: m.role,
        state: m.state,
        permissions: resolveStaffPermissions(m.role, m.permissions),
        tenantId: m.tenantId,
        tenantSlug: m.tenantSlug,
        tenantName: m.tenantName,
        suspended,
        active: Boolean(endsAt) && !suspended,
        entitlementEndsAt: endsAt ? endsAt.toISOString() : null,
        latestOrderState: latestOrder?.state ?? null,
        latestOrderId: latestOrder?.id ?? null,
      };
    });

    const portalMemberships = await db
      .select({
        memberId: members.id,
        tenantSlug: tenants.slug,
        tenantName: tenants.name,
        displayName: members.displayName,
      })
      .from(members)
      .innerJoin(tenants, eq(tenants.id, members.tenantId))
      .where(and(eq(members.profileId, profile.id), isNull(tenants.archivedAt)));

    res.json({
      profile: {
        id: profile.id,
        email: profile.email,
        displayName: profile.displayName,
        phoneE164: profile.phoneE164,
        preferredTheme: profile.preferredTheme,
        isPlatformReviewer: false,
      },
      memberships,
      portalMemberships,
    });
  } catch (err) {
    console.error('Failed to load /me:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء تحميل بيانات الحساب.' });
  }
});

router.patch('/me/preferences', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = z
      .object({
        preferredTheme: z.enum(['light', 'dark', 'system']).optional(),
        displayName: z.string().min(2).max(120).optional(),
        phone: z.string().max(30).optional().nullable(),
      })
      .parse(req.body);

    const profile = req.authCtx!.profile;
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.preferredTheme) updates.preferredTheme = body.preferredTheme;
    if (body.displayName) updates.displayName = body.displayName.trim();
    if (body.phone !== undefined) {
      updates.phoneE164 = body.phone ? normalizePhoneE164(body.phone) : null;
    }

    const [updated] = await db
      .update(profiles)
      .set(updates)
      .where(eq(profiles.id, profile.id))
      .returning();

    res.json({ profile: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر تحديث التفضيلات.' });
  }
});

router.post('/tenants', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = z
      .object({
        gymName: z.string().min(2, 'اسم الجيم مطلوب.').max(120),
        ownerName: z.string().min(2, 'اسم المالك مطلوب.').max(120).optional(),
        phone: z.string().max(30).optional(),
        branchName: z.string().min(2).max(120).optional(),
      })
      .parse(req.body);

    const profile = req.authCtx!.profile;
    const phoneE164 = body.phone ? normalizePhoneE164(body.phone) : null;
    const slug = slugifyGymName(body.gymName);
    const requestId = makeRequestId();

    const created = await db.transaction(async (tx) => {
      if (body.ownerName) {
        await tx
          .update(profiles)
          .set({ displayName: body.ownerName.trim(), phoneE164: phoneE164 ?? profile.phoneE164, updatedAt: new Date() })
          .where(eq(profiles.id, profile.id));
      }

      const [tenant] = await tx
        .insert(tenants)
        .values({
          slug,
          name: body.gymName.trim(),
          timezone: 'Africa/Cairo',
          currency: 'EGP',
          phoneE164,
        })
        .returning();

      const [branch] = await tx
        .insert(branches)
        .values({
          tenantId: tenant.id,
          name: body.branchName?.trim() || 'الفرع الرئيسي',
          slug: 'main',
        })
        .returning();

      const [ownerStaff] = await tx
        .insert(staff)
        .values({
          tenantId: tenant.id,
          userId: profile.id,
          role: 'owner',
          state: 'active',
        })
        .returning();

      // Default starter gym plans (editable/removable by owner)
      const defaultPlans = [
        { name: 'شهري شامل', count: 1, unit: 'month' as const, price: 50000n, benefits: ['صالة الحديد', 'كارديو كامل', 'لوكر يومي'] },
        { name: '3 شهور بلس', count: 3, unit: 'month' as const, price: 135000n, benefits: ['صالة الحديد', 'كارديو كامل', 'متابعة شهرية', 'تجميد حتى 10 أيام'] },
        { name: 'سنوي VIP', count: 12, unit: 'month' as const, price: 480000n, benefits: ['دخول جميع الأوقات', 'حصة تقييم مجانية', 'تجميد حتى 30 يومًا'] },
      ];
      for (const p of defaultPlans) {
        const [plan] = await tx
          .insert(gymPlans)
          .values({
            tenantId: tenant.id,
            name: p.name,
            normalizedName: normalizeArabic(p.name),
            durationCount: p.count,
            durationUnit: p.unit,
            priceCents: p.price,
            benefits: p.benefits,
            availableForNew: true,
          })
          .returning();
        await tx.insert(gymPlanPriceHistory).values({
          tenantId: tenant.id,
          planId: plan.id,
          priceCents: p.price,
          changedByStaffId: ownerStaff.id,
        });
      }

      // Grant initial 30-day workspace trial notification
      await recordAudit(tx, {
        tenantId: tenant.id,
        actorUserId: profile.id,
        branchId: branch.id,
        action: 'tenant.created',
        entityType: 'tenant',
        entityId: tenant.id,
        after: { name: tenant.name, slug: tenant.slug },
        requestId,
      });

      return { tenant, branch, ownerStaff };
    });

    res.status(201).json({
      tenant: created.tenant,
      branch: created.branch,
    });
  } catch (err: any) {
    console.error('Create tenant failed:', err);
    res.status(400).json({ error: err?.message ?? 'تعذر إنشاء النادي.' });
  }
});

// Explicit user-triggered synthetic seed button (never runs silently on mount)
router.post('/app/:tenant/seed-demo', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (ctx.staffMember.role !== 'owner') {
      res.status(403).json({ error: 'هذه العملية متاحة للمالك فقط.' });
      return;
    }

    const existingMembers = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.tenantId, ctx.tenant.id))
      .limit(1);

    if (existingMembers.length > 0) {
      res.status(409).json({ error: 'النادي يحتوي بالفعل على بيانات مشتركين.' });
      return;
    }

    const branchRows = await db
      .select()
      .from(branches)
      .where(eq(branches.tenantId, ctx.tenant.id))
      .limit(1);
    const planRows = await db
      .select()
      .from(gymPlans)
      .where(eq(gymPlans.tenantId, ctx.tenant.id))
      .orderBy(asc(gymPlans.priceCents));

    if (branchRows.length === 0 || planRows.length === 0) {
      res.status(400).json({ error: 'تأكد من وجود فرع وخطة اشتراك واحدة على الأقل.' });
      return;
    }

    const branch = branchRows[0];
    const today = getCairoToday();
    const synthetic = [
      { name: 'أحمد سامي', phone: '+201001112201', dept: 'men' as const, offsetDays: -12, planIdx: 0, paidPct: 100 },
      { name: 'محمود عادل', phone: '+201001112202', dept: 'men' as const, offsetDays: -26, planIdx: 0, paidPct: 60 },
      { name: 'كريم ناصر', phone: '+201001112203', dept: 'men' as const, offsetDays: -40, planIdx: 0, paidPct: 40 },
      { name: 'سارة حسن', phone: '+201001112204', dept: 'women' as const, offsetDays: -5, planIdx: Math.min(1, planRows.length - 1), paidPct: 100 },
      { name: 'مريم طارق', phone: '+201001112205', dept: 'women' as const, offsetDays: -28, planIdx: 0, paidPct: 100 },
      { name: 'نوران فتحي', phone: '+201001112206', dept: 'women' as const, offsetDays: -10, planIdx: Math.min(2, planRows.length - 1), paidPct: 80 },
      { name: 'يوسف جمال', phone: '+201001112207', dept: 'men' as const, offsetDays: -1, planIdx: 0, paidPct: 0 },
      { name: 'عمر خالد', phone: '+201001112208', dept: 'men' as const, offsetDays: -50, planIdx: 0, paidPct: 100 },
    ];

    await db.transaction(async (tx) => {
      for (const s of synthetic) {
        const plan = planRows[s.planIdx];
        const start = addDays(today, s.offsetDays);
        const endsBefore = computeEndsBefore(start, plan.durationCount, plan.durationUnit);

        const [mem] = await tx
          .insert(members)
          .values({
            tenantId: ctx.tenant.id,
            homeBranchId: branch.id,
            displayName: s.name,
            normalizedName: normalizeArabic(s.name),
            phoneE164: s.phone,
            department: s.dept,
            state: 'active',
            joinedOn: start,
            notes: 'بيانات تجريبية اصطناعية',
          })
          .returning();

        const [sub] = await tx
          .insert(subscriptions)
          .values({
            tenantId: ctx.tenant.id,
            memberId: mem.id,
            branchId: branch.id,
            planId: plan.id,
            startsOn: start,
            originalEndsBefore: endsBefore,
            endsBefore,
            recordState: 'valid',
            planNameSnapshot: plan.name,
            durationCountSnapshot: plan.durationCount,
            durationUnitSnapshot: plan.durationUnit,
            grossCents: plan.priceCents,
            discountCents: 0n,
            createdByStaffId: ctx.staffMember.id,
          })
          .returning();

        if (s.paidPct > 0) {
          const amount = (plan.priceCents * BigInt(s.paidPct)) / 100n;
          await tx.insert(payments).values({
            tenantId: ctx.tenant.id,
            memberId: mem.id,
            subscriptionId: sub.id,
            branchId: branch.id,
            amountCents: amount,
            method: s.paidPct === 100 ? 'cash' : 'mobile_wallet',
            paidAt: cairoLocalDayStartUtc(start),
            reference: s.paidPct === 100 ? null : `DEMO-${crypto.randomBytes(2).toString('hex')}`,
            note: 'دفعة تجريبية اصطناعية',
            receiptNo: generateReceiptNo(),
            collectedByStaffId: ctx.staffMember.id,
          });
        }

        const cov = computeCoverageState(sub, today);
        if (isEligibleForAttendance(cov) && s.offsetDays <= -5) {
          await tx
            .insert(attendance)
            .values({
              tenantId: ctx.tenant.id,
              branchId: branch.id,
              memberId: mem.id,
              subscriptionId: sub.id,
              localDay: today,
              state: 'valid',
              recordedByStaffId: ctx.staffMember.id,
            })
            .onConflictDoNothing();
        }
      }

      // Add one sample notification
      const [notif] = await tx
        .insert(notifications)
        .values({
          tenantId: ctx.tenant.id,
          kind: 'expiring',
          branchId: branch.id,
          title: 'تذكير متابعة الاشتراكات',
          body: 'توجد اشتراكات قريبة الانتهاء تحتاج إلى متابعة من فريق الاستقبال.',
          dedupeKey: `demo-welcome-${today}`,
        })
        .onConflictDoNothing()
        .returning();

      if (notif) {
        await tx
          .insert(notificationReceipts)
          .values({
            tenantId: ctx.tenant.id,
            notificationId: notif.id,
            userId: ctx.profile.id,
            channel: 'in_app',
            state: 'sent',
            sentAt: new Date(),
          })
          .onConflictDoNothing();
      }
    });

    res.json({ seeded: true, count: synthetic.length });
  } catch (err) {
    console.error('Seed demo failed:', err);
    res.status(500).json({ error: 'تعذر إنشاء البيانات التجريبية.' });
  }
});

// -----------------------------------------------------------------------------
// Onboarding & SaaS Platform Billing (strictly separate from gym revenue)
// -----------------------------------------------------------------------------

const SAAS_PAYMENT_METHOD_VALUES = ['instapay', 'vodafone_cash', 'bank_transfer', 'other'] as const;
const PLATFORM_CONFIG_TENANT_SLUG = '__qowwa_platform_config__';

interface PlatformBillingSettingsData extends PlatformChannelSnapshot {
  autoApproveOnMatch: boolean;
  updatedAt: string | null;
}

async function getOrCreatePlatformConfigTenantId(): Promise<string> {
  const existing = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, PLATFORM_CONFIG_TENANT_SLUG))
    .limit(1);
  if (existing.length > 0) return existing[0].id;

  const inserted = await db
    .insert(tenants)
    .values({
      slug: PLATFORM_CONFIG_TENANT_SLUG,
      name: 'Platform Billing Settings',
      timezone: 'Africa/Cairo',
      currency: 'EGP',
      archivedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: tenants.id });

  if (inserted.length > 0) return inserted[0].id;

  const retry = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, PLATFORM_CONFIG_TENANT_SLUG))
    .limit(1);
  return retry[0].id;
}

async function loadReceiptBuffer(rec: { id: string; privateObjectKey: string }): Promise<Buffer | null> {
  const filePath = path.resolve(PRIVATE_RECEIPTS_DIR, rec.privateObjectKey);
  if (filePath.startsWith(PRIVATE_RECEIPTS_DIR + path.sep) && fs.existsSync(filePath)) {
    return fs.readFileSync(filePath);
  }
  try {
    const cfgTenant = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, PLATFORM_CONFIG_TENANT_SLUG))
      .limit(1);
    if (cfgTenant.length === 0) return null;

    const blobRows = await db
      .select({ after: auditEvents.after })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.tenantId, cfgTenant[0].id),
          eq(auditEvents.action, 'saas.receipt_blob_stored'),
          eq(auditEvents.entityType, 'saas_receipt'),
          eq(auditEvents.entityId, rec.id),
        ),
      )
      .orderBy(desc(auditEvents.occurredAt))
      .limit(1);

    const saved = blobRows[0]?.after as Record<string, unknown> | undefined;
    if (saved && typeof saved['dataBase64'] === 'string' && saved['dataBase64'].length > 0) {
      const buf = Buffer.from(saved['dataBase64'], 'base64');
      try {
        if (filePath.startsWith(PRIVATE_RECEIPTS_DIR + path.sep)) {
          fs.mkdirSync(PRIVATE_RECEIPTS_DIR, { recursive: true });
          fs.writeFileSync(filePath, buf);
        }
      } catch {
        // Non-fatal local cache write failure
      }
      return buf;
    }
  } catch (err) {
    console.warn('Failed to load receipt blob from DB:', err instanceof Error ? err.message : String(err));
  }
  return null;
}

async function loadPlatformBillingSettings(): Promise<PlatformBillingSettingsData> {
  const envDefaults: PlatformBillingSettingsData = {
    instapayHandle: (process.env['SAAS_INSTAPAY_HANDLE'] ?? '').trim() || null,
    walletNumber: (process.env['SAAS_WALLET_NUMBER'] ?? '').trim() || null,
    bankName: (process.env['SAAS_BANK_NAME'] ?? '').trim() || null,
    bankAccount: (process.env['SAAS_BANK_ACCOUNT'] ?? '').trim() || null,
    bankIban: (process.env['SAAS_BANK_IBAN'] ?? '').trim() || null,
    accountHolder: (process.env['SAAS_ACCOUNT_HOLDER'] ?? '').trim() || null,
    autoApproveOnMatch: false,
    updatedAt: null,
  };

  try {
    const cfgTenant = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, PLATFORM_CONFIG_TENANT_SLUG))
      .limit(1);
    if (cfgTenant.length === 0) return envDefaults;

    const latest = await db
      .select({ after: auditEvents.after, occurredAt: auditEvents.occurredAt })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.tenantId, cfgTenant[0].id),
          eq(auditEvents.action, 'platform.billing_settings_updated'),
        ),
      )
      .orderBy(desc(auditEvents.occurredAt))
      .limit(1);

    if (latest.length === 0 || !latest[0].after || typeof latest[0].after !== 'object') {
      return envDefaults;
    }
    const saved = latest[0].after as Record<string, unknown>;
    const str = (v: unknown, fallback: string | null) =>
      typeof v === 'string' ? (v.trim() || null) : fallback;

    return {
      instapayHandle: str(saved['instapayHandle'], envDefaults.instapayHandle),
      walletNumber: str(saved['walletNumber'], envDefaults.walletNumber),
      bankName: str(saved['bankName'], envDefaults.bankName),
      bankAccount: str(saved['bankAccount'], envDefaults.bankAccount),
      bankIban: str(saved['bankIban'], envDefaults.bankIban),
      accountHolder: str(saved['accountHolder'], envDefaults.accountHolder),
      autoApproveOnMatch:
        typeof saved['autoApproveOnMatch'] === 'boolean'
          ? saved['autoApproveOnMatch']
          : false,
      updatedAt: latest[0].occurredAt.toISOString(),
    };
  } catch (err) {
    console.error('Failed to load platform billing settings:', err);
    return envDefaults;
  }
}

function formatPaymentChannels(s: PlatformBillingSettingsData) {
  const anyConfigured = Boolean(s.instapayHandle || s.walletNumber || s.bankAccount || s.bankIban);
  return {
    anyConfigured,
    accountHolder: s.accountHolder,
    instapay: {
      configured: Boolean(s.instapayHandle),
      handle: s.instapayHandle,
    },
    vodafoneCash: {
      configured: Boolean(s.walletNumber),
      number: s.walletNumber,
    },
    bankTransfer: {
      configured: Boolean(s.bankAccount || s.bankIban),
      bankName: s.bankName,
      accountNumber: s.bankAccount,
      iban: s.bankIban,
    },
    autoVerifyEnabled: Boolean(process.env['GEMINI_API_KEY']),
    autoApproveOnMatch: s.autoApproveOnMatch,
  };
}

async function isReferenceAlreadyUsed(candidateRefs: string[], excludeOrderId: string): Promise<boolean> {
  if (candidateRefs.length === 0) return false;
  const targetSet = new Set(candidateRefs.map((r) => normalizeRef(r)).filter((r) => r.length >= 4));
  if (targetSet.size === 0) return false;

  const events = await db
    .select({
      entityId: auditEvents.entityId,
      after: auditEvents.after,
      orderState: saasOrders.state,
    })
    .from(auditEvents)
    .innerJoin(saasOrders, eq(saasOrders.id, auditEvents.entityId))
    .where(
      and(
        eq(auditEvents.entityType, 'saas_order'),
        inArray(auditEvents.action, ['saas.receipt_submitted', 'saas.receipt_verified']),
        ne(saasOrders.id, excludeOrderId),
        inArray(saasOrders.state, ['under_review', 'approved']),
      ),
    );

  for (const ev of events) {
    const after = ev.after as Record<string, unknown> | null;
    if (!after) continue;
    const typedRef = normalizeRef(typeof after['referenceNo'] === 'string' ? after['referenceNo'] : null);
    const extracted = after['extracted'] as Record<string, unknown> | undefined;
    const detectedRef = normalizeRef(
      extracted && typeof extracted['referenceNo'] === 'string' ? extracted['referenceNo'] : null,
    );
    if ((typedRef && targetSet.has(typedRef)) || (detectedRef && targetSet.has(detectedRef))) {
      return true;
    }
  }
  return false;
}

function detectReceiptMimeFromMagic(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  // PDF: %PDF-
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  return null;
}

router.get('/onboarding/payment-channels', requireAuth, async (_req, res) => {
  const settings = await loadPlatformBillingSettings();
  res.json({ paymentChannels: formatPaymentChannels(settings) });
});

router.get('/onboarding/status', requireAuth, async (req: AuthRequest, res) => {
  try {
    const profile = req.authCtx!.profile;
    const settings = await loadPlatformBillingSettings();
    const owned = await db
      .select({
        tenantId: tenants.id,
        tenantSlug: tenants.slug,
        tenantName: tenants.name,
        phoneE164: tenants.phoneE164,
        createdAt: tenants.createdAt,
      })
      .from(staff)
      .innerJoin(tenants, eq(tenants.id, staff.tenantId))
      .where(and(eq(staff.userId, profile.id), eq(staff.role, 'owner'), eq(staff.state, 'active')))
      .orderBy(desc(tenants.createdAt));

    if (owned.length === 0) {
      res.json({
        tenant: null,
        orders: [],
        entitlement: null,
        isActive: false,
        paymentChannels: formatPaymentChannels(settings),
      });
      return;
    }

    const t = owned[0];
    const rawOrders = await db
      .select({
        order: saasOrders,
        packageName: saasPackages.name,
        packageCode: saasPackages.code,
        packageDescription: saasPackages.description,
      })
      .from(saasOrders)
      .innerJoin(saasPackages, eq(saasPackages.id, saasOrders.packageId))
      .where(eq(saasOrders.tenantId, t.tenantId))
      .orderBy(desc(saasOrders.createdAt));

    const orderIds = rawOrders.map((r) => r.order.id);
    const receiptByOrder = new Map<
      string,
      { id: string; fileType: string; fileSize: bigint; submittedAt: Date }
    >();
    const transferByOrder = new Map<string, Record<string, unknown>>();
    const verificationByOrder = new Map<string, Record<string, unknown>>();

    if (orderIds.length > 0) {
      const receipts = await db
        .select({
          id: saasTransferReceipts.id,
          orderId: saasTransferReceipts.orderId,
          fileType: saasTransferReceipts.fileType,
          fileSize: saasTransferReceipts.fileSize,
          submittedAt: saasTransferReceipts.submittedAt,
        })
        .from(saasTransferReceipts)
        .where(and(eq(saasTransferReceipts.tenantId, t.tenantId), inArray(saasTransferReceipts.orderId, orderIds)))
        .orderBy(desc(saasTransferReceipts.submittedAt));

      for (const rec of receipts) {
        if (!receiptByOrder.has(rec.orderId)) {
          receiptByOrder.set(rec.orderId, {
            id: rec.id,
            fileType: rec.fileType,
            fileSize: rec.fileSize,
            submittedAt: rec.submittedAt,
          });
        }
      }

      const orderEvents = await db
        .select({
          entityId: auditEvents.entityId,
          action: auditEvents.action,
          after: auditEvents.after,
          occurredAt: auditEvents.occurredAt,
        })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.tenantId, t.tenantId),
            inArray(auditEvents.action, ['saas.receipt_submitted', 'saas.receipt_verified']),
            eq(auditEvents.entityType, 'saas_order'),
            inArray(auditEvents.entityId, orderIds),
          ),
        )
        .orderBy(desc(auditEvents.occurredAt));

      for (const ev of orderEvents) {
        if (!ev.entityId || !ev.after || typeof ev.after !== 'object') continue;
        if (ev.action === 'saas.receipt_submitted' && !transferByOrder.has(ev.entityId)) {
          transferByOrder.set(ev.entityId, ev.after as Record<string, unknown>);
        }
        if (ev.action === 'saas.receipt_verified' && !verificationByOrder.has(ev.entityId)) {
          verificationByOrder.set(ev.entityId, ev.after as Record<string, unknown>);
        }
      }
    }

    const orders = rawOrders.map((r) => ({
      ...r.order,
      packageName: r.packageName,
      packageCode: r.packageCode,
      packageDescription: r.packageDescription,
      receipt: receiptByOrder.get(r.order.id) ?? null,
      transferDetails: transferByOrder.get(r.order.id) ?? null,
      verification: verificationByOrder.get(r.order.id) ?? null,
    }));

    const ents = await db
      .select()
      .from(saasEntitlements)
      .where(eq(saasEntitlements.tenantId, t.tenantId))
      .orderBy(desc(saasEntitlements.endsAt))
      .limit(1);

    const activeEnt = ents[0] && ents[0].endsAt > new Date() ? ents[0] : null;

    res.json(
      serializeBigInt({
        tenant: t,
        orders,
        entitlement: ents[0] ?? null,
        isActive: Boolean(activeEnt),
        paymentChannels: formatPaymentChannels(settings),
      }),
    );
  } catch (err) {
    console.error('Onboarding status failed:', err);
    res.status(500).json({ error: 'تعذر تحميل حالة التفعيل.' });
  }
});

router.post('/onboarding/order', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = z
      .object({
        tenantId: z.string().uuid(),
        packageId: z.string().uuid(),
      })
      .parse(req.body);

    const profile = req.authCtx!.profile;
    const ownerCheck = await db
      .select()
      .from(staff)
      .where(
        and(
          eq(staff.tenantId, body.tenantId),
          eq(staff.userId, profile.id),
          eq(staff.role, 'owner'),
          eq(staff.state, 'active'),
        ),
      )
      .limit(1);

    if (ownerCheck.length === 0) {
      res.status(403).json({ error: 'غير مسموح لك بإنشاء طلب لهذا النادي.' });
      return;
    }

    const [tenantCheck] = await db
      .select({ archivedAt: tenants.archivedAt })
      .from(tenants)
      .where(eq(tenants.id, body.tenantId))
      .limit(1);
    if (!tenantCheck || tenantCheck.archivedAt) {
      res.status(403).json({ error: 'تم حظر حساب هذا الجيم من قِبل إدارة المنصة ولا يمكن إنشاء طلبات جديدة.' });
      return;
    }

    const pkgRows = await db
      .select()
      .from(saasPackages)
      .where(and(eq(saasPackages.id, body.packageId), eq(saasPackages.published, true)))
      .limit(1);

    if (pkgRows.length === 0) {
      res.status(404).json({ error: 'الباقة غير موجودة.' });
      return;
    }

    const pkg = pkgRows[0];

    const result = await db.transaction(async (tx) => {
      // Prevent duplicate orders while one is actively under review
      const underReview = await tx
        .select({ id: saasOrders.id })
        .from(saasOrders)
        .where(and(eq(saasOrders.tenantId, body.tenantId), eq(saasOrders.state, 'under_review')))
        .limit(1);

      if (underReview.length > 0) {
        return { conflict: true as const, orderId: underReview[0].id };
      }

      // Reuse an existing awaiting_transfer order for the exact same package
      const openSame = await tx
        .select()
        .from(saasOrders)
        .where(
          and(
            eq(saasOrders.tenantId, body.tenantId),
            eq(saasOrders.packageId, pkg.id),
            eq(saasOrders.state, 'awaiting_transfer'),
          ),
        )
        .orderBy(desc(saasOrders.createdAt))
        .limit(1);

      if (openSame.length > 0) {
        return { conflict: false as const, order: openSame[0] };
      }

      // Cancel stale awaiting_transfer orders so only one open checkout order exists
      await tx
        .update(saasOrders)
        .set({ state: 'cancelled' })
        .where(and(eq(saasOrders.tenantId, body.tenantId), eq(saasOrders.state, 'awaiting_transfer')));

      const [order] = await tx
        .insert(saasOrders)
        .values({
          tenantId: body.tenantId,
          packageId: pkg.id,
          ownerUserId: profile.id,
          state: 'awaiting_transfer',
          priceCentsSnapshot: pkg.priceCents,
          daysSnapshot: pkg.days,
          currency: pkg.currency,
        })
        .returning();

      await recordAudit(tx, {
        tenantId: body.tenantId,
        actorUserId: profile.id,
        action: 'saas.order_created',
        entityType: 'saas_order',
        entityId: order.id,
        after: { packageCode: pkg.code, packageName: pkg.name, priceCents: pkg.priceCents.toString(), days: pkg.days },
        requestId: makeRequestId(),
      });

      return { conflict: false as const, order };
    });

    if (result.conflict) {
      res.status(409).json({
        error: 'لديك طلب دفع قيد المراجعة حاليًا. انتظر نتيجة المراجعة قبل إنشاء طلب جديد.',
        orderId: result.orderId,
      });
      return;
    }

    res.status(201).json({ order: serializeBigInt(result.order) });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر إنشاء طلب الباقة.' });
  }
});

router.post(
  '/onboarding/receipt',
  requireAuth,
  receiptUpload.single('receipt'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = z
        .object({
          orderId: z.string().uuid('معرف الطلب غير صالح.'),
          paymentMethod: z.enum(SAAS_PAYMENT_METHOD_VALUES, {
            error: 'يرجى اختيار طريقة التحويل.',
          }),
          senderInfo: z
            .string()
            .trim()
            .min(3, 'يرجى إدخال رقم المحفظة أو حساب المحوِّل منه.')
            .max(120),
          referenceNo: z
            .string()
            .trim()
            .min(3, 'يرجى إدخال الرقم المرجعي للتحويل.')
            .max(100),
          note: z.string().trim().max(400).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات التحويل غير مكتملة.' });
        return;
      }

      const { orderId, paymentMethod, senderInfo, referenceNo, note } = parsed.data;
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'يرجى إرفاق صورة (سكرين شوت) أو ملف PDF لإيصال التحويل.' });
        return;
      }
      if (!ALLOWED_RECEIPT_MIMES.has(file.mimetype)) {
        res.status(400).json({ error: 'نوع الملف غير مدعوم. يُسمح بـ PNG, JPEG, WebP, PDF فقط.' });
        return;
      }

      const detectedMime = detectReceiptMimeFromMagic(file.buffer);
      if (!detectedMime || !ALLOWED_RECEIPT_MIMES.has(detectedMime)) {
        res.status(400).json({ error: 'محتوى الملف غير مطابق لصورة صالحة أو ملف PDF.' });
        return;
      }

      const profile = req.authCtx!.profile;
      const orderRows = await db
        .select()
        .from(saasOrders)
        .where(eq(saasOrders.id, orderId))
        .limit(1);

      if (orderRows.length === 0 || orderRows[0].ownerUserId !== profile.id) {
        res.status(403).json({ error: 'غير مسموح لك برفع إيصال لهذا الطلب.' });
        return;
      }

      const order = orderRows[0];
      if (!['awaiting_transfer', 'rejected'].includes(order.state)) {
        res.status(409).json({ error: 'لا يمكن رفع إيصال جديد لهذه الحالة.' });
        return;
      }

      const extMap: Record<string, string> = {
        'application/pdf': 'pdf',
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
      };
      const ext = extMap[detectedMime] ?? 'bin';
      const objectKey = `${order.tenantId}-${order.id}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
      const targetPath = path.resolve(PRIVATE_RECEIPTS_DIR, objectKey);
      if (!targetPath.startsWith(PRIVATE_RECEIPTS_DIR + path.sep)) {
        res.status(400).json({ error: 'مسار ملف غير آمن.' });
        return;
      }
      const cfgTenantId = await getOrCreatePlatformConfigTenantId();
      try {
        fs.mkdirSync(PRIVATE_RECEIPTS_DIR, { recursive: true });
        fs.writeFileSync(targetPath, file.buffer);
      } catch {
        // Continue — DB blob is the durable source of truth
      }

      try {
        await db.transaction(async (tx) => {
          const [insertedReceipt] = await tx
            .insert(saasTransferReceipts)
            .values({
              orderId: order.id,
              tenantId: order.tenantId,
              privateObjectKey: objectKey,
              fileType: detectedMime,
              fileSize: BigInt(file.size),
            })
            .returning({ id: saasTransferReceipts.id });
          await recordAudit(tx, {
            tenantId: cfgTenantId,
            actorUserId: null,
            action: 'saas.receipt_blob_stored',
            entityType: 'saas_receipt',
            entityId: insertedReceipt.id,
            after: {
              objectKey,
              fileType: detectedMime,
              fileSize: file.size,
              dataBase64: file.buffer.toString('base64'),
            },
            requestId: makeRequestId(),
          });
          await tx
            .update(saasOrders)
            .set({ state: 'under_review', reviewReason: null })
            .where(eq(saasOrders.id, order.id));
          await recordAudit(tx, {
            tenantId: order.tenantId,
            actorUserId: profile.id,
            action: 'saas.receipt_submitted',
            entityType: 'saas_order',
            entityId: order.id,
            after: {
              paymentMethod,
              senderInfo,
              referenceNo,
              note: note || null,
              fileType: detectedMime,
              fileSize: file.size,
            },
            requestId: makeRequestId(),
          });
        });
      } catch (dbErr) {
        if (fs.existsSync(targetPath)) {
          fs.unlinkSync(targetPath);
        }
        throw dbErr;
      }

      // Run automatic server-side receipt verification (Gemini Vision + deterministic checks)
      const settings = await loadPlatformBillingSettings();
      const verification = await verifyReceiptWithGemini({
        buffer: file.buffer,
        mimeType: detectedMime,
        expectedPriceCents: order.priceCentsSnapshot,
        typedPaymentMethod: paymentMethod,
        typedSenderInfo: senderInfo,
        typedReferenceNo: referenceNo,
        channels: settings,
        isDuplicateRefChecker: (refs) => isReferenceAlreadyUsed(refs, order.id),
      });

      let finalStatus: 'under_review' | 'approved' | 'rejected' = 'under_review';
      let responseMessage = 'تم استلام الإيصال وفحصه تلقائيًا، وهو الآن بانتظار الاعتماد النهائي.';

      await db.transaction(async (tx) => {
        await recordAudit(tx, {
          tenantId: order.tenantId,
          actorUserId: profile.id,
          action: 'saas.receipt_verified',
          entityType: 'saas_order',
          entityId: order.id,
          after: verification,
          requestId: makeRequestId(),
        });

        if (verification.verdict === 'mismatch' && verification.autoRejectReason) {
          finalStatus = 'rejected';
          responseMessage = verification.autoRejectReason;
          await tx
            .update(saasOrders)
            .set({
              state: 'rejected',
              reviewedAt: new Date(),
              reviewReason: verification.autoRejectReason,
            })
            .where(eq(saasOrders.id, order.id));
          await recordAudit(tx, {
            tenantId: order.tenantId,
            actorUserId: profile.id,
            action: 'saas.order_auto_rejected',
            entityType: 'saas_order',
            entityId: order.id,
            after: { reason: verification.autoRejectReason, verdict: verification.verdict },
            requestId: makeRequestId(),
          });
        } else if (settings.autoApproveOnMatch && verification.verdict === 'matched') {
          const existingEnt = await tx
            .select({ id: saasEntitlements.id })
            .from(saasEntitlements)
            .where(eq(saasEntitlements.orderId, order.id))
            .limit(1);
          if (existingEnt.length === 0) {
            const activeEnt = await tx
              .select()
              .from(saasEntitlements)
              .where(eq(saasEntitlements.tenantId, order.tenantId))
              .orderBy(desc(saasEntitlements.endsAt))
              .limit(1);
            const now = new Date();
            const baseStart =
              activeEnt.length > 0 && activeEnt[0].endsAt > now ? activeEnt[0].endsAt : now;
            const endsAt = new Date(baseStart.getTime() + order.daysSnapshot * 86_400_000);
            await tx.insert(saasEntitlements).values({
              tenantId: order.tenantId,
              orderId: order.id,
              startsAt: baseStart,
              endsAt,
            });
            await tx
              .update(saasOrders)
              .set({ state: 'approved', reviewedAt: now, reviewReason: null })
              .where(eq(saasOrders.id, order.id));
            await recordAudit(tx, {
              tenantId: order.tenantId,
              actorUserId: profile.id,
              action: 'saas.order_auto_approved',
              entityType: 'saas_order',
              entityId: order.id,
              after: { startsAt: baseStart.toISOString(), endsAt: endsAt.toISOString(), confidence: verification.confidence },
              requestId: makeRequestId(),
            });
            finalStatus = 'approved';
            responseMessage = 'تم فحص إيصال الدفع تلقائيًا وتطابقت البيانات — تم تفعيل حساب الجيم فورًا!';
          }
        }
      });

      res.json({
        status: finalStatus,
        message: responseMessage,
        verification,
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message ?? 'تعذر رفع إيصال التحويل.' });
    }
  },
);

// Owner-only (or platform reviewer) secure preview of uploaded receipt screenshot
router.get('/onboarding/receipts/:id', requireAuth, async (req: AuthRequest, res) => {
  const receiptId = z.string().uuid().safeParse(req.params['id']);
  if (!receiptId.success) {
    res.status(400).json({ error: 'معرف الإيصال غير صالح.' });
    return;
  }

  const rows = await db
    .select({
      receipt: saasTransferReceipts,
      ownerUserId: saasOrders.ownerUserId,
    })
    .from(saasTransferReceipts)
    .innerJoin(saasOrders, eq(saasOrders.id, saasTransferReceipts.orderId))
    .where(eq(saasTransferReceipts.id, receiptId.data))
    .limit(1);

  if (rows.length === 0) {
    res.status(404).json({ error: 'الإيصال غير موجود.' });
    return;
  }

  const profile = req.authCtx!.profile;
  if (rows[0].ownerUserId !== profile.id && !profile.isPlatformReviewer) {
    res.status(403).json({ error: 'غير مسموح لك بعرض هذا الإيصال.' });
    return;
  }

  const buffer = await loadReceiptBuffer(rows[0].receipt);
  if (!buffer) {
    res.status(404).json({ error: 'ملف الإيصال غير متوفر حاليًا على الخادم. يرجى إعادة رفع الإيصال.' });
    return;
  }

  res.setHeader('Content-Type', rows[0].receipt.fileType);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
});

// Platform Admin Surface (protected by dedicated username/password session, strictly separate from gym accounts)
interface PlatformAdminRequest extends express.Request {
  platformAdmin?: PlatformAdminSession;
}

interface StoredAdminCredentials {
  source: 'env' | 'db' | 'none';
  username: string;
  passwordHash: string | null;
  envPassword: string | null;
  version: number;
}

async function loadPlatformAdminCredentials(): Promise<StoredAdminCredentials> {
  const envUser = (process.env['PLATFORM_ADMIN_USERNAME'] ?? '').trim();
  const envPass = process.env['PLATFORM_ADMIN_PASSWORD'] ?? '';
  if (envUser && envPass) {
    return {
      source: 'env',
      username: envUser,
      passwordHash: null,
      envPassword: envPass,
      version: 1,
    };
  }

  try {
    const cfgTenant = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, PLATFORM_CONFIG_TENANT_SLUG))
      .limit(1);
    if (cfgTenant.length === 0) {
      return { source: 'none', username: '', passwordHash: null, envPassword: null, version: 0 };
    }

    const latest = await db
      .select({ after: auditEvents.after })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.tenantId, cfgTenant[0].id),
          eq(auditEvents.action, 'platform.admin_credentials_updated'),
        ),
      )
      .orderBy(desc(auditEvents.occurredAt))
      .limit(1);

    const saved = latest[0]?.after as Record<string, unknown> | undefined;
    if (
      saved &&
      typeof saved['username'] === 'string' &&
      typeof saved['passwordHash'] === 'string' &&
      saved['username'].trim() &&
      saved['passwordHash'].includes(':')
    ) {
      return {
        source: 'db',
        username: saved['username'].trim(),
        passwordHash: saved['passwordHash'],
        envPassword: null,
        version: typeof saved['version'] === 'number' ? saved['version'] : 1,
      };
    }
  } catch (err) {
    console.warn('Failed to load platform admin credentials:', err instanceof Error ? err.message : String(err));
  }

  return { source: 'none', username: '', passwordHash: null, envPassword: null, version: 0 };
}

async function requirePlatformAdmin(
  req: PlatformAdminRequest,
  res: express.Response,
  next: express.NextFunction,
): Promise<void> {
  const token = extractPlatformToken(req);
  if (!token) {
    res.status(401).json({ error: 'يجب تسجيل الدخول بحساب إدارة المنصة.' });
    return;
  }
  const session = verifyPlatformToken(token);
  if (!session) {
    res.status(401).json({ error: 'انتهت صلاحية جلسة الإدارة. يرجى تسجيل الدخول مرة أخرى.' });
    return;
  }
  const creds = await loadPlatformAdminCredentials();
  if (creds.source === 'none' || session.version !== creds.version || !constantTimeStringEqual(session.username, creds.username)) {
    res.status(401).json({ error: 'جلسة الإدارة غير صالحة. يرجى تسجيل الدخول مرة أخرى.' });
    return;
  }
  req.platformAdmin = session;
  next();
}

router.post('/platform/login', async (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkLoginRateLimit(clientIp)) {
    res.status(429).json({ error: 'تم تجاوز عدد المحاولات المسموح به. انتظر قليلًا ثم حاول مرة أخرى.' });
    return;
  }

  const parsed = z
    .object({
      username: z.string().trim().min(1).max(80),
      password: z.string().min(1).max(200),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور.' });
    return;
  }

  const { username, password } = parsed.data;
  const creds = await loadPlatformAdminCredentials();
  if (creds.source === 'none') {
    recordFailedLogin(clientIp);
    res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
    return;
  }

  const userOk = constantTimeStringEqual(username, creds.username);
  const passOk =
    creds.source === 'env' && creds.envPassword !== null
      ? constantTimeStringEqual(password, creds.envPassword)
      : creds.passwordHash !== null
        ? verifyPassword(password, creds.passwordHash)
        : false;

  if (!userOk || !passOk) {
    recordFailedLogin(clientIp);
    res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
    return;
  }

  clearFailedLogins(clientIp);
  const token = signPlatformToken(creds.username, creds.version);
  res.json({
    ok: true,
    token,
    username: creds.username,
    credentialSource: creds.source,
  });
});

router.get('/platform/access', requirePlatformAdmin, async (req: PlatformAdminRequest, res) => {
  const creds = await loadPlatformAdminCredentials();
  res.json({
    isAdmin: true,
    username: req.platformAdmin!.username,
    credentialSource: creds.source,
  });
});

router.post('/platform/admin/credentials', requirePlatformAdmin, async (req: PlatformAdminRequest, res) => {
  const parsed = z
    .object({
      currentPassword: z.string().min(1).max(200),
      newUsername: z.string().trim().min(3, 'اسم المستخدم 3 أحرف على الأقل.').max(60),
      newPassword: z.string().min(6, 'كلمة المرور الجديدة 6 أحرف على الأقل.').max(200),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات غير صالحة.' });
    return;
  }

  const creds = await loadPlatformAdminCredentials();
  if (creds.source === 'env') {
    res.status(409).json({ error: 'بيانات دخول الإدارة مضبوطة عبر إعدادات الخادم ولا يمكن تغييرها من الواجهة.' });
    return;
  }
  if (!creds.passwordHash || !verifyPassword(parsed.data.currentPassword, creds.passwordHash)) {
    res.status(403).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
    return;
  }

  const cfgTenantId = await getOrCreatePlatformConfigTenantId();
  const nextVersion = creds.version + 1;
  const passwordHash = hashPassword(parsed.data.newPassword);

  await db.transaction(async (tx) => {
    await recordAudit(tx, {
      tenantId: cfgTenantId,
      actorUserId: null,
      action: 'platform.admin_credentials_updated',
      entityType: 'platform_settings',
      entityId: cfgTenantId,
      after: {
        username: parsed.data.newUsername,
        passwordHash,
        version: nextVersion,
      },
      requestId: makeRequestId(),
    });
  });

  const token = signPlatformToken(parsed.data.newUsername, nextVersion);
  res.json({ ok: true, token, username: parsed.data.newUsername });
});

router.get('/platform/settings', requirePlatformAdmin, async (_req: PlatformAdminRequest, res) => {
  const settings = await loadPlatformBillingSettings();
  const creds = await loadPlatformAdminCredentials();
  res.json({
    settings,
    aiVerificationReady: Boolean(process.env['GEMINI_API_KEY']),
    credentialSource: creds.source,
    adminUsername: creds.username,
  });
});

router.put('/platform/settings', requirePlatformAdmin, async (req: PlatformAdminRequest, res) => {
  try {
    const body = z
      .object({
        instapayHandle: z.string().trim().max(120).optional().nullable(),
        walletNumber: z.string().trim().max(40).optional().nullable(),
        bankName: z.string().trim().max(120).optional().nullable(),
        bankAccount: z.string().trim().max(80).optional().nullable(),
        bankIban: z.string().trim().max(80).optional().nullable(),
        accountHolder: z.string().trim().max(120).optional().nullable(),
        autoApproveOnMatch: z.boolean().default(false),
      })
      .parse(req.body);

    const cfgTenantId = await getOrCreatePlatformConfigTenantId();
    const after = {
      instapayHandle: body.instapayHandle || '',
      walletNumber: body.walletNumber || '',
      bankName: body.bankName || '',
      bankAccount: body.bankAccount || '',
      bankIban: body.bankIban || '',
      accountHolder: body.accountHolder || '',
      autoApproveOnMatch: body.autoApproveOnMatch,
    };

    await db.transaction(async (tx) => {
      await recordAudit(tx, {
        tenantId: cfgTenantId,
        actorUserId: null,
        action: 'platform.billing_settings_updated',
        entityType: 'platform_settings',
        entityId: cfgTenantId,
        after: { ...after, updatedByAdmin: req.platformAdmin!.username },
        requestId: makeRequestId(),
      });
    });

    const settings = await loadPlatformBillingSettings();
    res.json({ settings });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر حفظ إعدادات التحويل.' });
  }
});

router.post('/platform/orders/:id/reverify', requirePlatformAdmin, async (req: PlatformAdminRequest, res) => {
  const orderId = z.string().uuid().safeParse(req.params['id']);
  if (!orderId.success) {
    res.status(400).json({ error: 'معرف الطلب غير صالح.' });
    return;
  }
  const orderRows = await db.select().from(saasOrders).where(eq(saasOrders.id, orderId.data)).limit(1);
  if (orderRows.length === 0) {
    res.status(404).json({ error: 'الطلب غير موجود.' });
    return;
  }
  const order = orderRows[0];
  const receipts = await db
    .select()
    .from(saasTransferReceipts)
    .where(eq(saasTransferReceipts.orderId, order.id))
    .orderBy(desc(saasTransferReceipts.submittedAt))
    .limit(1);
  if (receipts.length === 0) {
    res.status(400).json({ error: 'لا يوجد إيصال مرفوع لهذا الطلب.' });
    return;
  }
  const rec = receipts[0];
  const receiptBuffer = await loadReceiptBuffer(rec);
  if (!receiptBuffer) {
    res.status(404).json({ error: 'ملف الإيصال غير متوفر حاليًا على الخادم. اطلب من المالك إعادة رفع الإيصال.' });
    return;
  }
  const subEvents = await db
    .select({ after: auditEvents.after })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.tenantId, order.tenantId),
        eq(auditEvents.action, 'saas.receipt_submitted'),
        eq(auditEvents.entityId, order.id),
      ),
    )
    .orderBy(desc(auditEvents.occurredAt))
    .limit(1);
  const td = (subEvents[0]?.after as Record<string, unknown> | undefined) ?? {};
  const settings = await loadPlatformBillingSettings();
  const verification = await verifyReceiptWithGemini({
    buffer: receiptBuffer,
    mimeType: rec.fileType,
    expectedPriceCents: order.priceCentsSnapshot,
    typedPaymentMethod: typeof td['paymentMethod'] === 'string' ? td['paymentMethod'] : 'other',
    typedSenderInfo: typeof td['senderInfo'] === 'string' ? td['senderInfo'] : '',
    typedReferenceNo: typeof td['referenceNo'] === 'string' ? td['referenceNo'] : '',
    channels: settings,
    isDuplicateRefChecker: (refs) => isReferenceAlreadyUsed(refs, order.id),
  });

  await db.transaction(async (tx) => {
    await recordAudit(tx, {
      tenantId: order.tenantId,
      actorUserId: null,
      action: 'saas.receipt_verified',
      entityType: 'saas_order',
      entityId: order.id,
      after: { ...verification, triggeredByAdmin: req.platformAdmin!.username },
      requestId: makeRequestId(),
    });
  });

  res.json({ verification });
});

router.get('/platform/orders', requirePlatformAdmin, async (_req: PlatformAdminRequest, res) => {

  const rawOrders = await db
    .select({
      order: saasOrders,
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
      ownerName: profiles.displayName,
      ownerEmail: profiles.email,
      packageName: saasPackages.name,
    })
    .from(saasOrders)
    .innerJoin(tenants, eq(tenants.id, saasOrders.tenantId))
    .innerJoin(profiles, eq(profiles.id, saasOrders.ownerUserId))
    .innerJoin(saasPackages, eq(saasPackages.id, saasOrders.packageId))
    .orderBy(desc(saasOrders.createdAt));

  const orderIds = rawOrders.map((r) => r.order.id);
  const receiptByOrder = new Map<
    string,
    { id: string; fileType: string; fileSize: bigint; submittedAt: Date }
  >();
  const transferByOrder = new Map<string, Record<string, unknown>>();
  const verificationByOrder = new Map<string, Record<string, unknown>>();

  if (orderIds.length > 0) {
    const receipts = await db
      .select({
        id: saasTransferReceipts.id,
        orderId: saasTransferReceipts.orderId,
        fileType: saasTransferReceipts.fileType,
        fileSize: saasTransferReceipts.fileSize,
        submittedAt: saasTransferReceipts.submittedAt,
      })
      .from(saasTransferReceipts)
      .where(inArray(saasTransferReceipts.orderId, orderIds))
      .orderBy(desc(saasTransferReceipts.submittedAt));

    for (const rec of receipts) {
      if (!receiptByOrder.has(rec.orderId)) {
        receiptByOrder.set(rec.orderId, {
          id: rec.id,
          fileType: rec.fileType,
          fileSize: rec.fileSize,
          submittedAt: rec.submittedAt,
        });
      }
    }

    const events = await db
      .select({
        entityId: auditEvents.entityId,
        action: auditEvents.action,
        after: auditEvents.after,
        occurredAt: auditEvents.occurredAt,
      })
      .from(auditEvents)
      .where(
        and(
          inArray(auditEvents.action, ['saas.receipt_submitted', 'saas.receipt_verified']),
          eq(auditEvents.entityType, 'saas_order'),
          inArray(auditEvents.entityId, orderIds),
        ),
      )
      .orderBy(desc(auditEvents.occurredAt));

    for (const ev of events) {
      if (!ev.entityId || !ev.after || typeof ev.after !== 'object') continue;
      if (ev.action === 'saas.receipt_submitted' && !transferByOrder.has(ev.entityId)) {
        transferByOrder.set(ev.entityId, ev.after as Record<string, unknown>);
      }
      if (ev.action === 'saas.receipt_verified' && !verificationByOrder.has(ev.entityId)) {
        verificationByOrder.set(ev.entityId, ev.after as Record<string, unknown>);
      }
    }
  }

  const orders = rawOrders.map((r) => {
    const rec = receiptByOrder.get(r.order.id) ?? null;
    return {
      ...r,
      receiptId: rec?.id ?? null,
      receiptFileType: rec?.fileType ?? null,
      receiptFileSize: rec?.fileSize ?? null,
      receiptSubmittedAt: rec?.submittedAt ?? null,
      transferDetails: transferByOrder.get(r.order.id) ?? null,
      verification: verificationByOrder.get(r.order.id) ?? null,
    };
  });

  res.json({ orders: serializeBigInt(orders) });
});

router.get('/platform/tenants', requirePlatformAdmin, async (_req: PlatformAdminRequest, res) => {

  const allTenants = await db
    .select({
      id: tenants.id,
      slug: tenants.slug,
      name: tenants.name,
      phoneE164: tenants.phoneE164,
      createdAt: tenants.createdAt,
      archivedAt: tenants.archivedAt,
    })
    .from(tenants)
    .where(ne(tenants.slug, PLATFORM_CONFIG_TENANT_SLUG))
    .orderBy(desc(tenants.createdAt));

  const tenantIds = allTenants.map((t) => t.id);
  const ownerMap = new Map<string, { name: string; email: string }>();
  const entMap = new Map<string, { startsAt: Date; endsAt: Date }>();
  const orderStatsMap = new Map<string, { count: number; latestState: string }>();

  if (tenantIds.length > 0) {
    const ownerRows = await db
      .select({
        tenantId: staff.tenantId,
        displayName: profiles.displayName,
        email: profiles.email,
      })
      .from(staff)
      .innerJoin(profiles, eq(profiles.id, staff.userId))
      .where(and(inArray(staff.tenantId, tenantIds), eq(staff.role, 'owner')));
    for (const o of ownerRows) {
      if (!ownerMap.has(o.tenantId)) {
        ownerMap.set(o.tenantId, { name: o.displayName, email: o.email });
      }
    }

    const ents = await db
      .select({
        tenantId: saasEntitlements.tenantId,
        startsAt: saasEntitlements.startsAt,
        endsAt: saasEntitlements.endsAt,
      })
      .from(saasEntitlements)
      .where(inArray(saasEntitlements.tenantId, tenantIds))
      .orderBy(desc(saasEntitlements.endsAt));
    for (const e of ents) {
      if (!entMap.has(e.tenantId)) {
        entMap.set(e.tenantId, { startsAt: e.startsAt, endsAt: e.endsAt });
      }
    }

    const orders = await db
      .select({
        tenantId: saasOrders.tenantId,
        state: saasOrders.state,
        createdAt: saasOrders.createdAt,
      })
      .from(saasOrders)
      .where(inArray(saasOrders.tenantId, tenantIds))
      .orderBy(desc(saasOrders.createdAt));
    for (const ord of orders) {
      const prev = orderStatsMap.get(ord.tenantId);
      if (!prev) {
        orderStatsMap.set(ord.tenantId, { count: 1, latestState: ord.state });
      } else {
        prev.count += 1;
      }
    }
  }

  const suspendReasonMap = new Map<string, string>();
  if (tenantIds.length > 0) {
    const cfgTenant = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, PLATFORM_CONFIG_TENANT_SLUG))
      .limit(1);
    if (cfgTenant.length > 0) {
      const modEvents = await db
        .select({
          entityId: auditEvents.entityId,
          action: auditEvents.action,
          after: auditEvents.after,
        })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.tenantId, cfgTenant[0].id),
            eq(auditEvents.entityType, 'tenant'),
            inArray(auditEvents.action, ['platform.tenant_suspended', 'platform.tenant_restored']),
            inArray(auditEvents.entityId, tenantIds),
          ),
        )
        .orderBy(desc(auditEvents.occurredAt));
      const seen = new Set<string>();
      for (const ev of modEvents) {
        if (!ev.entityId || seen.has(ev.entityId)) continue;
        seen.add(ev.entityId);
        if (ev.action === 'platform.tenant_suspended') {
          const after = ev.after as Record<string, unknown> | null;
          if (after && typeof after['reason'] === 'string' && after['reason'].trim()) {
            suspendReasonMap.set(ev.entityId, after['reason'].trim());
          }
        }
      }
    }
  }

  const now = new Date();
  const list = allTenants.map((t) => {
    const ent = entMap.get(t.id) ?? null;
    const owner = ownerMap.get(t.id) ?? null;
    const stats = orderStatsMap.get(t.id) ?? { count: 0, latestState: 'none' };
    const suspended = Boolean(t.archivedAt);
    return {
      id: t.id,
      slug: t.slug,
      name: t.name,
      phoneE164: t.phoneE164,
      createdAt: t.createdAt,
      archivedAt: t.archivedAt,
      suspended,
      suspensionReason: suspended ? (suspendReasonMap.get(t.id) ?? null) : null,
      ownerName: owner?.name ?? '—',
      ownerEmail: owner?.email ?? '—',
      isActive: Boolean(ent && ent.endsAt > now) && !suspended,
      entitlementEndsAt: ent?.endsAt ?? null,
      ordersCount: stats.count,
      latestOrderState: stats.latestState,
    };
  });

  res.json({ tenants: list });
});

router.post('/platform/tenants/:id/suspend', requirePlatformAdmin, async (req: PlatformAdminRequest, res) => {
  const parsedId = z.string().uuid().safeParse(req.params['id']);
  if (!parsedId.success) {
    res.status(400).json({ error: 'معرف الجيم غير صالح.' });
    return;
  }
  const parsedBody = z
    .object({
      reason: z.string().trim().max(400).optional(),
    })
    .safeParse(req.body ?? {});
  const reason = parsedBody.success ? (parsedBody.data.reason ?? '') : '';

  const [target] = await db
    .select({ id: tenants.id, slug: tenants.slug, name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, parsedId.data))
    .limit(1);

  if (!target || target.slug === PLATFORM_CONFIG_TENANT_SLUG) {
    res.status(404).json({ error: 'الجيم غير موجود.' });
    return;
  }

  const cfgTenantId = await getOrCreatePlatformConfigTenantId();
  await db.transaction(async (tx) => {
    await tx
      .update(tenants)
      .set({ archivedAt: new Date() })
      .where(eq(tenants.id, target.id));
    await recordAudit(tx, {
      tenantId: cfgTenantId,
      actorUserId: null,
      action: 'platform.tenant_suspended',
      entityType: 'tenant',
      entityId: target.id,
      after: {
        slug: target.slug,
        name: target.name,
        reason: reason || null,
        byAdmin: req.platformAdmin!.username,
      },
      requestId: makeRequestId(),
    });
  });

  res.json({ ok: true, id: target.id, suspended: true });
});

router.post('/platform/tenants/:id/restore', requirePlatformAdmin, async (req: PlatformAdminRequest, res) => {
  const parsedId = z.string().uuid().safeParse(req.params['id']);
  if (!parsedId.success) {
    res.status(400).json({ error: 'معرف الجيم غير صالح.' });
    return;
  }

  const [target] = await db
    .select({ id: tenants.id, slug: tenants.slug, name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, parsedId.data))
    .limit(1);

  if (!target || target.slug === PLATFORM_CONFIG_TENANT_SLUG) {
    res.status(404).json({ error: 'الجيم غير موجود.' });
    return;
  }

  const cfgTenantId = await getOrCreatePlatformConfigTenantId();
  await db.transaction(async (tx) => {
    await tx
      .update(tenants)
      .set({ archivedAt: null })
      .where(eq(tenants.id, target.id));
    await recordAudit(tx, {
      tenantId: cfgTenantId,
      actorUserId: null,
      action: 'platform.tenant_restored',
      entityType: 'tenant',
      entityId: target.id,
      after: {
        slug: target.slug,
        name: target.name,
        byAdmin: req.platformAdmin!.username,
      },
      requestId: makeRequestId(),
    });
  });

  res.json({ ok: true, id: target.id, suspended: false });
});

router.delete('/platform/tenants/:id', requirePlatformAdmin, async (req: PlatformAdminRequest, res) => {
  const parsedId = z.string().uuid().safeParse(req.params['id']);
  if (!parsedId.success) {
    res.status(400).json({ error: 'معرف الجيم غير صالح.' });
    return;
  }

  const [target] = await db
    .select({ id: tenants.id, slug: tenants.slug, name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, parsedId.data))
    .limit(1);

  if (!target || target.slug === PLATFORM_CONFIG_TENANT_SLUG) {
    res.status(404).json({ error: 'الجيم غير موجود.' });
    return;
  }

  const cfgTenantId = await getOrCreatePlatformConfigTenantId();
  let deletedReceiptKeys: string[] = [];

  try {
    deletedReceiptKeys = await db.transaction(async (tx) => {
      const tid = target.id;
      const receipts = await tx
        .select({ id: saasTransferReceipts.id, key: saasTransferReceipts.privateObjectKey })
        .from(saasTransferReceipts)
        .where(eq(saasTransferReceipts.tenantId, tid));
      const receiptIds = receipts.map((r) => r.id);

      await tx.delete(notificationReceipts).where(eq(notificationReceipts.tenantId, tid));
      await tx.delete(notifications).where(eq(notifications.tenantId, tid));
      await tx.delete(notificationPreferences).where(eq(notificationPreferences.tenantId, tid));
      await tx.delete(attendance).where(eq(attendance.tenantId, tid));
      await tx.delete(paymentRefunds).where(eq(paymentRefunds.tenantId, tid));
      await tx.delete(payments).where(eq(payments.tenantId, tid));
      await tx.delete(subscriptionFreezes).where(eq(subscriptionFreezes.tenantId, tid));
      await tx.delete(discountRedemptions).where(eq(discountRedemptions.tenantId, tid));
      await tx.delete(subscriptions).where(eq(subscriptions.tenantId, tid));
      await tx.delete(gymPlanPriceHistory).where(eq(gymPlanPriceHistory.tenantId, tid));
      await tx.delete(gymPlans).where(eq(gymPlans.tenantId, tid));
      await tx.delete(discounts).where(eq(discounts.tenantId, tid));
      await tx.delete(memberEmbeddings).where(eq(memberEmbeddings.tenantId, tid));
      await tx.delete(members).where(eq(members.tenantId, tid));
      await tx.delete(staffInviteBranches).where(eq(staffInviteBranches.tenantId, tid));
      await tx.delete(staffInvites).where(eq(staffInvites.tenantId, tid));
      await tx.delete(staffBranchGrants).where(eq(staffBranchGrants.tenantId, tid));
      await tx.delete(staff).where(eq(staff.tenantId, tid));
      await tx.delete(branches).where(eq(branches.tenantId, tid));
      await tx.delete(saasTransferReceipts).where(eq(saasTransferReceipts.tenantId, tid));
      await tx.delete(saasEntitlements).where(eq(saasEntitlements.tenantId, tid));
      await tx.delete(saasOrders).where(eq(saasOrders.tenantId, tid));
      await tx.delete(auditEvents).where(eq(auditEvents.tenantId, tid));
      await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.tenantId, tid));
      await tx.delete(outbox).where(eq(outbox.tenantId, tid));
      await tx.delete(tenants).where(eq(tenants.id, tid));

      if (receiptIds.length > 0) {
        await tx
          .delete(auditEvents)
          .where(
            and(
              eq(auditEvents.tenantId, cfgTenantId),
              eq(auditEvents.action, 'saas.receipt_blob_stored'),
              eq(auditEvents.entityType, 'saas_receipt'),
              inArray(auditEvents.entityId, receiptIds),
            ),
          );
      }

      await recordAudit(tx, {
        tenantId: cfgTenantId,
        actorUserId: null,
        action: 'platform.tenant_deleted',
        entityType: 'tenant',
        entityId: tid,
        after: {
          slug: target.slug,
          name: target.name,
          deletedReceipts: receiptIds.length,
          byAdmin: req.platformAdmin!.username,
        },
        requestId: makeRequestId(),
      });

      return receipts.map((r) => r.key);
    });
  } catch (err) {
    console.error('Failed to delete tenant:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: 'تعذر حذف الجيم وبياناته. يرجى المحاولة مرة أخرى.' });
    return;
  }

  for (const key of deletedReceiptKeys) {
    try {
      const fp = path.resolve(PRIVATE_RECEIPTS_DIR, key);
      if (fp.startsWith(PRIVATE_RECEIPTS_DIR + path.sep) && fs.existsSync(fp)) {
        fs.unlinkSync(fp);
      }
    } catch {
      // Non-fatal local cache cleanup
    }
  }

  res.json({ ok: true, id: target.id, deleted: true });
});

router.post('/platform/orders/:id/review', requirePlatformAdmin, async (req: PlatformAdminRequest, res) => {
  try {
    const orderId = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        decision: z.enum(['approve', 'reject']),
        reason: z.string().trim().max(500).optional(),
      })
      .parse(req.body);

    const adminUser = req.platformAdmin!.username;
    const result = await db.transaction(async (tx) => {
      const rows = await tx.select().from(saasOrders).where(eq(saasOrders.id, orderId)).for('update');
      if (rows.length === 0) throw new Error('الطلب غير موجود.');
      const order = rows[0];
      if (order.state !== 'under_review') {
        throw new Error('تمت مراجعة هذا الطلب مسبقًا أو أنه ليس قيد المراجعة.');
      }

      if (body.decision === 'reject') {
        const rejectReason = body.reason?.trim() || 'مطلوب إعادة إرسال إيصال تحويل أوضح.';
        const [updated] = await tx
          .update(saasOrders)
          .set({
            state: 'rejected',
            reviewedAt: new Date(),
            reviewedBy: null,
            reviewReason: rejectReason,
          })
          .where(eq(saasOrders.id, orderId))
          .returning();

        await recordAudit(tx, {
          tenantId: order.tenantId,
          actorUserId: null,
          action: 'saas.order_rejected',
          entityType: 'saas_order',
          entityId: order.id,
          after: { reason: rejectReason, reviewedByAdmin: adminUser },
          requestId: makeRequestId(),
        });
        return updated;
      }

      const existingEnt = await tx
        .select()
        .from(saasEntitlements)
        .where(eq(saasEntitlements.orderId, order.id))
        .limit(1);
      if (existingEnt.length > 0) {
        throw new Error('تم تفعيل هذا الطلب مسبقًا.');
      }

      const activeEnt = await tx
        .select()
        .from(saasEntitlements)
        .where(eq(saasEntitlements.tenantId, order.tenantId))
        .orderBy(desc(saasEntitlements.endsAt))
        .limit(1);

      const now = new Date();
      const baseStart =
        activeEnt.length > 0 && activeEnt[0].endsAt > now ? activeEnt[0].endsAt : now;
      const endsAt = new Date(baseStart.getTime() + order.daysSnapshot * 86_400_000);

      await tx.insert(saasEntitlements).values({
        tenantId: order.tenantId,
        orderId: order.id,
        startsAt: baseStart,
        endsAt,
      });

      const [updated] = await tx
        .update(saasOrders)
        .set({
          state: 'approved',
          reviewedAt: now,
          reviewedBy: null,
          reviewReason: body.reason?.trim() || null,
        })
        .where(eq(saasOrders.id, orderId))
        .returning();

      await recordAudit(tx, {
        tenantId: order.tenantId,
        actorUserId: null,
        action: 'saas.order_approved',
        entityType: 'saas_order',
        entityId: order.id,
        after: { startsAt: baseStart.toISOString(), endsAt: endsAt.toISOString(), reviewedByAdmin: adminUser },
        requestId: makeRequestId(),
      });

      return updated;
    });

    res.json({ order: serializeBigInt(result) });
  } catch (err: any) {
    res.status(409).json({ error: err?.message ?? 'تعذر مراجعة الطلب.' });
  }
});

router.get('/platform/receipts/:id', requirePlatformAdmin, async (req: PlatformAdminRequest, res) => {
  const receiptId = z.string().uuid().safeParse(req.params['id']);
  if (!receiptId.success) {
    res.status(400).json({ error: 'معرف الإيصال غير صالح.' });
    return;
  }
  const rows = await db
    .select()
    .from(saasTransferReceipts)
    .where(eq(saasTransferReceipts.id, receiptId.data))
    .limit(1);
  if (rows.length === 0) {
    res.status(404).json({ error: 'الإيصال غير موجود.' });
    return;
  }
  const buffer = await loadReceiptBuffer(rows[0]);
  if (!buffer) {
    res.status(404).json({ error: 'ملف الإيصال غير متوفر حاليًا (رُفع قبل تفعيل الحفظ الدائم). يمكنك رفض الطلب ليقوم المالك بإعادة رفع الإيصال.' });
    return;
  }
  res.setHeader('Content-Type', rows[0].fileType);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
});

// -----------------------------------------------------------------------------
// Workspace Context & Dashboard
// -----------------------------------------------------------------------------
router.get('/app/:tenant/context', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  const allBranches = await db
    .select()
    .from(branches)
    .where(and(eq(branches.tenantId, ctx.tenant.id), isNull(branches.archivedAt)))
    .orderBy(asc(branches.createdAt));

  const allowedBranches =
    ctx.staffMember.role === 'owner'
      ? allBranches
      : allBranches.filter((b) => ctx.grantedBranchIds.includes(b.id));

  res.json({
    tenant: ctx.tenant,
    role: ctx.staffMember.role,
    staffId: ctx.staffMember.id,
    permissions: ctx.permissions,
    branches: allowedBranches,
    todayCairo: getCairoToday(),
  });
});

router.get('/app/:tenant/dashboard', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    const today = getCairoToday();
    const asOf = z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .safeParse(req.query['date']).success
      ? String(req.query['date'])
      : today;
    const requestedBranchId = req.query['branchId'] ? String(req.query['branchId']) : null;

    if (requestedBranchId && !canAccessBranch(ctx, requestedBranchId)) {
      res.status(403).json({ error: 'غير مسموح لك بالوصول إلى هذا الفرع.' });
      return;
    }

    const branchRows = await db
      .select()
      .from(branches)
      .where(eq(branches.tenantId, ctx.tenant.id));
    const allowedBranchIds =
      ctx.staffMember.role === 'owner'
        ? requestedBranchId
          ? [requestedBranchId]
          : branchRows.map((b) => b.id)
        : requestedBranchId
          ? [requestedBranchId]
          : ctx.grantedBranchIds;

    if (allowedBranchIds.length === 0) {
      res.json({
        snapshotDate: asOf,
        kpis: { activeMembers: 0, monthRevenueCents: '0', todayAttendance: 0, totalOutstandingCents: '0' },
        legend: { active: 0, expiring: 0, frozen: 0, expired: 0, scheduled: 0, none: 0 },
        revenueSeries: [],
        subscriptionsSeries: [],
        expiringSoon: [],
        recentlyExpired: [],
        recentActivity: [],
        canSeeFinancials: hasPermission(ctx, 'viewFinancials'),
      });
      return;
    }

    const allMembers = await db
      .select()
      .from(members)
      .where(and(eq(members.tenantId, ctx.tenant.id), inArray(members.homeBranchId, allowedBranchIds), eq(members.state, 'active')));

    const allSubs = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.tenantId, ctx.tenant.id), inArray(subscriptions.branchId, allowedBranchIds)));

    const allFreezes = await db
      .select()
      .from(subscriptionFreezes)
      .where(eq(subscriptionFreezes.tenantId, ctx.tenant.id));

    const freezesBySub = new Map<string, typeof allFreezes>();
    for (const f of allFreezes) {
      const list = freezesBySub.get(f.subscriptionId) ?? [];
      list.push(f);
      freezesBySub.set(f.subscriptionId, list);
    }

    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const latestSubByMember = new Map<string, (typeof allSubs)[number]>();
    for (const s of allSubs) {
      if (s.recordState !== 'valid') continue;
      const cur = latestSubByMember.get(s.memberId);
      if (!cur || s.endsBefore > cur.endsBefore) {
        latestSubByMember.set(s.memberId, s);
      }
    }

    const legend = { active: 0, expiring: 0, frozen: 0, expired: 0, scheduled: 0, none: 0 };
    const expiringSoon: any[] = [];
    const recentlyExpired: any[] = [];

    for (const m of allMembers) {
      const latest = latestSubByMember.get(m.id);
      const state = computeCoverageState(
        latest ? { ...latest, freezes: freezesBySub.get(latest.id) } : null,
        asOf,
      );
      if (state in legend) {
        legend[state as keyof typeof legend]++;
      }
      if (state === 'expiring' && latest) {
        const lastDay = inclusiveEndDate(latest.endsBefore);
        expiringSoon.push({
          memberId: m.id,
          displayName: m.displayName,
          phoneE164: hasPermission(ctx, 'viewMemberContacts') ? m.phoneE164 : null,
          planName: latest.planNameSnapshot,
          endsOn: lastDay,
          daysLeft: diffDays(asOf, lastDay),
        });
      }
      if (state === 'expired' && latest) {
        const lastDay = inclusiveEndDate(latest.endsBefore);
        if (diffDays(lastDay, asOf) <= 30) {
          recentlyExpired.push({
            memberId: m.id,
            displayName: m.displayName,
            phoneE164: hasPermission(ctx, 'viewMemberContacts') ? m.phoneE164 : null,
            planName: latest.planNameSnapshot,
            endsOn: lastDay,
            daysAgo: diffDays(lastDay, asOf),
          });
        }
      }
    }

    const activeMembers = legend.active + legend.expiring;

    // Attendance for selected local day
    const attRows = await db
      .select({ id: attendance.id })
      .from(attendance)
      .where(
        and(
          eq(attendance.tenantId, ctx.tenant.id),
          inArray(attendance.branchId, allowedBranchIds),
          eq(attendance.localDay, asOf),
          eq(attendance.state, 'valid'),
        ),
      );

    const canSeeFinancials = hasPermission(ctx, 'viewFinancials');
    let monthRevenueCents = 0n;
    let totalOutstandingCents = 0n;
    const months = getCairoLastMonths(asOf, 6);
    const revByMonth = new Map<string, bigint>(months.map((ym) => [ym, 0n]));

    if (canSeeFinancials) {
      const allPays = await db
        .select()
        .from(payments)
        .where(and(eq(payments.tenantId, ctx.tenant.id), inArray(payments.branchId, allowedBranchIds)));

      const allRefunds = await db
        .select()
        .from(paymentRefunds)
        .where(eq(paymentRefunds.tenantId, ctx.tenant.id));

      const refundSumByPayment = new Map<string, bigint>();
      for (const rf of allRefunds) {
        refundSumByPayment.set(rf.paymentId, (refundSumByPayment.get(rf.paymentId) ?? 0n) + rf.amountCents);
      }

      const netPaidBySub = new Map<string, bigint>();
      const payBranchMap = new Map<string, string>();
      const currentYm = getCairoMonthKey(asOf);

      for (const p of allPays) {
        payBranchMap.set(p.id, p.branchId);
        const ym = getCairoMonthKey(
          new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(p.paidAt),
        );
        if (revByMonth.has(ym)) {
          revByMonth.set(ym, (revByMonth.get(ym) ?? 0n) + p.amountCents);
        }
        if (ym === currentYm) {
          monthRevenueCents += p.amountCents;
        }
        netPaidBySub.set(p.subscriptionId, (netPaidBySub.get(p.subscriptionId) ?? 0n) + p.amountCents);
      }

      for (const rf of allRefunds) {
        const pay = allPays.find((p) => p.id === rf.paymentId);
        if (!pay) continue;
        const ym = getCairoMonthKey(
          new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(rf.refundedAt),
        );
        if (revByMonth.has(ym)) {
          revByMonth.set(ym, (revByMonth.get(ym) ?? 0n) - rf.amountCents);
        }
        if (ym === currentYm) {
          monthRevenueCents -= rf.amountCents;
        }
        netPaidBySub.set(pay.subscriptionId, (netPaidBySub.get(pay.subscriptionId) ?? 0n) - rf.amountCents);
      }

      for (const s of allSubs) {
        if (s.recordState !== 'valid') continue;
        const billed = s.grossCents - s.discountCents;
        const collected = netPaidBySub.get(s.id) ?? 0n;
        totalOutstandingCents += computeOutstanding(billed, collected);
      }
    }

    // Grouped new vs renewed bar series
    const newByMonth = new Map<string, number>(months.map((ym) => [ym, 0]));
    const renewedByMonth = new Map<string, number>(months.map((ym) => [ym, 0]));
    for (const s of allSubs) {
      if (s.recordState !== 'valid') continue;
      const ym = getCairoMonthKey(s.startsOn);
      if (!newByMonth.has(ym)) continue;
      if (s.renewedFromId) {
        renewedByMonth.set(ym, (renewedByMonth.get(ym) ?? 0) + 1);
      } else {
        newByMonth.set(ym, (newByMonth.get(ym) ?? 0) + 1);
      }
    }

    const recentActivity = canSeeFinancials
      ? await db
          .select({
            id: auditEvents.id,
            action: auditEvents.action,
            entityType: auditEvents.entityType,
            occurredAt: auditEvents.occurredAt,
            after: auditEvents.after,
          })
          .from(auditEvents)
          .where(eq(auditEvents.tenantId, ctx.tenant.id))
          .orderBy(desc(auditEvents.occurredAt))
          .limit(3)
      : [];

    res.json({
      snapshotDate: asOf,
      canSeeFinancials,
      kpis: {
        activeMembers,
        monthRevenueCents: monthRevenueCents.toString(),
        todayAttendance: attRows.length,
        totalOutstandingCents: totalOutstandingCents.toString(),
      },
      legend,
      revenueSeries: canSeeFinancials
        ? months.map((ym) => ({
            month: ym,
            label: formatMonthLabelArabic(ym),
            revenueEgp: Number((revByMonth.get(ym) ?? 0n) / 100n),
            revenueCents: (revByMonth.get(ym) ?? 0n).toString(),
          }))
        : [],
      subscriptionsSeries: months.map((ym) => ({
        month: ym,
        label: formatMonthLabelArabic(ym),
        newCount: newByMonth.get(ym) ?? 0,
        renewedCount: renewedByMonth.get(ym) ?? 0,
      })),
      expiringTotal: expiringSoon.length,
      expiringSoon: expiringSoon.sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 12),
      recentlyExpired: recentlyExpired.sort((a, b) => a.daysAgo - b.daysAgo).slice(0, 6),
      recentActivity,
      hasData: allMembers.length > 0,
    });
    if (hasPermission(ctx, 'viewNotifications')) {
      void syncExpiringNotificationsForTenant(ctx.tenant.id).catch(() => {});
    }
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء تحميل لوحة التحكم.' });
  }
});

router.get('/app/:tenant/activity', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'viewFinancials')) {
      res.status(403).json({ error: 'عرض سجل النشاط غير متاح حسب صلاحياتك.' });
      return;
    }

    const rawLimit = Number(req.query['limit'] ?? 100);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 100;

    const activity = await db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        entityType: auditEvents.entityType,
        occurredAt: auditEvents.occurredAt,
      })
      .from(auditEvents)
      .where(eq(auditEvents.tenantId, ctx.tenant.id))
      .orderBy(desc(auditEvents.occurredAt))
      .limit(limit);

    res.json({ activity });
  } catch (err) {
    console.error('Activity log error:', err);
    res.status(500).json({ error: 'معرفناش نحمّل سجل النشاط.' });
  }
});

// -----------------------------------------------------------------------------
// Members CRUD + Detail + Export
// -----------------------------------------------------------------------------
async function queryMembersDataset(ctx: NonNullable<AuthRequest['tenantCtx']>, query: any) {
  const today = getCairoToday();
  const branchRows = await db.select().from(branches).where(eq(branches.tenantId, ctx.tenant.id));
  const branchFilter = query.branchId ? String(query.branchId) : null;
  if (branchFilter && !canAccessBranch(ctx, branchFilter)) {
    throw Object.assign(new Error('غير مسموح لك بالوصول إلى هذا الفرع.'), { status: 403 });
  }
  const allowedBranchIds =
    ctx.staffMember.role === 'owner'
      ? branchFilter
        ? [branchFilter]
        : branchRows.map((b) => b.id)
      : branchFilter
        ? [branchFilter]
        : ctx.grantedBranchIds;

  if (allowedBranchIds.length === 0) return { rows: [], counts: { all: 0, men: 0, women: 0, unspecified: 0 } };

  const allMem = await db
    .select()
    .from(members)
    .where(and(eq(members.tenantId, ctx.tenant.id), inArray(members.homeBranchId, allowedBranchIds), eq(members.state, 'active')))
    .orderBy(desc(members.createdAt), desc(members.id));

  const allSubs = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.tenantId, ctx.tenant.id));
  const allFreezes = await db
    .select()
    .from(subscriptionFreezes)
    .where(eq(subscriptionFreezes.tenantId, ctx.tenant.id));
  const allPays = await db
    .select()
    .from(payments)
    .where(eq(payments.tenantId, ctx.tenant.id));
  const allRefunds = await db
    .select()
    .from(paymentRefunds)
    .where(eq(paymentRefunds.tenantId, ctx.tenant.id));

  const freezesBySub = new Map<string, typeof allFreezes>();
  for (const f of allFreezes) {
    const arr = freezesBySub.get(f.subscriptionId) ?? [];
    arr.push(f);
    freezesBySub.set(f.subscriptionId, arr);
  }

  const netPaidBySub = new Map<string, bigint>();
  const payToSub = new Map<string, string>();
  for (const p of allPays) {
    payToSub.set(p.id, p.subscriptionId);
    netPaidBySub.set(p.subscriptionId, (netPaidBySub.get(p.subscriptionId) ?? 0n) + p.amountCents);
  }
  for (const r of allRefunds) {
    const subId = payToSub.get(r.paymentId);
    if (subId) {
      netPaidBySub.set(subId, (netPaidBySub.get(subId) ?? 0n) - r.amountCents);
    }
  }

  const latestSubByMember = new Map<string, (typeof allSubs)[number]>();
  const totalDueByMember = new Map<string, bigint>();
  for (const s of allSubs) {
    if (s.recordState !== 'valid') continue;
    const due = computeOutstanding(s.grossCents - s.discountCents, netPaidBySub.get(s.id) ?? 0n);
    totalDueByMember.set(s.memberId, (totalDueByMember.get(s.memberId) ?? 0n) + due);
    const cur = latestSubByMember.get(s.memberId);
    if (!cur || s.endsBefore > cur.endsBefore) {
      latestSubByMember.set(s.memberId, s);
    }
  }

  const enriched = allMem.map((m) => {
    const latest = latestSubByMember.get(m.id) ?? null;
    const coverageState = computeCoverageState(
      latest ? { ...latest, freezes: freezesBySub.get(latest.id) } : null,
      today,
    );
    const dueCents = hasPermission(ctx, 'viewFinancials') ? (totalDueByMember.get(m.id) ?? 0n) : 0n;
    return {
      id: m.id,
      displayName: m.displayName,
      normalizedName: m.normalizedName,
      phoneE164: hasPermission(ctx, 'viewMemberContacts') ? m.phoneE164 : null,
      email: hasPermission(ctx, 'viewMemberContacts') ? m.email : null,
      department: m.department,
      joinedOn: m.joinedOn,
      homeBranchId: m.homeBranchId,
      notes: m.notes,
      latestSubscriptionId: latest?.id ?? null,
      planName: latest?.planNameSnapshot ?? null,
      endsOn: latest ? inclusiveEndDate(latest.endsBefore) : null,
      endsBefore: latest?.endsBefore ?? null,
      coverageState,
      dueCents: dueCents.toString(),
      createdAt: m.createdAt,
    };
  });

  const searchRaw = String(query.search ?? '').trim();
  const searchNorm = normalizeArabic(searchRaw);
  const dept = String(query.department ?? 'all');
  const status = String(query.status ?? 'all');
  const sort = String(query.sort ?? 'newest');

  const searchFiltered = searchNorm
    ? enriched.filter(
        (m) =>
          m.normalizedName.includes(searchNorm) ||
          (m.phoneE164 ?? '').includes(searchRaw.replace(/\D/g, '')),
      )
    : enriched;

  const counts = {
    all: searchFiltered.length,
    men: searchFiltered.filter((m) => m.department === 'men').length,
    women: searchFiltered.filter((m) => m.department === 'women').length,
    unspecified: searchFiltered.filter((m) => m.department === 'unspecified').length,
  };

  let filtered = searchFiltered;
  if (dept !== 'all') filtered = filtered.filter((m) => m.department === dept);
  if (status !== 'all') filtered = filtered.filter((m) => m.coverageState === status);

  if (sort === 'name') {
    filtered.sort((a, b) => a.displayName.localeCompare(b.displayName, 'ar'));
  } else if (sort === 'ending_soon') {
    filtered.sort((a, b) => (a.endsOn ?? '9999-12-31').localeCompare(b.endsOn ?? '9999-12-31'));
  } else if (sort === 'due_desc') {
    filtered.sort((a, b) => (BigInt(b.dueCents) > BigInt(a.dueCents) ? 1 : BigInt(b.dueCents) < BigInt(a.dueCents) ? -1 : 0));
  } else {
    filtered.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
  }

  return { rows: filtered, counts };
}

router.get('/app/:tenant/members/export', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (!hasPermission(ctx, 'exportMembers')) {
    res.status(403).json({ error: 'تصدير بيانات المشتركين غير متاح حسب صلاحياتك.' });
    return;
  }
  try {
    const format = String(req.query['format'] ?? 'csv');
    const { rows } = await queryMembersDataset(ctx, req.query);
    const headers = ['المشترك', 'رقم الهاتف', 'القسم', 'الاشتراك', 'تاريخ الانتهاء', 'الحالة', 'المتبقي (ج.م)'];
    const dataRows = rows.map((r) => [
      r.displayName,
      r.phoneE164 ?? '',
      DEPARTMENT_LABELS[r.department] ?? r.department,
      r.planName ?? '—',
      r.endsOn ?? '—',
      COVERAGE_STATE_LABELS[r.coverageState],
      piastresToDecimalString(r.dueCents),
    ]);

    if (format === 'xlsx') {
      const buf = await buildSafeXlsxBuffer('المشتركين', headers, dataRows);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="members.xlsx"');
      res.send(buf);
      return;
    }

    const csv = buildCsvWithBom(headers, dataRows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="members.csv"');
    res.send(csv);
  } catch (err: any) {
    res.status(err?.status ?? 500).json({ error: err?.message ?? 'تعذر تصدير المشتركين.' });
  }
});

router.get('/app/:tenant/members', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    const page = Math.max(1, Number(req.query['page'] ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query['pageSize'] ?? 12)));
    const { rows, counts } = await queryMembersDataset(ctx, req.query);
    const total = rows.length;
    const paged = rows.slice((page - 1) * pageSize, page * pageSize);
    res.json({ members: paged, counts, pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } });
  } catch (err: any) {
    res.status(err?.status ?? 500).json({ error: err?.message ?? 'تعذر تحميل قائمة المشتركين.' });
  }
});

router.get('/app/:tenant/members/:id', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    const memberId = z.string().uuid().parse(req.params['id']);
    const memRows = await db
      .select()
      .from(members)
      .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.id, memberId)))
      .limit(1);

    if (memRows.length === 0) {
      res.status(404).json({ error: 'المشترك غير موجود.' });
      return;
    }
    const member = memRows[0];
    if (!canAccessBranch(ctx, member.homeBranchId)) {
      res.status(403).json({ error: 'غير مسموح لك بالوصول إلى هذا المشترك.' });
      return;
    }

    const subs = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.memberId, member.id)))
      .orderBy(desc(subscriptions.startsOn));

    const freezes = await db
      .select()
      .from(subscriptionFreezes)
      .where(eq(subscriptionFreezes.tenantId, ctx.tenant.id));

    const visits = await db
      .select()
      .from(attendance)
      .where(and(eq(attendance.tenantId, ctx.tenant.id), eq(attendance.memberId, member.id)))
      .orderBy(desc(attendance.checkedInAt))
      .limit(50);

    const canSeeFinancials = hasPermission(ctx, 'viewFinancials');
    const canSeeContacts = hasPermission(ctx, 'viewMemberContacts');
    const pays = canSeeFinancials
      ? await db
          .select()
          .from(payments)
          .where(and(eq(payments.tenantId, ctx.tenant.id), eq(payments.memberId, member.id)))
          .orderBy(desc(payments.paidAt))
      : [];

    const refunds = canSeeFinancials
      ? await db.select().from(paymentRefunds).where(eq(paymentRefunds.tenantId, ctx.tenant.id))
      : [];

    const refundByPay = new Map<string, bigint>();
    for (const r of refunds) {
      refundByPay.set(r.paymentId, (refundByPay.get(r.paymentId) ?? 0n) + r.amountCents);
    }

    const today = getCairoToday();
    const enrichedSubs = subs.map((s) => {
      const subFreezes = freezes.filter((f) => f.subscriptionId === s.id);
      const subPays = pays.filter((p) => p.subscriptionId === s.id);
      const netCollected = subPays.reduce(
        (acc, p) => acc + p.amountCents - (refundByPay.get(p.id) ?? 0n),
        0n,
      );
      const netBilled = s.grossCents - s.discountCents;
      const dueCents = s.recordState === 'valid' ? computeOutstanding(netBilled, netCollected) : 0n;
      return serializeBigInt({
        ...s,
        endsOn: inclusiveEndDate(s.endsBefore),
        coverageState: computeCoverageState({ ...s, freezes: subFreezes }, today),
        freezes: subFreezes,
        netBilledCents: netBilled,
        netCollectedCents: netCollected,
        dueCents,
      });
    });

    res.json({
      member: {
        ...member,
        phoneE164: canSeeContacts ? member.phoneE164 : null,
        email: canSeeContacts ? member.email : null,
      },
      subscriptions: enrichedSubs,
      payments: serializeBigInt(
        pays.map((p) => ({
          ...p,
          refundedCents: (refundByPay.get(p.id) ?? 0n).toString(),
          refundableCents: (p.amountCents - (refundByPay.get(p.id) ?? 0n)).toString(),
        })),
      ),
      attendance: visits,
      canSeeFinancials,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر تحميل ملف المشترك.' });
  }
});

router.post('/app/:tenant/members', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'manageMembers')) {
      res.status(403).json({ error: 'إضافة المشتركين غير متاحة حسب صلاحياتك.' });
      return;
    }

    const body = z
      .object({
        displayName: z.string().min(2, 'اسم المشترك مطلوب.').max(120),
        phone: z.string().max(30).optional().nullable(),
        email: z.string().email('البريد الإلكتروني غير صالح.').optional().nullable().or(z.literal('')),
        department: z.enum(['men', 'women', 'unspecified']).default('unspecified'),
        branchId: z.string().uuid().optional(),
        notes: z.string().max(1000).optional().nullable(),
        planId: z.string().uuid().optional().nullable(),
        startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        discountCode: z.string().max(40).optional().nullable(),
        initialPaymentEgp: z.string().optional().nullable(),
        paymentMethod: z.enum(['cash', 'card', 'bank_transfer', 'mobile_wallet', 'other']).optional(),
        paymentReference: z.string().max(120).optional().nullable(),
        idempotencyKey: z.string().max(128).optional(),
      })
      .parse(req.body);

    const fingerprint = hashFingerprint(body);
    const idemp = await checkIdempotency(ctx.tenant.id, ctx.profile.id, 'member.create', body.idempotencyKey, fingerprint);
    if (idemp.hit) {
      res.json(idemp.response);
      return;
    }
    if (!idemp.hit && idemp.conflict) {
      res.status(409).json({ error: 'تم استخدام مفتاح الطلب مسبقًا ببيانات مختلفة.' });
      return;
    }

    const branchRows = await db
      .select()
      .from(branches)
      .where(and(eq(branches.tenantId, ctx.tenant.id), isNull(branches.archivedAt)))
      .orderBy(asc(branches.createdAt));

    const branchId = body.branchId ?? branchRows[0]?.id;
    if (!branchId || !canAccessBranch(ctx, branchId)) {
      res.status(403).json({ error: 'الفرع غير متاح أو غير مصرح به.' });
      return;
    }

    const phoneE164 = body.phone ? normalizePhoneE164(body.phone) : null;
    const today = getCairoToday();
    const requestId = makeRequestId();

    // Check duplicate warning (non-blocking)
    let duplicateWarning: string | null = null;
    if (phoneE164) {
      const dup = await db
        .select({ displayName: members.displayName })
        .from(members)
        .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.phoneE164, phoneE164)))
        .limit(1);
      if (dup.length > 0) {
        duplicateWarning = `تنبيه: رقم الهاتف مسجل مسبقًا للمشترك "${dup[0].displayName}".`;
      }
    }

    const result = await db.transaction(async (tx) => {
      const [member] = await tx
        .insert(members)
        .values({
          tenantId: ctx.tenant.id,
          homeBranchId: branchId,
          displayName: body.displayName.trim(),
          normalizedName: normalizeArabic(body.displayName),
          phoneE164,
          email: body.email ? body.email.trim().toLowerCase() : null,
          department: body.department,
          state: 'active',
          joinedOn: today,
          notes: body.notes?.trim() || null,
        })
        .returning();

      let createdSub: any = null;
      let createdPay: any = null;

      if (body.planId) {
        const planRows = await tx
          .select()
          .from(gymPlans)
          .where(and(eq(gymPlans.tenantId, ctx.tenant.id), eq(gymPlans.id, body.planId), eq(gymPlans.availableForNew, true)))
          .limit(1);
        if (planRows.length === 0) {
          throw new Error('نوع الاشتراك غير متاح حاليًا.');
        }
        const plan = planRows[0];
        const startsOn = body.startsOn ?? today;
        const endsBefore = computeEndsBefore(startsOn, plan.durationCount, plan.durationUnit);

        let discountCents = 0n;
        let discountRow: typeof discounts.$inferSelect | null = null;
        if (body.discountCode && body.discountCode.trim()) {
          const code = normalizeCode(body.discountCode);
          const dRows = await tx
            .select()
            .from(discounts)
            .where(and(eq(discounts.tenantId, ctx.tenant.id), eq(discounts.code, code), eq(discounts.enabled, true)))
            .for('update');
          if (dRows.length === 0) throw new Error('كود الخصم غير صالح أو غير مفعّل.');
          discountRow = dRows[0];
          if (startsOn < discountRow.validFrom || (discountRow.validThrough && startsOn > discountRow.validThrough)) {
            throw new Error('كود الخصم منتهي الصلاحية.');
          }
          if (discountRow.maxUses) {
            const [{ cnt }] = await tx
              .select({ cnt: sql<number>`count(*)::int` })
              .from(discountRedemptions)
              .where(and(eq(discountRedemptions.tenantId, ctx.tenant.id), eq(discountRedemptions.discountId, discountRow.id)));
            if (cnt >= discountRow.maxUses) throw new Error('تم استهلاك الحد الأقصى لكود الخصم.');
          }
          discountCents = computeDiscountCents(plan.priceCents, discountRow.kind, discountRow.value);
        }

        const netCents = plan.priceCents - discountCents;
        const [sub] = await tx
          .insert(subscriptions)
          .values({
            tenantId: ctx.tenant.id,
            memberId: member.id,
            branchId,
            planId: plan.id,
            startsOn,
            originalEndsBefore: endsBefore,
            endsBefore,
            recordState: 'valid',
            planNameSnapshot: plan.name,
            durationCountSnapshot: plan.durationCount,
            durationUnitSnapshot: plan.durationUnit,
            grossCents: plan.priceCents,
            discountCents,
            createdByStaffId: ctx.staffMember.id,
          })
          .returning();
        createdSub = sub;

        if (discountRow) {
          await tx.insert(discountRedemptions).values({
            tenantId: ctx.tenant.id,
            discountId: discountRow.id,
            subscriptionId: sub.id,
            appliedCents: discountCents,
            redeemedByStaffId: ctx.staffMember.id,
          });
        }

        if (body.initialPaymentEgp && body.initialPaymentEgp.trim() !== '' && body.initialPaymentEgp.trim() !== '0') {
          const amountCents = parseEgpToPiastres(body.initialPaymentEgp);
          if (amountCents > netCents) {
            throw new Error(`المبلغ المدفوع يتجاوز قيمة الاشتراك (${formatPiastresToEgp(netCents)}).`);
          }
          const method = body.paymentMethod ?? 'cash';
          if ((method === 'bank_transfer' || method === 'mobile_wallet') && !body.paymentReference?.trim()) {
            throw new Error('رقم المرجع مطلوب للتحويل البنكي أو المحفظة الإلكترونية.');
          }
          const [pay] = await tx
            .insert(payments)
            .values({
              tenantId: ctx.tenant.id,
              memberId: member.id,
              subscriptionId: sub.id,
              branchId,
              amountCents,
              method,
              reference: body.paymentReference?.trim() || null,
              note: 'دفعة أولى عند تسجيل المشترك',
              receiptNo: generateReceiptNo(),
              collectedByStaffId: ctx.staffMember.id,
            })
            .returning();
          createdPay = pay;
        }
      }

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        branchId,
        action: 'member.created',
        entityType: 'member',
        entityId: member.id,
        after: { displayName: member.displayName, hasSubscription: Boolean(createdSub), hasPayment: Boolean(createdPay) },
        requestId,
      });

      const responsePayload = serializeBigInt({
        member,
        subscription: createdSub,
        payment: createdPay,
        duplicateWarning,
      });
      await saveIdempotency(tx, ctx.tenant.id, ctx.profile.id, 'member.create', body.idempotencyKey, fingerprint, responsePayload);
      return responsePayload;
    });

    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر إضافة المشترك.' });
  }
});

router.patch('/app/:tenant/members/:id', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'manageMembers')) {
      res.status(403).json({ error: 'تعديل بيانات المشترك غير متاح حسب صلاحياتك.' });
      return;
    }
    const memberId = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        displayName: z.string().min(2).max(120).optional(),
        phone: z.string().max(30).optional().nullable(),
        email: z.string().email().optional().nullable().or(z.literal('')),
        department: z.enum(['men', 'women', 'unspecified']).optional(),
        notes: z.string().max(1000).optional().nullable(),
      })
      .parse(req.body);

    const existing = await db
      .select()
      .from(members)
      .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.id, memberId)))
      .limit(1);
    if (existing.length === 0) {
      res.status(404).json({ error: 'المشترك غير موجود.' });
      return;
    }
    if (!canAccessBranch(ctx, existing[0].homeBranchId)) {
      res.status(403).json({ error: 'غير مسموح لك بتعديل هذا المشترك.' });
      return;
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.displayName) {
      updates.displayName = body.displayName.trim();
      updates.normalizedName = normalizeArabic(body.displayName);
    }
    if (body.phone !== undefined) updates.phoneE164 = body.phone ? normalizePhoneE164(body.phone) : null;
    if (body.email !== undefined) updates.email = body.email ? body.email.trim().toLowerCase() : null;
    if (body.department) updates.department = body.department;
    if (body.notes !== undefined) updates.notes = body.notes?.trim() || null;

    const [updated] = await db
      .update(members)
      .set(updates)
      .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.id, memberId)))
      .returning();

    res.json({ member: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر تحديث بيانات المشترك.' });
  }
});

router.delete('/app/:tenant/members/:id', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (ctx.staffMember.role !== 'owner') {
      res.status(403).json({ error: 'حذف المشترك نهائياً متاح لصاحب الجيم بس.' });
      return;
    }
    const memberId = z.string().uuid().parse(req.params['id']);

    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(members)
        .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.id, memberId)))
        .for('update');
      if (existing.length === 0) {
        return null;
      }
      const member = existing[0];

      const subRows = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.memberId, memberId)));
      const subIds = subRows.map((s) => s.id);

      const payRows = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.tenantId, ctx.tenant.id), eq(payments.memberId, memberId)));
      const payIds = payRows.map((p) => p.id);

      if (payIds.length > 0) {
        await tx
          .delete(paymentRefunds)
          .where(and(eq(paymentRefunds.tenantId, ctx.tenant.id), inArray(paymentRefunds.paymentId, payIds)));
      }
      await tx
        .delete(payments)
        .where(and(eq(payments.tenantId, ctx.tenant.id), eq(payments.memberId, memberId)));

      const deletedAttendance = await tx
        .delete(attendance)
        .where(and(eq(attendance.tenantId, ctx.tenant.id), eq(attendance.memberId, memberId)))
        .returning({ id: attendance.id });

      if (subIds.length > 0) {
        await tx
          .delete(subscriptionFreezes)
          .where(and(eq(subscriptionFreezes.tenantId, ctx.tenant.id), inArray(subscriptionFreezes.subscriptionId, subIds)));
        await tx
          .delete(discountRedemptions)
          .where(and(eq(discountRedemptions.tenantId, ctx.tenant.id), inArray(discountRedemptions.subscriptionId, subIds)));
        await tx
          .update(subscriptions)
          .set({ renewedFromId: null })
          .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.memberId, memberId)));
        await tx
          .delete(subscriptions)
          .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.memberId, memberId)));
      }

      await tx
        .delete(memberEmbeddings)
        .where(and(eq(memberEmbeddings.tenantId, ctx.tenant.id), eq(memberEmbeddings.memberId, memberId)));

      await tx
        .delete(members)
        .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.id, memberId)));

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        branchId: member.homeBranchId,
        action: 'member.deleted',
        entityType: 'member',
        entityId: member.id,
        before: {
          displayName: member.displayName,
          phoneE164: member.phoneE164,
          subscriptionsDeleted: subIds.length,
          paymentsDeleted: payIds.length,
          attendanceDeleted: deletedAttendance.length,
        },
        requestId: makeRequestId(),
      });

      return {
        deleted: true,
        memberId: member.id,
        displayName: member.displayName,
        counts: {
          subscriptions: subIds.length,
          payments: payIds.length,
          attendance: deletedAttendance.length,
        },
      };
    });

    if (!result) {
      res.status(404).json({ error: 'المشترك مش موجود.' });
      return;
    }
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'معرفناش نحذف المشترك.' });
  }
});

// -----------------------------------------------------------------------------
// Gym Plans (Owner edits, snapshots preserved)
// -----------------------------------------------------------------------------
router.get('/app/:tenant/plans', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  const canReadPlans =
    hasPermission(ctx, 'viewSubscriptions') ||
    hasPermission(ctx, 'renewSubscriptions') ||
    hasPermission(ctx, 'freezeSubscriptions') ||
    hasPermission(ctx, 'managePlans') ||
    hasPermission(ctx, 'manageMembers');
  if (!canReadPlans) {
    res.status(403).json({ error: 'مش مسموح لك تشوف صفحة الباقات حسب صلاحياتك.' });
    return;
  }
  const rows = await db
    .select()
    .from(gymPlans)
    .where(and(eq(gymPlans.tenantId, ctx.tenant.id), isNull(gymPlans.archivedAt)))
    .orderBy(desc(gymPlans.availableForNew), asc(gymPlans.priceCents));
  res.json({ plans: serializeBigInt(rows) });
});

router.post('/app/:tenant/plans', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'managePlans')) {
      res.status(403).json({ error: 'إضافة الباقات غير متاحة حسب صلاحياتك.' });
      return;
    }

    const body = z
      .object({
        name: z.string().min(2, 'اسم الاشتراك مطلوب.').max(80),
        durationCount: z.number().int().min(1).max(365),
        durationUnit: z.enum(['day', 'week', 'month']),
        priceEgp: z.string().min(1, 'السعر مطلوب.'),
        benefits: z.array(z.string().max(80)).max(12).default([]),
        availableForNew: z.boolean().default(true),
      })
      .parse(req.body);

    const priceCents = parseEgpToPiastres(body.priceEgp);
    const normName = normalizeArabic(body.name);

    const created = await db.transaction(async (tx) => {
      const [plan] = await tx
        .insert(gymPlans)
        .values({
          tenantId: ctx.tenant.id,
          name: body.name.trim(),
          normalizedName: normName,
          durationCount: body.durationCount,
          durationUnit: body.durationUnit,
          priceCents,
          benefits: body.benefits.map((b) => b.trim()).filter(Boolean),
          availableForNew: body.availableForNew,
        })
        .returning();

      await tx.insert(gymPlanPriceHistory).values({
        tenantId: ctx.tenant.id,
        planId: plan.id,
        priceCents,
        changedByStaffId: ctx.staffMember.id,
      });

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        action: 'plan.created',
        entityType: 'gym_plan',
        entityId: plan.id,
        after: { name: plan.name, priceCents: priceCents.toString() },
        requestId: makeRequestId(),
      });
      return plan;
    });

    res.status(201).json({ plan: serializeBigInt(created) });
  } catch (err: any) {
    const msg = /unique|duplicate/i.test(String(err)) ? 'يوجد نوع اشتراك بنفس الاسم بالفعل.' : (err?.message ?? 'تعذر حفظ النوع.');
    res.status(400).json({ error: msg });
  }
});

router.patch('/app/:tenant/plans/:id', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'managePlans')) {
      res.status(403).json({ error: 'تعديل الباقات غير متاح حسب صلاحياتك.' });
      return;
    }
    const planId = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        name: z.string().min(2).max(80).optional(),
        durationCount: z.number().int().min(1).max(365).optional(),
        durationUnit: z.enum(['day', 'week', 'month']).optional(),
        priceEgp: z.string().optional(),
        benefits: z.array(z.string().max(80)).max(12).optional(),
        availableForNew: z.boolean().optional(),
      })
      .parse(req.body);

    const updated = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(gymPlans)
        .where(and(eq(gymPlans.tenantId, ctx.tenant.id), eq(gymPlans.id, planId)))
        .limit(1);
      if (existing.length === 0) throw new Error('نوع الاشتراك غير موجود.');
      const cur = existing[0];
      const nextPrice = body.priceEgp !== undefined ? parseEgpToPiastres(body.priceEgp) : cur.priceCents;

      const [plan] = await tx
        .update(gymPlans)
        .set({
          name: body.name ? body.name.trim() : cur.name,
          normalizedName: body.name ? normalizeArabic(body.name) : cur.normalizedName,
          durationCount: body.durationCount ?? cur.durationCount,
          durationUnit: body.durationUnit ?? cur.durationUnit,
          priceCents: nextPrice,
          benefits: body.benefits ? body.benefits.map((b) => b.trim()).filter(Boolean) : cur.benefits,
          availableForNew: body.availableForNew ?? cur.availableForNew,
          updatedAt: new Date(),
        })
        .where(and(eq(gymPlans.tenantId, ctx.tenant.id), eq(gymPlans.id, planId)))
        .returning();

      if (nextPrice !== cur.priceCents) {
        await tx.insert(gymPlanPriceHistory).values({
          tenantId: ctx.tenant.id,
          planId: plan.id,
          priceCents: nextPrice,
          changedByStaffId: ctx.staffMember.id,
        });
      }
      return plan;
    });

    res.json({ plan: serializeBigInt(updated) });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر تعديل نوع الاشتراك.' });
  }
});

// -----------------------------------------------------------------------------
// Subscriptions History, Renew, Freeze, Resume, Cancel
// -----------------------------------------------------------------------------
router.get('/app/:tenant/subscriptions', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'viewSubscriptions') && !hasPermission(ctx, 'renewSubscriptions') && !hasPermission(ctx, 'freezeSubscriptions')) {
      res.status(403).json({ error: 'عرض الاشتراكات غير متاح حسب صلاحياتك.' });
      return;
    }
    const from = req.query['from'] ? String(req.query['from']) : null;
    const to = req.query['to'] ? String(req.query['to']) : null;
    const today = getCairoToday();

    const branchRows = await db.select().from(branches).where(eq(branches.tenantId, ctx.tenant.id));
    const allowedBranchIds = ctx.staffMember.role === 'owner' ? branchRows.map((b) => b.id) : ctx.grantedBranchIds;
    if (allowedBranchIds.length === 0) {
      res.json({ subscriptions: [] });
      return;
    }

    const conditions = [eq(subscriptions.tenantId, ctx.tenant.id), inArray(subscriptions.branchId, allowedBranchIds)];
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) conditions.push(gte(subscriptions.startsOn, from));
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) conditions.push(lte(subscriptions.startsOn, to));

    const subs = await db
      .select({
        sub: subscriptions,
        memberName: members.displayName,
        memberPhone: members.phoneE164,
      })
      .from(subscriptions)
      .innerJoin(members, and(eq(members.tenantId, subscriptions.tenantId), eq(members.id, subscriptions.memberId)))
      .where(and(...conditions))
      .orderBy(desc(subscriptions.startsOn), desc(subscriptions.createdAt))
      .limit(200);

    const freezes = await db.select().from(subscriptionFreezes).where(eq(subscriptionFreezes.tenantId, ctx.tenant.id));
    const allPays = await db.select().from(payments).where(eq(payments.tenantId, ctx.tenant.id));
    const allRefunds = await db.select().from(paymentRefunds).where(eq(paymentRefunds.tenantId, ctx.tenant.id));

    const payToSub = new Map<string, string>();
    const collectedBySub = new Map<string, bigint>();
    for (const p of allPays) {
      payToSub.set(p.id, p.subscriptionId);
      collectedBySub.set(p.subscriptionId, (collectedBySub.get(p.subscriptionId) ?? 0n) + p.amountCents);
    }
    for (const r of allRefunds) {
      const subId = payToSub.get(r.paymentId);
      if (subId) collectedBySub.set(subId, (collectedBySub.get(subId) ?? 0n) - r.amountCents);
    }

    const rows = subs.map(({ sub, memberName, memberPhone }) => {
      const subFreezes = freezes.filter((f) => f.subscriptionId === sub.id);
      const openFreeze = subFreezes.find((f) => f.state === 'open') ?? null;
      const netBilled = sub.grossCents - sub.discountCents;
      const netCollected = collectedBySub.get(sub.id) ?? 0n;
      const dueCents = sub.recordState === 'valid' ? computeOutstanding(netBilled, netCollected) : 0n;
      return serializeBigInt({
        id: sub.id,
        memberId: sub.memberId,
        memberName,
        memberPhone: hasPermission(ctx, 'viewMemberContacts') ? memberPhone : null,
        branchId: sub.branchId,
        planName: sub.planNameSnapshot,
        startsOn: sub.startsOn,
        endsOn: inclusiveEndDate(sub.endsBefore),
        endsBefore: sub.endsBefore,
        recordState: sub.recordState,
        coverageState: computeCoverageState({ ...sub, freezes: subFreezes }, today),
        grossCents: sub.grossCents,
        discountCents: sub.discountCents,
        netCents: netBilled,
        collectedCents: netCollected,
        dueCents,
        openFreeze,
        renewedFromId: sub.renewedFromId,
      });
    });

    res.json({ subscriptions: rows });
  } catch (err) {
    console.error('Subscriptions list failed:', err);
    res.status(500).json({ error: 'تعذر تحميل سجل الاشتراكات.' });
  }
});

router.post('/app/:tenant/subscriptions/renew', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'renewSubscriptions')) {
      res.status(403).json({ error: 'إنشاء وتجديد الاشتراكات غير متاح حسب صلاحياتك.' });
      return;
    }

    const body = z
      .object({
        memberId: z.string().uuid(),
        planId: z.string().uuid(),
        discountCode: z.string().max(40).optional().nullable(),
        initialPaymentEgp: z.string().optional().nullable(),
        paymentMethod: z.enum(['cash', 'card', 'bank_transfer', 'mobile_wallet', 'other']).optional(),
        paymentReference: z.string().max(120).optional().nullable(),
        idempotencyKey: z.string().max(128).optional(),
      })
      .parse(req.body);

    const fingerprint = hashFingerprint(body);
    const idemp = await checkIdempotency(ctx.tenant.id, ctx.profile.id, 'subscription.renew', body.idempotencyKey, fingerprint);
    if (idemp.hit) {
      res.json(idemp.response);
      return;
    }
    if (!idemp.hit && idemp.conflict) {
      res.status(409).json({ error: 'تم استخدام مفتاح الطلب مسبقًا ببيانات مختلفة.' });
      return;
    }

    const today = getCairoToday();
    const requestId = makeRequestId();

    const result = await db.transaction(async (tx) => {
      const memRows = await tx
        .select()
        .from(members)
        .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.id, body.memberId)))
        .for('update');
      if (memRows.length === 0) throw new Error('المشترك غير موجود.');
      const member = memRows[0];
      if (!canAccessBranch(ctx, member.homeBranchId)) {
        throw new Error('غير مسموح لك بتجديد اشتراك هذا الفرع.');
      }

      const planRows = await tx
        .select()
        .from(gymPlans)
        .where(and(eq(gymPlans.tenantId, ctx.tenant.id), eq(gymPlans.id, body.planId), eq(gymPlans.availableForNew, true)))
        .limit(1);
      if (planRows.length === 0) throw new Error('نوع الاشتراك غير متاح حاليًا.');
      const plan = planRows[0];

      const validSubs = await tx
        .select()
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.tenantId, ctx.tenant.id),
            eq(subscriptions.memberId, member.id),
            eq(subscriptions.recordState, 'valid'),
          ),
        )
        .orderBy(desc(subscriptions.endsBefore));

      const latest = validSubs[0] ?? null;
      if (latest) {
        const openFreeze = await tx
          .select()
          .from(subscriptionFreezes)
          .where(
            and(
              eq(subscriptionFreezes.tenantId, ctx.tenant.id),
              eq(subscriptionFreezes.subscriptionId, latest.id),
              eq(subscriptionFreezes.state, 'open'),
            ),
          )
          .limit(1);
        if (openFreeze.length > 0) {
          throw new Error('لا يمكن تجديد الاشتراك أثناء وجود تجميد مفتوح. قم باستئناف الاشتراك أو إغلاق التجميد أولاً.');
        }
      }

      const startsOn = latest ? maxDate(today, latest.endsBefore) : today;
      const endsBefore = computeEndsBefore(startsOn, plan.durationCount, plan.durationUnit);

      let discountCents = 0n;
      let discountRow: typeof discounts.$inferSelect | null = null;
      if (body.discountCode && body.discountCode.trim()) {
        const code = normalizeCode(body.discountCode);
        const dRows = await tx
          .select()
          .from(discounts)
          .where(and(eq(discounts.tenantId, ctx.tenant.id), eq(discounts.code, code), eq(discounts.enabled, true)))
          .for('update');
        if (dRows.length === 0) throw new Error('كود الخصم غير صالح أو غير مفعّل.');
        discountRow = dRows[0];
        discountCents = computeDiscountCents(plan.priceCents, discountRow.kind, discountRow.value);
      }

      const netCents = plan.priceCents - discountCents;
      const [sub] = await tx
        .insert(subscriptions)
        .values({
          tenantId: ctx.tenant.id,
          memberId: member.id,
          branchId: member.homeBranchId,
          planId: plan.id,
          renewedFromId: latest?.id ?? null,
          startsOn,
          originalEndsBefore: endsBefore,
          endsBefore,
          recordState: 'valid',
          planNameSnapshot: plan.name,
          durationCountSnapshot: plan.durationCount,
          durationUnitSnapshot: plan.durationUnit,
          grossCents: plan.priceCents,
          discountCents,
          createdByStaffId: ctx.staffMember.id,
        })
        .returning();

      if (discountRow) {
        await tx.insert(discountRedemptions).values({
          tenantId: ctx.tenant.id,
          discountId: discountRow.id,
          subscriptionId: sub.id,
          appliedCents: discountCents,
          redeemedByStaffId: ctx.staffMember.id,
        });
      }

      let createdPay: any = null;
      if (body.initialPaymentEgp && body.initialPaymentEgp.trim() !== '' && body.initialPaymentEgp.trim() !== '0') {
        const amountCents = parseEgpToPiastres(body.initialPaymentEgp);
        if (amountCents > netCents) {
          throw new Error(`المبلغ يتجاوز صافي الاشتراك (${formatPiastresToEgp(netCents)}).`);
        }
        const method = body.paymentMethod ?? 'cash';
        if ((method === 'bank_transfer' || method === 'mobile_wallet') && !body.paymentReference?.trim()) {
          throw new Error('رقم المرجع مطلوب للتحويل البنكي أو المحفظة الإلكترونية.');
        }
        const [pay] = await tx
          .insert(payments)
          .values({
            tenantId: ctx.tenant.id,
            memberId: member.id,
            subscriptionId: sub.id,
            branchId: member.homeBranchId,
            amountCents,
            method,
            reference: body.paymentReference?.trim() || null,
            note: 'دفعة تجديد اشتراك',
            receiptNo: generateReceiptNo(),
            collectedByStaffId: ctx.staffMember.id,
          })
          .returning();
        createdPay = pay;
      }

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        branchId: member.homeBranchId,
        action: 'subscription.renewed',
        entityType: 'subscription',
        entityId: sub.id,
        after: { memberId: member.id, startsOn, endsBefore, netCents: netCents.toString() },
        requestId,
      });

      const payload = serializeBigInt({ subscription: sub, payment: createdPay });
      await saveIdempotency(tx, ctx.tenant.id, ctx.profile.id, 'subscription.renew', body.idempotencyKey, fingerprint, payload);
      return payload;
    });

    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر تجديد الاشتراك.' });
  }
});

router.post('/app/:tenant/subscriptions/:id/freeze', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'freezeSubscriptions')) {
      res.status(403).json({ error: 'تجميد الاشتراكات غير متاح حسب صلاحياتك.' });
      return;
    }
    const subId = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        startOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        plannedResumeOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        reason: z.string().min(3, 'اذكر سبب التجميد.').max(300),
      })
      .parse(req.body);

    const today = getCairoToday();
    if (body.startOn < today) {
      res.status(400).json({ error: 'لا يُسمح بتجميد بأثر رجعي في هذا الإصدار.' });
      return;
    }
    if (body.plannedResumeOn <= body.startOn) {
      res.status(400).json({ error: 'تاريخ الاستئناف يجب أن يكون بعد تاريخ بداية التجميد.' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const subRows = await tx
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.id, subId)))
        .for('update');
      if (subRows.length === 0) throw new Error('الاشتراك غير موجود.');
      const sub = subRows[0];
      if (sub.recordState !== 'valid') throw new Error('لا يمكن تجميد اشتراك ملغي.');
      if (body.plannedResumeOn > sub.endsBefore) {
        throw new Error('تاريخ الاستئناف المخطط يتجاوز نهاية الاشتراك الحالية.');
      }

      const laterSubs = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.tenantId, ctx.tenant.id),
            eq(subscriptions.memberId, sub.memberId),
            eq(subscriptions.recordState, 'valid'),
            ne(subscriptions.id, sub.id),
            gte(subscriptions.startsOn, sub.endsBefore),
          ),
        )
        .limit(1);
      if (laterSubs.length > 0) {
        throw new Error('يوجد اشتراك مجدول لاحق لهذا المشترك. لا يمكن التجميد لتجنب تداخل الفترات.');
      }

      const freezeDays = diffDays(body.startOn, body.plannedResumeOn);
      const newEndsBefore = addDays(sub.endsBefore, freezeDays);

      const [freeze] = await tx
        .insert(subscriptionFreezes)
        .values({
          tenantId: ctx.tenant.id,
          subscriptionId: sub.id,
          startOn: body.startOn,
          plannedResumeOn: body.plannedResumeOn,
          state: 'open',
          reason: body.reason.trim(),
          createdByStaffId: ctx.staffMember.id,
        })
        .returning();

      await tx
        .update(subscriptions)
        .set({ endsBefore: newEndsBefore, updatedAt: new Date() })
        .where(eq(subscriptions.id, sub.id));

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        branchId: sub.branchId,
        action: 'subscription.frozen',
        entityType: 'subscription',
        entityId: sub.id,
        after: { freezeDays, newEndsBefore, reason: body.reason.trim() },
        requestId: makeRequestId(),
      });

      return { freeze, newEndsBefore, freezeDays };
    });

    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر تجميد الاشتراك.' });
  }
});

router.post('/app/:tenant/subscriptions/:id/resume', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'freezeSubscriptions')) {
      res.status(403).json({ error: 'فك تجميد الاشتراكات غير متاح حسب صلاحياتك.' });
      return;
    }
    const subId = z.string().uuid().parse(req.params['id']);
    const today = getCairoToday();

    const result = await db.transaction(async (tx) => {
      const subRows = await tx
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.id, subId)))
        .for('update');
      if (subRows.length === 0) throw new Error('الاشتراك غير موجود.');
      const sub = subRows[0];

      const freezeRows = await tx
        .select()
        .from(subscriptionFreezes)
        .where(
          and(
            eq(subscriptionFreezes.tenantId, ctx.tenant.id),
            eq(subscriptionFreezes.subscriptionId, sub.id),
            eq(subscriptionFreezes.state, 'open'),
          ),
        )
        .for('update');
      if (freezeRows.length === 0) throw new Error('لا يوجد تجميد مفتوح لهذا الاشتراك.');
      const freeze = freezeRows[0];

      const actualResume = today < freeze.startOn ? freeze.startOn : today;
      const reservedDays = diffDays(freeze.startOn, freeze.plannedResumeOn);
      const actualDays = Math.min(reservedDays, diffDays(freeze.startOn, actualResume));
      const delta = reservedDays - actualDays; // shorten reservation on early resume
      const updatedEndsBefore = addDays(sub.endsBefore, -delta);

      await tx
        .update(subscriptionFreezes)
        .set({
          resumedOn: actualResume,
          state: 'completed',
          closedByStaffId: ctx.staffMember.id,
          updatedAt: new Date(),
        })
        .where(eq(subscriptionFreezes.id, freeze.id));

      await tx
        .update(subscriptions)
        .set({ endsBefore: updatedEndsBefore, updatedAt: new Date() })
        .where(eq(subscriptions.id, sub.id));

      return { resumedOn: actualResume, actualDays, updatedEndsBefore };
    });

    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر استئناف الاشتراك.' });
  }
});

// -----------------------------------------------------------------------------
// Payments Ledger, Outstanding Balance Snapshot, Collect & Refund
// -----------------------------------------------------------------------------
router.get('/app/:tenant/payments', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'viewFinancials')) {
      res.status(403).json({ error: 'عرض البيانات المالية غير متاح حسب صلاحياتك.' });
      return;
    }

    const from = req.query['from'] ? String(req.query['from']) : null;
    const to = req.query['to'] ? String(req.query['to']) : null;
    const method = req.query['method'] ? String(req.query['method']) : 'all';

    const branchRows = await db.select().from(branches).where(eq(branches.tenantId, ctx.tenant.id));
    const allowedBranchIds = ctx.staffMember.role === 'owner' ? branchRows.map((b) => b.id) : ctx.grantedBranchIds;
    if (allowedBranchIds.length === 0) {
      res.json({
        kpis: { periodCollectedCents: '0', totalOutstandingCents: '0', membersWithBalance: 0 },
        ledger: [],
        outstanding: [],
      });
      return;
    }

    const allPays = await db
      .select({
        pay: payments,
        memberName: members.displayName,
        planName: subscriptions.planNameSnapshot,
      })
      .from(payments)
      .innerJoin(members, and(eq(members.tenantId, payments.tenantId), eq(members.id, payments.memberId)))
      .innerJoin(subscriptions, and(eq(subscriptions.tenantId, payments.tenantId), eq(subscriptions.id, payments.subscriptionId)))
      .where(and(eq(payments.tenantId, ctx.tenant.id), inArray(payments.branchId, allowedBranchIds)))
      .orderBy(desc(payments.paidAt), desc(payments.id));

    const allRefunds = await db
      .select()
      .from(paymentRefunds)
      .where(eq(paymentRefunds.tenantId, ctx.tenant.id));

    const refundSumByPay = new Map<string, bigint>();
    for (const r of allRefunds) {
      refundSumByPay.set(r.paymentId, (refundSumByPay.get(r.paymentId) ?? 0n) + r.amountCents);
    }

    const fromUtc = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? cairoLocalDayStartUtc(from) : null;
    const toUtc = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? cairoLocalDayStartUtc(addDays(to, 1)) : null;

    const filteredPays = allPays.filter(({ pay }) => {
      if (method !== 'all' && pay.method !== method) return false;
      if (fromUtc && pay.paidAt < fromUtc) return false;
      if (toUtc && pay.paidAt >= toUtc) return false;
      return true;
    });

    const periodCollectedCents = filteredPays.reduce(
      (acc, { pay }) => acc + pay.amountCents - (refundSumByPay.get(pay.id) ?? 0n),
      0n,
    );

    // Current outstanding balance snapshot (explicitly labeled حتى اليوم - unaffected by date/method filter)
    const allSubs = await db
      .select({
        sub: subscriptions,
        memberName: members.displayName,
        memberPhone: members.phoneE164,
      })
      .from(subscriptions)
      .innerJoin(members, and(eq(members.tenantId, subscriptions.tenantId), eq(members.id, subscriptions.memberId)))
      .where(
        and(
          eq(subscriptions.tenantId, ctx.tenant.id),
          inArray(subscriptions.branchId, allowedBranchIds),
          eq(subscriptions.recordState, 'valid'),
        ),
      );

    const netCollectedBySub = new Map<string, bigint>();
    for (const { pay } of allPays) {
      const net = pay.amountCents - (refundSumByPay.get(pay.id) ?? 0n);
      netCollectedBySub.set(pay.subscriptionId, (netCollectedBySub.get(pay.subscriptionId) ?? 0n) + net);
    }

    const outstandingRows: any[] = [];
    const membersWithDue = new Set<string>();
    let totalOutstandingCents = 0n;

    for (const { sub, memberName, memberPhone } of allSubs) {
      const netBilled = sub.grossCents - sub.discountCents;
      const netCollected = netCollectedBySub.get(sub.id) ?? 0n;
      const due = computeOutstanding(netBilled, netCollected);
      if (due > 0n) {
        totalOutstandingCents += due;
        membersWithDue.add(sub.memberId);
        outstandingRows.push(
          serializeBigInt({
            subscriptionId: sub.id,
            memberId: sub.memberId,
            memberName,
            memberPhone,
            planName: sub.planNameSnapshot,
            endsOn: inclusiveEndDate(sub.endsBefore),
            netBilledCents: netBilled,
            netCollectedCents: netCollected,
            dueCents: due,
          }),
        );
      }
    }

    res.json({
      kpis: {
        periodCollectedCents: periodCollectedCents.toString(),
        totalOutstandingCents: totalOutstandingCents.toString(),
        membersWithBalance: membersWithDue.size,
      },
      ledger: serializeBigInt(
        filteredPays.map(({ pay, memberName, planName }) => {
          const refunded = refundSumByPay.get(pay.id) ?? 0n;
          return {
            id: pay.id,
            receiptNo: pay.receiptNo,
            memberId: pay.memberId,
            memberName,
            subscriptionId: pay.subscriptionId,
            planName,
            amountCents: pay.amountCents,
            refundedCents: refunded,
            refundableCents: pay.amountCents - refunded,
            method: pay.method,
            methodLabel: PAYMENT_METHOD_LABELS[pay.method] ?? pay.method,
            reference: pay.reference,
            note: pay.note,
            paidAt: pay.paidAt,
          };
        }),
      ),
      outstanding: outstandingRows,
    });
  } catch (err) {
    console.error('Payments error:', err);
    res.status(500).json({ error: 'تعذر تحميل بيانات المدفوعات.' });
  }
});

router.post('/app/:tenant/payments', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'collectPayments')) {
      res.status(403).json({ error: 'تحصيل المدفوعات غير متاح حسب صلاحياتك.' });
      return;
    }

    const body = z
      .object({
        subscriptionId: z.string().uuid(),
        amountEgp: z.string().min(1, 'المبلغ مطلوب.'),
        method: z.enum(['cash', 'card', 'bank_transfer', 'mobile_wallet', 'other']),
        reference: z.string().max(120).optional().nullable(),
        note: z.string().max(400).optional().nullable(),
        idempotencyKey: z.string().max(128).optional(),
      })
      .parse(req.body);

    const amountCents = parseEgpToPiastres(body.amountEgp);
    if (amountCents <= 0n) {
      res.status(400).json({ error: 'يجب أن يكون المبلغ أكبر من صفر.' });
      return;
    }
    if ((body.method === 'bank_transfer' || body.method === 'mobile_wallet') && !body.reference?.trim()) {
      res.status(400).json({ error: 'رقم المرجع مطلوب للتحويل البنكي أو المحفظة الإلكترونية.' });
      return;
    }

    const fingerprint = hashFingerprint(body);
    const idemp = await checkIdempotency(ctx.tenant.id, ctx.profile.id, 'payment.collect', body.idempotencyKey, fingerprint);
    if (idemp.hit) {
      res.json(idemp.response);
      return;
    }
    if (!idemp.hit && idemp.conflict) {
      res.status(409).json({ error: 'تم استخدام مفتاح الطلب مسبقًا ببيانات مختلفة.' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const subRows = await tx
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.id, body.subscriptionId)))
        .for('update');
      if (subRows.length === 0) throw new Error('الاشتراك غير موجود.');
      const sub = subRows[0];
      if (!canAccessBranch(ctx, sub.branchId)) throw new Error('غير مسموح لك بالتحصيل لهذا الفرع.');
      if (sub.recordState !== 'valid') throw new Error('لا يمكن تسجيل دفعة على اشتراك ملغي.');

      const subPays = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.tenantId, ctx.tenant.id), eq(payments.subscriptionId, sub.id)));

      let refundedTotal = 0n;
      if (subPays.length > 0) {
        const rfRows = await tx
          .select()
          .from(paymentRefunds)
          .where(
            and(
              eq(paymentRefunds.tenantId, ctx.tenant.id),
              inArray(paymentRefunds.paymentId, subPays.map((p) => p.id)),
            ),
          );
        refundedTotal = rfRows.reduce((acc, r) => acc + r.amountCents, 0n);
      }

      const collectedTotal = subPays.reduce((acc, p) => acc + p.amountCents, 0n) - refundedTotal;
      const netBilled = sub.grossCents - sub.discountCents;
      const due = computeOutstanding(netBilled, collectedTotal);

      if (amountCents > due) {
        throw new Error(`المبلغ أكبر من المستحق الحالي (${formatPiastresToEgp(due)}). تم تحديث الرصيد، يرجى المراجعة.`);
      }

      const [pay] = await tx
        .insert(payments)
        .values({
          tenantId: ctx.tenant.id,
          memberId: sub.memberId,
          subscriptionId: sub.id,
          branchId: sub.branchId,
          amountCents,
          method: body.method,
          reference: body.reference?.trim() || null,
          note: body.note?.trim() || null,
          receiptNo: generateReceiptNo(),
          collectedByStaffId: ctx.staffMember.id,
        })
        .returning();

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        branchId: sub.branchId,
        action: 'payment.collected',
        entityType: 'payment',
        entityId: pay.id,
        after: { receiptNo: pay.receiptNo, amountCents: amountCents.toString(), method: pay.method },
        requestId: makeRequestId(),
      });

      await enqueueOutbox(tx, {
        tenantId: ctx.tenant.id,
        topic: 'payment.collected',
        payload: { paymentId: pay.id, receiptNo: pay.receiptNo },
        dedupeKey: `payment-collected-${pay.id}`,
      });

      const payload = serializeBigInt({ payment: pay, remainingDueCents: due - amountCents });
      await saveIdempotency(tx, ctx.tenant.id, ctx.profile.id, 'payment.collect', body.idempotencyKey, fingerprint, payload);
      return payload;
    });

    res.status(201).json(result);
  } catch (err: any) {
    res.status(409).json({ error: err?.message ?? 'تعذر تسجيل الدفعة.' });
  }
});

router.post('/app/:tenant/payments/:id/refund', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'refundPayments')) {
      res.status(403).json({ error: 'استرداد المدفوعات غير متاح حسب صلاحياتك.' });
      return;
    }
    const paymentId = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        amountEgp: z.string().min(1),
        reason: z.string().min(3, 'اذكر سبب الاسترداد.').max(300),
        reference: z.string().max(120).optional().nullable(),
      })
      .parse(req.body);

    const amountCents = parseEgpToPiastres(body.amountEgp);
    if (amountCents <= 0n) {
      res.status(400).json({ error: 'مبلغ الاسترداد يجب أن يكون أكبر من صفر.' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const payRows = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.tenantId, ctx.tenant.id), eq(payments.id, paymentId)))
        .for('update');
      if (payRows.length === 0) throw new Error('الدفعة غير موجودة.');
      const pay = payRows[0];

      const existingRefunds = await tx
        .select()
        .from(paymentRefunds)
        .where(and(eq(paymentRefunds.tenantId, ctx.tenant.id), eq(paymentRefunds.paymentId, pay.id)));
      const refundedSoFar = existingRefunds.reduce((acc, r) => acc + r.amountCents, 0n);
      const refundable = pay.amountCents - refundedSoFar;

      if (amountCents > refundable) {
        throw new Error(`المبلغ يتجاوز القابل للاسترداد (${formatPiastresToEgp(refundable)}).`);
      }

      const [refund] = await tx
        .insert(paymentRefunds)
        .values({
          tenantId: ctx.tenant.id,
          paymentId: pay.id,
          amountCents,
          reason: body.reason.trim(),
          reference: body.reference?.trim() || null,
          refundedByStaffId: ctx.staffMember.id,
        })
        .returning();

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        branchId: pay.branchId,
        action: 'payment.refunded',
        entityType: 'payment',
        entityId: pay.id,
        after: { amountCents: amountCents.toString(), reason: body.reason.trim() },
        requestId: makeRequestId(),
      });

      return serializeBigInt({ refund, remainingRefundableCents: refundable - amountCents });
    });

    res.status(201).json(result);
  } catch (err: any) {
    res.status(409).json({ error: err?.message ?? 'تعذر تنفيذ الاسترداد.' });
  }
});

// -----------------------------------------------------------------------------
// Attendance Check-In & Void
// -----------------------------------------------------------------------------
router.get('/app/:tenant/attendance', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'recordAttendance') && !hasPermission(ctx, 'voidAttendance')) {
      res.status(403).json({ error: 'مش مسموح لك تدخل صفحة الحضور حسب صلاحياتك.' });
      return;
    }
    const todayCairo = getCairoToday();
    let day = todayCairo;
    const rawDate = req.query['date'];
    if (typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      try {
        parseIsoDate(rawDate);
        day = rawDate;
      } catch {
        day = todayCairo;
      }
    }

    const branchRows = await db.select().from(branches).where(eq(branches.tenantId, ctx.tenant.id));
    const allowedBranchIds = ctx.staffMember.role === 'owner' ? branchRows.map((b) => b.id) : ctx.grantedBranchIds;
    if (allowedBranchIds.length === 0) {
      res.json({ date: day, todayCairo, visits: [], roster: [], explicitAbsentMemberIds: [] });
      return;
    }

    const [visits, memberRows, subRows, freezeRows, absentAuditRows] = await Promise.all([
      db
        .select({
          visit: attendance,
          memberName: members.displayName,
          planName: subscriptions.planNameSnapshot,
        })
        .from(attendance)
        .innerJoin(members, and(eq(members.tenantId, attendance.tenantId), eq(members.id, attendance.memberId)))
        .innerJoin(subscriptions, and(eq(subscriptions.tenantId, attendance.tenantId), eq(subscriptions.id, attendance.subscriptionId)))
        .where(
          and(
            eq(attendance.tenantId, ctx.tenant.id),
            inArray(attendance.branchId, allowedBranchIds),
            eq(attendance.localDay, day),
          ),
        )
        .orderBy(desc(attendance.checkedInAt)),
      db
        .select()
        .from(members)
        .where(
          and(
            eq(members.tenantId, ctx.tenant.id),
            inArray(members.homeBranchId, allowedBranchIds),
          ),
        )
        .orderBy(asc(members.displayName)),
      db
        .select()
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.tenantId, ctx.tenant.id),
            eq(subscriptions.recordState, 'valid'),
          ),
        )
        .orderBy(desc(subscriptions.endsBefore)),
      db
        .select()
        .from(subscriptionFreezes)
        .where(eq(subscriptionFreezes.tenantId, ctx.tenant.id)),
      db
        .select({ entityId: auditEvents.entityId, after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.tenantId, ctx.tenant.id),
            eq(auditEvents.entityType, 'member'),
            eq(auditEvents.action, 'attendance.marked_absent'),
            sql`${auditEvents.after}->>'localDay' = ${day}`,
          ),
        ),
    ]);

    const freezesBySub = new Map<string, (typeof freezeRows)[number][]>();
    for (const f of freezeRows) {
      const list = freezesBySub.get(f.subscriptionId) ?? [];
      list.push(f);
      freezesBySub.set(f.subscriptionId, list);
    }

    const subsByMember = new Map<string, (typeof subRows)[number][]>();
    for (const s of subRows) {
      const list = subsByMember.get(s.memberId) ?? [];
      list.push(s);
      subsByMember.set(s.memberId, list);
    }

    const priority: Record<ReturnType<typeof computeCoverageState>, number> = {
      active: 0,
      expiring: 1,
      frozen: 2,
      scheduled: 3,
      expired: 4,
      cancelled: 5,
      none: 6,
    };

    const roster = memberRows.map((m) => {
      const memSubs = subsByMember.get(m.id) ?? [];
      let bestSub: (typeof subRows)[number] | null = null;
      let bestState: ReturnType<typeof computeCoverageState> = 'none';

      for (const s of memSubs) {
        const st = computeCoverageState({ ...s, freezes: freezesBySub.get(s.id) ?? [] }, day);
        if (!bestSub || priority[st] < priority[bestState]) {
          bestSub = s;
          bestState = st;
        }
      }

      return {
        id: m.id,
        displayName: m.displayName,
        phoneE164: hasPermission(ctx, 'viewMemberContacts') ? m.phoneE164 : null,
        department: m.department,
        homeBranchId: m.homeBranchId,
        planName: bestSub ? bestSub.planNameSnapshot : null,
        startsOn: bestSub ? bestSub.startsOn : null,
        endsOn: bestSub ? inclusiveEndDate(bestSub.endsBefore) : null,
        coverageState: bestState,
      };
    });

    const validMemberIdSet = new Set(
      visits.filter((v) => v.visit.state === 'valid').map((v) => v.visit.memberId),
    );
    const allowedMemberIdSet = new Set(memberRows.map((m) => m.id));
    const explicitAbsentMemberIds = Array.from(
      new Set(
        absentAuditRows
          .map((e) => e.entityId)
          .filter(
            (id): id is string =>
              Boolean(id) && allowedMemberIdSet.has(id!) && !validMemberIdSet.has(id!),
          ),
      ),
    );

    res.json({
      date: day,
      todayCairo,
      visits: visits.map(({ visit, memberName, planName }) => ({
        ...visit,
        memberName,
        planName,
      })),
      roster,
      explicitAbsentMemberIds,
    });
  } catch (err) {
    res.status(500).json({ error: 'تعذر تحميل سجل الحضور.' });
  }
});

router.post('/app/:tenant/attendance/checkin', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'recordAttendance')) {
      res.status(403).json({ error: 'تسجيل الحضور غير متاح حسب صلاحياتك.' });
      return;
    }
    const body = z
      .object({
        memberId: z.string().uuid(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      })
      .parse(req.body);

    const todayCairo = getCairoToday();
    const targetDate = body.date ?? todayCairo;
    parseIsoDate(targetDate);
    if (targetDate > todayCairo) {
      res.status(400).json({ error: 'لا يمكن تسجيل حضور لتاريخ مستقبلي.' });
      return;
    }

    const memRows = await db
      .select()
      .from(members)
      .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.id, body.memberId)))
      .limit(1);
    if (memRows.length === 0) {
      res.status(404).json({ error: 'المشترك غير موجود.' });
      return;
    }
    const member = memRows[0];
    if (!canAccessBranch(ctx, member.homeBranchId)) {
      res.status(403).json({ error: 'غير مسموح لك بتسجيل حضور لهذا الفرع.' });
      return;
    }

    const validSubs = await db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.tenantId, ctx.tenant.id),
          eq(subscriptions.memberId, member.id),
          eq(subscriptions.recordState, 'valid'),
        ),
      )
      .orderBy(desc(subscriptions.endsBefore));

    const freezes = await db
      .select()
      .from(subscriptionFreezes)
      .where(eq(subscriptionFreezes.tenantId, ctx.tenant.id));

    let eligibleSub: (typeof validSubs)[number] | null = null;
    let blockingReason: string | null = null;

    for (const s of validSubs) {
      const subFreezes = freezes.filter((f) => f.subscriptionId === s.id);
      const state = computeCoverageState({ ...s, freezes: subFreezes }, targetDate);
      if (isEligibleForAttendance(state)) {
        eligibleSub = s;
        break;
      }
      if (state === 'frozen') blockingReason = 'الاشتراك مجمّد في هذا التاريخ';
      else if (state === 'expired') blockingReason = blockingReason ?? 'الاشتراك منتهي في هذا التاريخ';
      else if (state === 'scheduled') blockingReason = blockingReason ?? 'الاشتراك لم يبدأ بعد في هذا التاريخ';
    }

    if (!eligibleSub) {
      res.status(409).json({
        status: 'blocked',
        error: blockingReason ?? 'لا يوجد اشتراك ساري لهذا المشترك في هذا التاريخ.',
      });
      return;
    }

    const existing = await db
      .select()
      .from(attendance)
      .where(
        and(
          eq(attendance.tenantId, ctx.tenant.id),
          eq(attendance.branchId, eligibleSub.branchId),
          eq(attendance.memberId, member.id),
          eq(attendance.localDay, targetDate),
          eq(attendance.state, 'valid'),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      res.json({
        status: 'already_checked_in',
        message: 'تم تسجيل الحضور بالفعل في هذا التاريخ',
        visit: existing[0],
      });
      return;
    }

    const [visit] = await db
      .insert(attendance)
      .values({
        tenantId: ctx.tenant.id,
        branchId: eligibleSub.branchId,
        memberId: member.id,
        subscriptionId: eligibleSub.id,
        localDay: targetDate,
        state: 'valid',
        recordedByStaffId: ctx.staffMember.id,
      })
      .returning();

    res.status(201).json({
      status: 'checked_in',
      message: targetDate === todayCairo ? 'تم تسجيل دخول المشترك بنجاح' : `تم تسجيل الحضور ليوم ${targetDate}`,
      visit,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر تسجيل الحضور.' });
  }
});

router.post('/app/:tenant/attendance/bulk-checkin', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'recordAttendance')) {
      res.status(403).json({ error: 'تسجيل الحضور غير متاح حسب صلاحياتك.' });
      return;
    }
    const body = z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        memberIds: z.array(z.string().uuid()).min(1).max(200),
      })
      .parse(req.body);

    const todayCairo = getCairoToday();
    const targetDate = body.date ?? todayCairo;
    parseIsoDate(targetDate);
    if (targetDate > todayCairo) {
      res.status(400).json({ error: 'لا يمكن تسجيل حضور لتاريخ مستقبلي.' });
      return;
    }

    const uniqueIds = Array.from(new Set(body.memberIds));
    const [memRows, subRows, freezeRows, existingRows] = await Promise.all([
      db
        .select()
        .from(members)
        .where(and(eq(members.tenantId, ctx.tenant.id), inArray(members.id, uniqueIds))),
      db
        .select()
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.tenantId, ctx.tenant.id),
            inArray(subscriptions.memberId, uniqueIds),
            eq(subscriptions.recordState, 'valid'),
          ),
        )
        .orderBy(desc(subscriptions.endsBefore)),
      db
        .select()
        .from(subscriptionFreezes)
        .where(eq(subscriptionFreezes.tenantId, ctx.tenant.id)),
      db
        .select()
        .from(attendance)
        .where(
          and(
            eq(attendance.tenantId, ctx.tenant.id),
            inArray(attendance.memberId, uniqueIds),
            eq(attendance.localDay, targetDate),
            eq(attendance.state, 'valid'),
          ),
        ),
    ]);

    const freezesBySub = new Map<string, (typeof freezeRows)[number][]>();
    for (const f of freezeRows) {
      const list = freezesBySub.get(f.subscriptionId) ?? [];
      list.push(f);
      freezesBySub.set(f.subscriptionId, list);
    }

    const subsByMember = new Map<string, (typeof subRows)[number][]>();
    for (const s of subRows) {
      const list = subsByMember.get(s.memberId) ?? [];
      list.push(s);
      subsByMember.set(s.memberId, list);
    }

    const alreadySet = new Set(existingRows.map((r) => `${r.branchId}:${r.memberId}`));
    const toInsert: Array<{
      tenantId: string;
      branchId: string;
      memberId: string;
      subscriptionId: string;
      localDay: string;
      state: 'valid';
      recordedByStaffId: string;
    }> = [];

    let skippedCount = 0;
    for (const m of memRows) {
      if (!canAccessBranch(ctx, m.homeBranchId)) {
        skippedCount++;
        continue;
      }
      const memSubs = subsByMember.get(m.id) ?? [];
      const eligibleSub = memSubs.find((s) =>
        isEligibleForAttendance(computeCoverageState({ ...s, freezes: freezesBySub.get(s.id) ?? [] }, targetDate)),
      );
      if (!eligibleSub) {
        skippedCount++;
        continue;
      }
      const key = `${eligibleSub.branchId}:${m.id}`;
      if (alreadySet.has(key)) {
        skippedCount++;
        continue;
      }
      alreadySet.add(key);
      toInsert.push({
        tenantId: ctx.tenant.id,
        branchId: eligibleSub.branchId,
        memberId: m.id,
        subscriptionId: eligibleSub.id,
        localDay: targetDate,
        state: 'valid',
        recordedByStaffId: ctx.staffMember.id,
      });
    }

    if (toInsert.length > 0) {
      await db.insert(attendance).values(toInsert);
    }

    res.status(201).json({
      date: targetDate,
      checkedInCount: toInsert.length,
      skippedCount,
      message:
        toInsert.length > 0
          ? `تم تحضير ${toInsert.length} مشترك بنجاح ليوم ${targetDate}`
          : 'جميع المشتركين المؤهلين مسجّلون بالفعل',
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر التحضير الجماعي.' });
  }
});

router.post('/app/:tenant/attendance/mark-absent', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'recordAttendance')) {
      res.status(403).json({ error: 'تسجيل الغياب غير متاح حسب صلاحياتك.' });
      return;
    }
    const body = z
      .object({
        memberId: z.string().uuid(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        reason: z.string().max(250).optional(),
      })
      .parse(req.body);

    const todayCairo = getCairoToday();
    const targetDate = body.date ?? todayCairo;
    parseIsoDate(targetDate);
    if (targetDate > todayCairo) {
      res.status(400).json({ error: 'لا يمكن تسجيل غياب لتاريخ مستقبلي.' });
      return;
    }

    const memRows = await db
      .select()
      .from(members)
      .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.id, body.memberId)))
      .limit(1);
    if (memRows.length === 0) {
      res.status(404).json({ error: 'المشترك غير موجود.' });
      return;
    }
    const member = memRows[0];
    if (!canAccessBranch(ctx, member.homeBranchId)) {
      res.status(403).json({ error: 'غير مسموح لك بتسجيل غياب لهذا الفرع.' });
      return;
    }

    const existingValid = await db
      .select({ id: attendance.id })
      .from(attendance)
      .where(
        and(
          eq(attendance.tenantId, ctx.tenant.id),
          eq(attendance.memberId, member.id),
          eq(attendance.localDay, targetDate),
          eq(attendance.state, 'valid'),
        ),
      )
      .limit(1);
    if (existingValid.length > 0) {
      res.status(409).json({
        error: 'المشترك مسجّل حاضر بالفعل في هذا اليوم. استخدم إلغاء الحضور للتحويل إلى غياب.',
      });
      return;
    }

    const existingAbsent = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.tenantId, ctx.tenant.id),
          eq(auditEvents.entityType, 'member'),
          eq(auditEvents.entityId, member.id),
          eq(auditEvents.action, 'attendance.marked_absent'),
          sql`${auditEvents.after}->>'localDay' = ${targetDate}`,
        ),
      )
      .limit(1);

    if (existingAbsent.length > 0) {
      res.json({
        status: 'already_marked_absent',
        memberId: member.id,
        date: targetDate,
      });
      return;
    }

    await recordAudit(db, {
      tenantId: ctx.tenant.id,
      actorUserId: ctx.profile.id,
      branchId: member.homeBranchId,
      action: 'attendance.marked_absent',
      entityType: 'member',
      entityId: member.id,
      after: {
        localDay: targetDate,
        reason: body.reason?.trim() || 'تسجيل غياب من جدول الحضور',
      },
      requestId: makeRequestId(),
    });

    res.status(201).json({
      status: 'marked_absent',
      memberId: member.id,
      date: targetDate,
      message: `تم تسجيل غياب ${member.displayName} ليوم ${targetDate}`,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر تسجيل الغياب.' });
  }
});

router.post('/app/:tenant/attendance/:id/void', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'voidAttendance')) {
      res.status(403).json({ error: 'إلغاء تسجيل الحضور غير متاح حسب صلاحياتك.' });
      return;
    }
    const visitId = z.string().uuid().parse(req.params['id']);
    const body = z.object({ reason: z.string().min(3, 'اذكر سبب الإلغاء.').max(250) }).parse(req.body);

    const existingRows = await db
      .select()
      .from(attendance)
      .where(and(eq(attendance.tenantId, ctx.tenant.id), eq(attendance.id, visitId)))
      .limit(1);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'السجل غير موجود.' });
      return;
    }
    const existing = existingRows[0];
    if (!canAccessBranch(ctx, existing.branchId)) {
      res.status(403).json({ error: 'غير مسموح لك بتعديل سجل حضور لهذا الفرع.' });
      return;
    }

    const trimmedReason = body.reason.trim();
    const [updated] = await db
      .update(attendance)
      .set({ state: 'voided', voidedAt: new Date(), voidReason: trimmedReason })
      .where(and(eq(attendance.tenantId, ctx.tenant.id), eq(attendance.id, visitId)))
      .returning();

    await recordAudit(db, {
      tenantId: ctx.tenant.id,
      actorUserId: ctx.profile.id,
      branchId: updated.branchId,
      action: 'attendance.marked_absent',
      entityType: 'member',
      entityId: updated.memberId,
      after: {
        localDay: updated.localDay,
        reason: trimmedReason,
        voidedVisitId: updated.id,
      },
      requestId: makeRequestId(),
    });

    res.json({ visit: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر إلغاء سجل الحضور.' });
  }
});

// -----------------------------------------------------------------------------
// Reports
// -----------------------------------------------------------------------------
router.get('/app/:tenant/reports', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'viewFinancials')) {
      res.status(403).json({ error: 'التقارير المالية غير متاحة حسب صلاحياتك.' });
      return;
    }
    const today = getCairoToday();
    const from = req.query['from'] ? String(req.query['from']) : addDays(today, -30);
    const to = req.query['to'] ? String(req.query['to']) : today;

    const fromUtc = cairoLocalDayStartUtc(from);
    const toUtc = cairoLocalDayStartUtc(addDays(to, 1));

    const allPays = await db
      .select()
      .from(payments)
      .where(eq(payments.tenantId, ctx.tenant.id));
    const allRefunds = await db
      .select()
      .from(paymentRefunds)
      .where(eq(paymentRefunds.tenantId, ctx.tenant.id));
    const allSubs = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.recordState, 'valid')));
    const allVisits = await db
      .select()
      .from(attendance)
      .where(
        and(
          eq(attendance.tenantId, ctx.tenant.id),
          eq(attendance.state, 'valid'),
          gte(attendance.localDay, from),
          lte(attendance.localDay, to),
        ),
      );

    const grossCollected = allPays
      .filter((p) => p.paidAt >= fromUtc && p.paidAt < toUtc)
      .reduce((acc, p) => acc + p.amountCents, 0n);
    const totalRefunded = allRefunds
      .filter((r) => r.refundedAt >= fromUtc && r.refundedAt < toUtc)
      .reduce((acc, r) => acc + r.amountCents, 0n);

    const periodSubs = allSubs.filter((s) => s.startsOn >= from && s.startsOn <= to);
    const billedTotal = periodSubs.reduce((acc, s) => acc + (s.grossCents - s.discountCents), 0n);
    const newSubsCount = periodSubs.filter((s) => !s.renewedFromId).length;
    const renewedSubsCount = periodSubs.filter((s) => Boolean(s.renewedFromId)).length;

    const byMethod = new Map<string, bigint>();
    for (const p of allPays) {
      if (p.paidAt < fromUtc || p.paidAt >= toUtc) continue;
      byMethod.set(p.method, (byMethod.get(p.method) ?? 0n) + p.amountCents);
    }

    res.json({
      range: { from, to, currency: 'EGP', dateBasis: 'تاريخ القاهرة المحلي' },
      summary: {
        grossCollectedCents: grossCollected.toString(),
        totalRefundedCents: totalRefunded.toString(),
        netCashInflowCents: (grossCollected - totalRefunded).toString(),
        billedTotalCents: billedTotal.toString(),
        newSubsCount,
        renewedSubsCount,
        totalVisits: allVisits.length,
      },
      paymentMethods: Array.from(byMethod.entries()).map(([method, cents]) => ({
        method,
        label: PAYMENT_METHOD_LABELS[method] ?? method,
        amountEgp: Number(cents / 100n),
        amountCents: cents.toString(),
      })),
    });
  } catch (err) {
    res.status(500).json({ error: 'تعذر تحميل التقرير.' });
  }
});

// -----------------------------------------------------------------------------
// Notifications Bell & Automatic Expiring-Subscription Alerts
// -----------------------------------------------------------------------------
const notificationSyncLastRun = new Map<string, number>();
const NOTIFICATION_SYNC_THROTTLE_MS = 2 * 60 * 1000; // 2 minutes per tenant

function formatDaysLeftArabic(daysLeft: number): string {
  if (daysLeft <= 0) return 'هيخلص النهارده!';
  if (daysLeft === 1) return 'هيخلص بكرة';
  if (daysLeft === 2) return 'هيخلص خلال يومين';
  return `هيخلص خلال ${daysLeft} أيام`;
}

export async function syncExpiringNotificationsForTenant(
  tenantId: string,
  options?: { force?: boolean },
): Promise<{ created: number; expiringCount: number }> {
  const nowMs = Date.now();
  const lastRun = notificationSyncLastRun.get(tenantId) ?? 0;
  if (!options?.force && nowMs - lastRun < NOTIFICATION_SYNC_THROTTLE_MS) {
    return { created: 0, expiringCount: 0 };
  }
  notificationSyncLastRun.set(tenantId, nowMs);

  const today = getCairoToday();
  const [memberRows, subRows, freezeRows, supervisorRows, grantRows, prefRows] = await Promise.all([
    db
      .select({
        id: members.id,
        displayName: members.displayName,
        homeBranchId: members.homeBranchId,
        state: members.state,
      })
      .from(members)
      .where(and(eq(members.tenantId, tenantId), eq(members.state, 'active'))),
    db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.tenantId, tenantId), eq(subscriptions.recordState, 'valid'))),
    db
      .select()
      .from(subscriptionFreezes)
      .where(eq(subscriptionFreezes.tenantId, tenantId)),
    db
      .select({
        staffId: staff.id,
        userId: staff.userId,
        role: staff.role,
        permissions: staff.permissions,
      })
      .from(staff)
      .where(
        and(
          eq(staff.tenantId, tenantId),
          eq(staff.state, 'active'),
        ),
      ),
    db
      .select({
        staffId: staffBranchGrants.staffId,
        branchId: staffBranchGrants.branchId,
      })
      .from(staffBranchGrants)
      .where(eq(staffBranchGrants.tenantId, tenantId)),
    db
      .select({
        userId: notificationPreferences.userId,
        kind: notificationPreferences.kind,
        inAppEnabled: notificationPreferences.inAppEnabled,
      })
      .from(notificationPreferences)
      .where(eq(notificationPreferences.tenantId, tenantId)),
  ]);

  if (supervisorRows.length === 0 || memberRows.length === 0 || subRows.length === 0) {
    return { created: 0, expiringCount: 0 };
  }

  const freezesBySub = new Map<string, typeof freezeRows>();
  for (const f of freezeRows) {
    const arr = freezesBySub.get(f.subscriptionId) ?? [];
    arr.push(f);
    freezesBySub.set(f.subscriptionId, arr);
  }

  // Latest valid subscription per active member (so renewed members never trigger stale alerts)
  const latestSubByMember = new Map<string, (typeof subRows)[number]>();
  for (const s of subRows) {
    const prev = latestSubByMember.get(s.memberId);
    if (!prev || s.endsBefore > prev.endsBefore) {
      latestSubByMember.set(s.memberId, s);
    }
  }

  const grantsByStaff = new Map<string, Set<string>>();
  for (const g of grantRows) {
    let set = grantsByStaff.get(g.staffId);
    if (!set) {
      set = new Set();
      grantsByStaff.set(g.staffId, set);
    }
    set.add(g.branchId);
  }

  const disabledPref = new Set<string>();
  for (const p of prefRows) {
    if (!p.inAppEnabled) disabledPref.add(`${p.userId}:${p.kind}`);
  }

  let created = 0;
  let expiringCount = 0;

  for (const m of memberRows) {
    const latest = latestSubByMember.get(m.id);
    if (!latest) continue;
    const state = computeCoverageState({ ...latest, freezes: freezesBySub.get(latest.id) }, today);
    if (state !== 'expiring' && state !== 'expired') continue;

    const lastDay = inclusiveEndDate(latest.endsBefore);
    if (state === 'expired') {
      const daysAgo = diffDays(lastDay, today);
      if (daysAgo > 3) continue; // Avoid spamming old expired memberships
    } else {
      expiringCount++;
    }

    const daysLeft = diffDays(today, lastDay);
    const dedupeKey = `${state}:${latest.id}:${today}`;
    const title =
      state === 'expiring'
        ? `اشتراك ${m.displayName} ${formatDaysLeftArabic(daysLeft)}`
        : `اشتراك ${m.displayName} انتهى`;
    const body = `الباقة: ${latest.planNameSnapshot} · آخر يوم: ${formatArabicDate(lastDay)}`;

    let notifId: string | undefined;
    const inserted = await db
      .insert(notifications)
      .values({
        tenantId,
        kind: state,
        branchId: latest.branchId,
        memberId: m.id,
        subscriptionId: latest.id,
        title,
        body,
        dedupeKey,
      })
      .onConflictDoNothing()
      .returning({ id: notifications.id });

    if (inserted.length > 0) {
      notifId = inserted[0].id;
      created++;
    } else {
      const existing = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.tenantId, tenantId), eq(notifications.dedupeKey, dedupeKey)))
        .limit(1);
      notifId = existing[0]?.id;
    }

    if (!notifId) continue;

    // Fan out receipts to active staff with viewNotifications permission (owner + branch-granted staff)
    const recipients = supervisorRows.filter((sup) => {
      if (disabledPref.has(`${sup.userId}:${state}`)) return false;
      if (sup.role === 'owner') return true;
      const perms = resolveStaffPermissions(sup.role, sup.permissions);
      if (!perms.viewNotifications) return false;
      return grantsByStaff.get(sup.staffId)?.has(latest.branchId) ?? false;
    });

    if (recipients.length > 0) {
      await db
        .insert(notificationReceipts)
        .values(
          recipients.map((sup) => ({
            tenantId,
            notificationId: notifId!,
            userId: sup.userId,
            channel: 'in_app',
            state: 'sent' as const,
            sentAt: new Date(),
          })),
        )
        .onConflictDoNothing();
    }
  }

  return { created, expiringCount };
}

export async function syncExpiringNotificationsAllTenants(): Promise<void> {
  try {
    const activeTenants = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(isNull(tenants.archivedAt));
    for (const t of activeTenants) {
      try {
        await syncExpiringNotificationsForTenant(t.id, { force: true });
      } catch (err) {
        console.error('Expiring notification sync failed for tenant:', t.id, err);
      }
    }
  } catch (err) {
    console.error('Global expiring notification sweep failed:', err);
  }
}

router.get('/app/:tenant/notifications', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (hasPermission(ctx, 'viewNotifications')) {
      try {
        await syncExpiringNotificationsForTenant(ctx.tenant.id);
      } catch {
        // Non-blocking: still return existing notifications
      }
    }

    if (!hasPermission(ctx, 'viewNotifications')) {
      res.json({ notifications: [], unreadCount: 0, expiringUnreadCount: 0 });
      return;
    }

    const kindFilter = String(req.query['kind'] ?? '').trim();
    const conditions = [
      eq(notificationReceipts.tenantId, ctx.tenant.id),
      eq(notificationReceipts.userId, ctx.profile.id),
      eq(notificationReceipts.channel, 'in_app'),
    ];
    if (kindFilter === 'expiring' || kindFilter === 'expired' || kindFilter === 'payment_due' || kindFilter === 'system') {
      conditions.push(eq(notifications.kind, kindFilter));
    }

    const rows = await db
      .select({
        notificationId: notifications.id,
        kind: notifications.kind,
        title: notifications.title,
        body: notifications.body,
        memberId: notifications.memberId,
        subscriptionId: notifications.subscriptionId,
        branchId: notifications.branchId,
        createdAt: notifications.createdAt,
        readAt: notificationReceipts.readAt,
        memberPhone: members.phoneE164,
        memberName: members.displayName,
      })
      .from(notificationReceipts)
      .innerJoin(
        notifications,
        and(eq(notifications.tenantId, notificationReceipts.tenantId), eq(notifications.id, notificationReceipts.notificationId)),
      )
      .leftJoin(
        members,
        and(eq(members.tenantId, notifications.tenantId), eq(members.id, notifications.memberId)),
      )
      .where(and(...conditions))
      .orderBy(desc(notifications.createdAt))
      .limit(100);

    const sanitizedRows = rows.map((r) => ({
      ...r,
      memberPhone: hasPermission(ctx, 'viewMemberContacts') ? r.memberPhone : null,
    }));

    const unreadCount = sanitizedRows.filter((r) => !r.readAt).length;
    const expiringUnreadCount = sanitizedRows.filter((r) => !r.readAt && r.kind === 'expiring').length;
    res.json({ notifications: sanitizedRows, unreadCount, expiringUnreadCount });
  } catch (err) {
    res.status(500).json({ error: 'تعذر تحميل الإشعارات.' });
  }
});

router.post('/app/:tenant/notifications/:id/read', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'viewNotifications')) {
      res.status(403).json({ error: 'صفحة الإشعارات مش متاحة حسب صلاحياتك.' });
      return;
    }
    const notificationId = z.string().uuid().parse(req.params['id']);
    await db
      .update(notificationReceipts)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notificationReceipts.tenantId, ctx.tenant.id),
          eq(notificationReceipts.notificationId, notificationId),
          eq(notificationReceipts.userId, ctx.profile.id),
          eq(notificationReceipts.channel, 'in_app'),
          isNull(notificationReceipts.readAt),
        ),
      );
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر تحديث حالة الإشعار.' });
  }
});

router.post('/app/:tenant/notifications/read-all', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (!hasPermission(ctx, 'viewNotifications')) {
    res.status(403).json({ error: 'صفحة الإشعارات مش متاحة حسب صلاحياتك.' });
    return;
  }
  await db
    .update(notificationReceipts)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notificationReceipts.tenantId, ctx.tenant.id),
        eq(notificationReceipts.userId, ctx.profile.id),
        isNull(notificationReceipts.readAt),
      ),
    );
  res.json({ ok: true });
});

router.post('/app/:tenant/notifications/generate', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  try {
    const ctx = req.tenantCtx!;
    if (!hasPermission(ctx, 'viewNotifications')) {
      res.status(403).json({ error: 'مش مسموح لك تفحص أو تنشئ إشعارات حسب صلاحياتك.' });
      return;
    }
    const result = await syncExpiringNotificationsForTenant(ctx.tenant.id, { force: true });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'تعذر فحص وتحديث الإشعارات.' });
  }
});

// -----------------------------------------------------------------------------
// Settings: Gym, Branches, Staff & Invites, Notification Prefs
// -----------------------------------------------------------------------------
router.patch('/app/:tenant/settings/gym', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (ctx.staffMember.role !== 'owner') {
    res.status(403).json({ error: 'تعديل إعدادات النادي متاح للمالك فقط.' });
    return;
  }
  try {
    const body = z
      .object({
        name: z.string().min(2).max(120).optional(),
        phone: z.string().max(30).optional().nullable(),
        address: z.string().max(250).optional().nullable(),
      })
      .parse(req.body);
    const [updated] = await db
      .update(tenants)
      .set({
        name: body.name?.trim() ?? ctx.tenant.name,
        phoneE164: body.phone !== undefined ? (body.phone ? normalizePhoneE164(body.phone) : null) : ctx.tenant.phoneE164,
        address: body.address !== undefined ? body.address?.trim() || null : ctx.tenant.address,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, ctx.tenant.id))
      .returning();
    res.json({ tenant: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر حفظ الإعدادات.' });
  }
});

router.post('/app/:tenant/branches', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (ctx.staffMember.role !== 'owner') {
    res.status(403).json({ error: 'إدارة الفروع متاحة للمالك فقط.' });
    return;
  }
  try {
    const body = z
      .object({
        name: z.string().min(2).max(120),
        address: z.string().max(250).optional().nullable(),
      })
      .parse(req.body);
    const slug = slugifyGymName(body.name);
    const [branch] = await db
      .insert(branches)
      .values({
        tenantId: ctx.tenant.id,
        name: body.name.trim(),
        slug,
        address: body.address?.trim() || null,
      })
      .returning();
    res.status(201).json({ branch });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر إضافة الفرع.' });
  }
});

const SESSION_TYPE_VALUES = ['personal', 'group', 'cardio', 'strength', 'assessment', 'other'] as const;
const SESSION_STATUS_VALUES = ['scheduled', 'completed', 'cancelled'] as const;

function formatMinuteLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

router.get('/app/:tenant/staff/schedule', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  try {
    const rawDate = String(req.query['date'] ?? '').trim();
    const sessionDate = rawDate && parseIsoDate(rawDate) ? rawDate : getCairoToday();
    const branchIdFilter = String(req.query['branchId'] ?? '').trim();
    const trainerIdFilter = String(req.query['trainerId'] ?? '').trim();

    const isOwner = ctx.staffMember.role === 'owner';
    const isTrainer = ctx.staffMember.role === 'trainer';
    const canViewAllSchedules = isOwner || hasPermission(ctx, 'viewAllSchedules');
    const canManageAllSessions = isOwner || hasPermission(ctx, 'manageAllSessions');
    const canManageOwnSessions = canManageAllSessions || hasPermission(ctx, 'manageOwnSessions');

    const [staffRows, branchRows, grantRows] = await Promise.all([
      db
        .select({
          id: staff.id,
          role: staff.role,
          state: staff.state,
          displayName: profiles.displayName,
          email: profiles.email,
        })
        .from(staff)
        .innerJoin(profiles, eq(profiles.id, staff.userId))
        .where(
          and(
            eq(staff.tenantId, ctx.tenant.id),
            eq(staff.state, 'active'),
            inArray(staff.role, ['trainer', 'owner']),
          ),
        )
        .orderBy(asc(staff.createdAt)),
      db
        .select({ id: branches.id, name: branches.name })
        .from(branches)
        .where(and(eq(branches.tenantId, ctx.tenant.id), isNull(branches.archivedAt)))
        .orderBy(asc(branches.createdAt)),
      db
        .select({ staffId: staffBranchGrants.staffId, branchId: staffBranchGrants.branchId })
        .from(staffBranchGrants)
        .where(eq(staffBranchGrants.tenantId, ctx.tenant.id)),
    ]);

    const visibleBranches = isOwner
      ? branchRows
      : branchRows.filter((b) => ctx.grantedBranchIds.includes(b.id));
    const branchNameMap = new Map(branchRows.map((b) => [b.id, b.name]));

    // Trainers first, then owners (so owners who coach on the floor can also be scheduled)
    const sortedTrainers = [...staffRows]
      .sort((a, b) => {
        if (a.role === b.role) return a.displayName.localeCompare(b.displayName, 'ar');
        return a.role === 'trainer' ? -1 : 1;
      })
      .filter((t) => (canViewAllSchedules ? true : t.id === ctx.staffMember.id))
      .map((t) => {
        const bIds =
          t.role === 'owner'
            ? branchRows.map((b) => b.id)
            : grantRows.filter((g) => g.staffId === t.id).map((g) => g.branchId);
        return {
          ...t,
          branchIds: bIds,
          branchNames: bIds.map((id) => branchNameMap.get(id)).filter(Boolean) as string[],
        };
      });

    const filteredTrainers =
      branchIdFilter && z.string().uuid().safeParse(branchIdFilter).success
        ? sortedTrainers.filter((t) => t.role === 'owner' || t.branchIds.includes(branchIdFilter))
        : sortedTrainers;

    if (!isOwner && ctx.grantedBranchIds.length === 0) {
      res.json({
        date: sessionDate,
        canManage: false,
        canToggleOwnStatus: canManageOwnSessions,
        trainers: filteredTrainers,
        branches: [],
        sessions: [],
        summary: { total: 0, scheduled: 0, completed: 0, cancelled: 0, totalBooked: 0, totalCapacity: 0, totalMinutes: 0 },
      });
      return;
    }

    const conditions = [
      eq(trainerSessions.tenantId, ctx.tenant.id),
      eq(trainerSessions.sessionDate, sessionDate),
    ];

    if (!canViewAllSchedules) {
      conditions.push(eq(trainerSessions.trainerStaffId, ctx.staffMember.id));
    } else if (trainerIdFilter && z.string().uuid().safeParse(trainerIdFilter).success) {
      conditions.push(eq(trainerSessions.trainerStaffId, trainerIdFilter));
    }

    if (branchIdFilter && z.string().uuid().safeParse(branchIdFilter).success) {
      if (!isOwner && !ctx.grantedBranchIds.includes(branchIdFilter)) {
        res.status(403).json({ error: 'مش مسموح لك تشوف الفرع ده.' });
        return;
      }
      conditions.push(eq(trainerSessions.branchId, branchIdFilter));
    } else if (!isOwner) {
      conditions.push(inArray(trainerSessions.branchId, ctx.grantedBranchIds));
    }

    const sessionRows = await db
      .select({
        id: trainerSessions.id,
        branchId: trainerSessions.branchId,
        trainerStaffId: trainerSessions.trainerStaffId,
        title: trainerSessions.title,
        sessionType: trainerSessions.sessionType,
        sessionDate: trainerSessions.sessionDate,
        startMinute: trainerSessions.startMinute,
        endMinute: trainerSessions.endMinute,
        capacity: trainerSessions.capacity,
        bookedCount: trainerSessions.bookedCount,
        room: trainerSessions.room,
        status: trainerSessions.status,
        notes: trainerSessions.notes,
        createdAt: trainerSessions.createdAt,
        updatedAt: trainerSessions.updatedAt,
      })
      .from(trainerSessions)
      .where(and(...conditions))
      .orderBy(asc(trainerSessions.startMinute), asc(trainerSessions.createdAt));

    const trainerMap = new Map(sortedTrainers.map((t) => [t.id, t]));
    const sessions = sessionRows.map((s) => ({
      ...s,
      branchName: branchNameMap.get(s.branchId) ?? 'الفرع الرئيسي',
      trainerName: trainerMap.get(s.trainerStaffId)?.displayName ?? 'مدرب',
      trainerRole: trainerMap.get(s.trainerStaffId)?.role ?? 'trainer',
    }));

    const summary = {
      total: sessions.length,
      scheduled: sessions.filter((s) => s.status === 'scheduled').length,
      completed: sessions.filter((s) => s.status === 'completed').length,
      cancelled: sessions.filter((s) => s.status === 'cancelled').length,
      totalBooked: sessions.filter((s) => s.status !== 'cancelled').reduce((acc, s) => acc + s.bookedCount, 0),
      totalCapacity: sessions.filter((s) => s.status !== 'cancelled').reduce((acc, s) => acc + s.capacity, 0),
      totalMinutes: sessions
        .filter((s) => s.status !== 'cancelled')
        .reduce((acc, s) => acc + (s.endMinute - s.startMinute), 0),
    };

    res.json({
      date: sessionDate,
      canManage: canManageAllSessions,
      canToggleOwnStatus: canManageOwnSessions,
      isTrainer,
      trainers: filteredTrainers,
      branches: visibleBranches,
      sessions,
      summary,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'معرفناش نحمّل جدول الحصص.' });
  }
});

router.post('/app/:tenant/staff/sessions', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  const canManageAll = hasPermission(ctx, 'manageAllSessions');
  const canManageOwn = hasPermission(ctx, 'manageOwnSessions');
  if (!canManageAll && !canManageOwn) {
    res.status(403).json({ error: 'إضافة الحصص غير متاحة حسب صلاحياتك.' });
    return;
  }
  try {
    const body = z
      .object({
        trainerStaffId: z.string().uuid('اختار مدرب.'),
        branchId: z.string().uuid('اختار فرع.'),
        title: z.string().trim().min(2, 'اكتب اسم الحصة.').max(120),
        sessionType: z.enum(SESSION_TYPE_VALUES).default('personal'),
        sessionDate: z.string().refine((v) => Boolean(parseIsoDate(v)), 'تاريخ الحصة غير صحيح.'),
        startMinute: z.number().int().min(0).max(1439),
        endMinute: z.number().int().min(1).max(1440),
        capacity: z.number().int().min(1).max(200).default(1),
        bookedCount: z.number().int().min(0).max(200).default(0),
        room: z.string().trim().max(80).optional().nullable(),
        notes: z.string().trim().max(500).optional().nullable(),
        status: z.enum(SESSION_STATUS_VALUES).default('scheduled'),
      })
      .parse(req.body);

    if (!canManageAll && body.trainerStaffId !== ctx.staffMember.id) {
      res.status(403).json({ error: 'تقدر تضيف حصص لنفسك بس حسب صلاحياتك.' });
      return;
    }
    if (!canAccessBranch(ctx, body.branchId)) {
      res.status(403).json({ error: 'مش مسموح لك تضيف حصص للفرع ده.' });
      return;
    }
    if (body.endMinute <= body.startMinute) {
      res.status(400).json({ error: 'وقت نهاية الحصة لازم يكون بعد وقت البداية.' });
      return;
    }
    if (body.bookedCount > body.capacity) {
      res.status(400).json({ error: 'عدد المحجوزين مينفعش يزيد عن سعة الحصة.' });
      return;
    }

    const [trainerRows, branchRows] = await Promise.all([
      db
        .select({ id: staff.id, state: staff.state, role: staff.role })
        .from(staff)
        .where(and(eq(staff.tenantId, ctx.tenant.id), eq(staff.id, body.trainerStaffId)))
        .limit(1),
      db
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.tenantId, ctx.tenant.id), eq(branches.id, body.branchId)))
        .limit(1),
    ]);

    if (trainerRows.length === 0 || trainerRows[0].state !== 'active') {
      res.status(400).json({ error: 'المدرب المختار مش متاح أو موقوف.' });
      return;
    }
    if (branchRows.length === 0) {
      res.status(400).json({ error: 'الفرع المختار غير موجود.' });
      return;
    }

    if (body.status !== 'cancelled') {
      const overlaps = await db
        .select({
          id: trainerSessions.id,
          title: trainerSessions.title,
          startMinute: trainerSessions.startMinute,
          endMinute: trainerSessions.endMinute,
        })
        .from(trainerSessions)
        .where(
          and(
            eq(trainerSessions.tenantId, ctx.tenant.id),
            eq(trainerSessions.trainerStaffId, body.trainerStaffId),
            eq(trainerSessions.sessionDate, body.sessionDate),
            ne(trainerSessions.status, 'cancelled'),
            sql`${trainerSessions.startMinute} < ${body.endMinute} AND ${trainerSessions.endMinute} > ${body.startMinute}`,
          ),
        )
        .limit(1);

      if (overlaps.length > 0) {
        const o = overlaps[0];
        res.status(409).json({
          error: `المدرب ده عنده حصة متعارضة في نفس الوقت: «${o.title}» (${formatMinuteLabel(o.startMinute)} - ${formatMinuteLabel(o.endMinute)}).`,
        });
        return;
      }
    }

    const [created] = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(trainerSessions)
        .values({
          tenantId: ctx.tenant.id,
          branchId: body.branchId,
          trainerStaffId: body.trainerStaffId,
          title: body.title,
          sessionType: body.sessionType,
          sessionDate: body.sessionDate,
          startMinute: body.startMinute,
          endMinute: body.endMinute,
          capacity: body.capacity,
          bookedCount: body.bookedCount,
          room: body.room ? body.room.trim() : null,
          status: body.status,
          notes: body.notes ? body.notes.trim() : null,
          createdByStaffId: ctx.staffMember.id,
        })
        .returning();

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        action: 'trainer_session.created',
        entityType: 'trainer_session',
        entityId: inserted[0].id,
        after: {
          title: inserted[0].title,
          sessionDate: inserted[0].sessionDate,
          startMinute: inserted[0].startMinute,
          endMinute: inserted[0].endMinute,
        },
        requestId: makeRequestId(),
      });

      return inserted;
    });

    res.status(201).json({ session: created });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'معرفناش نضيف الحصة.' });
  }
});

router.patch('/app/:tenant/staff/sessions/:id', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  const canManageAll = hasPermission(ctx, 'manageAllSessions');
  const canManageOwn = hasPermission(ctx, 'manageOwnSessions');
  if (!canManageAll && !canManageOwn) {
    res.status(403).json({ error: 'تعديل الحصص غير متاح حسب صلاحياتك.' });
    return;
  }

  try {
    const sessionId = z.string().uuid().parse(req.params['id']);
    const existingRows = await db
      .select()
      .from(trainerSessions)
      .where(and(eq(trainerSessions.tenantId, ctx.tenant.id), eq(trainerSessions.id, sessionId)))
      .limit(1);

    if (existingRows.length === 0) {
      res.status(404).json({ error: 'الحصة دي مش موجودة.' });
      return;
    }
    const existing = existingRows[0];

    if (!canAccessBranch(ctx, existing.branchId)) {
      res.status(403).json({ error: 'مش مسموح لك تعدّل حصص الفرع ده.' });
      return;
    }
    if (!canManageAll && existing.trainerStaffId !== ctx.staffMember.id) {
      res.status(403).json({ error: 'تقدر تعدّل حالة حصصك انت بس.' });
      return;
    }

    const body = z
      .object({
        trainerStaffId: z.string().uuid().optional(),
        branchId: z.string().uuid().optional(),
        title: z.string().trim().min(2).max(120).optional(),
        sessionType: z.enum(SESSION_TYPE_VALUES).optional(),
        sessionDate: z.string().refine((v) => Boolean(parseIsoDate(v)), 'تاريخ غير صحيح.').optional(),
        startMinute: z.number().int().min(0).max(1439).optional(),
        endMinute: z.number().int().min(1).max(1440).optional(),
        capacity: z.number().int().min(1).max(200).optional(),
        bookedCount: z.number().int().min(0).max(200).optional(),
        room: z.string().trim().max(80).optional().nullable(),
        notes: z.string().trim().max(500).optional().nullable(),
        status: z.enum(SESSION_STATUS_VALUES).optional(),
      })
      .parse(req.body);

    const nextTrainerId = canManageAll && body.trainerStaffId ? body.trainerStaffId : existing.trainerStaffId;
    const nextBranchId = canManageAll && body.branchId ? body.branchId : existing.branchId;
    const nextDate = canManageAll && body.sessionDate ? body.sessionDate : existing.sessionDate;
    const nextStart = canManageAll && body.startMinute !== undefined ? body.startMinute : existing.startMinute;
    const nextEnd = canManageAll && body.endMinute !== undefined ? body.endMinute : existing.endMinute;
    const nextCapacity = canManageAll && body.capacity !== undefined ? body.capacity : existing.capacity;
    const nextBooked =
      body.bookedCount !== undefined ? Math.min(body.bookedCount, nextCapacity) : Math.min(existing.bookedCount, nextCapacity);
    const nextStatus = body.status ?? existing.status;

    if (nextEnd <= nextStart) {
      res.status(400).json({ error: 'وقت نهاية الحصة لازم يكون بعد وقت البداية.' });
      return;
    }

    if (canManageAll && body.trainerStaffId && body.trainerStaffId !== existing.trainerStaffId) {
      const tr = await db
        .select({ id: staff.id, state: staff.state })
        .from(staff)
        .where(and(eq(staff.tenantId, ctx.tenant.id), eq(staff.id, body.trainerStaffId)))
        .limit(1);
      if (tr.length === 0 || tr[0].state !== 'active') {
        res.status(400).json({ error: 'المدرب المختار مش متاح أو موقوف.' });
        return;
      }
    }

    if (canManageAll && body.branchId && body.branchId !== existing.branchId) {
      if (!canAccessBranch(ctx, body.branchId)) {
        res.status(403).json({ error: 'مش مسموح لك تنقل الحصة للفرع ده.' });
        return;
      }
      const br = await db
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.tenantId, ctx.tenant.id), eq(branches.id, body.branchId)))
        .limit(1);
      if (br.length === 0) {
        res.status(400).json({ error: 'الفرع المختار غير موجود.' });
        return;
      }
    }

    if (nextStatus !== 'cancelled') {
      const overlaps = await db
        .select({
          id: trainerSessions.id,
          title: trainerSessions.title,
          startMinute: trainerSessions.startMinute,
          endMinute: trainerSessions.endMinute,
        })
        .from(trainerSessions)
        .where(
          and(
            eq(trainerSessions.tenantId, ctx.tenant.id),
            eq(trainerSessions.trainerStaffId, nextTrainerId),
            eq(trainerSessions.sessionDate, nextDate),
            ne(trainerSessions.id, sessionId),
            ne(trainerSessions.status, 'cancelled'),
            sql`${trainerSessions.startMinute} < ${nextEnd} AND ${trainerSessions.endMinute} > ${nextStart}`,
          ),
        )
        .limit(1);

      if (overlaps.length > 0) {
        const o = overlaps[0];
        res.status(409).json({
          error: `الوقت ده متعارض مع حصة «${o.title}» (${formatMinuteLabel(o.startMinute)} - ${formatMinuteLabel(o.endMinute)}).`,
        });
        return;
      }
    }

    const [updated] = await db.transaction(async (tx) => {
      const rows = await tx
        .update(trainerSessions)
        .set({
          trainerStaffId: nextTrainerId,
          branchId: nextBranchId,
          sessionDate: nextDate,
          startMinute: nextStart,
          endMinute: nextEnd,
          capacity: nextCapacity,
          bookedCount: nextBooked,
          status: nextStatus,
          ...(canManageAll && body.title !== undefined ? { title: body.title } : {}),
          ...(canManageAll && body.sessionType !== undefined ? { sessionType: body.sessionType } : {}),
          ...(canManageAll && body.room !== undefined ? { room: body.room ? body.room.trim() : null } : {}),
          ...(canManageAll && body.notes !== undefined ? { notes: body.notes ? body.notes.trim() : null } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(trainerSessions.tenantId, ctx.tenant.id), eq(trainerSessions.id, sessionId)))
        .returning();

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        action: 'trainer_session.updated',
        entityType: 'trainer_session',
        entityId: sessionId,
        after: {
          title: rows[0].title,
          status: rows[0].status,
          startMinute: rows[0].startMinute,
          endMinute: rows[0].endMinute,
          bookedCount: rows[0].bookedCount,
        },
        requestId: makeRequestId(),
      });

      return rows;
    });

    res.json({ session: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'معرفناش نعدّل الحصة.' });
  }
});

router.delete('/app/:tenant/staff/sessions/:id', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (!hasPermission(ctx, 'manageAllSessions')) {
    res.status(403).json({ error: 'حذف الحصص غير متاح حسب صلاحياتك.' });
    return;
  }
  try {
    const sessionId = z.string().uuid().parse(req.params['id']);
    const existingRows = await db
      .select({ id: trainerSessions.id, branchId: trainerSessions.branchId })
      .from(trainerSessions)
      .where(and(eq(trainerSessions.tenantId, ctx.tenant.id), eq(trainerSessions.id, sessionId)))
      .limit(1);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'الحصة دي مش موجودة.' });
      return;
    }
    if (!canAccessBranch(ctx, existingRows[0].branchId)) {
      res.status(403).json({ error: 'مش مسموح لك تحذف حصص الفرع ده.' });
      return;
    }
    const deleted = await db.transaction(async (tx) => {
      const rows = await tx
        .delete(trainerSessions)
        .where(and(eq(trainerSessions.tenantId, ctx.tenant.id), eq(trainerSessions.id, sessionId)))
        .returning();
      if (rows.length > 0) {
        await recordAudit(tx, {
          tenantId: ctx.tenant.id,
          actorUserId: ctx.profile.id,
          action: 'trainer_session.deleted',
          entityType: 'trainer_session',
          entityId: sessionId,
          before: { title: rows[0].title, sessionDate: rows[0].sessionDate },
          requestId: makeRequestId(),
        });
      }
      return rows;
    });

    if (deleted.length === 0) {
      res.status(404).json({ error: 'الحصة دي مش موجودة.' });
      return;
    }

    res.json({ deleted: true });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'معرفناش نحذف الحصة.' });
  }
});

router.get('/app/:tenant/staff', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (ctx.staffMember.role !== 'owner') {
    res.status(403).json({ error: 'إدارة المدربين والفريق متاحة لصاحب الجيم بس.' });
    return;
  }

  const [staffRows, branchRows, grantRows, inviteRows, inviteBranchRows] = await Promise.all([
    db
      .select({
        id: staff.id,
        role: staff.role,
        state: staff.state,
        permissions: staff.permissions,
        userId: profiles.id,
        displayName: profiles.displayName,
        email: profiles.email,
        phone: profiles.phoneE164,
        createdAt: staff.createdAt,
      })
      .from(staff)
      .innerJoin(profiles, eq(profiles.id, staff.userId))
      .where(eq(staff.tenantId, ctx.tenant.id))
      .orderBy(asc(staff.createdAt)),
    db
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(and(eq(branches.tenantId, ctx.tenant.id), isNull(branches.archivedAt))),
    db
      .select({ staffId: staffBranchGrants.staffId, branchId: staffBranchGrants.branchId })
      .from(staffBranchGrants)
      .where(eq(staffBranchGrants.tenantId, ctx.tenant.id)),
    db
      .select()
      .from(staffInvites)
      .where(and(eq(staffInvites.tenantId, ctx.tenant.id), isNull(staffInvites.revokedAt), isNull(staffInvites.acceptedAt)))
      .orderBy(desc(staffInvites.createdAt)),
    db
      .select({ inviteId: staffInviteBranches.inviteId, branchId: staffInviteBranches.branchId })
      .from(staffInviteBranches)
      .where(eq(staffInviteBranches.tenantId, ctx.tenant.id)),
  ]);

  const branchNameMap = new Map(branchRows.map((b) => [b.id, b.name]));
  const staffList = staffRows.map((s) => {
    const bIds =
      s.role === 'owner'
        ? branchRows.map((b) => b.id)
        : grantRows.filter((g) => g.staffId === s.id).map((g) => g.branchId);
    return {
      ...s,
      permissions: resolveStaffPermissions(s.role, s.permissions),
      branchIds: bIds,
      branchNames: bIds.map((id) => branchNameMap.get(id)).filter(Boolean),
    };
  });

  const invites = inviteRows.map((inv) => {
    const bIds = inviteBranchRows.filter((g) => g.inviteId === inv.id).map((g) => g.branchId);
    return {
      ...inv,
      permissions: resolveStaffPermissions(inv.role, inv.permissions),
      expired: new Date(inv.expiresAt).getTime() < Date.now(),
      branchIds: bIds,
      branchNames: bIds.map((id) => branchNameMap.get(id)).filter(Boolean),
    };
  });

  const counts = {
    all: staffList.length,
    trainers: staffList.filter((s) => s.role === 'trainer').length,
    receptionists: staffList.filter((s) => s.role === 'receptionist').length,
    owners: staffList.filter((s) => s.role === 'owner').length,
    pendingInvites: invites.filter((i) => !i.expired).length,
  };

  res.json({ staff: staffList, invites, branches: branchRows, counts });
});

router.post('/app/:tenant/staff/invite', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (ctx.staffMember.role !== 'owner') {
    res.status(403).json({ error: 'إضافة مدربين أو موظفين متاحة لصاحب الجيم بس.' });
    return;
  }
  try {
    const body = z
      .object({
        email: z.string().email('اكتب إيميل Google صحيح.'),
        role: z.enum(['receptionist', 'trainer']),
        branchIds: z.array(z.string().uuid()).min(1, 'اختار فرع واحد على الأقل.'),
        permissions: z.record(z.string(), z.boolean()).optional(),
      })
      .parse(req.body);

    const normalizedPermissions = body.permissions
      ? { ...getDefaultPermissionsForRole(body.role), ...sanitizePermissionsInput(body.permissions) }
      : getDefaultPermissionsForRole(body.role);

    const emailNormalized = body.email.trim().toLowerCase();

    // Verify branches belong to this tenant
    const validBranches = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.tenantId, ctx.tenant.id), inArray(branches.id, body.branchIds)));
    if (validBranches.length === 0) {
      res.status(400).json({ error: 'الفروع المختارة مش تابعة للجيم ده.' });
      return;
    }
    const validBranchIds = validBranches.map((b) => b.id);

    // Check if email already belongs to a staff member in this gym
    const existingMember = await db
      .select({ id: staff.id, state: staff.state })
      .from(staff)
      .innerJoin(profiles, eq(profiles.id, staff.userId))
      .where(and(eq(staff.tenantId, ctx.tenant.id), sql`lower(${profiles.email}) = ${emailNormalized}`))
      .limit(1);
    if (existingMember.length > 0) {
      res.status(409).json({
        error:
          existingMember[0].state === 'active'
            ? 'الإيميل ده موجود بالفعل معاك في الفريق.'
            : 'الإيميل ده كان موقوف — تقدر ترجّع تفعيله من القايمة مباشرة.',
      });
      return;
    }

    // Revoke any old pending invite for the same email so there are no duplicates
    await db
      .update(staffInvites)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(staffInvites.tenantId, ctx.tenant.id),
          eq(staffInvites.emailNormalized, emailNormalized),
          isNull(staffInvites.acceptedAt),
          isNull(staffInvites.revokedAt),
        ),
      );

    const invite = await db.transaction(async (tx) => {
      const [inv] = await tx
        .insert(staffInvites)
        .values({
          tenantId: ctx.tenant.id,
          emailNormalized,
          role: body.role,
          permissions: normalizedPermissions,
          expiresAt: new Date(Date.now() + 7 * 86_400_000),
          invitedByStaffId: ctx.staffMember.id,
        })
        .returning();

      for (const bId of validBranchIds) {
        await tx.insert(staffInviteBranches).values({
          tenantId: ctx.tenant.id,
          inviteId: inv.id,
          branchId: bId,
        });
      }

      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        action: 'staff.invited',
        entityType: 'staff_invite',
        entityId: inv.id,
        after: {
          email: emailNormalized,
          role: body.role,
          branchCount: validBranchIds.length,
          permissions: normalizedPermissions,
        },
        requestId: makeRequestId(),
      });

      return inv;
    });

    res.status(201).json({ invite });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'معرفناش نعمل الدعوة.' });
  }
});

router.patch('/app/:tenant/staff/:id', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (ctx.staffMember.role !== 'owner') {
    res.status(403).json({ error: 'تعديل الفريق متاح لصاحب الجيم بس.' });
    return;
  }
  try {
    const staffId = z.string().uuid().parse(req.params['id']);
    const body = z
      .object({
        role: z.enum(['receptionist', 'trainer']).optional(),
        state: z.enum(['active', 'suspended']).optional(),
        branchIds: z.array(z.string().uuid()).min(1, 'اختار فرع واحد على الأقل.').optional(),
        permissions: z.record(z.string(), z.boolean()).optional(),
      })
      .parse(req.body);

    const existingRows = await db
      .select()
      .from(staff)
      .where(and(eq(staff.tenantId, ctx.tenant.id), eq(staff.id, staffId)))
      .limit(1);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'الشخص ده مش موجود في الفريق.' });
      return;
    }
    const target = existingRows[0];
    if (target.role === 'owner' || target.id === ctx.staffMember.id) {
      res.status(400).json({ error: 'مينفعش تعدّل صلاحيات أو حالة صاحب الجيم من هنا.' });
      return;
    }

    const effectiveRole = body.role ?? target.role;
    const nextPermissions = body.permissions
      ? { ...getDefaultPermissionsForRole(effectiveRole), ...sanitizePermissionsInput(body.permissions) }
      : body.role && body.role !== target.role
        ? getDefaultPermissionsForRole(body.role)
        : undefined;

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(staff)
        .set({
          ...(body.role ? { role: body.role } : {}),
          ...(body.state ? { state: body.state } : {}),
          ...(nextPermissions !== undefined ? { permissions: nextPermissions } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(staff.tenantId, ctx.tenant.id), eq(staff.id, staffId)))
        .returning();

      if (body.branchIds) {
        const validBranches = await tx
          .select({ id: branches.id })
          .from(branches)
          .where(and(eq(branches.tenantId, ctx.tenant.id), inArray(branches.id, body.branchIds)));
        await tx
          .delete(staffBranchGrants)
          .where(and(eq(staffBranchGrants.tenantId, ctx.tenant.id), eq(staffBranchGrants.staffId, staffId)));
        for (const b of validBranches) {
          await tx.insert(staffBranchGrants).values({
            tenantId: ctx.tenant.id,
            staffId,
            branchId: b.id,
            grantedByStaffId: ctx.staffMember.id,
          });
        }
      }

      const resolvedAfter = resolveStaffPermissions(row.role, row.permissions);
      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        action: 'staff.updated',
        entityType: 'staff',
        entityId: staffId,
        after: { role: row.role, state: row.state, permissions: resolvedAfter },
        requestId: makeRequestId(),
      });

      return { ...row, permissions: resolvedAfter };
    });

    res.json({ staff: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'معرفناش نعدّل بيانات الشخص.' });
  }
});

router.delete('/app/:tenant/staff/invites/:inviteId', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (ctx.staffMember.role !== 'owner') {
    res.status(403).json({ error: 'إلغاء الدعوات متاح لصاحب الجيم بس.' });
    return;
  }
  try {
    const inviteId = z.string().uuid().parse(req.params['inviteId']);
    const updated = await db
      .update(staffInvites)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(staffInvites.tenantId, ctx.tenant.id),
          eq(staffInvites.id, inviteId),
          isNull(staffInvites.acceptedAt),
          isNull(staffInvites.revokedAt),
        ),
      )
      .returning();

    if (updated.length === 0) {
      res.status(404).json({ error: 'الدعوة دي مش موجودة أو اتلغت بالفعل.' });
      return;
    }

    await recordAudit(db, {
      tenantId: ctx.tenant.id,
      actorUserId: ctx.profile.id,
      action: 'staff.invite_revoked',
      entityType: 'staff_invite',
      entityId: inviteId,
      before: { email: updated[0].emailNormalized, role: updated[0].role },
      requestId: makeRequestId(),
    });

    res.json({ revoked: true });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'معرفناش نلغي الدعوة.' });
  }
});

router.delete('/app/:tenant/staff/:id', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (ctx.staffMember.role !== 'owner') {
    res.status(403).json({ error: 'حذف أو إيقاف الموظفين متاح لصاحب الجيم بس.' });
    return;
  }
  try {
    const staffId = z.string().uuid().parse(req.params['id']);
    const existingRows = await db
      .select()
      .from(staff)
      .where(and(eq(staff.tenantId, ctx.tenant.id), eq(staff.id, staffId)))
      .limit(1);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'الشخص ده مش موجود.' });
      return;
    }
    const target = existingRows[0];
    if (target.role === 'owner' || target.id === ctx.staffMember.id) {
      res.status(400).json({ error: 'مينفعش تحذف صاحب الجيم.' });
      return;
    }

    // Check if staff member has historical records referencing them
    const [subRef, payRef, refRef, attRef, frzRef, discRef, phRef, invRef, grantRef, sessRef, sessCreatorRef] = await Promise.all([
      db.select({ id: subscriptions.id }).from(subscriptions).where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.createdByStaffId, staffId))).limit(1),
      db.select({ id: payments.id }).from(payments).where(and(eq(payments.tenantId, ctx.tenant.id), eq(payments.collectedByStaffId, staffId))).limit(1),
      db.select({ id: paymentRefunds.id }).from(paymentRefunds).where(and(eq(paymentRefunds.tenantId, ctx.tenant.id), eq(paymentRefunds.refundedByStaffId, staffId))).limit(1),
      db.select({ id: attendance.id }).from(attendance).where(and(eq(attendance.tenantId, ctx.tenant.id), eq(attendance.recordedByStaffId, staffId))).limit(1),
      db.select({ id: subscriptionFreezes.id }).from(subscriptionFreezes).where(and(eq(subscriptionFreezes.tenantId, ctx.tenant.id), eq(subscriptionFreezes.createdByStaffId, staffId))).limit(1),
      db.select({ id: discountRedemptions.id }).from(discountRedemptions).where(and(eq(discountRedemptions.tenantId, ctx.tenant.id), eq(discountRedemptions.redeemedByStaffId, staffId))).limit(1),
      db.select({ id: gymPlanPriceHistory.id }).from(gymPlanPriceHistory).where(and(eq(gymPlanPriceHistory.tenantId, ctx.tenant.id), eq(gymPlanPriceHistory.changedByStaffId, staffId))).limit(1),
      db.select({ id: staffInvites.id }).from(staffInvites).where(and(eq(staffInvites.tenantId, ctx.tenant.id), eq(staffInvites.invitedByStaffId, staffId))).limit(1),
      db.select({ branchId: staffBranchGrants.branchId }).from(staffBranchGrants).where(and(eq(staffBranchGrants.tenantId, ctx.tenant.id), eq(staffBranchGrants.grantedByStaffId, staffId))).limit(1),
      db.select({ id: trainerSessions.id }).from(trainerSessions).where(and(eq(trainerSessions.tenantId, ctx.tenant.id), eq(trainerSessions.trainerStaffId, staffId))).limit(1),
      db.select({ id: trainerSessions.id }).from(trainerSessions).where(and(eq(trainerSessions.tenantId, ctx.tenant.id), eq(trainerSessions.createdByStaffId, staffId))).limit(1),
    ]);

    const hasHistory =
      subRef.length > 0 ||
      payRef.length > 0 ||
      refRef.length > 0 ||
      attRef.length > 0 ||
      frzRef.length > 0 ||
      discRef.length > 0 ||
      phRef.length > 0 ||
      invRef.length > 0 ||
      grantRef.length > 0 ||
      sessRef.length > 0 ||
      sessCreatorRef.length > 0;

    if (hasHistory) {
      await db.transaction(async (tx) => {
        await tx
          .delete(staffBranchGrants)
          .where(and(eq(staffBranchGrants.tenantId, ctx.tenant.id), eq(staffBranchGrants.staffId, staffId)));
        await tx
          .update(staff)
          .set({ state: 'suspended', updatedAt: new Date() })
          .where(and(eq(staff.tenantId, ctx.tenant.id), eq(staff.id, staffId)));
        await recordAudit(tx, {
          tenantId: ctx.tenant.id,
          actorUserId: ctx.profile.id,
          action: 'staff.updated',
          entityType: 'staff',
          entityId: staffId,
          after: { state: 'suspended', reason: 'removed_with_history' },
          requestId: makeRequestId(),
        });
      });
      res.json({
        removed: false,
        suspended: true,
        message: 'اتوقف حسابه واتسحبت صلاحياته مع الاحتفاظ بسجل شغله السابق في الجيم.',
      });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .delete(staffBranchGrants)
        .where(and(eq(staffBranchGrants.tenantId, ctx.tenant.id), eq(staffBranchGrants.staffId, staffId)));
      await tx
        .delete(staff)
        .where(and(eq(staff.tenantId, ctx.tenant.id), eq(staff.id, staffId)));
      await recordAudit(tx, {
        tenantId: ctx.tenant.id,
        actorUserId: ctx.profile.id,
        action: 'staff.removed',
        entityType: 'staff',
        entityId: staffId,
        before: { role: target.role },
        requestId: makeRequestId(),
      });
    });

    res.json({ removed: true, suspended: false, message: 'اتحذف من الفريق تمام.' });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'معرفناش نحذف الشخص ده.' });
  }
});

router.get('/app/:tenant/settings/notifications', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (!hasPermission(ctx, 'viewNotifications')) {
    res.status(403).json({ error: 'إعدادات الإشعارات مش متاحة حسب صلاحياتك.' });
    return;
  }
  const rows = await db
    .select()
    .from(notificationPreferences)
    .where(and(eq(notificationPreferences.tenantId, ctx.tenant.id), eq(notificationPreferences.userId, ctx.profile.id)));
  res.json({ preferences: rows });
});

router.put('/app/:tenant/settings/notifications', requireAuth, requireTenantStaff, async (req: AuthRequest, res) => {
  const ctx = req.tenantCtx!;
  if (!hasPermission(ctx, 'viewNotifications')) {
    res.status(403).json({ error: 'إعدادات الإشعارات مش متاحة حسب صلاحياتك.' });
    return;
  }
  try {
    const body = z
      .object({
        items: z.array(
          z.object({
            kind: z.enum(['expiring', 'expired', 'payment_due', 'system']),
            inAppEnabled: z.boolean(),
            whatsappOptIn: z.boolean(),
          }),
        ),
      })
      .parse(req.body);

    for (const item of body.items) {
      await db
        .insert(notificationPreferences)
        .values({
          tenantId: ctx.tenant.id,
          userId: ctx.profile.id,
          kind: item.kind,
          inAppEnabled: item.inAppEnabled,
          whatsappOptIn: item.whatsappOptIn,
          consentAt: item.whatsappOptIn ? new Date() : null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [notificationPreferences.tenantId, notificationPreferences.userId, notificationPreferences.kind],
          set: {
            inAppEnabled: item.inAppEnabled,
            whatsappOptIn: item.whatsappOptIn,
            consentAt: item.whatsappOptIn ? new Date() : null,
            updatedAt: new Date(),
          },
        });
    }
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? 'تعذر حفظ تفضيلات الإشعارات.' });
  }
});

// -----------------------------------------------------------------------------
// Member Self-Service Portal (strictly read-only own record)
// -----------------------------------------------------------------------------
router.get('/portal/:tenant', requireAuth, async (req: AuthRequest, res) => {
  const slug = String(req.params['tenant'] ?? '');
  const tenantRows = await db.select().from(tenants).where(eq(tenants.slug, slug)).limit(1);
  if (tenantRows.length === 0) {
    res.status(404).json({ error: 'النادي غير موجود.' });
    return;
  }
  const tenant = tenantRows[0];
  if (tenant.archivedAt) {
    res.status(403).json({ error: 'تم حظر حساب هذا النادي مؤقتًا من قِبل إدارة المنصة.' });
    return;
  }
  const memRows = await db
    .select()
    .from(members)
    .where(and(eq(members.tenantId, tenant.id), eq(members.profileId, req.authCtx!.profile.id)))
    .limit(1);

  if (memRows.length === 0) {
    res.status(403).json({ error: 'حسابك غير مرتبط بملف مشترك في هذا النادي.' });
    return;
  }

  const member = memRows[0];
  const today = getCairoToday();
  const subs = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.tenantId, tenant.id), eq(subscriptions.memberId, member.id)))
    .orderBy(desc(subscriptions.endsBefore));

  const pays = await db
    .select()
    .from(payments)
    .where(and(eq(payments.tenantId, tenant.id), eq(payments.memberId, member.id)))
    .orderBy(desc(payments.paidAt));

  const visits = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.tenantId, tenant.id), eq(attendance.memberId, member.id), eq(attendance.state, 'valid')))
    .orderBy(desc(attendance.checkedInAt))
    .limit(30);

  res.json({
    tenant: { name: tenant.name, slug: tenant.slug },
    member: { displayName: member.displayName, joinedOn: member.joinedOn },
    subscriptions: serializeBigInt(
      subs.map((s) => ({
        id: s.id,
        planName: s.planNameSnapshot,
        startsOn: s.startsOn,
        endsOn: inclusiveEndDate(s.endsBefore),
        coverageState: computeCoverageState(s, today),
        netCents: s.grossCents - s.discountCents,
      })),
    ),
    receipts: serializeBigInt(
      pays.map((p) => ({
        receiptNo: p.receiptNo,
        amountCents: p.amountCents,
        methodLabel: PAYMENT_METHOD_LABELS[p.method] ?? p.method,
        paidAt: p.paidAt,
      })),
    ),
    visits,
  });
});

export default router;
