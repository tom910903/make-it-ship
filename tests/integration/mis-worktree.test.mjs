import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, write, mis, git, GUARD, passingReview } from '../helpers.mjs';

const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };

function setup(tasks, fast = false) {
  const dir = makeRepo({ '.make-it-ship.json': CFG, 'shared.txt': 'base\n' });
  ok(mis(dir, ['start', '--input', 'x', ...(fast ? ['--fast'] : [])]));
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

// G45 (run 20261215-1322-e1d4): mis start --fast, parallel.max, and the gates a fast run keeps
test('start --fast records fast: true (input and plan forms), a run without it has no fast key; fast changes no gate', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  const out = ok(mis(dir, ['start', '--input', 'x', '--fast']));
  assert.equal(out.fast, true);
  assert.equal(ok(mis(dir, ['status', '--json'])).state.fast, true);
  assert.match(mis(dir, ['status']).out, /^Fast: on, at most 3 implementers at once/m);
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 'a', acceptance: ['a'], files: ['a.txt'] }] }) }));
  for (const args of [['task', 'T1', 'start'], ['worktree', 'add', 'T1']]) {
    const r = mis(dir, args);
    assert.notEqual(r.code, 0, args.join(' '));
    assert.match(r.err + r.out, /plan approval required/);
  }
  const plain = makeRepo({ '.make-it-ship.json': CFG });
  assert.ok(!('fast' in ok(mis(plain, ['start', '--input', 'x']))));
  assert.ok(!('fast' in ok(mis(plain, ['status', '--json'])).state));
  assert.doesNotMatch(mis(plain, ['status']).out, /^Fast:/m);
});

test('start --plan <doc> --fast records fast: true', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  const DOC = '# Plan: g\n\n## Goal\nAdd g().\n\n## UI\n- none\n\n## Tasks\n### T1: g\n- g() returns 1\n\n## Acceptance criteria\n- covered by tests\n\n## Verification\n- `npm test`\n';
  write(dir, { 'docs/make-it-ship/plans/p.md': DOC });
  assert.equal(ok(mis(dir, ['start', '--plan', 'docs/make-it-ship/plans/p.md', '--fast'])).fast, true);
  assert.equal(ok(mis(dir, ['status', '--json'])).state.fast, true);
});

test('mis config set parallel.max takes a positive whole number; mis parallel plan caps its waves at it (3 otherwise) and names it', () => {
  const dir = setup([1, 2, 3, 4, 5].map((n) => ({ id: `T${n}`, title: 't', acceptance: ['a'], files: [`f${n}.txt`] })));
  const home = mkdtempSync(join(tmpdir(), 'mis-cap-'));
  const env = { MIS_STATE_HOME: home };
  assert.deepEqual(ok(mis(dir, ['parallel', 'plan'], { env })).waves, [['T1', 'T2', 'T3'], ['T4', 'T5']]);
  assert.equal(ok(mis(dir, ['parallel', 'plan'], { env })).max, 3);
  for (const bad of ['0', '-1', '1.5', 'x']) assert.notEqual(mis(dir, ['config', 'set', 'parallel.max', bad], { env }).code, 0, bad);
  ok(mis(dir, ['config', 'set', 'parallel.max', '4'], { env }));
  assert.equal(ok(mis(dir, ['config', 'get', 'parallel.max'], { env })).value, 4);
  const r = ok(mis(dir, ['parallel', 'plan'], { env }));
  assert.equal(r.max, 4);
  assert.deepEqual(r.waves, [['T1', 'T2', 'T3', 'T4'], ['T5']]);
  writeFileSync(join(home, 'config.json'), '{ "parallel": { "max": 1.5 } }');
  assert.equal(ok(mis(dir, ['parallel', 'plan'], { env })).max, 3, 'a hand-edited value that is not a whole number is ignored');
  rmSync(home, { recursive: true, force: true });
});

