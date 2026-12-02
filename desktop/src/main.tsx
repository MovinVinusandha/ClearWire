import { invoke } from "@tauri-apps/api/core";
import { WindowClose } from "./WindowClose";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { Settings, syncAppearance } from "./Settings";
import { RecordingControls } from "./RecordingControls";
import { AppTree, Icon, TrafficIcon } from "./AppTree";
import { Chart, Overview, type ChartMode } from "./Chart";
import { DestinationMap, groupDestinations, MapInspector, originKey, readOrigin, type Navigation } from "./DestinationMap";
import {
  ALL, appName, applicationTarget, byApplication, decimal, dateInput, dateTime, destinationsFor, directionLabel, directions, exactBytes,
  parseDateInput, periodLabel, readableBytes, refreshTarget, sumBytes, targetDetail, targetKey, targetName, volume,
  type ByteCounts, type History, type Target, type Period,
} from "./history";
import { defaultWindowSeconds, recentPeriod, useTraffic, type TrafficRange, type TrafficRequest } from "./useTraffic";
import "./style.css";

const recentRanges = [
  { seconds: defaultWindowSeconds, label: "Last 5 Minutes" },
  { seconds: 3600, label: "Last Hour" },
  { seconds: 86400, label: "Last Day" },
];

function historyExtent(period: Period, bounds: Period | null): Period {
  return { from: Math.min(period.from, bounds?.from ?? period.from), to: Math.max(period.to, bounds?.to ?? period.to) };
}

function fitPeriod(extent: Period, length: number, start: number): Period {
  const duration = Math.max(1, Math.min(extent.to - extent.from, Math.round(length)));
  const from = Math.max(extent.from, Math.min(extent.to - duration, Math.round(start)));
  return { from, to: from + duration };
}

function zoomPeriod(period: Period, extent: Period, length: number) {
  return fitPeriod(extent, length, period.from + (period.to - period.from - length) / 2);
}

