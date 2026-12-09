-- =====================================================================
-- 0001 Foundation: extensions, runtime role, tenant-context helpers
-- =====================================================================
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS citext;

-- Group role used by the running application. The login user
-- (e.g. barber_app) is created by infrastructure and made a member of it.
-- It is NOT the owner of any table and has NO BYPASSRLS, so RLS applies.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime NOLOGIN NOBYPASSRLS NOSUPERUSER;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_runtime;

-- Transaction-local tenant context. The API sets these with
-- set_config(name, value, true) at the start of every transaction.
CREATE OR REPLACE FUNCTION app_current_salon_id() RETURNS uuid
  LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.salon_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_current_customer_id() RETURNS uuid
  LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.customer_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_is_platform_admin() RETURNS boolean
  LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('app.platform_admin', true), '') = 'on' $$;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
  LANGUAGE plpgsql AS
$$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- Generic guard for append-only tables (defence in depth on top of grants).
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger
  LANGUAGE plpgsql AS
$$ BEGIN
  RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;

GRANT EXECUTE ON FUNCTION app_current_salon_id(), app_current_user_id(),
  app_current_customer_id(), app_is_platform_admin() TO app_runtime;