// G45 (run 20261215-1322-e1d4): mis worktree add and merge work from any checkout but a task or team worktree
const TASK1 = [{ id: 'T1', title: 'a', acceptance: ['a'], files: ['a.txt'] }];
const realpath = (p) => spawnSync('realpath', [p], { encoding: 'utf8' }).stdout.trim();
/** add → task start → commit → task done → merge, all from `co`; the merge commit lands on co's branch */
function flowFrom(co, main) {
  const w = ok(mis(co, ['worktree', 'add', 'T1'])).path;
  assert.equal(realpath(w), realpath(join(co, '.worktrees', `${ok(mis(co, ['status', '--json'])).state.runId}-T1`)), 'under the checkout\'s .worktrees');
  assert.equal(git(co, 'status', '--porcelain'), '', 'the task worktree is not part of the checkout');
  work(w, 'T1', { 'a.txt': 'A\n' });
  const r = ok(mis(co, ['worktree', 'merge', 'T1']));
  assert.equal(r.merged, true);
  assert.equal(git(co, 'rev-parse', 'HEAD'), r.commit);
  assert.equal(readFileSync(join(co, 'a.txt'), 'utf8'), 'A\n');
  assert.ok(!existsSync(join(main, 'a.txt')), 'the main tree is untouched');
}
test('G45: worktree add and merge work from a linked worktree made with git worktree add', () => {
  const dir = setup(TASK1), co = join(mkdtempSync(join(tmpdir(), 'mis-linked-')), 'ide');
  git(dir, 'worktree', 'add', '-q', '-b', 'ide-branch', co);
  flowFrom(co, dir);
});
test('G45: worktree add and merge work from a session worktree made by mis session create', () => {
  const dir = setup(TASK1);
  const co = ok(mis(dir, ['session', 'create', 'feature', 'x'])).path;
  assert.match(co, /\.worktrees\/feat-/);
  flowFrom(co, dir);
});
test('G45: worktree add and merge are refused from a task or team worktree (branch or folder), also on a detached HEAD', () => {
  const dir = setup([...TASK1, { id: 'T2', title: 'b', acceptance: ['b'], files: ['b.txt'] }]);
  const runId = ok(mis(dir, ['status', '--json'])).state.runId;
  const refused = (co, why) => { for (const sub of ['add', 'merge']) { const r = mis(co, ['worktree', sub, 'T1']); assert.notEqual(r.code, 0, `${why} ${sub}`); assert.match(r.err, /not from a task or team worktree/, why); } };
  ok(mis(dir, ['worktree', 'add', 'T2'])); // the main tree still works, and excludes .worktrees
  const wt = join(dir, '.worktrees');
  const byBranch = join(mkdtempSync(join(tmpdir(), 'mis-linked-')), 'b');
  git(dir, 'worktree', 'add', '-q', '-b', 'mis/x/y/z', byBranch);
  refused(byBranch, 'branch mis/x/y/z');
  git(dir, 'worktree', 'add', '-q', '--detach', join(wt, `${runId}-T9`));
  refused(join(wt, `${runId}-T9`), 'detached task folder');
  git(dir, 'worktree', 'add', '-q', '--detach', join(wt, `team-${runId.toLowerCase()}-w1`));
  refused(join(wt, `team-${runId.toLowerCase()}-w1`), 'team folder');
});
test('G45: worktree merge is refused, naming both paths, from another checkout than the one whose add made the worktree', () => {
  const dir = setup(TASK1), other = join(mkdtempSync(join(tmpdir(), 'mis-linked-')), 'ide');
  git(dir, 'worktree', 'add', '-q', '-b', 'ide-branch', other);
  const w = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  work(w, 'T1', { 'a.txt': 'A\n' });
  const r = mis(other, ['worktree', 'merge', 'T1']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes(realpath(dir)) && r.err.includes(realpath(other)), r.err);
  assert.equal(ok(mis(dir, ['worktree', 'merge', 'T1'])).merged, true);
});

// G45 (run 20261215-1322-e1d4, T3): the fast run's local WIP commit and fast merges
const WIP_MSG = (id) => `mis: WIP before the worktrees of run ${id}`;
const FT = [{ id: 'T1', title: 'a', acceptance: ['a'], files: ['a.txt', 'src/**'] }, { id: 'T2', title: 'b', acceptance: ['b'], files: ['b.txt'] }];
/** A fast run in a repository whose .make-it-ship.json is untracked (removed from the index, committed). */
function fastSetup(tasks = FT) {
  const dir = setup(tasks, true);
  git(dir, 'rm', '-q', '--cached', '.make-it-ship.json');
  git(dir, 'commit', '-qm', 'untrack config');
  return dir;
}
const runIdOf = (dir) => ok(mis(dir, ['status', '--json'])).state.runId;
const files = (dir, rev = 'HEAD') => git(dir, 'show', '--name-only', '--format=', rev).split('\n').filter(Boolean).sort();
const noWorktree = (dir) => assert.ok(!existsSync(join(dir, '.worktrees')) || !readdirSync(join(dir, '.worktrees')).length, 'no worktree folder');

