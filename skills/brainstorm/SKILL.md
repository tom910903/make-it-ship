---
name: brainstorm
description: Brainstorming (Superpowers brainstorming, "브레인스토밍", "let's explore options"): explore a design one question at a time, compare 2-3 approaches, write docs/make-it-ship/specs/<slug>-design.md. Never code.
---

Run the brainstorming mode of the interview phase standalone.

1. Read `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/interview.md` and follow its **brainstorming** row in "Modes by situation" plus "Question tuning". Investigate the repository first so you only ask what it cannot answer.
2. If a Make It Ship run is active (`node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" status` succeeds), record items and answers in it with `mis interview add` / `mis interview resolve` (where `mis` = the shell function `mis() { node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }`). Prefer the full form: this plugin's PermissionRequest hook approves its own mis commands without a dialog only as one full `node "<absolute path>/scripts/mis.mjs" <args>` command, so the function form brings the dialog each time. Otherwise do not start a run.
3. Only files under `docs/make-it-ship/specs/` are written: the design document, and the deck when the user wants one (if they asked for slides up front, make it without asking again).
4. Finish with the chosen approach, the open questions and the file paths. Offer `/make-it-ship:plan` or `/make-it-ship:run` to build it.
