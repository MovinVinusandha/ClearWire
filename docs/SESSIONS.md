# Development sessions

## 2026-11-30 · First Linux collector

Built the Rust terminal monitor using Linux interface byte counters. The parser test passed and the monitor ran on loopback. Physical-interface behavior still needs a host check.

## 2026-11-30 · Project workflow

Established a main-branch workflow with focused commits, release notes, flag conventions and repository-local agent guidance. The first milestone remains application and destination attribution. Next, verify a controlled download appears under its owning app and compare the direction and byte delta against the selected interface. Record any unattributed traffic separately.

Verification passed with cargo fmt, Clippy across all targets with warnings denied, the locked offline test suite (one test), and the skill frontmatter validator.

## 2026-11-30 · Linux TCP application view

Added the opt-in `cargo run --locked -- --apps` mode. It samples Linux IPv4 and IPv6 socket diagnostics about once per second, reads the kernel's socket-lifetime `TCP_INFO` byte counters, and matches socket inodes to visible procfs descriptors. Direct diagnostics preserve the distinction between measured zero and a field the kernel omitted. One row per socket cookie avoids repeating bytes for shared descriptors. Inaccessible or departed owners can leave measured rows labeled `Unattributed`.

`cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked` passed. The tests covered interface parsing, missing and zero-valued TCP counters, scoped IPv6 endpoint formatting, shared ownership and disappearing descriptors. The sandbox rejected `NETLINK_SOCK_DIAG` with `Operation not permitted`. The loopback acceptance check ran on the Linux host as the ordinary user.

Two rate-limited curl processes received 1,048,576-byte files concurrently from a temporary loopback HTTP server on IPv4 and IPv6. There were nine samples with both client rows. Each rose from 164,016 received bytes at 1.0 seconds to 1,048,752 at 7.0 seconds, exactly the file plus 176 response-header bytes before FIN. The server rows reported matching sent bytes. The IPv4 client sent 90 request bytes and the IPv6 client sent 86. An idle socket showed zero bytes in both directions, and both curl rows disappeared after their processes exited. The README command separately delivered 8,388,608 body bytes and displayed 16 curl samples with the receive counter rising from 983,135 to 8,388,810 bytes.

The default `cargo run --locked` mode continued to show the loopback interface, including a sample at 333.1 KiB/s in both directions. Over the interval ending at the 7.0-second TCP sample, the raw loopback interface counters increased by 2,180,934 bytes in each direction. The two clients together counted 2,097,504 received bytes and 176 sent bytes over their socket lifetimes. Loopback counts the same packet on interface transmit and receive, and the interface delta includes TCP/IP headers, ACKs and any other loopback traffic. The two measurement windows are only approximately aligned.

Polling can miss short-lived sockets and the end of a transfer. Live coverage was verified on loopback only. Physical interfaces, VPNs and cross-user ownership restrictions still need host checks. Next, persist sampled socket deltas by application and destination, and verify that a reconnect starts a new series while unresolved-owner bytes remain visible.
