import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import {
  hashToken,
  haversineMeters,
  getTcSettings,
  localDateStr,
} from "@/lib/timeclock";

async function loadLink(token) {
  const rows = await query(
    `SELECT l.*, e.full_name, e.crew,
            c.id AS c_id, c.name AS contract_name, c.project_location,
            c.site_lat, c.site_lng, c.geofence_m
     FROM tc_shift_links l
     JOIN tc_employees e ON e.id = l.employee_id
     LEFT JOIN tc_contracts c ON c.id = l.contract_id
     WHERE l.token_hash = $1`,
    [hashToken(token)]
  );
  return rows[0] || null;
}

// Public: validate the link and return what the punch page needs.
export async function GET(request, { params }) {
  try {
    const { token } = await params;
    const link = await loadLink(token);
    if (!link) {
      return NextResponse.json({ error: "This link is not valid." }, { status: 404 });
    }
    if (link.used_at) {
      return NextResponse.json({ error: "This link has already been used." }, { status: 410 });
    }
    if (new Date(link.expires_at) < new Date()) {
      return NextResponse.json(
        { error: "This link has expired. Ask your supervisor for a new one." },
        { status: 410 }
      );
    }
    return NextResponse.json({
      employee_name: link.full_name,
      action: link.action,
      contract_name: link.contract_name,
      project_location: link.project_location,
      requires_location: link.site_lat != null && link.site_lng != null,
      expires_at: link.expires_at,
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// Public: perform the punch. Body: { lat, lng, accuracy_m, attestation_agreed }
export async function POST(request, { params }) {
  try {
    const { token } = await params;
    const b = await request.json();
    const link = await loadLink(token);
    if (!link) {
      return NextResponse.json({ error: "This link is not valid." }, { status: 404 });
    }
    if (link.used_at) {
      return NextResponse.json({ error: "This link has already been used." }, { status: 410 });
    }
    if (new Date(link.expires_at) < new Date()) {
      return NextResponse.json(
        { error: "This link has expired. Ask your supervisor for a new one." },
        { status: 410 }
      );
    }
    if (!b.attestation_agreed) {
      return NextResponse.json(
        { error: "You must certify the attestation to sign in." },
        { status: 400 }
      );
    }

    // Single-use: claim the link atomically so a double-tap can't punch twice
    const claimed = await query(
      `UPDATE tc_shift_links SET used_at = NOW()
       WHERE id = $1 AND used_at IS NULL RETURNING id`,
      [link.id]
    );
    if (!claimed.length) {
      return NextResponse.json({ error: "This link has already been used." }, { status: 410 });
    }

    const lat = typeof b.lat === "number" ? b.lat : null;
    const lng = typeof b.lng === "number" ? b.lng : null;
    let distance = null;
    let within = null;
    if (lat != null && lng != null && link.site_lat != null && link.site_lng != null) {
      distance = Math.round(haversineMeters(lat, lng, link.site_lat, link.site_lng));
      within = distance <= (link.geofence_m || 300);
    }

    const now = new Date();
    const verb = link.action === "in" ? "beginning" : "ending";
    const attestation =
      `I certify that I am ${link.full_name}, that I am ${verb} my shift ` +
      `at ${now.toISOString()}, that I personally submitted this record from my ` +
      `reported location, and that it is true and accurate.`;

    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      null;

    const punchRows = await query(
      `INSERT INTO tc_punches
        (shift_link_id, employee_id, contract_id, action, punched_at,
         lat, lng, accuracy_m, distance_m, within_geofence, ip, user_agent, attestation)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [
        link.id, link.employee_id, link.contract_id, link.action, now.toISOString(),
        lat, lng, b.accuracy_m ?? null, distance, within, ip,
        request.headers.get("user-agent") || null, attestation,
      ]
    );
    const punch = punchRows[0];

    const { timezone } = await getTcSettings();

    if (link.action === "in") {
      // Any lingering open entry means a missed punch-out — flag it
      await query(
        `UPDATE tc_entries SET status = 'missing_out', updated_at = NOW()
         WHERE employee_id = $1 AND status = 'open'`,
        [link.employee_id]
      );
      await query(
        `INSERT INTO tc_entries (employee_id, contract_id, work_date, in_punch_id, clock_in, status)
         VALUES ($1,$2,$3,$4,$5,'open')`,
        [link.employee_id, link.contract_id, localDateStr(now, timezone), punch.id, now.toISOString()]
      );
    } else {
      const open = await query(
        `SELECT id, clock_in FROM tc_entries
         WHERE employee_id = $1 AND status = 'open'
         ORDER BY clock_in DESC LIMIT 1`,
        [link.employee_id]
      );
      if (open.length) {
        const hours = (now - new Date(open[0].clock_in)) / 3600000;
        await query(
          `UPDATE tc_entries
           SET out_punch_id = $1, clock_out = $2, hours = $3, status = 'closed', updated_at = NOW()
           WHERE id = $4`,
          [punch.id, now.toISOString(), Math.round(hours * 100) / 100, open[0].id]
        );
      } else {
        // Punch-out with no matching punch-in — record it for correction
        await query(
          `INSERT INTO tc_entries (employee_id, contract_id, work_date, out_punch_id, clock_out, status)
           VALUES ($1,$2,$3,$4,$5,'missing_in')`,
          [link.employee_id, link.contract_id, localDateStr(now, timezone), punch.id, now.toISOString()]
        );
      }
    }

    return NextResponse.json({
      ok: true,
      action: link.action,
      employee_name: link.full_name,
      contract_name: link.contract_name,
      punched_at: now.toISOString(),
      distance_m: distance,
      within_geofence: within,
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
