import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { adminAuthorized, newToken, hashToken, getTcSettings } from "@/lib/timeclock";

// Recent links with status, for the dashboard.
export async function GET(request) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const links = await query(
      `SELECT l.id, l.employee_id, l.action, l.expires_at, l.used_at, l.created_at,
              e.full_name, e.crew, c.name AS contract_name,
              CASE WHEN l.used_at IS NOT NULL THEN 'used'
                   WHEN l.expires_at < NOW() THEN 'expired'
                   ELSE 'active' END AS status
       FROM tc_shift_links l
       JOIN tc_employees e ON e.id = l.employee_id
       LEFT JOIN tc_contracts c ON c.id = l.contract_id
       ORDER BY l.created_at DESC
       LIMIT 200`
    );
    return NextResponse.json(links);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// Generate links. Body: { action: 'in'|'out', crew?: 'day'|'night',
// employee_ids?: [..] }. Targets a crew or explicit employees; returns
// the plaintext URLs (shown once — only the hash is stored).
export async function POST(request) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const b = await request.json();
    const action = b.action === "out" ? "out" : "in";
    const { linkTtlMinutes } = await getTcSettings();

    let employees;
    if (Array.isArray(b.employee_ids) && b.employee_ids.length) {
      employees = await query(
        `SELECT id, full_name, phone, email, contract_id FROM tc_employees
         WHERE id = ANY($1::int[]) AND is_active`,
        [b.employee_ids]
      );
    } else {
      employees = await query(
        `SELECT id, full_name, phone, email, contract_id FROM tc_employees
         WHERE crew = $1 AND is_active`,
        [b.crew === "night" ? "night" : "day"]
      );
    }
    if (!employees.length) {
      return NextResponse.json({ error: "no matching active employees" }, { status: 400 });
    }

    const origin = new URL(request.url).origin;
    const results = [];
    for (const emp of employees) {
      // Tokens are stored hashed, so an existing live link's URL can't
      // be re-displayed — expire it and issue a fresh one instead.
      await query(
        `UPDATE tc_shift_links SET expires_at = NOW()
         WHERE employee_id = $1 AND action = $2 AND used_at IS NULL AND expires_at > NOW()`,
        [emp.id, action]
      );
      const token = newToken();
      const rows = await query(
        `INSERT INTO tc_shift_links (employee_id, contract_id, action, token_hash, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + ($5 || ' minutes')::interval)
         RETURNING id, expires_at`,
        [emp.id, emp.contract_id, action, hashToken(token), String(linkTtlMinutes)]
      );
      results.push({
        employee_id: emp.id,
        full_name: emp.full_name,
        phone: emp.phone,
        email: emp.email,
        action,
        url: `${origin}/punch/${token}`,
        expires_at: rows[0].expires_at,
      });
    }
    return NextResponse.json({ generated: results }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
