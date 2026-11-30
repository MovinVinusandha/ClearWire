# Traffic Monitor

A Linux-first desktop network monitor in early development. The current executable is a Rust terminal collector. It reads Linux interface counters once per second and displays receive/send rates in KiB/s and cumulative interface usage in MiB. Each interface has its own row, including loopback.

## Run locally

On Linux with a Rust toolchain installed, run `cargo run --locked`. Press Ctrl+C to stop. Download a file and observe the receive column on the active interface.

## Product direction

1. Attribute traffic to applications and remote endpoints on Linux.
2. Store per-application and destination history locally.
3. Build a desktop window with a left application tree, central bandwidth graph and right selection summary. Keep selection and time range synchronized.
4. Share the UI and history model across platforms, with native collectors for Windows and macOS.

See [the contributor workflow](CONTRIBUTING.md), [AI project guide](AGENTS.md), and [session history](docs/SESSIONS.md).
