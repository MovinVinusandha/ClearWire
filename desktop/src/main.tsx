import { CaptureEmpty } from "./CaptureSettings";
import { ConnectionDetails, ProcessInspector } from "./ProcessInspector";
import { invoke } from "@tauri-apps/api/core";
import { WindowClose } from "./WindowClose";
import { OwnerInspection } from "./OwnerInspection";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Settings, syncAppearance } from "./Settings";
import { RecordingControls } from "./RecordingControls";
import { AppTree, Icon, TrafficIcon } from "./AppTree";
import { groupingKey, groupings, readGrouping, rowPath, type Grouping } from "./connectionTree";
import { Chart, type ChartMode } from "./Chart";
import { AppUsageChart } from "./AppUsageChart";
import type { NetworkStatus } from "./NetworkSettings";
import { mainInterface, trafficSourceKey } from "./PanelSettings";
import { CalendarUsage } from "./CalendarUsage";
import { calendarAnchor, calendarFrame, calendarKey, calendarRequest, readCalendar } from "./calendarSelection";
import { calendarLabel, calendarScales, calendarStart, samePeriod, scaleName,
  type CalendarScale } from "./calendar";
import { DestinationMap, groupDestinations, MapInspector, originKey, readOrigin, type Navigation } from "./DestinationMap";
import {
  ALL, applicationTarget, byApplication, dateTime, destinationsFor, domainName, directionLabel, directions, exactBytes,
  periodLabel, usageBytes, sumBytes, targetDetail, targetKey, targetName, volume,
  type ByteCounts, type History, type Target, type Period,
} from "./history";
import { useTraffic } from "./useTraffic";
import { RangeNavigator } from "./RangeNavigator";
import { availablePeriod, clock, detailPeriod, type DetailRange } from "./timeRange";
import "./style.css";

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

function RangeControls({ scale, parent, current, onChoose, onReturn }: {
  scale: CalendarScale; parent: Period; current: number;
  onChoose: (scale: CalendarScale, time?: number) => void; onReturn: () => void;
}) {
  const popover = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const isCurrent = parent.from === current;
  const label = calendarLabel(scale, parent, current);
  const scaleIndex = calendarScales.indexOf(scale);
  const finer = calendarScales[scaleIndex - 1];
  const coarser = calendarScales[scaleIndex + 1];

  function chooseScale(next: CalendarScale) {
    onChoose(next, isCurrent ? undefined : parent.from);
  }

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
      <RangeButton label="Return to Current Period" icon="reset" unavailable={isCurrent}
        onClick={onReturn} />
      <div className="range-popover" id="time-range" popover="auto" ref={popover}
        role="dialog" aria-labelledby="range-title">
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
      </div>
    </div>
  );
}

function RankedTraffic({ title, rows, selected, onSelect, period, interfaces }: {
  title: string; rows: { target: Target; bytes: ByteCounts }[];
  selected: string; onSelect: (target: Target) => void; period?: Period; interfaces?: string;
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
                      <span aria-hidden="true">{usageBytes(bytes[key])}</span>
                    </span>
                  ))}
                </span>
              </button>
            </li>
          ))}
        </ol>
       ) : <CaptureEmpty period={period} interfaces={interfaces} />}
    </details>
  );
}

