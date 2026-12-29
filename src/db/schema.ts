import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { StaffPermissions } from '../domain/permissions.ts';

// Enums
export const staffRoleEnum = pgEnum('staff_role', ['owner', 'trainer', 'receptionist']);
export const staffStateEnum = pgEnum('staff_state', ['active', 'suspended']);
export const memberStateEnum = pgEnum('member_state', ['active', 'archived']);
export const departmentEnum = pgEnum('department', ['men', 'women', 'unspecified']);
export const durationUnitEnum = pgEnum('duration_unit', ['day', 'week', 'month']);
export const subscriptionRecordStateEnum = pgEnum('subscription_record_state', ['valid', 'cancelled']);
export const freezeStateEnum = pgEnum('freeze_state', ['open', 'completed', 'voided']);
export const discountKindEnum = pgEnum('discount_kind', ['fixed', 'percent']);
export const paymentMethodEnum = pgEnum('payment_method', [
  'cash',
  'card',
  'bank_transfer',
  'mobile_wallet',
  'other',
]);
export const attendanceStateEnum = pgEnum('attendance_state', ['valid', 'voided']);
export const trainerSessionStatusEnum = pgEnum('trainer_session_status', ['scheduled', 'completed', 'cancelled']);
export const notificationKindEnum = pgEnum('notification_kind', [
  'expiring',
  'expired',
  'payment_due',
  'system',
]);
export const deliveryStateEnum = pgEnum('delivery_state', ['pending', 'sent', 'failed', 'cancelled']);
export const saasOrderStateEnum = pgEnum('saas_order_state', [
  'awaiting_transfer',
  'under_review',
  'rejected',
  'approved',
  'cancelled',
]);
export const outboxStateEnum = pgEnum('outbox_state', ['pending', 'processing', 'sent', 'failed']);

// -----------------------------------------------------------------------------
// Identity & Tenancy
// -----------------------------------------------------------------------------

export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    authUid: text('auth_uid').notNull().unique(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    phoneE164: text('phone_e164'),
    preferredTheme: text('preferred_theme').default('light'),
    isPlatformReviewer: boolean('is_platform_reviewer').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check('profiles_theme_chk', sql`${t.preferredTheme} IN ('light', 'dark', 'system') OR ${t.preferredTheme} IS NULL`),
  ],
);

export const tenants = pgTable('tenants', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull().default('Africa/Cairo'),
  currency: char('currency', { length: 3 }).notNull().default('EGP'),
  phoneE164: text('phone_e164'),
  address: text('address'),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const branches = pgTable(
  'branches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    address: text('address'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('branches_tenant_id_id_uq').on(t.tenantId, t.id),
    unique('branches_tenant_slug_uq').on(t.tenantId, t.slug),
  ],
);

export const staff = pgTable(
  'staff',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id),
    role: staffRoleEnum('role').notNull(),
    state: staffStateEnum('state').notNull().default('active'),
    permissions: jsonb('permissions').$type<Partial<StaffPermissions>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('staff_tenant_id_id_uq').on(t.tenantId, t.id),
    unique('staff_tenant_user_uq').on(t.tenantId, t.userId),
    index('staff_user_state_tenant_idx').on(t.userId, t.state, t.tenantId),
  ],
);

export const staffBranchGrants = pgTable(
  'staff_branch_grants',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    staffId: uuid('staff_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    grantedByStaffId: uuid('granted_by_staff_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.staffId, t.branchId] }),
    foreignKey({
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.grantedByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    index('staff_branch_grants_rev_idx').on(t.tenantId, t.branchId, t.staffId),
  ],
);

