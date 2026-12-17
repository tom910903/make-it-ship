import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { makeRepo, mis, ROOT, fakeHome, SYS_PATH } from '../helpers.mjs';
import { detectQa } from '../../scripts/lib/qa.mjs';
import { loadRun } from '../../scripts/lib/state.mjs';
import { findChrome } from '../../scripts/lib/browse/chrome.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const by = (r) => Object.fromEntries(r.profiles.map((p) => [p.profile, p]));

test('qa detect: web with Playwright → its runner; without one → built-in browser script (BLOCKED only without any browser)', () => {
  const pw = makeRepo({ 'package.json': { devDependencies: { '@playwright/test': '1' }, dependencies: { react: '18' } } });
  const a = by(ok(mis(pw, ['qa', 'detect'])));
  assert.deepEqual(a.web.check, { name: 'qa-web', argv: ['npx', 'playwright', 'test'], timeoutSec: 900 });
  const bare = makeRepo({ 'package.json': { dependencies: { vite: '5' } }, 'index.html': '<html></html>' });
  const b = by(ok(mis(bare, ['qa', 'detect'])));
  if (findChrome()) {
    assert.deepEqual(b.web.check, { name: 'qa-web', argv: ['node', 'qa/web-smoke.mjs'], timeoutSec: 900 });
    assert.equal(b.web.needsScript, 'qa/web-smoke.mjs');
    assert.match(b.web.how, /MIS_CLI/);
    assert.equal(b.web.blocked, undefined);
  } else {
    assert.equal(b.web.check, null);
    assert.match(b.web.blocked, /no browser test runner.*no Chrome/);
  }
  const none = by(ok(mis(bare, ['qa', 'detect'], { env: { MIS_BROWSER: '/nonexistent/chrome' } })));
  assert.equal(none.web.check, null);
  assert.match(none.web.blocked, /no browser test runner.*no Chrome/);
});

test('mis check exposes MIS_CLI so qa scripts can drive mis browse', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { probe: { argv: ['node', '-e', 'process.exit(require("fs").existsSync(process.env.MIS_CLI) && /mis\\.mjs$/.test(process.env.MIS_CLI) ? 0 : 3)'] } } } });
  ok(mis(dir, ['start', '--input', 'probe', '--mode', 'quick']));
  assert.equal(ok(mis(dir, ['check', 'probe'])).status, 'PASS');
});

test('qa detect: CLI and API surfaces propose scenario scripts the model writes under qa/', () => {
  const cli = by(detectQa(makeRepo({ 'package.json': { bin: { tool: 'bin/tool.js' } } })));
  assert.deepEqual(cli.cli.check.argv, ['node', 'qa/cli-smoke.mjs']);
  assert.equal(cli.cli.needsScript, 'qa/cli-smoke.mjs');
  const api = by(detectQa(makeRepo({ 'package.json': { dependencies: { express: '4' } } })));
  assert.deepEqual(api.api.check.argv, ['node', 'qa/api-smoke.mjs']);
  const py = by(detectQa(makeRepo({ 'pyproject.toml': '[project]\nname="x"\ndependencies=["fastapi"]\n[project.scripts]\nx="x:main"\n' })));
  assert.deepEqual(py.cli.check.argv, ['python3', 'qa/cli_smoke.py']);
  assert.deepEqual(py.api.check.argv, ['python3', 'qa/api_smoke.py']);
});

test('qa detect: iOS project → simulator xcodebuild test check (or BLOCKED without Xcode)', () => {
  const r = by(detectQa(makeRepo({ 'App.xcodeproj/project.pbxproj': '// fake', 'App/ContentView.swift': 'import SwiftUI\n' }), { xcodebuild: false }));
  assert.equal(r.ios.check, null);
  assert.match(r.ios.blocked, /Xcode/);
  const s = by(detectQa(makeRepo({ 'App.xcodeproj/project.pbxproj': '// fake' }), { xcodebuild: true, scheme: 'App', simulator: 'iPhone 16' }));
  assert.deepEqual(s.ios.check.argv, ['xcodebuild', 'test', '-project', 'App.xcodeproj', '-scheme', 'App', '-destination', 'platform=iOS Simulator,name=iPhone 16']);
});

test('qa detect: Android app → connected instrumentation tests via gradlew (emulator; BLOCKED with nothing online)', () => {
  const files = { 'settings.gradle.kts': '', 'gradlew': '#!/bin/sh\n', 'app/build.gradle.kts': 'plugins { id("com.android.application") }\n' };
  const r = by(detectQa(makeRepo(files), { android: { online: true } }));
  assert.equal(r.android.surface, 'Android app (emulator)');
  assert.deepEqual(r.android.check.argv, ['./gradlew', 'connectedDebugAndroidTest']);
  assert.match(r.android.how, /emulator results do not count as device verification/i);
  assert.match(by(detectQa(makeRepo(files), { android: { online: false } })).android.blocked, /no online Android device or emulator.*mis android boot/);
  const { gradlew, ...noWrapper } = files;
  assert.match(by(detectQa(makeRepo(noWrapper), { android: { online: true } })).android.blocked, /gradlew/);
  assert.equal(by(detectQa(makeRepo({ 'build.gradle': 'apply plugin: "java"\n' }))).android, undefined);
});

