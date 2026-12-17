---
name: cancel
description: Cancel Make It Ship modes (cancelomc, stop, abort): stops the persistent loop, team workers and merge-readiness sessions; cancels the current run only when the user asks.
---

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" cancel --all`. It ends the loop, shuts down a running team (worktrees with uncommitted work are kept) and cancels merge-readiness sessions of this worktree. It never cancels the run.
2. If the output has `runKept`, ask whether to keep the run (it can be resumed later with `/make-it-ship:resume`) or drop it; with questions off, keep it (the default, by the run skill's **Questions** rule) and say how to drop it. Run `mis cancel` only if the user says to drop it.
3. Report in one or two lines what was stopped and what was kept.
