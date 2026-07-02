import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { adminAuthorized } from "@/lib/timeclock";

export async function GET(request) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const employees = await query(
      `SELECT e.*, c.name AS contract_name
       FROM tc_employees e
       LEFT JOIN tc_contracts c ON c.id = e.contract_id
       ORDER BY e.is_active DESC, e.full_name`
    );
    return NextResponse.json(employees);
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
    if (!b.full_name) {
      return NextResponse.json({ error: "full_name is required" }, { status: 400 });
    }
    const rows = await query(
      `INSERT INTO tc_employees
        (full_name, phone, email, employee_no, ssn_last4, work_classification,
         base_rate, fringe_rate, crew, contract_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        b.full_name,
        b.phone || null,
        b.email || null,
        b.employee_no || null,
        b.ssn_last4 || null,
        b.work_classification || "Laborer",
        b.base_rate || 0,
        b.fringe_rate || 0,
        b.crew === "night" ? "night" : "day",
        b.contract_id || null,
      ]
    );
    return NextResponse.json(rows[0], { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
