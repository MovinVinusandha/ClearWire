# Development workflow

Keep `main` runnable. Start each independent change from current main on a short-lived branch, for example `git switch -c feat/linux-app-usage main`. Use `fix/` for corrections and `chore/` for maintenance. Resume an existing branch when continuing its work.

Stage related paths and review `git diff --cached`. Write focused commits such as `feat(linux): attribute socket traffic to applications` or `fix(history): handle interface counter resets`. Include a relevant regression test with the fix.

Before integration, run:

```sh
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
```

Inspect the branch diff against main. For local work, switch to main and use `git merge --ff-only <branch>` when the change is ready. If main has advanced, integrate its changes on the topic branch and rerun checks before merging. With a shared remote, use a reviewed pull request targeting main.

For desktop changes, also run:

```sh
cargo fmt --manifest-path desktop/src-tauri/Cargo.toml --check
npm --prefix desktop ci
npm --prefix desktop run typecheck
npm --prefix desktop run tauri build -- --no-bundle -- --locked
```

Run the resulting Linux executable and check the affected interactions against a temporary recording.

## Flags and releases

Use a Cargo feature for an optional compiled capability. Keep experimental collectors opt-in and exercise both default and enabled builds. Use a runtime flag for an operator choice such as selecting an interface. Document defaults and removal criteria when introducing a flag. The baseline has no optional features or CLI flags.

Keep release notes under Unreleased in CHANGELOG.md. When preparing a release, set the package version in Cargo.toml, refresh Cargo.lock, move the notes under the matching version and date, and verify the release build and checks. Tag the tested commit with an annotated tag such as `git tag -a v0.1.0 -m "First Linux preview"`. Create the tag when the release is approved.

The **Linux desktop release packages** workflow builds the Fedora 45 x86_64 RPM and Ubuntu 24.04 amd64 DEB when a GitHub release is published. Publish the approved release from the repository using a version tag such as `v1.2.3` or `v1.2.3-alpha.1` whose numeric version matches the desktop configuration. Once both builds pass package inspection, the workflow attaches the desktop packages to that release. Check the workflow run and the two downloads before announcing the release.

For an enhanced recorder preview, use both companion artifacts from the same successful **Enhanced recorder packages** run on the reviewed commit. Verify the CI checksums before attaching the companion RPM and DEB. Include the Fedora and Ubuntu installation and rollback links in the release notes. Identify the desktop RPM Fedora testers should use alongside its companion. Confirm install, login startup, and return to polling for both distributions before publishing the approved prerelease.
