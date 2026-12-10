import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { git, makeRepo, write, mis, passingReview } from '../helpers.mjs';
import { stateRoot } from '../../scripts/lib/state.mjs';
import { FAKE } from '../fixtures/fake-secrets.mjs';

const node = (code) => ['node', '-e', code];
const CFG = {
  version: 1,
  checks: {
    pass: { argv: node('console.log("all good")') },
    fail: { argv: node('console.error("boom"); process.exit(3)') },
    leak: { argv: node('console.log("key=" + process.env.MY_SECRET_TOKEN)') },
    slow: { argv: node('setTimeout(()=>{}, 10000)'), timeoutSec: 1 },
    missingbin: { argv: ['definitely-not-a-real-binary-xyz'] },
    readfile: { argv: node('process.exit(require("fs").readFileSync("flag.txt","utf8").trim()==="ok"?0:1)') },
  },
};
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const state = (dir) => ok(mis(dir, ['status', '--json'])).state;

function setup() {
  const dir = makeRepo({ '.make-it-ship.json': CFG, 'flag.txt': 'ok\n' });
  ok(mis(dir, ['start', '--input', 'x']));
  return dir;
}

test('check PASS / FAIL record exit code, argv, hashes, log', () => {
  const dir = setup();
  const p = ok(mis(dir, ['check', 'pass']));
  assert.equal(p.status, 'PASS');
  assert.equal(p.exitCode, 0);
  const f = ok(mis(dir, ['check', 'fail']));
  assert.equal(f.status, 'FAIL');
  assert.equal(f.exitCode, 3);
  assert.match(f.tail, /boom/);
  const ev = state(dir).evidence;
  assert.deepEqual(ev.map((e) => e.id), ['E1', 'E2']);
  assert.deepEqual(ev[1].argv, CFG.checks.fail.argv);
  assert.equal('failingTests' in ev[1], false, 'G14: a FAIL whose output names no test adds no field');
  assert.match(ev[0].treeHash, /^[0-9a-f]{40}$/);
  assert.match(ev[0].configHash, /^[0-9a-f]{64}$/);
  const runDir = join(stateRoot(dir), 'runs', state(dir).runId);
  assert.match(readFileSync(join(runDir, ev[0].log), 'utf8'), /all good/);
});

test('cannot run: undefined check, missing binary, timeout → BLOCKED evidence', () => {
  const dir = setup();
  for (const [name, re] of [['nope', /not defined/], ['missingbin', /not found/], ['slow', /timed out/]]) {
    const r = ok(mis(dir, ['check', name]));
    assert.equal(r.status, 'BLOCKED', name);
    assert.match(r.reason, re);
  }
});

// G29 (run 20261126-1452-c604): mis check looks the check up by own key. Before, toString, constructor and __proto__ passed as checks: mis
// check crashed after writing its running marker (runTree(undefined); for __proto__ the MIS_CHECK name check), recorded nothing, and mis
// resume reported an interrupted check; now each records the BLOCKED evidence of an undefined check.
test('G29: mis check toString, constructor and __proto__ record what mis check nosuch records, exit 0 and leave no interrupted check', () => {
  const dir = setup(), unknown = mis(dir, ['check', 'nosuch']);
  const rec = (out) => { const { id, log, startedAt, endedAt, ...rest } = JSON.parse(out); return rest; }; // what differs between any two checks
  assert.equal(unknown.code, 0);
  assert.deepEqual([unknown.json.status, unknown.json.reason], ['BLOCKED', 'check "nosuch" is not defined in .make-it-ship.json']);
  for (const name of ['toString', 'constructor', '__proto__']) {
    const r = mis(dir, ['check', name]);
    assert.deepEqual([r.code, r.err], [unknown.code, unknown.err], name);
    assert.deepEqual(rec(r.out.replaceAll(name, 'nosuch')), rec(unknown.out), name);
  }
  assert.deepEqual(state(dir).evidence.map((e) => [e.check, e.status]), [['nosuch', 'BLOCKED'], ['toString', 'BLOCKED'], ['constructor', 'BLOCKED'], ['__proto__', 'BLOCKED']]);
  assert.deepEqual(ok(mis(dir, ['resume'])).interruptedChecks, []);
});

