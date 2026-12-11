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


## 2026-12-10 · Interface-scoped monitoring prerequisite investigation

Created `feat/interface-scoped-monitoring` from the current service-attribution branch, preserving the existing index and working tree. Traced the recorder, cgroup ingress/egress collector, event pipe, history queries, shared panel preference and Settings. The current pipe carries payload bytes, direction and owner evidence, but no observed interface identity. Application history remains global. No capture filter, interface-scoped application history, history reset or new UI has been implemented in this session.

Baseline root formatting, Clippy with warnings denied and all 18 root tests passed. The normal enhanced-collector build failed because libbpf development headers/pkg-config metadata are not installed. Compiling the existing BPF object with the installed kernel tools headers succeeded using:

```sh
clang -O2 -g -Wall -Wextra -Werror -target bpf \
  -I/usr/include/x86_64-linux-gnu \
  -I/usr/src/kernels/7.2.15-300.fc45.x86_64/tools/bpf/resolve_btfids/libbpf/include \
  -c linux/flow/collector.bpf.c -o /tmp/clearwire-collector-probe.o
bpftool prog loadall /tmp/clearwire-collector-probe.o /tmp/clearwire-bpf-probe
```

The load failed with EPERM, including outside the filesystem sandbox: libbpf could not load its trivial probe program and could not raise RLIMIT_MEMLOCK. The host has kernel BPF support, but unprivileged BPF is disabled. `sudo -n true` cannot elevate because no-new-privileges is set. A disposable user/network namespace could create a veth pair outside the sandbox; this establishes only fixture setup capability, not collector attribution. No payload attribution results or screenshots were produced. No personal traffic was captured or history reset. Desktop builds and Ubuntu package checks were not rerun; this host is Fedora 45.

Next verifiable step: use a Linux environment permitting privileged BPF loading, with libbpf development files installed, then implement and run the requested two-interface packet observation fixture before wiring Settings and desktop filtering. Verify the observed ingress and egress device and namespace identity independently of socket addresses and default routes. The implementation remains incomplete and all previous staged work is preserved.

## 2026-12-10 · Prove packet-hook association over two veth paths

Continued on `feat/interface-scoped-monitoring`, preserving all pre-existing
staged and unstaged changes. Added an opt-in diagnostic build of the existing
cgroup packet parser, exposing raw hook interface indexes and monotonic observation
time with a distinct pipe header. Added `scripts/interface-hook-fixture.py` to
build the probe and exercise one client process concurrently over two veth paths,
with separate peer namespaces and exact TCP/UDP payload assertions. The fixture
uses a dedicated cgroup, opens no SQLite database, and reports adapter counters
separately from payload totals. Production event layout and recorder behavior
remain unchanged. No history reset, shared capture preference, scoped history
queries, or new UI has been implemented.

### Collector checks

Root formatting, Clippy with warnings denied, and all 18 Rust tests passed. The
probe decoder self-test passed, including rejection of cross-interface attribution;
that check alone uses synthetic records. Both diagnostic and production BPF objects
and C helpers compiled locally with warnings denied, using the installed kernel
tools' libbpf headers and `/usr/lib64/libbpf.so.1`. Python compilation and
`git diff --check` passed. Local loading still failed with EPERM outside the
filesystem sandbox.

With the user's authorization, connected to their ClearWire Codespace running
Ubuntu 24.04, installed libbpf development files, and copied only the diagnostic
sources into `/tmp/clearwire-interface-review`. Its repository checkout stayed
unchanged. Root could load BPF and create network namespaces there. The fixture
passed with one process simultaneously using `cw-a` and `cw-b`. Both ingress and
egress indexes matched their expected devices. The exact half-open UTC interval
was `[1796880054058649493, 1796880054063633349)` nanoseconds since the Unix epoch;
the corresponding monotonic interval was `[29527120954441, 29527125936604)` ns.

| Device | Transport | Sent expected / observed B | Received expected / observed B |
| --- | --- | ---: | ---: |
| cw-a | UDP | 101 / 101 | 203 / 203 |
| cw-a | TCP | 8,192 / 8,192 | 4,096 / 4,096 |
| cw-b | UDP | 307 / 307 | 409 / 409 |
| cw-b | TCP | 16,384 / 16,384 | 2,048 / 2,048 |

Netlink adapter-counter deltas were cw-a 8,781 B sent / 4,787 B received and
cw-b 17,245 B sent / 3,011 B received. These include headers and control traffic
and are deliberately not reconciled by inventing an Unattributed remainder.
Two fixture issues were corrected during live testing: inherited sysfs mounts do
not necessarily follow a new network namespace, and BPF reports initial-namespace
PIDs inside a container. Counter checks now use netlink; ownership checks verify
the captured process generation before matching the initial-namespace PID.

### Desktop checks

