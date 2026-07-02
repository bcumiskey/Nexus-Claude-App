"use client";

import { useState, useEffect, use } from "react";

function Countdown({ expiresAt }) {
  const [left, setLeft] = useState(() => new Date(expiresAt) - Date.now());
  useEffect(() => {
    const t = setInterval(() => setLeft(new Date(expiresAt) - Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  if (left <= 0) return <span style={{ color: "var(--danger)" }}>Expired</span>;
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return (
    <span style={{ color: m < 3 ? "var(--warning)" : "var(--accent)", fontVariantNumeric: "tabular-nums" }}>
      {m}:{String(s).padStart(2, "0")} remaining
    </span>
  );
}

export default function PunchPage({ params }) {
  const { token } = use(params);
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [geo, setGeo] = useState({ status: "idle" });
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    fetch(`/api/timeclock/punch/${token}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Link is not valid.");
        setInfo(data);
      })
      .catch((err) => setError(err.message));
  }, [token]);

  const getLocation = () => {
    if (!navigator.geolocation) {
      setGeo({ status: "error", message: "Location is not supported on this device." });
      return;
    }
    setGeo({ status: "loading" });
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setGeo({
          status: "ok",
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        }),
      (err) =>
        setGeo({
          status: "error",
          message:
            err.code === 1
              ? "Location permission denied. Enable location for this site and try again."
              : "Could not get your location. Try again.",
        }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/timeclock/punch/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lat: geo.lat,
          lng: geo.lng,
          accuracy_m: geo.accuracy,
          attestation_agreed: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Punch failed.");
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const card = {
    maxWidth: 420,
    margin: "0 auto",
    padding: 24,
    display: "flex",
    flexDirection: "column",
    gap: 16,
  };

  if (result) {
    const inAction = result.action === "in";
    return (
      <div style={{ height: "100%", overflowY: "auto", padding: "48px 16px" }}>
        <div style={card}>
          <div style={{ fontSize: 56, textAlign: "center" }}>{inAction ? "✅" : "🏁"}</div>
          <h1 style={{ fontSize: 22, textAlign: "center" }}>
            {inAction ? "You're signed in" : "You're signed out"}
          </h1>
          <div style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", borderRadius: 10, padding: 16, fontSize: 14, lineHeight: 1.8 }}>
            <div><span style={{ color: "var(--text-secondary)" }}>Name:</span> {result.employee_name}</div>
            <div><span style={{ color: "var(--text-secondary)" }}>Site:</span> {result.contract_name || "—"}</div>
            <div><span style={{ color: "var(--text-secondary)" }}>Time:</span> {new Date(result.punched_at).toLocaleString()}</div>
            {result.distance_m != null && (
              <div>
                <span style={{ color: "var(--text-secondary)" }}>Location:</span>{" "}
                {result.within_geofence ? "verified on site" : `${result.distance_m}m from site`}
                {result.within_geofence ? " ✓" : " ⚠️"}
              </div>
            )}
          </div>
          <p style={{ color: "var(--text-secondary)", fontSize: 13, textAlign: "center" }}>
            Your time record has been saved. You can close this page.
          </p>
        </div>
      </div>
    );
  }

  if (error && !info) {
    return (
      <div style={{ height: "100%", overflowY: "auto", padding: "48px 16px" }}>
        <div style={card}>
          <div style={{ fontSize: 56, textAlign: "center" }}>⏱️</div>
          <h1 style={{ fontSize: 20, textAlign: "center" }}>Link unavailable</h1>
          <p style={{ color: "var(--text-secondary)", textAlign: "center" }}>{error}</p>
        </div>
      </div>
    );
  }

  if (!info) {
    return (
      <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-secondary)" }}>
        Loading…
      </div>
    );
  }

  const inAction = info.action === "in";
  const locationReady = geo.status === "ok" || (!info.requires_location && geo.status !== "loading");
  const canSubmit = agreed && geo.status === "ok" && !submitting;

  return (
    <div style={{ height: "100%", overflowY: "auto", padding: "32px 16px" }}>
      <div style={card}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 12, letterSpacing: 2, color: "var(--text-muted)", textTransform: "uppercase" }}>
            Shift {inAction ? "Sign-In" : "Sign-Out"}
          </div>
          <h1 style={{ fontSize: 24, marginTop: 4 }}>{info.employee_name}</h1>
          <div style={{ color: "var(--text-secondary)", fontSize: 14, marginTop: 4 }}>
            {info.contract_name || "Job site"}
            {info.project_location ? ` — ${info.project_location}` : ""}
          </div>
          <div style={{ marginTop: 8, fontSize: 14 }}>
            <Countdown expiresAt={info.expires_at} />
          </div>
        </div>

        <div style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", borderRadius: 10, padding: 16 }}>
          <div style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 10 }}>
            Step 1 — Share your location so we can verify you're on site.
          </div>
          {geo.status === "ok" ? (
            <div style={{ color: "var(--accent)", fontSize: 14 }}>
              📍 Location captured (±{Math.round(geo.accuracy)}m)
            </div>
          ) : (
            <button
              onClick={getLocation}
              disabled={geo.status === "loading"}
              style={{
                width: "100%", padding: "12px 16px", borderRadius: 8, border: "1px solid var(--border-active)",
                background: "var(--bg-elevated)", color: "var(--text-primary)", fontSize: 15, cursor: "pointer",
              }}
            >
              {geo.status === "loading" ? "Getting location…" : "📍 Get my location"}
            </button>
          )}
          {geo.status === "error" && (
            <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 8 }}>{geo.message}</div>
          )}
        </div>

        <div style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", borderRadius: 10, padding: 16 }}>
          <div style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 10 }}>
            Step 2 — Certify your time record.
          </div>
          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, lineHeight: 1.5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              style={{ marginTop: 3, width: 18, height: 18, accentColor: "var(--accent)" }}
            />
            <span>
              I certify that I am {info.employee_name}, that I am {inAction ? "beginning" : "ending"} my
              shift now, that I am personally submitting this record from my reported location, and that
              this time record is true and accurate.
            </span>
          </label>
        </div>

        <button
          onClick={submit}
          disabled={!canSubmit}
          style={{
            width: "100%", padding: "16px", borderRadius: 10, border: "none", fontSize: 17, fontWeight: 600,
            background: canSubmit ? "var(--accent)" : "var(--bg-elevated)",
            color: canSubmit ? "#06060b" : "var(--text-muted)",
            cursor: canSubmit ? "pointer" : "not-allowed",
          }}
        >
          {submitting ? "Recording…" : inAction ? "Sign In to Work" : "Sign Out of Work"}
        </button>
        {!locationReady && geo.status !== "error" && (
          <div style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center" }}>
            Location is required before you can sign {inAction ? "in" : "out"}.
          </div>
        )}
        {error && <div style={{ color: "var(--danger)", fontSize: 13, textAlign: "center" }}>{error}</div>}
      </div>
    </div>
  );
}