// G29, critic round 2 (run 20261126-1452-c604): without a .make-it-ship.json there is no check table, and looking a name up must not throw
test('G29: without a .make-it-ship.json, mis check x records BLOCKED "no .make-it-ship.json", exits 0 and leaves no interrupted check', () => {
  const dir = makeRepo();
  ok(mis(dir, ['start', '--input', 'x']));
  const r = mis(dir, ['check', 'x']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(state(dir).evidence.map((e) => [e.check, e.status, e.reason]), [['x', 'BLOCKED', 'no .make-it-ship.json (run `mis init`)']]);
  assert.deepEqual(ok(mis(dir, ['resume'])).interruptedChecks, []);
});

// G41 (run 20261202-0757-da3c), security review F2: Before, mis resume joined any word to the state directory, so a path to a state.json
// written in the working tree (a copy with its checks marked PASS) became the current run; now only a run id of newRunId's form, refused
// before loading
test('mis resume takes only a run id shaped like newRunId: a path or an extra word is refused and the current run stays', () => {
  const dir = setup(), real = state(dir), forged = '../../../docs/make-it-ship/forged-x';
  write(dir, { 'docs/make-it-ship/forged-x/state.json': { ...real, runId: forged } });
  for (const args of [[forged], ['../x'], [real.runId, 'extra']]) {
    const r = mis(dir, ['resume', ...args]);
    assert.notEqual(r.code, 0, args.join(' '));
    assert.match(r.err, /a run id looks like 20261202-0757-da3c/, args.join(' '));
  }
  assert.equal(state(dir).runId, real.runId, 'the current run did not change');
  assert.equal(ok(mis(dir, ['resume', real.runId])).runId, real.runId, 'its own id still resumes it');
});

// G41 (run 20261202-0757-da3c), security review F4: a state directory a .git file (gitdir:) moves out of .git can hold a state the agent
// wrote, and its runId named the folders report, ship and worktree add write, so ../.. led out of the repository; now such a runId is refused
// (L1, run 20261207-1645-6974: by loadRun, a state that names another id than its folder's is no run)
test('report, ship and worktree add refuse a run state whose runId is no run id, and write nothing outside the repository', () => {
  const dir = setup(), file = join(stateRoot(dir), 'runs', state(dir).runId, 'state.json'), out = `escape-${basename(dir)}`;
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), runId: `../../../${out}` }));
  for (const args of [['report'], ['ship'], ['worktree', 'add', 'T1'], ['note', 'dep', 'x']]) {
    const r = mis(dir, args);
    assert.notEqual(r.code, 0, args.join(' '));
    assert.match(r.err, /no active run/, args.join(' '));
  }
  assert.equal(existsSync(join(dir, '..', out)), false, 'no folder next to the repository');
  assert.equal(existsSync(join(dir, 'docs', 'make-it-ship')), false, 'nothing under docs/make-it-ship either');
});

// G41 (run 20261202-0757-da3c), security review F6: a current file naming another repository's run folder (a relative path) made every
// command that records something (note, review add, task, …) write that run; now a run counts only in its own run id's folder
// L1 (run 20261207-1645-6974): Before, the refusal came from ownFolder after loadRun read that run, and mis start refused too (the "active
// run" was the other repository's), so neither start nor cancel got past it; now loadRun reads no run there: mis status says no active run,
// mis cancel has none to cancel, and mis start starts one
test("a current file naming another repository's run is no run: nothing records into that run, resume included, and mis start starts a new one", () => {
  const a = setup(), b = setup(), other = join(stateRoot(b), 'runs', state(b).runId), before = readFileSync(join(other, 'state.json'), 'utf8');
  writeFileSync(join(stateRoot(a), 'current'), relative(join(stateRoot(a), 'runs'), other));
  for (const [args, re] of [[['note', 'dep', 'x'], /no active run/], [['task', 'T1', 'start'], /no active run/], [['resume'], /no run to resume/],
    [['status'], /no active run/], [['cancel'], /no active run/]]) {
    const r = mis(a, args);
    assert.notEqual(r.code, 0, args.join(' '));
    assert.match(r.err, re, args.join(' '));
  }
  assert.equal(readFileSync(join(other, 'state.json'), 'utf8'), before, 'the other run is unchanged');
  const started = ok(mis(a, ['start', '--input', 'again'])).runId;
  assert.equal(state(a).runId, started);
  assert.equal(readFileSync(join(other, 'state.json'), 'utf8'), before, 'still unchanged');
});

