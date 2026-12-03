#!/usr/bin/env python3
"""Exercise owner inspection against the Linux production desktop and loopback sockets."""
import base64
import contextlib
import json
import os
from pathlib import Path
import runpy
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
DESKTOP = ROOT / "desktop/src-tauri/target/release/traffic-monitor-desktop"
CLI = ROOT / "target/debug/traffic-monitor"
OUTPUT = ROOT / "target/owner-inspection-review"
TOOLS = runpy.run_path(str(ROOT / "scripts/history-performance.py"))
CLIENT = """
import ctypes, socket, sys
family, kind, mode, address, port = sys.argv[1:]
sock = socket.socket(getattr(socket, family), getattr(socket, kind))
peer = (address, int(port))
if mode == 'unconnected':
    sock.sendto(b'fixture', peer)
else:
    sock.connect(peer)
    sock.sendall(b'fixture')
if mode == 'restricted':
    assert ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0  # PR_SET_DUMPABLE
print(sock.getsockname()[1], flush=True)
sys.stdin.read()
"""


@contextlib.contextmanager
def child(arguments, **options):
    process = subprocess.Popen([sys.executable, "-c", *arguments],
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, **options)
    try:
        yield process
    finally:
        process.stdin.close()
        process.wait(timeout=5)
        process.stdout.close()


def exact(app, start, end):
    app.js("document.querySelector('.range-trigger').click()")
    app.wait("document.querySelector('#time-range').matches(':popover-open')")
    app.js("""
        const fmt = time => new Date(time * 1000).toISOString().slice(0, 19).replace('T', ' ');
        document.querySelector('#period-from').value = fmt(arguments[0]);
        document.querySelector('#period-to').value = fmt(arguments[1]);
        document.querySelector('.range-form').requestSubmit();
    """, start, end)
    app.wait(f"document.querySelector('.active-period dl')?.title === '[{start}, {end})'")


def select_row(app, *target):
    key = json.dumps(target, separators=(",", ":"))
    app.wait(f"[...document.querySelectorAll('.tree-row')].some(row => row.dataset.key === {key!r})")
    app.js("""
        [...document.querySelectorAll('.tree-row')]
          .find(row => row.dataset.key === arguments[0]).click();
    """, key)


def search(app, value):
    app.js("""
        const input = document.querySelector('input[type=search]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, arguments[0]);
        input.dispatchEvent(new Event('input', {bubbles:true}));
    """, value)


def set_grouping(app, grouping):
    app.js("""
        const select = document.querySelector('#connection-grouping');
        select.value = arguments[0];
        select.dispatchEvent(new Event('change', {bubbles:true}));
    """, grouping)


def inspect(app, expected):
    app.js("document.querySelector('.inspect-owner').click()")
    app.wait(f"document.querySelector('.owner-status')?.textContent === {expected!r}")


def details(app):
    return app.js("""return [...document.querySelectorAll('.owner-connections > li')].map(row => row.innerText)""")


def screenshot(app, name):
    app.js("""
        document.querySelector('.summary-panel').scrollTop = 0;
        const done = arguments[0];
        requestAnimationFrame(() => requestAnimationFrame(() => done(true)));
    """, async_=True)
    (OUTPUT / (name + ".png")).write_bytes(base64.b64decode(app.request("/screenshot")))


