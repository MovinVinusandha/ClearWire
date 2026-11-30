import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { open } from "@tauri-apps/plugin-dialog";
import { AppTree, Icon } from "./AppTree";
import { Chart } from "./Chart";
import {
  ALL, byApplication, dateInput, dateTime, destinationsFor, directionLabel, directions, exactBytes,
  parseDateInput, readError, readHistory, sumBytes, targetKey, targetName, volume,
  type History, type HistoryRequest, type Period, type ReadError, type Target,
} from "./history";
import "./style.css";

type Result = { request: HistoryRequest; refresh: number; data: History } |
  { request: HistoryRequest; refresh: number; error: ReadError };

function RangeControls({ period, bounds, onChange, pending }: {
  period: Period; bounds: Period | null; onChange: (period: Period | null) => void; pending: boolean;
}) {
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState("");
  const fromInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const duration = period.to - period.from;
  const all = bounds?.from === period.from && bounds.to === period.to;

  useEffect(() => {
    if (fromInput.current) fromInput.current.value = dateInput(period.from);
    if (toInput.current) toInput.current.value = dateInput(period.to);
    setError("");
    setInvalidField("");
  }, [period.from, period.to]);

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
      setError("");
      setInvalidField("");
      onChange({ from, to });
    }
  }

  return (
    <section className="range-controls" aria-label="Time range">
      <div className="range-presets" aria-label="Time range presets" role="group">
        <button type="button" disabled={!bounds} aria-pressed={all} onClick={() => {
          setError("");
          setInvalidField("");
          onChange(null);
        }}>All History</button>
        {[{ seconds: 3600, label: "Last Hour" }, { seconds: 86400, label: "Last Day" }].map(
          ({ seconds, label }) => (
            <button type="button" key={seconds} disabled={!bounds}
              aria-pressed={Boolean(bounds && period.to === bounds.to && duration === seconds)}
              onClick={() => {
                if (bounds) onChange({ from: Math.max(0, bounds.to - seconds), to: bounds.to });
              }}>{label}</button>
          ),
        )}
      </div>
      <form className="range-form" onSubmit={apply} noValidate>
        <div className="range-fields">
          <label htmlFor="period-from">Start (UTC)</label>
          <label htmlFor="period-to">End (UTC, Exclusive)</label>
          <input ref={fromInput} id="period-from" name="from" type="text" autoComplete="off" spellCheck={false}
            aria-invalid={invalidField === "from"} aria-describedby="range-message"
            defaultValue={dateInput(period.from)} />
          <input ref={toInput} id="period-to" name="to" type="text" autoComplete="off" spellCheck={false}
            aria-invalid={invalidField === "to"} aria-describedby="range-message"
            defaultValue={dateInput(period.to)} />
        </div>
        <button type="submit" aria-disabled={pending} className="apply">Apply</button>
        <p className="range-message" id="range-message" aria-live="polite">
          {error || <span className="sr-only">Enter dates as YYYY-MM-DD HH:MM:SS in UTC.</span>}
        </p>
      </form>
    </section>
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

  return (
    <aside className="panel summary-panel" aria-labelledby="summary-title">
      <div className="pane-heading">
        <h2 id="summary-title">Selection</h2>
        <p className="summary-name" translate="no">{targetName(selection)}</p>
        {selection.kind === "endpoint" && (
          <p className="muted" translate="no">{targetName({ kind: "app", app: selection.app })}</p>
        )}
      </div>
      <div className="summary-content">
        <dl className="totals">
          {directions.map((key) => (
            <div className="total-card" key={key}>
              <dt className={`series ${key}`}><Icon name={key} />{directionLabel[key]}</dt>
              <dd>{history ? exactBytes(totals[key]) : "—"}</dd>
            </div>
          ))}
        </dl>
        <section className="active-period" aria-labelledby="active-period-title">
          <h3 id="active-period-title"><Icon name="calendar" />Active Period <span className="muted">UTC</span></h3>
          {period ? (
            <dl title={`[${period.from}, ${period.to})`}>
              <div><dt>Start</dt><dd>{dateTime(period.from)}</dd></div>
              <div><dt>End</dt><dd>{dateTime(period.to)}</dd></div>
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
                      <span className="rank-name" translate="no">{targetName(target)}</span>
                      <span className="rank-counts muted">
                        <span className="series received"><Icon name="received" /><span className="sr-only">Received </span>{exactBytes(bytes.received)}</span>
                        <span className="series sent"><Icon name="sent" /><span className="sr-only">Sent </span>{exactBytes(bytes.sent)}</span>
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
      <header className="app-bar">
        <div className="brand"><span className="brand-mark"><Icon name="pulse" /></span><h1>Traffic Monitor</h1></div>
        <div className="db-info" title={databasePath ?? undefined}>
          <Icon name="database" />
          <span translate="no">{databasePath?.split("/").at(-1) || "Default history"}</span>
          <span className="db-mode">Read-only</span>
        </div>
        <div className="app-actions">
          <button type="button" onClick={() => setRefresh((value) => value + 1)}><Icon name="refresh" />Refresh</button>
          <button className="primary" type="button" aria-disabled={picking} onClick={() => void pickDatabase()}>
            <Icon name="folder" />{picking ? "Opening…" : "Open Database"}
          </button>
        </div>
      </header>
      {pickerError && <p className="picker-error" role="alert">{pickerError}</p>}
      <div className="workspace">
        <AppTree key={request.path ?? ""} destinations={shown?.destinations ?? []}
          selection={selection} expanded={expanded} onSelect={select}
          onToggle={(key) => setExpanded((previous) => {
            const next = new Set(previous);
            if (!next.delete(key)) next.add(key);
            return next;
          })} />
        <main className="panel center-panel" id="bandwidth" tabIndex={-1}>
          <div className="pane-heading chart-heading">
            <div>
              <h2 id="chart-title">Bandwidth</h2>
              <p className="muted" translate="no">{targetName(selection)}</p>
            </div>
            <div className="legend" aria-label="Traffic directions">
              {directions.map((key) =>
                <span key={key} className={`series ${key}`}><Icon name={key} />{directionLabel[key]}</span>)}
            </div>
          </div>
          {rangePeriod && (
            <RangeControls period={rangePeriod} bounds={rangeBounds} pending={pending} onChange={changePeriod} />
          )}
          <div className="sr-only" role="status">
            {pending ? "Loading history…" : history ? `History loaded for ${targetName(selection)}.` : ""}
          </div>
          {pending ? (
            <div className="center-state"><span className="state-mark"><Icon name="pulse" /></span><h3>Loading History…</h3></div>
          ) : error ? (
            <div className="center-state" role="alert">
              <span className="state-mark"><Icon name="database" /></span>
              {error.kind === "missing" ? (
                <>
                  <h3>History Database Missing</h3>
                  <p>{request.path === null ? "Start the recorder to create the default database, then refresh." : "The selected file is missing. Open another database or start the recorder for the default database."}</p>
                  <code translate="no">cargo run --locked -- record</code>
                  <p className="path-detail" translate="no">{error.path}</p>
                </>
              ) : (
                <>
                  <h3>Could Not Read History</h3>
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
              <h3>{emptyTitle}</h3><p>{emptyMessage}</p>
            </div>
          )}
        </main>
        <Summary history={history} selection={selection} onSelect={(target) => select(target, true)} />
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
