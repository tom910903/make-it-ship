import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, write, mis, passingReview } from '../helpers.mjs';
import { stateRoot, loadRun, readEvents } from '../../scripts/lib/state.mjs';

const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } }, limits: { maxAttemptsPerTask: 2, maxRuntimeMinutes: 30 } };
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const no = (r, re) => { assert.notEqual(r.code, 0, r.out); assert.match(r.err, re); };
const RC = 'REPRODUCTION: node --test fails at parse.test.mjs:12\nHYPOTHESIS: comma treated as decimal because ...\nEVIDENCE: logging shows "1.234.50" reaches float()\n';

function running() {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }, { id: 'T2', title: 'u', acceptance: ['b'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(mis(dir, ['task', 'T1', 'start']));
  return dir;
}
const editState = (dir, fn) => {
  const root = stateRoot(dir);
  const id = readFileSync(join(root, 'current'), 'utf8').trim();
  const f = join(root, 'runs', id, 'state.json');
  const s = JSON.parse(readFileSync(f, 'utf8'));
  fn(s);
  writeFileSync(f, JSON.stringify(s));
};
// T1 failed twice (maxAttemptsPerTask 2), with a root-cause note after the last failure: its next retry is at the limit
const atLimit = (dir) => {
  ok(mis(dir, ['task', 'T1', 'fail']));
  ok(mis(dir, ['note', 'rootcause', 'T1', '-'], { input: RC }));
  ok(mis(dir, ['task', 'T1', 'retry']));
  ok(mis(dir, ['task', 'T1', 'fail']));
  ok(mis(dir, ['note', 'rootcause', 'T1', '-'], { input: RC }));
};

test('failed task: start refused, retry needs a root-cause note written after the failure', () => {
  const dir = running();
  ok(mis(dir, ['task', 'T1', 'fail']));
  no(mis(dir, ['task', 'T1', 'start']), /retry/);
  no(mis(dir, ['task', 'T1', 'retry']), /rootcause/);
  no(mis(dir, ['note', 'rootcause', 'T1', '-'], { input: 'I think it is the regex' }), /REPRODUCTION/);
  no(mis(dir, ['note', 'rootcause', 'T9', '-'], { input: RC }), /no task T9/);
  ok(mis(dir, ['note', 'rootcause', 'T1', '-'], { input: RC }));
  const r = ok(mis(dir, ['task', 'T1', 'retry']));
  assert.equal(r.status, 'IN_PROGRESS');
  assert.equal(r.attempts, 2);
  // a second failure needs a new note: the old one predates it
  ok(mis(dir, ['task', 'T1', 'fail']));
  const b = ok(mis(dir, ['task', 'T1', 'retry']));
  assert.deepEqual([b.status, b.state], ['FAILED', 'EXECUTING'], 'limit reached before the rootcause check matters');
});

// G27: nothing waits for the user during implementation: a task at its retry limit fails, the run goes on with the other tasks
// and the report lists it; before the report, mis approve continue <id> grants it one more attempt.
test('retry limit: the task stays FAILED and the run goes on (a limit event names it); the other task starts, the verdict is PARTIAL naming it; approve continue <id> grants one more attempt', () => {
  const dir = running();
  atLimit(dir);
  const r = ok(mis(dir, ['task', 'T1', 'retry']));
  assert.deepEqual([r.id, r.status, r.attempts, r.state], ['T1', 'FAILED', 2, 'EXECUTING']);
  assert.match(r.next, /retry limit[^\n]*the run goes on[^\n]*mis approve continue T1 grants one more attempt before the report \(the user's call\)$/);
  assert.deepEqual(readEvents(loadRun(dir)).filter((e) => e.type === 'limit').map((e) => [e.task, e.attempts]), [['T1', 2]]);
  assert.equal(ok(mis(dir, ['task', 'T2', 'start'])).status, 'IN_PROGRESS');
  ok(mis(dir, ['task', 'T2', 'done']));
  assert.equal(ok(mis(dir, ['check', 'unit'])).status, 'PASS');
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  const v = ok(mis(dir, ['verdict']));
  assert.deepEqual([v.verdict, v.reasons], ['PARTIAL', ['task T1 is FAILED']]);
  const c = ok(mis(dir, ['approve', 'continue', 'T1']));
  assert.deepEqual([c.id, c.state], ['T1', 'VERIFYING'], 'the run stays where it is');
  assert.deepEqual(ok(mis(dir, ['status', '--json'])).state.approvals.map((a) => [a.action, a.task, 'guardOff' in a, 'auto' in a]), [['continue', 'T1', false, false]], 'the guard is on in the test home');
  assert.deepEqual(readEvents(loadRun(dir)).filter((e) => e.type === 'approve').map((e) => [e.action, e.task]), [['continue', 'T1']]);
  const again = ok(mis(dir, ['task', 'T1', 'retry']));
  assert.deepEqual([again.status, again.attempts, again.state], ['IN_PROGRESS', 3, 'EXECUTING'], 'one more attempt (its root-cause note came after the failure)');
  ok(mis(dir, ['task', 'T1', 'fail']));
  ok(mis(dir, ['note', 'rootcause', 'T1', '-'], { input: RC }));
  assert.equal(ok(mis(dir, ['task', 'T1', 'retry'])).status, 'FAILED', 'only one: at the limit again');
  assert.equal(ok(mis(dir, ['approve', 'continue', 'T1'])).maxAttempts, 4, 'a second grant adds one more');
  assert.deepEqual([ok(mis(dir, ['task', 'T1', 'retry'])).attempts], [4]);
  // a retry limit lowered during the run: the grant is still exactly one attempt past the attempts made
  ok(mis(dir, ['task', 'T1', 'fail']));
  ok(mis(dir, ['note', 'rootcause', 'T1', '-'], { input: RC }));
  const cfg = join(dir, '.make-it-ship.json');
  writeFileSync(cfg, JSON.stringify({ ...JSON.parse(readFileSync(cfg, 'utf8')), limits: { maxAttemptsPerTask: 1, maxRuntimeMinutes: 120 } }));
  assert.equal(ok(mis(dir, ['approve', 'continue', 'T1'])).maxAttempts, 5);
  assert.equal(ok(mis(dir, ['task', 'T1', 'retry'])).attempts, 5, 'the lowered limit still allows the granted attempt');
});

test('approve continue <id>: refused without a task, for an unknown task, one that is not FAILED or below its limit, and on a REPORTED or CANCELLED run (a follow-up run instead)', () => {
  const dir = running();
  no(mis(dir, ['approve', 'continue']), /usage: mis approve continue <task>/);
  no(mis(dir, ['approve', 'continue', 'T9']), /no task T9 in plan/);
  no(mis(dir, ['approve', 'continue', 'T1']), /task T1 is IN_PROGRESS[^\n]*FAILED task at its retry limit/);
  ok(mis(dir, ['task', 'T1', 'fail']));
  no(mis(dir, ['approve', 'continue', 'T1']), /task T1 is below its retry limit \(1 of 2 attempts\)[^\n]*mis task T1 retry/);
  assert.deepEqual(ok(mis(dir, ['status', '--json'])).state.approvals, [], 'nothing recorded');
  for (const end of ['report', 'cancel']) {
    const d = running();
    atLimit(d);
    assert.equal(ok(mis(d, ['task', 'T1', 'retry'])).status, 'FAILED');
    ok(mis(d, [end]));
    const st = end === 'report' ? 'REPORTED' : 'CANCELLED';
    no(mis(d, ['approve', 'continue', 'T1']), new RegExp(`run is ${st}[^\\n]*start a follow-up run \\(mis start\\)`));
    assert.deepEqual(ok(mis(d, ['status', '--json'])).state.approvals, [], `${st}: nothing recorded`);
    no(mis(d, ['task', 'T1', 'retry']), new RegExp(`task retry is not allowed in state ${st}`));
    assert.equal(readEvents(loadRun(d)).filter((e) => e.type === 'limit').length, 1, `${st}: a finished run records no limit event`);
  }
});

test('approve continue only lifts limit blocks', () => {
  const dir = running();
  ok(mis(dir, ['block', 'needs', 'a', 'device']));
  no(mis(dir, ['approve', 'continue']), /limit/);
  no(mis(dir, ['approve', 'continue', 'T1']), /approve continue only lifts a runtime\/retry limit block/);
});

// G27: mis no longer writes a limit block; one written before (a runtime limit, or a retry limit naming its task) is lifted as at
// b83cc57 by mis approve continue, with or without a task id (the id is not read then).
test('a limit block left from before: mis approve continue lifts it with or without a task id, as before', () => {
  for (const [blockedTask, args] of [[null, []], [null, ['T2']], ['T1', []], ['T1', ['T1']]]) {
    const dir = running(), why = `blockedTask ${blockedTask}, args ${args}`;
    editState(dir, (s) => Object.assign(s, { state: 'BLOCKED', blockedFrom: 'EXECUTING', blockKind: 'limit', blockedTask, blockedReason: 'an old limit',
      deadlineAt: new Date(Date.now() - 1000).toISOString() }));
    assert.equal(ok(mis(dir, ['approve', 'continue', ...args])).state, 'EXECUTING', why);
    const s = ok(mis(dir, ['status', '--json'])).state;
    assert.ok(Date.parse(s.deadlineAt) > Date.now(), `${why}: deadline extended`);
    assert.deepEqual([s.blockedReason, s.blockKind, s.blockedTask, s.blockedFrom], [null, null, null, null], why);
    assert.deepEqual(s.plan.tasks.map((t) => t.extraAttempts), [blockedTask ? 1 : undefined, undefined], why);
    assert.deepEqual(s.approvals.map((a) => [a.action, a.task, 'guardOff' in a]), [['continue', undefined, false]], why);
  }
});

// G10: an unattended run extends its own runtime limit (no time cap); G27: so does every run, and the retry limit no longer blocks.
function unattendedRunning() {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x', '--unattended']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }, { id: 'T2', title: 'u', acceptance: ['b'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(mis(dir, ['task', 'T1', 'start']));
  return dir;
}
const pastDeadline = (dir) => editState(dir, (s) => { s.deadlineAt = new Date(Date.now() - 1000).toISOString(); });
const autoContinues = (s) => s.approvals.filter((a) => a.action === 'continue' && a.auto === true);

for (const [kind, start] of [['attended', running], ['unattended', unattendedRunning]]) {
  test(`${kind}: past the deadline, check, task start and task retry extend it themselves, recorded with extendedTo on the event`, () => {
    const dir = start();
    pastDeadline(dir);
    const t0 = Date.now();
    assert.equal(ok(mis(dir, ['check', 'unit'])).status, 'PASS');
    let s = ok(mis(dir, ['status', '--json'])).state;
    assert.equal(s.state, 'EXECUTING');
    const d = Date.parse(s.deadlineAt);
    assert.ok(d >= t0 + 30 * 60000 && d <= Date.now() + 30 * 60000, `deadline moved to about now + limits.maxRuntimeMinutes: ${s.deadlineAt}`);
    assert.deepEqual(autoContinues(s).map((a) => a.deadlineAt), [s.deadlineAt]);
    assert.deepEqual(readEvents(loadRun(dir)).filter((e) => e.extendedTo).map((e) => [e.type, e.extendedTo]), [['check-start', s.deadlineAt]]);
    pastDeadline(dir);
    assert.equal(ok(mis(dir, ['task', 'T2', 'start'])).status, 'IN_PROGRESS');
    ok(mis(dir, ['task', 'T1', 'fail']));
    ok(mis(dir, ['note', 'rootcause', 'T1', '-'], { input: RC }));
    pastDeadline(dir);
    assert.equal(ok(mis(dir, ['task', 'T1', 'retry'])).status, 'IN_PROGRESS');
    s = ok(mis(dir, ['status', '--json'])).state;
    assert.ok(Date.parse(s.deadlineAt) > Date.now());
    assert.equal(autoContinues(s).length, 3);
    const ev = readEvents(loadRun(dir)).filter((e) => e.extendedTo);
    assert.deepEqual(ev.map((e) => [e.type, e.check ?? e.action]), [['check-start', 'unit'], ['task', 'start'], ['task', 'retry']]);
    assert.equal(ev.at(-1).extendedTo, s.deadlineAt);
  });
}

test('unattended: the retry limit leaves the task FAILED and the run goes on, with no automatic approval; mis approve continue <id> grants one more attempt', () => {
  const dir = unattendedRunning();
  atLimit(dir);
  const r = ok(mis(dir, ['task', 'T1', 'retry']));
  assert.deepEqual([r.status, r.state], ['FAILED', 'EXECUTING']);
  assert.match(r.next, /mis approve continue T1 grants one more attempt/);
  assert.deepEqual(ok(mis(dir, ['status', '--json'])).state.approvals, [], 'no automatic approval recorded');
  assert.equal(ok(mis(dir, ['approve', 'continue', 'T1'])).state, 'EXECUTING');
  assert.deepEqual(ok(mis(dir, ['status', '--json'])).state.approvals.map((a) => [a.action, a.auto]), [['continue', undefined]]);
  assert.equal(ok(mis(dir, ['task', 'T1', 'retry'])).attempts, 3);
});

for (const [kind, start] of [['attended', running], ['unattended', unattendedRunning]]) {
  test(`${kind}: a retry past the deadline that hits the retry limit leaves the task FAILED without extending the deadline (no work starts, no automatic continue)`, () => {
    const dir = start();
    atLimit(dir);
    pastDeadline(dir);
    const before = ok(mis(dir, ['status', '--json'])).state.deadlineAt;
    const r = ok(mis(dir, ['task', 'T1', 'retry']));
    assert.deepEqual([r.status, r.state], ['FAILED', 'EXECUTING']);
    const s = ok(mis(dir, ['status', '--json'])).state;
    assert.deepEqual(autoContinues(s), [], 'the retry limit is checked first: no automatic continue');
    assert.equal(s.deadlineAt, before);
    assert.deepEqual(readEvents(loadRun(dir)).filter((e) => e.extendedTo), []);
  });
}
