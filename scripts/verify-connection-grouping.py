#!/usr/bin/env python3
"""Verify the production desktop with synthetic history, hosts, and country data."""
import base64
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import runpy
import shutil
import sqlite3
import statistics
import subprocess
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
PERF = runpy.run_path(str(ROOT / "scripts/history-performance.py"))
BINARY = ROOT / "desktop/src-tauri/target/release/traffic-monitor-desktop"
OUTPUT = ROOT / "target/connection-grouping-review"
START = 1796216400  # 13:00 UTC with the fixture desktop set to UTC.
END = START + 30
DATA = [
    (1, "Twin", "/opt/fixture/alpha", "192.0.2.10:443", 6, 101, 11),
    (3, "Twin", "/opt/fixture/alpha", "192.0.2.10:443", 17, 202, 22),
    (5, "Twin", "/opt/fixture/beta", "192.0.2.10:443", 6, 303, 33),
    (7, "Twin", "/opt/fixture/alpha", "192.0.2.11:80", 6, 404, 44),
    (9, "Fetcher", None, "192.0.2.12:80", 6, 505, None),
    (11, "Fetcher", None, "10.0.0.9:53", 17, 606, 66),
    (13, "Fetcher", None, "[fe80::1%4]:53", 17, 707, 77),
    (15, None, None, "192.0.2.13:80", 6, 808, 88),
    (17, "Twin", "/opt/fixture/alpha", "192.0.2.14:443", 6, 909, 99),
]
INSERT = """INSERT INTO app_usage
            (sampled_at, app, executable, remote, transport, received, sent)
            VALUES (?, ?, ?, ?, ?, ?, ?)"""
HOSTS = """127.0.0.1 localhost
192.0.2.10 shared.example.org
192.0.2.11 second.example.org
192.0.2.12 ambiguous.example.org alias.example.org
192.0.2.14 shared.example.org
"""
ROOT_TOTAL = (4545, 440)
ALPHA_SHARED = (1212, 132)
ALL_ALPHA = (1616, 176)


def sql_totals(path, clause="1", start=START, end=END):
    with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as db:
        return db.execute(f"""SELECT SUM(received), SUM(sent) FROM app_usage
                              WHERE sampled_at >= ? AND sampled_at < ? AND ({clause})""", (start, end)).fetchone()


def exact(app, start, end):
    app.js("document.querySelector('.range-trigger').click()")
    app.wait("document.querySelector('#time-range').matches(':popover-open')")
    app.js("""
        const fmt = t => new Date(t * 1000).toISOString().slice(0, 19).replace('T', ' ');
        document.querySelector('#period-from').value = fmt(arguments[0]);
        document.querySelector('#period-to').value = fmt(arguments[1]);
        document.querySelector('.range-form').requestSubmit();
    """, start, end)
    app.wait(f"document.querySelector('.active-period dl')?.title === '[{start}, {end})'")


def group(app, name):
    app.js("""
        const trigger = document.querySelector('.grouping-trigger');
        trigger.click();
        document.querySelector('#connection-grouping:popover-open button[data-grouping="' + arguments[0] + '"]').click();
    """, name)


def click(app, label, level, detail="", selector="", parent=""):
    result = app.js("""
        const [label, level, detail, selector, parent] = arguments;
        const row = [...document.querySelectorAll('.tree-row.level-' + level)].find(row => {
          let ancestor = row.previousElementSibling;
          while (ancestor && +ancestor.getAttribute('aria-level') >= level) ancestor = ancestor.previousElementSibling;
          return row.querySelector('.tree-label').textContent === label && row.title.includes(detail)
            && (!parent || ancestor?.querySelector('.tree-label').textContent === parent);
        });
        const control = selector ? row?.querySelector(selector) : row;
        control?.click();
        return !!control;
    """, label, level, detail, selector, parent)
    assert result, (label, level, detail, selector)


def summary(app, expected):
    app.wait(f"""(() => {{
        const number = element => +(element?.textContent.match(/[0-9,.]+/)?.[0] ?? 'NaN').replaceAll(',', '');
        return ['received', 'sent'].map(key => number(document.querySelector('.total-card.' + key +
          ' .total-exact') ?? document.querySelector('.total-card.' + key + ' .total-amount')))
          .join() === '{expected[0]},{expected[1]}';
    }})()""")


