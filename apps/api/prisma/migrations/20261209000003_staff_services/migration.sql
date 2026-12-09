-- =====================================================================
-- 0003 Module C: Staff & Services
-- Working periods are stored as minutes from local midnight of the
-- branch timezone. end_minute may exceed 1440 (crosses midnight), up to 2880.
-- day_of_week: 0 = Sunday ... 6 = Saturday (JS convention).
-- =====================================================================
CREATE TYPE staff_status   AS ENUM ('active', 'inactive', 'terminated');
CREATE TYPE time_off_type  AS ENUM ('vacation', 'sick', 'personal', 'other');

CREATE TABLE branch_working_hours (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id     uuid NOT NULL REFERENCES salons(id),
  branch_id    uuid NOT NULL,
  day_of_week  smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_minute smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute   smallint NOT NULL CHECK (end_minute <= 2880),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (end_minute > start_minute),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  EXCLUDE USING gist (branch_id WITH =, day_of_week WITH =, int4range(start_minute, end_minute) WITH &&)
);

CREATE TABLE staff (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id         uuid NOT NULL REFERENCES salons(id),
  branch_id        uuid NOT NULL,             -- the ONE active branch (decision #3)
  user_id          uuid REFERENCES users(id), -- login account, if the barber uses the app
  display_name     text NOT NULL CHECK (length(trim(display_name)) > 0),
  phone_normalized text,
  title            text,
  bio              text,
  photo_url        text,
  is_bookable      boolean NOT NULL DEFAULT true,
  status           staff_status NOT NULL DEFAULT 'active',
  hired_on         date,
  terminated_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, branch_id, id),
  UNIQUE (salon_id, user_id),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id)
);
CREATE INDEX idx_staff_branch ON staff (salon_id, branch_id) WHERE status = 'active';
CREATE TRIGGER trg_staff_updated BEFORE UPDATE ON staff FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE staff_branch_history (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id               uuid NOT NULL REFERENCES salons(id),
  staff_id               uuid NOT NULL,
  branch_id              uuid NOT NULL,
  started_at             timestamptz NOT NULL DEFAULT now(),
  ended_at               timestamptz,
  reason                 text,
  changed_by_user_id     uuid REFERENCES users(id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at > started_at),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  EXCLUDE USING gist (staff_id WITH =, tstzrange(started_at, ended_at, '[)') WITH &&)
);
CREATE UNIQUE INDEX uq_staff_open_branch_period ON staff_branch_history (staff_id) WHERE ended_at IS NULL;

CREATE TABLE staff_working_hours (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id     uuid NOT NULL REFERENCES salons(id),
  staff_id     uuid NOT NULL,
  day_of_week  smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_minute smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute   smallint NOT NULL CHECK (end_minute <= 2880),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (end_minute > start_minute),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id),
  EXCLUDE USING gist (staff_id WITH =, day_of_week WITH =, int4range(start_minute, end_minute) WITH &&)
);

CREATE TABLE staff_time_off (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  staff_id           uuid NOT NULL,
  type               time_off_type NOT NULL DEFAULT 'other',
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  reason             text,
  created_by_user_id uuid REFERENCES users(id),
  cancelled_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id)
);
CREATE INDEX idx_time_off_staff ON staff_time_off USING gist (staff_id, tstzrange(starts_at, ends_at)) WHERE cancelled_at IS NULL;

CREATE TABLE service_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    uuid NOT NULL REFERENCES salons(id),
  name_ar     text NOT NULL,
  name_en     text,
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id)
);
CREATE TRIGGER trg_service_categories_updated BEFORE UPDATE ON service_categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE services (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id                 uuid NOT NULL REFERENCES salons(id),
  category_id              uuid,
  name_ar                  text NOT NULL CHECK (length(trim(name_ar)) > 0),
  name_en                  text,
  description              text,
  default_price            numeric(12,2) NOT NULL CHECK (default_price >= 0),
  default_duration_minutes integer NOT NULL CHECK (default_duration_minutes BETWEEN 5 AND 600),
  buffer_minutes           integer CHECK (buffer_minutes BETWEEN 0 AND 120), -- NULL = salon default
  is_active                boolean NOT NULL DEFAULT true,
  is_bookable_online       boolean NOT NULL DEFAULT true,
  sort_order               integer NOT NULL DEFAULT 0,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  FOREIGN KEY (salon_id, category_id) REFERENCES service_categories(salon_id, id)
);
CREATE TRIGGER trg_services_updated BEFORE UPDATE ON services FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE branch_services (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id          uuid NOT NULL REFERENCES salons(id),
  branch_id         uuid NOT NULL,
  service_id        uuid NOT NULL,
  price             numeric(12,2) CHECK (price >= 0),                    -- NULL = service default
  duration_minutes  integer CHECK (duration_minutes BETWEEN 5 AND 600),   -- NULL = service default
  is_available      boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (branch_id, service_id),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id)
);
CREATE TRIGGER trg_branch_services_updated BEFORE UPDATE ON branch_services FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE staff_services (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id                uuid NOT NULL REFERENCES salons(id),
  staff_id                uuid NOT NULL,
  service_id              uuid NOT NULL,
  custom_duration_minutes integer CHECK (custom_duration_minutes BETWEEN 5 AND 600),
  created_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (staff_id, service_id),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id)
);
