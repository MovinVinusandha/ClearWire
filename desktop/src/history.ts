import { invoke } from "@tauri-apps/api/core";

export type Period = { from: number; to: number };
type AppLabel = { name: string | null; icon: string | null; desktop_id: string | null;
  flatpak_id: string | null; snap_instance: string | null };
export type AppLabels = Record<string, AppLabel>;
type HostNames = { names: string[]; source: string };
type Application = { app: string | null; appLabel?: AppLabel; processNames?: string[] };

export type RemoteGroup =
  | { kind: "rawIp" | "server"; value: string }
  | { kind: "domain" | "country"; value: string | null };

export type TreeStep = { target: BareTarget; label: string; icon: string; endpoint?: EndpointIdentity; detail?: string; search?: string[] };

export type EndpointIdentity = Pick<Destination, "remote" | "server" | "hostNames" | "location">;
export type Target = BareTarget & { path?: TreeStep[]; endpoint?: EndpointIdentity };
export type BareTarget =
  | { kind: "all" }
  | ({ kind: "app" } & Application)
  | ({ kind: "endpoint"; remote: string; hostNames?: HostNames | null } & Application)
  | { kind: "interface"; name: string }
  | { kind: "group"; group: RemoteGroup; application?: Application };

export type ByteCounts = { received: string | null; sent: string | null };
export type GeoStatus = "ready" | "missing" | "invalid";
export type Location =
  | { kind: "country"; code: string }
  | { kind: "city"; code: string; name: string; latitude: number; longitude: number }
  | { kind: "private" | "loopback" | "linkLocal" | "unresolved" };
export type Destination = ByteCounts & {
  app: string | null;
  remote: string;
  server: string;
  processNames: string[];
  services: string[];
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
  parentInterfaces: Record<string, ByteCounts>;
  bucketSeconds: number;
  buckets: Bucket[];
  calendar: Bucket[];
  appUsage: AppSeries[];
};
export type HistoryRequest = { path: string | null; period: Period | null; target: Target; calendar: Period[];
  appUsageSpan: number | null; parentScope?: boolean };
export type ReadError = { kind: "missing"; path: string } | { kind: "read"; message: string };

export const ALL: Target = { kind: "all" };
export const directions = ["sent", "received"] as const;
export const directionLabel = { received: "Received", sent: "Sent" };

export function readHistory(request: HistoryRequest) {
  const { target } = request;
  let filter: object;
  switch (target.kind) {
    case "group": filter = { kind: target.kind, group: target.group,
      application: target.application && { app: target.application.app } }; break;
    case "endpoint": filter = { kind: target.kind, app: target.app, remote: target.remote }; break;
    case "app": filter = { kind: target.kind, app: target.app }; break;
    case "interface": filter = { kind: target.kind, name: target.name }; break;
    case "all": filter = ALL; break;
  }
  return invoke<History>("read_history", { ...request, target: filter });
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
    case "group": return JSON.stringify([target.group.kind, target.group.value,
      ...(target.application ? [target.application.app] : [])]);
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
  if (target.app.startsWith("svc:")) return serviceLabel(target.app.slice(4));
  const name = target.appLabel?.name ?? target.processNames?.[0] ??
    (executableName(target)?.split("/").pop() || target.app.slice(5));
  return name === "Unattributed" ? "“Unattributed”" : name;
}

export function rawEndpoint(remote: string) {
  return remote.endsWith(" UDP") ? remote : `${remote} TCP`;
}

const countries = new Intl.DisplayNames(undefined, { type: "region" });
export const countryName = (code: string) => countries.of(code) ?? code;

export function countryGroup(location: Location | null) {
  if (!location || location.kind === "unresolved") return null;
  return location.kind === "country" || location.kind === "city" ? location.code : "local";
}

export function groupName(group: RemoteGroup) {
  if (group.kind === "country") {
    return group.value === null ? "Unknown country" : group.value === "local" ? "Local network" : countryName(group.value);
  }
  return group.value ?? "Unknown domain";
}

export function domainName(row: Pick<Destination, "hostNames">) {
  return row.hostNames?.names.length === 1 ? row.hostNames.names[0] : null;
}

export function groupMatches(row: Destination, group: RemoteGroup) {
  switch (group.kind) {
    case "domain": return domainName(row) === group.value;
    case "rawIp": return domainName(row) === null && row.server === group.value;
    case "server": return row.server === group.value;
    case "country": return countryGroup(row.location) === group.value;
  }
}

export function targetName(target: Target): string {
  if (target.path) return target.path.map(({ label }) => label).join(" › ");
  switch (target.kind) {
    case "all": return "All connections";
    case "app": return appName(target);
    case "endpoint": return target.hostNames?.names.length === 1 ? target.hostNames.names[0] : rawEndpoint(target.remote);
    case "interface": return `Interface · ${target.name}`;
    case "group": return target.application ? `${groupName(target.group)} › ${appName(target.application)}` : groupName(target.group);
  }
}

export function targetDetail(target: Target) {
  switch (target.kind) {
    case "app": return undefined;
    case "endpoint": return target.path?.at(-1)?.label !== rawEndpoint(target.remote) ? rawEndpoint(target.remote) : undefined;
    default: return undefined;
  }
}

export function destinationsFor(destinations: Destination[], target: Target) {
  switch (target.kind) {
    case "all": return destinations;
    case "interface": return [];
    case "app": return destinations.filter((row) => row.app === target.app);
    case "endpoint": return destinations.filter((row) => row.app === target.app && row.remote === target.remote);
    case "group": return destinations.filter((row) =>
      (!target.application || row.app === target.application.app) && groupMatches(row, target.group));
  }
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

export function serviceLabel(service: string) {
  if (service.startsWith("system:")) return `${service.slice(7)} (system)`;
  const user = /^user:(\d+):(.+)$/.exec(service);
  return user ? `${user[2]} (user service, UID ${user[1]})` : service;
}