function Summary({ history, totals, selection, onSelect, onWindowError }: {
  history?: History; totals?: ByteCounts;
  selection: Target; onSelect: (target: Target) => void; onWindowError: (message: string) => void;
}) {
  const catalog = destinationsFor(history?.destinations ?? [], selection.kind === "interface" ? ALL : selection);
  const period = history?.period;

  const scopedApps = byApplication(catalog);
  const selectedApp = selection.kind === "group" ? selection.application
    : selection.kind === "app" || selection.kind === "endpoint" ? selection : undefined;
  const inspected = selectedApp?.app != null
    ? applicationTarget(selectedApp.app, catalog, history?.applications ?? {})
    : selection.kind === "group" && !selectedApp && scopedApps.size === 1 && catalog[0].app !== null
      ? applicationTarget(catalog[0].app, catalog, history?.applications ?? {}) : undefined;
  if (inspected && selectedApp) {
    inspected.appLabel ??= selectedApp.appLabel;
    if (!inspected.processNames?.length) inspected.processNames = selectedApp.processNames;
  }
  const context = targetName(selection);
  const detail = targetDetail(selection);

  return (
    <aside className="summary-panel" aria-labelledby="summary-title">
      <header className="summary-heading">
        <div className="summary-toolbar">
          <h2 id="summary-title" className="summary-identity">
            {selection.kind === "group" && selection.group.kind === "country"
              ? <TrafficIcon target={selection} fallback="country" />
              : selectedApp && <TrafficIcon target={selection} fallback="app" />}
            {selection.kind === "app" ? context : "Summary"}
          </h2>
          <div className="window-drag" data-tauri-drag-region />
          <WindowClose name="Traffic" onError={onWindowError} />
        </div>
        <p className="summary-source">{history?.sourceLabel}</p>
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
                <dd className="total-amount">{totals ? usageBytes(totals[key]) : "—"}</dd>
                {totals && <dd className="total-exact sr-only">{exactBytes(totals[key])}</dd>}
              </div>
            ))}
          </dl>
        </section>
        {inspected && <>
          <ProcessInspector key={inspected.app} app={inspected} rows={catalog} />
          <ConnectionDetails rows={catalog} />
        </>}
        {selectedApp?.app === null && (
          <OwnerInspection key={targetKey(selection)} endpoint={selection.kind === "endpoint" ? selection.remote : undefined} />
        )}
        <details className="active-period" open>
          <summary className="section-disclosure"><Icon name="right" />Active Period <span className="muted">Local time</span></summary>
          {period ? (
            <dl title={`[${period.from}, ${period.to})`}>
              <div><dt>Start</dt><dd>{dateTime(period.from)}</dd></div>
              <div><dt>End (Exclusive)</dt><dd>{dateTime(period.to)}</dd></div>
            </dl>
          ) : <p className="muted">No interval loaded.</p>}
        </details>
        {history && !history.destinations.length && <CaptureEmpty period={history.period ?? undefined} interfaces={history.sourceLabel} />}
        <button type="button" className="scope-reset" onClick={() => onSelect(ALL)}>All apps on selected interfaces</button>
        {history && Object.entries(history.breakdowns).sort(([a],[b]) => a.localeCompare(b)).map(([name, rows]) => <section className="interface-breakdown" key={name} aria-label={`Interface ${name}`}>
          <h3>{name}</h3>
          <p className="muted">Adapter sent {usageBytes(history.parentInterfaces[name]?.sent ?? null)} · received {usageBytes(history.parentInterfaces[name]?.received ?? null)}</p>
          <RankedTraffic title="Observed applications and services" period={history.period ?? undefined} interfaces={name} selected={targetKey(selection)} onSelect={onSelect}
            rows={[...byApplication(rows)].map(([app, observations]) => ({ target: { ...applicationTarget(app, observations, history.applications), interface: name }, bytes: sumBytes(observations) }))} />
        </section>)}
        <p className="muted">Application payloads exclude headers and unsupported traffic. No remainder is inferred from adapter counters.</p>
      </div>
    </aside>
  );
}

function sourceTarget(name: string | null): Target {
  return name ? { kind: "interface", name } : ALL;
}

