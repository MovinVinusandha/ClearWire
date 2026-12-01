import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { AppTree, Icon } from "./AppTree";
import { Chart, Overview, type ChartMode } from "./Chart";
import {
  ALL, byApplication, decimal, dateInput, dateTime, destinationsFor, directionLabel, directions, exactBytes,
  parseDateInput, periodLabel, readError, readableBytes, readHistory, sumBytes, targetKey, targetName, volume,
  type ByteCounts, type Destination, type History, type HistoryRequest, type Period, type ReadError, type Target,
} from "./history";
import "./style.css";

type Result = { request: HistoryRequest; refresh: number; data: History } |
  { request: HistoryRequest; refresh: number; error: ReadError };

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

function RangeControls({ period, bounds, isAllHistory, onChange, pending }: {
  period: Period; bounds: Period | null; isAllHistory: boolean;
  onChange: (period: Period | null) => void; pending: boolean;
}) {
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState("");
  const fromInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  function resetFields() {
    if (fromInput.current) fromInput.current.value = dateInput(period.from);
    if (toInput.current) toInput.current.value = dateInput(period.to);
    setError("");
    setInvalidField("");
  }

  function choose(next: Period | null) {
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
      choose({ from, to });
    }
  }

  const extent = historyExtent(period, bounds);
  const duration = period.to - period.from;
  const fullDuration = extent.to - extent.from;

  return (
    <div className="range-controls">
      <button type="button" className="icon-button" title="Previous Time Window" aria-label="Previous Time Window"
        disabled={period.from <= extent.from} onClick={() => onChange(fitPeriod(extent, duration, period.from - duration))}>
        <Icon name="left" />
      </button>
      <button type="button" className="icon-button" title="Zoom Out" aria-label="Zoom Out"
        disabled={duration >= fullDuration} onClick={() => onChange(zoomPeriod(period, extent, Math.min(fullDuration, duration * 2)))}>
        <Icon name="minus" />
      </button>
      <button type="button" className="range-trigger" ref={trigger}
        popoverTarget="time-range" aria-haspopup="dialog" title="Set Time Range">
        <Icon name="calendar" />
        <span>{isAllHistory ? "All History" : "Selected Range"}</span>
        <Icon name="down" />
      </button>
      <button type="button" className="icon-button" title="Zoom In" aria-label="Zoom In"
        disabled={duration <= 1} onClick={() => onChange(zoomPeriod(period, extent, Math.floor(duration / 2)))}>
        <Icon name="plus" />
      </button>
      <button type="button" className="icon-button" title="Next Time Window" aria-label="Next Time Window"
        disabled={period.to >= extent.to} onClick={() => onChange(fitPeriod(extent, duration, period.from + duration))}>
        <Icon name="right" />
      </button>
      <button type="button" className="icon-button" title="Reset to All History"
        aria-label="Reset to All History" disabled={!bounds || isAllHistory} onClick={() => onChange(null)}>
        <Icon name="reset" />
      </button>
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
          <button type="button" disabled={!bounds} onClick={() => choose(null)}>All History</button>
          <button type="button" disabled={!bounds} onClick={() => {
            if (bounds) choose({ from: Math.max(0, bounds.to - 3600), to: bounds.to });
          }}>Last Hour</button>
          <button type="button" disabled={!bounds} onClick={() => {
            if (bounds) choose({ from: Math.max(0, bounds.to - 86400), to: bounds.to });
          }}>Last Day</button>
        </div>
        <form className="range-form" onSubmit={apply} noValidate>
          <fieldset className="range-fields">
            <legend>Custom Range (UTC)</legend>
            <label data-invalid={invalidField === "from" || undefined}>
              Start
              <input ref={fromInput} id="period-from" name="from" type="text" autoComplete="off" spellCheck={false}
                aria-invalid={invalidField === "from"} aria-describedby="range-help range-message"
                defaultValue={dateInput(period.from)} />
            </label>
            <label data-invalid={invalidField === "to" || undefined}>
              End (Exclusive)
              <input ref={toInput} id="period-to" name="to" type="text" autoComplete="off" spellCheck={false}
                aria-invalid={invalidField === "to"} aria-describedby="range-help range-message"
                defaultValue={dateInput(period.to)} />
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
    <section className="ranking" aria-label={title}>
      <h3>{title}</h3>
      {ranking.length ? (
        <ol>
          {ranking.slice(0, 5).map(({ target, bytes }) => (
            <li key={targetKey(target)}>
              <button type="button" aria-pressed={targetKey(target) === selected} onClick={() => onSelect(target)}>
                <Icon name={target.kind === "app" ? "app" : "endpoint"} />
                <span className="rank-name" translate="no" title={targetName(target)}>{targetName(target)}</span>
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
    </section>
  );
}

function Summary({ catalog, period, totals, selection, onSelect }: {
  catalog?: Destination[]; period?: Period | null; totals?: ByteCounts;
  selection: Target; onSelect: (target: Target) => void;
}) {
  const applications = [...byApplication(catalog ?? [])].map(([app, rows]) => ({
    target: { kind: "app", app } as Target, bytes: sumBytes(rows),
  }));
  const destinations = destinationsFor(catalog ?? [], selection).map((row) => ({
    target: { kind: "endpoint", app: row.app, remote: row.remote } as Target, bytes: row,
  }));
  const currentApp = selection.kind === "endpoint" ? targetKey({ kind: "app", app: selection.app }) : targetKey(selection);
  const context = selection.kind === "endpoint"
    ? `${targetName({ kind: "app", app: selection.app })} / ${selection.remote}`
    : targetName(selection);

  return (
    <aside className="summary-panel" aria-labelledby="summary-title">
      <header className="summary-heading">
        <h2 id="summary-title">Summary</h2>
        <p className="summary-name" translate="no" title={context}>{context}</p>
      </header>
      <div className="summary-content">
        <section className="bandwidth-summary" aria-labelledby="bandwidth-total-title">
          <h3 id="bandwidth-total-title">Bandwidth Total</h3>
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
        <section className="active-period" aria-labelledby="active-period-title">
          <h3 id="active-period-title"><Icon name="calendar" />Active Period <span className="muted">UTC</span></h3>
          {period ? (
            <dl title={`[${period.from}, ${period.to})`}>
              <div><dt>Start</dt><dd>{dateTime(period.from)}</dd></div>
              <div><dt>End (Exclusive)</dt><dd>{dateTime(period.to)}</dd></div>
            </dl>
          ) : <p className="muted">No interval loaded.</p>}
        </section>
        {catalog && (
          <RankedTraffic title="Top Applications" rows={applications} selected={currentApp}
            onSelect={onSelect} />
        )}
        {catalog && selection.kind === "app" && (
          <RankedTraffic title="Busiest Destinations" rows={destinations} selected={targetKey(selection)}
            onSelect={onSelect} />
        )}
      </div>
    </aside>
  );
}

function App() {
  const [request, setRequest] = useState<HistoryRequest>({ path: null, period: null, target: ALL });
  const [expanded, setExpanded] = useState(() => new Set(["all"]));
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<Result>();
  const [lastData, setLastData] = useState<History>();
  const [chartMode, setChartMode] = useState<ChartMode>("area");
  const [search, setSearch] = useState("");
  const [revealTarget, setRevealTarget] = useState<{ key: string }>();
  const [selectionAnnouncement, setSelectionAnnouncement] = useState("");
  const selection = request.target;
  const current = result?.request === request && result.refresh === refresh ? result : undefined;
  const history = current && "data" in current ? current.data : undefined;
  const error = current && "error" in current ? current.error : undefined;
  const pending = current === undefined;
  const shown = history ?? (pending ? lastData : undefined);
  const rangePeriod = request.period ?? shown?.period;
  const rangeBounds = shown?.bounds ?? null;
  const catalog = shown?.period?.from === rangePeriod?.from && shown?.period?.to === rangePeriod?.to
    ? shown?.destinations : undefined;

  useEffect(() => {
    let active = true;
    readHistory(request).then(
      (data) => {
        if (!active) return;
        setResult({ request, refresh, data });
        setLastData(data);
      },
      (reason: unknown) => {
        if (active) setResult({ request, refresh, error: readError(reason) });
      },
    );
    return () => { active = false; };
  }, [request, refresh]);

  function select(target: Target, reveal = false) {
    if (reveal) {
      setSearch("");
      setRevealTarget({ key: targetKey(target) });
      setExpanded((previous) => {
        const next = new Set(previous).add("all");
        if (target.kind !== "all") next.add(targetKey({ kind: "app", app: target.app }));
        return next;
      });
    }
    if (targetKey(selection) !== targetKey(target)) {
      const name = targetName(target);
      const context = target.kind === "endpoint" ? ` for ${targetName({ kind: "app", app: target.app })}` : "";
      setSelectionAnnouncement(`Selected ${name}${context}.`);
      setRequest({ ...request, target });
    }
  }

  function changePeriod(period: Period | null) {
    setRequest((previous) => ({ ...previous, period }));
  }

  const selectedRows = destinationsFor(history?.destinations ?? [], selection);
  const currentTotals = sumBytes(selectedRows);
  const chart = history?.period && history.buckets.length > 0;
  const rangeKey = rangePeriod ? `${rangePeriod.from}:${rangePeriod.to}` : "";
  let emptyTitle = "No Traffic in This Interval";
  let emptyMessage = "Choose another time range or reset to All History.";
  if (!history?.bounds) {
    emptyTitle = "No Recorded TCP Traffic";
    emptyMessage = "Record some TCP traffic and refresh.";
  } else if (history.destinations.length > 0 && selectedRows.length === 0) {
    emptyTitle = "No Traffic for This Selection";
    emptyMessage = "Select another application or endpoint, or choose a different time range.";
  }

  return (
    <>
      <a className="skip-link" href="#bandwidth">Skip to Bandwidth</a>
      <div className="workspace">
        <AppTree destinations={shown?.destinations ?? []}
          selection={selection} expanded={expanded} onSelect={select}
          search={search} onSearch={setSearch} reveal={revealTarget}
          toolbar={
            <button type="button" className="icon-button refresh-history" title="Refresh History"
              aria-label="Refresh History" onClick={() => setRefresh((value) => value + 1)}><Icon name="refresh" /></button>
          }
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
              {chart && history.period && (
                <Overview period={history.period} seconds={history.bucketSeconds} buckets={history.buckets}
                  onZoom={changePeriod} />
              )}
              {rangePeriod ? (
                <RangeControls period={rangePeriod} bounds={rangeBounds} isAllHistory={request.period === null}
                  pending={pending} onChange={changePeriod} />
              ) : <span className="no-range muted">No time range</span>}
            </footer>
          )}
          onToggle={(key) => setExpanded((previous) => {
            const next = new Set(previous);
            if (!next.delete(key)) next.add(key);
            return next;
          })} />
        <main className="center-panel" id="bandwidth" tabIndex={-1}>
          <header className="chart-heading">
            <div className="chart-heading-row">
              <h1 id="chart-title">Bandwidth</h1>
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
          </header>
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {selectionAnnouncement}
          </div>
          {pending ? (
            <div className="center-state"><span className="state-mark"><Icon name="pulse" /></span><h2>Loading History…</h2></div>
          ) : error ? (
            <div className="center-state" role="alert">
              <span className="state-mark"><Icon name="database" /></span>
              {error.kind === "missing" ? (
                <>
                  <h2>History Database Missing</h2>
                  <p>Start the recorder to create the default database, then refresh.</p>
                  <code translate="no">cargo run --locked -- record</code>
                </>
              ) : (
                <>
                  <h2>Could Not Read History</h2>
                  <p>Check the recorder and file permissions, then refresh.</p>
                  <p className="path-detail">{error.message}</p>
                </>
              )}
            </div>
          ) : chart && history.period ? (
            <Chart key={`${rangeKey}:${targetKey(selection)}:${history.bucketSeconds}`}
              period={history.period} seconds={history.bucketSeconds} buckets={history.buckets} onZoom={changePeriod} mode={chartMode} />
          ) : (
            <div className="center-state">
              <span className="state-mark"><Icon name="pulse" /></span>
              <h2>{emptyTitle}</h2><p>{emptyMessage}</p>
            </div>
          )}
          {rangePeriod && <TimeZoom period={rangePeriod} bounds={rangeBounds} onChange={changePeriod} />}
        </main>
        <Summary catalog={catalog} period={history?.period} totals={history ? currentTotals : undefined} selection={selection} onSelect={(target) => select(target, true)} />
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
