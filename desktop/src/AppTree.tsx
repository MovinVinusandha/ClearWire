import { useState, type KeyboardEvent, type ReactNode } from "react";
import { ALL, appName, byApplication, targetKey, targetName, type Destination, type Target } from "./history";

type Node = { target: Target; key: string; parent: string | null; level: number; children: boolean };
type Props = {
  destinations: Destination[];
  selection: Target;
  expanded: Set<string>;
  onToggle: (key: string) => void;
  onSelect: (target: Target) => void;
};

export function AppTree({ destinations, selection, expanded, onToggle, onSelect }: Props) {
  const [search, setSearch] = useState("");
  const [focusKey, setFocusKey] = useState("all");
  const term = search.trim().toLocaleLowerCase();
  const selected = targetKey(selection);
  const groups = byApplication(destinations);
  if (selection.kind !== "all" && !groups.has(selection.app)) groups.set(selection.app, []);

  const nodes: Node[] = [{ target: ALL, key: "all", parent: null, level: 1, children: true }];
  let matches = 0;
  for (const [name, rows] of groups) {
    const app: Target = { kind: "app", app: name };
    const key = targetKey(app);
    const remotes = rows.map((row) => row.remote);
    if (selection.kind === "endpoint" && selection.app === name && !remotes.includes(selection.remote)) {
      remotes.push(selection.remote);
    }
    const filtered = appName(name).toLocaleLowerCase().includes(term)
      ? remotes : remotes.filter((remote) => remote.toLocaleLowerCase().includes(term));
    if (term && !filtered.length && !appName(name).toLocaleLowerCase().includes(term)) continue;
    matches++;
    if (term || expanded.has("all")) {
      nodes.push({ target: app, key, parent: "all", level: 2, children: filtered.length > 0 });
      if (term || expanded.has(key)) {
        for (const remote of filtered) {
          const target: Target = { kind: "endpoint", app: name, remote };
          nodes.push({ target, key: targetKey(target), parent: key, level: 3, children: false });
        }
      }
    }
  }
  const tabKey = nodes.some((node) => node.key === focusKey) ? focusKey : "all";
  const isOpen = (key: string) => Boolean(term) || expanded.has(key);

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
        onSelect(node.target);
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
    <aside className="panel tree-panel" aria-labelledby="tree-title">
      <div className="pane-heading">
        <div className="pane-heading-row">
          <h2 id="tree-title">Applications</h2>
          <span className="count" aria-label={`${matches} matching applications`}>{matches}</span>
        </div>
        <label className="search">
          <Icon name="search" />
          <span className="sr-only">Search applications and endpoints</span>
          <input type="search" name="tree-search" autoComplete="off" spellCheck={false}
            placeholder="Search apps or endpoints…" value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
      </div>
      <p className="sr-only" id="tree-help">Use arrow keys to move or expand. Press Enter or Space to select.</p>
      <div className="tree-scroll" role="tree" aria-labelledby="tree-title" aria-describedby="tree-help"
        data-large-list={nodes.length > 50 ? "" : undefined}>
        {nodes.map((node, index) => (
          <div key={node.key} data-key={node.key} className={`tree-row level-${node.level}`}
            role="treeitem" aria-level={node.level} aria-selected={node.key === selected}
            aria-expanded={node.children ? isOpen(node.key) : undefined}
            tabIndex={node.key === tabKey ? 0 : -1} onFocus={() => setFocusKey(node.key)}
            onKeyDown={(event) => handleKey(event, node, index)}
            onClick={(event) => {
              event.currentTarget.focus();
              if (node.children && !term && (event.target as Element).closest("[data-toggle]")) {
                onToggle(node.key);
              } else {
                onSelect(node.target);
              }
            }}>
            <span className="tree-chevron" data-toggle={node.children ? "" : undefined} aria-hidden="true">
              {node.children && <Icon name={isOpen(node.key) ? "down" : "right"} />}
            </span>
            <Icon name={node.level === 1 ? "network" : node.level === 2 ? "app" : "endpoint"} />
            <span className="tree-label" title={targetName(node.target)} translate="no">{targetName(node.target)}</span>
          </div>
        ))}
      </div>
      {matches === 0 && <p className="tree-empty" role="status">{term ? "No matching applications or endpoints." : "No applications in this interval."}</p>}
    </aside>
  );
}

const shapes: Record<string, ReactNode> = {
  pulse: <path d="M2 12h5l3-7 4 14 3-7h5" />,
  search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4 4" /></>,
  down: <path d="m7 10 5 5 5-5" />,
  right: <path d="m10 7 5 5-5 5" />,
  app: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M4 9h16" /></>,
  endpoint: <><circle cx="12" cy="12" r="4" /><path d="M12 2v4m0 12v4M2 12h4m12 0h4" /></>,
  network: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z" /></>,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
  refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.7 8a7 7 0 0 1 11.5-2L20 9M4 15l2.8 3A7 7 0 0 0 18.3 16" /></>,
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
