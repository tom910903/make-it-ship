// G3 (run 20261201-1556-f925): Before, mis verdict judged a change with 3D files or 3D dependencies like any other; now, under a plan
// without "3d": true, it is PARTIAL with one reason and the amend guidance until the plan declares the 3D. Every 3D file and manifest
// here is made by the test, in temporary repositories.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, write, mis, git, passingReview } from '../helpers.mjs';
import { verdictContext } from '../../scripts/lib/commands.mjs';
import { loadRun } from '../../scripts/lib/state.mjs';
import { renderHud } from '../../scripts/statusline.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };
const PLAN = { goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] };
const PROPOSAL = { // as in mis-amend.test.mjs
  tier: { level: 4, belowFails: 'a turntable video cannot be turned by the user' },
  tech: [{ platform: 'web', name: 'three.js', docs: 'https://threejs.org/docs/', version: 'r170' }],
  assets: [{ what: 'lamp model', source: 'blender', path: 'assets/Lamp.GLB' }],
  installs: ['three'],
  budget: { fps: 60, assetMB: 5 },
  fallback: { reducedMotion: 'the lamp stands still', unavailable: 'a still image of the lamp' },
  checks: { ...Object.fromEntries(['drawn', 'motion', 'fallback', 'budget', 'model', 'fps'].map((n) => [`qa-3d-${n}`, 'blocked: no browser in this test'])),
    'qa-3d-input': 'n/a: the lamp only turns by itself', 'qa-3d-game': 'n/a: not a game' },
};
const refusal = (found) => `3D in the change without "3d": true in the plan: ${found}: amend the plan with mis plan set ("3d": true and the seven items; it goes back to approval), then mis approve plan`;
const of3d = (v) => v.reasons.filter((r) => r.startsWith('3D in the change') || r.startsWith('the undeclared-3D check'));

const MODEL = 'v 0 0 0\n'.repeat(500); // long enough that git sees a small edit after a move as a rename
const REACT = { name: 'app', dependencies: { react: '^18.3.1' } };
const BASE = {
  '.make-it-ship.json': CFG, 'package.json': REACT, 'web/package.json': REACT, 'site/package.json': REACT,
  'app/build.gradle.kts': 'dependencies {\n    implementation("androidx.core:core-ktx:1.13.1")\n}\n',
  'gradle/libs.versions.toml': '[libraries]\ncore = { group = "androidx.core", name = "core-ktx", version = "1.13.1" }\n',
  'models/a.GLB': MODEL, 'assets/old.glb': 'glTF',
};
// [what, change, the finding it gives (null: no refusal)]
const CASES = [
  ['an untracked assets/Lamp.GLB', (d) => write(d, { 'assets/Lamp.GLB': 'glTF' }), 'assets/Lamp.GLB'],
  ['a committed .usdz', (d) => { write(d, { 'scenes/room.usdz': 'PK' }); git(d, 'add', 'scenes/room.usdz'); git(d, 'commit', '-qm', 'room'); }, 'scenes/room.usdz'],
  ['a .GLB renamed and modified', (d) => {
    git(d, 'mv', 'models/a.GLB', 'models/b.GLB');
    write(d, { 'models/b.GLB': `${MODEL}v 1 1 1\n` });
    git(d, 'commit', '-qm', 'move', '--', 'models');
    assert.match(git(d, 'diff', '--name-status', '-M', 'HEAD~1', 'HEAD'), /^R\d+\tmodels\/a\.GLB\tmodels\/b\.GLB$/, 'git itself sees a rename');
  }, 'models/b.GLB'],
  ['a package.json adding three', (d) => write(d, { 'package.json': { ...REACT, dependencies: { ...REACT.dependencies, three: '^0.170.0' } } }), 'package.json (three)'],
  ['a package.json adding @react-three/fiber', (d) => write(d, { 'web/package.json': { ...REACT, dependencies: { ...REACT.dependencies, '@react-three/fiber': '^8.17.10' } } }), 'web/package.json (@react-three/fiber)'],
  ['a one-line "dependencies": { "three": ... } object', (d) => write(d, { 'site/package.json': '{\n  "name": "app",\n  "dependencies": { "react": "^18.3.1", "three": "^0.170.0" }\n}\n' }), 'site/package.json (three)'],
  ['a build.gradle.kts adding io.github.sceneview:sceneview', (d) => write(d, { 'app/build.gradle.kts': 'dependencies {\n    implementation("androidx.core:core-ktx:1.13.1")\n    implementation("io.github.sceneview:sceneview:2.2.1")\n}\n' }), 'app/build.gradle.kts (io.github.sceneview)'],
  ['a libs.versions.toml naming com.google.ar in single quotes', (d) => write(d, { 'gradle/libs.versions.toml': `${BASE['gradle/libs.versions.toml']}arcore = { group = 'com.google.ar', name = 'core', version = '1.46.0' }\n` }), 'gradle/libs.versions.toml (com.google.ar)'],
  ['a Swift file importing RealityKit', (d) => write(d, { 'ios/LampView.swift': 'import SwiftUI\nimport RealityKit\n' }), 'ios/LampView.swift (RealityKit)'],
  ['a deleted .glb', (d) => rmSync(join(d, 'assets/old.glb')), null],
  ['notes.obj.txt', (d) => write(d, { 'notes.obj.txt': 'not a model\n' }), null],
  ['@types/three and three-stdlib', (d) => write(d, { 'package.json': '{\n  "name": "app",\n  "devDependencies": { "@types/three": "^0.170.0", "three-stdlib": "^2.35.0" }\n}\n' }), null],
  ['a .mjs file containing from \'three\'', (d) => write(d, { 'src/scene.mjs': 'import * as THREE from \'three\';\nexport const scene = new THREE.Scene();\n' }), null],
];

