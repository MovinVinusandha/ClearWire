# Traffic Monitor

A Linux-first network monitor in early development. The Rust CLI shows live interface traffic and TCP connections by application and can record local usage history. The desktop app browses recorded traffic by application, endpoint, or network interface.

## Install the Ubuntu preview

The local `.deb` preview targets **Ubuntu 24.04 LTS (amd64)** with a graphical login session. Install from the directory containing the review package. APT resolves the GTK 3, WebKitGTK 4.1, SQLite, and other runtime dependencies.

```sh
sudo apt install ./traffic-monitor_0.1.0-preview.1_amd64.deb
```

Open **Traffic Monitor** from the application menu or run `traffic-monitor-desktop`. Use the separate `traffic-monitor` executable to record and query history.

```sh
traffic-monitor --help
```

### Record with the installed preview

Recording and login startup are opt-in. The desktop shows the compact recorder status and opens the unified timeline on the past five minutes. Close and reopen the window while recording to return to the same on-disk history.

Run the following as your desktop user. Reload the user manager after installing, then start recording when you want it.

```sh
systemctl --user daemon-reload
systemctl --user start traffic-monitor.service
```

Run this separate command to enable startup at future logins.

```sh
systemctl --user enable traffic-monitor.service
```

Both the background service and foreground `traffic-monitor record` use the same [default history database](#record-and-query-local-usage). Use one recorder for that database. See the [service command table](#record-in-the-background-on-linux) for status, stop, and login disablement.

Per-application and endpoint history measures observed TCP traffic. Connections that start and finish between samples can be missed. Interface history uses kernel interface counters and includes UDP, other protocols, and packet overhead. Compare a CLI and desktop reading using the same selection and the exact same UTC interval, including Start and excluding End.

### Migrate a manually installed recorder

The packaged unit is at `/usr/lib/systemd/user/traffic-monitor.service` and runs `/usr/bin/traffic-monitor record`. An existing user unit, typically at `${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/traffic-monitor.service`, takes precedence. User drop-ins can also override the executable or state directory.

Before starting the packaged recorder, inspect the current unit and login setting.

```sh
systemctl --user show traffic-monitor.service -p FragmentPath -p DropInPaths -p ExecStart
systemctl --user is-enabled traffic-monitor.service
```

Stop and disable the old unit while it is still in place.

```sh
systemctl --user stop traffic-monitor.service
systemctl --user disable traffic-monitor.service
```

Move the old unit and any drop-ins you identified to a backup directory outside the systemd user unit search path. Keep the old `~/.local/bin/traffic-monitor-recorder` executable with the backup if you want to roll back. Run `systemctl --user daemon-reload` and inspect the unit again to confirm the packaged path and executable. Reapply any intended `XDG_STATE_HOME` setting so the service, GUI, and CLI keep using your existing database. Then choose whether to start recording now and whether to enable startup at future logins using the separate commands above.

### Upgrade or uninstall

For an upgrade, close the desktop and stop the service if it is running. Use APT to install the newer local file, then reload the user manager. Start the service again if you want to resume immediately. Package installation preserves the existing login enablement, history, and retention preference.

```sh
sudo apt install ./traffic-monitor_NEW_VERSION_amd64.deb
systemctl --user daemon-reload
```

To remove the preview, close the desktop and stop and disable the service as your user before removing the package.

```sh
systemctl --user stop traffic-monitor.service
systemctl --user disable traffic-monitor.service
sudo apt remove traffic-monitor
systemctl --user daemon-reload
```

APT removes the package-owned binaries, launcher, icon, and unit. Your history and retention preference remain in the database and can be read after reinstalling. Any units or overrides you installed manually remain under your control.

### Build the local preview

Build inside Ubuntu 24.04 amd64 with stable Rust, Node.js 22.12 or later, and npm. Install the system build dependencies before running the script.

```sh
sudo apt install build-essential pkg-config libsqlite3-dev libgtk-3-dev \
    libwebkit2gtk-4.1-dev libxdo-dev dpkg-dev
./scripts/build-linux-preview.sh
```

The script uses both Cargo lockfiles and the npm lockfile. It builds both executables, calculates their Debian shared-library dependencies, and uses the Tauri Debian bundler for the package, launcher, and icon. It prints the artifact path, size, and SHA-256 checksum. Packages land in the ignored `target/linux-preview/` directory. Pass an alternate package version such as `0.1.0-preview.0` to build a predecessor for local upgrade testing.

## Record and browse traffic on Linux

Use a current stable Rust toolchain, Node.js 22.12 or later (a supported LTS release), npm, and a graphical Linux session. Install a C toolchain, `pkg-config`, the SQLite development library, GTK 3, and WebKitGTK 4.1. On Debian or Ubuntu the main packages are `build-essential pkg-config libsqlite3-dev libgtk-3-dev libwebkit2gtk-4.1-dev`. On Fedora install `gcc pkgconf-pkg-config sqlite-devel gtk3-devel webkit2gtk4.1-devel`. See [Tauri’s Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux) for distribution-specific setup.

From the repository root:

```sh
npm --prefix desktop ci
npm --prefix desktop run tauri dev
```

To build and run the production executable:

```sh
npm --prefix desktop run tauri build -- --no-bundle -- --locked
./desktop/src-tauri/target/release/traffic-monitor-desktop
```

The window opens the [default recorder database](#record-and-query-local-usage) read-only and shows the last five minutes. Start the [background recorder](#record-in-the-background-on-linux) or run `cargo run --locked -- record` in a terminal. The desktop shows **Recording** even while the network is idle. Closing the window leaves either recorder running. You can keep browsing committed history after recording stops.

The tree, graph and summary refresh together about once a second for every time range. Exact ranges and chart zoom keep their selected dates and include new commits inside those dates. The footer shows the latest recorded traffic timestamp.

Select an application in the tree, then expand it to select an endpoint. Open **Interfaces** to select a recorded interface by name, including one that has since disconnected. The graph and Summary switch together and keep the current time range. The arrow keys move and expand branches, and Enter or Space selects the focused row.

The graph, tree, and summary use the same UTC interval, including Start and excluding End. Use **Time Zoom** below the main graph, drag across the graph, or select the sidebar overview to zoom to the peak. The sidebar time controls also step between time windows, zoom in or out, and accept exact dates. **Last 5 Minutes**, **Last Hour**, and **Last Day** move with the clock. **All History** covers the first through the latest stored application or interface delta, including recordings with only interface data. Use **Previous Bucket** and **Next Bucket** beside the graph readout to inspect exact bytes and rates by keyboard.

Tab to the bucket readout before the stepper buttons to read its UTC timestamp, rates, and exact bytes. Rates are recorded bytes divided by the bucket duration in seconds and by 1,024, including for a shorter final bucket. The selection panel shows exact recorded bytes. A hatched bucket has no stored delta for the selection. A missing direction in a recorded bucket shows as unavailable. The recorder only stores deltas when a counter changes, so idle periods and gaps in sampling can look alike.

The graph labels its logarithmic scale when a spike would otherwise flatten smaller rates. The sidebar overview shows each direction's peak recorded rate per column on separate scales. Choose **Area** or **Stacked Bar** in the graph toolbar. Hover over either chart for timestamp, rate, and exact bytes. For TCP traffic, **Bandwidth Total** shows sent and received bytes for the current selection and time window. Choose an entry in **Top Applications** to reveal it in the tree and inspect its traffic.

An interface's **Recorded Usage** matches `history --interface NAME` for the same interval. Each interface has its own counters. A transfer over a VPN can appear in both the tunnel and the underlying device's history.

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

The view covers established sockets and connected teardown states before TIME_WAIT. A connection that opens and closes between polls can be missed, and a disappearing socket's final bytes may never be sampled. Rows are rebuilt every sample. UDP and sockets in other network namespaces are outside this view.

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

## Record and query local usage

The Linux build uses the system SQLite library. Install its development package and `pkg-config` before building. Recording is opt-in. Run `cargo run --locked -- record` and press Ctrl+C to stop. Both live modes continue to work without opening a history database.

The default database is `$XDG_STATE_HOME/traffic-monitor/usage.sqlite3` when `XDG_STATE_HOME` is absolute, or `$HOME/.local/state/traffic-monitor/usage.sqlite3` otherwise. The CLI record and history commands accept `--db PATH` to use a different database. Traffic Monitor creates new database files with owner-only permissions and allows one recorder per database. History can read committed samples during recording or after exit. Keep the database and its SQLite journal files outside the repository. By default, the database keeps all history and can grow as recording continues.

### History storage and retention

Open **History Storage** next to the recorder status in Traffic. It shows the current policy and the combined size of the database and any SQLite write-ahead log, shared-memory or rollback journal files. The dialog shows the exact byte count.

New and existing recordings default to **Keep all history**. Once the database exists, choose **7, 30, 90, or 365 days**. Before saving a shorter policy, review the UTC cutoff and the number of application and interface samples currently eligible for permanent removal, then confirm. The policy is saved in the database the desktop is following. It applies to any recorder using that same file, including foreground CLI recording and the systemd user service when the desktop is closed. Other databases have their own policy.

The recorder computes one rolling cutoff for each cleanup batch as the current UTC Unix time minus the chosen number of 24-hour days. It removes rows strictly before that cutoff and keeps rows exactly at it. Large expiries drain between samples in batches of up to 2,048 application and 2,048 interface rows. Cleanup resumes if the recorder stops, and changing back to **Keep all history** stops future expiry. Already expired samples are permanently removed.

Opening history for browsing is read-only. If a fixed interval or endpoint expires, the desktop keeps the current selection and shows empty traffic and unavailable totals where no samples remain. **All History** follows the bounds of the remaining recording. SQLite can reuse freed pages for new samples while the database file stays the same size. The recorder does not run a full `VACUUM`.

### Check long-history performance

With Python 3.9 or later, `tauri-driver` and the matching `WebKitWebDriver` installed, build the release desktop and run the benchmark from the repository root in a Linux graphical session. You can also run it under Xvfb.

```sh
npm --prefix desktop run tauri build -- --no-bundle -- --locked
python3 scripts/history-performance.py desktop/src-tauri/target/release/traffic-monitor-desktop
```

The script creates a synthetic 30-day recording under a temporary state directory. It reports row counts, file size, query plans, first and repeated desktop timings, and a second set of timings while a synthetic writer commits. Pass a saved release executable from commit `a2b3176` to run the same checks against the milestone 3 baseline. See the [development session results](docs/SESSIONS.md#2026-12-01--long-history-performance-and-retention).

### Record in the background on Linux

Use the systemd user manager in your login session. The manual setup below is for source builds. If you installed the Ubuntu preview, use its [packaged recorder instructions](#record-with-the-installed-preview). From the repository root, install the built CLI and service for your account. Installation leaves recording and login startup as they were.

```sh
cargo build --release --locked
install -Dm755 target/release/traffic-monitor "$HOME/.local/bin/traffic-monitor-recorder"
install -Dm644 systemd/traffic-monitor.service "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/traffic-monitor.service"
systemctl --user daemon-reload
```

Run these commands from any directory. Start and stop control the running service. Enable and disable control startup when the user manager next starts, normally at the first login. The service survives terminal and desktop closure while the user manager is running. A system configured with user lingering may keep that manager running after logout or start it at boot.

| Action | Command |
| --- | --- |
| Start now | `systemctl --user start traffic-monitor.service` |
| Inspect status | `systemctl --user status traffic-monitor.service` |
| Read logs | `journalctl --user -u traffic-monitor.service -n 50` |
| Stop now | `systemctl --user stop traffic-monitor.service` |
| Enable login startup | `systemctl --user enable traffic-monitor.service` |
| Disable login startup | `systemctl --user disable traffic-monitor.service` |
| Check login startup | `systemctl --user is-enabled traffic-monitor.service` |

The service uses the same default database and collector permissions as foreground `record`. If you customize `XDG_STATE_HOME`, give the desktop, service, and any CLI commands that use the default database the same absolute value. To set it for the service, run `systemctl --user edit traffic-monitor.service` and add `[Service]` followed by `Environment="XDG_STATE_HOME=/absolute/path/to/state"` on the next line. The change takes effect the next time the service starts.

After starting, check status to confirm the recorder is running. If a recorder already owns the database, status and the journal show exit status 75 and the journal reports that the database is busy. Stop the existing recorder before starting the service again. For other failures, systemd waits five seconds before retrying and allows up to three starts within 60 seconds. If the start limit is reached, fix the logged error, run `systemctl --user reset-failed traffic-monitor.service`, then start it again. Foreground `record` also works without a systemd user manager.

To uninstall the service and its dedicated executable while keeping the database and recorded history:

```sh
systemctl --user stop traffic-monitor.service
systemctl --user disable traffic-monitor.service
# Remove any local service overrides created with systemctl edit.
systemctl --user revert traffic-monitor.service
rm -f -- "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/traffic-monitor.service" \
    "$HOME/.local/bin/traffic-monitor-recorder"
systemctl --user daemon-reload
```

### Query a temporary recording

For a temporary test, run the following and start the loopback download above in a second terminal while the recorder is running. After the download, press Ctrl+C in the recorder terminal and run the history queries there.

```sh
work=$(mktemp -d)
db="$work/usage.sqlite3"
from=$(date +%s)
cargo run --locked -- record --db "$db"
# After stopping the recorder
to=$(($(date +%s) + 1))
cargo run --locked -- history --db "$db" --from "$from" --to "$to"
cargo run --locked -- history --db "$db" --from "$from" --to "$to" --interface lo
```

The range includes `--from` and excludes `--to`, both in Unix seconds. Each delta belongs to the time of its newer sample. The default history query groups by application and remote IP and port, including the IPv6 scope when present. It reports received and sent bytes separately. An empty result prints only the heading. If a returned group's byte direction has no measured delta, it shows `unavailable`.

The application key is the Linux process name from `/proc/<pid>/comm` at the newer sample, using the lowest visible owning PID for a shared socket. Successive processes with the same name share one history group. Distinct programs with the same name, including names truncated by Linux, also share that group. Sockets with no resolvable owner are saved under `Unattributed`.

### Recording coverage

The recorder polls about once a second and uses the first reading of each socket cookie as a baseline. It also starts a new baseline after a recorder restart, a missed socket sample, a reconnect with a new cookie, or a missing or decreased counter in that direction. Traffic during these gaps, before the first sample, or after the last sample is absent from socket history. Short connections can escape socket polling entirely. An interrupted diagnostic dump breaks socket continuity while interface collection continues. A fatal diagnostic error stops recording and keeps previously committed samples.

Use `--interface NAME` to query separate interface deltas by name. Each interface starts with a baseline. A different interface index under the same name starts a new baseline as well. Interface data includes traffic that socket polling missed, UDP, packet overhead and other traffic visible to the interface. Choose one interface for a transfer that crosses a VPN and its underlying device to avoid counting the same traffic twice. Loopback increments both interface directions for the same packets. Application and interface totals use different counters and their sampling windows can differ slightly.

## Product direction

1. Extend Linux application and endpoint accounting beyond TCP sockets.
2. Share the UI and history model across platforms, with native collectors for Windows and macOS.

See [the contributor workflow](CONTRIBUTING.md), [AI project guide](AGENTS.md), and [session history](docs/SESSIONS.md).
