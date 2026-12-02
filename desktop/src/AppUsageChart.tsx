import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Icon, TrafficIcon } from "./AppTree";
import { GraphPlaybackButton, type GraphPlayback } from "./Chart";
import {
  appName, applicationTarget, axisTime, byApplication, decimal, exactBytes, periodLabel, usageBytes,
  sumBytes, targetKey, volume, whole, type AppSeries, type Bucket, type ByteCounts, type History, type Period, type Target,
} from "./history";

const units = ["B", "KB", "MB", "GB", "TB", "PB"];
const levels = [1, .75, .5, .25, 0];
const percent = (value: number) => `${100 * value}%`;

const palette = [
  "#cd5264", "#c87828", "#a38817", "#6a992b", "#26996d", "#219c97",
  "#348db7", "#5a77cc", "#8066cb", "#a35bb7", "#be5599", "#8f6a61",
];

function seriesColor(series: AppSeries, colors: Map<string, number>, occupied: Set<number>) {
  if (series.other) return "var(--usage-other)";
  if (series.app === null) return "var(--usage-unattributed)";
  const assigned = colors.get(series.app);
  if (assigned !== undefined) return palette[assigned];
  let hash = 2166136261;
  for (const char of series.app) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  const start = (hash >>> 0) % palette.length;
  const candidates = palette.map((_, index) => (start + 5 * index) % palette.length);
  const used = new Set(colors.values());
  const distinct = candidates.find((index) => !used.has(index) && [...occupied].every((slot) => {
    const distance = Math.abs(index - slot);
    return distance >= 2 && distance <= palette.length - 2;
  }));
  const index = distinct ?? candidates.find((index) => !used.has(index))
    ?? candidates.find((index) => !occupied.has(index)) ?? start;
  colors.set(series.app, index);
  occupied.add(index);
  return palette[index];
}

function usageCeiling(peak: number) {
  if (peak === 0) return 1;
  // Round each tick step at a precision relative to the peak to keep headroom small.
  const increment = 10 ** (Math.floor(Math.log10(peak)) - 2);
  const intervals = levels.length - 1;
  return Math.ceil((peak * 1.05) / (intervals * increment)) * intervals * increment;
}

function durationLabel(seconds: number) {
  const [value, unit] = seconds % 3600 === 0 ? [seconds / 3600, "h"]
    : seconds % 60 === 0 ? [seconds / 60, "min"] : [seconds, "s"];
  return `${whole.format(value)} ${unit}`;
}

type Layer = { index: number; lower: number; upper: number; bytes: Bucket };
type Slot = Period & { stamp: number; layers: Layer[]; total: ByteCounts };

function makeSlots(period: Period, seconds: number, series: AppSeries[]): Slot[] {
  if (!seconds) return [];
  const buckets = series.map(({ buckets }) => new Map(buckets.map((bucket) => [bucket.from, bucket])));
  const first = Math.floor(period.from / seconds) * seconds;
  const slots: Slot[] = [];
  for (let stamp = first; stamp < period.to; stamp += seconds) {
    let height = 0;
    const layers = buckets.flatMap((rows, index) => {
      const bytes = rows.get(stamp);
      if (!bytes) return [];
      const lower = height;
      height += Number(volume(bytes));
      return [{ index, lower, upper: height, bytes }];
    });
    slots.push({ stamp, layers, total: sumBytes(layers.map(({ bytes }) => bytes)),
      from: Math.max(period.from, stamp), to: Math.min(period.to, stamp + seconds) });
  }
  return slots;
}

function totalBytes(bytes: ByteCounts) {
  return bytes.sent === null && bytes.received === null ? null : volume(bytes).toString();
}

type AppTarget = Extract<Target, { kind: "app" }>;
type InspectionPoint = { stamp: number; key?: string; pointerY?: number };

type Props = {
  period: Period; seconds: number; series: AppSeries[]; catalog?: History; selection: Target;
  colors: Map<string, number>; live: boolean; pending: boolean; playback: GraphPlayback; onZoom: (period: Period) => void;
};