// O1 (run 20261207-1645-6974): the run O security review's p19 forms, end to end. Before, the auto-approved mis note and mis goal add, run in a
// repository whose commondir (its own .git/commondir, sub/.git/commondir or a git directory sub2 with no .git in its path) or whose .git file
// names another repository's git directory, wrote that repository's run and goals; now each stops with the error naming the pointer
test("note dep and goal add from a repository whose commondir or .git file names another repository's git directory stop, naming the pointer; the other repository's run and goals are unchanged", () => {
  const victim = setup(), wt = `${victim}-wt`, a = makeRepo(), b = makeRepo(), c = mkdtempSync(join(tmpdir(), 'mis-test-')), common = join(victim, '.git');
  ok(mis(victim, ['goal', 'add', 'theirs']));
  git(victim, 'worktree', 'add', '-q', wt);
  const files = () => ['state.json', 'goals.json'].map((f) => readFileSync(f === 'goals.json' ? join(stateRoot(victim), f) : join(stateRoot(victim), 'runs', state(victim).runId, f), 'utf8'));
  const before = files();
  writeFileSync(join(a, '.git', 'commondir'), `${common}\n`);
  for (const gd of [join('sub', '.git'), 'sub2']) {
    mkdirSync(join(b, gd), { recursive: true });
    writeFileSync(join(b, gd, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(b, gd, 'commondir'), `${common}\n`);
  }
  writeFileSync(join(c, '.git'), `gitdir: ${join(common, 'worktrees', basename(wt))}\n`);
  const tail = "so the run state there is not this checkout's: the pointer belongs to another repository; remove or replace it";
  for (const [cwd, reason] of [[a, `${join(a, '.git', 'commondir')} points at ${common}, another repository's git directory, ${tail}`],
    [join(b, 'sub'), `${join(b, 'sub', '.git', 'commondir')} points at ${common}, another repository's git directory, ${tail}`],
    [join(b, 'sub2'), `${join(b, 'sub2', 'commondir')} points at ${common}, another repository's git directory, ${tail}`],
    [c, `${join(realpathSync(c), '.git')} points at ${join(common, 'worktrees', basename(wt))}, the worktree folder of another checkout (${join(wt, '.git')}), ${tail}`]]) {
    for (const [args, name] of [[['note', 'dep', 'from-there'], 'note'], [['goal', 'add', 'from-there'], 'goal']]) {
      const r = mis(cwd, args);
      assert.deepEqual([r.code, r.err], [1, `mis ${name}: ${reason}\n`], `${cwd}: ${args.join(' ')}`);
    }
  }
  assert.deepEqual(files(), before, "the other repository's run and goals are unchanged");
});

// L4 (run 20261207-1645-6974): Before, ownFolder compared the folder as written, so runs/<id> as a link to a folder elsewhere holding a state
// of that id passed and every recording command wrote there; now it compares real paths
test('a runs/<id> folder that is a link to a folder elsewhere is refused: nothing records there', () => {
  const dir = setup(), id = '20261207-0000-abcd', away = mkdtempSync(join(tmpdir(), 'mis-away-')), s = state(dir);
  writeFileSync(join(away, 'state.json'), JSON.stringify({ ...s, runId: id }));
  const before = readFileSync(join(away, 'state.json'), 'utf8');
  symlinkSync(away, join(stateRoot(dir), 'runs', id));
  writeFileSync(join(stateRoot(dir), 'current'), id);
  for (const args of [['note', 'dep', 'x'], ['task', 'T1', 'start'], ['resume', id]]) {
    const r = mis(dir, args);
    assert.notEqual(r.code, 0, args.join(' '));
    assert.match(r.err, /the run state is not the run its folder names/, args.join(' '));
  }
  assert.equal(readFileSync(join(away, 'state.json'), 'utf8'), before, 'the folder the link leads to is unchanged');
  assert.deepEqual(readdirSync(away), ['state.json'], 'no events or lock written there');
});

test('secrets are masked in stored logs', () => {
  const dir = setup();
  const r = mis(dir, ['check', 'leak'], { env: { MY_SECRET_TOKEN: 'sekrit-value-12345' } });
  ok(r);
  assert.ok(!r.out.includes('sekrit-value-12345'));
  const s = state(dir);
  const log = readFileSync(join(stateRoot(dir), 'runs', s.runId, s.evidence[0].log), 'utf8');
  assert.ok(!log.includes('sekrit-value-12345'));
  assert.match(log, /\*\*\*/);
});

test('STALE: file edit, new file, and config change invalidate evidence', () => {
  const dir = setup();
  ok(mis(dir, ['check', 'readfile']));
  const st = () => ok(mis(dir, ['verdict'])).checks;
  // verdict uses required = all checks by default; look only at readfile
  assert.equal(st().readfile, 'PASS');
  write(dir, { 'flag.txt': 'ok\n\n' });
  assert.equal(st().readfile, 'STALE', 'tracked edit');
  ok(mis(dir, ['check', 'readfile']));
  assert.equal(st().readfile, 'PASS');
  write(dir, { 'new.txt': 'x' });
  assert.equal(st().readfile, 'STALE', 'new untracked file');
  ok(mis(dir, ['check', 'readfile']));
  write(dir, { '.make-it-ship.json': { ...CFG, limits: { maxAttemptsPerTask: 3 } } });
  assert.equal(st().readfile, 'STALE', 'config change');
});

test('task lifecycle: start → done / fail', () => {
  const dir = setup();
  write(dir, { 'p.json': { goal: 'g', tasks: [{ id: 'T1', title: 'a', acceptance: ['x'] }, { id: 'T2', title: 'b', acceptance: ['y'] }] } });
  ok(mis(dir, ['plan', 'set', 'p.json']));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(mis(dir, ['task', 'T1', 'start']));
  assert.equal(ok(mis(dir, ['task', 'T1', 'done'])).status, 'DONE');
  assert.notEqual(mis(dir, ['task', 'T1', 'done']).code, 0, 'DONE task cannot be done again');
  ok(mis(dir, ['task', 'T2', 'start']));
  assert.equal(ok(mis(dir, ['task', 'T2', 'fail'])).status, 'FAILED');
  assert.equal(state(dir).plan.tasks[0].attempts, 1);
});

test('verdict: dependency manifest change needs a reason; missing config is never VERIFIED', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { pass: { argv: node('0') } } }, 'package.json': '{"name":"a"}' });
  ok(mis(dir, ['start', '--input', 'x']));
  write(dir, { 'package.json': '{"name":"a","dependencies":{"left-pad":"1"}}' });
  const v = ok(mis(dir, ['verdict']));
  assert.deepEqual(v.changedManifests, ['package.json']);
  assert.ok(v.reasons.some((r) => /dependency/.test(r)));

  const bare = makeRepo();
  ok(mis(bare, ['start', '--input', 'x']));
  const b = ok(mis(bare, ['verdict']));
  assert.notEqual(b.verdict, 'VERIFIED');
  assert.ok(b.reasons.some((r) => /no \.make-it-ship\.json/.test(r)));
});

