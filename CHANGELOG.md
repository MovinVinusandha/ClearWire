# Changelog

## Unreleased

- Added a full-pane offline destination map with shaded relief, waterways, and city labels. Switch between Graph and Map from the top center for the same selection and interval. Both views show Total Bandwidth, Active Period, and Top Applications in Summary. Map opens offline and fits available destinations when there is no saved device location. The Device Location menu offers an explicit Detect my location action that contacts ipify, plus local IP and coordinate entry to draw geographic links. Detection retries over IPv4 when the first lookup fails and can load a newly installed database. Local DB-IP data supplies country or city estimates, and refresh preserves manual pan and zoom. Use the on-map zoom buttons, two-finger scrolling, or touchpad pinch to change the map scale. Interface history stays in Graph.

- Group Linux traffic by verified executable path when available. The timeline shows installed application names and icons for reliable matches and preserves older process-name-only history. Paths distinguish programs that share a name, and CLI history includes them.
- Show local hosts-file labels in the Traffic tree and rankings alongside raw endpoints and protocols. The tree preserves the raw endpoint and transport protocol.

- Added opt-in Linux eBPF recording for IPv4 and IPv6 UDP and short-lived TCP by application and remote endpoint. The CLI and desktop distinguish TCP and UDP on the same port, and recorder status shows the active application coverage. The packaged user service continues to use unprivileged TCP polling.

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
- Added recorder status to the desktop timeline. It follows recorder ownership and stays accurate while the network is idle.
- Added a Linux user service for background recording with separate start, stop, and login startup controls. The desktop shows the service's recording status and can browse its committed traffic after reopening.
- Added per-interface recorded usage to the desktop Traffic timeline, including historical interface names and time ranges that contain only interface data.
- Improved All History loading and app selection by streaming application totals and chart buckets in one pass and seeking interface bounds through the existing SQLite index.
- Added History Storage with database and SQLite sidecar sizes, a keep-all default, and optional per-database retention. Shorter policies show an expiry preview and require confirmation. The recorder expires history in batches during foreground or background recording.
