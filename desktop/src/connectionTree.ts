import {
  ALL, appName, applicationTarget, byApplication, countryGroup, domainName, executableName, groupName,
  rawEndpoint, targetKey, type AppLabels, type BareTarget, type ByteCounts, type Destination, type EndpointIdentity,
  type RemoteGroup, type Target, type TreeStep,
} from "./history";

export const groupings = {
  application: "Application", domain: "Domain", server: "Server IP", country: "Country",
};
export type Grouping = keyof typeof groupings;
export const groupingKey = "traffic-monitor.connection-grouping";

export function readGrouping(): Grouping {
  const saved = localStorage.getItem(groupingKey);
  return saved && Object.hasOwn(groupings, saved) ? saved as Grouping : "application";
}

function remoteGroup(row: EndpointIdentity, grouping: Grouping): RemoteGroup {
  const domain = domainName(row);
  switch (grouping) {
    case "application": return domain === null ? { kind: "rawIp", value: row.server } : { kind: "domain", value: domain };
    case "domain": return { kind: "domain", value: domain };
    case "server": return { kind: "server", value: row.server };
    case "country": return { kind: "country", value: countryGroup(row.location) };
  }
}

export function rowPath(row: EndpointIdentity, app: ReturnType<typeof applicationTarget>, grouping: Grouping): TreeStep[] {
  const group = remoteGroup(row, grouping);
  const endpointIdentity = { remote: row.remote, server: row.server, hostNames: row.hostNames, location: row.location };
  const grouped: BareTarget = { kind: "group", group };
  const appStep: TreeStep = {
    target: app, label: appName(app), icon: "app", detail: executableName(app), endpoint: endpointIdentity,
    search: app.processNames,
  };
  const groupStep: TreeStep = {
    target: grouped, label: groupName(group), endpoint: endpointIdentity,
    icon: group.kind === "country" ? "country" : group.kind === "domain" ? "network" : "server",
    detail: group.kind === "country" && group.value !== "local" ? group.value ?? undefined : undefined,
  };
  const remote = rawEndpoint(row.remote);
  const endpoint: TreeStep = {
    endpoint: endpointIdentity,
    target: { ...app, kind: "endpoint", remote: row.remote, hostNames: row.hostNames },
    label: group.kind === "server" || group.kind === "rawIp" ? remote.slice(remote.lastIndexOf(":") + 1) : remote,
    detail: remote, icon: "endpoint",
    search: [row.server, ...(row.hostNames?.names ?? []), groupName({ kind: "country", value: countryGroup(row.location) })],
  };
  return grouping === "application"
    ? [appStep, { ...groupStep, target: { ...grouped, application: app } }, endpoint]
    : [groupStep, { ...appStep, target: { ...grouped, application: app } }, endpoint];
}

type Branch = {
  step: TreeStep;
  received: bigint | null;
  sent: bigint | null;
  children: Map<string, Branch>;
};

export type ConnectionNode = {
  target: Target; label: string; icon: string; detail?: string;
  key: string; parent: string | null; level: number; children: boolean; bytes: ByteCounts;
};

export function connectionTree(destinations: Destination[], labels: AppLabels, grouping: Grouping) {
  const root: Branch = {
    step: { target: ALL, label: "All connections", icon: "network" },
    received: null, sent: null, children: new Map(),
  };
  function addPath(path: TreeStep[], bytes: ByteCounts) {
    let branch = root;
    function add(node: Branch) {
      if (bytes.received != null) node.received = (node.received ?? 0n) + BigInt(bytes.received);
      if (bytes.sent != null) node.sent = (node.sent ?? 0n) + BigInt(bytes.sent);
    }
    add(branch);
    for (const step of path) {
      const key = targetKey(step.target);
      let child = branch.children.get(key);
      if (!child) {
        child = { step, received: null, sent: null, children: new Map() };
        branch.children.set(key, child);
      }
      add(child);
      branch = child;
    }
  }
  for (const [id, rows] of byApplication(destinations)) {
    const app = applicationTarget(id, rows, labels);
    for (const row of rows) addPath(rowPath(row, app, grouping), row);
  }
  return root;
}

function retain(branch: Branch, path: TreeStep[], index = 0): Branch {
  const step = path[index];
  if (!step) return branch;
  const key = targetKey(step.target);
  const current = branch.children.get(key);
  const child = retain(current ?? { step, received: null, sent: null, children: new Map() }, path, index + 1);
  return child === current ? branch : { ...branch, children: new Map(branch.children).set(key, child) };
}

export function visibleConnections(root: Branch, expanded: Set<string>, term: string, retained: (Target | undefined)[]) {
  for (const target of retained) if (target?.path) root = retain(root, target.path);
  const result: ConnectionNode[] = [];
  function visit(branch: Branch, ancestors: TreeStep[], parent: string | null, inheritedMatch: boolean) {
    const { step } = branch;
    const key = targetKey(step.target);
    const path = parent === null ? [] : [...ancestors, step];
    const matches = inheritedMatch || (parent !== null && [step.label, step.detail, ...(step.search ?? [])]
      .some((text) => text?.toLocaleLowerCase().includes(term)));
    const open = Boolean(term) || expanded.has(key);
    const index = result.length;
    const node: ConnectionNode = {
      target: path.length ? { ...step.target, path, endpoint: step.endpoint } : ALL,
      label: step.label, icon: step.icon, detail: step.detail, key, parent,
      level: path.length + 1, children: branch.children.size > 0,
      bytes: { received: branch.received?.toString() ?? null, sent: branch.sent?.toString() ?? null },
    };
    result.push(node);
    if (open) for (const child of branch.children.values()) visit(child, path, key, matches);
    if (term) {
      node.children = result.length > index + 1;
      if (!matches && !node.children && parent !== null) result.pop();
    }
  }
  visit(root, [], null, false);
  return result;
}
