# Fedora RPM preview · 2026-12-12

## Source and build

Remote `refs/heads/main` and local main both resolved to `4077558076d86016e4261cf9cd6a9b6ae6599cbe`. Work is uncommitted on `build/fedora-rpm-preview` in `target/fedora-rpm-worktree`. The original main worktree's Ubuntu report and modified session notes remain untouched. No merge, tag, push or publication was performed.

Inspected `feat/interface-scoped-monitoring:scripts/build-fedora-preview.sh` at `9c90dc2`; ported only the RPM bundler/file-map approach. Main's Ubuntu script defines the component set. No feature-branch collector, capture helper, privileged service, policy or Settings changes were imported. Main's All connections behavior and display-only panel Settings were verified by the installed regression fixture.

Rebuild from the packaging worktree on Fedora:

```sh
./scripts/build-fedora-preview.sh
```

Environment: Fedora Workstation **45**, **x86_64**, GNOME Shell **51.1**, kernel `7.2.15-300.fc45.x86_64`; native local compilation with both Cargo lockfiles and `npm ci`. No GitHub Actions. Build prerequisites and destination setup are in README. The application Version stays `0.1.0`; RPM Release is `0.preview.1.fc45`. RPM's `labelCompare` verified `0.preview.1.fc45 < 0.preview.2.fc45 < 1.fc45` at that Version and Epoch 0.

Artifact: `target/fedora-preview/traffic-monitor-0.1.0-0.preview.1.fc45.x86_64.rpm` relative to the packaging worktree, **9,658,271 bytes**. An identical convenience copy is at `target/fedora-rpm-preview/traffic-monitor-0.1.0-0.preview.1.fc45.x86_64.rpm` in the original worktree.

```text
SHA-256 b6a0e2e10b5b65ae5ce4101ca123cc079bf45a14ce9c1c5c2c01ab09f83554e7
```

Source delta: `scripts/build-fedora-preview.sh`, README Fedora instructions, Unreleased changelog, this report and the dated session entry. No application source or lockfile changes. The ignored evidence directory contains `packaging-initial.patch` for review; the source commit plus that uncommitted diff identifies the build inputs. The final documentation was completed after building and testing.

## Package inspection and installation

Inspected RPM metadata, file manifest, dependencies, scripts and installed linked libraries. It owns:

- `/usr/bin/traffic-monitor-desktop` and `/usr/bin/traffic-monitor`.
- `/usr/share/applications/Traffic Monitor.desktop`, its icon, and Tauri's GStreamer asset plugin.
- `/usr/lib/systemd/user/traffic-monitor.service`, with `ExecStart=/usr/bin/traffic-monitor record`.
- `/usr/share/gnome-shell/extensions/clearwire-panel@traffic-monitor`, version **3**, supporting Shell **45–51**, with `extension.js`, `calendar.js`, `timeRange.js`, `trafficBytes.js`, stylesheet and metadata. Every relative JS import resolves inside the package.

Declared dependencies include GTK3, WebKitGTK 4.1, SQLite, hicolor icons and GStreamer/base plugins; the bundler also declares GTK/WebKit ELF sonames. Both installed executables' `ldd` checks resolved. The local metadata has no signature or source RPM, and the upstream Cargo metadata supplies no license string. There are no package scriptlets and no enable/start/preset commands. Installation created no recorder enablement symlink. The user service and panel preference remain opt-in. No Rust, Node.js or checkout is required to run the installed package.

Normal local-file installation, from this worktree:

```sh
sudo dnf install ./target/fedora-preview/traffic-monitor-0.1.0-0.preview.1.fc45.x86_64.rpm
```

This preview is unsigned. This laptop's RPM policy is `_pkgverify_level all`, which rejects unsigned files even with DNF's GPG check disabled. The successful test used DNF4 with an isolated temporary HOME containing `%_pkgverify_level digest`, then removed that temporary configuration. README contains the exact temporary-HOME command for this policy. No host policy was changed. DNF resolved all dependencies against the Fedora runtime already present in the disposable system overlay; downloading missing dependencies into a fresh Fedora installation remains untested.

