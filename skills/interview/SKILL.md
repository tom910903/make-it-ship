---
name: interview
description: Requirements interview: turns a vague request or doc into goal, constraints and testable acceptance criteria, one high-impact question at a time. Modes: office hours, spec, brainstorming, plan-tune. Never code.
---

Run the interview phase standalone.

1. Read `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/interview.md` and follow it. Investigate the repository first so you only ask what it cannot answer.
2. If a Make It Ship run is active (`node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" status` succeeds), record items and answers in it with `mis interview add` / `mis interview resolve` (where `mis` = the shell function `mis() { node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }`). Prefer the full form: this plugin's PermissionRequest hook approves its own mis commands without a dialog only as one full `node "<absolute path>/scripts/mis.mjs" <args>` command, so the function form brings the dialog each time. Otherwise do not start a run; just conduct the interview.
3. Pick the mode from "Modes by situation" in the phase file (office hours, spec, brainstorming, or a deep-dive from a trace file) and use "Question tuning" (`mis profile`, `mis question log`; preferences only on the user's own request). Outside a run, the mode's document goes to `docs/make-it-ship/specs/` and no other file changes.
4. Finish with: Goal, Constraints, Non-goals, testable Acceptance criteria, Assumptions (with how each was resolved), and any open questions. Offer `/make-it-ship:run` to build it.
