# Development sessions

## 2026-11-30 · First Linux collector

Built the Rust terminal monitor using Linux interface byte counters. The parser test passed and the monitor ran on loopback. Physical-interface behavior still needs a host check.

## 2026-11-30 · Project workflow

Established a main-branch workflow with focused commits, release notes, flag conventions and repository-local agent guidance. The first milestone remains application and destination attribution. Next, verify a controlled download appears under its owning app and compare the direction and byte delta against the selected interface. Record any unattributed traffic separately.

Verification passed with cargo fmt, Clippy across all targets with warnings denied, the locked offline test suite (one test), and the skill frontmatter validator.

## 2026-11-30 · Linux TCP application view

Added the opt-in `cargo run --locked -- --apps` mode. It samples Linux IPv4 and IPv6 socket diagnostics about once per second, reads the kernel's socket-lifetime `TCP_INFO` byte counters, and matches socket inodes to visible procfs descriptors. Direct diagnostics preserve the distinction between measured zero and a field the kernel omitted. One row per socket cookie avoids repeating bytes for shared descriptors. Inaccessible or departed owners can leave measured rows labeled `Unattributed`.

`cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked` passed. The tests covered interface parsing, missing and zero-valued TCP counters, scoped IPv6 endpoint formatting, shared ownership and disappearing descriptors. The sandbox rejected `NETLINK_SOCK_DIAG` with `Operation not permitted`. The loopback acceptance check ran on the Linux host as the ordinary user.

Two rate-limited curl processes received 1,048,576-byte files concurrently from a temporary loopback HTTP server on IPv4 and IPv6. There were nine samples with both client rows. Each rose from 164,016 received bytes at 1.0 seconds to 1,048,752 at 7.0 seconds, exactly the file plus 176 response-header bytes before FIN. The server rows reported matching sent bytes. The IPv4 client sent 90 request bytes and the IPv6 client sent 86. An idle socket showed zero bytes in both directions, and both curl rows disappeared after their processes exited. The README command separately delivered 8,388,608 body bytes and displayed 16 curl samples with the receive counter rising from 983,135 to 8,388,810 bytes.

The default `cargo run --locked` mode continued to show the loopback interface, including a sample at 333.1 KiB/s in both directions. Over the interval ending at the 7.0-second TCP sample, the raw loopback interface counters increased by 2,180,934 bytes in each direction. The two clients together counted 2,097,504 received bytes and 176 sent bytes over their socket lifetimes. Loopback counts the same packet on interface transmit and receive, and the interface delta includes TCP/IP headers, ACKs and any other loopback traffic. The two measurement windows are only approximately aligned.

Polling can miss short-lived sockets and the end of a transfer. Live coverage was verified on loopback only. Physical interfaces, VPNs and cross-user ownership restrictions still need host checks. Next, persist sampled socket deltas by application and destination, and verify that a reconnect starts a new series while unresolved-owner bytes remain visible.

## 2026-11-30 · Local SQLite usage history

Reviewed `feat/linux-app-usage` at `052178c`. Formatting, Clippy and all three tests passed before fast-forwarding `main` and creating `feat/usage-history`. Added opt-in recording and read-only time-range queries for application and remote endpoint totals and separately recorded interface totals. First readings establish baselines in memory. History groups by Linux process name across PIDs and keeps unresolved owners under `Unattributed`.

`cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked` (six tests), `cargo build --locked`, and `git diff --check` passed. Deterministic tests covered socket baselines, reconnects, missing and reset counters, unavailable owners and cookies, interface baselines and replacement, SQLite rollback and reopening, time-range boundaries, and selecting one interface. The default live interface command still displayed `lo`. A history query for a missing database failed without creating a file, and Git ignored the database and common SQLite sidecars.

The sandbox denied `NETLINK_SOCK_DIAG`. The acceptance check ran on the Linux host in an isolated user and network namespace using `unshare --user --map-root-user --net` and `ip link set lo up`. A temporary Python HTTP server sent three 524,288-byte chunks to `curl --limit-rate 256K` at `127.0.0.1:18080` and withheld the final body byte until after sampling. The check ran `traffic-monitor --apps` alongside `traffic-monitor record --db "$db"` and reopened the temporary database with `traffic-monitor history --db "$db" --from "$from" --to "$to"` after each recorder exit.

At the first plateau before recording, the curl socket had 524,351 received bytes and 90 sent bytes. At the second plateau it had 1,048,639 received and 90 sent. After stopping the recorder, the history query returned 524,288 received and 0 sent for curl at the same endpoint. Restarting while the socket stayed open and idle left both history totals unchanged. After the third chunk, the live socket had 1,572,927 received and 90 sent. A second stop and reopen returned 1,048,576 received and 0 sent. Curl completed with 1,572,865 body bytes and its live row disappeared. The request's 90 sent bytes preceded the first baseline.

For the same intervals, the `--interface lo` query and raw `/proc/net/dev` deltas agreed. Each direction increased by 527,616 bytes in the first recording window and by 1,055,232 bytes over both windows. Loopback counts the packets in both interface directions, and those counters include TCP/IP overhead and ACKs. The temporary database and sampling logs were removed.

Polling can miss short sockets, the end of a transfer, and bytes across gaps and restarts. Live checks covered loopback only. Physical interfaces, VPN paths and restricted cross-user ownership remain unverified. Next, verify a long transfer over a physical interface and then through a VPN while querying each interface independently. The desktop milestone can use the persisted samples to verify that the application tree, graph and summary share the same selection and time range.

## 2026-11-30 · Linux desktop history browser

Reviewed `feat/usage-history` at `c1ab2c6` and reran formatting, Clippy and the six locked tests before fast-forwarding `main` and starting `feat/desktop-history-ui`. Added a Tauri, React and TypeScript window with one application or endpoint selection and UTC interval shared by the searchable tree, bandwidth graph and exact-byte summary. The desktop and CLI share the SQLite application totals query. The desktop reads catalog and time buckets in one read-only transaction. Opening the window preserves opt-in recording, and the GTK file picker can switch databases.

The final Linux acceptance run used the production executable with WebKitWebDriver and a temporary recording in an isolated network namespace. A rate-limited curl request was followed by a staged loopback download. For `curl` at the recorded `127.0.0.1:18080`, the native summary, the sum of every graph bucket inspected with the keyboard, and CLI `history` each returned **1,572,977 received bytes** and **786,432 sent bytes** over `[1796056600, 1796056615)` (16:36:40 through 16:36:55 UTC, end exclusive). Seven 1-second buckets contained recorded deltas. The recorder committed newer samples during the check. Curl completed with 1,048,576 uploaded and 1,572,865 downloaded HTTP body bytes.

Verified tree search, arrow-key expansion, keyboard selection, visible focus, bucket inspection, pointer zoom, UTC range entry, reset, and refresh preserving selection and expansion. Checked the rendered chart and panes at 1,360 × 900, 800 × 620, and 700 × 600. The native chooser opened a separate synthetic database containing two groups for one endpoint and kept the totals scoped to the selected app. Verified Unattributed, measured zero, unavailable values, an empty interval, a missing database that created no files, and the distinct error for a corrupt file. Reviewed the changed frontend with the installed project Web Design Guidelines skill. Fixed a WebKit row painting issue and made the UTC fields and compact pane labels fit.

Passed root and desktop Rust formatting and Clippy, the six locked root tests, the locked CLI build and help check, npm clean install and TypeScript checks, the locked Tauri production build, and `git diff --check`.

The recorder stores changes to TCP counters, so a blank bucket can indicate idle traffic or missing samples. This milestone verified native Linux/X11 and isolated loopback. Next, measure query and tree responsiveness with a long, high-cardinality recording while the recorder continues writing.

## 2026-11-30 · Light desktop redesign

Redesigned the desktop UI on `feat/desktop-history-ui` with continuous light panes and a compact application source list. Sampled the supplied light reference's ivory, neutral gray, lavender-pink, and sky-blue tones. Kept the bandwidth graph central, added a recorded-bucket overview that zooms to the peak, and moved precise UTC limits and presets into a keyboard-accessible popover. The summary shows readable units and exact bytes together. The Tauri commands, SQLite schema, and CLI paths are unchanged.

Installed the project-local Frontend Design and shadcn skills, used shadcn's popover and field guidance with native HTML, and reviewed the changed frontend against Web Design Guidelines. Visually checked the production window at 1,360 × 900, 960 × 520, and 700 × 600. The compact comparison uses the existing 520 px native minimum height. The narrow layout stacks the graph and scrollable summary while keeping the source list and its footer visible.

The Linux/X11 native check used a temporary synthetic history with multiple applications, shared endpoints, gaps, and a visible spike. The CLI, native summary, and sum of every inspected graph bucket agreed for `curl` at `203.0.113.48:443` over `[1796030280, 1796030503)`: **19,120,185 B sent** and **55,907,062 B received**. Verified keyboard selection, expansion, focus, search, independent scrolling, popover entry and Escape, drag and peak zoom, presets and reset, selection after refresh, measured zero and unavailable counters, and empty, missing, and corrupt histories. The native picker opened a second read-only database.

Passed TypeScript checks, a locked Tauri production build, root and desktop Rust formatting, root Clippy, all six locked Rust tests, and `git diff --check`. The redesign and skill installs are on the feature branch pending follow-up on the reported issues. Next, reproduce those issues once details are available and repeat the accessibility review with a Linux screen reader on the desktop build.

## 2026-11-30 · History navigation and dense graphs

Updated the desktop history footer with previous and next windows, zoom buttons, and the existing range presets, exact UTC fields, and reset. The taller mirrored overview keeps the strongest recorded rate per display column and scales sent and received separately. The main graph labels its logarithmic scale when spikes would obscure smaller rates. The bottom slider now changes the shared time window, while separate buttons step through bucket details. The summary follows the active selection and interval and reports average and peak-bucket bandwidth alongside exact totals.

Compared the native Linux/X11 window before and after at 1,360 × 900 with the same curl selection and 48-hour range. The fixture contained 139,202 synthetic deltas. Checked quiet traffic beside the spike, both overview directions, footer navigation and peak zoom, keyboard and pointer time zoom, end-exclusive UTC entry, bucket inspection, ranking selection, refresh, and a 700 × 600 layout with no page overflow. The graph bucket sums, summary, and CLI agreed on 289,445,015 B sent and 19,250,581,129 B received for curl over `[1795857600, 1796030400)`. Also compared a narrower window and the shared endpoint `203.0.113.48:443`, scoped to curl, and checked displayed average and peak rates against the recorded buckets.

TypeScript, the locked Tauri production build, root and desktop Rust formatting, root Clippy, all six locked Rust tests, and `git diff --check` passed. The overview uses independently scaled peak rates for readability, while summary peaks depend on the selected bucket width. Next, check the zoom slider and bucket announcements with a Linux screen reader. Changes are left uncommitted for review.

## 2026-11-30 · Shared totals and chart styles

Changed the right panel to show exact sent and received totals for the selected application or endpoint and active UTC interval. Top Applications stays visible while inspecting an app or endpoint. Choosing a ranked row reveals it in the tree and updates the graph and totals without changing the time range. Removed the open-database button, filename and read-only labels, and the visible graph help sentence. Search and refresh remain in the source pane.

Added gradient area and stacked bar chart styles inspired by shadcn's examples. Both use the existing recorded buckets, direction legend, gaps, zoom controls, and inspection readout. The area follows bucket boundaries without interpolating across gaps. Stacked bars represent combined measured bandwidth on the shown axis.

Verified the production Linux/X11 app using the existing 139,202-row synthetic recording. Tested mouse and keyboard ranking selection, clearing a search that hid the chosen app, both chart styles, stacked segment placement, legend labels, time zoom, endpoint selection, removed UI copy, and layout at 1,360 × 900 and 700 × 600. The summary, Tauri buckets, and CLI agreed on 289,445,015 B sent and 19,250,581,129 B received for curl over `[1795857600, 1796030400)` in both styles. Totals also agreed after switching apps, zooming, and selecting the shared endpoint under curl. TypeScript, the production build, Rust formatting, Clippy, six Rust tests, and `git diff --check` passed. Next, repeat the ranking and chart-style checks with a Linux screen reader.

## 2026-12-01 · Chart styling and hover details

Replaced the gradient view with a solid, curved stacked area chart and updated the stacked bars and below-axis legends using the supplied chart screenshots as visual references. Both views use the same recorded rate scale and show each hovered bucket's UTC timestamp, sent and received rates, and exact bytes. Gaps break the area curves and have their own hover message. Keyboard bucket inspection and drag zoom remain available.

The native Linux/X11 app showed both hover styles with a small synthetic recording. A second run against the 139,202-row synthetic history checked exact tooltip values, gaps, tooltip containment at 700 × 600, keyboard inspection, and drag zoom. The curl summary, bucket sums, and CLI still agreed at 289,445,015 B sent and 19,250,581,129 B received across the full interval in either view, and agreed again after drag zoom. The production build, TypeScript, Rust formatting, Clippy, all six Rust tests, and `git diff --check` passed. Next, check the keyboard readout with a Linux screen reader.

## 2026-12-01 · Desktop Live mode

Fast-forwarded local `main` to reviewed commit `9bf1636` and created `feat/desktop-live-mode`. The read-only desktop app now follows a 300-second rolling window of committed TCP deltas. A serialized read updates the tree, graph, and summary together. Switching back to History restores its range. The Live footer reports the last recorded TCP timestamp and shows the opt-in recorder command when the window is empty. The timestamp can stay fixed while recording during a quiet interval.

The native production app on Linux/X11 discovered curl during a controlled 12 MiB loopback download without a manual refresh. The received bars appeared and the summary increased from 451,372 B to 968,174 B while the selected endpoint stayed expanded and focused. For the curl endpoint `127.0.0.1:18080` over the exact displayed interval `[1796096129, 1796096429)`, the summary, graph buckets, and CLI history agreed on 0 B sent and 11,787,477 B received. Socket sampling can miss transfer bytes before the first baseline or after the last observed sample.

Four Live/History round trips restored a custom UTC range and the selected endpoint. Checked the missing and empty database states, keyboard focus in the tree and bucket controls, focus after the selected endpoint aged out, a stable latest timestamp while the window advanced, and the 1,360 × 900 and 960 × 520 layouts. A delayed-read check verified that only the newest queued request runs, superseded results stay hidden, and leaving Live cancels polling.

Root and desktop Rust formatting, root Clippy, all six Rust tests, the locked CLI build, npm install from the lockfile, TypeScript, the locked Tauri production build, and `git diff --check` passed. Traffic verification covered loopback. Next, check Live navigation and the bucket readout with a screen reader on Wayland. Changes are left unstaged and uncommitted for review.

## 2026-12-01 · Follow latest in History

Added a Follow latest toggle below the History range controls. It uses the existing serialized SQLite snapshot reader and one-second polling delay. The interval follows the clock at its selected width, with a five-minute default when no interval exists. Navigation and zoom pause follow. Resuming uses the width of the interval being inspected.

Verified on the production Linux/X11 app with 4 MiB and 8 MiB rate-limited curl downloads from `127.0.0.1:18080`. The 45-second view discovered curl automatically and the received count grew from 671,267 B to 1,331,217 B. Zooming to the earlier peak froze the interval while the second download committed new data. Resuming caught up at the selected 11-second width. The summary, graph buckets, and CLI agreed on 3,422,315 B received in the paused interval `[1796097208, 1796097219)` and 5,199,574 B received in the resumed interval `[1796097225, 1796097236)`, with 0 B sent in both.

Checked keyboard focus in the tree, bucket controls, peak overview, toggle, and range buttons. Previous-window navigation, zoom, and the toggle paused following. Verified empty and missing databases and used delayed reads to check cancellation and stale-result handling. Root and desktop Rust formatting, Clippy, six Rust tests, npm install from the lockfile, TypeScript, the locked Tauri build, and `git diff --check` passed. Traffic verification covered loopback and the recorder's sampled TCP deltas. Next, check Follow latest and pause announcements on Wayland with a screen reader. Changes remain unstaged and uncommitted.

## 2026-12-01 · One desktop timeline

Removed the Live/History selector and separate live request branch. The shared timeline opens following the most recent five minutes. Follow latest and range navigation control the same tree, graph, and summary. The footer retains the latest recorded timestamp.

Verified with the production Linux/X11 desktop app and a temporary loopback recording that the range advanced, paused, resumed, and paused again on Reset to All History. Confirmed both old mode buttons were absent. TypeScript, the locked Tauri release build, Rust formatting, root Clippy, six Rust tests, and git diff --check passed. The Wayland screen-reader check remains pending.

## 2026-12-01 · Unified timeline drag and follow verification

Consolidated range requests into one timeline state and named the desktop section Traffic. The tree, graph, and summary use the same committed snapshot. Range-only changes keep the plot mounted while the next snapshot loads. A drag keeps its starting bucket anchored through a polling tick, and leaving follow cancels the next poll and discards any superseded result.

Ran the production Linux/X11 desktop app with separate 4 MiB and 8 MiB controlled curl downloads at `127.0.0.1:18080`. Curl appeared automatically in the initial five-minute range. The selected app’s recorded receive total grew from 1,166,353 B to 2,333,783 B. Held the drag past a polling tick, selected the earlier spike, and verified the fixed interval stayed in place through four seconds of new commits. The summary, graph buckets, and CLI agreed on 3,509,249 B received and 0 B sent for `[1796098081, 1796098091)`. Following caught up at the same 10-second width with the same plot, selection, expansion, and chart style. The resumed interval `[1796098097, 1796098107)` also matched the CLI at 5,295,018 B received and 0 B sent.

Verified a single Traffic section and Follow latest control, keyboard focus, hover, previous-window navigation, exact range entry, compact layout, missing and empty databases, and All History browsing from an empty recent window. The delayed-read check, Rust formatting, Clippy, six Rust tests, npm install from the lockfile, TypeScript, locked Tauri production build, and `git diff --check` passed. Traffic coverage was loopback. Next, check the timeline controls and inspection readout with a Wayland screen reader. Work remains unstaged and uncommitted.

## 2026-12-01 · Keep refreshing every time range

Removed Follow latest. The same serialized snapshot reader now polls for every interval. Exact and zoomed dates remain fixed and receive commits within their bounds. The Last 5 Minutes, Last Hour, and Last Day presets move with the clock, and All History extends as new records commit.

Verified the production Linux/X11 app with two controlled curl downloads at `127.0.0.1:18080`. The selected application’s receive total grew from 727,481 B to 1,144,955 B while an exact range and keyboard focus stayed in place. For `[1796098514, 1796098704)`, the graph, summary, and CLI agreed on 3,324,982 B received and 0 B sent. After zooming, new samples outside the displayed interval advanced the latest-recorded timestamp while the graph stayed on the selected dates. Verified the moving presets, expanding All History, and recovery from a missing database when All History was selected.

Rust formatting, Clippy, six Rust tests, npm install from the lockfile, TypeScript, the locked Tauri production build, and `git diff --check` passed. Native traffic verification covered loopback. Next, check range-menu and chart focus during automatic updates with a Wayland screen reader. Work remains unstaged and uncommitted.

## 2026-12-01 · Unified timeline keyboard and Orca review

Compared the working tree, including the untracked `desktop/src/useTraffic.ts`, with keyboard fix `ef6cbe1`. Restored its focusable paragraph readout and explicit, polite status text for intentional app, endpoint, and bucket changes. Background snapshots leave the selection and step announcements alone. A failed poll for the same request keeps the last successful snapshot and focus in place while the reader retries.

Verified the production app with Orca 51.1 and WebKitGTK 2.54.2 in an isolated GNOME Wayland session. Tab reached the readout with visible focus, Enter activated Previous Bucket, and Space activated Next Bucket. Orca sent the current UTC timestamp, sent and received rates, and exact bytes to Speech Dispatcher when the readout received focus. App and endpoint selection and bucket stepping updated their polite status text, but Orca did not speak those live-region messages on this stack. Returning focus to the readout spoke the newly inspected bucket. New SQLite commits changed rolling and fixed-range readouts without moving focus, mutating the two announcement regions, or generating speech during the monitored refreshes. Temporarily removing the test database preserved the focused readout through repeated retries and recovery.

The delayed-read check passed for serialization, superseded requests, fixed-range polling, and retry recovery. Root and desktop Rust formatting, Clippy, all six Rust tests, npm install from the lockfile, TypeScript, the locked Tauri production build, and `git diff --check` passed. Next, reduce the silent Wayland live-region behavior to a standalone WebKitGTK reproduction. Changes remain unstaged and uncommitted.

## 2026-12-01 · Desktop recording controls