export const staffInvites = pgTable(
  'staff_invites',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    emailNormalized: text('email_normalized').notNull(),
    role: staffRoleEnum('role').notNull(),
    permissions: jsonb('permissions').$type<Partial<StaffPermissions>>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    invitedByStaffId: uuid('invited_by_staff_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('staff_invites_tenant_id_id_uq').on(t.tenantId, t.id),
    foreignKey({
      columns: [t.tenantId, t.invitedByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    index('staff_invites_lookup_idx').on(t.tenantId, t.emailNormalized, t.expiresAt),
    check('staff_invites_not_owner_chk', sql`${t.role} <> 'owner'`),
  ],
);

export const staffInviteBranches = pgTable(
  'staff_invite_branches',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    inviteId: uuid('invite_id').notNull(),
    branchId: uuid('branch_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.inviteId, t.branchId] }),
    foreignKey({
      columns: [t.tenantId, t.inviteId],
      foreignColumns: [staffInvites.tenantId, staffInvites.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
  ],
);

export const trainerSessions = pgTable(
  'trainer_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: uuid('branch_id').notNull(),
    trainerStaffId: uuid('trainer_staff_id').notNull(),
    title: text('title').notNull(),
    sessionType: text('session_type').notNull().default('personal'),
    sessionDate: date('session_date').notNull(),
    startMinute: smallint('start_minute').notNull(),
    endMinute: smallint('end_minute').notNull(),
    capacity: smallint('capacity').notNull().default(1),
    bookedCount: smallint('booked_count').notNull().default(0),
    room: text('room'),
    status: trainerSessionStatusEnum('status').notNull().default('scheduled'),
    notes: text('notes'),
    createdByStaffId: uuid('created_by_staff_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('trainer_sessions_tenant_id_id_uq').on(t.tenantId, t.id),
    foreignKey({
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.trainerStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    index('trainer_sessions_tenant_date_idx').on(t.tenantId, t.sessionDate, t.trainerStaffId),
    check('trainer_sessions_time_chk', sql`${t.startMinute} >= 0 AND ${t.endMinute} <= 1440 AND ${t.endMinute} > ${t.startMinute}`),
    check('trainer_sessions_capacity_chk', sql`${t.capacity} >= 1 AND ${t.bookedCount} >= 0`),
    check('trainer_sessions_type_chk', sql`${t.sessionType} IN ('personal', 'group', 'cardio', 'strength', 'assessment', 'other')`),
  ],
);

// -----------------------------------------------------------------------------
// Gym Operations
// -----------------------------------------------------------------------------

export const members = pgTable(
  'members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    homeBranchId: uuid('home_branch_id').notNull(),
    displayName: text('display_name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    phoneE164: text('phone_e164'),
    email: text('email'),
    department: departmentEnum('department').notNull().default('unspecified'),
    state: memberStateEnum('state').notNull().default('active'),
    joinedOn: date('joined_on').notNull(),
    profileId: uuid('profile_id').references(() => profiles.id),
    notes: text('notes'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('members_tenant_id_id_uq').on(t.tenantId, t.id),
    foreignKey({
      columns: [t.tenantId, t.homeBranchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    uniqueIndex('members_tenant_profile_uq')
      .on(t.tenantId, t.profileId)
      .where(sql`${t.profileId} IS NOT NULL`),
    index('members_branch_state_created_idx').on(t.tenantId, t.homeBranchId, t.state, t.createdAt, t.id),
    index('members_phone_idx').on(t.tenantId, t.phoneE164),
    index('members_norm_name_idx').on(t.tenantId, t.normalizedName),
  ],
);

export const memberEmbeddings = pgTable(
  'member_embeddings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    memberId: uuid('member_id').notNull(),
    contentText: text('content_text').notNull(),
    embedding: jsonb('embedding').$type<number[]>().notNull(),
    model: text('model').notNull().default('gemini-embedding-2'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('member_embeddings_tenant_member_uq').on(t.tenantId, t.memberId),
    foreignKey({
      columns: [t.tenantId, t.memberId],
      foreignColumns: [members.tenantId, members.id],
    }),
  ],
);

export const gymPlans = pgTable(
  'gym_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    durationCount: smallint('duration_count').notNull(),
    durationUnit: durationUnitEnum('duration_unit').notNull(),
    priceCents: bigint('price_cents', { mode: 'bigint' }).notNull(),
    benefits: jsonb('benefits').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    availableForNew: boolean('available_for_new').notNull().default(true),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('gym_plans_tenant_id_id_uq').on(t.tenantId, t.id),
    uniqueIndex('gym_plans_tenant_norm_name_uq')
      .on(t.tenantId, t.normalizedName)
      .where(sql`${t.archivedAt} IS NULL`),
    index('gym_plans_avail_idx').on(t.tenantId, t.availableForNew, t.createdAt),
    check('gym_plans_duration_pos_chk', sql`${t.durationCount} > 0`),
    check('gym_plans_price_nonneg_chk', sql`${t.priceCents} >= 0`),
  ],
);

export const gymPlanPriceHistory = pgTable(
  'gym_plan_price_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    planId: uuid('plan_id').notNull(),
    priceCents: bigint('price_cents', { mode: 'bigint' }).notNull(),
    effectiveAt: timestamp('effective_at', { withTimezone: true }).defaultNow().notNull(),
    changedByStaffId: uuid('changed_by_staff_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.planId],
      foreignColumns: [gymPlans.tenantId, gymPlans.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.changedByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    index('gym_plan_price_hist_idx').on(t.tenantId, t.planId, t.effectiveAt, t.id),
  ],
);

export const discounts = pgTable(
  'discounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    code: text('code').notNull(),
    kind: discountKindEnum('kind').notNull(),
    value: bigint('value', { mode: 'bigint' }).notNull(),
    validFrom: date('valid_from').notNull(),
    validThrough: date('valid_through'),
    maxUses: integer('max_uses'),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('discounts_tenant_id_id_uq').on(t.tenantId, t.id),
    unique('discounts_tenant_code_uq').on(t.tenantId, t.code),
    check('discounts_value_nonneg_chk', sql`${t.value} >= 0`),
    check('discounts_pct_max_chk', sql`${t.kind} <> 'percent' OR ${t.value} <= 10000`),
    check('discounts_dates_chk', sql`${t.validThrough} IS NULL OR ${t.validThrough} >= ${t.validFrom}`),
    check('discounts_max_uses_chk', sql`${t.maxUses} IS NULL OR ${t.maxUses} > 0`),
  ],
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    memberId: uuid('member_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    planId: uuid('plan_id').notNull(),
    renewedFromId: uuid('renewed_from_id'),
    startsOn: date('starts_on').notNull(),
    originalEndsBefore: date('original_ends_before').notNull(),
    endsBefore: date('ends_before').notNull(),
    recordState: subscriptionRecordStateEnum('record_state').notNull().default('valid'),
    planNameSnapshot: text('plan_name_snapshot').notNull(),
    durationCountSnapshot: smallint('duration_count_snapshot').notNull(),
    durationUnitSnapshot: durationUnitEnum('duration_unit_snapshot').notNull(),
    grossCents: bigint('gross_cents', { mode: 'bigint' }).notNull(),
    discountCents: bigint('discount_cents', { mode: 'bigint' }).notNull().default(sql`0`),
    netCents: bigint('net_cents', { mode: 'bigint' }).generatedAlwaysAs(
      sql`gross_cents - discount_cents`,
    ),
    createdByStaffId: uuid('created_by_staff_id').notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('subscriptions_tenant_id_id_uq').on(t.tenantId, t.id),
    unique('subscriptions_tenant_member_id_uq').on(t.tenantId, t.memberId, t.id),
    foreignKey({
      columns: [t.tenantId, t.memberId],
      foreignColumns: [members.tenantId, members.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.planId],
      foreignColumns: [gymPlans.tenantId, gymPlans.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    index('subs_branch_starts_idx').on(t.tenantId, t.branchId, t.startsOn, t.id),
    index('subs_member_starts_idx').on(t.tenantId, t.memberId, t.startsOn),
    index('subs_branch_ends_idx').on(t.tenantId, t.branchId, t.endsBefore),
    check('subs_range_chk', sql`${t.endsBefore} > ${t.startsOn} AND ${t.originalEndsBefore} > ${t.startsOn}`),
    check('subs_money_chk', sql`${t.grossCents} >= 0 AND ${t.discountCents} >= 0 AND ${t.discountCents} <= ${t.grossCents}`),
  ],
);

export const discountRedemptions = pgTable(
  'discount_redemptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    discountId: uuid('discount_id').notNull(),
    subscriptionId: uuid('subscription_id').notNull(),
    appliedCents: bigint('applied_cents', { mode: 'bigint' }).notNull(),
    redeemedByStaffId: uuid('redeemed_by_staff_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('discount_redemptions_sub_uq').on(t.tenantId, t.subscriptionId),
    foreignKey({
      columns: [t.tenantId, t.discountId],
      foreignColumns: [discounts.tenantId, discounts.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.subscriptionId],
      foreignColumns: [subscriptions.tenantId, subscriptions.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.redeemedByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    index('discount_redemptions_disc_idx').on(t.tenantId, t.discountId, t.createdAt),
  ],
);

export const subscriptionFreezes = pgTable(
  'subscription_freezes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    subscriptionId: uuid('subscription_id').notNull(),
    startOn: date('start_on').notNull(),
    plannedResumeOn: date('planned_resume_on').notNull(),
    resumedOn: date('resumed_on'),
    state: freezeStateEnum('state').notNull().default('open'),
    reason: text('reason').notNull(),
    createdByStaffId: uuid('created_by_staff_id').notNull(),
    closedByStaffId: uuid('closed_by_staff_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.subscriptionId],
      foreignColumns: [subscriptions.tenantId, subscriptions.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.createdByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    uniqueIndex('sub_freezes_one_open_uq')
      .on(t.tenantId, t.subscriptionId)
      .where(sql`${t.state} = 'open'`),
    index('sub_freezes_sub_start_idx').on(t.tenantId, t.subscriptionId, t.startOn),
    check('sub_freezes_dates_chk', sql`${t.plannedResumeOn} > ${t.startOn}`),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    memberId: uuid('member_id').notNull(),
    subscriptionId: uuid('subscription_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    method: paymentMethodEnum('method').notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }).defaultNow().notNull(),
    reference: text('reference'),
    note: text('note'),
    receiptNo: text('receipt_no').notNull(),
    collectedByStaffId: uuid('collected_by_staff_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('payments_tenant_id_id_uq').on(t.tenantId, t.id),
    unique('payments_tenant_receipt_uq').on(t.tenantId, t.receiptNo),
    foreignKey({
      columns: [t.tenantId, t.memberId, t.subscriptionId],
      foreignColumns: [subscriptions.tenantId, subscriptions.memberId, subscriptions.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.collectedByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    index('payments_branch_paid_idx').on(t.tenantId, t.branchId, t.paidAt, t.id),
    index('payments_sub_paid_idx').on(t.tenantId, t.subscriptionId, t.paidAt),
    check('payments_amount_pos_chk', sql`${t.amountCents} > 0`),
  ],
);

export const paymentRefunds = pgTable(
  'payment_refunds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    paymentId: uuid('payment_id').notNull(),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    refundedAt: timestamp('refunded_at', { withTimezone: true }).defaultNow().notNull(),
    reason: text('reason').notNull(),
    reference: text('reference'),
    refundedByStaffId: uuid('refunded_by_staff_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.paymentId],
      foreignColumns: [payments.tenantId, payments.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.refundedByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    index('refunds_payment_idx').on(t.tenantId, t.paymentId, t.refundedAt),
    index('refunds_time_idx').on(t.tenantId, t.refundedAt, t.id),
    check('refunds_amount_pos_chk', sql`${t.amountCents} > 0`),
  ],
);

export const attendance = pgTable(
  'attendance',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: uuid('branch_id').notNull(),
    memberId: uuid('member_id').notNull(),
    subscriptionId: uuid('subscription_id').notNull(),
    checkedInAt: timestamp('checked_in_at', { withTimezone: true }).defaultNow().notNull(),
    localDay: date('local_day').notNull(),
    state: attendanceStateEnum('state').notNull().default('valid'),
    recordedByStaffId: uuid('recorded_by_staff_id').notNull(),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidReason: text('void_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.memberId, t.subscriptionId],
      foreignColumns: [subscriptions.tenantId, subscriptions.memberId, subscriptions.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.recordedByStaffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    uniqueIndex('attendance_one_valid_per_day_uq')
      .on(t.tenantId, t.branchId, t.memberId, t.localDay)
      .where(sql`${t.state} = 'valid'`),
    index('attendance_branch_day_idx').on(t.tenantId, t.branchId, t.localDay, t.checkedInAt),
  ],
);

// -----------------------------------------------------------------------------
// Notifications, Audit, Idempotency & Outbox
// -----------------------------------------------------------------------------

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id),
    kind: notificationKindEnum('kind').notNull(),
    inAppEnabled: boolean('in_app_enabled').notNull().default(true),
    whatsappOptIn: boolean('whatsapp_opt_in').notNull().default(false),
    consentAt: timestamp('consent_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.kind] })],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    kind: notificationKindEnum('kind').notNull(),
    branchId: uuid('branch_id'),
    memberId: uuid('member_id'),
    subscriptionId: uuid('subscription_id'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('notifications_tenant_id_id_uq').on(t.tenantId, t.id),
    unique('notifications_tenant_dedupe_uq').on(t.tenantId, t.dedupeKey),
  ],
);

export const notificationReceipts = pgTable(
  'notification_receipts',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    notificationId: uuid('notification_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id),
    channel: text('channel').notNull(),
    state: deliveryStateEnum('state').notNull().default('sent'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    readAt: timestamp('read_at', { withTimezone: true }),
    lastErrorCode: text('last_error_code'),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.notificationId, t.userId, t.channel] }),
    foreignKey({
      columns: [t.tenantId, t.notificationId],
      foreignColumns: [notifications.tenantId, notifications.id],
    }),
    index('notification_receipts_unread_idx').on(t.tenantId, t.userId, t.channel, t.readAt),
    check('notification_receipts_channel_chk', sql`${t.channel} IN ('in_app', 'whatsapp')`),
  ],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    actorUserId: uuid('actor_user_id').references(() => profiles.id),
    branchId: uuid('branch_id'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    requestId: text('request_id').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('audit_tenant_time_idx').on(t.tenantId, t.occurredAt, t.id),
    index('audit_entity_idx').on(t.tenantId, t.entityType, t.entityId, t.occurredAt),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => profiles.id),
    operation: text('operation').notNull(),
    key: text('key').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    response: jsonb('response'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('idemp_unique_uq').on(t.tenantId, t.actorUserId, t.operation, t.key),
    index('idemp_expires_idx').on(t.expiresAt),
  ],
);

export const outbox = pgTable(
  'outbox',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    topic: text('topic').notNull(),
    payload: jsonb('payload').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    state: outboxStateEnum('state').notNull().default('pending'),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('outbox_tenant_dedupe_uq').on(t.tenantId, t.dedupeKey),
    index('outbox_pending_idx')
      .on(t.availableAt, t.id)
      .where(sql`${t.state} = 'pending'`),
  ],
);

// -----------------------------------------------------------------------------
// Platform SaaS Billing (strictly separate from gym finances)
// -----------------------------------------------------------------------------

export const saasPackages = pgTable(
  'saas_packages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    features: jsonb('features').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    days: smallint('days').notNull(),
    priceCents: bigint('price_cents', { mode: 'bigint' }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('EGP'),
    featured: boolean('featured').notNull().default(false),
    published: boolean('published').notNull().default(true),
    sortOrder: smallint('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check('saas_packages_days_pos_chk', sql`${t.days} > 0`),
    check('saas_packages_price_nonneg_chk', sql`${t.priceCents} >= 0`),
  ],
);

export const saasOrders = pgTable(
  'saas_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    packageId: uuid('package_id')
      .notNull()
      .references(() => saasPackages.id),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => profiles.id),
    state: saasOrderStateEnum('state').notNull().default('awaiting_transfer'),
    priceCentsSnapshot: bigint('price_cents_snapshot', { mode: 'bigint' }).notNull(),
    daysSnapshot: smallint('days_snapshot').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('EGP'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: uuid('reviewed_by').references(() => profiles.id),
    reviewReason: text('review_reason'),
  },
  (t) => [
    unique('saas_orders_tenant_id_id_uq').on(t.tenantId, t.id),
    index('saas_orders_tenant_state_idx').on(t.tenantId, t.state, t.createdAt),
  ],
);

export const saasTransferReceipts = pgTable(
  'saas_transfer_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    privateObjectKey: text('private_object_key').notNull().unique(),
    fileType: text('file_type').notNull(),
    fileSize: bigint('file_size', { mode: 'bigint' }).notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.orderId],
      foreignColumns: [saasOrders.tenantId, saasOrders.id],
    }),
  ],
);

export const saasEntitlements = pgTable(
  'saas_entitlements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    orderId: uuid('order_id')
      .notNull()
      .unique()
      .references(() => saasOrders.id),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('saas_entitlements_tenant_date_idx').on(t.tenantId, t.endsAt),
    check('saas_entitlements_range_chk', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);
