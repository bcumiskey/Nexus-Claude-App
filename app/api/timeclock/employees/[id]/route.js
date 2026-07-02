import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { adminAuthorized } from "@/lib/timeclock";

const FIELDS = [
  "full_name", "phone", "email", "employee_no", "ssn_last4",
  "work_classification", "base_rate", "fringe_rate", "crew",
  "contract_id", "is_active",
];

export async function PATCH(request, { params }) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const { id } = await params;
    const b = await request.json();
    const sets = [];
    const values = [];
    for (const f of FIELDS) {
      if (f in b) {
        values.push(b[f]);
        sets.push(`${f} = $${values.length}`);
      }
    }
    if (!sets.length) {
      return NextResponse.json({ error: "no fields to update" }, { status: 400 });
    }
    values.push(id);
    const rows = await query(
      `UPDATE tc_employees SET ${sets.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length} RETURNING *`,
      values
    );
    if (!rows.length) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    return NextResponse.json(rows[0]);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
