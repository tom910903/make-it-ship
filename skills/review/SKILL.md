---
name: review
description: Make It Ship code review on its own - read-only spec-compliance and quality reviews of the current changes (correctness, safety, tests, unneeded code or dependencies), each with blocking/major counts. Also report-only audits of the whole repository: audit (ponytail-audit), cso (security, secrets in git history), devex (time to first hello world), slop review (ai-slop-cleaner review mode).
---

Run the review phase standalone on the current working-tree changes.

1. Determine the base: the active run's `baseCommit` (`node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" status --json`), or else the merge-base with the default branch, or `HEAD` for uncommitted changes. Determine requirements: the run's plan, or what the user describes. Without requirements, run only the quality review.
2. Read `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/review.md` and follow it, but give the reviewers no record command in their briefs, even while a run is active: each returns the whole review, which step 3 records.
3. If a run is active, record each review with `mis review add <spec|quality> -` (where `mis` = the shell function `mis() { node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }`). Prefer the full form: this plugin's PermissionRequest hook approves its own mis commands without a dialog only as one full `node "<absolute path>/scripts/mis.mjs" <args>` command, so the function form brings the dialog each time. Otherwise just present the findings.
4. Whole-repository requests (audit, cso, security audit, devex review, find slop): follow "Repository-wide audits (report only)" in the review phase and the review-only slop pass in `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/simplify.md`; they need no run and write no files.
5. Do not fix anything unless the user asks.
