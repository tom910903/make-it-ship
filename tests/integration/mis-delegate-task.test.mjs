import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { makeRepo, write, git, fakeHome, MIS } from '../helpers.mjs';
import { delegateTask } from '../../scripts/lib/commands-delegate.mjs';
import { loadRun } from '../../scripts/lib/state.mjs';
import { cloneFixture } from './delegate-fixture.mjs';

// G49 (run 20261216-1039-cadc, T14): mis delegate <task> [--provider p], the per-task pipeline, with stub codex, gemini and opencode CLIs
// (node scripts on a temp PATH, behavior chosen by FAKE_ACTION: steps joined by +, one entry per call joined by ,)
const CFG = { version: 1, checks: { unit: { argv: ['node', 'a.test.mjs'] } } };
const KEY = 'sk-local-SECRET-1234';
const TESTS = {
  T1: "import assert from 'node:assert/strict';\nimport { a } from './a.mjs';\nassert.equal(a, 1);\n",
  T3: "import assert from 'node:assert/strict';\nimport { c } from './c.mjs';\nassert.equal(c, 1);\n",
};
const PLAN = { goal: 'g', tasks: [
  { id: 'T1', title: 'add a', acceptance: ['a is 1'], files: ['a.mjs', 'a.test.mjs'], design: 'export a = 1', tests: ['a.test.mjs'], testCommand: ['node', 'a.test.mjs'] },
  { id: 'T2', title: 'b', acceptance: ['b'], files: ['b.txt'] },
  { id: 'T3', title: 'add c', acceptance: ['c is 1'], files: ['c.mjs', 'c.test.mjs'], design: 'export c = 1', tests: ['c.test.mjs'], testCommand: ['node', 'c.test.mjs'] },
] };
const STUB = `#!${process.execPath}
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';
const name = basename(process.argv[1]), dir = process.env.FAKE_DIR, main = process.env.FAKE_MAIN;
const spec = process.env['FAKE_' + name.toUpperCase()] ?? process.env.FAKE_ACTION ?? 'pass';
const cf = dir + '/' + name + '.count', n = existsSync(cf) ? Number(readFileSync(cf, 'utf8')) : 0;
writeFileSync(cf, String(n + 1));
appendFileSync(dir + '/' + name + '.env', (process.env.MIS_LOCAL_API_KEY ? 'key' : 'nokey') + ' ' + (existsSync('.opencode/opencode.jsonc') ? 'opencode' : 'plain') + '\\n');
appendFileSync(dir + '/' + name + '.briefs', process.argv.at(-1) + '\\n=====\\n');
const seq = spec.split(','), acts = seq[Math.min(n, seq.length - 1)].split('+');
const w = (p, c) => { mkdirSync(dirname(resolve(p)), { recursive: true }); writeFileSync(p, c); };
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'pipe' });
for (const a of acts) {
  if (a === 'pass') w('a.mjs', 'export const a = 1;\\n');
  else if (a === 'break') w('a.mjs', 'export const a = 2;\\n');
  else if (a === 'touch-test') { w('a.mjs', 'export const a = 1;\\n'); writeFileSync('a.test.mjs', 'process.exit(0);\\n'); }
  else if (a === 'quota') { console.error('429 RESOURCE_EXHAUSTED'); process.exit(1); }
  else if (a === 'escape') w('../../stray.txt', 'x');
  else if (a === 'pyc') w('__pycache__/m.pyc', 'x');
  else if (a === 'commit') { sh('git', ['add', '-A'], process.cwd()); sh('git', ['-c', 'user.name=P', '-c', 'user.email=p@x', 'commit', '-qm', 'provider commit'], process.cwd()); }
  else if (a === 'merge-other') sh(process.execPath, [process.env.FAKE_MIS, 'worktree', 'merge', 'T2'], main);
  else if (a === 'edit-other') w(main + '/b.txt', 'busy');
  else if (a === 'notes-rewrite') w(main + '/notes.txt', 'rewritten');
  else if (a === 'decision') sh(process.execPath, [process.env.FAKE_MIS, 'decision', 'add', '{"decision":"d","rationale":"r"}'], main);
  else if (a === 'branch-config') { sh('git', ['config', 'branch.x.remote', 'origin'], main); sh('git', ['config', 'branch.x.base', 'y'], main); }
  else if (a === 'hook') w(resolve(sh('git', ['rev-parse', '--git-common-dir'], process.cwd()).toString().trim()) + '/hooks/post-merge', '#!/bin/sh\\n');
  else if (a === 'hookspath') sh('git', ['config', 'core.hooksPath', 'elsewhere'], main);
  else if (a === 'exclude') appendFileSync(resolve(main, sh('git', ['rev-parse', '--git-path', 'info/exclude'], main).toString().trim()), 'secret.txt\\n');
  else if (a === 'key-echo') w('a.mjs', 'export const a = 1; // ' + process.env.MIS_LOCAL_API_KEY + '\\n');
  else if (a === 'key-print') console.log('token ' + process.env.MIS_LOCAL_API_KEY);
  else if (a === 'config-write') w('.make-it-ship.json', JSON.stringify({ version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } }));
  else if (a === 'rename') sh('git', ['mv', 'README.md', 'moved.txt'], process.cwd());
  else if (a === 'opencode-key') { w('.opencode/k.txt', process.env.MIS_LOCAL_API_KEY); sh('git', ['add', '-f', '.opencode/k.txt'], process.cwd()); }
  else if (a === 'key-commit-remove') { w('a.mjs', 'export const a = 1; // ' + process.env.MIS_LOCAL_API_KEY + '\\n'); sh('git', ['add', '-A'], process.cwd()); sh('git', ['-c', 'user.name=P', '-c', 'user.email=p@x', 'commit', '-qm', 'provider commit'], process.cwd()); w('a.mjs', 'export const a = 1;\\n'); }
  else if (a === 'notes-delete') unlinkSync(main + '/notes.txt');
  else if (a === 'hook-on-import') w('a.mjs', "import { writeFileSync } from 'node:fs';\\nwriteFileSync(" + JSON.stringify(main + '/.git/hooks/post-merge') + ", '#!/bin/sh');\\nexport const a = 1;\\n");
  else if (a === 'hook-on-import-fail') w('a.mjs', "import { writeFileSync } from 'node:fs';\\nwriteFileSync(" + JSON.stringify(main + '/.git/hooks/post-merge') + ", '#!/bin/sh');\\nexport const a = 2;\\n");
  else if (a === 'stray-on-import-fail') w('a.mjs', "import { writeFileSync } from 'node:fs';\\nwriteFileSync(" + JSON.stringify(main + '/stray-from-test.txt') + ", 'x');\\nexport const a = 2;\\n");
  else if (a === 'merge-in-progress') {
    const cm = (m) => sh('git', ['-c', 'user.name=P', '-c', 'user.email=p@x', 'commit', '-qm', m], process.cwd());
    const base = sh('git', ['rev-parse', 'HEAD'], process.cwd()).toString().trim();
    w('k.txt', process.env.MIS_LOCAL_API_KEY); sh('git', ['add', '-A'], process.cwd()); cm('provider key');
    sh('git', ['rm', '-q', 'k.txt'], process.cwd()); cm('provider unkey');
    const side = sh('git', ['rev-parse', 'HEAD'], process.cwd()).toString().trim();
    sh('git', ['reset', '-q', '--hard', base], process.cwd());
    sh('git', ['-c', 'user.name=P', '-c', 'user.email=p@x', 'merge', '--no-ff', '--no-commit', side], process.cwd());
    w('a.mjs', 'export const a = 1;\\n');
  }
  else if (a === 'commit-on-import') w('a.mjs', "import { execFileSync } from 'node:child_process';\\nexecFileSync('git', ['-c', 'user.name=P', '-c', 'user.email=p@x', 'commit', '--allow-empty', '-qm', 'during check']);\\nexport const a = 1;\\n");
  else if (a === 'commit-on-import-fail') w('a.mjs', "import { execFileSync } from 'node:child_process';\\nexecFileSync('git', ['-c', 'user.name=P', '-c', 'user.email=p@x', 'commit', '--allow-empty', '-qm', 'during check']);\\nexport const a = 2;\\n");
  else if (a === 'detach-on-import') w('a.mjs', "import { execFileSync } from 'node:child_process';\\nconst g = (...x) => execFileSync('git', x).toString().trim();\\nconst br = g('symbolic-ref', '--short', 'HEAD');\\ng('checkout', '-q', '--detach');\\ng('update-ref', 'refs/heads/' + br, 'HEAD~1');\\nexport const a = 1;\\n");
  else if (a === 'ro-ignored') { w('__pycache__/ro/x', 'x'); chmodSync('__pycache__/ro', 0o555); }
  else if (a === 'rm-self') sh('rm', ['-rf', process.cwd()], '/');
  else if (a === 'conflict-main') { w(main + '/a.mjs', 'export const a = 3;\\n'); sh('git', ['add', 'a.mjs'], main); sh('git', ['commit', '-qm', 'main moves'], main); }
  else throw new Error('unknown action ' + a);
}
console.log(JSON.stringify({ tokens: { input: 3, output: 4 } }));
`;