Desktop Rust formatting, Clippy with warnings denied, TypeScript checks, Vite
production build, and Tauri production executable build passed locally. No new
Settings or right-panel UI exists, so no feature screenshots are claimed.

### Ubuntu package checks

The local preview build script correctly refused the Fedora host. Ubuntu package
build/install checks were not run in the Codespace; only the isolated collector
probe was built and exercised there.

Next verifiable step: extend observation identity beyond raw ifindexes to handle
network namespaces and device-generation reuse, then implement capture filtering,
atomic history upgrade, and common view scope. The successful fixture proves only
these known TCP/UDP veth paths. It does not prove physical Wi-Fi, VPN paths,
failover, capture changes, service restart, durable namespace identity, or desktop
reconciliation. Implementation remains incomplete. All new changes remain
unstaged and uncommitted.

## 2026-12-10 · Interface-scoped recording, history, and desktop implementation

Continued `feat/interface-scoped-monitoring` while preserving the original index
(26 files, 1,929 insertions / 129 deletions). Implementation changes remain
unstaged and uncommitted. The user's Ubuntu 24.04.5 Codespace supplied root, BPF,
network namespaces, and libbpf development files. Its repository checkout was
left clean; source builds and disposable fixtures ran separately in
`/workspaces/clearwire-interface-review`.

Implemented a shared atomic system-main/manual interface preference, live
capture filtering with applied acknowledgements and visible failures, and
packet-time adapter identity with network namespace, device generation,
selection epoch, direction, owner/service evidence, endpoint, and observation
time. Device disconnect/reconnect and index reuse reset adapter baselines.
Sampled mode saves selected-adapter counters without assigning global TCP
application bytes to adapters. Enhanced mode supplies scoped TCP/UDP payload
observations, including explicit observed-Unattributed rows. No remainder is
inferred by subtracting payloads from adapter counters. Main history retains the
preferred-adapter role at observation time, including manual recordings.

The one-time atomic traffic-history upgrade preserves retention, preferences,
appearance, recorder enablement, unrelated tables and files. Shared scoped
queries now drive tree/grouping, calendar, Speed, App Usage, Map, Summary, and
panel. Summary ranks apps/services separately under each interface and supports
interface/application intersections. Settings preserves missing manual names and
prevents clearing the last selection. CLI `history --interface NAME --from S
--to E` supplies adapter totals and payload breakdowns over `[S, E)` UTC seconds.
README and CHANGELOG document setup, permissions, reset, coverage and semantics.

### Rust and history checks

Root `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`,
and all 21 Rust tests passed. Desktop Rust formatting and Clippy with warnings
denied passed. Migration tests include a deliberately aborted transaction,
pre-existing service columns, unrelated data and retention preservation, a
second startup retaining new data, and scoped application/interface/main-history
queries. The latest local repeat of root checks and TypeScript also passed.

### Production collector checks

The production BPF object and helper compiled with warnings denied, loaded on
Linux 6.8.0-1070-azure, and fed the normal CLI recorder. The diagnostic decoder's
cross-interface rejection self-test passed. Production results are in ignored
`target/interface-scope-reviewed/results.json`; only synthetic endpoints were
used. One process concurrently exchanged TCP and UDP on two isolated veth paths
in half-open UTC nanoseconds
`[1796901572673476067, 1796901572683187297)`:

| Adapter | Sent expected / observed B | Received expected / observed B |
| --- | ---: | ---: |
| cw-a | 8,293 / 8,293 | 4,299 / 4,299 |
| cw-b | 16,691 / 16,691 | 2,457 / 2,457 |

The fixture also passed invalid-preference fail-closed behavior, A-only/B-only
filtering before SQLite, a second process confined to B, manual reconnect,
automatic failover, no default route, deletion/recreation with the same index,
synthetic system-service cgroup evidence, ownerless observations, recorder
restart without replay, and rejection of a duplicate writer with exit 75.
Preference changes ran with the desktop closed. An incompatible helper produced
a visible failure. A single live TCP socket and a single live UDP socket moved
egress A→B while replies still arrived on A; records retained the actual path
and direction. Their exact interval was
`[1796901612782699919, 1796901612785187367)` UTC ns.

Independent Linux adapter counters reconciled exactly with committed SQLite
samples for query `[1796901615, 1796901616)` UTC seconds, with idle endpoints
aligned around the committed samples. Linux / SQLite sent and received were
cw-a 8,312 / 8,312 B and 3,540 / 3,540 B, and cw-b 4,402 / 4,402 B and
3,480 / 3,480 B. These adapter measurements include headers/control traffic and
are independent of payload counts. The measured reference interval was
`[1796901614604717952, 1796901615567895566)` UTC ns. Enhanced and ordinary
loopback fixtures passed, including IPv4 TCP/UDP, IPv6 UDP, short-lived processes,
restart retention, and ordinary-mode adapter totals without application rows.

