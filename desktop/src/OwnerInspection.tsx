import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { dateTime } from "./history";

type Owner = { pid: number; name: string; service: { name: string; scope: "system" | "user" } | null };
type Connection = { local: string; owners: Owner[] };
type Result = { inspectedAt: number } & (
  | { kind: "visible"; protocol: "TCP" | "UDP"; family: "IPv4" | "IPv6"; remote: string;
      connections: Connection[]; restricted: boolean }
  | { kind: "restricted" | "unsupported" | "unavailable" }
);

export function OwnerInspection({ endpoint }: { endpoint?: string }) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result>();
  const [failed, setFailed] = useState(false);
  if (!endpoint) return <p className="owner-inspection muted">Select an endpoint under Unattributed to inspect its live owner.</p>;

  async function inspect() {
    if (pending) return;
    setPending(true);
    setResult(undefined);
    setFailed(false);
    try {
      setResult(await invoke<Result>("inspect_owner", { endpoint }));
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  const visible = result?.kind === "visible" ? result : undefined;
  const status = failed ? "Owner inspection could not finish."
    : visible ? visible.connections.length ? "Live candidates" : "No matching connection currently visible"
    : result?.kind === "restricted" ? "Socket inspection is restricted by local permissions."
    : result?.kind === "unsupported" ? "This transport protocol cannot be inspected."
    : result?.kind === "unavailable" ? "Could not read the current socket table." : "";

  return (
    <section className="owner-inspection" aria-label="Connection ownership">
      <button type="button" className="inspect-owner" onClick={() => void inspect()} aria-disabled={pending}>
        {pending ? "Inspecting…" : "Inspect owner"}
      </button>
      <p role="status" className="owner-status">{status}</p>
      {result && <p className="muted">Inspected {dateTime(result.inspectedAt)} UTC</p>}
      {visible && <>
        <p className="muted">{visible.protocol} · {visible.family}</p>
        <p className="owner-address" translate="no">Remote <bdi>{visible.remote}</bdi></p>
        {visible.connections.length > 0 && <p className="muted">Live matches can’t identify who generated the recorded bytes.</p>}
        {visible.restricted && <p className="muted">Some process descriptors are restricted by local permissions.</p>}
        {visible.connections.length > 0 && (
          <ol className="owner-connections" aria-label="Matching live sockets">
            {visible.connections.map(({ local, owners }, index) => (
              <li key={index}>
                <p className="owner-address" translate="no">Local <bdi>{local}</bdi></p>
                {owners.length === 0 ? <p className="muted">Owner unavailable</p> : <>
                  {owners.length > 1 && <p className="muted">Shared socket</p>}
                  <ul>
                    {owners.map((owner) => (
                      <li key={owner.pid}>
                        <p><strong><bdi>{owner.name}</bdi></strong> · PID {owner.pid}</p>
                        {owner.service && <p className="muted"><bdi>{owner.service.name}</bdi> · {owner.service.scope} unit</p>}
                      </li>
                    ))}
                  </ul>
                </>}
              </li>
            ))}
          </ol>
        )}
      </>}
    </section>
  );
}
