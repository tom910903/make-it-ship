import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, mis, ROOT } from '../helpers.mjs';
import { detectQa } from '../../scripts/lib/qa.mjs';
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
