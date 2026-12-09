-- =====================================================================
-- 0011 Row Level Security + privileges for app_runtime
--
-- Model: the API opens a transaction per request, then calls
--   set_config('app.salon_id', <verified salon>, true)
--   set_config('app.user_id',  <user>, true)
-- Every tenant-owned table only exposes rows of app.salon_id.
-- app_runtime owns nothing and has no BYPASSRLS.
-- =====================================================================

-- ------------------------------------------------ standard tenant tables
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'branches','salon_settings','branch_working_hours','staff','staff_branch_history',
    'staff_working_hours','staff_time_off','service_categories','services','branch_services',
    'staff_services','customers','customer_notes','customer_preferences','customer_devices',
    'customer_consents','customer_sessions','customer_otp_verifications','appointments',
    'appointment_items','appointment_status_history','appointment_reschedule_history',
    'booking_holds','queues','queue_entries','queue_events','invoice_sequences','products',
    'branch_inventory','invoices','invoice_items','payments','refunds','inventory_transactions',
    'expenses','commission_rules','commission_transactions','commission_payouts',
    'commission_payout_items','loyalty_programs','rewards','reward_redemptions',
    'loyalty_transactions','membership_plans','membership_plan_items','customer_memberships',
    'membership_usage','notifications','notification_logs','marketing_campaigns',
    'campaign_recipients','reviews','audit_logs','salon_subscriptions','platform_payments',
    'user_salon_roles'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (salon_id = app_current_salon_id()) WITH CHECK (salon_id = app_current_salon_id())', t);
  END LOOP;
END $$;

-- ------------------------------------------------ platform admin access
-- Read access for the admin dashboard to SaaS-level data only.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['branches','salon_settings','staff','salon_subscriptions','platform_payments','user_salon_roles']
  LOOP
    EXECUTE format('CREATE POLICY platform_admin_read ON %I FOR SELECT USING (app_is_platform_admin())', t);
  END LOOP;
END $$;
CREATE POLICY platform_admin_write ON salon_subscriptions FOR ALL
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());
CREATE POLICY platform_admin_write ON platform_payments FOR INSERT
  WITH CHECK (app_is_platform_admin());

-- A user can always see his own memberships (needed to resolve which salons
-- he may act in before a tenant context exists).
CREATE POLICY own_memberships ON user_salon_roles FOR SELECT
  USING (user_id = app_current_user_id());

-- ------------------------------------------------ salons (tenant root)
ALTER TABLE salons ENABLE ROW LEVEL SECURITY;
CREATE POLICY salon_self ON salons
  USING (id = app_current_salon_id())
  WITH CHECK (id = app_current_salon_id());
CREATE POLICY salon_member_read ON salons FOR SELECT
  USING (EXISTS (SELECT 1 FROM user_salon_roles r
                  WHERE r.salon_id = salons.id
                    AND r.user_id = app_current_user_id()
                    AND r.is_active));
CREATE POLICY platform_admin_all ON salons FOR ALL
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());

-- ------------------------------------------------ tables with optional salon_id
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['notification_templates','idempotency_keys','file_uploads']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (salon_id = app_current_salon_id()) WITH CHECK (salon_id = app_current_salon_id())', t);
    EXECUTE format(
      'CREATE POLICY global_rows ON %I USING (salon_id IS NULL) WITH CHECK (salon_id IS NULL)', t);
  END LOOP;
END $$;

-- ------------------------------------------------ privileges
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO app_runtime;
REVOKE ALL ON _prisma_migrations FROM app_runtime;

-- reference data managed by migrations only
REVOKE INSERT, UPDATE ON roles, permissions, role_permissions FROM app_runtime;

-- append-only ledgers / histories: no UPDATE
REVOKE UPDATE ON payments, refunds, loyalty_transactions, commission_transactions,
  inventory_transactions, audit_logs, platform_audit_logs, appointment_status_history,
  appointment_reschedule_history, queue_events, customer_consents, membership_usage,
  notification_logs
FROM app_runtime;

-- DELETE only for non-financial configuration / ephemeral rows (BR-P-6)
GRANT DELETE ON booking_holds, staff_working_hours, branch_working_hours, staff_services,
  branch_services, membership_plan_items, customer_devices, idempotency_keys,
  invoice_items  -- draft invoices only (trigger enforced)
TO app_runtime;

-- ------------------------------------------------ narrow SECURITY DEFINER helpers
-- Public salon directory for the customer app (no tenant context yet).
CREATE OR REPLACE FUNCTION public_salon_directory(p_search text, p_limit integer, p_offset integer)
RETURNS TABLE (id uuid, name text, slug citext, description text, logo_url text,
               city text, governorate text, branch_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$
  SELECT s.id, s.name, s.slug, s.description, s.logo_url,
         min(b.city), min(b.governorate), count(b.id)
    FROM salons s
    JOIN branches b ON b.salon_id = s.id AND b.is_active
   WHERE s.status = 'active' AND s.is_listed
     AND (p_search IS NULL OR s.name ILIKE '%' || p_search || '%' OR b.city ILIKE '%' || p_search || '%')
     AND EXISTS (SELECT 1 FROM salon_subscriptions ss
                  WHERE ss.salon_id = s.id AND ss.status IN ('trial', 'active', 'past_due'))
   GROUP BY s.id
   ORDER BY s.name
   LIMIT least(greatest(p_limit, 1), 100) OFFSET greatest(p_offset, 0)
$$;

-- Is a salon publicly bookable? Used before opening tenant context for
-- unauthenticated customer endpoints.
CREATE OR REPLACE FUNCTION public_salon_is_open(p_salon_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$
  SELECT EXISTS (
    SELECT 1 FROM salons s
     WHERE s.id = p_salon_id AND s.status = 'active'
       AND EXISTS (SELECT 1 FROM salon_subscriptions ss
                    WHERE ss.salon_id = s.id AND ss.status IN ('trial', 'active', 'past_due')))
$$;

-- Ids of salons with a given subscription situation, for background jobs
-- that then process each salon inside its own tenant context.
CREATE OR REPLACE FUNCTION job_active_salon_ids()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT id FROM salons WHERE status = 'active' ORDER BY id $$;

-- Trial / period expiry (BR-S-5). Returns the number of expired rows.
CREATE OR REPLACE FUNCTION job_expire_subscriptions(p_now timestamptz)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS
$$
DECLARE n integer;
BEGIN
  UPDATE salon_subscriptions
     SET status = 'expired', ended_at = p_now
   WHERE (status = 'trial' AND trial_ends_at <= p_now)
      OR (status IN ('active', 'past_due') AND cancel_at_period_end AND current_period_end <= p_now);
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE salon_subscriptions
     SET status = 'past_due'
   WHERE status = 'active' AND NOT cancel_at_period_end AND current_period_end <= p_now;
  RETURN n;
END
$$;

REVOKE ALL ON FUNCTION public_salon_directory(text, integer, integer), public_salon_is_open(uuid),
  job_active_salon_ids(), job_expire_subscriptions(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_salon_directory(text, integer, integer), public_salon_is_open(uuid),
  job_active_salon_ids(), job_expire_subscriptions(timestamptz) TO app_runtime;