test('T3: a fast add makes one WIP commit with the tracked change, the named untracked files (also in a new folder) and the config only', () => {
  const dir = fastSetup();
  const before = git(dir, 'rev-parse', 'HEAD'), runId = runIdOf(dir);
  write(dir, { 'shared.txt': 'changed\n', 'a.txt': 'A\n', 'src/deep/x.js': 'x\n', 'other.txt': 'o\n', '.make-it-ship.json': CFG });
  const r = ok(mis(dir, ['worktree', 'add', 'T1']));
  assert.equal(git(dir, 'rev-list', '--count', `${before}..HEAD`), '1');
  assert.equal(git(dir, 'log', '-1', '--format=%s'), WIP_MSG(runId));
  assert.deepEqual(files(dir), ['.make-it-ship.json', 'a.txt', 'shared.txt', 'src/deep/x.js']);
  assert.ok(existsSync(join(r.path, '.make-it-ship.json')), 'the task worktree has the run config');
  assert.equal(git(dir, 'status', '--porcelain', '-uall'), '?? other.txt');
  assert.deepEqual(r.wip.map((w) => [w.commit, w.undo]), [[git(dir, 'rev-parse', 'HEAD'), 'mis worktree unwip']]);
  assert.match(mis(dir, ['status']).out, /^WIP: [0-9a-f]{7} mis: WIP before the worktrees of run .* mis worktree unwip/m);
  const st = ok(mis(dir, ['status', '--json'])).state.wip[0];
  assert.deepEqual(Object.keys(st).sort(), ['at', 'commit', 'index', 'parent', 'root', 'task']);
  assert.equal(st.parent, before);
});

test('T3: a fast add with no tracked change and no named untracked file makes no WIP commit and ignores an unnamed untracked file', () => {
  const dir = setup(FT, true), before = git(dir, 'rev-parse', 'HEAD');
  write(dir, { 'other.txt': 'o\n' });
  const r = ok(mis(dir, ['worktree', 'add', 'T1']));
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before);
  assert.deepEqual(r.wip ?? [], []);
  assert.doesNotMatch(mis(dir, ['status']).out, /^WIP:/m);
});

test('T3: a fast run adds, finishes and merges with an unnamed untracked file present; merge still refuses tracked changes and named untracked files', () => {
  const dir = fastSetup();
  write(dir, { 'other.txt': 'o\n' });
  const w = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  work(w, 'T1', { 'a.txt': 'A\n' });
  write(dir, { 'shared.txt': 'dirty\n' });
  let r = mis(dir, ['worktree', 'merge', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /shared\.txt/);
  git(dir, 'checkout', '--', 'shared.txt');
  write(dir, { 'b.txt': 'named\n' });
  r = mis(dir, ['worktree', 'merge', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /b\.txt/);
  rmSync(join(dir, 'b.txt'));
  assert.equal(ok(mis(dir, ['worktree', 'merge', 'T1'])).merged, true);
  assert.equal(readFileSync(join(dir, 'other.txt'), 'utf8'), 'o\n');
});

test('T3: a merge git refuses with no conflicted path (an untracked file it would overwrite) returns git\'s message', () => {
  const dir = fastSetup();
  const w = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  work(w, 'T1', { 'other.txt': 'from task\n' });
  write(dir, { 'other.txt': 'mine\n' });
  const r = ok(mis(dir, ['worktree', 'merge', 'T1']));
  assert.equal(r.merged, false);
  assert.match(r.message, /other\.txt/);
  assert.ok(!('conflicts' in r));
  assert.match(r.next, /merge .*again|again/);
  assert.equal(readFileSync(join(dir, 'other.txt'), 'utf8'), 'mine\n');
});

test('T3: a refused fast add (no task, not TODO, has a worktree, no approval) makes no commit and leaves the index as it was', () => {
  const dir = fastSetup([{ ...FT[0] }, FT[1]]);
  write(dir, { 'shared.txt': 'changed\n', 'a.txt': 'A\n' });
  const head = git(dir, 'rev-parse', 'HEAD'), tree = git(dir, 'write-tree'), status = git(dir, 'status', '--porcelain', '-uall');
  const same = (why) => { assert.equal(git(dir, 'rev-parse', 'HEAD'), head, why); assert.equal(git(dir, 'write-tree'), tree, why); assert.equal(git(dir, 'status', '--porcelain', '-uall'), status, why); };
  assert.notEqual(mis(dir, ['worktree', 'add', 'T9']).code, 0); same('no such task');
  // not TODO: T2 started and done in place
  ok(mis(dir, ['task', 'T2', 'start'])); ok(mis(dir, ['task', 'T2', 'done']));
  const r = mis(dir, ['worktree', 'add', 'T2']);
  assert.notEqual(r.code, 0); assert.match(r.err, /is DONE/); same('not TODO');
  // a task that already has a worktree: made by a plain add of T1 first (own commit), then a second add
  const fresh = fastSetup([{ id: 'T1', title: 'a', acceptance: ['a'], files: ['a.txt'] }]);
  ok(mis(fresh, ['worktree', 'add', 'T1']));
  write(fresh, { 'a.txt': 'A\n' });
  const h2 = git(fresh, 'rev-parse', 'HEAD'), t2 = git(fresh, 'write-tree');
  assert.match(mis(fresh, ['worktree', 'add', 'T1']).err, /already has a worktree/);
  assert.equal(git(fresh, 'rev-parse', 'HEAD'), h2); assert.equal(git(fresh, 'write-tree'), t2);
  // missing plan approval
  const plain = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(plain, ['start', '--input', 'x', '--fast']));
  ok(mis(plain, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [FT[0]] }) }));
  write(plain, { 'a.txt': 'A\n' });
  const h3 = git(plain, 'rev-parse', 'HEAD'), t3 = git(plain, 'write-tree');
  assert.match(mis(plain, ['worktree', 'add', 'T1']).err, /plan approval required/);
  assert.equal(git(plain, 'rev-parse', 'HEAD'), h3); assert.equal(git(plain, 'write-tree'), t3);
});

