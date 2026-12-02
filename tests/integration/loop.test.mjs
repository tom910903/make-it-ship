import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, mis, ROOT, passingReview } from '../helpers.mjs';
import { stateRoot } from '../../scripts/lib/state.mjs';
import { loopDecision } from '../../scripts/lib/loop.mjs';

const HOOKS = join(ROOT, 'scripts', 'hooks.mjs');
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const stop = (cwd, extra = {}, extraEnv = {}) => {
  const env = { ...process.env, ...extraEnv }; delete env.NODE_TEST_CONTEXT; delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [HOOKS, 'Stop'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd, ...extra }), encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
// G41 (run 20261202-0757-da3c): questions (before, plan approval) is off by default, so the guard-off home turns it on and an empty home
// is the both-off state
const guardOff = () => { const h = mkdtempSync(join(tmpdir(), 'mis-home-')); writeFileSync(join(h, 'config.json'), '{"questions":"on"}'); return { MIS_STATE_HOME: h }; }; // the guard off, questions on
const bothOff = () => ({ MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) }); // an empty home: the guard and questions off (the defaults)
// the three guard states, each with its home ({}: the test home, the guard on)
const homes = () => [['guard on', {}], ['guard off, questions on', guardOff()], ['guard and questions off (the defaults)', bothOff()]];
const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };

test('mis loop: start / status / cancel', () => {
  const dir = makeRepo();
  assert.equal(ok(mis(dir, ['loop', 'status'])).active, false);
  const s = ok(mis(dir, ['loop', 'start', '--max', '5', 'fix', 'the', 'importer']));
  assert.deepEqual([s.active, s.iteration, s.max, s.task], [true, 0, 5, 'fix the importer']);
  assert.equal(mis(dir, ['loop', 'start', 'again']).code, 1, 'one loop at a time');
  assert.equal(ok(mis(dir, ['loop', 'cancel'])).active, false);
  assert.equal(mis(dir, ['loop', 'start', '--max', '0', 'x']).code, 1);
});

test('Stop with an active loop and no verified run blocks and counts iterations', () => {
  const dir = makeRepo();
  ok(mis(dir, ['loop', 'start', '--max', '3', 'add csv export']));
  const r1 = stop(dir);
  assert.equal(r1.decision, 'block');
  assert.match(r1.reason, /LOOP 1\/3/);
  assert.match(r1.reason, /add csv export/);
  assert.match(r1.reason, /make-it-ship:run/, 'no run yet → start one');
  ok(mis(dir, ['start', '--input', 'x']));
  const r2 = stop(dir);
  assert.match(r2.reason, /LOOP 2\/3/);
  assert.match(r2.reason, /verdict (PARTIAL|FAILED)/);
  stop(dir);
  const last = stop(dir);
  assert.equal(last?.decision, undefined, 'limit reached → stop allowed');
  assert.match(last.systemMessage, /iteration limit/);
  assert.equal(ok(mis(dir, ['loop', 'status'])).active, false);
});

test('Stop ends the loop once the run is reported VERIFIED; a BLOCKED run lets the session stop for the user', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['loop', 'start', 'x']));
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'r']));
  const bdir = makeRepo();
  ok(mis(bdir, ['loop', 'start', 'x'])); ok(mis(bdir, ['start', '--input', 'x'])); ok(mis(bdir, ['block', 'needs', 'credentials']));
  const b = stop(bdir);
  assert.equal(b?.decision, undefined);
  assert.match(b.systemMessage, /BLOCKED/);
  assert.equal(ok(mis(bdir, ['loop', 'status'])).active, true, 'loop survives a block');
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  assert.equal(stop(dir).decision, 'block', 'VERIFIED but no report yet → keep going');
  ok(mis(dir, ['report']));
  const done = stop(dir);
  assert.equal(done?.decision, undefined);
  assert.match(done.systemMessage, /VERIFIED/);
  assert.equal(ok(mis(dir, ['loop', 'status'])).active, false);
});

test('Stop without a loop: silent, except a context warning from transcript usage', () => {
  const dir = makeRepo();
  assert.equal(stop(dir), null);
  const t = join(mkdtempSync(join(tmpdir(), 'mis-t-')), 't.jsonl');
  writeFileSync(t, [JSON.stringify({ type: 'user' }), JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 10, cache_read_input_tokens: 160000, cache_creation_input_tokens: 2000 } } })].join('\n'));
  const w = stop(dir, { transcript_path: t });
  assert.match(w.systemMessage, /context .*8\d%/i);
  assert.equal(w.decision, undefined);
});