test('qa detect: library without a runtime surface → no profiles', () => {
  assert.deepEqual(detectQa(makeRepo({ 'package.json': { name: 'lib', main: 'index.js' } })).profiles, []);
});

test('standard/full: a detected user-facing surface makes its qa-* check required even if undefined (§14.1)', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } }, 'package.json': { bin: { t: 'bin/t.js' } } });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  assert.deepEqual(Object.keys(ok(mis(dir, ['verdict'])).checks), ['unit'], 'quick: unit only');
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
  const v = ok(mis(dir, ['verdict']));
  assert.equal(v.checks['qa-cli'], 'MISSING');
  assert.ok(v.reasons.some((r) => /qa-cli/.test(r)), v.reasons.join());
});

test('BSP QA profile was removed by user decision: Yocto / Buildroot / kernel trees get no bsp surface', () => {
  for (const files of [{ 'conf/local.conf': '', 'oe-init-build-env': '' }, { 'Config.in': '', 'package/Config.in': '', Makefile: 'BR2_VERSION := 1\n' }, { Kbuild: '', Kconfig: '', 'arch/arm64/Kconfig': '' }]) {
    assert.equal(by(detectQa(makeRepo(files))).bsp, undefined);
  }
});

test('iOS scheme discovery reads project or workspace listings (SwiftPM has no .xcodeproj)', async () => {
  const { schemesFromList } = await import('../../scripts/lib/qa.mjs');
  assert.deepEqual(schemesFromList({ project: { schemes: ['App'] } }), ['App']);
  assert.deepEqual(schemesFromList({ workspace: { schemes: ['Pkg', 'Pkg-Package'] } }), ['Pkg', 'Pkg-Package']);
  assert.deepEqual(schemesFromList(null), []);
  const r = by(detectQa(makeRepo({ 'Package.swift': '// swift-tools-version:5.9\nlet p = Package(name: "Pkg", platforms: [.iOS(.v16)])\n' }), { xcodebuild: true, scheme: 'Pkg', simulator: 'iPhone 16' }));
  assert.deepEqual(r.ios.check.argv, ['xcodebuild', 'test', '-scheme', 'Pkg', '-destination', 'platform=iOS Simulator,name=iPhone 16']);
});

// P1: the web profile proposes the accessibility and layout checks of ui runs; they drive the built-in browser whatever the runner.
test('qa detect: the web profile carries uiChecks qa-a11y and qa-layout (scripts on mis browse); without Chrome they are BLOCKED with no argv, also with Playwright', () => {
  const bare = makeRepo({ 'package.json': { dependencies: { vite: '5' } }, 'index.html': '<html></html>' });
  const pw = makeRepo({ 'package.json': { devDependencies: { '@playwright/test': '1' } } });
  for (const dir of [bare, pw]) {
    const r = ok(mis(dir, ['qa', 'detect'], { env: { MIS_BROWSER: process.execPath } })); // any file is a browser to detect
    assert.deepEqual(r.profiles.map((p) => p.profile), ['web'], 'one profile per surface');
    const [a11y, layout] = r.profiles[0].uiChecks;
    assert.deepEqual(a11y.check, { name: 'qa-a11y', argv: ['node', 'qa/a11y.mjs'], timeoutSec: 600 });
    assert.deepEqual(layout.check, { name: 'qa-layout', argv: ['node', 'qa/layout.mjs'], timeoutSec: 600 });
    for (const u of [a11y, layout]) {
      assert.equal(u.name, u.check.name);
      assert.equal(u.needsScript, u.check.argv[1]);
      for (const re of [/free port/, /goto/, /spawnSync/, /exit non-zero/, /`browse stop`/, /stop the app/, /without Chrome[^.]*a defined check FAILS/i]) assert.match(u.how, re, `${u.name}: ${re}`);
    }
    for (const u of [a11y, layout]) for (const re of [/after each `goto <url>`, `wait <selector>`[^.]*a selector only that screen has/, /a timeout exits 1/, /exit non-zero when the page list is empty/]) assert.match(u.how, re, `${u.name}: ${re}`);
    assert.match(a11y.how, /`a11y` without `--all`/);
    assert.match(layout.how, /`layout-check` without `--stress`/);
    const none = ok(mis(dir, ['qa', 'detect'], { env: { MIS_BROWSER: '/nonexistent/chrome' } })).profiles[0].uiChecks;
    assert.deepEqual(none.map((u) => u.name), ['qa-a11y', 'qa-layout']);
    for (const u of none) {
      assert.equal(u.check, null);
      assert.ok(!('argv' in u) && !('needsScript' in u), JSON.stringify(u));
      assert.match(u.blocked, /no Chrome/);
    }
  }
});

