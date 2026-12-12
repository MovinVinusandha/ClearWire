# Fedora preview 2 · Recording at login

Adds **Settings → Recording → Start automatically at login** to the Fedora preview built from main `4077558076d86016e4261cf9cd6a9b6ae6599cbe` plus the packaging/startup commits on `build/fedora-rpm-preview`.

Turning the checkbox on reloads the systemd user manager, enables `traffic-monitor.service`, and starts it immediately. Recording continues independently of the desktop. Turning it off disables future login startup and leaves the current recording running. No root privileges are needed for this setting. Installation itself still does not start or enable recording.

The checkbox reads the real service state rather than storing a separate preference. Settings refreshes it every two seconds, shows failed-service and operation errors, and reports partial success if login startup is enabled but recording cannot start. Missing packaged units and custom user-unit overrides leave the checkbox unavailable and explain why. Existing recorder processes and custom units are not stopped or replaced.

Rebuild on Fedora 45 x86_64:

```sh
./scripts/build-fedora-preview.sh
```

Artifact: `target/fedora-rpm-preview/traffic-monitor-0.1.0-0.preview.2.fc45.x86_64.rpm` in the original worktree, **9,667,878 bytes**.

```text
SHA-256 0a99e62cb86c91d55b5238b685896d8f814070ae6a0ed56d9526854b8c7ee3c6
```

The default Release is now `0.preview.2.fc45`, newer than preview 1. Upgrade using DNF and the local artifact; README retains the temporary-HOME digest-policy exception required by this laptop for unsigned local RPMs. No host installation or login-setting change was made during development.

## Automated verification

- Root and desktop formatting and locked Clippy; 18 root and 10 desktop Rust tests.
- npm ci, TypeScript, calendar tests, both locked release builds, RPM bundling and shell syntax.
- DNF upgrade from preview 1 in the disposable Fedora overlay and `rpm -V`.
- Installed UI test using `scripts/verify-recording-startup.py` with a fake user-service manager: enable/reload/start order, disable without stop, failed start with enabled checkbox retained, periodic failure/recovery refresh, reopening Settings with persisted manager state and the custom-unit guard.
- Existing installed panel regression fixture: all display modes, global calendar totals, pinned previous day and live graph edge.

The automated tests use the disposable Fedora copy-on-write overlay, private process/network namespaces and D-Bus session, headless GNOME Wayland and a fake user-service manager. They exercise the installed binary and command sequence without changing the real user's service or history. They do **not** independently prove login startup. The real-login evidence is user-reported below. Baseline transfer and native-menu evidence for preview 1 is in [the original report](FEDORA_RPM_PREVIEW.md). No collector changes were made.

The isolated GNOME test helper enables Shell inspection only in the test session. Any unsafe-mode notification in test logs comes from that helper, not the application or RPM.

Evidence: ignored `target/fedora-evidence/startup-final-ui-test.log`, `startup-dnf-install.log`, `startup-final-dnf.log` and `recording-startup.png` in the original worktree. Headless screenshots had incomplete window rendering even with software WebKit rendering; use the passing DOM assertions as interaction evidence, not the screenshot as a visual pass. Regular-session visual inspection remains required. The host recorder was not started. The review diff is `startup-packaging.patch`.

The final RPM explicitly depends on `systemd`; this metadata-only rebundle kept both tested executable bytes unchanged.

## User-reported real Fedora login · 2026-12-12

The user reports installing Fedora preview 2 and completing these checks in a real Fedora login:

| Acceptance check | User-reported result |
| --- | --- |
| Step 2: enable the recording-at-login setting, log out and back in | PASS |
| Step 3: disable the setting, log out and back in | PASS: the recorder stayed stopped |

These enabled/disabled login checks are complete on the basis of the user's report, separate from the automated results. The user called the control “Start recording at login”; its current UI label is “Start automatically at login”. The manual report supplied no exact kernel version, GNOME version or traffic byte counts; none are inferred here. The RPM checksum above is independently verified for the handoff artifact, not a checksum measurement from the user's manual run.

Remaining checks: fresh-machine dependency downloads, physical routed-traffic accounting and regular-session visual redraw/inspection. The manual login report does not close those unrelated checks. Automated real-manager logout/login reproduction remains separate from the completed user-reported acceptance.

## Integration revalidation · 2026-12-12

Repeated the contributor checks, both locked release builds, frontend/calendar checks, installed startup regression and panel fixture in the automated environment described above. All passed. Package-script syntax, Fedora README shell examples and invalid Release rejection passed. RPM version/checksum, package-owned payload digests, absence of package scriptlets and extension imports were rechecked. Product and packaging source match the saved preview 2 handoff diff; acceptance documentation changed, so rebuilding that RPM was unnecessary. The artifact predates the commits but covers their product/packaging content; no generated output is committed.
