import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  exactBytes, targetKey, usageBytes, volume, type AppLabels, type ByteCounts, type Destination, type Target,
} from "./history";
import { connectionTree, visibleConnections, type ConnectionNode, type Grouping } from "./connectionTree";

type Node = Omit<ConnectionNode, "target" | "bytes"> & Pick<Partial<ConnectionNode>, "target" | "bytes">;
type Props = {
  networkSource: string | null;
  networkLabel?: string;
  destinations: Destination[];
  applications: AppLabels;
  interfaces: string[];
  interfaceTotals: Record<string, ByteCounts>;
  selection: Target;
  grouping: Grouping;
  expanded: Set<string>;
  onToggle: (key: string) => void;
  onSelect: (target: Target) => void;
  toolbar: ReactNode;
  search: string;
  onSearch: (value: string) => void;
  reveal?: { key: string };
  footer: ReactNode;
};

export function AppTree({ networkSource, networkLabel, destinations, applications, interfaces, interfaceTotals, selection, grouping, expanded, onToggle, onSelect, toolbar, footer, search, onSearch, reveal }: Props) {
  const tree = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState("all");
  const [focused, setFocused] = useState<{ grouping: Grouping; target?: Target }>();
  useEffect(() => {
    if (!reveal) return;
    const row = [...(tree.current?.querySelectorAll<HTMLElement>(".tree-row") ?? [])]
      .find((item) => item.dataset.key === reveal.key);
    row?.scrollIntoView({ block: "nearest" });
    setFocusKey(reveal.key);
  }, [reveal]);
  const term = search.trim().toLocaleLowerCase();
  const selected = targetKey({ ...selection, interface: undefined });
  const focusedTarget = focused?.grouping === grouping ? focused.target : undefined;
  const catalog = useMemo(() => connectionTree(destinations, applications, grouping),
    [destinations, applications, grouping]);
  const connections = useMemo(() => visibleConnections(catalog, expanded, term, [selection, focusedTarget]),
    [catalog, expanded, term, selection, focusedTarget]);
  const isOpen = (key: string) => Boolean(term) || expanded.has(key);
  const names = interfaces.filter((name) => name.toLocaleLowerCase().includes(term));
  const nodes: Node[] = [];
  if (networkSource) {
    const label = networkLabel || (networkSource.startsWith("Custom:") ? "Custom adapters" : networkSource);
    if (label.toLocaleLowerCase().includes(term)) {
      const target: Target = { kind: "interface", name: networkSource };
      nodes.push({ target, key: targetKey(target), parent: null, level: 1, children: false,
        label, icon: "adapter", bytes: interfaceTotals[networkSource] });
    }
  }
  if (names.length) {
    nodes.push({ key: "interfaces", parent: null, level: 1, children: true, label: "Interfaces", icon: "adapter" });
    if (isOpen("interfaces")) {
      for (const name of names) {
        const target: Target = { kind: "interface", name };
        nodes.push({ target, key: targetKey(target), parent: "interfaces", level: 2, children: false, label: name, icon: "adapter",
          bytes: Object.hasOwn(interfaceTotals, name) ? interfaceTotals[name] : undefined });
      }
    }
  }
  nodes.push(...connections);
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
            <span className="sr-only">Search applications, domains, IP addresses, countries, and interfaces</span>
            <input type="search" name="tree-search" autoComplete="off" spellCheck={false}
              placeholder="Search…" value={search}
              onChange={(event) => onSearch(event.target.value)} />
          </label>
        </div>
        <h2 className="sr-only" id="tree-title">Connections and interfaces</h2>
      </div>
      <p className="sr-only" id="tree-help">Use arrow keys to move or expand. Press Enter or Space to select.</p>
      <div className="tree-scroll" ref={tree} role="tree" aria-labelledby="tree-title" aria-describedby="tree-help"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined);
        }}
        data-large-list={nodes.length > 50 ? "" : undefined}>
        {nodes.map((node, index) => {
          const { label, detail, icon, bytes } = node;
          const usage = bytes && usageBytes(bytes.received === null && bytes.sent === null ? null : volume(bytes).toString());
          const counts = bytes && `Received ${exactBytes(bytes.received)} · Sent ${exactBytes(bytes.sent)}`;
          const inspection = [label, detail !== label ? detail : undefined, counts].filter(Boolean).join("\n");
          return (
            <div key={node.key} data-key={node.key} className={`tree-row level-${node.level}${node.key === "all" ? " tree-root" : ""}`}
              role="treeitem" aria-label={inspection} title={inspection} aria-level={node.level} aria-selected={node.target ? node.key === selected : undefined}
              aria-expanded={node.children ? isOpen(node.key) : undefined}
              tabIndex={node.key === tabKey ? 0 : -1} onFocus={() => {
                setFocusKey(node.key);
                setFocused({ grouping, target: node.target });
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
              <TrafficIcon target={icon === "app" || icon === "country" ? node.target : undefined} fallback={icon} />
              <span className="traffic-label" translate={node.target && node.target.kind !== "all" ? "no" : undefined}>
                <span className="tree-label">{label}</span>
                {detail && icon === "country" && <span className="country-code" aria-hidden="true">{detail}</span>}
              </span>
              {usage && <span className="tree-usage" aria-hidden="true">{usage}</span>}
              {counts && <span className="tree-inspection" aria-hidden="true">
                {detail && detail !== label && <span>{detail}</span>}
                <span>{counts}</span>
              </span>}
            </div>
          );
        })}
      </div>
      {((term && connections.length === 1) || (!term && !connections[0].children)) && names.length === 0 && (
        <p className="tree-empty" role="status">{term ? "No matching traffic sources." : "No connections in this interval."}</p>
      )}
      {footer}
    </aside>
  );
}

