---
name: verify-traffic-accounting
description: Verify Linux collector changes that affect interface rates, application attribution, or destination accounting in Traffic Monitor.
---

Start with the unit and lint checks in CONTRIBUTING.md. Exercise the collector through its normal entry point. For a rate change, compare successive byte-counter samples over measured elapsed time. Check what happens on counter reset and when an interface first appears.

For attribution changes, use a transfer with a known process, destination, direction and approximate size. Exercise a short-lived process if the change relies on PID lookup. Compare app and interface deltas on the same interval and account for protocol overhead or concurrent traffic. Avoid summing tunnel and physical interface counters for a single transfer.

Record what the environment actually exposed. A loopback-only run verifies local sampling. Leave physical-interface, VPN or privileged-hook checks explicitly pending if those paths could not run.
