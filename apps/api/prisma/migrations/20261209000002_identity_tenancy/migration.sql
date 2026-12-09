-- =====================================================================
-- 0002 Module A (Identity & Access) + Module B (SaaS & Tenants)
-- =====================================================================
CREATE TYPE role_scope          AS ENUM ('platform', 'salon');
CREATE TYPE user_status         AS ENUM ('active', 'disabled');
CREATE TYPE app_language        AS ENUM ('ar', 'en');
CREATE TYPE otp_purpose         AS ENUM ('register', 'login', 'reset_password', 'verify_phone');
CREATE TYPE salon_status        AS ENUM ('active', 'suspended', 'closed');
CREATE TYPE subscription_status AS ENUM ('trial', 'active', 'past_due', 'cancelled', 'expired');
CREATE TYPE payment_method      AS ENUM ('cash', 'card', 'mobile_wallet', 'bank_transfer');
CREATE TYPE platform_payment_status AS ENUM ('pending', 'succeeded', 'failed', 'refunded');
CREATE TYPE queue_assignment_mode AS ENUM ('customer_choice', 'automatic', 'both');

-- ---------------------------------------------------------------- roles
CREATE TABLE roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE,
  scope       role_scope NOT NULL,
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  is_system   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, scope)
);

CREATE TABLE permissions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE,
  module      text NOT NULL,
  description text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE role_permissions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id       uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (role_id, permission_id)
);

-- ---------------------------------------------------------------- users
-- Platform-wide identities for business staff and platform admins.
-- Customers are NOT users: they are salon-local (Module D).
CREATE TABLE users (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_normalized      text NOT NULL UNIQUE CHECK (phone_normalized ~ '^\+[1-9][0-9]{7,14}$'),
  email                 citext UNIQUE,
  full_name             text NOT NULL CHECK (length(trim(full_name)) > 0),
  password_hash         text NOT NULL,
  preferred_language    app_language NOT NULL DEFAULT 'ar',
  status                user_status NOT NULL DEFAULT 'active',
  phone_verified_at     timestamptz,
  -- platform role (SUPER_ADMIN); must reference a role of scope 'platform'
  platform_role_id      uuid,
  platform_role_scope   role_scope GENERATED ALWAYS AS (CASE WHEN platform_role_id IS NULL THEN NULL ELSE 'platform'::role_scope END) STORED,
  failed_login_attempts integer NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until          timestamptz,
  last_login_at         timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (platform_role_id, platform_role_scope) REFERENCES roles(id, scope)
);
CREATE TRIGGER trg_users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE user_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id),
  family_id          uuid NOT NULL,
  refresh_token_hash text NOT NULL UNIQUE,
  user_agent         text,
  ip_address         inet,
  expires_at         timestamptz NOT NULL,
  last_used_at       timestamptz,
  rotated_at         timestamptz,
  replaced_by_id     uuid REFERENCES user_sessions(id),
  revoked_at         timestamptz,
  revoked_reason     text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_user_sessions_user ON user_sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_user_sessions_family ON user_sessions (family_id);