Podman failed its UID-map setup, sudo inside this execution environment cannot elevate, and a fresh DNF install-root attempt encountered unavailable mirror packages. Instead, Bubblewrap provided a disposable copy-on-write `/usr` and `/etc`, a private RPM database snapshot, private user directories, private process/network namespaces and a private session bus. Host paths were read-only. DNF4 installation and removal completed, and `rpm -V traffic-monitor` passed. Distribution triggers emitted expected missing-system-bus/shutdown-inhibition warnings; an initial read-only ldconfig-cache failure was resolved with a private writable cache before the successful transaction. These were environment setup issues, not changes to the RPM.

## Installed application and controlled transfer

GNOME launched the installed `Traffic Monitor.desktop` entry. `/proc/PID/exe` resolved to `/usr/bin/traffic-monitor-desktop`; its SHA-256 was `aa4c99c1ee16079e293d0f3069e6c572412c7d0e7d13677bbbdb7e25a43991b0`, matching the installed RPM payload. CLI SHA-256 was `19472fbfe98dd4f0afa7a9251776de9ad2ac4401484cb879203b1b98dd4f1fbe`. The installed CLI ran from `/tmp` outside the checkout. The recorder ran directly as `/usr/bin/traffic-monitor record` with temporary XDG state; no real recorder service was changed. A second recorder exited 75 as expected.

A private-network loopback HTTP server held the TCP connection open for a baseline, sent a **2,097,152-byte** body in 64 KiB chunks at approximately 128 KiB/s, and retained the socket for final samples. The client was installed `/usr/bin/curl`, selected under All connections. Its recorded received total increased from **262,246** to **655,516 B** across multiple samples.

The desktop detail interval shown in `native-settled-transfer.png` is **[1797042600, 1797046184)**, or **2026-12-12 08:00:00–08:59:44 Asia/Colombo** (**02:30:00–03:29:44 UTC**). The installed CLI was queried over those exact bounds against the retained synthetic database:

| Surface / scope | Sent B | Received B |
| --- | ---: | ---: |
| Desktop selected curl / Summary | 0 | 2,097,506 |
| Installed CLI curl, same interval | 0 | 2,097,506 |
| Read-only SQLite curl, same rows | 0 | 2,097,506 |
| Desktop parent calendar, all apps | 2,732,367 | 2,732,633 |
| Native menu exact bytes, all apps | 2,732,367 | 2,732,633 |
| D-Bus and read-only SQLite, all apps | 2,732,367 | 2,732,633 |

The actual response is `HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n` (66 B), followed by 32 chunks of `10000\r\n` (7 B), 65,536 body bytes and `\r\n` (2 B): **66 + 32 × 9 = 354 B**. The final `0\r\n\r\n` was sent after recording stopped and is outside the sampled interval. Request bytes occurred before the baseline, so curl's sampled sent total is zero. This is sampled TCP accounting, not a claim that curl sent no network data. Parent totals additionally contain the local server and WebDriver/control traffic. Loopback interface counters include their packet overhead and are a separate scope.

Closing/reopening through the extension while recording retained curl history. After stopping the recorder, a full quit/relaunch retained history, the enabled indicator and Combined mode, and reported Recording stopped. One immediate post-reopen headless screenshot has an unpainted sidebar although DOM totals and saved data were readable; normal GPU-session redraw remains a visual verification limit.

## Native GNOME panel

A real GNOME Shell **51.1 Wayland compositor**, with a virtual 1360×900 monitor, ran in the isolated environment. This is native GNOME rendering/input, not a simulated panel, but it is not a real GDM login. A temporary test helper enabled Shell inspection and virtual pointer/keyboard input. No helper or extension was installed into the real user's extension directory.

Shell reported the loaded extension path as `/usr/share/gnome-shell/extensions/clearwire-panel@traffic-monitor`, version 3, enabled state 1. No user-installed copy shadowed it. Settings enabled Show panel indicator and selected each mode. During the controlled transfer, actual panel labels included:

