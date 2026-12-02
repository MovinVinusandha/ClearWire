#!/usr/bin/env python3
"""Benchmark the release desktop against a disposable recording with tauri-driver."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import sqlite3
import statistics
import subprocess
import tempfile
import threading
import time
from urllib.error import HTTPError
from socket import create_connection
from urllib.request import build_opener, ProxyHandler, Request

SCHEMA = """
CREATE TABLE app_usage (sampled_at INTEGER NOT NULL, app TEXT, remote TEXT NOT NULL,
                        received INTEGER, sent INTEGER);
CREATE INDEX app_usage_time ON app_usage (sampled_at);
CREATE TABLE interface_usage (sampled_at INTEGER NOT NULL, interface TEXT NOT NULL,
                              received INTEGER, sent INTEGER);
CREATE INDEX interface_usage_name_time ON interface_usage (interface, sampled_at);
"""
DAY = 86400
TOTALS = """
SELECT app, remote, SUM(received), SUM(sent) FROM app_usage
WHERE sampled_at >= ? AND sampled_at < ? GROUP BY app, remote ORDER BY app, remote
"""
BOUNDS = """
SELECT interface, MIN(sampled_at), MAX(sampled_at) FROM interface_usage
GROUP BY interface ORDER BY interface
"""
INDEXED_BOUNDS = """
WITH RECURSIVE names(name) AS (
    SELECT MIN(interface) FROM interface_usage
    UNION ALL
    SELECT (SELECT MIN(interface) FROM interface_usage WHERE interface > names.name)
    FROM names WHERE name IS NOT NULL
)
SELECT name,
    (SELECT MIN(sampled_at) FROM interface_usage WHERE interface = name),
    (SELECT MAX(sampled_at) FROM interface_usage WHERE interface = name)
