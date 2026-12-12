import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { DeviceLocation, originKey, readOrigin, saveOrigin } from "./DestinationMap";
import { WindowClose } from "./WindowClose";
import { HistoryStorage } from "./HistoryStorage";
import { RecordingStartup } from "./RecordingStartup";
import { PanelSettings } from "./PanelSettings";

const appearanceKey = "traffic-monitor.appearance";
const appearances = ["System", "Light", "Dark"] as const;
type Appearance = typeof appearances[number];

function readAppearance(): Appearance {
  const saved = localStorage.getItem(appearanceKey);
  return saved === "Light" || saved === "Dark" ? saved : "System";
}

export function syncAppearance() {
  const appearance = readAppearance().toLowerCase();
  document.documentElement.dataset.appearance = appearance;
  void invoke("panel_context", { appearance }).catch(console.error);
}

export function Settings() {
  const [appearance, setAppearance] = useState(readAppearance);
  const [origin, setOrigin] = useState(readOrigin);
  const [error, setError] = useState("");
  const [windowError, setWindowError] = useState("");

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === originKey || event.key === null) setOrigin(readOrigin());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  return (
    <div className="settings-window">
      <header className="settings-toolbar">
        <div className="window-drag" data-tauri-drag-region />
        <WindowClose name="Settings" onError={setWindowError} />
      </header>
      <main className="settings-page">
        <h1 className="sr-only">Settings</h1>
        <section aria-labelledby="appearance-title">
          <h2 id="appearance-title">Appearance</h2>
          <fieldset className="appearance-options" aria-labelledby="appearance-title">
            {appearances.map((option) => (
              <label key={option}>
                <input type="radio" name="appearance" value={option} checked={option === appearance}
                  onChange={() => {
                    try {
                      localStorage.setItem(appearanceKey, option);
                      syncAppearance();
                      setAppearance(option);
                      setError("");
                    } catch {
                      setError("Could not save appearance.");
                    }
                  }} />
                {option}
              </label>
            ))}
          </fieldset>
          {error && <p className="recording-error" role="alert">{error}</p>}
        </section>
        <RecordingStartup />
        <PanelSettings />
        <DeviceLocation origin={origin} onChange={(value) => { saveOrigin(value); setOrigin(value); }} />
        <HistoryStorage />
      </main>
      {windowError && <p className="window-error" role="alert">{windowError}</p>}
    </div>
  );
}