test('T3: a path staged and changed again, an intent-to-add path, an unmerged path and a merge in progress refuse the WIP commit, naming them', () => {
  const dir = fastSetup([FT[0]]);
  const head = git(dir, 'rev-parse', 'HEAD');
  const refuse = (re, why) => {
    const tree = git(dir, 'write-tree');
    const r = mis(dir, ['worktree', 'add', 'T1']);
    assert.notEqual(r.code, 0, why); assert.match(r.err, re, why);
    assert.equal(git(dir, 'rev-parse', 'HEAD'), head, why); assert.equal(git(dir, 'write-tree'), tree, why); noWorktree(dir);
  };
  write(dir, { 'shared.txt': 'one\n' }); git(dir, 'add', 'shared.txt'); write(dir, { 'shared.txt': 'two\n' });
  refuse(/shared\.txt/, 'staged and changed again');
  git(dir, 'checkout', '--', 'shared.txt'); git(dir, 'reset', '-q');
  write(dir, { 'ita.txt': 'i\n' }); git(dir, 'add', '-N', 'ita.txt');
  refuse(/ita\.txt/, 'intent-to-add');
  git(dir, 'rm', '-q', '--cached', 'ita.txt'); rmSync(join(dir, 'ita.txt'));
  // a merge in progress: conflict on shared.txt
  git(dir, 'checkout', '-q', '-b', 'side'); write(dir, { 'shared.txt': 'side\n' }); git(dir, 'commit', '-qam', 'side');
  git(dir, 'checkout', '-q', 'main'); write(dir, { 'shared.txt': 'main\n' }); git(dir, 'commit', '-qam', 'main');
  const h = git(dir, 'rev-parse', 'HEAD');
  assert.equal(spawnSync('git', ['merge', 'side'], { cwd: dir }).status, 1);
  const tree = git(dir, 'ls-files', '-s');
  const r = mis(dir, ['worktree', 'add', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /merge is in progress/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), h); assert.equal(git(dir, 'ls-files', '-s'), tree); noWorktree(dir);
  git(dir, 'merge', '--abort');
  // an operation in progress without an unmerged path: a stopped cherry-pick
  write(dir, { 'shared.txt': 'main2\n' }); git(dir, 'commit', '-qam', 'main2');
  git(dir, 'checkout', '-q', 'side'); write(dir, { 'shared.txt': 'side2\n' }); git(dir, 'commit', '-qam', 'side2');
  git(dir, 'checkout', '-q', 'main');
  spawnSync('git', ['cherry-pick', 'side'], { cwd: dir });
  git(dir, 'checkout', '--ours', 'shared.txt'); git(dir, 'add', 'shared.txt');
  const r2 = mis(dir, ['worktree', 'add', 'T1']);
  assert.notEqual(r2.code, 0); assert.match(r2.err, /cherry-pick/); noWorktree(dir);
});

