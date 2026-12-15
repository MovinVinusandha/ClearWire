#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
repo=$(pwd -P)
. /etc/os-release
if [ "$ID:$VERSION_ID" != ubuntu:24.04 ] || [ "$(dpkg --print-architecture)" != amd64 ]; then
    printf '%s\n' 'Build the preview on Ubuntu 24.04 amd64.' >&2
    exit 1
fi

version=${1:-$(node -p 'require("./desktop/src-tauri/tauri.conf.json").version + "-preview.1"')}
# The version is also used in the artifact filename.
dpkg --validate-version "$version"

stage="$repo/target/linux-preview"
export CARGO_TARGET_DIR="$repo/desktop/src-tauri/target"
desktop_release="$CARGO_TARGET_DIR/release"
mkdir -p "$stage/debian"

npm --prefix desktop ci
cargo build --release --locked --target-dir "$repo/target"
npm --prefix desktop run tauri build -- --no-bundle -- --locked
node desktop/build-gnome-panel.mjs "$stage/clearwire-panel@traffic-monitor"

sed 's|^ExecStart=.*|ExecStart=/usr/bin/traffic-monitor record|' \
    systemd/traffic-monitor.service > "$stage/traffic-monitor.service"
printf 'Source: traffic-monitor\n\nPackage: traffic-monitor\nArchitecture: any\n' > "$stage/debian/control"
shlib_deps=$(
    cd "$stage"
    dpkg-shlibdeps -O -e "$repo/target/release/traffic-monitor" \
        -e "$desktop_release/traffic-monitor-desktop"
)

node - "$stage" "$repo" "$version" "${shlib_deps#shlibs:Depends=}" <<'JS'
const fs = require("node:fs");
const [stage, repo, version, dependencies] = process.argv.slice(2);
const extension = "clearwire-panel@traffic-monitor";
const extensionFiles = Object.fromEntries(fs.readdirSync(stage + "/" + extension).map((file) => [
  "/usr/share/gnome-shell/extensions/" + extension + "/" + file,
  stage + "/" + extension + "/" + file,
]));
const config = {
  version,
  bundle: {
    active: true,
    category: "Utility",
    shortDescription: "ClearWire network usage monitor",
    linux: {
      deb: {
        desktopTemplate: repo + "/desktop/src-tauri/clearwire.desktop",
        section: "net",
        depends: [
          ...dependencies.split(", "),
          "hicolor-icon-theme",
          // The Debian bundler supplies a GStreamer plugin alongside the executables.
          "libgstreamer1.0-0",
          "libgstreamer-plugins-base1.0-0",
        ],
        recommends: ["dbus-user-session"],
        files: {
          ...extensionFiles,
          "/usr/share/doc/traffic-monitor/copyright": repo + "/LICENSE",
          "/usr/bin/traffic-monitor": repo + "/target/release/traffic-monitor",
          "/usr/share/icons/hicolor/scalable/apps/traffic-monitor-desktop.svg": repo + "/docs/images/clearwire-mark.svg",
          "/usr/lib/systemd/user/traffic-monitor.service": stage + "/traffic-monitor.service",
        },
      },
    },
  },
};
fs.writeFileSync(stage + "/tauri-deb.json", JSON.stringify(config));
JS

npm --prefix desktop run tauri bundle -- --bundles deb --config "$stage/tauri-deb.json"
package="$stage/traffic-monitor_${version}_amd64.deb"
cp "$desktop_release/bundle/deb/Traffic Monitor_${version}_amd64.deb" "$package"
stat -c '%n (%s bytes)' "$package"
sha256sum "$package"
