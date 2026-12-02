import { invoke } from "@tauri-apps/api/core";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Icon } from "./AppTree";
import {
  appName, directionLabel, directions, exactBytes, executableName, rawEndpoint, sumBytes, volume, whole,
  type AppLabels, type ByteCounts, type Destination, type GeoStatus, type Location,
} from "./history";
import anchorData from "./country-anchors.json";
import baseLabels from "./atlas-labels.json";
import relief from "./atlas-relief.webp";
import { centerMap, fitMap, moveMap, place, zoomMap, type Camera, type Coordinate, type Screen, type Size } from "./mapGeometry";

const anchors: Partial<Record<string, number[]>> = anchorData;
const countries = new Intl.DisplayNames(undefined, { type: "region" });
const countryName = (code: string) => countries.of(code) ?? code;
const originKey = "traffic-monitor.device-location";

export type MapGroup = Coordinate & { id: string; name: string; context: string; precision: "city" | "country"; rows: Destination[] };
export type Navigation = { kind: "fit" | "home" } | { kind: "destination"; id: string };
export type MapTraffic = ReturnType<typeof groupDestinations>;

export function groupDestinations(rows: Destination[]) {
  const plotted = new Map<string, MapGroup>();
  for (const row of rows) {
    const location = row.location;
    if (!location || (location.kind !== "city" && location.kind !== "country")) continue;
    const point = mapPoint(location);
    if (!point) continue;
    const { code } = location;
    // Group equal source estimates while preserving each endpoint identity.
    const id = location.kind === "city" ? JSON.stringify([code, location.name, point.latitude, point.longitude]) : code;
    const existing = plotted.get(id);
    if (existing) existing.rows.push(row);
    else plotted.set(id, {
      ...point, id, name: location.kind === "city" ? location.name : countryName(code),
      context: location.kind === "city" ? countryName(code) : "Country estimate",
      precision: location.kind, rows: [row],
    });
  }
  const groups = [...plotted.values()].map((group) => ({ ...group, bytes: sumBytes(group.rows) }));
  groups.sort((first, second) => {
    const delta = volume(second.bytes) - volume(first.bytes);
    return delta ? (delta > 0n ? 1 : -1) : first.name.localeCompare(second.name);
  });
  return groups;
}

function mapPoint(location: Location): Coordinate | null {
  if (location.kind === "city") return { latitude: location.latitude, longitude: location.longitude };
  if (location.kind !== "country") return null;
  const anchor = anchors[location.code];
  return anchor ? { latitude: 90 - anchor[1] / 2, longitude: anchor[0] / 2 - 180 } : null;
}

function validOrigin(candidate: unknown): candidate is Coordinate {
  if (!candidate || typeof candidate !== "object" || !("latitude" in candidate) || !("longitude" in candidate)) return false;
  const { latitude, longitude } = candidate;
  return typeof latitude === "number" && latitude >= -90 && latitude <= 90
    && typeof longitude === "number" && longitude >= -180 && longitude <= 180;
}