test('qa phase: qa-a11y and qa-layout are required for ui runs only, also in the step on adding checks; a check script cannot report BLOCKED', () => {
  const qa = readFileSync(join(ROOT, 'skills/run/phases/qa.md'), 'utf8');
  const intro = qa.split('\n').find((l) => l.startsWith('Real-use verification'));
  const adding = qa.split('\n').find((l) => l.startsWith('4. '));
  for (const t of [intro, adding]) assert.match(t, /`qa-a11y` and `qa-layout`[^.]*required for ui runs only/);
  assert.match(intro, /`ui: true`/);
  assert.match(intro, /^Real-use[^\n]*Every `qa-\*` check defined in `\.make-it-ship\.json` but `qa-a11y` and `qa-layout` is \*\*required\*\* in Standard\/Full/);
  assert.match(intro, /`required\.standard` \(Standard and Full\) or `required\.full` \(Full; Standard does not read it\)/);
  for (const re of [/uiChecks/, /cannot report BLOCKED/, /without Chrome[^.]*a defined check FAILS/i, /own browser/, /signs in itself/]) assert.match(adding, re);
});

// G2 (run 20261130-1139-c5b5): Electron and Tauri draw their UI with web content, so the web profile, named for the app, checks it in Chrome.
const PAGE = '<!doctype html><title>x</title>\n';
const ELECTRON = { 'package.json': { name: 'e', main: 'main.js', devDependencies: { electron: '33.0.0' } }, 'src/index.html': PAGE };
const TAURI = { 'src-tauri/tauri.conf.json': { productName: 't', build: { frontendDist: '../src' }, app: { windows: [{ width: 800, height: 600 }] } }, 'src/index.html': PAGE };
const E_UI = 'Electron app UI (renderer in Chrome)', T_UI = 'Tauri app UI (web content in Chrome)';
const SHELL = [/open the renderer's dev server URL or built index\.html in Chrome \(mis browse goto takes file: URLs\)/, /the app shell \(windows, menus, native dialogs, IPC\) is not checked/];
const WIDTHS = /check the layout at the window's widths \(mis browse layout-check --widths\)/;
const WEBKIT = /Tauri draws with WebKit on macOS and Linux, so Chrome results approximate it/;

test('qa detect (G2): a plain Electron app and a vanilla Tauri app get one web profile named for the app, with the how sentence and the UI checks; electron-vite keeps one web profile', () => {
  const vite = { 'package.json': { devDependencies: { electron: '33.0.0', 'electron-vite': '2', vite: '5', react: '18' } } };
  for (const [name, files, surface] of [['Electron', ELECTRON, E_UI], ['Tauri', TAURI, T_UI], ['electron-vite', vite, E_UI]]) {
    const r = ok(mis(makeRepo(files), ['qa', 'detect'], { env: { MIS_BROWSER: process.execPath } })); // any file is a browser to detect
    assert.deepEqual(r.profiles.map((p) => p.profile), ['web'], `${name}: one profile per surface`);
    const [web] = r.profiles;
    assert.equal(web.surface, surface, name);
    assert.deepEqual(web.check, { name: 'qa-web', argv: ['node', 'qa/web-smoke.mjs'], timeoutSec: 900 }, name);
    for (const re of [...SHELL, WIDTHS]) assert.match(web.how, re, `${name}: ${re}`);
    if (name === 'Tauri') assert.match(web.how, WEBKIT); else assert.doesNotMatch(web.how, /WebKit/, name);
    assert.deepEqual(web.uiChecks.map((u) => u.check), [{ name: 'qa-a11y', argv: ['node', 'qa/a11y.mjs'], timeoutSec: 600 }, { name: 'qa-layout', argv: ['node', 'qa/layout.mjs'], timeoutSec: 600 }], name);
    const [a11y, layout] = web.uiChecks;
    assert.match(layout.how, WIDTHS, `${name}: qa/layout.mjs is written from this how`);
    assert.match(layout.how, /without Chrome[^.]*a defined check FAILS/i, name);
    assert.doesNotMatch(a11y.how, /--widths/, name);
  }
  // the project's runner and no browser at all: the same surface and sentence
  const pw = ok(mis(makeRepo({ 'package.json': { devDependencies: { electron: '33.0.0', '@playwright/test': '1' } } }), ['qa', 'detect'], { env: { MIS_BROWSER: process.execPath } })).profiles;
  assert.deepEqual(pw.map((p) => [p.profile, p.surface, p.check.argv]), [['web', E_UI, ['npx', 'playwright', 'test']]]);
  for (const re of [...SHELL, WIDTHS]) assert.match(pw[0].how, re);
  const none = ok(mis(makeRepo(TAURI), ['qa', 'detect'], { env: { MIS_BROWSER: '/nonexistent/chrome' } })).profiles;
  assert.deepEqual(none.map((p) => [p.profile, p.surface, p.check]), [['web', T_UI, null]]);
  for (const re of [...SHELL, WEBKIT, WIDTHS]) assert.match(none[0].how, re);
  assert.match(none[0].blocked, /no browser test runner.*no Chrome/);
  assert.deepEqual(none[0].uiChecks.map((u) => u.check), [null, null]);
  // the other Tauri markers
  for (const files of [{ 'src-tauri/tauri.conf.json5': '{}\n' }, { 'src-tauri/Tauri.toml': '[build]\n' }, { 'package.json': { dependencies: { '@tauri-apps/api': '2' } } }]) {
    assert.deepEqual(detectQa(makeRepo(files), { surfacesOnly: true }).profiles.map((p) => [p.profile, p.surface]), [['web', T_UI]], JSON.stringify(files));
  }
});

// G2 (run 20261130-1139-c5b5), user decision Q2: Android proposes qa-a11y (mis android a11y on each changed screen), required only once defined.
test('qa detect (G2): the android profile carries uiChecks [qa-a11y] in the web profile\'s shape, BLOCKED with no device online or no gradlew, none under surfacesOnly; with a web profile too one qa-a11y script runs both', () => {
  const files = { 'settings.gradle.kts': '', 'gradlew': '#!/bin/sh\n', 'app/build.gradle.kts': 'plugins { id("com.android.application") }\n' };
  const { uiChecks } = by(detectQa(makeRepo(files), { android: { online: true } })).android;
  assert.deepEqual(uiChecks?.map((u) => u.name), ['qa-a11y']);
  const [u] = uiChecks;
  assert.deepEqual(u.check, { name: 'qa-a11y', argv: ['node', 'qa/android-a11y.mjs'], timeoutSec: 600 });
  assert.equal(u.needsScript, 'qa/android-a11y.mjs');
  assert.equal(u.blocked, undefined);
  for (const re of [/launch the app/, /`mis android a11y`/, /each changed screen/, /exit non-zero on a finding/, /process\.env\.MIS_CLI/, /a defined check FAILS: a check script cannot report BLOCKED/]) assert.match(u.how, re, `${re}`);
  assert.doesNotMatch(u.how, /runs both/);
  const { gradlew, ...noWrapper } = files;
  for (const [f, android, re] of [[files, { online: false }, /no online Android device or emulator/], [noWrapper, { online: true }, /gradlew/]]) {
    const [b, ...more] = by(detectQa(makeRepo(f), { android })).android.uiChecks;
    assert.equal(more.length, 0);
    assert.equal(b.name, 'qa-a11y');
    assert.equal(b.check, null);
    assert.ok(!('argv' in b) && !('needsScript' in b), JSON.stringify(b));
    assert.match(b.blocked, re);
    assert.match(b.how, /`mis android a11y`/);
  }
  assert.equal(by(detectQa(makeRepo(files), { surfacesOnly: true })).android.uiChecks, undefined);
  const both = by(detectQa(makeRepo({ ...files, 'package.json': { dependencies: { react: '18' } } }), { android: { online: true } }));
  assert.ok(both.web);
  assert.match(both.android.uiChecks[0].how, /one qa-a11y script runs both/);
});

// G3 (run 20261201-1556-f925), criterion 7: Before, mis qa detect proposed no 3D checks; now a run that is not finished and whose plan has
// "3d": true gets threeDChecks: one entry per 3D check (node qa/3d-<x>.mjs) with a how naming each detected surface's method, and
// qa-3d-fps proposed only with a target (a web surface, or an Android device that is not an emulator), else suggested as blocked: no device.
const X3D = ['drawn', 'motion', 'fallback', 'budget', 'model', 'input', 'game', 'fps'];
const PLAN_3D = { goal: 'Show the lamp', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }], '3d': true, '3dProposal': {
  tier: { level: 4, belowFails: 'a turntable video cannot be turned by the user' },
  tech: [{ platform: 'web', name: 'three.js', docs: 'https://threejs.org/docs/', version: 'r170' }],
  assets: [{ what: 'lamp model', source: 'blender', path: 'assets/lamp.glb' }],
  installs: ['three'], budget: { fps: 60, assetMB: 5 },
  fallback: { reducedMotion: 'the lamp stands still', unavailable: 'a still image of the lamp' },
  checks: { ...Object.fromEntries(X3D.map((x) => [`qa-3d-${x}`, 'run'])), 'qa-3d-game': 'n/a: not a game' } } };