### Installed desktop and panel checks

TypeScript, Vite production build, and Tauri production build passed. The
installed Linux application was exercised through WebKitWebDriver as UID 1000,
with disposable preferences/history. The synthetic 80 MB A / 20 MB B example
reconciled tree, adapter calendar, Speed, App Usage, Map unplotted totals,
Summary rankings, B∩application selection, all grouping modes, Settings
persistence/missing-device retention, and panel D-Bus rates, graph, and calendar.
A second fixture read the actual completed production capture, independently
computed SQL expectations, and reconciled installed CLI and desktop over
`[1796860800, 1796901618)` UTC seconds, including adapter/app intersection,
App Usage and Map.

Reviewed normal (1360×900), compact (900×650), and minimum (640×515) windows,
plus Settings. WebKitWebDriver viewport resizing did not invalidate stylesheet
media queries, so the fixture reloads at each target size before asserting
layout. Native resize transitions remain unverified in this headless harness.
Screenshots and UI reports are in ignored
`target/interface-scope-review/` and
`target/interface-scope-recorded-review/`.

### Ubuntu package checks

Built the Ubuntu 24.04 amd64 `.deb` with `scripts/build-linux-preview.sh`,
installed it with APT, verified installed package files with `dpkg -V`, and ran
the installed binaries for both UI reconciliation fixtures. The desktop and CLI
remain normal root-owned executable files without capabilities; the separately
invoked enhanced helper alone needs privileged BPF access. The review package
is in ignored `target/linux-preview/`.

Known limits: virtual fixtures prove these veth, loopback, live-route-change and
same-namespace cgroup paths. The panel D-Bus provider was verified; a live
GNOME Shell popover was not available in the Codespace. Physical Wi-Fi, a real VPN tunnel, and real systemd
login/service lifecycle remain unverified. Codespace PID 1 is docker-init;
recorder process restart and a synthetic `.service` cgroup were tested, not a
systemd manager. Foreign network namespaces, forwarded/raw traffic, unsupported
protocols and owner-resolution gaps remain outside attributed coverage; adapter
counters stay independent and available. Next verifiable step: run the documented
fixture and installed package on an Ubuntu graphical host with physical Wi-Fi,
Ethernet/VPN and a real systemd user manager, including logout/login startup.

## 2026-12-11 · Installed per-app capture control and recorder handoff

Continued on `feat/interface-scoped-monitoring`, including its uncommitted
interface-scoped dependencies. Preserved the original index (26 files, 1,929
insertions / 129 deletions); all new implementation work is unstaged and
uncommitted. No privileged components were installed and no recorder/login
preferences were changed on the daily-use Fedora machine. The Codespace's
repository checkout stayed clean; builds/tests used the separate review copy.

Settings → Network Interfaces now includes Per-app capture, live Starting /
Active / Off / Failed / Missing state, current-user coverage, applied interface
names, enabled-since time, Retry/Disable, and expandable diagnostics. Saved
preference is separate from health: Active requires a locked live recorder,
validated recorder process generation, fresh helper acknowledgements reaching
SQLite, and matching applied configuration. The helper emits acknowledgements
once a second while idle; stale/missing consumption cannot establish Active.
A root-owned consumer PID record links the packaged stream to its writer;
external collectors have their scope labelled separately.

Activation invokes only the fixed package-installed polkit entry point.
Root ownership, non-writable ancestors and regular files are required for
privileged components. The broker accepts bounded, canonical interface data
from the authenticated user's Unix socket and attaches only to that user's
cgroup subtree. No privileged executable, object, cgroup or database path comes
from the webview. The socket grant persists for that user until Disable; this
is stated before authorization. System services and other users are excluded.
The desktop and database writer remain unprivileged.

The packaged user supervisor coordinates ordinary/enhanced recording with the
existing database lock, restores adapter recording after stream failure, and
supports retry, disable and recorder restart. A desktop-owned recorder can hand
over; an independent writer is refused. The actual flock owner and managed-unit
ancestry are checked. The handoff also refuses mismatched login-session config/
history paths and explicit unit environment overrides rather than capturing
using a different preference. It never rewrites those overrides or the existing
start-at-login setting. Cancellation/denial precedes any recorder handoff.

Empty application lists now explain capture off, collector failures/missing
components, active idle capture, and older periods without app samples. Open
Settings links directly to the capture control. Adapter graphs/totals remain
available. No history reset was added by this feature. The normal installed
workflow and advanced build/setup paths are documented in README; the separate
`docs/PER_APP_CAPTURE_ACCEPTANCE.md` records the pending real authorization test.

### Rust, TypeScript and production builds

