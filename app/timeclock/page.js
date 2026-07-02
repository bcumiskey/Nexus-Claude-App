"use client";

import { useState, useEffect, useCallback } from "react";

// ── API helper (adds admin PIN header when one has been set) ──

async function api(path, opts = {}) {
  const pin = typeof localStorage !== "undefined" ? localStorage.getItem("tc_admin_pin") : null;
  const res = await fetch(`/api/timeclock${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(pin ? { "x-admin-pin": pin } : {}),
      ...opts.headers,
    },
    ...opts,
  });
  if (res.status === 401) {
    const entered = window.prompt("Admin PIN required:");
    if (entered) {
      localStorage.setItem("tc_admin_pin", entered);
      return api(path, opts);
    }
    throw new Error("Unauthorized");
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// ── Shared bits ──

const S = {
  card: { background: "var(--bg-secondary)", border: "1px solid var(--border)", borderRadius: 10, padding: 16 },
  input: {
    background: "var(--bg-tertiary)", border: "1px solid var(--border)", borderRadius: 6,
    padding: "8px 10px", color: "var(--text-primary)", fontSize: 13, outline: "none", width: "100%",
  },
  btn: {
    background: "var(--accent)", color: "#06060b", border: "none", borderRadius: 6,
    padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer",
  },
  btnGhost: {
    background: "var(--bg-elevated)", color: "var(--text-primary)", border: "1px solid var(--border-active)",
    borderRadius: 6, padding: "8px 14px", fontSize: 13, cursor: "pointer",
  },
  th: {
    textAlign: "left", padding: "8px 10px", fontSize: 11, textTransform: "uppercase",
    letterSpacing: 1, color: "var(--text-muted)", borderBottom: "1px solid var(--border)",
  },
  td: { padding: "8px 10px", fontSize: 13, borderBottom: "1px solid var(--border)" },
  label: { fontSize: 11, color: "var(--text-secondary)", display: "block", marginBottom: 4 },
};

function fmtTime(ts) {
  return ts ? new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
}

function defaultWeekEnding() {
  // Next Saturday (or today if Saturday)
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
}

// ── Live board ──

function LiveBoard() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    api("/entries?live=1").then(setRows).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <div style={S.card}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12 }}>
        <h2 style={{ fontSize: 15 }}>On the clock now</h2>
        <button style={S.btnGhost} onClick={load}>Refresh</button>
      </div>
      {error && <div style={{ color: "var(--danger)", fontSize: 13 }}>{error}</div>}
      {!rows.length && <div style={{ color: "var(--text-muted)", fontSize: 13 }}>Nobody is clocked in.</div>}
      {rows.length > 0 && (
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr>
            <th style={S.th}>Employee</th><th style={S.th}>Crew</th><th style={S.th}>Site</th>
            <th style={S.th}>Clocked in</th><th style={S.th}>Location</th><th style={S.th}>Status</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={S.td}>{r.full_name}</td>
                <td style={S.td}>{r.crew}</td>
                <td style={S.td}>{r.contract_name || "—"}</td>
                <td style={S.td}>{fmtTime(r.clock_in)}</td>
                <td style={S.td}>
                  {r.within_geofence === true ? "✓ on site" : r.within_geofence === false ? `⚠️ ${Math.round(r.distance_m)}m away` : "—"}
                </td>
                <td style={{ ...S.td, color: r.status === "open" ? "var(--accent)" : "var(--warning)" }}>
                  {r.status === "open" ? "working" : r.status.replace("_", " ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ── Shift links ──

function LinksTab() {
  const [crew, setCrew] = useState("day");
  const [action, setAction] = useState("in");
  const [generated, setGenerated] = useState(null);
  const [recent, setRecent] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const loadRecent = useCallback(() => {
    api("/shift-links").then(setRecent).catch(() => {});
  }, []);
  useEffect(loadRecent, [loadRecent]);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await api("/shift-links", { method: "POST", body: JSON.stringify({ crew, action }) });
      setGenerated(data.generated);
      loadRecent();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const copyAll = () => {
    const text = generated
      .filter((g) => g.url)
      .map((g) => `${g.full_name}${g.phone ? ` (${g.phone})` : ""}: ${g.url}`)
      .join("\n");
    navigator.clipboard.writeText(text);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={S.card}>
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>Generate shift links</h2>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div>
            <label style={S.label}>Crew</label>
            <select style={S.input} value={crew} onChange={(e) => setCrew(e.target.value)}>
              <option value="day">Day shift</option>
              <option value="night">Night shift</option>
            </select>
          </div>
          <div>
            <label style={S.label}>Action</label>
            <select style={S.input} value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="in">Sign-in (shift start)</option>
              <option value="out">Sign-out (shift end)</option>
            </select>
          </div>
          <button style={S.btn} onClick={generate} disabled={busy}>
            {busy ? "Generating…" : "Generate 15-minute links"}
          </button>
        </div>
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 10 }}>
          Links expire in 15 minutes and work once. Copy and text/email them to the crew, or set up the
          cron endpoint + webhook to send them automatically at shift start and end.
        </div>
        {error && <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 8 }}>{error}</div>}
        {generated && (
          <div style={{ marginTop: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <div style={{ fontSize: 13, color: "var(--accent)" }}>
                {generated.filter((g) => g.url).length} links generated — shown once, copy them now
              </div>
              <button style={S.btnGhost} onClick={copyAll}>Copy all</button>
            </div>
            {generated.map((g, i) => (
              <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", padding: "6px 0", borderBottom: "1px solid var(--border)", fontSize: 13 }}>
                <span style={{ minWidth: 160 }}>{g.full_name}</span>
                {g.url ? (
                  <>
                    <code style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12 }}>{g.url}</code>
                    <button style={S.btnGhost} onClick={() => navigator.clipboard.writeText(g.url)}>Copy</button>
                  </>
                ) : (
                  <span style={{ color: "var(--text-muted)" }}>{g.skipped}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={S.card}>
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>Recent links</h2>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr>
            <th style={S.th}>Employee</th><th style={S.th}>Action</th><th style={S.th}>Created</th>
            <th style={S.th}>Expires</th><th style={S.th}>Status</th>
          </tr></thead>
          <tbody>
            {recent.slice(0, 30).map((l) => (
              <tr key={l.id}>
                <td style={S.td}>{l.full_name}</td>
                <td style={S.td}>{l.action === "in" ? "sign-in" : "sign-out"}</td>
                <td style={S.td}>{fmtTime(l.created_at)}</td>
                <td style={S.td}>{fmtTime(l.expires_at)}</td>
                <td style={{ ...S.td, color: l.status === "used" ? "var(--accent)" : l.status === "active" ? "var(--warning)" : "var(--text-muted)" }}>
                  {l.status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Employees ──

const EMPTY_EMP = {
  full_name: "", phone: "", email: "", employee_no: "", ssn_last4: "",
  work_classification: "Laborer", base_rate: "", fringe_rate: "", crew: "day", contract_id: "",
};

function EmployeesTab({ contracts }) {
  const [employees, setEmployees] = useState([]);
  const [form, setForm] = useState(EMPTY_EMP);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    api("/employees").then(setEmployees).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    setError(null);
    try {
      const body = { ...form, base_rate: Number(form.base_rate) || 0, fringe_rate: Number(form.fringe_rate) || 0, contract_id: form.contract_id || null };
      if (editingId) {
        await api(`/employees/${editingId}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        await api("/employees", { method: "POST", body: JSON.stringify(body) });
      }
      setForm(EMPTY_EMP);
      setEditingId(null);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const field = (key, label, props = {}) => (
    <div style={{ minWidth: 120, flex: 1 }}>
      <label style={S.label}>{label}</label>
      <input style={S.input} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={S.card}>
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>{editingId ? "Edit employee" : "Add employee"}</h2>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
          {field("full_name", "Full name *")}
          {field("phone", "Phone")}
          {field("email", "Email")}
          {field("employee_no", "Employee #")}
          {field("ssn_last4", "SSN last 4", { maxLength: 4 })}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          {field("work_classification", "Work classification")}
          {field("base_rate", "Base rate $/hr", { type: "number", step: "0.01" })}
          {field("fringe_rate", "Fringe $/hr", { type: "number", step: "0.01" })}
          <div style={{ minWidth: 120, flex: 1 }}>
            <label style={S.label}>Crew</label>
            <select style={S.input} value={form.crew} onChange={(e) => setForm({ ...form, crew: e.target.value })}>
              <option value="day">Day</option>
              <option value="night">Night</option>
            </select>
          </div>
          <div style={{ minWidth: 160, flex: 1 }}>
            <label style={S.label}>Contract</label>
            <select style={S.input} value={form.contract_id} onChange={(e) => setForm({ ...form, contract_id: e.target.value })}>
              <option value="">— none —</option>
              {contracts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button style={S.btn} onClick={save} disabled={!form.full_name}>{editingId ? "Save changes" : "Add employee"}</button>
          {editingId && <button style={S.btnGhost} onClick={() => { setForm(EMPTY_EMP); setEditingId(null); }}>Cancel</button>}
        </div>
        {error && <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 8 }}>{error}</div>}
      </div>

      <div style={S.card}>
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>Employees</h2>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr>
            <th style={S.th}>Name</th><th style={S.th}>Crew</th><th style={S.th}>Classification</th>
            <th style={S.th}>Rate</th><th style={S.th}>Fringe</th><th style={S.th}>Contract</th>
            <th style={S.th}>Active</th><th style={S.th}></th>
          </tr></thead>
          <tbody>
            {employees.map((e) => (
              <tr key={e.id} style={{ opacity: e.is_active ? 1 : 0.45 }}>
                <td style={S.td}>{e.full_name}</td>
                <td style={S.td}>{e.crew}</td>
                <td style={S.td}>{e.work_classification}</td>
                <td style={S.td}>${Number(e.base_rate).toFixed(2)}</td>
                <td style={S.td}>${Number(e.fringe_rate).toFixed(2)}</td>
                <td style={S.td}>{e.contract_name || "—"}</td>
                <td style={S.td}>{e.is_active ? "yes" : "no"}</td>
                <td style={{ ...S.td, whiteSpace: "nowrap" }}>
                  <button style={S.btnGhost} onClick={() => {
                    setEditingId(e.id);
                    setForm({
                      full_name: e.full_name, phone: e.phone || "", email: e.email || "",
                      employee_no: e.employee_no || "", ssn_last4: e.ssn_last4 || "",
                      work_classification: e.work_classification, base_rate: e.base_rate,
                      fringe_rate: e.fringe_rate, crew: e.crew, contract_id: e.contract_id || "",
                    });
                    window.scrollTo(0, 0);
                  }}>Edit</button>{" "}
                  <button style={S.btnGhost} onClick={async () => {
                    await api(`/employees/${e.id}`, { method: "PATCH", body: JSON.stringify({ is_active: !e.is_active }) });
                    load();
                  }}>{e.is_active ? "Deactivate" : "Activate"}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Contracts ──

const EMPTY_CONTRACT = {
  name: "", contract_no: "", contracting_agency: "", project_location: "",
  site_lat: "", site_lng: "", geofence_m: "300",
};

function ContractsTab({ contracts, reload }) {
  const [form, setForm] = useState(EMPTY_CONTRACT);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState(null);

  const save = async () => {
    setError(null);
    try {
      const body = {
        ...form,
        site_lat: form.site_lat === "" ? null : Number(form.site_lat),
        site_lng: form.site_lng === "" ? null : Number(form.site_lng),
        geofence_m: Number(form.geofence_m) || 300,
      };
      if (editingId) {
        await api(`/contracts/${editingId}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        await api("/contracts", { method: "POST", body: JSON.stringify(body) });
      }
      setForm(EMPTY_CONTRACT);
      setEditingId(null);
      reload();
    } catch (e) {
      setError(e.message);
    }
  };

  const field = (key, label, props = {}) => (
    <div style={{ minWidth: 140, flex: 1 }}>
      <label style={S.label}>{label}</label>
      <input style={S.input} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={S.card}>
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>{editingId ? "Edit contract" : "Add federal contract / job site"}</h2>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
          {field("name", "Project name *")}
          {field("contract_no", "Contract #")}
          {field("contracting_agency", "Contracting agency")}
          {field("project_location", "Project location")}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          {field("site_lat", "Site latitude", { type: "number", step: "any" })}
          {field("site_lng", "Site longitude", { type: "number", step: "any" })}
          {field("geofence_m", "Geofence radius (m)", { type: "number" })}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button style={S.btn} onClick={save} disabled={!form.name}>{editingId ? "Save changes" : "Add contract"}</button>
          {editingId && <button style={S.btnGhost} onClick={() => { setForm(EMPTY_CONTRACT); setEditingId(null); }}>Cancel</button>}
        </div>
        {error && <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 8 }}>{error}</div>}
      </div>

      <div style={S.card}>
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>Contracts</h2>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr>
            <th style={S.th}>Project</th><th style={S.th}>Contract #</th><th style={S.th}>Agency</th>
            <th style={S.th}>Geofence</th><th style={S.th}>Crew size</th><th style={S.th}></th>
          </tr></thead>
          <tbody>
            {contracts.map((c) => (
              <tr key={c.id} style={{ opacity: c.is_active ? 1 : 0.45 }}>
                <td style={S.td}>{c.name}</td>
                <td style={S.td}>{c.contract_no || "—"}</td>
                <td style={S.td}>{c.contracting_agency || "—"}</td>
                <td style={S.td}>{c.site_lat != null ? `${c.geofence_m}m` : "not set"}</td>
                <td style={S.td}>{c.employee_count}</td>
                <td style={{ ...S.td, whiteSpace: "nowrap" }}>
                  <button style={S.btnGhost} onClick={() => {
                    setEditingId(c.id);
                    setForm({
                      name: c.name, contract_no: c.contract_no || "", contracting_agency: c.contracting_agency || "",
                      project_location: c.project_location || "", site_lat: c.site_lat ?? "", site_lng: c.site_lng ?? "",
                      geofence_m: String(c.geofence_m ?? 300),
                    });
                    window.scrollTo(0, 0);
                  }}>Edit</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Weekly review + certified payroll ──

function PayrollTab({ contracts }) {
  const [contractId, setContractId] = useState("");
  const [weekEnd, setWeekEnd] = useState(defaultWeekEnding());
  const [payroll, setPayroll] = useState(null);
  const [entries, setEntries] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!contractId && contracts.length) setContractId(String(contracts[0].id));
  }, [contracts, contractId]);

  const load = useCallback(() => {
    if (!contractId || !weekEnd) return;
    setError(null);
    api(`/payroll?contract_id=${contractId}&week_ending=${weekEnd}`).then(setPayroll).catch((e) => setError(e.message));
    api(`/entries?week_ending=${weekEnd}&contract_id=${contractId}`).then(setEntries).catch(() => {});
  }, [contractId, weekEnd]);
  useEffect(load, [load]);

  const approve = async () => {
    if (!window.confirm(`Approve and certify payroll for week ending ${weekEnd}? This freezes the week.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api("/payroll", { method: "POST", body: JSON.stringify({ contract_id: Number(contractId), week_ending: weekEnd }) });
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    const pin = localStorage.getItem("tc_admin_pin");
    const res = await fetch(`/api/timeclock/payroll/export?contract_id=${contractId}&week_ending=${weekEnd}`, {
      headers: pin ? { "x-admin-pin": pin } : {},
    });
    if (!res.ok) {
      setError("CSV export failed");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `certified-payroll-${weekEnd}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const correctEntry = async (entry) => {
    const note = window.prompt(
      `Correct entry for ${entry.full_name} on ${entry.work_date}.\nReason for correction (required):`
    );
    if (!note) return;
    const clockIn = window.prompt("Clock IN (local time, e.g. 2026-06-29 06:00):", entry.clock_in ? new Date(entry.clock_in).toLocaleString("sv-SE").slice(0, 16) : "");
    if (clockIn === null) return;
    const clockOut = window.prompt("Clock OUT (local time, e.g. 2026-06-29 18:00):", entry.clock_out ? new Date(entry.clock_out).toLocaleString("sv-SE").slice(0, 16) : "");
    if (clockOut === null) return;
    try {
      await api(`/entries/${entry.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          clock_in: clockIn ? new Date(clockIn).toISOString() : null,
          clock_out: clockOut ? new Date(clockOut).toISOString() : null,
          correction_note: note,
        }),
      });
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const contract = payroll?.contract;
  const dates = payroll?.dates || [];
  const lines = payroll?.lines || [];
  const approved = payroll?.status === "approved";
  const issues = payroll?.issues || [];
  const totals = lines.reduce(
    (acc, l) => ({ st: acc.st + Number(l.st_hours), ot: acc.ot + Number(l.ot_hours), gross: acc.gross + Number(l.gross) }),
    { st: 0, ot: 0, gross: 0 }
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ ...S.card, display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }} className="no-print">
        <div>
          <label style={S.label}>Contract</label>
          <select style={S.input} value={contractId} onChange={(e) => setContractId(e.target.value)}>
            {contracts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label style={S.label}>Week ending</label>
          <input style={S.input} type="date" value={weekEnd} onChange={(e) => setWeekEnd(e.target.value)} />
        </div>
        <button style={S.btnGhost} onClick={load}>Load</button>
        <div style={{ flex: 1 }} />
        {payroll && !approved && (
          <button style={S.btn} onClick={approve} disabled={busy || !lines.length}>
            {busy ? "Approving…" : "Approve & certify week"}
          </button>
        )}
        {payroll && (
          <>
            <button style={S.btnGhost} onClick={() => window.print()}>Print WH-347</button>
            <button style={S.btnGhost} onClick={exportCsv}>Export CSV</button>
          </>
        )}
      </div>

      {error && <div style={{ color: "var(--danger)", fontSize: 13 }}>{error}</div>}

      {issues.length > 0 && (
        <div style={{ ...S.card, borderColor: "var(--warning)" }} className="no-print">
          <div style={{ color: "var(--warning)", fontSize: 13, marginBottom: 8 }}>
            {issues.length} entr{issues.length === 1 ? "y needs" : "ies need"} attention before this week can be approved:
          </div>
          {issues.map((i) => (
            <div key={i.id} style={{ fontSize: 13, padding: "4px 0" }}>
              {i.full_name} — {i.work_date} — {i.status.replace("_", " ")}
            </div>
          ))}
        </div>
      )}

      {payroll && (
        <div style={S.card} id="wh347-report">
          <div style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <h2 style={{ fontSize: 16 }}>
                Certified Payroll {approved ? `No. ${payroll.week.payroll_no}` : "(DRAFT)"}
              </h2>
              <span style={{ fontSize: 13, color: approved ? "var(--accent)" : "var(--warning)" }}>
                {approved ? `Approved ${fmtTime(payroll.week.approved_at)}` : "Pending approval"}
              </span>
            </div>
            <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 4, lineHeight: 1.6 }}>
              Project: {contract?.name} {contract?.contract_no ? `· Contract ${contract.contract_no}` : ""}
              {contract?.contracting_agency ? ` · ${contract.contracting_agency}` : ""}<br />
              Week ending {payroll.week_ending} · For submission on U.S. DOL Form WH-347
            </div>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900 }}>
              <thead>
                <tr>
                  <th style={S.th}>Name / ID</th>
                  <th style={S.th}>Classification</th>
                  {dates.map((d) => (
                    <th key={d} style={{ ...S.th, textAlign: "center" }}>
                      {new Date(d + "T00:00:00").toLocaleDateString([], { weekday: "short" })}<br />{d.slice(5)}
                    </th>
                  ))}
                  <th style={{ ...S.th, textAlign: "right" }}>ST</th>
                  <th style={{ ...S.th, textAlign: "right" }}>OT</th>
                  <th style={{ ...S.th, textAlign: "right" }}>Rate+Fringe</th>
                  <th style={{ ...S.th, textAlign: "right" }}>Gross</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  const dh = typeof l.day_hours === "string" ? JSON.parse(l.day_hours) : l.day_hours;
                  return (
                    <tr key={l.employee_id}>
                      <td style={S.td}>{l.employee_name}<br /><span style={{ color: "var(--text-muted)", fontSize: 11 }}>{l.employee_no}</span></td>
                      <td style={S.td}>{l.classification}</td>
                      {dates.map((d) => (
                        <td key={d} style={{ ...S.td, textAlign: "center", fontVariantNumeric: "tabular-nums" }}>
                          {dh?.[d] ? (
                            <>
                              {dh[d].st > 0 && <div>{dh[d].st}</div>}
                              {dh[d].ot > 0 && <div style={{ color: "var(--warning)" }}>{dh[d].ot} OT</div>}
                            </>
                          ) : "—"}
                        </td>
                      ))}
                      <td style={{ ...S.td, textAlign: "right" }}>{Number(l.st_hours).toFixed(2)}</td>
                      <td style={{ ...S.td, textAlign: "right", color: Number(l.ot_hours) > 0 ? "var(--warning)" : undefined }}>{Number(l.ot_hours).toFixed(2)}</td>
                      <td style={{ ...S.td, textAlign: "right" }}>${Number(l.base_rate).toFixed(2)} + ${Number(l.fringe_rate).toFixed(2)}</td>
                      <td style={{ ...S.td, textAlign: "right" }}>${Number(l.gross).toFixed(2)}</td>
                    </tr>
                  );
                })}
                {!lines.length && (
                  <tr><td style={S.td} colSpan={11 + dates.length}><span style={{ color: "var(--text-muted)" }}>No time entries for this week.</span></td></tr>
                )}
              </tbody>
              {lines.length > 0 && (
                <tfoot>
                  <tr>
                    <td style={{ ...S.td, fontWeight: 600 }} colSpan={2 + dates.length}>Totals</td>
                    <td style={{ ...S.td, textAlign: "right", fontWeight: 600 }}>{totals.st.toFixed(2)}</td>
                    <td style={{ ...S.td, textAlign: "right", fontWeight: 600 }}>{totals.ot.toFixed(2)}</td>
                    <td style={S.td}></td>
                    <td style={{ ...S.td, textAlign: "right", fontWeight: 600 }}>${totals.gross.toFixed(2)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 14, lineHeight: 1.6, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <strong>Statement of Compliance:</strong> I certify that during the payroll period all laborers and
            mechanics employed on this project were paid not less than the applicable wage rates and fringe
            benefits (or cash equivalents) for the classifications listed, as determined by the Secretary of
            Labor, and that overtime was compensated at not less than one and one-half times the basic rate
            for all hours worked over 40 in the workweek (Davis-Bacon Act; CWHSSA).
          </div>
        </div>
      )}

      {entries.length > 0 && (
        <div style={S.card} className="no-print">
          <h2 style={{ fontSize: 15, marginBottom: 12 }}>Time entries this week {approved && "(week approved — corrections won't change the certified report)"}</h2>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>
              <th style={S.th}>Employee</th><th style={S.th}>Date</th><th style={S.th}>In</th><th style={S.th}>Out</th>
              <th style={S.th}>Hours</th><th style={S.th}>GPS</th><th style={S.th}>Status</th><th style={S.th}></th>
            </tr></thead>
            <tbody>
              {entries.map((t) => (
                <tr key={t.id}>
                  <td style={S.td}>{t.full_name}</td>
                  <td style={S.td}>{t.work_date}</td>
                  <td style={S.td}>{fmtTime(t.clock_in)}</td>
                  <td style={S.td}>{fmtTime(t.clock_out)}</td>
                  <td style={S.td}>{t.hours ?? "—"}</td>
                  <td style={S.td}>
                    {t.in_geofence === true ? "✓" : t.in_geofence === false ? `⚠️ ${Math.round(t.in_distance_m)}m` : "—"}
                    {" / "}
                    {t.out_geofence === true ? "✓" : t.out_geofence === false ? `⚠️ ${Math.round(t.out_distance_m)}m` : "—"}
                  </td>
                  <td style={{ ...S.td, color: ["open", "closed"].includes(t.status) ? undefined : "var(--warning)" }}>
                    {t.status.replace("_", " ")}
                    {t.correction_note && <span title={t.correction_note}> 📝</span>}
                  </td>
                  <td style={S.td}>
                    <button style={S.btnGhost} onClick={() => correctEntry(t)}>Correct</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Page ──

const TABS = [
  { key: "live", label: "Live Board" },
  { key: "links", label: "Shift Links" },
  { key: "payroll", label: "Timesheets & Certified Payroll" },
  { key: "employees", label: "Employees" },
  { key: "contracts", label: "Contracts" },
];

export default function TimeclockPage() {
  const [tab, setTab] = useState("live");
  const [contracts, setContracts] = useState([]);

  const loadContracts = useCallback(() => {
    api("/contracts").then(setContracts).catch(() => {});
  }, []);
  useEffect(loadContracts, [loadContracts]);

  return (
    <div style={{ height: "100%", overflowY: "auto" }}>
      <style>{`
        @media print {
          .no-print, nav { display: none !important; }
          html, body { overflow: visible !important; background: white !important; color: black !important; }
          #wh347-report { border: none !important; }
          #wh347-report * { color: black !important; border-color: #999 !important; }
        }
      `}</style>
      <div style={{ maxWidth: 1200, margin: "0 auto", padding: "24px 20px 60px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }} className="no-print">
          <div>
            <h1 style={{ fontSize: 20 }}>Timeclock & Certified Payroll</h1>
            <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 2 }}>
              Shift sign-in links · GPS-verified punches · weekly WH-347 certified payroll
            </div>
          </div>
          <a href="/" style={{ fontSize: 13, color: "var(--accent)", textDecoration: "none" }}>← Nexus</a>
        </div>

        <nav style={{ display: "flex", gap: 4, margin: "18px 0", borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              style={{
                background: "none", border: "none", cursor: "pointer", fontSize: 13,
                padding: "8px 14px", color: tab === t.key ? "var(--accent)" : "var(--text-secondary)",
                borderBottom: tab === t.key ? "2px solid var(--accent)" : "2px solid transparent",
                marginBottom: -1,
              }}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {tab === "live" && <LiveBoard />}
        {tab === "links" && <LinksTab />}
        {tab === "payroll" && <PayrollTab contracts={contracts} />}
        {tab === "employees" && <EmployeesTab contracts={contracts} />}
        {tab === "contracts" && <ContractsTab contracts={contracts} reload={loadContracts} />}
      </div>
    </div>
  );
}
