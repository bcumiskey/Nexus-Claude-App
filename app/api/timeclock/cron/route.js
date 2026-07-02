import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { newToken, hashToken, getTcSettings, localParts } from "@/lib/timeclock";

// Auto-generates sign-in links when a shift starts and sign-out links
// when it ends. Schedule this endpoint every 5 minutes (Vercel Cron,
// GitHub Action, or any scheduler). The link window matches the TTL:
// links are created during the first 15 minutes after the boundary.
//
// If CRON_SECRET is set, requires "Authorization: Bearer <secret>".
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const { timezone, linkTtlMinutes } = await getTcSettings();
    const now = new Date();
    const { hour, minute } = localParts(now, timezone);
    const nowMin = hour * 60 + minute;

    const shifts = await query("SELECT * FROM tc_shifts WHERE is_active");
    const generated = [];

    for (const shift of shifts) {
      const [sh, sm] = shift.start_time.split(":").map(Number);
      const [eh, em] = shift.end_time.split(":").map(Number);
      const startMin = sh * 60 + sm;
      const endMin = eh * 60 + em;
      const inWindow = (boundary) => {
        const diff = (nowMin - boundary + 1440) % 1440;
        return diff >= 0 && diff < linkTtlMinutes;
      };

      const actions = [];
      if (inWindow(startMin)) actions.push("in");
      if (inWindow(endMin)) actions.push("out");

      for (const action of actions) {
        const employees = await query(
          `SELECT id, full_name, phone, email, contract_id FROM tc_employees
           WHERE crew = $1 AND is_active`,
          [shift.crew]
        );
        for (const emp of employees) {
          const existing = await query(
            `SELECT id FROM tc_shift_links
             WHERE employee_id = $1 AND action = $2 AND used_at IS NULL AND expires_at > NOW()`,
            [emp.id, action]
          );
          if (existing.length) continue;
          const token = newToken();
          await query(
            `INSERT INTO tc_shift_links (employee_id, contract_id, action, token_hash, expires_at)
             VALUES ($1,$2,$3,$4, NOW() + ($5 || ' minutes')::interval)`,
            [emp.id, emp.contract_id, action, hashToken(token), String(linkTtlMinutes)]
          );
          const origin = new URL(request.url).origin;
          generated.push({
            employee: emp.full_name,
            phone: emp.phone,
            email: emp.email,
            crew: shift.crew,
            action,
            url: `${origin}/punch/${token}`,
          });
        }
      }
    }

    // Delivery hook: if TIMECLOCK_WEBHOOK_URL is set, POST the batch
    // there (e.g. a Zapier/Twilio/SMS gateway that texts each employee
    // their link). Tokens are stored hashed, so this is the only place
    // the URLs exist after this response — without a webhook, generate
    // links manually from the dashboard instead.
    if (generated.length && process.env.TIMECLOCK_WEBHOOK_URL) {
      try {
        await fetch(process.env.TIMECLOCK_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ links: generated }),
        });
      } catch (err) {
        console.error("Timeclock webhook delivery failed:", err.message);
      }
    }

    return NextResponse.json({ generated: generated.length });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
