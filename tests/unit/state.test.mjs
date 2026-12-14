import { mkdtempSync as _mk, writeFileSync as _wf, existsSync as _ex } from 'node:fs';
import { tmpdir as _tmp } from 'node:os';
import { join as _join } from 'node:path';
import { reclaimLock } from '../../scripts/lib/state.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, readdirSync, utimesSync, mkdirSync, symlinkSync, mkdtempSync, realpathSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { makeRepo, git, gitShim, ROOT } from '../helpers.mjs';
import { stateRoot, createRun, loadRun, saveState, withLock, canTransition, transition, newRunId, readEvents } from '../../scripts/lib/state.mjs';

test('state root lives in the git common dir, shared by worktrees', () => {
  const dir = makeRepo();
  assert.equal(stateRoot(dir), join(dir, '.git', 'make-it-ship'));
  const wt = dir + '-wt';
  git(dir, 'worktree', 'add', '-q', wt);
  assert.equal(stateRoot(wt), join(dir, '.git', 'make-it-ship'));
});

// L1 (run 20261207-1645-6974): Before, loadRun joined the id the current file (or a caller, such as the MCP trace tool) named to runs/ as it
// was and took any state there; now only an id of newRunId's form whose state names that same id is a run
test("L1: loadRun returns no run for an id that is not of newRunId's form or whose state names another run id; RUN_ID is defined once, in state.mjs", async () => {
  const dir = makeRepo(), other = makeRepo();
  const run = createRun(dir, { input: { kind: 'text', text: 'x' } }), theirs = createRun(other, { input: { kind: 'text', text: 'y' } });
  const runs = join(stateRoot(dir), 'runs'), current = join(stateRoot(dir), 'current'), away = relative(runs, theirs.dir);
  assert.equal(loadRun(dir)?.state.runId, run.state.runId);
  writeFileSync(current, away);
  assert.equal(loadRun(dir), null, 'a current file naming a folder of another repository');
  assert.equal(loadRun(dir, away), null, 'a caller naming it');
  assert.equal(loadRun(dir, 20261207), null, 'an id that is no string');
  writeFileSync(current, run.state.runId);
  writeFileSync(join(run.dir, 'state.json'), JSON.stringify({ ...run.state, runId: '20000101-0000-abcd' }));
  assert.equal(loadRun(dir), null, 'a state naming another run id');
  assert.equal(loadRun(dir, run.state.runId), null);
  const { RUN_ID } = await import('../../scripts/lib/state.mjs');
  assert.ok(RUN_ID.test(run.state.runId) && !RUN_ID.test(away) && !RUN_ID.test(`${run.state.runId}/x`));
  for (const f of ['commands.mjs', 'readonly.mjs']) assert.doesNotMatch(readFileSync(join(ROOT, 'scripts', 'lib', f), 'utf8'), /const RUN_ID\b/, f);
});

// O1 (run 20261207-1645-6974), interview items Q2 and Q9: Before, the state root was whatever git named the common dir, so a commondir file
// or a .git file that came with an archive or a clone pointed every reader at another repository's run state; now a common dir that git's
// records prove to be another repository's stops stateRoot (so loadRun and every reader) with an error naming the pointer
const FOREIGN = 'MIS_FOREIGN_ROOT', CD = 'commondir';
const tail = "so the run state there is not this checkout's: the pointer belongs to another repository; remove or replace it";
const viaCommondir = (pointer, common) => `${pointer} points at ${common}, another repository's git directory, ${tail}`;
const viaOther = (own, admin, other) => `${own} points at ${admin}, the worktree folder of another checkout (${other}), ${tail}`;
const viaMoved = (own, admin, gone) => `${own} points at ${admin}, the worktree folder of a checkout that no longer exists (${gone}), so the run state there may not be this checkout's: if you moved this worktree yourself, run git worktree repair; otherwise remove or replace the pointer`;
const [gitMajor, gitMinor] = git(tmpdir(), '--version').match(/(\d+)\.(\d+)/).slice(1).map(Number);
const CASE_FOLDS = (() => { const d = mkdtempSync(join(tmpdir(), 'mis-case-')); return existsSync(join(dirname(d), basename(d).toUpperCase())); })();

