#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
output=${1:-target/linux-flow}
mkdir -p "$output"
clang -O2 -g -Wall -Wextra -Werror -target bpf \
    -I"/usr/include/$(cc -dumpmachine)" \
    $(pkg-config --cflags libbpf) \
    -c linux/flow/collector.bpf.c -o "$output/collector.bpf.o"
cc -O2 -Wall -Wextra -Werror linux/flow/collector.c \
    $(pkg-config --cflags --libs libbpf) -o "$output/traffic-monitor-flow"
