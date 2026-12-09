-- =====================================================================
-- 0005 Module E: Appointments
-- Overlap prevention is enforced by an exclusion constraint over
-- tstzrange(starts_at, blocked_until) for active statuses.
-- =====================================================================
CREATE TYPE appointment_status AS ENUM ('pending', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show');
CREATE TYPE booking_source     AS ENUM ('customer_app', 'business_app', 'walk_in', 'queue');
CREATE TYPE actor_type         AS ENUM ('user', 'customer', 'system');

CREATE TABLE appointments (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id               uuid NOT NULL REFERENCES salons(id),
  branch_id              uuid NOT NULL,
  customer_id            uuid NOT NULL,
  staff_id               uuid NOT NULL,
  status                 appointment_status NOT NULL DEFAULT 'pending',
  source                 booking_source NOT NULL,
  starts_at              timestamptz NOT NULL,
  ends_at                timestamptz NOT NULL,   -- end of last service
  blocked_until          timestamptz NOT NULL,   -- ends_at + trailing buffer
  time_range             tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, blocked_until, '[)')) STORED,
  total_duration_minutes integer NOT NULL CHECK (total_duration_minutes > 0),
  subtotal               numeric(12,2) NOT NULL CHECK (subtotal >= 0),
  currency               char(3) NOT NULL DEFAULT 'EGP',
  customer_note          text,
  internal_note          text,
  confirmed_at           timestamptz,
  checked_in_at          timestamptz,
  started_at             timestamptz,
  completed_at           timestamptz,
  cancelled_at           timestamptz,
  cancelled_by           actor_type,
  cancellation_reason    text,
  no_show_at             timestamptz,
  created_by_user_id     uuid REFERENCES users(id),
  created_by_customer_id uuid,
  queue_entry_id         uuid,      -- FK added in 0006
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  CHECK (ends_at > starts_at),
  CHECK (blocked_until >= ends_at),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  -- barber must belong to the appointment's branch at booking time is checked
  -- by the API (branch moves must not rewrite history, so no FK to current branch)
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, created_by_customer_id) REFERENCES customers(salon_id, id),
  CONSTRAINT appointments_no_overlap EXCLUDE USING gist (staff_id WITH =, time_range WITH &&)
    WHERE (status IN ('pending', 'confirmed', 'checked_in', 'in_progress'))
);
CREATE INDEX idx_appointments_branch_start ON appointments (salon_id, branch_id, starts_at);
CREATE INDEX idx_appointments_staff_start ON appointments (salon_id, staff_id, starts_at);
CREATE INDEX idx_appointments_customer ON appointments (salon_id, customer_id, starts_at DESC);
CREATE INDEX idx_appointments_status ON appointments (salon_id, status, starts_at);
CREATE TRIGGER trg_appointments_updated BEFORE UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE appointment_items (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id                   uuid NOT NULL REFERENCES salons(id),
  appointment_id             uuid NOT NULL,
  service_id                 uuid NOT NULL,
  sequence                   smallint NOT NULL CHECK (sequence > 0),
  service_name_ar_snapshot   text NOT NULL,
  service_name_en_snapshot   text,
  price_snapshot             numeric(12,2) NOT NULL CHECK (price_snapshot >= 0),
  duration_minutes_snapshot  integer NOT NULL CHECK (duration_minutes_snapshot > 0),
  buffer_minutes_snapshot    integer NOT NULL DEFAULT 0 CHECK (buffer_minutes_snapshot >= 0),
  starts_at                  timestamptz NOT NULL,
  ends_at                    timestamptz NOT NULL,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (appointment_id, sequence),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id),
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id)
);

CREATE TABLE appointment_status_history (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id               uuid NOT NULL REFERENCES salons(id),
  appointment_id         uuid NOT NULL,
  from_status            appointment_status,
  to_status              appointment_status NOT NULL,
  actor_type             actor_type NOT NULL,
  changed_by_user_id     uuid REFERENCES users(id),
  changed_by_customer_id uuid,
  reason                 text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id),
  FOREIGN KEY (salon_id, changed_by_customer_id) REFERENCES customers(salon_id, id)
);
CREATE INDEX idx_appt_status_hist ON appointment_status_history (salon_id, appointment_id, created_at);
CREATE TRIGGER trg_appt_status_hist_immutable BEFORE UPDATE OR DELETE ON appointment_status_history FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE appointment_reschedule_history (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id               uuid NOT NULL REFERENCES salons(id),
  appointment_id         uuid NOT NULL,
  old_starts_at          timestamptz NOT NULL,
  old_ends_at            timestamptz NOT NULL,
  old_staff_id           uuid NOT NULL,
  new_starts_at          timestamptz NOT NULL,
  new_ends_at            timestamptz NOT NULL,
  new_staff_id           uuid NOT NULL,
  actor_type             actor_type NOT NULL,
  changed_by_user_id     uuid REFERENCES users(id),
  changed_by_customer_id uuid,
  reason                 text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id),
  FOREIGN KEY (salon_id, old_staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, new_staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, changed_by_customer_id) REFERENCES customers(salon_id, id)
);
CREATE TRIGGER trg_appt_resched_hist_immutable BEFORE UPDATE OR DELETE ON appointment_reschedule_history FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Short-lived slot holds while a customer completes a booking.
CREATE TABLE booking_holds (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    uuid NOT NULL REFERENCES salons(id),
  branch_id   uuid NOT NULL,
  staff_id    uuid NOT NULL,
  customer_id uuid,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  hold_token  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id)
);
CREATE INDEX idx_booking_holds_staff ON booking_holds USING gist (staff_id, tstzrange(starts_at, ends_at));
CREATE INDEX idx_booking_holds_expiry ON booking_holds (expires_at);
