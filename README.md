# Traffic Monitor

A Linux-first network monitor in early development. The Rust CLI shows live interface traffic and TCP connections by application and can record local usage history. An optional Linux eBPF collector records TCP and UDP by application and remote endpoint. The desktop app browses recorded traffic by application, domain, server IP, country, or network interface.

## Install the Ubuntu preview

The local `.deb` preview targets **Ubuntu 24.04 LTS (amd64)** with a graphical login session. Install from the directory containing the review package. APT resolves the GTK 3, WebKitGTK 4.1, SQLite, and other runtime dependencies.

```sh
sudo apt install ./traffic-monitor_0.1.0-preview.1_amd64.deb
```

Open **Traffic Monitor** from the application menu or run `traffic-monitor-desktop`. Use the separate `traffic-monitor` executable to record and query history.

```sh
traffic-monitor --help
```

### Enable per-app capture from Settings

Open **Settings → Network Interfaces → Per-app capture** and click **Enable per-app capture**. Approve the system's graphical authorization dialog. No compiler, libbpf headers, source checkout, or terminal command is needed with a complete installed package. Settings shows Starting, then **Active** only after the attached helper's acknowledgements reach the unprivileged recorder. Active remains visible while idle. The applied names follow the same system-main or manual selection used throughout ClearWire.

The authorization covers **this user's applications and user services**, including future sign-ins until disabled. It excludes system services and other users. The root broker only starts the package-installed helper and prebuilt BPF object, validates interface names as bounded data, and attaches to `/sys/fs/cgroup/user.slice/user-UID.slice`. It never accepts a privileged executable, object, cgroup path, database path, or shell command from the desktop. The desktop and SQLite writer stay unprivileged. An external collector's unknown scope is labelled separately.

Enabling hands an existing packaged or desktop-owned recorder over to the packaged background supervisor while retaining one database writer. Independently started recorders are left running and must be stopped before activation. Graphical activation also refuses config/history environment overrides that differ from the recorder login session, so a handoff cannot silently capture a different interface preference or database. Units with explicit config/history Environment overrides or EnvironmentFiles must be returned to the standard installed configuration before this handoff; ClearWire leaves those overrides untouched. **Disable per-app capture** revokes the feature's persistent socket authorization, detaches its helper, and continues adapter totals. Your existing recorder start-at-login choice is unchanged. A cancelled or denied authorization leaves working recording unchanged. Helper/stream failure falls back to adapter totals; **Retry** starts another attempt. Closing Settings or the desktop does not stop the managed background recorder.

Only newly observed traffic gains application attribution. Earlier adapter-only history cannot be divided among apps. Empty lists explain whether capture is off, failed/missing, active but idle, or the selected interval has no recorded per-app data. **Open Settings** goes directly to the control. Missing or unsafe components are listed in diagnostics; reinstall the package through your software installer. Where GNOME Software is installed, Settings offers **Open Software to repair**.

Supported prerequisites: systemd with cgroup v2 and a normal graphical user login, a functioning polkit authorization agent, kernel BTF (`/sys/kernel/btf/vmlinux`), permitted BPF loading and the existing cgroup/fentry hooks. Kernel lockdown or container policy can still prevent attachment. The Ubuntu package depends on the libbpf runtime and polkit; it includes `/usr/libexec/traffic-monitor/{traffic-monitor-flow,collector.bpf.o,traffic-monitor-capture-control,traffic-monitor-session}`, the system capture socket/service template, and polkit policy. Development headers are needed only when building the package.

Build Ubuntu 24.04 amd64 packages with `sh scripts/build-linux-preview.sh`. Build Fedora RPMs with `sh scripts/build-fedora-preview.sh` after installing the normal Rust/Tauri build prerequisites plus `clang`, `gcc`, `pkgconf-pkg-config`, and `libbpf-devel`. The Fedora build fails with an explicit prerequisite message when headers are absent. Install the resulting package using your graphical software installer; do not elevate a source-tree helper. See [the acceptance guide](docs/PER_APP_CAPTURE_ACCEPTANCE.md) for the real graphical authorization test and the distinction from namespace component checks.

### Record with the installed preview

Recording and login startup are opt-in. The desktop opens the timeline on the elapsed part of the current local clock hour. Close and reopen the window while recording to return to the same on-disk history. Open **Settings → Appearance** from the sliders button above Search to follow the system theme or choose Light or Dark.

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

