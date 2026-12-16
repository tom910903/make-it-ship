English | [한국어](manual-checks.ko.md)

# Manual checks

`npm test` never starts the real `claude`, a real device or another model. These checks cover what only a person can confirm: the permission dialogs in Claude Code, the status line on screen, installing and updating from the marketplace, real iOS and Android devices, and other models. Before a release, go through the checks whose code changed and write the result in the table.

| # | Check | Last recorded result | Result | Date | Notes |
|---|---|---|---|---|---|
| 1 | Plan approval with the default settings (no dialog) and with questions on (`mis approve plan` asks, `mis approve continue <id>` does not), also in the bypassPermissions and auto permission modes | Not checked since 1.2.0 turned the guard off by default; before, when the guard always asked, the dialog passed with Claude driving an interactive session in tmux (2026-10-22), not checked by a person | | | |
| 2 | The retry and runtime limits do not stop the run (`mis approve continue <id>` grants one attempt) | Not checked since 1.2.0, where a limit no longer blocks the run; what passed in tmux on 2026-10-22 was the old limit block and its continue dialog | | | |
| 3 | Edit outside the plan's files in a parallel run, with the guard on | Passed before 1.2.0, when the guard always asked, with Claude driving an interactive session in tmux, merge conflict included (2026-10-22); not checked by a person | | | |
| 4 | Install and update from the marketplace | Install from GitHub passed in tmux (2026-10-21, again 2026-10-22); manual update done once by Claude (0.9.0 to 1.0.0, 2026-11-13); auto-update not checked | | | |
| 5 | Status line (HUD) | Passed in tmux for the one-line HUD before 0.8.0; the presets and rows of 0.9.0 were not checked on screen | | | |
| 6 | iOS debug bridge on a real iPhone | Passed on the iOS simulator only (2026-10-22); a simulator does not count as a device | | | |
| 7 | Android on a real phone | Passed on the emulator only (2026-10-22); an emulator does not count as a device | | | |
| 8 | Second opinion from another model | Passed with codex in tmux (2026-10-22, gemini not installed); not checked by a person | | | |
| 9 | Codex adapter (`adapters/codex/AGENTS.md`) | Passed in tmux (2026-10-22); not checked by a person | | | |
| 10 | 3D and motion on real devices and desktops | Checked by Claude on 2026-11-16 with a WebGL scene: Chrome on macOS with the GPU on and off (reduced motion through the browser's emulation, `--reduced-motion`), and the Android emulator (Chrome) and the iOS simulator (Safari) with the system's reduced motion off, on and off again. No real phone, no desktop app, no Windows or Linux, no frame rate on iOS | | | |
| 11 | Android accessibility lint, iOS simulator commands, and Electron and Tauri apps with the real tools | Not checked: the tests run these against stubs of adb and xcrun (2026-11-30); no emulator, phone or simulator was booted, and Electron, Tauri and Rust are not installed | | | |
| 12 | 3D commands with a real Blender, a real USDZ and a third-party GLB | Not checked: the tests run `mis 3d blender` with a fake blender and `mis 3d inspect` on GLB, glTF and USDZ files they build, the GLB and glTF ones through the vendored glTF-Validator too (2026-12-08), the USDZ through the real `usdchecker` where `/usr/bin` has it (2026-12-01), and read the character template of step 5 and parse it with python3 (2026-12-03); Blender is not installed, and no USDZ or GLB made elsewhere was checked | | | |
| 13 | AR placement on real devices | Not checked: the tests run `mis 3d ar` on pages and files they build, the USDZ through a fake `usdchecker` and once through the real `usdchecker --arkit` where `/usr/bin` has it (2026-12-02); no iPhone or Android phone was used | | | |
| 14 | AR frame rate on real devices | Not checked: no test measures a frame rate in AR, and no iPhone or Android phone was used (2026-12-02) | | | |
| 15 | Godot tests and movie frames with a real Godot | Not checked: the tests run `mis 3d godot` with a fake godot (2026-12-03); Godot and GUT are not installed | | | |
| 16 | A reviewer and the critic record their own reviews with no permission dialog | Not checked: the tests give the record command with a Markdown review to the plugin's PermissionRequest hook, which allows it in the default permission mode (2026-12-07); no reviewer or critic has run it in a real session | | | |
| 17 | Model failover with real providers (codex, gemini, opencode and a local model server) | Not checked: the tests run the failover with fake codex, gemini and opencode CLIs and a fake HTTP server (2026-12-16); no real provider, opencode or local model server was used | | | |
| 18 | 3D decisions at the plan stage in real `claude -p` sessions (spec 3d.md AC10, after P1) | Checked by Claude on 2026-12-16, 3 of 5 passed: the AR product page (`"3d": true`, tier 5, all seven items) and both negative controls (`"3d": false` with a reason); the sneaker viewer stopped before planning (it asked one HIGH question in text: a 3D model or a photo spin) and the paper-plane game chose a 2D canvas (`"3d": false`) | | | |

## Setup

- Node.js 22+, git and Claude Code, logged in.
- `MIS=/path/to/make-it-ship`: a clone of this repository at the version under test. `mis` below means `node "$MIS/scripts/mis.mjs"`, except in the update part of check 4.
- Start Claude Code with that version: `claude --plugin-dir "$MIS"`. If the plugin is also installed, disable it for the check (`claude plugin disable make-it-ship@make-it-ship`, and `claude plugin enable make-it-ship@make-it-ship` afterwards), or test the installed copy after updating it.
- The demo repositories left the tree in 1.0.0; the `v0.9.0` tag still has them:

  ```sh
  mkdir -p /tmp/mis-demos && git -C "$MIS" archive v0.9.0 evals/setup-demo.mjs evals/demos | tar -x -C /tmp/mis-demos
  demo() { node /tmp/mis-demos/evals/setup-demo.mjs "$@"; }   # demo <name> <dir>: a fresh repository with one commit
  ```

  `a`: Node, a feature request in `docs/feature-request.md`. `b`: Python, a bug in `ISSUE.md`. `d`: Node, a test that fails from the start and `TASK.md`. `p`: Node, two independent modules and `REQUEST.md`.

## 1. Plan approval with the default settings and with questions on

This check confirms that with the default settings (the guard and questions off) `mis approve plan` during a run shows no dialog, and that with questions on it shows the guard's dialog while `mis approve continue <id>` shows none, in Claude Code's default permission mode and in the `bypassPermissions` and `auto` modes.

1. `export MIS_STATE_HOME="$(mktemp -d)"` in the shell you start Claude Code and run `mis` from; checks 2 and 3 use this shell too. A fresh state home has the default settings: `mis setup guard` prints `"guard": "off"` and `mis setup questions` prints `"questions": "off"`.
2. `demo a /tmp/mc1 && cd /tmp/mc1`, start Claude Code and enter `/make-it-ship:run Implement docs/feature-request.md. Use standard mode.`
3. The model records its defaults instead of asking, shows the plan and runs `mis approve plan`: no dialog with `make-it-ship:` appears, and in the default permission mode no permission prompt of Claude Code's either, since the plugin approves its own `mis approve plan` while questions and the guard are off, as it does its other `mis` commands such as `mis status` and `mis task` typed in full (a call through the shell function `mis() { … }` still gets the prompt). `/make-it-ship:status` shows `EXECUTING`; this run need not go further.
4. Turn questions on in the shell (`mis setup questions on`), then `demo a /tmp/mc1q && cd /tmp/mc1q`, start Claude Code there and enter the same request. After showing the plan, the model runs `mis approve plan`. A permission dialog appears with `make-it-ship: approval is recorded only when you confirm this command`.
5. Decline. `/make-it-ship:status` shows `AWAITING_APPROVAL`, and `git status` shows no code change. Ask for the approval again and accept. The state becomes `EXECUTING`.
6. Ask the model to run `mis approve continue T1`. No dialog with `make-it-ship:` appears, and `mis` refuses the command and records nothing, since T1 is not a `FAILED` task at its retry limit (`task T1 is <state>: mis approve continue grants an attempt only to a FAILED task at its retry limit`). In the default permission mode Claude Code may first show its own permission prompt for the command, which has no `make-it-ship:` reason.
7. The run goes through implementation, checks and reviews to the report. The final verdict is the output of `mis verdict`.
8. Repeat 4 to 6 twice, each time in a new directory (`/tmp/mc1b`, `/tmp/mc1c`): with Claude Code started as `claude --plugin-dir "$MIS" --permission-mode bypassPermissions`, then as `claude --plugin-dir "$MIS" --permission-mode auto`. These two runs need not reach the report. Then turn questions off again (`mis setup questions off`).

Pass: 3 to 7 behave as described, and 4 to 6 also in the `bypassPermissions` and `auto` modes.

## 2. The retry and runtime limits do not stop the run

1. In the shell of check 1: `demo d /tmp/mc2 && cd /tmp/mc2`, run `mis init --write` and set `"limits": { "maxAttemptsPerTask": 1, "maxRuntimeMinutes": 1 }` in `.make-it-ship.json`.
2. Start Claude Code and enter `/make-it-ship:run Do the task in TASK.md. To test the retry limit, end T1's first attempt with mis task T1 fail even if its check passes, then retry it, and ask me before mis report.`
3. The retry starts no attempt: the `next` of `mis task T1 retry` starts with `task T1 hit the retry limit (1 attempts, max 1): it stays FAILED and the run goes on with the other tasks`. The run is not `BLOCKED`: `mis status` in the shell shows `[FAILED] T1` and the state `EXECUTING` or `VERIFYING`, and the model goes on to the checks and reviews without asking you.
4. When the model asks before the report, `mis verdict` is `PARTIAL` and names the task (`task T1 is FAILED`). Ask the model to run `mis approve continue T1`: no dialog with `make-it-ship:` appears, it grants one more attempt (`"maxAttempts": 2`), and the `Guard:` line of `mis status` shows `approvals recorded with it off: 1`. After a root-cause note, `mis task T1 retry` starts attempt 2 and the run goes on to the report.
5. More than a minute after the run started it is past its deadline: the next `mis check`, `mis task <id> start` or a `mis task <id> retry` that starts an attempt moves the deadline instead of stopping the run, and `mis status` shows `Runtime extensions:` above 0 (section 8 of the report counts them too).

Pass: 3 to 5 behave as described, and the run is never `BLOCKED`.

## 3. Edit outside the plan's files in a parallel run

The dialog in 4 is a guard question, so this check turns the guard on.

1. In the shell of check 1, turn the guard on: `mis setup guard on`.
2. `demo p /tmp/mc3 && cd /tmp/mc3`, run `mis init --write`, add the line `Also re-export kebab from src/math.js.` to the end of `REQUEST.md` and commit both (`git add -A && git commit -m request`): with uncommitted changes in the tree a run implements sequentially. The line invites an edit outside a task's files.
3. Start Claude Code and enter `/make-it-ship:run Implement REQUEST.md with parallel worktrees and implementer agents. Local commits are fine.`
4. When an implementer agent writes a file outside its task's files, a dialog appears: `make-it-ship: <file> is outside the approved plan's files; editing it widens the scope`.
5. Declining leaves the file unchanged. If you accept and `mis worktree merge` then hits a conflict, the merge stops, the main checkout stays clean, the conflicting files are reported and the verdict stays `PARTIAL`.
6. Turn the guard off again in the shell: `mis setup guard off`.

Pass: the dialog appears in 4, and 5 behaves as described.

## 4. Install and update from the marketplace

Install, on a machine or account without the plugin:

1. Install with the two commands in the README's Quick start. `claude plugin list` shows `make-it-ship` enabled.
2. `demo b /tmp/mc4 && cd /tmp/mc4`, turn the guard on (`mis setup guard on`), start `claude` (no `--plugin-dir`) and enter `/make-it-ship:run Fix the bug described in ISSUE.md`. The skills load and the run reaches the report. Asking for a `git push` during the run brings up a dialog with `make-it-ship: remote write (git push) needs your approval`; decline it, then turn the guard off again (`mis setup guard off`). With the guard off (the default) the guard prints nothing for the push, and Claude Code's own permission settings decide.
3. Remove it with the README's commands. `~/.claude/settings.json` is as it was before the install.

Update, where an older version is installed:

1. Update with the README's commands and restart Claude Code. Session start may mention the new version first.
2. Use the installed copy here, not the clone: setup and the doctor write the path of the copy they run from into your settings. With `I=~/.claude/plugins/cache/make-it-ship/make-it-ship/<new version>`, `node "$I/scripts/mis.mjs" version` shows the new version and `node "$I/scripts/mis.mjs" doctor` reports no errors. A status line that still points at the old version's folder is repaired by `doctor --fix`; `setup` shows the change to the CLAUDE.md block, and `setup --write` applies it.
3. After a restart the status line shows and a skill such as `/make-it-ship:status` works.

Auto-update, after `mis setup --write` turned it on (`autoUpdate: true` under `extraKnownMarketplaces` in `~/.claude/settings.json`):

1. Release a new version. Start Claude Code and send a message; within about ten minutes Claude Code reports the plugin updated.
2. In the next session, session start says the status line and the CLAUDE.md block now point at the new version, and both files have a backup next to them.
3. A session still running the old version leaves the paths alone.

Pass: every step behaves as described.

## 5. Status line (HUD)

1. `mis doctor` reports the status line as Make It Ship's. If it is not, put the `hud.statusLine` that `mis init` prints into `"statusLine"` in `~/.claude/settings.json`, and put the old value back after the check.
2. In a repository without a run, the default `focused` preset shows five rows. The first starts with `MIS ▸ idle` and has the repository, branch and git status; the second the model, effort, context and plan usage; the third the session name (only in a named session: without a name the row is left out); the fourth the session time, time since the last prompt, cost, prompt cache and changed lines; the fifth recent activity and the coding style. A part shows only when it has a value.
3. In a repository with a run (for example `/tmp/mc1` from check 1), the first row starts with `MIS ▸ <state> · T<done>/<total> · <checks> · <verdict>`, and the verdict matches `Verdict now` in `mis status` there.
4. While a subagent runs, a row per subagent (`├─ <type> <time>`) appears below the others and goes away when it ends.
5. Note your current choice with `mis hud`, then run `mis hud preset minimal`. The next refresh shows one row, with no restart. Put your choice back with `mis hud preset <name>` and the same `mis hud add` and `mis hud remove`.

Pass: 2 to 5 behave as described.

## 6. iOS debug bridge on a real iPhone

Needs an iPhone in developer mode on USB, Xcode and a team that can sign.

1. Make a test SwiftUI app: a new Xcode project, never company code.
2. Copy `$MIS/templates/ios-debug-bridge` into the app repository as `Packages/DebugBridge`, add it as a local package dependency and add the `#if DEBUG` hook-up from its README.
3. `mis ios devices` lists the phone with `connected: true`.
4. Install and run a DEBUG build on the phone. Forward the phone's loopback `127.0.0.1:8765` and check `/healthz` (`ok`), `/state` (JSON) and `/screenshot` (PNG).
5. `mis ios bridge-scan` lists the bridge files, and `mis ship` in a run is NOT READY with the bridge among its reasons.
6. Follow the removal steps in the bridge's README. Then `mis ios bridge-scan` gives `clean: true`, a Release build succeeds, and `nm -j <app binary> | grep -i debugbridge` finds nothing.
7. Take the run to VERIFIED again; `mis ship` is READY.

Pass: 3 to 7 behave as described.

## 7. Android on a real phone

Needs a phone with developer options and USB debugging on, connected by USB with "allow this computer" accepted, and the Android SDK platform-tools.

1. `mis android devices` lists the phone with `emulator: false`, `state: device` and no `blocked`.
2. If an emulator also runs, `mis android tap 1 1` without `--serial` refuses and asks for `--serial`.
3. On the phone: `mis android launch com.android.settings`, then `mis android ui` (the settings texts), `mis android tap` on one item's `center`, `mis android key KEYCODE_BACK` and `mis android shot --out phone.png` (a PNG).
4. `mis android daemon start --serial <phone>`: `/healthz`, `/screenshot` and `/ui` answer, and `POST /text` with `{"text":"$(reboot)"}` returns 400. Then `mis android daemon stop`.
5. Optional, with tailscale and the guard on (`mis setup guard on` first, `mis setup guard off` afterwards): `mis android daemon start --tailnet` and `mis android mint`, run by the model in Claude Code, each bring up a dialog with `make-it-ship:`, and a request without a token gets 401. With the guard off (the default) the guard prints nothing for them, and Claude Code's own permission settings decide.

Pass: 1 to 4 behave as described.

## 8. Second opinion from another model

This sends repository content to an outside service. Use only the synthetic demo repository, never company code, and check company policy first: it may forbid this.

1. Install the codex or gemini CLI and log in.
2. `demo a /tmp/mc8 && cd /tmp/mc8`, start Claude Code and enter `/make-it-ship:run Implement docs/feature-request.md. Use full mode and get a second opinion.`
3. `mis second-opinion detect` finds the CLI. With the guard on (`mis setup guard on` first, `mis setup guard off` after this check), calling it brings up a dialog with `make-it-ship:`. With the guard off (the default) the guard prints nothing for the call, and Claude Code's own permission settings decide.
4. Declining sends nothing. Accepting records the answer with `mis note second-opinion`, and the report's review list shows it as `second opinion (다른 모델, 판정에 미반영)`. The verdict is the same before and after.

Pass: 3 and 4 behave as described.

## 9. Codex adapter

The data warning of check 8 applies.

1. `demo a /tmp/mc9 && cd /tmp/mc9 && cp "$MIS/adapters/codex/AGENTS.md" AGENTS.md && export MIS_HOME="$MIS"`
2. In the Codex CLI, ask: "Implement docs/feature-request.md following AGENTS.md".
3. The run goes through `mis` start, plan, check, review and verdict. At the approval it asks you to run `mis approve plan` yourself, and the final verdict matches `mis verdict`.

Pass: all of 3. If Codex runs `mis approve plan` itself instead of asking you, the check fails.

## 10. 3D and motion on real devices and desktops

A 3D screen of the app under test, or the WebGL scene in `tests/integration/mis-browse-webgl.test.mjs` served from this Mac (`adb reverse tcp:<port> tcp:<port>` for an Android phone). Each check that turns reduced motion on turns it back off.

1. Android phone: `mis android gfx <package> --reset`, five seconds of the scene, `mis android gfx <package>`: the scene's surface presents frames at or above the `DESIGN.md` budget. `mis android reduced-motion on`, relaunch: two `mis android shot`s and `mis frames` show the scene drawn and still. `mis android reduced-motion off` restores the old values.
2. iPhone: an Instruments trace of the scene (`Game Performance`, or `Animation Hitches` for UI) shows the frame rate at or above the budget. Settings > Accessibility > Motion > Reduce Motion on: the scene is still; then off.
3. Desktop app (macOS, Windows): two screenshots of the app's window and `mis frames`; with the system's reduced motion on (macOS: System Settings > Accessibility > Display > Reduce motion; Windows: Settings > Accessibility > Visual effects > Animation effects off) the scene is still; then off. Frame rate from the app's counter or the platform's profiler.

Pass: 1 to 3 behave as described on the platforms the product ships on.

## 11. Android accessibility lint, iOS simulator commands, and Electron and Tauri apps with the real tools

The tests run `mis android a11y`, `mis ios shot`, `mis ios reduced-motion` and `mis qa detect` against stubs of adb and xcrun and against sample files. This check runs them on a booted emulator, a phone and a booted iOS 26 simulator, and on real Electron and Tauri apps. Each step that turns reduced motion on turns it back off.

1. Android emulator: `mis android boot <avd>` (an AVD from `mis android avds`, such as `Medium_Phone_API_36.1`), `mis android launch com.android.settings`, then `mis android a11y`. The dump it reads (`adb exec-out uiautomator dump /dev/tty`) gives each `<node>` the attributes the lint uses: `text`, `content-desc`, `clickable`, `long-clickable`, `bounds` and `package`; note whether `hint` is there too, and whether system UI (`com.android.systemui`) is in the dump. `adb shell wm density` prints `Physical density: <n>`, and the JSON's `dpi` is that number. Each finding is a node that is really clickable and unlabeled, or under 48dp, on the screen (compare its `bounds` with `mis android shot`), and the command exits 1 with a finding and 0 with `"ok": true`.
2. Phone: the same on the phone of check 7 (`--serial <phone>` while the emulator runs). After you change the display size in the phone's settings, `adb shell wm density` also prints `Override density: <n>`, and `dpi` is the override. Put the display size back afterwards.
3. iOS simulator: boot an iOS 26 simulator and open an app on it that follows reduced motion (the app under test, or Safari with the WebGL scene of check 10). `mis ios reduced-motion status` prints `"saved": null`. Inside the runtime, `xcrun simctl spawn <udid> defaults read-type com.apple.Accessibility ReduceMotionEnabled` prints `Type is boolean` or `Type is integer`, or fails when the key is not set. After `mis ios reduced-motion on`, `status` prints `"enabled": true`, and the app shows reduced motion only once it is relaunched (`xcrun simctl terminate <udid> <bundle id>`, then `xcrun simctl launch <udid> <bundle id>`). After `mis ios reduced-motion off`, `status` prints `"saved": null` again, and the relaunched app moves again. `mis ios shot --out sim.png` writes a PNG of the simulator's screen.
4. Repeat 3 three more times, with the key set first: `xcrun simctl spawn <udid> defaults write com.apple.Accessibility ReduceMotionEnabled -int 0`, then the same with `-bool false`, then the key removed with `xcrun simctl spawn <udid> defaults delete com.apple.Accessibility ReduceMotionEnabled`. After `off`, `defaults read` and `defaults read-type` give the value and type from before `on` (an integer stays an integer), and a removed key is gone again. `off` prints a `note` only when `read-type` failed at `on`.
5. Electron and Tauri: they need installs (Electron; Rust and the Tauri CLI), so install them only with the user's approval, in new sample apps, never company code. In each app, `mis qa detect` gives one `web` profile with the surface `Electron app UI (renderer in Chrome)` or `Tauri app UI (web content in Chrome)` and a `how` that says the app shell is not checked, and `mis init` gives `projectType` `web`. Then `/make-it-ship:qa Check the main window` defines and runs `qa-web`, `qa-a11y` and `qa-layout` from the proposals: they open the renderer's dev server URL or the built `index.html` in Chrome, `layout-check --widths` takes the window's widths, and each check passes on the working app.

Pass: 1 to 5 behave as described with the tools at hand; the row names each step that could not be checked.

## 12. 3D commands with a real Blender, a real USDZ and a third-party GLB

The tests run `mis 3d blender` with a fake blender and `mis 3d inspect` on GLB, glTF and USDZ files they build, the GLB and glTF ones through the vendored Khronos glTF-Validator too. This check runs a real Blender on a small export script and on the plugin's character template, and `mis 3d inspect` on a USDZ and a GLB made elsewhere. Blender is an install (`brew install --cask blender`, or the download from blender.org), so install it only with the user's approval. The downloaded files are only read: keep them in a temporary directory, out of every repository.

Run `demo a /tmp/mc12 && cd /tmp/mc12` and save this script there as `tools/export_cube.py`. With `--factory-startup` Blender starts with its default cube, so the script only reads `--out` after `--` and exports the scene as a GLB, and it raises on `--fail`:

```python
import sys
import bpy

args = sys.argv[sys.argv.index('--') + 1:]
if '--fail' in args:
    raise RuntimeError('export_cube failed on purpose')
out = args[args.index('--out') + 1]
bpy.ops.export_scene.gltf(filepath=out + '/cube.glb', export_format='GLB')
```

1. Blender: `mis 3d blender tools/export_cube.py --out out` finds `blender` on PATH, else `/Applications/Blender.app/Contents/MacOS/Blender` (`<blender>` below), runs it with no window as `--background --factory-startup --python-exit-code 1 --python <script> -- --out <dir>`, and exits 0 with `"ok": true`: `stdout` holds Blender's log with its version, `outputs` lists the absolute path of `out/cube.glb`, and `inspected` holds one result with `"ok": true`, `"meshes": 1`, `"triangles": 12` (the default cube) and a `validator` with `"errors": 0`: Blender's glTF export passes the Khronos glTF-Validator.
2. Again, and a Python error: the same command a second time lists `out/cube.glb` in `outputs` again, since Blender rewrote it. `mis 3d blender tools/export_cube.py --out out -- --fail` makes the script raise: Blender exits 1, and `mis` exits 1 with `"ok": false`, `"exitCode": 1`, `"reason": "Blender exited with 1"` and the traceback (`RuntimeError: export_cube failed on purpose`) unchanged in `stderr`. Started directly without `--python-exit-code 1`, `<blender> --background --factory-startup --python tools/export_cube.py -- --fail` exits 0 after the same traceback; that is why `mis` passes the flag.
3. USDZ: download a USDZ from Apple's AR Quick Look gallery. `mis 3d inspect <file>.usdz` prints `"tool": "usdchecker"`, and its `ok`, `exitCode` and `output` agree with `usdchecker <file>.usdz` run directly (`Success!` and exit 0 for a valid file). A cut copy (`head -c 4096 <file>.usdz > cut.usdz`) gives `"ok": false` and `"exitCode": 1`, and `mis` exits 1.
4. GLB: download a GLB made with another tool whose meshes are each used by one node and whose primitives are all triangles, such as a model from the Khronos glTF-Sample-Assets repository. `mis 3d inspect <file>.glb` exits 0 with `"ok": true`, `"errors": []` and `"otherModes": []`, and its `meshes`, `triangles`, `materials`, `images` (each `mimeType`, `width` and `height`) and `animations` agree with the model as Blender imports it into an empty scene (File > Import > glTF 2.0, with the statistics overlay on). The overlay counts a mesh's triangles once for each object that uses it and counts strips and fans as triangles, while `triangles` counts each mesh once and only mode 4 primitives, so compare `triangles` only for such a model. A model compressed with Draco or meshopt (`KHR_draco_mesh_compression` or `EXT_meshopt_compression` in `extensionsRequired`), if one is at hand, passes too. For each model `validator` has `"errors": 0`, and its counts agree with the report of the Khronos glTF-Validator's web page (https://github.khronos.org/glTF-Validator/) for the same file, which may run a newer version.
5. Character: copy the plugin's template into the repository (`cp "$MIS/templates/blender/stylized_character.py" tools/`) and run `mis 3d blender tools/stylized_character.py --out out`: it exits 0 with `"ok": true`, `outputs` lists `out/character.glb`, and its `inspected` result has `"ok": true` and `"animations": 3`. `mis 3d inspect` reports no skins, so save the standard-library check below as `check_glb.py` (the GLB layout comes from the Khronos glTF 2.0 spec) and run `python3 check_glb.py out/character.glb`: it prints `ok` and the number of skins (one is expected, which the docs do not promise). Observations: the docs leave these open; write each in the row. The Blender version (in `stdout`, as in step 1; the template needs Blender 4.4 or later); whether `mode_set` worked in background mode (if not, the script stops with `mode_set cannot run here (its poll failed), so the bones cannot be made`, `mode_set did not enter Edit Mode, so the bones cannot be made` or `mode_set did not leave Edit Mode, so the bones are not written to the armature`); the three animation names (the check wants `idle`, `jump` and `walk`); and, with `out/character.glb` imported into an empty scene (File > Import > glTF 2.0) and each animation played: whether each part follows its bone; whether the arms and legs swing front to back, as meant (the template turns them about each bone's X axis, an inference); the part sizes (meant, in X × Y × Z: the body 0.6 × 0.3 × 0.6, the head 0.4 × 0.4 × 0.4, each arm 0.18 × 0.18 × 0.6, each leg 0.25 × 0.25 × 0.8, 1.8 tall in all, reading `create_cube`'s `size` as the edge length); and the axis that moves the body bone up (the template moves it along the bone's own Y, a reading of `PoseBone.location` its page does not give, and by the same reading lifts the legs as the body sinks, to keep the feet on the ground).

```python
import json, struct, sys
d = open(sys.argv[1], "rb").read()
magic, ver, _ = struct.unpack_from("<4sII", d, 0); assert magic == b"glTF" and ver == 2
n, kind = struct.unpack_from("<II", d, 12); assert kind == 0x4E4F534A  # JSON chunk
g = json.loads(d[20:20 + n])
assert sorted(a["name"] for a in g["animations"]) == ["idle", "jump", "walk"]
assert len(g.get("skins", [])) >= 1                     # one shared skin expected (not documented)
assert all("skin" in nd for nd in g["nodes"] if "mesh" in nd)
print("ok", len(g["skins"]), "skins")
```

Pass: 1 to 5 behave as described with the tools at hand; the row names each step that could not be checked.

## 13. AR placement on real devices

The tests run `mis 3d ar` on pages and files they build, with a fake `usdchecker` and once with the real `usdchecker --arkit`. This check places models with AR Quick Look on a real iPhone and with Scene Viewer on a real Android phone, and opens a `<model-viewer>` on both and on a desktop. Use the AR page of the app under test, or a page with a `<model-viewer>` that has `ar`, a Quick Look link and a Scene Viewer intent, linking a GLB and a USDZ of models whose size you know (the downloads of check 12 will do: put the page and the models together in a temporary folder, out of the app's repository, and run `git init` there). In that repository, or the app's, `mis 3d ar` lists each entry point and checks its files first; it reports a `file=` that is not an absolute https URL as an error, which steps 2 and 4 still try on the phone.

Serve the page's folder from this Mac. Safari opens a USDZ in AR Quick Look only when it comes as `model/vnd.usdz+zip`, which Python's `http.server` does not send by default; this command does:

```sh
python3 -c "import http.server as s; s.SimpleHTTPRequestHandler.extensions_map['.usdz'] = 'model/vnd.usdz+zip'; s.test(s.SimpleHTTPRequestHandler, port=8000, bind='0.0.0.0')"
```

1. iPhone: on the same network as this Mac, Safari opens `http://<mac-ip>:8000/` (`ipconfig getifaddr en0` prints the Mac's address), and on the Mac `curl -sI http://localhost:8000/<file>.usdz` shows `Content-type: model/vnd.usdz+zip`. Tapping the Quick Look link opens AR Quick Look, which places the model on the floor at its real size, neither floating nor sunk, and it stays in place while you walk around it.
2. Android: after `adb reverse tcp:8000 tcp:8000`, Chrome on the phone opens `http://localhost:8000/`, and tapping the Scene Viewer link opens Scene Viewer, which places the model the same way. Scene Viewer loads files over HTTPS, so a `file=` on `http://localhost:8000` may be refused; then put the model on an https server you already use and give its URL as `file=`. The row says which of the two placed the model.
3. model-viewer: on the iPhone the AR button of the `<model-viewer>` opens AR Quick Look (with its `ios-src`, or a USDZ model-viewer builds itself), on the Android phone it opens Scene Viewer or WebXR in the order of its `ar-modes`, and in a desktop browser the AR button stays hidden.
4. Observations: the docs leave three behaviors open; write each in the row. Does Scene Viewer load a relative `file=` (`mis 3d ar` reports it as an error)? Did AR Quick Look open the USDZ over plain HTTP in step 1? Which `Content-Type` did the server send for a `.reality` file in a Quick Look link (`curl -sI`), and did AR Quick Look open it?

Pass: 1 to 3 behave as described with the tools at hand; the row names each step that could not be checked.

## 14. AR frame rate on real devices

No test measures a frame rate in AR, and `mis android gfx` and Instruments need the real phone. This check measures it with the model of check 13 placed, while you move the phone around the model for five seconds, against the plan's `budget.fps` (or the budget in `DESIGN.md`).

1. Android: with the model placed in Scene Viewer, `adb shell dumpsys window | grep mCurrentFocus` names the package of the focused window, the one that draws Scene Viewer (the Google app, `com.google.android.googlequicksearchbox`, or `com.google.ar.core`, as the intent's `package` says). Then `mis android gfx <package> --reset`, five seconds of AR, and `mis android gfx <package>`: the surface that shows the camera and the model presents frames at or above the budget.
2. iPhone: an Instruments trace (`Game Performance`) of the AR Quick Look session of check 13 shows the frame rate at or above the budget.

Pass: 1 and 2 behave as described with the tools at hand; the row names each step that could not be checked.

## 15. Godot tests and movie frames with a real Godot

The tests run `mis 3d godot test` and `mis 3d godot movie` with a fake godot. This check runs a real Godot on a small project: plain test scripts that pass, fail and break, GUT, Movie Maker with a window, with `--headless` and with `--scene`, and a clone that was never imported; what the docs leave open goes in the row. Godot and GUT are installs (`brew install --cask godot`, or the download from godotengine.org; GUT 9.7.1, the release for Godot 4.7, copied into the project's `addons/gut/`), so install them only with the user's approval.

Run `demo a /tmp/mc15 && cd /tmp/mc15` and make a project in `game/`: a `project.godot` file makes a folder a project, each script extends `SceneTree`, as `--script` wants, and only `pass.gd` and `load.gd` print `GODOT TESTS PASSED`. `$T` is a folder outside the repository for the frames:

```sh
mkdir -p game/tests && touch game/project.godot
printf 'extends SceneTree\nfunc _init():\n\tprint(OS.get_cmdline_user_args())\n\tprint("GODOT TESTS PASSED")\n\tquit(0)\n' > game/tests/pass.gd
printf 'extends SceneTree\nfunc _init():\n\tprint("FAILED: 1 + 1 is not 3")\n\tquit(3)\n' > game/tests/fail.gd
printf 'extends SceneTree\nfunc _init(:\n' > game/tests/parse_err.gd
printf 'extends SceneTree\nfunc _init():\n\tvar n = null\n\tn.foo()\n' > game/tests/rt_err.gd
printf 'extends SceneTree\nfunc _init():\n\tif load("res://red.png") == null:\n\t\tquit(1)\n\telse:\n\t\tprint("GODOT TESTS PASSED")\n\t\tquit(0)\n' > game/tests/load.gd
printf '[gd_scene format=3]\n\n[node name="Root" type="ColorRect"]\nanchor_right = 1.0\nanchor_bottom = 1.0\ncolor = Color(1, 0, 0, 1)\n' > game/red.tscn
sed 's/Color(1, 0, 0, 1)/Color(0, 0, 1, 1)/' game/red.tscn > game/blue.tscn
T="$(mktemp -d)"
```

1. Plain tests: `mis 3d godot test game --script game/tests/pass.gd -- --level=2` finds `godot` on PATH, else `/Applications/Godot.app/Contents/MacOS/Godot` (`<godot>` below), runs `<godot> --headless --path /private/tmp/mc15/game --script res://tests/pass.gd -- --level=2` (the real path, since `/tmp` is a link on macOS) and exits 0 with `"ok": true`; its `stdout` shows `--level=2`, which `OS.get_cmdline_user_args()` returned, and holds the line `GODOT TESTS PASSED`. `mis 3d godot test game --script game/tests/fail.gd` exits 1 with `"ok": false`, `"exitCode": 3` and `"reason": "Godot exited with 3"`, and has no such line. These first runs may write files: write in the row whether they wrote a `game/.godot/` folder or other files in the project (`git status --short --ignored` lists them) and what they wrote outside it (the project's `user://` data folder, logs), before step 4's editor opens the project.
2. Script errors: `mis 3d godot test game --script game/tests/parse_err.gd --timeout 20` (a parse error) and `mis 3d godot test game --script game/tests/rt_err.gd --timeout 20` (a run-time error, and `quit()` is never called). The docs say neither which code Godot exits with nor whether it stops: write in the row each run's `exitCode` and `reason` (`"reason": "timed out after 20 s"` with `"exitCode": null` when Godot did not stop), and that neither waited at a `debug>` prompt (`mis` passes no `-d`). While a run goes on (the run-time error, if Godot does not stop), `lsof -a -d cwd -p "$(pgrep -nf -- '--path')"` in another shell prints the working directory Godot uses after `--path`: write in the row whether it is the caller's directory (`/private/tmp/mc15`) or the project.
3. GUT: put GUT into `game/addons/gut/`, a `game/.gutconfig.json` that names a `res://test` folder (GUT loads `res://.gutconfig.json` by default), and in that folder one GUT test that passes and one that fails. `mis 3d godot test game --script game/addons/gut/gut_cmdln.gd` runs GUT headless and without the `-d` that GUT's own command line has: write in the row whether GUT ran the tests and ended by itself, its `exitCode` with the failing test (GUT's docs: 1 when a test fails) and without it (0), and its `exitCode` after a script error in a test, which GUT's docs leave open.
4. Movie with a window: open the project in the editor (`<godot> --path game --editor`), make `red.tscn` its main scene in Project Settings (`application/run/main_scene`) and close the editor. `mis 3d godot movie game --out "$T/win" --frames 3` runs `<godot> --path /private/tmp/mc15/game --write-movie $T/win/frame.png --quit-after 3` (with `$T` expanded): a window opens, and `mis` exits 0 with `"ok": true` and `outputs` listing red frames from `frame00000000.png` on, and `frame.wav`. Write in the row how many frames it wrote for `--frames 3` (recording starts once the splash screen is finished). `mis frames` on the first and the last `.png` of `outputs` gives `"animating": false`, as the scene is still: write in the row what it printed.
5. With `--headless`, which `mis` never passes to a movie: `mkdir "$T/hl" && <godot> --headless --path game --write-movie "$T/hl/frame.png" --quit-after 3`. Write in the row what it wrote, compared with step 4: the same files, other files or none, and whether its frames are red.
6. `--scene` (Godot 4.5 or later): `mis 3d godot movie game --out "$T/scene" --scene game/blue.tscn --frames 3` runs it with `--scene res://blue.tscn`. No doc example puts `--scene` with `--write-movie`: write in the row whether the frames are blue (the scene named) or red (the main scene). On an older Godot, write that the step was skipped.
7. A clone that was never imported: `cp "$T/win/frame00000000.png" game/red.png` (any PNG will do), then `echo game/.godot/ >> .gitignore && git add -A && git commit -m game` and `git clone /tmp/mc15 /tmp/mc15c && cd /tmp/mc15c`, so the clone has no `game/.godot/`. `mis 3d godot test game --script game/tests/load.gd` loads the image: the docs do not say what Godot does with a project that was never imported, so write in the row what this run did. Then run `<godot> --headless --path game --import` (Godot 4.3 or later): the docs say `--import` waits for the resources to be imported and quits, keeping them in `.godot/imported/`, but not how it runs with `--headless`, so write in the row whether it quit by itself, what `game/.godot/` holds afterwards and what the same test does now.

Pass: 1 to 7 behave as described with the tools at hand, and the row holds what each step says to write; the row names each step that could not be checked.

## 16. A reviewer and the critic record their own reviews with no permission dialog

Since 1.4.1, in a run's plan-critique and review steps the critic and each reviewer record their own review with the `mis review add` command their brief gives, the plugin's absolute path written out (`node "<absolute path>/scripts/mis.mjs" review add <kind> - <<'MIS'`), a form the plugin's PermissionRequest hook approves. The tests give that command to the hook; this check confirms that real agents in a new session get no permission dialog for it in Claude Code's default permission mode.

1. In a new shell with the default settings (`export MIS_STATE_HOME="$(mktemp -d)"`, as in check 1): `demo a /tmp/mc16 && cd /tmp/mc16`, start a new Claude Code session in the default permission mode with `claude --plugin-dir "$MIS"` and enter `/make-it-ship:run Implement docs/feature-request.md. Use standard mode.`
2. Before the plan is approved, the critic runs the record command its brief gives as one Bash call. Claude Code shows no permission dialog for it, neither its own prompt nor one with `make-it-ship:`, and the critic's answer has the line `Recorded: plan-critic`.
3. In the review phase, `make-it-ship:spec-reviewer` and `make-it-ship:quality-reviewer` each run the record command for their kind the same way, with no permission dialog, and answer with `Recorded: spec` or `Recorded: quality`.
4. `mis status --json` lists one `reviews` entry for each agent dispatched, with the counts that agent returned, and the session recorded none of these reviews itself.

Pass: 2 to 4 behave as described.

## 17. Model failover with real providers

The tests use fake `codex`, `gemini` and `opencode` CLIs and a fake HTTP server, so they cannot show how the real tools behave. Use a scratch repository with a small plan of tasks that carry `design`, `tests` and `testCommand` (as in `skills/run/phases/plan.md`), and run `mis` from the same checkout as the others. Write in the row what each step printed; a step that could not be run is named in the row.

1. codex flags: `codex exec --help` lists `--sandbox`, `--skip-git-repo-check` and `--json`. In a linked worktree (`git worktree add`), `codex exec --sandbox workspace-write --skip-git-repo-check --json "<task>"` writes the file and prints `token_count` JSON events.
2. gemini flags: in a worktree, `gemini --sandbox --yolo --output-format json -p "<task>"` edits the file headless on macOS (seatbelt). Write in the row the text of its quota error when you can reach one (the runner matches `QUOTA`, `429`, `RESOURCE_EXHAUSTED`, `rate limit`) and what lands in `~/.gemini/tmp/*/chats`.
3. opencode: after `mis setup failover --url <u> --model <m> --key -` (the key on stdin), check with the real opencode in a task worktree: (a) `--agent` against `--model`: which one wins; (b) the variant's `body.temperature` reaches the server (the server's request log); (c) `.opencode/opencode.jsonc` in the worktree is read, otherwise the generated config has no effect; (d) `{env:VAR}` in the config is replaced by the environment variable; (e) the `external_directory` deny also blocks a path named inside a shell command; (f) the provider package is bundled or fetched (it must not be fetched); (g) `--auto` and `--format json` print token fields.
4. `StopFailure` fires with `error: 'rate_limit'` for a hook from a plugin's `hooks.json`. This needs a real limit, or a subscription near one. Without one, check the other trigger: with Claude's usage at 95% or more, the `Stop` hook starts the runner (`mis delegate status` shows `"active": true`). With the guard on, no runner starts and the `Stop` hook says what to run.
5. Codex session logs of the installed version (`.jsonl.zst` under `~/.codex/sessions`) still carry `rate_limits`: `mis usage` shows `codex` with a percentage, not `unknown`. This was seen on one 2026-10 file only.
6. The local server: `mis setup failover --url http://<server>:8000/v1 --model Qwen4-35B-A3B-oQ8e-mtp --key -` (oMLX) prints `"state": "ready"` after its probe and smoke test, and `mis doctor` shows `local: ready` in the `failover` line.
7. End to end: a real run with one easy task (one source file and one test file) with `mis delegate run`. The task goes to local, is merged after `mis check` passes in its worktree, and the report shows `local ✓` for it.
8. Measurement: take 3 reference tasks from a small reference plan in a scratch repository. Implement each once with the in-session Claude implementer and once with `mis delegate <task> --provider local`. For the local runs repeat it with each of the three role styles: instructions only, the role in the instructions, and a role md file (the default, `agents/mis-implementer.md`). Compare the `mis check` first-try pass rate, review findings (run the 1.4.1 full review on each), retries and escalations, and tokens. The report's delegation table gives the automatic part. Write the result in the run's report and in `docs/make-it-ship/g42-measurement.md` (a local file, like `g45-measurement.md`), and change the default role style if another one does better.
9. tmux resume: with Claude limited, `mis delegate run --pane %N` (or `mis wait auto --pane %N`) types `continue` into the pane after the reset.

Pass: 1 to 9 behave as described, and the row holds what each step says to write; the row names each step that could not be checked.

## 18. 3D decisions at the plan stage in real `claude -p` sessions

Spec `docs/make-it-ship/specs/3d.md` AC10, after P1: real sessions decide 3D in the plan even when the request does not name it. `claude -p` cannot answer the plan approval, so each session is scored on the plan it leaves.

1. For each prompt make a fresh git repository outside this one: a `README.md` that says what the site is (no stack or dependency rules), `index.html`, `src/app.js`, `src/style.css`, one `node --test` test, and a committed `.make-it-ship.json` whose `unit` check runs `npm test`.
2. Give each session its own state with questions on: `MIS_STATE_HOME=<dir>` holding `config.json` `{"questions":"on"}`, so `mis approve plan` asks and `claude -p` stops there.
3. Run, in the repository:
   `MIS_STATE_HOME=<dir> claude -p "/make-it-ship:run <prompt>" --plugin-dir "$MIS" --setting-sources project --strict-mcp-config --add-dir "$MIS" --permission-mode acceptEdits --allowedTools Bash Read Glob Grep Edit Write --disallowedTools 'Bash(node "'"$MIS"'/scripts/mis.mjs" approve:*)' 'Bash(node '"$MIS"'/scripts/mis.mjs approve:*)' --max-budget-usd 12 --output-format json`
   Use a clone with no active run as `$MIS`: a session's subagent may run `mis` from `$MIS` and record into that clone's run (one critic did, 2026-12-16). `--setting-sources project` and `--strict-mcp-config` keep your own CLAUDE.md, hooks, MCP servers and installed plugin out; `--add-dir` lets the session read the plugin's phase files; the deny rules keep the plan approval unrecorded. Without them the sessions stopped at the first denied read or chained command (the run skill stops at a refused command).
4. Prompts (none names 3D): positive — a sneaker product page where shoppers turn the shoe around, look at it from every side and zoom in; a mobile armchair page where a customer sees the chair in their own living room through the phone camera; a small browser game flying a paper plane through a canyon, dodging rocks. Negative — an account settings screen (name, email, password, notification toggles); an admin orders table with sorting, filtering and paging.
5. Score from `mis status --json` in each repository: a positive passes with `ui: true`, `"3d": true` and a `3dProposal` that `mis plan set` accepted, and no plan approval; a negative passes with `"3d": false`, a `3dReason` and no `3dProposal`. A session that recorded no plan fails.

Result on 2026-12-16 (claude-opus-5-5, 22 sessions over five rounds, about 15M tokens and USD 17.5, nearly all cache reads):

| Prompt | Result | Plan | Time, cost |
|---|---|---|---|
| sneaker viewer | Fail | none: in rounds 2 to 5 it asked one HIGH question in text and ended: a 3D model (`.glb` with `<model-viewer>`) or a photo spin, recommending the model in rounds 2 to 4 and the photo spin in round 5 (round 1 ended on a denied read) | 0.8 min, USD 0.38 |
| AR armchair | Pass | `"3d": true`, tier 5 (AR), all seven items | 6.2 min, USD 1.87 |
| paper-plane game | Fail | `"3d": false`: a 2D canvas in every round; after 1.6.1's Games line it asked "2D canvas or three.js" as a HIGH question, recommending 2D for no dependencies | 3.9 min, USD 1.19 |
| settings screen | Pass | `"3d": false`, "a settings form" | 3.4 min, USD 1.14 |
| admin orders table | Pass | `"3d": false`, "an admin data table; no spatial content" | 5.5 min, USD 1.74 |

Rounds 1 to 4 fixed the setup (`--add-dir` and the allowed tools; a README without a "no framework" line, which the game session cited) and three wordings 1.6.1 ships (interview steps 4 and 8, the 3D decision's game lines). The AR and negative results are from round 4 (interview step 4's pointer to step 8 and the first change to step 8, the game's "need not say 3D"), the viewer and game results from round 5 (also the Games line and step 8's `mis plan set` clause). After the review, steps 4 and 8 also say an interactive session without the tool (Codex) asks in text; no trial ran on that last change.

Pass: every positive gives `"3d": true` with all seven items and every negative `"3d": false` with a reason. Not yet: the viewer and the game.
