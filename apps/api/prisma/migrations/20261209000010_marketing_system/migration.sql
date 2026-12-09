-- =====================================================================
-- 0010 Module J: Marketing & System
-- =====================================================================
CREATE TYPE notification_channel AS ENUM ('push', 'sms', 'in_app');
CREATE TYPE notification_status  AS ENUM ('pending', 'scheduled', 'sent', 'failed', 'cancelled', 'skipped');
CREATE TYPE campaign_status      AS ENUM ('draft', 'scheduled', 'sending', 'sent', 'cancelled');
CREATE TYPE campaign_recipient_status AS ENUM ('pending', 'sent', 'skipped_no_consent', 'skipped_no_device', 'failed');
CREATE TYPE upload_status        AS ENUM ('pending', 'uploaded', 'rejected');

CREATE TABLE notification_templates (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid REFERENCES salons(id),      -- NULL = platform default template
  type           text NOT NULL,
  channel        notification_channel NOT NULL,
  language       app_language NOT NULL,
  title_template text NOT NULL,
  body_template  text NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (salon_id, type, channel, language)
);
CREATE TRIGGER trg_notification_templates_updated BEFORE UPDATE ON notification_templates FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE notifications (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id      uuid NOT NULL REFERENCES salons(id),
  customer_id   uuid,
  user_id       uuid REFERENCES users(id),
  type          text NOT NULL,
  channel       notification_channel NOT NULL,
  title         text NOT NULL,
  body          text NOT NULL,
  data          jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_marketing  boolean NOT NULL DEFAULT false,
  status        notification_status NOT NULL DEFAULT 'pending',
  dedupe_key    text NOT NULL,
  scheduled_for timestamptz,
  sent_at       timestamptz,
  read_at       timestamptz,
  failure_reason text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, dedupe_key),                    -- BR-N-1
  CHECK (customer_id IS NOT NULL OR user_id IS NOT NULL),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id)
);
CREATE INDEX idx_notifications_customer ON notifications (salon_id, customer_id, created_at DESC);
CREATE INDEX idx_notifications_user ON notifications (salon_id, user_id, created_at DESC);
CREATE INDEX idx_notifications_due ON notifications (status, scheduled_for) WHERE status IN ('pending', 'scheduled');
CREATE TRIGGER trg_notifications_updated BEFORE UPDATE ON notifications FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE notification_logs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id        uuid NOT NULL REFERENCES salons(id),
  notification_id uuid NOT NULL,
  attempt         integer NOT NULL CHECK (attempt > 0),
  provider        text NOT NULL,
  status          notification_status NOT NULL,
  response        jsonb,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, notification_id) REFERENCES notifications(salon_id, id)
);

CREATE TABLE marketing_campaigns (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  name               text NOT NULL,
  channel            notification_channel NOT NULL,
  audience_filter    jsonb NOT NULL DEFAULT '{}'::jsonb,
  title              text NOT NULL,
  body               text NOT NULL,
  status             campaign_status NOT NULL DEFAULT 'draft',
  scheduled_at       timestamptz,
  sent_at            timestamptz,
  recipients_count   integer NOT NULL DEFAULT 0,
  created_by_user_id uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  CHECK (channel <> 'in_app')
);
CREATE TRIGGER trg_campaigns_updated BEFORE UPDATE ON marketing_campaigns FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE campaign_recipients (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id        uuid NOT NULL REFERENCES salons(id),
  campaign_id     uuid NOT NULL,
  customer_id     uuid NOT NULL,
  status          campaign_recipient_status NOT NULL DEFAULT 'pending',
  notification_id uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, customer_id),
  FOREIGN KEY (salon_id, campaign_id) REFERENCES marketing_campaigns(salon_id, id),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  FOREIGN KEY (salon_id, notification_id) REFERENCES notifications(salon_id, id)
);
CREATE TRIGGER trg_campaign_recipients_updated BEFORE UPDATE ON campaign_recipients FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE reviews (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid NOT NULL REFERENCES salons(id),
  branch_id      uuid NOT NULL,
  customer_id    uuid NOT NULL,
  appointment_id uuid NOT NULL,
  staff_id       uuid NOT NULL,
  rating         smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment        text,
  is_published   boolean NOT NULL DEFAULT true,
  reply          text,
  replied_at     timestamptz,
  replied_by_user_id uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, appointment_id),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id)
);
CREATE INDEX idx_reviews_salon ON reviews (salon_id, created_at DESC) WHERE is_published;
CREATE TRIGGER trg_reviews_updated BEFORE UPDATE ON reviews FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE audit_logs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id          uuid NOT NULL REFERENCES salons(id),
  actor_type        actor_type NOT NULL,
  actor_user_id     uuid REFERENCES users(id),
  actor_customer_id uuid,
  action            text NOT NULL,
  entity_type       text NOT NULL,
  entity_id         uuid,
  before_data       jsonb,
  after_data        jsonb,
  ip_address        inet,
  user_agent        text,
  request_id        text,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_logs_salon ON audit_logs (salon_id, created_at DESC);
CREATE INDEX idx_audit_logs_entity ON audit_logs (salon_id, entity_type, entity_id);
CREATE TRIGGER trg_audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE platform_audit_logs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id   uuid REFERENCES users(id),
  action          text NOT NULL,
  target_salon_id uuid REFERENCES salons(id),
  entity_type     text NOT NULL,
  entity_id       uuid,
  details         jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address      inet,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_platform_audit_created ON platform_audit_logs (created_at DESC);
CREATE TRIGGER trg_platform_audit_immutable BEFORE UPDATE OR DELETE ON platform_audit_logs FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE idempotency_keys (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id        uuid REFERENCES salons(id),
  scope           text NOT NULL,
  key             text NOT NULL,
  request_hash    text NOT NULL,
  response_status integer,
  response_body   jsonb,
  expires_at      timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (salon_id, scope, key)
);
CREATE INDEX idx_idempotency_expiry ON idempotency_keys (expires_at);

CREATE TABLE file_uploads (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id            uuid REFERENCES salons(id),
  uploaded_by_user_id uuid REFERENCES users(id),
  purpose             text NOT NULL,
  storage_key         text NOT NULL UNIQUE,
  original_name       text NOT NULL,
  content_type        text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes          bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  checksum_sha256     text,
  status              upload_status NOT NULL DEFAULT 'pending',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_file_uploads_updated BEFORE UPDATE ON file_uploads FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE webhook_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider     text NOT NULL,
  external_id  text NOT NULL,
  event_type   text NOT NULL,
  payload      jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'failed', 'ignored')),
  processed_at timestamptz,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_id)
);