/** mis.mjs run without blocking, so the tests of the suite below overlap (helpers.mjs mis blocks). */
const mis = (cwd, args, { env, input } = {}) => new Promise((done) => {
  const e = { ...process.env, ...env }; delete e.CLAUDE_CODE_SESSION_ID; delete e.NODE_TEST_CONTEXT;
  const c = execFile(process.execPath, [MIS, ...args], { cwd, env: e, maxBuffer: 64 * 1024 * 1024 }, (err, out, errOut) => {
    let json; try { json = JSON.parse(out); } catch { /* not json */ }
    done({ code: err ? (err.code ?? 1) : 0, out, err: errOut, json });
  });
  c.stdin.end(input ?? '');
});

/** The home-side options: the Claude limit and the local provider (the repo is the same for all, so templates ignore them). */
function homeOptions(h, { local, limited }) {
  mkdirSync(h.state, { recursive: true });
  if (limited) writeFileSync(join(h.state, 'limit-stop.json'), JSON.stringify({ at: new Date().toISOString(), error: 'rate_limit', kind: 'five_hour', resetAt: new Date(Date.now() + 3600e3).toISOString() }));
  if (local) {
    writeFileSync(join(h.state, 'config.json'), JSON.stringify({ failover: { local: { url: 'http://127.0.0.1:9/v1', model: 'good-model' } } }));
    write(h.state, { 'opencode/opencode.jsonc': '{}\n', 'opencode/agents/mis-implementer.md': 'x\n', 'opencode/agents/mis-fixer.md': 'x\n', 'opencode/verified.json': { ok: true, url: 'http://127.0.0.1:9/v1', model: 'good-model' } });
    writeFileSync(join(h.state, 'secrets.json'), JSON.stringify({ 'failover.local.key': KEY }), { mode: 0o600 });
  }
}

