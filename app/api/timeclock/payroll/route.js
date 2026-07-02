import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { adminAuthorized, computePayrollWeek, weekDates } from "@/lib/timeclock";

// GET ?contract_id=N&week_ending=YYYY-MM-DD
// Returns the certified payroll for the week: frozen lines if the
// week was approved, otherwise a live draft computed from entries.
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

    const contracts = await query("SELECT * FROM tc_contracts WHERE id = $1", [contractId]);
    if (!contracts.length) {
      return NextResponse.json({ error: "contract not found" }, { status: 404 });
    }

    const approved = await query(
      `SELECT * FROM tc_payroll_weeks WHERE contract_id = $1 AND week_ending = $2`,
      [contractId, weekEndingStr]
    );

    if (approved.length) {
      const lines = await query(
        `SELECT * FROM tc_payroll_lines WHERE payroll_week_id = $1 ORDER BY employee_name`,
        [approved[0].id]
      );
      return NextResponse.json({
        status: "approved",
        contract: contracts[0],
        week: approved[0],
        week_ending: weekEndingStr,
        dates: weekDates(weekEndingStr),
        lines,
      });
    }

    const draft = await computePayrollWeek(contractId, weekEndingStr);
    // Unresolved entries block approval — surface them
    const issues = await query(
      `SELECT t.id, t.work_date::text AS work_date, t.status, e.full_name
       FROM tc_entries t JOIN tc_employees e ON e.id = t.employee_id
       WHERE t.contract_id = $1 AND t.work_date BETWEEN $2 AND $3
         AND t.status IN ('open','missing_out','missing_in')`,
      [contractId, draft.dates[0], draft.dates[6]]
    );
    return NextResponse.json({
      status: "draft",
      contract: contracts[0],
      week_ending: weekEndingStr,
      dates: draft.dates,
      lines: draft.lines,
      issues,
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST { contract_id, week_ending, approved_by } — approve the week.
// Recomputes from entries, freezes the lines, and assigns the next
// sequential payroll number for the contract.
export async function POST(request) {
  if (!adminAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const b = await request.json();
    if (!b.contract_id || !b.week_ending) {
      return NextResponse.json(
        { error: "contract_id and week_ending are required" },
        { status: 400 }
      );
    }

    const existing = await query(
      `SELECT id FROM tc_payroll_weeks WHERE contract_id = $1 AND week_ending = $2`,
      [b.contract_id, b.week_ending]
    );
    if (existing.length) {
      return NextResponse.json({ error: "week already approved" }, { status: 409 });
    }

    const draft = await computePayrollWeek(b.contract_id, b.week_ending);
    const unresolved = await query(
      `SELECT COUNT(*)::int AS cnt FROM tc_entries
       WHERE contract_id = $1 AND work_date BETWEEN $2 AND $3
         AND status IN ('open','missing_out','missing_in')`,
      [b.contract_id, draft.dates[0], draft.dates[6]]
    );
    if (unresolved[0].cnt > 0 && !b.force) {
      return NextResponse.json(
        { error: `${unresolved[0].cnt} entries need correction before approval (missing punches). Fix them in Weekly Review, or approve with force.` },
        { status: 409 }
      );
    }

    const seq = await query(
      `SELECT COALESCE(MAX(payroll_no), 0) + 1 AS next FROM tc_payroll_weeks WHERE contract_id = $1`,
      [b.contract_id]
    );
    const weekRows = await query(
      `INSERT INTO tc_payroll_weeks (contract_id, week_ending, payroll_no, approved_by)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [b.contract_id, b.week_ending, seq[0].next, b.approved_by || "admin"]
    );
    const week = weekRows[0];

    for (const line of draft.lines) {
      await query(
        `INSERT INTO tc_payroll_lines
          (payroll_week_id, employee_id, employee_name, employee_no, classification,
           base_rate, fringe_rate, day_hours, st_hours, ot_hours, gross)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          week.id, line.employee_id, line.employee_name, line.employee_no,
          line.classification, line.base_rate, line.fringe_rate,
          JSON.stringify(line.day_hours), line.st_hours, line.ot_hours, line.gross,
        ]
      );
    }

    return NextResponse.json({ ok: true, week, line_count: draft.lines.length }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
