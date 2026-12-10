import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, write, mis, git, passingReview } from '../helpers.mjs';

const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', 'process.exit(require("fs").existsSync("bad") ? 1 : 0)'] } } };
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };

function verifiedRun({ branch = 'feature/greet' } = {}) {
  const dir = makeRepo({ '.make-it-ship.json': CFG, 'CHANGELOG.md': '# Changelog\n' });
  if (branch !== 'main') git(dir, 'checkout', '-q', '-b', branch);
  ok(mis(dir, ['start', '--input', 'add greet']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'Add greet()', tasks: [{ id: 'T1', title: 'Add greet() helper', acceptance: ['greet("a") === "hi a"'] }], howToRun: ['node -e "..."'] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(mis(dir, ['task', 'T1', 'start']));
  write(dir, { 'greet.js': 'export const greet = (n) => `hi ${n}`;\n' });
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'Add greet');
  ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  return dir;
}

test('ship on a VERIFIED run: PR draft, changelog draft, release checklist; nothing is pushed', () => {
  const dir = verifiedRun();
  const r = ok(mis(dir, ['ship']));
  assert.equal(r.ready, true);
  assert.equal(r.verdict, 'VERIFIED');
  const md = readFileSync(join(dir, r.path), 'utf8');
  for (const h of ['## PR 초안', '## CHANGELOG 항목 초안', '## 릴리스 체크리스트']) assert.ok(md.includes(h), h);
  assert.match(md, /Add greet\(\)/);
  assert.match(md, /### Added\n- Add greet\(\) helper/);
  assert.match(md, /- \[x\] 판정 VERIFIED/);
  assert.match(md, /- \[x\] 기본 브랜치가 아님 \(feature\/greet\)/);
  assert.match(md, /- \[ \] CHANGELOG\.md 갱신/);
  assert.match(md, /git push/);
  assert.match(md, /사용자 승인/);
  assert.equal(git(dir, 'status', '--porcelain', '--', '.', ':(exclude)docs/make-it-ship'), '', 'ship writes only into the report dir');
  assert.equal(ok(mis(dir, ['verdict'])).verdict, 'VERIFIED', 'and does not invalidate evidence');
});

/** run L r4 §2 (c) (run 20261203-2004-2df0): .git/config's core.fsmonitor names a hook that appends to a marker file and prints nothing;
 *  git runs it when it reads the index, so a plain git status (the control) writes the marker. Returns the marker's path, removed again. */
function fsmonitorHook(dir) {
  const d = mkdtempSync(join(tmpdir(), 'mis-fsmonitor-')), hook = join(d, 'hook'), ran = join(d, 'ran');
  writeFileSync(hook, `#!/bin/sh\necho "$@" >> '${ran}'\n`, { mode: 0o755 });
  git(dir, 'config', 'core.fsmonitor', hook);
  spawnSync('git', ['status'], { cwd: dir });
  assert.ok(existsSync(ran), 'the control: a plain git status runs the hook');
  rmSync(ran);
  return ran;
}
// mis ship runs with no prompt, so its git calls (ship.mjs's helper and the tree hash) pass -c core.fsmonitor= (the empty value)
test('ship runs no core.fsmonitor hook from .git/config (a plain git status does); the verdict and the branch line stay', () => {
  const dir = verifiedRun(), ran = fsmonitorHook(dir);
  const r = ok(mis(dir, ['ship']));
  assert.equal(existsSync(ran), false, 'a git call of mis ship ran the hook');
  assert.equal(r.verdict, 'VERIFIED');
  assert.match(readFileSync(join(dir, r.path), 'utf8'), /- \[x\] 기본 브랜치가 아님 \(feature\/greet\)/, 'the helper\'s git branch --show-current');
});

test('ship refuses readiness when not VERIFIED and warns on the default branch', () => {
  const dir = verifiedRun({ branch: 'main2' });
  write(dir, { bad: '1' });
  ok(mis(dir, ['check', 'unit']));
  const r = ok(mis(dir, ['ship']));
  assert.equal(r.ready, false);
  assert.equal(r.verdict, 'FAILED');
  const md = readFileSync(join(dir, r.path), 'utf8');
  assert.match(md, /NOT READY/);
  assert.doesNotMatch(md, /배포 준비 완료\b(?! 아님)/);
  const m = verifiedRun({ branch: 'main' });
  assert.match(readFileSync(join(m, ok(mis(m, ['ship'])).path), 'utf8'), /- \[ \] 기본 브랜치가 아님 \(main\)/);
});

test('ship.md "Not verified" does not print "없음" next to real items', async () => {
  const { renderShip } = await import('../../scripts/lib/ship.mjs');
  const out = renderShip({ root: '/nonexistent', state: { runId: 'r', plan: { goal: 'g', tasks: [] }, evidence: [], baseCommit: null },
    verdict: { verdict: 'VERIFIED', reasons: [] }, ctx: { required: [], treeHash: 'abcdef123456' }, changes: [], debt: [{ file: 'a.js', line: 1, text: 'x', trigger: false }] }).markdown;
  const nv = out.split('### Not verified / risks')[1].split('\n\n')[0];
  assert.doesNotMatch(nv, /- 없음/);
  assert.match(nv, /shortcut/);
});

test('ship: changelog category ignores incidental "error" in a feature goal; checklist does not ask for a post-report re-check', async () => {
  const { renderShip } = await import('../../scripts/lib/ship.mjs');
  const base = { root: '/nonexistent', verdict: { verdict: 'VERIFIED', reasons: [] }, ctx: { required: [], treeHash: 'abcdef123456' }, changes: [], debt: [] };
  const feat = renderShip({ ...base, state: { runId: 'r', plan: { goal: 'Add a settings panel that shows an inline error for invalid input', tasks: [{ title: 'panel' }] }, evidence: [] } }).markdown;
  assert.match(feat, /### Added/);
  const fix = renderShip({ ...base, state: { runId: 'r', plan: { goal: 'Fix the bug where seconds are multiplied by 60', tasks: [{ title: 'fix' }] }, evidence: [] } }).markdown;
  assert.match(fix, /### Fixed/);
  assert.doesNotMatch(feat, /재실행/);
});

test('config changed after the report: the reason points to a follow-up run, not to a refused approve', () => {
  const C1 = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };
  const dir = makeRepo({ '.make-it-ship.json': C1 });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'r']));
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  assert.equal(ok(mis(dir, ['report'])).state, 'REPORTED');
  write(dir, { '.make-it-ship.json': { ...C1, limits: { maxAttemptsPerTask: 3 } } });
  const v = ok(mis(dir, ['verdict']));
  assert.ok(v.reasons.some((r) => /after the report.*follow-up run/.test(r)), v.reasons.join());
});

