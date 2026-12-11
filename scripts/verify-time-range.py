#!/usr/bin/env python3
"""Exercise ClearWire's release webview and SQLite reads with a synthetic recording."""
import argparse
import base64
from datetime import datetime
import os
from pathlib import Path
import runpy
import sqlite3
import subprocess
import tempfile
import time
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
TOOLS = runpy.run_path(str(ROOT / "scripts/history-performance.py"))
BINARY = ROOT / "desktop/src-tauri/target/release/traffic-monitor-desktop"
OUTPUT = ROOT / "target/time-range-review"
START = 1796216400  # 13:00 UTC.
END = START + 3600
FIXTURE_ZONE = "Asia/Tokyo"
DETAIL = (START + 600, START + 1500)
INSERT = "INSERT INTO app_usage VALUES (?, ?, ?, ?, ?)"
ROWS = [
    (240, "App A", "192.0.2.10:443", 1400, 400),
    (650, "App A", "192.0.2.10:443", 600, 100),
    (1500, "App A", "192.0.2.10:443", 1000, 500),
    (120, "App B", "192.0.2.20:443", 1800, 900),
    (1000, "App B", "192.0.2.20:443", 200, 300),
    (2400, "App B", "192.0.2.20:443", 2000, 800),
    (500, None, "192.0.2.30:443", 130, 40),
    (1450, None, "192.0.2.30:443", 20, 10),
]


def clock(app, seconds):
    app.js("window.fixtureNow = arguments[0] * 1000; Date.now = () => window.fixtureNow;", seconds)


def bounds(app, start, end):
    app.wait(f"document.querySelector('.active-period dl')?.title === '[{start}, {end})'")


def totals(app, sent, received):
    app.wait(f"""JSON.stringify(['sent', 'received'].map(key => +document.querySelector(
        '.total-card.' + key + ' .total-exact')?.textContent.replace(/[^\\d]/g, ''))) === '[{sent},{received}]'""")


def tree(app, label, action="select"):
    result = app.js("""
        const row = [...document.querySelectorAll('.tree-row')].find(row => row.querySelector('.tree-label').textContent === arguments[0]);
        const control = arguments[1] === 'expand' ? row?.querySelector('[data-toggle]') : row;
        control?.click();
        return !!control;
    """, label, action)
    assert result, label


def grouping(app, name):
    app.js("""
        const trigger = document.querySelector('.grouping-trigger');
        trigger.click();
        document.querySelector('#connection-grouping:popover-open button[data-grouping="' + arguments[0] + '"]').click();
    """, name)


def snapshot(app):
    return app.js(r"""
        const parent = ['sent', 'received'].map(key => +document.querySelector('.source-totals .' + key + ' dd').title.replace(/[^\d]/g, ''));
        const values = text => [...text.matchAll(/(?:Received|Sent) ([\d,]+)\s*B/g)].map(m => +m[1].replaceAll(',', ''));
        const rows = Object.fromEntries([...document.querySelectorAll('.tree-row .tree-usage')].map(usage => {
            const row = usage.closest('.tree-row');
            return [row.querySelector('.tree-label').textContent, values(row.title).reverse()];
        }));
        const rank = Object.fromEntries([...document.querySelectorAll('.ranking button')].map(row => [
            row.querySelector('.rank-name').textContent, values(row.querySelector('.rank-counts').textContent),
        ]));
        const handles = [...document.querySelectorAll('.navigator-handle')].map(el => +el.getAttribute('aria-valuenow'));
        const calendar = [...document.querySelectorAll('.calendar-column')].map(el => el.getAttribute('aria-label'));
        return { parent, rows, rank, handles, calendar };
    """)


def screenshot(app, name):
    app.js("document.activeElement.blur(); document.querySelector('.tree-scroll').scrollTop = 0; document.querySelector('.summary-panel').scrollTop = 0")
    app.js("const done = arguments[0]; requestAnimationFrame(() => requestAnimationFrame(() => done(true)));", async_=True)
    (OUTPUT / f"{name}.png").write_bytes(base64.b64decode(app.request("/screenshot")))


def theme(app, name):
    app.js("""localStorage.setItem('traffic-monitor.appearance', arguments[0]);
        window.dispatchEvent(new Event('storage'));""", name)
    app.wait(f"document.documentElement.dataset.appearance === '{name.lower()}'")


def geometry(app, selector):
    return app.js("""
        const box = document.querySelector(arguments[0]).getBoundingClientRect();
        return [box.left, box.top, box.width, box.height];
    """, selector)


def pointer_actions(app, actions):
    app.request("/actions", {"actions": [{"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": actions}]})


