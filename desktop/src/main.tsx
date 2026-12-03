import { invoke } from "@tauri-apps/api/core";
import { WindowClose } from "./WindowClose";
import { OwnerInspection } from "./OwnerInspection";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { Settings, syncAppearance } from "./Settings";
import { RecordingControls } from "./RecordingControls";
import { AppTree, Icon, TrafficIcon } from "./AppTree";
import { groupingKey, readGrouping, rowPath, type Grouping } from "./connectionTree";
import { Chart, type ChartMode } from "./Chart";
import { AppUsageChart } from "./AppUsageChart";
import { CalendarUsage } from "./CalendarUsage";
import { calendarColumns, calendarLabel, calendarScales, calendarStart, samePeriod, scaleName,
  type CalendarScale } from "./calendar";
import { DestinationMap, groupDestinations, MapInspector, originKey, readOrigin, type Navigation } from "./DestinationMap";
import {
  ALL, applicationTarget, byApplication, decimal, dateInput, dateTime, destinationsFor, domainName, directionLabel, directions, exactBytes,
  parseDateInput, periodLabel, readableBytes, sumBytes, targetDetail, targetKey, targetName, volume,
  type ByteCounts, type History, type Target, type Period,
} from "./history";
import { defaultWindowSeconds, displayedPeriod, recentPeriod, useTraffic, type TrafficRange, type TrafficRequest } from "./useTraffic";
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