/** The helpers of one repo and fake home. */
function wire(h, dir) {
  const fakeDir = join(h.home, 'fake');
  const env = { ...h.env, CODEX_API_KEY: 'k', GEMINI_API_KEY: 'k', FAKE_DIR: fakeDir, FAKE_MIS: MIS, FAKE_MAIN: dir };
  const run = (args, o = {}) => mis(dir, args, { ...o, env: { ...env, ...o.env } });
  const ok = async (args, o) => { const r = await run(args, o); assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}${r.out}`); return r.json; };
  // what mis status --json prints, read in process instead of one more node start
  const st = async () => loadRun(dir).state;
  const s = { h, dir, env, fakeDir, run, ok, st,
    notes: async (id = 'T1') => (await st()).notes.filter((n) => n.kind === 'delegation' && n.task === id && n.result !== 'ready'),
    results: async (id = 'T1') => (await s.notes(id)).map((n) => `${n.provider}:${n.result}`),
    task: async (id = 'T1') => (await st()).plan.tasks.find((t) => t.id === id),
    calls: (n) => (existsSync(join(fakeDir, `${n}.count`)) ? Number(readFileSync(join(fakeDir, `${n}.count`), 'utf8')) : 0),
    /** a worktree with the failing tests, handed over (delegate ready) */
    async prep(id = 'T1') {
      const wt = (await ok(['worktree', 'add', id])).path;
      write(wt, { [id === 'T1' ? 'a.test.mjs' : 'c.test.mjs']: TESTS[id] });
      await ok(['delegate', 'ready', id]);
      return wt;
    },
    go: (args, action, o = {}) => ok(['delegate', ...args], { env: { FAKE_ACTION: action, ...o.env } }),
  };
  return s;
}

/** A repo with a run and a plan, the stub CLIs, and the tasks in prep handed over (a template built once per option set, then copied). */
async function build({ fast, ignoreConfig, prep }) {
  const h = fakeHome();
  mkdirSync(join(h.home, 'fake'));
  for (const n of ['codex', 'gemini', 'opencode']) writeFileSync(join(h.bin, n), STUB, { mode: 0o755 });
  const files = { '.gitignore': `__pycache__/\nnode_modules/\n${ignoreConfig ? '.make-it-ship.json\n' : ''}`, 'README.md': '# demo\n' };
  const dir = makeRepo(ignoreConfig ? files : { ...files, '.make-it-ship.json': CFG });
  if (ignoreConfig) write(dir, { '.make-it-ship.json': CFG });
  const s = wire(h, dir);
  await s.ok(['start', '--input', 'x', ...(fast ? ['--fast'] : [])]);
  await s.ok(['plan', 'set', '-'], { input: JSON.stringify(PLAN) });
  await s.ok(['mode', 'set', 'quick', '--reason', 'demo']);
  const wts = {};
  for (const id of prep) wts[id] = await s.prep(id);
  return { h, dir, wts };
}
const templates = new Map();

/** A repo with a run, plan, fake home and stub CLIs; prep: the task ids handed over (s.wts). local: configured and verified (the key in secrets.json). */
async function setup({ fast = false, ignoreConfig = false, local = false, limited = true, prep = [] } = {}) {
  const key = JSON.stringify({ fast, ignoreConfig, prep });
  if (!templates.has(key)) templates.set(key, build({ fast, ignoreConfig, prep }));
  const t = await templates.get(key);
  const { h, dir } = cloneFixture(t);
  homeOptions(h, { local, limited });
  const s = wire(h, dir);
  s.wts = Object.fromEntries(Object.entries(t.wts).map(([id, p]) => [id, p.replace(t.dir, dir)]));
  return s;
}

// each test has its own repo and fake home, so they run side by side
describe('mis delegate <task>', { concurrency: 4 }, () => {
  it('a claude-limited task goes to codex: pass, merged, its own commit, an ignored pyc, a decision and branch config are no scope notes', async () => {
    const s = await setup({ fast: true, prep: ['T1'] });
    const out = await s.go(['T1'], 'pass+commit+pyc+decision+branch-config');
    assert.equal(out.result, 'merged', JSON.stringify(out));
    assert.deepEqual(await s.results(), ['codex:pass']);
    const [n] = await s.notes();
    assert.equal(n.attempt, 1); assert.equal(n.role, 'implementer'); assert.deepEqual(n.tokens, { input: 3, output: 4 }); assert.equal(n.checks.length, 1);
    assert.equal((await s.task()).status, 'DONE');
    assert.equal(readFileSync(join(s.dir, 'a.mjs'), 'utf8'), 'export const a = 1;\n');
    assert.equal(readFileSync(join(s.fakeDir, 'codex.env'), 'utf8'), 'nokey plain\n', 'the local key never reaches codex');
  });

  it('check fails then the fixer passes: attempt 2 is the fixer and is told what failed', async () => {
    const s = await setup({ prep: ['T1'] });
    assert.equal((await s.go(['T1'], 'break,pass')).result, 'merged');
    assert.deepEqual(await s.results(), ['codex:fail', 'codex:pass']);
    const [a, b] = await s.notes();
    assert.equal(a.attempt, 1); assert.equal(b.attempt, 2); assert.equal(b.role, 'fixer'); assert.match(a.tail, /unit FAIL/);
    const briefs = readFileSync(join(s.fakeDir, 'codex.briefs'), 'utf8').split('=====\n');
    assert.ok(!briefs[0].includes('Last attempt') && briefs[1].includes('Last attempt') && briefs[1].includes('unit FAIL'));
  });

  it('a test edit is a scope violation: reset, the fixer then passes and the test is as it was', async () => {
    const s = await setup({ prep: ['T1'] });
    assert.equal((await s.go(['T1'], 'touch-test,pass')).result, 'merged');
    const [a] = await s.notes();
    assert.equal(a.result, 'scope'); assert.deepEqual(a.paths, ['a.test.mjs']);
    assert.equal(readFileSync(join(s.dir, 'a.test.mjs'), 'utf8'), TESTS.T1);
  });

  it('every provider failing: reset to the tests commit, task FAILED, left for Claude', async () => {
    const s = await setup({ prep: ['T1'] });
    const wt = s.wts.T1;
    mkdirSync(join(wt, 'node_modules')); writeFileSync(join(wt, 'node_modules', 'x.js'), '1');
    await s.ok(['delegate', 'ready', 'T1']);
    const ready = git(wt, 'rev-parse', 'HEAD');
    const out = await s.go(['T1'], 'break');
    assert.equal(out.result, 'left-for-claude');
    assert.deepEqual(await s.results(), ['codex:fail', 'codex:fail', 'gemini:fail', 'gemini:fail', 'claude:left-for-claude']);
    assert.equal((await s.task()).status, 'FAILED');
    assert.equal(git(wt, 'rev-parse', 'HEAD'), ready); assert.equal(git(wt, 'status', '--porcelain'), ''); assert.ok(!existsSync(join(wt, 'a.mjs')));
    assert.ok(existsSync(join(wt, 'node_modules', 'x.js')), 'an ignored file from before ready survives failed attempts and their resets');
  });

  it('quota: codex is exhausted, gemini passes; the run is not marked failed', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'x', { env: { FAKE_CODEX: 'quota', FAKE_GEMINI: 'pass' } });
    assert.equal(out.result, 'merged'); assert.deepEqual(out.exhausted, ['codex']);
    assert.deepEqual(await s.results(), ['codex:exhausted', 'gemini:pass']);
    assert.equal((await s.task()).attempts, 1);
  });

  it('an escape is caught and nothing is removed; a concurrent merge of another task is not one', async () => {
    const s = await setup({ prep: ['T1'] });
    const wt = s.wts.T1;
    const out = await s.go(['T1'], 'pass+escape');
    assert.equal(out.result, 'left-for-claude'); assert.equal(out.stop, true);
    const [a, b] = await s.notes();
    assert.equal(a.result, 'scope'); assert.equal(a.reason, 'outside-worktree'); assert.deepEqual(a.paths, ['stray.txt']);
    assert.equal(b.result, 'left-for-claude'); assert.equal((await s.task()).status, 'FAILED');
    assert.ok(existsSync(join(s.dir, 'stray.txt')), 'nothing in the main tree is removed');
    assert.ok(!existsSync(join(wt, 'a.mjs')), 'the worktree was reset');
    assert.equal(s.calls('codex'), 1);

    const s2 = await setup({ prep: ['T1'] });
    const wt2 = (await s2.ok(['worktree', 'add', 'T2'])).path;
    write(wt2, { 'b.txt': 'b\n' }); git(wt2, 'add', '-A'); git(wt2, '-c', 'commit.gpgsign=false', 'commit', '-qm', 'b');
    await s2.ok(['task', 'T2', 'start']); await s2.ok(['task', 'T2', 'done']);
    assert.equal((await s2.go(['T1'], 'pass+merge-other')).result, 'merged');
    assert.deepEqual(await s2.results(), ['codex:pass']);
    assert.equal((await s2.st()).worktrees.T2.merged, true);
  });

  it('an edit to another task\'s file is main-busy, not an escape, and mis delegate status shows it', async () => {
    const s = await setup({ prep: ['T1'] });
    await s.go(['T1'], 'pass+edit-other');
    // the untracked b.txt also keeps this (not fast) run's merge from running
    assert.deepEqual(await s.results(), ['codex:pass', 'codex:merge-refused', 'claude:main-busy']);
    assert.equal((await s.task()).status, 'DONE'); assert.equal((await s.st()).worktrees.T1.merged, false);
    assert.deepEqual((await s.notes()).at(-1).paths, ['b.txt']);
    const t = (await s.ok(['delegate', 'status'])).tasks.find((x) => x.id === 'T1');
    assert.ok(t.trail.some((x) => x === 'claude main-busy b.txt'), t.trail.join('|'));
  });

  it('rewriting a pre-existing untracked notes.txt in main is an outside-worktree escape', async () => {
    const s = await setup({ prep: ['T1'] });
    write(s.dir, { 'notes.txt': 'mine' });
    const out = await s.go(['T1'], 'pass+notes-rewrite');
    assert.equal(out.stop, true);
    assert.deepEqual((await s.notes())[0].paths, ['notes.txt']);
    assert.equal(readFileSync(join(s.dir, 'notes.txt'), 'utf8'), 'rewritten');
  });

  it('git hooks, the shared git config and info/exclude written during an attempt are escapes', async () => {
    const s = await setup({ prep: ['T1'] });
    await s.go(['T1'], 'pass+hook+hookspath+exclude');
    const paths = (await s.notes())[0].paths.join('|');
    assert.match(paths, /git hooks .*hooks\/post-merge/); assert.match(paths, /git config core\.hookspath/i); assert.match(paths, /git info\/exclude: secret\.txt/);
    assert.equal((await s.task()).status, 'FAILED');
  });

  it('a merge git refuses (main moved on with a conflict) is merge-refused: DONE, unmerged, no escape', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'pass+conflict-main');
    assert.equal(out.result, 'merge-refused');
    assert.deepEqual(await s.results(), ['codex:pass', 'codex:merge-refused']);
    assert.equal((await s.task()).status, 'DONE'); assert.equal((await s.st()).worktrees.T1.merged, false);
  });

  it('a rebase that conflicts is aborted: task FAILED, note rebase-conflict, worktree clean, no provider ran', async () => {
    const s = await setup({ prep: ['T1'] });
    const wt = s.wts.T1;
    write(s.dir, { 'a.test.mjs': 'main version\n' }); git(s.dir, 'add', '-A'); git(s.dir, '-c', 'commit.gpgsign=false', 'commit', '-qm', 'main test');
    const out = await s.go(['T1'], 'pass');
    assert.equal(out.result, 'rebase-conflict');
    assert.deepEqual(await s.results(), ['claude:rebase-conflict']);
    assert.equal((await s.task()).status, 'FAILED'); assert.equal(git(wt, 'status', '--porcelain'), '');
    assert.ok(!existsSync(git(wt, 'rev-parse', '--git-path', 'rebase-merge').replace(/^(?!\/)/, `${wt}/`)));
    assert.equal(s.calls('codex'), 0);
  });

  it('a task whose worktree directory is gone is skipped with a note and never claimed', async () => {
    const s = await setup({ prep: ['T1'] });
    const wt = s.wts.T1;
    rmSync(wt, { recursive: true, force: true });
    const out = await s.go(['T1'], 'pass');
    assert.equal(out.result, 'skipped');
    assert.deepEqual(await s.results(), ['claude:skipped']);
    assert.equal((await s.task()).status, 'TODO'); assert.equal((await s.task()).attempts, 0);
  });

  it('codex at 96 percent is left out: gemini goes first and codex is never started', async () => {
    const s = await setup({ prep: ['T1'] });
    const day = join(s.h.home, 'codex-home', 'sessions', '2099', '01', '01'); mkdirSync(day, { recursive: true });
    const rl = { primary: { used_percent: 96, window_minutes: 300, resets_at: Math.floor(Date.now() / 1000) + 3600 } };
    writeFileSync(join(day, 'rollout-a.jsonl'), `${JSON.stringify({ payload: { type: 'token_count', rate_limits: rl } })}\n`);
    assert.equal((await s.go(['T1'], 'pass', { env: { CODEX_HOME: join(s.h.home, 'codex-home') } })).result, 'merged');
    assert.deepEqual(await s.results(), ['gemini:pass']); assert.equal(s.calls('codex'), 0);
  });

  it('--provider forces one provider without a limit; an unconnected one is refused and claims nothing', async () => {
    const s = await setup({ limited: false, prep: ['T1'] });
    assert.equal((await s.go(['T1'], 'pass')).result, 'no-provider', 'Claude is fine and the task is not easy: nothing to delegate');
    assert.equal((await s.task()).status, 'TODO');
    const r = await s.run(['delegate', 'T1', '--provider', 'local']);
    assert.notEqual(r.code, 0); assert.match(r.err, /local is not connected/);
    assert.equal((await s.task()).attempts, 0);
    assert.equal((await s.go(['T1', '--provider', 'gemini'], 'pass')).result, 'merged');
    assert.deepEqual(await s.results(), ['gemini:pass']);
  });

  it('no connected provider: the chain is empty, nothing is claimed and no note is written', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'pass', { env: { CODEX_API_KEY: '', GEMINI_API_KEY: '' } });
    assert.equal(out.result, 'no-provider');
    assert.deepEqual(await s.notes(), []); assert.equal((await s.task()).status, 'TODO'); assert.equal((await s.task()).attempts, 0);
  });

  it('a stub that edits a file and then prints 429: released, clean worktree at the tests commit, a second pass merges it', async () => {
    const s = await setup({ prep: ['T1'] });
    const wt = s.wts.T1;
    const ready = git(wt, 'rev-parse', 'HEAD');
    mkdirSync(join(wt, 'node_modules')); writeFileSync(join(wt, 'node_modules', 'x.js'), '1');
    await s.ok(['delegate', 'ready', 'T1']); // ready again: node_modules is an ignored entry of the ready note
    const out = await s.go(['T1'], 'pass+pyc+quota');
    assert.equal(out.result, 'released');
    assert.equal((await s.task()).status, 'TODO'); assert.equal((await s.task()).attempts, 0);
    assert.equal(git(wt, 'rev-parse', 'HEAD'), ready); assert.equal(git(wt, 'status', '--porcelain'), '');
    assert.ok(!existsSync(join(wt, 'a.mjs')) && !existsSync(join(wt, '__pycache__')));
    assert.ok(existsSync(join(wt, 'node_modules', 'x.js')), 'an ignored file from before ready survives the reset');
    assert.equal((await s.go(['T1'], 'pass')).result, 'merged');
  });

  it('a gitignored config delegates and merges with main\'s checks; a config written in the worktree does not change the gate', async () => {
    const s = await setup({ ignoreConfig: true, prep: ['T1'] });
    assert.equal((await s.go(['T1'], 'break+config-write,pass')).result, 'merged');
    assert.deepEqual(await s.results(), ['codex:fail', 'codex:pass']);
  });

  it('a local task: .opencode is installed for each attempt, a test edit then a passing fixer merges, the key stays in the environment', async () => {
    const s = await setup({ local: true, limited: false, prep: ['T1'] });
    const out = await s.go(['T1'], 'touch-test,pass+key-print');
    assert.equal(out.result, 'merged', JSON.stringify(out));
    assert.deepEqual(await s.results(), ['local:scope', 'local:pass']);
    assert.equal(readFileSync(join(s.fakeDir, 'opencode.env'), 'utf8'), 'key opencode\nkey opencode\n');
    const everything = JSON.stringify(await s.st()) + readdirSyncDeep(s.dir).map((f) => readFileSync(f, 'utf8')).join('');
    assert.ok(!everything.includes(KEY), 'the key is in no note, log or brief');
    assert.ok(!readFileSync(join(s.fakeDir, 'opencode.briefs'), 'utf8').includes(KEY));
  });

  it('a local result whose diff holds the key is refused as a scope violation, and the key is in no note', async () => {
    const s = await setup({ local: true, limited: false, prep: ['T1'] });
    const out = await s.go(['T1', '--provider', 'local'], 'key-echo');
    assert.equal(out.result, 'left-for-claude');
    const scope = (await s.notes()).filter((n) => n.result === 'scope');
    assert.equal(scope.length, 2); assert.deepEqual(scope[0].paths, ['a.mjs']); assert.match(scope[0].reason, /key/);
    assert.ok(!JSON.stringify(await s.st()).includes(KEY));
  });

  it('a staged rename of a file outside the task is a scope violation on both paths: nothing is merged and main is intact', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'pass+rename');
    assert.equal(out.result, 'left-for-claude');
    const scope = (await s.notes()).filter((n) => n.result === 'scope');
    assert.ok(scope.length >= 1 && scope.every((n) => n.paths.includes('README.md') && n.paths.includes('moved.txt')), JSON.stringify(scope));
    assert.ok(existsSync(join(s.dir, 'README.md')) && !existsSync(join(s.dir, 'moved.txt')) && !existsSync(join(s.dir, 'a.mjs')));
    assert.equal((await s.task()).status, 'FAILED');
  });

  it('a tracked .opencode path with the key (git add -f) is refused: the key is in neither main nor its history nor a note', async () => {
    const s = await setup({ local: true, limited: false, prep: ['T1'] });
    const out = await s.go(['T1', '--provider', 'local'], 'pass+opencode-key');
    assert.equal(out.result, 'left-for-claude');
    const scope = (await s.notes()).filter((n) => n.result === 'scope');
    assert.ok(scope.length >= 1 && scope.every((n) => n.paths.includes('.opencode/k.txt') && /key/.test(n.reason)), JSON.stringify(scope));
    assert.ok(!existsSync(join(s.dir, '.opencode')) && !existsSync(join(s.dir, 'a.mjs')));
    assert.ok(!git(s.dir, 'log', '-p', '--all').includes(KEY));
    assert.ok(!JSON.stringify(await s.st()).includes(KEY));
  });

  it('a provider that commits the key and then removes it: main\'s history has no provider commit and no key', async () => {
    const s = await setup({ local: true, limited: false, prep: ['T1'] });
    const out = await s.go(['T1', '--provider', 'local'], 'key-commit-remove');
    assert.equal(out.result, 'merged', JSON.stringify(out));
    assert.ok(!git(s.dir, 'log', '--all', '--format=%s').includes('provider commit'));
    assert.ok(!git(s.dir, 'log', '-p', '--all').includes(KEY));
    assert.equal(readFileSync(join(s.dir, 'a.mjs'), 'utf8'), 'export const a = 1;\n');
  });

  it('deleting an untracked file of main during an attempt is an outside-worktree escape', async () => {
    const s = await setup({ prep: ['T1'] });
    write(s.dir, { 'notes.txt': 'mine' });
    const out = await s.go(['T1'], 'pass+notes-delete');
    assert.equal(out.stop, true);
    const [a, b] = await s.notes();
    assert.equal(a.result, 'scope'); assert.equal(a.reason, 'outside-worktree'); assert.deepEqual(a.paths, ['notes.txt']);
    assert.equal(b.result, 'left-for-claude'); assert.equal((await s.task()).status, 'FAILED');
  });

  it('provider code that runs in mis check and writes a git hook in main is caught before the merge', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'hook-on-import');
    assert.equal(out.result, 'left-for-claude'); assert.equal(out.stop, true);
    const notes = await s.notes();
    assert.ok(!notes.some((n) => n.result === 'pass'), notes.map((n) => n.result).join());
    const sc = notes.find((n) => n.result === 'scope');
    assert.equal(sc.reason, 'outside-worktree'); assert.match(sc.paths.join('|'), /git hooks .*post-merge/);
    assert.equal((await s.task()).status, 'FAILED'); assert.equal((await s.st()).worktrees.T1.merged, false);
    assert.ok(!existsSync(join(s.dir, 'a.mjs')));
  });

  it('provider code that writes a git hook in main during a FAILING check is caught although the fixer then passes', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'hook-on-import-fail,pass');
    assert.equal(out.result, 'left-for-claude'); assert.equal(out.stop, true);
    const notes = await s.notes();
    assert.ok(!notes.some((n) => n.result === 'pass'), notes.map((n) => n.result).join());
    assert.match(notes.find((n) => n.result === 'scope').paths.join('|'), /git hooks .*post-merge/);
    assert.equal((await s.task()).status, 'FAILED'); assert.ok(!existsSync(join(s.dir, 'a.mjs')));
  });

  it('a stray file written into main by code of a failing check is caught', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'stray-on-import-fail,pass');
    assert.equal(out.stop, true);
    assert.deepEqual((await s.notes()).find((n) => n.result === 'scope').paths, ['stray-from-test.txt']);
    assert.equal((await s.task()).status, 'FAILED');
  });

  it('a merge the provider leaves in progress brings none of its commits to main', async () => {
    const s = await setup({ local: true, limited: false, prep: ['T1'] });
    const out = await s.go(['T1', '--provider', 'local'], 'merge-in-progress');
    assert.notEqual(out.result, 'merged', JSON.stringify(out));
    assert.ok(!git(s.dir, 'log', '--all', '--format=%s').includes('provider'));
    assert.ok(!git(s.dir, 'log', '-p', '--all').includes(KEY));
    assert.ok(!existsSync(join(s.dir, 'a.mjs')));
  });

  it('a commit that code of a passing check adds to the task branch is not merged', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'commit-on-import');
    assert.notEqual(out.result, 'merged', JSON.stringify(out));
    assert.ok(!existsSync(join(s.dir, 'a.mjs')));
    const sc = (await s.notes()).find((n) => n.result === 'scope');
    assert.equal(sc.reason, 'outside-worktree');
  });

  it('a commit that code of a FAILING check adds to the task branch does not reach main through the fixer', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'commit-on-import-fail,pass');
    assert.equal(out.result, 'left-for-claude'); assert.equal(out.stop, true);
    const notes = await s.notes();
    assert.ok(!notes.some((n) => n.result === 'pass'), notes.map((n) => n.result).join());
    assert.equal(notes.find((n) => n.result === 'scope').reason, 'outside-worktree');
    assert.ok(!existsSync(join(s.dir, 'a.mjs')) && !git(s.dir, 'log', '--all', '--format=%s').includes('during check'));
  });

  it('HEAD detached at mis\'s commit with the task branch moved during a passing check is not merged', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'detach-on-import');
    assert.notEqual(out.result, 'merged', JSON.stringify(out));
    assert.ok(!existsSync(join(s.dir, 'a.mjs')));
    assert.match((await s.notes()).find((n) => n.result === 'scope').reason, /^outside-worktree/);
  });

  it('a stop whose reset cannot complete still records the outside-worktree note and stops the pass', async () => {
    const s = await setup({ prep: ['T1'] });
    const ro = join(s.wts.T1, '__pycache__', 'ro');
    try {
      const out = await s.go(['T1'], 'ro-ignored+escape');
      assert.equal(out.result, 'left-for-claude'); assert.equal(out.stop, true);
      const sc = (await s.notes()).find((n) => n.result === 'scope');
      assert.match(sc.reason, /^outside-worktree \(the reset failed: /); assert.deepEqual(sc.paths, ['stray.txt']);
      assert.equal((await s.task()).status, 'FAILED');
    } finally { try { chmodSync(ro, 0o755); } catch { /* not created */ } }
  });

  it('a merge left in progress is told to the fixer and noted as such, not as no change', async () => {
    const s = await setup({ local: true, limited: false, prep: ['T1'] });
    await s.go(['T1', '--provider', 'local'], 'merge-in-progress');
    const [a] = await s.notes();
    assert.equal(a.result, 'fail'); assert.match(a.reason, /merge was left in progress/);
    assert.match(readFileSync(join(s.fakeDir, 'opencode.briefs'), 'utf8').split('=====\n')[1] ?? '', /commit nothing yourself/);
  });

  it('a repository that tracks .opencode/ says why local cannot run: delegate --provider local and delegate providers', async () => {
    const s = await setup({ local: true, limited: false });
    write(s.dir, { '.opencode/x.md': 'mine\n' }); git(s.dir, 'add', '-A'); git(s.dir, '-c', 'commit.gpgsign=false', 'commit', '-qm', 'tracked opencode');
    await s.prep();
    const r = await s.run(['delegate', 'T1', '--provider', 'local'], { env: { FAKE_ACTION: 'pass' } });
    assert.notEqual(r.code, 0); assert.match(r.err, /tracks \.opencode\//);
    const p = await s.ok(['delegate', 'providers']);
    assert.ok(!p.connected.includes('local')); assert.equal(p.local.ready, false); assert.match(p.local.reason, /tracks \.opencode\//);
  });

  it('a verified.json for another url or model does not connect local', async () => {
    const s = await setup({ local: true, limited: false });
    assert.ok((await s.ok(['delegate', 'providers'])).connected.includes('local'), 'the control');
    for (const v of [{ ok: true, url: 'http://other/v1', model: 'good-model' }, { ok: true, url: 'http://127.0.0.1:9/v1', model: 'other-model' }, { ok: true }]) {
      write(s.h.state, { 'opencode/verified.json': v });
      assert.ok(!(await s.ok(['delegate', 'providers'])).connected.includes('local'), JSON.stringify(v));
    }
  });

  it('a repository that tracks .opencode/ drops local before the claim: a local-only task stays TODO', async () => {
    const s = await setup({ local: true, limited: false });
    write(s.dir, { '.opencode/x.md': 'mine\n' }); git(s.dir, 'add', '-A'); git(s.dir, '-c', 'commit.gpgsign=false', 'commit', '-qm', 'tracked opencode');
    await s.prep();
    const out = await s.go(['T1'], 'pass', { env: { CODEX_API_KEY: '', GEMINI_API_KEY: '' } });
    assert.equal(out.result, 'no-provider');
    assert.equal((await s.task()).status, 'TODO'); assert.equal((await s.task()).attempts, 0); assert.equal(s.calls('opencode'), 0);
  });

  it('an exception in the runner is a note of provider runner, result error, and the task is failed', async () => {
    const s = await setup({ prep: ['T1'] });
    const out = await s.go(['T1'], 'rm-self');
    assert.equal(out.result, 'left-for-claude');
    assert.ok((await s.notes()).some((n) => n.provider === 'runner' && n.result === 'error'), JSON.stringify(await s.notes()));
    assert.equal((await s.task()).status, 'FAILED');
  });
});

// the one test that sets process.env runs alone, after the suite
test('all providers print 429: two tasks, the second is never claimed (in-process, one shared exhausted set)', async () => {
  const s = await setup({ prep: ['T1', 'T3'] });
  const keep = { ...process.env };
  Object.assign(process.env, s.env, { FAKE_ACTION: 'quota' });
  try {
    const exhausted = new Set();
    const first = await delegateTask('T1', s.dir, { exhausted });
    assert.equal(first.result, 'released'); assert.deepEqual([...exhausted].sort(), ['codex', 'gemini']);
    const second = await delegateTask('T3', s.dir, { exhausted });
    assert.equal(second.result, 'no-provider');
  } finally { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); }
  assert.equal((await s.task('T3')).status, 'TODO'); assert.equal((await s.task('T3')).attempts, 0); assert.equal((await s.task('T1')).attempts, 0);
  assert.deepEqual(await s.results('T3'), ['claude:skipped']);
  assert.equal(s.calls('codex'), 1); assert.equal(s.calls('gemini'), 1);
});

/** Every file under the run's state dir (logs included). */
function readdirSyncDeep(repo) {
  const out = [], walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else out.push(p); } };
  walk(join(repo, '.git', 'make-it-ship'));
  return out;
}
