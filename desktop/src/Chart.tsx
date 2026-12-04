import { useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Icon } from "./AppTree";
import { axisTime, dateTime, decimal, directionLabel, directions, exactBytes, formatRate, type Bucket, type Period } from "./history";

export type ChartMode = "area" | "stacked";

type Slot = { from: number; to: number; bucket?: Bucket };
export type GraphPlayback = { paused: boolean; disabled: boolean; onToggle: () => void };
type Props = {
  period: Period; seconds: number; buckets: Bucket[]; playback: GraphPlayback; onZoom: (period: Period, frame: Period) => void;
};

export function useGraphBrush(period: Period, onZoom: (period: Period, frame: Period) => void) {
  const active = useRef<{ x: number; left: number; width: number; period: Period }>(null);
  const [brush, setBrush] = useState<Period>();

  function selection(x: number): Period | undefined {
    const start = active.current;
    if (!start || Math.abs(x - start.x) < 4) return;
    const { from, to } = start.period;
    const time = (position: number) => Math.max(from, Math.min(to,
      from + Math.round((position - start.left) / start.width * (to - from))));
    const a = time(start.x);
    const b = time(x);
    if (a !== b) return { from: Math.min(a, b), to: Math.max(a, b) };
  }

  function cancel() {
    active.current = null;
    setBrush(undefined);
  }

  return {
    brush,
    start(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || active.current) return;
      const { left, width } = event.currentTarget.getBoundingClientRect();
      event.currentTarget.setPointerCapture(event.pointerId);
      active.current = { x: event.clientX, left, width, period };
    },
    move: (event: PointerEvent<HTMLDivElement>) => setBrush(selection(event.clientX)),
    finish(event: PointerEvent<HTMLDivElement>) {
      const next = selection(event.clientX);
      const frame = active.current?.period;
      cancel();
      if (next && frame) onZoom(next, frame);
      return Boolean(next);
    },
    cancel,
  };
}

export function GraphPlaybackButton({ paused, disabled, onToggle }: GraphPlayback) {
  const label = paused ? "Play graph" : "Pause graph";
  return (
    <button type="button" className="icon-button graph-playback" aria-label={label} title={label}
      disabled={disabled} onPointerDown={(event) => event.preventDefault()} onClick={onToggle}>
      <Icon name={paused ? "play" : "pause"} />
    </button>
  );
}

export function bandwidthRate(bytes: string | null, duration: number) {
  return bytes === null ? null : Number(bytes) / duration / 1024;
}

const units = ["KiB/s", "MiB/s", "GiB/s", "TiB/s", "PiB/s"];

function unitIndex(rate: number) {
  return Math.min(units.length - 1, Math.max(0, Math.floor(Math.log2(Math.max(1, rate)) / 10)));
}

export function bandwidthLabel(rate: number | null) {
  if (rate === null) return "Unavailable";
  const index = unitIndex(rate);
  return `${formatRate(rate / 1024 ** index)} ${units[index]}`;
}

function axisCeiling(peak: number) {
  if (peak === 0) return 1;
  const interval = peak / 4;
  const magnitude = 10 ** Math.floor(Math.log10(interval));
  const step = [1, 2, 2.5, 3, 4, 5, 6, 7.5, 10].find((value) => value * magnitude >= interval) ?? 10;
  return 4 * step * magnitude;
}

function percent(value: number) { return `${value * 100}%`; }

function getSlots(period: Period, seconds: number, buckets: Bucket[]) {
  const duration = period.to - period.from;
  const byStart = new Map(buckets.map((bucket) => [bucket.from, bucket]));
  return Array.from({ length: Math.ceil(duration / seconds) }, (_, index): Slot => {
    const from = period.from + index * seconds;
    return { from, to: Math.min(from + seconds, period.to), bucket: byStart.get(from) };
  });
}

function slotRate(slot: Slot, key: keyof typeof directionLabel) {
  return bandwidthRate(slot.bucket?.[key] ?? null, slot.to - slot.from);
}

function rateScale(values: (number | null)[], ceiling: number) {
  const positive = values.filter((value): value is number => value !== null && value > 0).sort((a, b) => a - b);
  const typical = positive[Math.floor(positive.length / 2)] ?? ceiling;
  const logarithmic = ceiling > typical * 16;
  const top = Math.log1p(ceiling / typical);
  return {
    logarithmic,
    height: (value: number) => logarithmic ? Math.log1p(value / typical) / top : value / ceiling,
    tick: (fraction: number) => logarithmic ? typical * Math.expm1(fraction * top) : fraction * ceiling,
  };
}

type Point = { x: number; y: number };

function curve(points: Point[]) {
  let path = "";
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    const middle = (from.x + to.x) / 2;
    path += `C${middle} ${from.y} ${middle} ${to.y} ${to.x} ${to.y} `;
  }
  return path;
}