test('T3: a failing WIP commit (a pre-commit hook) fails the add with git\'s output, no worktree, no commit, the index as it was, the files untouched', () => {
  const dir = fastSetup([FT[0]]);
  write(dir, { 'shared.txt': 'changed\n', 'a.txt': 'A\n' });
  git(dir, 'add', 'shared.txt'); // a staged entry that must come back
  const head = git(dir, 'rev-parse', 'HEAD'), tree = git(dir, 'write-tree'), idx = git(dir, 'ls-files', '-s');
  writeFileSync(join(dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho HOOK-SAYS-NO >&2\nexit 1\n', { mode: 0o755 });
  const r = mis(dir, ['worktree', 'add', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /HOOK-SAYS-NO/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head); assert.equal(git(dir, 'write-tree'), tree); assert.equal(git(dir, 'ls-files', '-s'), idx);
  assert.equal(git(dir, 'status', '--porcelain', '-uall'), 'M  shared.txt\n?? .make-it-ship.json\n?? a.txt');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'A\n'); noWorktree(dir);
  assert.ok(!('wip' in ok(mis(dir, ['status', '--json'])).state));
});

test('T3: git refusing the WIP commit (no user identity) fails the add with git\'s output and changes nothing', () => {
  const dir = fastSetup([FT[0]]);
  write(dir, { 'a.txt': 'A\n' });
  const head = git(dir, 'rev-parse', 'HEAD'), tree = git(dir, 'write-tree');
  const home = mkdtempSync(join(tmpdir(), 'mis-nohome-'));
  git(dir, 'config', '--unset', 'user.name'); git(dir, 'config', '--unset', 'user.email');
  const r = mis(dir, ['worktree', 'add', 'T1'], { env: { HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: '', GIT_AUTHOR_EMAIL: '', GIT_COMMITTER_NAME: '', GIT_COMMITTER_EMAIL: '', EMAIL: '' } });
  assert.notEqual(r.code, 0); assert.match(r.err, /identity|empty ident|user\./i);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head); assert.equal(git(dir, 'write-tree'), tree); noWorktree(dir);
});

test('T3: git worktree add failing after the WIP commit (the task branch exists) undoes the commit, restores the index and fails with git\'s message', () => {
  const dir = fastSetup([FT[0]]);
  write(dir, { 'shared.txt': 'changed\n', 'a.txt': 'A\n' });
  git(dir, 'add', 'shared.txt');
  const head = git(dir, 'rev-parse', 'HEAD'), idx = git(dir, 'ls-files', '-s');
  git(dir, 'branch', `mis/${runIdOf(dir)}/T1`);
  const r = mis(dir, ['worktree', 'add', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /already exists/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head); assert.equal(git(dir, 'ls-files', '-s'), idx);
  assert.equal(git(dir, 'status', '--porcelain', '-uall'), 'M  shared.txt\n?? .make-it-ship.json\n?? a.txt');
  noWorktree(dir);
  assert.ok(!('wip' in ok(mis(dir, ['status', '--json'])).state));
});

test('T3: a run that is not fast still refuses a dirty main tree at add and at merge, and makes no WIP commit', () => {
  const dir = setup([FT[0]]);
  write(dir, { 'other.txt': 'o\n' });
  const r = mis(dir, ['worktree', 'add', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /uncommitted changes/);
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'c');
  const w = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  work(w, 'T1', { 'a.txt': 'A\n' });
  write(dir, { 'u.txt': 'u\n' });
  const m = mis(dir, ['worktree', 'merge', 'T1']);
  assert.notEqual(m.code, 0); assert.match(m.err, /uncommitted changes/);
});

// G45 (run 20261215-1322-e1d4, T4): mis worktree unwip, the verdict while a WIP commit is on the branch, mis start after it
const wipReasons = (dir) => ok(mis(dir, ['verdict'])).reasons.filter((x) => /WIP commit/.test(x));
const treeOf = (dir) => ok(mis(dir, ['verdict'])).treeHash;
/** A fast run with a tracked change: add T1 (the WIP commit), the task done in its worktree. Returns the dir, the worktree path and the saved parent. */
function wipRun(merge = false, tasks = [FT[0]]) {
  const dir = fastSetup(tasks);
  write(dir, { 'shared.txt': 'changed\n' });
  const parent = git(dir, 'rev-parse', 'HEAD');
  const w = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  work(w, 'T1', { 'a.txt': 'A\n' });
  if (merge) ok(mis(dir, ['worktree', 'merge', 'T1']));
  return { dir, w, parent };
}

test('T4: unwip after the last merge resets to the WIP commit\'s parent, restores the saved index, keeps every file and the tree hash, and prints what it did', () => {
  const { dir, parent } = wipRun(true);
  ok(mis(dir, ['check', 'unit']));
  const saved = ok(mis(dir, ['status', '--json'])).state.wip[0].index, tree = treeOf(dir);
  assert.equal(wipReasons(dir).length, 1);
  assert.match(wipReasons(dir)[0], /mis worktree unwip/);
  const r = ok(mis(dir, ['worktree', 'unwip']));
  assert.ok(!/^WIP:/m.test(mis(dir, ['status']).out), 'the status no longer lists it');
  assert.equal(git(dir, 'rev-parse', 'HEAD'), parent);
  assert.equal(git(dir, 'write-tree'), saved);
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'A\n');
  assert.equal(readFileSync(join(dir, 'shared.txt'), 'utf8'), 'changed\n');
  assert.equal(git(dir, 'status', '--porcelain', '-uall'), 'M shared.txt\n?? .make-it-ship.json\n?? a.txt');
  assert.equal(r.unwip, true); assert.equal(r.now, parent);
  assert.equal(r.commits.length, 3, 'the WIP, task and merge commits');
  assert.ok(r.commits.some((c) => c.includes(WIP_MSG(runIdOf(dir)))));
  assert.match(r.message, /still in the working tree/);
  assert.equal(wipReasons(dir).length, 0);
  assert.equal(treeOf(dir), tree);
  assert.ok(!ok(mis(dir, ['verdict'])).reasons.some((x) => /stale|not run/.test(x)), 'the unit evidence is still current');
});

test('T4: unwip is refused in EXECUTING with an unmerged worktree and changes nothing', () => {
  const { dir } = wipRun();
  const head = git(dir, 'rev-parse', 'HEAD');
  const r = mis(dir, ['worktree', 'unwip']);
  assert.notEqual(r.code, 0); assert.match(r.err, /not merged/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
});

test('T4: cancel lists the WIP commit, start is refused naming unwip only, unwip works, then start works', () => {
  const { dir, parent } = wipRun();
  const c = ok(mis(dir, ['cancel']));
  assert.deepEqual(c.wip.map((w) => [w.commit, w.undo]), [[git(dir, 'rev-parse', 'HEAD'), 'mis worktree unwip']]);
  const s = mis(dir, ['start', '--input', 'y']);
  assert.notEqual(s.code, 0); assert.match(s.err, /mis worktree unwip/); assert.ok(!s.err.includes('git reset --soft'), s.err);
  assert.equal(ok(mis(dir, ['worktree', 'unwip'])).unwip, true);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), parent);
  ok(mis(dir, ['start', '--input', 'y']));
});

