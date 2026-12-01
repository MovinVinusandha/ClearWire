import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

type Action = "status" | "stop";
type Status = {
  owner: "idle" | "desktop" | "external" | "unknown";
  error: string | null;
  flow_events: boolean | null;
};

const labels = {
  desktop: "Recording",
  external: "Recording",
  idle: "Recording stopped",
  unknown: "Recording status unavailable",
};

function recording(action: Action) {
  return invoke<Status>("recording", { action });
}

export function RecordingControls() {
  const [status, setStatus] = useState<Status>();
  const [checkError, setCheckError] = useState("");
  const [stopping, setStopping] = useState(false);
  const stopInFlight = useRef(false);
  const statusRegion = useRef<HTMLDivElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const revision = useRef(0);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const request = revision.current;
      if (!stopInFlight.current) {
        try {
          const result = await recording("status");
          if (active && request === revision.current) {
            if (result.owner !== "desktop" && document.activeElement === stopButton.current) {
              statusRegion.current?.focus({ preventScroll: true });
            }
            setStatus(result);
            setCheckError("");
          }
        } catch (error) {
          if (active && request === revision.current) setCheckError(String(error));
        }
      }
      if (active) timer = setTimeout(poll, 1000);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  const owner = checkError ? "unknown" : status?.owner;

  async function stop() {
    if (owner !== "desktop" || stopInFlight.current) return;
    stopInFlight.current = true;
    revision.current++;
    setStopping(true);
    try {
      const result = await recording("stop");
      if (result.owner !== "desktop" && document.activeElement === stopButton.current) {
        statusRegion.current?.focus({ preventScroll: true });
      }
      setStatus(result);
      setCheckError("");
    } catch (error) {
      setCheckError(String(error));
    } finally {
      stopInFlight.current = false;
      setStopping(false);
    }
  }

  const label = stopping ? "Stopping recording…" : owner ? labels[owner] : "Checking recorder…";
  const message = checkError || status?.error;
  const active = owner === "desktop" || owner === "external";
  const coverage = status?.flow_events === true ? "App coverage · TCP + UDP (eBPF)"
    : status?.flow_events === false ? "App coverage · sampled TCP"
    : "App coverage unavailable";

  return (
    <div className="recording-controls">
      <div className="recording-row">
        {(status?.owner === "desktop" || stopping) && (
          <button ref={stopButton} className="recording-button" type="button" aria-disabled={stopping || owner !== "desktop"}
            onClick={() => void stop()}>
            Stop recording
          </button>
        )}
        <div ref={statusRegion} className="recording-status" role="status" aria-atomic="true" tabIndex={-1}>
          <span className="recording-dot" data-active={active} aria-hidden="true" />
          <span>{label}
            {active && <small className="recording-coverage">{coverage}</small>}
            {message && <small className="recording-error">{message}</small>}
          </span>
        </div>
      </div>
    </div>
  );
}