const WEB_APP = { 'package.json': { dependencies: { vite: '5' } }, 'index.html': '<html></html>' };
const ANDROID_APP = { 'settings.gradle.kts': '', 'gradlew': '#!/bin/sh\n', 'app/build.gradle.kts': 'plugins { id("com.android.application") }\n' };
const run3d = (dir, env) => { ok(mis(dir, ['start', '--input', 'x'], { env })); ok(mis(dir, ['plan', 'set', '-'], { env, input: JSON.stringify(PLAN_3D) })); };
const hows = (c) => Object.fromEntries(c.map((e) => [e.name.slice('qa-3d-'.length), e.how]));
/** The proposed entries, as in uiChecks: [name, check, needsScript] with node qa/3d-<x>.mjs. */
const proposed = (xs) => xs.map((x) => [`qa-3d-${x}`, { name: `qa-3d-${x}`, argv: ['node', `qa/3d-${x}.mjs`], timeoutSec: 600 }, `qa/3d-${x}.mjs`]);
const EVERY = [['model', /`mis 3d inspect <file>`[^;]*`mis 3d assets`/], ['game', /the project's fixed-timestep tests/]];
const NO_DEVICE = /needs a target device[^.]*not an emulator[^"]*Mark it "blocked: no device" in the plan's checks/;

test('qa detect (G3): a 3D run on a web repository gets threeDChecks, the eight 3D checks with the web methods; qa-3d-fps is proposed with mis browse webgl\'s fps for a desktop target on a real GPU', () => {
  const dir = makeRepo(WEB_APP), env = { MIS_BROWSER: process.execPath }; // any file is a browser to detect
  run3d(dir, env);
  const r = ok(mis(dir, ['qa', 'detect'], { env }));
  assert.deepEqual(r.profiles.map((p) => p.profile), ['web'], 'the profiles as before');
  assert.deepEqual(r.threeDChecks.map((e) => [e.name, e.check, e.needsScript]), proposed(X3D));
  const how = hows(r.threeDChecks);
  for (const [x, re] of [['drawn', /^Write qa\/3d-drawn\.mjs: web: `mis browse webgl \[selector\]`/], ['motion', /web: `mis browse webgl --reduced-motion`/],
    ['fallback', /web: [^;]*`MIS_BROWSE_CHROME_ARGS=--disable-gpu`/], ['budget', /web: `mis browse network --clear`, open the first 3D screen[^;]*`mis browse network`[^;]*budget\.assetMB/],
    ['input', /web: `mis browse screenshot` [^;]*before and after `mis browse press <key>`[^;]*`mis frames <before\.png> <after\.png>/],
    ['fps', /web: `mis browse webgl` on the first 3D screen: fail when its `fps` is below the plan's budget\.fps/], ...EVERY]) assert.match(how[x], re, x);
  assert.match(how.fps, /holds for a desktop target on a real GPU \(`webgl\.available` true and no `webgl\.software`\), so for a mobile-web target or with software rendering mark it "blocked: <reason>" in the plan/);
  assert.doesNotMatch(how.fps, /webgl\.software` false/, 'mis browse webgl leaves software out when it is false (critic round 2 note 10)');
  for (const [x, h] of Object.entries(how)) {
    assert.match(h, /spawnSync\(process\.execPath, \[process\.env\.MIS_CLI, \.\.\.\]\)[^.]*exit non-zero on a failure\. Only the checks the plan marks run are required/, x);
    assert.doesNotMatch(h, /Android|iOS simulator:|no web, Android or iOS surface/, `${x}: only the detected surface`);
  }
});

/** A stub adb that logs its calls and lists the given devices. mis runs with fakeHome's HOME and ANDROID_HOME and ANDROID_SDK_ROOT set to
 *  '' (as mis-android.test.mjs does), so the SDK under ~/Library/Android/sdk on a developer Mac is never reached. */
function adbStub(devices) {
  const h = fakeHome(), log = join(h.home, 'adb.log');
  writeFileSync(join(h.bin, 'adb'), `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
if (a.join(' ') === 'devices -l') process.stdout.write(${JSON.stringify(`List of devices attached\n${devices}\n`)});
else if (a.join(' ').endsWith('getprop ro.kernel.qemu')) process.stdout.write('\\n');
`, { mode: 0o755 });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { env: { ...h.env, PATH: `${h.bin}:${SYS_PATH}`, ANDROID_HOME: '', ANDROID_SDK_ROOT: '' }, calls };
}

test('qa detect (G3): a 3D run on an Android repository gets the Android methods; qa-3d-fps is proposed with mis android gfx when the device list has a device that is not an emulator, and suggested as blocked: no device with only an emulator; the device list is read once (a stub adb)', () => {
  for (const [devices, device, adbCalls] of [
    ['R5CT1 device usb:1 model:SM_G991N', true, [['devices', '-l'], ['-s', 'R5CT1', 'shell', 'getprop', 'ro.kernel.qemu']]],
    ['emulator-5554 device model:sdk_gphone64', false, [['devices', '-l']]],
  ]) {
    const a = adbStub(devices), dir = makeRepo(ANDROID_APP);
    run3d(dir, a.env);
    assert.deepEqual(a.calls(), [], `${devices}: mis start and mis plan set call no adb`);
    const r = ok(mis(dir, ['qa', 'detect'], { env: a.env }));
    assert.deepEqual(a.calls(), adbCalls, `${devices}: one device list, the one detectQa reads (no second adb call)`);
    assert.deepEqual([r.profiles.map((p) => p.profile), r.profiles[0].check?.argv], [['android'], ['./gradlew', 'connectedDebugAndroidTest']], 'the profile as before');
    const how = hows(r.threeDChecks);
    for (const [x, re] of [['drawn', /^Write qa\/3d-drawn\.mjs: Android: two `mis android shot --out <file>` of the 3D screen[^;]*`mis frames <a\.png> <b\.png> --clip <x,y,w,h>`/],
      ['motion', /Android: `mis android reduced-motion on`[^;]*`mis android shot[^;]*`mis frames[^;]*; always `mis android reduced-motion off` afterwards/],
      ['fallback', /Android: start the app with its 3D-off launch argument from DESIGN\.md \(`adb shell am start`/],
      ['input', /Android: `mis android shot` before and after adb input \(`mis android tap`, `swipe` or `key`\)[^;]*`mis frames/], ...EVERY]) assert.match(how[x], re, `${devices}: ${x}`);
    for (const [x, h] of Object.entries(how)) assert.doesNotMatch(h, /mis browse|iOS simulator:/, `${devices}, ${x}: only the detected surface`);
    const fps = r.threeDChecks.at(-1);
    if (device) {
      assert.deepEqual([fps.name, fps.check, fps.needsScript, fps.blocked], [...proposed(['fps'])[0], undefined]);
      assert.match(fps.how, /^Write qa\/3d-fps\.mjs: Android device \(not an emulator\): `mis android gfx <package> --reset`, use the 3D screen for a few seconds, then `mis android gfx <package>`: fail when its 3D surface's `fps` is below budget\.fps\./);
    } else {
      assert.deepEqual([fps.name, fps.check, fps.blocked, 'needsScript' in fps], ['qa-3d-fps', null, 'no device', false]);
      assert.match(fps.how, NO_DEVICE);
    }
  }
});

test('qa detect (G3): with no web, Android or iOS surface the how says to use the platform\'s own check or mark it blocked in the plan, and qa-3d-fps is suggested as blocked: no device; an iOS simulator gets mis ios shot, mis ios reduced-motion and the project\'s UI tests, and no fps', () => {
  const dir = makeRepo();
  run3d(dir);
  const c = ok(mis(dir, ['qa', 'detect'])).threeDChecks;
  assert.deepEqual(c.slice(0, -1).map((e) => [e.name, e.check, e.needsScript]), proposed(X3D.slice(0, -1)));
  const how = hows(c);
  for (const x of ['drawn', 'motion', 'fallback', 'budget', 'input']) assert.match(how[x], new RegExp(`^Write qa/3d-${x}\\.mjs: no web, Android or iOS surface was detected: use the platform's own check \\(e\\.g\\. the project's UI tests\\), or mark it "blocked: <reason>" in the plan's checks\\. `), x);
  for (const [x, re] of EVERY) { assert.match(how[x], re, x); assert.doesNotMatch(how[x], /no web, Android or iOS surface/, x); }
  assert.deepEqual([c.at(-1).name, c.at(-1).check, c.at(-1).blocked], ['qa-3d-fps', null, 'no device']);
  assert.match(c.at(-1).how, NO_DEVICE);
  // iOS: probed with fixed answers here (no xcodebuild, no simulator)
  const ios = detectQa(makeRepo({ 'App.xcodeproj/project.pbxproj': '// fake' }), { xcodebuild: true, scheme: 'App', simulator: 'iPhone 16' }, true).threeDChecks;
  const ih = hows(ios);
  for (const [x, re] of [['drawn', /iOS simulator: two `mis ios shot --out <file>`[^;]*`mis frames/], ['motion', /iOS simulator: `mis ios reduced-motion on`[^;]*`mis ios shot[^;]*`mis frames[^;]*; always `mis ios reduced-motion off` afterwards/],
    ['fallback', /iOS simulator: the project's UI tests launch the app with its 3D-off launch argument from DESIGN\.md/], ['input', /iOS simulator: the project's UI tests send the input/], ...EVERY]) assert.match(ih[x], re, `iOS: ${x}`);
  assert.deepEqual([ios.at(-1).check, ios.at(-1).blocked], [null, 'no device'], 'a simulator\'s frame rate is no evidence for a mobile target');
});

// G4 (run 20261202-1705-e7f4): Before, qa-3d-model's how named mis 3d inspect and mis 3d assets only; now it adds after mis 3d assets that
// in a tier 5 (AR) plan every .usdz the app ships also passes mis 3d inspect --arkit and mis 3d ar passes when the app has an AR entry
// point. The how is one string for every surface (threeDChecks does not read the tier); the tests above keep their pins on it.
test('qa detect (G4): qa-3d-model\'s how, the same on every surface, adds after mis 3d assets that in a tier 5 (AR) plan every .usdz passes mis 3d inspect --arkit and mis 3d ar passes when the app has a model-viewer, a Quick Look link or a Scene Viewer intent', () => {
  const model = [[WEB_APP, ['web']], [ANDROID_APP, ['android']], [{ 'App.xcodeproj/project.pbxproj': '// fake' }, ['ios']], [undefined, []]].map(([files, surfaces]) => {
    const r = detectQa(makeRepo(files), { surfacesOnly: true }, true); // surfacesOnly: no Chrome, adb or xcodebuild lookup
    assert.deepEqual(r.profiles.map((p) => p.profile), surfaces);
    return hows(r.threeDChecks).model;
  });
  assert.equal(new Set(model).size, 1, 'one how on every surface and with none');
  assert.match(model[0], /^Write qa\/3d-model\.mjs: every model file the app ships passes `mis 3d inspect <file>` [^;]*`mis 3d assets` passes \([^)]*\); in a tier 5 \(AR\) plan, every \.usdz the app ships also passes `mis 3d inspect --arkit <file>`, and `mis 3d ar` passes when the app has a model-viewer, a Quick Look link or a Scene Viewer intent\. Run each mis command /);
});

// G5 (run 20261203-1246-c1a3): Before, qa-3d-game's how named the project's fixed-timestep tests only, and qa-3d-motion's failed a game's
// play screen for animating under reduced motion. Now qa-3d-game's (one string for every surface) also names the web runner and mis 3d godot
// test, passing on ok and a GODOT TESTS PASSED line; qa-3d-motion's gets one sentence after each surface's method (or the no-surface
// sentence), before the tail: the game exception, a Godot game's menus checked with mis 3d godot movie and mis frames, failing on fewer .png
// files than --frames. threeDChecks does not read the plan's checks, so the sentence names its condition (item Q2). The tests above keep their pins.
const GAME = "the project's fixed-timestep tests (physics and rules stepped at a fixed time step, without a window) pass: on the web, the project's test runner steps the simulation module (`step(state, input, dt)`, no renderer) at a fixed `dt` such as 1/60; a Godot project runs its test script with `mis 3d godot test <project> --script <test.gd> --timeout 300` (below the check's 600 s, so a run that hangs still leaves the JSON) and passes only when the JSON's `ok` is true and a line of its `stdout` equals `GODOT TESTS PASSED` (the docs leave the exit code after a script error open); that test script is a plain one that `extends SceneTree`, never a GUT or gdUnit4 run, which print no such line";
// N1 and N6 (run 20261207-1645-6974): Before, the movie command named a temporary folder and no --timeout, and said nothing of the
// paths' form; now --out is a new folder made with mkdtemp outside the repository (mis 3d godot movie refuses one another user owns),
// --timeout 120 keeps a hanging run below the check's 600 s, and <menu scene>, as qa-3d-game's <test.gd>, is a repository path, not res://
const GAME_MOTION = "In a plan whose `checks` mark `qa-3d-game` run (a game), the play screen keeps moving under reduced motion (shake, the automatic camera and flashes are off), so it is not failed for `animating`; the menus and idle screens are checked as above, a Godot game's with `mis 3d godot movie <project> --out <a new folder made with mkdtemp outside the repository> [--scene <menu scene>] --frames 31 --timeout 120 -- <the game's reduced-motion switch>` (`<project>` and `<menu scene>` are paths in the repository, as `qa-3d-game`'s `<test.gd>` is, not `res://` paths; `--timeout 120` ends a run that hangs well before the check's 600 s, so it still leaves the JSON; `--scene` needs Godot 4.5 or later, and its use with `--write-movie` is not documented) and `mis frames` on the first and the last .png of the JSON's `outputs` (sorted; 30 frames apart, half a second at the default 60 frames a second, the project's movie rate deciding), the check failing when the `outputs` hold fewer .png files than `--frames` (31), the out folder new, since `mis 3d godot movie` refuses one another user owns (a link they put in it would be followed), and outside the repository because `frame.wav` is a sound file `mis 3d assets` would count; the logic tests check the switches.";

test('qa detect (G5): on a web, an Android, an iOS and a project.godot-only repository, qa-3d-game\'s how names the web runner and mis 3d godot test with its GODOT TESTS PASSED line, and qa-3d-motion\'s adds the game exception with mis 3d godot movie, failing on fewer .png files than --frames, after the surface\'s method and before the tail', () => {
  const detect = (files, env) => { const dir = makeRepo(files); run3d(dir, env); return ok(mis(dir, ['qa', 'detect'], { env })); };
  for (const [repo, r, surfaces, method] of [
    ['web', detect(WEB_APP, { MIS_BROWSER: process.execPath }), ['web'], /^Write qa\/3d-motion\.mjs: web: `mis browse webgl --reduced-motion` .*`animating`\. $/],
    ['Android', detect(ANDROID_APP, adbStub('emulator-5554 device model:sdk_gphone64').env), ['android'], /^Write qa\/3d-motion\.mjs: Android: .*; always `mis android reduced-motion off` afterwards\. $/],
    // iOS: probed with fixed answers (no xcodebuild, no simulator), as above
    ['iOS', detectQa(makeRepo({ 'App.xcodeproj/project.pbxproj': '// fake' }), { xcodebuild: true, scheme: 'App', simulator: 'iPhone 16' }, true), ['ios'], /^Write qa\/3d-motion\.mjs: iOS simulator: .*; always `mis ios reduced-motion off` afterwards\. $/],
    ['project.godot only', detect({ 'project.godot': 'config_version=5\n' }), [], /^Write qa\/3d-motion\.mjs: no web, Android or iOS surface was detected: .* in the plan's checks\. $/],
  ]) {
    assert.deepEqual(r.profiles.map((p) => p.profile), surfaces, repo);
    const how = hows(r.threeDChecks);
    assert.ok(how.game.startsWith(`Write qa/3d-game.mjs: ${GAME}. Run each mis command `), `${repo}: ${how.game}`);
    const [before, after, ...more] = how.motion.split(GAME_MOTION);
    assert.match(before, method, `${repo}: the game sentence follows the surface's method`);
    assert.ok(after?.startsWith(' Run each mis command through spawnSync('), `${repo}: the game sentence comes before the tail`);
    assert.equal(more.length, 0, `${repo}: once`);
    assert.match(how.motion, /, the check failing when the `outputs` hold fewer \.png files than `--frames` \(31\), /, repo);
    for (const [x, h] of Object.entries(how)) if (x !== 'motion') assert.ok(!h.includes('mark `qa-3d-game` run'), `${repo}, ${x}: the game sentence is qa-3d-motion's only`);
  }
  for (const s of [GAME, GAME_MOTION]) assert.doesNotMatch(s, /Android|iOS simulator:|mis browse/);
});

test('qa detect (G3): no threeDChecks without a run, in a run without a plan, with "3d": false, or once the 3D run is finished: the output is as before', () => {
  const dir = makeRepo(WEB_APP), env = { MIS_BROWSER: process.execPath };
  const before = ok(mis(dir, ['qa', 'detect'], { env }));
  assert.deepEqual(Object.keys(before), ['profiles', 'flowCheck'], 'no run');
  ok(mis(dir, ['start', '--input', 'x'], { env }));
  assert.deepEqual(ok(mis(dir, ['qa', 'detect'], { env })), before, 'a run without a plan');
  ok(mis(dir, ['plan', 'set', '-'], { env, input: JSON.stringify({ goal: 'g', tasks: PLAN_3D.tasks, '3d': false, '3dReason': 'a settings form' }) }));
  assert.deepEqual(ok(mis(dir, ['qa', 'detect'], { env })), before, '"3d": false');
  ok(mis(dir, ['plan', 'set', '-'], { env, input: JSON.stringify(PLAN_3D) }));
  ok(mis(dir, ['cancel'], { env }));
  assert.deepEqual(ok(mis(dir, ['qa', 'detect'], { env })), before, 'a finished (CANCELLED) run whose plan has "3d": true');
});

// G3 (run 20261201-1556-f925, review F3): Before, a run state that could not be read made mis qa detect fail; now it gives the output as
// before (no threeDChecks), and outside a git repository the message is git's own, as before run K.
test('qa detect (G3, review F3): an unreadable run state gives exit 0 and the profiles as before; outside a git repository it fails with git\'s message', () => {
  const dir = makeRepo(WEB_APP), env = { MIS_BROWSER: process.execPath };
  const before = ok(mis(dir, ['qa', 'detect'], { env }));
  run3d(dir, env);
  writeFileSync(join(loadRun(dir).dir, 'state.json'), '{ not json');
  const r = mis(dir, ['qa', 'detect'], { env });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json, before);
  const nogit = realpathSync(mkdtempSync(join(tmpdir(), 'mis-test-nogit-')));
  const n = mis(nogit, ['qa', 'detect'], { env: { GIT_CEILING_DIRECTORIES: dirname(nogit) } });
  assert.notEqual(n.code, 0, n.out);
  assert.match(n.err, /^mis qa: Command failed: git rev-parse --show-toplevel\nfatal: not a git repository/);
});
