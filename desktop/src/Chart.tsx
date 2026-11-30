import { useState, type CSSProperties, type PointerEvent } from "react";
import { Icon } from "./AppTree";
import { axisTime, dateTime, decimal, directionLabel, directions, exactBytes, formatRate, type Bucket, type Period } from "./history";

type Slot = { from: number; to: number; bucket?: Bucket };
type Props = { period: Period; seconds: number; buckets: Bucket[]; onZoom: (period: Period) => void };

function rate(bytes: string | null, duration: number) {
  return bytes === null ? null : Number(bytes) / duration / 1024;
}

function axisCeiling(peak: number) {
  if (peak === 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  return ([1, 2, 5, 10].find((step) => step * magnitude >= peak) ?? 10) * magnitude;
}

function percent(value: number) { return `${value * 100}%`; }

export function Chart({ period, seconds, buckets, onZoom }: Props) {
  const [inspected, setInspected] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null);
  const duration = period.to - period.from;
  const byStart = new Map(buckets.map((bucket) => [bucket.from, bucket]));
  const slots: Slot[] = Array.from({ length: Math.ceil(duration / seconds) }, (_, index) => {
    const from = period.from + index * seconds;
    return { from, to: Math.min(from + seconds, period.to), bucket: byStart.get(from) };
  });
  const slotPeak = (slot: Slot) => Math.max(...directions.map((key) =>
    rate(slot.bucket?.[key] ?? null, slot.to - slot.from) ?? 0));
  const peaks = slots.map(slotPeak);
  const peak = Math.max(...peaks);
  const ceiling = axisCeiling(peak);
  const peakIndex = slots.findIndex((slot, slotIndex) => slot.bucket && peaks[slotIndex] === peak);
  const index = hovered ?? inspected ?? Math.max(0, peakIndex);
  const current = slots[index];
  const bucket = current.bucket;
  const inspection = bucket
    ? directions.map((key) => `${directionLabel[key]} ${exactBytes(bucket[key])}`).join(", ")
    : "No recorded deltas";

  function pointerIndex(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const elapsed = (event.clientX - bounds.left) / bounds.width * duration;
    return Math.max(0, Math.min(slots.length - 1, Math.floor(elapsed / seconds)));
  }

  const dragStart = drag ? slots[Math.min(drag.start, drag.end)].from : 0;
  const dragEnd = drag ? slots[Math.max(drag.start, drag.end)].to : 0;
  const guideStyle = (from: number, to: number): CSSProperties => ({
    left: percent((from - period.from) / duration), width: percent((to - from) / duration),
  });

  return (
    <figure className="chart" aria-labelledby="chart-title" aria-describedby="chart-help">
      <div className="chart-scale">
        <span>KiB/s</span>
        <span>{decimal.format(seconds)}&nbsp;s per bucket</span>
      </div>
      <div className="chart-body">
        <div className="y-axis" aria-hidden="true">
          {[1, 0.75, 0.5, 0.25, 0].map((fraction) =>
            <span key={fraction}>{formatRate(ceiling * fraction)}</span>)}
        </div>
        <div className="plot" aria-hidden="true"
          onPointerLeave={() => setHovered(null)}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const point = pointerIndex(event);
            event.currentTarget.setPointerCapture(event.pointerId);
            setDrag({ start: point, end: point });
          }}
          onPointerMove={(event) => {
            const point = pointerIndex(event);
            setHovered(point);
            if (drag) setDrag({ start: drag.start, end: point });
          }}
          onPointerUp={(event) => {
            const end = pointerIndex(event);
            setInspected(end);
            setDrag(null);
            if (drag && drag.start !== end) {
              onZoom({
                from: slots[Math.min(drag.start, end)].from,
                to: slots[Math.max(drag.start, end)].to,
              });
            }
          }}
          onPointerCancel={() => { setDrag(null); setHovered(null); }}>
          <div className="chart-grid">
            {[0, 1, 2, 3, 4].map((line) => <span key={line} />)}
          </div>
          <div className="chart-bars">
            {slots.map(({ from, to, bucket }) => (
              <div key={from} className={`chart-slot${bucket ? "" : " gap"}`} style={guideStyle(from, to)}>
                {bucket && directions.map((key) => {
                  const value = rate(bucket[key], to - from);
                  return value === null ? <span key={key} /> :
                    <span key={key} className={`bar ${key}`} style={{ height: percent(value / ceiling) }} />;
                })}
              </div>
            ))}
          </div>
          <div className="chart-cursor" style={guideStyle(current.from, current.to)} />
          {drag && <div className="chart-brush" style={guideStyle(dragStart, dragEnd)} />}
        </div>
        <div className="x-axis" aria-hidden="true">
          {[...new Set([period.from, period.from + Math.floor(duration / 2), period.to])].map((point) =>
            <span key={point}>{axisTime(point, duration)}</span>)}
        </div>
      </div>
      <figcaption id="chart-help" className="chart-help">
        Drag across the graph to zoom, or set a time range above. Hatched areas have no recorded deltas.
        Rates average the recorded bytes over each bucket’s duration.
      </figcaption>
      <div className="inspection">
        <label className="inspection-control">
          <span>Inspect Bucket</span>
          {slots.length > 1 && (
            <input type="range" name="inspect-bucket" autoComplete="off" min={0} max={slots.length - 1}
              value={index} aria-valuetext={`${dateTime(current.from)} UTC. ${inspection}`}
              onFocus={() => setHovered(null)}
              onChange={(event) => { setHovered(null); setInspected(event.target.valueAsNumber); }} />
          )}
        </label>
        <div className="inspection-results">
          <div className="bucket-time" title={`[${current.from}, ${current.to})`}>
            <time dateTime={new Date(current.from * 1000).toISOString()}>{dateTime(current.from)} UTC</time>
            <span>{current.bucket ? `${decimal.format(current.to - current.from)} s interval` : "No recorded deltas"}</span>
          </div>
          {directions.map((key) => {
            const bytes = current.bucket?.[key] ?? null;
            const value = rate(bytes, current.to - current.from);
            return (
              <div key={key} className="bucket-value">
                <span className={`series ${key}`}><Icon name={key} />{directionLabel[key]}</span>
                <strong>{value === null ? "Unavailable" : `${formatRate(value)}\u00a0KiB/s`}</strong>
                {bytes !== null && <span>{exactBytes(bytes)}</span>}
              </div>
            );
          })}
        </div>
      </div>
    </figure>
  );
}