function TimeZoom({ period, bounds, onChange }: {
  period: Period; bounds: Period | null; onChange: (period: Period) => void;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  const sliding = useRef(false);
  const extent = historyExtent(period, bounds);
  const total = extent.to - extent.from;
  const duration = period.to - period.from;
  const zoomLevel = total === 1 ? 0 : 100 * (1 - Math.log(duration) / Math.log(total));
  const level = preview ?? Math.round(zoomLevel);
  const span = (value: number) => Math.round(total ** (1 - value / 100));

  function finish(value: number) {
    const next = zoomPeriod(period, extent, span(value));
    if (next.from !== period.from || next.to !== period.to) onChange(next);
  }

  return (
    <label className="time-zoom">
      <span>Time Zoom</span>
      <Icon name="minus" />
      <input type="range" name="time-zoom" autoComplete="off" min={0} max={100}
        step={1} value={level} disabled={total === 1}
        aria-valuetext={`${decimal.format(preview === null ? duration : span(level))} seconds shown`}
        onPointerDown={() => { sliding.current = true; }}
        onPointerUp={(event) => {
          sliding.current = false;
          setPreview(null);
          finish(event.currentTarget.valueAsNumber);
        }}
        onPointerCancel={() => { sliding.current = false; setPreview(null); }}
        onChange={(event) => {
          if (sliding.current) setPreview(event.target.valueAsNumber);
          else finish(event.target.valueAsNumber);
        }} />
      <Icon name="plus" />
    </label>
  );
}

function RangeButton({ label, icon, unavailable, onClick }: {
  label: string; icon: string; unavailable: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className="icon-button" title={label} aria-label={label}
      aria-disabled={unavailable} tabIndex={unavailable ? -1 : undefined}
      onClick={() => { if (!unavailable) onClick(); }}>
      <Icon name={icon} />
    </button>
  );
}

function RangeControls({ period, bounds, range, onChange, pending }: {
  period: Period | null; bounds: Period | null; range: TrafficRange;
  onChange: (range: TrafficRange) => void; pending: boolean;
}) {
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState("");
  const fromInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const isAllHistory = "period" in range && range.period === null;
  const rangeLabel = "seconds" in range
    ? recentRanges.find(({ seconds }) => seconds === range.seconds)?.label ?? "Selected Range"
    : isAllHistory ? "All History" : "Selected Range";

  function resetFields() {
    const dates = period ?? recentPeriod(defaultWindowSeconds);
    if (fromInput.current) fromInput.current.value = dateInput(dates.from);
    if (toInput.current) toInput.current.value = dateInput(dates.to);
    setError("");
    setInvalidField("");
  }

  function choose(next: TrafficRange) {
    popover.current?.hidePopover();
    trigger.current?.focus();
    onChange(next);
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const from = parseDateInput(String(data.get("from")));
    const to = parseDateInput(String(data.get("to")));
    const invalid = from === null ? "from" : to === null || from >= to ? "to" : null;
    if (invalid) {
      setInvalidField(invalid);
      setError(from === null || to === null ? "Enter a UTC date as YYYY-MM-DD HH:MM:SS." : "End must be after start.");
      (form.elements.namedItem(invalid) as HTMLInputElement).focus();
    } else if (from !== null && to !== null) {
      choose({ period: { from, to } });
    }
  }

  const dates = period ?? recentPeriod(defaultWindowSeconds);
  const extent = historyExtent(dates, bounds);
  const duration = dates.to - dates.from;
  const fullDuration = extent.to - extent.from;
  const setPeriod = (period: Period) => onChange({ period });

  return (
    <div className="range-controls">
      <RangeButton label="Previous Time Window" icon="left" unavailable={!period || dates.from <= extent.from}
        onClick={() => setPeriod(fitPeriod(extent, duration, dates.from - duration))} />
      <RangeButton label="Zoom Out" icon="minus" unavailable={!period || duration >= fullDuration}
        onClick={() => setPeriod(zoomPeriod(dates, extent, Math.min(fullDuration, duration * 2)))} />
      <button type="button" className="range-trigger" ref={trigger}
        popoverTarget="time-range" aria-haspopup="dialog" title="Set Time Range">
        <Icon name="calendar" />
        <span>{rangeLabel}</span>
        <Icon name="down" />
      </button>
      <RangeButton label="Zoom In" icon="plus" unavailable={!period || duration <= 1}
        onClick={() => setPeriod(zoomPeriod(dates, extent, Math.floor(duration / 2)))} />
      <RangeButton label="Next Time Window" icon="right" unavailable={!period || dates.to >= extent.to}
        onClick={() => setPeriod(fitPeriod(extent, duration, dates.from + duration))} />
      <RangeButton label="Reset to All History" icon="reset" unavailable={!bounds || isAllHistory}
        onClick={() => onChange({ period: null })} />
      <div className="range-popover" id="time-range" popover="auto" ref={popover}
        role="dialog" aria-labelledby="range-title"
        onToggle={(event) => { if (event.newState === "open") resetFields(); }}>
        <header className="popover-heading">
          <h2 id="range-title">Time Range</h2>
          <button type="button" className="icon-button" popoverTarget="time-range"
            popoverTargetAction="hide" title="Close Time Range" aria-label="Close Time Range">
            <Icon name="close" />
          </button>
        </header>
        <div className="range-presets" role="group" aria-label="Time range presets">
          {recentRanges.map(({ seconds, label }) => (
            <button key={seconds} type="button" onClick={() => choose({ seconds })}>{label}</button>
          ))}
          <button type="button" onClick={() => choose({ period: null })}>All History</button>
        </div>
        <form className="range-form" onSubmit={apply} noValidate>
          <fieldset className="range-fields">
            <legend>Custom Range (UTC)</legend>
            <label data-invalid={invalidField === "from" || undefined}>
              Start
              <input ref={fromInput} id="period-from" name="from" type="text" autoComplete="off" spellCheck={false}
                aria-invalid={invalidField === "from"} aria-describedby="range-help range-message"
                defaultValue={dateInput(dates.from)} />
            </label>
            <label data-invalid={invalidField === "to" || undefined}>
              End (Exclusive)
              <input ref={toInput} id="period-to" name="to" type="text" autoComplete="off" spellCheck={false}
                aria-invalid={invalidField === "to"} aria-describedby="range-help range-message"
                defaultValue={dateInput(dates.to)} />
            </label>
          </fieldset>
          <p className="range-help" id="range-help">YYYY-MM-DD HH:MM:SS</p>
          <div className="range-message" id="range-message" aria-live="polite">{error}</div>
          <button type="submit" disabled={pending} className="apply">{pending ? "Loading…" : "Apply Range"}</button>
        </form>
      </div>
    </div>
  );
}

function RankedTraffic({ title, rows, selected, onSelect }: {
  title: string; rows: { target: Target; bytes: ByteCounts }[];
  selected: string; onSelect: (target: Target) => void;
}) {
  const ranking = [...rows].sort((first, second) => {
    const order = volume(second.bytes) - volume(first.bytes);
    return order > 0 ? 1 : order < 0 ? -1 : 0;
  });
  return (
    <details className="ranking" open tabIndex={-1} data-refresh-focus>
      <summary className="section-disclosure"><Icon name="right" />{title}</summary>
      {ranking.length ? (
        <ol>
          {ranking.slice(0, 5).map(({ target, bytes }) => (
            <li key={targetKey(target)}>
              <button type="button" aria-pressed={targetKey(target) === selected} onClick={() => onSelect(target)}>
                <TrafficIcon target={target} fallback={target.kind === "app" ? "app" : "endpoint"} />
                <span className="traffic-label" translate="no">
                  <span className="rank-name" title={targetName(target)}>{targetName(target)}</span>
                  {targetDetail(target) && <span className="traffic-detail" title={targetDetail(target)}>{targetDetail(target)}</span>}
                </span>
                <span className="rank-counts">
                  {directions.map((key) => (
                    <span className={`series ${key}`} key={key}>
                      <Icon name={key} />
                      <span className="sr-only">{directionLabel[key]} {exactBytes(bytes[key])}</span>
                      <span aria-hidden="true">{readableBytes(bytes[key])}</span>
                    </span>
                  ))}
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : <p className="muted">No recorded traffic to rank.</p>}
    </details>
  );
}

function Summary({ history, totals, selection, onSelect, onWindowError }: {
  history?: History; totals?: ByteCounts;
  selection: Target; onSelect: (target: Target) => void; onWindowError: (message: string) => void;
}) {
  const catalog = history?.destinations ?? [];
  const period = history?.period;
  const applications = [...byApplication(catalog)].map(([app, rows]) => ({
    target: applicationTarget(app, rows, history?.applications ?? {}), bytes: sumBytes(rows),
  }));
  const currentApp = selection.kind === "endpoint" ? targetKey({ kind: "app", app: selection.app }) : targetKey(selection);
  const context = targetName(selection);
  const detail = targetDetail(selection);

  return (
    <aside className="summary-panel" aria-labelledby="summary-title">
      <header className="summary-heading">
        <div className="summary-toolbar">
          <h2 id="summary-title">Summary</h2>
          <div className="window-drag" data-tauri-drag-region />
          <WindowClose name="Traffic" onError={onWindowError} />
        </div>
        <p className="summary-name" translate="no">
          {(selection.kind === "app" || selection.kind === "endpoint") &&
            <TrafficIcon target={selection} fallback="app" />}
          <span title={context}>{context}</span>
        </p>
        {detail && <p className="summary-detail muted" translate="no">{detail}</p>}
      </header>
      <div className="summary-content">
        <section className="bandwidth-summary" aria-labelledby="bandwidth-total-title">
          <h3 id="bandwidth-total-title">Total Bandwidth</h3>
          <dl className="totals">
            {directions.map((key) => (
              <div className={`total-card ${key}`} key={key}>
                <dt className="series"><Icon name={key} />{directionLabel[key]}</dt>
                <dd className="total-amount">{totals ? readableBytes(totals[key]) : "—"}</dd>
                {totals && totals[key] !== null && readableBytes(totals[key]) !== exactBytes(totals[key]) && (
                  <dd className="total-exact">{exactBytes(totals[key])}</dd>
                )}
              </div>
            ))}
          </dl>
        </section>
        <details className="active-period" open>
          <summary className="section-disclosure"><Icon name="right" />Active Period <span className="muted">UTC</span></summary>
          {period ? (
            <dl title={`[${period.from}, ${period.to})`}>
              <div><dt>Start</dt><dd>{dateTime(period.from)}</dd></div>
              <div><dt>End (Exclusive)</dt><dd>{dateTime(period.to)}</dd></div>
            </dl>
          ) : <p className="muted">No interval loaded.</p>}
        </details>
        <RankedTraffic title="Top Applications" rows={applications} selected={currentApp}
          onSelect={onSelect} />
      </div>
    </aside>
  );
}

function App() {
  const [request, setRequest] = useState<TrafficRequest>({
    range: { seconds: defaultWindowSeconds }, target: ALL,
  });
  const [expanded, setExpanded] = useState(() => new Set(["all", "interfaces"]));
  const [chartMode, setChartMode] = useState<ChartMode>("area");
  const [view, setView] = useState<"graph" | "map">("graph");
  const [origin, setOrigin] = useState(readOrigin);
  const [windowError, setWindowError] = useState("");

  useEffect(() => {
    function syncOrigin(event: StorageEvent) {
      if (event.key !== originKey && event.key !== null) return;
      setOrigin(readOrigin());
      setNavigation({ kind: "home" });
    }
    window.addEventListener("storage", syncOrigin);
    return () => window.removeEventListener("storage", syncOrigin);
  }, []);
  const [revealLocation, setRevealLocation] = useState(0);
  const destinationsPanel = useRef<HTMLDivElement>(null);
  const [mapSelection, setMapSelection] = useState<string>();
  const [navigation, setNavigation] = useState<Navigation>();
  const [search, setSearch] = useState("");
  const [revealTarget, setRevealTarget] = useState<{ key: string }>();
  const [selectionAnnouncement, setSelectionAnnouncement] = useState("");
  const { history, error, pending, shown } = useTraffic(request);
  const selection = refreshTarget(request.target, shown);
  const mapAvailable = selection.kind !== "interface";
  const showMap = view === "map" && mapAvailable;
  const rangePeriod = shown?.period ?? ("period" in request.range ? request.range.period : null);
  const rangeBounds = shown?.bounds ?? null;

  function select(target: Target, reveal = false) {
    if (reveal) {
      setSearch("");
      setRevealTarget({ key: targetKey(target) });
      setExpanded((previous) => {
        const next = new Set(previous).add("all");
        if (target.kind === "app" || target.kind === "endpoint") {
          next.add(targetKey({ kind: "app", app: target.app }));
        }
        return next;
      });
    }
    if (targetKey(selection) === targetKey(target)) return;
    const context = target.kind === "endpoint" ? ` for ${appName(target)}` : "";
    setSelectionAnnouncement(`Selected ${targetName(target)}${context}.`);
    setRequest((previous) => ({ ...previous, target }));
  }

  function changeRange(range: TrafficRange) {
    setRequest((previous) => ({ ...previous, range }));
  }

  function changePeriod(period: Period) {
    changeRange({ period });
  }

  const selectedDestinations = destinationsFor(history?.destinations ?? [], selection);
  const mapTraffic = showMap ? groupDestinations(selectedDestinations) : undefined;
  const activeLocation = mapSelection && mapTraffic?.some(({ id }) => id === mapSelection)
    ? mapSelection : mapTraffic?.[0]?.id ?? "";

  function inspectLocation(id: string, fromMap = false) {
    setMapSelection(id);
    setNavigation({ kind: "destination", id });
    if (fromMap) {
      destinationsPanel.current?.showPopover();
      setRevealLocation((previous) => previous + 1);
    }
  }
  const currentTotals = selection.kind === "interface"
    ? history?.interfaceTotals ?? { received: null, sent: null }
    : sumBytes(selectedDestinations);

  return (
    <>
      <a className="skip-link" href="#traffic">Skip to Traffic</a>
      <div className="workspace">
        <AppTree destinations={shown?.destinations ?? []} applications={shown?.applications ?? {}} interfaces={shown?.interfaces ?? []}
          selection={selection} expanded={expanded} onSelect={select}
          search={search} onSearch={setSearch} reveal={revealTarget}
          toolbar={(
            <div className="tree-toolbar">
              <div className="window-drag" data-tauri-drag-region />
              <button type="button" className="icon-button settings-trigger" title="Settings"
                aria-label="Settings" onClick={() => {
                  setWindowError("");
                  void invoke("open_settings").catch(() => setWindowError("Could not open Settings. Try again."));
                }}>
                <Icon name="settings" />
              </button>
              {mapTraffic && <>
                <button type="button" className="map-destinations-trigger" popoverTarget="map-destinations"
                  aria-haspopup="dialog">Destinations</button>
                <div className="map-device-popover" ref={destinationsPanel} id="map-destinations" popover="auto"
                  role="dialog" aria-label="Map destinations">
                  <div className="map-setting-actions" role="group" aria-label="Map navigation">
                    {origin && <button type="button" popoverTarget="map-destinations" popoverTargetAction="hide"
                      onClick={() => setNavigation({ kind: "home" })}>Center on Device</button>}
                    <button type="button" popoverTarget="map-destinations" popoverTargetAction="hide"
                      onClick={() => setNavigation({ kind: "fit" })}>Fit Destinations</button>
                  </div>
                  <MapInspector groups={mapTraffic} active={activeLocation} applications={history?.applications ?? {}}
                    status={history?.geolocation ?? null} hasOrigin={origin !== null} reveal={revealLocation} onSelect={inspectLocation} />
                </div>
              </>}
            </div>
          )}
          footer={(
            <footer className="source-footer">
              <div className="source-totals" aria-label="Selected traffic totals" role="group">
                {directions.map((key) => (
                  <span className={`series ${key}`} key={key}>
                    <Icon name={key} /><span className="footer-direction">{directionLabel[key]} </span>
                    {history ? readableBytes(currentTotals[key]) : "—"}
                  </span>
                ))}
              </div>
              {history?.period && (
                <Overview period={history.period} seconds={history.bucketSeconds} buckets={history.buckets}
                  onZoom={changePeriod} />
              )}
              {rangePeriod && <TimeZoom period={rangePeriod} bounds={rangeBounds} onChange={changePeriod} />}
              <RangeControls period={rangePeriod} bounds={rangeBounds} range={request.range}
                pending={pending} onChange={changeRange} />
            </footer>
          )}
          onToggle={(key) => setExpanded((previous) => {
            const next = new Set(previous);
            if (!next.delete(key)) next.add(key);
            return next;
          })} />
        <main className="center-panel" id="traffic" tabIndex={-1} data-refresh-focus>
          <div className="center-toolbar">
            <div className="window-drag" data-tauri-drag-region />
            <div className="chart-mode traffic-view-controls" role="group" aria-label="Traffic view">
              <button type="button" aria-pressed={!showMap} onClick={() => { setNavigation(undefined); setView("graph"); }}>Graph</button>
              <button type="button" aria-pressed={showMap} onClick={() => setView("map")} disabled={!mapAvailable}
                title={mapAvailable ? undefined : "Interface history has no destination breakdown"}>Map</button>
            </div>
            <div className="window-drag" data-tauri-drag-region />
          </div>
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {selectionAnnouncement}
          </div>
          {mapTraffic ? (
            <>
              {error && <p className="refresh-message map-read-error" role="status">
                {history ? "Showing the last loaded traffic. Traffic will retry automatically."
                  : error.kind === "missing" ? "Start the recorder to create a history database."
                  : "Could not read history. Check file permissions. Traffic will try again automatically."}
              </p>}
              <DestinationMap key={targetKey(selection)} groups={mapTraffic} active={activeLocation}
                origin={origin} navigation={navigation} onSelect={(id) => inspectLocation(id, true)} />
            </>
          ) : <>
            <header className="chart-heading">
              <div className="chart-heading-row">
                <h1 id="chart-title">Traffic</h1>
                <div className="chart-mode" role="group" aria-label="Chart style">
                  <button type="button" aria-pressed={chartMode === "area"} onClick={() => setChartMode("area")}>
                    Area
                  </button>
                  <button type="button" aria-pressed={chartMode === "stacked"} onClick={() => setChartMode("stacked")}>
                    Stacked Bar
                  </button>
                </div>
              </div>
              <p className="chart-context">
                <strong translate="no" title={targetName(selection)}>{targetName(selection)}</strong>
                {rangePeriod && <span title={periodLabel(rangePeriod)}>{periodLabel(rangePeriod)}</span>}
              </p>
              <RecordingControls />
            </header>
            {error && history && (
              <p className="refresh-message" role="status">Showing the last loaded traffic. Traffic will retry automatically.</p>
            )}
            {pending && !history ? (
              <div className="center-state"><span className="state-mark"><Icon name="pulse" /></span>
                <h2>Loading traffic…</h2>
              </div>
            ) : error && !history ? (
              <div className="center-state" role="alert">
                <span className="state-mark"><Icon name="database" /></span>
                {error.kind === "missing" ? (
                  <>
                    <h2>History Database Missing</h2>
                    <p>Start the recorder to create a history database. Traffic will try again automatically.</p>
                  </>
                ) : (
                  <>
                    <h2>Could Not Read History</h2>
                    <p>Check file permissions. Traffic will try again automatically.</p>
                    <p className="path-detail">{error.message}</p>
                  </>
                )}
              </div>
            ) : history?.period ? (
              <Chart period={history.period} seconds={history.bucketSeconds} buckets={history.buckets}
                onZoom={changePeriod} mode={chartMode}
                emptyMessage={!history.buckets.length
                  ? selection.kind === "interface" ? "No recorded usage for this interface"
                    : history.destinations.length ? "No traffic for this selection"
                    : "No recorded application traffic in this interval"
                  : undefined} />
            ) : (
              <div className="center-state">
                <span className="state-mark"><Icon name="pulse" /></span>
                <h2>No Recorded Traffic</h2>
              </div>
            )}
          </>}
        </main>
        <Summary history={history} totals={history ? currentTotals : undefined}
          selection={selection} onSelect={(target) => select(target, true)} onWindowError={setWindowError} />
        {windowError && <p className="window-error" role="alert">{windowError}</p>}
      </div>
    </>
  );
}

syncAppearance();
// WebKit can move focus into a pointer-opened popover without updating :focus-visible.
document.addEventListener("keydown", (event) => {
  if (event.key === "Tab") document.documentElement.dataset.input = "keyboard";
}, { capture: true });
document.addEventListener("pointerdown", () => {
  document.documentElement.dataset.input = "pointer";
}, { capture: true });
window.addEventListener("storage", syncAppearance);
createRoot(document.getElementById("root")!).render(
  new URLSearchParams(window.location.search).get("window") === "settings" ? <Settings /> : <App />,
);