test('Stop lets the session stop while the run waits for the user at plan approval (AWAITING_APPROVAL, a gate refuses), keeping the loop', () => {
  const dir = makeRepo();
  ok(mis(dir, ['loop', 'start', 'x']));
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'r']));
  assert.equal(ok(mis(dir, ['status', '--json'])).state.state, 'AWAITING_APPROVAL');
  const r = stop(dir);
  assert.equal(r?.decision, undefined);
  assert.match(r.systemMessage, /waiting for plan approval and mis approve plan refuses \(plan-critic review .*The user must resolve it/);
  assert.equal(ok(mis(dir, ['loop', 'status'])).iteration, 0);
});

test('Stop pauses a stalled loop: 3 re-entrant stops with no change in run state or verdict', () => {
  const dir = makeRepo();
  ok(mis(dir, ['loop', 'start', 'x']));
  ok(mis(dir, ['start', '--input', 'x']));
  assert.equal(stop(dir).decision, 'block', 'first stop of the turn');
  assert.equal(stop(dir, { stop_hook_active: true }).decision, 'block');
  assert.equal(stop(dir, { stop_hook_active: true }).decision, 'block');
  const p = stop(dir, { stop_hook_active: true });
  assert.equal(p?.decision, undefined);
  assert.match(p.systemMessage, /no progress/i);
  assert.equal(ok(mis(dir, ['loop', 'status'])).active, true, 'paused, not ended');
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  assert.equal(stop(dir, { stop_hook_active: true }).decision, 'block', 'progress resets the stall count');
});

test('SessionStart announces an active loop', () => {
  const dir = makeRepo();
  ok(mis(dir, ['loop', 'start', '--max', '9', 'port the parser']));
  const env = { ...process.env, MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [HOOKS, 'SessionStart'], { input: JSON.stringify({ cwd: dir }), encoding: 'utf8', env });
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /active Make It Ship loop.*port the parser.*0\/9.*mis loop cancel/s);
  // G41 (run 20261202-0757-da3c): before, it always said to ask the user and run mis loop cancel; now only with questions on, and with
  // questions off (the default) the agent cancels only when the user asks to stop
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /\(0\/9 continues used\)\. Keep working toward a REPORTED, VERIFIED run; run mis loop cancel only when the user asks to stop\./);
  writeFileSync(join(env.MIS_STATE_HOME, 'config.json'), '{"questions":"on"}');
  const on = spawnSync(process.execPath, [HOOKS, 'SessionStart'], { input: JSON.stringify({ cwd: dir }), encoding: 'utf8', env });
  assert.match(JSON.parse(on.stdout).hookSpecificOutput.additionalContext, /\(0\/9 continues used\)\. Keep working toward a REPORTED, VERIFIED run, or ask the user and run mis loop cancel\./);
});

test('the loop belongs to the session that started it', () => {
  const dir = makeRepo();
  const env = { ...process.env, MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) }; delete env.NODE_TEST_CONTEXT;
  ok(mis(dir, ['loop', 'start', '--max', '5', 'port parser'], { env: { CLAUDE_CODE_SESSION_ID: 'A' } }));
  assert.equal(ok(mis(dir, ['loop', 'status'])).session, 'A');
  assert.equal(stop(dir, { session_id: 'B' }), null, 'another session is not held by the loop');
  assert.equal(stop(dir, { session_id: 'A' }).decision, 'block');
});

test('an unbound loop is claimed by the first session that stops; outside a repo too', () => {
  const nr1 = mkdtempSync(join(tmpdir(), 'mis-nr-')), nr2 = mkdtempSync(join(tmpdir(), 'mis-nr-'));
  const home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  const env = { MIS_STATE_HOME: home };
  ok(mis(nr1, ['loop', 'start', 'x'], { env: { ...env, CLAUDE_CODE_SESSION_ID: 'A' } }));
  const s = (cwd, session_id) => {
    const e = { ...process.env, ...env }; delete e.NODE_TEST_CONTEXT; delete e.CLAUDE_CODE_SESSION_ID;
    const r = spawnSync(process.execPath, [HOOKS, 'Stop'], { input: JSON.stringify({ cwd, session_id }), encoding: 'utf8', env: e });
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  };
  assert.equal(s(nr1, 'A').decision, 'block');
  assert.equal(s(nr2, 'B'), null);
});