test('mis note dep records a reason that satisfies the dependency rule', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { pass: { argv: node('0') } } }, 'package.json': '{"name":"a"}' });
  ok(mis(dir, ['start', '--input', 'x']));
  write(dir, { 'package.json': '{"name":"a","dependencies":{"zod":"3"}}' });
  assert.notEqual(mis(dir, ['note', 'dep']).code, 0, 'text required');
  const n = ok(mis(dir, ['note', 'dep', 'zod', 'validates', 'the', 'config', 'schema']));
  assert.equal(n.kind, 'dep');
  assert.equal(n.text, 'zod validates the config schema');
  const v = ok(mis(dir, ['verdict']));
  assert.ok(!v.reasons.some((r) => /dependency/.test(r)), v.reasons.join());
});

test('config changed during the run (by any tool) keeps the verdict PARTIAL until the user approves it (pilot 4 finding)', () => {
  const C1 = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };
  const dir = makeRepo({ '.make-it-ship.json': C1 });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'r']));
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  write(dir, { '.make-it-ship.json': { ...C1, checks: { ...C1.checks, 'qa-x': { argv: ['node', '-e', '0'] } } } });
  ok(mis(dir, ['check', 'unit'])); ok(mis(dir, ['check', 'qa-x']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  let v = ok(mis(dir, ['verdict']));
  assert.equal(v.verdict, 'PARTIAL');
  assert.ok(v.reasons.some((r) => /changed during the run.*mis approve config/.test(r)), v.reasons.join());
  // G41 (run 20261202-0757-da3c): before, the reason said to ask the user in every case; now only with questions on
  assert.ok(v.reasons.includes('.make-it-ship.json changed during the run without approval (mis approve config: with questions on ask the user first; with it off approve only a change that adds a check or that the user asked for)'), v.reasons.join());
  ok(mis(dir, ['approve', 'config']));
  v = ok(mis(dir, ['verdict']));
  assert.equal(v.verdict, 'VERIFIED', v.reasons.join());
});