def pointer(app, x, y, end=None):
    actions = [{"type": "pointerMove", "x": round(x), "y": round(y)}, {"type": "pointerDown", "button": 0}]
    if end is not None:
        actions.append({"type": "pointerMove", "x": round(end), "y": round(y), "duration": 160})
    actions.append({"type": "pointerUp", "button": 0})
    pointer_actions(app, actions)


def drag_time(app, part, seconds):
    left, top, width, height = geometry(app, ".navigator-" + part)
    track_width = geometry(app, ".navigator-track")[2]
    span = app.js("const el = document.querySelector('.range-navigator'); return el.dataset.to - el.dataset.from;")
    x = left + width / 2
    pointer(app, x, top + height / 2, x + seconds * track_width / span)


def set_handle(app, part, value):
    # Resolve pixel rounding in pointer drags through the user's one-second keyboard adjustment.
    selector = ".navigator-handle." + part
    app.js("document.documentElement.dataset.input = 'keyboard'; document.querySelector(arguments[0]).focus()", selector)
    for _ in range(60):
        current = app.js("return +document.activeElement.getAttribute('aria-valuenow')")
        if current == value:
            break
        key = "\ue014" if value > current else "\ue012"  # Right / Left.
        actions = [{"type": "keyDown", "value": key}, {"type": "keyUp", "value": key}]
        app.request("/actions", {"actions": [{"type": "key", "id": "keys", "actions": actions}]})
    else:
        raise AssertionError((part, value, current))


def view(app, label):
    app.js("[...document.querySelectorAll('.traffic-view-controls button')].find(b => b.textContent === arguments[0]).click()", label)


def add(db, *rows):
    with sqlite3.connect(db) as writer:
        writer.executemany(INSERT, [(START + offset, *values) for offset, *values in rows])


