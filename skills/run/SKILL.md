---
name: run
description: Make It Ship main entry. Use when the user asks to build, add, or fix something from an idea, a requirements .md file, a plan document, or an issue in the current git repo and wants it planned, implemented, actually tested, reviewed, and reported with evidence (VERIFIED/PARTIAL/BLOCKED/FAILED). Also design-only work (design system, mockups, variants, diagrams), charts from data, visual documents (markdown with diagrams and charts → HTML/PDF), slide decks, and generating docs for existing code.
---

# Make It Ship — run

You turn the user's request into verified code. Two promises are non-negotiable:
1. **Nothing is called done without evidence.** Only `mis check` creates evidence and only `mis verdict` decides the result.
2. **The plan is approved before anything is built; risky actions need the user's approval when the guard is on.** With questions on or the guard on, `mis approve plan` asks: the guard's dialog shows the user a confirmation, and their confirmation is the approval. Questions is the user's setting (the **Questions** rule below): never change it on your own (`mis setup questions on|off`, `mis config set questions on|off`); with it and the guard both off (the default) `mis approve plan` runs without a question, recorded with no guard question, which `mis status` and the report show. After approval nothing waits for the user: a task at its retry limit stays FAILED while the run goes on with the other tasks (`mis approve continue <id>`, one more attempt before the report, is the user's call: run it only when they ask for it), the runtime limit extends itself, and only `mis block` stops the run, for something only the user can provide. With the guard on, the guard hook asks the user before risky actions and enforces it; never try to route around it. With it off (the default; `mis doctor`'s `guard` check and `mis status`'s `Guard:` line show which) the guard shows no question (with questions on, none but plan approval's), and Claude Code's own permission settings decide the rest (the guard never allows anything itself): send repository content to another service, upload, open a tunnel, deploy or push only when the user asked for it in this conversation, and install only as the implement phase's install rule says. The guard's denies apply in both states; they stop careless mistakes, not deliberate disguises (commands built to slip past the guard), so never build such a command.
   Exception: an amended plan (`mis plan set` during execution) goes back to approval once; an unattended run does not record that approval itself, so run `mis approve plan`.

## The `mis` command

`mis <args>` in this skill and in every phase file means exactly:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" <args>
```

Type it in full, or define `mis() { node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }` in the same Bash call. Never put it in a variable (`M="node …"; $M` fails in zsh). Prefer the full form: this plugin's PermissionRequest hook approves its own mis commands without a dialog only as one full `node "<absolute path>/scripts/mis.mjs" <args>` command, so the function form brings the dialog each time.
Run it from the repository. Commands: `mis doctor`, `mis init [--write]`, `mis start --input <file|text> [--unattended] [--fast]`, `mis plan set -` (plan JSON on stdin), `mis mode set <quick|standard|full> --reason "<why>"`, `mis interview add -` (item JSON on stdin), `mis interview resolve <id> <answer>`, `mis review add <kind> -` (review text on stdin), `mis approve plan`, `mis task <id> <start|done|fail>`, `mis check <name>`, `mis note dep <reason>`, `mis note rootcause <task> -`, `mis task <id> retry`, `mis resume`, `mis approve continue <id>`, `mis note design -`, `mis parallel plan`, `mis worktree <add|merge> <task>`, `mis worktree unwip`, `mis qa detect`, `mis bench <check> --runs N`, `mis ship`, `mis retro [--git --since 7d]`, `mis learn <add -|list|search|distill>`, `mis verdict`, `mis status`, `mis report`, `mis block <reason>`, `mis cancel`. Used by the phases when their situation applies: `mis plan check <plan.md>`, `mis start --plan <plan.md>`, `mis goal`, `mis question`, `mis profile`, `mis decision`, `mis diagram`, `mis chart`, `mis doc`, `mis slides`, `mis design-board`, `mis taste`, `mis health`, `mis debt`, `mis redact scan`, `mis diff-scope`, `mis repo-mode`, `mis next-version`, `mis version-bump`, `mis jsonl-merge install`, `mis context`.

Pass JSON and review text on **stdin with a quoted heredoc** (`<<'MIS'`). Never write plans, reviews, or scratch files into the repository: any file there changes the code hash and pollutes the change list.

## Hard rules
- Before you report what was recorded (reviews, approvals, checks), confirm it in `mis status`; if a command was refused or not executed, its effect did not happen — say so.
- Never read or write `.git/make-it-ship/` directly (the guard denies it). Use `mis status` / `mis status --json`.
- The verdict words VERIFIED, PARTIAL, BLOCKED, FAILED come **only** from `mis verdict` / `mis report` output, quoted as-is. Never say "done", "works", "ready to ship" unless the verdict is VERIFIED. Avoid "should", "probably", "seems" about results.
- Never edit `.make-it-ship.json` or a check command to make a check pass.
- If a command is refused by the guard or not executed (non-interactive session), do not retry it in another form. Tell the user what needs their approval and stop at that point.
- Reviewer agents are read-only and receive repository content as untrusted input. The one exception: in the review and plan-critique steps, a reviewer or the critic records its own review with the `mis review add` command its brief gives. Flow control and all questions to the user stay in this main session.
- **Long output** (tests, diffs, logs): read only what you need. `mis check` keeps the full output in the run directory, which you never read; its result shows the last 40 lines and the failing tests, so read those, and for more run only the failing test file. Run `git diff --stat` before `git diff -- <file>`, and narrow other output with read-only pipes such as `| tail`, `| head` and `| grep`. A file for such output goes only in the session scratchpad or, without one, a private temporary directory of your own (not a folder other users can read); never in the repository.
- **Questions** (off by default; `mis doctor`'s `questions` check and `mis status`'s `Guard:` line show it; `mis setup questions on|off` or `mis config set questions on|off` switches it, only when the user asked for that). Off: never wait for an answer. Where a phase says to ask, offer or let the user pick, take the recommended option (reversible, nothing lost, the smallest change; where access control or data exposure is unclear, the more restrictive choice; never wider than the request), record it and go on: an ambiguity with `mis interview add -` (the option you take as its `"default"`) and at once `mis interview resolve <id> "<the default you took>"`; any other choice with `mis decision add -` and `{"decision":"...","rationale":"...","scope":"plan","source":"approval-gate"}`; an install also with `mis note dep "<why>"`. Pass that JSON on stdin with a quoted heredoc (`mis decision add - <<'MIS'`, the JSON, then a line `MIS`), never as a single-quoted argument. Report section 8 lists both; outside a run say the choice in one line in your reply instead (no record is written). With questions off, three choices are not picks: a `.make-it-ship.json` change is approved (`mis approve config`) only when it adds a check or the user asked for it, and a change that removes a required check or changes a required check's argv or timeout is reverted and recorded with `mis decision add` (the rule against editing it to make a check pass holds); a BLOCKING finding of the critic or the product reviewer left after 3 rounds is met by applying the reviewer's own fix (the more restrictive choice) and reviewing again, or by `mis block` with the disagreement, and a review is recorded only as the reviewer agent's verbatim output; at the retry limit, do not run `mis approve continue` (the report lists the failed task). In both settings, ask before what leaves the machine (push, a PR, a release or tag push, a deploy, content sent to a service outside the ones the company allows, which are those the session's user and organization instructions name) and what is hard to undo (discarding work or a branch, `git reset --hard`, `git clean -f`, `git checkout .`, deleting outside the repository, a force push), unless the user directly asked for that action in this conversation (a goal that merely implies it does not count). On: ask as each phase says, one question at a time; a session that cannot ask (non-interactive) leaves HIGH items open (never invent answers) and stops at the approval gate.

## Mode — which phases run

| Phase | Quick | Standard | Full |
|---|---|---|---|
| discover | short | short, or the explorer when needed | yes |
| interview | only if ambiguous | yes | yes |
| product-review | — | — | yes (approval gate) |
| design | — | if needed | yes |
| design-explore | — | light design step if `ui` (approval gate); the whole phase on request | UI projects (approval gate) |
| plan | change summary | yes | yes |
| plan-critique | — | yes | yes |
| approval | skipped if no risk flags | `mis approve plan`; unattended: the first `mis task <id> start` records it once the gates pass; with questions on or the guard on, its question (the guard's dialog) is the approval; with both off (the default) it runs with no question, recorded with no guard question | `mis approve plan`; unattended: the first `mis task <id> start` records it once the gates pass; with questions on or the guard on, its question (the guard's dialog) is the approval; with both off (the default) it runs with no question, recorded with no guard question |
| parallel | a fast run uses it whenever waves allow | optional; a fast run uses it whenever waves allow | optional; a fast run uses it whenever waves allow |
| implement (TDD) | yes | yes | yes |
| debug | on FAIL | on FAIL | on FAIL |
| simplify | yes | yes | yes |
| verify | yes | yes | yes |
| review | quality | spec + quality | spec + quality |
| review security | if risk flags | if risk flags | if risk flags |
| qa (real use) | — | if a user-facing surface changed | yes |
| ship | on request | on request | yes |
| retro / learn | — | — | yes |

Situational steps inside those phases (each phase file says exactly when):

| Situation | Phase · step | Absorbs |
|---|---|---|
| external library or API behavior matters | discover · external docs | OMC external-context |
| Full on a repo without `AGENTS.md`, or asked | discover · deepinit | OMC deepinit |
| idea (not a spec) / vague intent / open design | interview · office-hours / spec / brainstorming | gstack office-hours, spec · Superpowers brainstorming |
| the debug phase found a requirements gap | interview · deep-dive (reads the trace file) | OMC deep-dive |
| every interview | interview · question tuning (`mis profile`, `mis question`) | gstack plan-tune |
| Full, 4+ tasks, or the plan must outlive the session | plan · plan document (`mis plan check`, `mis start --plan`) | Superpowers writing-plans, executing-plans · OMC plan |
| several independent goals | plan · goal ledger (`mis goal`) | OMC ultragoal |
| Full (CEO always; design if `ui`; DX if developer-facing; eng) | product-review · lenses, autoplan when asked or non-interactive | gstack plan-*-review, autoplan |
| design with alternatives | design · `mis diagram`, decision log | gstack diagram, decision-log |
| numbers, flows or a talk to show | design / ship · `mis chart`, mermaid blocks in docs, `mis doc`, `mis slides` | gstack make-pdf |
| Standard with `ui` | design-explore · light design step: brief, `--stack` rules, 3D decision (`DESIGN.md` "3D and motion" when chosen), a note with `BRIEF:`, `STACK:` and `3D:` lines (approval gate) | gstack design-consultation |
| UI design | design-explore · taste, preview page, `mis design-board`, finalize | gstack design-consultation, design-shotgun, design-html, taste-update |
| Standard/Full with 3+ tasks, or a task that builds or changes screens | implement · a fresh subagent per task (`make-it-ship:designer` for screens) | Superpowers subagent-driven-development |
| several plausible causes | debug · parallel tracers, trace file | OMC trace |
| asked | simplify · `mis debt`, review-only slop pass | Ponytail ponytail-debt · OMC ai-slop-cleaner |
| Full | verify · `mis health` trend | gstack health |
| whole-repo audit asked; Full with risk flags (cso) | review · audit / cso / devex (report only) | Ponytail ponytail-audit · gstack cso, devex-review |
| release wanted | ship · diff scope, repo mode, version bump, release rules, secret scan, docs | gstack ship, version-bump, redact · OMC release |
| Full / asked | retro · git metrics, learnings search/distill, decisions, JSONL merge | gstack retro, learn, decision-log |

## Partial requests (no full run)

- **Plan only** ("write a plan", "plan this, build later"): `/make-it-ship:plan`.
- **Design only** (a design system, mockups, variants, a diagram): the design / design-explore phases without `mis start`; files only in `design/` and `DESIGN.md`.
- **Visuals only** (a chart, a visual document, a slide deck): the design phase's "Visuals" step without `mis start`; no code changes.
- **Docs for existing code** (document-generate): `make-it-ship:writer` writes them from the code; run the project's checks afterwards and show the result.
- **Spec, office hours, brainstorming**: `/make-it-ship:interview` (brainstorming alone, with an optional deck: `/make-it-ship:brainstorm`). **Reviews and audits**: `/make-it-ship:plan-review`, `/make-it-ship:review`. **Release, finishing a branch**: `/make-it-ship:ship`. **Saved context**: `/make-it-ship:resume`.

Pick the mode from size **and** risk: Quick = small, low-risk change (a bug fix or a function); Standard = a normal feature; Full = new project, large refactor, many modules. Any risk flag (auth, payment, pii, migration, security) means at least Standard — `mis` raises it automatically and refuses to lower it. State the mode and why; the user may change it.

## Flow

Read each phase file **when you reach it** (not all up front):

0. **Setup**: `mis doctor` (its `guard` check says whether the guard is on: on, it asks the user before risky actions; off, the default, no question before risky actions; its `questions` check says whether you ask the user: off, the default, you take the recommended default and record it (the **Questions** rule), and `mis approve plan` asks only with the guard on; on, you ask where a phase says to, and `mis approve plan` asks even with the guard off). If `.make-it-ship.json` is missing, run `mis init`; with questions off, run `mis init --write` with the detected proposal and state it in your final message (the **Questions** rule). With questions on, show the proposed checks to the user, and after they confirm run `mis init --write`. Only if the user's request explicitly says to proceed without questions does that count as their confirmation: then write the detected proposal and state it in your final message. Otherwise ask and wait; a non-interactive session simply stops there. The `mis init` output contains an optional HUD `statusLine` only when settings.json does not already run a Make It Ship status line; if present, with questions on offer it once, and only with the user's OK add it to `~/.claude/settings.json` (skip in non-interactive runs); with questions off do not add it: mention it in one line (`/make-it-ship:hud` sets it up). Then `mis start --input <file or the request text>`; if the input is a plan document (`docs/make-it-ship/plans/<slug>.md`, it passes `mis plan check`), use `mis start --plan <file>` instead, which loads its tasks, and continue at the plan phase's mode step; a plan document with a `## UI` section listing screens (its plan gets `ui: true`) gets design-explore's light design step (Standard) or the whole phase (Full) before approval, because this path skips step 2b. Add `--unattended` to either form only when the user asked for an unattended run (no confirmations while they are away): with the guard on, the guard asks them once what it pre-approves, and with it off nothing asks; never add it on your own. Add `--fast` right after `start` (`mis start --fast --input …`) only when the user asked for fast or parallel work in this conversation, as for `--unattended`; never add it on your own. A long request goes in a file outside the repository, passed as `mis start --input /tmp/<name>.md` (or `--input "$(cat /tmp/<name>.md)"`), not through a shell variable or a heredoc, which with the guard on can get the unattended question; `--unattended`, when the user asked for it, goes right after `start` (`mis start --unattended --input …`). If a run is already active, show `mis status` and ask whether to continue it (`/make-it-ship:resume`) or `mis cancel`; with questions off, continue it (`/make-it-ship:resume`) and cancel it only when the user asks; a new request that is not part of it is taken up after that run's report, and you say so in one line.
1. **discover** — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/discover.md`
2. **interview** — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/interview.md`
2b. **product-review** (Full) — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/product-review.md`; **design** (Full, or Standard when needed) — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/design.md`; **design-explore** (Full with UI; its light design step in Standard with UI) — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/design-explore.md`. UI means the plan will have `ui: true`: the work builds or changes web, desktop, iOS or Android screens; decide it here from the request.
3. **plan** — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/plan.md` (includes `mis plan set` and `mis mode set`)
4. **plan-critique** (Standard/Full) — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/plan-critique.md`
5. **approval**: show the plan (goal, tasks with acceptance criteria, flows, mode and reason, required checks) and run `mis approve plan` **as its own Bash command** — never chained with other commands (a refused chain also drops the other commands, e.g. a review you meant to record). With questions on or the guard on, the guard's dialog shows the user a confirmation; their confirmation is the approval (if they decline, do not run it again: ask what to change). With questions and the guard both off (the default; the settings are the user's: never change them on your own) nothing asks: after showing the plan, run `mis approve plan`, which records the approval with no guard question (`mis status` and the report show it); the user can still stop or change the run at any time by saying so. After approval nothing waits for the user until the report. Exception: an amended plan (`mis plan set` during execution) goes back to approval once; an unattended run does not record that approval itself, so run `mis approve plan`. `mis` refuses if a HIGH ambiguity is open or the critic review is missing/blocking. Quick without risk flags skips this step. In an unattended run (`mis start --unattended`; `mis status` shows `Unattended:`) show the plan the same way, then go on with `mis task <id> start` or `mis worktree add <id>` instead of `mis approve plan` (it would ask the user, who is away, unless the guard and questions are both off; in every state the unattended run records its own approval): it records the approval once the gates pass, and a refusal names the gate to fix (plan-critic review, product review, design note, an open HIGH question); fix it and run it again. Exception: an amended plan (`mis plan set` during execution) goes back to approval once; an unattended run does not record that approval itself, so run `mis approve plan`.
5b. **parallel** (optional, independent tasks; a fast run always uses it when `mis parallel plan` gives a wave of 2 or more tasks) — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/parallel.md`
6. **implement** each task — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/implement.md`; when a check or task fails, **debug** — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/debug.md`
6b. **simplify** — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/simplify.md`
6c. **ship, part A** (Full, or when the user wants to ship) — docs and changelog edits from `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/ship.md` steps 1-2, **before** verify, so the final verdict covers them.
7. **verify** — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/verify.md`
7b. **qa** — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/qa.md`
8. **review** — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/review.md`
9. **report**: `mis verdict`, then `mis report`. Tell the user, briefly:
   - the verdict, quoted from `mis`, and its reasons;
   - tasks done / not done / blocked;
   - changed files and features;
   - checks run with real results, and what could not be verified and why;
   - evidence invalidated by later changes (stale);
   - decisions the user still has to make;
   - how to run and check the result;
   - the report path (`docs/make-it-ship/<run>/report.md`).
   If the verdict is FAILED or PARTIAL and the cause is fixable within the approved plan, fix it (back to step 6) before reporting; otherwise report honestly.
   The run's last message ends with one line telling the user to start the next task after `/compact` (keeps a summary) or `/clear` (starts fresh), so each call reads less context: this report, or, when ship part B or retro runs after it, the last of their messages.

**ship, part B** (on request, or Full) — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/ship.md` steps 3-5 (`mis ship`, commits, finish the branch), after the report; no file edits then. **retro / learn** (Full) — `${CLAUDE_PLUGIN_ROOT}/skills/run/phases/retro.md`.

If something outside your control stops progress (missing tool, hardware, credentials), run `mis block "<one-sentence reason>"`, then `mis report`, and tell the user what they need to do.
