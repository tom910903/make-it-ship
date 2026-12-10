import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeHome, makeRepo, mis } from '../helpers.mjs';
import { validateConfig } from '../../scripts/lib/config.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };

test('init detects npm scripts and proposes a valid config; --write writes it', () => {
  const dir = makeRepo({ 'package.json': { name: 'x', scripts: { test: 'node --test', typecheck: 'tsc --noEmit', lint: 'eslint .' } } });
  const p = ok(mis(dir, ['init']));
  assert.deepEqual(p.config.checks.unit.argv, ['npm', 'test']);
  assert.deepEqual(p.config.checks.typecheck.argv, ['npm', 'run', 'typecheck']);
  assert.deepEqual(p.config.required.quick, ['unit']);
  assert.deepEqual(validateConfig(p.config), []);
  assert.equal(existsSync(join(dir, '.make-it-ship.json')), false, 'proposal only');
  ok(mis(dir, ['init', '--write']));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, '.make-it-ship.json'), 'utf8')), p.config);
  assert.notEqual(mis(dir, ['init', '--write']).code, 0, 'does not overwrite');
});

test('init detects python unittest, pnpm, Makefile; ignores npm placeholder test script', () => {
  const py = makeRepo({ 'tests/test_a.py': 'import unittest\n', 'app.py': '' });
  assert.deepEqual(ok(mis(py, ['init'])).config.checks.unit.argv, ['python3', '-m', 'unittest', 'discover', '-s', 'tests', '-v']);
  const pnpm = makeRepo({ 'package.json': { scripts: { test: 'vitest run' } }, 'pnpm-lock.yaml': '' });
  assert.deepEqual(ok(mis(pnpm, ['init'])).config.checks.unit.argv, ['pnpm', 'test']);
  const mk = makeRepo({ Makefile: 'test:\n\techo ok\n' });
  assert.deepEqual(ok(mis(mk, ['init'])).config.checks.unit.argv, ['make', 'test']);
  const placeholder = makeRepo({ 'package.json': { scripts: { test: 'echo "Error: no test specified" && exit 1' } } });
  const r = ok(mis(placeholder, ['init']));
  assert.equal(r.config, null);
  assert.match(r.message, /no test/i);
});

test('doctor: environment checks and duplicate-plugin warning (warning only)', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['true'] } } } });
  const home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  mkdirSync(join(home, '.claude', 'skills', 'gstack'), { recursive: true });
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'superpowers@superpowers-marketplace': true, 'oh-my-claudecode@omc': true, 'ponytail@ponytail': false, 'other@x': true } }));
  const d = ok(mis(dir, ['doctor'], { env: { HOME: home } }));
  const by = Object.fromEntries(d.checks.map((c) => [c.name, c]));
  assert.equal(by.node.status, 'ok');
  assert.equal(by.git.status, 'ok');
  assert.equal(by.config.status, 'ok');
  assert.equal(by.plugins.status, 'warn');
  assert.match(by.plugins.detail, /superpowers/);
  assert.match(by.plugins.detail, /oh-my-claudecode/);
  assert.match(by.plugins.detail, /gstack/);
  assert.doesNotMatch(by.plugins.detail, /ponytail/);
  assert.equal(d.ok, true, 'warnings do not fail doctor');

  const clean = mkdtempSync(join(tmpdir(), 'mis-home-'));
  const bad = makeRepo({ '.make-it-ship.json': '{"version":1,"checks":{},"x":1}' });
  const d2 = ok(mis(bad, ['doctor'], { env: { HOME: clean } }));
  const by2 = Object.fromEntries(d2.checks.map((c) => [c.name, c]));
  assert.equal(by2.plugins.status, 'ok');
  assert.equal(by2.config.status, 'error');
  assert.equal(d2.ok, false);
});

// O1 (run 20261207-1645-6974): Before, in a repository whose .git/commondir names another repository's git directory mis doctor said git ok
// (or "not inside a git repository" in a git directory with no work tree) and mis status showed the other repository's run; now both name
// the pointer and why the state root is refused
test('O1: mis doctor and mis status show why the state root is refused instead of reporting a repository or none', () => {
  const victim = makeRepo(), dir = makeRepo(), sub2 = join(dir, 'sub2'), common = join(victim, '.git'), { env } = fakeHome();
  ok(mis(victim, ['start', '--input', 'theirs'], { env }));
  writeFileSync(join(dir, '.git', 'commondir'), `${common}\n`);
  mkdirSync(sub2);
  writeFileSync(join(sub2, 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(sub2, 'commondir'), `${common}\n`);
  for (const [cwd, pointer] of [[dir, join(dir, '.git', 'commondir')], [sub2, join(sub2, 'commondir')]]) {
    const reason = `${pointer} points at ${common}, another repository's git directory, so the run state there is not this checkout's: the pointer belongs to another repository; remove or replace it`;
    const d = ok(mis(cwd, ['doctor'], { env })), git = d.checks.find((c) => c.name === 'git');
    assert.deepEqual([git.status, git.detail, d.ok], ['error', reason, false], cwd);
    const st = d.checks.find((c) => c.name === 'state');
    assert.deepEqual([st.status, st.detail.endsWith(`; run state refused: ${reason}`)], ['error', true], cwd);
    const s = mis(cwd, ['status'], { env });
    assert.deepEqual([s.code, s.err], [1, `mis status: ${reason}\n`], cwd);
  }
});

test('G13: doctor\'s guard check is ok with the state (off by default) and the command that changes it, and warns when the guard is on only because config.json is broken or holds another value', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['true'] } } } });
  const h = fakeHome(); // its MIS_STATE_HOME does not exist yet: the default
  const guard = (config) => {
    if (config !== undefined) { mkdirSync(h.state, { recursive: true }); writeFileSync(join(h.state, 'config.json'), config); }
    return ok(mis(dir, ['doctor'], { env: h.env })).checks.find((c) => c.name === 'guard');
  };
  const off = guard();
  assert.equal(off.status, 'ok');
  assert.match(off.detail, /^off \(the default\)[\s\S]*mis setup guard on/);
  for (const c of ['{"style":{"default":"lite"}}', '{"guard":"off"}']) assert.deepEqual(guard(c), off, c);
  const on = guard('{"guard":"on"}');
  assert.equal(on.status, 'ok');
  assert.match(on.detail, /^on\b[\s\S]*mis setup guard off/);
  for (const [c, why] of [['{"guard":true}', /guard is true/], ['{"guard":"ON"}', /guard is "ON"/], ['["off"]', /not a readable JSON object/], ['{"guard":"off"', /not a readable JSON object/]]) {
    const w = guard(c);
    assert.equal(w.status, 'warn', c);
    assert.match(w.detail, /^on\b/, c);
    assert.match(w.detail, why, c);
  }
});

