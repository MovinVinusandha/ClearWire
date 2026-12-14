#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
repo=$(pwd -P)
. /etc/os-release
[ "$ID" = fedora ] || { echo 'Build this RPM on Fedora.' >&2; exit 1; }
release=${1:-0.preview.2.fc$VERSION_ID}
case "$release" in ''|*[!A-Za-z0-9._]*) echo 'Invalid RPM release.' >&2; exit 1;; esac
stage="$repo/target/fedora-preview"
export CARGO_TARGET_DIR="$repo/desktop/src-tauri/target"
mkdir -p "$stage"
npm --prefix desktop ci
cargo build --release --locked --target-dir "$repo/target"
npm --prefix desktop run tauri build -- --no-bundle -- --locked
node desktop/build-gnome-panel.mjs "$stage/clearwire-panel@traffic-monitor"
sed 's|^ExecStart=.*|ExecStart=/usr/bin/traffic-monitor record|' \
    systemd/traffic-monitor.service > "$stage/traffic-monitor.service"
node - "$repo" "$stage" "$release" <<'JS'
const fs = require('node:fs');
const [repo, stage, release] = process.argv.slice(2);
const extension = 'clearwire-panel@traffic-monitor';
const files = {
  '/usr/share/licenses/traffic-monitor/LICENSE': repo + '/LICENSE',
  '/usr/bin/traffic-monitor': repo + '/target/release/traffic-monitor',
  '/usr/share/icons/hicolor/scalable/apps/traffic-monitor-desktop.svg': repo + '/docs/images/clearwire-mark.svg',
  '/usr/lib/systemd/user/traffic-monitor.service': stage + '/traffic-monitor.service',
};
for (const name of fs.readdirSync(stage + '/' + extension)) {
  files['/usr/share/gnome-shell/extensions/' + extension + '/' + name] = stage + '/' + extension + '/' + name;
}
fs.writeFileSync(stage + '/tauri-rpm.json', JSON.stringify({bundle: {
  active: true, category: 'Utility', shortDescription: 'ClearWire network usage monitor',
  linux: {rpm: {release, desktopTemplate: repo + '/desktop/src-tauri/clearwire.desktop', depends: ['gtk3', 'webkit2gtk4.1', 'sqlite-libs', 'hicolor-icon-theme',
    'gstreamer1', 'gstreamer1-plugins-base', 'systemd'], files}},
}}));
JS
npm --prefix desktop run tauri bundle -- --bundles rpm --config "$stage/tauri-rpm.json"
version=$(node -p 'require("./desktop/src-tauri/tauri.conf.json").version')
arch=$(rpm --eval '%{_arch}')
package="$stage/traffic-monitor-${version}-${release}.${arch}.rpm"
cp "$CARGO_TARGET_DIR/release/bundle/rpm/Traffic Monitor-${version}-${release}.${arch}.rpm" "$package"
stat -c '%n (%s bytes)' "$package"
sha256sum "$package"
