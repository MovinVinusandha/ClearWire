#!/usr/bin/env python3
"""Measure fast and held-open TCP transfers in an isolated loopback namespace."""

import argparse
import os
import pathlib
import signal
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time

BODY = bytes(8 * 1024 * 1024)
HEADERS = b"HTTP/1.1 200 OK\r\nContent-Length: 8388608\r\nConnection: close\r\n\r\n"


def counters():
    for line in pathlib.Path("/proc/net/dev").read_text().splitlines():
        interface, _, fields = line.partition(":")
        if interface.strip() == "lo":
            columns = fields.split()
            return int(columns[0]), int(columns[8])
    raise RuntimeError("loopback counters unavailable")


def history(recorder, db, *flags):
    result = subprocess.check_output(
        [recorder, "history", "--db", db, "--from", "0",
         "--to", str(int(time.time()) + 1), *flags],
        text=True,
    )
    return [line.split("\t") for line in result.splitlines()[1:]]


def serve(listener, held_open):
    with listener.accept()[0] as connection:
        connection.settimeout(5)
        with connection.makefile("rb") as request:
            while request.readline() not in (b"\r\n", b""):
                pass
        if held_open:
            time.sleep(1.5)
            connection.sendall(HEADERS)
            connection.sendall(memoryview(BODY)[:-1])
            time.sleep(1.5)
            connection.sendall(BODY[-1:])
        else:
            connection.sendall(HEADERS)
            connection.sendall(BODY)


def verify_coverage(db, enhanced):
    with sqlite3.connect(db) as connection:
        assert connection.execute("SELECT flow_events FROM recorder_coverage").fetchone() == (
            int(enhanced),
        )


def trial(recorder, held_open, expected, runner):
    with tempfile.TemporaryDirectory() as directory, socket.socket() as listener:
        db = str(pathlib.Path(directory) / "usage.sqlite3")
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        listener.settimeout(5)
        endpoint = f"127.0.0.1:{listener.getsockname()[1]}"
        before = counters()
        if runner:
            launcher, cgroup = runner
            command = ["sudo", "-n", "/usr/bin/setpriv", "--no-new-privs",
                       launcher, str(os.getuid()), cgroup, "--db", db]
        else:
            command = [recorder, "record", "--db", db]
        mode = "TCP and UDP flow events" if runner else "TCP polling"
        with tempfile.TemporaryFile(mode="w+t") as log:
            process = subprocess.Popen(command, stderr=log, start_new_session=True)
            try:
                deadline = time.monotonic() + 5
                while True:
                    log.seek(0)
                    progress = log.read()
                    if f"Recording coverage: {mode}" in progress:
                        break
                    assert process.poll() is None and time.monotonic() < deadline, progress
                    time.sleep(0.01)
                verify_coverage(db, bool(runner))
                server = threading.Thread(target=serve, args=(listener, held_open))
                server.start()
                started = time.monotonic()
                try:
                    response = subprocess.check_output(
                        ["curl", "-q", "--noproxy", "*", "-fsS", "--max-time", "5",
                         f"http://{endpoint}/"],
                    )
                finally:
                    server.join()
                elapsed = time.monotonic() - started
                assert response == BODY
                if not held_open:
                    assert elapsed < 0.5, elapsed
                # Allow the final interface delta to reach SQLite.
                time.sleep(1.2)
                verify_coverage(db, bool(runner))
                if runner:
                    log.seek(0)
                    progress = log.read()
                    assert "using TCP polling" not in progress, progress
            finally:
                if process.poll() is None:
                    if runner:
                        subprocess.run(["sudo", "-n", "kill", "-TERM", "--",
                                        f"-{process.pid}"], check=True)
                    else:
                        process.send_signal(signal.SIGTERM)
                assert process.wait(5) in ((0, -signal.SIGTERM, 143) if runner else (0,))
                log.seek(0)
                progress = log.read()
                if runner:
                    assert "lost " not in progress and "collection failed" not in progress, progress
        apps = history(recorder, db)
        curl_rx = sum(int(rx) for app, remote, rx, _ in apps
                      if app.split(" [", 1)[0] == "curl" and remote == endpoint)
        unattributed_rx = sum(int(rx) for app, remote, rx, _ in apps
                              if app == "Unattributed" and remote == endpoint)
        interfaces = history(recorder, db, "--interface", "lo")
        recorded = tuple(map(int, interfaces[0][1:]))
        raw = tuple(end - start for start, end in zip(before, counters()))
        assert recorded == raw and recorded[0] > len(BODY), (recorded, raw)
        label = "held-open" if held_open else "fast"
        print(f"{label} {elapsed:.3f}s curl RX={curl_rx} B "
              f"Unattributed RX={unattributed_rx} B loopback RX/TX={raw}", flush=True)
        assert curl_rx == expected and unattributed_rx == 0, apps


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recorder")
    parser.add_argument("--expect-fast", type=int, required=True,
                        help="expected curl receive bytes for a transfer between polls")
    parser.add_argument("--expect-held", type=int, default=len(BODY) + len(HEADERS) - 1,
                        help="expected curl receive bytes for the held-open control")
    parser.add_argument("--enhanced-runner", nargs=2, metavar=("LAUNCHER", "CGROUP"),
                        help="run the installed service launcher via sudo -n")
    args = parser.parse_args()
    if len(socket.if_nameindex()) != 1 or socket.if_nameindex()[0][1] != "lo":
        parser.error("run in a fresh network namespace with only loopback")
    trial(args.recorder, False, args.expect_fast, args.enhanced_runner)
    trial(args.recorder, True, args.expect_held, args.enhanced_runner)