def open_rows(app):
    for level in (2, 3):
        app.js("""
            document.querySelectorAll('.tree-row.level-' + arguments[0] + '[aria-expanded=false] [data-toggle]')
              .forEach(control => control.click());
        """, level)


def validate_tree(app):
    rows = app.js(r"""
        return [...document.querySelectorAll('.tree-row[aria-label*="Received"]')].map(row => {
          const values = row.title.match(/Received ([\d,]+|Unavailable).*Sent ([\d,]+|Unavailable)/);
          return [Number(row.getAttribute('aria-level')), row.querySelector('.tree-label').textContent,
            ...values.slice(1).map(value => value === 'Unavailable' ? null : +value.replaceAll(',', ''))];
        });
    """)
    assert rows[0] == [1, "All connections", *ROOT_TOTAL], rows
    for index, (level, label, received, sent) in enumerate(rows):
        children = []
        for child in rows[index + 1:]:
            if child[0] <= level:
                break
            if child[0] == level + 1:
                children.append(child)
        if children:
            for column, expected in [(2, received), (3, sent)]:
                measured = [child[column] for child in children if child[column] is not None]
                assert (sum(measured) if measured else None) == expected, (label, children)
    return rows


def capture(app, name):
    app.js("document.activeElement.blur(); document.querySelector('.tree-scroll').scrollTop=0")
    app.js("const done=arguments[0]; requestAnimationFrame(() => requestAnimationFrame(() => done(true)));", async_=True)
    (OUTPUT / (name + ".png")).write_bytes(base64.b64decode(app.request("/screenshot")))


def buckets(app, target):
    def request(app_usage):
        return app.js("""
            const [period, target, appUsageSpan, done] = arguments;
            window.__TAURI_INTERNALS__.invoke('read_history', {
              path: null, period, target, calendar: [period], appUsageSpan,
            }).then(done, error => done({error}));
        """, {"from": START, "to": END}, target, 300 if app_usage else None, async_=True)
    def totals(rows):
        return tuple(sum(int(row[key] or 0) for row in rows) for key in ("received", "sent"))

    speed = request(False)
    usage = request(True)
    assert "error" not in speed and "error" not in usage, (speed, usage)
    return totals(speed["buckets"]), totals([b for s in usage["appUsage"] for b in s["buckets"]]), totals(speed["calendar"])


def inspect_map(app, expected):
    app.js("[...document.querySelectorAll('.traffic-view-controls button')].find(b=>b.textContent==='Map').click()")
    app.js("document.querySelector('.map-destinations-trigger').click()")
    app.wait("""document.querySelector('[aria-label="Plotted traffic"] .map-counts')""")
    counts = app.js("""
        return ['Plotted traffic', 'Unplotted traffic'].map(label =>
          ['received', 'sent'].map(key => +(document.querySelector('[aria-label="' + label +
            '"] .' + key + ' dd')?.textContent.match(/[0-9,]+/)?.[0].replaceAll(',', '') ?? 0)));
    """)
    assert tuple(map(sum, zip(*counts))) == expected, counts
    assert counts[1][0] > 0, counts
    app.js("document.querySelector('#map-destinations').hidePopover()")
    return counts


