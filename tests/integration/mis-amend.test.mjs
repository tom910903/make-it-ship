import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, makeRepo, mis, passingReview } from '../helpers.mjs';
import { loadRun, readEvents, stateRoot } from '../../scripts/lib/state.mjs';

// G3 (run 20261201-1556-f925): Before, mis plan set was refused once a run was EXECUTING; now a set in EXECUTING or VERIFYING amends the
// plan. Tasks the new plan keeps as they were keep their status; when the plan needs approval the run goes back to AWAITING_APPROVAL, and
// no amend reaches EXECUTING, a VERIFIED verdict or report, or an unattended run's own approval without an approval of the current plan.
// Plans and reviews go on stdin, so the main tree stays clean for mis worktree add.

const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } }, limits: { maxAttemptsPerTask: 1 } };
const CRITIC = 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nThe plan covers its criteria.\n';
const LIGHT_NOTE = 'BRIEF: a lamp that turns; loading, empty and error states\nSTACK: html-tailwind: canvas, accessibility\n3D: three.js, the lamp turns by itself\n';
const CHANGED = 'plan changed after approval: mis approve plan';
const task = (id, acceptance = [`${id} works`]) => ({ id, title: `task ${id}`, acceptance });
const PLAN = { goal: 'Add greet', tasks: [task('T1'), task('T2'), task('T3')] };
// every 3D check blocked or n/a: the verdict here turns on the approval alone
const PROPOSAL = {
  tier: { level: 4, belowFails: 'a turntable video cannot be turned by the user' },
  tech: [{ platform: 'web', name: 'three.js', docs: 'https://threejs.org/docs/', version: 'r170' }],
  assets: [{ what: 'lamp model', source: 'blender', path: 'assets/lamp.glb' }],
  installs: ['three'],
  budget: { fps: 60, assetMB: 5 },
  fallback: { reducedMotion: 'the lamp stands still', unavailable: 'a still image of the lamp' },
  checks: { ...Object.fromEntries(['drawn', 'motion', 'fallback', 'budget', 'model', 'fps'].map((n) => [`qa-3d-${n}`, 'blocked: no browser in this test'])),
    'qa-3d-input': 'n/a: the lamp only turns by itself', 'qa-3d-game': 'n/a: not a game' },
};

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const no = (r, re) => { assert.notEqual(r.code, 0, `expected failure, got: ${r.out}`); assert.match(r.err, re); };
const m = (dir, args, input) => mis(dir, args, input === undefined ? {} : { input: typeof input === 'string' ? input : JSON.stringify(input) });
const state = (dir) => ok(mis(dir, ['status', '--json'])).state;
const tasks = (s) => s.plan.tasks.map((t) => [t.id, t.status, t.attempts]);
const planEvent = (dir) => readEvents(loadRun(dir)).filter((e) => e.type === 'plan').at(-1);
const stateFile = (dir) => readFileSync(join(stateRoot(dir), 'runs', state(dir).runId, 'state.json'), 'utf8');
const planApprovals = (s) => s.approvals.filter((a) => a.action === 'plan').map((a) => [a.auto === true, a.planHash]);

