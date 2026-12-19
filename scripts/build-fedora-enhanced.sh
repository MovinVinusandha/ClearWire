#!/bin/sh
set -eu
umask 022
cd "$(dirname "$0")/.."

. /etc/os-release
if [ "$ID:${VERSION_ID:-}" != fedora:45 ] || [ "$(rpm --eval '%{_arch}')" != x86_64 ]; then
    echo 'Build the enhanced RPM on Fedora 45 x86_64.' >&2
    exit 1
fi

package=traffic-monitor-enhanced
version=$(sed -n 's/^version = "\([^"]*\)"$/\1/p' Cargo.toml)
release=${1:-0.preview.1}
case "$version" in ''|*[!0-9.]*) echo 'Invalid package version.' >&2; exit 2 ;; esac
case "$release" in ''|*[!A-Za-z0-9._]*) echo 'Invalid RPM release.' >&2; exit 2 ;; esac

output="$(pwd -P)/target/fedora-enhanced"
mkdir -p "$output"
work=$(mktemp -d "$output/build.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
source="$package-$version"
mkdir -p "$work/SOURCES" "$work/$source/scripts" "$work/$source/systemd"
cp Cargo.toml Cargo.lock LICENSE "$work/$source/"
cp -R src linux "$work/$source/"
cp scripts/build-linux-flow.sh scripts/record-enhanced "$work/$source/scripts/"
cp systemd/traffic-monitor-enhanced@.service "$work/$source/systemd/"
tar -C "$work" -czf "$work/SOURCES/$source.tar.gz" "$source"

cargo fetch --locked --target x86_64-unknown-linux-gnu
rpmbuild -bb \
    --define "_topdir $work" \
    --define "clearwire_version $version" \
    --define "clearwire_release $release" \
    packaging/fedora/traffic-monitor-enhanced.spec

arch=x86_64
dist=$(rpm --eval '%{?dist}')
artifact="$package-$version-$release$dist.$arch.rpm"
mv "$work/RPMS/$arch/$artifact" "$output/$artifact"
(cd "$output" && sha256sum "$artifact" > "$artifact.sha256" && cat "$artifact.sha256")
