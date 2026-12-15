<p align="center"><img src="docs/images/clearwire-mark.svg" width="96" alt=""></p>
<h1 align="center">ClearWire</h1>
<p align="center">
  <a href="#install"><img alt="Fedora 45" src="https://img.shields.io/badge/Fedora-45-294172?logo=fedora&amp;logoColor=white"></a>
  <a href="docs/GUIDE.md#install-the-ubuntu-preview"><img alt="Ubuntu 24.04" src="https://img.shields.io/badge/Ubuntu-24.04-E95420?logo=ubuntu&amp;logoColor=white"></a>
  <a href="docs/GUIDE.md#run-locally"><img alt="Rust CLI" src="https://img.shields.io/badge/Rust-CLI-805339?logo=rust&amp;logoColor=white"></a>
  <a href="docs/GUIDE.md"><img alt="UI Tauri" src="https://img.shields.io/badge/UI-Tauri-087c88?logo=tauri&amp;logoColor=white"></a>
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/License-MIT-308043?logo=opensourceinitiative&amp;logoColor=white"></a>
</p>
<p align="center">See which apps use your network, where they connect, and how much data they transfer.</p>
<p align="center"><a href="#features">Features</a> · <a href="#install">Install</a> · <a href="#see-your-first-recording">First recording</a> · <a href="docs/GUIDE.md">Guide</a> · <a href="CONTRIBUTING.md">Contributing</a></p>

![ClearWire Speed view with application usage on the left, upload and download rates in the center, and traffic totals on the right](docs/images/speed.png)

<details>
<summary>View the destination map</summary>

![ClearWire showing the atlas-demo application, its selected destination near Dublin, and the bytes sent and received](docs/images/destination-map.png)

*Destination map from an earlier Linux preview, using synthetic traffic.*

</details>

## Features

- **Find the app behind a transfer.** Group connections by application, domain, server IP, or country. Select a row to inspect its traffic.
- **Explore a time range.** Follow upload and download speeds as they change, or look back at how many bytes each app used during a busy hour.
- **Map destinations.** Explore remote endpoints on an offline basemap using optional local geolocation data.
- **Check the GNOME top bar.** See current transfer rates at a glance and open the panel for a five-minute graph.
- **Keep a local history.** A background recorder writes usage to SQLite. Browse it in the desktop app or query it from the command line.

## Install

The RPM targets **Fedora 45 on x86_64**. Download the RPM and its matching checksum together as a ZIP artifact from successful [Fedora Preview RPM runs on main](https://github.com/MovinVinusandha/ClearWire/actions/workflows/fedora-preview.yml). GitHub requires sign-in for workflow artifacts.

Put the two files in an empty directory, extracting the ZIP first if needed. From that directory run:

```sh
sha256sum --check traffic-monitor-*.rpm.sha256 && sudo dnf install ./traffic-monitor-*.rpm
```

The preview RPM is unsigned. See the [Fedora installation guide](docs/GUIDE.md#fedora-rpm-preview) for signature-policy troubleshooting, upgrades, and removal. An [Ubuntu 24.04 amd64 preview](docs/GUIDE.md#install-the-ubuntu-preview) is also available to build locally.

## See your first recording

1. Open **ClearWire** from the applications menu. Under **Settings → Recording**, enable **Start automatically at login**. This starts the recorder immediately and at future logins. Turning it off later leaves the current recording running.
2. Start a download that lasts several seconds. Expand **All connections** and select an app. **Speed** shows transfer rates, **App Usage** shows data volume, and **Summary** separates sent and received bytes for the selection.
3. To see traffic in the GNOME top bar, enable **ClearWire Panel** in GNOME Extensions. The indicator follows **Start automatically at login** at sign-in. Use **Settings → Panel indicator → Show panel indicator** to change it for your current session. Click the rates in the top bar to open its traffic graph.

**Coverage.** The packaged recorder samples TCP connections. Short connections can fall between samples, and traffic whose owner cannot be identified appears under **Unattributed**. Interface totals include additional traffic and packet overhead. The [optional Linux collector](docs/GUIDE.md#enable-enhanced-tcp-and-udp-recording) adds TCP and UDP flow recording.

## Documentation

- [History storage and retention](docs/GUIDE.md#history-storage-and-retention)
- [Destination map and optional geolocation data](docs/GUIDE.md#explore-destinations-on-the-offline-map)
- [Run from source](docs/GUIDE.md#run-locally) and [query history with the CLI](docs/GUIDE.md#record-and-query-local-usage)
- [Contributing](CONTRIBUTING.md) and [changelog](CHANGELOG.md)

## License

ClearWire’s project code is available under the [MIT License](LICENSE). The optional eBPF program carries its own GPL declaration. Third-party dependencies and map data retain their respective licenses. See the [map credits](docs/GUIDE.md#explore-destinations-on-the-offline-map).