export function readOrigin(): Coordinate | null {
  try {
    const candidate: unknown = JSON.parse(localStorage.getItem(originKey) ?? "null");
    return validOrigin(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

export function saveOrigin(origin: Coordinate | null) {
  if (origin) localStorage.setItem(originKey, JSON.stringify(origin));
  else localStorage.removeItem(originKey);
}

async function lookupDevice(address: string): Promise<Coordinate | null> {
  return mapPoint(await invoke<Location>("locate_device", { address }));
}

async function detectDevice(): Promise<Coordinate> {
  let addressFound = false;
  for (const endpoint of ["https://api64.ipify.org", "https://api.ipify.org"]) {
    let address: string;
    try {
      const response = await fetch(endpoint, {
        credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) continue;
      address = (await response.text()).trim();
      if (!/^[0-9a-f:.]{1,45}$/i.test(address)) continue;
    } catch {
      continue;
    }

    addressFound = true;
    const point = await lookupDevice(address);
    if (point) return point;
  }

  throw new Error(addressFound
    ? "The local database has no location for your public IP. Try a newer DB-IP database or enter coordinates."
    : "The public IP service is unreachable. Enter your public IP or coordinates.");
}

export function DeviceLocation({ enabled, origin, onChange, onNavigate }: {
  enabled: boolean; origin: Coordinate | null; onChange: (value: Coordinate | null) => void; onNavigate: (value: Navigation) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const attempted = useRef(false);

  function change(value: Coordinate | null, automatic = false) {
    onChange(value);
    setError("");
    if (!automatic) {
      panel.current?.hidePopover();
      trigger.current?.focus();
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = { latitude: Number(data.get("latitude")), longitude: Number(data.get("longitude")) };
    if (!validOrigin(value)) return;
    try {
      change(value);
    } catch {
      setError("Could not save the device location.");
    }
  }

  async function find(address?: string, automatic = false) {
    setError("");
    setBusy(true);
    try {
      const point = address === undefined ? await detectDevice() : await lookupDevice(address);
      if (!point) throw new Error("The local database has no location for that IP. Enter a public IP or use coordinates.");
      change(point, automatic);
    } catch (failure) {
      setError(typeof failure === "string" ? failure :
        failure instanceof Error ? failure.message : "Could not save the device location.");
    } finally {
      setBusy(false);
    }
  }

  const detectAutomatically = useEffectEvent(() => { void find(undefined, true); });
  useEffect(() => {
    if (!enabled || origin || attempted.current) return;
    attempted.current = true;
    detectAutomatically();
  }, [enabled, origin]);

  if (!enabled) return null;

  return (
    <>
      <button type="button" className="device-location-trigger" ref={trigger} popoverTarget="device-location"
        aria-haspopup="dialog" title={error || (busy ? "Looking up public IP…" : undefined)}>Device Location</button>
      <div className="map-device-popover" ref={panel} id="device-location" popover="auto"
        role="dialog" aria-labelledby="device-location-title" aria-busy={busy}>
        <h2 id="device-location-title">Device Location</h2>
        <p className="muted">Map uses ipify to detect your public IP when no location is saved. The local database estimates your location.</p>
        {origin && <p className="muted">Device location set. Map lines connect to destinations with a location.</p>}
        <form onSubmit={(event) => {
          event.preventDefault();
          void find(String(new FormData(event.currentTarget).get("publicIp")));
        }}>
          <label>Public IP <input name="publicIp" type="text" required autoComplete="off" spellCheck={false} /></label>
          <div className="map-setting-actions">
            <button type="button" disabled={busy} onClick={() => void find()}>{busy ? "Looking Up…" : "Detect Public IP"}</button>
            <button type="submit" disabled={busy}>Use IP</button>
          </div>
        </form>
        <details className="map-origin-settings">
          <summary>Enter Coordinates</summary>
          <form onSubmit={save} key={JSON.stringify(origin)}>
            <label>Latitude <input name="latitude" type="number" min="-90" max="90" step="any" required
              autoComplete="off" defaultValue={origin?.latitude} /></label>
            <label>Longitude <input name="longitude" type="number" min="-180" max="180" step="any" required
              autoComplete="off" defaultValue={origin?.longitude} /></label>
            <div className="map-setting-actions">
              <button type="submit" disabled={busy}>Save Location</button>
              {origin && <button type="button" disabled={busy} onClick={() => {
                try { change(null); } catch { setError("Could not clear the device location."); }
              }}>Clear</button>}
            </div>
          </form>
        </details>
        <div className="map-setting-actions" role="group" aria-label="Map navigation">
          {origin && (
            <button type="button" onClick={() => { onNavigate({ kind: "home" }); panel.current?.hidePopover(); trigger.current?.focus(); }}>Center on Device</button>
          )}
          <button type="button" onClick={() => { onNavigate({ kind: "fit" }); panel.current?.hidePopover(); trigger.current?.focus(); }}>Fit Destinations</button>
        </div>
        {error && <p className="map-notice" role="status">{error}</p>}
      </div>
    </>
  );
}

function MapCounts({ bytes }: { bytes: ByteCounts }) {
  return (
    <dl className="map-counts">
      {directions.map((direction) => (
        <div className={`series ${direction}`} key={direction}>
          <dt><Icon name={direction} />{directionLabel[direction]}</dt>
          <dd>{exactBytes(bytes[direction])}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MapInspector({ groups, active, applications, status, hasOrigin, reveal, onSelect }: {
  groups: MapTraffic; active: string; applications: AppLabels; status: GeoStatus | null;
  hasOrigin: boolean; reveal: number; onSelect: (id: string) => void;
}) {
  const inspection = useRef<HTMLElement>(null);
  const lastReveal = useRef(reveal);
  useLayoutEffect(() => {
    if (lastReveal.current === reveal) return;
    lastReveal.current = reveal;
    inspection.current?.scrollIntoView({ block: "nearest" });
  }, [reveal]);
  const selected = groups.find((group) => group.id === active);
  const rows = [...groups].sort((first, second) => first.name.localeCompare(second.name));
  return (
    <div className="map-inspector">
      {status && status !== "ready" && (
        <p className="map-notice" role="status">
          <strong>{status === "invalid" ? "Geolocation database unreadable." : "Geolocation database missing."}</strong>
          {" "}Install a local DB-IP database, then retry the lookup in Device Location.
        </p>
      )}
      {selected && (
        <section id="map-location-details" aria-labelledby="map-location-heading" ref={inspection}>
          <h3 id="map-location-heading">{selected.name}</h3>
          <p className="muted">{selected.context}{selected.precision === "city" ? " · City estimate" : ""}</p>
          <MapCounts bytes={selected.bytes} />
          <ul className="map-endpoints">
            {selected.rows.map((row) => {
              const app = { ...row, appLabel: row.app === null ? undefined : applications[row.app] };
              return (
                <li key={JSON.stringify([row.app, row.remote])}>
                  <strong translate="no">{appName(app)}</strong>
                  {executableName(app) && <span className="muted" translate="no">{executableName(app)}</span>}
                  <code translate="no">{rawEndpoint(row.remote)}</code>
                  <MapCounts bytes={row} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section aria-labelledby="map-locations-heading">
        <h3 id="map-locations-heading">Destinations</h3>
        {!hasOrigin && rows.length > 0 && <p className="muted">Set Device Location in the left toolbar to draw lines.</p>}
        {rows.length ? (
          <>
            <div className="map-totals" aria-label="Plotted traffic" role="group">
              <MapCounts bytes={sumBytes(groups.map((group) => group.bytes))} />
            </div>
            <ul className="map-locations">
              {rows.map((group) => (
                <li key={group.id}>
                  <button type="button" aria-pressed={group.id === active} aria-controls="map-location-details"
                    title={group.context} onClick={() => onSelect(group.id)}>
                    <span>{group.name}</span><span className="muted">{whole.format(group.rows.length)}<span className="sr-only"> endpoints</span></span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : <p className="muted">No mapped destinations for this selection. Try a wider time range or select All observed application traffic.</p>}
      </section>
      <p className="map-attribution">Made with Natural Earth. IP Geolocation by DB-IP.</p>
    </div>
  );
}

type Rect = Screen & Size;
type MapLabel = { id: string; text: string; box: Rect; kind: "city" | "region" | "destination" };
type Projected = MapGroup & Screen;

const near = (p: Screen, size: Size, inset = 0) =>
  p.x >= inset && p.x <= size.width - inset && p.y >= inset && p.y <= size.height - inset;
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
const square = ({ x, y }: Screen, radius: number): Rect =>
  ({ x: x - radius, y: y - radius, width: 2 * radius, height: 2 * radius });

function placeLabels(pins: Projected[], origin: Screen | null, active: string, camera: Camera, size: Size) {
  const labels: MapLabel[] = [];
  const occupied = pins.filter((pin) => near(pin, size)).map((pin) => square(pin, 12));
  occupied.push(
    { x: size.width - 96, y: size.height - 54, width: 96, height: 54 },
    { x: size.width / 2 - 57, y: 0, width: 114, height: 42 },
  );
  if (origin) occupied.push(square(origin, 18));

  function add(id: string, text: string, anchor: Screen, kind: MapLabel["kind"], selected = false) {
    const height = kind === "destination" ? 20 : 14;
    const width = Math.ceil(text.length * (kind === "destination" ? 6.8 : 6.0) + (kind === "destination" ? 15 : 5));
    if (width > size.width - 8) return;
    const { x, y } = anchor;
    const gap = kind === "destination" ? 13 : 5;
    const boxes = kind === "region"
      ? [{ x: x - width / 2, y: y - height / 2 },
         { x: x - width / 2, y: y + 18 }, { x: x - width / 2, y: y - height - 17 }]
      : [{ x: x + gap, y: y - height / 2 }, { x: x - gap - width, y: y - height / 2 },
         { x: x - width / 2, y: y - gap - height }, { x: x - width / 2, y: y + gap }];
    const candidates = boxes.map((point) => ({ ...point, width, height }));
    const free = candidates.find((box) => near(box, size, 4)
      && near({ x: box.x + width, y: box.y + height }, size, 4)
      && !occupied.some((other) => overlaps(box, other)));
    const box = free ?? (selected ? {
      width, height, x: Math.max(4, Math.min(size.width - width - 4, x - width / 2)),
      y: y < size.height / 2 ? Math.min(size.height - height - 4, y + 15) : Math.max(4, y - height - 15),
    } : undefined);
    if (box) {
      occupied.push(box);
      labels.push({ id, text, box, kind });
    }
  }

  const selected = pins.find((pin) => pin.id === active);
  if (selected && near(selected, size, 2)) add(selected.id, selected.name, selected, "destination", true);
  const prominent = pins.filter((pin) => pin.id !== active && near(pin, size, 5)).slice(0, size.width < 330 ? 7 : 18);
  prominent.forEach((pin) => add(pin.id, pin.name, pin, "destination"));
  const pinNames = new Set(labels.map((label) => label.text));
  for (const [name, latitude, longitude, rank, region] of baseLabels as [string, number, number, number, number][]) {
    if (camera.scale < rank || pinNames.has(name)) continue;
    const point = place({ latitude, longitude }, camera, size);
    if (near(point, size, 8)) add(`${name}:${latitude}`, name, point, region ? "region" : "city");
  }
  return labels;
}

export function DestinationMap({ groups, active, origin, navigation, onSelect }: {
  groups: MapTraffic; active: string; origin: Coordinate | null; navigation: Navigation | undefined;
  onSelect: (id: string) => void;
}) {
  const surface = useRef<HTMLElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [manual, setManual] = useState<Camera | null>(null);
  const drag = useRef<{ pointer: number; start: Screen; camera: Camera }>(null);
  const applied = useRef<Navigation>(undefined);
  const automatic = origin ? centerMap(origin, size) : fitMap(groups, size);
  const camera = manual ?? automatic;
  const device = origin ? place(origin, camera, size) : null;
  let nearby = 0;
  const projected = groups.map((group) => {
    const point = place(group, camera, size);
    if (device && Math.hypot(point.x - device.x, point.y - device.y) < 28) {
      // Separate markers sharing the same estimate from the laptop badge.
      const angle = nearby++ * Math.PI / 3;
      point.x = device.x + Math.cos(angle) * 34;
      point.y = device.y + Math.sin(angle) * 34;
    }
    return { ...group, ...point };
  });
  const labels = placeLabels(projected, device, active, camera, size);

  useLayoutEffect(() => {
    const element = surface.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
      const { left, top, right, bottom } = element.getBoundingClientRect();
      void invoke("set_map_bounds", { bounds: { left, top, right, bottom } }).catch(() => {});
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      void invoke("set_map_bounds", { bounds: null }).catch(() => {});
    };
  }, []);

  useLayoutEffect(() => {
    if (!navigation || applied.current === navigation || !size.width) return;
    applied.current = navigation;
    if (navigation.kind === "home") setManual(null);
    if (navigation.kind === "fit") setManual(fitMap(origin ? [origin, ...groups] : groups, size));
    if (navigation.kind === "destination") {
      const pin = projected.find(({ id }) => id === navigation.id);
      if (pin && !near(pin, size, 44)) setManual({ ...camera, latitude: pin.latitude, longitude: pin.longitude });
    }
  }, [navigation, size, camera, projected, origin, groups]);

  useLayoutEffect(() => {
    const element = surface.current!;
    function zoomAt(x: number, y: number, factor: number) {
      const rect = element.getBoundingClientRect();
      setManual((previous) => zoomMap(previous ?? automatic, size, { x: x - rect.left, y: y - rect.top }, factor));
    }

    const wheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1);
      const factor = Math.exp(-Math.max(-90, Math.min(90, pixels)) / 270);
      zoomAt(event.clientX, event.clientY, factor);
    };
    const pinch = (event: Event) => {
      const { x, y, factor } = (event as CustomEvent<Screen & { factor: number }>).detail;
      zoomAt(x, y, factor);
    };

    element.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("map-touchpad-pinch", pinch);
    return () => {
      element.removeEventListener("wheel", wheel);
      window.removeEventListener("map-touchpad-pinch", pinch);
    };
  }, [automatic, size]);

  function stepZoom(factor: number) {
    setManual((previous) => zoomMap(previous ?? automatic, size, { x: size.width / 2, y: size.height / 2 }, factor));
  }

  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.target !== event.currentTarget) return;
    const offset = { ArrowLeft: { x: 70, y: 0 }, ArrowRight: { x: -70, y: 0 },
      ArrowUp: { x: 0, y: 70 }, ArrowDown: { x: 0, y: -70 } }[event.key];
    if (offset) setManual(moveMap(camera, offset));
    else if (event.key === "Home") setManual(null);
    else if (["+", "=", "-"].includes(event.key)) {
      stepZoom(event.key === "-" ? 1 / 1.35 : 1.35);
    } else return;
    event.preventDefault();
  }

  const worldWidth = 360 * camera.scale * camera.stretch;
  const worldHeight = 180 * camera.scale;
  const left = size.width / 2 - (180 + camera.longitude) * camera.scale * camera.stretch;
  const top = size.height / 2 + (camera.latitude - 90) * camera.scale;
  return (
    <section ref={surface} className="destination-map" aria-label="Destination map" tabIndex={0}
      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + - Home"
      onKeyDown={keyboard}
      onPointerDown={(event) => {
        if (event.button !== 0 || (event.target as Element).closest("button")) return;
        drag.current = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, camera };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const session = drag.current;
        if (session?.pointer !== event.pointerId) return;
        setManual(moveMap(session.camera, { x: event.clientX - session.start.x, y: event.clientY - session.start.y }));
      }}
      onLostPointerCapture={() => { drag.current = null; }}>
      {size.width > 0 && [-1, 0, 1].map((copy) => (
        <img key={copy} src={relief} width={8640} height={4320} alt="" draggable={false}
          className="map-relief" style={{ left: left + worldWidth * copy, top, width: worldWidth, height: worldHeight }} />
      ))}
      {device && <svg className="map-connections" aria-hidden="true">
        {projected.map((pin) => {
          const dx = pin.x - device.x;
          const dy = pin.y - device.y;
          const midX = device.x + dx * .52 + dy * .085;
          const midY = device.y + dy * .52 - dx * .085;
          return <path key={pin.id} d={`M${device.x},${device.y} Q${midX},${midY} ${pin.x},${pin.y}`} />;
        })}
      </svg>}
      {labels.filter(({ kind }) => kind !== "destination").map(({ id, text, box, kind }) => (
        <span className={`map-base-label ${kind}`} key={id} aria-hidden="true" style={{ left: box.x, top: box.y }}>{text}</span>
      ))}
      {projected.filter((pin) => near(pin, size, 1)).map((pin) => (
        <button className="map-pin" key={pin.id} type="button" tabIndex={-1}
          style={{ left: pin.x, top: pin.y }} aria-label={pin.name} title={pin.name}
          aria-pressed={pin.id === active} onClick={() => onSelect(pin.id)} />
      ))}
      {labels.filter(({ kind }) => kind === "destination").map(({ id, text, box }) => (
        <button className="map-place-label" key={id} type="button" tabIndex={-1} aria-pressed={id === active}
          style={{ left: box.x, top: box.y }} onClick={() => onSelect(id)}>{text}</button>
      ))}
      {device && near(device, size, 1) && (
        <span className="map-device" role="img" aria-label="Configured device location" title="Device location"
          style={{ left: device.x, top: device.y }}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12v8H4zM2 15h16" /></svg>
        </span>
      )}
      <div className="map-zoom-controls" role="group" aria-label="Map zoom">
        <button type="button" aria-label="Zoom Map Out" title="Zoom out" onClick={() => stepZoom(1 / 1.35)}>−</button>
        <button type="button" aria-label="Zoom Map In" title="Zoom in" onClick={() => stepZoom(1.35)}>+</button>
      </div>
    </section>
  );
}
