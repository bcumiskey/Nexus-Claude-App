-- ============================================
-- TIMECLOCK + CERTIFIED PAYROLL SCHEMA
-- Shift sign-in links, GPS punches, time entries,
-- and WH-347-style certified payroll for federal contracts.
-- Idempotent — safe to run multiple times.
-- ============================================

-- Federal contracts / job sites. Geofence is used to verify
-- punches happen at the site.
CREATE TABLE IF NOT EXISTS tc_contracts (
    id                  SERIAL PRIMARY KEY,
    name                TEXT NOT NULL,
    contract_no         TEXT,
    contracting_agency  TEXT,
    project_location    TEXT,
    site_lat            DOUBLE PRECISION,
    site_lng            DOUBLE PRECISION,
    geofence_m          INTEGER NOT NULL DEFAULT 300,
    is_federal          BOOLEAN NOT NULL DEFAULT TRUE,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The two 12-hour crews covering 24 hours.
CREATE TABLE IF NOT EXISTS tc_shifts (
    id          SERIAL PRIMARY KEY,
    crew        TEXT NOT NULL UNIQUE,
    label       TEXT NOT NULL,
    start_time  TIME NOT NULL,
    end_time    TIME NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO tc_shifts (crew, label, start_time, end_time) VALUES
    ('day',   'Day Shift',   '06:00', '18:00'),
    ('night', 'Night Shift', '18:00', '06:00')
ON CONFLICT (crew) DO NOTHING;

-- Employees. Rate/classification fields feed the certified payroll.
-- employee_no is the identifier shown on WH-347 (never store full SSN).
CREATE TABLE IF NOT EXISTS tc_employees (
    id                  SERIAL PRIMARY KEY,
    full_name           TEXT NOT NULL,
    phone               TEXT,
    email               TEXT,
    employee_no         TEXT,
    ssn_last4           TEXT,
    work_classification TEXT NOT NULL DEFAULT 'Laborer',
    base_rate           NUMERIC(8,2) NOT NULL DEFAULT 0,
    fringe_rate         NUMERIC(8,2) NOT NULL DEFAULT 0,
    crew                TEXT NOT NULL DEFAULT 'day',
    contract_id         INTEGER REFERENCES tc_contracts(id) ON DELETE SET NULL,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One-time sign-in/out links. Token is stored hashed; each link is
-- valid for 15 minutes and single-use.
CREATE TABLE IF NOT EXISTS tc_shift_links (
    id          SERIAL PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES tc_employees(id) ON DELETE CASCADE,
    contract_id INTEGER REFERENCES tc_contracts(id) ON DELETE SET NULL,
    action      TEXT NOT NULL CHECK (action IN ('in','out')),
    token_hash  TEXT NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tc_links_emp ON tc_shift_links(employee_id, created_at DESC);

-- Raw punch records: immutable evidence of each sign-in/out,
-- including GPS fix, geofence result, device info, and the legal
-- attestation the employee agreed to.
CREATE TABLE IF NOT EXISTS tc_punches (
    id              SERIAL PRIMARY KEY,
    shift_link_id   INTEGER REFERENCES tc_shift_links(id) ON DELETE SET NULL,
    employee_id     INTEGER NOT NULL REFERENCES tc_employees(id) ON DELETE CASCADE,
    contract_id     INTEGER REFERENCES tc_contracts(id) ON DELETE SET NULL,
    action          TEXT NOT NULL CHECK (action IN ('in','out')),
    punched_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    lat             DOUBLE PRECISION,
    lng             DOUBLE PRECISION,
    accuracy_m      DOUBLE PRECISION,
    distance_m      DOUBLE PRECISION,
    within_geofence BOOLEAN,
    ip              TEXT,
    user_agent      TEXT,
    attestation     TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tc_punches_emp ON tc_punches(employee_id, punched_at DESC);

-- Paired in/out per employee per work day. work_date is the local
-- date of clock-in (night shift hours are attributed to the day the
-- shift started). Corrections preserve the original times — required
-- for DOL recordkeeping.
CREATE TABLE IF NOT EXISTS tc_entries (
    id                  SERIAL PRIMARY KEY,
    employee_id         INTEGER NOT NULL REFERENCES tc_employees(id) ON DELETE CASCADE,
    contract_id         INTEGER REFERENCES tc_contracts(id) ON DELETE SET NULL,
    work_date           DATE NOT NULL,
    in_punch_id         INTEGER REFERENCES tc_punches(id),
    out_punch_id        INTEGER REFERENCES tc_punches(id),
    clock_in            TIMESTAMPTZ,
    clock_out           TIMESTAMPTZ,
    hours               NUMERIC(6,2),
    status              TEXT NOT NULL DEFAULT 'open',
    correction_note     TEXT,
    corrected_by        TEXT,
    original_clock_in   TIMESTAMPTZ,
    original_clock_out  TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tc_entries_emp_date ON tc_entries(employee_id, work_date);
CREATE INDEX IF NOT EXISTS idx_tc_entries_contract_date ON tc_entries(contract_id, work_date);

-- One row per approved certified payroll week per contract.
-- payroll_no is the sequential number printed on the WH-347.
CREATE TABLE IF NOT EXISTS tc_payroll_weeks (
    id           SERIAL PRIMARY KEY,
    contract_id  INTEGER NOT NULL REFERENCES tc_contracts(id) ON DELETE CASCADE,
    week_ending  DATE NOT NULL,
    payroll_no   INTEGER NOT NULL,
    status       TEXT NOT NULL DEFAULT 'approved',
    approved_by  TEXT,
    approved_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contract_id, week_ending)
);

-- Frozen per-employee lines for an approved week. Employee details
-- and rates are copied so later edits can't change a certified report.
-- day_hours: {"2026-06-29": {"st": 8, "ot": 4}, ...}
CREATE TABLE IF NOT EXISTS tc_payroll_lines (
    id              SERIAL PRIMARY KEY,
    payroll_week_id INTEGER NOT NULL REFERENCES tc_payroll_weeks(id) ON DELETE CASCADE,
    employee_id     INTEGER NOT NULL,
    employee_name   TEXT NOT NULL,
    employee_no     TEXT,
    classification  TEXT,
    base_rate       NUMERIC(8,2) NOT NULL DEFAULT 0,
    fringe_rate     NUMERIC(8,2) NOT NULL DEFAULT 0,
    day_hours       JSONB NOT NULL DEFAULT '{}',
    st_hours        NUMERIC(6,2) NOT NULL DEFAULT 0,
    ot_hours        NUMERIC(6,2) NOT NULL DEFAULT 0,
    gross           NUMERIC(10,2) NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tc_lines_week ON tc_payroll_lines(payroll_week_id);

-- Timeclock settings (kept in the shared settings table)
INSERT INTO settings (key, value) VALUES
    ('tc_timezone', 'America/New_York'),
    ('tc_week_ending_dow', '6'),
    ('tc_link_ttl_minutes', '15')
ON CONFLICT (key) DO NOTHING;