test('a run reported before the loop started does not finish the loop', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'r']));
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  ok(mis(dir, ['report']));
  ok(mis(dir, ['loop', 'start', 'add feature X']));
  const r = stop(dir);
  assert.equal(r.decision, 'block');
  assert.match(r.reason, /reported before this loop started|new run/i);
});

test('mis cancel also ends the loop', () => {
  const dir = makeRepo();
  ok(mis(dir, ['loop', 'start', 'x']));
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['cancel']));
  const l = ok(mis(dir, ['loop', 'status']));
  assert.deepEqual([l.active, l.endReason], [false, 'cancelled']);
  assert.equal(stop(dir), null);
});

test('another session is not told to continue the loop and cannot cancel it', () => {
  const dir = makeRepo();
  ok(mis(dir, ['loop', 'start', 'A task'], { env: { CLAUDE_CODE_SESSION_ID: 'A' } }));
  const env = { ...process.env, MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) }; delete env.NODE_TEST_CONTEXT; delete env.CLAUDE_CODE_SESSION_ID;
  const ss = (sid) => JSON.parse(spawnSync(process.execPath, [HOOKS, 'SessionStart'], { input: JSON.stringify({ cwd: dir, session_id: sid }), encoding: 'utf8', env }).stdout).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(ss('B'), /active Make It Ship loop/);
  assert.match(ss('A'), /active Make It Ship loop/);
  assert.equal(mis(dir, ['loop', 'cancel'], { env: { CLAUDE_CODE_SESSION_ID: 'B' } }).code, 1);
  assert.equal(ok(mis(dir, ['loop', 'status'])).active, true);
  assert.equal(ok(mis(dir, ['loop', 'cancel'], { env: { CLAUDE_CODE_SESSION_ID: 'A' } })).active, false);
});

test('re-reporting an old run is not evidence; a new run with checks after the loop started is required', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'r']));
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  ok(mis(dir, ['report']));
  ok(mis(dir, ['loop', 'start', 'export CSV']));
  ok(mis(dir, ['report']));
  assert.equal(stop(dir).decision, 'block', 'only a re-report');
  ok(mis(dir, ['start', '--input', 'export CSV']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'r']));
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  ok(mis(dir, ['report']));
  assert.match(stop(dir).systemMessage, /VERIFIED/, 'a new run with fresh checks ends it');
});

test('outside a repo a loop needs a session', () => {
  const nr = mkdtempSync(join(tmpdir(), 'mis-nr-'));
  assert.equal(mis(nr, ['loop', 'start', 'x'], { env: { MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) } }).code, 1);
});

