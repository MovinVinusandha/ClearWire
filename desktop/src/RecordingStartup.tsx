import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

type Startup = { available: boolean; enabled: boolean; active: boolean; error: string | null };

export function RecordingStartup() {
  const [status, setStatus] = useState<Startup>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (busy) return;
    let active = true;
    async function refresh() {
      try {
        const value = await invoke<Startup>("recording_startup");
        if (active) {
          setStatus(value);
          if (value.error || value.active || !value.enabled) setError(value.error ?? "");
        }
      } catch (reason) {
        if (active) setError(String(reason));
      }
    }
    void refresh();
    const timer = setInterval(refresh, 2000);
    return () => { active = false; clearInterval(timer); };
  }, [busy]);

  async function save(value: boolean) {
    setBusy(true);
    setError("");
    try {
      const result = await invoke<Startup>("recording_startup", { value });
      setStatus(result);
      setError(result.error ?? "");
    } catch (reason) {
      setError(String(reason));
      // A service operation may have partially succeeded; read the actual login setting.
      try { setStatus(await invoke<Startup>("recording_startup")); } catch { /* Keep the operation error visible. */ }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="recording-startup-title">
      <h2 id="recording-startup-title">Recording</h2>
      <label className="recording-startup-toggle">
        <input id="recording-login-startup" type="checkbox" checked={status?.enabled ?? false} disabled={!status?.available || busy}
          aria-describedby="recording-startup-help" onChange={({ target }) => { void save(target.checked); }} />
        Start automatically at login
      </label>
      <p id="recording-startup-help" className="muted">
        Turning this on starts recording now and at future logins, even when the app is closed.
        Turning it off leaves the current recording running.
      </p>
      <p role="status" aria-live="polite">{busy ? "Applying recording settings…" : status?.available ?
        `${status.enabled ? "Login startup enabled" : "Login startup disabled"} · ${status.active ? "Recording service running" : "Recording service stopped"}` : error || status ? "Recorder service unavailable" : "Checking recorder service…"}</p>
      {error && <p className="recording-error" role="alert">{error}</p>}
    </section>
  );
}
