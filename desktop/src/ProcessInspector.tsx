import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { Icon } from "./AppTree";
import { appName, executableName, serviceLabel, type Destination, type Target } from "./history";

export function ProcessInspector({ app, rows }: {
  app: Extract<Target, { kind: "app" }>;
  rows: Destination[];
}) {
  const path = executableName(app);
  const [copyStatus, setCopyStatus] = useState("");
  const names = (app.processNames ?? []).filter(name => name !== appName(app));
  const services = [...new Set(rows.flatMap(row => row.services))].sort();
  if (app.app?.startsWith("svc:") && !services.length) services.push(app.app.slice(4));

  async function copy() {
    try {
      await invoke("copy_executable_path", { path });
      setCopyStatus("Path copied");
    } catch {
      setCopyStatus("Could not copy path");
    }
  }

  return (
    <details className="inspector-section process-inspector" open>
      <summary className="section-disclosure"><Icon name="right" />Process</summary>
      <dl className="inspector-fields">
        {(!app.app?.startsWith("svc:") || path) && (
          <>
            <dt>Executable path</dt>
            <dd>
              {path ? <>
                <code translate="no">{path}</code>
                <button type="button" className="copy-path" aria-label="Copy executable path" title="Copy executable path" onClick={() => void copy()}>
                  <Icon name="copy" />
                </button>
                <span role="status">{copyStatus}</span>
              </> : <span className="muted">Executable path unavailable in this recording.</span>}
            </dd>
          </>
        )}
        {names.length > 0 && <><dt>Process name</dt><dd translate="no">{names.join(", ")}</dd></>}
        {services.length > 0 && <><dt>Recorded systemd unit</dt><dd translate="no">
          {services.map(service => <div key={service}>{serviceLabel(service)}</div>)}
        </dd></>}
        {app.appLabel?.desktop_id && <><dt>Local desktop ID</dt><dd translate="no">{app.appLabel.desktop_id}</dd></>}
        {app.appLabel?.flatpak_id && <><dt>Local Flatpak ID</dt><dd translate="no">{app.appLabel.flatpak_id}</dd></>}
        {app.appLabel?.snap_instance && <><dt>Local Snap</dt><dd translate="no">{app.appLabel.snap_instance}</dd></>}
      </dl>
    </details>
  );
}

function ConnectionValues({ label, values }: { label: string; values: string[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!values.length) return null;
  return <>
    <dt>{label}</dt>
    <dd translate="no">
      <ul className="connection-values">
        {(expanded ? values : values.slice(0, 3)).map(value => <li key={value}>{value}</li>)}
      </ul>
      {values.length > 3 && <button type="button" className="connection-more"
        aria-label={`${expanded ? "Show fewer" : "Show more"} ${label.toLowerCase()}`}
        aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        {expanded ? "Show fewer" : `${values.length - 3} more…`}
      </button>}
    </dd>
  </>;
}

export function ConnectionDetails({ rows }: { rows: Destination[] }) {
  const unique = (values: string[]) => [...new Set(values)].sort();
  const ports = (udp: boolean) => [...new Set(rows.flatMap(row => {
    if (row.remote.endsWith(" UDP") !== udp) return [];
    const port = /:(\d+)(?: UDP)?$/.exec(row.remote);
    return port ? [Number(port[1])] : [];
  }))].sort((a, b) => a - b).map(String);
  return (
    <details className="inspector-section">
      <summary className="section-disclosure"><Icon name="right" />Connection Details</summary>
      {rows.length ? <dl className="inspector-fields">
        <ConnectionValues label="Hostnames" values={unique(rows.flatMap(row => row.hostNames?.names ?? []))} />
        <ConnectionValues label="Remote IPs" values={unique(rows.map(row => row.server))} />
        <ConnectionValues label="TCP ports" values={ports(false)} />
        <ConnectionValues label="UDP ports" values={ports(true)} />
      </dl> : <p className="muted">No connections recorded in this interval.</p>}
    </details>
  );
}
