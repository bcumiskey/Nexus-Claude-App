import crypto from "crypto";
import { query } from "@/lib/db";

// ── Tokens ──

export function newToken() {
  return crypto.randomBytes(24).toString("base64url");
}

export function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

// ── Admin auth ──
// If TIMECLOCK_ADMIN_PIN is set, admin routes require the matching
// x-admin-pin header. Punch routes stay public (token-protected).

export function adminAuthorized(request) {
  const pin = process.env.TIMECLOCK_ADMIN_PIN;
  if (!pin) return true;
  const provided = request.headers.get("x-admin-pin") || "";
  return (
    provided.length === pin.length &&
    crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(pin))
  );
}

// ── Settings ──

export async function getTcSettings() {
  const rows = await query(
    "SELECT key, value FROM settings WHERE key IN ('tc_timezone','tc_week_ending_dow','tc_link_ttl_minutes')"
  );
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    timezone: map.tc_timezone || "America/New_York",
    weekEndingDow: Number(map.tc_week_ending_dow ?? 6), // 0=Sun … 6=Sat
    linkTtlMinutes: Number(map.tc_link_ttl_minutes ?? 15),
  };
}

// ── Geofence ──

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ── Timezone-aware dates ──

export function localParts(date, timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return {
    dateStr: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
  };
}

// Local calendar date (YYYY-MM-DD) for a timestamp.
export function localDateStr(date, timezone) {
  return localParts(date, timezone).dateStr;
}

// Week-ending date (YYYY-MM-DD) for a local date string, given the
// day-of-week the workweek ends on (default Saturday).
export function weekEnding(dateStr, endDow = 6) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const diff = (endDow - dt.getUTCDay() + 7) % 7;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

export function weekDates(weekEndingStr) {
  const [y, m, d] = weekEndingStr.split("-").map(Number);
  const end = new Date(Date.UTC(y, m - 1, d));
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(end);
    dt.setUTCDate(end.getUTCDate() - i);
    days.push(dt.toISOString().slice(0, 10));
  }
  return days;
}

// ── Overtime allocation ──
// FLSA / CWHSSA: overtime at 1.5x base rate after 40 hours in the
// workweek. Hours are walked chronologically; once the running total
// crosses 40, the remainder of that day (and all later days) is OT.
// entries: [{ work_date: 'YYYY-MM-DD', hours: number }]
// Returns { dayHours: {date: {st, ot}}, st, ot }

export function allocateOvertime(entries, otThreshold = 40) {
  const byDate = {};
  for (const e of entries) {
    const h = Number(e.hours) || 0;
    byDate[e.work_date] = (byDate[e.work_date] || 0) + h;
  }
  const dates = Object.keys(byDate).sort();
  const dayHours = {};
  let running = 0;
  let st = 0;
  let ot = 0;
  for (const date of dates) {
    const h = byDate[date];
    const stPart = Math.max(0, Math.min(h, otThreshold - running));
    const otPart = h - stPart;
    running += h;
    st += stPart;
    ot += otPart;
    dayHours[date] = {
      st: Math.round(stPart * 100) / 100,
      ot: Math.round(otPart * 100) / 100,
    };
  }
  return {
    dayHours,
    st: Math.round(st * 100) / 100,
    ot: Math.round(ot * 100) / 100,
  };
}

// Gross pay: straight time at base, OT at 1.5x base, fringe paid in
// cash on every hour worked (Davis-Bacon: the OT premium applies to
// the base rate only, not the fringe).
export function grossPay(st, ot, baseRate, fringeRate) {
  const base = Number(baseRate) || 0;
  const fringe = Number(fringeRate) || 0;
  const gross = st * base + ot * base * 1.5 + (st + ot) * fringe;
  return Math.round(gross * 100) / 100;
}

// ── Payroll week computation ──
// Computes the draft certified payroll for a contract + week from
// time entries. Used for the review screen and frozen on approval.

export async function computePayrollWeek(contractId, weekEndingStr) {
  const dates = weekDates(weekEndingStr);
  const rows = await query(
    `SELECT e.id AS employee_id, e.full_name, e.employee_no, e.ssn_last4,
            e.work_classification, e.base_rate, e.fringe_rate,
            t.work_date::text AS work_date, t.hours, t.status
     FROM tc_entries t
     JOIN tc_employees e ON e.id = t.employee_id
     WHERE t.contract_id = $1
       AND t.work_date BETWEEN $2 AND $3
       AND t.hours IS NOT NULL
     ORDER BY e.full_name, t.work_date`,
    [contractId, dates[0], dates[6]]
  );

  const byEmployee = new Map();
  for (const r of rows) {
    if (!byEmployee.has(r.employee_id)) byEmployee.set(r.employee_id, { info: r, entries: [] });
    byEmployee.get(r.employee_id).entries.push({ work_date: r.work_date, hours: r.hours });
  }

  const lines = [];
  for (const { info, entries } of byEmployee.values()) {
    const { dayHours, st, ot } = allocateOvertime(entries);
    lines.push({
      employee_id: info.employee_id,
      employee_name: info.full_name,
      employee_no: info.employee_no || (info.ssn_last4 ? `XXX-XX-${info.ssn_last4}` : ""),
      classification: info.work_classification,
      base_rate: Number(info.base_rate),
      fringe_rate: Number(info.fringe_rate),
      day_hours: dayHours,
      st_hours: st,
      ot_hours: ot,
      gross: grossPay(st, ot, info.base_rate, info.fringe_rate),
    });
  }
  return { week_ending: weekEndingStr, dates, lines };
}
