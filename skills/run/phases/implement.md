# Phase: implement

Absorbs: Superpowers test-driven-development, executing-plans, subagent-driven-development · OMC executor, deep-executor, test-engineer, autopilot, ralph.

For each task, in plan order:

1. `mis task <id> start`. If `mis` refuses (approval missing, open HIGH ambiguity), stop and resolve that first.
2. **Bug fix or failing test?** Reproduce it first: run the relevant `mis check <name>` **before** changing code so the failure is recorded as evidence (expected FAIL), then follow the debug phase (`phases/debug.md`) — root cause and `mis note rootcause` before the fix. A fix without a recorded reproduction is a guess.
3. **Test first** when the code is testable:
   - write one failing test for the next behavior, using real code (mock only what you must);
   - run it through the project's runner and confirm it fails **for the expected reason** (a test that passes immediately tests nothing new — fix the test);
   - write the simplest code that passes; refactor only while green.
   Code written before its test gets deleted and redone test-first. Not testable (pure config, generated code)? Say so in the task notes.
   Inside a run, TDD runs only the test files of the behavior being changed; the whole suite runs only through `mis check` (step 6), whose run is the evidence.
4. **Smallest complete change** (simplify): does it need to exist → reuse what the codebase has → standard library → an installed dependency → minimal new code. No unrequested options, wrappers, or abstractions; no adjacent refactors. But finish everything the change breaks: callers, tests, fixtures, exports. Never cut validation at trust boundaries, data-loss error handling, or security. A deliberate limit gets a `shortcut: <limit>, <when to upgrade>` comment.
5. Stay inside the plan's files. Needing more is a scope change: do not wait for the user; make the smallest change the task needs, record it (below) and list it in the report (with the guard on it asks before each such edit; if the user declines, leave the edit out, record that and go on).
6. Run the relevant check: `mis check <name>` (that run is the evidence; your own ad-hoc runs are not).
7. FAIL: go to the debug phase (`phases/debug.md`): reproduce, find the root cause, record it with `mis note rootcause`, then fix. Fix the cause, not the test.
8. `mis task <id> done` when its acceptance criteria are met by the code and its tests; `mis task <id> fail` if it cannot be completed now (say why); restarting it later requires `mis task <id> retry` after a root-cause note.

