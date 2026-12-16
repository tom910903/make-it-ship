import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, write, mis, git, fakeHome } from '../helpers.mjs';

// G49 (run 20261216-1039-cadc, T12): mis delegate brief|ready|status|providers and mis usage
const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const FAIL_TEST = "import assert from 'node:assert/strict';\nassert.equal(1, 2);\n";
const task = { id: 'T1', title: 'add a', acceptance: ['a works'], files: ['a.mjs', 'a.test.mjs'], design: 'export a', tests: ['a.test.mjs'], testCommand: ['node', 'a.test.mjs'] };
function setup(t = task) {
  const h = fakeHome();
  const dir = makeRepo({ '.make-it-ship.json': CFG, '.gitignore': 'junk/\n' });
  const run = (args, opts = {}) => mis(dir, args, { ...opts, env: { ...h.env, ...opts.env } });
  ok(run(['start', '--input', 'x']));
  ok(run(['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [t, { id: 'T2', title: 'b', acceptance: ['b'], files: ['b.txt'] }] }) }));
  ok(run(['mode', 'set', 'quick', '--reason', 'demo']));
  return { dir, run, h };
}
const withWt = (s) => { const wt = ok(s.run(['worktree', 'add', 'T1'])).path; return wt; };
const delegations = (s) => ok(s.run(['status', '--json'])).state.notes.filter((n) => n.kind === 'delegation');

test('ready refuses a task without design, tests and testCommand, and one without a worktree', () => {
  const s = setup({ id: 'T1', title: 'x', acceptance: ['a'], files: ['a.mjs'] });
  let r = s.run(['delegate', 'ready', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /design.*tests.*testCommand|testCommand/);
  const s2 = setup();
  r = s2.run(['delegate', 'ready', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /worktree/);
  assert.notEqual(s2.run(['delegate', 'ready', 'T9']).code, 0);
});

test('ready refuses a changed path outside tests and a test file that does not exist', () => {
  const s = setup(); const wt = withWt(s);
  let r = s.run(['delegate', 'ready', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /a\.test\.mjs/);
  writeFileSync(join(wt, 'a.test.mjs'), FAIL_TEST); writeFileSync(join(wt, 'a.mjs'), 'x');
  r = s.run(['delegate', 'ready', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /a\.mjs/);
});

test('ready refuses tests that already pass', () => {
  const s = setup(); const wt = withWt(s);
  writeFileSync(join(wt, 'a.test.mjs'), 'process.exit(0);\n');
  const r = s.run(['delegate', 'ready', 'T1']);
  assert.notEqual(r.code, 0); assert.match(r.err, /pass before implementation/);
  assert.equal(delegations(s).length, 0);
});

test('ready commits the failing tests and records the ready note', () => {
  const s = setup(); const wt = withWt(s);
  writeFileSync(join(wt, 'a.test.mjs'), FAIL_TEST); mkdirSync(join(wt, 'junk')); writeFileSync(join(wt, 'junk', 'x'), '1');
  const out = ok(s.run(['delegate', 'ready', 'T1']));
  assert.equal(out.commit, git(wt, 'rev-parse', 'HEAD'));
  assert.equal(git(wt, 'log', '-1', '--format=%s'), 'T1: failing tests (design-first)');
  assert.equal(git(wt, 'status', '--porcelain'), '');
  const [n] = delegations(s);
  assert.equal(n.provider, 'claude'); assert.equal(n.result, 'ready'); assert.equal(n.commit, out.commit);
  assert.equal(n.hashes['a.test.mjs'], git(wt, 'hash-object', 'a.test.mjs'));
  assert.equal(n.exit, 1); assert.deepEqual(n.ignored, ['junk/']);
  assert.equal(s.run(['delegate', 'ready', 'T1']).code, 0, 'a second ready finds nothing changed and records again');
});

test('brief prints the design-first brief', () => {
  const s = setup();
  const r = s.run(['delegate', 'brief', 'T1']);
  assert.equal(r.code, 0, r.err);
  for (const w of ['# Task T1: add a', 'a works', 'export a', '- a.mjs', 'node a.test.mjs', 'STATUS: DONE|BLOCKED']) assert.ok(r.out.includes(w), w);
  assert.notEqual(s.run(['delegate', 'brief', 'T9']).code, 0);
});

test('status, providers and usage print the runner, usage and per-task routes', () => {
  const s = setup();
  const st = ok(s.run(['delegate', 'status']));
  assert.equal(st.runner.active, false);
  assert.deepEqual(st.usage.map((u) => u.provider), ['claude', 'codex', 'gemini']);
  assert.deepEqual(st.tasks.map((t) => [t.id, t.status, t.route.reason, t.ready]), [['T1', 'TODO', 'claude', false], ['T2', 'TODO', 'claude', false]]);
  const lock = join(s.h.state, 'locks'); mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, `delegate-${ok(s.run(['status', '--json'])).state.runId}.lock`), `${process.pid} now\n`);
  assert.equal(ok(s.run(['delegate', 'status'])).runner.active, true);
  writeFileSync(join(s.h.bin, 'codex'), '#!/bin/sh\n', { mode: 0o755 });
  const p = ok(s.run(['delegate', 'providers'], { env: { CODEX_API_KEY: 'k' } }));
  assert.deepEqual(p.connected, ['codex']);
  assert.equal(p.providers.codex.cli, true); assert.equal(p.local.opencode, null);
  assert.deepEqual(Object.keys(ok(s.run(['usage']))), ['claude', 'codex', 'gemini']);
  assert.notEqual(s.run(['delegate', 'bogus']).code, 0);
});

test('providers works outside a git repository', () => {
  const h = fakeHome(), dir = realpathSync(mkdtempSync(join(tmpdir(), 'mis-norepo-')));
  const p = ok(mis(dir, ['delegate', 'providers'], { env: h.env }));
  assert.deepEqual(p.connected, []); assert.equal(p.local.ready, false);
});
