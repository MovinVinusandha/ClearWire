import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { CaptureSettings } from "./CaptureSettings";
import { trafficSourceKey } from "./PanelSettings";
export type NetworkStatus = {
  preference: { main: boolean; names: string[] };
  devices: { name: string; label: string; status: string }[];
  resolved: string[]; source: string; recording: boolean; applied: string[]; error: string | null; coverage: string;
};
export function NetworkSettings() {
  const [status, setStatus] = useState<NetworkStatus>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => invoke<NetworkStatus>("network_settings").then(value => { if (active) setStatus(value); }).catch(() => { if (active) setError("Could not read network interface settings."); });
    void refresh(); const timer = setInterval(refresh, 1000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  async function save(preference: NetworkStatus["preference"]) {
    setBusy(true);
    try {
      const value = await invoke<NetworkStatus>("network_settings", { value: preference });
      setStatus(value); setError(""); localStorage.setItem(trafficSourceKey, value.source);
    } catch (failure) { setError(String(failure)); }
    finally { setBusy(false); }
  }
  const preference = status?.preference;
  return <section aria-labelledby="network-interfaces-title">
    <h2 id="network-interfaces-title">Network Interfaces</h2>
    <fieldset disabled={busy || !status}>
      <legend>Record and display traffic on</legend>
      <label className="panel-toggle"><input type="radio" name="network-scope" checked={preference?.main ?? true}
        onChange={() => void save({ main: true, names: [] })} />System main interface</label>
      <p className="muted">{!status ? "Resolving interface…" : !preference?.main ? "Follows the system default route." : status.resolved.length ? `Resolved: ${status.resolved.map(name => status.devices.find(device => device.name === name)?.label ?? name).join(" + ")}` : "No default route — recording nothing in main-interface mode."}</p>
      <label className="panel-toggle"><input type="radio" name="network-scope" checked={preference ? !preference.main : false}
        disabled={!status?.devices.length} onChange={() => { if (status) void save({ main: false, names: status.resolved.length ? status.resolved : [status.devices[0].name] }); }} />Selected interfaces</label>
      {preference && !preference.main && <fieldset className="network-adapters"><legend>Adapters · choose at least one</legend>
        {status.devices.map(device => <label className="panel-toggle" key={device.name}>
          <input type="checkbox" name={`network-interface-${device.name}`} checked={preference.names.includes(device.name)}
            disabled={preference.names.length === 1 && preference.names.includes(device.name)}
            onChange={({ target }) => void save({ main: false, names: target.checked ? [...preference.names, device.name] : preference.names.filter(name => name !== device.name) })} />
          <span>{device.label} <span className="muted">· {device.status}</span></span>
        </label>)}
      </fieldset>}
    </fieldset>
    <CaptureSettings />
    <p role="status">{!status ? "Reading recorder status…" : status.recording ? `Recorder applied: ${status.applied.join(" + ") || "no interfaces"}` : "Recorder stopped. This selection applies when recording starts."}</p>
    <p className="muted">{status?.coverage}</p>
    <p className="muted">Multiple adapters show traffic observed across those adapters. A VPN and its underlying device may both observe one transfer. Adapter bytes and application payload bytes are separate measurements.</p>
    {(error || status?.error) && <p className="recording-error" role="alert">{error || status?.error}</p>}
  </section>;
}