test('T4: a reported run with an unmerged worktree can still unwip', () => {
  const { dir, parent } = wipRun();
  ok(mis(dir, ['report']));
  assert.equal(ok(mis(dir, ['worktree', 'unwip'])).unwip, true);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), parent);
});

test('T4: after a manual git reset --soft the verdict has no WIP reason and unwip says there is nothing to do', () => {
  const { dir, parent } = wipRun(true);
  assert.equal(wipReasons(dir).length, 1);
  git(dir, 'reset', '--soft', parent);
  assert.equal(wipReasons(dir).length, 0);
  const r = ok(mis(dir, ['worktree', 'unwip']));
  assert.equal(r.unwip, false); assert.match(r.message, /nothing to do/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), parent);
});

test('T4: a WIP commit made after an unwip counts again until the next unwip', () => {
  const { dir, parent } = wipRun(true, FT);
  ok(mis(dir, ['worktree', 'unwip']));
  write(dir, { 'shared.txt': 'again\n', 'b.txt': 'B\n' });
  const w = ok(mis(dir, ['worktree', 'add', 'T2'])).path;
  assert.equal(wipReasons(dir).length, 1);
  work(w, 'T2', { 'b2.txt': 'B2\n' });
  ok(mis(dir, ['worktree', 'merge', 'T2']));
  assert.equal(ok(mis(dir, ['worktree', 'unwip'])).unwip, true);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), parent);
  assert.equal(wipReasons(dir).length, 0);
});

test('T4: when the saved index tree no longer exists unwip changes nothing and fails naming git reset --soft', () => {
  const dir = fastSetup([FT[0]]);
  write(dir, { 'other.txt': 'staged\n', 'shared.txt': 'unstaged\n' });
  git(dir, 'add', 'other.txt');
  const parent = git(dir, 'rev-parse', 'HEAD');
  const w = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  work(w, 'T1', { 'a.txt': 'A\n' });
  ok(mis(dir, ['worktree', 'merge', 'T1']));
  git(dir, 'reflog', 'expire', '--expire=now', '--all');
  git(dir, 'gc', '-q', '--prune=now');
  const head = git(dir, 'rev-parse', 'HEAD');
  const r = mis(dir, ['worktree', 'unwip']);
  assert.notEqual(r.code, 0); assert.ok(r.err.includes(`git reset --soft ${parent}`));
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
});

// G45 (run 20261215-1322-e1d4, review round 1)
test('R1: unwip refuses an index with a path staged and changed again, changing nothing; the staged content stays', () => {
  const { dir } = wipRun(true);
  write(dir, { 'shared.txt': 'v1\n' }); git(dir, 'add', 'shared.txt'); write(dir, { 'shared.txt': 'v2\n' });
  const head = git(dir, 'rev-parse', 'HEAD');
  const r = mis(dir, ['worktree', 'unwip']);
  assert.notEqual(r.code, 0); assert.match(r.err, /staged and changed again: shared\.txt/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head); assert.equal(git(dir, 'show', ':shared.txt'), 'v1');
});

test('R1: a submodule with untracked content neither fails a fast add nor refuses a fast merge', () => {
  const dir = setup([FT[0]], true), sub = makeRepo({ 's.txt': 'x\n' });
  git(dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub');
  git(dir, 'commit', '-qm', 'add sub');
  write(dir, { 'sub/untracked.txt': 'u\n' });
  assert.match(git(dir, 'status', '--porcelain'), /M sub$/m, 'the control: git status sees the dirty submodule');
  const head = git(dir, 'rev-parse', 'HEAD');
  const w = ok(mis(dir, ['worktree', 'add', 'T1'])).path;
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head, 'no WIP commit');
  work(w, 'T1', { 'a.txt': 'A\n' });
  assert.equal(ok(mis(dir, ['worktree', 'merge', 'T1'])).merged, true);
});