/** An attended run approved in standard mode, EXECUTING. */
function approvedRun(plan = PLAN) {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(m(dir, ['start', '--input', 'x']));
  ok(m(dir, ['plan', 'set', '-'], plan));
  ok(m(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
  ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
  assert.equal(ok(m(dir, ['approve', 'plan'])).state, 'EXECUTING');
  return dir;
}

test('an approved standard run amended in EXECUTING keeps T1 DONE and T2 IN_PROGRESS, puts a changed T3 and a new T4 at TODO and waits for mis approve plan, which passes the first approval\'s gates again', () => {
  const dir = approvedRun();
  for (const [id, action] of [['T1', 'start'], ['T1', 'done'], ['T3', 'start'], ['T3', 'done'], ['T2', 'start']]) ok(m(dir, ['task', id, action]));
  const first = state(dir).planHash;
  // T1 as it was (files and dependsOn written as [], which reads as missing), T2 as it was, T3's acceptance changed, T4 new
  const amended = { ...PLAN, tasks: [{ ...task('T1'), files: [], dependsOn: [] }, task('T2'), task('T3', ['T3 works', 'T3 is documented']), task('T4')] };
  const r = ok(m(dir, ['plan', 'set', '-'], amended));
  assert.deepEqual([r.state, r.mode], ['AWAITING_APPROVAL', 'standard']);
  let s = state(dir);
  assert.deepEqual(tasks(s), [['T1', 'DONE', 1], ['T2', 'IN_PROGRESS', 1], ['T3', 'TODO', 0], ['T4', 'TODO', 0]]);
  assert.notEqual(s.planHash, first);
  assert.equal(s.planAmended, true);
  assert.deepEqual([planEvent(dir).amended, planEvent(dir).planHash], [true, s.planHash]);
  // across any set: a second set in AWAITING_APPROVAL (not an amend) that changes only T4 keeps the other tasks as they are
  assert.equal(ok(m(dir, ['plan', 'set', '-'], { ...amended, tasks: [...amended.tasks.slice(0, 3), task('T4', ['T4 works', 'T4 is logged'])] })).state, 'AWAITING_APPROVAL');
  s = state(dir);
  assert.deepEqual([tasks(s), planEvent(dir).amended, s.planAmended], [[['T1', 'DONE', 1], ['T2', 'IN_PROGRESS', 1], ['T3', 'TODO', 0], ['T4', 'TODO', 0]], undefined, true]);
  // nothing runs, and nothing is VERIFIED, until the amended plan is approved
  no(m(dir, ['task', 'T4', 'start']), /^mis task: plan approval required before execution \(mode standard\): mis approve plan\n$/);
  no(m(dir, ['task', 'T2', 'done']), /task done is not allowed in state AWAITING_APPROVAL/);
  const v = ok(m(dir, ['verdict']));
  assert.deepEqual([v.verdict, v.reasons.includes(CHANGED), v.state], ['PARTIAL', true, 'AWAITING_APPROVAL']);
  // critic round 2 note 1: after an amend to a changed plan the mode cannot be lowered (in EXECUTING mis mode set was refused anyway)
  no(m(dir, ['mode', 'set', 'quick', '--reason', 'smaller now']), /^mis mode: an approved run cannot be lowered to quick\n$/);
  assert.equal(state(dir).mode, 'standard');
  no(m(dir, ['approve', 'plan']), /plan-critic review for the current plan is missing/);
  ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
  assert.equal(ok(m(dir, ['approve', 'plan'])).state, 'EXECUTING');
  s = state(dir);
  assert.deepEqual(planApprovals(s), [[false, first], [false, s.planHash]]);
  ok(m(dir, ['task', 'T2', 'done']));
  ok(m(dir, ['task', 'T4', 'start']));
  assert.ok(!ok(m(dir, ['verdict'])).reasons.includes(CHANGED));
});

// X8 (run 20261211-1105-e734): Before, mis report named no plan amend; now its §8 lists each amend the run's events record (mis plan set
// in EXECUTING or VERIFYING), with its time; a set in AWAITING_APPROVAL is no amend, and a run never amended lists none
test('mis report lists each plan amend with its time from the run\'s events; a set in AWAITING_APPROVAL and a run never amended add no line', () => {
  const amendLines = (dir) => readFileSync(join(dir, ok(m(dir, ['report'])).path), 'utf8').split('\n').filter((l) => l.includes('계획 변경(amend)'));
  assert.deepEqual(amendLines(approvedRun()), [], 'never amended');
  const dir = approvedRun();
  ok(m(dir, ['task', 'T1', 'start']));
  assert.equal(ok(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2'), task('T3', ['T3 works', 'T3 is fast'])] })).state, 'AWAITING_APPROVAL');
  ok(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2'), task('T3', ['T3 works', 'T3 is fast']), task('T4')] }));
  ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
  ok(m(dir, ['approve', 'plan']));
  assert.equal(ok(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2')] })).state, 'AWAITING_APPROVAL');
  const amends = readEvents(loadRun(dir)).filter((e) => e.type === 'plan' && e.amended);
  assert.deepEqual(amends.map((e) => e.tasks), [3, 2], 'two amends; the set in AWAITING_APPROVAL (4 tasks) is none');
  assert.deepEqual(amendLines(dir), amends.map((e) => `- 실행 중 계획 변경(amend): ${e.at}, 작업 ${e.tasks}개`));
});

test('an amend in VERIFYING goes back to AWAITING_APPROVAL; raising the mode stays allowed there, and mis approve plan then needs the Full product review', () => {
  const dir = approvedRun({ ...PLAN, tasks: [task('T1')] });
  ok(m(dir, ['task', 'T1', 'start'])); ok(m(dir, ['task', 'T1', 'done']));
  assert.equal(ok(m(dir, ['verdict'])).state, 'VERIFYING');
  assert.equal(ok(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2')] })).state, 'AWAITING_APPROVAL');
  assert.deepEqual([tasks(state(dir)), planEvent(dir).amended], [[['T1', 'DONE', 1], ['T2', 'TODO', 0]], true]);
  no(m(dir, ['mode', 'set', 'quick', '--reason', 'smaller now']), /an approved run cannot be lowered to quick/);
  assert.deepEqual(Object.values(ok(m(dir, ['mode', 'set', 'full', '--reason', 'bigger now']))), ['full', 'AWAITING_APPROVAL']);
  ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
  no(m(dir, ['approve', 'plan']), /full mode: product review of the current plan is missing/);
  ok(m(dir, ['review', 'add', 'product', '-'], CRITIC));
  assert.equal(ok(m(dir, ['approve', 'plan'])).state, 'EXECUTING');
});

test('a REPORTED, BLOCKED or CANCELLED run still refuses mis plan set', () => {
  for (const end of [['report'], ['block', 'needs', 'a', 'key'], ['cancel']]) {
    const dir = approvedRun({ ...PLAN, tasks: [task('T1')] });
    ok(m(dir, ['task', 'T1', 'start'])); ok(m(dir, ['task', 'T1', 'done']));
    ok(m(dir, end));
    const { state: st } = state(dir);
    assert.ok(['REPORTED', 'BLOCKED', 'CANCELLED'].includes(st), st);
    no(m(dir, ['plan', 'set', '-'], PLAN), new RegExp(`^mis plan: plan set is not allowed in state ${st}\\n$`));
  }
});

test('re-setting the current plan during execution changes nothing and says so: no event, no state change (critic round 2 note 2)', () => {
  const dir = approvedRun();
  ok(m(dir, ['task', 'T1', 'start']));
  for (const st of ['EXECUTING', 'VERIFYING']) {
    if (st === 'VERIFYING') ok(m(dir, ['verdict']));
    const before = stateFile(dir), events = readEvents(loadRun(dir)).length;
    const r = ok(m(dir, ['plan', 'set', '-'], PLAN));
    assert.equal(r.state, st);
    assert.match(r.unchanged, /nothing changed/);
    assert.equal(stateFile(dir), before, st);
    assert.equal(readEvents(loadRun(dir)).length, events, st);
    // critic round 1 M2: the run stays where it was, so mis mode set is refused there as before
    no(m(dir, ['mode', 'set', 'quick', '--reason', 'small']), new RegExp(`mode set is not allowed in state ${st}`));
  }
});

test('a quick run without risk flags amended keeps its state and needs no approval; a kept task keeps its status and counters (attempts, extraAttempts, failedSeq)', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(m(dir, ['start', '--input', 'x']));
  ok(m(dir, ['plan', 'set', '-'], PLAN));
  ok(m(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(m(dir, ['task', 'T1', 'start'])); ok(m(dir, ['task', 'T1', 'fail']));
  ok(m(dir, ['task', 'T1', 'retry'])); // at its retry limit (1): it stays FAILED
  ok(m(dir, ['approve', 'continue', 'T1'])); // one more attempt: extraAttempts 1
  const counters = (s) => s.plan.tasks.map((t) => [t.id, t.status, t.attempts, t.extraAttempts, t.failedSeq]);
  assert.deepEqual(counters(state(dir))[0], ['T1', 'FAILED', 1, 1, 1]);
  const r = ok(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2', ['T2 works', 'T2 waves'])] }));
  assert.deepEqual([r.state, r.mode], ['EXECUTING', 'quick']);
  const s = state(dir);
  assert.deepEqual(counters(s), [['T1', 'FAILED', 1, 1, 1], ['T2', 'TODO', 0, undefined, undefined]]);
  assert.deepEqual([s.planAmended, planEvent(dir).amended, planApprovals(s)], [true, true, []]);
  assert.equal(ok(m(dir, ['task', 'T2', 'start'])).state, 'EXECUTING');
  assert.ok(!ok(m(dir, ['verdict'])).reasons.includes(CHANGED), 'a quick run without risk flags needs no approval');
});

test('a quick run with every task DONE amended with "3d": true is raised to standard and is PARTIAL in mis verdict, mis report and mis ship (NOT READY) until mis approve plan (critic round 1 B1)', () => {
  // G51: the amended ui plan names a flow, so qa-flow is defined and run, and the design review cites a screenshot in the repository
  const dir = makeRepo({ '.make-it-ship.json': { ...CFG, checks: { ...CFG.checks, 'qa-flow': { argv: ['node', '-e', 'console.log("FLOW lamp PASS")'] } } }, 'shot.png': 'x' });
  const plan = { goal: 'Show the lamp', tasks: [task('T1')] };
  ok(m(dir, ['start', '--input', 'x']));
  ok(m(dir, ['plan', 'set', '-'], plan));
  ok(m(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(m(dir, ['task', 'T1', 'start'])); ok(m(dir, ['task', 'T1', 'done']));
  ok(m(dir, ['check', 'unit']));
  ok(m(dir, ['check', 'qa-flow']));
  ok(m(dir, ['review', 'add', 'quality', '-'], passingReview(dir)));
  const r = ok(m(dir, ['plan', 'set', '-'], { ...plan, ui: true, '3d': true, '3dProposal': PROPOSAL, flows: ['lamp (cli): run the lamp'] }));
  assert.deepEqual([r.mode, r.state], ['standard', 'AWAITING_APPROVAL']);
  assert.deepEqual([state(dir).modeReasons, state(dir).approvals], [['small', 'raised to standard: a 3D plan ("3d": true)'], []]);
  // the quick run's quality review was of the older plan: after the amend it no longer counts
  assert.deepEqual(ok(m(dir, ['verdict'])).reasons, [CHANGED, 'spec review missing for current code', 'quality review missing for current code', 'design review missing for current code']);
  ok(m(dir, ['review', 'add', 'spec', '-'], passingReview(dir)));
  ok(m(dir, ['review', 'add', 'quality', '-'], passingReview(dir)));
  ok(m(dir, ['review', 'add', 'design', '-'], passingReview(dir))); // G51: a ui Standard plan needs a design review
  assert.deepEqual(Object.entries(ok(m(dir, ['verdict']))).filter(([k]) => ['verdict', 'reasons', 'state'].includes(k)), [['verdict', 'PARTIAL'], ['reasons', [CHANGED]], ['state', 'AWAITING_APPROVAL']]);
  const rep = ok(m(dir, ['report']));
  assert.deepEqual([rep.verdict, rep.reasons, rep.state], ['PARTIAL', [CHANGED], 'AWAITING_APPROVAL']);
  const md = readFileSync(join(dir, rep.path), 'utf8');
  assert.match(md, /\*\*판정: PARTIAL\*\* — 배포 준비 완료 아님/);
  assert.match(md, /^- plan changed after approval: mis approve plan$/m);
  const sh = ok(m(dir, ['ship']));
  assert.deepEqual([sh.ready, sh.verdict, sh.reasons], [false, 'PARTIAL', [CHANGED]]);
  assert.match(readFileSync(join(dir, sh.path), 'utf8'), /\*\*NOT READY\*\* — 판정 PARTIAL[\s\S]*- plan changed after approval: mis approve plan/);
  // the first approval's gates: a plan-critic review for the new plan and, for a Standard ui plan, the light design note
  no(m(dir, ['approve', 'plan']), /plan-critic review for the current plan is missing/);
  ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
  no(m(dir, ['approve', 'plan']), /standard mode UI plan: do the light design step/);
  ok(m(dir, ['note', 'design', '-'], LIGHT_NOTE));
  assert.equal(ok(m(dir, ['approve', 'plan'])).state, 'EXECUTING');
  assert.deepEqual([ok(m(dir, ['verdict'])).verdict, ok(m(dir, ['report'])).verdict, state(dir).state], ['VERIFIED', 'VERIFIED', 'REPORTED']);
});

test('an amend to a 3D plan with missing items is refused naming them, before anything changes', () => {
  const dir = approvedRun();
  ok(m(dir, ['task', 'T1', 'start']));
  const before = stateFile(dir);
  const { tier, budget, ...rest } = PROPOSAL;
  no(m(dir, ['plan', 'set', '-'], { ...PLAN, ui: true, '3d': true, '3dProposal': rest }), /^mis plan: plan invalid: 3dProposal is missing: tier, budget\n$/);
  assert.equal(stateFile(dir), before);
});

test('a plan set that drops or changes a task with an unmerged worktree is refused naming the task, on the amend and on a later set (critic round 2 note 4)', () => {
  const dir = approvedRun();
  ok(m(dir, ['worktree', 'add', 'T2']));
  const before = stateFile(dir), refused = /^mis plan: task T2 has an unmerged worktree \(mis\/[^)]+\/T2\): /;
  no(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T3')] }), refused);
  no(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2', ['T2 works', 'T2 waves']), task('T3')] }), refused);
  assert.equal(stateFile(dir), before);
  // T2 kept as it was: the amend goes through, and the next set in AWAITING_APPROVAL may not drop T2 either
  assert.equal(ok(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2'), task('T3', ['T3 works', 'T3 is fast'])] })).state, 'AWAITING_APPROVAL');
  no(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T3')] }), refused);
});

// X6 (run 20261207-1645-6974, run K item Q15): Before, an amend that restarted a task whose worktree was merged kept the merged worktree's
// record, so mis worktree add refused the task ("already has a worktree", naming the removed folder); now the record goes with the old task
test('after an amend restarts a task whose worktree was merged, mis worktree add gives it a new worktree', () => {
  const dir = approvedRun();
  const first = ok(m(dir, ['worktree', 'add', 'T2'])).path;
  ok(m(first, ['task', 'T2', 'start']));
  writeFileSync(join(first, 't2.txt'), 'one\n');
  git(first, 'add', '-A'); git(first, 'commit', '-qm', 'T2 work');
  ok(m(first, ['task', 'T2', 'done']));
  assert.equal(ok(m(dir, ['worktree', 'merge', 'T2'])).merged, true);
  assert.equal(ok(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2', ['T2 works', 'T2 waves']), task('T3')] })).state, 'AWAITING_APPROVAL');
  assert.deepEqual([tasks(state(dir))[1], Object.hasOwn(state(dir).worktrees, 'T2')], [['T2', 'TODO', 0], false]);
  ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
  ok(m(dir, ['approve', 'plan']));
  const again = ok(m(dir, ['worktree', 'add', 'T2']));
  assert.deepEqual([again.path, existsSync(again.path), state(dir).worktrees.T2.merged], [first, true, false]);
});

// X7 (run 20261207-1645-6974, run K item Q17a): Before, an approved run could not be lowered to quick but could go from full to standard,
// dropping the product review it was approved with; now no mode below the one its plan approvals recorded (mis approve plan, or an
// unattended run's own approval), and a run raised after an amend may go back to the mode it was approved in
test('an approved run cannot be lowered below the mode its plan was approved in, attended or unattended; raised after an amend it may go back to that mode', () => {
  for (const unattended of [false, true]) {
    const dir = makeRepo({ '.make-it-ship.json': CFG });
    ok(m(dir, ['start', '--input', 'x', ...(unattended ? ['--unattended'] : [])]));
    ok(m(dir, ['plan', 'set', '-'], PLAN));
    ok(m(dir, ['mode', 'set', 'full', '--reason', 'large']));
    ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
    ok(m(dir, ['review', 'add', 'product', '-'], CRITIC));
    ok(m(dir, unattended ? ['task', 'T1', 'start'] : ['approve', 'plan']));
    assert.deepEqual(state(dir).approvals.filter((a) => a.action === 'plan').map((a) => [a.auto === true, a.mode]), [[unattended, 'full']]);
    assert.equal(ok(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2'), task('T3', ['T3 works', 'T3 is fast'])] })).state, 'AWAITING_APPROVAL');
    no(m(dir, ['mode', 'set', 'standard', '--reason', 'smaller now']), /^mis mode: an approved run cannot be lowered below full\n$/);
    no(m(dir, ['mode', 'set', 'quick', '--reason', 'smaller now']), /^mis mode: an approved run cannot be lowered to quick\n$/);
    assert.equal(state(dir).mode, 'full', unattended ? 'unattended' : 'attended');
  }
  const dir = approvedRun();
  ok(m(dir, ['plan', 'set', '-'], { ...PLAN, tasks: [task('T1'), task('T2'), task('T3', ['T3 works', 'T3 is fast'])] }));
  ok(m(dir, ['mode', 'set', 'full', '--reason', 'bigger now']));
  assert.deepEqual(Object.values(ok(m(dir, ['mode', 'set', 'standard', '--reason', 'as approved']))), ['standard', 'AWAITING_APPROVAL']);
  no(m(dir, ['mode', 'set', 'quick', '--reason', 'smaller now']), /an approved run cannot be lowered to quick/);
});

test('an --unattended run (quick, and standard) amended after its first task start refuses the next mis task start and mis worktree add, records no approval itself, and goes on after mis approve plan', () => {
  for (const mode of ['quick', 'standard']) {
    const dir = makeRepo({ '.make-it-ship.json': CFG });
    ok(m(dir, ['start', '--input', 'x', '--unattended']));
    ok(m(dir, ['plan', 'set', '-'], PLAN));
    ok(m(dir, ['mode', 'set', mode, '--reason', 'feature']));
    if (mode === 'standard') ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
    ok(m(dir, ['task', 'T1', 'start'])); // standard: the run records the plan approval itself (G10); quick: none is needed
    const own = planApprovals(state(dir));
    assert.deepEqual(own.map(([auto]) => auto), mode === 'quick' ? [] : [true], mode);
    // quick: a 3D plan needs approval (raised to standard); standard: any changed plan does
    const amended = mode === 'quick' ? { ...PLAN, '3d': true, '3dProposal': PROPOSAL } : { ...PLAN, tasks: [task('T1'), task('T2'), task('T3', ['T3 works', 'T3 is fast'])] };
    assert.equal(ok(m(dir, ['plan', 'set', '-'], amended)).state, 'AWAITING_APPROVAL', mode);
    no(m(dir, ['task', 'T2', 'start']), /^mis task: plan approval required before execution \(mode standard\): mis approve plan\n$/);
    no(m(dir, ['worktree', 'add', 'T2']), /^mis worktree: plan approval required before execution \(mode standard\): mis approve plan\n$/);
    assert.deepEqual(planApprovals(state(dir)), own, `${mode}: the amended plan is not approved by the run itself`);
    assert.ok(ok(m(dir, ['verdict'])).reasons.includes(CHANGED), mode);
    ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
    assert.equal(ok(m(dir, ['approve', 'plan'])).state, 'EXECUTING', mode);
    ok(m(dir, ['task', 'T2', 'start']));
    assert.match(ok(m(dir, ['worktree', 'add', 'T3'])).branch, /^mis\/.+\/T3$/);
    const s = state(dir);
    assert.deepEqual(planApprovals(s), [...own, [false, s.planHash]], mode);
  }
});

// G3 (run 20261201-1556-f925, review F1): Before, a run amended and then set back to its approved plan in AWAITING_APPROVAL was VERIFIED
// and READY with no mis approve plan (the approval of that hash predates the amend); now it waits for mis approve plan like any amend.
/** That run (attended, or --unattended): H1 approved, T1 DONE, amended, H1 set again in AWAITING_APPROVAL, the check and reviews recorded. */
function revertedRun(unattended) {
  const name = unattended ? 'unattended' : 'attended';
  const h1 = { ...PLAN, tasks: [task('T1')] };
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(m(dir, ['start', '--input', 'x', ...(unattended ? ['--unattended'] : [])]));
  ok(m(dir, ['plan', 'set', '-'], h1));
  ok(m(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
  ok(m(dir, ['review', 'add', 'plan-critic', '-'], CRITIC));
  if (!unattended) ok(m(dir, ['approve', 'plan']));
  ok(m(dir, ['task', 'T1', 'start'])); ok(m(dir, ['task', 'T1', 'done'])); // unattended: the run records its own approval of H1
  const first = state(dir).planHash;
  assert.equal(ok(m(dir, ['plan', 'set', '-'], { ...h1, constraints: ['b.js too'] })).state, 'AWAITING_APPROVAL', name);
  assert.equal(ok(m(dir, ['plan', 'set', '-'], h1)).state, 'AWAITING_APPROVAL', name);
  assert.deepEqual([state(dir).planHash, tasks(state(dir)), planApprovals(state(dir))], [first, [['T1', 'DONE', 1]], [[unattended, first]]], name);
  ok(m(dir, ['check', 'unit']));
  ok(m(dir, ['review', 'add', 'spec', '-'], passingReview(dir)));
  ok(m(dir, ['review', 'add', 'quality', '-'], passingReview(dir)));
  return dir;
}

test('an amended run (attended, and --unattended) set back to its approved plan in AWAITING_APPROVAL is PARTIAL in mis verdict, mis report and mis ship (NOT READY) until mis approve plan', () => {
  for (const unattended of [false, true]) {
    const name = unattended ? 'unattended' : 'attended', dir = revertedRun(unattended);
    const v = ok(m(dir, ['verdict']));
    assert.deepEqual([v.verdict, v.reasons, v.state], ['PARTIAL', [CHANGED], 'AWAITING_APPROVAL'], name);
    const rep = ok(m(dir, ['report']));
    assert.deepEqual([rep.verdict, rep.reasons, rep.state], ['PARTIAL', [CHANGED], 'AWAITING_APPROVAL'], name);
    const sh = ok(m(dir, ['ship']));
    assert.deepEqual([sh.ready, sh.verdict, sh.reasons], [false, 'PARTIAL', [CHANGED]], name);
    assert.equal(ok(m(dir, ['approve', 'plan'])).state, 'EXECUTING', name);
    assert.deepEqual([ok(m(dir, ['verdict'])).verdict, ok(m(dir, ['report'])).verdict, state(dir).state, state(dir).approvalPending], ['VERIFIED', 'VERIFIED', 'REPORTED', undefined], name);
    const ready = ok(m(dir, ['ship']));
    assert.deepEqual([ready.ready, ready.verdict], [true, 'VERIFIED'], name);
  }
});

// G3 (run 20261201-1556-f925, review F8): Before, mis cancel took that run out of AWAITING_APPROVAL without an approval, and mis verdict,
// mis report and mis ship said VERIFIED and READY; now the amend's mark (approvalPending), which only mis approve plan clears, keeps them PARTIAL.
test('an amended run (attended, and --unattended) set back to its approved plan and cancelled before mis approve plan stays PARTIAL in mis verdict, mis report and mis ship (NOT READY)', () => {
  for (const unattended of [false, true]) {
    const name = unattended ? 'unattended' : 'attended', dir = revertedRun(unattended);
    assert.equal(ok(m(dir, ['cancel'])).state, 'CANCELLED', name);
    const v = ok(m(dir, ['verdict']));
    assert.deepEqual([v.verdict, v.reasons, v.state], ['PARTIAL', [CHANGED], 'CANCELLED'], name);
    const rep = ok(m(dir, ['report']));
    assert.deepEqual([rep.verdict, rep.reasons, rep.state], ['PARTIAL', [CHANGED], 'CANCELLED'], name);
    const sh = ok(m(dir, ['ship']));
    assert.deepEqual([sh.ready, sh.verdict, sh.reasons], [false, 'PARTIAL', [CHANGED]], name);
  }
});
