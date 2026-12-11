import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { dateTime, type Period } from "./history";
export type CaptureStatus = { state: "off" | "missing" | "failed" | "active" | "starting"; enabled: boolean; authorized: boolean; reason: string; details: string; applied: string[]; since: number | null; scope: string; repairAvailable: boolean };
export function useCaptureStatus() {
  const [status, setStatus] = useState<CaptureStatus>();
  useEffect(() => {
    let active = true;
    const refresh = () => invoke<CaptureStatus>("per_app_capture").then(value => { if (active) setStatus(value); }).catch(() => {});
    void refresh(); const timer = setInterval(refresh, 1000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return status;
}
export function CaptureSettings() {
  const observed = useCaptureStatus();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const focus = () => {
      if (location.hash !== "#per-app-capture") return;
      timer = setTimeout(() => { const control = document.getElementById("per-app-capture"); control?.scrollIntoView({ block: "center" }); control?.focus({ preventScroll: true }); }, 100);
    };
    focus(); window.addEventListener("hashchange", focus);
    return () => { clearTimeout(timer); window.removeEventListener("hashchange", focus); };
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(action: "enable" | "disable" | "repair") {
    setBusy(true); setError("");
    try { await invoke("per_app_capture", { action }); }
    catch (failure) { setError(String(failure)); }
    finally { setBusy(false); }
  }
  return <section className="per-app-capture" aria-labelledby="per-app-capture-title" id="per-app-capture" data-capture-state={busy ? "starting" : observed?.state} tabIndex={-1}>
    <h3 id="per-app-capture-title">Per-app capture</h3>
    <p>Show which applications and services send or receive data on your selected interfaces.</p>
    <p role="status" aria-live="polite">{busy ? "Starting or updating capture…" : observed?.reason ?? "Checking per-app capture…"}</p>
    <p className="muted">{observed?.scope}</p>
    {observed?.authorized && !observed.enabled && observed.state === "off" && <p className="muted">Permission is available, but capture is off. Enable recording or disable to revoke permission.</p>}
    {observed?.state === "active" && <p>Applied: {observed.applied.join(" + ") || "no interfaces"}. {observed.since && `Enabled since ${dateTime(observed.since)}.`}</p>}
    <p className="muted">Permission stays enabled for your user across sign-ins until disabled. Your existing recorder start-at-login choice is preserved.</p>
    <p className="muted">Activation records new traffic. Earlier adapter totals cannot be split among applications.</p>
    <div className="capture-actions">
      {(observed?.state === "off" || observed?.state === "failed") && <button type="button" disabled={busy || !observed} onClick={() => void change("enable")}>{observed?.state === "failed" ? "Retry" : "Enable per-app capture"}</button>}
      {(observed?.enabled || observed?.authorized) && <button type="button" disabled={busy || observed?.state === "starting"} onClick={() => void change("disable")}>Disable per-app capture</button>}
      {observed?.state === "missing" && observed.repairAvailable && <button type="button" disabled={busy} onClick={() => void change("repair")}>Open Software to repair</button>}
    </div>
    {error && <p role="alert" className="recording-error">{error}</p>}
    {(error || observed?.details) && <details><summary>Diagnostic details</summary><pre className="capture-diagnostics">{error}{error && "\n"}{observed?.details}</pre></details>}
  </section>;
}
export function CaptureEmpty({ period, interfaces }: { period?: Period; interfaces?: string }) {
  const status = useCaptureStatus();
  const historical = period != null && (period.to < Date.now() / 1000 - 5 || (status?.since != null && period.to <= status.since));
  const message = historical ? "No per-app data was recorded for this period."
    : status?.state === "active" ? `Waiting for application traffic on ${interfaces || status.applied.join(" + ") || "the selected interfaces"}.`
    : status?.state === "off" ? "Per-app capture is off" : status?.reason ?? "Checking per-app capture…";
  return <div className="capture-empty"><p role="status">{message}</p>{!historical && status?.state !== "active" && <button type="button" onClick={() => void invoke("open_settings", { section: "capture" })}>Open Settings</button>}</div>;
}
