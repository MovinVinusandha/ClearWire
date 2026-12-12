# ClearWire 62e5bb Linux preview verification · 2026-12-11

The exact baseline built and its installed app list and native GNOME menu passed the checks below. **The full milestone remains pending**: this environment cannot verify a real Ubuntu GNOME login, systemd user-service workflow, or logout/login. No product source fix was needed.

## Source and build

- Commit: `62e5bb318a10cfa21bfc5e1267dfe0ec7c512ad7`.
- Detached build worktree: `target/clearwire-62e5bb-review/worktree`. Full HEAD verified before and after; tracked status empty both times. The original dirty `feat/panel-preview` checkout and existing detached sibling were preserved.
- Read baseline AGENTS.md, README.md, CONTRIBUTING.md and relevant/latest session notes. No later interface-scoped capture changes or uncommitted sidebar changes entered the build.
- Ubuntu image: `ubuntu:24.04`, digest `sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391`.
- Build userspace: Ubuntu **24.04.5 LTS amd64**; Rust **1.99.0**, Node **22.23.1**, npm **10.9.8**.
- Script command, inside disposable Ubuntu, with the worktree mounted at `/source`:

```sh
export PATH=/opt/node-v22.23.1-linux-x64/bin:/rust-toolchain/bin:$PATH
export CARGO_HOME=/build/cargo-home
cd /source
./scripts/build-linux-preview.sh
```

The script used `npm ci`, both Cargo lockfiles, locked CLI and desktop release builds, extension generation, dpkg-shlibdeps and the Tauri Debian bundler. Outputs were isolated from the main checkout. The prior Fedora invocation exited 1 with `Build the preview on Ubuntu 24.04 amd64.`; its guard was not bypassed. No patched build exists.

## Package

[Download the local .deb](../target/clearwire-62e5bb-review/traffic-monitor_0.1.0-preview.1_amd64.deb)

- Package/version/architecture: `traffic-monitor` / `0.1.0-preview.1` / `amd64`.
- Size: **9,655,788 bytes**.
- SHA-256: `f1399f0026738115ebc6a3d7bc486e76785f98d8cbdbacb7cf048153b14ceaf6`.
- Present: `/usr/bin/traffic-monitor-desktop`, `/usr/bin/traffic-monitor`, `/usr/lib/systemd/user/traffic-monitor.service`, `Traffic Monitor.desktop`, hicolor PNG icon, and system extension `clearwire-panel@traffic-monitor` v3.
- Extension includes `extension.js`, `metadata.json`, `stylesheet.css`, and every local JavaScript import: `calendar.js`, `timeRange.js`, `trafficBytes.js`. Recursive local-import existence check passed.
- APT installation passed inside disposable Ubuntu. No maintainer scripts, recorder enablement symlink, or recorder process appeared at installation. `systemctl --global is-enabled traffic-monitor.service` reported `disabled`. The unit runs `/usr/bin/traffic-monitor record`.

## Installed session and acceptance table

Tests used a fresh unprivileged container account, temporary XDG history/preferences, installed `/usr/bin` binaries and working directory outside the source checkout. GNOME **46.0** ran as the actual X11 window/compositing manager on Xvfb. A private system D-Bus and logind were started inside the container. A test-only helper extension enabled Shell inspection; mouse/key events exercised the real native menu. No host extension, recorder, login preference or personal history was changed.

This was **not a GDM login or a running systemd user manager**. Containers shared the Fedora host kernel **7.2.15-300.fc45.x86_64**, rather than an Ubuntu kernel. Both libvirt session and system inventories were empty; `/dev/kvm` was absent. Docker supplied build/test isolation, not a replacement for fresh-login acceptance.

