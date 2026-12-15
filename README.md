<p align="center"><img src="docs/images/clearwire-mark.svg" width="96" alt=""></p>
<h1 align="center">ClearWire</h1>
<p align="center">
  <img src="https://img.shields.io/badge/Linux-Fedora%2045-294172?style=flat&amp;logo=fedora&amp;logoColor=white" alt="Linux: Fedora 45" />
  <img src="https://img.shields.io/badge/Rust-2021-b7410e?style=flat&amp;logo=rust" alt="Rust, 2021 edition" />
  <img src="https://img.shields.io/badge/UI-Tauri-8b7cff?style=flat" alt="Tauri UI" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3da639?style=flat" alt="MIT license" /></a>
</p>
<p align="center">A Linux network monitor for seeing which apps are online, where they connect, and how much data they send and receive.</p>
<p align="center"><strong><a href="https://github.com/MovinVinusandha/ClearWire/releases/tag/v0.1.0-alpha">Download the Fedora alpha</a></strong> · <a href="#features">Features</a> · <a href="#install">Install</a> · <a href="#see-your-first-recording">First recording</a> · <a href="docs/GUIDE.md">Guide</a> · <a href="CONTRIBUTING.md">Contributing</a></p>

![ClearWire live upload and download speeds, app list, and traffic summary](docs/images/live-speed.png)

| Application traffic | Destination map |
| :---: | :---: |
| [![App Usage chart showing data transferred by each application in 30-second intervals](docs/images/app-usage.png)](docs/images/app-usage.png) | [![Explore connections on the ClearWire map](docs/images/live-map.png)](docs/images/live-map.png) |

## Features

- **Find the app behind a transfer.** Group connections by application, domain, server IP, or country. Select a row to inspect its traffic.
- **Explore a time range.** Follow upload and download speeds as they change, or look back at how many bytes each app used during a busy hour.
- **Map destinations.** Explore remote endpoints on an offline basemap using optional local geolocation data.
- **Check the GNOME top bar.** See current transfer rates at a glance and open the panel for a five-minute graph.
- **Keep a local history.** A background recorder writes usage to SQLite. Browse it in the desktop app or query it from the command line.

## Install

ClearWire’s first **alpha** targets **Fedora 45 on x86_64**. See [GitHub Releases](https://github.com/MovinVinusandha/ClearWire/releases) for published downloads. Preview builds are also available as ZIP artifacts from successful [Fedora Preview RPM runs on main](https://github.com/MovinVinusandha/ClearWire/actions/workflows/fedora-preview.yml). GitHub requires sign-in for workflow artifacts.

Put the RPM and its matching `.sha256` file in an empty directory. Extract the ZIP first if you downloaded a workflow artifact. To verify the download and install the RPM, run:

```sh
sha256sum --check ./*.rpm.sha256 && sudo dnf install ./*.rpm
```

The preview RPM is unsigned. See the [Fedora installation guide](docs/GUIDE.md#fedora-rpm-preview) for signature-policy troubleshooting, upgrades, and removal. Ubuntu 24.04 amd64 users can [build a local Debian package](docs/GUIDE.md#install-the-ubuntu-preview).

## See your first recording

1. Open **ClearWire** from the applications menu and go to **Settings → Recording**. Select **Record now** to start the background recorder, or enable **Start automatically at login** to start it now and at future logins. Both controls work directly in the app. Turning off login startup leaves the current recording running. Use **Stop recording** to end it.
2. Start a download that lasts several seconds. Expand **All connections** and select an app. **Speed** shows transfer rates, **App Usage** shows data volume, and **Summary** separates sent and received bytes for the selection.
3. To see traffic in the GNOME top bar, enable **ClearWire Panel** in GNOME Extensions. The indicator follows **Start automatically at login** at sign-in. Use **Settings → Panel indicator → Show panel indicator** to change it for your current session. Click the rates in the top bar to open its traffic graph.

For optional terminal setup, run these commands as your desktop user:

```sh
systemctl --user daemon-reload
systemctl --user enable --now traffic-monitor.service
systemctl --user is-active traffic-monitor.service
```

The last command prints `active` when the recorder is running.

**Coverage.** The packaged recorder samples TCP connections. Short connections can fall between samples, and traffic whose owner cannot be identified appears under **Unattributed**. Interface totals include additional traffic and packet overhead. The [optional Linux collector](docs/GUIDE.md#enable-enhanced-tcp-and-udp-recording) adds TCP and UDP flow recording.

## Documentation

- [History storage and retention](docs/GUIDE.md#history-storage-and-retention)
- [Destination map and optional geolocation data](docs/GUIDE.md#explore-destinations-on-the-offline-map)
- [Run from source](docs/GUIDE.md#run-locally) and [query history with the CLI](docs/GUIDE.md#record-and-query-local-usage)
- [Contributing](CONTRIBUTING.md) and [changelog](CHANGELOG.md)

## License

ClearWire’s project code is available under the [MIT License](LICENSE). The optional eBPF program carries its own GPL declaration. Third-party dependencies and map data retain their respective licenses. See the [map credits](docs/GUIDE.md#explore-destinations-on-the-offline-map).