// G10: an unattended run's approval is recorded by its first mis task start, so the loop does not wait for the user there.
test('Stop keeps an unattended run going at AWAITING_APPROVAL instead of pausing for the user', () => {
  const dir = makeRepo();
  ok(mis(dir, ['loop', 'start', 'x']));
  ok(mis(dir, ['start', '--input', 'x', '--unattended']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'r']));
  ok(mis(dir, ['review', 'add', 'plan-critic', '-'], { input: 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nLooks fine.\n' })); // the gates pass (G21 below)
  assert.equal(ok(mis(dir, ['status', '--json'])).state.state, 'AWAITING_APPROVAL');
  const r = stop(dir);
  assert.equal(r?.decision, 'block');
  assert.match(r.reason, /LOOP 1\/20/);
  assert.doesNotMatch(r.reason, /approve plan/);
  assert.equal(ok(mis(dir, ['loop', 'status'])).iteration, 1);
  const off = stop(dir, {}, guardOff());
  assert.match(off.reason, /LOOP 2\/20/, 'the guard off: as before');
  assert.doesNotMatch(off.reason, /approve plan/);
  const both = stop(dir, {}, bothOff());
  assert.match(both.reason, /LOOP 3\/20/, 'the guard and questions off: as before');
  assert.doesNotMatch(both.reason, /approve plan/);
  ok(mis(dir, ['interview', 'add', JSON.stringify({ question: 'Which IdP?', impact: 'HIGH' })]));
  const refused = stop(dir);
  assert.equal(refused?.decision, 'block', 'a refusing gate does not pause it either: its first mis task start names the gate');
  assert.doesNotMatch(refused.reason, /approve plan|refuses/);
});

// G21: once mis approve plan's gates pass, the loop sends an attended run's agent on to it in every guard state: with the guard or plan
// approval on the user confirms it in the guard's dialog, with both off it runs with no question. A refusing gate pauses, named, in each.
test('at plan approval the loop has the agent show the plan and run mis approve plan once the gates pass, in every guard state; a refusing gate pauses, named, in each', () => {
  const dir = makeRepo(), states = homes();
  const m = (args, input) => ok(mis(dir, args, { input }));
  m(['loop', 'start', 'x']); m(['start', '--input', 'x']);
  m(['plan', 'set', '-'], JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }));
  m(['mode', 'set', 'standard', '--reason', 'r']);
  const paused = (re) => {
    for (const [name, env] of states) {
      const p = stop(dir, {}, env);
      assert.equal(p?.decision, undefined, `${name}: waits for the user`);
      assert.match(p.systemMessage, re, name);
    }
  };
  paused(/waiting for plan approval and mis approve plan refuses \(plan-critic review for the current plan is missing/);
  m(['review', 'add', 'plan-critic', '-'], 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nLooks fine.\n');
  m(['interview', 'add', JSON.stringify({ question: 'Which IdP?', impact: 'HIGH' })]);
  paused(/mis approve plan refuses \(unresolved ambiguity: Q1 \(HIGH\) Which IdP\?\)/);
  m(['interview', 'resolve', 'Q1', 'Okta']);
  const goes = (env, n, re) => {
    const r = stop(dir, {}, env);
    assert.equal(r?.decision, 'block');
    assert.match(r.reason, new RegExp(`LOOP ${n}/20`));
    assert.match(r.reason, re);
    return r.reason;
  };
  const ASKS = /is waiting for plan approval and its gates pass\. Show the user the plan, then run mis approve plan, which the user confirms in the guard's dialog\. If the user declined it, do not run it again: ask the user what to change\./;
  assert.doesNotMatch(goes(states[0][1], 1, ASKS), /no question|no guard question/, 'the guard on');
  assert.doesNotMatch(goes(states[1][1], 2, ASKS), /no question|no guard question/, 'the guard off, questions on');
  assert.doesNotMatch(goes(states[2][1], 3, /is waiting for plan approval and its gates pass\. The guard and questions are off, so show the user the plan, then run mis approve plan with no question \(recorded with no guard question\)\./), /guard's dialog/);
  // the guard on and plan approval off: the guard still asks, so the dialog message
  const onOnly = mkdtempSync(join(tmpdir(), 'mis-home-'));
  writeFileSync(join(onOnly, 'config.json'), '{"guard":"on","planApproval":"off"}');
  assert.doesNotMatch(goes({ MIS_STATE_HOME: onOnly }, 4, ASKS), /no question|no guard question/, 'the guard on, plan approval off');
  assert.equal(ok(mis(dir, ['loop', 'status'])).iteration, 4);
});

// G21: hooks.mjs leaves the refusal undefined when computing the gates threw; the run then waits for the user, as at b83cc57.
test('at plan approval a gate check that did not run (refusal undefined) pauses for the user', () => {
  const d = loopDecision({ active: true, task: 'x', iteration: 0, max: 20 }, { state: { runId: 'R1', state: 'AWAITING_APPROVAL' } }, null, false, false, undefined);
  assert.deepEqual(d, { message: 'Make It Ship loop paused: run R1 is waiting for the user to approve the plan (mis approve plan). The loop resumes after that.' });
});

// G3 (run 20261201-1556-f925): an amended plan is never approved by the run itself. Before, an unattended run at AWAITING_APPROVAL kept
// going (its next mis task start recorded the approval); after an amend it takes the attended approval path, by the guard and
// plan-approval settings.
test('an unattended run whose plan was amended takes the attended approval path at AWAITING_APPROVAL: it pauses while a gate refuses and is sent to mis approve plan once they pass', () => {
  const at = (planAmended) => loopDecision({ active: true, task: 'x', iteration: 0, max: 20 }, { state: { runId: 'R1', state: 'AWAITING_APPROVAL', unattended: true, planAmended } }, null, false, false, undefined);
  assert.deepEqual(at(true), { message: 'Make It Ship loop paused: run R1 is waiting for the user to approve the plan (mis approve plan). The loop resumes after that.' });
  assert.equal(at(undefined).iterate, 1, 'never amended: it goes on, as before (G10)');
  const dir = makeRepo(), CRITIC = 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nLooks fine.\n';
  const m = (args, input) => ok(mis(dir, args, { input }));
  const plan = (goal) => JSON.stringify({ goal, tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }, { id: 'T2', title: 'u', acceptance: ['b'] }] });
  m(['loop', 'start', 'x']); m(['start', '--input', 'x', '--unattended']);
  m(['plan', 'set', '-'], plan('g')); m(['mode', 'set', 'standard', '--reason', 'r']); m(['review', 'add', 'plan-critic', '-'], CRITIC);
  m(['task', 'T1', 'start']); // records the plan approval itself (G10)
  assert.equal(m(['plan', 'set', '-'], plan('g, amended')).state, 'AWAITING_APPROVAL');
  for (const [name, env] of homes()) {
    const p = stop(dir, {}, env);
    assert.equal(p?.decision, undefined, `${name}: waits for the user`);
    assert.match(p.systemMessage, /waiting for plan approval and mis approve plan refuses \(plan-critic review for the current plan is missing/, name);
  }
  m(['review', 'add', 'plan-critic', '-'], CRITIC);
  assert.match(stop(dir).reason, /LOOP 1\/20[\s\S]*is waiting for plan approval and its gates pass\. Show the user the plan, then run mis approve plan, which the user confirms in the guard's dialog\./);
  assert.match(stop(dir, {}, bothOff()).reason, /LOOP 2\/20[\s\S]*The guard and questions are off, so show the user the plan, then run mis approve plan with no question/);
});

// G27: no limit blocks a run any more, so the loop goes on past a retry or a runtime limit; a BLOCKED run (mis block, or a limit block
// left from before) pauses for the user in every guard state, with no runtime-limit lift.
test('the loop goes on past a retry limit and a runtime limit; mis block and a limit block left from before pause for the user, in every guard state', () => {
  const states = homes();
  const run = (kind) => {
    const dir = makeRepo({ '.make-it-ship.json': { ...CFG, limits: { maxAttemptsPerTask: 1 } } });
    const m = (args, input) => ok(mis(dir, args, { input }));
    m(['loop', 'start', 'x']);
    const { runId } = m(['start', '--input', 'x']);
    if (kind === 'block') m(['block', 'needs', 'credentials']);
    else {
      m(['plan', 'set', '-'], JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }));
      m(['mode', 'set', 'quick', '--reason', 'r']); m(['task', 'T1', 'start']);
      const f = join(stateRoot(dir), 'runs', runId, 'state.json');
      const edit = (patch) => writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), ...patch }));
      if (kind === 'retry') { m(['task', 'T1', 'fail']); m(['task', 'T1', 'retry']); }
      else if (kind === 'runtime') { edit({ deadlineAt: new Date(Date.now() - 1000).toISOString() }); m(['check', 'unit']); }
      else edit({ state: 'BLOCKED', blockedFrom: 'EXECUTING', blockKind: 'limit', blockedTask: null, blockedReason: 'runtime limit exceeded (an old limit)' });
    }
    return dir;
  };
  for (const kind of ['retry', 'runtime']) {
    const dir = run(kind);
    assert.notEqual(ok(mis(dir, ['status', '--json'])).state.state, 'BLOCKED', kind);
    for (const [name, env] of states) {
      const r = stop(dir, {}, env);
      assert.equal(r?.decision, 'block', `${kind}, ${name}: goes on`);
      assert.doesNotMatch(r.reason, /approve continue|BLOCKED/, `${kind}, ${name}`);
    }
  }
  for (const [kind, reason] of [['block', 'needs credentials'], ['limit', 'runtime limit exceeded (an old limit)']]) {
    const dir = run(kind), { runId } = ok(mis(dir, ['status', '--json'])).state;
    for (const [name, env] of states) {
      const p = stop(dir, {}, env);
      assert.equal(p?.decision, undefined, `${kind}, ${name}: waits for the user`);
      assert.equal(p.systemMessage, `Make It Ship loop paused: run ${runId} is BLOCKED (${reason}). The user must resolve it; the loop resumes on the next stop after that.`, `${kind}, ${name}`);
    }
    assert.equal(ok(mis(dir, ['loop', 'status'])).iteration, 0, kind);
  }
});

