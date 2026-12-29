-- Reference PostgreSQL Migration (RLS, btree_gist Exclusion Constraints, pg_trgm Search)
-- Note: Runtime schema is synced to Cloud SQL via Drizzle (src/db/schema.ts).
-- Apply this file on standalone Supabase/PostgreSQL instances with extension privileges.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "btree_gist";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- Prevent overlapping valid subscriptions for the same member within a tenant
ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_no_overlap_excl
  EXCLUDE USING gist (
    tenant_id WITH =,
    member_id WITH =,
    daterange(starts_on, ends_before, '[)') WITH &&
  )
  WHERE (record_state = 'valid');

-- Prevent overlapping non-voided freeze windows for the same subscription
ALTER TABLE subscription_freezes
  ADD CONSTRAINT subscription_freezes_no_overlap_excl
  EXCLUDE USING gist (
    tenant_id WITH =,
    subscription_id WITH =,
    daterange(start_on, COALESCE(resumed_on, planned_resume_on), '[)') WITH &&
  )
  WHERE (state <> 'voided');

-- Fuzzy Arabic member search index
CREATE INDEX IF NOT EXISTS members_normalized_name_trgm_idx
  ON members USING gin (normalized_name gin_trgm_ops);

-- Deny-by-default Row Level Security
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_branch_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE gym_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_freezes ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE saas_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE saas_transfer_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE saas_entitlements ENABLE ROW LEVEL SECURITY;
