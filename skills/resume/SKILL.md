---
name: resume
description: Resume interrupted work - a Make It Ship run after a crash, closed session, block, or failure (re-checks what changed, which evidence went stale, what is still open), or, outside a run, a saved working context (branch, notes, uncommitted files) with a warning when the branch differs. Also save context before stopping, and find recent Claude Code sessions across all projects.
---

Absorbs: gstack context-restore/context-save · OMC cancel, notepad, state.

`mis` = the shell function `mis() { node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }` (define it in the same Bash call, or type the full `node` command; not a variable: `M="node …"; $M` fails in zsh). Prefer the full form: this plugin's PermissionRequest hook approves its own mis commands without a dialog only as one full `node "<absolute path>/scripts/mis.mjs" <args>` command, so the function form brings the dialog each time.

1. Run `mis resume` (or `mis resume <run-id>` if the user named one). It reclaims a lock left by a dead process, switches to that run, and prints: state, files changed since the last recorded step, evidence that is now stale, tasks that were in progress, open questions, and suggested next steps.
2. Show the user a short summary: where the run stopped (last completed step), what changed since, what is stale, and what needs their decision. Do not ask them to re-explain the task; the plan and history are in `mis status`.
3. Before continuing:
   - files changed since the last step: read the diff (`git diff`) and decide whether it is your unfinished work, the user's edits, or something unexpected. Ask the user if unexpected (with questions off, leave those changes as they are, keep them out of your work and name them in your reply, by the run skill's **Questions** rule).
   - a task left IN_PROGRESS: check its acceptance criteria against the code; then continue it, or `mis task <id> done` / `fail`.
   - a bug fix or failing-test task with **no recorded failing check yet**: reproduce first (`mis check <name>` before changing code, then the debug phase with `mis note rootcause`), exactly as a fresh run would. Resuming never skips the reproduction step.
   - a check whose process died: re-run it with `mis check <name>`.
   - BLOCKED by a limit left from before (`mis resume` adds "a limit block left from before: mis approve continue lifts it"; runs no longer block on a limit): explain it in one sentence and wait for the user: lifting it with `mis approve continue` is their call. Any other BLOCKED reason (`mis block`) needs the cause fixed first.
   - AWAITING_APPROVAL in Standard or Full, first: when this session has not checked the run's newest `plan-critic` record itself, as plan-critique step 2 does (a resumed session never has), dispatch a fresh critic once, with that phase's step 1 brief and its record command (`${CLAUDE_PLUGIN_ROOT}/skills/run/phases/plan-critique.md`), and handle its review as that phase's steps 2 and 3 say, before `mis approve plan` or an unattended run's `mis task <id> start` records the approval: it must not rest on a record no session checked.
   - AWAITING_APPROVAL: present the plan again and run `mis approve plan`; in an unattended run (`mis status` shows `Unattended:`) run the `mis task <id> start` that `mis resume` names instead, which records the approval once the gates pass (a refusal names the gate to fix). With questions on or the guard on, `mis approve plan` shows the user the guard's dialog; their confirmation is the approval (with the guard and questions both off, the default, it runs with no question). Exception: an amended plan (`mis plan set` during execution) goes back to approval once; an unattended run does not record that approval itself, so run `mis approve plan`.
4. Whenever you stop (finished, BLOCKED, or waiting for plan approval), run `mis verdict` (or `mis status`) **at that moment** and quote that verdict — never one you saw earlier in the session.
5. Then continue the normal flow from the right phase of `/make-it-ship:run` (read `${CLAUDE_PLUGIN_ROOT}/skills/run/SKILL.md`). Stale evidence must be re-run before any verdict.

## Outside a run (gstack context-save / context-restore, global-discover)

- Save before stopping: `mis context save <name> --note "<where you are, what is next, open decisions>"` (branch, HEAD and changed files are captured).
- Restore: `mis context restore [<name>]` (latest when no name). If it warns about a branch mismatch or new commits, tell the user and ask before continuing on the current branch (with questions off, tell them and take the recommended option by the run skill's **Questions** rule).
- `mis context list` shows saved contexts; `mis context sessions` lists recent Claude Code sessions of every project on this machine (from the Claude config directory), to find where some work happened.

Never edit `.git/make-it-ship/` directly. Never claim a step finished unless `mis status` shows it.
