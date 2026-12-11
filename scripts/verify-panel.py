#!/usr/bin/env python3
"""Compare the GNOME panel's D-Bus data with the release desktop calendar."""
from contextlib import closing
from datetime import datetime, timedelta
import fcntl
import os
from pathlib import Path
import runpy
import socket
import sqlite3
import subprocess
import tempfile
import time

from gi.repository import Gio, GLib

ROOT = Path(__file__).resolve().parents[1]
TOOLS = runpy.run_path(str(ROOT / "scripts/history-performance.py"))
RANGE = runpy.run_path(str(ROOT / "scripts/verify-time-range.py"))
BINARY = ROOT / "desktop/src-tauri/target/release/traffic-monitor-desktop"
NAME = "io.traffic_monitor.Panel"


def call(bus, method, args=None):
    return bus.call_sync(NAME, "/io/traffic_monitor/Panel", NAME, method, args,
                         None, Gio.DBusCallFlags.NO_AUTO_START, 2000).unpack()


def until(read, match):
    deadline = time.monotonic() + 10
    value = None
    while time.monotonic() < deadline:
        try:
            value = read()
            if match(value):
                return value
        except GLib.Error:
            pass
        time.sleep(.15)
    raise AssertionError(f"Unexpected fixture value {value!r}")


def sidebar(app):
    return app.js(r"""return ['sent', 'received'].map(key => {
        const title = document.querySelector('.source-totals .' + key + ' dd')?.title;
        return title ? +title.replace(/[^\d]/g, '') : null;
    });""")


def overview(bus, from_, to):
    end, graph, rows = call(bus, "ReadOverview", GLib.Variant("(a(xx))", ([(from_, to)],)))
    return end, graph, tuple(sum(int(row[index] or 0) for row in rows) for index in (1, 2))


def assert_panel(bus, app, from_, to, expected):
    assert tuple(until(lambda: sidebar(app), lambda value: tuple(value) == expected)) == expected
    assert overview(bus, from_, to)[2] == expected
    print(f"Both surfaces report {expected[0]:,} B sent and {expected[1]:,} B received.", flush=True)