Created `feat/desktop-recording-controls` from the unified timeline on `main` at `66fcfed`. Added Start and Stop to Traffic with a recorder status and the default database path. The app uses the existing Linux collector and SQLite format. The desktop worker and CLI share the database writer lock. Closing the last desktop window joins its recorder. The restored GTK history picker opens archives read-only, and recording always targets the default path.

Verified the production Linux/X11 app with an empty temporary state directory and isolated loopback. Opening created no database. Keyboard Start created it and showed Recording through two seconds without stored TCP deltas or live-region changes. A staged download from `127.0.0.1:18080` appeared automatically. Stop left 131,072 received bytes readable through the CLI. Restart skipped the 393,216 bytes sent while stopped and captured exactly 200,704 new bytes. The exact UTC range, endpoint, expanded app, stacked chart and focus survived recorder status changes.

Checked CLI-first, desktop-first and concurrent starts with one writer and readable history. Closing the desktop left the CLI recorder running. A corrupt database and a forced SQLite write failure restored Start and released ownership. The GTK picker opened an archive whose bytes stayed unchanged when Start created the default database. The 700 × 600 layout fit, and a temporary two-window build kept recording after the first close and released the lock on the last close. Committed history remained readable on exit and the CLI could acquire the lock again.

Root and desktop Rust formatting, Clippy, six root tests, three desktop lifecycle tests, the locked CLI build, npm install from the lockfile, TypeScript, the locked production Tauri build and `git diff --check` passed. The shadcn CLI context lookup could not resolve its registry in the sandbox. The controls use the existing native HTML and workspace styles. Native verification covered X11 and loopback. Next, check spoken recorder transitions with Orca on Wayland. Changes remain unstaged and uncommitted.

## 2026-12-01 · Simplify recorder display

Removed Start recording in every desktop state and removed the Open History button, external-recorder instructions and database destination text. The desktop follows the default history and shows a short recorder status. Start a recording with the CLI. A desktop-owned recorder still has a Stop action.

Verified the removed UI stayed absent in the production Linux/X11 app while idle, CLI-owned and desktop-owned. CLI start and stop updated the status. Keyboard Stop released desktop ownership and moved focus to the status. TypeScript, the locked Tauri production build and `git diff --check` passed. Next, check spoken status changes with Orca on Wayland. Changes remain unstaged and uncommitted.

## 2026-12-01 · Linux background recording

Continued on `feat/desktop-recording-controls` from the clean milestone 1 commit `44f9906`. Added `systemd/traffic-monitor.service` to run the installed release CLI as the logged-in user. Installation, immediate start and login enablement are separate. Foreground and service writers use the same database lock. The CLI handles SIGINT and SIGTERM cooperatively and returns 75 for a busy recorder database. The service skips automatic restart for that conflict and rate-limits other failures. The compact desktop status and unified Traffic timeline still use the existing database lock and history reader.

Ran the production Linux/X11 app against a temporary SQLite database and a uniquely named runtime unit on systemd 262. The recorder ran from `/` in an isolated loopback network namespace. The service started with the desktop closed, showed Recording through idle samples, and kept the same PID through a window close and reopen during a staged curl transfer to `127.0.0.1:18080`. For `[1796104131, 1796104137)`, the desktop summary and CLI history agreed on 331,776 B received and 0 B sent.

Foreground-first and service-first starts each retained one writer. A foreground-first conflict logged exit 75 with zero service restarts. An intentional service stop exited with status 0, released the lock, stayed stopped past the restart delay, and left committed history readable. A SIGKILL restarted the recorder with a different PID. A still-open curl connection sent 393,216 B during downtime and 262,144 B after the new baseline. History grew by 262,144 B. Three consecutive rapid failures reached the start limit. Foreground `record` also ran and stopped with the user manager deliberately unreachable.

Runtime enablement left the inactive service stopped, runtime disablement left the active PID running, and stop left the enabled state intact. The unmodified unit passed `systemd-analyze --user verify` against a temporary installation. Offline enablement and disablement created and removed its `default.target.wants` link under an alternate root. Removing the test unit and executable preserved the database, which passed `PRAGMA quick_check` and retained the loopback samples. The real login preference and personal history were untouched. Fresh-login activation and fresh-login inactivity after disablement remain unverified. Next, check both in a disposable Linux login session. Traffic checks covered loopback.

Root and desktop Rust formatting, root Clippy with warnings denied, six root tests, three desktop lifecycle tests, `cargo build --release --locked`, `npm --prefix desktop ci --offline`, TypeScript, the locked Tauri production build, and `git diff --check` passed. Milestone 2 changes remain unstaged and uncommitted.

## 2026-12-01 · Desktop interface history

Continued on `feat/desktop-recording-controls` at `ea17581`, which already includes the background recorder and its systemd user unit. Local `main` is at `66fcfed`. Added the Interfaces group to the shared Traffic tree. The graph, sidebar overview and Summary use one selected interface and keep the selected time range. All History now spans both application and interface deltas. The interface summary uses the CLI totals query, and interface names come from the recording.

In the production Linux/X11 app, a two-interface, application-free fixture for `[1796105065, 1796105075)` showed different graphs. Summary, bucket sums and CLI agreed on 15,360 B received and 2,304 B sent for `lo`, and 122,880 B received and 30,720 B sent for the historical `old0`. Checked measured zero, unavailable directions, empty buckets, fixed and rolling ranges, keyboard tree navigation, bucket inspection, Time Zoom, both chart styles, switching to a synthetic app and endpoint, and a 700 × 600 window. The screenshot uses the synthetic fixture.

Sent 524,288 UDP payload bytes in two stages on isolated loopback. The desktop refreshed during recording while keeping the fixed range and bucket readout focus. For `[1796105128, 1796105156)`, the Summary, bucket sums, CLI and kernel interface deltas agreed on 538,624 B received and 538,624 B sent. In a separate passive capture of physical interface `wlo1`, the desktop and CLI agreed on 5,431 B received and 1,537 B sent for `[1796105135, 1796105138)`. The desktop opened an interface-only copy, and the temporary original was removed. No active VPN link was available. On a host with an authorized VPN test, next compare tunnel and underlying device separately over the same fixed interval.

Root and desktop Rust formatting and Clippy with warnings denied, seven root tests, three desktop lifecycle tests, the locked release CLI build, offline npm install from the lockfile, TypeScript, the locked production Tauri build and `git diff --check` passed.

## 2026-12-01 · Long-history performance and retention

Continued on `feat/desktop-recording-controls` at `a2b3176`. The interface-history commit was already on this branch and local `main` remained at `66fcfed`.

Built the baseline and milestone 4 release applications and used [the performance harness](../scripts/history-performance.py) under Xvfb on Linux with an Intel i5-12500H and SQLite 3.53.4. The temporary 30-day fixture held 1,425,660 application rows, 1,425,600 interface rows and 151,298,048 bytes (144.29 MiB) before writes. It included 240 application keys including Unattributed, shared synthetic endpoints, four interfaces, idle periods, and activity in the last minute. Run `python3 scripts/history-performance.py desktop/src-tauri/target/release/traffic-monitor-desktop` with `tauri-driver` and `WebKitWebDriver` installed. Pass a saved baseline release binary for a before run. Each cell shows the first trial and the median of three subsequent trials. Launch includes WebDriver session startup. The automatic refresh measurement includes the one-second polling interval. The fixture was in tmpfs and these measurements do not characterize cold persistent storage.

Baseline SQLite used the timestamp index and a temporary B-tree to group the entire application history. It also scanned the entire covering interface index for names and bounds. All History now streams application rows once, aggregating destination totals and selected chart buckets together. Interface bounds seek by name through the existing index. Fixed ranges still use their indexed SQL queries. An experimental covering app index added 60,698,624 bytes to this fixture, so the implementation keeps the existing indexes.

| Interaction (ms) | Quiet before | Quiet after | Writer before | Writer after |
| --- | ---: | ---: | ---: | ---: |
| Launch to usable recent view | 768 / 894 | 1,089 / 576 | 757 / 819 | 672 / 616 |
| Open All History | 2,223 / 2,301 | 1,006 / 884 | 2,315 / 2,290 | 1,220 / 978 |
| Search the tree | 53 / 57 | 51 / 55 | 52 / 50 | 63 / 52 |
| Select app in All History | 1,750 / 1,919 | 946 / 865 | 1,777 / 1,734 | 1,323 / 859 |
| Zoom All History to about five minutes | 296 / 263 | 90 / 73 | 223 / 265 | 127 / 84 |
| Automatic recent refresh | 1,129 / 1,133 | 998 / 996 | 1,124 / 1,142 | 999 / 996 |
| All History backend and IPC | 2,310 / 2,269 | 646 / 663 | 2,002 / 2,075 | 1,049 / 673 |

The separate SQLite probes measured a 1,430 ms median for baseline application grouping and 145 ms for baseline interface bounds. The indexed interface bounds probe took under 0.1 ms on repeat. In the writer run, the new All History backend and IPC took 673 ms on repeat, compared with 2,075 ms before. The end-to-end times also include frontend work. The synthetic writer committed 107 baseline transactions and 47 after the change, with different run lengths. Every write was present on disk and the desktop showed the writer's samples in its recent view. The slowest commit was 830 ms before and 931 ms after. The benchmark uses SQLite's rollback journal and does not establish a bound on writer latency.

History Storage shows the database and WAL, shared-memory, and rollback journal file sizes. Keep all is the default. Shorter policies preview the rolling UTC cutoff and both row counts for confirmation. Policies are saved per database and the recorder processes each cutoff in bounded transactions. SQLite can reuse freed pages and the database file can stay the same size. The recording path runs no full VACUUM.

Verified the production Linux/X11 app at 700 × 600. An older recording opened with Keep all and unchanged database bytes. The preview counted 8,301 eligible rows per table. Cancelling left the file unchanged, confirming persisted the policy, and the displayed size included live WAL and shared-memory files. The policy survived closing and reopening the desktop. Longer retention and Keep all saved without an expiry confirmation. The retention choice and review heading received keyboard focus when opened. During cleanup the selected endpoint and exact interval stayed in place while the chart reported empty traffic and Summary reported unavailable totals.

The CLI recorder committed 201,984 B in each direction for an isolated loopback UDP transfer during cleanup. It stopped with 2,157 expired rows in each table. The same release CLI resumed from a temporary systemd user unit with the desktop closed and drained both tables. On a separate exact-cutoff fixture, the row one second before the cutoff was removed and the rows at and after it remained. SQLite, CLI history, production graph buckets, and Summary agreed on 8 B received and 11 B sent for the app, and 0 B received and 9 B sent for both its selected endpoint and the selected interface. Tests also covered transaction rollback with a pinned reader, retry after restart, and changing back to Keep all.

Root and desktop Rust formatting, Clippy with warnings denied, eight locked root tests, three locked desktop tests, the locked release CLI build, offline npm install from the lockfile, TypeScript, the locked Tauri production build, and `git diff --check` passed. Native verification used X11 and isolated loopback. A force-kill during a SQLite commit and persistent-disk cold-cache timing were outside this run. Next, repeat the harness with `TMPDIR` on persistent storage to measure its effect on startup and writer latency. Changes remain unstaged and uncommitted.

## 2026-12-01 · Ubuntu Linux preview

Started `build/linux-preview` at `ce006c6` because local `main` lacks the verified recording and retention milestones. Built `0.1.0-preview.0` and `0.1.0-preview.1` with `./scripts/build-linux-preview.sh` in Ubuntu 24.04.5 amd64 using Rust 1.99.0, Node.js 22.23.1, and the repository lockfiles. The local review package is `target/linux-preview/traffic-monitor_0.1.0-preview.1_amd64.deb` (3,795,222 bytes). Its SHA-256 is `495121545ef31616088e6cabe290e2380cad8b2b8b2699dbf3978fabd327f625`.

Archive inspection found separate desktop and CLI executables, the XDG launcher, original icon, and the systemd user unit with `ExecStart=/usr/bin/traffic-monitor record`. Shared-library scanning produced versioned APT dependencies and reported Ubuntu's merged-`/usr` loader diversion. The archive had no maintainer scripts. Packages and test output are in ignored build directories.

Installed `0.1.0-preview.0` with APT in a separate Ubuntu 24.04.5 amd64 VM with no source checkout or development toolchain. APT resolved the runtime dependencies. GIO discovered the menu entry and icon, the GTK launcher opened the window in Xvfb with Openbox, and the CLI ran from `/`. The user service was inactive and disabled, and opening and closing the desktop did not create history. Started the packaged unit with the real systemd user manager. For the exact interval `[1796121835, 1796121839)`, the installed GUI and CLI agreed on 524,288 B received and 65,536 B sent for the selected TCP loopback endpoint, and 593,568 B in each direction for `lo`. The same recorder PID stayed active through closing and reopening the desktop.

Seeded a synthetic history row and saved 30-day retention in the desktop. An APT upgrade to `0.1.0-preview.1` preserved both and left the service inactive and disabled. After the upgrade, the desktop and CLI could still read history and the service ran the packaged executable. A synthetic manual unit shadowed the vendor unit until it was disabled and moved aside. Enabling the vendor unit left it inactive until an explicit start. After stopping and disabling it, APT removal cleared the binaries, launcher, icon, and unit. SQLite `quick_check` and the retained row and preference passed after removal.

Root and desktop Rust formatting and Clippy with warnings denied, eight locked root tests, three locked desktop tests, npm lockfile installation, TypeScript, both Ubuntu release builds, shell syntax, and `git diff --check` passed. Graphical testing used virtual X11 and software rendering. Next, run the same installed launcher and service checks in a fresh Ubuntu GNOME Wayland login and check automatic startup across logout and login. The review package remains local.

## 2026-12-01 · Linux UDP and short-lived TCP accounting

Started `feat/linux-flow-accounting` at the verified Ubuntu preview commit `0d49b3a`. Kept the packaged user service and live inventory on unprivileged TCP polling. The optional eBPF helper attaches socket ownership and ingress and egress hooks to a selected cgroup v2 subtree. Its pipe carries byte counts, process names, addresses, ports and direction. The unprivileged recorder uses that source in place of TCP polling, preserves interface accounting, and falls back to a fresh TCP baseline if the pipe closes. SQLite stores the transport separately and reads older TCP databases without a write. The CLI and desktop append `UDP` to UDP destinations and show active application coverage.

The identical loopback workload on preview.1 produced no per-app rows for `[1796124246, 1796124248)`. It produced 15,214 B in each loopback direction on the offline Linux 7.2.15 guest. A separate host preview-equivalent run finished in 38 ms with no app rows and 15,478 B in each loopback direction. With the helper attached, Ubuntu 24.04.5 amd64 on Linux 6.8.0-147 recorded the following observed payload bytes over `[1796124580, 1796124583)`. The clients finished in 299 ms.

| Application and endpoint | Transport | Received B | Sent B |
| --- | --- | ---: | ---: |
| `flow-client-a` at `127.0.0.1:60393` | TCP | 4,096 | 8,192 |
| `flow-client-a` at `127.0.0.1:60393` | UDP | 203 | 101 |
| `flow-client-a` at `127.0.0.1:53626` | UDP | 409 | 307 |
| `flow-client-b` at `[::1]:46087` | UDP | 607 | 503 |
| `flow-server` at `127.0.0.1:58348` | TCP | 8,192 | 4,096 |
| `flow-server` at `127.0.0.1:48566` | UDP | 408 | 612 |
| `flow-server` at `[::1]:51710` | UDP | 503 | 607 |

The server grouped its two IPv4 UDP exchanges with the same client socket. Loopback independently recorded 15,562 B in each direction on Ubuntu. Restarting without traffic left the application totals unchanged on both kernels. In the Ubuntu live-socket restart check, 111 B were attributed before stopping, 222 B sent during downtime were absent, and 333 B sent through the same socket after restart appeared under Unattributed.

Used the actual Linux 7.2.15 eBPF fixture database in the production desktop under virtual X11. Over `[1796124251, 1796124254)`, the rendered bucket sums, Summary and fixed-range CLI agreed on 4,096/8,192 B for the TCP endpoint, 203/101 B for UDP at the same address, 409/307 B for the second IPv4 UDP peer, 607/503 B for the IPv6 UDP peer, and 15,162/15,162 B for loopback, all in receive/send order. The preview-schema fixture opened read-only and showed 777/321 B for its TCP endpoint. A controlled pipe disconnect switched the desktop coverage label to sampled TCP with the exact interval unchanged. A separate live fallback transfer on Linux 7.2.15 recorded 4,096/8,192 B after the switch.

In the Ubuntu VM, ran the unchanged packaged unit and the milestone 6 CLI staged at their installed paths. The unit was disabled before the test. It ran with zero effective capabilities, kept the same PID when a second writer returned 75, and recorded 4,096 B received and 8,192 B sent over `[1796124705, 1796124708)`. Stopping the unit released the writer lock.

Built `traffic-monitor_0.1.0-preview.2_amd64.deb` with the existing packaging script in an Ubuntu 24.04.5 amd64 build root. The archive is 3,813,104 bytes and its SHA-256 is `8384955f62496ebbf7923904f1ba01675c0eb9e1a7577daf7033c17c2361341d`. APT upgraded preview.1 to preview.2 in the separate Ubuntu VM. The upgrade kept the database byte-for-byte and left the vendor user unit inactive and disabled. APT dependency checking and executable library resolution passed. The installed unprivileged service again recorded 4,096/8,192 B for `[1796125195, 1796125199)`; the installed CLI with the optional helper matched every application row above in a 126 ms run and recorded 15,214/15,214 B for loopback over `[1796125199, 1796125201)`. The desktop extracted from the new archive passed the same virtual X11 graph, Summary, legacy schema and coverage checks.

