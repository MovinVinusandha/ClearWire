import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Icon } from "./AppTree";
import { axisTime, dateTime, directions, type Bucket, type Period } from "./history";
import { samePeriod } from "./calendar";
import { shiftRange, type RangePart } from "./timeRange";

type Props = {
  parent: Period; detail: Period; overview?: { period: Period | null; bucketSeconds: number; buckets: Bucket[] };
  onChange: (period: Period, parent: Period) => void; onReset: () => void;
};

type Drag = { part: RangePart; parent: Period; selection: Period; x: number; width: number };

const day = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", month: "short", day: "numeric" });

function RangeTime({ value, showDate }: { value: number; showDate: boolean }) {
  return <time dateTime={new Date(value * 1000).toISOString()} title={`${dateTime(value)} UTC`}>
    {showDate && <span>{day.format(value * 1000)}</span>}
    <span>{axisTime(value, 0)}</span>
  </time>;
}

export function RangeNavigator({ parent, detail, overview, onChange, onReset }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<{ parent: Period; selection: Period }>();
  const visibleParent = draft?.parent ?? parent;
  const selection = draft?.selection ?? detail;
  const duration = visibleParent.to - visibleParent.from;
  const ratio = (value: number) => (value - visibleParent.from) / duration;
  const full = samePeriod(selection, visibleParent);
  const { buckets = [], bucketSeconds = 1, period: overviewPeriod } = overview ?? {};
  const peak = Math.max(1, ...buckets.map((bucket) => Number(bucket.sent ?? 0) + Number(bucket.received ?? 0)));

  function start(event: PointerEvent<HTMLElement>, part: RangePart) {
    if (event.button !== 0 || drag.current || !track.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { part, parent, selection: detail, x: event.clientX,
      width: track.current.getBoundingClientRect().width };
    setDraft({ parent, selection: detail });
  }

  function position(event: PointerEvent<HTMLElement>, active: Drag) {
    const duration = active.parent.to - active.parent.from;
    return shiftRange(active.parent, active.selection, active.part,
      Math.round((event.clientX - active.x) * duration / active.width));
  }

  function cancel() {
    drag.current = null;
    setDraft(undefined);
  }

  return (
    <section className="range-navigator" aria-label="Detail time range" data-from={visibleParent.from} data-to={visibleParent.to}>
      <div className="navigator-track" ref={track} style={{
        "--range-start": `${100 * ratio(selection.from)}%`, "--range-end": `${100 * ratio(selection.to)}%`,
      } as CSSProperties}
        onPointerMove={(event) => {
          const active = drag.current;
          if (active) setDraft({ parent: active.parent, selection: position(event, active) });
        }}
        onPointerUp={(event) => {
          const active = drag.current;
          if (!active || event.button !== 0) return;
          const final = position(event, active);
          cancel();
          if (!samePeriod(final, active.selection)) onChange(final, active.parent);
        }}
        onPointerCancel={cancel} onLostPointerCapture={cancel}>
        <div className="navigator-overview" aria-hidden="true">
          {buckets.map((bucket) => {
            const to = Math.min(visibleParent.to, overviewPeriod?.to ?? visibleParent.to,
              bucket.from + bucketSeconds);
            if (to <= bucket.from || bucket.from < visibleParent.from) return null;
            return <span className="navigator-bucket" key={bucket.from}
              style={{ left: `${100 * ratio(bucket.from)}%`, width: `${100 * (to - bucket.from) / duration}%` }}>
              {directions.map((key) => bucket[key] !== null && <i className={key} key={key}
                style={{ height: `${100 * Number(bucket[key]) / peak}%` }} />)}
            </span>;
          })}
        </div>
        <div className="navigator-band" onPointerDown={(event) => start(event, "band")} />
        {(["start", "end"] as const).map((part) => {
          const value = part === "start" ? selection.from : selection.to;
          const min = part === "start" ? visibleParent.from : selection.from + 1;
          const max = part === "start" ? selection.to - 1 : visibleParent.to;
          return <div key={part} role="slider" className={`navigator-handle ${part}`} tabIndex={0}
            aria-label={part === "start" ? "Detail start" : "Detail end"} aria-valuemin={min} aria-valuemax={max}
            aria-valuenow={value} aria-valuetext={`${dateTime(value)} UTC`} title={`${dateTime(value)} UTC`}
            onPointerDown={(event) => start(event, part)}
            onKeyDown={(event) => {
              const step = event.shiftKey ? Math.max(1, Math.round(duration / 100)) : 1;
              const delta = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -step
                : event.key === "ArrowRight" || event.key === "ArrowUp" ? step
                : event.key === "Home" ? min - value : event.key === "End" ? max - value : null;
              if (delta === null || drag.current) return;
              event.preventDefault();
              document.documentElement.dataset.input = "keyboard";
              const next = shiftRange(parent, detail, part, delta);
              if (!samePeriod(next, detail)) onChange(next, parent);
            }} />;
        })}
      </div>
      <div className="navigator-labels">
        <RangeTime value={selection.from} showDate={duration >= 86400} />
        <button type="button" className="navigator-reset" aria-label="Reset to full period" title="Reset to full period"
          aria-disabled={full} onClick={() => { if (!full) onReset(); }}><Icon name="reset" /><span>Reset</span></button>
        <RangeTime value={selection.to} showDate={duration >= 86400} />
      </div>
    </section>
  );
}
