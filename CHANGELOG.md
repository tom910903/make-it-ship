# Changelog

Each version is tagged `v<version>` on the commit that set it (`v0.9.0`: the release head).

## 1.3.0 — 2026-11-27
- The guard reads `$'…'` escapes, line continuations and expansions that may be empty as bash does.
  - It decodes `\xHH`, `\NNN`, `\uHHHH`, `\UHHHHHHHH` and `\cX` in `$'…'` (a NUL ends the word), and it joins a backslash-newline outside quotes or inside double quotes.
  - So `git $'\x70ush' --force origin main` is denied like its plain spelling, and so is a `git push --force origin main` split inside a word by a line continuation.
  - In a run, `mis $'\x61pprove' plan` and a `node …/mis.mjs approve plan` split by a line continuation ask for plan approval, even with the guard off.
  - A continued command now decides like the joined command, so a few continued forms that asked before are allowed like their plain spelling: a `cd … &&` followed by a line continuation and `timeout 300 node …/mis.mjs check unit`, and continued approval forms outside a run.
- When the guard looks for a force push to `main` or `master`, it drops an expansion that may be empty in two places: before the program, and between `git` and its subcommand.
  - So `${DRY_RUN:+echo} git push --force origin main`, `$UNSET git push --force origin main`, `git ${E:-} push --force origin main` and `git $(true) push --force origin main` are denied.
  - It never drops a refspec, and dry-run idioms such as `X=echo; $X git push …`, `DRY_RUN=1; ${DRY_RUN:+echo} git push …` and `${X:-echo} git push …` stay allowed.
- The run-state deny also covers:
  - `builtin cd` and `builtin pushd` into the state directory;
  - the value of an option word `--x=value` of `cp`, `mv`, `ln`, `rsync` or `install`, such as `cp --target-directory=…`, except rsync's `--exclude`, `--include`, `--filter`, `--exclude-from`, `--include-from` and `--files-from`;
  - `install`;
  - `find` with `-delete`, `-exec rm` or `-execdir rm` from a starting point in the run state, also after `-E`, `-x`, `-O3`, `-D` or `-f`.
