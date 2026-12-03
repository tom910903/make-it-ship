import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, write, mis, passingReview, git } from '../helpers.mjs';
import { loadRuns, retroMetrics, gitMetrics } from '../../scripts/lib/retro.mjs';
import { stateRoot } from '../../scripts/lib/state.mjs';

const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', 'process.exit(require("fs").existsSync("bad") ? 1 : 0)'] } } };
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const RC = 'REPRODUCTION: x\nHYPOTHESIS: y\nEVIDENCE: z\n';

test('retro aggregates runs from events: verdicts, fail→pass cycles, retries, blocks, reviews', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  // run 1: fail → rootcause → retry → pass → verified report
  ok(mis(dir, ['start', '--input', 'one']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g1', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(mis(dir, ['task', 'T1', 'start']));
  write(dir, { bad: '1' });
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['task', 'T1', 'fail']));
  ok(mis(dir, ['note', 'rootcause', 'T1', '-'], { input: RC }));
  ok(mis(dir, ['task', 'T1', 'retry']));
  rmSync(join(dir, 'bad'));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: 'BLOCKING: 1\nMAJOR: 2\n' }));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  ok(mis(dir, ['report']));
  // run 2: blocked
  ok(mis(dir, ['start', '--input', 'two']));
  ok(mis(dir, ['block', 'needs', 'a', 'device']));

  const r = ok(mis(dir, ['retro']));
  assert.equal(r.metrics.runs, 2);
  assert.deepEqual(r.metrics.finalVerdicts, { VERIFIED: 1, none: 1 });
  assert.deepEqual(r.metrics.finalStates, { REPORTED: 1, BLOCKED: 1 });
  assert.equal(r.metrics.checks.total, 2);
  assert.equal(r.metrics.checks.failed, 1);
  assert.equal(r.metrics.checks.failToPass, 1);
  assert.equal(r.metrics.retries, 1);
  assert.equal(r.metrics.rootCauses, 1);
  assert.deepEqual(r.metrics.blockedReasons, ['needs a device']);
  assert.deepEqual(r.metrics.reviewBlocking, { quality: 1 });
  const md = readFileSync(join(dir, r.path), 'utf8');
  assert.match(md, /# Make It Ship 회고/);
  assert.match(md, /\| 실행 수 \| 2 \|/);
  assert.match(md, /## 잘한 점/);
});

// G27 (run 20261120-1436-15e6): a task at its retry limit stays FAILED and records a limit event, again on every refused retry,
// instead of blocking the run; retro counts each such task once per run and task, and lists it by run and task
test('retro counts the tasks that hit the retry limit once per run and task, shows the count and lists them; blockedReasons is unchanged', () => {
  const dir = makeRepo({ '.make-it-ship.json': { ...CFG, limits: { maxAttemptsPerTask: 1 } } });
  const { runId } = ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(mis(dir, ['task', 'T1', 'start']));
  ok(mis(dir, ['task', 'T1', 'fail']));
  for (let i = 0; i < 2; i++) assert.match(ok(mis(dir, ['task', 'T1', 'retry'])).next, /hit the retry limit/);
  assert.equal(loadRuns(stateRoot(dir))[0].events.filter((e) => e.type === 'limit' && e.task === 'T1').length, 2, 'two limit events for T1');
  const r = ok(mis(dir, ['retro']));
  assert.deepEqual(r.metrics.retryLimitHits, [{ run: runId, task: 'T1' }]);
  assert.deepEqual(r.metrics.blockedReasons, []);
  const md = readFileSync(join(dir, r.path), 'utf8');
  assert.match(md, /^\| 재시도 상한에 닿은 작업 \| 1 \|$/m);
  assert.match(md, new RegExp(`^- 재시도 상한에 닿은 작업 1개: ${runId} T1 — `, 'm'));
  const run = (runId, ...tasks) => ({ state: { runId, state: 'EXECUTING', startedAt: '2026-11-20T00:00:00Z' }, events: tasks.map((task) => ({ type: 'limit', task })) });
  assert.deepEqual(retroMetrics([run('r1', 'T1', 'T2', 'T1'), run('r2', 'T1')]).retryLimitHits, [{ run: 'r1', task: 'T1' }, { run: 'r1', task: 'T2' }, { run: 'r2', task: 'T1' }], 'one per run and task');
});

test('retro works with no runs', () => {
  const r = ok(mis(makeRepo(), ['retro']));
  assert.equal(r.metrics.runs, 0);
});

test('retro median uses the mean of the two middle runs for an even count', async () => {
  const { retroMetrics } = await import('../../scripts/lib/retro.mjs');
  const run = (min) => ({ state: { state: 'REPORTED', startedAt: '2026-10-19T00:00:00Z' }, events: [{ type: 'start', at: '2026-10-19T00:00:00Z' }, { type: 'report', at: new Date(Date.parse('2026-10-19T00:00:00Z') + min * 60000).toISOString(), verdict: 'VERIFIED' }] });
  assert.equal(retroMetrics([run(2), run(10)]).medianMinutes, 6);
  assert.equal(retroMetrics([run(2), run(10), run(4)]).medianMinutes, 4);
});

// G36 (run 20261203-2004-2df0): gitMetrics keys authors (by email) and files in tables without a prototype. Before, the commits of the
// authors constructor and __proto__ went to Object and Object.prototype, which then had commits, added, deleted and files of their own,
// and neither author was listed; the root file constructor counted "function Object() { [native code] }1" changes and __proto__ none.
// Now each counts like nosuch.
test('G36: retro --git counts the authors constructor and __proto__ and the root files constructor and __proto__ like nosuch, and adds nothing to Object.prototype', () => {
  const dir = makeRepo();
  for (const name of ['nosuch', 'constructor', '__proto__']) {
    write(dir, { [name]: 'x\n' });
    git(dir, 'add', '--', name);
    git(dir, 'commit', '-qm', name, `--author=${name} <${name}>`);
  }
  const own = () => [Object.prototype, Object].map((o) => Object.getOwnPropertyNames(o));
  const before = own(), g = gitMetrics(dir), after = own();
  // before the fix the counts landed on Object.prototype and Object: take them off again so the assert and the tests after it run clean
  [Object.prototype, Object].forEach((o, i) => { for (const k of after[i]) if (!before[i].includes(k)) delete o[k]; });
  assert.deepEqual([g.commits, g.authors.map((a) => `${a.name} ${a.commits} ${a.added} ${a.deleted} ${a.files}`).sort(), g.hotspots.map((h) => `${h.file} ${h.changes}`).sort(), after],
    [4, ['Test 1 1 0 1', '__proto__ 1 1 0 1', 'constructor 1 1 0 1', 'nosuch 1 1 0 1'], ['README.md 1', '__proto__ 1', 'constructor 1', 'nosuch 1'], before]);
});