Root formatting, Clippy with warnings denied, and all 21 root tests passed.
Desktop formatting, Clippy with warnings denied, and all 12 desktop tests passed,
including rejection of mismatched capture/history environments and untrusted
privileged-component paths. TypeScript and Vite production builds passed.
The current desktop production build passed on Fedora 45, kernel
7.2.15-300.fc45.x86_64, without installing packages or altering recorder/login
configuration on that machine. The Fedora RPM build entry point correctly stopped with the missing
`libbpf-devel` prerequisite. No Fedora RPM install or Fedora BPF attachment is
claimed. Runtime users of a complete package do not need development headers.

### Ubuntu package checks

Built and installed the Ubuntu 24.04.5 amd64 package in the Codespace, kernel
6.8.0-1070-azure, libbpf 1.3.0. Helper and prebuilt BPF object compiled with
warnings denied. The package includes both Python entry points, helper/object,
user supervisor unit, system capture socket/service templates, and polkit policy
at the documented `/usr/libexec`, `/usr/lib/systemd`, and `/usr/share/polkit-1`
paths. XML/policy checks and systemd unit verification passed. Installed desktop
and BPF contents matched the package payload; `dpkg -V` was clean after all
failure fixtures restored the modified components. Desktop/CLI/helper are
normal root-owned executable files without file capabilities; only the managed
privileged broker/helper performs attachment.

The review `.deb` is in ignored `target/linux-preview/`, SHA-256
`f4190ee1bb50c6c275d8951441123a9d1d5050634e1bbfdbafc4b8371c6b4b4a`.

### Installed component and scoped UI checks

The fixture used the actual installed broker, prebuilt object, supervisor,
recorder and desktop, with disposable veth peers and a fresh user cgroup. It did
not fabricate successful status responses. Ordinary recording had real adapter
bytes and no application rows. Installed component activation then captured a
single application's concurrent TCP/UDP transfers. For the both-selected phase,
half-open UTC ns `[1796970617961175311, 1796970618435186270)`, increments were:

| Adapter | Sent expected / observed B | Received expected / observed B |
| --- | ---: | ---: |
| cw-a | 8,293 / 8,293 | 4,299 / 4,299 |
| cw-b | 16,691 / 16,691 | 2,457 / 2,457 |

Independent installed CLI queries for `[1796970617, 1796970619)` UTC seconds
confirmed these application increments. Adapter totals in that query were
cw-a 8,739 B sent / 4,745 B received and cw-b 17,203 B sent / 3,039 B received;
these independent counters include overhead and were not treated as payloads.

A-only and B-only stored no contribution on the excluded adapter. System-main
selection also followed A. A synthetic user-manager hierarchy produced
`user:1000:fixture.service`. Active survived six idle seconds. Restart retained
all rows without replay; a duplicate writer exited 75. Actual helper termination
restored continuing adapter samples, Retry reattached without replay or stale
failure diagnostics, and disable detached the owned helper. Missing helper,
missing object, invalid ELF object and real BPF EPERM (privileges dropped only
in a disposable child) produced the expected missing/failure/fallback states.

The installed webview rendered Off, Active, Failed and Missing, displayed the
known application under selected interfaces, used the real Open Settings deep
link, and explained pre-activation adapter-only history with totals intact.
Screenshots and the exact per-phase report are in ignored
`target/per-app-capture-review/`. The prior production accounting fixture also
passed again (live-socket route changes, failover/no route, reconnect/index
reuse, Unattributed, counter reconciliation and restart). The scoped installed
UI fixture passed panel D-Bus rates/graph/calendar, tree/calendar/Speed/App Usage/
Map, interface/application intersections, grouping modes and compact rendering.

### Graphical authorization and VM availability — unverified

The local read-only system libvirt inventory was empty; session/Boxes definition
locations had no suitable Ubuntu/Fedora VM, and the registered VirtualBox
machines were CentOS. No VM was started or modified. The Codespace runs
docker-init, not a graphical systemd login. Automatic approval review rejected
an attempted all-capabilities container based on the host root; that command was
not executed. The user explicitly accepted finishing safer Codespace integration
checks if no suitable VM was available.

Consequently, the screenshots demonstrate real component/runtime evidence,
not Settings-button approval of a polkit dialog. The actual graphical
Enable → authorization → Active journey, cancellation/denial, full systemd
socket activation/login lifecycle and GUI-managed service handoff remain
unverified. No compiler-free graphical installation or Fedora RPM execution is
claimed. Physical Wi-Fi/VPN and live GNOME Shell remain outside these virtual
fixtures. Native resize transitions are not covered by WebKit viewport tests.
Next verifiable step: run the installed-user acceptance guide on a disposable
Ubuntu 24.04/Fedora graphical VM, including approved/cancelled authorization,
one writer, a known download on selected/excluded interfaces, and unchanged
login enablement. Keep those results separate from the component proof above.