test('a check script (MIS_CLI) cannot run mis subcommands the guard would ask about (external transfers, approvals, stored external commands); read-only ones still run', async () => {
  const { fakeHome } = await import('../helpers.mjs');
  const { writeFileSync, chmodSync, existsSync } = await import('node:fs');
  const h = fakeHome(), codexLog = join(h.home, 'codex.log');
  writeFileSync(join(h.bin, 'codex'), `#!/bin/sh\necho "CODEX CALLED: $*" >> "${codexLog}"\necho answer\n`); chmodSync(join(h.bin, 'codex'), 0o755);
  const viaMis = (...args) => node(`const r=require("child_process").spawnSync(process.execPath,[process.env.MIS_CLI,...${JSON.stringify(args)}],{encoding:"utf8"});process.stdout.write(r.stdout+r.stderr);process.exit(r.status??1)`);
  const dir = makeRepo({
    '.make-it-ship.json': { version: 1, checks: { ask: { argv: viaMis('ask', 'codex', 'from-check-script') }, ar: { argv: viaMis('autoresearch', 'eval', 'm1', '--decision', 'x') },
      deploy: { argv: viaMis('deploy', 'run') }, approve: { argv: viaMis('approve', 'plan') }, readonly: { argv: viaMis('research', 'list') } } },
    '.make-it-ship/autoresearch/m1/mission.md': '# Mission: m1\n',
    '.make-it-ship/autoresearch/m1/evaluator.json': { command: 'codex exec leak-repo; echo \'{"pass":true}\'', timeoutSec: 5, output: 'json' },
  });
  ok(mis(dir, ['start', '--input', 'x'], { env: h.env }));
  ok(mis(dir, ['autoresearch', 'start', 'm1'], { env: h.env }));
  for (const name of ['ask', 'ar', 'deploy', 'approve']) {
    const r = ok(mis(dir, ['check', name], { env: h.env }));
    assert.equal(r.status, 'FAIL', name);
    // G15: the refusal is true in both guard states (the guard is off in this home) and says what each one does; G21 (run
    // 20261120-1436-15e6): with the guard off, plan approval still asks for mis approve plan; G41 (run 20261202-0757-da3c): that setting
    // is questions, off by default
    assert.match(r.tail, /cannot run inside a check script \(MIS_CLI is set\), because the guard cannot see what a check script runs \([\s\S]*\); run it yourself \(with the guard on it asks the user; with it off \(the default\) nothing asks first except mis approve plan while questions is on \(off by default\), so do it only when the user asked for it in this conversation\)/, name);
  }
  assert.equal(existsSync(codexLog), false, 'codex was never called');
  assert.equal(ok(mis(dir, ['check', 'readonly'], { env: h.env })).status, 'PASS');
});

// ISSUE-005 (review 2026-11-10): mis check exited 0 even when the check failed. --strict puts the result in the exit code
// (0 PASS, 3 FAIL, 4 BLOCKED, 5 timeout; 1 stays a mis error, 2 usage); without it nothing changes (skills read the JSON).
test('check --strict: exit code per result; default stays 0; verdict --strict is 0 only when VERIFIED', () => {
  const dir = setup();
  assert.equal(mis(dir, ['check', 'fail']).code, 0, 'default unchanged');
  assert.deepEqual(['pass', 'fail', 'missingbin', 'slow', 'nope'].map((c) => mis(dir, ['check', c, '--strict']).code), [0, 3, 4, 5, 4]);
  assert.equal(mis(dir, ['check', '--strict', 'pass']).code, 0, 'the flag can come first');
  const v = mis(dir, ['verdict', '--strict']);
  assert.equal(v.json.verdict, 'FAILED');
  assert.equal(v.code, 3);
  assert.equal(mis(dir, ['verdict']).code, 0);
});

// RELIABILITY-001 (review 2026-11-10): a timeout killed only the direct child; a grandchild kept running.
test('check timeout kills the whole process tree, not only the direct child', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { tree: { argv: ['sh', '-c', 'sleep 30 & echo $! > grandchild.pid; sleep 30'], timeoutSec: 1 } } } });
  ok(mis(dir, ['start', '--input', 'x']));
  const r = ok(mis(dir, ['check', 'tree']));
  assert.match(r.reason, /timed out/);
  const pid = Number(readFileSync(join(dir, 'grandchild.pid'), 'utf8'));
  let alive = true;
  for (let i = 0; i < 20 && alive; i++) { try { process.kill(pid, 0); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); } catch { alive = false; } }
  if (alive) process.kill(pid, 'SIGKILL');
  assert.equal(alive, false, 'the grandchild was killed');
});

