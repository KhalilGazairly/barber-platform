-- =====================================================================
-- 0004 Module D: Customers & CRM  (decision #1: LOCAL customers)
-- =====================================================================
CREATE TYPE customer_status AS ENUM ('active', 'blocked');
CREATE TYPE customer_gender AS ENUM ('male', 'female', 'unspecified');
CREATE TYPE customer_source AS ENUM ('customer_app', 'business_app', 'walk_in', 'queue', 'import');
CREATE TYPE consent_type    AS ENUM ('marketing_push', 'marketing_sms', 'marketing_email');
CREATE TYPE device_platform AS ENUM ('ios', 'android', 'web');

CREATE TABLE customers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  phone_normalized   text NOT NULL CHECK (phone_normalized ~ '^\+[1-9][0-9]{7,14}$'),
  full_name          text NOT NULL CHECK (length(trim(full_name)) > 0),
  email              citext,
  gender             customer_gender NOT NULL DEFAULT 'unspecified',
  birth_date         date CHECK (birth_date > DATE '1900-01-01'),
  preferred_language app_language NOT NULL DEFAULT 'ar',
  status             customer_status NOT NULL DEFAULT 'active',
  source             customer_source NOT NULL DEFAULT 'business_app',
  phone_verified_at  timestamptz,
  created_by_user_id uuid REFERENCES users(id),
  deleted_at         timestamptz,       -- soft delete (history must remain)
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, phone_normalized),
  UNIQUE (salon_id, id)
);
CREATE INDEX idx_customers_name ON customers (salon_id, lower(full_name));
CREATE INDEX idx_customers_birthday ON customers (salon_id, extract(month FROM birth_date), extract(day FROM birth_date)) WHERE birth_date IS NOT NULL;
CREATE TRIGGER trg_customers_updated BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE customer_notes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid NOT NULL REFERENCES salons(id),
  customer_id    uuid NOT NULL,
  author_user_id uuid REFERENCES users(id),
  body           text NOT NULL CHECK (length(trim(body)) > 0),
  is_pinned      boolean NOT NULL DEFAULT false,
  deleted_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id)
);
CREATE INDEX idx_customer_notes_customer ON customer_notes (salon_id, customer_id, created_at DESC);
CREATE TRIGGER trg_customer_notes_updated BEFORE UPDATE ON customer_notes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE customer_preferences (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id                  uuid NOT NULL REFERENCES salons(id),
  customer_id               uuid NOT NULL,
  preferred_staff_id        uuid,
  favorite_haircut          text,
  hair_notes                text,
  operational_push_enabled  boolean NOT NULL DEFAULT true,  -- independent from marketing consent
  operational_sms_enabled   boolean NOT NULL DEFAULT true,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, customer_id),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  FOREIGN KEY (salon_id, preferred_staff_id) REFERENCES staff(salon_id, id)
);
CREATE TRIGGER trg_customer_prefs_updated BEFORE UPDATE ON customer_preferences FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE customer_devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id     uuid NOT NULL REFERENCES salons(id),
  customer_id  uuid NOT NULL,
  fcm_token    text NOT NULL,
  platform     device_platform NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, fcm_token),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id)
);

-- Append-only consent ledger; the latest row per (customer, type) wins.
CREATE TABLE customer_consents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id     uuid NOT NULL REFERENCES salons(id),
  customer_id  uuid NOT NULL,
  consent_type consent_type NOT NULL,
  granted      boolean NOT NULL,
  source       text NOT NULL,           -- customer_app | business_app | unsubscribe_link
  recorded_by_user_id uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id)
);
CREATE INDEX idx_consents_latest ON customer_consents (salon_id, customer_id, consent_type, created_at DESC);
CREATE TRIGGER trg_consents_immutable BEFORE UPDATE OR DELETE ON customer_consents FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE customer_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  customer_id        uuid NOT NULL,
  family_id          uuid NOT NULL,
  refresh_token_hash text NOT NULL UNIQUE,
  user_agent         text,
  ip_address         inet,
  expires_at         timestamptz NOT NULL,
  last_used_at       timestamptz,
  rotated_at         timestamptz,
  replaced_by_id     uuid REFERENCES customer_sessions(id),
  revoked_at         timestamptz,
  revoked_reason     text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id)
);
CREATE INDEX idx_customer_sessions_family ON customer_sessions (family_id);

CREATE TABLE customer_otp_verifications (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id         uuid NOT NULL REFERENCES salons(id),
  phone_normalized text NOT NULL,
  code_hash        text NOT NULL,
  attempts         integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts     integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  expires_at       timestamptz NOT NULL,
  consumed_at      timestamptz,
  ip_address       inet,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_customer_otp_phone ON customer_otp_verifications (salon_id, phone_normalized, created_at DESC);