function areaPaths(slots: Slot[], direction: keyof typeof directionLabel, period: Period, height: (value: number) => number) {
  const x = (time: number) => 100 * (time - period.from) / (period.to - period.from);
  const y = (value: number) => 100 * (1 - height(value));
  let fill = "";
  let line = "";
  let upper: Point[] = [];
  let lower: Point[] = [];
  let end = 0;

  function finishRun() {
    if (!upper.length) return;
    upper.push({ ...upper[upper.length - 1], x: end });
    lower.push({ ...lower[lower.length - 1], x: end });
    lower.reverse();
    const outline = `M${upper[0].x} ${upper[0].y} ${curve(upper)}`;
    line += outline;
    fill += `${outline}L${lower[0].x} ${lower[0].y} ${curve(lower)}Z `;
    upper = [];
    lower = [];
  }

  for (const slot of slots) {
    const value = slotRate(slot, direction);
    if (value === null) {
      finishRun();
      continue;
    }
    const base = direction === "received" ? slotRate(slot, "sent") ?? 0 : 0;
    const top = y(base + value);
    const bottom = y(base);
    if (!upper.length) {
      upper.push({ x: x(slot.from), y: top });
      lower.push({ x: x(slot.from), y: bottom });
    }
    const middle = x((slot.from + slot.to) / 2);
    upper.push({ x: middle, y: top });
    lower.push({ x: middle, y: bottom });
    end = x(slot.to);
  }
  finishRun();
  return { fill, line };
}