- The guard's denies stop careless mistakes, not deliberate disguises. These stay out of scope: tmux editing keys and shell history in `mis tty`, decoy `cd` sequences, `cd -`, `CDPATH` or `HOME` tricks, and array contents.
- New memory store keys for repositories without a remote:
  - A bare repository is keyed by its own directory. A container layout's root, whose `.git` file points at a bare `.bare`, is keyed by the `.bare` directory and takes its name.
  - A submodule is keyed by its own checkout (git's `core.worktree`).
  - Each of these starts a new store. Records made before stay under the earlier key (the parent folder's, or the shared `modules` folder's), and `mis memory projects` and `mis memory search <words> --all` show them.
  - Where claude-mem's database exists, SessionStart runs the claude-mem import once more in each repository or submodule whose key changed, unless `memory.importClaudeMem` is false. The import matches rows by the repository's own folder names.
- Left for later:
  - A linked worktree of a bare repository without a remote keeps the parent folder's key, so the two use different stores.
  - With a remote, the first memory use in a linked worktree of a bare repository still moves the parent folder's store.
- Fixed: a crafted run-state path of a few hundred KB no longer runs the guard past the hook's 15 s limit. It decides in milliseconds; before, it took 25–74 s.
- Fixed: from a cwd reached through a directory link inside a repository, memory and `mis browse` use the repository's own store and browser daemon, as from the real directory.
  - Without a remote, memory used the store of the folder above the repository.
  - Memories recorded that way with 1.2.0 or earlier stay under that folder's key, and `mis memory search <words> --all` finds them.
- Fixed: with a remote, the first memory use no longer moves another folder's store into its own and deletes it.
  - A bare repository took the parent folder's store.
  - A submodule took the other submodules' records.
  - A cwd reached through a directory link took the store of the folder above the repository.
  - Records already moved that way stay in the store they were moved to.
- Fixed: names every JavaScript object inherits (`toString`, `constructor`, `__proto__`) are unknown names to these commands:
  - `mis help`;
  - `mis ios` and `mis android`, with their `mint` and `tokens revoke`;
  - `mis ask` and `mis benchmark-models`;
  - `mis check`, which crashed and left a running marker;
  - `mis bench`;
  - `mis config get|set`;
  - `mis style default`, which erased the default style;
  - `mis mcp-setup add`, while `mis mcp-setup list` shows servers registered under those names;
  - `mis interview add` impacts;
  - required checks in `.make-it-ship.json`;
  - `mis worktree add|merge`, where merge ran git on an undefined path;
  - `mis browse` commands, where `mis browse constructor` returned the browser object;
  - `press` keys and modifiers, `snapshot -H` colors and `cookie-import-browser`;
  - `mis pdf --page-size`;
  - `mis design search --domain`;
  - the first line of a diagram in `mis diagram`, `mis doc`, `mis pdf` and `mis slides`.
- Fixed: a hook's session write no longer undoes a field another hook wrote in between.
  - The Stop reminder for a run with no current check ends after its second time, even while background agents run tools.
  - Concurrent hooks no longer lose each other's edit, read and failure counts.
  - Without a lock, a write that lands between a hook's fresh read and its rename can still be lost.

## 1.2.0 — 2026-11-26
- Screens get a light design step: in Standard, a plan that builds or changes screens (`ui: true`, which a `## UI` section in a plan document sets) is approved only after a design note for the current plan gives the brief from `mis design search`, the platform rules (`--stack`) and the 3D decision as `BRIEF:`, `STACK:` and `3D:` lines (`mis note design -`). In Standard and Full, screen tasks go to the `designer` agent, and a prompt with a UI word gets a short hint.
- UI runs must pass the accessibility and layout checks: in Standard and Full, a plan with `ui: true` requires `qa-a11y` and `qa-layout` when they are defined, and on a web surface even before (`mis qa detect` proposes them, and `mis ship` lists them until they pass). `mis browse a11y` exits 1 on a violation at that level or worse (`--fail-on <level>`, serious by default) and `mis browse layout-check` on horizontal overflow or cut-off text (small targets, small text and `--stress` results are only listed), and `mis verdict` and `mis report` warn when UI files change under a plan without `ui: true`.
- Unattended runs: `mis start --unattended` is for a run you will not be there to confirm. The run records its own plan approval once the plan's gates pass (with the guard on, `mis start --unattended` asks you once first), and `mis status`, the report and the status line show that the run is unattended.
- `mis doctor` warns (`plugin-updates`) when Claude Code skips plugin auto-updates because its own updater is off, and names the fix.
- Status line: a `run` part places the `MIS ▸` segment on any row of a custom list (`mis hud set`), and the `full` preset shows every part but `run` in five themed rows: repository, model and usage, session, time and cost, activity.
- The guard is a setting, off by default (`mis setup guard on|off`, or `mis config set guard on|off`), and plan approval is a second one, on by default (`mis setup plan-approval on|off`, or `mis config set planApproval on|off`). By default Make It Ship asks you only to approve the plan, and other confirmations (push, installs, deploys, sending data out, destructive commands) follow Claude Code's own permission settings; `mis setup guard on` adds the guard's own questions before them. In both states the guard denies a force push to `main`/`master`, writing run state by hand and file-tool edits outside a `mis freeze`.
- With the guard on, edits under `docs/make-it-ship/plans/` and `docs/make-it-ship/specs/` during a run are no longer asked about as outside the plan's files.
- After plan approval nothing waits for you: a task at its retry limit stays `FAILED` and the run goes on with the other tasks (`mis approve continue <id>` grants it one more attempt before the report), a run past its runtime limit extends it itself, and only `mis block`, for something only you can provide such as credentials, stops a run.
- A failing `mis check` names up to ten failing tests from node:test's output (its spec summary or TAP), and `mis status` and the report show them; `mis retro` lists the tasks that hit the retry limit; `mis status` says whether the guard and plan approval are on (its `Guard:` line).
- `docs/manual-checks.md` matches 1.2.0's defaults and has a Korean version, `docs/manual-checks.ko.md`.
- Fixed: a guard question no longer hides a deny later in the same command or in a stored command; the deny wins.
- Fixed: a guard error, an inherited name such as `toString`, or a long or crafted command no longer drops the deny of a plain force push to `main`/`master` or run-state write: the hook decides within its time limit, and a long chain of shell builtins no longer crashes the guard.
- Fixed: `mis detach` runs the program the guard reads: where `caffeinate` wraps the job (macOS), a job starting with `--` or an option such as `-t 5` no longer reaches `caffeinate`'s own options.
- Fixed: a bare repository's run state is protected, and run-state paths are found through links, another letter case and `../`, as Claude Code and git see them.
- Fixed: `mis` treats a name every JavaScript object inherits, such as `toString` or `constructor`, as an unknown command (it prints the usage) instead of running the inherited function.

## 1.1.0 — 2026-11-16
- Design starts from current references, on every platform the plan targets (web, desktop, iOS, Android): the design phase reads the platform's current guidelines (Apple Human Interface Guidelines, Material Design, Fluent), searches the web for the category with generic terms only (never company or product details), and writes `design/references.md` with each URL, a screenshot, what to borrow and what to avoid, and the trends seen with their sources.
- 3D and motion: when a scene earns its place, `DESIGN.md` gets a "3D and motion" section with the library for the platform (three.js or React Three Fiber, RealityKit, Filament or SceneView, a GL or Vulkan view, ...), a frame-rate and size budget, a still frame under each platform's reduced-motion setting (`prefers-reduced-motion`, `accessibilityReduceMotion`, `ValueAnimator.areAnimatorsEnabled()`, `UISettings.AnimationsEnabled`, ...) and a fallback without 3D. The designer agent and QA follow it; QA says BLOCKED where nothing here can measure (no GPU, frame rate without a real iOS device, a desktop OS not at hand).
- `mis frames <a.png> <b.png> [--clip x,y,w,h]`: whether an area of two screenshots from any platform is drawn and whether it moves.
- `mis browse webgl [sel] [--frames N] [--reduced-motion]`: WebGL status and renderer from the browser's GPU report (nothing is created in the page), each canvas drawn and moving, the frame rate; `--reduced-motion` reloads with the preference and checks the scene stops. Without WebGL the result says so instead of reporting a blank canvas; where Chrome draws WebGL only in software (no GPU, as on Linux), it says that too, and the frame rate is not taken as a GPU's.
- Android: `mis android gfx <package> [--reset]` gives UI jank and the frame rate of each surface the app presents (where GL and Vulkan scenes and Chrome pages draw, which `dumpsys gfxinfo` does not see); `mis android reduced-motion on|off|status` switches Android's Remove animations, which apps and Chrome pages receive, and `off` puts back the previous values.
- Design knowledge: `mis design search "<product, audience, platform>"` gives a first brief from the ui-ux-pro-max data (vendored, MIT): style, decision rules and anti-patterns, palette, type pairing and UX rules; `--stack` gives a platform's rules (web frameworks, SwiftUI, Jetpack Compose, Flutter, React Native, WinUI, WPF, Avalonia, three.js and more). The design phase and the designer agent use it.
- `mis design copy-lint <file…>`: copy that reads as machine-written (taste-skill's word and phrase lists), in any text file.
- `mis browse a11y [sel] [--all]`: axe-core 4.14 (vendored, MPL-2.0) WCAG A/AA violations with their criteria and elements. `mis browse layout-check [--widths …] [--stress]`: horizontal overflow and its cause, cut-off text, touch targets under 24px and text under 12px at five widths, and again with long texts put in. QA uses both.

## 1.0.1 — 2026-11-13
- Updates arrive by themselves: `mis setup` on a marketplace install also turns on Claude Code's auto-update for its marketplace (`autoUpdate` under `extraKnownMarketplaces`; off by default for a GitHub marketplace).
- After an update, session start points the status line and the CLAUDE.md block at the new version folder, with backups, so the status line no longer breaks when the old folder goes. Only our own entries, and only to a newer version.

## 1.0.0 — 2026-11-13
- The repository keeps only what the plugin needs to run. The specs, design records, development logs, milestone reports, the comparison experiment and the demo repositories were removed; git history and the `v0.9.0` tag keep them. An install shrinks from about 12 MB to about 3 MB.
- `mis gain` no longer shows the benchmark against the original plugins: its results were part of the removed experiment.
- `docs/manual-checks.md`: what only a person can check before a release (permission dialogs, the status line on screen, install and update, real iOS and Android devices, other models), with the last recorded result of each.
- Version history moves to this file. Test titles and file names no longer carry development-stage labels, and the docs test also checks the commands that `docs/manual-checks.md` names.

## 0.9.0 — 2026-11-13
- HUD presets `minimal`, `focused` (default: two rows plus a row per running subagent) and `full`. A user's choice is kept as changes on top of the preset (`statusLine.preset`, `add`, `remove`), so parts a later version adds to the preset still show; `mis hud set` makes a fixed custom list (a 0.8.0 `statusLine.items` list keeps working as one).
- `mis hud preset|add|remove|set|reset|preview`; `mis hud` returns the groups and a preview of each preset rendered from the last status line input. `/make-it-ship:hud` walks through preset, then parts by group.
- Parts from the OMC HUD: `repo`, `git` (`+staged !modified ?untracked ⇡ahead ⇣behind`), `prompt` (time since the last prompt), `skill`, `calls` (`🔧 🤖 ⚡`), `bg` (background tasks until their completion notice), `apikey` (source only, never the key), `agents-list`; `duration` gets a session-health color and `think` follows the latest reply.
- `git status` is cached for 5 seconds (a minute when it took over 500 ms); the transcript is read in chunks, at most 32 MB per refresh.
- Fixed: item and preset names such as `toString` were accepted.

## 0.8.0 — 2026-11-13
- The HUD shows every field Claude Code passes to the status line: effort, thinking, fast mode, PR and review state, spend limit, cost, lines added/removed, session time, prompt cache, worktree, session and agent name, vim mode and output style. `ctx` reads `context_window` first.
- `mis hud` and `/make-it-ship:hud` choose the parts and their order (`statusLine.items`; `br` starts a new row).

## 0.7.0 — 2026-11-10
- One global memory store (`~/.make-it-ship/memory`, a project is its git remote), search across projects, and a one-time import of claude-mem history.

## 0.6.0 — 2026-11-10
- claude-mem absorbed: an observation per tool call, `mis memory` and the `memory_search` tool, per-turn summaries, and recent memories at session start.

## 0.5.0 — 2026-11-10
- `/make-it-ship:brainstorm` on its own; a design can be handed on as a slide deck.

## 0.4.0 — 2026-11-04
- Visuals: `mis chart`, more `mis diagram` kinds (subgraph, sequence, class, ER, state), `mis doc` (markdown with mermaid to HTML/PDF, en/ko pairs) and `mis slides`.

## 0.3.3 — 2026-10-30
- HUD gauges: `ctx`, `5h` and `7d` as 10-cell bars with the time to reset, yellow from 70% and red from 85%; colors off with `NO_COLOR`.

## 0.3.2 — 2026-10-30
- `mis init` no longer offers the HUD when one is set; headless Chrome no longer throttles background tabs; test fixes.

## 0.3.1 — 2026-10-30
- Fixed: the SubagentStop hook logged an error outside git repositories.

## 0.3.0 — 2026-10-30
- `master` became the development line and the default branch. The `.ai/` layout, Android devices and emulators (`mis android`), a review after the report reopens the run, and plan usage (5h/7d) in the HUD. The MCP server reports the `plugin.json` version.

## 0.2.0 — 2026-10-22
- First release: the run workflow (plan, approval, checks with recorded evidence, reviews, verdict and report), the guard, always-on hooks, the MCP tool server, the built-in browser, teams, and the absorbed oh-my-claudecode, Superpowers, Ponytail and gstack workflows.

## 0.1.0 — 2026-10-19
- Initial scaffold.

## Earlier tags
Until 2026-11-13 the repository had milestone tags instead of version tags; they were removed. Their commits: `m1-verified` a9862cb, `m2-verified` a54d31a, `m3-verified` 60d1940, `m4-verified` bb945b3, `m5-verified` be21dd8, `m6-verified` 21799f0, `m7-verified` 3483577, `m8-verified` and `m9-verified` 0c5b755, `m10-verified` 215ffca.
