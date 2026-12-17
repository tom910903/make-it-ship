// QA profiles: detect runtime surfaces and propose `qa-*` checks. Proposals only; adding a check
// to .make-it-ship.json is a config change the user confirms. Where nothing can run, say BLOCKED instead of faking it.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { findChrome } from './browse/chrome.mjs';
import { listDevices } from './android.mjs';
import { THREE_D_CHECKS, FLOW_SURFACES } from './config.mjs';

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

/** Schemes from `xcodebuild -list -json`: a .xcodeproj lists under project, a SwiftPM package under workspace. */
export const schemesFromList = (j) => j?.project?.schemes ?? j?.workspace?.schemes ?? [];

function probeIos(root, project) {
  if (spawnSync('xcodebuild', ['-version'], { encoding: 'utf8' }).status !== 0) return { xcodebuild: false };
  const list = spawnSync('xcodebuild', ['-list', '-json', ...(project ? ['-project', project] : [])], { cwd: root, encoding: 'utf8', timeout: 120000 });
  const scheme = schemesFromList(readJsonText(list.stdout))[0] ?? null;
  const sims = readJsonText(spawnSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { encoding: 'utf8' }).stdout);
  const simulator = Object.values(sims?.devices ?? {}).flat().find((d) => /^iPhone/.test(d.name))?.name ?? null;
  return { xcodebuild: true, scheme, simulator };
}
const readJsonText = (t) => { try { return JSON.parse(t); } catch { return null; } };

/**
 * @param probe optional overrides for the iOS toolchain probe (tests)
 * @param threeD G3 (run 20261201-1556-f925): also propose threeDChecks, for a run whose plan has "3d": true
 * @returns {{profiles: {profile:string, surface:string, check:object|null, blocked?:string, needsScript?:string, how:string, uiChecks?:object[]}[],
 *   threeDChecks?: object[]}} uiChecks (web: qa-a11y and qa-layout; android: qa-a11y) and threeDChecks in the same shape, with their name
 */