export function AppUsageChart({ period, seconds, series, catalog, selection, colors, live, pending, playback, onZoom }: Props) {
  const [inspected, setInspected] = useState<number>();
  const plot = useRef<HTMLDivElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<InspectionPoint>();
  const [pinned, setPinned] = useState<InspectionPoint>();
  const [drag, setDrag] = useState<{ stamp: number; anchor: Period; end: Period; x: number }>();
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    function dismissOutside(event: globalThis.PointerEvent) {
      if (!plot.current?.contains(event.target as Node)) setPinned(undefined);
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setPinned(undefined);
      if (!pinned) setHovered(undefined);
    }

    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [pinned]);
  const { slots, entries, ceiling } = useMemo(() => {
    const groups = byApplication(catalog?.destinations ?? []);
    const apps = new Map<string | null, AppTarget>(
      [...groups].map(([id, rows]) => [id, applicationTarget(id, rows, catalog?.applications ?? {})]),
    );
    if ("app" in selection) apps.set(selection.app, { ...selection, kind: "app" });
    const visible = series.length || !("app" in selection) ? series
      : [{ app: selection.app, other: false, buckets: [] }];
    const occupied = new Set(visible.flatMap(({ app }) => {
      const index = app === null ? undefined : colors.get(app);
      return index === undefined ? [] : [index];
    }));
    const entries = visible.map((row) => {
      const target = row.other ? null : apps.get(row.app) ?? applicationTarget(row.app, [], {});
      const name = target ? appName(target) : "Other apps";
      const matches = target && [...apps.values()].filter((app) => appName(app) === name);
      return {
        target, color: seriesColor(row, colors, occupied),
        label: matches && matches.length > 1
          ? `${name} (${matches.findIndex(({ app }) => app === target.app) + 1})` : name,
        key: target ? targetKey(target) : "other",
      };
    });
    const slots = makeSlots(period, seconds, visible);
    const ceiling = usageCeiling(Math.max(0, ...slots.map(({ total }) => Number(volume(total)))));
    return { slots, entries, ceiling };
  }, [period, seconds, series, catalog, selection, colors]);
  const unit = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log10(Math.max(1, ceiling)) / 3)));
  const duration = period.to - period.from;
  const x = (time: number) => (time - period.from) / duration;
  const y = (bytes: number) => 1 - bytes / ceiling;
  const pathData = useMemo(() => {
    const x = (time: number) => 100 * (time - period.from) / (period.to - period.from);
    const y = (bytes: number) => 100 * (1 - bytes / ceiling);
    const paths = Array.from({ length: entries.length }, () => ({ fill: "", edge: "" }));
    for (const slot of slots) {
      for (const { index, lower, upper } of slot.layers) {
        if (lower === upper) continue;
        paths[index].fill += `M${x(slot.from)} ${y(lower)}V${y(upper)}H${x(slot.to)}V${y(lower)}Z`;
        paths[index].edge += `M${x(slot.from)} ${y(upper)}H${x(slot.to)}`;
      }
    }
    return paths;
  }, [entries.length, slots, period, ceiling]);
  const tickCount = duration >= 86400 ? 2 : 4;
  const ticks = [...new Set(Array.from({ length: tickCount + 1 }, (_, i) =>
    period.from + Math.floor(i * duration / tickCount)))];
  const popup = pinned ?? hovered;
  const stamp = popup?.stamp ?? inspected ?? slots.at(-1)?.stamp;
  const current = slots.find((slot) => slot.stamp === stamp);
  const currentIndex = current ? slots.indexOf(current) : -1;
  const popupLayer = current?.layers.find(({ index }) => entries[index].key === popup?.key);
  const popupApp = popupLayer && entries[popupLayer.index];
  const popupBytes = popup?.key === undefined ? current?.total : popupLayer?.bytes;

  const highlight = pinned ? popupLayer : undefined;
  const popupLeft = current && x(current.from);
  const popupRight = current && x(current.to);
  const popupTop = popupLayer?.upper ?? current?.layers.at(-1)?.upper ?? 0;
  const popupY = popupTop > 0 ? y(popupTop) : popup?.pointerY ?? .5;
  const showPopup = Boolean(popup && current && popupBytes && !drag);

  useLayoutEffect(() => {
    const surface = plot.current;
    const box = tooltip.current;
    if (!showPopup || popupLeft === undefined || popupRight === undefined || !surface || !box) return;

    const position = () => {
      const gap = 8;
      const width = surface.clientWidth;
      const height = surface.clientHeight;
      const boxWidth = box.offsetWidth;
      const barTop = height * popupY;
      const above = barTop - box.offsetHeight - gap;
      const right = width * popupRight + gap;
      const left = width * popupLeft - boxWidth - gap;
      const centered = Math.max(gap, Math.min(width * (popupLeft + popupRight) / 2 - boxWidth / 2,
        width - boxWidth - gap));
      const beside = right + boxWidth <= width - gap ? right : left >= gap ? left : centered;
      const top = Math.max(gap, Math.min(above >= gap ? above : barTop + gap, height - box.offsetHeight - gap));
      box.style.left = `${above >= gap ? centered : beside}px`;
      box.style.top = `${top}px`;
    };

    position();
    const resize = new ResizeObserver(position);
    resize.observe(surface);
    resize.observe(box);
    return () => resize.disconnect();
  }, [popupLeft, popupRight, popupY, showPopup]);

  function partial(slot: Slot) {
    return live && slot.to === period.to && slot.to < slot.stamp + seconds;
  }

  function inspect(index: number) {
    const slot = slots[index];
    if (!slot) return;
    setHovered(undefined);
    setPinned(undefined);
    setInspected(slot.stamp);
    setAnnouncement(`${periodLabel(slot)}. ${partial(slot) ? "Partial bucket. " : ""}${slot.layers.length
      ? describe(slot.total)
      : "No recorded samples."}`);
  }

  function describe(bytes: ByteCounts) {
    return `Download ${exactBytes(bytes.received)}. Upload ${exactBytes(bytes.sent)}. Total ${exactBytes(totalBytes(bytes))}.`;
  }

  function showSegment(slot: Slot, layer: Layer) {
    const entry = entries[layer.index];
    setInspected(slot.stamp);
    setPinned({ stamp: slot.stamp, key: entry.key });
    setAnnouncement(`${entry.label}. ${periodLabel(slot)}. ${describe(layer.bytes)}`);
  }

  function point(event: PointerEvent<HTMLDivElement>) {
    if (!seconds) return {};
    const surface = event.currentTarget;
    const { clientWidth, clientHeight, clientLeft, clientTop } = surface;
    if (!clientWidth || !clientHeight) return {};
    const bounds = surface.getBoundingClientRect();
    const fraction = (event.clientX - bounds.left - clientLeft) / clientWidth;
    const time = Math.max(period.from, Math.min(period.to - 1,
      Math.floor(period.from + duration * fraction)));
    const stamp = Math.floor(time / seconds) * seconds;
    const pointerY = Math.max(0, Math.min(1, (event.clientY - bounds.top - clientTop) / clientHeight));
    const height = ceiling * (1 - pointerY);
    const slot = slots.find((candidate) => candidate.stamp === stamp);
    const layer = slot?.layers.find(({ lower, upper }) => height >= lower && height < upper);
    return { slot, layer, pointerY };
  }

  function guide(from: number, to: number): CSSProperties {
    return { left: percent(x(from)), width: percent((to - from) / duration) };
  }

  return (
    <figure className="chart usage-chart" aria-labelledby="chart-title">
      <div className="chart-scale">
        <span className="axis-unit">{units[unit]}{seconds > 0 && ` per ${durationLabel(seconds)}`}</span>
        <span>{playback.paused ? "Paused" : live ? "Following now" : "Fixed range"}</span>
      </div>
      <div className="chart-body">
        <div className="y-axis" aria-hidden="true">
          {levels.map((level) => <span key={level}>{decimal.format(level * ceiling / 1000 ** unit)}</span>)}
        </div>
        <div className="plot usage-plot" aria-hidden="true" ref={plot}
          data-from={period.from} data-to={period.to}
          onPointerLeave={() => setHovered(undefined)}
          onPointerDown={(event) => {
            const { slot } = point(event);
            if (!slot || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDrag({ stamp: slot.stamp, anchor: slot, end: slot, x: event.clientX });
          }}
          onPointerMove={(event) => {
            const { slot, pointerY } = point(event);
            if (!slot) return;
            setHovered({ stamp: slot.stamp, pointerY });
            if (drag) setDrag({ ...drag, end: slot });
          }}
          onPointerUp={(event) => {
            const { slot, layer, pointerY } = point(event);
            setDrag(undefined);
            if (!slot || event.button !== 0) return;
            if (drag && drag.stamp !== slot.stamp && Math.abs(event.clientX - drag.x) >= 4) {
              setHovered(undefined);
              setPinned(undefined);
              setInspected(undefined);
              onZoom({ from: Math.min(drag.anchor.from, slot.from), to: Math.max(drag.anchor.to, slot.to) });
              return;
            }
            setInspected(slot.stamp);
            if (event.pointerType === "mouse") setHovered({ stamp: slot.stamp, pointerY });
            const key = layer && entries[layer.index].key;
            setPinned(pinned?.stamp === slot.stamp && pinned.key === key ? undefined : { stamp: slot.stamp, key, pointerY });
            setAnnouncement(layer ? `${entries[layer.index].label}. ${periodLabel(slot)}. ${describe(layer.bytes)}`
              : slot.layers.length ? `${periodLabel(slot)}. ${describe(slot.total)}` : "No recorded samples.");
          }}
          onPointerCancel={() => { setDrag(undefined); setHovered(undefined); }}>
          <div className="chart-grid">
            {levels.map((level) => <span key={level} />)}
            {ticks.slice(1, -1).map((tick) => <i key={tick} style={{ left: percent(x(tick)) }} />)}
          </div>
          <div className="chart-bars">
            {slots.filter((slot) => !slot.layers.length).map((slot) =>
              <div key={slot.stamp} className="chart-slot gap" style={guide(slot.from, slot.to)} />)}
            <svg className="solid-area" viewBox="0 0 100 100" preserveAspectRatio="none">
              {entries.map(({ key, color }, index) => (
                <g key={key} data-series={key}>
                  <path d={pathData[index].fill} fill={color} fillOpacity=".82" />
                  <path className="usage-edge" d={pathData[index].edge} fill="none"
                    strokeWidth=".65" vectorEffect="non-scaling-stroke" />
                </g>
              ))}
              {highlight && current && !drag && (
                <rect className="usage-segment-highlight"
                  x={100 * x(current.from)} width={100 * (x(current.to) - x(current.from))}
                  y={100 * y(highlight.upper)} height={100 * (y(highlight.lower) - y(highlight.upper))}
                  strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
              )}
            </svg>
          </div>
          {current && (popup || inspected !== undefined) && !drag && !highlight &&
            <div className="chart-cursor usage-cursor" style={guide(current.from, current.to)} />}
          {drag && <div className="chart-brush usage-cursor" style={guide(
            Math.max(period.from, Math.min(drag.anchor.from, drag.end.from)),
            Math.min(period.to, Math.max(drag.anchor.to, drag.end.to)),
          )} />}
          {showPopup && current && popupBytes && (
            <div className="bucket-tooltip usage-tooltip" ref={tooltip} data-pinned={Boolean(pinned)} title={`[${current.from}, ${current.to})`}>
              <strong className="usage-popup-title">
                {popupApp && <TrafficIcon target={popupApp.target ?? undefined} fallback={popupApp.target ? "app" : "folder"} />}
                <span>{popupApp?.label ?? "Bucket usage"}</span>
              </strong>
              <p>{periodLabel(current)}{partial(current) ? " · Partial bucket" : ""}</p>
              {current.layers.length ? (
                <dl className="usage-popup-counts">
                  <div><dt>Total</dt><dd>{usageBytes(totalBytes(popupBytes))}</dd></div>
                  <div className="received"><dt><Icon name="received" />Download</dt><dd>{usageBytes(popupBytes.received)}</dd></div>
                  <div className="sent"><dt><Icon name="sent" />Upload</dt><dd>{usageBytes(popupBytes.sent)}</dd></div>
                </dl>
              ) : <p className="usage-popup-empty">No recorded samples</p>}
            </div>
          )}
        </div>
        <GraphPlaybackButton {...playback} />
        <div className="x-axis" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ left: percent(x(tick)) }}>{axisTime(tick, duration)}</span>
          ))}
        </div>
      </div>
      <div className="inspection usage-inspection">
        <div className="usage-readout" tabIndex={0}
          role="group" aria-label="Bucket details. Use Left and Right for buckets and Up and Down for app segments."
          onKeyDown={(event) => {
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              if (!current?.layers.length) return;
              const step = event.key === "ArrowUp" ? 1 : -1;
              const index = popupLayer ? current.layers.indexOf(popupLayer) + step
                : step > 0 ? 0 : current.layers.length - 1;
              const layer = current.layers[index];
              if (layer) showSegment(current, layer);
              return;
            }
            const index = event.key === "ArrowLeft" ? (currentIndex < 0 ? slots.length - 1 : currentIndex - 1)
              : event.key === "ArrowRight" ? currentIndex + 1
              : event.key === "Home" ? 0 : event.key === "End" ? slots.length - 1 : null;
            if (index === null) return;
            event.preventDefault();
            inspect(index);
          }}>
          <p className="usage-bounds" title={current ? `[${current.from}, ${current.to})` : undefined}>
            {current ? periodLabel(current) : pending ? "Loading usage…" : "Bucket is outside this interval"}
            {current && partial(current) && <span>Partial bucket</span>}
          </p>
          {current && (current.layers.length > 0 ? (
            <dl className="usage-counts">
              <div><dt>Received</dt><dd>{exactBytes(current.total.received)}</dd></div>
              <div><dt>Sent</dt><dd>{exactBytes(current.total.sent)}</dd></div>
              <div><dt>Total</dt><dd>{exactBytes(totalBytes(current.total))}</dd></div>
            </dl>
          ) : <p className="muted">No recorded samples in this bucket</p>)}
        </div>
        <div className="bucket-stepper" role="group" aria-label="Inspect App Usage buckets">
          <button type="button" className="icon-button" aria-label="Previous Bucket" title="Previous Bucket"
            aria-disabled={!slots.length || currentIndex === 0}
            onClick={() => inspect(currentIndex < 0 ? slots.length - 1 : currentIndex - 1)}><Icon name="left" /></button>
          <button type="button" className="icon-button" aria-label="Next Bucket" title="Next Bucket"
            aria-disabled={!slots.length || currentIndex === slots.length - 1}
            onClick={() => inspect(currentIndex + 1)}><Icon name="right" /></button>
        </div>
        <span className="sr-only" role="status">{announcement}</span>
      </div>
    </figure>
  );
}
