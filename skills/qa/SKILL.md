---
name: qa
description: Make It Ship real-use QA on its own - detects the CLI, API, web (built-in browser, no Playwright needed; Electron and Tauri apps' web content too), iOS (simulator; device via the debug bridge), Android (emulator or device over adb) surfaces, designs user scenarios, turns them into runnable qa-* checks, and reports BLOCKED where something cannot be exercised. Also report-only QA, design review with live screenshots, and page benchmarks.
---

Run the qa phase standalone. `mis` = the shell function `mis() { node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }` (define it in the same Bash call, or type the full `node` command; not a variable: `M="node …"; $M` fails in zsh). Prefer the full form: this plugin's PermissionRequest hook approves its own mis commands without a dialog only as one full `node "<absolute path>/scripts/mis.mjs" <args>` command, so the function form brings the dialog each time.

1. Read `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/qa.md` and follow it. For web pages, also read `${CLAUDE_PLUGIN_ROOT}/skills/browse/SKILL.md`; `mis browse` is the browser. Electron and Tauri apps are web surfaces: their pages are checked in Chrome, not the app shell (phase step 1). On Android, `mis android a11y` lints each changed screen for unlabeled clickables and targets under 48dp; in the iOS simulator, `mis ios shot` takes a screenshot and `mis ios reduced-motion on|off|status` switches reduced motion and puts the old value back (see `${CLAUDE_PLUGIN_ROOT}/skills/android/SKILL.md` and `${CLAUDE_PLUGIN_ROOT}/skills/ios/SKILL.md`).
2. If no Make It Ship run is active, start one first (`mis start --input "QA: <what to verify>"`) so the QA check results are recorded as evidence. `mis qa detect` and `mis check` need a run.
3. Pick the mode from the request:
   - **qa** (default): test, fix, verify.
   - **report only** / qa-only: phase step 7. Change no files.
   - **design review**: phase step 8, with `make-it-ship:design-reviewer`.
   - **benchmark**: phase step 9, with `mis browse perf` per page and a baseline before changes.
4. Report:
   - each surface and its scenarios;
   - the `mis check qa-*` results, quoted from `mis`;
   - each flow's result and its screenshots (paths);
   - screenshots taken (paths);
   - what stayed BLOCKED, and why.
