import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { adminAuthorized, computePayrollWeek, weekDates } from "@/lib/timeclock";

function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// GET ?contract_id=N&week_ending=YYYY-MM-DD — WH-347-shaped CSV.
export async function GET(request) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const { searchParams } = new URL(request.url);
    const contractId = searchParams.get("contract_id");
    const weekEndingStr = searchParams.get("week_ending");
    if (!contractId || !weekEndingStr) {
      return NextResponse.json(
        { error: "contract_id and week_ending are required" },
        { status: 400 }
      );
    }

    const dates = weekDates(weekEndingStr);
    const approved = await query(
      `SELECT * FROM tc_payroll_weeks WHERE contract_id = $1 AND week_ending = $2`,
      [contractId, weekEndingStr]
    );
    let lines;
    if (approved.length) {
      lines = await query(
        `SELECT * FROM tc_payroll_lines WHERE payroll_week_id = $1 ORDER BY employee_name`,
        [approved[0].id]
      );
    } else {
      lines = (await computePayrollWeek(contractId, weekEndingStr)).lines;
    }

    const header = [
      "Name", "ID Number", "Work Classification",
      ...dates.flatMap((d) => [`${d} ST`, `${d} OT`]),
      "Total ST", "Total OT", "Base Rate", "Fringe Rate", "OT Rate", "Gross Earned",
    ];
    const rows = lines.map((l) => {
      const dh = typeof l.day_hours === "string" ? JSON.parse(l.day_hours) : l.day_hours;
      return [
        l.employee_name, l.employee_no, l.classification,
        ...dates.flatMap((d) => [dh?.[d]?.st ?? 0, dh?.[d]?.ot ?? 0]),
        l.st_hours, l.ot_hours,
        Number(l.base_rate).toFixed(2), Number(l.fringe_rate).toFixed(2),
        (Number(l.base_rate) * 1.5).toFixed(2), Number(l.gross).toFixed(2),
      ];
    });

    const csv = [header, ...rows].map((r) => r.map(csvEscape).join(",")).join("\n");
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="certified-payroll-${weekEndingStr}-contract-${contractId}.csv"`,
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