function App() {
  const [calendarSource, setCalendarSource] = useState<string | null>(mainInterface);
  const [networkStatus, setNetworkStatus] = useState<NetworkStatus>();
  const [{ target, filter }, setScope] = useState(() => {
    const target = sourceTarget(mainInterface);
    return { target, filter: target };
  });
  useEffect(() => {
    let active = true;
    let previous: string | undefined;
    async function refresh() {
      try {
        const status = await invoke<NetworkStatus>("network_settings");
        if (!active) return;
        setNetworkStatus(status);
        if (status.source === previous) return;
        previous = status.source;
        setCalendarSource(status.source);
        const target = sourceTarget(status.source);
        setScope({ target, filter: target });
        setPaused(undefined);
      } catch (error) { console.error(error); }
    }
    void refresh(); const timer = setInterval(refresh, 1000);
    function sync(event: StorageEvent) {
      if (event.key !== trafficSourceKey) return;
      const target = sourceTarget(event.newValue);
      setCalendarSource(event.newValue || null);
      setScope({ target, filter: target });
      setPaused(undefined);
    }
    window.addEventListener("storage", sync);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("storage", sync);
    };
  }, []);
  function setTarget(next: Target) {
    setScope(({ filter }) => ({ target: next, filter: targetKey(filter) === targetKey(next) ? filter : next }));
  }
  const [grouping, setGrouping] = useState(readGrouping);
  const groupingTrigger = useRef<HTMLButtonElement>(null);
  const [detail, setDetail] = useState<(DetailRange & { parentFrom: number }) | null>(null);
  const [paused, setPaused] = useState<{ parent: Period; period: Period;
    frame?: { data: History; target: Target; appUsageSpan: number | null } }>();
  const [view, setView] = useState<"speed" | "usage" | "map">("speed");
  const usageColors = useRef(new Map<string, number>());
  const appViewAvailable = target.kind !== "interface";
  const showUsage = view === "usage" && appViewAvailable;
  const showMap = view === "map" && appViewAvailable;
  const [calendar, setCalendar] = useState(readCalendar);
  useEffect(() => {
    void invoke("panel_context", { calendar }).catch(console.error);
  }, [calendar]);
  const [now, setNow] = useState(clock);
  useEffect(() => {
    const timer = setInterval(() => setNow(clock()), 1000);
    return () => clearInterval(timer);
  }, []);
  const currentStart = calendarStart(calendar.scale, now);
  const parentStart = calendarAnchor(calendar, now);
  const { columns, parent } = useMemo(() => calendarFrame(calendar.scale, parentStart), [calendar.scale, parentStart]);
  const available = availablePeriod(parent, now);
  const detailParent = useMemo(() => detail && !detail.follow && detail.parentFrom !== parent.from
    ? calendarFrame(calendar.scale, detail.parentFrom).parent : parent, [calendar.scale, parent, detail]);
  const navigatorParent = availablePeriod(paused?.parent ?? detailParent, now);
  const visibleDetail = paused?.period ?? detailPeriod(navigatorParent, detail);
  const appUsageSpan = showUsage ? detail ? (detail.follow ? detail.period.to - detail.period.from : 0)
    : parent.to - parent.from : null;
  const readParent = useMemo(() => () => ({
    ...calendarRequest(parent, columns), target: sourceTarget(calendarSource),
  }), [columns, parent, calendarSource]);
  const detailScope = useMemo(() => ({ parent: detailParent, detail, pausedPeriod: paused?.period }), [detailParent, detail, paused?.period]);
  const readDetail = useMemo(() => () => ({
    period: detailScope.pausedPeriod ?? detailPeriod(availablePeriod(detailScope.parent, clock()), detailScope.detail),
    target: filter, calendar: [], appUsageSpan,
  }), [detailScope, filter, appUsageSpan]);
  const [expanded, setExpanded] = useState(() => new Set(["all"]));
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
  const parentHistory = useTraffic(readParent).data;
  const detailRead = useTraffic(readDetail, !paused, detailScope);
  const frame = paused?.frame;
  const history = frame?.target === filter && frame.appUsageSpan === appUsageSpan ? frame.data : detailRead.data;
  const error = detailRead.error;
  const pending = !history && !error;
  const graphPeriod = history?.period ?? visibleDetail;
  const selection = useMemo(() => {
    if (!parentHistory || !target.path) return target;
    const application = target.kind === "group" ? target.application
      : target.kind === "app" || target.kind === "endpoint" ? target : undefined;
    if (!application) return target;
    const rows = parentHistory.destinations.filter((row) => row.app === application.app);
    const row = destinationsFor(rows, target)[0] ?? target.endpoint;
    if (!row) return target;
    const app = rows.length ? applicationTarget(application.app, rows, parentHistory.applications)
      : { ...application, kind: "app" as const };
    const path = rowPath(row, app, grouping).slice(0, target.path.length);
    const step = path.at(-1)!;
    return targetKey(step.target) === targetKey(target) ? { ...step.target, path, endpoint: step.endpoint } : target;
  }, [grouping, parentHistory, target]);
  const followsNow = parent.from === currentStart && (!detail || detail.follow);
  const playback = {
    paused: Boolean(paused),
    disabled: !history?.period && !paused,
    onToggle: () => {
      if (paused) setPaused(undefined);
      else if (history?.period) setPaused({ parent: detailParent, period: history.period,
        frame: { data: history, target: filter, appUsageSpan } });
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
      const appId = next.app;
      const row = (parentHistory?.destinations ?? history?.destinations)?.find(({ app }) => app === appId);
      if (grouping !== "application") {
        setGrouping("application");
        localStorage.setItem(groupingKey, "application");
      }
      if (row) {
        const path = rowPath(row, next, "application").slice(0, 1);
        next = { ...path[0].target, path, interface: next.interface };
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

  function openAppView(next: "usage" | "map") {
    if (target.kind === "interface") select({ ...ALL, interface: target.name === calendarSource ? undefined : target.name });
    setNavigation(undefined);
    setView(next);
  }

  function changeGrouping(next: Grouping) {
    setGrouping(next);
    localStorage.setItem(groupingKey, next);
    if (selection.kind === "interface" || selection.kind === "all") return;
    const application = selection.kind === "group" ? selection.application : selection;
    const row = destinationsFor(parentHistory?.destinations ?? [], selection)[0] ?? selection.endpoint;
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
        const retained = { ...step.target, path: path.slice(0, index + 1), endpoint: step.endpoint, interface: selection.interface };
        expose(retained);
        setTarget(retained);
        setSelectionAnnouncement(`Selected ${targetName(retained)}.`);
        return;
      }
    }
    const retained = { ...ALL, interface: selection.interface };
    expose(retained);
    select(retained);
  }

  function resetDetail() {
    setDetail(null);
    if (paused) setPaused({ parent, period: available });
  }

  function changeDetail(period: Period, reference: Period, attach = true) {
    const follow = attach && reference.from === currentStart && period.to === reference.to;
    if (reference.from === parent.from && samePeriod(period, reference)) {
      resetDetail();
      return;
    }
    setDetail({ period, follow, parentFrom: reference.from });
    if (paused) setPaused({ parent: calendarFrame(calendar.scale, reference.from).parent, period });
  }

  function changeGraphZoom(period: Period, frame: Period) {
    changeDetail(period, { ...navigatorParent, to: followsNow && !paused ? frame.to : navigatorParent.to });
  }

  function chooseCalendar(scale: CalendarScale, time?: number) {
    const current = calendarStart(scale, clock());
    const from = time === undefined ? current : calendarStart(scale, time);
    if (from < 0 || (from === parent.from && scale === calendar.scale)) return;
    const selection = { scale, anchor: from >= current ? null : from };
    try {
      localStorage.setItem(calendarKey, JSON.stringify(selection));
    } catch {
      setWindowError("Could not save the calendar period.");
      return;
    }
    setCalendar(selection);
    setDetail(null);
    setPaused(undefined);
  }

  function chooseColumn(column: Period) {
    const period = { from: column.from, to: Math.min(column.to, available.to) };
    if (period.from >= period.to) return;
    if (detail && samePeriod(visibleDetail, period)) resetDetail();
    else changeDetail(period, available, false);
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
  const currentTotals = selection.kind === "interface" || (selection.kind === "all" && !showUsage && !showMap)
    ? history?.interfaceTotals ?? { received: null, sent: null }
    : sumBytes(selectedDestinations);

  return (
    <>
      <a className="skip-link" href="#traffic">Skip to Traffic</a>
      <div className="workspace">
        <AppTree destinations={parentHistory?.destinations ?? []} applications={parentHistory?.applications ?? {}}
          networkSource={calendarSource} networkLabel={parentHistory?.sourceLabel} interfaces={parentHistory?.interfaces ?? []} interfaceTotals={parentHistory?.parentInterfaces ?? {}}
          selection={selection} grouping={grouping} expanded={expanded} onSelect={select}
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
              <button type="button" className="icon-button grouping-trigger" ref={groupingTrigger}
                popoverTarget="connection-grouping" aria-haspopup="dialog" aria-label={`Group by: ${groupings[grouping]}`}
                title="Group by">
                <Icon name="grouping" />
              </button>
              <div className="grouping-popover" id="connection-grouping" popover="auto"
                role="dialog" aria-labelledby="grouping-title"
                onBeforeToggle={(event) => {
                  const anchor = groupingTrigger.current?.getBoundingClientRect();
                  if (event.newState !== "open" || !anchor) return;
                  event.currentTarget.style.setProperty("--grouping-top", `${anchor.bottom + 4}px`);
                  event.currentTarget.style.setProperty("--grouping-right", `${window.innerWidth - anchor.right}px`);
                }}>
                <h2 id="grouping-title">Group by</h2>
                {(Object.keys(groupings) as Grouping[]).map((option) => (
                  <button key={option} type="button" data-grouping={option} aria-pressed={option === grouping}
                    popoverTarget="connection-grouping" popoverTargetAction="hide"
                    onClick={() => { changeGrouping(option); groupingTrigger.current?.focus(); }}>
                    {groupings[option]}
                  </button>
                ))}
              </div>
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
            <footer className="source-footer" aria-label={calendarSource ?? "Recorded applications"}>
              <p className="muted adapter-usage-label">Adapter usage</p>
              <CalendarUsage scale={calendar.scale} now={now} columns={columns}
                data={parentHistory?.calendar} detail={detail ? visibleDetail : null} onDetail={chooseColumn} />
              <RangeControls scale={calendar.scale} parent={parent} current={currentStart}
                onChoose={chooseCalendar} onReturn={() => chooseCalendar(calendar.scale)} />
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
              <button type="button" aria-pressed={showUsage}
                onClick={() => openAppView("usage")} title="Observed applications on selected interfaces">App Usage</button>
              <button type="button" aria-pressed={showMap}
                onClick={() => openAppView("map")}>Map</button>
            </div>
            <div className="window-drag" data-tauri-drag-region />
          </div>

          {networkStatus?.error && <p className="recording-error" role="alert">{networkStatus.error}</p>}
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
                {!showUsage && <div className="chart-mode chart-style" role="group" aria-label="Chart style">
                  <button type="button" aria-label="Area" title="Area"
                    aria-pressed={chartMode === "area"} onClick={() => setChartMode("area")}>
                    <Icon name="area-chart" />
                  </button>
                  <button type="button" aria-label="Stacked Bar" title="Stacked Bar"
                    aria-pressed={chartMode === "stacked"} onClick={() => setChartMode("stacked")}>
                    <Icon name="stacked-chart" />
                  </button>
                </div>}
              </div>
              <p className="chart-context">
                <strong translate="no" title={targetName(selection)}>{targetName(selection)}</strong>
                {calendarSource && selection.kind !== "interface" && <span>Selected interfaces</span>}
                {graphPeriod && <span title={periodLabel(graphPeriod)}>{periodLabel(graphPeriod)}</span>}
              </p>
              <RecordingControls />
            </header>
            {error && history && (
              <p className="refresh-message" role="status">Showing the last loaded traffic. Traffic will retry automatically.</p>
            )}
            {showUsage && graphPeriod && (!error || history) ? (
              <AppUsageChart period={graphPeriod} seconds={history?.bucketSeconds ?? 0}
                series={history?.appUsage ?? []} catalog={history} selection={selection}
                colors={usageColors.current} live={followsNow} pending={!history}
                playback={playback} onZoom={changeGraphZoom} />
            ) : pending && !history ? (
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
                playback={playback} onZoom={changeGraphZoom} mode={chartMode}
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
            <RangeNavigator key={calendar.scale} parent={navigatorParent} detail={visibleDetail}
              overview={navigatorParent.from === parent.from ? parentHistory : undefined} onChange={changeDetail} onReset={resetDetail} />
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
document.addEventListener("contextmenu", (event) => event.preventDefault(), { capture: true });
// WebKit can move focus into a pointer-opened popover without updating :focus-visible.
document.addEventListener("keydown", (event) => {
  if (event.key === "Tab") document.documentElement.dataset.input = "keyboard";
}, { capture: true });
document.addEventListener("pointerdown", () => {
  document.documentElement.dataset.input = "pointer";
}, { capture: true });
window.addEventListener("storage", syncAppearance);
const view = new URLSearchParams(window.location.search).get("window");
createRoot(document.getElementById("root")!).render(
  view === "settings" ? <Settings /> : <App />,
);
