---
name: loop
description: Make It Ship persistent mode (ralph/autopilot) - keeps working on a task until the run is reported with verdict VERIFIED, the run waits for the user (a block, or a plan-approval gate that refuses), or the iteration limit is hit. Use when the user says ralph, "don't stop", "keep going until it works", or "must complete"; ralphthon (hackathon) runs interview, loop, then harden.
---

1. Start the loop: `node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" loop start "<the task in one line>"`. When the user gives a limit, pass it as `--max N` before the task; without it the loop gets the `loop.max` setting (default 20). If a loop is already active, show `mis loop status` and ask whether to continue it or cancel it; with questions off, continue it (the default, by the run skill's **Questions** rule); a new request that is not part of it is taken up when the loop ends, and you say so in one line.
2. Do the work through the normal flow: invoke `/make-it-ship:run` with the task (or `/make-it-ship:resume` when a run already exists). Every gate still applies — plan approval, test-first, `mis check`, reviews, `mis report`.
3. Each time you try to stop, the Stop hook checks the evidence. Unless the run is REPORTED with verdict VERIFIED, it sends you back with the current verdict reasons. Work on those reasons; do not argue with the hook and do not claim completion yourself.
4. The loop also lets the session stop when the run waits for the user or when the iteration limit is reached; in both cases tell the user exactly what is left. The run waits for the user when it is BLOCKED (`mis block`: something only the user can provide, or a limit block left from before) or when a gate refuses `mis approve plan` (the hook names it). At a plan approval whose gates pass the hook sends you on: show the user the plan, then run `mis approve plan`; with questions on or the guard on the user confirms it in the guard's dialog (with the guard and questions both off, the default, it runs with no question and is recorded with no guard question); if they declined, do not run it again: ask them what to change. A retry limit and the runtime limit do not stop the run: a task at its retry limit stays FAILED while the run goes on, and the runtime limit extends itself. An unattended run records its own plan approval in every state. Exception: an amended plan (`mis plan set` during execution) goes back to approval once; an unattended run does not record that approval itself, so run `mis approve plan`.
5. If the user asks to stop, run `mis loop cancel` (and `mis cancel` only if they also want to drop the run).

## Ralphthon (OMC ralphthon)

When the user asks for a ralphthon or a hackathon-style build, keep this order:
1. **Interview** first (`${CLAUDE_PLUGIN_ROOT}/skills/run/phases/interview.md`): goal and testable acceptance criteria before any code.
2. **Loop**: steps 1-4 above until the run is VERIFIED.
3. **Harden** before the report: the qa phase (real use), a security review, and the simplify phase; fix their BLOCKING findings and re-verify (the loop still requires VERIFIED on the final code).

Never edit `loop.json` or run state by hand to end the loop.
