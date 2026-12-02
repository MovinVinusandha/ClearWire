import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ALL, appName, applicationTarget, byApplication, directions, sumBytes, targetDetail, targetKey, targetName,
  type AppLabels, type ByteCounts, type Destination, type Target,
} from "./history";

type Node = {
  target?: Target; key: string; parent: string | null; level: number; children: boolean; bytes?: ByteCounts;
};
type Props = {
  destinations: Destination[];
  applications: AppLabels;
  interfaces: string[];
  selection: Target;
  expanded: Set<string>;
  onToggle: (key: string) => void;
  onSelect: (target: Target) => void;
  toolbar: ReactNode;
  search: string;
  onSearch: (value: string) => void;
  reveal?: { key: string };
  footer: ReactNode;
};

export function AppTree({ destinations, applications, interfaces, selection, expanded, onToggle, onSelect, toolbar, footer, search, onSearch, reveal }: Props) {
  const tree = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState("all");
  const [focusedTarget, setFocusedTarget] = useState<Target>();
  useEffect(() => {
    if (!reveal) return;
    const row = [...(tree.current?.querySelectorAll<HTMLElement>(".tree-row") ?? [])]
      .find((item) => item.dataset.key === reveal.key);
    row?.scrollIntoView({ block: "nearest" });
    setFocusKey(reveal.key);
  }, [reveal]);
  const term = search.trim().toLocaleLowerCase();
  const selected = targetKey(selection);
  const groups = byApplication(destinations);
  const retained = focusedTarget ? [selection, focusedTarget] : [selection];
  for (const target of retained) {
    if ((target.kind === "app" || target.kind === "endpoint") && !groups.has(target.app)) {
      groups.set(target.app, []);
    }
  }
  const totals = new Map(Array.from(groups, ([app, rows]) => [app, sumBytes(rows)]));
  const peak = directions.reduce((value, direction) => {
    for (const bytes of totals.values()) value = Math.max(value, Number(bytes[direction] ?? 0));
    return value;
  }, 1);

  const isOpen = (key: string) => Boolean(term) || expanded.has(key);
  const names = interfaces.filter((name) => name.toLocaleLowerCase().includes(term));
  const nodes: Node[] = [];
  if (names.length) {
    nodes.push({ key: "interfaces", parent: null, level: 1, children: true });
    if (isOpen("interfaces")) {
      for (const name of names) {
        const target: Target = { kind: "interface", name };
        nodes.push({ target, key: targetKey(target), parent: "interfaces", level: 2, children: false });
      }
    }
  }
  nodes.push({ target: ALL, key: "all", parent: null, level: 1, children: true });
  let matches = 0;
  for (const [id, rows] of groups) {
    const previous = retained.find((target): target is Extract<Target, { app: string | null }> =>
      "app" in target && target.app === id);
    const app = { ...(rows.length || !previous ? applicationTarget(id, rows, applications) : previous), kind: "app" } as const;
    const key = targetKey(app);
    const includes = (text: string) => text.toLocaleLowerCase().includes(term);
    const appMatches = [appName(app), ...(app.processNames ?? [])].some(includes);
    const visible = term || expanded.has("all");
    const endpoints = retained.filter((target) => target.kind === "endpoint" && target.app === id);
    if (!isOpen(key) || !visible) {
      if (visible) {
        nodes.push({ target: app, key, parent: "all", level: 2, children: Boolean(rows.length || endpoints.length), bytes: totals.get(id) });
      }
      matches++;
      continue;
    }
    const remotes = new Map<string, { target: Extract<Target, { kind: "endpoint" }>; bytes?: ByteCounts }>();
    for (const row of rows) {
      const target = { ...app, kind: "endpoint", remote: row.remote, hostNames: row.hostNames } as const;
      remotes.set(row.remote, { target, bytes: row });
    }
    for (const target of endpoints) {
      if (target.kind === "endpoint" && !remotes.has(target.remote)) {
        remotes.set(target.remote, { target });
      }
    }
    const entries = [...remotes.values()].filter(({ target }) =>
      appMatches || includes(target.remote) || includes(targetName(target)) || (target.hostNames?.names ?? []).some(includes));
    if (!appMatches && !entries.length) continue;
    matches++;
    nodes.push({ target: app, key, parent: "all", level: 2, children: entries.length > 0, bytes: totals.get(id) });
    for (const { target, bytes } of entries) {
      nodes.push({ target, key: targetKey(target), parent: key, level: 3, children: false, bytes });
    }
  }
  const tabKey = nodes.some((node) => node.key === focusKey) ? focusKey : "all";

  function activate(node: Node) {
    if (node.target) onSelect(node.target);
    else if (!term) onToggle(node.key);
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>, node: Node, index: number) {
    let next: string | undefined;
    switch (event.key) {
      case "ArrowDown": next = nodes[index + 1]?.key; break;
      case "ArrowUp": next = nodes[index - 1]?.key; break;
      case "Home": next = nodes[0].key; break;
      case "End": next = nodes.at(-1)?.key; break;
      case "ArrowRight":
        if (node.children && !isOpen(node.key)) onToggle(node.key);
        else if (nodes[index + 1]?.parent === node.key) next = nodes[index + 1].key;
        break;
      case "ArrowLeft":
        if (node.children && isOpen(node.key) && !term) onToggle(node.key);
        else next = node.parent ?? undefined;
        break;
      case "Enter":
      case " ":
        activate(node);
        break;
      default: return;
    }
    event.preventDefault();
    if (next) {
      const tree = event.currentTarget.parentElement;
      const nextRow = Array.from(tree?.querySelectorAll<HTMLElement>("[role=treeitem]") ?? [])
        .find((row) => row.dataset.key === next);
      nextRow?.focus();
    }
  }

  return (
    <aside className="tree-panel" aria-labelledby="tree-title">
      <div className="tree-heading">
        {toolbar}
        <div className="tree-search">
          <label className="search">
            <Icon name="search" />
            <span className="sr-only">Search applications, endpoints, and interfaces</span>
            <input type="search" name="tree-search" autoComplete="off" spellCheck={false}
              placeholder="Search…" value={search}
              onChange={(event) => onSearch(event.target.value)} />
          </label>
        </div>
        <div className="pane-heading-row">
          <h2 id="tree-title">Applications &amp; Interfaces</h2>
        </div>
      </div>
      <p className="sr-only" id="tree-help">Use arrow keys to move or expand. Press Enter or Space to select.</p>
      <div className="tree-scroll" ref={tree} role="tree" aria-labelledby="tree-title" aria-describedby="tree-help"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTarget(undefined);
        }}
        data-large-list={nodes.length > 50 ? "" : undefined}>
        {nodes.map((node, index) => {
          const label = node.target?.kind === "interface" ? node.target.name
            : node.target ? targetName(node.target) : "Interfaces";
          const detail = node.target && targetDetail(node.target);
          const icon = node.target?.kind === "interface" ? "adapter"
            : node.level === 1 ? "network" : node.level === 2 ? "app" : "network";
          return (
            <div key={node.key} data-key={node.key} className={`tree-row level-${node.level}`}
              role="treeitem" aria-level={node.level} aria-selected={node.target ? node.key === selected : undefined}
              aria-expanded={node.children ? isOpen(node.key) : undefined}
              tabIndex={node.key === tabKey ? 0 : -1} onFocus={() => {
                setFocusKey(node.key);
                setFocusedTarget(node.target);
              }}
              onKeyDown={(event) => handleKey(event, node, index)}
              onClick={(event) => {
                event.currentTarget.focus();
                if (node.children && !term && (event.target as Element).closest("[data-toggle]")) {
                  onToggle(node.key);
                } else {
                  activate(node);
                }
              }}>
              <span className="tree-chevron" data-toggle={node.children ? "" : undefined} aria-hidden="true">
                {node.children && <Icon name={isOpen(node.key) ? "down" : "right"} />}
              </span>
              <TrafficIcon target={node.target?.kind === "endpoint" ? undefined : node.target} fallback={icon} />
              <span className="traffic-label" translate={node.target && node.target.kind !== "all" ? "no" : undefined}>
                <span className="tree-label" title={label}>{label}</span>
                {detail && <span className="traffic-detail" title={detail}>{detail}</span>}
              </span>
              {node.bytes && (
                <span className="activity" aria-hidden="true">
                  {directions.map((key) => (
                    <span className={key} key={key}>
                      <i style={{ width: `${100 * Math.sqrt(Number(node.bytes?.[key] ?? 0) / peak)}%` }} />
                    </span>
                  ))}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {matches === 0 && names.length === 0 && (
        <p className="tree-empty" role="status">{term ? "No matching traffic sources." : "No applications in this interval."}</p>
      )}
      {footer}
    </aside>
  );
}

export function TrafficIcon({ target, fallback }: { target?: Target; fallback: string }) {
  const icon = (target?.kind === "app" || target?.kind === "endpoint") && target.appLabel?.icon;
  return icon ? <img className="icon app-icon" src={icon} width={15} height={15} alt="" /> : <Icon name={fallback} />;
}

const shapes: Record<string, ReactNode> = {
  play: <path d="m8 5 11 7-11 7Z" fill="currentColor" />,
  pause: <path d="M9 6v12m6-12v12" strokeWidth="2.5" />,
  pulse: <path d="M2 12h5l3-7 4 14 3-7h5" />,
  search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4 4" /></>,
  down: <path d="m7 10 5 5 5-5" />,
  left: <path d="m14 7-5 5 5 5" />,
  minus: <path d="M6 12h12" />,
  plus: <path d="M6 12h12m-6-6v12" />,
  right: <path d="m10 7 5 5-5 5" />,
  app: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M4 9h16" /></>,
  adapter: <><rect x="4" y="6" width="16" height="12" rx="2" /><path d="M8 10v3m4-3v3m4-3v3" /></>,
  endpoint: <><circle cx="12" cy="12" r="4" /><path d="M12 2v4m0 12v4M2 12h4m12 0h4" /></>,
  network: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z" /></>,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
  settings: <path d="M4 6h6m4 0h6M10 3v6M4 12h11m4 0h1m-5-3v6M4 18h3m4 0h9M7 15v6" />,
  reset: <><path d="M4 10a8 8 0 1 1 1.9 7.5M4 4v6h6" /><path d="M12 8v4l3 2" /></>,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3" /></>,
  database: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4m8-4v4" /></>,
  received: <path d="M12 4v15m-6-6 6 6 6-6" />,
  sent: <path d="M12 20V5m-6 6 6-6 6 6" />,
};

export function Icon({ name }: { name: string }) {
  return <svg className="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    {shapes[name]}
  </svg>;
}