FROM names WHERE name IS NOT NULL ORDER BY name
"""
STREAM_SAMPLES = """
SELECT sampled_at, app, remote, received, sent FROM app_usage NOT INDEXED
WHERE sampled_at >= ? AND sampled_at < ?
"""
BUCKETS = """
SELECT ?1 + (sampled_at - ?1) / ?3 * ?3 AS bucket, SUM(received), SUM(sent)
FROM app_usage WHERE sampled_at >= ?1 AND sampled_at < ?2 AND (?4 = 0 OR app IS ?5)
AND (?4 < 2 OR remote = ?6) GROUP BY bucket ORDER BY bucket
"""


def fixture(path, end):
    start = end - 30 * DAY
    with sqlite3.connect(path) as db:
        db.executescript(SCHEMA)
        for day in range(30):
            # Omit six hours a day, with a second short idle gap every hour.
            minutes = [minute for minute in range(1440) if minute // 60 not in range(2, 8)
                       and minute % 60 < 55]
            db.executemany("INSERT INTO app_usage VALUES (?, ?, ?, ?, ?)", (
                (start + day * DAY + minute * 60, None if app == 0 else f"app-{app:03}",
                 f"192.0.2.{1 + (app // 4 + slot) % 60}:{8000 + slot}", minute + slot,
                 None if slot == 0 else app + slot)
                for minute in minutes for slot in range(48)
                for app in [(minute * 13 + slot + day) % 240]
            ))
            db.executemany("INSERT INTO interface_usage VALUES (?, ?, ?, ?)", (
                (start + day * DAY + minute * 60 + second, name, minute + 100, minute + 15)
                for minute in minutes for second in range(0, 60, 5)
                for name in ("eth-test", "lo", "wifi-test", "vpn-test")
            ))
        db.executemany("INSERT INTO app_usage VALUES (?, ?, ?, ?, ?)", (
            (end - offset, "app-042", "192.0.2.42:8042", 83, 11)
            for offset in range(60, 0, -1)
        ))
        print("fixture", {table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                          for table in ("app_usage", "interface_usage")}, flush=True)
    print("fixture bytes", path.stat().st_size, flush=True)
    return start


def sql_timings(path, start, end):
    with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as db:
        for label, sql, values in [
            ("baseline interface catalog/bounds", BOUNDS, ()),
            ("indexed interface catalog/bounds", INDEXED_BOUNDS, ()),
            ("all application totals", TOTALS, (start, end)),
            ("recent application totals", TOTALS, (end - 300, end)),
            ("all app graph", BUCKETS, (start, end, 21600, 1, "app-042", None)),
        ]:
            plan = [row[3] for row in db.execute("EXPLAIN QUERY PLAN " + sql, values)]
            print(label, end=" ")
            report([elapsed(lambda: list(db.execute(sql, values))) for _ in range(4)])
            print("  " + "; ".join(plan), flush=True)
        print("streamed application samples plan (aggregation timed via desktop IPC)",
              *(row[3] for row in db.execute("EXPLAIN QUERY PLAN " + STREAM_SAMPLES, (start, end))),
              flush=True)


def elapsed(action):
    start = time.perf_counter()
    action()
    return (time.perf_counter() - start) * 1000


def report(values):
    print(f"first {values[0]:.1f} ms, repeat median {statistics.median(values[1:]):.1f} ms "
          f"({', '.join(f'{value:.1f}' for value in values[1:])})", flush=True)


class Desktop:
    def __init__(self, port, binary):
        self.url = f"http://127.0.0.1:{port}"
        self.opener = build_opener(ProxyHandler({}))
        self.session = ""
        self.binary = binary

    def request(self, path, data=None, method=None):
        request = Request(self.url + self.session + path, method=method,
                          data=None if data is None else json.dumps(data).encode(),
                          headers={"Content-Type": "application/json"})
        try:
            with self.opener.open(request, timeout=30) as response:
                return json.load(response)["value"]
        except HTTPError as error:
            raise RuntimeError(error.read().decode()) from error

    def open(self):
        session = self.request("/session", {"capabilities": {"alwaysMatch": {
            "tauri:options": {"application": str(self.binary)}}}})
        self.session = "/session/" + session["sessionId"]

    def close(self):
        if self.session:
            self.request("", method="DELETE")
            self.session = ""

    def js(self, script, *args, async_=False):
        return self.request("/execute/" + ("async" if async_ else "sync"),
                            {"script": script, "args": args})

    def wait(self, condition):
        end = time.monotonic() + 25
        while time.monotonic() < end:
            if self.js("return " + condition):
                return
            time.sleep(.01)
        raise RuntimeError(f"Desktop did not reach {condition}")

    def measure(self, action, condition):
        # Timestamp before the event and after the first pair of frames with the new view.
        return self.js(f"""
            const done = arguments[arguments.length - 1];
            const start = performance.now();
            {action}
            function check() {{
              if (performance.now() - start > 22000) done('Timed out');
              else if ({condition}) requestAnimationFrame(() => done(performance.now() - start));
              else requestAnimationFrame(check);
            }}
            requestAnimationFrame(check);
        """, async_=True)


def write_samples(path, stop):
    counts = []
    with sqlite3.connect(path, timeout=10) as db:
        while not stop.wait(.25):
            now = int(time.time())
            started = time.perf_counter()
            with db:
                db.execute("INSERT INTO app_usage VALUES (?, 'writer-test', '192.0.2.250:9000', 73, 19)",
                           (now,))
                db.execute("INSERT INTO interface_usage VALUES (?, 'lo', 77, 23)", (now,))
            counts.append(time.perf_counter() - started)
    return counts


def desktop_timings(app, phase):
    results = {label: [] for label in ("launch to usable recent", "open All History",
                                       "search tree", "select app in All History",
                                       "zoom All History to ~5 min", "automatic recent refresh",
                                       "All History backend + IPC")}
    chart = "document.querySelector('.chart')"
    loaded = chart + " && document.querySelector('.total-card.received')"
    all_from = r"""+document.querySelector('.active-period dl')?.title?.match(/\[(\d+)/)?.[1]"""
    for _ in range(4):
        try:
            results["launch to usable recent"].append(elapsed(lambda: (app.open(), app.wait(loaded))))
            start = app.js("return " + all_from)
            go_all = """
                const legacy = document.querySelector('[aria-label="Reset to All History"]');
                if (legacy) legacy.click();
                else {
                    document.querySelector('.range-trigger').click();
                    [...document.querySelectorAll('.range-presets button')]
                        .find(button => button.textContent === 'All History').click();
                }
            """
            all_condition = f"{loaded} && {all_from} < {start - DAY}"
            results["open All History"].append(app.measure(go_all, all_condition))
            results["search tree"].append(app.measure("""
                const input = document.querySelector('[type=search]');
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'app-042');
                input.dispatchEvent(new Event('input', {bubbles: true}));
            """, "document.querySelectorAll('.tree-row.level-2').length < 8"
                 " && document.querySelector('[title=\"app-042\"]')"))
            results["select app in All History"].append(app.measure("""
                document.querySelector('[title="app-042"]').closest('.tree-row').click();
            """, loaded + " && document.querySelector('.chart-context strong').textContent === 'app-042'"))
            results["zoom All History to ~5 min"].append(app.measure("""
                const input = document.querySelector('[name=time-zoom]');
                input.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
                input.value = 61;
                input.dispatchEvent(new PointerEvent('pointerup', {bubbles: true}));
            """, loaded + f" && {all_from} > {start - 20 * DAY} && {all_from} < {start - DAY}"))
            # Return to All Traffic and a rolling range. Wait for its next actual poll.
            app.js("""
                const input = document.querySelector('[type=search]');
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
                input.dispatchEvent(new Event('input', {bubbles: true}));
                document.querySelector('.tree-row[aria-level="1"][data-key="all"]').click();
                Array.from(document.querySelectorAll('.range-presets button'))
                  .find(button => button.textContent === 'Last 5 Minutes').click();
            """)
            app.wait(loaded + f" && {all_from} >= {min(start, int(time.time()) - 300)}")
            current = app.js("return " + all_from)
            results["automatic recent refresh"].append(app.measure("", loaded + f" && {all_from} > {current}"))
            if phase == "writer":
                # Prove commits appeared in the recent desktop view as well as on disk.
                app.wait("document.querySelector('.tree-label[title=\"writer-test\"]')")
            results["All History backend + IPC"].append(app.js("""
                const done = arguments[arguments.length - 1];
                const start = performance.now();
                window.__TAURI_INTERNALS__.invoke('read_history', {
                    path: null, period: null, target: {kind: 'all'},
                }).then(data => done(data.buckets.length ? performance.now() - start : 'Empty backend result'),
                        error => done(JSON.stringify(error)));
            """, async_=True))
        finally:
            app.close()

    for label, values in results.items():
        if any(not isinstance(value, (int, float)) for value in values):
            raise RuntimeError(f"{label}: {values}")
        print(f"{phase} {label}", end=" ")
        report(values)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("--driver", default="tauri-driver")
    parser.add_argument("--port", type=int, default=18734)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="traffic-history-perf-") as work:
        root = Path(work)
        path = root / "state/traffic-monitor/usage.sqlite3"
        path.parent.mkdir(parents=True)
        end = int(time.time())
        start = fixture(path, end)
        app = Desktop(args.port, args.binary.resolve())
        env = os.environ | {f"XDG_{key.upper()}_HOME": str(root / key)
                            for key in ("state", "config", "cache", "data")}
        env.update(NO_PROXY="127.0.0.1,localhost", no_proxy="127.0.0.1,localhost")
        with (root / "driver.log").open("w+") as log:
            driver = subprocess.Popen([args.driver, "--port", str(args.port),
                                       "--native-port", str(args.port + 1)],
                                      env=env, stdout=log, stderr=log)
            try:
                for _ in range(100):
                    try:
                        with create_connection(("127.0.0.1", args.port + 1), timeout=1):
                            pass
                        break
                    except OSError:
                        if driver.poll() is not None:
                            log.seek(0)
                            raise RuntimeError(log.read())
                        time.sleep(.05)
                else:
                    raise RuntimeError("tauri-driver did not start")
                desktop_timings(app, "quiet")
                sql_timings(path, start, end)
                stop = threading.Event()
                with ThreadPoolExecutor(max_workers=1) as writer:
                    writes = writer.submit(write_samples, path, stop)
                    try:
                        desktop_timings(app, "writer")
                    finally:
                        stop.set()
                    commits = writes.result()
                assert commits
                with sqlite3.connect(path) as db:
                    assert db.execute("SELECT COUNT(*) FROM app_usage WHERE app='writer-test'").fetchone()[0] == len(commits)
                print(f"writer committed {len(commits)} transactions, "
                      f"slowest {1000 * max(commits):.1f} ms")
            except Exception:
                log.seek(0)
                print(log.read())
                raise
            finally:
                driver.terminate()
                driver.wait()


if __name__ == "__main__":
    main()
