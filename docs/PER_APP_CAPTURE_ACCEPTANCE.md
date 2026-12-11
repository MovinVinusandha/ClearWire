# Installed per-app capture acceptance

The real graphical authorization journey must be tested on a disposable Ubuntu
24.04 or Fedora graphical VM with systemd, cgroup v2, kernel BTF/BPF support and
a running polkit authorization agent. It is **not verified by launching a helper
from a shell**, fabricating a successful IPC response, or taking an Active
screenshot against an externally started broker.

## Graphical journey — pending

1. Install the built package through the normal software installer. Use a VM
   without a compiler or source checkout. Confirm its package contains the helper,
   BPF object, broker/supervisor, socket/service and polkit policy.
2. Start ordinary adapter recording and select a disposable interface in
   Settings. Generate synthetic traffic. Confirm measured adapter totals and an
   empty app list with “Per-app capture is off” and an Open Settings action.
3. Click that action, then **Enable per-app capture**. Approve the actual system
   authorization dialog. Observe Starting → Active, applied names and current-user
   scope. Verify exactly one recorder holds the database. Do not enable login
   startup as part of this test; record its setting before and after.
4. Download a known synthetic payload with a known application. Compare its
   recorded payload bytes (including application-protocol headers) to an
   independent transfer log. Send distinct traffic over an excluded interface;
   inspect stored samples to prove exclusion before history filtering.
5. Choose both disposable interfaces and verify each adapter/application
   contribution. Choose system-main and change its default route. Run a named
   **user** service in the authorized user's manager and verify its label.
   System services are deliberately outside this authorization scope.
6. Wait without traffic for at least six seconds: Active must remain visible.
   Close/reopen the desktop and restart the recorder; check fresh attachment
   evidence and no replay. Browse a pre-activation interval: keep adapter totals
   and explain that no per-app data was recorded there.
7. In the disposable VM only, test cancellation and denial; the existing writer
   and preference must remain unchanged. Test a missing helper, missing and
   incompatible BPF object, denied BPF attachment, and helper termination.
   Check actionable reasons/diagnostics, Retry, and continuing adapter totals.
   Restore altered package files and verify package integrity afterward.
8. Disable through Settings and approve revocation. Verify the feature's socket
   authorization is removed, its helper detaches, adapter totals continue, no
   duplicate writer/helper remains, and login enablement is unchanged.
9. Save Off, Active, Failed/Missing and selected-application screenshots, exact
   transfer counts and half-open UTC intervals, distribution/kernel, and results.

## Component and package checks

`python3 scripts/verify-capture-components.py` checks preference validation,
canonicalization, rejection of untrusted paths and the narrow polkit policy. It
never authorizes capture.

On a disposable root-capable machine with an installed package, Python GI,
WebKitWebDriver, Xvfb, iproute2 and network/cgroup namespace support, run:

```sh
sudo /usr/bin/python3 scripts/verify-capture-runtime.py \
  --uid 1000 --output target/capture-runtime-proof
```

Use an existing non-root UID with **no existing user slice/capture runtime**, and
a fresh output directory. This fixture creates only synthetic veth peers and a
synthetic user-service cgroup, invokes the **installed** broker and supervisor,
and checks ordinary-to-enhanced handoff, selected/excluded bytes, main/single/
multiple selection, idle acknowledgements, one writer, restart, helper failure,
retry and disable fallback. It captures the actual runtime states and app rows
through the installed webview. It does **not** use the Settings button to approve
polkit and must never be reported as the graphical journey above.

No suitable graphical Ubuntu/Fedora VM was found in the checked local inventory.
The available Codespace runs docker-init. Its component/package results and
remaining limits are recorded in SESSIONS.md; graphical authorization,
cancellation/denial and login lifecycle remain separate pending checks.