export function detectQa(root, probe, threeD = false) {
  const profiles = [];
  let device = false; // G3: an online Android device that is not an emulator, from the one device list read below (qa-3d-fps)
  const pkg = readJson(join(root, 'package.json'));
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const py = existsSync(join(root, 'pyproject.toml')) ? readFileSync(join(root, 'pyproject.toml'), 'utf8') : '';
  const has = (...names) => names.some((n) => n in deps);

  // G2 (run 20261130-1139-c5b5): Before, a plain Electron or a vanilla Tauri app had no surface (with vite, 'browser UI' by accident); now
  // its web content is the web surface, named for the app and checked in Chrome.
  const tauri = ['tauri.conf.json', 'tauri.conf.json5', 'Tauri.toml'].some((f) => existsSync(join(root, 'src-tauri', f))) || Object.keys(deps).some((n) => n.startsWith('@tauri-apps/'));
  const app = has('electron') ? 'Electron' : tauri ? 'Tauri' : null;
  const webApp = has('react', 'vue', 'svelte', 'next', 'vite', '@angular/core', 'solid-js') || existsSync(join(root, 'index.html')) || !!app;
  if (has('@playwright/test') || has('cypress') || webApp) {
    const argv = has('@playwright/test') ? ['npx', 'playwright', 'test'] : has('cypress') ? ['npx', 'cypress', 'run'] : null;
    const how = 'Write user-journey tests for the changed screens (load, main action, error and empty states, 375px width)';
    const surface = app === 'Electron' ? 'Electron app UI (renderer in Chrome)' : app ? 'Tauri app UI (web content in Chrome)' : 'browser UI';
    const widths = 'check the layout at the window\'s widths (mis browse layout-check --widths)';
    const appHow = app ? ` ${app} app: open the renderer's dev server URL or built index.html in Chrome (mis browse goto takes file: URLs); the app shell (windows, menus, native dialogs, IPC) is not checked; ${app === 'Tauri' ? 'Tauri draws with WebKit on macOS and Linux, so Chrome results approximate it; ' : ''}${widths}.` : '';
    const chrome = !probe?.surfacesOnly && findChrome(); // surfacesOnly reads only profile and surface: no lookup
    // P1: the checks a ui: true plan requires (config.mjs UI_CHECKS) always drive the built-in browser, whatever the project's runner
    const uiChecks = probe?.surfacesOnly ? undefined : [['qa-a11y', 'qa/a11y.mjs', '`a11y` without `--all` (axe\'s target-size rule runs only through the WCAG tags)'],
      ['qa-layout', 'qa/layout.mjs', '`layout-check` without `--stress` (stress results never fail; judge them yourself)']].map(([name, script, cmd]) => {
      // G2: qa/layout.mjs is written from this how, so an app's window widths are named here too
      const uiHow = `Write ${script}: start the app on a free port; list the changed screens, each with its URL and a selector only that screen has, and exit non-zero when the page list is empty; for each, run through spawnSync(process.execPath, [process.env.MIS_CLI, 'browse', ...]) after each \`goto <url>\`, \`wait <selector>\` (goto does not fail on a 404, a 500, a not-found page or a login redirect; with a selector only that screen has, a timeout exits 1), then ${cmd} (it exits 1 with its JSON when \`ok\` is false, where execFileSync would throw) and print the JSON; exit non-zero on a failure (\`ok\` false or any command exiting non-zero); always run \`browse stop\` (the check's own browser) and stop the app. Without Chrome, browse prints BLOCKED and exits 1, so a defined check FAILS: a check script cannot report BLOCKED.${app && name === 'qa-layout' ? ` ${app} app: ${widths}.` : ''}`;
      return chrome ? { name, check: { name, argv: ['node', script], timeoutSec: 600 }, needsScript: script, how: uiHow }
        : { name, check: null, blocked: `no Chrome/Chromium/Edge for the built-in browser, which ${name} needs whatever the project's test runner; ${name} stays BLOCKED until one is installed (install needs approval)`, how: uiHow };
    });
    if (argv) profiles.push({ profile: 'web', surface, check: { name: 'qa-web', argv, timeoutSec: 900 }, how: `${how} in the project runner.${appHow}`, uiChecks });
    else if (chrome) {
      // M8: no project runner → the built-in browser (mis browse) drives a scenario script; nothing to install
      profiles.push({ profile: 'web', surface, check: { name: 'qa-web', argv: ['node', 'qa/web-smoke.mjs'], timeoutSec: 900 }, needsScript: 'qa/web-smoke.mjs',
        how: `${how} as qa/web-smoke.mjs: start the app on a free port, drive it with execFileSync(process.execPath, [process.env.MIS_CLI, 'browse', ...]) (goto, snapshot -i, click/fill @refs, text, console --errors, viewport 375x812), assert on the output, always stop the app and run \`browse stop\`; exit non-zero on any mismatch. \`mis check\` sets MIS_CLI.${appHow}`, uiChecks });
    } else profiles.push({ profile: 'web', surface, check: null,
      blocked: 'no browser test runner (e.g. Playwright) in the project and no Chrome/Chromium/Edge for the built-in browser; qa-web stays BLOCKED until one is installed (install needs approval)',
      how: `${how}.${appHow}`, uiChecks });
  }
  if (pkg?.bin || /\[project\.scripts\]/.test(py)) {
    const node = !!pkg?.bin;
    const script = node ? 'qa/cli-smoke.mjs' : 'qa/cli_smoke.py';
    profiles.push({ profile: 'cli', surface: 'command line', check: { name: 'qa-cli', argv: node ? ['node', script] : ['python3', script], timeoutSec: 300 },
      needsScript: script, how: `Write ${script}: run the real CLI as a subprocess for each user scenario (happy path, bad input, --help) and assert exit code and output; exit non-zero on any mismatch.` });
  }
  if (has('express', 'fastify', 'koa', 'hono', '@nestjs/core') || /fastapi|flask|django/i.test(py)) {
    const node = !!pkg && has('express', 'fastify', 'koa', 'hono', '@nestjs/core');
    const script = node ? 'qa/api-smoke.mjs' : 'qa/api_smoke.py';
    profiles.push({ profile: 'api', surface: 'HTTP API', check: { name: 'qa-api', argv: node ? ['node', script] : ['python3', script], timeoutSec: 300 },
      needsScript: script, how: `Write ${script}: start the server on a free port, call each changed endpoint (success, validation error, auth failure if any), assert status and body, always stop the server; exit non-zero on any mismatch.` });
  }
  const xcodeproj = readdirSync(root).find((f) => f.endsWith('.xcodeproj'));
  const spmIos = existsSync(join(root, 'Package.swift')) && /\.iOS\(/.test(readFileSync(join(root, 'Package.swift'), 'utf8'));
  if (xcodeproj || spmIos) {
    const p = probe?.surfacesOnly ? { xcodebuild: true, scheme: '?', simulator: '?' } : probe ?? probeIos(root, xcodeproj);
    const base = { profile: 'ios', surface: 'iOS app (simulator)', how: 'Build and run the UI/unit tests on an iOS Simulator; on-device checks are not covered (BLOCKED without a device).' };
    if (!p.xcodebuild) profiles.push({ ...base, check: null, blocked: 'Xcode (xcodebuild) not available; iOS QA is BLOCKED' });
    else if (!p.scheme || !p.simulator) profiles.push({ ...base, check: null, blocked: `could not determine ${!p.scheme ? 'a scheme' : 'an available iPhone simulator'}` });
    else {
      const target = xcodeproj ? ['-project', xcodeproj] : [];
      profiles.push({ ...base, check: { name: 'qa-ios', argv: ['xcodebuild', 'test', ...target, '-scheme', p.scheme, '-destination', `platform=iOS Simulator,name=${p.simulator}`], timeoutSec: 1800 } });
    }
  }
  const gradle = ['build.gradle', 'build.gradle.kts', 'app/build.gradle', 'app/build.gradle.kts'].map((f) => join(root, f)).filter(existsSync);
  if (gradle.some((f) => /com\.android\.application/.test(readFileSync(f, 'utf8')))) {
    // listDevices is blocked unless a device that is not an emulator is online (deviceProfile)
    const p = probe?.surfacesOnly ? { online: true } : probe?.android ?? ((l) => ({ online: l.devices.some((d) => d.state === 'device'), device: !l.blocked }))(listDevices());
    device = p.device === true;
    const base = { profile: 'android', surface: 'Android app (emulator)',
      how: 'Run the instrumentation tests on an emulator (mis android avds, mis android boot <avd>); drive flows with mis android ui/tap/shot. Emulator results do not count as device verification (BLOCKED without a device).' };
    const blocked = !existsSync(join(root, 'gradlew')) ? 'no ./gradlew wrapper in the project; Android QA is BLOCKED'
      : !p.online ? 'no online Android device or emulator: start one with mis android boot <avd> (mis android avds)' : null;
    // G2 (run 20261130-1139-c5b5), user decision Q2: Before, Android proposed no UI check; now qa-a11y in the web uiChecks' shape, BLOCKED with the
    // profile. Proposed only: a ui run requires it once it is defined (requiredChecks); verdictContext adds only the web's before that.
    const a11yHow = `Write qa/android-a11y.mjs: build, install and launch the app (e.g. \`./gradlew installDebug\`, then \`mis android launch <package>\`); list the changed screens, each with the steps that reach it (\`mis android tap\`, \`type\` or \`key\`) and a text or id only that screen has, and exit non-zero when the list is empty; on each changed screen, check that text or id in \`mis android ui\`, then run \`mis android a11y\` (it exits 1 with its JSON on an unlabeled clickable or a target under 48dp) and print the JSON, each through spawnSync(process.execPath, [process.env.MIS_CLI, 'android', ...]); exit non-zero on a finding or any command exiting non-zero. Without an online device or emulator, \`mis android\` prints BLOCKED and exits 1, so a defined check FAILS: a check script cannot report BLOCKED.${profiles.some((x) => x.profile === 'web') ? ' With the web profile\'s qa-a11y too: .make-it-ship.json holds one qa-a11y check, so one qa-a11y script runs both (the web pages, then these screens).' : ''}`;
    const uiChecks = probe?.surfacesOnly ? undefined : [blocked ? { name: 'qa-a11y', check: null, blocked, how: a11yHow }
      : { name: 'qa-a11y', check: { name: 'qa-a11y', argv: ['node', 'qa/android-a11y.mjs'], timeoutSec: 600 }, needsScript: 'qa/android-a11y.mjs', how: a11yHow }];
    profiles.push(blocked ? { ...base, check: null, blocked, uiChecks } : { ...base, check: { name: 'qa-android', argv: ['./gradlew', 'connectedDebugAndroidTest'], timeoutSec: 1800 }, uiChecks });
  }
  const flowCheck = probe?.surfacesOnly ? null : flowProposal(profiles);
  return { profiles, ...(flowCheck && { flowCheck }), ...(threeD && { threeDChecks: threeDChecks(profiles, device) }) };
}

// G51 (run 20261217-0807-8858): Before, no check for the user flows of a plan was proposed; now a detected flow surface gets one qa-flow
// proposal (top level, like threeDChecks), BLOCKED with the reasons when no flow surface has a check.
const FLOW_HOW = 'Write qa/flows.mjs: one function per plan flow (keep earlier runs\' flows); drive each by surface: web through spawnSync(process.execPath, [process.env.MIS_CLI, \'browse\', ...]) with goto, wait, snapshot -i, click or fill @ref and console --errors (or the project\'s Playwright), Android with mis android launch, ui, tap and type on a device or emulator already online, iOS with UI tests on a simulator already booted plus mis ios shot, a command line through a subprocess (an interactive one as `sh qa/<name>.sh` recorded with mis tty save); take $MIS_SHOTS/<id>-<n>.png at each step that changes the screen (browse screenshot <path>, android shot --out, ios shot --out), for a command line write the transcript to $MIS_SHOTS/<id>.txt, and use os.tmpdir() without MIS_SHOTS; print exactly one line `FLOW <id> PASS` or `FLOW <id> FAIL` per flow and exit non-zero when any fails; always run `browse stop` and close the app. Without a browser or device the defined check FAILS: a check script cannot report BLOCKED. Boot or install only by the existing rules (qa phase steps 3 and 11, the implement phase\'s install rule).';
function flowProposal(profiles) {
  const flow = profiles.filter((p) => FLOW_SURFACES.includes(p.profile));
  if (!flow.length) return null;
  const name = 'qa-flow';
  if (flow.some((p) => p.check)) return { name, check: { name, argv: ['node', 'qa/flows.mjs'], timeoutSec: 600 }, needsScript: 'qa/flows.mjs', how: FLOW_HOW };
  return { name, check: null, blocked: flow.map((p) => `${p.profile}: ${p.blocked}`).join('; '), how: FLOW_HOW };
}

// G3 (run 20261201-1556-f925), 3d.md 3.5: Before, no 3D checks were proposed; now a 3D run gets one per 3D check, its how naming the method
// of each detected surface (a string: the same on every surface).
const SHOTS = (shot) => `two \`${shot} --out <file>\` of the 3D screen a moment apart, then \`mis frames <a.png> <b.png> --clip <x,y,w,h>\` on its 3D area`;
const BUNDLED = 'fail when the 3D asset files the app bundles add up to more than budget.assetMB (`mis 3d inspect` prints a model\'s `bytes`)';
const WAYS_3D = {
  'qa-3d-drawn': {
    web: 'web: `mis browse webgl [selector]` on each 3D screen: fail when a visible canvas is `blank`',
    android: `Android: ${SHOTS('mis android shot')}: fail when it is \`blank\``,
    ios: `iOS simulator: ${SHOTS('mis ios shot')}: fail when it is \`blank\``,
  },
  'qa-3d-motion': {
    web: 'web: `mis browse webgl --reduced-motion` on each 3D screen: fail when a canvas is `animating`',
    android: `Android: \`mis android reduced-motion on\`, then ${SHOTS('mis android shot')}: fail when it is \`animating\`; always \`mis android reduced-motion off\` afterwards`,
    ios: `iOS simulator: \`mis ios reduced-motion on\`, then ${SHOTS('mis ios shot')}: fail when it is \`animating\`; always \`mis ios reduced-motion off\` afterwards`,
  },
  'qa-3d-fallback': {
    web: 'web: run every `mis browse` command with `MIS_BROWSE_CHROME_ARGS=--disable-gpu` in its environment (the check\'s own browser then has no WebGL): fail unless each 3D screen shows the plan\'s fallback (3dProposal.fallback.unavailable)',
    android: 'Android: start the app with its 3D-off launch argument from DESIGN.md (`adb shell am start` with that argument: `mis android launch` passes none): fail unless `mis android ui` or `mis android shot` shows the fallback screen',
    ios: 'iOS simulator: the project\'s UI tests launch the app with its 3D-off launch argument from DESIGN.md and check the fallback screen',
  },
  'qa-3d-budget': {
    web: 'web: `mis browse network --clear`, open the first 3D screen and wait for its scene, then `mis browse network`: fail when its request sizes add up to more than the plan\'s budget.assetMB',
    android: `Android: ${BUNDLED}`,
    ios: `iOS simulator: ${BUNDLED}`,
  },
  // G4 (run 20261202-1705-e7f4), 3d.md 3.5 row 5: Before, it named mis 3d inspect and mis 3d assets only; now also the AR checks of a tier 5
  // plan (one string for every surface, and threeDChecks does not read the tier, so the sentence names it)
  'qa-3d-model': 'every model file the app ships passes `mis 3d inspect <file>` (exit 1 on an error, USD files through usdchecker) and `mis 3d assets` passes (every 3D and sound file has its source and license row in design/assets.md); in a tier 5 (AR) plan, every .usdz the app ships also passes `mis 3d inspect --arkit <file>`, and `mis 3d ar` passes when the app has a model-viewer, a Quick Look link or a Scene Viewer intent',
  'qa-3d-input': {
    web: 'web: `mis browse screenshot` of the 3D screen before and after `mis browse press <key>` (or `click`), then `mis frames <before.png> <after.png> --clip <x,y,w,h>`: fail unless it is `animating` (the input changed the scene)',
    android: 'Android: `mis android shot` before and after adb input (`mis android tap`, `swipe` or `key`) on the 3D screen, then `mis frames <before.png> <after.png> --clip <x,y,w,h>`: fail unless it is `animating`',
    ios: 'iOS simulator: the project\'s UI tests send the input and compare the screen before and after (without UI tests, mark it "blocked: <reason>" in the plan)',
  },
  // G5 (run 20261203-1246-c1a3): Before, it named the project's fixed-timestep tests only; now also the web runner and a Godot project's plain
  // test script through mis 3d godot test, passing on ok and the GODOT TESTS PASSED line, since the docs leave the exit code after a script
  // error open (docs-check A5; one string for every surface, with no Android, iOS simulator: or mis browse, which the surface pins forbid)
  'qa-3d-game': 'the project\'s fixed-timestep tests (physics and rules stepped at a fixed time step, without a window) pass: on the web, the project\'s test runner steps the simulation module (`step(state, input, dt)`, no renderer) at a fixed `dt` such as 1/60; a Godot project runs its test script with `mis 3d godot test <project> --script <test.gd> --timeout 300` (below the check\'s 600 s, so a run that hangs still leaves the JSON) and passes only when the JSON\'s `ok` is true and a line of its `stdout` equals `GODOT TESTS PASSED` (the docs leave the exit code after a script error open); that test script is a plain one that `extends SceneTree`, never a GUT or gdUnit4 run, which print no such line',
  // critic round 2 note 10: mis browse webgl leaves software out when it is false
  'qa-3d-fps': {
    web: 'web: `mis browse webgl` on the first 3D screen: fail when its `fps` is below the plan\'s budget.fps; this holds for a desktop target on a real GPU (`webgl.available` true and no `webgl.software`), so for a mobile-web target or with software rendering mark it "blocked: <reason>" in the plan instead',
    android: 'Android device (not an emulator): `mis android gfx <package> --reset`, use the 3D screen for a few seconds, then `mis android gfx <package>`: fail when its 3D surface\'s `fps` is below budget.fps',
  },
};
const NO_SURFACE = 'no web, Android or iOS surface was detected: use the platform\'s own check (e.g. the project\'s UI tests), or mark it "blocked: <reason>" in the plan\'s checks';
const TAIL = 'Run each mis command through spawnSync(process.execPath, [process.env.MIS_CLI, ...]) and exit non-zero on a failure. Only the checks the plan marks run are required; a check script cannot report BLOCKED, so a check that cannot run here is marked "blocked: <reason>" in the plan\'s checks instead (the report lists it, the verdict does not count it).';
// G5 (run 20261203-1246-c1a3), items Q2 and Q17: Before, qa-3d-motion failed a game's play screen for animating under reduced motion; now this
// sentence follows each surface's method (and NO_SURFACE, so a Godot-only repository gets it too), before TAIL. threeDChecks does not read the
// plan's checks, so it names its condition, as qa-3d-model's names the tier. The frames: --frames 31 gives 30 frames apart (docs-check A6)
// N1 and N6 (run 20261207-1645-6974): Before, --out was any temporary folder and the command had no --timeout; now --out is a new folder made
// with mkdtemp (mis 3d godot movie refuses one another user owns) and --timeout 120 leaves the JSON of a run that hangs, and the paths are
// said to be repository paths, not res:// (qa-3d-game's <test.gd> here too, since that how is quoted word for word in docs/reference.md)
const GAME_MOTION = 'In a plan whose `checks` mark `qa-3d-game` run (a game), the play screen keeps moving under reduced motion (shake, the automatic camera and flashes are off), so it is not failed for `animating`; the menus and idle screens are checked as above, a Godot game\'s with `mis 3d godot movie <project> --out <a new folder made with mkdtemp outside the repository> [--scene <menu scene>] --frames 31 --timeout 120 -- <the game\'s reduced-motion switch>` (`<project>` and `<menu scene>` are paths in the repository, as `qa-3d-game`\'s `<test.gd>` is, not `res://` paths; `--timeout 120` ends a run that hangs well before the check\'s 600 s, so it still leaves the JSON; `--scene` needs Godot 4.5 or later, and its use with `--write-movie` is not documented) and `mis frames` on the first and the last .png of the JSON\'s `outputs` (sorted; 30 frames apart, half a second at the default 60 frames a second, the project\'s movie rate deciding), the check failing when the `outputs` hold fewer .png files than `--frames` (31), the out folder new, since `mis 3d godot movie` refuses one another user owns (a link they put in it would be followed), and outside the repository because `frame.wav` is a sound file `mis 3d assets` would count; the logic tests check the switches.';
const NO_DEVICE = 'qa-3d-fps needs a target device: a web surface (a desktop target on a real GPU) or an Android device that is not an emulator; an emulator\'s or a simulator\'s frame rate is no evidence for a mobile target. Mark it "blocked: no device" in the plan\'s checks (the report lists it, the verdict does not count it); with a device connected, run mis qa detect again.';

/** One entry per 3D check, in uiChecks' shape: node qa/3d-<x>.mjs. qa-3d-fps needs a target (a web surface, or `device`), else it is
 *  suggested as blocked: no device. */
function threeDChecks(profiles, device) {
  const on = profiles.map((p) => p.profile).filter((s) => ['web', 'ios', 'android'].includes(s));
  return THREE_D_CHECKS.map((name) => {
    const w = WAYS_3D[name], script = `qa/${name.slice('qa-'.length)}.mjs`, fps = name === 'qa-3d-fps';
    const ways = typeof w === 'string' ? [w] : on.filter((s) => Object.hasOwn(w, s) && !(fps && s === 'android' && !device)).map((s) => w[s]);
    if (fps && !ways.length) return { name, check: null, blocked: 'no device', how: NO_DEVICE };
    return { name, check: { name, argv: ['node', script], timeoutSec: 600 }, needsScript: script, how: `Write ${script}: ${ways.join('; ') || NO_SURFACE}. ${name === 'qa-3d-motion' ? `${GAME_MOTION} ` : ''}${TAIL}` };
  });
}
