// P1, user decision Q1: ui runs require qa-a11y and qa-layout in Standard and Full; UI files changed without ui: true only warn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, write, mis, passingReview } from '../helpers.mjs';
import { verdictContext } from '../../scripts/lib/commands.mjs';
import { loadRun } from '../../scripts/lib/state.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const UNIT = { unit: { argv: ['node', '-e', '0'] } };
const UI = { 'qa-a11y': { argv: ['node', '-e', '0'] }, 'qa-layout': { argv: ['node', '-e', '0'] } };
const WEB = { 'index.html': '<!doctype html><title>x</title>\n' };
const PLAN = { goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] };
// G3 (run 20261201-1556-f925): a plan with screens records its 3D decision, so the ui fixtures say "3d": false with a reason.
const UI_PLAN = { ui: true, '3d': false, '3dReason': 'flat screens gain nothing from 3D' };

function run(files, plan, mode) {
  const dir = makeRepo(files);
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ ...PLAN, ...plan }) }));
  ok(mis(dir, ['mode', 'set', mode, '--reason', 'r']));
  return dir;
}
const setMode = (dir, mode) => ok(mis(dir, ['mode', 'set', mode, '--reason', 'r']));
const required = (dir) => Object.keys(ok(mis(dir, ['verdict'])).checks).sort();

test('a Standard or Full run with ui: true on a web repo requires qa-a11y and qa-layout before they are defined (MISSING gives PARTIAL); Quick does not', () => {
  const dir = run({ '.make-it-ship.json': { version: 1, checks: UNIT }, ...WEB }, UI_PLAN, 'quick');
  assert.deepEqual(required(dir), ['unit'], 'quick');
  for (const mode of ['standard', 'full']) {
    setMode(dir, mode);
    const v = ok(mis(dir, ['verdict']));
    assert.equal(v.verdict, 'PARTIAL', mode);
    for (const n of ['qa-a11y', 'qa-layout']) {
      assert.equal(v.checks[n], 'MISSING', `${mode}: ${n}`);
      assert.ok(v.reasons.includes(`required check ${n} is not run`), v.reasons.join());
    }
  }
});

test('qa-a11y and qa-layout defined: a run without ui: true (Standard, Full, also with required.standard) and a Quick run do not require them; a ui: true run without a web surface does; a list that names them keeps them', () => {
  for (const req of [{}, { required: { standard: ['unit'] } }]) {
    const dir = run({ '.make-it-ship.json': { version: 1, checks: { ...UNIT, ...UI }, ...req }, ...WEB }, {}, 'quick');
    assert.deepEqual(required(dir), ['unit'], `quick ${JSON.stringify(req)}`);
    for (const mode of ['standard', 'full']) { setMode(dir, mode); assert.deepEqual(required(dir), ['qa-web', 'unit'], `${mode} without ui ${JSON.stringify(req)}`); }
  }
  const noWeb = run({ '.make-it-ship.json': { version: 1, checks: { ...UNIT, ...UI } } }, UI_PLAN, 'quick');
  assert.deepEqual(required(noWeb), ['unit'], 'quick with ui');
  for (const mode of ['standard', 'full']) { setMode(noWeb, mode); assert.deepEqual(required(noWeb), ['qa-a11y', 'qa-layout', 'unit'], `${mode} with ui, no web surface`); }
  const std = run({ '.make-it-ship.json': { version: 1, checks: { ...UNIT, ...UI }, required: { standard: ['unit', 'qa-a11y', 'qa-layout'] } } }, {}, 'standard');
  assert.deepEqual(required(std), ['qa-a11y', 'qa-layout', 'unit'], 'required.standard names them');
  const full = run({ '.make-it-ship.json': { version: 1, checks: { ...UNIT, ...UI }, required: { standard: ['unit'], full: ['qa-a11y', 'qa-layout'] } } }, {}, 'full');
  assert.deepEqual(required(full), ['qa-a11y', 'qa-layout', 'unit'], 'required.full names them');
});

test('UI files added or edited under a plan without ui: true: mis verdict and mis report warn and name up to 10; the verdict word, mis status and the status line context do not', () => {
  const dir = run({ '.make-it-ship.json': { version: 1, checks: UNIT }, 'old.css': 'a {}\n', 'keep.vue': '<template/>\n' }, {}, 'quick');
  ok(mis(dir, ['task', 'T1', 'start']));
  const added = ['a.html', 'b.htm', 'c.css', 'd.scss', 'e.sass', 'f.less', 'g.jsx', 'h.tsx', 'i.vue', 'j.svelte', 'k.astro', 'l.xaml'].map((f) => `src/${f}`);
  write(dir, { ...Object.fromEntries(added.map((f) => [f, 'x\n'])), 'keep.vue': '<template><p/></template>\n', 'lib.js': 'export {};\n' });
  rmSync(join(dir, 'old.css'));
  ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  const v = ok(mis(dir, ['verdict']));
  assert.equal(v.verdict, 'VERIFIED', v.reasons.join());
  assert.equal(v.warnings.length, 1, JSON.stringify(v.warnings));
  const [w] = v.warnings;
  assert.match(w, /ui: true/);
  assert.match(w, /on a web surface or when they are defined/, 'qa-a11y and qa-layout are required only then');
  const changed = ['keep.vue', ...added]; // git's order
  for (const f of changed.slice(0, 10)) assert.ok(w.includes(f), `${f} named: ${w}`);
  for (const f of [...changed.slice(10), 'old.css', 'lib.js']) assert.ok(!w.includes(f), `${f} not named: ${w}`);
  assert.match(w, /and 3 more/);
  assert.doesNotMatch(mis(dir, ['status']).out, /keep\.vue|ui: true/, 'mis status, like the status line and hooks, runs verdict() without it');
  assert.ok(!JSON.stringify(verdictContext(loadRun(dir), dir)).includes('keep.vue'), 'the context the status line and hooks use never diffs the tree for it');
  const r = ok(mis(dir, ['report']));
  assert.equal(r.verdict, 'VERIFIED');
  const md = readFileSync(join(dir, r.path), 'utf8');
  const notVerified = md.split('## 6. 검증하지 못한 영역과 이유')[1].split('\n## ')[0];
  assert.ok(notVerified.includes(w), notVerified);
});