test('under a plan without "3d": true, mis verdict refuses each 3D file and 3D dependency alone with one reason and the amend guidance, and nothing else; all at once it names them all, and under "3d": true none', () => {
  const dir = makeRepo(BASE);
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify(PLAN) }));
  const base = git(dir, 'rev-parse', 'HEAD');
  for (const [what, change, finding] of CASES) {
    change(dir);
    const v = ok(mis(dir, ['verdict']));
    assert.deepEqual([v.verdict, of3d(v)], ['PARTIAL', finding ? [refusal(finding)] : []], what);
    git(dir, 'reset', '-q', '--hard', base); git(dir, 'clean', '-qfd'); // run state lives in .git, which neither touches
  }
  for (const [, change, finding] of CASES) if (finding) change(dir);
  // files first, then dependencies, each in git's path order
  assert.deepEqual(of3d(ok(mis(dir, ['verdict']))), [refusal('assets/Lamp.GLB, models/b.GLB, scenes/room.usdz, app/build.gradle.kts (io.github.sceneview), gradle/libs.versions.toml (com.google.ar), ios/LampView.swift (RealityKit), package.json (three), site/package.json (three), web/package.json (@react-three/fiber)')]);
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ ...PLAN, '3d': true, '3dProposal': PROPOSAL }) }));
  assert.deepEqual(of3d(ok(mis(dir, ['verdict']))), [], 'the same changes under "3d": true');
});

test('a run without a plan gets no 3D refusal (it is PARTIAL with no plan)', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x']));
  write(dir, { 'assets/Lamp.GLB': 'glTF', 'ios/LampView.swift': 'import RealityKit\n' });
  const v = ok(mis(dir, ['verdict']));
  assert.deepEqual([v.verdict, v.reasons.includes('no plan'), of3d(v)], ['PARTIAL', true, []]);
});

test('a quick run verified but for an untracked 3D model: mis verdict, mis status and the status line say PARTIAL with that one reason, mis ship is NOT READY with it and mis report lists it', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify(PLAN) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(mis(dir, ['task', 'T1', 'start']));
  write(dir, { 'assets/Lamp.GLB': 'glTF' });
  ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  const R = refusal('assets/Lamp.GLB');
  const v = ok(mis(dir, ['verdict']));
  assert.deepEqual([v.verdict, v.reasons], ['PARTIAL', [R]]);
  const status = mis(dir, ['status']).out;
  assert.ok(status.includes(`Verdict now: PARTIAL\n  - ${R}\n`), status);
  const run = loadRun(dir);
  assert.match(renderHud(run.state, verdictContext(run, dir)), / · PARTIAL$/, 'the status line');
  const ship = ok(mis(dir, ['ship']));
  assert.deepEqual([ship.ready, ship.verdict, ship.reasons], [false, 'PARTIAL', [R]]);
  assert.ok(readFileSync(join(dir, ship.path), 'utf8').includes(`**NOT READY** — 판정 PARTIAL. 배포 준비 완료 아님. 먼저 해결할 것:\n  - ${R}\n`));
  const report = ok(mis(dir, ['report']));
  assert.deepEqual([report.verdict, report.reasons], ['PARTIAL', [R]]);
  const notVerified = readFileSync(join(dir, report.path), 'utf8').split('## 6. 검증하지 못한 영역과 이유')[1].split('\n## ')[0];
  assert.ok(notVerified.includes(`- ${R}\n`), notVerified);
});