def exercise(app, bus, db, hour, yesterday, today):
    app.wait("document.querySelector('.settings-trigger')")
    RANGE["clock"](app, hour + 900)
    until(lambda: sidebar(app), lambda value: value == [500, 1000])
    main_label = call(bus, "GetState")[-1]
    assert main_label == "Main interface" or main_label.startswith("Current ")
    assert app.js("return document.querySelector('.tree-row[aria-selected=true] .tree-label').textContent") == main_label
    app.wait("Array.from(document.querySelectorAll('.tree-label')).some(row => row.textContent === 'App B')")
    assert not app.js("return [...document.querySelectorAll('.tree-label')].some(row => row.textContent === 'Interfaces')")
    app.js("Array.from(document.querySelectorAll('.traffic-view-controls button')).find(button => button.textContent === 'App Usage').click()")
    app.wait("document.querySelector('#chart-title').textContent === 'App Usage' && document.querySelector('.chart-context').textContent.includes('All adapters')")
    assert call(bus, "GetState")[-1] == main_label
    RANGE["tree"](app, main_label)
    app.wait("document.querySelector('#chart-title').textContent === 'Speed'")
    app.js("Array.from(document.querySelectorAll('.traffic-view-controls button')).find(button => button.textContent === 'Speed').click()")
    app.js("document.querySelector('.settings-trigger').click()")
    original = app.request("/window")
    popup = until(lambda: [handle for handle in app.request("/window/handles") if handle != original], bool)[0]
    app.request("/window", {"handle": popup})
    app.wait("document.querySelector('select:has(option[value=custom]):enabled')")
    app.js("""const input = document.querySelector('select:has(option[value=custom])');
        input.value = 'Automatic traffic'; input.dispatchEvent(new Event('change', {bubbles: true}));""")
    until(lambda: call(bus, "GetState"), lambda state: state[-1] in ("Automatic traffic", "Wi-Fi + Ethernet", "Wi-Fi adapters", "Ethernet adapters") or state[-1].startswith("Current "))
    app.request("/window", {"handle": original})
    until(lambda: sidebar(app), lambda value: value == [900, 1800])
    assert not app.js("return [...document.querySelectorAll('.tree-label')].some(row => row.textContent === 'Interfaces')")
    app.request("/window", {"handle": popup})
    app.wait("document.querySelector('select:has(option[value=custom]):enabled')")
    app.js("""const input = document.querySelector('select:has(option[value=custom])');
        input.value = ''; input.dispatchEvent(new Event('change', {bubbles: true}));""")
    until(lambda: call(bus, "GetState"), lambda state: state[-1] == "")
    app.js("document.querySelector('[aria-label=\"Close Settings Window\"]').click()")
    app.request("/window", {"handle": original})
    until(lambda: sidebar(app), lambda value: value == [3050, 7150])
    main = app.request("/window")
    RANGE["tree"](app, "App A")
    app.js("document.querySelectorAll('.calendar-column')[0].click()")
    RANGE["bounds"](app, hour, hour + 300)
    RANGE["totals"](app, 100, 600)
    app.js("document.querySelector('[aria-label=\"Pause graph\"]').click()")
    app.js("document.querySelector('.settings-trigger').click()")
    settings = until(lambda: [handle for handle in app.request("/window/handles") if handle != main], bool)[0]
    app.request("/window", {"handle": settings})
    app.wait("document.querySelector('.panel-toggle input:not(:disabled)')")
    app.js("document.querySelector('.panel-toggle input').click()")

    with db.open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        until(lambda: call(bus, "GetState"), lambda state: state[0] and "0 B/s" in state[1])
        for mode, arrows in (("Upload only", "↗"), ("Download only", "↙"), ("Combined", ""), ("Both", "↗↙")):
            app.wait("document.querySelector('input[name=panel-display]:enabled')")
            app.js("""[...document.querySelectorAll('label')].find(label =>
                label.textContent.trim() === arguments[0]).querySelector('input').click();""", mode)
            until(lambda: call(bus, "GetState"), lambda state: "".join(c for c in state[1] if c in "↗↙") == arrows and "B/s" in state[1])
        app.js("document.querySelector('[aria-label=\"Close Settings Window\"]').click()")
        app.request("/window", {"handle": main})
        until(lambda: call(bus, "GetState"), lambda state: state[2:4] == ("hour", -1))
        assert_panel(bus, app, hour, hour + 900, (3050, 7150))
        app.js("document.querySelector('[aria-label=\"Zoom Out to Day\"]').click()")
        app.wait("document.querySelector('.range-trigger').textContent.includes('This Day')")
        app.js("document.querySelector('[aria-label=\"Previous Period\"]').click()")
        until(lambda: call(bus, "GetState"), lambda state: state[2:4] == ("day", yesterday))
        assert_panel(bus, app, yesterday, today, (1301, 1829))
        sample = int(time.time())
        with closing(sqlite3.connect(db)) as writer, writer:
            writer.execute("INSERT INTO app_usage VALUES (?, 'New transfer', '192.0.2.99:443', 9000000, 120000)", (sample,))
        end, graph, totals = until(lambda: overview(bus, yesterday, today),
                                   lambda frame: any(start <= sample < start + 5 and sent == "120000"
                                                     for start, sent, _ in frame[1]))
        assert totals == (1301, 1829)
        assert graph[-1][0] >= end - 10
        app.js("document.querySelector('.settings-trigger').click()")
        settings = until(lambda: [handle for handle in app.request("/window/handles") if handle != main], bool)[0]
        app.request("/window", {"handle": settings})
        app.wait("document.querySelector('select:has(option[value=custom]):enabled')")
        app.js("""const input = document.querySelector('select:has(option[value=custom])');
            input.value = 'custom'; input.dispatchEvent(new Event('change', {bubbles: true}));""")
        until(lambda: call(bus, "GetState"), lambda state: state[-1] == "Custom adapters")
        assert not app.js("return [...document.querySelectorAll('label')].some(label => label.textContent.trim() === 'fixture0')")
        for label in ("wireless0", "All Wi-Fi adapters", "All Ethernet adapters"):
            app.wait("document.querySelector('fieldset:has(select):not(:disabled)')")
            app.js("""[...document.querySelectorAll('label')].find(element =>
                element.textContent.trim() === arguments[0]).querySelector('input').click()""", label)
            app.wait("document.querySelector('fieldset:has(select):not(:disabled)')")
        with closing(sqlite3.connect(db)) as writer, writer:
            writer.execute("INSERT INTO interface_usage VALUES (?, 'wireless0', 1250, 250, 1250000000, '/wifi')",
                           (int(time.time()),))
        until(lambda: call(bus, "GetState"), lambda state: "200 B/s" in state[1] and "1 KB/s" in state[1])
        assert overview(bus, yesterday, today)[2] == (500, 3000)
        app.js("document.querySelector('[aria-label=\"Close Settings Window\"]').click()")
        app.request("/window", {"handle": main})
        app.wait("Array.from(document.querySelectorAll('.tree-label')).some(row => row.textContent === 'Interfaces')")
        RANGE["tree"](app, "Interfaces", "expand")
        labels = app.js("return [...document.querySelectorAll('.tree-label')].map(row => row.textContent)")
        assert "wireless0" in labels and "wired0" not in labels, labels
        RANGE["tree"](app, "wireless0")
        RANGE["totals"](app, 500, 3000)
        print("Interface source: measured 200 B/s sent, 1 KB/s received, and isolated historical totals.", flush=True)
    until(lambda: call(bus, "GetState"), lambda state: state[1] == "Recording stopped")
    print("The live edge updated independently of yesterday. Both rate directions and recorder stop passed.", flush=True)