test('O1: a commondir file that points outside its repository\'s worktrees folder stops stateRoot and loadRun with an error naming it, never suggesting git worktree repair', () => {
  const victim = makeRepo(), a = makeRepo(), b = makeRepo(), common = join(victim, '.git');
  const run = createRun(victim, { input: { kind: 'text', text: 'theirs' } });
  writeFileSync(join(a, '.git', CD), `${common}\n`); // the repository's own .git/commondir
  for (const read of [stateRoot, loadRun]) assert.throws(() => read(a), { code: FOREIGN, message: viaCommondir(join(a, '.git', CD), common) }, read.name);
  // a git directory of its own beside it: sub/.git with HEAD and commondir, or sub2 with them and no .git in the path
  for (const [cwd, gd] of [['sub', join('sub', '.git')], ['sub2', 'sub2']]) {
    mkdirSync(join(b, gd), { recursive: true });
    writeFileSync(join(b, gd, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(b, gd, CD), `${common}\n`);
    assert.throws(() => stateRoot(join(b, cwd)), { code: FOREIGN, message: viaCommondir(join(b, gd, CD), common) }, cwd);
  }
  assert.equal(loadRun(victim).state.runId, run.state.runId, 'the repository it names reads its own run as before');
});

test('O1: a .git file naming the worktree folder of another checkout is refused naming it; when that checkout no longer exists (moved by hand) the error suggests git worktree repair, which fixes it', () => {
  const victim = makeRepo(), wt = `${victim}-wt`, moved = `${victim}-moved`;
  git(victim, 'worktree', 'add', '-q', wt);
  git(victim, 'worktree', 'add', '-q', moved);
  const a = realpathSync(mkdtempSync(join(tmpdir(), 'mis-test-'))), admin = join(victim, '.git', 'worktrees', basename(wt));
  writeFileSync(join(a, '.git'), `gitdir: ${admin}\n`);
  assert.throws(() => stateRoot(a), { code: FOREIGN, message: viaOther(join(a, '.git'), admin, join(wt, '.git')) });
  assert.equal(stateRoot(wt), join(victim, '.git', 'make-it-ship'), 'the checkout it names keeps its state root');
  renameSync(moved, `${moved}2`);
  const admin2 = join(victim, '.git', 'worktrees', basename(moved));
  assert.throws(() => loadRun(`${moved}2`), { code: FOREIGN, message: viaMoved(join(`${moved}2`, '.git'), admin2, join(moved, '.git')) });
  git(`${moved}2`, 'worktree', 'repair');
  assert.equal(stateRoot(`${moved}2`), join(victim, '.git', 'make-it-ship'), 'after git worktree repair');
});

test('O1: regular layouts keep their state root: a submodule, --separate-git-dir, a bare repository and its linked worktree, and a session inside a git directory', () => {
  const sup = makeRepo(), sub = makeRepo();
  git(sup, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sm');
  assert.equal(stateRoot(join(sup, 'sm')), join(sup, '.git', 'modules', 'sm', 'make-it-ship'));
  const holder = realpathSync(mkdtempSync(join(tmpdir(), 'mis-test-'))), sep = join(holder, 'work');
  git(holder, 'init', '-q', '--separate-git-dir', join(holder, 'r.git'), sep);
  assert.equal(stateRoot(sep), join(holder, 'r.git', 'make-it-ship'));
  git(holder, 'clone', '-q', '--bare', sub, 'b.git');
  git(join(holder, 'b.git'), 'worktree', 'add', '-q', join(holder, 'bwt'));
  for (const d of [join(holder, 'b.git'), join(holder, 'bwt')]) assert.equal(stateRoot(d), join(holder, 'b.git', 'make-it-ship'), d);
  const wt = `${sup}-wt`;
  git(sup, 'worktree', 'add', '-q', wt);
  for (const d of [join(sup, '.git'), join(sup, '.git', 'worktrees', basename(wt))]) assert.equal(stateRoot(d), join(sup, '.git', 'make-it-ship'), d);
});

test('O1: a linked worktree whose gitdir is relative (worktree.useRelativePaths) keeps its state root', { skip: (gitMajor < 2 || (gitMajor === 2 && gitMinor < 48)) && 'worktree.useRelativePaths needs git 2.48' }, () => {
  const dir = makeRepo(), wt = `${dir}-rel`;
  git(dir, '-c', 'worktree.useRelativePaths=true', 'worktree', 'add', '-q', wt);
  assert.ok(!isAbsolute(readFileSync(join(dir, '.git', 'worktrees', basename(wt), 'gitdir'), 'utf8').trim()), 'git wrote a relative gitdir');
  assert.equal(stateRoot(wt), join(dir, '.git', 'make-it-ship'));
});

// O1, decision D-20261207-8819 (R3-m2): paths are compared by realpathSync.native, which gives the case the volume keeps
test('O1: a worktree whose recorded path differs from its folder only in case keeps its state root', { skip: !CASE_FOLDS && 'a case-sensitive volume' }, () => {
  const dir = makeRepo(), wt = `${dir}-case`, admin = join(dir, '.git', 'worktrees', basename(wt));
  git(dir, 'worktree', 'add', '-q', wt);
  const other = join(dirname(wt), basename(wt).toUpperCase());
  writeFileSync(join(admin, 'gitdir'), `${join(other, '.git')}\n`);
  for (const d of [wt, other]) assert.equal(stateRoot(d), join(dir, '.git', 'make-it-ship'), d);
});

// stateRoot (run 20261211-1105-e734): Before, a linked worktree spawned git twice (the git and common dirs, then --show-toplevel for O1's
// check); now one rev-parse names all three. Where it fails after naming the two dirs (no work tree: a bare repository, inside .git) the
// two-dir call follows as before; outside a repository it names nothing and its error is the one stateRoot throws (a git shim counts)
test('stateRoot spawns git once in a linked worktree and in a repository; a bare repository and a .git folder fall back to the two-dir call; outside a repository one call fails', () => {
  const dir = makeRepo(), wt = `${dir}-one`, holder = realpathSync(mkdtempSync(join(tmpdir(), 'mis-test-')));
  git(dir, 'worktree', 'add', '-q', wt);
  git(holder, 'clone', '-q', '--bare', dir, 'b.git');
  const THREE = 'rev-parse --git-dir --git-common-dir --show-toplevel', TWO = 'rev-parse --git-dir --git-common-dir';
  const shim = gitShim(), path = process.env.PATH;
  const calls = (cwd, root) => {
    const from = shim.calls().length;
    if (root) assert.equal(stateRoot(cwd), root, cwd); else assert.throws(() => stateRoot(cwd), { status: 128 }, cwd);
    return shim.calls().slice(from);
  };
  process.env.PATH = `${shim.dir}:${path}`;
  try {
    assert.deepEqual(calls(wt, join(dir, '.git', 'make-it-ship')), [THREE], 'a linked worktree');
    assert.deepEqual(calls(dir, join(dir, '.git', 'make-it-ship')), [THREE], 'a repository');
    assert.deepEqual(calls(join(holder, 'b.git'), join(holder, 'b.git', 'make-it-ship')), [THREE, TWO], 'a bare repository');
    assert.deepEqual(calls(join(dir, '.git', 'worktrees', basename(wt)), join(dir, '.git', 'make-it-ship')), [THREE, TWO], 'the worktree folder in .git');
    assert.deepEqual(calls(holder), [THREE], 'outside a repository');
  } finally { process.env.PATH = path; }
});

test('G16: stateRoot and loadRun find the run from a cwd through an in-repo directory link of another depth than its target', () => {
  const dir = makeRepo();
  const run = createRun(dir, { input: { kind: 'text', text: 'x' } });
  mkdirSync(join(dir, 'a', 'b', 'c'), { recursive: true });
  mkdirSync(join(dir, 'x'));
  symlinkSync(join('..', 'a', 'b', 'c'), join(dir, 'x', 'link')); // git prints ../../../.git there, relative to the real a/b/c
  const via = join(dir, 'x', 'link');
  assert.equal(stateRoot(via), join(dir, '.git', 'make-it-ship'));
  assert.equal(loadRun(via)?.state.runId, run.state.runId);
});

test('run id format', () => {
  assert.match(newRunId(new Date('2026-10-19T09:53:00')), /^20261019-0953-[0-9a-f]{4}$/);
});

test('create/load/save: atomic state + append-only events + current pointer', () => {
  const dir = makeRepo();
  const run = createRun(dir, { input: { kind: 'text', text: 'hi' }, baseCommit: 'abc' });
  assert.equal(run.state.state, 'PLANNING');
  assert.equal(run.state.schema, 1);
  const loaded = loadRun(dir);
  assert.equal(loaded.state.runId, run.state.runId);
  loaded.state.mode = 'quick';
  saveState(loaded, { type: 'mode', mode: 'quick' });
  assert.equal(loadRun(dir).state.mode, 'quick');
  const ev = readEvents(loaded);
  assert.deepEqual(ev.map((e) => e.type), ['start', 'mode']);
  assert.ok(ev.every((e) => e.at));
  assert.ok(!readdirSync(loaded.dir).some((f) => f.endsWith('.tmp')), 'no temp files left');
});

// X8 r0 (run 20261211-1105-e734): Before, readEvents threw on a line that is not JSON (a torn last append), and mis report now reads the
// events for the plan amends, so one such line failed the report; now an unreadable line is skipped and every other event is kept
test('readEvents skips a line that is not JSON and keeps the others', () => {
  const dir = makeRepo();
  const run = createRun(dir, { input: { kind: 'text', text: 'hi' }, baseCommit: 'abc' });
  saveState(run, { type: 'mode', mode: 'quick' });
  writeFileSync(join(run.dir, 'events.jsonl'), `${readFileSync(join(run.dir, 'events.jsonl'), 'utf8')}{"type":"plan","amen`);
  assert.deepEqual(readEvents(run).map((e) => e.type), ['start', 'mode']);
});

test('loadRun without a run returns null', () => {
  assert.equal(loadRun(makeRepo()), null);
});

test('transition table: allowed and refused', () => {
  const ok = [['PLANNING', 'AWAITING_APPROVAL'], ['PLANNING', 'EXECUTING'], ['AWAITING_APPROVAL', 'EXECUTING'],
    ['AWAITING_APPROVAL', 'PLANNING'], ['EXECUTING', 'VERIFYING'], ['VERIFYING', 'EXECUTING'], ['VERIFYING', 'REPORTED'], ['REPORTED', 'VERIFYING'],
    ['EXECUTING', 'BLOCKED'], ['PLANNING', 'CANCELLED'], ['VERIFYING', 'BLOCKED']];
  const bad = [['PLANNING', 'VERIFYING'], ['PLANNING', 'REPORTED'], ['AWAITING_APPROVAL', 'VERIFYING'],
    ['EXECUTING', 'REPORTED'], ['REPORTED', 'EXECUTING'], ['CANCELLED', 'PLANNING'], ['REPORTED', 'BLOCKED'],
    ['REPORTED', 'CANCELLED'], ['BLOCKED', 'VERIFYING'], ['CANCELLED', 'VERIFYING']];
  for (const [a, b] of ok) assert.ok(canTransition(a, b), `${a}->${b}`);
  for (const [a, b] of bad) assert.ok(!canTransition(a, b), `${a}-/->${b}`);
  const s = { state: 'PLANNING' };
  assert.throws(() => transition(s, 'REPORTED'), /PLANNING -> REPORTED/);
  transition(s, 'EXECUTING');
  assert.equal(s.state, 'EXECUTING');
});

// G3 (run 20261201-1556-f925): Before, a running plan could not go back to approval; now an amend (mis plan set in EXECUTING or
// VERIFYING) can. Nothing else changes: a running plan never goes back to PLANNING, and REPORTED still reopens only to VERIFYING.
test('G3: EXECUTING and VERIFYING may also move to AWAITING_APPROVAL (an amended plan); nothing else changes', () => {
  for (const from of ['EXECUTING', 'VERIFYING']) assert.ok(canTransition(from, 'AWAITING_APPROVAL'), `${from}->AWAITING_APPROVAL`);
  for (const [a, b] of [['EXECUTING', 'PLANNING'], ['VERIFYING', 'PLANNING'], ['REPORTED', 'AWAITING_APPROVAL'], ['REPORTED', 'PLANNING'],
    ['BLOCKED', 'AWAITING_APPROVAL'], ['CANCELLED', 'AWAITING_APPROVAL']]) assert.ok(!canTransition(a, b), `${a}-/->${b}`);
  const s = { state: 'VERIFYING' };
  transition(s, 'AWAITING_APPROVAL');
  assert.equal(s.state, 'AWAITING_APPROVAL');
});

test('lock: exclusive while holder alive, stale lock reclaimed', () => {
  const dir = makeRepo();
  const run = createRun(dir, { input: { kind: 'text', text: 'x' } });
  const lock = join(run.dir, 'lock');
  withLock(run, () => {
    assert.ok(existsSync(lock));
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).pid, process.pid);
    assert.throws(() => withLock(run, () => {}, { waitMs: 100 }), /locked by pid/);
  });
  assert.ok(!existsSync(lock), 'released');
  writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 12345, at: 'old' }));
  let ran = false;
  withLock(run, () => { ran = true; });
  assert.ok(ran, 'stale lock reclaimed');
});

