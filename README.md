# Traffic Monitor

A Linux-first desktop network monitor in early development. The Rust CLI shows interface traffic and can sample TCP connections by application.

## Run locally

On Linux with a Rust toolchain installed, run `cargo run --locked` for the default interface view. It reports receive/send rates in KiB/s and cumulative usage in MiB once per second, with one row per interface, including loopback.

Run `cargo run --locked -- --apps` for the TCP application view. It samples about once a second and shows each local socket once, with its local endpoint, remote IP and port, received bytes, sent bytes, and process name and PID. IPv6 addresses appear in brackets. On loopback the client and server are separate local sockets and each gets a row. If multiple visible processes share a socket, the row uses the lowest PID found. Press Ctrl+C to stop either mode. Keep `--apps` as the explicit alternative while the interface view remains the default.

### What the TCP counters measure

The application view shows Linux `TCP_INFO` byte counters over the socket's lifetime, including traffic before the monitor started. Receive and send are relative to the local socket. A curl download typically receives the response and sends a much smaller request even though curl initiated the connection.

- **Received B** is `tcpi_bytes_received`. It tracks in-order TCP data accepted by the kernel, including data the application has yet to read. Linux can also count a byte for the peer's FIN.
- **Sent B** is `tcpi_bytes_sent`. It counts TCP payload transmitted, including retransmissions.

HTTP headers and other application-protocol bytes are TCP payload. Interface totals are measured separately and also include packet overhead and unrelated traffic. A displayed `0` is a measured zero. A missing kernel field is shown as `unavailable`.

### Permissions and coverage

The collector reads IPv4 and IPv6 socket diagnostics through Linux `NETLINK_SOCK_DIAG` in its current network namespace. No changes to sockets or special privileges are typically needed for counters on an ordinary Linux host. The kernel must support TCP socket diagnostics and the execution environment must allow netlink access. If the diagnostic query fails, the CLI reports the address family and OS error.

For process names, the collector matches socket inodes against accessible `/proc/<pid>/fd` links and reads `/proc/<pid>/comm`. A socket is shown as `Unattributed` if its owner exits, lies outside the visible PID namespace, or is hidden by permissions such as another user's restricted descriptors. Its measured bytes still appear.

The view covers established sockets and connected teardown states before TIME_WAIT. A connection that opens and closes between polls can be missed, and a disappearing socket's final bytes may never be sampled. Rows are rebuilt every sample. UDP, completed-connection history and other network namespaces are outside this mode.

### Reproduce a local download

Start `cargo run --locked -- --apps` in one terminal. With Python 3 and curl installed, run the following in a second terminal:

```sh
(
    work=$(mktemp -d)
    dd if=/dev/zero of="$work/payload.bin" bs=1M count=8 status=none
    python3 -m http.server 18080 --bind 127.0.0.1 --directory "$work" &
    server=$!
    trap 'kill "$server" 2>/dev/null; rm -rf -- "$work"' EXIT
    sleep 1
    curl -q --noproxy '*' --fail --silent --show-error --limit-rate 512K \
        --output /dev/null --write-out '%{size_download} body bytes\n' \
        http://127.0.0.1:18080/payload.bin
)
```

Look for the `curl` row with remote endpoint `127.0.0.1:18080`. Its received bytes grow as the response arrives. The server row has that address in the local column. The last sampled total can differ from curl's final body size because the TCP counter includes response headers and the socket can close between polls.

## Product direction

1. Extend Linux application and endpoint accounting beyond live TCP sockets.
2. Store per-application and destination history locally.
3. Build a desktop window with a left application tree, central bandwidth graph and right selection summary. Keep selection and time range synchronized.
4. Share the UI and history model across platforms, with native collectors for Windows and macOS.

See [the contributor workflow](CONTRIBUTING.md), [AI project guide](AGENTS.md), and [session history](docs/SESSIONS.md).