test('R1: a WIP commit made in a linked checkout counts from the main checkout; unwip in the main checkout is refused naming the linked checkout, and works there', () => {
  const dir = fastSetup([FT[0]]), co = join(mkdtempSync(join(tmpdir(), 'mis-linked-')), 'ide');
  git(dir, 'worktree', 'add', '-q', '-b', 'ide-branch', co);
  write(co, { 'shared.txt': 'changed\n' });
  const parent = git(co, 'rev-parse', 'HEAD');
  const add = ok(mis(co, ['worktree', 'add', 'T1']));
  assert.equal(wipReasons(dir).length, 1, 'verdict from the main checkout');
  assert.match(mis(dir, ['status']).out, /^WIP: /m);
  work(add.path, 'T1', { 'a.txt': 'A\n' });
  ok(mis(co, ['worktree', 'merge', 'T1']));
  const r = mis(dir, ['worktree', 'unwip']);
  assert.notEqual(r.code, 0); assert.ok(r.err.includes(realpath(co)) && r.err.includes(realpath(dir)), r.err);
  assert.equal(ok(mis(co, ['worktree', 'unwip'])).unwip, true);
  assert.equal(git(co, 'rev-parse', 'HEAD'), parent);
  assert.equal(wipReasons(dir).length, 0);
});

// G45 (run 20261215-1322-e1d4, review round 2): a recorded WIP commit counts whenever it is an ancestor of HEAD, however it got back there
test('F2: a WIP commit that comes back after unwip (git reset --soft ORIG_HEAD) counts again: the verdict is PARTIAL and start is refused', () => {
  const { dir } = wipRun(true);
  ok(mis(dir, ['worktree', 'unwip']));
  assert.equal(wipReasons(dir).length, 0);
  git(dir, 'reset', '--soft', 'ORIG_HEAD');
  assert.equal(wipReasons(dir).length, 1);
  ok(mis(dir, ['cancel']));
  const s = mis(dir, ['start', '--input', 'y']);
  assert.notEqual(s.code, 0); assert.match(s.err, /mis worktree unwip/);
});

test('F2: a task branch on the WIP commit merged by hand after unwip counts: start is refused naming the commit', () => {
  const { dir } = wipRun();
  const wip = git(dir, 'rev-parse', 'HEAD'), id = runIdOf(dir);
  ok(mis(dir, ['cancel']));
  assert.equal(ok(mis(dir, ['worktree', 'unwip'])).unwip, true);
  git(dir, 'reset', '-q', '--hard', `mis/${id}/T1`); // the same as merging it by hand: the tree still holds the unwip'd changes, so a plain merge would refuse
  const s = mis(dir, ['start', '--input', 'y']);
  assert.notEqual(s.code, 0); assert.ok(s.err.includes(wip.slice(0, 7)), s.err);
});

/** A WIP commit made in a linked checkout `co`, then fast-forwarded into the main checkout; `co` moves to another branch. */
function mergedFromLinked() {
  const dir = fastSetup([FT[0]]), co = join(mkdtempSync(join(tmpdir(), 'mis-linked-')), 'ide');
  git(dir, 'worktree', 'add', '-q', '-b', 'ide-branch', co);
  write(co, { 'shared.txt': 'changed\n' });
  const parent = git(dir, 'rev-parse', 'HEAD');
  const add = ok(mis(co, ['worktree', 'add', 'T1']));
  work(add.path, 'T1', { 'a.txt': 'A\n' });
  ok(mis(co, ['worktree', 'merge', 'T1']));
  git(dir, 'merge', '-q', '--ff-only', 'ide-branch');
  git(co, 'switch', '-q', '-c', 'other', parent);
  return { dir, co, parent };
}

test('F2: a WIP commit merged into the main checkout from a linked checkout counts in the main checkout\'s verdict', () => {
  const { dir } = mergedFromLinked();
  assert.equal(wipReasons(dir).length, 1);
});

test('F2: unwip in the linked checkout (WIP off its branch) leaves the main checkout counting it; unwip in the main checkout takes the commits off', () => {
  const { dir, co, parent } = mergedFromLinked();
  assert.equal(ok(mis(co, ['worktree', 'unwip'])).unwip, false);
  assert.equal(wipReasons(dir).length, 1);
  assert.equal(ok(mis(dir, ['worktree', 'unwip'])).unwip, true);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), parent);
  assert.equal(wipReasons(dir).length, 0);
});

