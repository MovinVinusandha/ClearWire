#!/usr/bin/env python3
"""Two concurrent named clients and a loopback server, with no external traffic."""

import argparse
import ctypes
import json
import os
import multiprocessing
import signal
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time


def name(value):
    assert ctypes.CDLL(None).prctl(15, value.encode(), 0, 0, 0) == 0


def endpoint(address):
    host, port, *_ = address
    return f"[{host}]:{port}" if ":" in host else f"{host}:{port}"


def bound(family, kind, port=0):
    sock = socket.socket(family, kind)
    sock.settimeout(3)
    sock.bind(("::1" if family == socket.AF_INET6 else "127.0.0.1", port))
    return sock


def receive_all(sock, size):
    with sock.makefile("rb") as stream:
        assert len(stream.read(size)) == size


def serve(sock, protocol, received, sent, rows):
    with sock:
        if protocol == "TCP":
            connection, peer = sock.accept()
            with connection:
                connection.settimeout(3)
                receive_all(connection, received)
                connection.sendall(bytes(sent))
        else:
            data, peer = sock.recvfrom(65536)
            assert len(data) == received
            sock.sendto(bytes(sent), peer)
        rows.append(["flow-server", endpoint(peer), protocol, received, sent])


def client(label, tcp, udp, ready):
    name(label)
    with socket.socket(udp[0][0].family, socket.SOCK_DGRAM) as sock:
        sock.settimeout(3)
        ready.wait(timeout=3)
        for peer, sent, received in udp:
            if len(udp) == 1:
                sock.connect(peer.getsockname())
                sock.send(bytes(sent))
                data = sock.recv(65536)
            else:
                sock.sendto(bytes(sent), peer.getsockname())
                data, source = sock.recvfrom(65536)
                assert source == peer.getsockname()
            assert len(data) == received
    if tcp:
        peer, sent, received = tcp
        with socket.create_connection(peer.getsockname(), timeout=3) as connection:
            connection.sendall(bytes(sent))
            receive_all(connection, received)


def run():
    name("flow-server")
    started = time.monotonic()
    tcp = bound(socket.AF_INET, socket.SOCK_STREAM)
    tcp.listen()
    port = tcp.getsockname()[1]
    udp4 = bound(socket.AF_INET, socket.SOCK_DGRAM, port)
    other4 = bound(socket.AF_INET, socket.SOCK_DGRAM)
    udp6 = bound(socket.AF_INET6, socket.SOCK_DGRAM)
    cases = [
        ("flow-client-a", (tcp, 8192, 4096), [(udp4, 101, 203), (other4, 307, 409)]),
        ("flow-client-b", None, [(udp6, 503, 607)]),
    ]
    context = multiprocessing.get_context("fork")
    ready = context.Barrier(2)
    processes = []
    servers = []
    expected = []
    server_rows = []
    for label, stream, datagrams in cases:
        process = context.Process(target=client, args=(label, stream, datagrams, ready))
        process.start()
        processes.append(process)
        transfers = [("UDP", datagram) for datagram in datagrams]
        if stream:
            transfers.append(("TCP", stream))
        for protocol, (sock, sent, received) in transfers:
            expected.append([label, endpoint(sock.getsockname()), protocol, received, sent])
            servers.append(threading.Thread(
                target=serve, args=(sock, protocol, sent, received, server_rows)
            ))
    for server in servers:
        server.start()
    for process in processes:
        process.join(5)
        if process.is_alive():
            process.kill()
            process.join()
        assert process.exitcode == 0
    for server in servers:
        server.join()
    assert len(expected) == len(server_rows)
    totals = {}
    for app, remote, protocol, received, sent in expected + server_rows:
        counts = totals.setdefault((app, remote, protocol), [0, 0])
        counts[0] += received
        counts[1] += sent
    return {
        "elapsed_ms": round((time.monotonic() - started) * 1000),
        "rows": [[*key, *counts] for key, counts in sorted(totals.items())],
    }


def history(recorder, db, start, end, *more):
    return subprocess.check_output(
        [recorder, "history", "--db", db, "--from", str(start), "--to", str(end), *more],
        text=True,
    )


