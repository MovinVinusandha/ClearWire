# Changelog

## Unreleased

## 0.1.1-alpha.1 · 2026-12-19

- Attach Fedora 45 x86_64 and Ubuntu 24.04 amd64 desktop installers automatically when publishing a GitHub release.

- Build a Fedora companion RPM for the opt-in eBPF recorder. It uses the same per-user history as the default ClearWire recorder.

- Build a standalone Ubuntu 24.04 amd64 package for the opt-in eBPF recorder and its polling fallback. Both use the same per-user history.

- Add an opt-in systemd service for enhanced TCP and UDP recording on the supported Ubuntu baseline. The eBPF helper can capture TCP transfers that complete between polls.

- On GNOME, Start automatically at login now sets both recorder and panel startup. Show panel indicator applies to the current session.

- Settings can start and stop the packaged recorder independently of its login startup preference.
- GNOME shows an enabled ClearWire panel indicator at login, with the main window closed.
- GNOME keeps the panel indicator hidden when Show panel indicator is off, including when the desktop connects after login.
- Panel visibility and rate display are saved independently so changing the display cannot overwrite the saved visibility.
- Linux launchers, window titles, and package descriptions identify the app as ClearWire. The packages include the approved scalable icon.

- Use the approved ClearWire mark for Linux launchers, desktop windows, and the webview favicon.

- Add the MIT license to the project and preview packaging, and a Fedora quick start to the README.

- Build the Fedora 45 x86_64 preview RPM in GitHub Actions and publish the downloadable package with its SHA-256 checksum.

- Add Settings → Recording → Start automatically at login for the packaged user service. Enabling starts recording immediately; disabling leaves current recording running and disables future login startup.

- Add a local Fedora RPM preview build with the desktop, recorder, opt-in user service and GNOME panel extension.

- Remove the Traffic source option. The desktop calendar and panel always use All connections, ignoring previously saved adapter choices.

- Keep all recorded apps visible alongside the selected adapter and label the separate app view All adapters.

- Show the current network in the sidebar and panel menu, and show individual adapter rows only for the Custom selection.

- Add a saved Main interface mode that follows the preferred Wi-Fi or Ethernet default route in the desktop and panel.

- Show Wi-Fi and Ethernet adapters in the desktop sidebar and Custom adapters settings.

- Default the desktop and panel to combined Wi-Fi and Ethernet traffic. Share a custom selection of adapter groups and individual links across both views, including recorded history.

- Record interface counters about once a second, including idle samples. Choose an interface in the panel to see its measured speed and combined usage for the selected calendar period.

- Simplify the GNOME panel label, add a combined upload and download rate, and make the menu totals read-only.

- Add an opt-in GNOME panel indicator with upload and download rates and an anchored five-minute traffic menu. The menu shows the main calendar’s exact global Sent and Received totals, and the chosen calendar period persists across launches. Closing the main window leaves the registered indicator available.

- Remove the divider below sidebar Search and suppress the browser context menu in desktop windows.

- Move grouping beside Settings and open its menu below the icon. Soften the range navigator outline and use the system time zone in desktop displays. Summary uses decimal byte units, roomier totals, and aligned executable paths.

- Navigate a detail interval with two handles, a draggable band, plot brushing, or calendar columns. The sidebar keeps parent-period totals, Summary follows the selected traffic in the detail interval, and Top Applications ranks global detail traffic.

- Show country flags in the Country tree and Summary.

- Show live owner candidates automatically for selected Unattributed endpoints.

- Inspect and copy the recorded executable path from Summary. View recorded systemd evidence, local launcher identity, and connection details for the selected application or endpoint.

- Start with Interfaces collapsed, match the sidebar hover shape to the selection, and show a callout above the inspected calendar column.
- Simplify the time-range picker to calendar scales, use icons for Speed chart styles, and reduce Summary ranking icons and dividers.
- Give the main and Settings windows the same soft GTK shadow and a visible edge in both themes, and remove the empty titlebar strip.

- Simplified chart footers, constrained vertical map zoom and refreshed selection and Summary styling.

- Show the map, destination markers and loaded traffic details together when opening Map. The high-resolution atlas loads in the background.

- Inspect live socket and process candidates for an Unattributed endpoint from Summary. The result distinguishes separate connections, shared sockets, and unavailable owners, and includes a systemd service when local evidence identifies one. Recorded attribution and totals stay intact.

- Browse **All connections** by Application, Domain, Server IP, or Country from the sidebar. Each branch filters the timeline views and Summary to the same recorded traffic. The sidebar remembers the grouping, shows exact directions on inspection, and keeps Interfaces in a separate section. Map also shows unplotted totals for the selected scope.

- Improve Linux application icons for launchers with arguments, launchers that agree on a shared icon, and verified Flatpak and Snap deployments. Refresh cached icons and misses as installation metadata changes. Recognize supported browser launchers that hand off to a separate traffic-owning executable.

