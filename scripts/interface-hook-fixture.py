#!/usr/bin/env python3
"""Probe actual cgroup hook device indexes with two isolated veth paths.

This is a prerequisite experiment, not production interface attribution. It never
opens the history database. Run --self-test or --build-only without privileges.
"""
import argparse
import concurrent.futures
import ctypes
import json
import os
from pathlib import Path
import select
import shlex
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
READY = b"TPROBE2\r\n"
SIZE = 128
# Per device: UDP sent/received, TCP sent/received. One client PID owns both.
CASES = [(101, 203, 8192, 4096), (307, 409, 16384, 2048)]


def command(*args):
    subprocess.run([str(arg) for arg in args], check=True)


def build(output, production=False):
    output.mkdir(parents=True, exist_ok=True)
    def flags(variable, option):
        if variable in os.environ:
            return shlex.split(os.environ[variable])
        return shlex.split(subprocess.check_output(
            ["pkg-config", option, "libbpf"], text=True))
    includes = flags("LIBBPF_CFLAGS", "--cflags")
    libraries = flags("LIBBPF_LIBS", "--libs")
    common = ["-O2", "-g", "-Wall", "-Wextra", "-Werror"] + ([] if production else ["-DCLEARWIRE_INTERFACE_PROBE"])
    machine = subprocess.check_output(["cc", "-dumpmachine"], text=True).strip()
    command("clang", *common, "-target", "bpf", f"-I/usr/include/{machine}",
            *includes, "-c", ROOT / "linux/flow/collector.bpf.c", "-o", output / "probe.bpf.o")
    command("cc", *common, ROOT / "linux/flow/collector.c", *includes, *libraries,
            "-o", output / "interface-probe")


def decode(record):
    if len(record) != SIZE:
        raise ValueError("truncated interface probe record")
    def integer(start, end):
        return int.from_bytes(record[start:end], sys.byteorder)
    if record[69] in (1, 2):
        return None
    if record[66] not in (4, 6) or record[67] not in (6, 17) or record[68] > 1:
        raise ValueError("invalid interface probe record")
    return dict(pid=integer(32, 36), started_ns=integer(16, 24),
                app=record[40:56].split(b"\0", 1)[0].decode("utf-8", errors="replace"),
                bytes=integer(56, 60), protocol=record[67],
                received=record[68], observed_ns=integer(72, 80),
                ifindex=integer(108, 112), generation=integer(80, 88),
                netns=integer(104, 108), ingress_ifindex=integer(108, 112) if record[68] else 0)


def check(records, pid, indexes, started, ended):
    totals = {}
    for event in records:
        if event["pid"] != pid:
            continue
        assert started <= event["observed_ns"] < ended, event
        # Assert the device at the hook rather than infer it from an IP/route.
        assert event["ifindex"] in indexes, event
        if event["received"]:
            assert event["ingress_ifindex"] == event["ifindex"], event
        key = (event["ifindex"], event["protocol"], event["received"])
        totals[key] = totals.get(key, 0) + event["bytes"]
    rows = []
    expected_keys = set()
    for index, counts in zip(indexes, CASES):
        for protocol, pair in [(17, counts[:2]), (6, counts[2:])]:
            for received, expected in enumerate(pair):
                key = (index, protocol, received)
                expected_keys.add(key)
                observed = totals.get(key, 0)
                assert observed == expected, dict(key=key, expected=expected, observed=observed,
                                                 client_pid=pid, records=records)
                rows.append(dict(ifindex=index, protocol="TCP" if protocol == 6 else "UDP",
                                 direction="received" if received else "sent",
                                 expected=expected, observed=observed))
    assert set(totals) == expected_keys, totals
    return rows


def read_exact(pipe, size):
    data = bytearray()
    while len(data) < size:
        chunk = pipe.read(size - len(data))
        if not chunk:
            break
        data.extend(chunk)
    return bytes(data)


def receive(sock, size):
    data = bytearray()
    while len(data) < size:
        part = sock.recv(size - len(data))
        assert part, (len(data), size)
        data.extend(part)
    assert len(data) == size