CREATE TABLE otp_verifications (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_normalized text NOT NULL,
  purpose          otp_purpose NOT NULL,
  code_hash        text NOT NULL,
  attempts         integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts     integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  expires_at       timestamptz NOT NULL,
  consumed_at      timestamptz,
  verification_token_hash text UNIQUE,
  ip_address       inet,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_otp_phone_purpose ON otp_verifications (phone_normalized, purpose, created_at DESC);

-- ---------------------------------------------------------------- salons
CREATE TABLE salons (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL CHECK (length(trim(name)) > 0),
  slug              citext NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  legal_name        text,
  phone_normalized  text,
  email             citext,
  description       text,
  logo_url          text,
  status            salon_status NOT NULL DEFAULT 'active',
  country_code      char(2) NOT NULL DEFAULT 'EG',
  currency          char(3) NOT NULL DEFAULT 'EGP',
  timezone          text NOT NULL DEFAULT 'Africa/Cairo',
  default_language  app_language NOT NULL DEFAULT 'ar',
  is_listed         boolean NOT NULL DEFAULT true,
  owner_user_id     uuid NOT NULL REFERENCES users(id),
  suspended_at      timestamptz,
  suspension_reason text,
  closed_at         timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_salons_updated BEFORE UPDATE ON salons FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX idx_salons_status ON salons (status);

CREATE TABLE branches (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id         uuid NOT NULL REFERENCES salons(id),
  name             text NOT NULL CHECK (length(trim(name)) > 0),
  phone_normalized text,
  address_line     text,
  city             text,
  governorate      text,
  latitude         numeric(9,6) CHECK (latitude BETWEEN -90 AND 90),
  longitude        numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  timezone         text NOT NULL DEFAULT 'Africa/Cairo',
  is_active        boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, name)
);
CREATE TRIGGER trg_branches_updated BEFORE UPDATE ON branches FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE salon_settings (
  id                                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id                          uuid NOT NULL UNIQUE REFERENCES salons(id),
  booking_slot_interval_minutes     integer NOT NULL DEFAULT 15 CHECK (booking_slot_interval_minutes IN (5, 10, 15, 20, 30, 60)),
  min_booking_notice_minutes        integer NOT NULL DEFAULT 30 CHECK (min_booking_notice_minutes >= 0),
  max_booking_advance_days          integer NOT NULL DEFAULT 30 CHECK (max_booking_advance_days BETWEEN 1 AND 365),
  default_buffer_minutes            integer NOT NULL DEFAULT 0 CHECK (default_buffer_minutes BETWEEN 0 AND 120),
  cancellation_notice_minutes       integer NOT NULL DEFAULT 60 CHECK (cancellation_notice_minutes >= 0),
  auto_confirm_bookings             boolean NOT NULL DEFAULT true,
  allow_online_booking              boolean NOT NULL DEFAULT true,
  queue_assignment_mode             queue_assignment_mode NOT NULL DEFAULT 'both',
  queue_turn_approaching_threshold  integer NOT NULL DEFAULT 2 CHECK (queue_turn_approaching_threshold BETWEEN 1 AND 20),
  tax_enabled                       boolean NOT NULL DEFAULT false,
  tax_rate                          numeric(5,2) NOT NULL DEFAULT 14.00 CHECK (tax_rate BETWEEN 0 AND 100),
  prices_include_tax                boolean NOT NULL DEFAULT true,
  receipt_footer                    text,
  created_at                        timestamptz NOT NULL DEFAULT now(),
  updated_at                        timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_salon_settings_updated BEFORE UPDATE ON salon_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE user_salon_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    uuid NOT NULL REFERENCES salons(id),
  user_id     uuid NOT NULL REFERENCES users(id),
  role_id     uuid NOT NULL,
  role_scope  role_scope NOT NULL DEFAULT 'salon' CHECK (role_scope = 'salon'),
  -- optional branch scope (managers/receptionists restricted to one branch)
  branch_id   uuid,
  is_active   boolean NOT NULL DEFAULT true,
  invited_by_user_id uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, user_id),
  UNIQUE (salon_id, id),
  FOREIGN KEY (role_id, role_scope) REFERENCES roles(id, scope),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id)
);
CREATE INDEX idx_usr_user ON user_salon_roles (user_id) WHERE is_active;
CREATE TRIGGER trg_usr_updated BEFORE UPDATE ON user_salon_roles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- plans & subscriptions
CREATE TABLE subscription_plans (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code               text NOT NULL UNIQUE,
  name_ar            text NOT NULL,
  name_en            text NOT NULL,
  description        text,
  price_monthly      numeric(12,2) NOT NULL CHECK (price_monthly >= 0),
  currency           char(3) NOT NULL DEFAULT 'EGP',
  max_branches       integer NOT NULL CHECK (max_branches > 0),
  max_staff          integer NOT NULL CHECK (max_staff > 0),
  trial_days         integer NOT NULL DEFAULT 14 CHECK (trial_days >= 0),
  is_default_trial   boolean NOT NULL DEFAULT false,
  is_active          boolean NOT NULL DEFAULT true,
  features           jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order         integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_plan_default_trial ON subscription_plans ((true)) WHERE is_default_trial;
CREATE TRIGGER trg_plans_updated BEFORE UPDATE ON subscription_plans FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE salon_subscriptions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id              uuid NOT NULL REFERENCES salons(id),
  plan_id               uuid NOT NULL REFERENCES subscription_plans(id),
  status                subscription_status NOT NULL,
  plan_snapshot         jsonb NOT NULL,
  trial_ends_at         timestamptz,
  current_period_start  timestamptz NOT NULL,
  current_period_end    timestamptz NOT NULL,
  cancel_at_period_end  boolean NOT NULL DEFAULT false,
  cancelled_at          timestamptz,
  ended_at              timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  CHECK (current_period_end > current_period_start),
  CHECK (status <> 'trial' OR trial_ends_at IS NOT NULL)
);
CREATE UNIQUE INDEX uq_salon_current_subscription ON salon_subscriptions (salon_id)
  WHERE status IN ('trial', 'active', 'past_due');
CREATE INDEX idx_subscriptions_status_end ON salon_subscriptions (status, current_period_end);
CREATE TRIGGER trg_subscriptions_updated BEFORE UPDATE ON salon_subscriptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Payments made BY salons TO the platform, recorded by a super admin.
CREATE TABLE platform_payments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id            uuid NOT NULL REFERENCES salons(id),
  subscription_id     uuid NOT NULL,
  amount              numeric(12,2) NOT NULL CHECK (amount > 0),
  currency            char(3) NOT NULL DEFAULT 'EGP',
  method              payment_method NOT NULL,
  status              platform_payment_status NOT NULL DEFAULT 'succeeded',
  reference           text,
  period_start        timestamptz NOT NULL,
  period_end          timestamptz NOT NULL,
  paid_at             timestamptz NOT NULL DEFAULT now(),
  recorded_by_user_id uuid NOT NULL REFERENCES users(id),
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, subscription_id) REFERENCES salon_subscriptions(salon_id, id),
  CHECK (period_end > period_start)
);
CREATE INDEX idx_platform_payments_salon ON platform_payments (salon_id, paid_at DESC);
