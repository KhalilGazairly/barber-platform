-- =====================================================================
-- 0006 Module F: Queue management (decision #4: BOTH)
-- =====================================================================
CREATE TYPE queue_status            AS ENUM ('open', 'paused', 'closed');
CREATE TYPE queue_entry_status      AS ENUM ('waiting', 'called', 'serving', 'completed', 'skipped', 'cancelled', 'no_show');
CREATE TYPE queue_assignment_type   AS ENUM ('customer_choice', 'automatic', 'manual');

CREATE TABLE queues (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id        uuid NOT NULL REFERENCES salons(id),
  branch_id       uuid NOT NULL,
  queue_date      date NOT NULL,      -- local (branch timezone) business date
  status          queue_status NOT NULL DEFAULT 'open',
  assignment_mode queue_assignment_mode NOT NULL,
  last_ticket_number integer NOT NULL DEFAULT 0 CHECK (last_ticket_number >= 0),
  opened_at       timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (branch_id, queue_date),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id)
);
CREATE TRIGGER trg_queues_updated BEFORE UPDATE ON queues FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE queue_entries (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id                   uuid NOT NULL REFERENCES salons(id),
  queue_id                   uuid NOT NULL,
  branch_id                  uuid NOT NULL,
  customer_id                uuid NOT NULL,
  ticket_number              integer NOT NULL CHECK (ticket_number > 0),
  status                     queue_entry_status NOT NULL DEFAULT 'waiting',
  source                     booking_source NOT NULL,
  requested_staff_id         uuid,
  assigned_staff_id          uuid,
  assignment_type            queue_assignment_type NOT NULL,
  services_snapshot          jsonb NOT NULL,   -- [{service_id,name_ar,name_en,price,duration_minutes}]
  estimated_duration_minutes integer NOT NULL CHECK (estimated_duration_minutes > 0),
  position                   integer,          -- 1-based among waiting entries of assigned barber
  estimated_wait_minutes     integer CHECK (estimated_wait_minutes >= 0),
  estimated_start_at         timestamptz,
  turn_notified_at           timestamptz,
  joined_at                  timestamptz NOT NULL DEFAULT now(),
  called_at                  timestamptz,
  started_at                 timestamptz,
  completed_at               timestamptz,
  skipped_at                 timestamptz,
  cancelled_at               timestamptz,
  appointment_id             uuid,
  created_by_user_id         uuid REFERENCES users(id),
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (queue_id, ticket_number),
  FOREIGN KEY (salon_id, queue_id) REFERENCES queues(salon_id, id),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  FOREIGN KEY (salon_id, requested_staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, assigned_staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id),
  CHECK (status IN ('waiting', 'cancelled') OR assigned_staff_id IS NOT NULL),
  CHECK (assignment_type <> 'customer_choice' OR requested_staff_id IS NOT NULL)
);
-- BR-Q-2: no duplicate active entries per customer per queue
CREATE UNIQUE INDEX uq_queue_active_customer ON queue_entries (queue_id, customer_id)
  WHERE status IN ('waiting', 'called', 'serving');
-- a barber serves one customer at a time
CREATE UNIQUE INDEX uq_queue_staff_serving ON queue_entries (assigned_staff_id)
  WHERE status = 'serving';
CREATE INDEX idx_queue_entries_queue_status ON queue_entries (salon_id, queue_id, status, ticket_number);
CREATE TRIGGER trg_queue_entries_updated BEFORE UPDATE ON queue_entries FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE appointments
  ADD FOREIGN KEY (salon_id, queue_entry_id) REFERENCES queue_entries(salon_id, id);

CREATE TABLE queue_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid NOT NULL REFERENCES salons(id),
  queue_id       uuid NOT NULL,
  queue_entry_id uuid,
  event_type     text NOT NULL,
  payload        jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_type     actor_type NOT NULL,
  actor_user_id  uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, queue_id) REFERENCES queues(salon_id, id),
  FOREIGN KEY (salon_id, queue_entry_id) REFERENCES queue_entries(salon_id, id)
);
CREATE INDEX idx_queue_events_entry ON queue_events (salon_id, queue_entry_id, created_at);
CREATE TRIGGER trg_queue_events_immutable BEFORE UPDATE OR DELETE ON queue_events FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
