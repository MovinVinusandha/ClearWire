import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { open } from "@tauri-apps/plugin-dialog";
import { AppTree, Icon } from "./AppTree";
import { Chart, Overview } from "./Chart";
import {
  ALL, byApplication, dateInput, dateTime, destinationsFor, directionLabel, directions, exactBytes,
  parseDateInput, periodLabel, readError, readableBytes, readHistory, sumBytes, targetKey, targetName, volume,
  type History, type HistoryRequest, type Period, type ReadError, type Target,
} from "./history";
import "./style.css";

type Result = { request: HistoryRequest; refresh: number; data: History } |
  { request: HistoryRequest; refresh: number; error: ReadError };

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

  return (
    <div className="range-controls">
      <button type="button" className="range-trigger" ref={trigger}
        popoverTarget="time-range" aria-haspopup="dialog" title="Set Time Range">
        <Icon name="calendar" />
        <span>{isAllHistory ? "All History" : "Selected Range"}</span>
        <Icon name="down" />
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

function Summary({ history, selection, onSelect }: {
  history?: History; selection: Target; onSelect: (target: Target) => void;
}) {
  const rows = destinationsFor(history?.destinations ?? [], selection);
  const totals = sumBytes(rows);
  const period = history?.period;
  const ranking = selection.kind === "all"
    ? [...byApplication(rows)].map(([app, group]) => ({
        target: { kind: "app", app } as Target, bytes: sumBytes(group),
      }))
    : rows.map((row) => ({
        target: { kind: "endpoint", app: row.app, remote: row.remote } as Target, bytes: row,
      }));
  ranking.sort((first, second) => {
    const order = volume(second.bytes) - volume(first.bytes);
    return order > 0 ? 1 : order < 0 ? -1 : 0;
  });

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
        <dl className="totals">
          {directions.map((key) => (
            <div className={`total-card ${key}`} key={key}>
              <dt className="series"><Icon name={key} />{directionLabel[key]}</dt>
              <dd className="total-amount">{history ? readableBytes(totals[key]) : "—"}</dd>
              {history && totals[key] !== null && readableBytes(totals[key]) !== exactBytes(totals[key]) && (
                <dd className="total-exact">{exactBytes(totals[key])}</dd>
              )}
            </div>
          ))}
        </dl>
        <section className="active-period" aria-labelledby="active-period-title">
          <h3 id="active-period-title"><Icon name="calendar" />Active Period <span className="muted">UTC</span></h3>
          {period ? (
            <dl title={`[${period.from}, ${period.to})`}>
              <div><dt>Start</dt><dd>{dateTime(period.from)}</dd></div>
              <div><dt>End (Exclusive)</dt><dd>{dateTime(period.to)}</dd></div>
            </dl>
          ) : <p className="muted">No interval loaded.</p>}
        </section>
        {selection.kind !== "endpoint" && history && (
          <section className="ranking" aria-labelledby="ranking-title">
            <h3 id="ranking-title">{selection.kind === "all" ? "Top Applications" : "Busiest Destinations"}</h3>
            {ranking.length ? (
              <ol>
                {ranking.slice(0, 5).map(({ target, bytes }) => (
                  <li key={targetKey(target)}>
                    <button type="button" onClick={() => onSelect(target)}>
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
  const [lastData, setLastData] = useState<{ path: string | null; data: History }>();
  const [pickerError, setPickerError] = useState("");
  const [picking, setPicking] = useState(false);
  const selection = request.target;
  const current = result?.request === request && result.refresh === refresh ? result : undefined;
  const history = current && "data" in current ? current.data : undefined;
  const error = current && "error" in current ? current.error : undefined;
  const prior = lastData?.path === request.path ? lastData.data : undefined;
  const pending = current === undefined;
  const shown = history ?? (pending ? prior : undefined);
  const rangePeriod = request.period ?? shown?.period;
  const rangeBounds = shown?.bounds ?? null;
  const databasePath = shown?.path ?? (error?.kind === "missing" ? error.path : request.path);

  useEffect(() => {
    let active = true;
    readHistory(request).then(
      (data) => {
        if (!active) return;
        setResult({ request, refresh, data });
        setLastData({ path: request.path, data });
      },
      (reason: unknown) => {
        if (active) setResult({ request, refresh, error: readError(reason) });
      },
    );
    return () => { active = false; };
  }, [request, refresh]);

  function select(target: Target, reveal = false) {
    if (reveal) {
      setExpanded((previous) => {
        const next = new Set(previous).add("all");
        if (target.kind === "endpoint") next.add(targetKey({ kind: "app", app: target.app }));
        return next;
      });
    }
    if (targetKey(selection) !== targetKey(target)) setRequest({ ...request, target });
  }

  function changePeriod(period: Period | null) {
    setRequest((previous) => ({ ...previous, period }));
  }

  async function pickDatabase() {
    if (picking) return;
    setPickerError("");
    setPicking(true);
    try {
      const path = await open({ title: "Open Traffic History", multiple: false, directory: false });
      if (path !== null) {
        if (path === databasePath) setRefresh((value) => value + 1);
        else {
          setLastData(undefined);
          setRequest({ path, period: null, target: ALL });
          setExpanded(new Set(["all"]));
        }
      }
    } catch (reason) {
      setPickerError(`Could not open the database picker. Try again. ${String(reason)}`);
    } finally {
      setPicking(false);
    }
  }

  const selectedRows = destinationsFor(history?.destinations ?? [], selection);
  const currentTotals = sumBytes(selectedRows);
  const chart = history?.period && history.buckets.length > 0;
  const rangeKey = rangePeriod ? `${rangePeriod.from}:${rangePeriod.to}` : "";
  let emptyTitle = "No Traffic in This Interval";
  let emptyMessage = "Choose another time range or reset to All History.";
  if (!history?.bounds) {
    emptyTitle = "No Recorded TCP Traffic";
    emptyMessage = "Record some TCP traffic and refresh, or open another history database.";
  } else if (history.destinations.length > 0 && selectedRows.length === 0) {
    emptyTitle = "No Traffic for This Selection";
    emptyMessage = "Select another application or endpoint, or choose a different time range.";
  }

  return (
    <>
      <a className="skip-link" href="#bandwidth">Skip to Bandwidth</a>
      <div className="workspace">
        <AppTree key={request.path ?? ""} destinations={shown?.destinations ?? []}
          selection={selection} expanded={expanded} onSelect={select}
          toolbar={(
            <div className="source-toolbar">
              <div className="source-actions">
                <button type="button" title="Open Database" aria-label="Open Database"
                  aria-disabled={picking} onClick={() => void pickDatabase()}>
                  <Icon name="folder" />{picking ? "Opening…" : "Open Database"}
                </button>
                <button type="button" className="icon-button" title="Refresh History" aria-label="Refresh History"
                  onClick={() => setRefresh((value) => value + 1)}><Icon name="refresh" /></button>
              </div>
              <div className="db-info" title={databasePath ?? undefined}>
                <span className="file-name" translate="no"><Icon name="database" />{databasePath?.split("/").at(-1) || "Default History"}</span>
                <span className="read-only"><Icon name="lock" />Read-only</span>
              </div>
              {pickerError && <p className="picker-error" role="alert">{pickerError}</p>}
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
            <h1 id="chart-title">Bandwidth</h1>
            <p className="chart-context">
              <strong translate="no" title={targetName(selection)}>{targetName(selection)}</strong>
              {rangePeriod && <span title={periodLabel(rangePeriod)}>{periodLabel(rangePeriod)}</span>}
            </p>
          </header>
          <div className="sr-only" role="status">
            {pending ? "Loading history…" : history ? `History loaded for ${targetName(selection)}.` : ""}
          </div>
          {pending ? (
            <div className="center-state"><span className="state-mark"><Icon name="pulse" /></span><h2>Loading History…</h2></div>
          ) : error ? (
            <div className="center-state" role="alert">
              <span className="state-mark"><Icon name="database" /></span>
              {error.kind === "missing" ? (
                <>
                  <h2>History Database Missing</h2>
                  <p>{request.path === null ? "Start the recorder to create the default database, then refresh." : "The selected file is missing. Open another database or start the recorder for the default database."}</p>
                  <code translate="no">cargo run --locked -- record</code>
                  <p className="path-detail" translate="no">{error.path}</p>
                </>
              ) : (
                <>
                  <h2>Could Not Read History</h2>
                  <p>Check the file permissions and confirm it is a Traffic Monitor database. Then refresh or open another database.</p>
                  <p className="path-detail">{error.message}</p>
                </>
              )}
            </div>
          ) : chart && history.period ? (
            <Chart key={`${rangeKey}:${targetKey(selection)}:${history.bucketSeconds}`}
              period={history.period} seconds={history.bucketSeconds} buckets={history.buckets} onZoom={changePeriod} />
          ) : (
            <div className="center-state">
              <span className="state-mark"><Icon name="pulse" /></span>
              <h2>{emptyTitle}</h2><p>{emptyMessage}</p>
            </div>
          )}
        </main>
        <Summary history={history} selection={selection} onSelect={(target) => select(target, true)} />
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