// G38 (run 20261203-2004-2df0): Before, the warning knew web and XAML files only; now Kotlin, Dart and Swift files and Android layouts (an
// .xml file in res/layout or res/layout-<qualifier>, also at the repository root) are UI files too, while an .xml file elsewhere, a .kts
// build script and a res/values file are not. One run per kind, the three that are not UI files changed beside it.
const NOT_UI = ['app/src/main/AndroidManifest.xml', 'app/build.gradle.kts', 'app/src/main/res/values/strings.xml'];
for (const f of ['app/src/main/java/a/Main.kt', 'lib/main.dart', 'ios/App/ContentView.swift', 'app/src/main/res/layout/main.xml', 'app/src/main/res/layout-land/main.xml', 'res/layout/main.xml']) {
  test(`the UI-file warning names ${f} (G38), and not an .xml file elsewhere, a .kts build script or a res/values file`, () => {
    const dir = run({ '.make-it-ship.json': { version: 1, checks: UNIT } }, {}, 'quick');
    write(dir, Object.fromEntries([f, ...NOT_UI].map((p) => [p, 'x\n'])));
    const { warnings } = ok(mis(dir, ['verdict'])), [w = ''] = warnings;
    assert.deepEqual([f, ...NOT_UI].filter((p) => w.includes(p)), [f], JSON.stringify(warnings));
  });
}

test('a ui: true plan gets no UI-file warning', () => {
  const dir = run({ '.make-it-ship.json': { version: 1, checks: UNIT } }, UI_PLAN, 'quick');
  write(dir, { 'src/app.tsx': 'export {};\n' });
  assert.deepEqual(ok(mis(dir, ['verdict'])).warnings, []);
});

// Quality review of T6: git quoted non-ASCII paths ("app/\353…"), so the warning missed them; a rename names its new path.
test('the UI-file warning names a non-ASCII path and the new path of a rename', () => {
  const body = 'export const View = () => null; // enough text for git to see the move as a rename\n';
  const dir = run({ '.make-it-ship.json': { version: 1, checks: UNIT }, 'old/view.tsx': body }, {}, 'quick');
  write(dir, { 'app/블로그/page.tsx': 'export {};\n', 'new/view.tsx': body });
  rmSync(join(dir, 'old/view.tsx'));
  const [w] = ok(mis(dir, ['verdict'])).warnings;
  assert.ok(w?.includes('app/블로그/page.tsx'), w);
  assert.ok(w.includes('new/view.tsx') && !w.includes('old/view.tsx'), w);
  assert.match(ok(mis(dir, ['ship'])).path, /ship\.md$/, 'ship reads the same change list');
});

// G2 (run 20261130-1139-c5b5): a Tauri app is a web surface (its page is in src/, no root index.html), so Standard and Full require the web checks there.
const TAURI = { 'src-tauri/tauri.conf.json': { productName: 't', build: { frontendDist: '../src' } }, 'src/index.html': '<!doctype html><title>x</title>\n' };

test('a Tauri repository (G2): a Standard ui: true run lists qa-web, qa-a11y and qa-layout as missing; a Standard run without ui requires qa-web and unit only', () => {
  const v = ok(mis(run({ '.make-it-ship.json': { version: 1, checks: UNIT }, ...TAURI }, UI_PLAN, 'standard'), ['verdict']));
  assert.deepEqual(Object.keys(v.checks).sort(), ['qa-a11y', 'qa-layout', 'qa-web', 'unit']);
  for (const n of ['qa-web', 'qa-a11y', 'qa-layout']) {
    assert.equal(v.checks[n], 'MISSING', n);
    assert.ok(v.reasons.includes(`required check ${n} is not run`), v.reasons.join());
  }
  assert.deepEqual(required(run({ '.make-it-ship.json': { version: 1, checks: UNIT }, ...TAURI }, {}, 'standard')), ['qa-web', 'unit']);
});

// G2, user decision Q2: Android's qa-a11y is only proposed (mis qa detect); unlike the web's (P1), a ui run requires it once it is defined.
test('an Android app (G2): a Standard ui: true run does not require qa-a11y before it is defined', () => {
  const android = { 'settings.gradle.kts': '', gradlew: '#!/bin/sh\n', 'app/build.gradle.kts': 'plugins { id("com.android.application") }\n' };
  assert.deepEqual(required(run({ '.make-it-ship.json': { version: 1, checks: UNIT }, ...android }, UI_PLAN, 'standard')), ['qa-android', 'unit']);
});
