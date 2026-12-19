#!/bin/sh
set -eu
umask 022

cd "$(dirname "$0")/.."
repo=$(pwd -P)
. /etc/os-release
if [ "$ID:${VERSION_ID:-}" != ubuntu:24.04 ] || [ "$(dpkg --print-architecture)" != amd64 ]; then
    echo 'Build the enhanced recorder on Ubuntu 24.04 amd64.' >&2
    exit 1
fi

version=${1:-$(sed -n 's/^version = "\([^"]*\)"$/\1/p' Cargo.toml)-1}
dpkg --validate-version "$version"
case "$version" in
    *[!a-zA-Z0-9.+:~\-]*) exit 2 ;;
esac

package=traffic-monitor-enhanced
prefix=/usr/libexec/clearwire-enhanced
output="$repo/target/ubuntu-enhanced"
mkdir -p "$output"
work=$(mktemp -d "$output/build.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
root="$work/package"

cargo build --release --locked --target-dir "$repo/target"
scripts/build-linux-flow.sh "$work/flow"
install -Dm755 target/release/traffic-monitor "$root$prefix/traffic-monitor"
install -Dm755 "$work/flow/traffic-monitor-flow" "$root$prefix/traffic-monitor-flow"
install -Dm644 "$work/flow/collector.bpf.o" "$root$prefix/collector.bpf.o"
install -Dm755 scripts/record-enhanced "$root$prefix/record-enhanced"
install -Dm644 LICENSE "$root/usr/share/doc/$package/copyright"

install -d "$root/usr/lib/systemd/system" "$root/usr/lib/systemd/user"
sed "s|/usr/local/libexec/clearwire/|$prefix/|" systemd/traffic-monitor-enhanced@.service \
    > "$root/usr/lib/systemd/system/traffic-monitor-enhanced@.service"
sed "s|^ExecStart=.*|ExecStart=$prefix/traffic-monitor record|" systemd/traffic-monitor.service \
    > "$root/usr/lib/systemd/user/traffic-monitor-polling.service"

mkdir -p "$work/debian" "$root/DEBIAN"
printf 'Source: %s\n\nPackage: %s\nArchitecture: any\n' "$package" "$package" > "$work/debian/control"
dependencies=$(
    cd "$work"
    dpkg-shlibdeps -O -e "$root$prefix/traffic-monitor" -e "$root$prefix/traffic-monitor-flow"
)
cat > "$root/DEBIAN/control" <<CONTROL
Package: $package
Version: $version
Architecture: amd64
Maintainer: ClearWire contributors <MovinVinusandha@users.noreply.github.com>
Section: net
Priority: optional
Depends: ${dependencies#shlibs:Depends=}, systemd, util-linux
Description: ClearWire opt-in enhanced network recorder
 Provides an opt-in TCP and UDP recorder using eBPF and a TCP polling
 fallback service. Both recorders use the same per-user history database.
CONTROL

cat > "$root/DEBIAN/prerm" <<'PRERM'
#!/bin/sh
set -eu
if [ "$1" = remove ] && [ -d /run/systemd/system ]; then
    systemctl stop 'traffic-monitor-enhanced@*.service'
fi
PRERM
chmod 0755 "$root/DEBIAN/prerm"

artifact="$output/${package}_${version}_amd64.deb"
dpkg-deb --root-owner-group --build "$root" "$work/$package.deb"
mv "$work/$package.deb" "$artifact"
sha256sum "$artifact"