- Keep the App Usage grid, bars, and time axis aligned as the center pane resizes. The plot stays in place while inspecting different buckets, and its vertical scale follows the tallest visible bar.

- Speed and App Usage keep following live traffic after a drag zoom. A hover-revealed pause and play control freezes or resumes the graph while recording continues.

- Added App Usage to the center timeline. Compare recorded bytes by application in aligned stacked bands, inspect bucket and app usage in popups anchored to the bars, and zoom a live window while it continues to follow the clock. The existing bandwidth-rate view is now named Speed.

- Replaced the sidebar peak-rate overview with a local calendar usage chart. Sent and received totals cover the displayed Hour, Day, Week, Month, or Year. Inspect exact bytes by pointer or keyboard, and select a column to open that interval in Graph or Map and Summary. The existing bottom row now navigates calendar periods and changes scale, and its middle button offers calendar, rolling, and custom ranges.

- Added collapsible Active Period and Top Applications sections in Summary and made empty overview columns visible without hovering.

- Added a separate Settings window for Appearance, Device Location, and History Storage. System appearance is the default. Light and Dark choices apply to both windows immediately and persist across restarts.
- Traffic and Settings use rounded, frameless windows with circular Close buttons and draggable toolbar space. Map destinations sit beside Settings, tree dividers are inset, and Search shows its focus outline for keyboard navigation. The timeline refreshes automatically and omits the manual refresh and latest-recorded timestamp.
- Prefer installed icons and unambiguous local hostname labels in the traffic views. Executable paths stay out of the desktop, and endpoint details retain the address, port, protocol, and scope. Pointer clicks leave controls without an outline, while keyboard focus stays visible.

- Added a full-pane offline destination map with shaded relief, waterways, and city labels. Switch between Graph and Map from the top center for the same selection and interval. Both views show Total Bandwidth, Active Period, and Top Applications in Summary. Map opens offline and fits available destinations when there is no saved device location. Settings → Device Location offers an explicit Detect my location action that contacts ipify, plus local IP and coordinate entry to draw geographic links. Detection retries over IPv4 when the first lookup fails and can load a newly installed database. Local DB-IP data supplies country or city estimates, and refresh preserves manual pan and zoom. Use the on-map zoom buttons, two-finger scrolling, or touchpad pinch to change the map scale. Interface history stays in Graph.

- Group Linux traffic by verified executable path when available. The timeline shows installed application names and icons for reliable matches and preserves older process-name-only history. Programs that share a display name retain separate traffic totals. CLI history includes executable paths.
- Show local hosts-file labels in the Traffic tree and rankings alongside raw endpoints and protocols. The tree preserves the raw endpoint and transport protocol.

- Added opt-in Linux eBPF recording for IPv4 and IPv6 UDP and short-lived TCP by application and remote endpoint. The CLI and desktop distinguish TCP and UDP on the same port. The packaged user service continues to use unprivileged TCP polling.

- Added a local Debian preview package for Ubuntu 24.04 amd64 with the desktop launcher, recorder CLI, and opt-in systemd user service. Package upgrades preserve user history, retention, and recorder login settings.
- Added a Linux terminal monitor showing incoming and outgoing rates and cumulative usage per interface.
- Added an opt-in `--apps` view showing Linux TCP connections, their owning applications and remote endpoints, and bytes received and sent over each socket's lifetime.
- Added opt-in SQLite recording with time-range queries for received and sent bytes by application and remote destination, plus separate totals for a selected interface.
- Added a Linux desktop history browser with a searchable application and endpoint tree, an interactive TCP bandwidth graph, and exact received and sent totals for the selected UTC interval.
- Redesigned the desktop history browser with continuous light panes, clearer sent and received totals, and a compact time-range control and peak-zoom overview.
- Added time-window navigation and a time-zoom slider, and improved chart readability across large bandwidth differences.
- Added solid area and stacked bar chart styles with hover details, kept Top Applications selectable across filters, and simplified the history toolbar and selected-period totals.
- Unified live updates and historical browsing in one desktop timeline. Every time range refreshes automatically, and the timeline opens on the past five minutes.
- Made the bucket readout keyboard-focusable and kept chart focus and selection announcements independent of background refreshes.
- Preserve recorder failures and desktop-owned recorder controls in Traffic. Routine recorder and coverage labels are hidden.
- Added a Linux user service for background recording with separate start, stop, and login startup controls. The desktop shows the service's recording status and can browse its committed traffic after reopening.
- Added per-interface recorded usage to the desktop Traffic timeline, including historical interface names and time ranges that contain only interface data.
- Improved All History loading and app selection by streaming application totals and chart buckets in one pass and seeking interface bounds through the existing SQLite index.
- Added History Storage with database and SQLite sidecar sizes, a keep-all default, and optional per-database retention. Shorter policies show an expiry preview and require confirmation. The recorder expires history in batches during foreground or background recording.