def peer(case):
    udp_sent, udp_received, tcp_sent, tcp_received = CASES[case]
    with socket.socket(type=socket.SOCK_DGRAM) as udp, socket.socket() as tcp:
        for sock in (udp, tcp):
            # Listening peers stay idle during desktop checks; each accepted
            # transfer still has a bounded connection timeout below.
            sock.bind(("0.0.0.0", 0))
        tcp.listen()
        print(json.dumps([udp.getsockname()[1], tcp.getsockname()[1]]), flush=True)
        def datagrams():
            while True:
                data, address = udp.recvfrom(65535)
                assert len(data) == udp_sent
                udp.sendto(bytes(udp_received), address)
        def streams():
            while True:
                connection, _ = tcp.accept()
                with connection:
                    connection.settimeout(10)
                    receive(connection, tcp_sent)
                    connection.sendall(bytes(tcp_received))
        for function in (datagrams, streams):
            threading.Thread(target=function, daemon=True).start()
        sys.stdin.read()


def transfer(case, ports, label=b"probe-client"):
    assert ctypes.CDLL(None).prctl(15, label, 0, 0, 0) == 0
    host = f"192.0.2.{case * 4 + 2}"
    udp_sent, udp_received, tcp_sent, tcp_received = CASES[case]
    with socket.socket(type=socket.SOCK_DGRAM) as udp:
        udp.settimeout(5)
        udp.sendto(bytes(udp_sent), (host, ports[0]))
        data, address = udp.recvfrom(65535)
        assert address == (host, ports[0]) and len(data) == udp_received
    with socket.create_connection((host, ports[1]), timeout=5) as tcp:
        tcp.sendall(bytes(tcp_sent))
        receive(tcp, tcp_received)


def counters(names):
    # Netlink follows the current namespace; inherited sysfs mounts need not.
    links = json.loads(subprocess.check_output(["ip", "-j", "-s", "link", "show"], text=True))
    return {link["ifname"]: {direction: link["stats64"][direction]["bytes"]
                             for direction in ("rx", "tx")}
            for link in links if link["ifname"] in names}


