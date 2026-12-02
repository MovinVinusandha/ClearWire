import { invoke } from "@tauri-apps/api/core";

export type Period = { from: number; to: number };
type AppLabel = { name: string | null; icon: string | null; desktop_id: string | null };
export type AppLabels = Record<string, AppLabel>;
type HostNames = { names: string[]; source: string };
type Application = { app: string | null; appLabel?: AppLabel; processNames?: string[] };

export type Target =
  | { kind: "all" }
  | ({ kind: "app" } & Application)
  | ({ kind: "endpoint"; remote: string; hostNames?: HostNames | null } & Application)
  | { kind: "interface"; name: string };

export type ByteCounts = { received: string | null; sent: string | null };
export type GeoStatus = "ready" | "missing" | "invalid";
export type Location =
  | { kind: "country"; code: string }
  | { kind: "city"; code: string; name: string; latitude: number; longitude: number }
  | { kind: "private" | "loopback" | "linkLocal" | "unresolved" };
export type Destination = ByteCounts & {
  app: string | null;
  remote: string;
  processNames: string[];
  hostNames: HostNames | null;
  location: Location | null;
};
export type Bucket = ByteCounts & { from: number };
export type AppSeries = { app: string | null; other: boolean; buckets: Bucket[] };
export type History = {
  path: string;
  bounds: Period | null;
  period: Period | null;
  destinations: Destination[];
  applications: AppLabels;
  geolocation: GeoStatus | null;
  interfaces: string[];
  interfaceTotals: ByteCounts | null;
  bucketSeconds: number;
  buckets: Bucket[];
  calendar: Bucket[];
  appUsage: AppSeries[];
};
export type HistoryRequest = { path: string | null; period: Period | null; target: Target; calendar: Period[]; appUsageSpan: number | null };
export type ReadError = { kind: "missing"; path: string } | { kind: "read"; message: string };

export const ALL: Target = { kind: "all" };
export const directions = ["sent", "received"] as const;
export const directionLabel = { received: "Received", sent: "Sent" };

export function readHistory(request: HistoryRequest) {
  const { target } = request;
  if (target.kind === "app") {
    return invoke<History>("read_history", { ...request, target: { kind: target.kind, app: target.app } });
  }
  if (target.kind === "endpoint") {
    return invoke<History>("read_history", { ...request, target: { kind: target.kind, app: target.app, remote: target.remote } });
  }
  return invoke<History>("read_history", request);
}

export function readError(error: unknown): ReadError {
  if (typeof error === "object" && error && "kind" in error &&
      (error.kind === "read" || error.kind === "missing")) {
    return error as ReadError;
  }
  return { kind: "read", message: String(error) };
}

export function targetKey(target: Target) {
  switch (target.kind) {
    case "all": return "all";
    case "app": return JSON.stringify([target.app]);
    case "endpoint": return JSON.stringify([target.app, target.remote]);
    case "interface": return JSON.stringify(["interface", target.name, null]);
  }
}

export function applicationTarget(app: string | null, rows: Destination[], labels: AppLabels): Extract<Target, {kind: "app"}> {
  const processNames = [...new Set(rows.flatMap((row) => row.processNames))].sort();
  return { kind: "app", app, processNames, appLabel: app === null ? undefined : labels[app] };
}

export function executableName(target: Application) {
  return target.app?.startsWith("exe:") ? target.app.slice(4) : undefined;
}

export function appName(target: Application) {
  if (target.app === null) return "Unattributed";
  const name = target.appLabel?.name ?? target.processNames?.[0] ??
    (executableName(target)?.split("/").pop() || target.app.slice(5));
  return name === "Unattributed" ? "“Unattributed”" : name;
}

export function rawEndpoint(remote: string) {
  return remote.endsWith(" UDP") ? remote : `${remote} TCP`;
}

export function targetName(target: Target) {
  switch (target.kind) {
    case "all": return "All observed application traffic";
    case "app": return appName(target);
    case "endpoint": return target.hostNames?.names.length === 1 ? target.hostNames.names[0] : rawEndpoint(target.remote);
    case "interface": return `Interface · ${target.name}`;
  }
}