export function TrafficIcon({ target, fallback }: { target?: Target; fallback: string }) {
  const app = target?.kind === "group" ? target.application
    : target?.kind === "app" || target?.kind === "endpoint" ? target : undefined;
  if (target?.kind === "group" && target.group.kind === "country" && fallback === "country") {
    const code = target.group.value;
    if (code && /^[A-Z]{2}$/.test(code)) {
      const flag = String.fromCodePoint(...[...code].map(letter => 0x1f1e6 + letter.charCodeAt(0) - 65));
      return <span className="icon country-flag" aria-hidden="true">{flag}</span>;
    }
  }
  const icon = app?.appLabel?.icon;
  return icon ? <img className="icon app-icon" src={icon} width={15} height={15} alt="" /> : <Icon name={fallback} />;
}

const shapes: Record<string, ReactNode> = {
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M15 6V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h1" /></>,
  play: <path d="m8 5 11 7-11 7Z" fill="currentColor" />,
  pause: <path d="M9 6v12m6-12v12" strokeWidth="2.5" />,
  pulse: <path d="M2 12h5l3-7 4 14 3-7h5" />,
  "area-chart": <path d="M3 19v-5l5-5 4 3 5-7 4 3v11Z" fill="currentColor" fillOpacity=".25" />,
  "stacked-chart": <path d="M3 11h4v8H3zm7-6h4v14h-4zm7 3h4v11h-4zM3 15h4m3-4h4m3 3h4" />,
  search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4 4" /></>,
  down: <path d="m7 10 5 5 5-5" />,
  left: <path d="m14 7-5 5 5 5" />,
  minus: <path d="M6 12h12" />,
  plus: <path d="M6 12h12m-6-6v12" />,
  right: <path d="m10 7 5 5-5 5" />,
  app: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M4 9h16" /></>,
  server: <><rect x="3" y="4" width="18" height="7" rx="1.5" /><rect x="3" y="13" width="18" height="7" rx="1.5" /><path d="M6 7.5h1m-1 9h1" /></>,
  country: <path d="M5 21V4m0 1c5-5 9 4 14 0v10c-5 4-9-5-14 0" />,
  adapter: <><rect x="4" y="6" width="16" height="12" rx="2" /><path d="M8 10v3m4-3v3m4-3v3" /></>,
  endpoint: <><circle cx="12" cy="12" r="4" /><path d="M12 2v4m0 12v4M2 12h4m12 0h4" /></>,
  network: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z" /></>,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
  grouping: <path d="M2 13h3v5H2zm5-4h3v9H7zm5-4h3v13h-3zm5 6h3v7h-3z" />,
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