function TimeZoom({ period, bounds, liveSpan, onChange }: {
  period: Period; bounds: Period | null; liveSpan: number | null; onChange: (range: TrafficRange) => void;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  const sliding = useRef(false);
  const extent = historyExtent(period, bounds);
  const total = Math.max(extent.to - extent.from, liveSpan ?? 0);
  const duration = liveSpan ?? period.to - period.from;
  const zoomLevel = total === 1 ? 0 : 100 * (1 - Math.log(duration) / Math.log(total));
  const level = preview ?? Math.round(zoomLevel);
  const span = (value: number) => Math.round(total ** (1 - value / 100));

  function finish(value: number) {
    const length = span(value);
    if (liveSpan !== null) {
      if (length !== duration) onChange({ seconds: length });
    } else {
      const next = zoomPeriod(period, extent, length);
      if (!samePeriod(next, period)) onChange({ period: next });
    }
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

function RangeControls({ period, scale, parent, current, centerRange, onChange, onChoose, onReturn, pending }: {
  period: Period | null; scale: CalendarScale; parent: Period; current: number;
  centerRange: TrafficRange | null; onChange: (range: TrafficRange) => void;
  onChoose: (scale: CalendarScale, time?: number) => void; onReturn: () => void; pending: boolean;
}) {
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState("");
  const fromInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const isCurrent = parent.from === current;
  const label = calendarLabel(scale, parent, current);
  const scaleIndex = calendarScales.indexOf(scale);
  const finer = calendarScales[scaleIndex - 1];
  const coarser = calendarScales[scaleIndex + 1];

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

  function chooseScale(next: CalendarScale) {
    onChoose(next, isCurrent ? undefined : parent.from);
  }

  const dates = period ?? recentPeriod(defaultWindowSeconds);

  return (
    <div className="range-controls" role="group" aria-label="Calendar period">
      <RangeButton label="Previous Period" icon="left" unavailable={calendarStart(scale, parent.from - 1) < 0}
        onClick={() => onChoose(scale, parent.from - 1)} />
      <RangeButton label={coarser ? `Zoom Out to ${scaleName(coarser)}` : "Zoom Out"}
        icon="minus" unavailable={!coarser} onClick={() => chooseScale(coarser)} />
      <button type="button" className="range-trigger" ref={trigger}
        popoverTarget="time-range" aria-haspopup="dialog" title={label}>
        <Icon name="calendar" />
        <span>{label}</span>
        <Icon name="down" />
      </button>
      <RangeButton label={finer ? `Zoom In to ${scaleName(finer)}` : "Zoom In"}
        icon="plus" unavailable={!finer} onClick={() => chooseScale(finer)} />
      <RangeButton label="Next Period" icon="right" unavailable={isCurrent}
        onClick={() => onChoose(scale, parent.to)} />
      <RangeButton label="Return to Current Period" icon="reset" unavailable={isCurrent && centerRange === null}
        onClick={onReturn} />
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
        <h3 className="range-presets-heading" id="calendar-scale-heading">Calendar Scale</h3>
        <div className="range-presets" role="group" aria-labelledby="calendar-scale-heading">
          {calendarScales.map((option) => (
            <button key={option} type="button" aria-pressed={option === scale} onClick={() => {
              popover.current?.hidePopover();
              trigger.current?.focus();
              chooseScale(option);
            }}>{scaleName(option)}</button>
          ))}
        </div>
        <h3 className="range-presets-heading" id="graph-range-heading">Graph &amp; Map Range</h3>
        <div className="range-presets" role="group" aria-labelledby="graph-range-heading">
          {recentRanges.map(({ seconds, label }) => (
            <button key={seconds} type="button" aria-pressed={centerRange !== null &&
              "seconds" in centerRange && centerRange.seconds === seconds}
              onClick={() => choose({ seconds })}>{label}</button>
          ))}
          <button type="button" aria-pressed={centerRange !== null && "period" in centerRange && centerRange.period === null}
            onClick={() => choose({ period: null })}>All History</button>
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
  const catalog = destinationsFor(history?.destinations ?? [], selection.kind === "interface" ? ALL : selection);
  const period = history?.period;
  const applications = [...byApplication(catalog)].map(([app, rows]) => ({
    target: applicationTarget(app, rows, history?.applications ?? {}), bytes: sumBytes(rows),
  }));
  const selectedApp = selection.kind === "group" ? selection.application
    : selection.kind === "app" || selection.kind === "endpoint" ? selection : undefined;
  const currentApp = selectedApp ? targetKey({ kind: "app", app: selectedApp.app }) : targetKey(selection);
  const context = targetName(selection);
  const detail = targetDetail(selection);

  return (
    <aside className="summary-panel" aria-labelledby="summary-title">
      <header className="summary-heading">
        <div className="summary-toolbar">
          <h2 id="summary-title" className="summary-identity">
            {selectedApp && <TrafficIcon target={selection} fallback="app" />}
            {selection.kind === "app" ? context : "Summary"}
          </h2>
          <div className="window-drag" data-tauri-drag-region />
          <WindowClose name="Traffic" onError={onWindowError} />
        </div>
        {selection.kind !== "app" && <p className="summary-name" translate="no"><span>{context}</span></p>}
        {detail && <p className="summary-detail muted" translate="no">{detail}</p>}
      </header>
      <div className="summary-content">
        <section className="bandwidth-summary" aria-labelledby="bandwidth-total-title">
          <h3 className="sr-only" id="bandwidth-total-title">Total Bandwidth</h3>
          <dl className="totals">
            {directions.map((key) => (
              <div className={`total-card ${key}`} key={key} title={`${directionLabel[key]} · ${totals ? exactBytes(totals[key]) : "—"}`}>
                <dt className="series"><Icon name={key} /><span className="sr-only">{directionLabel[key]}</span></dt>
                <dd className="total-amount">{totals ? readableBytes(totals[key]) : "—"}</dd>
                {totals && <dd className="total-exact sr-only">{exactBytes(totals[key])}</dd>}
              </div>
            ))}
          </dl>
        </section>
        {selectedApp?.app === null && (
          <OwnerInspection key={targetKey(selection)} endpoint={selection.kind === "endpoint" ? selection.remote : undefined} />
        )}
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
  const [{ target, filter }, setScope] = useState({ target: ALL, filter: ALL });
  function setTarget(next: Target) {
    setScope(({ filter }) => ({ target: next, filter: targetKey(filter) === targetKey(next) ? filter : next }));
  }
  const [grouping, setGrouping] = useState(readGrouping);
  const [centerRange, setCenterRange] = useState<TrafficRange | null>(null);
  const [resumeSeconds, setResumeSeconds] = useState<number>();
  const [pausedFrame, setPausedFrame] = useState<{ context: object; data: History }>();
  const [view, setView] = useState<"speed" | "usage" | "map">("speed");
  const usageColors = useRef(new Map<string, number>());
  const appViewAvailable = target.kind !== "interface";
  const showUsage = view === "usage" && appViewAvailable;
  const showMap = view === "map" && appViewAvailable;
  const [calendar, setCalendar] = useState<{ scale: CalendarScale; anchor: number | null }>({
    scale: "hour", anchor: null,
  });
  const clock = () => Math.floor(Date.now() / 1000);
  const [now, setNow] = useState(clock);
  useEffect(() => {
    const timer = setInterval(() => setNow(clock()), 1000);
    return () => clearInterval(timer);
  }, []);
  const currentStart = calendarStart(calendar.scale, now);
  const parentStart = calendar.anchor ?? currentStart;
  const columns = useMemo(() => calendarColumns(calendar.scale, parentStart), [calendar.scale, parentStart]);
  const parent = useMemo(() => ({ from: parentStart, to: columns[columns.length - 1].to }), [parentStart, columns]);
  const startedCount = columns.filter((column) => column.from <= now).length;
  const startedColumns = useMemo(() => columns.slice(0, startedCount), [columns, startedCount]);
  const range = useMemo(() => centerRange ?? { period: parent, live: calendar.anchor === null },
    [centerRange, parent, calendar.anchor]);
  const liveSpan = "seconds" in range ? range.seconds : range.live ? parent.to - parent.from : null;
  const appUsageSpan = showUsage ? liveSpan ?? 0 : null;
  const request = useMemo<TrafficRequest>(() => ({
    range, target: filter, calendar: startedColumns, appUsageSpan,
  }), [range, filter, startedColumns, appUsageSpan]);
  const [expanded, setExpanded] = useState(() => new Set(["all", "interfaces"]));
  const [chartMode, setChartMode] = useState<ChartMode>("area");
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
  const { history, calendar: calendarData, error, pending, shown } = useTraffic(request, showMap);
  const selection = useMemo(() => {
    if (!shown || !target.path) return target;
    const application = target.kind === "group" ? target.application
      : target.kind === "app" || target.kind === "endpoint" ? target : undefined;
    if (!application) return target;
    const rows = shown.destinations.filter((row) => row.app === application.app);
    const row = destinationsFor(rows, target)[0] ?? target.endpoint;
    if (!row) return target;
    const app = rows.length ? applicationTarget(application.app, rows, shown.applications)
      : { ...application, kind: "app" as const };
    const path = rowPath(row, app, grouping).slice(0, target.path.length);
    const step = path.at(-1)!;
    return targetKey(step.target) === targetKey(target) ? { ...step.target, path, endpoint: step.endpoint } : target;
  }, [grouping, shown, target]);
  const rangePeriod = history?.period ?? displayedPeriod(range) ?? shown?.period ?? null;
  const rangeBounds = shown?.bounds ?? null;

  // Explicit filter, range, and view changes can still be inspected while paused.
  const graphContext = useMemo(() => ({}), [filter, centerRange, calendar, view]);
  const graphHistory = pausedFrame?.context === graphContext ? pausedFrame.data : history;
  const graphPeriod = graphHistory?.period ?? rangePeriod;

  useEffect(() => {
    if (!showMap && pausedFrame && pausedFrame.context !== graphContext && history?.period) {
      setPausedFrame({ context: graphContext, data: history });
    }
  }, [graphContext, history, pausedFrame, showMap]);

  const playback = {
    paused: Boolean(pausedFrame),
    disabled: !graphHistory?.period && !pausedFrame,
    onToggle: () => {
      if (pausedFrame) setPausedFrame(undefined);
      else if (graphHistory?.period) setPausedFrame({ context: graphContext, data: graphHistory });
    },
  };

  function expose(target: Target) {
    setExpanded((previous) => {
      const next = new Set(previous).add("all");
      for (const step of target.path?.slice(0, -1) ?? []) next.add(targetKey(step.target));
      return next;
    });
    setRevealTarget({ key: targetKey(target) });
  }

  function select(next: Target, reveal = false) {
    if (reveal && next.kind === "app") {
      const app = next.app;
      const row = destinationsFor(shown?.destinations ?? [], selection.kind === "interface" ? ALL : selection)
        .find((row) => row.app === app);
      if (row) {
        const grouped = (selection.kind === "group" || selection.kind === "endpoint") && grouping !== "application";
        if (!grouped && grouping !== "application") {
          setGrouping("application");
          localStorage.setItem(groupingKey, "application");
        }
        const path = rowPath(row, next, grouped ? grouping : "application").slice(0, grouped ? 2 : 1);
        next = { ...path.at(-1)!.target, path };
      }
      setSearch("");
      expose(next);
    }
    if (targetKey(selection) === targetKey(next)) {
      if (targetName(selection) !== targetName(next)) setTarget(next);
      return;
    }
    setSelectionAnnouncement(`Selected ${targetName(next)}.`);
    setTarget(next);
  }

  function changeGrouping(next: Grouping) {
    setGrouping(next);
    localStorage.setItem(groupingKey, next);
    if (selection.kind === "interface" || selection.kind === "all") return;
    const application = selection.kind === "group" ? selection.application : selection;
    const row = destinationsFor(shown?.destinations ?? [], selection)[0] ?? selection.endpoint;
    if (row && application) {
      const path = rowPath(row, { ...application, kind: "app" }, next);
      const index = path.findIndex(({ target }) => {
        if (targetKey(target) === targetKey(selection)) return true;
        return target.kind === "group" && selection.kind === "group" &&
          Boolean(target.application && selection.application) &&
          target.group.value === selection.group.value && domainName(row) === null &&
          ((target.group.kind === "server" && selection.group.kind === "rawIp") ||
            (target.group.kind === "rawIp" && selection.group.kind === "server"));
      });
      if (index >= 0) {
        const step = path[index];
        const retained = { ...step.target, path: path.slice(0, index + 1), endpoint: step.endpoint };
        expose(retained);
        setTarget(retained);
        setSelectionAnnouncement(`Selected ${targetName(retained)}.`);
        return;
      }
    }
    expose(ALL);
    select(ALL);
  }

  function changeRange(range: TrafficRange) {
    if ("seconds" in range) setResumeSeconds(range.seconds);
    setCenterRange(range);
    // A chart drill-down pins its parent across a rollover. Other center
    // ranges leave an already historical parent in place.
    if (calendar.anchor === currentStart) setCalendar({ scale: calendar.scale, anchor: null });
  }

  function changeGraphZoom(period: Period) {
    changeRange(liveSpan === null ? { period } : { seconds: period.to - period.from });
  }

  function chooseCalendar(scale: CalendarScale, time?: number) {
    const current = calendarStart(scale, now);
    const from = time === undefined ? current : calendarStart(scale, time);
    if (from < 0) return;
    setCalendar({ scale, anchor: from >= current ? null : from });
    setResumeSeconds(undefined);
    setCenterRange(null);
  }

  function returnToCurrent() {
    setCalendar({ scale: calendar.scale, anchor: null });
    setCenterRange(resumeSeconds === undefined ? null : { seconds: resumeSeconds });
  }

  const detailPeriod = centerRange && "period" in centerRange ? centerRange.period : null;
  function chooseColumn(period: Period) {
    if (samePeriod(detailPeriod, period)) {
      setCenterRange(null);
      if (calendar.anchor === currentStart) setCalendar({ scale: calendar.scale, anchor: null });
    } else {
      setCalendar({ scale: calendar.scale, anchor: parentStart });
      setCenterRange({ period });
    }
  }

  const selectedDestinations = destinationsFor(history?.destinations ?? [], selection);
  const map = showMap ? groupDestinations(selectedDestinations) : undefined;
  const mapTraffic = map?.groups;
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
          selection={selection} grouping={grouping} onGrouping={changeGrouping} expanded={expanded} onSelect={select}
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
              {map && <>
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
                  <MapInspector groups={map.groups} unplotted={map.unplotted} active={activeLocation} applications={history?.applications ?? {}}
                    status={history?.geolocation ?? null} hasOrigin={origin !== null} reveal={revealLocation} onSelect={inspectLocation} />
                </div>
              </>}
            </div>
          )}
          footer={(
            <footer className="source-footer">
              <CalendarUsage scale={calendar.scale} now={now} columns={columns}
                data={calendarData} detail={detailPeriod} onDetail={chooseColumn} />
              {rangePeriod && <TimeZoom period={rangePeriod} bounds={rangeBounds}
                liveSpan={liveSpan} onChange={changeRange} />}
              <RangeControls period={rangePeriod} scale={calendar.scale} parent={parent} current={currentStart}
                centerRange={centerRange} pending={pending} onChange={changeRange} onChoose={chooseCalendar} onReturn={returnToCurrent} />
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
              <button type="button" aria-pressed={!showMap && !showUsage}
                onClick={() => { setNavigation(undefined); setView("speed"); }}>Speed</button>
              <button type="button" aria-pressed={showUsage} onClick={() => { setNavigation(undefined); setView("usage"); }}
                disabled={!appViewAvailable}
                title={appViewAvailable ? undefined : "Interface counters do not identify applications"}>App Usage</button>
              <button type="button" aria-pressed={showMap} onClick={() => setView("map")} disabled={!appViewAvailable}
                title={appViewAvailable ? undefined : "Interface history has no destination breakdown"}>Map</button>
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
                <h1 id="chart-title">{showUsage ? "App Usage" : "Speed"}</h1>
                {!showUsage && <div className="chart-mode" role="group" aria-label="Chart style">
                  <button type="button" aria-pressed={chartMode === "area"} onClick={() => setChartMode("area")}>
                    Area
                  </button>
                  <button type="button" aria-pressed={chartMode === "stacked"} onClick={() => setChartMode("stacked")}>
                    Stacked Bar
                  </button>
                </div>}
              </div>
              <p className="chart-context">
                <strong translate="no" title={targetName(selection)}>{targetName(selection)}</strong>
                {graphPeriod && <span title={periodLabel(graphPeriod)}>{periodLabel(graphPeriod)}</span>}
              </p>
              <RecordingControls />
            </header>
            {error && history && (
              <p className="refresh-message" role="status">Showing the last loaded traffic. Traffic will retry automatically.</p>
            )}
            {showUsage && graphPeriod && (!error || graphHistory) ? (
              <AppUsageChart period={graphPeriod} seconds={graphHistory?.bucketSeconds ?? 0}
                series={graphHistory?.appUsage ?? []} catalog={graphHistory ?? shown} selection={selection}
                colors={usageColors.current} live={liveSpan !== null} pending={!graphHistory}
                playback={playback} onZoom={changeGraphZoom} />
            ) : pending && !graphHistory ? (
              <div className="center-state"><span className="state-mark"><Icon name="pulse" /></span>
                <h2>Loading traffic…</h2>
              </div>
            ) : error && !graphHistory ? (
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
            ) : graphHistory?.period ? (
              <Chart period={graphHistory.period} seconds={graphHistory.bucketSeconds} buckets={graphHistory.buckets}
                playback={playback} onZoom={changeGraphZoom} mode={chartMode}
                emptyMessage={!graphHistory.buckets.length
                  ? selection.kind === "interface" ? "No recorded usage for this interface"
                    : graphHistory.destinations.length ? "No traffic for this selection"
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
