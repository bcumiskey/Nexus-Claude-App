import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { adminAuthorized } from "@/lib/timeclock";

// Correct an entry's times. The original clock in/out are preserved
// the first time an entry is corrected (DOL recordkeeping), and a
// correction note is required.
export async function PATCH(request, { params }) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const { id } = await params;
    const b = await request.json();
    if (!b.correction_note) {
      return NextResponse.json({ error: "correction_note is required" }, { status: 400 });
    }
    const existing = await query("SELECT * FROM tc_entries WHERE id = $1", [id]);
    if (!existing.length) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    const e = existing[0];
    const clockIn = b.clock_in ?? e.clock_in;
    const clockOut = b.clock_out ?? e.clock_out;
    const hours =
      clockIn && clockOut
        ? Math.round(((new Date(clockOut) - new Date(clockIn)) / 3600000) * 100) / 100
        : null;
    if (hours != null && hours < 0) {
      return NextResponse.json({ error: "clock_out is before clock_in" }, { status: 400 });
    }

    const rows = await query(
      `UPDATE tc_entries SET
         clock_in = $1,
         clock_out = $2,
         hours = $3,
         status = CASE WHEN $1::timestamptz IS NOT NULL AND $2::timestamptz IS NOT NULL
                       THEN 'corrected' ELSE status END,
         correction_note = $4,
         corrected_by = $5,
         original_clock_in = COALESCE(original_clock_in, $6),
         original_clock_out = COALESCE(original_clock_out, $7),
         updated_at = NOW()
       WHERE id = $8 RETURNING *`,
      [
        clockIn, clockOut, hours,
        b.correction_note, b.corrected_by || "admin",
        e.clock_in, e.clock_out, id,
      ]
    );
    return NextResponse.json(rows[0]);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
