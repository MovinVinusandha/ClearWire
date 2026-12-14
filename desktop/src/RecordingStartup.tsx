import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

type Startup = { available: boolean; enabled: boolean; active: boolean; error: string | null };

type Action = "status" | "start" | "stop" | "enable" | "disable";

export function RecordingStartup() {
  const [status, setStatus] = useState<Startup>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const inFlight = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    if (busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const request = revision.current;
      if (!inFlight.current) {
        try {
          const value = await invoke<Startup>("recording_startup", { action: "status" });
          if (active && request === revision.current) {
            setStatus(value);
            setStatusError("");
          }
        } catch (reason) {
          if (active && request === revision.current) setStatusError(String(reason));
        }
      }
      if (active) timer = setTimeout(refresh, 1000);
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [busy]);

  async function save(action: Action) {
    if (inFlight.current) return;
    inFlight.current = true;
    revision.current++;
    setBusy(true);
    setError("");
    try {
      const result = await invoke<Startup>("recording_startup", { action });
      setStatus(result);
      setStatusError("");
      setError(result.error ?? "");
    } catch (reason) {
      setError(String(reason));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const unavailable = !status?.available || Boolean(statusError);
  const message = error || statusError || status?.error;

  return (
    <section aria-labelledby="recording-startup-title">
      <h2 id="recording-startup-title">Recording</h2>
      <button className="recording-button" type="button" disabled={unavailable || busy}
        onClick={() => void save(status?.active ? "stop" : "start")}>
        {status?.active ? "Stop recording" : "Record now"}
      </button>
      <label className="recording-startup-toggle">
        <input id="recording-login-startup" type="checkbox" checked={status?.enabled ?? false} disabled={unavailable || busy}
          aria-describedby="recording-startup-help" onChange={({ target }) => { void save(target.checked ? "enable" : "disable"); }} />
        Start automatically at login
      </label>
      <p id="recording-startup-help" className="muted">
        Turning this on starts recording now and at future logins, even when the app is closed.
        Turning it off leaves the current recording running.
      </p>
      <p role="status" aria-live="polite">{busy ? "Applying recording settings…" : !unavailable && status ?
        `${status.enabled ? "Login startup enabled" : "Login startup disabled"} · ${status.active ? "Recording service running" : "Recording service stopped"}` : statusError || status ? "Recorder service unavailable" : "Checking recorder service…"}</p>
      {message && <p className="recording-error" role="alert">{message}</p>}
    </section>
  );
}
