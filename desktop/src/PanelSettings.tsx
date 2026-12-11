import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

export const mainInterface = "Main interface";
export const systemTraffic = "Automatic traffic";
export const trafficSourceKey = "traffic-monitor.traffic-source";
const displays = { upload: "Upload only", download: "Download only", both: "Both", combined: "Combined" } as const;
type Preferences = { enabled: boolean; display: keyof typeof displays; interface: string | null };
export type PanelStatus = { preferences: Preferences; available: boolean; interfaces: string[] };

export function PanelSettings() {
  const [preferences, setPreferences] = useState<Preferences>();
  const [available, setAvailable] = useState(false);
  const [interfaces, setInterfaces] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const status = await invoke<PanelStatus>("panel_settings");
        if (active) {
          setPreferences((previous) => previous ?? status.preferences);
          setAvailable(status.available);
          setInterfaces(status.interfaces);
        }
      } catch {
        if (active) setError("Could not read panel settings.");
      }
    }
    void refresh();
    const timer = setInterval(refresh, 2000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  async function save(value: Preferences) {
    setBusy(true);
    try {
      const status = await invoke<PanelStatus>("panel_settings", { value });
      setPreferences(status.preferences);
      setAvailable(status.available);
      if (preferences?.interface !== status.preferences.interface) {
        localStorage.setItem(trafficSourceKey, status.preferences.interface ?? "");
      }
      setError("");
    } catch {
      setError("Could not apply panel settings.");
    } finally {
      setBusy(false);
    }
  }

  const source = preferences?.interface;
  const custom = source != null && source !== systemTraffic && source !== mainInterface;
  const selected = custom ? (source.startsWith("Custom:") ? source.slice(7).split(" ").filter(Boolean) : [source]) : [];
  function choose(tokens: string[]) {
    if (preferences) void save({ ...preferences, interface: "Custom:" + tokens.join(" ") });
  }

  return (
    <section aria-labelledby="panel-settings-title">
      <h2 id="panel-settings-title">Panel indicator</h2>
      <label className="panel-toggle">
        <input type="checkbox" checked={preferences?.enabled ?? false} disabled={!preferences || busy}
          onChange={({ target }) => { if (preferences) void save({ ...preferences, enabled: target.checked }); }} />
        Show panel indicator
      </label>
      <fieldset className="appearance-options" disabled={!preferences?.enabled || busy}>
        <legend>Display</legend>
        {(Object.keys(displays) as Preferences["display"][]).map((display) => (
          <label key={display}>
            <input type="radio" name="panel-display" checked={preferences?.display === display}
              onChange={() => { if (preferences) void save({ ...preferences, display }); }} />
            {displays[display]}
          </label>
        ))}
      </fieldset>
      <fieldset disabled={!preferences || busy}>
        <legend>Network usage</legend>
        <label>Traffic source{" "}
          <select value={custom ? "custom" : source ?? ""}
            onChange={({ target }) => {
              if (target.value === "custom") choose(["/wifi", "/ethernet"]);
              else if (preferences) void save({ ...preferences, interface: target.value || null });
            }}>
            <option value={mainInterface}>Main interface · Follow system</option>
            <option value={systemTraffic}>Automatic · Wi-Fi and Ethernet</option>
            <option value="custom">Custom adapters</option>
            <option value="">Recorded applications</option>
          </select>
        </label>
        {custom && [ ...[["/wifi", "All Wi-Fi adapters"], ["/ethernet", "All Ethernet adapters"]],
          ...interfaces.map((name) => [name, name]) ].map(([token, label]) => (
          <label className="panel-toggle" key={token}>
            <input type="checkbox" checked={selected.includes(token)}
              onChange={({ target }) => choose(target.checked ? [...selected, token] : selected.filter((item) => item !== token))} />
            {label}
          </label>
        ))}
      </fieldset>
      {preferences?.enabled && !available && <p className="muted">Enable the ClearWire Panel extension in GNOME Extensions.</p>}
      {error && <p className="recording-error" role="alert">{error}</p>}
    </section>
  );
}
