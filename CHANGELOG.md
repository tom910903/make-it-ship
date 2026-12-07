# Changelog

Each version is tagged `v<version>` on the commit that set it (`v0.9.0`: the release head).

## 1.4.1 — 2026-12-07
- A run no longer reviews each delegated task on its own. A fresh `implementer` (for a task that builds or changes screens, a `designer`) still takes each delegated task, and the session marks it done once the agent reports DONE or DONE_WITH_CONCERNS, the task's `mis check` passed and its acceptance criteria are met; a task with an unmet criterion goes to a new agent with what is missing. An `implementer` given no worktree leaves `mis task` and commits to the session, as a `designer` already did.
- After all tasks the review phase reviews the whole change once per required kind (quality in Quick, spec and quality in Standard and Full, and security too with any risk flag, as before). After each round of fixes a new reviewer of each required kind does a delta review, never a resumed one: its brief gives the `git diff` command between the tree hash of the previous review of that kind and that of the latest `mis check`, the previous findings with how each was handled, and the previous probe commands. It checks the fixes and regressions, callers of changed code included, re-runs the probes and states its scope in a `Scope:` line. A kind with no review of the current plan gets a full review instead.
- The review loop has no round cap and ends at a round with no BLOCKING and no MAJOR finding to fix. BLOCKING and in-scope MAJOR findings are fixed whatever the round, and a MINOR finding (neither BLOCKING nor MAJOR) only along with a round that happens anyway. A delta reviewer keeps any earlier finding left unfixed whose evidence does not hold, and a rejected finding that the next reviewer keeps is fixed or, for a BLOCKING that cannot be fixed within the plan, stops the run with `mis block`. A BLOCKING the session rejects in a round with nothing else to fix goes to one fresh reviewer of its kind with the delta brief (an empty fix diff and the session's evidence), the one repeat review allowed on the same code; if that reviewer keeps it, the rule above applies. The report lists the MINOR findings left and every finding rejected with evidence or left out of scope, BLOCKING included.
- In a run's plan-critique and review steps the critic and each reviewer record their own review with the `mis review add` command their brief gives, the plugin's absolute path written out (`node "<absolute path>/scripts/mis.mjs" review add <kind> - <<'MIS'`, a form the plugin already approves at Claude Code's permission prompt), so the session no longer copies each whole review into `mis review add`. The agent then returns only its VERDICT, BLOCKING and MAJOR lines, `Recorded: <kind>`, one line per finding (BLOCKING and MAJOR findings in full, with their evidence and fix) and its probe commands. A record that `mis` refuses is fixed and recorded once more; after a second refusal, or when the command cannot run, the agent returns its whole review and the session records it as before. Apart from that record the reviewers and the critic stay read-only: they run no other `mis` command that changes the run and never record another kind.
- The session checks those records in `mis status --json`: each agent it dispatched must have added exactly one entry of its kind with the counts it returned (the critic's also with the plan hash and mode the session set itself, so a plan another command changed is set again; a plan changed while the code reviewers ran stops the run with `mis block`). On a mismatch it dispatches a fresh agent with the same brief, on a second one it dispatches the agent without the record command and records the whole review it returns, and on a third it stops the run with `mis block`.
- `/make-it-ship:review`, `/make-it-ship:plan-review`, the repository-wide audits and the second opinion give no record command, even while a run is active: their reviewers and the critic return the whole review as before.
- Discover dispatches the `explorer` agent in Standard only when the area is new to the session or the change spans several modules, and always in Full; otherwise the session does a short pass itself and its discover findings say why. Quick keeps its short pass.
- Inside a run, TDD runs only the test files of the behavior being changed and the whole suite runs only through `mis check`, whose run is the evidence: the implement phase and the `implementer`, `executor` and `designer` agents say so, and the session-start rules say that inside a run the whole suite runs only through `mis check`. Outside a run the `executor` and the `designer` still run the project's tests.
- The 13 read-only agents (`analyst`, `architect`, `critic`, `document-specialist`, `explorer`, `planner`, `product-reviewer`, `qa-tester`, `quality-reviewer`, `scientist`, `security-reviewer`, `spec-reviewer`, `tracer`) do not call the advisor tool: their result is already a second look, and every advisor call re-reads the whole context without the prompt cache.
- A run's last message ends with one line suggesting you start the next task after `/compact` (keeps a summary) or `/clear` (starts fresh), so each call reads less context. The run skill also has a rule for long output: `mis check` keeps the full output, `git diff --stat` comes before `git diff -- <file>`, read-only pipes such as `| tail`, `| head` and `| grep` narrow the rest, and a file for such output goes only in the session scratchpad or, without one, a private temporary directory (not a folder other users can read), never in the repository.
- Session start no longer lists every skill, which Claude Code already shows: the Make It Ship block it adds shrinks from 10,275 to 1,553 characters with the default settings and keeps the rule to invoke a matching skill before answering and the always-on rules.
- Manual check 16 (`docs/manual-checks.md`): in a new session in the default permission mode, the critic and the review phase's reviewers record their reviews with no permission dialog.
- The repository is MIT-licensed: `LICENSE` holds the MIT text with "Copyright (c) 2026 Make It Ship contributors", and `package.json`, `.claude-plugin/plugin.json` and both READMEs name it.

## 1.4.0 — 2026-12-04
- Make It Ship asks far less. A `questions` setting, off by default, takes the place of the `planApproval` setting: `mis setup questions on|off`, or `mis config set questions on|off`.
  - Off, the agent never waits for an answer: where a phase would ask, it takes the recommended option, records it (`mis interview add` and `mis interview resolve`, `mis decision add`, and `mis note dep` for an install) and goes on. An unclear request gets the likeliest reading, stated in one line; an active run or loop is continued, and a new request that is not part of it is taken up after that run's report.
  - Report section 8 lists these decisions in every run, and each config approval recorded with no question.
  - Plan approval was on by default before. A user who never wrote the setting is no longer asked for plan approval while the guard is off; with the guard on, `mis approve plan` still asks.
  - `mis setup questions on` turns asking back on. Without `questions` in `~/.make-it-ship/config.json`, a `planApproval` an earlier version wrote still counts: `"off"` keeps questions off, and any other value, `"on"` included, turns them on. `mis setup plan-approval` and `mis config set planApproval` are old names that set `questions`, and `mis doctor` and `mis status` show it.
  - In both settings the agent asks before what leaves the machine (a push, a PR, a release or tag push, a deploy, content sent to a service outside the ones your company allows) or is hard to undo (discarding work or a branch, `git reset --hard`, `git clean -f`, `git checkout .`, deleting outside the repository, a force push), unless you directly asked for that action in the conversation. With the guard off, report section 8 warns that no dialog comes first. The reference's **What still asks** section lists every point that still asks.
- The plugin approves its own safe `mis` commands at Claude Code's permission prompt (the reference's **`mis` commands without prompts**), in one form only: a single `node "<absolute path>/scripts/mis.mjs" <subcommand> …` whose real path is this plugin's `mis.mjs`, with nothing chained, expanded, redirected or globbed, apart from JSON on a quoted heredoc (`<<'MIS'` at the end of the first line). A relative path or a call through a `mis()` shell function gets the dialog.
  - The subcommands: `status`, `verdict`, `report`, `check`, `task`, `review add`, `plan set`, `plan check`, `mode set`, `interview add`, `interview resolve`, `note`, `decision add`, `decision search`, `start` (not `--unattended`), `resume` (alone or with a run id), `goal list`, `goal add`, `goal done`, `doctor` (not `--fix`), `version`, `help`, `loop status`, `qa detect`, `parallel plan`, `learn list`, `learn search`, `worktree add`, `worktree merge`, `bench` and `ship`. `mis 3d`, `mis 3d godot` included, is not among them.
  - `mis check` and `mis bench` are approved only in an active run whose `.make-it-ship.json` is unchanged since `mis start`, and `mis approve plan`, `mis approve config` and `mis init --write` only while questions and the guard are both off.
  - So `mis check`, `mis bench` and `mis worktree add|merge` run the configured checks, the code they call and the repository's git hooks with no dialog.
  - Your own `permissions.ask` rules win when they name the whole command, end in `*` or `:*`, or are a bare `Bash` (a rule with a `*` in the middle, such as `Bash(node * check *)`, is not read): those in your user, project and local settings, the git top level's, those of the project Claude Code was started in, and the managed settings file's. Nothing is approved in plan, auto or `dontAsk` mode, for a request to leave the sandbox, in `claude -p`, or with a repository-local `node` first on PATH.
  - Plain read-only Bash, which the plugin approved before, is no longer approved in those modes or for a request to leave the sandbox, and the same ask rules count for it.
- The Stop-hook reminder to run `mis check` waits until no task of the run is TODO or IN_PROGRESS, and the persistent loop's limits are settings: `loop.max` (default 20; `mis loop start --max N` still overrides it) and `loop.stallLimit` (default 3).
- UI checks reach Android, the iOS simulator and desktop apps:
  - `mis android a11y [--serial <serial>]` lints the screen's uiautomator dump for clickable or long-clickable nodes with no text, content-desc or hint on or inside them (whitespace alone is no label) and for targets under 48dp, and exits 1 on a finding. Every Android repository's `mis qa detect` proposes a `qa-a11y` check that runs it, required in a Standard or Full ui run once it is defined.
  - `mis ios shot [--udid <udid>] [--out f.png]` takes a simulator screenshot, and `mis ios reduced-motion on|off|status [--udid <udid>]` switches the simulator's Reduce Motion (`off` puts back what `on` replaced; apps see the change after a relaunch). Both are BLOCKED without a booted iOS simulator.
  - Electron and Tauri apps are web surfaces, their pages checked in Chrome (not the app shell). Such a repository, a library that depends on `electron` or an `@tauri-apps/` package included, now requires `qa-web` in every Standard and Full run (with `ui: true` also `qa-a11y` and `qa-layout`), and `mis init` gives it the project type `web`.
  - Design variants take the platform's form: a Compose `@Preview` or a Flutter entry point with its screenshot in `design/variants/` (`mis design compare` shows them), HTML at the window size for Electron and Tauri, XAML for WinUI, WPF and Avalonia, and `#Preview` for macOS.
  - The UI-file warning of `mis verdict` and `mis report` also names Kotlin, Dart and Swift files and Android layouts (`res/layout*/…xml`).
  - Manual check 11 covers a real Android device, a booted iOS simulator and real Electron and Tauri apps.
- A plan with `ui: true` records its 3D decision: `"3d": false` with `"3dReason"`, or `"3d": true` with `"3dProposal"` (seven items: `tier`, `tech`, `assets`, `installs`, `budget`, `fallback`, `checks`). A plan document gives it in a `## 3D` section: `none: <why>`, or a `json` block with the proposal.
  - `mis plan set`, `mis plan check` and `mis start --plan` refuse a ui plan without it, and the UI hint for a prompt with a UI word names it.
  - A `"3d": true` plan in Quick is raised to Standard, so it needs plan approval, and `mis mode set quick` is refused for it.
  - It requires the 3D checks its `checks` marks `run` (MISSING until they have run), and a `qa-3d-*` check is no longer required just for being defined or listed. Report section 6 lists the checks it marks blocked or n/a as not counted, and `mis qa detect` proposes `threeDChecks` with each surface's method.
  - Under a plan without `"3d": true`, `mis verdict`, `mis report`, `mis ship`, `mis status` and the status line are PARTIAL when the change adds or modifies a `.glb`, `.gltf`, `.usdz`, `.usd`, `.usda`, `.usdc`, `.fbx`, `.obj` or `.blend` file, or adds a line naming a 3D dependency (`three`, `@react-three/*` or `@google/model-viewer` in `package.json`; `io.github.sceneview`, `com.google.android.filament` or `com.google.ar` in Gradle files; a Swift import of RealityKit, SceneKit or ARKit).
- `mis plan set` also changes a running plan (EXECUTING or VERIFYING). Tasks it keeps unchanged keep their status, and a plan that drops or changes a task with an unmerged worktree is refused.
  - When the amended plan needs approval (Standard or Full, risk flags, or `"3d": true`), the run goes back to AWAITING_APPROVAL, and until `mis approve plan` approves it, `mis verdict`, `mis report` and `mis ship` are PARTIAL (`plan changed after approval: mis approve plan`). A Quick plan without risk flags keeps its state.
  - Code reviews then count only under the current plan, an unattended run does not approve the amended plan itself, and `mis mode set quick` is refused in a run that was approved or amended.
- 3D models and Blender (each `mis 3d` command prints JSON and exits 1 when its `ok` is false):
  - `mis 3d inspect <file>` checks the structure of a GLB or glTF file and prints its statistics, and passes a USD file to `usdchecker` (BLOCKED without it).
  - `mis 3d assets` checks that every 3D and sound file in the repository has a row in `design/assets.md` with the license `CC0`, `user-provided` or `generated`.
  - `mis 3d blender <script.py> --out <dir> [--timeout <s>] [-- <args>]` runs a script from the repository in a windowless Blender (BLOCKED without Blender) and inspects the models it writes.
  - Manual check 12 runs a real Blender, a real USDZ and a third-party GLB.
- AR: `mis 3d ar [<path>…]` finds the AR entry points in HTML, JS and TS (JSX too), Vue, Svelte, Astro, Kotlin and Java files (a `<model-viewer>` with `ar`, an AR Quick Look link, a Scene Viewer intent or URL) and checks the models they link.
  - A link is looked up next to an HTML page, then under `public/`, `static/`, `src/` and the folder itself of the nearest `package.json` and of the repository root. A GLB or glTF gets the structural check and a USDZ `usdchecker --arkit`, once per file.
  - A link known only at run time (a binding, a template), a URL or a link leading outside the repository is listed in `notRead` with its reason, never as passed.
  - Its JSON is `{ ok, entries, notRead, skipped, warnings, errors }`, and it exits 1 on an error, a failed or blocked check, or no entry point.
  - `mis 3d inspect --arkit` runs `usdchecker --arkit` on a USD file. In a tier 5 (AR) plan, `qa-3d-model` asks for both commands, and report section 6 lists AR placement and AR frame rate on real devices as BLOCKED and not counted, for the new manual checks 13 and 14.
- Games and Godot: `mis 3d godot test <project> --script <file>` runs a Godot project's test script headless, and `mis 3d godot movie <project> --out <dir> [--scene <file>] [--frames <n>]` records its frames with Movie Maker in a window (60 frames by default); both take `[--timeout <s>] [-- <args>]`.
  - Before Godot runs, they refuse a project outside the repository or without `project.godot`, and a script or scene outside the project. Without Godot (on PATH or `/Applications/Godot.app`) they are BLOCKED. The JSON is `{ ok, reason, exitCode, stdout, stderr }`, with `outputs` for `movie`. `mis 3d godot` is not auto-approved.
  - `mis qa detect`'s `qa-3d-game` says how the fixed-time-step logic tests run: on the web through the project's test runner, and in Godot as a plain test script that `extends SceneTree`, run with `mis 3d godot test … --timeout 300` and passing only when `ok` is true and a line of its `stdout` equals `GODOT TESTS PASSED`.
  - In a game, reduced motion turns off shake, the automatic camera and flashes but keeps the play screen moving, while the menus and idle screens stand still: `qa-3d-motion`, the designer agent, the design-explore, plan and QA phases and the iOS skill say so.
  - The designer agent gets a games item (logic tests first at a fixed step, the physics engines' fixed steps, Godot test scripts, characters with their licenses, one art style per game), and the design-explore phase a Games item.
  - `templates/blender/stylized_character.py` builds a blocky animated character (idle, walk, jump) and exports a GLB through `mis 3d blender` once copied into the repository; it follows the Blender 5.3 API (4.4 to 5.2 are not checked). Manual check 15 runs a real Godot, and check 12 gains a step for the template.
- The guard denies writing a file named `.git` or `commondir` (in any letter case) by a file tool, an MCP file tool or as a write destination the guard reads in a shell command (a redirect, `tee`, `cp`, `mv`, `ln`, `sed -i` and the like), with the guard on or off and also when the guard errs: such a file points git and `mis` at another git directory.
  - With the guard on, it also asks before writes to a `.git` directory's `config`, `config.worktree` and `hooks`, and before a `git config` that sets `core.fsmonitor`, `core.hooksPath`, `filter.*`, `diff.*.textconv`, `diff.external`, `diff.*.command`, `merge.*.driver`, `include.path` or `includeIf.*.path`. Reads never ask, and with the guard off neither asks.
- Git calls and tool lookup:
  - `mis` turns fsmonitor off (`-c core.fsmonitor=false`) in its own git calls that read the working tree: the working-tree hash behind `mis check`, `mis verdict`, `mis status` and the status line, the status line's `git status`, `mis ship`, `mis worktree add|merge`, `mis 3d assets` and `mis 3d ar`, the session-start code map and `mis init`'s layout. A repository's fsmonitor hook no longer runs under them, which can make them slower in a large repository that relies on fsmonitor. The reference says what the auto-approved git commands still run from a repository's configuration.
  - `mis` looks for `godot`, `blender` and `usdchecker` (`mis 3d`) and for `codex`, `gemini`, `claude` and `gbrain` (`mis ask`, `mis ccg`, `mis benchmark-models`, `mis second-opinion probe`, `mis gbrain`) only in absolute PATH entries: one reachable only through a relative entry (`bin`, `./bin`, `node_modules/.bin`) is no longer found, so `mis 3d` no longer runs a repository's own copy in place of the installed one or of BLOCKED, and the other commands treat that CLI as not installed.
- A separate-git-dir repository without a remote (made with `--separate-git-dir`) starts a new memory store keyed by its working tree, a linked worktree by its own path, so repositories whose git directories sit in one folder no longer share a store.
  - Its earlier records stay under the key of the folder that holds its git directory; `mis memory projects` and `mis memory search <words> --all` find them.
  - Where claude-mem's database exists, the claude-mem import runs once more for it, matching its own folder name, unless `memory.importClaudeMem` is false.
- The default status line, the `focused` preset, is five themed rows: `repo branch git pr`; `model effort thinking fast ctx 5h 7d spend`; `session`; `duration prompt cost cache lines`; `skill calls bg loop agents todo frozen style agents-list`. `worktree` leaves it (`mis hud add worktree` puts it back after `session`), and a custom list from `mis hud set` is unchanged.
- Fixed: the guard reads a heredoc delimiter with a quote or a backslash inside the word (`<<\EOF`, `<<'EOF'x`, `<<E'O'F`) or after a line continuation as bash does, so it checks the commands after the heredoc's body; before, it missed them, a force push to `main` included.
- Fixed: with a remote, the first memory use in a separate-git-dir repository no longer moves the store of the folder that holds its git directory and deletes it.
- Fixed: `mis resume` takes only a run id (or none), and `mis` records a run only in its own run id's folder, so a damaged run state or current-run pointer writes nothing to another run or outside the repository.
- Fixed: a multi-byte character split between two reads of a command's output no longer turns into U+FFFD (the output tails `mis check` keeps, `mis 3d blender` and `mis 3d godot`).
- Fixed: `project_memory_write` keeps every element of an array merged into a field named `toString` (it kept only the last), and fields named `valueOf` or `hasOwnProperty` merge instead of failing.
- Fixed: names every JavaScript object inherits (`toString`, `constructor`, `__proto__`) are unknown names in more places:
  - `notepad_read` sections, and stored observation types in the session recall;
  - local images in `mis doc`, `mis pdf` and `mis slides`;
  - `mis diagram`, where `#constructor;` in a label stays as written and such a subgraph name or node id no longer puts NaN or null coordinates into the drawing;
  - `mis writer-memory` characters; it also refuses a field named `__proto__` and a `memory.json` whose `characters` is not a plain object;
  - `mis skill` subcommands, `mis research` finding and evidence ids, `mis browse data` and `mis browse is`, a stored wiki confidence, `mis layout write` purposes and the run's state transitions;
  - `mis android reduced-motion --serial`, where with such a serial `off` wrote `undefined` into the three animation scales;
  - `mis retro --git`, which now counts authors and files named `constructor` or `__proto__` and no longer adds properties to `Object.prototype`.
- Fixed: a chained status line command (`statusLine.chain`) that exits without reading its input no longer loses its output at random (on Linux it did).
- The real `claude -p` trials comparing runs before and after this release's workflow changes did not run for 1.4.0; they come in 1.5.0.
- Left for later:
  - The `.git` and `commondir` deny also stops a copy or move into a directory named `commondir`, or of one (`cp x.c src/commondir/`, `cp -r node_modules/commondir vendor/`), and copying or moving a `.git` directory (`cp -r .git /tmp/backup/`, `mv .git backup/`), in both guard states.
  - With the guard on, writes to a bare repository's `config` and to `~/.gitconfig` do not ask, and of the `git config` keys only the listed ones ask.
  - `mis redact scan`, with or without `--history`, stops with EISDIR when the repository has a submodule or another nested repository that is not ignored.
  - The undeclared-3D check takes no recorded reason: a compiled `.obj` file that is not ignored, a test fixture `.glb`, or 3D merged in after the run's base commit keeps the verdict PARTIAL until the plan says `"3d": true`.
  - `mis 3d inspect` is a structural check, not the Khronos glTF-Validator: a file that passes can still be invalid.
  - Seventeen skills and the implementer agent still define a `mis()` shell function to call `mis`, and a call through it gets the permission dialog.
  - A `mis android` command given `--serial` on a machine without adb fails with adb's error instead of BLOCKED.
  - If `on` found Reduce Motion unset and the one read of the setting in `mis ios reduced-motion off` fails, `off` does not delete the setting but still forgets what `on` saved, so Reduce Motion stays on.
  - `codex`, `gemini`, `claude` and `gbrain` are still started by name, so when an installed copy is found, a copy under a relative PATH entry that comes first still runs; `mis second-opinion detect`, the language servers, `python3` for `python_repl`, `tsc` and `ast-grep` (`sg`) still find a tool through a relative entry.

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
  - Without a remote, memory used the store of the folder above the repository for a link one level shallower than its target, of a folder further up for a link shallower still, and of a folder inside the repository for a deeper link.
  - Memories recorded that way with 1.2.0 or earlier stay under that folder's key, and `mis memory search <words> --all` finds them in every case.
- Fixed: with a remote, the first memory use no longer moves another folder's store into its own and deletes it.
  - A bare repository took the parent folder's store.
  - A submodule took the other submodules' records.
  - A cwd reached through a directory link took the store of the folder above the repository, or, by the link's depth, of a folder further up or inside the repository.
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
  - `mis browse press` keys and modifiers, `snapshot -H` colors and `cookie-import-browser`;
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
