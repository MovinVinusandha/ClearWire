# Working on Traffic Monitor

At session start, read README.md and the latest entry in docs/SESSIONS.md. Inspect the branch, working tree and recent commits before choosing the next change. Follow CONTRIBUTING.md for branching, checks, flags and releases. Preserve other in-progress edits.

The current entry point is src/main.rs. Keep Linux collection details out of future shared UI and history types. Keep upload/download direction distinct from which peer initiated a connection. Give unattributed bytes an explicit representation when adding application accounting.

For collector or traffic-accounting changes, use the project skill at .agents/skills/verify-traffic-accounting/SKILL.md. For desktop work, preserve the shared selection across the app tree, graph and summary.

For a meaningful work session, append a dated entry to docs/SESSIONS.md with the outcome, checks actually run, known limits and next verifiable step. Update CHANGELOG.md for user-visible behavior. Use synthetic endpoints in examples and keep captured traffic and personal browsing history out of repository logs.
