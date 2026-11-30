# Development sessions

## 2026-11-30 · First Linux collector

Built the Rust terminal monitor using Linux interface byte counters. The parser test passed and the monitor ran on loopback. Physical-interface behavior still needs a host check.

## 2026-11-30 · Project workflow

Established a main-branch workflow with focused commits, release notes, flag conventions and repository-local agent guidance. The first milestone remains application and destination attribution. Next, verify a controlled download appears under its owning app and compare the direction and byte delta against the selected interface. Record any unattributed traffic separately.

Verification passed with cargo fmt, Clippy across all targets with warnings denied, the locked offline test suite (one test), and the skill frontmatter validator.