| Check | Result and evidence |
| --- | --- |
| App list | Passed installed transfer: curl under All connections; received bytes grew; selection showed curl Speed and Summary, `/usr/bin/curl`, 0 B sent and 2,097,506 B received. |
| Display modes | All four rendered in actual GNOME top bar; labels below. Controlled loopback traffic covered live rendering; it does not prove a routed one-direction change. |
| Native menu | Click opened; graph end advanced from 1796999561 to 1796999567; Escape/outside click dismissed; another click reopened. |
| Totals | Native menu, desktop calendar and read-only SQLite matched **2,771,718 B sent / 2,771,718 B received**. Menu rounded to 2.77 MB each. |
| Parent/detail/history | Installed native fixture: narrowed App A detail 100/600 B retained parent menu 3,050/7,150 B; yesterday menu 1,301/1,829 B stayed pinned while a fresh 120,000/9,000,000 B sample appeared in recent data. |
| Adapter source | Installed native fixture: historical custom-adapter totals 500/3,000 B; measured current rates 200 B/s sent and 1 KB/s received. Physical adapter behavior remains pending. |
| Idle/stopped | Synthetic idle showed 0 B/s in the actual top bar; stopped transfer run showed `Recording stopped`, retained totals and an open menu. Residual automation TCP traffic prevented treating post-transfer live rates as network-wide zero. |
| Recorder ownership | Second installed recorder exited 75 against the owned database. Foreground recorder stopped independently of UI/menu. Actual systemd user-unit start/enable behavior pending. |
| Window reopen | Native Open ClearWire recreated the window; history totals remained equal. App was then quit and relaunched from GNOME application search; history, enabled panel, Both mode, Recorded applications source and stopped-recorder state persisted. |
| Fresh login | **Pending**: no disposable booted Ubuntu GNOME guest with GDM and a real systemd user manager was available. |

### Actual live mode labels

| Mode | Rendered label |
| --- | --- |
| Upload only | `↗ 149 KB/s` |
| Download only | `↙ 145 KB/s` |
| Combined | `257 KB/s` |
| Both | `↗ 122 KB/s  ↙ 135 KB/s` |

Labels were sampled at different instants, so Combined should not be compared arithmetically with the separately captured Both label. The synthetic fixture also checked the four formatting modes.

## Controlled transfer and accounting

Native transfer interval: **[1796999544, 1796999579)**, **2026-12-11T14:32:24Z through 2026-12-11T14:32:59Z**, inclusive start/exclusive end. Calendar comparison used This Hour, **[1796997600, 1796999579)**; recording had stopped, so later unrecorded seconds in the same parent hour did not change totals. Session timezone was UTC; the test date is December 11 in Asia/Colombo too.

Client command:

```sh
/usr/bin/curl -q --noproxy '*' --fail --silent --show-error \
  --limit-rate 128K --output /dev/null --write-out '%{size_download} body bytes\n' \
  http://127.0.0.1:18080/payload.bin
```

The synthetic server accepted the connection, waited five seconds for the baseline, sent 32 chunks of 65,536 bytes at half-second intervals, then held the connection until the final recorder sample and shutdown. Curl reported **2,097,152 body bytes**. Its sampled received count grew **131,156 → 524,426 B**, and final CLI/desktop received total was **2,097,506 B**. The extra **354 B** is 66 B of response headers plus 288 B of chunk framing. The request preceded the socket baseline, so recorded curl sent bytes were 0. The final five-byte chunk terminator was released after recording stopped.

The installed read-only CLI history command used `--from 1796999544 --to 1796999579` and reported `/usr/bin/curl`, `127.0.0.1:18080`, **2,097,506 received / 0 sent**. The Python server had the corresponding sent bytes. Global totals also included synthetic local WebDriver/desktop automation traffic. They are not the curl payload total.

All connections remains computer-wide observed application traffic, including services/Unattributed. Loopback kernel counters separately measured **3,659,614 B each way** in this interval, including protocol overhead, automation and counter-scope/sampling differences. No equality with application or payload counters was assumed. The guest had a routed veth `eth0`, but it was not a classified Wi-Fi/Ethernet main adapter; no physical-main-interface or VPN claim is made.

## Screenshots and raw evidence