export function targetDetail(target: Target) {
  switch (target.kind) {
    case "app": return undefined;
    case "endpoint": return target.hostNames?.names.length === 1 ? rawEndpoint(target.remote) : undefined;
    default: return undefined;
  }
}

export function refreshTarget(target: Target, history?: History): Target {
  if (!history || (target.kind !== "app" && target.kind !== "endpoint")) return target;
  const rows = destinationsFor(history.destinations, target);
  const appRows = target.kind === "app" ? rows : history.destinations.filter((row) => row.app === target.app);
  const app = appRows.length ? applicationTarget(target.app, appRows, history.applications) : target;
  return target.kind === "app" ? app :
    { ...app, kind: "endpoint", remote: target.remote, hostNames: rows.length ? rows[0].hostNames : target.hostNames };
}

export function destinationsFor(destinations: Destination[], target: Target) {
  if (target.kind === "interface") return [];
  return destinations.filter((row) => target.kind === "all" ||
    (target.app === row.app && (target.kind === "app" || target.remote === row.remote)));
}

export function byApplication(destinations: Destination[]) {
  const groups = new Map<string | null, Destination[]>();
  for (const row of destinations) {
    const group = groups.get(row.app);
    if (group) group.push(row);
    else groups.set(row.app, [row]);
  }
  return groups;
}

export function sumBytes(rows: ByteCounts[]): ByteCounts {
  const total = (direction: keyof ByteCounts) => {
    let value: bigint | null = null;
    for (const row of rows) {
      const bytes = row[direction];
      if (bytes !== null) value = (value ?? 0n) + BigInt(bytes);
    }
    return value?.toString() ?? null;
  };
  return { received: total("received"), sent: total("sent") };
}

export function volume(bytes: ByteCounts) {
  return BigInt(bytes.received ?? 0) + BigInt(bytes.sent ?? 0);
}

export const whole = new Intl.NumberFormat(undefined, { useGrouping: true });
export const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const rateDecimal = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4, useGrouping: true });
const smallRate = new Intl.NumberFormat(undefined, { notation: "scientific", maximumSignificantDigits: 3 });
export function formatRate(value: number) {
  return (value > 0 && value < 0.001 ? smallRate : rateDecimal).format(value);
}
const date = new Intl.DateTimeFormat(undefined, {
  timeZone: "UTC",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const time = new Intl.DateTimeFormat(undefined, {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const shortDate = new Intl.DateTimeFormat(undefined, {
  timeZone: "UTC", year: "numeric", month: "short", day: "numeric",
});
const dateAndMinute = new Intl.DateTimeFormat(undefined, {
  timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function dateTime(seconds: number) { return date.format(seconds * 1000); }
export function periodLabel(period: Period) {
  return `${date.formatRange(period.from * 1000, period.to * 1000)} UTC`;
}
export function axisTime(seconds: number, duration: number) {
  const formatter = duration < 86400 ? time : duration < 7 * 86400 ? dateAndMinute : shortDate;
  return formatter.format(seconds * 1000);
}

export function dateInput(seconds: number) {
  return new Date(seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
}

export function parseDateInput(value: string) {
  const clean = value.trim().replace("T", " ");
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(clean)) return null;
  const seconds = Date.parse(clean.replace(" ", "T") + "Z") / 1000;
  return Number.isFinite(seconds) && seconds >= 0 && dateInput(seconds) === clean ? seconds : null;
}

export function exactBytes(bytes: string | null) {
  return bytes === null ? "Unavailable" : `${whole.format(BigInt(bytes))}\u00a0B`;
}

export function readableBytes(bytes: string | null) {
  return formatBytes(bytes, 1024, ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"]);
}

export function usageBytes(bytes: string | null) {
  return formatBytes(bytes, 1000, ["B", "KB", "MB", "GB"]);
}

function formatBytes(bytes: string | null, base: number, units: string[]) {
  if (bytes === null) return "Unavailable";
  let amount = Number(bytes);
  let unit = 0;
  while (amount >= base && unit < units.length - 1) {
    amount /= base;
    unit++;
  }
  return unit === 0 ? exactBytes(bytes) : `${decimal.format(amount)}\u00a0${units[unit]}`;
}
