import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { adminAuthorized, weekDates } from "@/lib/timeclock";

// GET ?week_ending=YYYY-MM-DD&contract_id=N — entries for a week.
// GET ?live=1 — currently-open entries (who is on the clock now).
export async function GET(request) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const { searchParams } = new URL(request.url);

    if (searchParams.get("live")) {
      const rows = await query(
        `SELECT t.*, e.full_name, e.crew, c.name AS contract_name,
                p.within_geofence, p.distance_m
         FROM tc_entries t
         JOIN tc_employees e ON e.id = t.employee_id
         LEFT JOIN tc_contracts c ON c.id = t.contract_id
         LEFT JOIN tc_punches p ON p.id = t.in_punch_id
         WHERE t.status IN ('open', 'missing_out', 'missing_in')
         ORDER BY t.clock_in DESC NULLS LAST
         LIMIT 100`
      );
      return NextResponse.json(rows);
    }

    const weekEndingStr = searchParams.get("week_ending");
    if (!weekEndingStr) {
      return NextResponse.json({ error: "week_ending is required" }, { status: 400 });
    }
    const dates = weekDates(weekEndingStr);
    const params = [dates[0], dates[6]];
    let filter = "";
    if (searchParams.get("contract_id")) {
      params.push(searchParams.get("contract_id"));
      filter = " AND t.contract_id = $3";
    }
    const rows = await query(
      `SELECT t.*, t.work_date::text AS work_date, e.full_name, e.crew,
              c.name AS contract_name,
              pin.within_geofence AS in_geofence, pin.distance_m AS in_distance_m,
              pout.within_geofence AS out_geofence, pout.distance_m AS out_distance_m
       FROM tc_entries t
       JOIN tc_employees e ON e.id = t.employee_id
       LEFT JOIN tc_contracts c ON c.id = t.contract_id
       LEFT JOIN tc_punches pin ON pin.id = t.in_punch_id
       LEFT JOIN tc_punches pout ON pout.id = t.out_punch_id
       WHERE t.work_date BETWEEN $1 AND $2${filter}
       ORDER BY t.work_date, e.full_name`,
      params
    );
    return NextResponse.json(rows);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
