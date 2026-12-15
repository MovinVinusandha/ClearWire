import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

const displays = { upload: "Upload only", download: "Download only", both: "Both", combined: "Combined" } as const;
type Preferences = { enabled: boolean; display: keyof typeof displays };
export type PanelStatus = { preferences: Preferences; available: boolean };

export function PanelSettings() {
  const [preferences, setPreferences] = useState<Preferences>();
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    let active = true;
    async function refresh() {
      if (saving.current) return;
      const request = revision.current;
      try {
        const status = await invoke<PanelStatus>("panel_settings");
        if (active && request === revision.current) {
          setPreferences(status.preferences);
          setAvailable(status.available);
        }
      } catch {
        if (active && request === revision.current) setError("Could not read panel settings.");
      }
    }
    void refresh();
    const timer = setInterval(refresh, 2000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  async function save(value: Partial<Preferences>) {
    if (saving.current) return;
    saving.current = true;
    revision.current++;
    setBusy(true);
    try {
      const status = await invoke<PanelStatus>("panel_settings", { value });
      setPreferences(status.preferences);
      setAvailable(status.available);
      setError("");
    } catch (reason) {
      setError(`Could not save panel settings. ${String(reason)}`);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="panel-settings-title">
      <h2 id="panel-settings-title">Panel indicator</h2>
      <label className="panel-toggle">
        <input type="checkbox" checked={preferences?.enabled ?? false} disabled={!preferences || busy}
          onChange={({ target }) => { if (preferences) void save({ enabled: target.checked }); }} />
        Show panel indicator
      </label>
      <p className="muted">Applies to this session. At your next login, Start automatically at login sets the panel and recording defaults.</p>
      <fieldset className="appearance-options" disabled={!preferences?.enabled || busy}>
        <legend>Display</legend>
        {(Object.keys(displays) as Preferences["display"][]).map((display) => (
          <label key={display}>
            <input type="radio" name="panel-display" checked={preferences?.display === display}
              onChange={() => { if (preferences) void save({ display }); }} />
            {displays[display]}
          </label>
        ))}
      </fieldset>
      {preferences?.enabled && !available && <p className="muted">Enable the ClearWire Panel extension in GNOME Extensions.</p>}
      {error && <p className="recording-error" role="alert">{error}</p>}
    </section>
  );
}