// G3 (run 20261201-1556-f925), criterion 7: Before, a 3D plan's checks map was not read: a defined qa-3d-* check was required like any
// qa-* check and an undefined one not at all; now the checks it marks run are required (MISSING until they pass, undefined ones too),
// and the blocked and n/a ones are listed in the report and not counted, so a run whose plan marks qa-3d-fps blocked is VERIFIED.
const CRITIC = 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nThe plan covers its criteria.\n';
const RUN3D = ['qa-3d-drawn', 'qa-3d-motion', 'qa-3d-fallback', 'qa-3d-budget', 'qa-3d-model'];
const PLAN3D = { ...PLAN, '3d': true, '3dProposal': { ...PROPOSAL, checks: { ...Object.fromEntries(RUN3D.map((n) => [n, 'run'])),
  'qa-3d-input': 'n/a: the lamp only turns by itself', 'qa-3d-game': 'n/a: not a game', 'qa-3d-fps': 'blocked: no device' } } };
const MISSING3D = Object.fromEntries(RUN3D.map((n) => [n, 'MISSING']));

test('a 3D run requires the checks its plan marks run (MISSING until they pass, undefined ones too), is VERIFIED with qa-3d-fps blocked, and its report lists the blocked and n/a checks as not counted', () => {
  const start = (cfg) => {
    const d = makeRepo({ '.make-it-ship.json': cfg });
    ok(mis(d, ['start', '--input', 'x']));
    ok(mis(d, ['plan', 'set', '-'], { input: JSON.stringify(PLAN3D) }));
    ok(mis(d, ['mode', 'set', 'standard', '--reason', 'feature']));
    return d;
  };
  assert.deepEqual(ok(mis(start(CFG), ['verdict'])).checks, { unit: 'MISSING', ...MISSING3D }, 'not defined in the config: MISSING');
  // qa-3d-fps is defined (and would fail) but the plan marks it blocked: not required
  const pass = { argv: ['node', '-e', '0'] };
  const dir = start({ version: 1, checks: { unit: pass, ...Object.fromEntries(RUN3D.map((n) => [n, pass])), 'qa-3d-fps': { argv: ['node', '-e', 'process.exit(1)'] } } });
  ok(mis(dir, ['review', 'add', 'plan-critic', '-'], { input: CRITIC }));
  assert.equal(ok(mis(dir, ['approve', 'plan'])).state, 'EXECUTING');
  ok(mis(dir, ['task', 'T1', 'start']));
  ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  for (const kind of ['spec', 'quality']) ok(mis(dir, ['review', 'add', kind, '-'], { input: passingReview(dir) }));
  const before = ok(mis(dir, ['verdict']));
  assert.deepEqual([before.verdict, before.checks, before.reasons], ['PARTIAL', { unit: 'PASS', ...MISSING3D }, RUN3D.map((n) => `required check ${n} is not run`)]);
  for (const n of RUN3D) assert.equal(ok(mis(dir, ['check', n])).status, 'PASS', n);
  const v = ok(mis(dir, ['verdict']));
  assert.deepEqual([v.verdict, v.reasons, v.checks], ['VERIFIED', [], { unit: 'PASS', ...Object.fromEntries(RUN3D.map((n) => [n, 'PASS'])) }]);
  const report = ok(mis(dir, ['report']));
  assert.deepEqual([report.verdict, report.state], ['VERIFIED', 'REPORTED']);
  const md = readFileSync(join(dir, report.path), 'utf8');
  assert.match(md, /\*\*판정: VERIFIED\*\* — 배포 준비 완료/);
  assert.equal(md.split('## 6. 검증하지 못한 영역과 이유\n')[1].split('\n## ')[0], [
    '- 3D 검사 `qa-3d-input`: 해당 없음 (계획) — the lamp only turns by itself; 판정에는 반영되지 않음',
    '- 3D 검사 `qa-3d-game`: 해당 없음 (계획) — not a game; 판정에는 반영되지 않음',
    '- 3D 검사 `qa-3d-fps`: BLOCKED (계획) — no device; 판정에는 반영되지 않음',
    ''].join('\n'));
});
