import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeRepo, write, mis } from '../helpers.mjs';
import { commands, recordDelegation, withRunLock } from '../../scripts/lib/commands.mjs';
import { loadRun } from '../../scripts/lib/state.mjs';
import { cloneFixture } from './delegate-fixture.mjs';

// G49 (run 20261216-1039-cadc, T9): the delegation note, the task key, mis task release, check's configRoot, withRunLock, gitTry's buffer
const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const tasks = [{ id: 'T1', title: 'a', acceptance: ['a'], files: ['a.txt'] }, { id: 'T2', title: 'b', acceptance: ['b'], files: ['b.txt'] }];
const templates = new Map();
// a repo with a run and a plan, built once per plan and copied (the three mis calls cost more than the tests' own work)
function setup(ts = tasks, fast = false) {
  const key = JSON.stringify([ts, fast]);
  if (!templates.has(key)) {
    const dir = makeRepo({ '.make-it-ship.json': CFG });
    ok(mis(dir, ['start', '--input', 'x', ...(fast ? ['--fast'] : [])]));
    ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: ts }) }));
    ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'demo']));
    templates.set(key, { dir });
  }
  return cloneFixture(templates.get(key)).dir;
}
const note = (dir, task, rec) => mis(dir, ['note', 'delegation', task, '-'], { input: JSON.stringify(rec) });
// what mis status --json prints, read in process
const state = (dir) => loadRun(dir).state;
const notes = (dir) => state(dir).notes.filter((n) => n.kind === 'delegation');

test('note delegation: records every optional field; unknown keys, bad values, ready and exhausted are refused', () => {
  const dir = setup();
  const full = { provider: 'codex', result: 'pass', attempt: 2, role: 'fixer', reason: 'Claude limit', checks: ['E1'], ms: 5, tokens: { input: 1, output: 2 },
    commit: 'abc', hashes: { 'a.test.js': 'f00' }, tail: 'x'.repeat(2000), findings: 1, exit: 0, paths: ['a.txt'], ignored: ['!! node_modules/'] };
  ok(note(dir, 'T1', full));
  const n = notes(dir)[0];
  assert.equal(n.task, 'T1');
  assert.deepEqual({ ...n, task: undefined, kind: undefined, at: undefined, seq: undefined }, { ...full, task: undefined, kind: undefined, at: undefined, seq: undefined });
  for (const [rec, re] of [[{ provider: 'codex', result: 'pass', bogus: 1 }, /bogus/], [{ provider: 'x', result: 'pass' }, /provider/], [{ provider: 'codex', result: 'nope' }, /result/],
    [{ provider: 'codex', result: 'ready' }, /ready/], [{ provider: 'codex', result: 'exhausted' }, /exhausted/], [{ provider: 'codex', result: 'pass', tail: 'x'.repeat(2001) }, /tail/],
    [{ provider: 'runner', result: 'error' }, /runner/], [{ provider: 'codex', result: 'pass', attempt: 3 }, /attempt/], [{ provider: 'codex', result: 'pass', checks: 'E1' }, /checks/]]) {
    const r = note(dir, 'T1', rec);
    assert.notEqual(r.code, 0);
    assert.match(r.err, re);
  }
  assert.notEqual(note(dir, 'T9', { provider: 'codex', result: 'pass' }).code, 0, 'unknown task');
  assert.equal(notes(dir).length, 1);
});

test('recordDelegation records ready and exhausted; the CLI form refuses them', () => {
  const dir = setup();
  recordDelegation(dir, { task: 'T1', provider: 'claude', result: 'ready', commit: 'abc', ignored: ['!! x/'] });
  recordDelegation(dir, { task: 'T1', provider: 'local', result: 'exhausted' });
  assert.deepEqual(notes(dir).map((n) => n.result), ['ready', 'exhausted']);
  assert.throws(() => recordDelegation(dir, { task: 'T1', provider: 'local', result: 'pass', bogus: 1 }), /bogus/);
});