- [App list during body transfer](../target/clearwire-62e5bb-review/logs/installed-curl-transfer.png).
- [Actual top bar and open updating menu](../target/clearwire-62e5bb-review/logs/native-open-menu-updated.png).
- [Stopped menu and calendar totals](../target/clearwire-62e5bb-review/logs/native-settled-menu.png).
- [Installed app in GNOME application search](../target/clearwire-62e5bb-review/logs/native-app-menu-search.png) and [relaunched app with retained history](../target/clearwire-62e5bb-review/logs/native-app-menu-launched.png).
- [Narrowed detail and parent menu](../target/clearwire-62e5bb-review/logs/native-fixture-narrowed-current.png), [historical menu with recent activity](../target/clearwire-62e5bb-review/logs/native-fixture-historical-live-edge.png), [adapter menu](../target/clearwire-62e5bb-review/logs/native-fixture-historical-adapter.png).
- [Native transfer exact values](../target/clearwire-62e5bb-review/logs/native-transfer.json), [matching installed CLI](../target/clearwire-62e5bb-review/logs/native-history.txt), [mode/interaction results](../target/clearwire-62e5bb-review/logs/native-menu-results.json), [menu totals](../target/clearwire-62e5bb-review/logs/native-settled.json), [native synthetic fixture](../target/clearwire-62e5bb-review/logs/native-fixture-results.json).
- [Build log](../target/clearwire-62e5bb-review/logs/build-full.log), [package inventory](../target/clearwire-62e5bb-review/logs/package-contents.txt), [package control](../target/clearwire-62e5bb-review/logs/package-control.txt), [check results](../target/clearwire-62e5bb-review/logs/check-results.txt).

Screenshots were opened and inspected. Test scripts and detailed attempts remain under ignored `target/clearwire-62e5bb-review/`. Initial harness failures (inactive panel query, reused TCP port, absent container buses/logind, D-Bus activation environment, button allocation and replacement window handle) were fixed only in that test harness. They required no product changes. Captured databases were temporary and were removed; retained evidence contains synthetic loopback/documentation endpoints and aggregate values.

## Checks actually run

All passed in Ubuntu: root and desktop `cargo fmt --check`; root and desktop `cargo clippy --locked --all-targets -- -D warnings`; root `cargo test --locked` (18 tests); desktop locked tests (10); `npm ci`; frontend typecheck; `node desktop/calendar.test.mjs`; locked CLI/desktop release builds through the preview script; original `scripts/verify-panel.py` on private D-Bus/Xvfb; installed native fixture adapted from that script; installed controlled-transfer/native-menu/lifecycle harnesses. Shell syntax, Python harness compilation and tracked diff checks also ran. Root formatting/Clippy/tests additionally passed on Fedora. Reproducible commands are in `build-in-ubuntu.sh`, `check-in-ubuntu.sh`, `install-and-check.sh`, `native-transfer.py`, `native_harness.py` and `native-fixture.py` under the review directory.

## Install/run and remaining acceptance

Use a disposable Ubuntu 24.04 amd64 GNOME guest, not the daily-use host:

```sh
sudo apt install ./traffic-monitor_0.1.0-preview.1_amd64.deb
systemctl --user daemon-reload
# Start recording only when desired:
systemctl --user start traffic-monitor.service
# Optional, separate choice for future logins:
# systemctl --user enable traffic-monitor.service
```

Launch **Traffic Monitor** from the application menu (the packaged launcher name). Enable **ClearWire Panel** in GNOME Extensions, or run `gnome-extensions enable clearwire-panel@traffic-monitor`; sign out/in if the Shell has not discovered the extension. In the baseline UI, open **Settings → Panel indicator**, enable **Show panel indicator** and choose the display mode. **Network usage → Recorded applications** selects global app totals. Select **All connections** and a current parent period for the curl test. This baseline keeps the source selector in Settings.

Remaining reproducible gate: boot a fresh Ubuntu GNOME VM with a routed Wi-Fi/Ethernet-class adapter, install this exact SHA, use a fresh account, start the packaged systemd user service, repeat the transfer/menu checks, choose login startup explicitly, log out/in, verify extension discovery/saved mode/service state, then launch the app and reopen its menu. Also exercise a clear routed direction change, actual main-adapter accounting, and GNOME Wayland. The native X11 results and simulated adapters do not close those gaps. No release approval, tag, push, publication, or daily-use-system installation was performed.