With per-app capture off, the default service records selected-adapter totals. Sampled TCP cannot prove a packet interface, so it does not supply per-interface application rows. See [enhanced recording](#enable-enhanced-tcp-and-udp-recording) for optional TCP and UDP coverage. Interface history uses kernel interface counters and includes UDP, other protocols, and packet overhead. Compare a CLI and desktop reading using the same selection and the exact same UTC interval, including Start and excluding End.

### Show traffic in the Linux panel

Enable **ClearWire Panel** in the GNOME Extensions app. The Ubuntu preview includes the extension. For a source build, run these commands after installing the desktop's npm dependencies.

```sh
node desktop/build-gnome-panel.mjs
gnome-extensions pack target/gnome-extensions/clearwire-panel@traffic-monitor \
    --extra-source=calendar.js --extra-source=timeRange.js --extra-source=trafficBytes.js \
    --out-dir=target --force
gnome-extensions install --force target/clearwire-panel@traffic-monitor.shell-extension.zip
```

Sign out and back in if GNOME has yet to discover the extension. With ClearWire running, open **Settings → Panel indicator**, enable **Show panel indicator**, and choose **Upload only**, **Download only**, **Both**, or **Combined**. Combined shows one icon-free rate by adding the two directions when both are available. The indicator is off by default and shows both directions the first time you enable it. The choice is saved.

Click the rates in the GNOME top bar to open the native traffic menu below the indicator. Click again, click outside, or press Escape to dismiss it. The extension supports GNOME Shell 45 and later through version 51. The traffic overview is available through this extension on GNOME Wayland and GNOME X11.

**Settings → Network Interfaces** controls recording and every history view. Choose **System main interface** (the default), which follows the lowest-metric usable IPv4 default route and falls back to IPv6, or **Selected interfaces**, with one or several named adapters. VPN and virtual devices are available. Missing manually selected devices stay selected and show Unavailable; the last selected checkbox cannot be cleared. With no default route, main-interface capture records nothing. Changes also apply while the desktop is closed.

Main-interface history follows the adapter preferred when each observation was made, including selected-adapter recordings. It does not move earlier bytes to a newly preferred device. A counter interval spanning an unresolved default-route transition is excluded from main-interface history rather than assigned to a guessed device. Named-adapter totals remain available.

The common preference is `${XDG_CONFIG_HOME:-$HOME/.config}/traffic-monitor/interfaces`. The CLI recorder, desktop, and panel read it independently. `CLEARWIRE_INTERFACE_CONFIG=/absolute/path` overrides that path for isolated runs. The format is `main` followed by a newline, or `manual` followed by newline-separated interface names. Settings writes it atomically. Existing named panel selections migrate to this file; group selections resolve to currently available named devices. Invalid preferences fail closed and can be corrected in Settings. Settings reports applied names and an error if the enhanced helper has not acknowledged the requested preference.

Adapter counters provide selected-interface usage and root Speed. Enhanced TCP/UDP observations provide the scoped application tree, App Usage, Map, and app/service Speed. Summary shows each adapter's sent/received counters and separately ranks its observed applications/services over the detail interval. Click an adapter's application to select that intersection; **All apps on selected interfaces** restores the full scope. The bottom-left calendar always shows **Adapter usage** over the parent interval, independent of application selection. Domain, country, and server grouping use the same scope.

Multiple-device totals are **traffic observed across those adapters**. A VPN and its underlying device may both observe a transfer; their individual breakdowns remain available. Interface counters include headers and other protocols, while application rows contain observed payloads and may have coverage gaps. ClearWire does not subtract the two measurements to invent an Unattributed remainder. Unattributed rows contain actual packet observations whose owner was unavailable.

The panel uses this same preference for measured speed, its five-minute graph, and calendar-period adapter totals. Recording stopped and Traffic unavailable remain distinct states. The old Automatic / Recorded applications display-only choices have been replaced by the shared capture preference.

The totals below the graph use the same local calendar period and inclusive-start, exclusive-end boundaries as the main window’s calendar. Application totals match the sidebar Sent and Received strips. Interface totals match the corresponding interface history for that period. The current period moves with the local calendar. An explicitly selected past period stays pinned across restarts. Changing the traffic source in Settings updates the main calendar. Selecting a tree row scopes the center chart and Summary. The Sent and Received figures are read-only.

Closing the main window leaves an enabled indicator running while the GNOME extension is active. Use **Open ClearWire** to reopen the main window, **Settings** to adjust preferences, or **Quit ClearWire** in the panel menu to exit the UI. The independently managed recorder and its login startup setting are preserved.

For a synthetic accounting comparison against a release build, run `/usr/bin/python3 scripts/verify-scoped-ui.py` with PyGObject and WebKitWebDriver. The fixture uses temporary preferences and history and checks the D-Bus data read by the menu.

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

The window opens the [default recorder database](#record-and-query-local-usage) read-only and defaults to **This Hour** on the local clock, with the center timeline ending at the latest displayed second. Start the [background recorder](#record-in-the-background-on-linux) or run `cargo run --locked -- record` in a terminal. The desktop shows **Recording** even while the network is idle. Closing the window leaves either recorder running. You can keep browsing committed history after recording stops.

The sidebar and detail panes refresh about once a second. The graph or map, Summary, and Top Applications share one detail snapshot. Fixed selections include new commits inside their exact dates.

Use **Group by** beside Settings to browse the same recorded traffic four ways. The choice is saved across launches.

| Group by | Sidebar levels |
| --- | --- |
| Application (default) | Application → Domain or raw IP → Endpoint |
| Domain | Domain → Application → Endpoint |
| Server IP | Remote IP, including IPv6 scope → Application → Port and protocol |
| Country | Country → Application → Endpoint |

Each row filters to the intersection of its branch. For example, **shared.example.org › curl** shows only curl traffic assigned to that hostname. Speed, App Usage, Map, and Summary use the selected branch. Select **All connections** to inspect all observed application traffic. An exact application-and-endpoint selection follows its branch on a grouping switch. A scope without a corresponding branch returns to **All connections**. The switch keeps both time ranges, the view, and search text.

Each tree row shows its combined sent and received usage for the full parent period chosen in the sidebar. Inspect a row for exact received and sent bytes, including unavailable directions. Arrow keys move and expand branches, and Enter or Space selects the focused row. Search by app name, domain, endpoint, country, or interface. Clearing search restores the prior expansion state. **Interfaces** remains a separate section for kernel interface counters.

Traffic from a verified executable path stays grouped across process restarts. Separate paths stay selectable even when their process names or desktop display names match. A unique installed launcher can supply a display name and icon, including direct launches with arguments and supported Flatpak or Snap matches backed by installed package metadata. Matching launchers can share an icon when their declarations agree. Supported browser launchers can also supply an icon for the exact binary they start. For example, two launchers for `fixture-client --profile …` can both declare `fixture-client.png`. Traffic Monitor keeps the recorded process name when the display name is ambiguous and uses a generic icon when it cannot resolve an icon. Inspect a row to distinguish identical display names by executable path. CLI history also lists executable paths.

Destinations keep the exact IP address, port, transport protocol, and numeric IPv6 scope when recorded. A single exact match in `/etc/hosts` is the primary endpoint label. Domain grouping assigns a single exact label to each contribution and keeps subdomains distinct. Missing or ambiguous names appear under **Unknown domain**, or under the raw IP in Application grouping. A hosts-file label describes the address independently of the domain the application requested. Country uses the same offline estimates as Map. Private, loopback, and link-local destinations appear under **Local network**. Unresolved addresses appear under **Unknown country**, including when the database is absent. Map accounts for these destinations in its unplotted totals. Unresolved application ownership appears under **Unattributed**. Launcher and icon metadata refresh after desktop entries, the GTK icon theme, or a referenced icon file change. Restart the desktop to pick up changes to hosts-file names. Labels work offline without DNS or packet-content requests.

Run `python3 scripts/verify-connection-grouping.py` after building the production desktop to reproduce the grouping checks and screenshots on Linux with X11, WebKitWebDriver, and bubblewrap. The fixture uses its own database, launchers, hosts file, and country data.

#### Inspect an unattributed endpoint

Expand **Unattributed** and select a specific endpoint in any grouping. Summary automatically takes a fresh local snapshot for the selected endpoint. The result includes the inspection time, transport, address family, numeric endpoints and IPv6 scope where available, plus process names and PIDs when Linux exposes them. A systemd service appears with its exact name and system or user manager when the process’s cgroup identifies it. Desktop scopes and user slices do not produce service labels.

- **Live candidates** are sockets that currently match the recorded remote endpoint and protocol. The database saves no socket identifier for these records, so even one candidate cannot establish historical ownership. Separate sockets get separate entries. **Shared socket** means multiple visible processes hold the same socket.
- **No matching connection currently visible** means the lookup returned no matching socket from the current network namespace. If a socket is visible and its owner cannot be read, it shows **Owner unavailable**. Permission restrictions and unsupported transports are reported when detected.
- **Current owner** would require a socket identifier saved at collection time and verified against the same live socket and process. Existing recordings support **Live candidates** only.

The lookup uses the desktop user’s current permissions and leaves recorded bytes and graph playback intact. It covers visible TCP sockets and UDP sockets with a connected peer. An unconnected UDP socket can send to a destination without retaining that peer, so it cannot be matched by this inspection.

After building the CLI and production desktop, run `python3 scripts/verify-owner-inspection.py` on Linux with X11 and WebKitWebDriver. The script creates a disposable recording and loopback-only sockets, then checks Summary and CLI totals before and after inspection. It saves compact review screenshots under `target/owner-inspection-review/`.

#### Browse calendar usage and bandwidth

The pink Sent and blue Received strips and calendar columns at the bottom of the sidebar show selected-adapter counter usage over the parent period. They stay the same when you change the tree selection or narrow the detail interval. Interface rows show their own parent-period kernel counters. The strips use decimal B, KB, MB, and GB, with exact bytes on inspection.

**This Hour** divides the current clock hour into five-minute intervals. The calendar picker also offers Day (local hours), Week (Monday through Sunday), Month (calendar dates), and Year (calendar months). The chart uses local calendar boundaries, including daylight-saving changes, and looks up exact UTC intervals including Start and excluding End. Use the arrows in the bottom row to browse one calendar period at a time. Use **−** to choose a broader scale, **+** to choose a finer scale, or the middle button to pick a scale directly. **Return to Current Period** opens the full available current period.

Hover or Tab to a column to read its local interval and exact bytes. Use Left, Right, Home, and End to move between columns. Click or press Enter to open a column in the center view and Summary. Activate the selected column again to restore its parent period. The sidebar keeps the parent period and its totals visible while you inspect a column. A future interval is muted, a past interval without samples shows **No recorded data**, and a direction without a measurement shows **Unavailable**. Idle periods and gaps in recording can look alike.

The center provides **Speed**, **App Usage**, and **Map**. Switching views keeps the tree selection and both time ranges. Map uses the detail interval and reserves the center canvas for destinations. Interface selections show Speed.

The navigator below Speed and App Usage shows total observed application activity across the available parent period. Drag either handle to change that bound, drag inside the band to move the interval, or drag across the plot in either direction to narrow it. Tab to a handle and use the arrow keys for one-second steps, Shift with an arrow for larger steps, or Home and End to reach its limits. The handles expose exact times in the system time zone. Desktop charts, Map, and Summary display local time. Use **Reset** to restore the full available parent period. Choosing a different parent period also resets the detail interval.

The full current period follows the clock. A narrower interval with its end at the live edge keeps its selected duration as time advances, within the parent period. Moving the end into the past pins both bounds so late commits can update the totals at the same timestamps.

After building the production desktop, run `python3 scripts/verify-time-range.py` on Linux with X11 and WebKitWebDriver. The synthetic fixture checks exact byte totals and navigator interactions. Pass `--before-binary /path/to/previous/traffic-monitor-desktop` to capture the same recording in the previous release. Screenshots appear under `target/time-range-review/`.

#### Read Speed and App Usage

**Speed** shows recorded upload and download rates. Choose **Area** or **Stacked Bar** in the graph toolbar. Rates are recorded bytes divided by the bucket duration in seconds and by 1,024, including for a shorter final bucket. The graph labels its logarithmic scale when a spike would otherwise flatten smaller rates. A hatched bucket has no stored delta for the selection.

Hover over either graph to reveal the pause button in its top-right corner. Pause freezes the detail frame and its bounds while recording and the sidebar keep updating. Play resumes the current interval’s refresh and live following, where applicable. The control also appears when focused with the keyboard.

**App Usage** stacks sent plus received bytes by application on a linear scale that adjusts to the tallest visible bucket. The plot and its grid resize with the center pane, and the time axis shows fewer labels in narrow windows. The stack shows the six largest observed apps, smaller identified apps grouped under **Other apps**, and **Unattributed** as its own band. Colors stay with app identities. Select an app or destination in the tree to filter the graph, or choose **All connections** to restore the stack at the same zoom.

The App Usage buckets align to fixed UTC boundaries. The first and last buckets are clipped to the exact displayed interval, and the readout labels an unfinished live bucket **Partial bucket**. Hover a bucket to see its total, download, and upload near the top of the bar, in B, KB, MB, or GB. Click an app segment to highlight it and pin its name, icon, and usage near that segment. Press Escape to return to hover inspection, or click outside the graph to dismiss the popup. With the exact-byte readout focused, use Left, Right, Home, and End to inspect another bucket, and Up or Down to inspect its app segments. An inspected timestamp stays in place as the live window moves. A measured zero shows **0 B**. A direction without a measurement shows **Unavailable**, and an empty bucket shows **No recorded samples**.

**Total Bandwidth** reports the selected branch’s separate sent and received bytes. **Active Period** gives the exact detail bounds, including Start and excluding End. **Top Applications** ranks observed applications by combined usage in the same interval and shows both directions. Choose a ranked application to reveal it in the tree and inspect it at the same time ranges. An interface’s **Total Bandwidth** matches `history --interface NAME` for the same interval. Each interface has its own counters. A transfer over a VPN can appear in both the tunnel and the underlying device’s history.

### Explore destinations on the offline map

Select an application or endpoint, choose a time range, and open **Map** at the top center of the middle pane. **Speed** is the default. Switching views keeps the selected traffic, time range, and tree expansion. Both views and Summary use the same committed snapshot and half-open UTC interval. Summary shows Total Bandwidth, Active Period, and Top Applications in both views. Interface selections stay in Speed.

The map fills the middle pane. Use **−** and **+** in the bottom-right corner to zoom. Two-finger scrolling and pinching on the touchpad zoom around the pointer. Drag or use the arrow keys to pan, and use the keyboard **+** and **−** when the map has focus. Without a device location, the map fits the available destinations. With a saved location, it opens centered and zoomed around the device estimate. Use **Home** or **Center on Device** to return to that view. **Fit Destinations** shows all plotted locations. Background refresh preserves manual pan and zoom. Click a marker or select a place under **Destinations** in the left toolbar to inspect full IP, port, protocol, IPv6 scope, application and sent and received bytes. Private, shared, loopback, link-local, and unresolved endpoints remain in the traffic tree and totals.

Opening Traffic, Map, or Settings makes no external location requests. To estimate your device location, open **Settings → Device Location** and choose **Detect my location**. This action contacts ipify for your public IP and looks up the returned address in the local database. If the first request fails or the returned address has no local match, detection tries ipify’s IPv4 endpoint. Recorded destination addresses are looked up only in the local database. You can also enter a public IPv4 or IPv6 address with **Use IP**, or enter coordinates directly. Traffic Monitor saves only the coordinates for the laptop marker. If detection fails, destinations remain available and any saved location stays in place. Lines connect the approximate origin to mapped destinations in the selected time range. If you see the laptop but no lines, choose **All connections** and a wider time range. A VPN or proxy can affect the detected location. [ipify endpoint documentation](https://www.ipify.org/).

#### Install a local geolocation database

Download either or both editions from [DB-IP Lite](https://db-ip.com/db/lite.php). Save each uncompressed file under `${XDG_DATA_HOME:-$HOME/.local/share}/io.traffic-monitor.desktop/`.

| Download | Local filename | Precision |
| --- | --- | --- |
| IP to City Lite, MMDB | `dbip-city-lite.mmdb` | Approximate city coordinates when a city record supplies them |
| IP to Country Lite, CSV | `dbip-country-lite.csv` | Country label position |

For example, after downloading a monthly archive:

```sh
data_dir="${XDG_DATA_HOME:-$HOME/.local/share}/io.traffic-monitor.desktop"
mkdir -p "$data_dir"
gzip -dc /path/to/dbip-city-lite-YYYY-MM.mmdb.gz > "$data_dir/dbip-city-lite.mmdb"
```

If the database was missing or unreadable, retry the lookup in **Device Location** after installing it. Restart Traffic Monitor after replacing a database that is already loaded. It tries the city database first and uses a country estimate when the source only has country information. The country CSV can also resolve addresses absent from the city database. If the files are missing or unreadable, the map still renders and the traffic tree and totals retain those endpoints. Lookups and rendering are local, with no remote tiles or address requests.

DB-IP estimates can reflect a CDN, VPN, or proxy, and address assignments can change. City pins depict approximate geographic estimates and country pins use representative label positions. Both DB-IP Lite datasets are user-supplied and licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), which permits redistribution under its attribution and license terms. The **Destinations** popover credits **IP Geolocation by DB-IP**. [DB-IP licensing and downloads](https://db-ip.com/db/lite.php).

The offline basemap uses the recolored [Natural Earth II shaded relief and water raster](https://www.naturalearthdata.com/downloads/50m-raster-data/50m-natural-earth-2/) v3.2.0 at 1:50m. Natural Earth v5.1.2 vector layers provide land boundaries, rivers, lakes, populated places and country positions. Country positions also use 1:10m data for a few small territories. The rendering uses an equirectangular image with longitude scaled for the latitude of the fitted view. Natural Earth depicts de facto boundaries. Its files are public domain and may be redistributed. [Natural Earth terms of use](https://www.naturalearthdata.com/about/terms-of-use/).

#### Try the map with synthetic data

Build the desktop as above and run these commands from the repository root. Run `cargo build --release --locked` for the CLI comparison. The fixture writes to a temporary directory and uses synthetic addresses and country assignments.

```sh
work=$(mktemp -d)
python3 scripts/destination-map-fixture.py "$work"
XDG_STATE_HOME="$work/state" XDG_DATA_HOME="$work/data" \
    ./desktop/src-tauri/target/release/traffic-monitor-desktop
```

Apply the custom UTC range **2026-12-01 12:00:00** to **2026-12-01 12:00:12**. Then select **atlas** and open **Map**. Plotted traffic is **4,100 B sent** and **8,100 B received**. The remaining **450 B sent** and **850 B received** stay in the overall totals. Graph buckets, Summary, and the atlas rows in CLI history agree on **4,550 B sent** and **8,950 B received**.

```sh
./target/release/traffic-monitor history --db "$work/state/traffic-monitor/usage.sqlite3" \
    --from 1796126400 --to 1796126412
```

For the European visual fixture, run the same commands with `python3 scripts/destination-map-fixture.py --europe "$work"` in a fresh temporary directory. Apply the same UTC range, select **atlas-demo**, and enter **46.9 latitude, 2.4 longitude** under **Device Location → Enter Coordinates**. To test the local IP lookup, use the synthetic address **192.0.2.10** in the same Settings section. The fixture uses documentation addresses and a tiny synthetic city database. Its positions and traffic exist for visual testing.

With `tauri-driver` and the matching `WebKitWebDriver` installed, run the offline request check in a graphical session. It uses a temporary profile and a synthetic detection response.

```sh
python3 scripts/destination-map-privacy-check.py ./desktop/src-tauri/target/release/traffic-monitor-desktop
```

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

Open **Settings → History Storage** from the sliders button above Search. It shows the current policy and the combined size of the database and any SQLite write-ahead log, shared-memory or rollback journal files. **Manage Retention** shows the exact byte count and previews which samples a shorter policy would remove.

New and existing recordings default to **Keep all history**. Once the database exists, choose **7, 30, 90, or 365 days**. Before saving a shorter policy, review the cutoff in local time and the number of application and interface samples currently eligible for permanent removal, then confirm. The policy is saved in the database the desktop is following. It applies to any recorder using that same file, including foreground CLI recording and the systemd user service when the desktop is closed. Other databases have their own policy.

The recorder computes one rolling cutoff for each cleanup batch as the current UTC Unix time minus the chosen number of 24-hour days. It removes rows strictly before that cutoff and keeps rows exactly at it. Large expiries drain between samples in batches of up to 2,048 application and 2,048 interface rows. Cleanup resumes if the recorder stops, and changing back to **Keep all history** stops future expiry. Already expired samples are permanently removed.

Opening history for browsing is read-only. If a fixed interval or endpoint expires, the desktop keeps the current selection and shows empty traffic and unavailable totals where no samples remain. SQLite can reuse freed pages for new samples while the database file stays the same size. The recorder does not run a full `VACUUM`.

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
printf 'manual\nlo\n' > "$work/interfaces"
export CLEARWIRE_INTERFACE_CONFIG="$work/interfaces"
db="$work/usage.sqlite3"
from=$(date +%s)
cargo run --locked -- record --db "$db"
# After stopping the recorder
to=$(($(date +%s) + 1))
cargo run --locked -- history --db "$db" --from "$from" --to "$to"
cargo run --locked -- history --db "$db" --from "$from" --to "$to" --interface lo
```

The range includes `--from` and excludes `--to`, both in Unix seconds. Each delta belongs to the time of its newer sample. The default history query groups by application, transport, and remote IP and port, including the IPv6 scope when present. The desktop tree and map destination details identify TCP and UDP explicitly. CLI history keeps the preview format, with a `UDP` suffix on UDP endpoints. It reports received and sent bytes separately. An empty result prints only the heading. If a returned group's byte direction has no measured delta, it shows `unavailable`.

Enhanced observations keep their captured creator name even if the process exits before userspace can verify an executable. A verified executable path groups process restarts; service cgroup evidence is retained when the creator is still verifiable. Legacy archives can still be queried read-only by the CLI, but starting the updated recorder performs the one-time scope upgrade below.

### Recording coverage

The unprivileged recorder samples selected adapter counters about once a second. Newly selected or reappearing devices start with a fresh baseline; link notifications invalidate a baseline on deletion/recreation, including reuse of a numeric index. It does not assign sampled TCP socket totals to adapters. The separate live `--apps` diagnostic still polls TCP sockets; it is not an interface-attributed recording source. Short-lived sockets and UDP application payloads require the enhanced collector below.


Use `--interface NAME` to query separate interface deltas by name. Each interface starts with a baseline. A different interface index under the same name starts a new baseline as well. Interface data includes traffic that socket polling missed, UDP, packet overhead and other traffic visible to the interface. Choose one interface for a transfer that crosses a VPN and its underlying device to avoid counting the same traffic twice. Loopback increments both interface directions for the same packets. Application and interface totals use different counters and their sampling windows can differ slightly.

### Enable enhanced TCP and UDP recording

The optional eBPF helper observes sockets inside a chosen cgroup v2 subtree. The supported baseline is Ubuntu 24.04 amd64 with its standard Linux 6.8 kernel, cgroup BPF, socket local storage, the BPF ring buffer, and kernel BTF at `/sys/kernel/btf/vmlinux`. Build the helper with a Clang that targets BPF and libbpf development headers. The helper needs root privileges to load and attach its programs. The package, desktop, SQLite writer, and normal user service need no added privileges or dependencies.

Build from a trusted checkout. Stop the packaged user service if it owns the default database, then run the helper and recorder in the foreground from your normal account. The example uses the current user's systemd slice, including its session and user services. Choose a narrower cgroup directory to observe fewer processes. Use a CLI built from this revision. For a source build, run `cargo build --release --locked` and use `./target/release/traffic-monitor` in place of `traffic-monitor` below.

```sh
sudo apt install clang libbpf-dev pkg-config build-essential
./scripts/build-linux-flow.sh
systemctl --user stop traffic-monitor.service
sudo -v
sudo -n ./target/linux-flow/traffic-monitor-flow ./target/linux-flow/collector.bpf.o \
    "/sys/fs/cgroup/user.slice/user-$(id -u).slice" \
    "${XDG_CONFIG_HOME:-$HOME/.config}/traffic-monitor/interfaces" |
    traffic-monitor record --flow-events
```

The CLI reports **TCP and UDP flow events** when the helper is attached. Settings identifies enhanced TCP/UDP coverage while that recorder owns the database. If attachment fails, the pipe is unavailable, or the helper disconnects, the recorder logs the reason and falls back to **adapter totals only**. Fallback never assigns global application counters to an interface. Run a new helper for each recorder session. The helper detaches with the pipe closed. The ordinary installed user service supplies selected-adapter totals only.

#### One-time history upgrade and common scope

The first updated recorder startup atomically clears legacy application and adapter traffic samples and records a schema-upgrade marker. Older rows cannot prove an observed interface. The same transaction adds the new observation columns; a failed migration rolls back the deletion. Settings, appearance, panel preferences, recorder enablement, retention policy, and unrelated database tables/files are preserved. Normal startup and preference changes never repeat this reset. Newly recorded traffic survives recorder restarts.

To independently check one adapter over an exact half-open UTC interval, query seconds since the Unix epoch:

```sh
traffic-monitor history --db /absolute/path/usage.sqlite3 \
    --interface cw-a --from 1796882189 --to 1796882190
```

The output contains adapter counters followed by application/service payload rows, with Sent and Received reported independently. Start is included and End is excluded. Use identical boundaries and adapter selection for CLI and desktop comparisons.

Pass the **same absolute interface-config path** to the privileged helper and recorder. The packaged service and SQLite writer need no privilege. Installed users enable enhanced background capture through Settings; the privileged broker owns attachment and the user supervisor feeds the existing `record --flow-events` path. The manual pipeline below is for source diagnostics. The desktop never loads BPF or receives extra capabilities. The helper's cgroup subtree and network namespace define the supported application capture scope; forwarded/raw traffic and foreign namespaces are outside it. A recorder rejects a helper from a different network namespace.

The helper checks configuration and default routes about every 100 ms, replaces the BPF selection atomically, and acknowledges the applied selection even while idle. Adapter sampling is about once per second; a switch establishes a new baseline and can leave a small measurement gap before the first new-device sample. Queued observations keep their packet-time interface and selection epoch. Cgroup ingress/egress hooks supply observed device and namespace identity. A device-registration tracing hook distinguishes index reuse. BTF and the `register_netdevice` tracing hook are required (verified on Ubuntu 24.04, Linux 6.8.0-1070-azure).

#### Enhanced counter semantics

- Each direction counts TCP or UDP payload bytes in socket-associated packets seen at the cgroup IP ingress and egress hooks. IP and transport headers, TCP ACKs and FINs with no payload, and other protocols contribute no bytes. TCP retransmissions and duplicate arrivals count when they pass the hooks. Receive can precede an application read, and the kernel or network may still drop a packet after a hook. QUIC is recorded as UDP.
- IPv4 and IPv6 addresses and ports come from each packet. An unconnected UDP socket can therefore have separate rows for each peer, including its replies. Loopback has one observation for each local socket, and sent and received are relative to that socket.
- The helper captures the socket creator’s process name, PID, process start time, and executable device and inode at socket creation. The recorder uses the start time and file identity to verify the live executable before it records a path. If the creator exits before that lookup or the recorder cannot read the executable, the captured process name still survives. Verified paths already cached survive exit. Accepted TCP sockets inherit the listening socket’s attribution. A shared or passed socket keeps its creator’s attribution. Sockets created before attachment or missing owner data appear under **Unattributed**. Rebuild the helper and its BPF object together with the recorder because the event format changed.
- The recorder commits about once per second and groups payload observations into one-second observation-time buckets, retaining their packet-time adapter and selection epoch. Interface counters remain independent. No global sampled TCP application totals are mixed into scoped history.
- When the kernel event ring fills, the helper writes `traffic-monitor-flow: lost N packet events` to stderr. If the recorder's per-sample endpoint limit fills, it writes `Flow collector: lost N events above the endpoint batch limit`. Either message means application totals can be low while interface counters continue independently. Bytes cannot be reconstructed from dropped events, downtime, or unflushed batches after a crash. Packets without a supported socket or transport header are outside enhanced coverage. This includes raw or forwarded traffic, fragments presented to the hook before reassembly, and IPv6 extension chains beyond the parser's six-header limit.

#### Reproduce the coverage check

Use Python 3 on Linux. The fixture uses an isolated loopback-only preference for its helper and recorder, creates two concurrent named clients, and exercises an unconnected UDP socket with two IPv4 peers, a connected IPv6 UDP socket, and a short TCP exchange on the same IPv4 port as one UDP peer. It compares the exact CLI rows, checks loopback separately, and restarts the recorder without sending traffic to check for replay. Run from the repository root. On a systemd desktop, the scope isolates the eBPF fixture from unrelated processes in the login slice.

```sh
cargo build --release --locked
./scripts/build-linux-flow.sh
sudo -v
systemd-run --user --scope --quiet sh -c '
    group=$(cut -d: -f3 /proc/self/cgroup)
    python3 scripts/flow-fixture.py --recorder "$PWD/target/release/traffic-monitor" \
        --flow-helper "$PWD/target/linux-flow/traffic-monitor-flow" \
        "$PWD/target/linux-flow/collector.bpf.o" "/sys/fs/cgroup$group"
'
```

For the default collector, run `python3 scripts/flow-fixture.py --recorder "$PWD/target/release/traffic-monitor"`. For the milestone 5 baseline, add `--preview` and point `--recorder` at the earlier executable. Add `--db PATH` to retain the fixture database. For desktop comparison, use `$XDG_STATE_HOME/traffic-monitor/usage.sqlite3` with a temporary absolute `XDG_STATE_HOME` and enter the printed UTC interval in the timeline.

## Product direction

1. Share the UI and history model across platforms, with native collectors for Windows and macOS.

See [the contributor workflow](CONTRIBUTING.md), [AI project guide](AGENTS.md), and [session history](docs/SESSIONS.md).

### Interface attribution prerequisite probe

This diagnostic probe remains available independently of production recording.
It opens no history database. The production fixture below verifies capture
filtering and the recorder through their normal entry points.

The diagnostic fixture below tests the existing cgroup packet parser with raw
`ifindex`, `ingress_ifindex`, and monotonic observation timestamps. It uses one
client PID concurrently over two veth devices in an isolated network namespace,
with distinct known TCP and UDP payloads. Each peer has a separate namespace.
It rejects cross-interface attribution and prints expected/observed payload
bytes, Linux adapter-counter deltas, and exact half-open UTC and monotonic
intervals in nanoseconds. Adapter counters include overhead and remain separate
from payload counts. It opens no history database and preserves preferences and
recorder enablement.

On a Linux system with root, cgroup v2, BPF loading enabled, Clang, libbpf development
files, Python 3, systemd, and iproute2 (including `nsenter` from util-linux):

```sh
python3 scripts/interface-hook-fixture.py --self-test
python3 scripts/interface-hook-fixture.py --build-only target/interface-hook-probe
sudo systemd-run --scope --unit=clearwire-interface-fixture -- \
    python3 "$PWD/scripts/interface-hook-fixture.py" --run "$PWD/target/interface-hook-probe"
```

In a root-capable container without systemd as PID 1, use a disposable cgroup
instead. Run from the repository root after building the probe:

```sh
sudo sh -s -- "$PWD" <<'SH'
set -eu
root=$1
group=/sys/fs/cgroup/clearwire-interface-fixture-$$
mkdir "$group"
trap 'rmdir "$group"' EXIT
sh -c 'echo $$ > "$1/cgroup.procs"; exec python3 "$2" --run "$3"' sh \
    "$group" "$root/scripts/interface-hook-fixture.py" "$root/target/interface-hook-probe"
SH
```

The dedicated scope limits the privileged helper to fixture processes. The
network namespaces disappear when the processes exit; no host adapters or routes
are changed. The probe binaries have a distinct pipe header and cannot be used
with `record --flow-events`. `LIBBPF_CFLAGS` and `LIBBPF_LIBS` can supply compiler
and linker flags when libbpf has no pkg-config metadata.

The decoder self-test uses constructed records only. Compilation or that check
alone does not prove live attribution. A successful live run proves only the
fixture's TCP/UDP veth paths in their known namespaces. The production helper additionally retains namespace and device-generation
identity. Physical Wi-Fi and VPN paths still require hardware verification.

The Ubuntu 24.04 Codespace run on December 10, 2026 passed all eight directional
payload checks for one process using both devices concurrently. See
[the session results](docs/SESSIONS.md#2026-12-10--prove-packet-hook-association-over-two-veth-paths)
for exact bytes, intervals, checks, and remaining limits. In a PID namespace,
the fixture verifies the captured process start time before matching BPF's
initial-namespace PID; it does not treat the container-local PID as that ID.

### Reproduce production scope verification

After `cargo build --release --locked`, run the fixture below from a root-capable Linux environment with cgroup v2, BPF, libbpf development files, Clang, iproute2, util-linux, and Python 3. It creates disposable network namespaces and only synthetic endpoints. Use a fresh output directory each time.

```sh
sudo sh -s -- "$PWD" <<'SH'
set -eu
root=$1
group=/sys/fs/cgroup/clearwire-interface-fixture-$$
mkdir "$group"
trap 'rmdir "$group"' EXIT
sh -c 'echo $$ > "$1/cgroup.procs"; exec /usr/bin/python3 "$2" --recorder "$3" --output "$4"' sh \
    "$group" "$root/scripts/verify-interface-scope.py" \
    "$root/target/release/traffic-monitor" "$root/target/interface-scope-proof"
SH
```

The JSON report includes exact payload assertions, half-open UTC nanosecond intervals, separate Linux adapter-counter deltas, CLI breakdowns, selection changes while the desktop is absent, route failover, no-route behavior, disconnect/reconnect, device-index reuse, unresolved ownership, synthetic system-service cgroup evidence, and recorder restart/duplicate-writer checks. Service cgroup evidence is not a claim that Codespaces runs a systemd service manager.

After a production desktop build, run `dbus-run-session -- /usr/bin/python3 scripts/verify-scoped-ui.py` in an X11 session (or under `xvfb-run -a`). Set `CLEARWIRE_UI_BINARY=/usr/bin/traffic-monitor-desktop` and `CLEARWIRE_RECORDER_BINARY=/usr/bin/traffic-monitor` to check the installed package. The isolated synthetic database checks the 80 MB / 20 MB same-application split, app/interface intersections, calendar, Speed, App Usage, Map, Settings persistence, panel D-Bus rates/graph/calendar, and compact layout. Screenshots land in ignored `target/interface-scope-review/`. The fixture reloads at each requested window size because WebKitWebDriver viewport changes can leave stylesheet media queries stale; it verifies the rendered layouts, not native interactive resize transitions.

To reconcile the actual completed fixture database against raw SQL, the CLI, and the installed UI over a matching UTC interval, make a readable copy of the synthetic database, then run:

```sh
sudo install -o "$(id -u)" -g "$(id -g)" -m 600 \
    target/interface-scope-proof/scope-fixture.sqlite3 target/captured-for-ui.sqlite3
xvfb-run -a dbus-run-session -- /usr/bin/python3 scripts/verify-recorded-scope-ui.py \
    --db target/captured-for-ui.sqlite3
```

This check uses the recorded adapter totals and application rankings as independent SQL expectations and verifies the installed app's tree, calendar, Speed, app/interface selection, App Usage, and Map. The separate UI fixture also verifies panel rates, recent graph, calendar totals, and 1360×900, 900×650, and minimum 640×515 layouts.