| Mode | Observed panel text |
| --- | --- |
| Upload only | ↗ 187 KB/s |
| Download only | ↙ 169 KB/s |
| Both | ↗ 147 KB/s · ↙ 147 KB/s |
| Combined | 271 KB/s |

These are sequential observations of global recorded app traffic, not simultaneous directional measurements of curl alone. In a separate synthetic test, a panel click opened the native menu, the five-minute graph's right edge advanced, Escape and outside clicks dismissed it, a second click reopened it, and another panel click closed it. The final graph end advanced from `1797046310` to `1797046317`.

The final synthetic native test used UTC to avoid the existing fixture's ambiguous first-column selection near the beginning of a local clock hour. Its settled previous-day menu and desktop calendar both reported **1,301 B sent / 1,829 B received**, matching read-only fixture rows. Narrowing the center detail interval to **[1796950800,1796954400)** (01:00–02:00 UTC on December 11, with no matching selected-app data) preserved those parent-day native totals. The standard fixture also matched hour totals **3,050 / 7,150 B**, migrated legacy adapter preferences to global All connections, verified all modes and followed a live sample independently of a pinned previous day.

Native screenshots were opened and visually inspected. Harness retries addressed changed GNOME 51 virtual-input/screenshot APIs, asynchronous window loading, an unsupported WebKit screenshot request, an ineffective in-process RPM macro override (replaced by temporary HOME configuration), and calling protected actions from the wrong D-Bus sender. The successful harness routes actions through the extension. No product fixes were made for these attempts.

## Checks and remaining gates

| Check | Result |
| --- | --- |
| Root / desktop formatting and locked Clippy | PASS |
| Locked Rust tests | PASS: 18 root + 10 desktop |
| npm ci, TypeScript, calendar tests | PASS |
| Both locked release builds and RPM bundle | PASS |
| Shell syntax, invalid Release rejection, diff whitespace | PASS |
| RPM manifest, JS imports, dependencies, service and opt-in inspection | PASS |
| DNF4 isolated install, rpm verification, removal and reinstall | PASS with temporary unsigned-preview policy exception |
| All package-owned files removed; synthetic history hash unchanged | PASS |
| Installed launcher, CLI, selected app accounting and history relaunch | PASS; headless redraw limitation above |
| Native Wayland panel modes, menu input, graph and parent-period totals | PASS |
| Real systemd user-service start/stop/enable/disable | UNVERIFIED: no isolated login/user manager |
| Real GDM logout/login, enabled and disabled recorder startup | UNVERIFIED |
| Fresh Fedora dependency downloads; physical routed traffic | UNVERIFIED |

After DNF removal, every path in the RPM manifest was absent, and retained synthetic history SHA-256 remained `7cc517d9c47459fa72248020ba1a08683755e43ff9f569214bdf83e6ebd525c1`. Reinstallation did not alter it. No host package, extension, recorder service, login preference or personal history was changed.

Next verifiable step: install this exact checksum in a disposable Fedora 45 GNOME login/VM with a real user manager, start the packaged user service, repeat the transfer, then verify enabled/disabled login startup and regular GPU Wayland redraw.

Evidence remains under ignored `target/fedora-evidence/` in the original worktree: `installed-transfer.json`, `installed-history-exact.txt`, `native-results.json`, `launcher-results.json`, package/DNF inspections and synthetic test harnesses. Screenshots: `installed-app-list.png`, `installed-curl-transfer.png`, `native-live-transfer.png`, `native-settled-transfer.png`, `native-open-menu.png`, `native-open-menu-updated.png`. These are disposable synthetic evidence, not personal browsing captures.

## Preview 2 login acceptance update · 2026-12-12

The user reports that preview 2 passed both enabled and disabled recording-at-login checks after logout/login in a real Fedora session. These checks are complete as **user-reported** testing; see [preview 2 acceptance](FEDORA_RECORDING_STARTUP.md#user-reported-real-fedora-login--2026-12-12). The automated preview 1 environment and measurements above remain historical evidence and are not attributed to the user's manual run. Fresh dependency downloads, physical routed traffic and regular-session redraw remain open.