def exercise(app, db, start, tcp, udp, ipv6):
    exact(app, start, start + 30)
    endpoint = f"127.0.0.1:{tcp.getsockname()[1]}"
    search(app, endpoint)
    select_row(app, None)
    app.wait("document.querySelector('.owner-inspection')?.textContent.includes('Select an endpoint')")
    select_row(app, None, endpoint)
    assert app.js("return document.querySelector('.owner-status').textContent") == ""
    command = [str(CLI), "history", "--db", str(db), "--from", str(start), "--to", str(start + 30)]
    before = subprocess.check_output(command, text=True)
    assert f"{endpoint}\t381\t93" in before
    app.wait("document.querySelector('.total-card.received dd')?.textContent.includes('381')")
    app.js("document.querySelector('button[aria-label=\"Pause graph\"]').click()")
    app.wait("document.querySelector('button[aria-label=\"Play graph\"]')")
    assert app.js("return document.querySelector('.total-card.sent dd').textContent").startswith("93")

    address, port = tcp.getsockname()
    with child([CLIENT, "AF_INET", "SOCK_STREAM", "visible", address, str(port)]) as first:
        first_port = int(first.stdout.readline())
        with tcp.accept()[0] as first_peer:
            first_peer.recv(7)
            control = app.request("/element", {"using": "css selector", "value": ".inspect-owner"})
            element = next(iter(control.values()))
            app.request(f"/element/{element}/value", {"text": "\ue007"})
            app.wait("document.querySelector('.owner-status')?.textContent === 'Live candidates'")
            assert len(details(app)) == 1 and f"PID {first.pid}" in details(app)[0]
            assert f"127.0.0.1:{first_port}" in details(app)[0]
            assert "unit" not in details(app)[0]  # Inherited desktop scope.
            screenshot(app, "live-candidate")
            with child([CLIENT, "AF_INET", "SOCK_STREAM", "visible", address, str(port)]) as second:
                second_port = int(second.stdout.readline())
                with tcp.accept()[0] as second_peer:
                    second_peer.recv(7)
                    inspect(app, "Live candidates")
                    rows = details(app)
                    assert len(rows) == 2, rows
                    assert any(f"PID {first.pid}" in row and f":{first_port}" in row for row in rows)
                    assert any(f"PID {second.pid}" in row and f":{second_port}" in row for row in rows)
                    assert all("Shared socket" not in row for row in rows)
                    screenshot(app, "two-candidates")
            # Existing connection remains stable across all grouping modes.
            if app.js("return !!document.querySelector('#connection-grouping')"):
                for grouping in ("domain", "server", "country", "application"):
                    set_grouping(app, grouping)
                    app.wait("document.querySelector('.inspect-owner')")
                    assert f"PID {first.pid}" in details(app)[0]
            with socket.create_connection((address, port)) as shared, tcp.accept()[0]:
                with child(["import sys; sys.stdin.read()"], pass_fds=(shared.fileno(),)) as holder:
                    inspect(app, "Live candidates")
                    rows = details(app)
                    assert len(rows) == 2 and any(
                        "Shared socket" in row and f"PID {os.getpid()}" in row and f"PID {holder.pid}" in row
                        for row in rows
                    ), rows

    inspect(app, "No matching connection currently visible")
    screenshot(app, "closed-connection")
    assert app.js("return document.querySelector('.active-period dl').title") == f"[{start}, {start + 30})"
    assert app.js("return Boolean(document.querySelector('button[aria-label=\"Play graph\"]'))")
    assert app.js("return document.querySelector('.total-card.received dd').textContent").startswith("381")
    assert app.js("return document.querySelector('.total-card.sent dd').textContent").startswith("93")
    assert subprocess.check_output(command, text=True) == before
    print("TCP: single candidate, separate sockets, shared socket, closed connection, and unchanged CLI/Desktop totals (381 B / 93 B)", flush=True)

    with child([CLIENT, "AF_INET", "SOCK_STREAM", "restricted", address, str(port)]) as hidden:
        assert hidden.stdout.readline()
        with tcp.accept()[0] as peer:
            peer.recv(7)
            inspect(app, "Live candidates")
            assert len(details(app)) == 1 and "Owner unavailable" in details(app)[0]
            assert app.js("return document.querySelector('.owner-inspection').innerText.includes('restricted by local permissions')")
            screenshot(app, "restricted-owner")
    print("TCP: non-dumpable owner reported unavailable with a permission restriction", flush=True)

    address, port = udp.getsockname()
    search(app, f"127.0.0.1:{port}")
    select_row(app, None, f"127.0.0.1:{port} UDP")
    with child([CLIENT, "AF_INET", "SOCK_DGRAM", "visible", address, str(port)]) as connected, \
         child([CLIENT, "AF_INET", "SOCK_DGRAM", "unconnected", address, str(port)]) as unconnected:
        assert connected.stdout.readline() and unconnected.stdout.readline()
        inspect(app, "Live candidates")
        rows = details(app)
        assert len(rows) == 1 and f"PID {connected.pid}" in rows[0], rows
        assert app.js("return document.querySelector('.owner-inspection').innerText.includes('UDP · IPv4')")
    inspect(app, "No matching connection currently visible")
    print("UDP: connected socket matched, an unconnected sendto socket had no diagnosable peer", flush=True)

    address, port, *_ = ipv6.getsockname()
    search(app, f"[::1]:{port}")
    select_row(app, None, f"[::1]:{port}")
    with child([CLIENT, "AF_INET6", "SOCK_STREAM", "visible", address, str(port)]) as client:
        assert client.stdout.readline()
        with ipv6.accept()[0] as peer:
            peer.recv(7)
            inspect(app, "Live candidates")
            assert len(details(app)) == 1 and f"PID {client.pid}" in details(app)[0]
            assert app.js("return document.querySelector('.owner-inspection').innerText.includes('TCP · IPv6')")
    print("IPv6 TCP: numeric local and remote addresses and visible PID", flush=True)
    app.js("""
        document.querySelector('.inspect-owner').click();
        document.querySelector('[data-key=all]').click();
    """)
    app.wait("!document.querySelector('.owner-inspection')")
    select_row(app, None, f"[::1]:{port}")
    time.sleep(.25)
    assert app.js("return document.querySelector('.owner-status').textContent") == ""
    print("Selection changes discard in-flight results", flush=True)


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="traffic-owner-") as temporary, \
         socket.socket() as tcp, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp, \
         socket.socket(socket.AF_INET6) as ipv6:
        for sock, address in [(tcp, "127.0.0.1"), (udp, "127.0.0.1"), (ipv6, "::1")]:
            sock.bind((address, 0))
        tcp.listen()
        ipv6.listen()
        work = Path(temporary)
        db = work / "state/traffic-monitor/usage.sqlite3"
        db.parent.mkdir(parents=True)
        start = int(time.time()) - 3600
        with sqlite3.connect(db) as connection:
            connection.executescript(TOOLS["SCHEMA"])
            connection.execute("ALTER TABLE app_usage ADD COLUMN transport INTEGER NOT NULL DEFAULT 6")
            connection.executemany("INSERT INTO app_usage VALUES (?, NULL, ?, 381, 93, ?)", [
                (start + 1, f"127.0.0.1:{tcp.getsockname()[1]}", 6),
                (start + 2, f"127.0.0.1:{udp.getsockname()[1]}", 17),
                (start + 3, f"[::1]:{ipv6.getsockname()[1]}", 6),
            ])
        env = os.environ | {f"XDG_{name.upper()}_HOME": str(work / name) for name in ("state", "data", "config", "cache")}
        env.update(TMPDIR=temporary, TZ="UTC", TAURI_AUTOMATION="true", TAURI_WEBVIEW_AUTOMATION="true",
                   GDK_BACKEND="x11", GSETTINGS_BACKEND="memory", WEBKIT_DISABLE_DMABUF_RENDERER="1")
        port = 18828
        driver = subprocess.Popen(["/usr/bin/WebKitWebDriver", "--host=127.0.0.1", f"--port={port}"], env=env)
        app = TOOLS["Desktop"](port, DESKTOP)
        try:
            time.sleep(.4)
            session = app.request("/session", {"capabilities": {"alwaysMatch": {
                "webkitgtk:browserOptions": {"binary": str(DESKTOP), "args": []}}}})
            app.session = "/session/" + session["sessionId"]
            app.wait("document.querySelector('.tree-scroll')")
            app.request("/window/rect", {"width": 700, "height": 600})
            app.wait("innerWidth === 700 && innerHeight === 600")
            app.js("document.documentElement.dataset.appearance = 'dark'")
            exercise(app, db, start, tcp, udp, ipv6)
            app.js("document.documentElement.dataset.appearance = 'light'")
            inspect(app, "No matching connection currently visible")
            screenshot(app, "light-unavailable")
        finally:
            try:
                app.close()
            finally:
                driver.terminate()
                driver.wait()


if __name__ == "__main__":
    main()
