import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeRepo, write, mis, MIS } from '../helpers.mjs';
import { stateRoot } from '../../scripts/lib/state.mjs';

const CFG = { version: 1, checks: {
  unit: { argv: ['node', '-e', 'process.exit(require("fs").existsSync("broken.txt") ? 1 : 0)'] },
  slow: { argv: ['node', '-e', 'setTimeout(()=>{}, 60000)'], timeoutSec: 120 },
} };
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };

test('resume after a session is killed mid-check: stale lock reclaimed, changes and stale evidence listed', async () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG, 'src.txt': 'v1\n' });
  const { runId } = ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }, { id: 'T2', title: 'u', acceptance: ['b'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(mis(dir, ['task', 'T1', 'start']));
  ok(mis(dir, ['check', 'unit']));

  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [MIS, 'check', 'slow'], { cwd: dir, env, stdio: 'ignore' });
  const marker = join(stateRoot(dir), 'runs', runId, 'running', `${child.pid}.json`);
  // wait for the marker or the child's exit, not a fixed time: under heavy load (load avg ~270) 5 s was not enough
  while (!existsSync(marker) && child.exitCode === null) await sleep(50);
  assert.ok(existsSync(marker), 'running check leaves a marker');
  child.kill('SIGKILL');
  await new Promise((r) => child.on('exit', r));

  write(dir, { 'src.txt': 'v2\n', 'added.txt': 'new' });
  const r = ok(mis(dir, ['resume']));
  assert.equal(r.runId, runId);
  assert.equal(r.state, 'EXECUTING');
  assert.deepEqual(r.interruptedChecks.map((c) => c.check), ['slow'], 'killed check reported');
  assert.ok(!existsSync(marker), 'marker cleaned up');
  assert.deepEqual(r.changedSinceLastEvent.map((c) => c.path).sort(), ['added.txt', 'src.txt']);
  assert.deepEqual(r.staleEvidence.map((e) => e.id), ['E1']);
  assert.deepEqual(r.inProgressTasks, ['T1']);
  assert.ok(r.next.length > 0);
  assert.equal(ok(mis(dir, ['task', 'T1', 'done'])).status, 'DONE', 'usable again');
});

test('resume by run id switches the current run; unknown id fails', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  const a = ok(mis(dir, ['start', '--input', 'first']));
  ok(mis(dir, ['cancel']));
  ok(mis(dir, ['start', '--input', 'second']));
  assert.notEqual(mis(dir, ['resume', 'nope']).code, 0);
  const r = ok(mis(dir, ['resume', a.runId]));
  assert.equal(r.runId, a.runId);
  assert.equal(r.state, 'CANCELLED');
  const cur = readFileSync(join(stateRoot(dir), 'current'), 'utf8').trim();
  assert.equal(cur, a.runId);
});

// RELIABILITY-002 review (2026-11-10): an empty or half-written marker (or a stray file) in running/ made mis resume throw.
test('resume survives a damaged running marker and a stray file: a dead pid is reported as an interrupted check', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  const { runId } = ok(mis(dir, ['start', '--input', 'x']));
  const running = join(stateRoot(dir), 'runs', runId, 'running');
  write(dir, { [join(running, '999999.json').slice(dir.length + 1)]: '', [join(running, '.DS_Store').slice(dir.length + 1)]: '' });
  const r = ok(mis(dir, ['resume']));
  assert.equal(r.interruptedChecks.length, 1);
  assert.ok(!existsSync(join(running, '999999.json')), 'damaged marker of a dead pid removed');
});

// G10: an unattended run awaiting approval resumes with the task start that records the approval, never mis approve plan.
test('resume of an unattended run awaiting approval names mis task <id> start for the first TODO task whose dependsOn are done; an attended run still names mis approve plan', () => {
  const plan = { goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'], dependsOn: ['T2'] }, { id: 'T2', title: 'u', acceptance: ['b'] }] };
  const resumed = (...flags) => {
    const dir = makeRepo({ '.make-it-ship.json': CFG });
    ok(mis(dir, ['start', '--input', 'x', ...flags]));
    ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify(plan) }));
    ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
    return ok(mis(dir, ['resume']));
  };
  const u = resumed('--unattended');
  assert.equal(u.state, 'AWAITING_APPROVAL');
  assert.ok(u.next.some((n) => /^unattended: mis task T2 start records the plan approval once the gates pass/.test(n)), u.next.join('\n'));
  assert.ok(!u.next.some((n) => /approve plan/.test(n)), u.next.join('\n'));
  const a = resumed();
  assert.ok(a.next.includes('plan approval: mis approve plan'), a.next.join('\n'));
});

// G15: the limit suffix follows the guard like the block reason does (commands.mjs deadlineBlock): with it off a runtime limit is
// lifted with mis approve continue and no guard question; a retry limit stays the user's, and with the guard on both are as before.
test('resume of a limit block: with the guard off a runtime limit says mis approve continue runs with no guard question; a retry limit, and the guard on, keep "user can lift"', () => {
  const blockedLine = (kind, off) => {
    const opts = off ? { env: { MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) } } : {}; // an empty home: the guard is off
    const dir = makeRepo({ '.make-it-ship.json': { ...CFG, limits: { maxAttemptsPerTask: 1 } } });
    const { runId } = ok(mis(dir, ['start', '--input', 'x']));
    ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
    ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
    ok(mis(dir, ['task', 'T1', 'start']));
    if (kind === 'retry') {
      ok(mis(dir, ['task', 'T1', 'fail']));
      ok(mis(dir, ['task', 'T1', 'retry'], opts));
    } else {
      const f = join(stateRoot(dir), 'runs', runId, 'state.json');
      writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), deadlineAt: new Date(Date.now() - 1000).toISOString() }));
      ok(mis(dir, ['check', 'unit'], opts));
    }
    const r = ok(mis(dir, ['resume'], opts));
    assert.equal(r.state, 'BLOCKED', kind);
    return r.next.find((n) => n.startsWith('blocked: '));
  };
  const off = blockedLine('runtime', true);
  assert.ok(off.endsWith(' (the guard is off: lift it with mis approve continue, which runs with no guard question)'), off);
  assert.ok(!off.includes('user can lift'), off);
  for (const [kind, guardOff] of [['runtime', false], ['retry', true], ['retry', false]]) {
    const line = blockedLine(kind, guardOff);
    assert.ok(line.endsWith(' (user can lift with mis approve continue)'), `${kind} limit, guard ${guardOff ? 'off' : 'on'}: ${line}`);
  }
});