Root and desktop Rust formatting and Clippy, ten root Rust tests, three desktop lifecycle tests, the locked CLI release and Tauri production builds, npm lockfile installation, TypeScript, the helper build, both build scripts' shell syntax, and `git diff --check` passed. The helper's packet-based counters include observed retransmissions and duplicate arrivals and exclude transport headers and zero-payload control packets. Verification used synthetic loopback. Production load, forced retransmissions, event saturation, IPv6 link-local scopes, physical interfaces and VPNs remain unverified. Use the [coverage fixture](../README.md#reproduce-the-coverage-check) for a repeatable run. Next, use synthetic high-rate traffic to measure reported event losses and compare them with the packet-based totals. The separate milestone 5 GNOME Wayland launcher and fresh-login service verification remains open.

## 2026-12-01 · Milestone 7 Linux application identity and destination labels

Created `feat/linux-app-identity` at the verified milestone 6 commit `39b7e3c`. Sampled TCP verifies the executable through the same open procfs process directory used to match socket descriptors. The enhanced collector now saves the socket creator's name, PID, start time and executable file identity. The pipe reader verifies the live process and caches the result. A path resolved before exit survives in history. When the creator has already exited before lookup, its captured name survives as process-name-only attribution. Sockets with no owner evidence stay Unattributed. Two executables with the same process name use different selection keys, and restarting an executable preserves its group. Existing archives are queried read-only with a separate process-name key.

The desktop resolves names and icons from unique direct desktop entries. It caches both matches and misses by executable, and reads hosts-file names into an address-and-scope map for the desktop session. Search includes display names, recorded process names, raw addresses and local aliases. Summary discloses the raw endpoint and source, and lists all aliases for an ambiguous IP. TCP and UDP on the same port select different graph queries. The tree, rankings and Summary share selection keys.

Ran same-name executable copies under different synthetic paths on Ubuntu 24.04.5 amd64, kernel 6.8.0-147. The table gives received and sent bytes. The CLI and the production desktop's rendered bucket sums and Summary agreed. The alpha TCP row combines two process lifetimes. Enhanced used `[1796126288, 1796126299)` at `[::1]:50259`. Sampled TCP used `[1796126299, 1796126309)` at `[::1]:54425`.

| Selection | Enhanced received / sent B | Sampled received / sent B |
| --- | ---: | ---: |
| Alpha TCP | 1,500 / 716 | 1,500 / 716 |
| Beta TCP | 900 / 508 | 900 / 508 |
| Alpha UDP, same address and port as TCP | 234 / 117 | |
| Exited worker, name-only UDP | 86 / 43 | |
| Loopback interface | 6,936 / 6,936 | 6,264 / 6,264 |

The existing short-flow fixture ran in 139 ms with enhanced accounting and 112 ms with sampled TCP. Enhanced matched all seven expected TCP and UDP rows. The IPv6 client had only a process name by the time the reader looked it up. Sampled TCP produced no app rows for that transfer. Its loopback interface still measured 15,162 B in both directions. In a separate test, the recorder was paused while a UDP process exited, then the guest reused its PID for a different binary. The delayed traffic kept a name-only row of 82 B received and 41 B sent. The new executable had only its own 122 B received and 61 B sent.

Native virtual X11 checks included two identical desktop display names, a loaded icon, generic fallback, search through display and process names and endpoint labels and addresses, keyboard focus, tree expansion and a fixed interval through refresh, raw-IP fallback, ambiguous aliases, and exact IPv6 scope matching. A preview-schema file opened with owner-read-only permissions. Its application still showed 777 B received and 321 B sent in CLI and desktop, and CLI interface history showed 1,500 B in each direction. Browsing left the file byte-for-byte unchanged. The existing retention regression covered batch cleanup, rollback, restart and the exact cutoff. The selection details fit at 700 × 600 without horizontal overflow. File-open watches on the synthetic hosts file, desktop entry and icon stayed quiet through warmed refreshes.

The existing 30-day fixture had 1,425,660 application rows, 1,425,600 interface rows and 151,298,048 bytes. Under local WebKit automation, median repeat All History opening took 1,051 ms when idle and 913 ms during synthetic commits. Selection took 1,334 ms when idle and 870 ms during those commits. Search took 64 ms and 51 ms respectively, and the writer committed 38 transactions. The test used tmpfs and virtual X11. Desktop labels are applied after aggregation, once per application and endpoint result, with cached file metadata across refreshes.

Root and desktop Rust formatting and Clippy with warnings denied, 12 root tests, five desktop tests, npm lockfile installation, TypeScript, the locked production desktop and CLI builds, the Clang/libbpf helper build, both packaging scripts' shell syntax and `git diff --check` passed.

Built `traffic-monitor_0.1.0-preview.3_amd64.deb` in Ubuntu 24.04.5 amd64. The package is 3,878,012 bytes and its SHA-256 is `c5fe58b68c79fc96ac998ac556d6de203a0f28f04548c163484b41000a984d4c`. Archive inspection found both executables, the installed desktop entry and icon, the existing systemd user unit, and generated runtime dependencies. An offline APT upgrade from preview.2 to preview.3 completed in a disposable Ubuntu guest. APT dependency checks and installed desktop library resolution passed. The installed CLI returned the same fixed-range totals. The synthetic recording stayed byte-for-byte unchanged and the service kept its inactive, disabled state.

Live capture used isolated loopback. Numeric IPv6 scope matching was verified with fixtures. Physical link-local capture, namespace combinations, VPNs, and cold-cache persistent disk performance remain outside this run. Next, verify local-name and scope selection with a real link-local IPv6 interface.

Separate open checks

- Milestone 6 event loss. Drive high-rate synthetic traffic and compare the helper's loss reports with measured payload totals.
- Ubuntu fresh login. Verify the installed launcher in GNOME Wayland and the opted-in user service across logout and login.

## 2026-12-02 · Milestone 8 offline destination map

Created `feat/destination-map` at `e5f632c` after checking local and remote branches. Traffic opens in Graph. Map uses the same committed history response, selected app or endpoint, and half-open UTC interval as Graph and Summary. Interface selections stay in Graph. The map bundles Natural Earth boundaries, reads the user-supplied DB-IP Country Lite CSV locally, and groups by country code. Markers and the keyboard-accessible location list open the same endpoint details. Unplotted retains private, loopback, link-local and unresolved rows. The README documents setup, estimation limits, attribution and redistribution terms.

Verified with the synthetic fixture over `[1796126400, 1796126412)` (2026-12-01 12:00:00 to 12:00:12 UTC). The selected atlas app and a second app shared an IPv4 address. Atlas had TCP and UDP on the same port, a plotted IPv6 peer, and four unplotted endpoints including scoped IPv6. Rows at the start were included and rows at the end were excluded.

| Atlas selection | Sent B | Received B |
| --- | ---: | ---: |
| Plotted | 4,100 | 8,100 |
| Unplotted | 450 | 850 |
| Map sum, graph buckets, Summary and CLI | 4,550 | 8,950 |
| Plotted after an in-range commit | 4,140 | 8,160 |
| Unplotted after the same commit | 450 | 850 |
| Map sum, graph buckets, Summary and CLI after the commit | 4,590 | 9,010 |

Ran the production desktop in WebKitGTK on virtual X11 with only loopback networking. The world asset loaded locally and the webview resource list contained only app-local URLs. Switched Graph → Map → Graph while a SQLite write transaction held a refresh open. The selection, exact interval, tree expansion, and keyboard focus survived. Both views advanced to the new committed snapshot. Also verified rolling time, endpoint-only filtering, interface Graph fallback, keyboard activation with Enter and Space, and the missing and unreadable database states. The December 2026 DB-IP CSV loaded successfully. Every assigned country code in that release has a bundled marker. Checked 700 × 600 and 640 × 520 for horizontal overflow and captured synthetic screenshots at 1360 × 900 and 700 × 600.

Root and desktop Rust formatting and Clippy with warnings denied, 12 root tests and six desktop tests, the locked CLI release and Tauri production builds, npm lockfile installation, TypeScript, packaging script syntax, and `git diff --check` passed.

Built `traffic-monitor_0.1.0-preview.4_amd64.deb` with the existing script in a disposable Ubuntu 24.04.4 amd64 root. The archive is 4,151,056 bytes with SHA-256 `babd6dbdc2ea21ba299b81ecffe3e8187c4182dda02f5840dfa6b8ff3e4b3f0c`. Archive contents, both executables' library resolution, APT installation and dependency checks, and package verification passed. The installed CLI reproduced the fixture rows. The package check used an isolated build root, without a booted graphical Ubuntu login.

The offline test used virtual X11 and synthetic geography. GNOME Wayland and dense long-history map rendering remain unverified. Next, measure Map opening and refresh latency against a 30-day synthetic recording with many countries and the full DB-IP CSV.

## 2026-12-02 · Full-pane offline map visual revision

Kept the uncommitted work on `feat/destination-map` at `e5f632c`. Map now fills the middle pane in both dimensions. The left toolbar holds Graph and Map, with time controls below the traffic overview. Summary contains connection and endpoint inspection, the keyboard destination list, Unplotted, totals and data credits. Device coordinates are entered in Summary and saved locally. Without a configured origin, the map shows destinations and offers setup. The fitted camera follows the selected traffic, and manual pan and zoom survive refresh.

Sampled the supplied visual reference for cyan water, pale green lowlands, muted green terrain and dark teal connections. Recolored Natural Earth II v3.2.0 relief and added Natural Earth v5.1.2 rivers, lakes, borders and labels. The raster is 8,640 × 4,320 pixels. Country Lite CSV data still plots at country label positions. An optional DB-IP City Lite MMDB supplies approximate city points when a city name and valid coordinates are available. The renderer makes no provider requests. Connection curves are schematic geographic links.

Used `scripts/destination-map-fixture.py --europe` with 15 synthetic city destinations and configured the device at latitude 46.9 and longitude 2.4 through Summary. Captured the production executable on virtual X11 with only loopback networking. At 970 × 515 and 1360 × 900, the map matched all four pane edges and the 15 destination labels fit without overlapping. Pointer selection opened Zurich details in Summary without resizing the map. The keyboard list opened Berlin. Dragging and wheel zoom stayed fixed through an in-range commit. Graph buckets, Summary and CLI agreed on 7,139,782 B sent and 20,550,390 B received before that commit, and 7,139,822 B sent and 20,550,450 B received afterward. Also checked missing origin, origin persistence after reopening, Unplotted, and interface fallback. The webview loaded only local resources.

Root and desktop Rust formatting, Clippy, 12 root tests, six desktop tests, the npm lockfile install, TypeScript, the locked Tauri production build, antimeridian fitting, pointer-centered camera math and `git diff --check` passed.

Built and verified `traffic-monitor_0.1.0-preview.5_amd64.deb` in the disposable Ubuntu 24.04.4 amd64 root. The 9,240,142-byte package has SHA-256 `6047259c144cdc870a88bd6a212245346ddda385e378c65cf65f649a682d860c`. Archive inspection, APT upgrade from preview.4, installation of the final archive, package integrity and library resolution passed. The packaged CLI matched the original country fixture. The Ubuntu check used an isolated build root.

The visual test used synthetic city records and virtual X11. Natural Earth 1:50m limits detail at close zoom. Next, measure the full DB-IP City Lite startup cost and render latency for a dense long-history recording.

## 2026-12-02 · Device location from a public IP

Moved device location and map navigation to the left toolbar. The menu can detect the public IPv4 or IPv6 address with a user-initiated ipify request, look up an entered IP entirely offline, or accept coordinates. The local DB-IP tables supply the location estimate. The desktop saves the resulting coordinates. The map opens offline and plots recorded public destinations locally. Map lines link the device estimate to plotted destinations. A destination sharing the device estimate has a small display offset so both markers stay usable.

Removed Connections and Unplotted Endpoints from Summary and kept the traffic tree, saved recordings, and bandwidth totals. On the production desktop with only loopback networking, tested invalid input, local IPv4 lookup, a synthetic detection response containing IPv6, device and destination markers at the same estimate, all 15 drawn connections, the shorter Summary, persistence, and interface fallback. The camera and accounting verification still agreed with the graph and CLI after a synthetic commit. The public IP service returned HTTP 200 with a permissive CORS header in the endpoint check. Automatic approval rejected a live desktop detection test because it would expose the requesting public IP to ipify. Next, verify the live button with authorization on a normal graphical session.

Rust formatting, Clippy, 12 root tests, six desktop tests, npm lockfile installation, TypeScript, the locked Tauri build, Ubuntu 24.04.4 preview.6 archive, dependency and library checks, and `git diff --check` passed.

## 2026-12-02 · On-map zoom controls and touchpad gestures

Added zoom buttons to the bottom-right corner of Map. Wheel and touchpad scrolling zoom around the pointer. The Linux desktop directs native GTK pinch gestures that start over the map to its camera, keeping page scale fixed. Fit Destinations remains in the Device Location menu.

On the locked production desktop in a loopback-only X11 session, checked the buttons, keyboard, scroll events, and injected two-finger GTK pinch events in both directions at 970 × 515 and 1360 × 900. The map retained its full pane size, the page scale stayed at 1, and traffic totals stayed fixed across zoom and the switch back to Graph. Root and desktop Rust formatting, Clippy, 12 root tests, six desktop tests, npm lockfile installation, TypeScript, the production build, and `git diff --check` passed.

Built preview.7 in the disposable Ubuntu 24.04.4 amd64 root. Archive inspection, simulated installation, library resolution, and the packaged CLI fixture passed. The archive is 9,265,312 bytes and has SHA-256 `9f05a98d1b54ec08a7fc60f7eb371a65d321614e35a17e0bf3cb81a20e480e9a`. Next, verify gesture delivery from a physical touchpad under a normal Wayland session.

## 2026-12-02 · Device location detection fallback

Detection now retries with ipify’s IPv4 endpoint when the first request fails or the returned address lacks a local location. An explicit device lookup retries a missing or unreadable local database, and a successful reload also enables destination plotting on the next history refresh. Error messages separate network failure, unavailable database, and private addresses. Summary now explains when the current selection has no mappable destinations for lines.

On the locked production desktop in an isolated X11 session, installed synthetic geolocation data after startup and verified that a retry loaded it without restarting. Simulated an IPv6 address with no match and a dual-stack request failure. Both successfully used the IPv4 fallback, and the map drew 15 visible paths. If both requests failed, a previously saved location and its lines stayed visible. An endpoint with no mapped destination kept its exact traffic totals and displayed the wider-range hint.

Root and desktop Rust formatting, Clippy, 12 root tests, seven desktop tests, npm lockfile installation, TypeScript, the locked Tauri build and `git diff --check` passed. The Ubuntu preview.8 package passed archive, dependency simulation, library resolution and packaged CLI fixture checks. Its SHA-256 is `6c7fb37bda92a492014e502bd01e80af0e55497f00973a36e7b738be8e1b8646`. Live public-IP detection on the affected device remains unverified. Next, check the exact Device Location status in preview.8 if detection still fails on that network.

## 2026-12-02 · Centered map and shared Summary

Map now starts one automatic public-IP lookup per app session when opened without a saved device location. The lookup uses ipify and the local DB-IP database. Saved and manually entered coordinates still apply. The default camera centers and zooms around the device across the full middle pane. Center on Device resets that view, while Fit Destinations shows the full set of plotted locations.

Moved Graph and Map to the top center of the middle pane. At compact widths, the right pane stays to the right in both views. Summary has the same Total Bandwidth, Active Period, and Top Applications sections. Map destination details remain accessible from the left toolbar or by clicking a map marker.

Verified on the production desktop at 970 × 515, 700 × 600, and 1360 × 900. Synthetic public-IP detection ran once, centered the laptop, and drew 15 paths. The map touched all four pane edges and Summary markup and totals matched across Graph and Map. Fit Destinations, Center on Device, and marker inspection also passed. The test used synthetic responses in a loopback-only session. Live IP detection remains unverified.

Rust formatting, Clippy, 12 root tests, seven desktop tests, npm install, TypeScript, the locked Tauri build, and `git diff --check` passed. The Ubuntu preview.9 archive passed dependency simulation, library resolution, and the packaged CLI fixture. Its SHA-256 is `a01690bd6c288dbf74ec54403e27e5fbc6b11657b7ee779799a980387a35d5e8`.

## 2026-12-02 · Linux release-candidate acceptance

Continued on `feat/destination-map` at `8b9fefb`. Removed the automatic public-IP request on opening Map. With no saved origin, Map fits locally resolved destinations. **Detect my location** names ipify before the request, keeps keyboard focus during lookup, and uses the existing local database and IPv4 fallback. Manual public-IP and coordinate entry remain available. A failed lookup leaves the plotted destinations and any saved origin available.

Built `traffic-monitor_0.1.0-preview.10_amd64.deb` from the working tree with `./scripts/build-linux-preview.sh 0.1.0-preview.10` in Ubuntu 24.04.4 amd64 using Rust 1.99.0, Node.js 22.23.1, and the lockfiles. The local archive is 9,265,366 bytes. SHA-256 is `6522b1c9392e8049e9ddb3616af9706b2197d125b1dcfc5fd941811e9f8009e5`.

The fresh APT installation passed package integrity, dependency resolution, desktop entry validation, and application library resolution in a disconnected QEMU guest. The installed desktop entry opened a window on headless GNOME Shell 46.0 Wayland and committed a rendered buffer. The Ubuntu 24.04.4 userspace ran on the available Linux 7.2.15 guest kernel.

Across separate PAM logins in the guest, the installed unit was disabled and inactive by default. Starting it manually recorded 2,097,152 B of expected TCP payload and 2,102,992 B in each loopback interface direction. The user manager stopped between logins. The next login started the recorder when enabled. After disabling it, the following login left it inactive. In the separate upgrade account, APT upgraded preview.9 to preview.10. The stopped database matched its pre-upgrade SHA-256 before the next login. The enabled startup setting persisted, and the upgraded CLI read the same 2,097,152 B from the original fixed interval.

The installed desktop and the packaged user service passed the complete controlled-transfer workflow under virtual X11 in Ubuntu. A TCP transfer to the documentation address 192.0.2.10 recorded 2,097,152 B sent and 0 B received for the selected client endpoint. The loopback interface recorded 2,109,061 B in each direction during the wider transfer interval. The selected application and endpoint, exact UTC interval `[1796192517, 1796192520)`, and byte totals survived Graph → Map → Graph after zooming to the spike. The desktop closed and reopened while the service kept recording, and the original interval stayed readable after stopping it. The isolated X11 harness needed a longer WebDriver startup timeout and used the WebKit sandbox override inside the disconnected VM. The same workflow also passed with the extracted package binaries in a separate loopback-only Fedora session.

The repeatable privacy check passed manual local IP entry, a simulated provider success, provider failure, and saved origin after reopening. Opening Map and opening Device Location made zero provider requests. Explicit detection attempted only the two fixed provider URLs with no destination addresses or request body.

The European fixture verified the keyboard range and bucket controls, map destination list and Summary. The same application, range and totals appeared in Graph and Map at 1360 × 900 and 700 × 600. Summary showed 7,139,782 B sent and 20,550,390 B received over `[1796126400, 1796126412)`. The map filled the middle pane at both sizes. Captured both comparison pairs from the installed Ubuntu package. The images and [UI polish list](UI-POLISH.md) use only synthetic traffic and locations.

The installed CLI and enhanced helper ran a bounded synthetic UDP transfer with the real cgroup eBPF hooks in the guest. The sender accepted 120,000 datagrams of 512 B in 13.592 seconds. The receiving application read the full payload. The collector measured 61,440,000 B sent and 61,440,000 B received. The helper and recorder reported zero event losses during this run.

A separate forced saturation run paused the helper's ring reader for the same 120,000-datagram transfer. The socket accepted and the receiving application read 61,440,000 B in 13.082 seconds. The collector recorded 13,421,568 B in each direction. The helper reported `traffic-monitor-flow: lost 187572 packet events`. At 512 B per event, this matches the combined send and receive shortfall of 96,036,864 B. The README now lists the helper's ring warning and the recorder's separate endpoint-limit warning.

Passed root and desktop Rust formatting and Clippy with warnings denied, 12 root tests and seven desktop tests, npm lockfile installation, TypeScript, the locked production desktop and Ubuntu package builds, Clang/libbpf helper compilation, package script syntax, the package binary's WebKit privacy regression, and `git diff --check`.

The guest supplied no physical touchpad, real IPv6 link-local peer, or VPN tunnel with a distinct underlying interface. Network access was limited to loopback, so provider success was simulated. Next, run the installed package on a physical Ubuntu 24.04 GNOME Wayland laptop on the stock 6.8 kernel. Repeat the UDP load, verify two-finger gestures, confirm link-local attribution against a separate peer, and compare a controlled VPN transfer on each interface independently. Live ipify verification requires approved internet egress and a local DB-IP match for the guest's public address. The package and screenshots are local review artifacts. Changes are unstaged and uncommitted.

## 2026-12-02 · Traffic desktop redesign for visual review

Continued on `feat/linux-ui-redesign` at `d69cea3`. Traffic uses a frameless main window with pane drag regions and a Close control in Summary. Settings opens in a separate window with Appearance, Device Location, and History Storage. System is the default appearance. Explicit Light and Dark choices apply to both windows and survive restart. Device location still requires explicit detection, and saving a location updates Map without replacing the traffic selection or range.

The tree and Summary reuse installed application icons where the existing desktop-entry match is reliable. Executable paths remain part of application identity and are available in the CLI. The tree prioritizes unambiguous local hostname labels and keeps the complete raw endpoint available in the selection details. Removed the routine recording and coverage line, latest-recorded footer, and manual refresh. The timeline still retries automatically and shows read failures in Graph and Map.

Captured the baseline and redesigned WebKit views using the same synthetic European recording, selected `atlas-demo` endpoint `192.0.2.10:443 TCP`, and fixed interval `[1796126400, 1796126412)` at 1360 × 900 and 700 × 600. Graph → Map → Graph kept the selection, range, and totals. Summary and CLI agreed on 304,480 B sent and 835,688 B received. Review images are in [target/desktop-redesign-review](../target/desktop-redesign-review).

Linux WebKit checks covered the Settings singleton, GNOME X11 refocus and independent close, appearance propagation and restart persistence, toolbar drag, window-manager resize, Alt+F4, and the Summary Close button while a separate loopback-only recorder continued running. Reproduced the baseline's blue All History outline and verified mouse → Tab → mouse in both new themes. Checked local hostname and ambiguous-IP fallback with a process-local synthetic hosts file and confirmed search by name and address. The development build and the extracted desktop review package rendered a known installed icon in the tree, ranking, and selected-app context. Corrupting and restoring a disposable database exercised read failure feedback and automatic recovery in Graph and Map.

The map privacy regression passed with zero provider calls on opening Traffic, Map, or Settings, simulated provider failure and success after explicit detection, manual local IP lookup, and a saved origin after restart. The Settings retention preview, cancel, and confirm paths passed on a disposable database. Root and desktop Rust formatting, Clippy, 12 root tests, seven desktop tests, offline npm lockfile installation, TypeScript checks, the locked Tauri production build, local Debian desktop bundling, and `git diff --check` passed.

Hostname coverage depends on local evidence and will usually be sparse for public destinations. Focus, window-manager move and resize, and the close shortcut were checked on GNOME X11. Native Wayland window-manager gestures, a fresh Ubuntu package installation, and live provider access remain unverified. Next, run the approved desktop package under Ubuntu GNOME Wayland and repeat the window-manager checks. The redesign is unstaged and uncommitted for visual review.

## 2026-12-02 · Rounded desktop windows

Refined the uncommitted desktop redesign. Traffic and Settings share 13 px rounded corners, a draggable toolbar area, and a borderless circular Close button with the requested Light and Dark fills. Map places Destinations beside the borderless Settings button. Tree dividers are inset and follow each row's indentation. Clicking Search leaves its neutral border in place, while Tab still shows a focus ring.

Verified both themes in the production Linux WebKit build at 1360 × 900 and 700 × 600. Checked exact Close button colors, Destinations placement and popover, tree divider insets, Search focus with pointer and keyboard input, and Settings closing and reopening independently. GNOME X11 window pixels confirmed fully transparent outer corners and opaque pane interiors in both windows. The map privacy regression, TypeScript, locked production build, Rust formatting, Clippy, 12 root tests, seven desktop tests, and diff checks passed. [Screenshots](../target/desktop-rounded-review) use the synthetic European recording. Next, verify the rounded windows and window-manager gestures in an installed Ubuntu Wayland build. The diff is unstaged and uncommitted.

## 2026-12-02 · Summary sections and overview gaps

Added theme-specific backgrounds to the tree title and Summary disclosure headers. Active Period and Top Applications start expanded and can be collapsed independently. Total Bandwidth remains visible. The left overview now uses contrasting tracks for empty buckets at rest.

The locked production Tauri build, TypeScript, and diff checks passed. At 700 × 600 in Linux WebKit, verified both themes, pointer collapse, Enter to expand, disclosure state across automatic refresh, and unchanged interval and byte totals. The synthetic fixture showed empty tracks and colored traffic bars together without hovering. [Review screenshots](../target/desktop-sections-review) show both states in both themes. Next, compare section spacing at full width during visual review. Changes are unstaged and uncommitted.

## 2026-12-02 · Sidebar calendar usage chart

Replaced peak-rate zoom with recorded Sent and Received totals and a shared linear byte scale. The sidebar opens on the local clock hour. Hour, Day, Week, Month and Year use local calendar boundaries and half-open UTC reads. A column opens its exact interval in Graph or Map and Summary, with parent totals kept in view. Custom UTC ranges, center graph drag and rolling presets remain available. The sidebar and center read from one SQLite snapshot with the same target filter.

Verified the production Linux WebKit window at 700 × 600 and 1360 × 900 with the disposable synthetic recording. Checked pointer inspection and focus, keyboard roving and Enter, sibling selection and deselection, app and endpoint identity, interface scoping, Graph and Map, period navigation, rollover, graph drag and rolling presets. A synthetic writer committed during historical and custom selections. An exclusive SQLite transaction delayed a poll while the custom interval was applied. The older poll did not restore the historical selection. Equal 4,000,000-byte directions filled equal halves of their column. [Review screenshots](../target/desktop-calendar-review) cover Hour and Week in both themes and Year at compact width.

At 10:05–10:10 in Asia/Colombo on December 2, 2026, synthetic alpha TCP traffic at `192.0.2.10:443` matched across the column, Summary, graph bucket sums and CLI history. The interval `[1796186100, 1796186400)` contained **3,300,000 sent bytes** and **11,000,123 received bytes**. Across all applications the eight started Hour columns summed to **13,741,000 sent bytes** and **30,029,193 received bytes**. The fixture distinguished measured zero, unavailable sent data and an interval with no recorded samples.

Node calendar checks covered Colombo midnight, 12 five-minute slots, Monday starts, February in regular and leap years, 23- and 25-hour New York days and repeated-hour offsets. In zones with a half-hour daylight-saving shift, a shortened clock hour contains only the five-minute intervals that exist on the local clock. Root and desktop Rust formatting and Clippy, 13 root tests, seven desktop tests, offline npm lockfile installation, frontend type checking, locked Tauri production build and diff checks passed.

The existing 30-day fixture had 1,425,660 app rows and 1,425,600 interface rows. For the same full-year center bounds, repeat median backend and IPC time was 1,823 ms at `5b1ac6d` and 1,025 ms with the calendar chart. The Year view picked up a committed fixture row during automatic refresh. These are warm local measurements for one database size. Next, review the screenshots and repeat the compact keyboard and calendar navigation checks in the installed Ubuntu Wayland preview. Work is unstaged and uncommitted on `feat/timeline-interactions`.

## 2026-12-02 · Calendar controls in the bottom row

Merged the calendar controls into the original sidebar bottom row. The arrows step by one calendar period, minus broadens the scale, plus narrows it, and reset returns to the current period. The middle button shows the calendar period and opens the scale picker, rolling presets, All History and custom UTC range form. The Time Zoom slider still adjusts the center range. Centered the taller usage tracks with side margins that vary by scale, and staggered Year and Week labels at compact widths.

Verified the production Linux WebKit window at 700 × 600 and 1360 × 900 with a disposable synthetic recording. Checked keyboard activation, all five scales, month boundaries in both directions, reset, rolling ranges, custom ranges, All History, and chart proportions in both themes. [Review screenshots](../target/desktop-calendar-controls-review) include the combined picker. Three calendar tests, Rust formatting and Clippy, 13 root tests, seven desktop tests, TypeScript and the locked Tauri production build passed. Next, review the new row at the minimum supported window width in the installed Ubuntu preview.

## 2026-12-02 · Live App Usage

Added Speed, App Usage and Map views to the shared timeline. App Usage uses fixed UTC bucket boundaries and a stepped, linear byte stack. It shows the six largest identified apps, groups smaller apps in Other apps and keeps Unattributed separate. Colors stay with app identities during a desktop session. The additional breakdown is loaded only for App Usage. The current calendar view ends at the latest clock second in the center and retains future calendar tracks in the sidebar. The Time Zoom slider preserves live anchoring, and a brush or exact range stays fixed. Reset restores the last live zoom or current calendar period.

The production Linux WebKit build passed at 700 × 600 and 1360 × 900 in both themes. Verified color-band and legend selection, quiet app retention as the window advanced, keyboard bucket focus across refresh, endpoint/protocol selection, rapid app switching, interface Speed fallback, and Speed → App Usage → Map → App Usage with fixed dates. The synthetic stack, legend, Summary and CLI agreed on **424,837 received bytes**, **198,119 sent bytes** and **622,956 combined bytes** for `[1796187620, 1796187650)`. The fixture included overlapping apps, two executable identities both named Atlas, Other apps, Unattributed and a received-only measured zero.

In an isolated loopback namespace, started a paced HTTP download with the actual TCP recorder running. The first partial bucket showed curl before it closed. Isolated curl and changed from Last Hour to Last 5 Minutes during the transfer. The cursor advanced across the 12:35:20 UTC bucket boundary, completed buckets stayed counted once, and App Usage and CLI agreed on **960,000 received bytes** and **0 sent bytes** at that point. Brushed `[1796214905, 1796214920)` while the transfer continued. A controlled 754-byte late commit raised the fixed total from 760,000 to 760,754 bytes. Recording outside the interval left those bounds unchanged. Reset restored the rolling five-minute window. [Screenshots and timestamped sequence](../target/app-usage-review) use only synthetic or loopback data.

The 30-day fixture held 1,425,660 application rows and 1,425,600 interface rows. With a concurrent writer, repeat median backend and IPC time for the same long range was 1,819 ms for Speed and 1,314 ms for App Usage. The writer committed 57 times in that run. These are local warm measurements. Rust formatting and Clippy for both crates, 14 root tests, seven desktop tests, three calendar tests, TypeScript, the locked production Tauri build and diff checks passed. Network verification covered loopback TCP polling. Next, repeat the live edge and compact keyboard checks in the installed Ubuntu Wayland preview. Changes are unstaged and uncommitted on `feat/timeline-interactions`.

## 2026-12-02 · App Usage inspection popups

Removed the legend below App Usage. Hovering a bucket shows its total, download, and upload in decimal B, KB, MB, or GB. Clicking a colored segment pins the app name, installed icon or fallback, and its usage for that bucket. App and endpoint filtering stays in the tree. The exact-byte readout remains below the graph and supports Up and Down for app segments.

Verified the production Linux WebKit app at 700 × 600 and 1360 × 900 in both themes. A synthetic bucket showed 2.4 MB total, 2.05 MB downloaded and 350 KB uploaded. Clicking the Atlas segment showed 1.5 MB total with its installed icon, while the selection, graph range, and Summary stayed in place. Checked the fallback icon, measured zero, unavailable upload, keyboard inspection, Escape and outside-click dismissal, and drag-to-zoom. TypeScript, the locked Tauri build, three calendar tests and diff checks passed. [Review screenshots](../target/app-usage-popup-review) use a disposable recording. Next, review the compact popups in the installed Ubuntu preview.

## 2026-12-02 · App Usage popup placement and focus

Anchored bucket popups to the top of their bars and app popups to the top of their selected segments. The popup stays inside the graph and moves beside the mark when there is too little room above it. Selecting an app segment highlights that segment alone. Escape restores hover inspection and removes the highlight. The center pane stays visually quiet after pointer input while keyboard focus remains visible on graph controls.

Verified placement against the rendered graph geometry, the exact segment highlight, Escape, and keyboard focus in the production Linux WebKit build at 1360 × 900 and 700 × 600. TypeScript, the locked production build, and diff checks passed. [Review screenshots](../target/app-usage-anchor-review) use a disposable recording. Next, review placement in the installed Ubuntu preview.

## 2026-12-02 · Live zoom and graph playback

Dragging across Speed or App Usage now changes the live window width and keeps its right edge at the clock. The same gesture in a historical range narrows the fixed dates. Added a square pause and play control in the graph's top-right corner. It appears on hover or keyboard focus. Pause holds the graph's data and time labels while the recording, sidebar, and Summary continue updating. Play immediately shows the latest frame and resumes normal refresh.

Verified both views in the production Linux WebKit window with a disposable recording at 1360 × 900 and 700 × 600. Checked drag zoom, slider zoom, frozen graph data while new records reached Summary, Play catching up, fixed historical zoom, and keyboard activation. TypeScript, the locked production Tauri build, the calendar tests, and diff checks passed. [Review screenshots](../target/graph-playback-review) use synthetic traffic. Next, review the hover control in the installed Ubuntu preview.

## 2026-12-02 · Responsive App Usage plot

Kept the App Usage background and bars on the same plot area as the window resizes. Reserved space for axis values and the bucket readout so changing units or inspecting empty buckets does not move the plot. The time labels and their grid guides use the width of the graph pane to switch to a compact layout.

Verified the production Linux WebKit build at 1360 × 900, 950 × 720, 700 × 600, and the minimum 640 × 515. The plot, background grid, and time axis stayed aligned across resizing, bucket inspection, and changes from GB to B. TypeScript, the locked production build, and diff checks passed. [Review screenshots](../target/app-usage-resize-review) use synthetic data. Next, verify the same resize behavior in the installed Ubuntu preview.

## 2026-12-02 · App Usage vertical scale

Adjusted the App Usage Y-axis to keep about 5–9% headroom above the tallest visible bucket. Tick rounding follows the peak's magnitude so a small increase does not nearly double the scale. Speed keeps its existing scale.

Verified the production Linux WebKit app at 700 × 600 and 1360 × 900. A 4.01 MB peak filled 94.6% of a 4.24 MB scale, and a 946 B peak stayed legible. The live scale increased as a new peak arrived and decreased after it scrolled out. TypeScript, the locked production build, and diff checks passed. [Review screenshots](../target/app-usage-scale-review) use synthetic data. Next, review the scale with typical live recordings in the installed Ubuntu preview.

## 2026-12-02 · Linux launcher icon coverage

Allowed direct launcher arguments, retained an icon when matching entries agree, and matched Flatpak and Snap deployments using installed package metadata. GTK resolves themed icons and GdkPixbuf loads absolute icon files. Launcher and icon changes invalidate cached results, including misses. Theme metadata is checked at most every five seconds. Traffic grouping and accounting still use the recorded identities.

A paired local probe resolved icons for 64 of 93 installed launcher executable groups before and 73 of 93 after. The same 55 recorded identities sampled from the largest traffic totals in a 30-day window resolved 4 icons in both builds. Of the 51 recorded misses, 31 had no executable identity, 17 had no direct installed launcher candidate, and three executables were absent. Unresolved installed groups included missing declarations, conflicting declarations, and shared dispatchers.

Verified in a temporary installation of the production build on Fedora with a synthetic launcher and endpoint. Creating a launcher and adding a missing absolute-file icon refreshed without a restart. Also verified a newly installed themed icon after touching its theme metadata, shared and conflicting aliases, an installed-layout Flatpak fixture, and identical icons in the tree and Summary in both themes. Distinct synthetic rows remained separate, and the selected fixture still showed 900,000 B sent and 500,000 B received. Unit tests covered valid and mismatched Snap metadata. Rust formatting and Clippy, 14 root tests, nine desktop tests, TypeScript, the locked production build and diff checks passed. [Review screenshots](../target/app-icon-review) use synthetic data. Next, repeat the file-icon and package checks in an installed Ubuntu preview. Changes are unstaged and uncommitted.

## 2026-12-02 · Icons for recorded browser traffic

Traced three installed browser launchers with private profiles and a fresh TCP recording in an isolated loopback namespace. Each socket delta already carried the verified executable identity. Icon lookup missed at the launcher match because each launcher started a separate binary. Added a match for the exact installed wrapper layout and explicit binary handoff, without changing recorded keys or assigning icons from parent process names or shared runtimes.

On the same read-only 60-identity historical sample, icons increased from 7 to 9. The 10 highest-volume historical rows increased from 1 to 3. The fresh tree increased from 0 of 4 to 3 of 4. All three browsers had declared icons and resolved after the change. The other fresh row belonged to the fixture server runtime and had no dedicated launcher icon. Historical name-only rows were preserved.

Compared the same selection, interval and theme in the two builds. Per-destination grouping, exact sent and received totals, and graph buckets matched. CLI history for fixture client A reported 1,781,760 B received and 0 B sent. [Before and after screenshots](../target/recorded-icon-review) use loopback-only fixture traffic. The collector already resolved the relevant executables while alive. Enhanced collection captures creator generation and file identity at socket creation and still needs the live process to recover its path. Its PID-reuse tests passed. Live enhanced verification was unavailable without BPF privileges. Rust formatting and Clippy, 14 root tests, nine desktop tests, TypeScript, and the locked production build passed. Next, repeat the isolated recording with the enhanced helper in a BPF-enabled environment.

## 2026-12-02 · Hierarchical connection grouping

Added saved Application, Domain, Server IP, and Country groupings under sidebar Search. All connections restores the observed application total. Each branch shares its intersection with Speed, App Usage, Map, the parent calendar, and Summary. Endpoint selections keep executable identity, transport, port, and IPv6 scope when regrouped. Unique hosts-file names and offline country estimates are reused. Ambiguous names, unresolved countries, local addresses, and unattributed traffic have distinct groups. Map reports unplotted bytes alongside mapped destinations. Interfaces use the existing independent counters.

For the synthetic exact interval `[1796216400, 1796216430)`, the root showed **4,545 B received** and **440 B sent** in all four groupings. Immediate children partitioned every parent. The selected `shared.example.org › Twin` executable showed **1,212 B received** and **132 B sent** in Speed buckets, App Usage, calendar, Summary, and read-only SQLite. Map split the same total into **303 B received / 33 B sent plotted** and **909 B received / 99 B sent unplotted**. Selecting the same executable at the Application root included its second domain and showed **1,616 B received** and **176 B sent**. The fixture also covered an unavailable direction, identical display names, separate TCP and UDP on the same socket address, and a scoped IPv6 endpoint.

The 30-day fixture contained 1,425,660 application rows and 1,425,600 interface rows before loading the writer seed. Median time from the UI event to the updated paint was **81.0 ms for grouping and 46.0 ms for expansion**. With a concurrent writer that committed four times, medians were **85.0 ms and 49.5 ms**. These are warm browser measurements with All connections selected and an already loaded interval.

The Linux production WebKit/X11 fixture verified installed application icons, the grouping preference across launches, Country with no database, keyboard expansion and focus, search and expansion restoration, endpoint remapping, the compact layout, and fixed and calendar ranges receiving commits from a synthetic writer. Root and desktop Rust formatting and Clippy, 14 root tests, nine desktop tests, calendar tests, TypeScript, the locked production build, and diff checks passed. [Synthetic screenshots](../target/connection-grouping-review) cover both themes. Next, repeat the keyboard and live refresh checks in the installed Ubuntu Wayland preview. Changes are unstaged and uncommitted on `feat/timeline-interactions`.

## 2026-12-03 · Inspect owners of unattributed endpoints

Added an on-demand inspection in Summary for Unattributed endpoints in every grouping. Two synthetic TCP clients at the same loopback destination had distinct source ports, socket inodes, kernel cookies, and PIDs. The SQLite rows retain the remote endpoint and transport but carry no socket identifier. The desktop shows Live candidates for those rows, including when there is only one visible process. It rechecks socket cookies and inodes around the process lookup and checks the process generation and descriptor before reporting a holder. It changes neither the database schema nor recorded attribution.

The production desktop fixture covered separate connections, a socket shared by two processes, a closed connection, an inaccessible non-dumpable process, connected UDP, unconnected UDP, and IPv6 loopback. A process started after the synthetic historical interval remained a live candidate. The selected historical TCP row stayed at **381 B received and 93 B sent** in CLI and Summary, and the graph stayed paused. Keyboard activation worked, and changing the selection discarded an in-flight result. The socket diagnostic decoder test covers numeric IPv6 scope. Unit tests distinguish system and user service cgroups from desktop scopes and slices. No already-running service had a visible loopback socket for the live fixture, so the service label was verified at the parser level. [Compact synthetic screenshots](../target/owner-inspection-review) cover both themes.

The normal TCP recorder also reported exactly **65,536 B received** for a separate loopback transfer. Root and desktop formatting and Clippy, 16 root tests, nine desktop tests, TypeScript, the locked production build, and diff checks passed.

To repeat, build the CLI and locked production desktop, then run `python3 scripts/verify-owner-inspection.py` with X11 and WebKitWebDriver. Next, verify a service label with an already-running user service that holds a visible socket, and repeat keyboard inspection in the installed Ubuntu Wayland preview. Owner inspection is unstaged and uncommitted alongside the grouping changes on `feat/timeline-interactions`.

## 2026-12-03 · Chart, map, and Summary refinements

Removed the permanent Speed and App Usage inspection footers and moved keyboard bucket navigation onto the plots. Speed keeps its direction legend above the plot. The local relief image preloads, overlays wait for the base image, and the camera clamps vertical position and minimum zoom to the map viewport. Updated the selected tree row, Summary direction strips, selected app header and ranked icons.

The production Linux WebKit fixture checked both charts and measured zero pixels of top and bottom overflow at maximum map zoom-out. TypeScript, the locked Tauri build, Rust formatting, root Clippy and 16 root tests passed. Visual parity with the reference and cold-start map latency have not been measured.

## 2026-12-03 · Faster destination map opening

Preload an 81 KB relief preview and show the map, overlays, and destination details together. Upgrade to the full-resolution atlas after it decodes. When switching from App Usage, reuse the loaded destination snapshot for the same selection and range while the next read runs.

TypeScript and the locked production Tauri build passed. In the synthetic Linux WebKit/X11 fixture, the preview, both pins, and destination details were present at the two-frame probe 74 ms after clicking Map, with full atlas decoding deliberately held. Releasing the decode upgraded the image and kept both pins. The browser assertions passed before a temporary-directory cleanup race. Cold history reads and installed Wayland latency were not measured. Next, measure the first Map open on Wayland with a large recording.

## 2026-12-03 · Desktop controls and window polish

Interfaces starts collapsed. Sidebar hover follows the selection shape, the calendar callout points to the inspected column, and the range picker offers calendar scales. Speed uses labeled chart-style icons. Summary rankings use 18 px icons and omit row dividers. The main window uses the GTK theme's native client-side shadow.

The locked production build, TypeScript, calendar tests, Rust formatting, root Clippy, and 16 root tests passed. A synthetic production WebKit/X11 run checked the collapsed Interfaces row, matching row shapes, range picker, chart-style switching, ranking size and dividers, and callout alignment at both ends. X11 reported nonzero native GTK frame extents. Wayland appearance remains unverified. The older map, connection grouping, and owner inspection GUI fixtures still use the removed exact-range form. Next, update those fixtures to select intervals through the calendar and verify the native frame on GNOME Wayland.

## 2026-12-03 · Compact GTK window shadows

Hid the native titlebar widget explicitly and applied one softer GTK frame style to the main and Settings windows. The locked production build, TypeScript, Rust formatting, and diff checks passed. Production X11 checks found no space between the webview and the native shadow on either window. Both reported frame extents of 23 px on each side, 22 px at the top, and 24 px at the bottom. Both windows opened at their requested content size on Wayland. Next, compare the shadow against a light desktop background on GNOME Wayland.

## 2026-12-03 · Window edge contrast

Added a shared one-pixel perimeter to distinguish the main and Settings windows from similar backgrounds. It is light in Dark mode and dark in Light mode. The locked production build passed. Production WebKit/X11 verified the outline updates in both windows when switching themes, ignores pointer input, and adds no space to the native frame. The reference screenshot was used for visual direction. Next, compare both themes over overlapping windows on GNOME Wayland.

## 2026-12-03 · Application inspector in Summary

Added an expanded Process disclosure and collapsible Connection Details. Process displays the stable recorded executable path with native clipboard copying, distinguishes local launcher and package metadata, and reads recorded systemd unit keys when the history database provides them. The compact connection lists use the selected interval and branch, with scoped IPv6 addresses and separate TCP and UDP ports. Existing database schemas remain readable. This checkout's recorder has no process UID column, and the earlier uncommitted collector changes were absent. The layout follows the written brief because the screenshot was unavailable.

The production Linux WebKit/X11 fixture selected two launchers named Twin and verified their exact clipboard strings, including a long path containing spaces. Calendar selection updated the selected application's totals and destination list while retaining the executable. Refresh preserved the expanded remote address list. Checked name-only history and the Unattributed selection. [Synthetic screenshots](../target/process-inspector-review) cover Light and Dark at 700 × 600 and 1360 × 900.

Root and desktop formatting and Clippy, 16 locked root tests, nine locked desktop tests, TypeScript, the locked production desktop build and diff checks passed. Next, repeat keyboard navigation and clipboard verification on Wayland.

## 2026-12-03 · Summary controls and country flags

Added space above Process, moved Copy to an icon after the path, and changed connection previews to individual lines with a plain remaining-count control. Selecting an Unattributed endpoint now runs the live lookup automatically. Country rows and their Summary use the corresponding flag when a country code is available.

TypeScript, Rust formatting, the locked production desktop build, and diff checks passed. A synthetic Linux WebKit/X11 run verified exact clipboard text, expanded lists surviving refresh, automatic inspection without a button, and the German flag in the tree and Summary. [Screenshots](../target/summary-refinement-review) cover Light and Dark at 700 × 600 and 1360 × 900. The older owner inspection script still depends on the retired exact-range form and manual button. Next, update that fixture and repeat the live-candidate checks on Wayland. Changes remain unstaged and uncommitted.

## 2026-12-03 · Parent and detail time ranges

Added a two-handle navigator beneath Speed and App Usage, with band dragging, plot brushing, exact UTC handle values, and reset. The sidebar uses a cached parent-period snapshot for the global calendar and each tree row. A separate detail snapshot feeds the selected graph or map, Summary, and the global Top Applications ranking. Interface totals use their own counters. A shorter selection can follow the live edge at its chosen width, and moving the end into the past pins both timestamps. Pause freezes the detail panes together while the sidebar continues to refresh.

The synthetic production fixture reconciled the 3,050 B sent and 7,150 B received in the parent with App A's 100 B sent and 600 B received in the chosen fifteen minutes. It verified both app rows and Unattributed in the parent, the global ranking while changing selections, and exclusion of a sample exactly at the detail end. Linux WebKit/X11 checks covered both handles, keyboard changes, band dragging, reverse brushing on both plots, sub-threshold click inspection, calendar selection, reset, view switching, live following, a refresh during a held drag, pause and play, and new SQLite writes inside and outside a pinned selection through an hour rollover. The [synthetic screenshots](../target/time-range-review) show the previous UI and the new full and narrowed views, including both themes at 700 × 600.

Root and desktop formatting, Clippy, 16 root and nine desktop Rust tests, calendar tests, TypeScript, the locked Tauri production build, and `git diff --check` passed. The fixture used synthetic SQLite records and a controlled clock. Next, verify touch and screen-reader interaction on Wayland. Changes remain unstaged and uncommitted.

## 2026-12-04 · Grouping menu, local time, and Summary polish

Moved Group by to the sidebar toolbar beside Settings. Matched the navigator outline to panel dividers, displayed system-local timestamps, and used decimal totals and ranking units in Summary. Increased the total-card padding and removed the copy button's extra line height to align executable paths.

The locked production Tauri build, TypeScript, calendar tests, and diff checks passed. The WebKit/X11 range fixture passed with Asia/Tokyo, including local midnight and the exact detail bounds. A synthetic Asia/Colombo run verified the GMT+5:30 display, 3.2 KB sent and 1.25 MB received, navigator border color, and label and path alignment within one pixel. The older grouping fixture was updated for the toolbar menu and still needs its exact-range setup migrated. Next, verify the menu placement and focus on Wayland.

## 2026-12-04 · Native desktop interaction polish

Removed the divider below sidebar Search and suppressed the default WebKit context menu in the main and Settings windows. The locked production build and diff checks passed. Production WebKit/X11 measured zero divider width and verified that trusted right-clicks on Search and a Settings heading were canceled. Next, repeat the context-menu check on Wayland.

## 2026-12-04 · Group by menu placement

Anchored the popup beneath its toolbar button and kept it inside the left window edge when space is tight. The locked production build and diff checks passed. WebKit/X11 measured a 4 px gap and aligned right edges at 1360 px and 700 px window widths. Next, verify the clamped placement with the Map toolbar open at minimum width.

## 2026-12-04 · Linux panel traffic overview

Added saved AppIndicator preferences and a reusable compact traffic window. Panel speeds use five elapsed seconds of recorded global application bytes. The mirrored graph keeps five minutes of five-second buckets and leaves gaps for unrecorded intervals. The popup and sidebar share local calendar resolution, interval aggregation, and decimal totals. A narrowed or paused detail frame can stay on an earlier hour while the parent calendar advances.

On Fedora 45 GNOME Shell 51.1 Wayland with AppIndicator and KStatusNotifierItem Support v66, a synthetic indicator displayed changing rates and a native middle-click opened its test window. The production fixture matched 3,050 B sent and 7,150 B received in both hour views while App A's five-minute detail showed 100 B sent and 600 B received. Both yesterday views matched at 1,301 B sent and 1,829 B received while current samples appeared at the live edge. Native panel captures show 24 KB/s upload, 1.8 MB/s download, and both together. A native middle-click opened the production window in light and dark themes. The compositor placed it independently of the indicator. The fixture also covered Tab and Escape, repeat opens, missing and unreadable database recovery, and idle, stopped, and resumed recording. A real recorder in a private loopback namespace supplied live traffic and retained its database lock when the UI quit. A fresh process restored yesterday and the enabled panel preference. Closing its only window left the indicator usable. See the [panel review images](../target/panel-review).

Root and desktop formatting, Clippy, 16 root and nine desktop Rust tests, calendar tests, TypeScript, the locked production build, the WebKit/X11 calendar and navigator fixture, packaging script syntax, and diff checks passed. The preview build stopped at its Ubuntu 24.04 guard on Fedora, and no Ubuntu preview was installed in this session. Next, build the package on Ubuntu 24.04 and repeat the native label, activation, and recorder service checks with Ubuntu AppIndicators.

## 2026-12-04 · Anchor the traffic menu to GNOME’s top bar

Replaced the standalone GTK overview window with a GNOME Shell panel button and native popup menu. A left-click opens the mirrored graph, current calendar totals and actions below the rates. Escape or a click outside dismisses it. The desktop retains the selected parent period and serves read-only traffic data over the session bus. The extension reuses the desktop calendar and byte formatting. The Ubuntu preview packaging now includes the extension, and the source build can generate a standalone extension ZIP.

An isolated Fedora 45 GNOME Shell 51.1 Wayland session verified the native left-click position, Escape, reopening and the Settings action. The D-Bus accounting fixture matched 3,050 B sent and 7,150 B received for the hour and 1,301 B sent and 1,829 B received for yesterday while the graph received a live sample. Rust formatting, Clippy and all 25 Rust tests passed, along with TypeScript, calendar tests, the release desktop build, extension packaging and diff checks. The Ubuntu 24.04 package script passed its syntax check and stopped at its Fedora host guard. Next, install the preview on Ubuntu 24.04 and verify the bundled extension in its GNOME session.

## 2026-12-05 · Simplify panel rates and totals

Removed the extra network icon, switched to diagonal upload and download arrows, added an icon-free Combined rate and made the menu totals read-only. Combined adds the two rates before formatting when both directions are available. Desktop formatting, Clippy, all 10 desktop tests, TypeScript, calendar tests, the release build, extension packaging and the four-mode D-Bus fixture passed. Installed extension version 2 in the regular session. Next, sign out and back in to check the revised label and totals in the running Shell.

## 2026-12-05 · Measured interface rates and usage

Recorded interface deltas about once a second with measured monotonic intervals and explicit idle samples. Added a saved panel traffic source for a single interface. Its panel rate uses the latest measured sample and its menu shows sent, received and combined calendar totals. The application source remains available. Older interface totals still read before migration, and measured live rates require the updated recorder.

Root and desktop formatting, Clippy, all 26 Rust tests, TypeScript, both release builds, extension packaging and the D-Bus fixture passed. The fixture verified 200 B/s sent and 1 KB/s received from a 1.25-second interval, with separate calendar totals. A real private loopback run recorded 65,792 B in each direction for 64 UDP packets and retained the surrounding zero samples. Installed extension version 3. Next, reload it at the next GNOME login and compare an active physical interface against its Linux counters. Physical-interface and VPN behavior were not exercised in this session.

## 2026-12-08 · Default to system network traffic

The desktop and panel default to Linux interface counters using GNOME System Monitor’s address and loopback rules. Settings can choose recorded applications or a specific interface. The setting also selects the main calendar source, and tree selections scope the chart and Summary. The recorder saves system samples using the measured interval and baselines new interfaces. Aggregate history starts with the updated recorder.

Root and desktop formatting, Clippy, 27 Rust tests, TypeScript, calendar tests, both release builds, the panel fixture, the X11 timeline fixture and diff checks passed. An isolated network namespace showed system counters matching the addressed virtual interface and excluding the unaddressed peer and loopback. Next, compare a physical adapter live with GNOME System Monitor after launching the updated desktop and recorder.

## 2026-12-08 · Shared automatic and custom adapter selection

The recorder saves each adapter’s Wi-Fi or Ethernet class with its measured byte delta. The desktop and top bar default to the union of both groups. Custom selections combine groups and named adapters, including disconnected adapters with history. Overlapping selections count a row once. Older rows remain available by name.

Both release builds, TypeScript, both Clippy checks, 27 Rust tests and the WebKit/X11 panel integration fixture passed. Synthetic samples covered Wi-Fi alone, simultaneous Ethernet and Wi-Fi, Ethernet alone, and overlapping custom choices. A release recorder in a private namespace recorded measured loopback samples outside the automatic groups. Next, compare both physical links during a real Wi-Fi-to-Ethernet handoff.

## 2026-12-08 · Show external network adapters

The sidebar and Custom adapters settings list current Wi-Fi and Ethernet adapters and previously recorded adapters classified as Wi-Fi or Ethernet. Existing selections drop hidden entries and fall back to Automatic when all selected entries are hidden.

The desktop release build, TypeScript, Clippy, 27 Rust tests and the X11 panel fixture passed. The fixture verified that an unclassified interface was hidden and a recorded Wi-Fi adapter still worked in Custom. Next, check the list with a physical Ethernet adapter connected.

## 2026-12-08 · Follow the main network interface

Main interface is the default for new setups. The recorder stores the delta from the preferred Wi-Fi or Ethernet default route with each sample. It checks the lowest-metric eligible IPv4 route and falls back to IPv6. Automatic and Custom remain available in the shared desktop and panel settings.

Both release builds, TypeScript, Clippy, 28 Rust tests and the X11 panel fixture passed. Three live recorder samples matched the underlying physical adapter counters. The route test covered a preferred adapter change and IPv6 fallback. Next, verify a live Wi-Fi-to-Ethernet handoff. Main interface history begins with the updated recorder.

## 2026-12-08 · Show only the selected network scope

The sidebar and panel menu share the current adapter label. Main interface and Automatic show one summary row, Custom exposes only the chosen adapters, and Recorded applications shows the connection tree. The selected history scope remains stable when the current interface name changes. The recorder continues sampling adapters independently of the display selection.

The desktop release build, TypeScript, Clippy, 28 Rust tests, X11 panel fixture and X11 timeline fixture passed. The connection-grouping fixture stopped at its reference to the removed period input. Next, update that fixture to use the current calendar controls and verify the displayed label during a physical adapter handoff.

## 2026-12-08 · Filter applications by adapter selection

TCP polling records the adapter when a socket's local address uniquely identifies an interface. Main interface, Automatic and Custom filter the application tree, App Usage, connection details and map. Selecting a named adapter shares that scope with the calendar and panel. Summary shows adapter totals and the estimated remainder beyond named application traffic.

Both release builds, formatting, Clippy, 28 Rust tests, TypeScript, the X11 panel fixture and the X11 timeline fixture passed. A controlled 4,096-byte TCP transfer spanning samples matched loopback application counters in both directions. The optional flow collector does not supply adapter tags, short-lived flows can escape polling, and older app history has no adapter tags. Next, compare simultaneous physical adapter traffic and validate routed and tunneled cases before treating the local address as a packet path.

## 2026-12-08 · Keep app usage separate from adapter totals

Reverted the per-adapter application filter and recorder tags. Existing databases retain their recorded rows. The selected adapter supplies network totals, while App Usage and All connections show recorded traffic across all adapters. Opening App Usage from an adapter row leaves the top-bar source selected.

Both release builds, TypeScript, Clippy, 28 Rust tests and the X11 panel fixture passed. The fixture verified that all apps remain visible during adapter monitoring and that entering App Usage preserves the top-bar source.

## 2026-12-11 · Move traffic selection into the left panel

Moved the saved traffic-source selector and Custom adapter checkboxes from Settings to the sidebar above Search. The application source is labeled All connections. Source changes update the shared calendar, tree selection, chart and Summary immediately and preserve the panel display preferences. Settings retains the panel enable and display controls, and saves preserve the current source.

Root and desktop formatting, Clippy, all 28 Rust tests, TypeScript, calendar tests, npm ci, the locked production desktop build and diff checks passed. Updated and ran the synthetic WebKit desktop/panel fixture in an isolated D-Bus session: it switched Automatic, All connections and Custom from the sidebar, confirmed Settings has no source selector, and matched calendar totals and measured panel rates. No collector changes. Next, inspect the selector and expanded custom choices at minimum window size on Wayland. Changes remain uncommitted.

## 2026-12-11 · Build and verify the exact ClearWire preview baseline

Built clean detached commit `62e5bb318a10cfa21bfc5e1267dfe0ec7c512ad7` in disposable Ubuntu 24.04.5 amd64 with the locked Linux preview script. No product source fixes or later capture/sidebar changes entered the baseline. Package `0.1.0-preview.1` is at `target/clearwire-62e5bb-review/traffic-monitor_0.1.0-preview.1_amd64.deb`, SHA-256 `f1399f0026738115ebc6a3d7bc486e76785f98d8cbdbacb7cf048153b14ceaf6`. Inspected both binaries, opt-in user unit, launcher/icon, extension v3 and all imported JS modules; APT installed it only inside the disposable container.

Installed curl received 2,097,506 sampled bytes for a 2,097,152-byte chunked HTTP body from synthetic loopback after a staged baseline; the 354-byte difference was response framing. Selecting curl updated Speed and Summary, and installed CLI history agreed. One recorder owned the temporary database; a second exited 75. GNOME Shell 46 X11 on Xvfb displayed all four modes, opened the real native menu, updated its graph edge, dismissed with Escape/outside click and reopened. Settled native menu, desktop calendar and SQLite matched 2,771,718 bytes in each direction. Installed native synthetic checks retained parent totals when detail narrowed, pinned historical totals with a fresh live sample, and reconciled a custom-adapter period. Native window reopen and quit/relaunch from GNOME application search retained history, enabled panel, Both mode, source and stopped-recorder state. Screenshots were visually inspected.

Root/desktop formatting, Clippy, all 28 locked Rust tests, npm ci, TypeScript, calendar tests, both locked release builds, the original panel fixture, installed native fixture and installed transfer/lifecycle harnesses passed. No collector changes. See [the full evidence report](CLEARWIRE_62E5BB_PREVIEW.md) for exact intervals, byte scopes, screenshots, commands, environment and harness retries. Existing in-progress edits were preserved; documentation is uncommitted.

Limits: containers shared Fedora kernel 7.2.15-300.fc45.x86_64; private D-Bus/logind supported isolated GNOME but no real GDM login or systemd user manager. Both libvirt guest inventories were empty and KVM absent. Actual user-service start/enable/logout/login, Ubuntu kernel, Wayland, physical main-adapter accounting and a routed direction change remain unverified. Next verifiable step: install the recorded SHA in a fresh Ubuntu GNOME VM with a routed adapter and real user manager, repeat service/menu checks, then log out/in and check saved mode, opt-in startup and retained history. No host recorder/extensions/login preferences/history were changed; no tag, push or publication.

## 2026-12-11 · Always monitor All connections

Removed the sidebar Traffic source selector, Custom adapter controls and saved source preference. The desktop starts on All connections and its calendar and GNOME panel always read global recorded application traffic, including services and Unattributed. Legacy source lines are ignored while panel enablement and display mode remain supported. App and interface inspection still share the chart and Summary selection without changing the global calendar or panel. Updated README and Unreleased notes; preserved the existing preview report and session entries. No collector changes.

Checks passed: root and desktop formatting, both locked Clippy checks, all 28 locked Rust tests, npm ci, TypeScript, calendar tests, locked production desktop build and git diff --check. The synthetic WebKit panel fixture verified removal of source controls, migration from a saved Custom adapter, all four display modes, global calendar/panel totals, pinned past usage and the live edge. The X11 time-range fixture passed shared tree/detail/ranking, exclusive boundaries, calendar/group scope, gestures, view preservation, pause/play and rollover. The first panel attempt ran before the new release binary finished and used the old adapter behavior; rerunning after the build passed. Local D-Bus sockets required running fixtures outside the sandbox. Desktop portal/accessibility warnings did not prevent assertions.

Limits: synthetic desktop/D-Bus checks only; no new native GNOME Shell, Wayland or physical traffic test. Next verifiable step: open the updated build in a regular GNOME session and confirm the sidebar has no Traffic source control and the enabled panel retains its display mode after relaunch. Changes remain uncommitted.

## 2026-12-12 · Port and verify the Fedora RPM preview on current main

Created clean `build/fedora-rpm-preview` at remote/current main `4077558076d86016e4261cf9cd6a9b6ae6599cbe`, preserving the original worktree's Ubuntu report and session edits. Ported only the feature branch's RPM packaging approach, following main's Ubuntu component set. Added the locked local build script, Fedora instructions and Unreleased note; no collector or application source changes. Built Fedora 45 x86_64 `traffic-monitor-0.1.0-0.preview.1.fc45.x86_64.rpm` (9,658,271 bytes), SHA-256 `b6a0e2e10b5b65ae5ce4101ca123cc079bf45a14ce9c1c5c2c01ab09f83554e7`. RPM ordering verified preview 1 < preview 2 < final release 1.

DNF4 installed and removed the package in a disposable Fedora copy-on-write overlay; rpm verification passed, every package-owned path was removed and the synthetic history checksum survived removal/reinstall. This laptop's strict signature policy required a temporary-HOME digest-policy exception for the unsigned preview, documented in README; host policy was untouched. Inspected binaries, launcher/icon, opt-in user service (`/usr/bin/traffic-monitor record`), extension UUID/version 3, all JS imports, GNOME 51 support and linked libraries. GNOME launched the installed application entry; its running executable matched the RPM payload.

A private-network rate-limited curl transfer recorded 2,097,506 B received for a 2,097,152-byte body, with the 354 B difference explained by sampled HTTP framing. Selected desktop, installed CLI and SQLite matched 0 B sent / 2,097,506 B received over the exact displayed UTC interval. The native menu, calendar and SQLite matched 2,732,367 B sent / 2,732,633 B received globally. Close/reopen during recording and full quit/relaunch retained history and saved enabled/Combined panel settings. Real GNOME Shell 51.1 headless Wayland loaded the RPM's system extension path, showed numeric rates in all modes, opened its native menu, advanced the graph edge, handled Escape/outside/second clicks and retained parent-day totals (1,301 / 1,829 B) with a narrowed empty detail hour. Screenshots were visually inspected.

Checks passed: root/desktop formatting and locked Clippy, 18 root plus 10 desktop Rust tests, npm ci, TypeScript, calendar tests, both locked release builds, shell syntax and invalid Release rejection, RPM inspection, existing panel regression fixture, installed transfer/native harnesses and whitespace checks. Harness/environment retries included unavailable Podman UID mapping, mirror failures, writable private RPM/cache setup, GNOME 51 input/screenshot APIs, window loading and D-Bus sender requirements; no product fixes. The existing fixture's first-column timing near the local hour boundary was avoided by running the final synthetic native test in UTC.

Limits: no real isolated GDM login or systemd user manager, so the documented user-service workflow, login enable/disable and logout/login remain unverified. A post-reopen headless screenshot had an unpainted sidebar while DOM totals remained correct; regular GPU Wayland redraw needs verification. Fresh-machine dependency downloads and physical routed traffic were not tested. Next: install the recorded SHA in a disposable Fedora 45 GNOME login/VM and exercise the real service, both login startup states and redraw. See [full Fedora evidence](FEDORA_RPM_PREVIEW.md). No host recorder, extension, login preferences or personal history were changed; no commit, merge, tag, push or publication.

## 2026-12-12 · Add recording startup to Settings

Added Settings → Recording → Start automatically at login in the Fedora packaging worktree. Enabling reloads the user manager, enables the packaged recorder service and starts it immediately. Disabling leaves current recording running and disables future login startup. The control reads actual service enablement, refreshes status every two seconds, reports failed starts and later service failures, and leaves missing/custom user units unavailable. No collector or shared traffic-selection changes. The RPM default advances to `0.preview.2.fc45`; the original main worktree's Ubuntu report and notes remain untouched.

Built Fedora 45 x86_64 preview 2, 9,667,878 bytes, SHA-256 `0a99e62cb86c91d55b5238b685896d8f814070ae6a0ed56d9526854b8c7ee3c6`. DNF upgraded preview 1 in the disposable overlay, reinstalled the final preview 2 and passed rpm verification. Root/desktop formatting and locked Clippy, all 28 locked Rust tests, npm ci, TypeScript, calendar tests, both locked release builds and shell syntax passed. The installed Settings fixture uses an isolated fake service manager to verify enable/start order, disable without stop, partial failure, periodic failure/recovery refresh, persisted enablement and the custom-unit guard. The installed panel regression fixture also passed. The test harness waits for Settings-window closure to avoid stale WebDriver handles. A terminated packaging attempt completed its release compilation; rerunning produced the final verified RPM.

Limits: service commands were exercised against the fake manager; actual service startup and logout/login still need a disposable real user manager/session. Headless screenshots had incomplete window painting, so regular-session visual inspection remains required. The host package, recorder and login preference were not changed. Next: upgrade to this RPM in a test login, enable the checkbox and verify background recording across logout/login, then disable it and verify recording does not start at the next login. See [preview 2 details](FEDORA_RECORDING_STARTUP.md). Changes remain uncommitted; no merge, tag, push or publication.

## 2026-12-12 · Accept Fedora preview 2 login behavior and integrate locally

User-reported real Fedora login testing: the user installed preview 2, enabled the recording-at-login setting and reported step 2 passed after logout/login. They then disabled it, logged out and back in, and reported that the recorder stayed stopped (step 3 passed). Marked both enabled/disabled login acceptance checks complete as user-reported results, independently of automated testing. No exact manual kernel, GNOME version or byte counts were supplied or inferred.

Verified handoff RPM `traffic-monitor-0.1.0-0.preview.2.fc45.x86_64.rpm`, 9,667,878 bytes, SHA-256 `0a99e62cb86c91d55b5238b685896d8f814070ae6a0ed56d9526854b8c7ee3c6`. Product and packaging source match the saved tested preview 2 diff; only acceptance documentation changed, so the artifact was not rebuilt. Automated revalidation uses the isolated Fedora overlay, headless GNOME Wayland, private buses/namespaces and fake user-service manager, separately from the real-login report.

Revalidation passed: root/desktop formatting and locked Clippy, 18 root + 10 desktop Rust tests, both locked release builds, npm ci, TypeScript, three calendar tests, the installed startup-setting regression and panel fixture, script/example syntax and invalid-Release rejection, RPM metadata/checksum/payload/import inspection and git diff --check. Packaged executable payloads match the installed binaries exercised by the fixtures.

Remaining limits: fresh-machine dependency downloads, physical routed traffic, regular-session visual redraw and automated reproduction with a real login/user manager. Next verifiable step: exercise those remaining checks in a disposable Fedora GNOME installation. The pending Ubuntu report and main-only session edits are preserved outside the Fedora commits. Local integration only; no push, release tag, publication or worktree deletion.

## 2026-12-12 · Build the Fedora preview in GitHub Actions

Started from `3bcbb46d8a38eb0f8061b841cb719b5b6d3a0c7c`, matching live and tracked `origin/main` and containing the RPM and recording-at-login features. Added Fedora Preview RPM for main pushes, pull requests to main and manual runs. It uses the existing locked build script in Fedora 45 x86_64 and checks RPM metadata, digests, the launcher, icon, recorder unit and panel files before uploading the RPM and checksum. Documented download, installation and graphical acceptance in README.

Local Fedora 45 x86_64 build passed and produced `traffic-monitor-0.1.0-0.preview.2.fc45.x86_64.rpm`, SHA-256 `83091c243e021666d570b3dc05ebc871c95361a5c40517ff8022fd9fc03d1e08`. The workflow's RPM verification step passed locally and rejected a missing package. Actionlint, shell syntax, diff checks, Cargo formatting, locked Clippy and all 18 root Rust tests passed. The packaging build also ran npm ci, TypeScript and both locked release builds.

The host has GNOME Shell 51.1 and no disposable graphical login was available. App list, native panel and enabled/disabled login recording checks for the Actions artifact remain pending. Next, verify the artifact from the first main run after PR review and merge, then install that exact RPM in an isolated Fedora GNOME session and follow the README acceptance checklist.

## 2026-12-12 · Verify the Fedora preview artifact from main

Merged approved PR #1 as `61682db11435f5e8228a8c7ffb71b00ff68ceff2` and fast-forwarded local main. [Fedora Preview RPM run 48931450532](https://github.com/MovinVinusandha/ClearWire/actions/runs/48931450532) passed. Downloaded [artifact 16598580305](https://github.com/MovinVinusandha/ClearWire/actions/runs/48931450532/artifacts/16598580305), named `traffic-monitor-fedora-45-x86_64-61682db11435f5e8228a8c7ffb71b00ff68ceff2`. Verified the published checksum with `sha256sum --strict --check`, checked RPM digests and confirmed package metadata. The RPM is `traffic-monitor-0.1.0-0.preview.2.fc45.x86_64.rpm` (9,643,833 bytes), SHA-256 `3d9148b529d46e0e7da2024bba07280ea6ede87f6a9add2d4e408c92817665bf`. GitHub reported that it ran the three Node 20-based actions on Node 24.

The package targets Fedora 45 x86_64. The host has GNOME Shell 51.1. App list, GNOME top bar and both recording-at-login settings remain pending. Next, install this exact RPM in a disposable Fedora GNOME session and run the README acceptance checks.

## 2026-12-12 · Prepare the first Fedora preview prerelease draft

Prepared the [GitHub draft](https://github.com/MovinVinusandha/ClearWire/releases/tag/untagged-8a41e791b403bc323b2c) for proposed tag `v0.1.0-preview.1` targeting `61682db11435f5e8228a8c7ffb71b00ff68ceff2`, matching live main. Redownloaded the workflow artifact from run 48931450532 and checked the supplied SHA-256, RPM digests and Fedora 45 x86_64 package metadata. Uploaded the RPM and checksum as individual files. Confirmed draft and prerelease flags, target, asset filenames and absence of a remote tag. Authenticated downloads of both draft assets matched the workflow files byte for byte.

Earlier local RPMs supplied Fedora 45 and GNOME Shell 51.1 evidence. Their checksums differ from this Actions artifact. Both libvirt inventories were empty and no disposable graphical login was available. App list, GNOME top bar and recording after real logout/login are all pending for this exact RPM. Next, install the verified draft RPM in a disposable Fedora GNOME session and record each result against its checksum before publication approval.

## 2026-12-12 · Prepare preview documentation and licensing

Moved the detailed README into docs/GUIDE.md and added a Fedora installation and first-recording guide at the repository root. Added Apache 2.0 text, Rust manifest metadata and license file mappings for both preview packages. Checked relative links and anchors in the README, guide and UI polish notes, both packaging scripts with bash -n, and git diff --check. Packages were not rebuilt. Next, inspect the license in the new RPM and run the three graphical acceptance checks on that exact artifact.

## 2026-12-12 · Introduce ClearWire in the README

Added a transparent ClearWire cable logo and a labeled screenshot from the synthetic atlas-demo preview. Reworked the README around feature discovery, installation and first recording. Checked local README links, image paths and diff formatting. Next, replace the historical preview image when a current synthetic release screenshot is available.

## 2026-12-12 · Update README branding and license

Added a rounded vector version of the supplied branching mark and linked platform, stack and license badges. Switched the project license and both Rust manifests to MIT. Verified the SVG parses and the README image paths resolve. Next, review the README on GitHub and verify the license in the next preview package.

## 2026-12-12 · Apply the ClearWire mark to the desktop

Branched from the unmerged README branch at `c93691d`. Rendered the approved SVG with `rsvg-convert -w 128 -h 128 docs/images/clearwire-mark.svg -o desktop/src-tauri/icons/icon.png`. Tauri uses that RGBA PNG as the default native window icon and for both Linux package launchers. Vite also bundles it as the favicon. The GNOME extension has a text-only top-bar indicator and uses functional menu icons. Settings shares the native icon. The panel action error uses the GNOME Shell system notification source.

Passed root and desktop Rust formatting, root Clippy, all 18 locked root tests, npm clean install, TypeScript, the locked Tauri production build, both packaging scripts' shell syntax checks, and diff checks. Verified the favicon and packaged RPM icon byte for byte against the generated PNG, including the transparent corners.

Built the Fedora 45 x86_64 preview RPM with the existing script. Its SHA-256 is `4f28ac9a4eb366b96d80d7eb793438fb3131f0549012d35e9f951c29cf55deb7`. Verified RPM digests and inspected the manifest and desktop entry. `Icon=traffic-monitor-desktop` resolves to `/usr/share/icons/hicolor/128x128/apps/traffic-monitor-desktop.png`, and the launcher still uses `StartupWMClass=traffic-monitor-desktop`.

Installed the RPM into a disposable RPM root and launched its desktop entry in an isolated Fedora GNOME Shell 51.1 Wayland session. GNOME associated the running window with `Traffic Monitor.desktop`. Inspected the app grid, dash, and window overview in light and dark modes. The saved Combined panel mode showed a text-only rate, and Firefox retained its own icon in the traffic tree and Top Applications with synthetic history. The regular Fedora login and its package cache refresh remain outside this isolated check.

Built the Ubuntu 24.04 amd64 DEB with the existing script in a disposable container. Its SHA-256 is `c22b84ff5d1b0036dd06f5222817127c789f1c5f84d564d628debd51946006b3`. Inspected the control metadata and payload, validated its desktop entry, and confirmed that the launcher and icon match the RPM. The build emitted `dpkg-shlibdeps` warnings about libc diversions and staging paths. Next, install the DEB in an Ubuntu GNOME session and check the app grid, running window, and dock in both themes.

## 2026-12-12 · Merge ClearWire branding and verify the main Fedora candidate

Merged [README and MIT license PR #2](https://github.com/MovinVinusandha/ClearWire/pull/2) at `37cc92db60ec9c889be228059aaa5b2fbf8bb595`, then refreshed the stacked PR's base. Verified that [app branding PR #3](https://github.com/MovinVinusandha/ClearWire/pull/3) showed only four branding files and merged it at `11dc18454c1eb62573d41038359b99abb7d4f2a4`. Both PR Fedora checks passed. Root and desktop formatting, root Clippy, 18 locked tests, npm clean install, TypeScript, the locked desktop build, and diff checks passed.

[Main Fedora Preview RPM run 48960726822](https://github.com/MovinVinusandha/ClearWire/actions/runs/48960726822) passed at the final merge SHA. Downloaded [artifact 16611511524](https://github.com/MovinVinusandha/ClearWire/actions/runs/48960726822/artifacts/16611511524), named `traffic-monitor-fedora-45-x86_64-11dc18454c1eb62573d41038359b99abb7d4f2a4`. The candidate is `traffic-monitor-0.1.0-0.preview.2.fc45.x86_64.rpm`, SHA-256 `7d03ba9db80bf04b33de646c03247e4b7985b9352a551175e8f25c0b0b55afb7`. Verified the workflow checksum, RPM digests, MIT license text, desktop entry, approved PNG, recorder binary and user service, and GNOME extension payload.

No disposable Fedora GNOME VM or graphical test-account login was available. The host is Fedora 45 with GNOME Shell 51.1. The candidate's launcher and window grouping, controlled application transfer, panel response, and recorder behavior after logout and login in both startup modes remain pending. Next, install the exact candidate in a disposable Fedora GNOME login and run those checks before replacing the draft assets.

Updated the [existing draft prerelease notes](https://github.com/MovinVinusandha/ClearWire/releases/tag/untagged-a225df080f47703372e0) to identify the candidate and pending checks. The draft target and attached pair still come from `61682db11435f5e8228a8c7ffb71b00ff68ceff2`. Downloaded the retained pair again, compared both files byte for byte, and rechecked the checksum and RPM digests. Draft and prerelease flags are enabled. No public tag exists. This entry is local so the tested merge SHA stays at the tip of main.

## 2026-12-12 · Recheck the Fedora draft publication conditions

Re-downloaded the attached RPM and checksum for proposed tag `v0.1.0-preview.1`. The checksum and RPM digests passed, and SHA-256 `3d9148b529d46e0e7da2024bba07280ea6ede87f6a9add2d4e408c92817665bf` matched the package verification entry for main ancestor `61682db11435f5e8228a8c7ffb71b00ff68ceff2`. Its packaged icon differs from the approved ClearWire mark. The draft notes and session log record pending installed checks for this attachment, and the branded main candidate remains separate. Left the draft untouched. Next, complete the four graphical acceptance checks against the branded candidate's exact SHA-256 in a disposable Fedora GNOME login.

## 2026-12-12 · Recheck desktop acceptance for the branded Actions RPM

Downloaded [artifact 16611511524](https://github.com/MovinVinusandha/ClearWire/actions/runs/48960726822/artifacts/16611511524) into a fresh directory. Confirmed the successful main run at `11dc18454c1eb62573d41038359b99abb7d4f2a4`, the supplied SHA-256 `7d03ba9db80bf04b33de646c03247e4b7985b9352a551175e8f25c0b0b55afb7`, RPM digests, MIT license, desktop entry, approved icon, recorder unit, and GNOME extension files. The SHA differs from the old draft attachment.

Installed the exact RPM into a disposable RPM root and compared the installed launcher, binaries, icon, and extension code with the inspected payload. In a headless Fedora 45 x86_64 GNOME Shell 51.1 smoke test, the approved icon appeared in the grid and running dash in both themes. GNOME grouped the launched window under `Traffic Monitor.desktop` and loaded ClearWire Panel from the disposable RPM root. The panel displayed an idle rate. GNOME logged disposal warnings from the extension while the test compositor shut down.

Both libvirt inventories were empty and the current desktop was the only graphical login. No real test-account login with a systemd user manager was available. Acceptance remains pending for branding in that environment, received-byte growth during a controlled download, the panel menu and live response, and logout/login with recording startup enabled and disabled. Next, run those checks in a disposable Fedora 45 GNOME login and record results against this candidate's SHA-256. The draft target and existing RPM/checksum pair were left untouched.

## 2026-12-12 · Verify installed ClearWire assets after same-version replacement

Compared the host's installed desktop and recorder binaries, launcher, icon, and packaged panel code byte for byte with the verified branded Actions RPM. GTK resolved the launcher to the approved packaged icon. The running recorder still held the replaced executable, so restarted the already-enabled user service and verified the new process uses the candidate binary. Preserved service enablement and the history database.

GNOME was loading an identical user-local panel extension. Moved that copy into a user-local backup without changing the enabled preference. The current Shell still reports the loaded copy. Next, sign out and back in, confirm GNOME selects the packaged extension and refreshes the app grid and dash, and verify recorder behavior in both login modes before opening the app. The draft remains outside this host repair.

## 2026-12-14 · Begin branded Fedora real-login acceptance

Confirmed Fedora 45 x86_64 with GNOME Shell 51.1. The installed launcher, icon, binaries, running recorder, and packaged panel code match the Actions payload from `11dc18454c1eb62573d41038359b99abb7d4f2a4` (RPM SHA-256 `7d03ba9db80bf04b33de646c03247e4b7985b9352a551175e8f25c0b0b55afb7`). GNOME loads the enabled extension from `/usr/share/gnome-shell/extensions/`. Initial app panel preferences are on, Both rates. Recorder startup is enabled and the service is active. GNOME session 2 and recorder PID 3844 both began at 18:15:20 local time.

Branding, per-app accounting, live panel response, and enabled and disabled login acceptance are pending in the current test. Next, complete the enabled logout/login checkpoint before opening ClearWire. Compare the new login and recorder timestamps and check whether the recorder PID changed before starting a synthetic transfer. Preferences, history, and the release draft were left untouched.

### Enabled checkpoint and controlled transfer

The return check still showed GNOME session 2 and recorder PID 3844 from the pre-logout baseline. Enabled login startup remains pending. GNOME reports the packaged panel extension active. Per-app accounting passed: a rate-limited synthetic loopback TCP transfer using curl increased received bytes from 0 to 6,065,153 in 18 samples over 22:57:05–22:57:56 local time, end exclusive. The panel D-Bus state reported 122 KB/s received during the transfer. Panel menu observation and app-grid/dock observation remain pending. The disabled login check has yet to run. No preferences or draft assets were changed.

### Enabled return and pre-window capture

A real GNOME Wayland login created session 5 at 23:00:30. ClearWire's window was closed, and the enabled recorder remained active as PID 3844. The boot journal shows its user manager started it at the first graphical login at 18:15:20, after a boot at 18:14:36. The user manager and the recorder stayed up during the second login. GNOME loaded the packaged panel extension. With the window closed, a synthetic loopback curl download increased received bytes from 0 to 2,906,113 across 13 samples between 23:05:18 and 23:05:44. Enabled startup on a fresh manager and capture before opening the window passed. Disabled startup, live panel menu observation, and branding in the app grid and dock remain pending. Draft target and assets were untouched.

### Disabled state and restoration

The disabled service was manually stopped after its previous process survived sign-out. On return, the service was still disabled and inactive with MainPID 0 before opening Traffic Monitor. Host logind reported the same GNOME session 7 and user manager as immediately before the stop, so the disabled transition across a distinct login could not be independently verified. Restored the original enabled/active service and verified the running binary against the branded Actions payload. Panel preferences were still on/Both and GNOME reported the packaged extension enabled and active. The draft remains untouched. Per-app accounting passed. Installed branding, live panel menu response, and full login acceptance remain pending.

## 2026-12-14 · Unify recorder controls and finish ClearWire branding

Fedora 45 had preview 2 installed with its recorder active and enabled. Logind showed two sessions and lingering disabled. Native WebKit testing of the installed baseline with an isolated fake user manager confirmed the login toggle worked and Settings lacked Record now and Stop recording. The old desktop Stop path targeted an in-process worker. Settings now controls the packaged systemd unit for manual recording and login startup, and polls the two states independently. Fedora's Syncthing package and upstream systemd instructions provided the precedent for distinct start, stop, enable and disable actions.

Root Rust formatting, Clippy and 18 tests passed. Desktop formatting, npm clean install, type checking, locked Tauri release build, the focused Rust regression and the native WebKit Settings regression passed. The graphical regression used a fake user manager and temporary history, including when run from the upgraded RPM's executable.

Built unsigned traffic-monitor 0.1.0-0.preview.2.fc45.x86_64 from the application tree in this commit. SHA-256 is `b787bd2d351d2327dbca44dbbda1670cf705c3c50207b8b67ce6b9ada75f8865`. RPM digests passed. Fresh install and same-version replacement of the preceding preview produced identical application payloads in disposable RPM roots with dependency and script execution bypassed. The desktop file validated and its ID and window class matched the preceding preview. The scalable icon matched the approved SVG byte for byte.

Pending in a disposable real Fedora GNOME login with the candidate installed through DNF: exercise manual Start and Stop in both login modes, check the PID and fresh history during a controlled curl transfer, check window close and panel quit, and inspect the app grid, dock grouping, panel graph and extension path. For each login mode, confirm the user manager restarted and generate test traffic before opening ClearWire. The host recorder, panel preferences and release draft were left untouched.

## 2026-12-15 · Start the enabled GNOME panel at login

The recorder was active after login, and opening the desktop made the indicator appear. The GNOME extension now starts a panel-only desktop process when it first loads and the saved panel preference is on. A normal launcher invocation activates the existing process. Recorder startup remains independent, and the extension does not relaunch the desktop after a panel quit.

Root formatting, Clippy and all 18 tests passed, along with desktop formatting, extension syntax, npm clean install, TypeScript checking, the locked Tauri release build and RPM digest verification. Fedora candidate `0.1.0-0.preview.3.fc45.x86_64` SHA-256 is `2bcf735bb9c4b4a979f97f2595e789a1f887e5abd79e20b04bfb71a1735601f0`.

A private D-Bus smoke test confirmed panel-only state, a repeated background launch, and foreground activation of the original process. The private session emitted desktop portal warnings.

The user confirmed that the indicator appeared after signing back in to Fedora GNOME before opening ClearWire. The next real-session check is to turn Show panel indicator off, sign out and back in, and confirm the indicator stays hidden, then restore the original preference.

## 2026-12-15 · Honor the saved GNOME panel visibility preference

The user reported the indicator returned after logging out with Show panel indicator off. The installed preview 3 extension was active from /usr/share/gnome-shell/extensions/clearwire-panel@traffic-monitor, version 3. At inspection the saved preference was on/Both and the recorder was active with login startup disabled. Those values do not establish the state at the reported logout.

Fedora GNOME Shell exposes the outer container when adding an indicator. Preview 3 hid only the inner button, and its service-appearance path used the desktop's cached visibility without checking the saved preference. The extension now hides both actors and requires saved on before showing anything, including after an in-flight state reply. A file monitor applies live changes without touching recorder settings or the rate-display choice.

Automated: the extension lifecycle regression failed against 03f2c9b and passed with the fix. It covers saved off and on, late desktop service availability with a positive rate response, and live toggles with a stale reply. The isolated native panel test verified persisted off and on, corresponding D-Bus state and unchanged Both display while a synthetic recorder held the database. Root formatting, Clippy and 18 tests, desktop formatting, npm clean install, TypeScript checking, extension syntax and the locked production build passed.

Fedora preview 4 RPM SHA-256 is 2ba3d92ea41aebeb2b7552b5749d140461d9c428b0d6f2613f451c3aedd5d7d0. RPM digests passed and the version 4 packaged extension files matched source. The recorder unit matched the installed one byte for byte.

Real login with preview 4 is pending. The agent environment blocks sudo privilege elevation. After installing the candidate, confirm the off setting saved with recorder startup enabled, sign out manually, and check the indicator before opening ClearWire. Confirm the loaded system extension is version 4, record the service state, then open ClearWire and verify that turning the panel on shows it once. The draft release was untouched.

## 2026-12-15 · Trace panel preference writes after login

Confirmed Fedora preview 4 and the active packaged extension version 4. The desktop and GNOME resolve the same panel preference path. At inspection it contained on/Both. A live watch observed alternating off and on writes ending on. The installed binary passed the isolated native save test. The file shows why GNOME displayed the indicator at login, but the source of the writes back to on during the reported session remains unconfirmed.

Settings now submits visibility and rate-display changes independently, applies each change to the current backend value, and guards against overlapping saves and stale polls. A display update can no longer reapply stale visibility. The recorder startup path and host settings were untouched.

Desktop formatting, the focused Rust test, extension regression, native Settings regression, npm clean install, TypeScript checking and the locked Tauri build passed. Fedora preview 5 RPM digests passed. SHA-256 is 19596beab241914caa9275b1e61548269696c3d5f7dc232fe1bb5cc3c2152dc7. Next, monitor the saved value around one deliberate off click and through a real GNOME sign-out and sign-in.

## 2026-12-15 · Link the GNOME panel and recorder at login

The user asked for login startup to control both the recorder and panel while keeping Show panel indicator as a session-only override. ClearWire Panel now initializes visibility from the packaged unit's persistent enablement when GNOME loads the extension for the session. The extension asks the same systemd user manager to start or stop only the packaged unit, covering a graphical login that reuses a running user manager. Session visibility is stored in the user runtime directory and reset at the next GNOME session. The rate-display choice remains in the user configuration file. The host's installed package, recorder and preferences were untouched.

Root formatting, Clippy and 18 tests, desktop formatting, the focused Rust preference test, the modeled GNOME lifecycle regression, npm clean install, TypeScript and the locked Tauri production build passed. Fedora preview 6 RPM digests passed. SHA-256 is f2ca2887fd5b73b9cae01c4275867d32db4e3034059b1daa450a5ba4636fc2dd. The packaged extension matched source, the recorder unit matched the installed one, and the native Settings integration test passed against the extracted RPM binary with temporary preferences.

Pending real Fedora GNOME login. Install preview 6 with the packaged extension enabled. Set login startup on and hide the panel for the current session. Sign out and in and verify the recorder is active and the panel shows before opening ClearWire. Repeat with login startup off and the panel shown for the current session, then verify recording is inactive and the panel hidden before opening the app.

## 2026-12-15 · Confirm preview 6 login behavior

The tester confirmed both Fedora GNOME login cases on the installed preview 6 before opening ClearWire. With login startup enabled, the panel appeared and the recorder ran. With startup disabled, the panel stayed hidden and the recorder stayed stopped. These observations apply to the local preview 6 RPM. The merged build is tracked by Actions run 49463815943.

Fedora Actions retry 49465993259 produced the merged RPM at 4465e0f, SHA-256 6873a60f618a193ee3836fd5aec9cedf733607a90d898ef06e91e7eb4398e93e. Checksum and RPM digests passed; the package is unsigned. Its panel files, systemd unit, branding and launcher matched the installed preview 6. The CLI and desktop binaries differed. The packaged extension passed the modeled login lifecycle check; the extracted desktop passed the graphical Settings regression using temporary history and a simulated service manager. Updated and re-downloaded both draft assets, verified byte identity, target, draft and prerelease flags. Exact CI RPM was not installed over the higher-numbered local preview. Next step is maintainer review of the unpublished draft.

## 2026-12-15 · Clarify Fedora prerelease installation

Updated the README and GitHub draft description to explain the in-app recording controls, optional terminal setup, and RPM checksum verification. Removed the Ubuntu badge because the draft contains only the Fedora RPM and checksum. The README links to the local Ubuntu package instructions.

Checked the documentation diff and queried GitHub to confirm the updated description, draft and prerelease flags, candidate commit, and digests for both assets. No remote tags were listed. The exact CI RPM still awaits a real Fedora GNOME login check. Next, review the draft and create the annotated `v0.1.0-preview.1` tag at the candidate commit when the release is approved.

## 2026-12-15 · Name the first release Alpha 1

Renamed the GitHub draft to ClearWire 0.1.0 Alpha 1, switched the proposed tag to `v0.1.0-alpha.1`, and shortened the notes to Fedora install and recording instructions. Updated the README to call the release an alpha.

Verified the draft and prerelease flags, target commit, and both asset digests on GitHub. The RPM filename still contains its package build identifier, `preview.2`. The exact CI RPM is still pending a real Fedora GNOME login check. Create the annotated alpha tag after release approval.

## 2026-12-15 · Add alpha features and rename draft downloads

Expanded the draft with a short overview, feature list, checksum and install commands, and optional recorder commands. The README install command now accepts both the alpha and workflow filenames.

Verified the renamed RPM byte for byte against the previous attachment, checked its RPM digests and new checksum file, and matched both local digests to GitHub. Confirmed the unpublished prerelease now lists only the alpha-named RPM and checksum and still targets 4465e0f. The RPM retains its internal package version. The next verification is a real Fedora GNOME login with this exact CI RPM.

## 2026-12-15 · Use alpha in the release name and downloads

Renamed the draft to ClearWire 0.1.0 alpha and set its proposed tag to `v0.1.0-alpha`. Renamed the RPM attachment, regenerated the checksum to reference the new filename, and updated the install commands. Verified both GitHub digests against the local files and confirmed the release remains a draft prerelease at 4465e0f. The candidate RPM bytes are unchanged. The real Fedora GNOME login check still applies to this candidate.

## 2026-12-15 · Measure the TCP polling attribution gap

Started `codex/diagnose-app-attribution` from upstream `main` at `c8cf8b5`, the PR #6 merge that added the Fedora alpha link to the README. Its tree matches the measured checkout at `feb6e7c`. GitHub published `v0.1.0-alpha` as a prerelease, and the tag resolves to `4465e0f`. Both GNOME login cases passed on local preview 6. The public RPM passed checksum and automated checks. A real GNOME login with that exact RPM remains unverified.

Ran the normal TCP polling recorder with a fresh temporary database per trial in an isolated Linux network namespace. Curl downloaded an 8,388,608 B response body from a synthetic loopback HTTP server in each trial. All three fast transfers finished in 18–26 ms. History contained no application rows, so 0 B went to curl and 0 B went to Unattributed. The recorded loopback receive totals were 8,399,322 B, 8,399,374 B, and 8,399,010 B. In three controls, the server kept the socket open across polls before and after sending the bulk of the body. Each control recorded 8,388,670 B received for curl, including 62 B of response headers, and 0 B for Unattributed. The server's sent bytes matched curl's received bytes. Recorded loopback receive totals were 8,400,934 B, 8,401,194 B, and 8,400,570 B. In each trial the CLI interface totals agreed with the raw loopback deltas. Loopback counts each packet in both interface directions, including headers and ACKs.

The largest reproduced gap was the entire response. Polling needs two observations of the same socket to produce a delta. A transfer can complete between polls without producing a delta. Unattributed contains measured deltas whose owner lookup failed.

Passed `cargo fmt --check`, locked offline Clippy across all targets with warnings denied, all 18 locked offline tests, and a locked offline build. The enhanced helper build failed because libbpf development headers were unavailable, and the host denied privilege elevation with `no new privileges`. The live enhanced comparison, physical-interface coverage, and VPN coverage remain pending. Next, repeat the same fast and held-open trials with the helper attached to a dedicated cgroup on a supported host. Verify enhanced coverage throughout the run and check for dropped events or a fallback before comparing curl, Unattributed, and interface totals.

## 2026-12-15 · Reproduce the gap on the current attribution branch

Rebuilt `c8cf8b5` and ran the default recorder in isolated loopback with a fresh database per trial. In three 5–9 ms curl downloads of an 8,388,608 B body, application history had no rows. Curl and Unattributed each received 0 B, while the recorded loopback RX ranged from 8,400,518 to 8,401,194 B and matched the raw interface deltas. In three staged controls, the server waited 1.5 seconds after accept, sent the headers and all but the final body byte, then waited another 1.5 seconds before sending that byte. History assigned curl 8,388,670 B received per trial, covering the sampled body bytes and headers. Unattributed received 0 B. Recorded loopback RX ranged from 8,399,322 to 8,400,934 B and matched the raw deltas.

In three additional trials, the server waited 1.5 seconds before sending the complete response and then kept its side open. Curl closed promptly on receiving the complete body. The recorder captured the server's 8,388,671 B sent and still assigned 0 B received to curl and Unattributed. The client needs to remain observable through a poll after the bytes arrive. A first observation establishes the baseline, and an absent socket cannot produce a closing delta. Ownership lookup applies to measured deltas, so it cannot recover these missing bytes.

Passed Rust formatting, locked Clippy with warnings denied, all 18 locked tests, a locked CLI build, and `git diff --check`. This run covered the source-built default TCP recorder on loopback. The exact public RPM login, live enhanced collection, physical interfaces, and VPNs remain unverified. Next, run the fast and staged cases with enhanced collection in a dedicated cgroup and confirm coverage and event-loss status before comparing totals.

## 2026-12-15 · Milestone 2 default controls and enhanced collector preflight

Rebuilt `c8cf8b5` and repeated the 8,388,608 B curl downloads with the default CLI recorder in an isolated loopback namespace, using a fresh temporary database each time. The recorder reported TCP polling and each live coverage row had flow events disabled. All three fast transfers completed in 2.1–2.4 ms with no app rows. Curl and Unattributed therefore each had 0 B received. Recorded loopback RX was 8,399,582 B, 8,400,050 B, and 8,400,466 B. In three staged controls, the server waited 1.5 seconds after the request before sending all but the final body byte, then waited another 1.5 seconds before sending that byte. Curl received 8,388,670 B in history each time, including 62 B of headers. The server's recorded sent bytes matched and Unattributed remained at 0 B. Recorded loopback RX was 8,400,258 B, 8,400,986 B, and 8,399,530 B. Recorded loopback RX and TX matched their raw counter deltas in all six trials.

The available Fedora 45 host exposed kernel BTF and cgroup v2, but the helper build stopped at missing `bpf/bpf_core_read.h`. The host-side permission check showed no effective capabilities and `NoNewPrivs: 1`. Sudo rejected elevation even outside the network sandbox. No ready environment matching the documented Ubuntu 24.04 amd64 / Linux 6.8 baseline was available. Enhanced coverage, ring and batch event loss, fallback status during enhanced trials, and enhanced byte totals remain unmeasured. Physical interface and VPN coverage remain pending.

Passed Rust formatting, locked offline Clippy across all targets with warnings denied, all 18 locked offline tests, a locked offline CLI build, and `git diff --check`. Next, on the documented Ubuntu baseline with libbpf development headers and authorized BPF attachment, start the helper in a dedicated cgroup before creating the fixture sockets. Repeat the six trials, verify active enhanced coverage through the final flush, inspect helper and recorder stderr for losses or fallback, and compare curl, Unattributed, and raw loopback deltas with the default controls above.

## 2026-12-15 · Complete the enhanced collector comparison in Codespaces

Connected to a ClearWire Codespace running Ubuntu 24.04.5 x86_64 and Linux 6.8.0-1070-azure. Installed libbpf and SQLite development dependencies and built the helper and BPF object from `c8cf8b5`. Ubuntu's default Cargo 1.75 could not read the version 4 lockfile, so both modes ran the same locally built, locked `c8cf8b5` CLI copied to a temporary directory. Ran all trials in a fresh network namespace with loopback only, a dedicated cgroup v2 subtree, and a fresh temporary database and helper per enhanced trial. Fixture sockets were opened after the recorder reported coverage. The temporary files and cgroup were cleaned up.

| Mode | 8 MiB transfers | Curl received per trial | Unattributed received | Raw loopback RX per trial |
| --- | --- | ---: | ---: | --- |
| Enhanced | Three fast, 8.8–13.8 ms | 8,388,671 B | 0 B | 8,399,893 / 8,400,465 / 8,401,245 B |
| Enhanced | Three held-open, 3.007–3.018 s | 8,388,671 B | 0 B | 8,400,517 / 8,399,917 / 8,401,193 B |
| Default | Three fast, 5.8–9.6 ms | 0 B | 0 B | 8,399,789 / 8,399,321 / 8,400,881 B |
| Default | Three held-open, 3.004–3.006 s | 8,388,670 B | 0 B | 8,400,361 / 8,400,673 / 8,400,933 B |

The server sent an 8,388,608 B body plus 63 B of response headers. In held-open cases it paused 1.5 seconds before sending all but the final body byte and again before sending that last byte. Enhanced collection accounted for the full response in all six trials and attributed the 78 B request to curl's sent direction. Default polling produced no app rows in the fast trials and omitted the final body byte in the held-open trials. The recorded loopback RX and TX totals matched the respective raw counter deltas in all 12 trials.

Enhanced coverage was confirmed from startup, polled during each transfer, and checked after the final flush. The helper and recorder exited successfully. Neither stderr log reported ring or batch loss, and the recorder never reported fallback. Local Rust formatting, locked offline Clippy with warnings denied, all 18 locked offline tests, the locked CLI build, and `git diff --check` passed.

This completes the live synthetic loopback comparison. Physical interfaces, VPNs, and the exact public RPM login remain outside this measurement. Next, use the fast loopback transfer as the milestone 3 regression case for the default recorder and repeat the held-open controls to check for undercounting or double counting.

## 2026-12-18 · Complete milestone 1 Fedora alpha acceptance

**Milestone 1 complete.** Installed the exact public `v0.1.0-alpha` Fedora 45 x86_64 RPM for commit `4465e0f` in a fresh Fedora 45 Workstation live guest. The downloaded RPM matched SHA-256 `6873a60f618a193ee3836fd5aec9cedf733607a90d898ef06e91e7eb4398e93e`. DNF installed the unsigned package using dependencies already present in the live image. DNF warned that it skipped OpenPGP verification and reported systemd trigger warnings. Installed files passed `rpm -V`. In the earlier isolated recording smoke test, the packaged recorder attributed 8,388,670 received bytes to curl during a held-open synthetic loopback transfer and SQLite passed its integrity check.

- **Startup enabled.** In GNOME 51 Wayland session 3, the packaged recorder was active with PID 3901. GNOME loaded the packaged ClearWire Panel extension and launched the desktop in panel-only mode. The top bar showed live transfer rates before the ClearWire window was opened.
- **Startup disabled.** In GNOME 51 Wayland session 5, with a new user manager and the packaged extension still enabled, the recorder stayed inactive with `MainPID=0`. The indicator stayed hidden and no ClearWire process started before opening the app.

In the first guest, the recorder started and GNOME launched the panel-only process, but the indicator remained hidden during the observation window while guest desktop services timed out. On retry with 3,600 MiB of RAM and four vCPUs, the panel initially lacked its D-Bus object, then reported enabled and displayed rates without opening ClearWire. Both cases passed in separate real GDM logins on the retry. The test used the Fedora live image and covered startup with a fresh user manager. The host package, host desktop session, and published release were untouched.

Next, use the fast loopback transfer from the completed collector comparison as the milestone 3 regression fixture.

## 2026-12-18 · Add the milestone 3 TCP polling regression fixture

Confirmed the Fedora alpha acceptance and enhanced comparison above. Added `scripts/tcp-polling-fixture.py` to run the 8 MiB curl case and a held-open control through the normal default recorder with fresh temporary databases. The fixture requires an isolated loopback namespace and checks the recorded interface deltas against namespace-local raw counters. Run after a locked CLI build:

```sh
unshare -Urn sh -c 'ip link set lo up && python3 scripts/tcp-polling-fixture.py target/debug/traffic-monitor --expect-fast 0'
```

The fast trial took 15 ms and recorded 0 B for curl and Unattributed. Loopback RX and TX each recorded 8,400,986 B. The 3.017 s held-open control attributed 8,388,670 B to curl and 0 B to Unattributed. Loopback RX and TX each recorded 8,402,182 B. Both pairs matched the raw counters. Rust formatting, locked offline Clippy with warnings denied, all 18 locked offline tests, the locked offline build, and `git diff --check` passed.

The shipped recorder uses unprivileged live TCP socket snapshots. A connection whose full lifetime falls between snapshots leaves no per-socket bytes or owner to recover. The existing opt-in collector captured that case in the earlier Ubuntu trials and requires privileged attachment. The next implementation decision is whether to add an opt-in managed deployment of that collector or pursue a different event source for the default service. After choosing a source, use the fixture to verify the full 8,388,671 B in both cases and extend accounting checks to a physical interface and a VPN.

## 2026-12-18 · Add the opt-in enhanced systemd recorder

Added the source-installed `traffic-monitor-enhanced@.service` for the supported Ubuntu baseline. It is enabled per numeric UID and follows that user's systemd manager. Its launcher starts the eBPF helper against the user's cgroup v2 slice and drops to that user before starting the SQLite recorder. The guide covers installation, coverage logs, polling fallback, and restoring the packaged user service.

In the Ubuntu 24.04 Codespace, built the helper and BPF object and ran the launcher with a dedicated cgroup, an isolated loopback namespace, and fresh databases. The 0.287 s fast transfer and 3.028 s held-open transfer each attributed the full 8,388,671 B response including headers to curl, with 0 B under Unattributed. Raw loopback RX and TX matched the recorded totals at 8,399,269 B for the fast case and 8,399,789 B for the held-open case. Enhanced coverage was active before traffic and after the final sample. Neither run reported dropped events. The local polling controls recorded 0 B and 8,388,670 B for curl, respectively, with matching interface counters.

Passed Rust formatting, locked offline Clippy with warnings denied, all 18 locked offline tests, Bash syntax, `git diff --check`, static systemd unit verification with the launcher path staged locally, and enable/disable link checks under a temporary systemd root. The Codespace uses docker-init, so the live tests exercised the service launcher directly. Starting and stopping the unit across an actual systemd user-manager login and measuring physical-interface and VPN coverage remain pending.

Repeated both enhanced tests with `NoNewPrivileges` applied to the launcher, matching the unit. The 25 ms and 3.018 s transfers each recorded 8,388,671 B for curl and 0 B for Unattributed. Recorded and raw loopback RX/TX matched at 8,399,477 B and 8,399,581 B, respectively. The fixture confirmed enhanced coverage with no fallback during capture and no reported losses.

## 2026-12-18 · Verify enhanced recording through login and WireGuard

Booted a checksum-verified Ubuntu 24.04.5 x86_64 cloud guest with Linux 6.8.0-155-generic and systemd as PID 1. Installed the opt-in unit and enabled it for a dedicated non-lingering test user. The unit was initially inactive. In two real SSH/PAM logins, logind showed an active session and the unit automatically started a new enhanced recorder as that user. Each logout stopped the user's systemd manager and the unit. The unit reported inactive, MainPID 0, and a successful result after each logout. The journal reported the flow pipe disconnect and polling fallback during each stop. The recorder then exited cleanly. There was no fallback or reported event loss during the transfers.

Served an 8,388,608 B body with 63 B of headers from a dedicated peer network namespace. Curl used the direct virtual Ethernet path for the control, then a kernel WireGuard tunnel over that virtual Ethernet pair. Verified the selected route for each transfer. All four runs recorded 8,388,671 B received and 83 B sent for curl and 0 B for Unattributed. The initial direct control attributed the full response but had a 70 B interface difference in each direction. The passing rerun isolated IPv4 on the fixture interfaces and waited for the raw counters to settle before each baseline. Recorded interface deltas then matched the raw counters in every run.

| Path and case | Duration | Tunnel RX / TX (B) | Underlay RX / TX (B) |
| --- | ---: | ---: | ---: |
| Direct virtual Ethernet, fast | 17 ms | 0 / 0 | 8,399,437 / 4,777 |
| Direct virtual Ethernet, held open | 3.020 s | 0 / 0 | 8,400,295 / 4,579 |
| WireGuard, fast | 38 ms | 8,904,332 / 94,212 | 9,162,128 / 135,372 |
| WireGuard, held open | 3.040 s | 8,904,536 / 118,544 | 9,162,416 / 170,372 |

Rust formatting, locked offline Clippy with warnings denied, all 18 locked offline tests, live systemd unit verification, and `git diff --check` passed. The physical-interface runs remain pending. The workstation exposes hardware Wi-Fi but denies privilege elevation with `NoNewPrivs`, and the available Ubuntu environments expose virtual interfaces. The next verification requires an authorized eBPF host with a physical NIC and a reachable peer for the synthetic transfers.

## 2026-12-18 · Preflight the physical-interface run

Confirmed the workstation's active Wi-Fi interface is backed by a PCI device, kernel BTF is readable, and the existing test helper resolves its runtime libraries on Fedora. The terminal still inherits `NoNewPrivileges`, including in the host-side check, so `sudo -n true` fails before any attempt to load eBPF. The VM and Codespace checks used virtual interfaces. No physical transfer was measured.

The next check can use this workstation and an isolated fixture on a reachable LAN peer. Run the helper through an authorized one-time privileged invocation against a dedicated test cgroup and keep the recorder and curl unprivileged. Confirm the peer's route selects the hardware adapter, then check enhanced coverage, per-app bytes, losses, and raw and recorded adapter deltas in both 8 MiB cases. Compare background interface traffic separately. `git diff --check` passed.

## 2026-12-18 · Preflight a private Codespace peer over hardware Wi-Fi

Started the synthetic peer on a private forwarded Codespaces port. Fedora curl reached its HTTPS gateway directly with proxying disabled and the kernel route selected the physical Wi-Fi interface. Verified the private port listing and both 8,388,608 B response bodies. The immediate-response case took 24.762 s and the held-open case took 33.704 s. These are physical-path controls. The observed WAN throughput cannot reproduce the sub-second transfer from the loopback and VPN tests.

Prepared a terminal runner that supplies the GitHub authentication header to curl through stdin and uses the dedicated test cgroup and temporary databases. Shell and Python syntax checks and `git diff --check` passed. The preflight had no active test eBPF helper. The next step is the workstation's one-time sudo launch to measure curl attribution and compare hardware interface counters for the two HTTPS transfers.

## 2026-12-18 · Verify enhanced curl attribution on physical Wi-Fi

The user ran both HTTPS trials through the private Codespace gateway from the Fedora workstation. The saved output reports the physical `wlo1` interface, enhanced TCP and UDP coverage throughout each capture, clean process exits, and no reported loss or fallback. Both curl downloads delivered the full 8,388,608 B response body. Unattributed remained at 0 B in both directions. Curl's TCP counts include HTTPS traffic beyond the HTTP body.

| Case | Duration | Curl RX / TX (B) | Raw interface RX / TX (B) | Recorded interface RX / TX (B) |
| --- | ---: | ---: | ---: | ---: |
| Immediate response | 15.545 s | 8,406,818 / 2,436 | 8,869,297 / 440,295 | 8,864,110 / 388,488 |
| Held open | 11.155 s | 8,406,433 / 2,436 | 8,957,434 / 307,897 | 8,973,480 / 308,939 |

Physical-path curl attribution passed. Exact raw-to-recorded interface reconciliation remains open because the fixture reads the live adapter counters and SQLite totals in different sampling windows. The next check is to align those windows on a quiet physical link. Both WAN transfers lasted longer than the one-second polling interval. A sub-second physical transfer still needs a faster peer. Verified that the two saved outputs agree and ran `git diff --check`.

## 2026-12-18 · Align the physical adapter verification windows

Built a temporary recorder for the physical fixtures. It saves the selected adapter's raw counters from the same `/proc/net/dev` read that feeds each production interface sample. The fixture compares the first and last raw values against all recorded deltas in each fresh database after a clean stop. It rejects counter resets and reports whether the transfer took less than one second. No project collector code was changed.

The loopback smoke test captured three samples and matched 1,061,032 B in both directions between the raw delta and SQLite. Locked offline build, Bash and Python syntax checks, formatting, and `git diff --check` passed. Confirmed the Codespace peer still served the full 8 MiB through its private setup. The physical rerun requires the user's terminal for the existing privileged attachment.

The Wi-Fi link reported a 65 Mbit/s receive rate when inspected. An 8 MiB body alone requires more than 67.1 Mbit/s of payload throughput to complete in under one second. The Codespace WAN runs took over 11 seconds. A faster LAN peer and a Wi-Fi link that sustains enough payload throughput are needed for the sub-second physical case.

## 2026-12-18 · Confirm aligned raw and recorded Wi-Fi totals

Reviewed the workstation's aligned Codespace log. The physical `wlo1` interface had 16 aligned samples per trial. The immediate-response case recorded 9,264,298 B RX and 441,724 B TX. The held-open case recorded 9,201,049 B RX and 520,637 B TX. Both pairs exactly matched the raw counter deltas. Both transfers delivered 8 MiB of body data with enhanced coverage, no reported loss or fallback, and clean process exits. Durations were 11.883 s and 11.929 s. A faster peer is still required to check a sub-second 8 MiB physical transfer. Checked the saved results and ran `git diff --check`.

## 2026-12-18 · Preflight a public edge peer for the sub-second Wi-Fi case

Used Cloudflare's documented fixed-size measurement endpoint for one direct HTTPS download over physical `wlo1`. Curl received all 8,388,608 B in 8.984 s, with first response at 0.295 s. The workstation was on 2.4 GHz and the adapter advertises a usable 5 GHz channel. The current path did not qualify for the sub-second check.

Prepared a temporary Fedora runner that checks the hardware route, downloads a full 8 MiB without sudo, and proceeds with privileged eBPF attachment only if that preflight takes less than one second. The measured run also checks curl attribution, aligned interface totals, event loss, fallback, and clean exits. Bash and Python syntax checks and `git diff --check` passed. A faster Wi-Fi connection to the public edge is the next check. No new eBPF measurement ran in this preflight.

## 2026-12-19 · Verify sub-second 4 MiB eBPF attribution on physical Wi-Fi

The Samsung hotspot served a 4,194,304 B HTTP body to Fedora over hardware `wlo1`. The preflight took 0.800 s. The enhanced run took 0.804 s by curl and 0.812 s including process overhead. ClearWire attributed 4,194,510 B RX and 90 B TX to curl, with 0 B in either direction under Unattributed. Across five aligned samples, both the raw and recorded Wi-Fi totals were 4,397,320 B RX and 184,014 B TX. Both processes exited cleanly with no reported event loss or fallback. Reviewed the saved output and ran `git diff --check`. The exact sub-second 8 MiB physical case still requires a faster link.

## 2026-12-19 · Close milestone 3 with the 4 MiB physical Wi-Fi result

Milestone 3 is complete with the user's acceptance of the sub-second 4 MiB physical Wi-Fi test. The opt-in eBPF service passed real systemd login and logout cycles. It attributed the full 8 MiB response in the fast and held-open loopback and WireGuard tests. On the Fedora hardware Wi-Fi adapter, the 4 MiB run took 0.804 s by curl with enhanced coverage, exact raw-to-recorded interface totals, and no reported event loss or fallback.

Keep the sub-second 8 MiB physical Wi-Fi case open. The hotspot preflight took 1.495 s when serving from memory and 1.576 s with Wi-Fi power saving disabled. Both runs stopped before eBPF attachment. The user has no faster Wi-Fi network available. When a faster path becomes available, rerun the full 8 MiB fixture and verify the same timing, attribution, coverage, and aligned counter criteria. Reviewed the saved results and ran `git diff --check`.

## 2026-12-19 · Package and verify the opt-in Ubuntu recorder

Committed the milestone 3 fixture and accounting results as `90fef8f` and the managed enhanced recorder as `c6dcc1a` on `codex/diagnose-app-attribution`. Built the standalone Ubuntu 24.04 amd64 package on the stacked `codex/ubuntu-enhanced-package` branch. It ships an opt-in enhanced system unit and a separate polling user unit for installations without the desktop preview. Neither starts on installation. Both use the same home-based history database.

Built in a local Ubuntu guest and installed the resulting `traffic-monitor-enhanced_0.1.0-1_amd64.deb` using APT in a separate fresh Ubuntu 24.04.5 guest. The copied artifact and installed input matched SHA-256 `738c1b88c53b16164e0e3a0344077405c1ed996550cefbdf682b3c4a78734acf`. Installed files passed `dpkg -V` and the enhanced unit passed `systemd-analyze verify`. After explicit enablement the unit stayed inactive until a real SSH/PAM login, then started under the test user's UID. Enhanced coverage assigned curl 8,388,671 B including HTTP headers for a 4.696 ms loopback transfer, with no Unattributed row or reported event loss. Logout stopped the unit successfully.

Disabled enhanced recording and enabled the packaged standalone polling unit at the next login. It recorded 8,388,670 B for a held-open loopback control and retained the exact earlier enhanced row in the same database. SQLite integrity checks passed in both modes. Formatting, locked offline Clippy and 18 Rust tests passed, along with shell syntax and `git diff --check`. The build emitted dependency-scanner warnings about package staging and Ubuntu's libc symlink diversion. APT accepted the generated dependencies on the fresh guest. This covers the standalone package and SSH login on Ubuntu. Fedora packaging, desktop-preview coexistence, and the sub-second 8 MiB physical Wi-Fi case remain follow-ups.

## 2026-12-19 · Verify Ubuntu desktop and enhanced package coexistence

Built the current desktop preview from `5254ebd` with the locked Ubuntu builder. APT installed `traffic-monitor 0.1.0-preview.1` alongside `traffic-monitor-enhanced 0.1.0-1` on Ubuntu 24.04. Both passed `dpkg -V`. File ownership confirmed the desktop owns `traffic-monitor.service`, and the optional package owns the enhanced template and standalone polling unit.

After a real SSH/PAM login, enhanced recording attributed 8,388,671 B to curl for a 5.733 ms loopback transfer. The installed desktop running under Xvfb/WebKitWebDriver read that row from the default history path. Its Record now button rejected starting a competing polling recorder while the enhanced service held the database lock. After disabling enhanced recording and starting the desktop package's polling unit, the installed desktop recognized that recorder and read both the preserved enhanced row and 8,388,670 B from a new held-open transfer. SQLite integrity checks passed in both modes.

Root formatting, locked offline Clippy, all 18 root tests, desktop formatting, the locked production desktop build and TypeScript check, and `git diff --check` passed. The initial VM CPU profile lacked Vite's WebAssembly SIMD requirement. The resumed build passed with host CPU features exposed. The graphical checks used Xvfb, so GNOME shell and panel integration were outside this run. The sub-second 8 MiB physical Wi-Fi follow-up remains open.

## 2026-12-19 · Verify the Ubuntu GNOME panel across recorder modes

Tested the installed desktop preview `0.1.0-preview.1` and enhanced package `0.1.0-1` in a real Ubuntu 24.04 GNOME Shell 46 GDM login on Xorg with virtio graphics. The packaged extension owned its PanelHost D-Bus name from the GNOME Shell process. With the desktop polling service disabled, enabled Show panel indicator through the installed ClearWire Settings window. The indicator's automatic login visibility follows the desktop polling service preference.

Ran synthetic 8 MiB HTTP downloads over the guest's virtual Ethernet interface `ens3`. Enhanced recording attributed 8,388,671 B to curl. After disabling enhanced and enabling the desktop polling service, polling observed 6,896,545 B for curl. In both modes, D-Bus returned nonzero live rates and recent traffic, and the actual shell top bar and open ClearWire menu showed rates, a plotted graph, and hour totals. The same panel process survived the recorder switch. The screenshots are in the ignored `target/ubuntu-coexist/gnome/` directory.

Rust formatting, locked offline Clippy, all 18 Rust tests, and `git diff --check` passed. This covers GNOME on Xorg. Ubuntu Wayland and the sub-second 8 MiB physical Wi-Fi follow-up remain open.

## 2026-12-19 · Verify the Ubuntu GNOME panel on Wayland

Reused the Ubuntu 24.04 guest with desktop preview `0.1.0-preview.1` and enhanced package `0.1.0-1`. Confirmed a real GDM login with `Type=wayland`, `org.gnome.Shell@wayland.service`, and the packaged extension owning its PanelHost name. Enabled Show panel indicator through the installed Wayland ClearWire Settings window.

Ran an 8 MiB synthetic HTTP transfer over the guest's virtual Ethernet adapter in each mode. Enhanced collection attributed 8,388,671 B to curl. After switching to the desktop polling service, polling attributed 6,794,849 B. Both modes returned current graph samples over D-Bus. Screenshots of the actual Wayland compositor showed live download rates of 1.1 MB/s during enhanced recording and 677 KB/s after switching to polling. The same ClearWire and GNOME Shell processes retained both panel D-Bus names across the switch. Captures are in `target/ubuntu-coexist/wayland/`.

Rust formatting, locked offline Clippy, all 18 Rust tests, and `git diff --check` passed. This used virtual Ethernet and leaves the sub-second 8 MiB physical Wi-Fi follow-up open.

## 2026-12-19 · Package and verify the Fedora enhanced recorder

Built the companion `traffic-monitor-enhanced-0.1.0-0.preview.1.fc45.x86_64.rpm` on a Fedora 45 x86_64 build snapshot. It requires the desktop RPM and installs the matched CLI and BPF helper under a private libexec directory. The enhanced template is disabled by default. It uses the same history path as the existing desktop polling service.

The live overlay lacked space for build dependencies and the Fedora image mirrors timed out. Provisioned a fresh ext4 disk from the read-only Fedora 45 Workstation image and used separate snapshots for building and acceptance. The acceptance guest booted from the installed disk with SELinux enforcing, using the Workstation kernel and initramfs. DNF installed the companion and exact public alpha RPM together with local signature checking disabled for the unsigned packages. Their SHA-256 values were `d59f9b69d0c63e4f4101d727288d635be5fbbe2676f0eb6918f03ee11a640f32` and `6873a60f618a193ee3836fd5aec9cedf733607a90d898ef06e91e7eb4398e93e`, respectively. Package digest checks, installed file verification, and systemd unit verification passed. The RPM build reported a missing source-date changelog entry.

After explicit enablement, the enhanced unit started at the dedicated user's real GDM Wayland login without a separate start command. Set the indicator's existing per-session visibility preference and ran the packaged desktop in panel mode. An 8 MiB transfer took 46.085 ms over virtual Ethernet and was attributed to curl as 8,388,671 B including headers. No loss or fallback was reported during enhanced capture. During rate-limited transfers, the top bar screenshots showed live download rates in both enhanced mode and polling mode. The same panel process remained running during the switch. After switching, the polling control produced 7,390,049 B for curl. An independent read confirmed the exact earlier enhanced row, active polling coverage, and SQLite integrity. The acceptance wrapper reported signal exit after printing both mode results, so the final service and history checks were verified separately.

Rust formatting, locked offline Clippy, all 18 Rust tests, shell syntax, and `git diff --check` passed. The artifact and checksum are in `target/fedora-enhanced/` and the screenshots are in `target/fedora-enhanced-accept/`. Milestone 5 used virtual Ethernet. The sub-second 8 MiB physical Wi-Fi follow-up remains open.

## 2026-12-19 · Prepare enhanced recorder alpha CI

Added a GitHub Actions workflow for the Fedora 45 x86_64 companion RPM and Ubuntu 24.04 amd64 DEB. The jobs use the existing package builders, check package identity and payload, verify SHA-256 checksums, and upload each package with its checksum. Documented how to find the CI artifacts and prepare the approved prerelease using the tested install and rollback workflows.

Parsed the workflow YAML and checked the Bash step syntax. Verified the existing tested RPM and DEB checksums, BPF metadata, executables, and unit paths locally. Rust formatting, locked offline Clippy, all 18 Rust tests, package-builder shell syntax, and `git diff --check` passed. Hosted CI, review and merge, and approval of the alpha tag are the next release checks.

## 2026-12-19 · Publish the enhanced recording alpha

PR #7 merged at `5eb4de5`. The Fedora and Ubuntu companion jobs passed after Fedora CI installed Cargo through DNF to satisfy the RPM build dependency. Both companion packages and the Fedora desktop RPM built on the merged commit. Downloaded those three artifacts and verified their SHA-256 files. After approval, pushed annotated tag `v0.1.0-alpha.1` at that commit, compared all six draft upload digests to the local files, and published the GitHub prerelease. The tested package versions were retained.

Milestone 6 is complete. Next, make recorder mode and fallback visible in Settings and verify switching without competing writers. The sub-second 8 MiB physical Wi-Fi case remains open.

Renamed the public prerelease to ClearWire 0.1.1 alpha and gave all three package downloads matching 0.1.1 alpha filenames. Removed the three checksum attachments and the checksum sentence from the release notes. Verified that the public release lists exactly the three renamed packages with their original digests. The existing Git tag and internal package versions identify the original tested build.

## 2026-12-19 · Add the Ubuntu desktop download and prepare automatic release builds

Attached the tested Ubuntu 24.04 amd64 desktop DEB to the public ClearWire 0.1.1 alpha release and confirmed the uploaded digest matched the Ubuntu coexistence and GNOME test build. Updated the release note to identify the enhanced recorder as an optional companion. The public release has no checksum attachments.

Added a Linux desktop release workflow that builds the Fedora and Ubuntu desktop packages from the published release tag, inspects their packaged executables, launcher, unit, and panel, and attaches both installer files to the release after both builds pass. The build jobs have read access and the attachment job has write access. The workflow does not replace an existing asset with different bytes. Updated public installation and maintainer release instructions. Parsed the workflow and checked shell syntax, verified the existing Ubuntu package payload and digest, and passed Rust formatting, locked offline Clippy, all 18 Rust tests, and `git diff --check`. Next, verify hosted builds in the review PR and observe the attachment job on the next approved release.

## 2026-12-19 · Prepare ClearWire 0.1.1 alpha.1

Prepared the next desktop alpha after PR #8 merged. Bumped the CLI and desktop to 0.1.1 so the new package versions advance from the 0.1.0 previews. Updated the install examples and made desktop version changes trigger both Linux package checks on pull requests. The next verification is to publish the approved prerelease and confirm that the release workflow attaches both installers. This release exercises the automated desktop packages.