test('R1: the worktree-add event records the WIP commit', () => {
  const dir = fastSetup([FT[0]]);
  write(dir, { 'shared.txt': 'changed\n' });
  ok(mis(dir, ['worktree', 'add', 'T1']));
  const ev = readFileSync(join(dir, '.git', 'make-it-ship', 'runs', runIdOf(dir), 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'worktree-add');
  assert.equal(ev.wip, git(dir, 'rev-parse', 'HEAD'));
});

test('R1: a staged rename and an untracked file with a space in its name that a task names go into the WIP commit, parsed exactly', () => {
  const dir = setup([{ id: 'T1', title: 'a', acceptance: ['a'], files: ['a b.txt'] }], true);
  write(dir, { 'old.txt': 'o\n' }); git(dir, 'add', 'old.txt'); git(dir, 'commit', '-qm', 'old');
  git(dir, 'mv', 'old.txt', 'new.txt'); write(dir, { 'a b.txt': 'ab\n' });
  ok(mis(dir, ['worktree', 'add', 'T1']));
  assert.deepEqual(files(dir), ['a b.txt', 'new.txt']);
  assert.equal(git(dir, 'ls-tree', '--name-only', 'HEAD', 'old.txt'), '');
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

// G45 (run 20261215-1322-e1d4, review round 3): unwip refuses, changing nothing, when the branch holds commits that are not after the WIP commit
test('R3: unwip refuses a commit merged in from a linked checkout that is not after the WIP commit (M1 made in the main checkout), changing nothing', () => {
  const dir = fastSetup([FT[0]]), co = join(mkdtempSync(join(tmpdir(), 'mis-linked-')), 'ide');
  git(dir, 'worktree', 'add', '-q', '-b', 'ide-branch', co);
  write(co, { 'shared.txt': 'changed\n' });
  const add = ok(mis(co, ['worktree', 'add', 'T1']));
  work(add.path, 'T1', { 'a.txt': 'A\n' });
  ok(mis(co, ['worktree', 'merge', 'T1']));
  write(dir, { 'm1.txt': 'm1\n' }); git(dir, 'add', 'm1.txt'); git(dir, 'commit', '-qm', 'M1 made in main');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'merge ide', 'ide-branch');
  git(co, 'switch', '-q', '-c', 'other', 'HEAD~0');
  const head = git(dir, 'rev-parse', 'HEAD'), idx = git(dir, 'write-tree');
  const r = mis(dir, ['worktree', 'unwip']);
  assert.notEqual(r.code, 0); assert.ok(r.err.includes('M1 made in main'), r.err);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head); assert.equal(git(dir, 'write-tree'), idx);
});

test('R3: unwip in one checkout refuses a side branch merged in after the WIP commit, naming its commit, HEAD unchanged', () => {
  const { dir, parent } = wipRun(true);
  git(dir, 'switch', '-q', '-c', 'side', parent);
  write(dir, { 'side.txt': 's\n' }); git(dir, 'add', 'side.txt'); git(dir, 'commit', '-qm', 'side work');
  git(dir, 'switch', '-q', '-');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  const head = git(dir, 'rev-parse', 'HEAD'), idx = git(dir, 'write-tree');
  const r = mis(dir, ['worktree', 'unwip']);
  assert.notEqual(r.code, 0); assert.ok(r.err.includes('side work'), r.err);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
  // G53 (run 20261217-1720-a504): the refusal no longer says "merged in from elsewhere" and names a way to take the WIP commit off by hand
  assert.ok(!r.err.includes('elsewhere'), r.err); assert.match(r.err, /1 commit\(s\)/); assert.match(r.err, /git rebase --onto /); assert.match(r.err, /git cherry-pick --no-commit /);
  assert.equal(git(dir, 'write-tree'), idx, 'the index is unchanged');
});

// G53 (run 20261217-1720-a504): Before, merge named the branch as written, so a tag or a refs/<branch> ref with the same short name won; now it merges refs/heads/<branch>
test('G53: worktree merge takes the task branch, not a tag or a refs/<branch> ref with its short name; the merge message names the branch', () => {
  const dir = setup(TASK1);
  const w = ok(mis(dir, ['worktree', 'add', 'T1'])), base = git(dir, 'rev-parse', 'HEAD');
  work(w.path, 'T1', { 'a.txt': 'A\n' });
  git(dir, 'tag', w.branch, base); git(dir, 'update-ref', `refs/${w.branch}`, base);
  const r = ok(mis(dir, ['worktree', 'merge', 'T1']));
  assert.equal(r.merged, true);
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'A\n');
  assert.equal(git(dir, 'log', '-1', '--format=%s'), `Merge branch '${w.branch}'`);
});

test('G53: on a branch other than main or master the merge message ends in " into <branch>", as git writes it', () => {
  const dir = setup(TASK1);
  git(dir, 'checkout', '-q', '-b', 'feature');
  const w = ok(mis(dir, ['worktree', 'add', 'T1']));
  work(w.path, 'T1', { 'a.txt': 'A\n' });
  ok(mis(dir, ['worktree', 'merge', 'T1']));
  assert.equal(git(dir, 'log', '-1', '--format=%s'), `Merge branch '${w.branch}' into feature`);
});
