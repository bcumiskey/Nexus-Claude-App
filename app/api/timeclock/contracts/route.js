import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { adminAuthorized } from "@/lib/timeclock";

export async function GET(request) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const contracts = await query(
      `SELECT c.*,
        (SELECT COUNT(*) FROM tc_employees WHERE contract_id = c.id AND is_active)::int AS employee_count
       FROM tc_contracts c
       ORDER BY c.is_active DESC, c.name`
    );
    return NextResponse.json(contracts);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const b = await request.json();
    if (!b.name) {
      return NextResponse.json({ error: "name is required" }, { status: 400 });
    }
    const rows = await query(
      `INSERT INTO tc_contracts
        (name, contract_no, contracting_agency, project_location,
         site_lat, site_lng, geofence_m, is_federal)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        b.name,
        b.contract_no || null,
        b.contracting_agency || null,
        b.project_location || null,
        b.site_lat ?? null,
        b.site_lng ?? null,
        b.geofence_m || 300,
        b.is_federal !== false,
      ]
    );
    return NextResponse.json(rows[0], { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