def exercise(app, db):
    app.request("/window/rect", {"width": 1040, "height": 720})
    app.wait("innerWidth === 1040 && innerHeight === 720")
    exact(app, START, END)
    assert sql_totals(db) == ROOT_TOTAL
    app.wait("document.querySelectorAll('.tree-row .app-icon').length === 2")
    for grouping in ("application", "domain"):
        group(app, grouping)
        open_rows(app)
        rows = validate_tree(app)
        capture(app, grouping)
        print(grouping, "partitioned rows", len(rows), "root", ROOT_TOTAL, flush=True)
    assert [2, "Unknown domain", 2626, 231] in rows
    click(app, "All connections", 1)
    summary(app, ROOT_TOTAL)
    click(app, "shared.example.org", 2)
    summary(app, (1515, 165))
    click(app, "Twin", 3, "/opt/fixture/alpha")
    summary(app, ALPHA_SHARED)
    assert app.js("return document.querySelector('.summary-name span').textContent") == "shared.example.org › Twin"
    expected = sql_totals(db, "executable = '/opt/fixture/alpha' AND remote IN ('192.0.2.10:443','192.0.2.14:443')")
    assert expected == ALPHA_SHARED
    target = {"kind": "group", "group": {"kind": "domain", "value": "shared.example.org"},
              "application": {"app": "exe:/opt/fixture/alpha"}}
    assert buckets(app, target) == (expected,) * 3
    app.js("[...document.querySelectorAll('.traffic-view-controls button')].find(b=>b.textContent==='App Usage').click()")
    app.wait("document.querySelector('.usage-plot svg path')")
    capture(app, "domain-scoped")
    print("Scoped graph, stack, calendar, Summary and SQL", expected, "Map plotted/unplotted", inspect_map(app, expected), flush=True)
    group(app, "application")
    summary(app, expected)
    click(app, "Twin", 2, "/opt/fixture/alpha")
    summary(app, ALL_ALPHA)
    assert sql_totals(db, "executable='/opt/fixture/alpha'") == ALL_ALPHA
    group(app, "domain")
    summary(app, ROOT_TOTAL)
    assert app.js("return document.querySelector('.tree-row[aria-selected=true] .tree-label').textContent") == "All connections"

    for grouping in ("server", "country"):
        group(app, grouping)
        open_rows(app)
        rows = validate_tree(app)
        print(grouping, "partitioned rows", len(rows), "root", ROOT_TOTAL, flush=True)
        capture(app, grouping)
    click(app, "Germany", 2)
    summary(app, (606, 66))
    click(app, "Twin", 3, "/opt/fixture/alpha", parent="Germany")
    summary(app, (303, 33))
    click(app, "192.0.2.10:443 UDP", 4)
    summary(app, (202, 22))
    group(app, "server")
    summary(app, (202, 22))
    app.wait("document.querySelector('.traffic-view-controls button[aria-pressed=true]').textContent === 'Map'")
    app.wait(f"document.querySelector('.active-period dl')?.title === '[{START}, {END})'")
    assert app.js("return document.querySelector('.tree-row[aria-selected=true] .tree-label').textContent") == "443 UDP"
    click(app, "443 TCP", 4, "192.0.2.10:443")
    summary(app, (101, 11))
    group(app, "application")
    summary(app, (101, 11))
    click(app, "All connections", 1)
    summary(app, ROOT_TOTAL)
    group(app, "country")
    click(app, "Local network", 2, selector="[data-toggle]")
    app.js("""
        const row = [...document.querySelectorAll('.tree-row.level-2')].find(r=>r.title.startsWith('Local network'));
        row.focus();
        row.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}));
    """)
    app.wait("document.activeElement.getAttribute('aria-expanded') === 'true'")
    app.js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}))")
    app.wait("document.activeElement.querySelector('.tree-label')?.textContent === 'Fetcher'")
    focus = app.js("return document.activeElement.dataset.key")
    scroll = app.js("return document.querySelector('.tree-scroll').scrollTop")
    time.sleep(1.4)
    assert app.js("return [document.activeElement.dataset.key, document.querySelector('.tree-scroll').scrollTop]") == [focus, scroll]
    def search(query):
        app.js("""
            const input=document.querySelector('input[type=search]');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, arguments[0]);
            input.dispatchEvent(new Event('input',{bubbles:true}));
        """, query)
    search("fe80::1%4")
    app.wait("[...document.querySelectorAll('.tree-row.level-4')].map(r=>r.querySelector('.tree-label').textContent).join() === '[fe80::1%4]:53 UDP'")
    group(app, "server")
    app.wait("document.querySelector('input[type=search]').value === 'fe80::1%4'")
    search("")
    group(app, "country")
    app.wait("[...document.querySelectorAll('.tree-row.level-2')].find(r=>r.title.startsWith('Local network')).getAttribute('aria-expanded') === 'true'")
    app.request("/window/rect", {"width": 700, "height": 600})
    app.wait("innerWidth === 700 && innerHeight === 600")
    assert app.js("const tree=document.querySelector('.tree-scroll');return tree.scrollWidth===tree.clientWidth")
    app.js("localStorage.setItem('traffic-monitor.appearance','Light'); location.reload()")
    app.wait("document.documentElement.dataset.appearance === 'light' && document.querySelector('#connection-grouping [data-grouping=country]')?.getAttribute('aria-pressed') === 'true'")
    exact(app, START, END)
    open_rows(app)
    assert app.js("const row=document.querySelector('.tree-root .tree-label');return row.scrollWidth===row.clientWidth")
    click(app, "Unknown country", 2, selector="[data-toggle]")
    capture(app, "country-compact")

    # Historical calendar parent, live rolling commits, and a late commit inside fixed bounds.
    group(app, "domain")
    app.js("""
        window.clock = arguments[0] * 1000;
        Date.now = () => window.clock;
        document.querySelector('.range-trigger').click();
    """, START + 500)
    app.wait("document.querySelector('#time-range').matches(':popover-open')")
    app.js("[...document.querySelectorAll('.range-presets button')].find(b=>b.textContent==='Last Hour').click()")
    summary(app, ROOT_TOTAL)
    click(app, "shared.example.org", 2)
    summary(app, (1515, 165))
    app.wait("document.querySelectorAll('.calendar-column')[0].getAttribute('aria-label').includes('1,515')")
    app.js("document.querySelectorAll('.calendar-column')[0].click()")
    app.wait("document.querySelectorAll('.calendar-column')[0].getAttribute('aria-pressed') === 'true'")
    app.wait(f"document.querySelector('.active-period dl')?.title === '[{START}, {START + 300})'")
    with sqlite3.connect(db) as writer:
        writer.execute(INSERT, (START + 20, *DATA[0][1:5], 17, 7))
        writer.execute(INSERT, (START + 530, *DATA[0][1:5], 43, 3))
    summary(app, (1532, 172))
    app.js("window.clock += 60000")
    app.wait(f"document.querySelector('.active-period dl')?.title === '[{START}, {START + 300})'")
    summary(app, (1532, 172))
    app.js("document.querySelectorAll('.calendar-column')[0].click()")
    summary(app, (1575, 175))
    click(app, "shared.example.org", 2, selector="[data-toggle]")
    if not app.js("return document.activeElement.getAttribute('aria-expanded') === 'true'"):
        app.js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))")
    app.wait("document.activeElement.getAttribute('aria-expanded') === 'true'")
    with sqlite3.connect(db) as writer:
        writer.execute(INSERT, (START + 540, *DATA[0][1:5], 2, 1))
    summary(app, (1577, 176))
    app.wait("document.activeElement.getAttribute('aria-selected') === 'true' && document.activeElement.getAttribute('aria-expanded') === 'true'")
    print("Keyboard, search, scoped TCP/UDP, calendar drill-down, fixed and rolling commits passed", flush=True)
    group(app, "country")


