import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { makeRepo, write, fakeHome, MIS } from '../helpers.mjs';
import { loadRun } from '../../scripts/lib/state.mjs';
import { cloneFixture } from './delegate-fixture.mjs';

// G49 (run 20261216-1039-cadc, T15): mis delegate run [--detach] [--pane %N] and startRunner, with a stub codex CLI (behavior chosen by FAKE_ACTION,
// steps joined by +). The stub is a trimmed copy of the one in mis-delegate-task.test.mjs.
const CFG = { version: 1, checks: { unit: { argv: ['node', 'check.mjs'] } } };
// passes in a worktree (.git is a file); in main (a directory) it fails once a.mjs is merged and MAINFAIL is set: tasks that pass alone, not together
const CHECK = "import { existsSync, statSync } from 'node:fs';\nprocess.exit(process.env.MAINFAIL && statSync('.git').isDirectory() && existsSync('a.mjs') ? 1 : 0);\n";
const TESTS = {
  T1: "import assert from 'node:assert/strict';\nimport { a } from './a.mjs';\nassert.equal(a, 1);\n",
  T3: "import assert from 'node:assert/strict';\nimport { c } from './c.mjs';\nassert.equal(c, 1);\n",
};
const task = (id, f, extra = {}) => ({ id, title: `add ${f}`, acceptance: [`${f} is 1`], files: [`${f}.mjs`, `${f}.test.mjs`], design: `export ${f} = 1`, tests: [`${f}.test.mjs`], testCommand: ['node', `${f}.test.mjs`], ...extra });
const STUB = `#!${process.execPath}
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
for (const a of (process.env.FAKE_ACTION ?? 'pass').split('+')) {
  if (a === 'sleep') for (let i = 0; i < 1500 && !existsSync(process.env.FAKE_RELEASE); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); // held until the test releases it (30 s at most)
  else if (a === 'pass') { if (existsSync('a.test.mjs')) writeFileSync('a.mjs', 'export const a = 1;\\n'); if (existsSync('c.test.mjs')) writeFileSync('c.mjs', 'export const c = 1;\\n'); }
  else if (a === 'ro-stray') { writeFileSync('stray.txt', 'x'); mkdirSync('node_modules/ro', { recursive: true }); writeFileSync('node_modules/ro/x', 'x'); chmodSync('node_modules/ro', 0o555); } // a file outside the task's files, and a read-only dir the reset cannot clean
  else throw new Error('unknown action ' + a);
}
console.log(JSON.stringify({ tokens: { input: 3, output: 4 } }));
`;

/** mis.mjs run without blocking, so the tests below overlap (helpers.mjs mis blocks). */
const mis = (cwd, args, { env, input } = {}) => new Promise((done) => {
  const e = { ...process.env, ...env }; delete e.CLAUDE_CODE_SESSION_ID; delete e.NODE_TEST_CONTEXT;
  const c = execFile(process.execPath, [MIS, ...args], { cwd, env: e, maxBuffer: 64 * 1024 * 1024 }, (err, out, errOut) => {
    let json; try { json = JSON.parse(out); } catch { /* not json */ }
    done({ code: err ? (err.code ?? 1) : 0, out, err: errOut, json });
  });
  c.stdin.end(input ?? '');
});