def main():
    now = datetime.now()
    hour = int(now.replace(minute=0, second=0, microsecond=0).timestamp())
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    yesterday, today = int((midnight - timedelta(days=1)).timestamp()), int(midnight.timestamp())
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
    owned, = bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                           "NameHasOwner", GLib.Variant("(s)", (NAME,)), None, Gio.DBusCallFlags.NONE, 1000, None).unpack()
    if owned:
        raise SystemExit("Quit the running ClearWire desktop or use an isolated D-Bus session.")
    with tempfile.TemporaryDirectory(prefix="clearwire-panel-") as temporary:
        work = Path(temporary)
        db = work / "state/traffic-monitor/usage.sqlite3"
        db.parent.mkdir(parents=True)
        with closing(sqlite3.connect(db)) as writer, writer:
            writer.executescript(TOOLS["SCHEMA"])
            writer.execute("PRAGMA journal_mode=WAL")
            writer.executemany("INSERT INTO app_usage VALUES (?, ?, ?, ?, ?)", [
                (hour + 10, "App A", "192.0.2.10:443", 600, 100),
                (hour + 80, "App B", "192.0.2.20:443", 4000, 1500),
                (hour + 95, None, "192.0.2.30:443", 2550, 1450),
                (yesterday + 37, None, "192.0.2.30:443", 1604, 701),
                (yesterday + 60, "App B", "192.0.2.20:443", 225, 600),
            ])
            writer.execute("ALTER TABLE interface_usage ADD COLUMN elapsed_ns INTEGER")
            writer.execute("ALTER TABLE interface_usage ADD COLUMN link_class TEXT")
            writer.executemany("INSERT INTO interface_usage VALUES (?, ?, ?, ?, 1000000000, ?)", [
                (hour + 80, "wireless0", 1000, 500, "/wifi"),
                (hour + 80, "Main interface", 1000, 500, None),
                (hour + 80, "wired0", 800, 400, "/ethernet"),
            ])
            writer.execute("INSERT INTO interface_usage VALUES (?, 'fixture0', 90000, 80000, NULL, NULL)", (hour + 80,))
            writer.execute("INSERT INTO interface_usage VALUES (?, 'wireless0', 3000, 500, 1000000000, '/wifi')", (yesterday + 80,))
        env = os.environ | {f"XDG_{key.upper()}_HOME": str(work / key)
                            for key in ("state", "data", "config", "cache")}
        env.update(TAURI_AUTOMATION="true", TAURI_WEBVIEW_AUTOMATION="true",
                   WEBKIT_DISABLE_DMABUF_RENDERER="1", GSETTINGS_BACKEND="memory")
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        driver = subprocess.Popen(["WebKitWebDriver", "--host=127.0.0.1", f"--port={port}"], env=env)
        app = TOOLS["Desktop"](port, BINARY)
        try:
            time.sleep(.4)
            session = app.request("/session", {"capabilities": {"alwaysMatch": {
                "webkitgtk:browserOptions": {"binary": str(BINARY), "args": []}}}})
            app.session = "/session/" + session["sessionId"]
            exercise(app, bus, db, hour, yesterday, today)
        finally:
            try:
                app.close()
            finally:
                driver.terminate()
                driver.wait()


if __name__ == "__main__":
    main()