def exercise(app, path):
    app.wait("document.querySelector('.navigator-handle.start')")
    app.wait("[...document.querySelectorAll('.tree-label')].some(el => el.textContent === 'App A')")
    theme(app, "Light")
    tree(app, "App A")
    totals(app, 1000, 3000)
    bounds(app, START, END)
    assert snapshot(app)["handles"] == [START, END]
    screenshot(app, "after-full-light")

    drag_time(app, "handle.start", 600)
    assert START + 560 <= snapshot(app)["handles"][0] <= START + 640
    drag_time(app, "handle.end", -2100)
    assert START + 1460 <= snapshot(app)["handles"][1] <= START + 1540
    set_handle(app, "start", DETAIL[0])
    set_handle(app, "end", DETAIL[1])
    bounds(app, *DETAIL)
    totals(app, 100, 600)
    expected = snapshot(app)
    assert expected["parent"] == [3050, 7150], expected
    assert expected["rows"] == {"All connections": [3050, 7150], "App A": [1000, 3000],
                                "App B": [2000, 4000], "Unattributed": [50, 150]}, expected
    assert expected["rank"]["App A"] == [100, 600] and expected["rank"]["App B"] == [300, 200], expected
    assert expected["handles"] == list(DETAIL), expected
    app.wait("document.activeElement.matches('.navigator-handle.end')")
    assert app.js("return document.querySelector('.navigator-handle.end').getAttribute('aria-valuetext').includes('22:25:00')")
    screenshot(app, "after-narrowed-light")
    print("Exact parent, tree, detail, ranking, exclusive boundary and focused handles passed", flush=True)

    app.js("[...document.querySelectorAll('.ranking button')].find(b => b.querySelector('.rank-name').textContent === 'App B').click()")
    totals(app, 300, 200)
    app.wait("document.querySelector('.tree-row[aria-selected=true] .tree-label').textContent === 'App B'")
    assert snapshot(app) == expected
    tree(app, "All connections")
    totals(app, 410, 820)
    for mode, label, parent_counts, detail_counts in (
        ("domain", "Unknown domain", [3050, 7150], [410, 820]),
        ("country", "Unknown country", [3050, 7150], [410, 820]),
        ("server", "192.0.2.10", [1000, 3000], [100, 600]),
    ):
        grouping(app, mode)
        assert snapshot(app)["rows"][label] == parent_counts
        tree(app, label)
        totals(app, *detail_counts)
        assert snapshot(app)["calendar"] == expected["calendar"]
    tree(app, "192.0.2.10", "expand")
    tree(app, "App A", "expand")
    assert snapshot(app)["rows"]["443 TCP"] == [1000, 3000]
    tree(app, "443 TCP")
    totals(app, 100, 600)
    assert snapshot(app)["handles"] == list(DETAIL)
    grouping(app, "application")
    tree(app, "App A")
    totals(app, 100, 600)
    drag_time(app, "band", 360)
    band = snapshot(app)["handles"]
    assert band[1] - band[0] == 900 and abs(band[0] - DETAIL[0] - 360) < 25, band
    bounds(app, *band)
    app.js("document.querySelectorAll('.calendar-column')[2].click()")
    bounds(app, START + 600, START + 900)
    assert snapshot(app)["handles"] == [START + 600, START + 900]
    screenshot(app, "after-calendar-detail-light")
    app.js("document.querySelector('[aria-label=\"Reset to full period\"]').click()")
    bounds(app, START, END)
    totals(app, 1000, 3000)

    chart = ".plot"
    left, top, width, height = geometry(app, chart)
    x, y = left + width * .4, top + height * .5
    pointer(app, x, y, x + 2)
    bounds(app, START, END)
    assert snapshot(app)["handles"] == [START, END]
    pointer(app, left + width * .4, top + height * .5, left + width * .15)
    app.wait("+document.querySelector('.navigator-handle.start').getAttribute('aria-valuenow') > 1796216400")
    narrowed = snapshot(app)["handles"]
    assert 500 < narrowed[0] - START < 580 and 1380 < narrowed[1] - START < 1500, narrowed
    bounds(app, *narrowed)
    view(app, "App Usage")
    app.wait("document.querySelector('.usage-plot') && document.querySelector('.bandwidth-summary .total-exact')")
    bounds(app, *narrowed)
    left, top, width, height = geometry(app, ".usage-plot")
    pointer(app, left + width * .8, top + height * .7, left + width * .1)
    app.wait(f"+document.querySelector('.navigator-handle.start').getAttribute('aria-valuenow') > {narrowed[0]}")
    narrowed = snapshot(app)["handles"]
    bounds(app, *narrowed)
    view(app, "Map")
    app.wait("document.querySelector('.destination-map') && !document.querySelector('.range-navigator')")
    bounds(app, *narrowed)
    view(app, "Speed")
    app.wait("document.querySelector('.plot')")
    bounds(app, *narrowed)
    assert snapshot(app)["handles"] == narrowed
    assert app.js("return document.querySelector('.tree-row[aria-selected=true] .tree-label').textContent === 'App A'")
    print("Both plot gestures, click inspection, band drag, calendar and group scope, and view preservation passed", flush=True)

    app.request("/window/rect", {"width": 700, "height": 600})
    app.wait("innerWidth === 700 && innerHeight === 600")
    theme(app, "Dark")
    assert app.js("return document.querySelector('.plot').offsetHeight > 150 && document.querySelectorAll('.navigator-handle').length === 2")
    screenshot(app, "after-narrowed-dark-compact")
    theme(app, "Light")
    screenshot(app, "after-narrowed-light-compact")

    # Return from the explicitly pinned fixture hour before exercising the rolling period.
    app.js("document.querySelector('[aria-label=\"Return to Current Period\"]').click()")
    bounds(app, END, END + 60)
    clock(app, START + 1800)
    app.wait("document.querySelector('.range-trigger').textContent.includes('This Hour')")
    app.js("document.querySelector('[aria-label=\"Reset to full period\"]').click()")
    bounds(app, START, START + 1800)
    totals(app, 1000, 3000)
    add(path, (1810, "App A", "192.0.2.10:443", 11, 7))
    clock(app, START + 1820)
    bounds(app, START, START + 1820)
    totals(app, 1007, 3011)
    left, top, width, height = geometry(app, ".navigator-handle.start")
    x, y = round(left + width / 2), round(top + height / 2)
    end_x = round(x + 900 * geometry(app, ".navigator-track")[2] / 1820)
    pointer_actions(app, [{"type": "pointerMove", "x": x, "y": y}, {"type": "pointerDown", "button": 0},
                          {"type": "pointerMove", "x": end_x, "y": y, "duration": 160}])
    live = snapshot(app)["handles"]
    assert live[0] > START and live[1] == START + 1820, live
    clock(app, START + 1840)
    bounds(app, START, START + 1840)
    assert snapshot(app)["handles"] == live
    pointer_actions(app, [{"type": "pointerUp", "button": 0}])
    bounds(app, live[0] + 20, live[1] + 20)
    app.js("document.querySelector('[aria-label=\"Pause graph\"]').click()")
    clock(app, START + 1860)
    app.wait("+document.querySelector('.range-navigator').dataset.to === 1796218260")
    bounds(app, live[0] + 20, live[1] + 20)
    app.js("document.querySelector('[aria-label=\"Play graph\"]').click()")
    bounds(app, live[0] + 40, live[1] + 40)
    drag_time(app, "handle.end", -120)
    pinned = snapshot(app)["handles"]
    assert pinned[1] < START + 1800, pinned
    bounds(app, *pinned)
    totals(app, 500, 1000)
    add(path, (1501, "App A", "192.0.2.10:443", 13, 17), (1870, "App A", "192.0.2.10:443", 31, 37))
    clock(app, START + 1880)
    totals(app, 517, 1013)
    bounds(app, *pinned)
    assert snapshot(app)["handles"] == pinned
    clock(app, END + 60)
    app.wait("document.querySelector('.range-trigger').textContent.includes('This Hour') && "
             "document.querySelector('.source-totals .sent dd').textContent === '—'")
    bounds(app, *pinned)
    assert snapshot(app)["handles"] == pinned
    app.js("document.querySelector('[aria-label=\"Reset to full period\"]').click()")
    bounds(app, END, END + 60)
    app.js("document.querySelector('[aria-label=\"Zoom Out to Day\"]').click()")
    day_start = int(datetime.fromtimestamp(END, ZoneInfo(FIXTURE_ZONE)).replace(
        hour=0, minute=0, second=0).timestamp())
    bounds(app, day_start, END + 60)
    assert snapshot(app)["handles"] == [day_start, END + 60]
    app.js("document.querySelector('[aria-label=\"Zoom In to Hour\"]').click()")
    bounds(app, END, END + 60)
    assert snapshot(app)["handles"] == [END, END + 60]
    print("Live following, refresh during drag, pause/play, pinning through writes and hour rollover passed", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before-binary", type=Path, help="Pre-change release executable for a matching screenshot")
    parser.add_argument("--before-only", action="store_true")
    args = parser.parse_args()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="clearwire-time-range-") as temporary:
        work = Path(temporary)
        db = work / "state/traffic-monitor/usage.sqlite3"
        db.parent.mkdir(parents=True)
        with sqlite3.connect(db) as writer:
            writer.execute("PRAGMA journal_mode=WAL")
            writer.executescript(TOOLS["SCHEMA"])
            writer.execute("ALTER TABLE interface_usage ADD COLUMN link_class TEXT")
            writer.execute("INSERT INTO interface_usage VALUES (?, 'fixture0', 10000, 20000, '/ethernet')", (START + 700,))
        add(db, *ROWS)
        config = work / "config/io.traffic-monitor.desktop"
        config.mkdir(parents=True)
        (config / "panel-indicator").write_text("off\nboth\nRecorded applications\n")
        env = os.environ | {f"XDG_{name.upper()}_HOME": str(work / name) for name in ("state", "data", "config", "cache")}
        env.update(TZ=FIXTURE_ZONE, TAURI_AUTOMATION="true", TAURI_WEBVIEW_AUTOMATION="true", GDK_BACKEND="x11", GSETTINGS_BACKEND="memory",
                   WEBKIT_DISABLE_DMABUF_RENDERER="1", TMPDIR=temporary)
        port = 18839
        driver = subprocess.Popen(["WebKitWebDriver", "--host=127.0.0.1", f"--port={port}"], env=env)
        time.sleep(.4)

        def run(binary, before=False):
            app = TOOLS["Desktop"](port, binary)
            try:
                session = app.request("/session", {"capabilities": {"alwaysMatch": {
                    "webkitgtk:browserOptions": {"binary": str(binary), "args": []}}}})
                app.session = "/session/" + session["sessionId"]
                app.wait("document.querySelector('.range-trigger')")
                app.request("/window/rect", {"width": 1280, "height": 800})
                clock(app, END + 60)
                app.wait(f"+document.querySelector('.plot')?.dataset.from === {END}")
                app.js("document.querySelector('[aria-label=\"Previous Period\"]').click()")
                bounds(app, START, END)
                if before:
                    theme(app, "Light")
                    tree(app, "App A")
                    totals(app, 1000, 3000)
                    screenshot(app, "before-full-light")
                    app.js("document.querySelectorAll('.calendar-column')[2].click()")
                    bounds(app, START + 600, START + 900)
                    screenshot(app, "before-calendar-detail-light")
                else:
                    exercise(app, db)
            finally:
                app.close()

        try:
            if args.before_binary:
                run(args.before_binary.resolve(), before=True)
            if not args.before_only:
                run(BINARY)
        finally:
            driver.terminate()
            driver.wait()


if __name__ == "__main__":
    main()