// G41 (run 20261202-0757-da3c): the loop limits are settings. Before, mis loop start took --max or 20 and every loop paused after 3
// re-entrant stops without progress; now --max, else loop.max, else 20, and loop.stallLimit, else 3, which the loop file keeps.
// A home whose config.json holds these loop settings: mis loop start reads them, the Stop hook reads the loop file.
const loopHome = (loop) => { const h = mkdtempSync(join(tmpdir(), 'mis-home-')); writeFileSync(join(h, 'config.json'), JSON.stringify({ loop })); return { MIS_STATE_HOME: h }; };

test('G41: mis loop start takes --max when given, else the loop.max setting (LOOP 1/30), else 20', () => {
  const env = loopHome({ max: 30 }), dir = makeRepo();
  assert.equal(ok(mis(dir, ['loop', 'start', 'x'], { env })).max, 30);
  assert.match(stop(dir).reason, /LOOP 1\/30/);
  const given = makeRepo();
  assert.equal(ok(mis(given, ['loop', 'start', '--max', '5', 'x'], { env })).max, 5, '--max wins over loop.max');
  assert.match(stop(given).reason, /LOOP 1\/5/);
  assert.equal(mis(makeRepo(), ['loop', 'start', '--max', '0', 'x'], { env }).code, 1, 'an invalid --max is still refused');
});

