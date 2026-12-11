#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
. /etc/os-release
[ "$ID" = fedora ] || { echo 'Build this RPM on Fedora.' >&2; exit 1; }
repo=$(pwd -P)
stage="$repo/target/fedora-preview"
mkdir -p "$stage"
sh scripts/build-flow-components.sh "$stage/capture"
cargo build --release --locked
npm --prefix desktop ci
npm --prefix desktop run tauri build -- --no-bundle -- --locked
node desktop/build-gnome-panel.mjs "$stage/clearwire-panel@traffic-monitor"
sed 's|^ExecStart=.*|ExecStart=/usr/libexec/traffic-monitor/traffic-monitor-session|' systemd/traffic-monitor.service > "$stage/traffic-monitor.service"
node - "$repo" "$stage" <<'JS'
const fs = require('node:fs');
const [repo, stage] = process.argv.slice(2);
const files = {
  '/usr/bin/traffic-monitor': repo + '/target/release/traffic-monitor',
  '/usr/lib/systemd/user/traffic-monitor.service': stage + '/traffic-monitor.service',
};
for (const name of ['traffic-monitor-capture-control','traffic-monitor-session']) files['/usr/libexec/traffic-monitor/'+name]=repo+'/packaging/capture/'+name;
for (const name of ['traffic-monitor-flow','collector.bpf.o']) files['/usr/libexec/traffic-monitor/'+name]=stage+'/capture/'+name;
for (const kind of ['service','socket']) files['/usr/lib/systemd/system/traffic-monitor-capture@.'+kind]=repo+'/packaging/capture/traffic-monitor-capture@.'+kind;
files['/usr/share/polkit-1/actions/io.traffic_monitor.capture.policy']=repo+'/packaging/capture/io.traffic_monitor.capture.policy';
for (const name of fs.readdirSync(stage+'/clearwire-panel@traffic-monitor')) files['/usr/share/gnome-shell/extensions/clearwire-panel@traffic-monitor/'+name]=stage+'/clearwire-panel@traffic-monitor/'+name;
fs.writeFileSync(stage+'/tauri-rpm.json',JSON.stringify({bundle:{active:true,linux:{rpm:{depends:['gtk3','webkit2gtk4.1','libbpf','python3','polkit','systemd','sqlite-libs','gstreamer1','gstreamer1-plugins-base'],files}}}}));
JS
npm --prefix desktop run tauri bundle -- --bundles rpm --config "$stage/tauri-rpm.json"
