import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { makeRepo, write, fakeHome, MIS } from '../helpers.mjs';

// G49 (run 20261216-1039-cadc, T16): StopFailure(rate_limit) and the Stop hook's 95 percent trigger start the runner (startRunner).
// Fixtures are a trimmed copy of tests/integration/mis-delegate-run.test.mjs (stub codex, one ready task).
const HOOKS = join(dirname(MIS), 'hooks.mjs');
const CFG = { version: 1, checks: { unit: { argv: ['node', 'check.mjs'] } } };
const TEST = "import assert from 'node:assert/strict';\nimport { a } from './a.mjs';\nassert.equal(a, 1);\n";
const STUB = `#!${process.execPath}
import { existsSync, writeFileSync } from 'node:fs';
for (const a of (process.env.FAKE_ACTION ?? 'pass').split('+')) {
  if (a === 'sleep') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
  else if (existsSync('a.test.mjs')) writeFileSync('a.mjs', 'export const a = 1;\\n');
}
console.log(JSON.stringify({ tokens: { input: 3, output: 4 } }));
`;
const run = (file, args, { cwd, env, input = '' }) => new Promise((done) => {
  const e = { ...process.env, ...env }; delete e.CLAUDE_CODE_SESSION_ID; delete e.NODE_TEST_CONTEXT; delete e.TMUX_PANE;
  const t0 = Date.now();
  const c = execFile(process.execPath, [file, ...args], { cwd, env: e }, (err, out, errOut) => {
    let json; try { json = JSON.parse(out); } catch { /* not json */ }
    done({ code: err ? 1 : 0, out, err: errOut, json, ms: Date.now() - t0 });
  });
  c.stdin.end(input);
});

async function setup({ connected = true, guard = false, pct = null } = {}) {
  const h = fakeHome();
  writeFileSync(join(h.bin, 'codex'), STUB, { mode: 0o755 });
  const dir = makeRepo({ '.gitignore': 'node_modules/\n', 'README.md': '# demo\n', '.make-it-ship.json': CFG, 'check.mjs': 'process.exit(0);\n' });
  mkdirSync(h.state, { recursive: true });
  writeFileSync(join(h.state, 'config.json'), JSON.stringify({ guard: guard ? 'on' : 'off' }));
  if (pct) writeFileSync(join(h.state, 'statusline-last.json'), JSON.stringify({ rate_limits: { five_hour: { used_percentage: pct, resets_at: Math.floor(Date.now() / 1000) + 3600 } } }));
  const env = { ...h.env, CODEX_API_KEY: connected ? 'k' : '', GEMINI_API_KEY: '' };
  const mis = async (args, o = {}) => { const r = await run(MIS, args, { cwd: dir, ...o, env: { ...env, ...o.env } }); assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}${r.out}`); return r.json; };
  await mis(['start', '--input', 'x']);
  await mis(['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 'add a', acceptance: ['a is 1'], files: ['a.mjs', 'a.test.mjs'], design: 'export a = 1', tests: ['a.test.mjs'], testCommand: ['node', 'a.test.mjs'] }] }) });
  await mis(['mode', 'set', 'quick', '--reason', 'demo']);
  write((await mis(['worktree', 'add', 'T1'])).path, { 'a.test.mjs': TEST });
  await mis(['delegate', 'ready', 'T1']);
  const hook = (event, input = {}, o = {}) => run(HOOKS, [event], { cwd: dir, ...o, env: { ...env, ...o.env }, input: JSON.stringify({ cwd: dir, session_id: 'S', ...input }) });
  const status = async () => (await mis(['status', '--json'])).state;
  const logs = join(h.state, 'logs');
  const wait = async (f) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); };
  const finished = () => existsSync(logs) && readdirSync(logs).some((n) => /mis-detach EXIT=/.test(readFileSync(join(logs, n), 'utf8')));
  return { h, dir, hook, status, logs, wait, finished };
}
const merged = async (s) => (await s.status()).plan.tasks.find((t) => t.id === 'T1').status === 'DONE';

describe('failover hooks', { concurrency: 4 }, () => {
  it('StopFailure rate_limit records the stop and starts the runner, which merges the task', async () => {
    const s = await setup();
    const r = await s.hook('StopFailure', { error: 'rate_limit', last_assistant_message: 'API Error: 429 rate limit' });
    assert.ok(r.ms < 5000, `${r.ms} ms`);
    assert.ok(existsSync(join(s.h.state, 'limit-stop.json')));
    await s.wait(s.finished);
    assert.ok(s.finished() && await merged(s));
  });

  it('StopFailure with another error does nothing', async () => {
    const s = await setup();
    await s.hook('StopFailure', { error: 'server_error' });
    assert.ok(!existsSync(s.logs) && !existsSync(join(s.h.state, 'limit-stop.json')));
  });

  it('the Stop hook at 96 percent starts the runner once; a second trigger is skipped', async () => {
    const s = await setup({ pct: 96 });
    const env = { FAKE_ACTION: 'sleep+pass' };
    const a = await s.hook('Stop', {}, { env }), b = await s.hook('Stop', {}, { env });
    assert.ok(a.ms < 5000 && b.ms < 5000);
    await s.wait(s.finished);
    assert.ok(await merged(s));
    const logs = readdirSync(s.logs);
    assert.equal(logs.length, 1);
    assert.equal(readFileSync(join(s.logs, logs[0]), 'utf8').match(/mis-detach EXIT=/g).length, 1);
  });

  it('the Stop hook starts the runner when the last message shows the limit', async () => {
    const s = await setup();
    await s.hook('Stop', { last_assistant_message: "You've hit your limit · resets 11pm (UTC)" });
    await s.wait(s.finished);
    assert.ok(await merged(s));
  });

  it('the Stop hook ignores a long answer that only mentions a limit reset', async () => {
    const s = await setup();
    await s.hook('Stop', { last_assistant_message: `Notes on quotas.\n${'x'.repeat(400)}\nthe rate limit resets at 3pm` });
    assert.ok(!existsSync(join(s.h.state, 'limit-stop.json')) && !existsSync(s.logs));
  });

  it('with the guard on nothing starts and the Stop hook says what to run', async () => {
    const s = await setup({ guard: true, pct: 96 });
    const r = await s.hook('Stop');
    assert.match(r.json?.systemMessage ?? '', /mis delegate run --detach/);
    assert.ok(!existsSync(s.logs));
  });

  it('with no provider, StopFailure and a 96 percent Stop leave no log, lock or note and Stop prints nothing', async () => {
    const s = await setup({ connected: false, pct: 96 });
    const before = JSON.stringify((await s.status()).notes);
    await s.hook('StopFailure', { error: 'rate_limit' });
    const r = await s.hook('Stop');
    assert.equal(r.out, '');
    assert.ok(!existsSync(s.logs) && !existsSync(join(s.h.state, 'locks')));
    assert.equal(JSON.stringify((await s.status()).notes), before);
  });
});