def verify(args, db):
    with tempfile.NamedTemporaryFile(mode="w+t", prefix="clearwire-loopback-scope-") as preference:
        preference.write("manual\nlo\n")
        preference.flush()
        verify_scoped(args, db, preference.name)


def verify_scoped(args, db, interface_config):
    def session(capture):
        helper = None
        flags = []
        if args.flow_helper:
            helper = subprocess.Popen(["sudo", "-n", *args.flow_helper, interface_config], stdout=subprocess.PIPE)
            flags.append("--flow-events")
        with tempfile.TemporaryFile(mode="w+t") as log:
            recorder = subprocess.Popen(
                [args.recorder, "record", "--db", db, *flags],
                stdin=helper.stdout if helper else subprocess.DEVNULL,
                stderr=log,
                env=os.environ | {"CLEARWIRE_INTERFACE_CONFIG": interface_config},
            )
            if helper:
                helper.stdout.close()
            try:
                deadline = time.monotonic() + 5
                # The legacy preview logs ahead of the first sample. Give it
                # 200 ms for that sample. New binaries signal after the sample.
                while True:
                    log.seek(0)
                    progress = log.read()
                    if args.preview and "Recording usage" in progress:
                        time.sleep(0.2)
                        break
                    mode = "TCP and UDP flow events" if helper else "interface totals only (sampled TCP has no observed interface)"
                    if f"Recording coverage: {mode}" in progress:
                        break
                    assert recorder.poll() is None and time.monotonic() < deadline, progress
                    time.sleep(0.02)
                start = int(time.time())
                result = run() if capture else None
                time.sleep(1.2)
                end = int(time.time()) + 1
            finally:
                recorder.send_signal(signal.SIGTERM)
                assert recorder.wait(5) == 0
                if helper:
                    assert helper.wait(5) == 0
        return start, end, result

    start, end, result = session(capture=True)
    assert result["elapsed_ms"] < 750, result
    actual = history(args.recorder, db, start, end)
    endpoint_rows = []
    for row in actual.splitlines()[1:]:
        app, remote, received, sent = row.split("\t")
        # The same Python executable launches these workers. The recorder can
        # append its verified path if a worker is still visible on pipe read.
        app = app.removesuffix(f" [{os.readlink('/proc/self/exe')}]")
        address, suffix, _ = remote.partition(" UDP")
        endpoint_rows.append([app, address, "UDP" if suffix else "TCP", int(received), int(sent)])
    if args.flow_helper:
        assert sorted(endpoint_rows) == result["rows"], (result, actual)
    else:
        assert not endpoint_rows, actual
    interfaces = history(args.recorder, db, start, end, "--interface", "lo")
    rx, tx = map(int, interfaces.splitlines()[1].split("\t")[1:])
    assert rx == tx and rx > sum(row[-1] for row in result["rows"]), interfaces
    old_history = history(args.recorder, db, 0, end + 300)
    session(capture=False)
    assert history(args.recorder, db, 0, end + 300) == old_history
    with sqlite3.connect(db) as connection:
        assert connection.execute("PRAGMA quick_check").fetchone() == ("ok",)
    print(json.dumps(result), flush=True)
    print(f"Fixed UTC interval [{start}, {end})\n{actual}{interfaces}", end="")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recorder", help="record and verify around the fixture")
    parser.add_argument("--preview", action="store_true", help="use the milestone 5 CLI")
    parser.add_argument("--db", help="keep the recording at this new file")
    parser.add_argument("--flow-helper", nargs=3, metavar=("HELPER", "BPF_OBJECT", "CGROUP"),
                        help="start the enhanced producer with sudo -n")
    args = parser.parse_args()
    if not args.recorder:
        print(json.dumps(run()))
    elif args.db:
        assert not os.path.exists(args.db), args.db
        verify(args, args.db)
    else:
        with tempfile.TemporaryDirectory(prefix="traffic-flow-") as directory:
            verify(args, os.path.join(directory, "usage.sqlite3"))