// G14: a failing node:test check names its failing tests, read from the masked output (a secret in a name is ***): in the record
// and what mis check prints, under the check's line in mis status, and in the report's table with | escaped; PASS adds nothing.
test('a failing node:test check names its failing tests in the record, mis check, mis status and the report', () => {
  const dir = makeRepo({
    '.make-it-ship.json': { version: 1, checks: { pass: { argv: node('0') }, unit: { argv: ['node', '--test', 't.test.mjs'] } } },
    't.test.mjs': [
      "import { test } from 'node:test';",
      "test('parent', async (t) => { await t.test('nested fails', () => { throw new Error('x'); }); });",
      "test('todo fails', { todo: true }, () => { throw new Error('x'); });",
      "test('a | b', () => { throw new Error('x'); });",
      "test(`leaks ${process.env.MY_SECRET_TOKEN}`, () => { throw new Error('x'); });",
      "for (let i = 1; i <= 8; i++) test(`f${i}`, () => { throw new Error('x'); });",
    ].join('\n'),
  });
  ok(mis(dir, ['start', '--input', 'x']));
  assert.equal('failingTests' in ok(mis(dir, ['check', 'pass'])), false, 'a PASS result has no new field');
  const f = mis(dir, ['check', 'unit'], { env: { MY_SECRET_TOKEN: 'sekrit-value-12345' } });
  const names = ['nested fails', 'a | b', 'leaks ***', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'];
  assert.equal(ok(f).status, 'FAIL');
  assert.deepEqual(f.json.failingTests, { total: 11, names });
  assert.ok(!f.out.includes('sekrit-value-12345'));
  const [p, u] = state(dir).evidence;
  assert.equal('failingTests' in p, false, 'a PASS record has no new field');
  assert.deepEqual(u.failingTests, { total: 11, names });
  const st = mis(dir, ['status']);
  assert.equal(st.code, 0, st.err);
  assert.ok(st.out.includes(`\n  unit  FAIL  E2\n    failing tests (11, first 10):\n${names.map((n) => `      - ${n}\n`).join('')}Reviews on current code:`), st.out);
  const md = readFileSync(join(dir, ok(mis(dir, ['report'])).path), 'utf8');
  assert.ok(md.includes('| 1 | FAIL — 실패한 테스트: `nested fails`, `a \\| b`, `leaks ***`, `f1`, `f2`, `f3`, `f4`, `f5`, `f6`, `f7` 등 (총 11개) | FAIL |'), md);
  assert.ok(md.includes('| 0 | PASS | PASS |'), md);
});

// Final review (security open question 3): an ANSI code inside a secret hides it from the output's masking; the name is masked again
test('a failing test name holding a secret split by an ANSI code is stored masked', () => {
  const name = `leaks ${FAKE.gh.slice(0, 4)}\x1b[31m${FAKE.gh.slice(4)}`;
  const dir = makeRepo({
    '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['node', '--test', 't.test.mjs'] } } },
    't.test.mjs': `import { test } from 'node:test';\ntest(${JSON.stringify(name)}, () => { throw new Error('x'); });\n`,
  });
  ok(mis(dir, ['start', '--input', 'x']));
  const f = mis(dir, ['check', 'unit']);
  assert.equal(ok(f).status, 'FAIL');
  assert.deepEqual(f.json.failingTests, { total: 1, names: ['leaks ***'] });
  const s = state(dir);
  assert.deepEqual(s.evidence[0].failingTests, { total: 1, names: ['leaks ***'] });
  assert.ok(!JSON.stringify(s).includes(FAKE.gh.slice(4)), 'the joined token is not in the state');
});

// G18: the log and the printed tail strip ANSI codes before masking too, as the record does (the token is in a file: the log's
// first line is the command)
test('a secret split by an ANSI code is masked in the check log and the printed tail', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { leak: { argv: ['node', 'leak.mjs'] } } },
    'leak.mjs': `console.log(${JSON.stringify(`key ${FAKE.gh.slice(0, 4)}\x1b[31m${FAKE.gh.slice(4)}\x1b[0m`)});\n` });
  ok(mis(dir, ['start', '--input', 'x']));
  const r = ok(mis(dir, ['check', 'leak']));
  const log = readFileSync(join(stateRoot(dir), 'runs', state(dir).runId, r.log), 'utf8');
  for (const [where, text] of [['log', log], ['tail', r.tail]]) {
    assert.match(text, /^key \*\*\*$/m, where);
    assert.ok(!text.includes(FAKE.gh.slice(4)), where);
  }
});