def run(output):
    # The outer --run always creates this namespace, leaving host links alone.
    assert os.readlink("/proc/self/ns/net") != os.environ["CLEARWIRE_PARENT_NETNS"]
    group = Path("/sys/fs/cgroup") / Path(next(
        line[3:] for line in Path("/proc/self/cgroup").read_text().splitlines()
        if line.startswith("0::"))).relative_to("/")
    if "clearwire-interface-fixture" not in str(group):
        raise RuntimeError("run in the dedicated clearwire-interface-fixture systemd scope")
    peers = []
    helper = None
    records, errors = [], []
    with tempfile.TemporaryFile(mode="w+t") as log:
        try:
            names, ports = ["cw-a", "cw-b"], []
            for case, name in enumerate(names):
                process = subprocess.Popen(["unshare", "--net", sys.executable, __file__, "--peer", str(case)],
                                           stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
                peers.append(process)
                assert select.select([process.stdout], [], [], 10)[0], "peer startup timed out"
                ports.append(json.loads(process.stdout.readline()))
                command("ip", "link", "add", name, "type", "veth", "peer", "name", name + "p")
                command("ip", "link", "set", name + "p", "netns", process.pid)
                command("ip", "addr", "add", f"192.0.2.{case * 4 + 1}/30", "dev", name)
                command("ip", "link", "set", name, "up")
                command("nsenter", "-t", process.pid, "-n", "ip", "addr", "add",
                        f"192.0.2.{case * 4 + 2}/30", "dev", name + "p")
                command("nsenter", "-t", process.pid, "-n", "ip", "link", "set", name + "p", "up")
            indexes = [socket.if_nametoindex(name) for name in names]
            helper = subprocess.Popen([output / "interface-probe", output / "probe.bpf.o", group],
                                      stdout=subprocess.PIPE, stderr=log)
            assert select.select([helper.stdout], [], [], 10)[0], "probe startup timed out"
            assert read_exact(helper.stdout, len(READY)) == READY, "probe did not attach"
            def drain():
                try:
                    while record := read_exact(helper.stdout, SIZE):
                        event = decode(record)
                        if event is not None: records.append(event)
                except Exception as error:
                    errors.append(error)
            reader = threading.Thread(target=drain)
            reader.start()
            before = counters(names)
            utc_start, started = time.time_ns(), time.monotonic_ns()
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(transfer, case, port) for case, port in enumerate(ports)]
                for future in futures:
                    future.result(timeout=10)
            ended, utc_end = time.monotonic_ns(), time.time_ns()
            after = counters(names)
            time.sleep(0.3)  # Drain queued events before the helper exits.
            helper.send_signal(signal.SIGTERM)
            assert helper.wait(5) == 0
            reader.join(5)
            assert not reader.is_alive() and not errors, errors
            log.seek(0)
            diagnostics = log.read()
            assert "lost " not in diagnostics, diagnostics
            # BPF reports initial-PID-namespace IDs. In containers these differ
            # from getpid(); verify the captured creator's process generation.
            ticks = os.sysconf("SC_CLK_TCK")
            start_ticks = int(Path("/proc/self/stat").read_text().rsplit(") ", 1)[1].split()[19])
            owners = {event["pid"] for event in records if event["app"] == "probe-client"
                      and event["started_ns"] * ticks // 1_000_000_000 == start_ticks}
            assert len(owners) == 1, dict(owners=list(owners), records=records)
            observed_pid = owners.pop()
            rows = check(records, observed_pid, indexes, started, ended)
            deltas = {name: {direction: after[name][direction] - before[name][direction]
                             for direction in ("rx", "tx")} for name in names}
            for name, counts in zip(names, CASES):
                assert deltas[name]["tx"] >= counts[0] + counts[2], deltas
                assert deltas[name]["rx"] >= counts[1] + counts[3], deltas
            print(json.dumps(dict(utc_ns=[utc_start, utc_end], monotonic_ns=[started, ended],
                                  namespace=os.readlink("/proc/self/ns/net"), pid=os.getpid(),
                                  observed_initial_namespace_pid=observed_pid,
                                  interfaces=dict(zip(names, indexes)), payloads=rows,
                                  adapter_bytes=deltas), indent=2))
        finally:
            if helper is not None and helper.poll() is None:
                helper.terminate()
                helper.wait(5)
            for process in peers:
                process.stdin.close()
                if process.poll() is None:
                    process.terminate()
                process.wait(5)
            log.seek(0)
            diagnostics = log.read()
            if diagnostics:
                print(diagnostics, file=sys.stderr, end="")


def self_test():
    records = []
    for index, counts in zip((7, 11), CASES):
        for protocol, pair in ((17, counts[:2]), (6, counts[2:])):
            for received, size in enumerate(pair):
                record = bytearray(SIZE)
                for start, width, value in ((32, 4, 42), (56, 4, size), (72, 8, 100),
                                            (108, 4, index), (80, 8, index), (104, 4, 42)):
                    record[start:start + width] = value.to_bytes(width, sys.byteorder)
                record[66:69] = bytes((4, protocol, received))
                records.append(decode(record))
    assert len(check(records, 42, [7, 11], 99, 101)) == 8
    records[0]["ifindex"] = 11
    try:
        check(records, 42, [7, 11], 99, 101)
    except AssertionError:
        pass
    else:
        raise AssertionError("a globally attributed transfer passed the check")
    print("PASS: decoder and rejection of cross-interface misattribution (synthetic records only)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-only", type=Path)
    parser.add_argument("--run", type=Path, help="directory containing the built probe")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--inside", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--peer", type=int, choices=(0, 1), help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.self_test:
        self_test()
    elif args.build_only:
        build(args.build_only.resolve())
    elif args.peer is not None:
        peer(args.peer)
    elif args.inside:
        run(args.inside.resolve())
    elif args.run:
        environment = dict(os.environ, CLEARWIRE_PARENT_NETNS=os.readlink("/proc/self/ns/net"))
        subprocess.run(["unshare", "--net", sys.executable, __file__, "--inside", str(args.run.resolve())],
                       env=environment, check=True)
    else:
        parser.error("choose --self-test, --build-only DIR, or --run DIR")
