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

For an enhanced recorder preview, use both artifacts from the same successful **Enhanced recorder packages** run on the reviewed commit. Verify the supplied SHA-256 checksums. Include the companion RPM and DEB, both checksum files, and links to the Fedora and Ubuntu installation and rollback steps in the release draft. Identify the Fedora desktop RPM testers should use alongside its companion. Confirm the install, login startup, and return-to-polling checks for both distributions before publishing the approved prerelease.
