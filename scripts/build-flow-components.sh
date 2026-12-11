#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
out=${1:-target/flow-components}
mkdir -p "$out"
# Build-time dependencies only; installed users need the libbpf runtime, not headers.
pkg-config --exists libbpf || { echo "Install libbpf development headers (Ubuntu: libbpf-dev; Fedora: libbpf-devel)." >&2; exit 1; }
arch=$(cc -dumpmachine)
clang -O2 -g -Wall -Wextra -Werror -target bpf -I"/usr/include/$arch" $(pkg-config --cflags libbpf) -c linux/flow/collector.bpf.c -o "$out/collector.bpf.o"
cc -O2 -g -Wall -Wextra -Werror $(pkg-config --cflags libbpf) linux/flow/collector.c $(pkg-config --libs libbpf) -o "$out/traffic-monitor-flow"