test('G13: doctor session keeps the trace\'s shown field, so an ask the guard did not print reads as not shown', () => {
  const h = fakeHome();
  mkdirSync(h.state, { recursive: true });
  writeFileSync(join(h.state, 'trace.jsonl'), [{ decision: 'ask', shown: false }, { decision: 'ask' }]
    .map((e) => JSON.stringify({ at: '2026-11-18T00:00:00.000Z', cwd: h.home, hook: 'PreToolUse', tool: 'Bash', ...e })).join('\n') + '\n');
  assert.deepEqual(ok(mis(h.home, ['doctor', 'session'], { env: h.env })).recentHooks.map((e) => e.shown), [false, undefined]);
});

// G41 (run 20261202-0757-da3c): the check is questions now (before, plan-approval, on by default): off by default, on for questions "on"
// or a legacy planApproval "on", warned for another value or a broken config.json, as the guard's check warns
test('G21: doctor shows plan approval next to the guard, and its guard entry says nothing asks only when plan approval is off too', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['true'] } } } });
  const h = fakeHome(); // its MIS_STATE_HOME does not exist yet: the defaults
  const p = join(h.state, 'config.json');
  const entries = (config) => {
    if (config !== undefined) { mkdirSync(h.state, { recursive: true }); writeFileSync(join(h.state, 'config.json'), config); }
    const by = Object.fromEntries(ok(mis(dir, ['doctor'], { env: h.env })).checks.map((c) => [c.name, c]));
    assert.equal(by['plan-approval'], undefined, 'the check is named questions');
    return [by.questions, by.guard];
  };
  const [def, defGuard] = entries();
  assert.deepEqual([def.status, defGuard.status], ['ok', 'ok']);
  assert.match(def.detail, /^off \(the default\): [^;]*mis approve plan runs with no question while the guard is off;[\s\S]*mis setup questions on turns it on$/);
  assert.match(defGuard.detail, /^off \(the default\): nothing asks before risky actions, the denies stay; mis setup guard on turns it on/, 'the defaults: nothing asks');
  for (const config of ['{"questions":"on"}', '{"planApproval":"on"}']) {
    const [on, guard] = entries(config);
    assert.deepEqual([on.status, guard.status], ['ok', 'ok'], config);
    assert.match(on.detail, /^on: [^;]*mis approve plan asks even with the guard off; mis setup questions off turns it off$/, config);
    assert.match(guard.detail, /^off \(the default\): [^;]*only mis approve plan asks[\s\S]*mis setup guard on/, config);
    assert.doesNotMatch(guard.detail, /nothing asks/, config);
  }
  const [off, bothOff] = entries('{"planApproval":"off"}');
  assert.match(off.detail, /^off \(the default\): [^;]*mis approve plan runs with no question while the guard is off;[\s\S]*mis setup questions on turns it on$/);
  assert.match(bothOff.detail, /^off \(the default\): nothing asks before risky actions, the denies stay; mis setup guard on turns it on/);
  assert.deepEqual(entries('{"questions":"off"').at(0), { name: 'questions', status: 'warn', detail: `on, because ${p} is not a readable JSON object; fix or remove it` }, 'a broken config.json: on');
  // a value other than on or off counts as on: warned, as the guard's entry warns for its own value
  for (const [config, key, value] of [['{"planApproval":false}', 'planApproval', 'false'], ['{"planApproval":"OFF"}', 'planApproval', '"OFF"'],
    ['{"questions":false}', 'questions', 'false'], ['{"questions":"OFF","planApproval":"off"}', 'questions', '"OFF"']]) {
    const [w] = entries(config);
    assert.equal(w.status, 'warn', config);
    assert.equal(w.detail, `on, because ${key} is ${value} in ${p} and only "on" and "off" count; mis setup questions on|off sets it`, config);
  }
});