// P1, user decision Q1: a ui run's qa-a11y and qa-layout follow the verdict's required checks in ship's not-verified list.
const UI_CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] }, 'qa-a11y': { argv: ['node', '-e', '0'] }, 'qa-layout': { argv: ['node', '-e', '0'] } } };
// G3 (run 20261201-1556-f925): a plan with screens records its 3D decision, so the ui fixtures say "3d": false with a reason.
const UI_PLAN = { ui: true, '3d': false, '3dReason': 'flat screens gain nothing from 3D' };
function run(plan, mode, cfg = UI_CFG) {
  const dir = makeRepo({ '.make-it-ship.json': cfg, 'index.html': '<!doctype html><title>x</title>\n' });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }], ...plan }) }));
  ok(mis(dir, ['mode', 'set', mode, '--reason', 'r']));
  return dir;
}
const notVerified = (dir) => readFileSync(join(dir, ok(mis(dir, ['ship'])).path), 'utf8').split('### Not verified / risks')[1].split('\n\n')[0];

test('ship: a Standard ui: true web run lists qa-a11y and qa-layout as not verified until they pass; without ui: true they are not mentioned; Quick lists them as not run', () => {
  const std = run(UI_PLAN, 'standard');
  for (const n of ['qa-a11y', 'qa-layout']) assert.match(notVerified(std), new RegExp(`required check ${n} is not run`));
  ok(mis(std, ['check', 'qa-a11y']));
  assert.match(notVerified(std), /required check qa-layout is not run/);
  assert.doesNotMatch(notVerified(std), /qa-a11y/, 'passed: no longer listed');
  ok(mis(std, ['check', 'qa-layout']));
  assert.doesNotMatch(notVerified(std), /qa-a11y|qa-layout/);
  const plain = notVerified(run({}, 'standard'));
  assert.match(plain, /qa-web/, 'the surface check is still listed');
  assert.doesNotMatch(plain, /qa-a11y|qa-layout/, 'no ui: true');
  const quick = notVerified(run(UI_PLAN, 'quick'));
  for (const n of ['qa-a11y', 'qa-layout']) assert.match(quick, new RegExp(`^- web 표면: ${n} 미실행 \\(Quick 모드에서는 필수 아님\\)$`, 'm'));
  assert.match(quick, /^- web 표면: 실사용 QA 미실행 \(Quick 모드에서는 필수 아님\)$/m, 'the surface line is unchanged');
  assert.doesNotMatch(quick, /required check qa-/);
});

// Spec review of T6: the verdict's reasons stop at a FAIL or BLOCKED, so ship read the other required checks from v.checks.
test('ship: when a required check FAILS, every other required check that has not passed stays under not verified', () => {
  const dir = run(UI_PLAN, 'standard', { ...UI_CFG, checks: { ...UI_CFG.checks, unit: { argv: ['node', '-e', 'process.exit(require("fs").existsSync("bad") ? 1 : 0)'] }, 'qa-a11y': { argv: ['node', '-e', 'process.exit(1)'] } } });
  assert.equal(ok(mis(dir, ['check', 'qa-a11y'])).status, 'FAIL');
  let nv = notVerified(dir);
  for (const n of ['qa-a11y', 'qa-layout']) assert.match(nv, new RegExp(`required check ${n}\\b`), nv);
  write(dir, { bad: '1' });
  assert.equal(ok(mis(dir, ['check', 'unit'])).status, 'FAIL');
  nv = notVerified(dir);
  for (const n of ['unit', 'qa-a11y', 'qa-layout']) assert.match(nv, new RegExp(`required check ${n}\\b`), nv);
  assert.equal(nv.match(/required check unit\b/g).length, 1, 'a check in the reasons is not listed twice');
});

test('ship: "not required in Quick" is said only in Quick (not for a Standard run whose config is missing)', async () => {
  const { renderShip } = await import('../../scripts/lib/ship.mjs');
  const nv = (mode) => renderShip({ root: '/nonexistent', state: { runId: 'r', mode, plan: { goal: 'g', tasks: [], ...UI_PLAN }, evidence: [] }, verdict: { verdict: 'PARTIAL', reasons: [] },
    ctx: { required: [], surfaces: [{ profile: 'web', surface: 'browser UI' }], treeHash: 'abcdef123456' }, changes: [], debt: [] }).markdown.split('### Not verified / risks')[1].split('\n\n')[0];
  assert.match(nv('quick'), /^- web 표면: qa-a11y 미실행 \(Quick 모드에서는 필수 아님\)$/m);
  assert.match(nv('standard'), /^- web 표면: qa-a11y 미실행$/m);
  assert.doesNotMatch(nv('standard'), /Quick/);
});
