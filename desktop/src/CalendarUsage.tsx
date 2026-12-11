import { useState, type CSSProperties } from "react";
import { Icon } from "./AppTree";
import { columnLabel, localIntervalText, samePeriod, type CalendarScale } from "./calendar";
import { directions, directionLabel, exactBytes, sumBytes, usageBytes, type Bucket, type Period } from "./history";

function inspection(bucket: Bucket | undefined, future: boolean, loaded: boolean) {
  if (future) return "Future interval";
  if (!loaded) return "Usage data unavailable";
  if (!bucket) return "No recorded data";
  return null;
}

type Props = {
  scale: CalendarScale; now: number;
  columns: Period[]; data?: Bucket[]; detail: Period | null;
  onDetail: (period: Period) => void;
};

export function CalendarTotals({ data, inspectable }: { data?: Bucket[]; inspectable?: boolean }) {
  const totals = sumBytes(data ?? []);
  return (
    <dl className="source-totals" aria-label="Recorded usage for the calendar period">
      {directions.map((key) => (
        <div className={key} key={key}>
          <dt className="series"><Icon name={key} />{directionLabel[key]}</dt>
          <dd title={totals[key] !== null ? exactBytes(totals[key]) : data?.length ? "Unavailable" : undefined}
            tabIndex={inspectable ? 0 : undefined}
            aria-label={inspectable ? exactBytes(totals[key]) : undefined}>
            {totals[key] === null ? "—" : usageBytes(totals[key])}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function CalendarUsage({ scale, now, columns, data, detail, onDetail }: Props) {
  const [roving, setRoving] = useState<number>();
  const [hovered, setHovered] = useState<number>();
  const [focused, setFocused] = useState<number>();
  const selected = columns.find((column) => samePeriod(detail, { from: column.from, to: Math.min(column.to, Math.max(now, columns[0].from + 1)) }));
  const focusStop = columns.some((column) => column.from === roving) ? roving
    : selected?.from ?? columns.find((column) => column.from <= now && now < column.to)?.from ?? columns[0].from;
  const inspected = columns.find((column) => column.from === (hovered ?? focused));
  const inspectedAnchor = inspected ? (columns.indexOf(inspected) + .5) / columns.length : undefined;
  const byStart = new Map(data?.map((bucket) => [bucket.from, bucket]));
  const peak = Math.max(1, ...(data ?? []).flatMap((row) => directions.map((direction) => Number(row[direction] ?? 0))));
  const inspectedBucket = inspected && byStart.get(inspected.from);
  const inspectedTime = inspected && localIntervalText(inspected);

  return (
    <div className="calendar-usage"
      onKeyDown={(event) => {
        if (event.key === "Escape" && inspected) {
          setHovered(undefined);
          setFocused(undefined);
        }
      }}>
      <CalendarTotals data={data} />
      <div className="calendar-columns" data-scale={scale} role="group"
        onPointerLeave={() => setHovered(undefined)}
        aria-label="Usage intervals. Use arrow keys to inspect and Enter to select."
        style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))`,
          "--column-ratio": inspectedAnchor } as CSSProperties}>
        {columns.map((column, index) => {
          const bucket = byStart.get(column.from);
          const future = column.from > now;
          const status = inspection(bucket, future, data !== undefined);
          const time = localIntervalText(column);
          const interval = [time.date, `${time.from} to ${time.to}`].filter(Boolean).join(", ");
          const bytes = directions.map((key) => `${directionLabel[key]} ${exactBytes(bucket?.[key] ?? null)}`);
          return (
            <button type="button" className="calendar-column" key={column.from}
              aria-label={`${interval}. ${status ?? bytes.join(". ")}`}
              aria-pressed={selected === column} aria-disabled={future}
              data-current={column.from <= now && now < column.to || undefined}
              tabIndex={column.from === focusStop ? 0 : -1}
              onPointerEnter={() => setHovered(column.from)}
              onFocus={(event) => {
                setRoving(column.from);
                if (event.currentTarget.matches(":focus-visible") || document.documentElement.dataset.input === "keyboard") {
                  setFocused(column.from);
                }
              }}
              onBlur={() => setFocused(undefined)}
              onClick={() => { if (!future) onDetail(column); }}
              onKeyDown={(event) => {
                const next = event.key === "Home" ? 0 : event.key === "End" ? columns.length - 1
                  : event.key === "ArrowLeft" ? Math.max(0, index - 1)
                  : event.key === "ArrowRight" ? Math.min(columns.length - 1, index + 1) : null;
                if (next === null) return;
                event.preventDefault();
                document.documentElement.dataset.input = "keyboard";
                setHovered(undefined);
                setFocused(columns[next].from);
                event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
              }}>
              <span className="calendar-track" aria-hidden="true">
                {bucket && directions.map((key) => (
                  <span key={key} className={key} style={{ height: `${50 * Number(bucket[key] ?? 0) / peak}%` }} />
                ))}
              </span>
              <span className="calendar-label" aria-hidden="true">
                {columnLabel(scale, column.from, index, columns.length)}
              </span>
            </button>
          );
        })}
        {inspected && inspectedTime && (
          <div className="calendar-inspection" aria-hidden="true">
            <div>
              <p className="calendar-interval">
                {inspectedTime.date && <span>{inspectedTime.date}</span>}
                {inspectedTime.from} → {inspectedTime.to}
              </p>
              {inspectedBucket ? directions.map((key) => (
                <p className={`calendar-inspected-count ${key}`} key={key}>
                  <span className="series"><Icon name={key} />{directionLabel[key]}</span>
                  <strong>{exactBytes(inspectedBucket[key])}</strong>
                </p>
              )) : <>
                <p>{inspection(undefined, inspected.from > now, data !== undefined)}</p>
                {data !== undefined && inspected.from <= now && <p className="muted">Idle time or a gap in recording.</p>}
              </>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