export function Chart({ period, seconds, buckets, playback, onZoom, mode, emptyMessage }: Props & {
  mode: ChartMode; emptyMessage?: string;
}) {
  const [inspected, setInspected] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [hovered, setHovered] = useState<{ index: number; x: number; y: number } | null>(null);
  const gesture = useGraphBrush(period, onZoom);
  const { brush } = gesture;
  const duration = period.to - period.from;
  const slots = useMemo(() => getSlots(period, seconds, buckets), [period, seconds, buckets]);
  const { paths, peakIndex, scale, unit } = useMemo(() => {
    const rates = slots.map((slot) => (slotRate(slot, "sent") ?? 0) + (slotRate(slot, "received") ?? 0));
    const peak = Math.max(...rates);
    const peakIndex = slots.findIndex((slot, index) => slot.bucket && rates[index] === peak);
    const ceiling = axisCeiling(peak);
    const scale = rateScale(rates, ceiling);
    const paths = mode === "area" ? directions.map((key) => areaPaths(slots, key, period, scale.height)) : [];
    return { paths, peakIndex: Math.max(0, peakIndex), scale, unit: unitIndex(ceiling) };
  }, [slots, period, mode]);
  const clampIndex = (index: number) => Math.max(0, Math.min(slots.length - 1, index));
  const inspectedIndex = inspected !== null && inspected >= period.from && inspected < period.to
    ? Math.floor((inspected - period.from) / seconds) : peakIndex;
  const index = clampIndex(hovered?.index ?? inspectedIndex);
  const current = slots[index];
  const bucket = current.bucket;
  function describe(slot: Slot) {
    const bytes = slot.bucket;
    const details = bytes ? directions.map((key) => {
      const value = bytes[key];
      if (value === null) return `${directionLabel[key]} unavailable`;
      return `${directionLabel[key]} ${exactBytes(value).replace(/\sB$/, " bytes")}, ${bandwidthLabel(slotRate(slot, key))}`;
    }).join(". ") : "No recorded deltas";
    return `${dateTime(slot.from)} UTC. ${details}.`;
  }

  function inspect(next: number) {
    const nextIndex = clampIndex(next);
    if (nextIndex === index) return;
    setHovered(null);
    setInspected(slots[nextIndex].from);
    setAnnouncement(describe(slots[nextIndex]));
  }

  function pointerIndex(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const elapsed = (event.clientX - bounds.left) / bounds.width * duration;
    return clampIndex(Math.floor(elapsed / seconds));
  }

  const guideStyle = (from: number, to: number): CSSProperties => ({
    left: percent((from - period.from) / duration), width: percent((to - from) / duration),
  });
  const tickCount = duration >= 86400 ? 2 : 4;
  const ticks = [...new Set(Array.from({ length: tickCount + 1 }, (_, tick) =>
    period.from + Math.floor(duration * tick / tickCount)))];

  return (
    <figure className="chart" aria-labelledby="chart-title">
      <div className="chart-scale">
        <span className="axis-unit">{units[unit]}{scale.logarithmic && " · Log scale"}</span>
      <div className="legend">
        {directions.map((key) => (
          <span key={key} className={`series ${key}`}>
            {mode === "area" ? <Icon name={key} /> : <i aria-hidden="true" />}
            {directionLabel[key]}
          </span>
        ))}
      </div>
        <span>{playback.paused && "Paused · "}{decimal.format(seconds)}&nbsp;s per bucket</span>
      </div>
      <div className="chart-body">
        <div className="y-axis" aria-hidden="true">
          {[1, 0.75, 0.5, 0.25, 0].map((fraction) =>
            <span key={fraction}>{formatRate(scale.tick(fraction) / 1024 ** unit)}</span>)}
        </div>
        <div className="plot" tabIndex={0} role="group" aria-label={`Speed plot. Use arrow keys to inspect. ${describe(current)}`}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            inspect(index + (event.key === "ArrowLeft" ? -1 : 1));
          }} data-from={period.from} data-to={period.to}
          onPointerLeave={() => setHovered(null)}
          onPointerDown={gesture.start}
          onPointerMove={(event) => {
            const point = pointerIndex(event);
            const bounds = event.currentTarget.getBoundingClientRect();
            setHovered({ index: point, x: (event.clientX - bounds.left) / bounds.width,
              y: (event.clientY - bounds.top) / bounds.height });
            gesture.move(event);
          }}
          onPointerUp={(event) => {
            if (event.button !== 0) return;
            if (gesture.finish(event)) setHovered(null);
            else setInspected(slots[pointerIndex(event)].from);
          }}
          onLostPointerCapture={gesture.cancel}
          onPointerCancel={() => { gesture.cancel(); setHovered(null); }}>
          <div className="chart-grid">
            {[0, 1, 2, 3, 4].map((line) => <span key={line} />)}
            {ticks.slice(1, -1).map((point) => (
              <i key={point} style={{ left: percent((point - period.from) / duration) }} />
            ))}
          </div>
          <div className="chart-bars" data-mode={mode}>
            {slots.map((slot) => {
              const { from, to, bucket } = slot;
              if (!bucket) return <div key={from} className="chart-slot gap" style={guideStyle(from, to)} />;
              if (mode === "area") return null;
              const sent = slotRate(slot, "sent");
              const received = slotRate(slot, "received");
              const base = scale.height(sent ?? 0);
              return (
                <div key={from} className="chart-slot" style={guideStyle(from, to)}>
                  {sent !== null && <span className="bar sent" style={{ height: percent(base) }} />}
                  {received !== null && <span className="bar received" style={{
                    bottom: percent(base), height: percent(scale.height((sent ?? 0) + received) - base),
                  }} />}
                </div>
              );
            })}
            {mode === "area" && (
              <svg className="solid-area" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {directions.map((key, index) => (
                  <g key={key} className={key}>
                    <path d={paths[index].fill} fill="currentColor" fillOpacity=".35" />
                    <path d={paths[index].line} fill="none" stroke="currentColor"
                      strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
                  </g>
                ))}
              </svg>
            )}
          </div>
          {(hovered || brush) && mode === "stacked" &&
            <div className="chart-cursor" style={guideStyle(current.from, current.to)} />}
          {hovered && mode === "area" && !brush && (
            <div className="area-hover" style={{ left: percent(((current.from + current.to) / 2 - period.from) / duration) }}>
              {directions.map((key) => {
                const value = slotRate(current, key);
                if (value === null) return null;
                const base = key === "received" ? slotRate(current, "sent") ?? 0 : 0;
                return <span key={key} className={key} style={{ bottom: percent(scale.height(base + value)) }} />;
              })}
            </div>
          )}
          {brush && <div className="chart-brush" style={guideStyle(
            Math.max(period.from, brush.from), Math.min(period.to, brush.to),
          )} />}
          {hovered && !brush && (
            <div className="bucket-tooltip" title={`[${current.from}, ${current.to})`} style={{
              left: `clamp(6px, calc(${percent(hovered.x)} + 12px), calc(100% - min(234px, 100% - 12px) - 6px))`,
              top: `clamp(6px, calc(${percent(hovered.y)} + 12px), calc(100% - ${bucket ? 112 : 58}px))`,
            }}>
              <strong>{dateTime(current.from)} UTC</strong>
              {bucket ? directions.map((key) => (
                <div className="tooltip-direction" key={key}>
                  <span className={`series ${key}`}><Icon name={key} />{directionLabel[key]}</span>
                  <span>{bandwidthLabel(slotRate(current, key))}</span>
                  {bucket[key] !== null && <small>{exactBytes(bucket[key])}</small>}
                </div>
              )) : <p>No recorded deltas</p>}
            </div>
          )}
        </div>
        <GraphPlaybackButton {...playback} />
        {emptyMessage && <p className="chart-empty">{emptyMessage}</p>}
        <div className="x-axis" aria-hidden="true">
          {ticks.map((point) => (
            <span key={point} style={{ left: percent((point - period.from) / duration) }}>{axisTime(point, duration)}</span>
          ))}
        </div>
      </div>
      <span className="sr-only" role="status">{announcement}</span>
    </figure>
  );
}