test('a changed design, tests or testCommand restarts the task; an unchanged plan keeps it', () => {
  const dir = setup();
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  const set = (extra) => ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ ...tasks[0], files: ['a.txt', 'a.test.js'], ...extra }, tasks[1]] }) }));
  const status = () => state(dir).plan.tasks[0].status;
  set({ design: 'd1' }); assert.equal(status(), 'TODO');
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  set({ design: 'd1', tests: ['a.test.js'] }); assert.equal(status(), 'TODO');
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  set({ design: 'd1', tests: ['a.test.js'], testCommand: ['node', '--test', 'a.test.js'] }); assert.equal(status(), 'TODO');
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  set({ design: 'd1', tests: ['a.test.js'], testCommand: ['node', '--test', 'a.test.js'] }); assert.equal(status(), 'DONE');
});

test('task release: refused for a session-started task, allowed after only exhausted notes (attempt given back), not twice', () => {
  const dir = setup();
  const t = () => state(dir).plan.tasks[0];
  ok(mis(dir, ['task', 'T1', 'start']));
  assert.match(mis(dir, ['task', 'T1', 'release']).err, /exhausted/, 'no delegation note');
  recordDelegation(dir, { task: 'T1', provider: 'codex', result: 'exhausted' });
  recordDelegation(dir, { task: 'T1', provider: 'gemini', result: 'fail' });
  assert.notEqual(mis(dir, ['task', 'T1', 'release']).code, 0, 'a fail note among them');
  recordDelegation(dir, { task: 'T2', provider: 'codex', result: 'exhausted' });
  ok(mis(dir, ['task', 'T2', 'start']));
  ok(mis(dir, ['task', 'T2', 'done']));
  assert.notEqual(mis(dir, ['task', 'T2', 'release']).code, 0, 'not IN_PROGRESS');
  // T1 with a fail note since its start stays refused; a second task: all exhausted
  const dir2 = setup();
  ok(mis(dir2, ['task', 'T1', 'start']));
  recordDelegation(dir2, { task: 'T1', provider: 'codex', result: 'exhausted' });
  recordDelegation(dir2, { task: 'T1', provider: 'local', result: 'exhausted' });
  const r = ok(mis(dir2, ['task', 'T1', 'release']));
  assert.equal(r.status, 'TODO');
  assert.equal(r.attempts, 0);
  const t2 = state(dir2).plan.tasks[0];
  assert.equal(t2.status, 'TODO');
  ok(mis(dir2, ['task', 'T1', 'start']));
  assert.notEqual(mis(dir2, ['task', 'T1', 'release']).code, 0, 'old notes do not count after a new start');
  recordDelegation(dir2, { task: 'T1', provider: 'codex', result: 'exhausted' });
  assert.equal(ok(mis(dir2, ['task', 'T1', 'release'])).attempts, 0);
  assert.equal(t().status, 'IN_PROGRESS');
});

test('check reads the config from configRoot, not from the worktree; the CLI has no such option', async () => {
  const dir = setup();
  const w = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  write(w, { '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['node', '-e', 'process.exit(3)'] } } } });
  assert.equal(ok(mis(w, ['check', 'unit'])).status, 'FAIL', 'the CLI reads the worktree config');
  assert.equal((await commands.check(['unit'], w, { configRoot: dir })).status, 'PASS');
  assert.equal((await commands.check(['unit'], w, {})).status, 'FAIL');
});

test('withRunLock runs fn under the run lock and releases it', () => {
  const dir = setup();
  const lock = join(loadRun(dir).dir, 'lock');
  assert.equal(withRunLock(dir, () => existsSync(lock) ? 'held' : 'free'), 'held');
  assert.equal(existsSync(lock), false);
});

test('a fast worktree add succeeds when git status -uall prints more than 1 MiB', () => {
  const dir = setup(tasks, true);
  const files = {};
  for (let i = 0; i < 4000; i++) files[`${'d'.repeat(200)}${i}/${'f'.repeat(100)}`] = 'x';
  write(dir, files);
  assert.ok(spawnSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout.length > 1024 * 1024);
  const r = mis(dir, ['worktree', 'add', 'T1']);
  assert.equal(r.code, 0, r.err + r.out);
});

test('note delegation accepts a review findings note on the implementing provider', () => {
  const dir = setup();
  ok(note(dir, 'T1', { provider: 'codex', result: 'review', findings: 2 }));
  assert.deepEqual(notes(dir).map((n) => [n.provider, n.result, n.findings]), [['codex', 'review', 2]]);
});