test('lock reclaim removes only the stale lock it judged, never a lock someone created since', () => {
  const d = _mk(_join(_tmp(), 'mis-lock-'));
  const lock = _join(d, 'lock');
  _wf(lock, JSON.stringify({ pid: 999999, at: 'new-owner' }));
  reclaimLock(lock, JSON.stringify({ pid: 999998, at: 'old' }));
  assert.equal(_ex(lock), true, 'the current lock differs from what was judged stale');
  reclaimLock(lock, JSON.stringify({ pid: 999999, at: 'new-owner' }));
  assert.equal(_ex(lock), false);
  assert.equal(_ex(`${lock}.reclaim`), false);
});

test('an empty lock left by a crash between create and write is reclaimed once it is old', () => {
  const dir = makeRepo();
  const run = createRun(dir, { input: { kind: 'text', text: 'x' } });
  const lock = join(run.dir, 'lock');
  writeFileSync(lock, '');
  const old = new Date(Date.now() - 60000);
  utimesSync(lock, old, old);
  let ran = false;
  withLock(run, () => { ran = true; }, { waitMs: 2000 });
  assert.ok(ran);
});

test('a waiter does not spin while another process holds the reclaim marker', () => {
  const d = _mk(_join(_tmp(), 'mis-lock-'));
  const lock = _join(d, 'lock');
  _wf(lock, JSON.stringify({ pid: 999999, at: 'x' }));
  _wf(`${lock}.reclaim`, '');
  assert.equal(reclaimLock(lock, JSON.stringify({ pid: 999999, at: 'x' })), false, 'busy: report it so the caller sleeps');
  assert.ok(_ex(lock));
});