/** The wiring of one repo and fake home. */
function wire(h, dir, tasks, { connected = true } = {}) {
  const env = { ...h.env, CODEX_API_KEY: connected ? 'k' : '', GEMINI_API_KEY: '', FAKE_RELEASE: join(h.home, 'release') };
  const run = (args, o = {}) => mis(dir, args, { ...o, env: { ...env, ...o.env } });
  const ok = async (args, o) => { const r = await run(args, o); assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}${r.out}`); return r.json; };
  // what mis status --json prints, read in process instead of one more node start
  const st = async () => loadRun(dir).state;
  return { h, dir, run, ok, st, state: (id) => st().then((s) => s.plan.tasks.find((t) => t.id === id).status),
    notes: async (id) => (await st()).notes.filter((n) => n.kind === 'delegation' && n.task === id && n.result !== 'ready').map((n) => `${n.provider}:${n.result}`) };
}

/** A repo with a run, a two-task plan (tasks listed in the order of the plan), a stub codex and both tasks handed over (ready): built once per plan, then copied. */
async function build(tasks) {
  const h = fakeHome();
  writeFileSync(join(h.bin, 'codex'), STUB, { mode: 0o755 });
  const dir = makeRepo({ '.gitignore': 'node_modules/\n', 'README.md': '# demo\n', '.make-it-ship.json': CFG, 'check.mjs': CHECK });
  const s = wire(h, dir, tasks);
  await s.ok(['start', '--input', 'x']);
  await s.ok(['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks }) });
  await s.ok(['mode', 'set', 'quick', '--reason', 'demo']);
  for (const t of tasks) {
    const wt = (await s.ok(['worktree', 'add', t.id])).path;
    write(wt, { [t.tests[0]]: TESTS[t.id] });
    await s.ok(['delegate', 'ready', t.id]);
  }
  return { h, dir };
}
const templates = new Map();

async function setup({ tasks = [task('T1', 'a'), task('T3', 'c')], connected = true, limited = true } = {}) {
  const key = JSON.stringify(tasks);
  if (!templates.has(key)) templates.set(key, build(tasks));
  const { h, dir } = cloneFixture(await templates.get(key));
  mkdirSync(h.state, { recursive: true });
  if (limited) writeFileSync(join(h.state, 'limit-stop.json'), JSON.stringify({ at: new Date().toISOString(), error: 'rate_limit', kind: 'five_hour', resetAt: new Date(Date.now() + 3600e3).toISOString() }));
  return wire(h, dir, tasks, { connected });
}

describe('mis delegate run', { concurrency: 4 }, () => {
  it('works through two dependent tasks in dependency order and runs the main check after the merges', async () => {
    const s = await setup({ tasks: [task('T3', 'c', { dependsOn: ['T1'] }), task('T1', 'a')] });
    const out = await s.ok(['delegate', 'run']);
    assert.deepEqual(out.results.map((r) => `${r.task}:${r.result}`), ['T1:merged', 'T3:merged'], JSON.stringify(out));
    assert.equal(out.merged, true);
    assert.ok(existsSync(join(s.dir, 'a.mjs')) && existsSync(join(s.dir, 'c.mjs')));
    const ev = (await s.st()).evidence.filter((e) => e.check === 'unit');
    assert.ok(ev.length >= 3 && ev.every((e) => e.status === 'PASS'), 'two worktree checks and the main check');
  });

  it('tasks that pass alone but fail together: FAIL evidence in main and no further merge in the pass', async () => {
    const s = await setup();
    const out = await s.ok(['delegate', 'run'], { env: { MAINFAIL: '1' } });
    assert.deepEqual(out.results.map((r) => `${r.task}:${r.result}`), ['T1:merged']);
    assert.match(out.stopped, /unit/);
    assert.equal(await s.state('T3'), 'TODO');
    assert.deepEqual(await s.notes('T3'), []);
    assert.equal((await s.st()).evidence.findLast((e) => e.check === 'unit').status, 'FAIL');
  });

  it('with no provider connected nothing changes (no note, no lock, no log) and it says why', async () => {
    const s = await setup({ connected: false });
    const before = JSON.stringify((await s.st()).notes);
    const out = await s.ok(['delegate', 'run']);
    assert.equal(out.ran, false); assert.match(out.why, /no provider/);
    const det = await s.ok(['delegate', 'run', '--detach']);
    assert.match(det.skipped, /no provider/);
    assert.equal(JSON.stringify((await s.st()).notes), before);
    assert.ok(!existsSync(join(s.h.state, 'locks')) && !existsSync(join(s.h.state, 'logs')));
  });

  it('a task the session claimed first is skipped and the pass goes on with the next one', async () => {
    const s = await setup();
    await s.ok(['task', 'T1', 'start']);
    const out = await s.ok(['delegate', 'run']);
    assert.deepEqual(out.results.map((r) => `${r.task}:${r.result}`), ['T3:merged']);
    assert.equal(await s.state('T1'), 'IN_PROGRESS');
  });

  it('with Claude limited and --pane, mis wait auto is started for that pane', async () => {
    const s = await setup({ limited: true, tasks: [task('T1', 'a')] });
    const out = await s.ok(['delegate', 'run', '--pane', '%99']);
    assert.equal(out.merged, true);
    assert.ok(out.resume?.log && existsSync(out.resume.log));
    assert.match(readFileSync(out.resume.log, 'utf8'), /wait.*auto.*%99/);
  });

  it('--detach starts the runner under a lock with its log in the user home; a second start is skipped; the task still merges', async () => {
    const s = await setup({ tasks: [task('T1', 'a')] });
    const env = { FAKE_ACTION: 'sleep+pass' }; // the stub waits for the release file, so the second start meets the lock
    const first = await s.ok(['delegate', 'run', '--detach'], { env });
    assert.ok(first.started && first.log.startsWith(join(s.h.state, 'logs')) && !first.log.startsWith(s.dir), first.log);
    // G56 (run 20261218-1756-d32c): Before, this waited for the locks folder, which mis detach makes at once, and a second start made after
    // the runner took T1 was skipped as "no ready TODO task" (Linux CI run 50251495617); now it waits for the lock file and for T1 to leave
    // TODO, the order CI met, and startRunner checks the active runner first
    const lock = join(s.h.state, 'locks', `delegate-${(await s.st()).runId}.lock`);
    for (let i = 0; i < 500 && !(existsSync(lock) && (await s.state('T1')) !== 'TODO'); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(existsSync(lock) && (await s.state('T1')) !== 'TODO', 'the runner holds the lock and has taken T1');
    const second = await s.ok(['delegate', 'run', '--detach'], { env });
    assert.equal(second.skipped, 'a runner is active');
    writeFileSync(join(s.h.home, 'release'), '');
    for (let i = 0; i < 1000 && !/mis-detach EXIT=/.test(readFileSync(first.log, 'utf8')); i++) await new Promise((r) => setTimeout(r, 20));
    assert.match(readFileSync(first.log, 'utf8'), /mis-detach EXIT=0/);
    assert.equal(await s.state('T1'), 'DONE');
    assert.equal(readFileSync(join(s.dir, 'a.mjs'), 'utf8'), 'export const a = 1;\n');
  });

  it('--detach run by the session starts the runner with the guard on too', async () => {
    const s = await setup({ tasks: [task('T1', 'a')] });
    writeFileSync(join(s.h.state, 'config.json'), JSON.stringify({ guard: 'on' }));
    const out = await s.ok(['delegate', 'run', '--detach']);
    assert.ok(out.started, JSON.stringify(out));
    for (let i = 0; i < 1000 && !/mis-detach EXIT=/.test(readFileSync(out.log, 'utf8')); i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(await s.state('T1'), 'DONE');
  });

  // G53 (run 20261217-1720-a504): Before, a reset that failed inside refuse() ended the pass with only runner:error; now the scope note names the reset error and the task is left for Claude
  it('a scope refusal whose reset cannot complete still records the scope note and leaves the task for Claude', async () => {
    const s = await setup({ tasks: [task('T1', 'a')] });
    const out = await s.ok(['delegate', 'run'], { env: { FAKE_ACTION: 'ro-stray' } });
    assert.deepEqual(out.results.map((r) => `${r.task}:${r.result}`), ['T1:left-for-claude'], JSON.stringify(out));
    const sc = (await s.st()).notes.find((n) => n.kind === 'delegation' && n.task === 'T1' && n.result === 'scope');
    assert.match(sc.reason, /\(the reset failed: /); assert.deepEqual(sc.paths, ['stray.txt']);
    assert.equal(await s.state('T1'), 'FAILED');
  });
});
