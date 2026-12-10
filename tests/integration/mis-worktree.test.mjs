import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, write, mis, git, GUARD, passingReview } from '../helpers.mjs';

const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };

function setup(tasks) {
  const dir = makeRepo({ '.make-it-ship.json': CFG, 'shared.txt': 'base\n' });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'demo']));
  return dir;
}
function work(wt, task, files) {
  ok(mis(wt, ['task', task, 'start']));
  write(wt, files);
  git(wt, 'add', '-A');
  git(wt, 'commit', '-qm', `${task} work`);
  ok(mis(wt, ['task', task, 'done']));
}

test('parallel: independent tasks in isolated worktrees, merged back', () => {
  const dir = setup([
    { id: 'T1', title: 'a', acceptance: ['a'], files: ['a.txt'] },
    { id: 'T2', title: 'b', acceptance: ['b'], files: ['b.txt'] },
  ]);
  assert.deepEqual(ok(mis(dir, ['parallel', 'plan'])).waves, [['T1', 'T2']]);
  const w1 = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  const w2 = ok(mis(dir, ['worktree', 'add', 'T2'])).path;
  assert.ok(existsSync(w1) && existsSync(w2));
  assert.equal(git(dir, 'status', '--porcelain'), '', 'worktrees are not part of the main tree');
  work(w1, 'T1', { 'a.txt': 'A\n' });
  work(w2, 'T2', { 'b.txt': 'B\n' });
  assert.equal(ok(mis(dir, ['worktree', 'merge', 'T1'])).merged, true);
  assert.equal(ok(mis(dir, ['worktree', 'merge', 'T2'])).merged, true);
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'A\n');
  assert.equal(readFileSync(join(dir, 'b.txt'), 'utf8'), 'B\n');
  assert.ok(!existsSync(w1), 'worktree removed after merge');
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
// mis worktree add|merge run with no prompt, so gitOut and gitTry (with the git they start) pass -c core.fsmonitor= (the empty value)
test('worktree add and merge run no core.fsmonitor hook from .git/config (a plain git status does)', () => {
  const dir = setup([{ id: 'T1', title: 'a', acceptance: ['a'], files: ['a.txt'] }]);
  let ran = fsmonitorHook(dir);
  const w1 = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  assert.equal(existsSync(ran), false, 'worktree add ran the hook');
  git(dir, 'config', '--unset', 'core.fsmonitor'); // the test's own git commits run it
  work(w1, 'T1', { 'a.txt': 'A\n' });
  ran = fsmonitorHook(dir);
  assert.equal(ok(mis(dir, ['worktree', 'merge', 'T1'])).merged, true);
  assert.equal(existsSync(ran), false, 'worktree merge ran the hook');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'A\n');
});

test('conflict: overlapping edits are detected, the merge is aborted, the run stays PARTIAL', () => {
  const dir = setup([
    { id: 'T1', title: 'a', acceptance: ['a'], files: ['shared.txt'] },
    { id: 'T2', title: 'b', acceptance: ['b'], files: ['b.txt'] },
  ]);
  const w1 = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  const w2 = ok(mis(dir, ['worktree', 'add', 'T2'])).path;
  work(w1, 'T1', { 'shared.txt': 'from T1\n' });
  work(w2, 'T2', { 'b.txt': 'B\n', 'shared.txt': 'from T2 (outside its ownership)\n' });
  assert.equal(ok(mis(dir, ['worktree', 'merge', 'T1'])).merged, true);
  const r = ok(mis(dir, ['worktree', 'merge', 'T2']));
  assert.equal(r.merged, false);
  assert.deepEqual(r.conflicts, ['shared.txt']);
  assert.equal(git(dir, 'status', '--porcelain'), '', 'main tree left clean (merge aborted)');
  assert.equal(readFileSync(join(dir, 'shared.txt'), 'utf8'), 'from T1\n');
  assert.ok(existsSync(w2), 'conflicting worktree kept for resolution');
  ok(mis(dir, ['check', 'unit']));
  write(dir, { '../rev.md': passingReview(dir) });
  ok(mis(dir, ['review', 'add', 'quality', '../rev.md']));
  const v = ok(mis(dir, ['verdict']));
  assert.equal(v.verdict, 'PARTIAL');
  assert.ok(v.reasons.some((x) => /T2.*not merged/.test(x)), v.reasons.join());
});

test('guard in a task worktree: edits outside the task\'s files ask', () => {
  const dir = setup([{ id: 'T1', title: 'a', acceptance: ['a'], files: ['a.txt'] }, { id: 'T2', title: 'b', acceptance: ['b'], files: ['b.txt'] }]);
  const w1 = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  const g = (p) => {
    const r = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: join(w1, p) }, cwd: w1 }), encoding: 'utf8' });
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'allow';
  };
  assert.equal(g('a.txt'), 'allow');
  assert.equal(g('b.txt'), 'ask', 'owned by T2');
});

// G30: nosuch is a task in the same plan with the same status and files, and no worktree
const NAMED = ['nosuch', 'toString', 'constructor'].map((id) => ({ id, title: id, acceptance: ['a'], files: ['a.txt'] }));

// G30 (run 20261127-1221-9b6d): mis worktree looks a task's worktree up by own key. Before, add toString or constructor failed with
// "task toString already has a worktree: undefined"; now each gets its worktree, like add nosuch. (mis plan set refuses __proto__.)
test('G30: worktree add toString and constructor create a worktree, like add of a task without one', () => {
  const dir = setup(NAMED), unknown = mis(dir, ['worktree', 'add', 'nosuch']);
  assert.ok(existsSync(ok(unknown).path));
  for (const name of ['toString', 'constructor']) {
    const r = mis(dir, ['worktree', 'add', name]);
    assert.deepEqual([r.code, r.out.replaceAll(name, 'nosuch'), r.err.replaceAll(name, 'nosuch')], [unknown.code, unknown.out, unknown.err], name);
    assert.ok(existsSync(r.json.path), name);
  }
});

// G30 (run 20261127-1221-9b6d): Before, merge of a DONE toString or constructor that never had a worktree ran git with an undefined path
// and branch and exited 0 with "resolve in undefined"; now it fails with "has no worktree", like merge nosuch.
test('G30: worktree merge of a DONE toString or constructor without a worktree fails with "has no worktree", like any such task', () => {
  const dir = setup(NAMED);
  for (const { id } of NAMED) { ok(mis(dir, ['task', id, 'start'])); ok(mis(dir, ['task', id, 'done'])); }
  const unknown = mis(dir, ['worktree', 'merge', 'nosuch']);
  assert.deepEqual([unknown.code, unknown.out, unknown.err], [1, '', 'mis worktree: task nosuch has no worktree\n']);
  for (const name of ['toString', 'constructor']) {
    const r = mis(dir, ['worktree', 'merge', name]);
    assert.deepEqual([r.code, r.out.replaceAll(name, 'nosuch'), r.err.replaceAll(name, 'nosuch')], [unknown.code, unknown.out, unknown.err], name);
  }
});

test('worktree add requires a clean main tree and a startable task', () => {
  const dir = setup([{ id: 'T1', title: 'a', acceptance: ['a'], files: ['a.txt'] }]);
  write(dir, { 'dirty.txt': 'x' });
  assert.notEqual(mis(dir, ['worktree', 'add', 'T1']).code, 0);
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'c');
  assert.notEqual(mis(dir, ['worktree', 'add', 'T9']).code, 0);
  ok(mis(dir, ['worktree', 'add', 'T1']));
  assert.notEqual(mis(dir, ['worktree', 'add', 'T1']).code, 0, 'only once');
});