const require_fs = await import('node:fs');

test('reclaim never removes a lock that was replaced by a new file with the same (empty) content', () => {
  const d = _mk(_join(_tmp(), 'mis-lock-'));
  const lock = _join(d, 'lock');
  _wf(lock, '');
  const { statSync, unlinkSync } = require_fs;
  const oldIno = statSync(lock).ino;
  unlinkSync(lock); _wf(_join(d, 'pad'), 'x'); _wf(lock, '');
  if (statSync(lock).ino === oldIno) return; // filesystem reused the inode: nothing to distinguish here
  assert.equal(reclaimLock(lock, '', oldIno), true);
  assert.ok(_ex(lock), 'the new owner\'s lock is kept');
});

test('a fresh empty lock is kept even when the filesystem reuses the old inode number', () => {
  const d = _mk(_join(_tmp(), 'mis-lock-'));
  const lock = _join(d, 'lock');
  _wf(lock, ''); // brand-new owner mid-create; the reclaimer judged an older empty lock with this same inode number
  const { statSync } = require_fs;
  assert.equal(reclaimLock(lock, '', statSync(lock).ino), true);
  assert.ok(_ex(lock), 'a lock younger than the orphan age is never removed');
  const old = (Date.now() - 10000) / 1000;
  require_fs.utimesSync(lock, old, old);
  assert.equal(reclaimLock(lock, '', statSync(lock).ino), true);
  assert.ok(!_ex(lock), 'a still-old empty lock is reclaimed');
});

// G37 (run 20261203-2004-2df0): the transition tables have no prototype. Before, canTransition from toString, constructor or __proto__
// threw ("includes is not a function") for every target but BLOCKED and CANCELLED; now each answers as the unknown state NOPE does.
test('G37: canTransition from toString, constructor or __proto__ answers as from the unknown state NOPE', () => {
  const targets = ['PLANNING', 'AWAITING_APPROVAL', 'EXECUTING', 'VERIFYING', 'REPORTED', 'BLOCKED', 'CANCELLED', 'NOPE', 'toString', 'constructor', '__proto__'];
  const answers = (from) => targets.map((to) => canTransition(from, to));
  assert.deepEqual(answers('NOPE'), targets.map((to) => to === 'BLOCKED' || to === 'CANCELLED'));
  for (const name of ['toString', 'constructor', '__proto__']) assert.deepEqual(answers(name), answers('NOPE'), name);
});