def long_history(app, path):
    end = START - 3600
    fixture = path.with_name("long.sqlite3")
    start = PERF["fixture"](fixture, end)
    with sqlite3.connect(fixture) as connection:
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("INSERT INTO app_usage VALUES (?, 'writer-test', '192.0.2.250:9000', 73, 19)", (end - 1,))
        connection.commit()
        with sqlite3.connect(path) as destination:
            connection.backup(destination)
    app.js("[...document.querySelectorAll('.traffic-view-controls button')].find(b=>b.textContent==='Speed').click()")
    click(app, "All connections", 1)
    exact(app, start, end)
    stop = threading.Event()

    def timings():
        samples = []
        for _ in range(4):
            for mode, label in (("server", "192.0.2.1"), ("application", "app-001")):
                change = app.measure(f"""
                    document.querySelector('.grouping-trigger').click();
                    document.querySelector('#connection-grouping:popover-open [data-grouping={mode}]').click();
                """, f"""[...document.querySelectorAll('.tree-row.level-2')].some(r=>r.querySelector('.tree-label').textContent==='{label}')""")
                expansion = app.measure(f"""
                    const row=[...document.querySelectorAll('.tree-row.level-2')].find(r=>r.querySelector('.tree-label').textContent==='{label}');
                    if (row.getAttribute('aria-expanded') === 'true') row.querySelector('[data-toggle]').click();
                    row.querySelector('[data-toggle]').click();
                """, f"""[...document.querySelectorAll('.tree-row.level-2')].find(r=>r.querySelector('.tree-label').textContent==='{label}')
                         ?.getAttribute('aria-expanded') === 'true'""")
                assert isinstance(change, (float, int)) and isinstance(expansion, (float, int)), (change, expansion)
                samples.append((change, expansion))
        return [round(statistics.median(column), 1) for column in zip(*samples)]

    print("Long-history switch / expand median ms", timings(), flush=True)
    with ThreadPoolExecutor() as pool:
        writer = pool.submit(PERF["write_samples"], path, stop)
        try:
            times = timings()
        finally:
            stop.set()
        commits = writer.result()
    assert commits
    print("Long-history switch / expand median ms with writer", times, "commits", len(commits), flush=True)


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="traffic-grouping-") as temporary:
        work = Path(temporary)
        db = work / "state/traffic-monitor/usage.sqlite3"
        db.parent.mkdir(parents=True)
        with sqlite3.connect(db) as connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.executescript(PERF["SCHEMA"])
            connection.execute("ALTER TABLE app_usage ADD COLUMN executable TEXT")
            connection.execute("ALTER TABLE app_usage ADD COLUMN transport INTEGER")
            connection.executemany(INSERT, [(START + offset, *rest) for offset, *rest in DATA])
            connection.execute("ALTER TABLE interface_usage ADD COLUMN link_class TEXT")
            connection.execute("INSERT INTO interface_usage VALUES (?, 'fixture0', 10000, 20000, '/ethernet')", (START,))
        geo = work / "data/io.traffic-monitor.desktop"
        geo.mkdir(parents=True)
        (geo / "dbip-country-lite.csv").write_text("192.0.2.10,192.0.2.10,DE\n192.0.2.11,192.0.2.11,JP\n")
        launchers = work / "data/applications"
        launchers.mkdir()
        executables = work / "fixture"
        executables.mkdir()
        icon = executables / "icon.png"
        shutil.copyfile(ROOT / "desktop/src-tauri/icons/icon.png", icon)
        for name in ("alpha", "beta"):
            executable = executables / name
            executable.write_text("#!/bin/sh\nexit 0\n")
            executable.chmod(0o755)
            (launchers / f"fixture-{name}.desktop").write_text(
                f"[Desktop Entry]\nType=Application\nName=Twin\nExec=/opt/fixture/{name}\nIcon=/opt/fixture/icon.png\n")
        hosts = work / "hosts"
        hosts.write_text(HOSTS)
        env = os.environ | {f"XDG_{name.upper()}_HOME": str(work / name) for name in ("state", "data", "config", "cache")}
        env.update(TMPDIR=temporary, TZ="UTC", TAURI_AUTOMATION="true", TAURI_WEBVIEW_AUTOMATION="true",
                   GDK_BACKEND="x11", GSETTINGS_BACKEND="memory", WEBKIT_DISABLE_DMABUF_RENDERER="1")
        port = 18827
        driver = subprocess.Popen(["bwrap", "--ro-bind", "/", "/", "--bind", temporary, temporary,
                                   "--dev-bind", "/dev", "/dev", "--proc", "/proc",
                                   "--tmpfs", "/opt", "--ro-bind", str(executables), "/opt/fixture",
                                   "--ro-bind", str(hosts), "/etc/hosts", "/usr/bin/WebKitWebDriver",
                                   "--host=127.0.0.1", f"--port={port}"], env=env)
        app = PERF["Desktop"](port, BINARY)
        def open_desktop():
            session = app.request("/session", {"capabilities": {"alwaysMatch": {
                "webkitgtk:browserOptions": {"binary": str(BINARY), "args": []}}}})
            app.session = "/session/" + session["sessionId"]
            app.wait("document.querySelector('#connection-grouping')")

        try:
            time.sleep(.4)
            open_desktop()
            exercise(app, db)
            app.close()
            (geo / "dbip-country-lite.csv").unlink()
            open_desktop()
            app.wait("document.querySelector('#connection-grouping [data-grouping=country]').getAttribute('aria-pressed') === 'true'")
            exact(app, START, END)
            app.wait("""[...document.querySelectorAll('.tree-row.level-2 .tree-label')].map(row=>row.textContent)
                     .filter(label=>label!=='fixture0').sort().join() === 'Local network,Unknown country'""")
            print("Grouping persisted across launch; local and unknown country work without DB-IP", flush=True)
            long_history(app, db)
        finally:
            try:
                app.close()
            finally:
                driver.terminate()
                driver.wait()


if __name__ == "__main__":
    main()