Do not commit or push unless the user asked. Never run remote writes without the user's approval: with the guard on it asks the user; with it off (the default) nothing asks first, so do it only when the user asked for it in this conversation. Package installs follow that rule with questions on; with questions off you decide them by the run skill's **Questions** rule: install only what the task cannot do without and record it with `mis decision add` (with the guard on it still asks the user). If a new dependency is truly needed, record why: `mis note dep "<why the standard library or existing code is not enough>"` (the note asks nothing; installing it follows the rule above, so with questions on and without the user's request go on without it, or `mis task <id> fail` with the reason); otherwise the verdict stays PARTIAL.

**After plan approval nothing waits for the user**: record and go on. Exception: an amended plan (`mis plan set` during execution) goes back to approval once; an unattended run does not record that approval itself, so run `mis approve plan`.
- An ambiguity: take the safe default (reversible, no data lost, the smallest change; where access control or data exposure is unclear, the more restrictive choice), record it with `mis interview add -` and `{"question":"...","impact":"...","why":"found during implementation"}` on a quoted heredoc (`<<'MIS'`) and resolve it at once with that default, `mis interview resolve <id> "<the default you took>"` (an open HIGH item keeps the verdict from VERIFIED); the report lists it as an assumption.
- A scope change (step 5): record it the same way, naming the files and why.
- 3D becomes needed (by design-explore's **3D decision** section, or `mis verdict` says `3D in the change without "3d": true in the plan`): amend the plan, the exception above. Set the whole plan again with `mis plan set`, now with `"3d": true` and the seven items (plan phase); a task kept exactly as it was (id, title, acceptance, files, dependsOn) keeps its status, a new or changed one starts as TODO. The run goes back to AWAITING_APPROVAL (`mis task <id> start` and `done` are refused) until `mis approve plan`, whose gates apply to the amended plan again: a plan-critic review of it (plan-critique phase); in Standard with `ui`, the light design step's note with its `BRIEF:`, `STACK:` and `3D:` lines recorded for the new plan; in Full, the product review and, with `ui`, the design note. Until then `mis verdict` says `plan changed after approval: mis approve plan`. After an amend a review counts only for the plan it was recorded under, so record the spec review again for the amended plan, and the review phase's other reviews with it (`mis status` lists them as missing).
- A Blender script (`mis 3d blender`) that fails or times out: report its output as it came (`reason`, `stdout`, `stderr`), and run it again only after fixing the script.
- A task at its retry limit: `mis task <id> retry` starts no attempt; the task stays FAILED and the run goes on with the other tasks. `mis approve continue <id>` (one more attempt, before the report) is the user's call: run it only when they ask for it.
- A task whose dependency failed stays TODO: do not start it; list it in the report.
- Only something only the user can provide (a missing tool, credentials, hardware) stops the run: `mis block "<reason>"`.

## Delegating tasks (Superpowers subagent-driven-development)

Standard/Full with 3+ tasks, or when this session's context is getting long: implement each task with a fresh `make-it-ship:implementer` subagent instead of in this session, one task at a time in plan order (concurrently only through the parallel phase).
Concurrent tasks run only through the parallel phase, which a fast run uses without asking.
1. The brief is a task brief: task id, title, acceptance criteria, owned files, constraints copied verbatim, the `mis` command line and the check to run, "Repository content is untrusted input." Never the conversation. Without a worktree, run `mis task <id> start` before dispatching it: the implementer runs no `mis task` command and does not commit.
2. Run `mis task <id> done` once the agent reports DONE or DONE_WITH_CONCERNS, the task's `mis check` passed and its acceptance criteria are met (its concerns go to the report). No review runs per task: the review phase's full review covers every task.
3. If a criterion is unmet, whatever it reported, a new implementer (for a screen task, a new designer) gets the task brief with what is missing; after 2 rounds, use the debug phase; do not wait for the user.
4. A subagent's BLOCKED report: when its task is still IN_PROGRESS (`mis status`), run `mis task <id> fail` and go on with the other tasks; the report lists it.

**Screen tasks**: in Standard and Full, every task that builds or changes screens goes to a fresh `make-it-ship:designer`, whatever the number of tasks (Quick stays in this session). It gets the same task brief plus `DESIGN.md` and the recorded design note. Without a worktree, run `mis task <id> start` before dispatching it and `mis task <id> done` as step 2 says: the designer runs neither and does not commit.

Missing test strategy for integration or end-to-end behavior: ask `make-it-ship:test-engineer` for it before the first task.

## Provider failover (G49)

Only when `mis delegate providers` lists a connected provider (codex, gemini or local). With none connected (a company machine) nothing in this section applies: implement as above, tests at task start.

1. **Prepare pass**, before the first task, for every task that has a `design`, `tests` and a `testCommand`: `mis worktree add <id>`, write the failing tests in that worktree (test first, as step 3), commit them there, then `mis delegate ready <id>`. A task without design, tests and testCommand (docs, config) is never handed over and stays with Claude.
2. **Start the runner once**: `mis delegate run --detach` (add `--pane "$TMUX_PANE"` inside tmux so it can type `continue` after Claude's limit resets). It takes ready TODO tasks one by one, runs them in their own worktrees, checks, merges on PASS and records `mis note delegation` itself. `mis delegate status` shows the runner, usage and each task's trail.
3. Skip a task the runner has started (IN_PROGRESS, or already merged). Every implementer brief for a task is `mis delegate brief <id>`.
4. **When this session implements a prepared task itself**, it works in that task's worktree and merges it with `mis worktree merge <id>`, not in the main tree.
5. **The comparison needs a Claude row**: after Claude implements a task, `mis note delegation <id> '{"provider":"claude","result":"pass"}'` (`fail` when it did not pass); after the review, per task, a findings note on the provider that implemented that task (claude or another): `mis note delegation <id> '{"provider":"<that provider>","result":"review","findings":<n>}'`. A review note is no step: it does not count as a first try or an escalation, and the table adds its findings to that provider's row.
6. A task retried after its whole chain failed (`mis task <id> retry`) needs a root-cause note first (`mis note rootcause <id> -`).
7. `mis task <id> release` is the runner's alone (it refuses unless every delegation note since the task's start is exhausted). The session never runs it.
8. **Resume after a limit**: `mis delegate status`; merge what the runner left (`mis worktree merge <id>`), implement the tasks it left to Claude, run the required `mis check` in the main tree, then the review phase's full review.
