English | [한국어](README.ko.md)

# Make It Ship

**From an idea to verified code, with a verdict you can trust.**

![version 1.9.1](https://img.shields.io/badge/version-1.9.1-blue) ![tests node:test](https://img.shields.io/badge/tests-node%3Atest-green) ![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-orange) ![no dependencies](https://img.shields.io/badge/dependencies-none-lightgrey)

Make It Ship is a Claude Code plugin that takes an idea, a requirements `.md` or an issue in your git repository and runs it through planning, implementation, **real** verification and review. It ends with one of four verdicts: `VERIFIED`, `PARTIAL`, `BLOCKED` or `FAILED`. The model never picks the verdict. `mis check` runs your project's own test and build commands and records the exit code for the exact code state; `mis verdict` applies fixed rules to that evidence. By default Make It Ship asks you only before what leaves the machine (a push, a PR, a release or tag push, a deploy, content sent to a service outside the ones your company allows) or is hard to undo (discarding work or a branch, `git reset --hard`, `git clean -f`, `git checkout .`, deleting outside the repository, a force push), and not even then when you directly asked for that action in the conversation. Everywhere else the agent takes the recommended default, records it (the report lists these decisions) and goes on, and the plan is approved with no question; `mis setup questions on` turns the questions back on. Claude Code's own permission settings decide each tool call, except that the plugin approves its own safe `mis` commands at the prompt, and `mis setup guard on` adds Make It Ship's own questions before risky actions; its PreToolUse hook (the guard) denies a few careless mistakes either way. After approval nothing waits for you: only `mis block`, for something only you can provide, stops the run.

```
plan ──▶ approve ──▶ implement ──▶ verify ──▶ review ──▶ verdict + report
(questions,  (you)      (test-first)   (mis check)  (read-only     (mis verdict,
 mode, critic)                                       reviewers)     fixed rules)
```

## Quick start

Requirements: Claude Code with plugin support (macOS or Linux), Node.js 22+, a git repository. No runtime dependencies, no build step.

```sh
claude plugin marketplace add tom910903/make-it-ship
claude plugin install make-it-ship@make-it-ship
```

The repository is private, so your machine needs git access to `github.com/tom910903/make-it-ship` (an SSH key, or HTTPS through `gh auth setup-git`). Then start `claude` inside your repository and hand it one sentence:

```
/make-it-ship:run Fix the bug where a failed login shows no error message
```

On the first run it detects your test and build commands and drafts `.make-it-ship.json`: with questions on you confirm it before it is written, and with questions off (the default) the agent writes it and says so. Check it either way, because this file decides what must pass. `/make-it-ship:setup doctor` checks the installation, `/make-it-ship:status` shows progress, and `/make-it-ship:help` lists everything.

- **One repository only:** add `--scope project` to both commands, run inside that repository.
- **Update:** automatic once `mis setup --write` has turned on auto-update for the marketplace (Claude Code updates it in the background; the next session uses the new version). When Claude Code's own updater is off, it skips plugin updates too; `mis doctor` warns about that (`plugin-updates`) and names the fix. By hand: `claude plugin marketplace update make-it-ship`, then `claude plugin update make-it-ship@make-it-ship`, then restart. A release reaches users only when `version` in `.claude-plugin/plugin.json` changes.
- **Remove:** `claude plugin uninstall make-it-ship@make-it-ship`, `claude plugin marketplace remove make-it-ship`, then `rm -rf ~/.claude/plugins/cache/make-it-ship` (uninstall leaves this copy behind).
- **Try a clone for one session:** `claude --plugin-dir ~/make-it-ship` after `git clone git@github.com:tom910903/make-it-ship.git ~/make-it-ship`; update it with `git -C ~/make-it-ship pull`.

## See it work

Real output from driving `mis` by hand on a small demo repository (an "add `slugify`" request), with the plan still awaiting approval: the `unit` check passed, but the task was not done and no reviews were recorded yet. `mis verdict` refuses to call that done:

```json
{
  "verdict": "PARTIAL",
  "reasons": [
    "task T1 is TODO",
    "spec review missing for current code",
    "quality review missing for current code"
  ],
  "checks": { "unit": "PASS" },
  "treeHash": "13ab940ff8af4b782357ffb43463943d9727b283",
  "changedManifests": [],
  "state": "AWAITING_APPROVAL"
}
```

The report goes to `docs/make-it-ship/<run>/report.md`. Its template (`templates/report.md`) is written in Korean; the same run produced:

```
> **판정: PARTIAL** — 배포 준비 완료 아님
> 판정은 `mis verdict`가 규칙으로 계산했다. 모델이 정한 값이 아니다.

## 4. 수행한 검증과 실제 결과 (기계 검증)
| ID | check | 명령(argv) | exit | 기록 당시 | 현재 코드 기준 | 종료 시각 |
| E1 | unit | `npm test` | 0 | PASS | PASS | 2026-10-21T23:31:30.085Z |

## 6. 검증하지 못한 영역과 이유
- task T1 is TODO
- spec review missing for current code
```

The report's ten sections cover the goal, task status, changed files, real check results, reviews, what could not be verified and why, evidence invalidated by later changes, decisions left to you, how to run the result, and intentional shortcuts. Each section says whether it is machine-verified or model judgment. The run's last message in the conversation ends with one line suggesting you start the next task after `/compact` (keeps a summary) or `/clear` (starts fresh), so each call reads less context.

## How it works

**Verdict rules.** `mis verdict` applies these in order; the first match wins.

| Verdict | Meaning | Common reasons | What to do |
|---|---|---|---|
| `BLOCKED` | could not verify | the run is blocked (`mis block`: a missing tool or credentials), or a required check could not run and none failed | fix the reason, then `/make-it-ship:resume` |
| `FAILED` | verified, and it fails | a required check failed, or a review has blocking issues | read the failure log in the report |
| `PARTIAL` | nothing failed, but evidence is missing | stale or missing checks, a missing review, unfinished tasks or unmerged task worktrees, a missing design review for a ui plan, no user flows named in a plan that needs them, planned flows the `qa-flow` check did not report, an unanswered HIGH question, a dependency change without `mis note dep`, an unapproved config change, no required checks defined | work through the reasons in the report |
| `VERIFIED` | required checks pass, required reviews exist, every task is done | — | run it as the report describes |

Quick mode requires `required.quick`; Standard and Full require `required.standard` plus every `qa-*` check, except that `qa-a11y` and `qa-layout` (accessibility and layout) are required only for a plan that builds or changes screens (`ui: true`; when `mis qa detect` finds a web surface, even before they are defined) or when `required.standard` (in Full also `required.full`) names them. Reviews: quality (Quick), spec and quality (Standard, Full), plus security when risk flags (auth, payment, PII, migration, security) are set, and plus design (the `design-reviewer`) for a ui plan in Standard and Full. `qa-flow` is also required in Standard and Full when the plan needs flows (`ui: true`, or a web, CLI, iOS or Android surface) and they are not `none`. Evidence recorded before the code or config changed becomes `STALE`. Run state lives in `.git/make-it-ship/`, so it is never committed.

**The guard.** It is off by default; `mis setup guard on` (or `mis config set guard on`) turns it on, and `mis setup guard` shows which it is. **On:** while a run is active it asks before plan approval, `git push`, PR creation, package installs, config changes and external MCP writes; destructive commands (`git reset --hard`, `git clean -f`, `git checkout .`, force push, recursive delete outside the repo, database `DROP`/`TRUNCATE`, `kubectl delete`, `docker system prune`), calls to other model services and `mis launch` without permission prompts are asked about **at any time**, run or not. **Off:** the guard asks only about plan approval while questions is on (below) and leaves every other confirmation to Claude Code's own permission settings: push, installs, sending repository content to other services, destructive commands and `mis launch` without permission prompts are not asked about by the guard; the agent itself asks before what leaves the machine or is hard to undo, unless you directly asked for that action in the conversation, and approvals are recorded with no guard question (`mis approve plan` only when questions is off too), which `mis status` (`Guard:`) and the report (section 8) show. **Questions** (`questions`) is a setting of its own, off by default: off, where a phase would ask, offer or let you pick, the agent takes the recommended default, records it and goes on (report section 8 lists these decisions), and with the guard off `mis approve plan` runs with no question. `mis setup questions on` (or `mis config set questions on`) turns it on, so that the agent asks where a phase says to ask and `mis approve plan` asks you during a run even with the guard off, and `mis setup questions` shows which it is; turning it off asks (with the guard off, only during a run), and any value but `"off"` counts as on. A `"planApproval"` that an earlier version wrote still counts while `questions` is not set (`"off"` as off, `"on"` as on), and `mis setup plan-approval` is the old name of `mis setup questions`. **Either way** force-pushing to `main`/`master`, editing run state by hand, writing a file named `.git` or `commondir` (it points git and `mis` at another git directory) and edits outside a `mis freeze` made with Write, Edit, MultiEdit, NotebookEdit or the plugin's own rewriters (`ast_grep_replace`, `lsp_rename`, `lsp_code_action_resolve`) are denied (shell commands and other MCP tools are not checked against it), and team workers keep every question, which blocks them because print mode cannot show it. Turning the guard off while it is on asks; turning it on never does. A `~/.make-it-ship/config.json` that cannot be read counts as on (`mis doctor` warns). The denies and questions stop careless mistakes, not deliberate disguises (commands built to slip past the guard); Claude Code's permission settings and sandbox are the place for that.

**What still asks.** With the default settings: what leaves the machine or is hard to undo (above; the services your company allows are those your user and organization instructions name), unless you directly asked for that action; a game request that asks for neither 3D nor 2D (`game-3d`); Claude Code's own permission prompts; setup, uninstall and the other commands that change files outside the repository (`mis setup --write`, `mis uninstall --yes`, …); skill trust; self-improve proposals; login, CAPTCHA or MFA handoffs; importing browser cookies (the macOS Keychain dialog); real-device manual checks; the offer to save a lasting instruction; deploy setup's confirmations and a rollback after a failed deploy; `mis approve continue`, which stays your call; loop pauses and `mis block`. Team workers keep every guard question. With questions on, each phase's questions and the plan approval come back; with the guard on, its questions do. The [reference](docs/reference.md#what-still-asks) names when each applies.

**MCP tools.** A bundled MCP server adds memory (`notepad_*`, `project_memory_*`, `state_*`), knowledge (`wiki_*`, `session_search`, `memory_search`, `trace_timeline`), code intelligence (`lsp_*`, `ast_grep_*`, `python_repl`, using tools already installed) and skill loading. They appear as `mcp__plugin_make-it-ship_mis__<name>`.

**Built-in browser.** `mis browse` drives a Chrome, Chromium or Edge already on the machine, headless, through the DevTools Protocol. No Playwright, nothing installed; with no browser it reports `BLOCKED`. `mis browse start --local-only` starts a browser that can reach only this machine (localhost, `127.0.0.1`, `[::1]`); only there do file uploads run without `--remote`. With the guard on, `--remote` uploads and credential commands (cookies, headers, downloads, …) always ask; with it off nothing asks, and the agent uploads only when you asked for it.

All details: [docs/reference.md](docs/reference.md).

## How to use

Claude runs the `mis …` commands for you; you type the prompt.

**1. Fix a bug**
```
/make-it-ship:run Setting a cart quantity to 0 makes the total NaN. Fix it.
```
It finds the code involved and picks **Quick** mode for a small low-risk fix (no plan approval without risk flags). It writes a failing test first and records the root cause before the fix. Code touching auth, payment, personal data, migrations or security is raised to Standard and gets a security review.

**2. Add a feature (Standard, with approval)**
```
/make-it-ship:run Implement docs/feature-request.md
```
It records a default for each question the code cannot answer (with questions on, it asks them, one at a time), then writes a plan that the critic agent reviews. The agent shows you the plan. With questions and the guard both off (the default) it goes on with no question, and the approval is recorded with no guard question, which `mis status` and the report show. With questions on (`mis setup questions on`) or the guard on, **you approve** the goal, tasks, acceptance criteria and required checks in the guard's question; nothing is built before that, and declining stops the run. Either way you can stop or change the run at any time by saying so. Each task is test-first; with 3+ tasks each gets a fresh subagent. In Standard and Full a task that builds or changes screens goes to the `designer` agent whatever the number of tasks; in Quick the session builds screens itself. After all tasks the reviewers check the whole change once; after each round of fixes, fresh reviewers check only the fixes (a delta review), until a round leaves no blocking or major finding to fix. Add "and prepare a PR" to ship; with the guard on, push and PR creation still ask, and with it off that request is your go-ahead. `/make-it-ship:plan` plans now and builds later.

**3. You only have an idea**
```
/make-it-ship:interview I want a tool that summarizes our meeting notes and posts them to Slack
```
No code changes. With questions on, one question at a time, each with a restatement, a recommendation and 2–4 options; with questions off (the default) it takes the recommended answer to each and lists it among the spec's assumptions, so turn questions on (`mis setup questions on`) to be interviewed. The result is a spec in `docs/make-it-ship/specs/` with testable acceptance criteria. A bare "just build it" starts this interview instead of building.

**4. Review only**
```
/make-it-ship:review
```
Read-only reviewers check the working-tree changes; each finding has a severity and evidence. "audit the whole repo" reviews everything, report only.

**5. Resume, check status**
```
/make-it-ship:resume
```
It summarizes where the run stopped, what changed since, which checks are now `STALE` and what waits for you. After plan approval nothing waits for you: an ambiguity found while building takes the safe default and is recorded, a task that hits its retry limit stays `FAILED` and the run goes on with the other tasks (the report lists it; `mis approve continue <id>` grants it one more attempt before the report, if you want one), a run past its runtime limit extends it itself, and only `mis block`, for something only you can provide such as credentials, stops the run. The one exception is an amended plan (`mis plan set` during execution), which goes back to approval once: with questions or the guard on, `mis approve plan` asks you again, and until it approves the amended plan the verdict stays `PARTIAL`. `/make-it-ship:status` shows phase, tasks, checks, reviews and the current verdict.

**6. Browser QA (local-only)**
```
/make-it-ship:qa Check the sign-up page at http://localhost:3000 in local-only mode, including the profile photo upload
```
Headless screenshots and console errors from your installed browser. In local-only mode the upload runs without `--remote` or a question; in a normal browser it needs `--remote`, because the file could leave the machine, and with the guard on it asks first (with it off nothing asks, so the agent uploads only when you asked for it).

## Reference

### Slash skills

| Area | Skills |
|---|---|
| Main flow | `/make-it-ship:run`, `/make-it-ship:status`, `/make-it-ship:resume`, `/make-it-ship:cancel` |
| Single phases | `/make-it-ship:plan`, `/make-it-ship:interview`, `/make-it-ship:brainstorm` (design options, optional slide deck), `/make-it-ship:plan-review`, `/make-it-ship:review`, `/make-it-ship:debug`, `/make-it-ship:qa`, `/make-it-ship:ship`, `/make-it-ship:retro` |
| Always on | `/make-it-ship:loop`, `/make-it-ship:style`, `/make-it-ship:hud`, `/make-it-ship:browse` |
| Teams | `/make-it-ship:team`, `/make-it-ship:session` |
| Skills | `/make-it-ship:skill`, `/make-it-ship:skillify`, `/make-it-ship:writing-skills` |
| Setup and help | `/make-it-ship:setup`, `/make-it-ship:help`, `/make-it-ship:reference` |
| Outside services (ask first only when the guard is on) | `/make-it-ship:ask`, `/make-it-ship:research`, `/make-it-ship:deploy`, `/make-it-ship:ops`, `/make-it-ship:ios`, `/make-it-ship:android`, `/make-it-ship:telemetry`, `/make-it-ship:gbrain`, `/make-it-ship:design-images`, `/make-it-ship:pair-agent`, `/make-it-ship:writer-memory` |

### Key `mis` commands

`mis` is the plugin's `scripts/mis.mjs`; the skills call it for you by its absolute path, `node "<plugin root>/scripts/mis.mjs" …`, the only form that is auto-approved. `mis help commands` prints all 90 from the code.

| Command | What it does |
|---|---|
| `mis doctor` / `mis init [--write]` | check the environment / propose `.make-it-ship.json` |
| `mis start --input <file\|text>` | start a run |
| `mis check <name>` | run one configured check and record the evidence |
| `mis verdict` / `mis report` | compute the verdict / write the report |
| `mis status` / `mis resume` | show / continue the current run |
| `mis layout [--json] \| write` | show layout violations / write `.ai/` skeletons and AGENTS.md |
| `mis browse <command>` | built-in headless browser |
| `mis bench <check> --runs N` | performance; +20% is WARN, +50% REGRESSION |
| `mis learn add\|list\|search` | project learnings |
| `mis tokens [--run] [--session]` | token use from local transcripts (weighted; read-only, nothing sent) |
| `mis status --counts` | the record checks' fields only, under 4 KB |
| `mis second-opinion detect` | find codex/gemini CLIs for a second opinion (sending code asks first when the guard is on; with it off, only when you ask) |
| `mis help [topic]` | commands, skills, agents, keywords, styles, MCP tools, hooks |

### Always on

Installing the plugin is enough. Every session gets the working discipline (an unclear request read the likeliest way and said in one line, or asked about with questions on; test first; root cause before fixes; verify before claiming done), a coding style level (`/make-it-ship:style off|lite|full|ultra`), the guard, a status line (`/make-it-ship:hud` picks a preset: `minimal`, `focused` (the default) or `full`, which shows every part in five themed rows: repository, model and usage, session, time and cost, activity), memory across sessions and auto-allow for plain read-only Bash inside the repository and for the plugin's own safe `mis` commands. `mis check`, `mis bench` and `mis worktree add|merge` are among them and run the project's own code with no dialog (its checks, the tests and scripts they call, its git hooks): in a repository you do not trust, read its `.make-it-ship.json` first, or keep the dialog with a permissions ask rule such as `Bash(node "<path>/mis.mjs" check:*)` ([which commands, and what else keeps the dialog](docs/reference.md)). Keywords in a prompt route to skills: `ralph` (persistent loop, only as a prefix such as "ralph: …"), `autopilot`, `ulw`, `ralplan`, `deep interview`, `deslop`, `tdd`, `code review`, `security review`, `ultrathink`, `ccg` (asks first when the guard is on), `office hours`, `cso`, `cancelomc`; Korean and Japanese forms work too. Check a prompt with `mis test-prompt "<text>"`.

### Planning, review, design, docs and release inside the flow

`/make-it-ship:run` brings in office hours, brainstorming, plan reviews (CEO, design, DX, eng), design boards, parallel tracers, audits, version bumps and secret scans at the phase where they fit; you do not call them separately. With `mis start --fast` a run puts independent tasks in parallel worktrees without asking and commits your uncommitted changes itself first (a local WIP commit that `mis worktree unwip` takes off). With a coding agent connected (`codex`, `gemini` or a local model), model failover hands implementation tasks to it when your Claude usage runs out or a task is easy (`mis setup failover`, `mis delegate`). The run skill's "Situational steps" table lists every trigger.

### Charts, diagrams, visual docs and slides

All output is self-contained SVG/HTML with dark mode, written only inside the repository, with no runtime dependencies. Sources use mermaid syntax, so GitHub renders the same file.

```sh
mis chart sales.csv --type line --x month --y revenue,cost   # also .json, or a mermaid pie / xychart-beta .mmd
mis diagram design/login.mmd    # flowchart (+ .excalidraw), sequence, class, ER, state
mis doc docs/guide.md --pdf     # ```mermaid blocks become SVG; guide.md + guide.ko.md in one call
mis slides talk.md --pdf        # Marp-style markdown: --- between slides, <!-- notes -->
```

The HTML of `mis doc`, `mis slides` and `mis pdf` carries a Content-Security-Policy: scripts, frames, forms and remote loads in a document never run, raw tags that navigate (`<meta>` refresh, `<base>`, `<link>`, `<iframe>`, `<object>`, `<form>`) show as text, and only images inside the repository are inlined (as `data:`). The `.html` of `mis chart` and `mis diagram` holds only our own escaped SVG. Outputs that are symlinks are refused. PDFs need Chrome; without it the PDF is BLOCKED and the HTML stands. `mis doc` and `mis slides` exit 1 when a mermaid block cannot be drawn (the files and the `errors` report are still written).

### Teams and sessions

`/make-it-ship:team` runs plan → exec → verify → fix on top of a normal run (only on explicit request). `mis team start <N> "<task>"` opens tmux workers on their own worktrees; `mis session create issue|pr|feature` makes an isolated worktree; `mis companion start` serves mockups with clickable choices.

### Skill authoring

Learned skills live in `.make-it-ship/skills/` or `~/.make-it-ship/skills/`. `/make-it-ship:skillify` drafts one from the session, `/make-it-ship:writing-skills` tests it first (`mis skill test`), and `mis skill trust` is needed before a project skill is offered as instructions.

### Agents

22 subagents, each with the narrowest tool allowlist: read-only `explorer`, `analyst`, `planner`, `tracer`, `architect`, `critic`, `spec-reviewer`, `quality-reviewer`, `security-reviewer`, `product-reviewer`, `design-reviewer`, `qa-tester`, `document-specialist`, `scientist`; `git-master` (commits, no push); writers `implementer`, `executor`, `debugger`, `designer`, `test-engineer`, `code-simplifier`, `writer`. Codex users: `adapters/codex/AGENTS.md` (same flow, no guard). iOS device QA uses the DEBUG-only bridge in `templates/ios-debug-bridge/`.

## Configuration

`.make-it-ship.json` in your repository:

```json
{
  "version": 1,
  "checks": { "unit": { "argv": ["npm", "test"], "timeoutSec": 600 } },
  "required": { "quick": ["unit"], "standard": ["unit"] },
  "limits": { "maxAttemptsPerTask": 2, "maxRuntimeMinutes": 120 },
  "layout": {
    "paths": ["src/**", "tests/**", "docs/**", ".ai/**", "*.md", "package.json", ".make-it-ship.json"],
    "purposes": { "src/**": "application code" },
    "docs": { "human": "docs", "ai": ".ai", "languages": ["en", "ko"] }
  }
}
```

Commands run without a shell. A command that is missing or times out counts as `BLOCKED`, never as passed. `limits` never stop the run: a task that has failed all its `maxAttemptsPerTask` attempts stays `FAILED` and the run goes on with the other tasks (the verdict names it, so it is at best `PARTIAL`; `mis approve continue <id>` grants one more attempt before the report), and past `maxRuntimeMinutes` the run extends its deadline itself, which `mis status` (`Runtime extensions:`) and the report count; a persistent loop's `--max` still ends the loop. Per-user settings: `mis config get|set` (`~/.make-it-ship/config.json`), among them `questions` (above) and the persistent loop's `loop.max` (default 20), the continues a loop gets before it stops (`mis loop start --max N` overrides it for one loop), and `loop.stallLimit` (default 3), the continues in a row without progress after which it pauses; both take a positive whole number.

### Project layout and docs

`layout` is optional; without it the feature is off. With it, files go to fixed folders and docs are split by reader:

```
.ai/              for AI, English, terse facts
  index.md        map: which file to read when
  product.md      purpose, users, scope
  structure.md    folder rules (generated part from "layout")
  tech.md         stack and commands
  conventions.md  style, forbidden things
  decisions.md    one line per decision
  modules/        one doc per directory
AGENTS.md         canonical rules + map (CLAUDE.md imports it: @AGENTS.md)
docs/             for people, one file per language: guide/x.md + guide/x.ko.md
```

- `mis init` proposes a `layout` from your top-level folders (written only with `mis init --write`; if `.make-it-ship.json` already exists, `mis init --layout --write` adds only `layout`, and during a run that config change needs `mis approve config`). With two or more `layout.docs.languages`, a planned glob over human docs (`docs/**`) is refused: list each doc and its translations. The report lists human docs changed in the run that still miss a translation (section 6; the verdict rules are unchanged).
- `mis layout` lists files outside the rules and docs missing a translation. `mis layout write` creates missing `.ai/` skeletons (never overwritten), regenerates the marked part of `.ai/structure.md`, and writes a marked section in AGENTS.md and `@AGENTS.md` in CLAUDE.md (asks first when the guard is on). `.ai/` files are read on demand, not imported.
- At plan time inside a run, `mis plan set` refuses a plan with files outside `paths` or a human doc without its translation, and says how to fix each. Changing the layout is a config change (`mis approve config`).

## FAQ

**How is this different from oh-my-claudecode, superpowers, gstack or ponytail?** It absorbs their workflows into one plugin (`THIRD_PARTY_NOTICES.md`) and adds one rule: the verdict comes from recorded check results, not from the model.

**Does it send my code anywhere?** Not by itself. Before a command that sends content to a service outside the ones your company allows (other models, deploys, telemetry, which is off by default) the agent asks you, unless you directly asked for it in the conversation, and with the guard on the guard asks too. Their skills say company policy may forbid them.

**Why is my verdict `PARTIAL` when the tests pass?** Something else is missing: a review, a task not marked done, or a check that went `STALE`. The report lists each reason.

**Can it run headless (`claude -p`)?** Yes. With questions and the guard off (the default) Make It Ship has no question to show there: the agent records its defaults and runs `mis approve plan` with no question. In `claude -p` no PermissionRequest hook runs, so nothing is auto-approved there: the commands the run needs must be allowed by your permission settings (for example `--allowedTools`). With questions on, the plan-approval question cannot be shown there, so use `mis start --unattended` (the run records the plan approval itself once the plan's gates pass) or leave questions off. With the guard on, none of its questions can be shown there, `--unattended`'s one question included, so steps that need approval stop; continue interactively with `/make-it-ship:resume`. After approval nothing waits: a task at its retry limit fails and the run goes on, the runtime limit extends itself, and since the agent cannot ask you there, it pushes, deploys or sends data out only when your prompt asked for it. The one exception is an amended plan, which goes back to approval once: an unattended run does not record that approval itself, so with questions or the guard on the run stops there too.

## Troubleshooting

- **Update shows no new version:** run `marketplace update` before `plugin update`, then restart; check that the release bumped `version`.
- **MCP tools are missing:** Claude Code does not load a plugin's MCP server under `--strict-mcp-config`.
- **`mis review add` is refused:** a review must contain exactly one `BLOCKING: <number>` line.
- **Files left after removal:** delete `~/.claude/plugins/cache/make-it-ship`; `mis uninstall --yes` removes the plugin's own user state.
- **Anything else:** `mis doctor` (or `mis doctor --fix`, `mis doctor session`).

## Docs, development, limits

- **Docs:** [docs/reference.md](docs/reference.md) (every feature in detail), [CHANGELOG.md](CHANGELOG.md) (what changed in each version), [docs/manual-checks.md](docs/manual-checks.md) (what only a person can check: dialogs, the status line on screen, install and update, devices, other models).
- **Development:**
  ```sh
  npm test                                         # node:test, no dependencies
  claude plugin validate .claude-plugin/plugin.json
  claude plugin validate .                         # marketplace manifest
  node scripts/mis.mjs capabilities --write        # after adding a command, skill, agent, MCP tool or hook
  ```
  To release, bump `version` in `.claude-plugin/plugin.json` and `package.json` and the version badge on line 7 of `README.md` and `README.ko.md`, add a `CHANGELOG.md` entry, go through the [manual checks](docs/manual-checks.md) the change touches and tag the release commit `v<version>`. Write the failing test first, never weaken, skip or delete a test to get green, and record only checks that actually ran. Runtime code has no npm dependencies: a marketplace install does not run `npm install`.
- **Limits:** the guard's denies and questions stop careless mistakes, not deliberate disguises (commands built to slip past it); for those, rely on Claude Code's permission settings and sandbox. Token budgets are not supported (plugins cannot read token usage); a retry limit is enforced instead (a task at it fails and the run goes on), and a run past its runtime limit extends it itself. For a run you will not be there to confirm, ask for an unattended run (`mis start --unattended`): the plan approval is then recorded without asking once the plan's gates pass. With the guard on, it asks you once what it pre-approves, while push, installs and every other guard question still ask; headless runs stop at approval steps, and that one question cannot be answered there either. With the guard off it gets only Claude Code's own permission dialog (the plugin never approves `--unattended` itself) and then records its plan approval itself, which is what it adds while questions is on: with questions off an attended run's plan approval asks nothing either. Either way the agent still asks before what leaves the machine or is hard to undo, unless you directly asked for that action in the conversation.
- **License:** MIT, in `LICENSE`. Bundled third-party work keeps its own license and is listed in `THIRD_PARTY_NOTICES.md`.