test('G41: with loop.stallLimit 5 the loop pauses after 5 re-entrant stops without progress, not 3', () => {
  const dir = makeRepo();
  ok(mis(dir, ['loop', 'start', 'x'], { env: loopHome({ stallLimit: 5 }) }));
  ok(mis(dir, ['start', '--input', 'x']));
  assert.equal(stop(dir).decision, 'block', 'first stop of the turn');
  for (let i = 1; i <= 4; i++) assert.equal(stop(dir, { stop_hook_active: true }).decision, 'block', `re-entrant stop ${i}`);
  const p = stop(dir, { stop_hook_active: true });
  assert.equal(p?.decision, undefined);
  assert.match(p.systemMessage, /no progress after 5 continues/);
});

// critic minor 11 and r2 minor 1: a hand-edited value that is not a positive whole number is ignored where mis loop start reads it
test('G41: a hand-edited loop.max or loop.stallLimit that is not a positive whole number is ignored (20 and 3), as is no setting', () => {
  const dir = makeRepo();
  for (const loop of [{ max: 'x', stallLimit: 0 }, { max: 0, stallLimit: 'x' }, { max: 2.5, stallLimit: -1 }, { max: '30', stallLimit: '5' }, 'x', null, undefined]) {
    const l = ok(mis(dir, ['loop', 'start', 'x'], { env: loopHome(loop) }));
    assert.deepEqual([l.max, l.stallLimit], [20, 3], JSON.stringify(loop));
    ok(mis(dir, ['loop', 'cancel']));
  }
  const bad = makeRepo();
  ok(mis(bad, ['loop', 'start', 'x'], { env: loopHome({ max: 'x', stallLimit: 0 }) }));
  assert.match(stop(bad).reason, /LOOP 1\/20/);
  for (let i = 1; i <= 2; i++) assert.equal(stop(bad, { stop_hook_active: true }).decision, 'block', `re-entrant stop ${i}`);
  assert.match(stop(bad, { stop_hook_active: true }).systemMessage, /no progress after 3 continues/);
});

// G41 (run 20261202-0757-da3c): loopDecision reads the stall limit from the loop file. One written before G41 has none and keeps 3, and
// so does one that is not a positive whole number (critic minor 11: used as it is, 0 paused at every stop and "x" never paused).
test('G41: loopDecision pauses after the loop file\'s stallLimit; without one, or with one that is not a positive whole number, after 3', () => {
  // the number of re-entrant stops without progress before the loop pauses, applying each decision as the Stop hook does
  const pausesAfter = (extra) => {
    let l = { active: true, task: 'x', iteration: 0, max: 20, ...extra };
    for (let n = 0; n < 10; n++) {
      const d = loopDecision(l, null, null, n > 0);
      if (!d.iterate) { assert.match(d.message, new RegExp(`no progress after ${n} continues`)); return n; }
      l = { ...l, ...d.save, iteration: d.iterate };
    }
    return 'never';
  };
  assert.equal(pausesAfter({}), 3, 'a loop file from before G41');
  assert.equal(pausesAfter({ stallLimit: 5 }), 5);
  assert.equal(pausesAfter({ stallLimit: 1 }), 1);
  for (const stallLimit of [0, -1, 2.5, 'x', '5', null, true]) assert.equal(pausesAfter({ stallLimit }), 3, JSON.stringify(stallLimit));
});
