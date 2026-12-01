import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, normalizeConfig, requiredChecks, hashConfigText } from '../../scripts/lib/config.mjs';

const ok = {
  version: 1,
  checks: { unit: { argv: ['npm', 'test'], timeoutSec: 60 }, typecheck: { argv: ['npx', 'tsc'] } },
  required: { quick: ['unit'], standard: ['typecheck', 'unit'] },
  limits: { maxAttemptsPerTask: 2, maxRuntimeMinutes: 120 },
  dependencyManifests: ['package.json'],
};

test('valid config has no errors', () => assert.deepEqual(validateConfig(ok), []));

const bad = [
  ['unknown top-level key', { ...ok, extra: 1 }, /unknown key: extra/],
  ['wrong version', { ...ok, version: 2 }, /version/],
  ['missing checks', { version: 1 }, /checks/],
  ['no checks at all', { version: 1, checks: {} }, /at least one check/],
  ['empty required list', { ...ok, required: { quick: [] } }, /required.quick must list at least one check/],
  ['empty argv', { ...ok, checks: { unit: { argv: [] } } }, /argv/],
  ['non-string argv', { ...ok, checks: { unit: { argv: ['npm', 1] } }, required: {} }, /argv/],
  ['unknown check key', { ...ok, checks: { unit: { argv: ['x'], shell: true } }, required: {} }, /unknown key: checks.unit.shell/],
  ['bad timeout', { ...ok, checks: { unit: { argv: ['x'], timeoutSec: 0 } }, required: {} }, /timeoutSec/],
  ['required names undefined check', { ...ok, required: { quick: ['nope'] } }, /nope/],
  ['unknown required mode', { ...ok, required: { turbo: ['unit'] } }, /unknown key: required.turbo/],
  ['unknown limits key', { ...ok, limits: { tokens: 5 } }, /unknown key: limits.tokens/],
  ['bad threshold', { ...ok, interview: { threshold: 'X' } }, /threshold/],
  ['not an object', [], /object/],
];
for (const [name, cfg, re] of bad) {
  test(`invalid: ${name}`, () => {
    const errs = validateConfig(cfg);
    assert.ok(errs.some((e) => re.test(e)), `expected ${re} in ${JSON.stringify(errs)}`);
  });
}

test('normalize fills defaults', () => {
  const n = normalizeConfig({ version: 1, checks: { unit: { argv: ['x'] } } });
  assert.equal(n.checks.unit.timeoutSec, 600);
  assert.deepEqual(n.limits, { maxAttemptsPerTask: 2, maxRuntimeMinutes: 120 });
  assert.equal(n.interview.threshold, 'HIGH');
  assert.ok(n.dependencyManifests.includes('package.json'));
});

test('requiredChecks per mode, default = all checks', () => {
  assert.deepEqual(requiredChecks(normalizeConfig(ok), 'quick'), ['unit']);
  assert.deepEqual(requiredChecks(normalizeConfig(ok), 'full'), ['typecheck', 'unit']);
  const noReq = normalizeConfig({ version: 1, checks: { a: { argv: ['x'] }, b: { argv: ['y'] } } });
  assert.deepEqual(requiredChecks(noReq, 'quick'), ['a', 'b']);
});

test('config hash changes with content, "none" when absent', () => {
  assert.equal(hashConfigText(null), 'none');
  assert.notEqual(hashConfigText('{"a":1}'), hashConfigText('{"a":2}'));
  assert.match(hashConfigText('{}'), /^[0-9a-f]{64}$/);
});

test('standard/full: every defined qa-* check is required; quick is unaffected', () => {
  const c = normalizeConfig({ version: 1, checks: { unit: { argv: ['x'] }, 'qa-web': { argv: ['y'] }, 'qa-cli': { argv: ['z'] } },
    required: { quick: ['unit'], standard: ['unit'] } });
  assert.deepEqual(requiredChecks(c, 'quick'), ['unit']);
  assert.deepEqual(requiredChecks(c, 'standard'), ['unit', 'qa-web', 'qa-cli']);
  assert.deepEqual(requiredChecks(c, 'full'), ['unit', 'qa-web', 'qa-cli']);
});

// ISSUE-001 (review 2026-11-10): Full read required.standard only, so a check listed under required.full was never required.
test('full: required.full adds to required.standard (Full never verifies less than Standard); without it Full = Standard', () => {
  const c = normalizeConfig({ version: 1, checks: { unit: { argv: ['x'] }, e2e: { argv: ['y'] }, lint: { argv: ['z'] } },
    required: { quick: ['unit'], standard: ['unit', 'lint'], full: ['e2e'] } });
  assert.deepEqual(requiredChecks(c, 'full'), ['unit', 'lint', 'e2e']);
  assert.deepEqual(requiredChecks(c, 'standard'), ['unit', 'lint']);
  const onlyFull = normalizeConfig({ version: 1, checks: { unit: { argv: ['x'] }, e2e: { argv: ['y'] } }, required: { full: ['e2e'] } });
  assert.deepEqual(requiredChecks(onlyFull, 'full'), ['unit', 'e2e'], 'no standard list: Standard is every check, so Full is too');
  assert.deepEqual(requiredChecks(onlyFull, 'standard'), ['unit', 'e2e'], 'standard without a list: every check');
});

// P1, user decision Q1: qa-a11y and qa-layout are required in Standard and Full for a ui: true plan only; Quick never, unless a list names them.
test('qa-a11y and qa-layout: required for a ui plan in Standard and Full; without ui, in Quick or with a list that skips them, not; a list that names them keeps them', () => {
  const checks = { unit: { argv: ['x'] }, 'qa-web': { argv: ['w'] }, 'qa-a11y': { argv: ['a'] }, 'qa-layout': { argv: ['l'] } };
  const noList = normalizeConfig({ version: 1, checks });
  for (const ui of [false, true]) assert.deepEqual(requiredChecks(noList, 'quick', ui), ['unit', 'qa-web'], `quick, ui ${ui}: every check but these two`);
  const std = normalizeConfig({ version: 1, checks, required: { standard: ['unit'] } });
  for (const c of [noList, std]) for (const mode of ['standard', 'full']) {
    assert.deepEqual(requiredChecks(c, mode), ['unit', 'qa-web'], `${mode} without ui`);
    assert.deepEqual(requiredChecks(c, mode, true), ['unit', 'qa-web', 'qa-a11y', 'qa-layout'], `${mode} with ui`);
  }
  assert.deepEqual(requiredChecks(normalizeConfig({ version: 1, checks, required: { quick: ['unit', 'qa-a11y'] } }), 'quick'), ['unit', 'qa-a11y'], 'required.quick names one');
  const named = normalizeConfig({ version: 1, checks, required: { standard: ['unit', 'qa-a11y', 'qa-layout'] } });
  for (const mode of ['standard', 'full']) assert.deepEqual(requiredChecks(named, mode), ['unit', 'qa-a11y', 'qa-layout', 'qa-web'], `${mode}: required.standard names them`);
  const full = normalizeConfig({ version: 1, checks, required: { standard: ['unit'], full: ['qa-a11y', 'qa-layout'] } });
  assert.deepEqual(requiredChecks(full, 'full'), ['unit', 'qa-a11y', 'qa-layout', 'qa-web'], 'required.full names them');
  assert.deepEqual(requiredChecks(full, 'standard'), ['unit', 'qa-web'], 'Standard does not read required.full');
});

// G29 (run 20261126-1452-c604): required check names are looked up by own key. Before, a required check named toString, constructor or
// __proto__ counted as defined, so such a .make-it-ship.json was valid; now it is reported like any undefined check.
test('G29: a required check named toString, constructor or __proto__ is reported like an undefined one', () => {
  const errs = (name) => validateConfig({ ...ok, required: { quick: [name] } });
  assert.deepEqual(errs('nosuch'), ['required.quick: check "nosuch" is not defined']);
  for (const name of ['toString', 'constructor', '__proto__']) assert.deepEqual(errs(name).map((e) => e.replaceAll(name, 'nosuch')), errs('nosuch'), name);
});

// G29, critic round 2 (run 20261126-1452-c604): the own-key check keeps the value check, so a defined name whose check is null keeps both errors
test('G29: a required check whose definition is null keeps both errors (must be an object, is not defined)', () => {
  assert.deepEqual(validateConfig({ version: 1, checks: { unit: null }, required: { standard: ['unit'] } }),
    ['checks.unit must be an object', 'required.standard: check "unit" is not defined']);
});

// G3 (run 20261201-1556-f925), criterion 7: Before, a defined qa-3d-* check was required in Standard and Full like any qa-* check, and a
// required list made one required; now only a "3d": true plan's checks map does, for the names it marks run, defined or not.
const CHECKS_3D = ['qa-3d-drawn', 'qa-3d-motion', 'qa-3d-fallback', 'qa-3d-budget', 'qa-3d-model', 'qa-3d-input', 'qa-3d-game', 'qa-3d-fps'];
test('G3: THREE_D_CHECKS lists the eight 3D checks; defined, or named in a required list, none is required without a 3D plan, in any mode, with or without ui', async () => {
  const { THREE_D_CHECKS } = await import('../../scripts/lib/config.mjs'); // read here: before G3 there is no such export
  assert.deepEqual(THREE_D_CHECKS, CHECKS_3D);
  const checks = { unit: { argv: ['x'] }, 'qa-web': { argv: ['w'] }, 'qa-a11y': { argv: ['a'] }, ...Object.fromEntries(CHECKS_3D.map((n) => [n, { argv: [n] }])) };
  const noList = normalizeConfig({ version: 1, checks });
  const named = normalizeConfig({ version: 1, checks, required: { quick: ['unit', 'qa-3d-drawn'], standard: ['unit', 'qa-3d-drawn', 'qa-3d-fps'], full: ['qa-3d-model'] } });
  for (const ui of [false, true]) {
    assert.deepEqual(requiredChecks(noList, 'quick', ui), ['unit', 'qa-web'], `quick, ui ${ui}, no list`);
    assert.deepEqual(requiredChecks(named, 'quick', ui), ['unit'], `quick, ui ${ui}, required.quick names qa-3d-drawn`);
    for (const mode of ['standard', 'full']) {
      const want = ui ? ['unit', 'qa-web', 'qa-a11y'] : ['unit', 'qa-web'];
      assert.deepEqual(requiredChecks(noList, mode, ui), want, `${mode}, ui ${ui}, no list`);
      assert.deepEqual(requiredChecks(named, mode, ui), want, `${mode}, ui ${ui}, required lists name qa-3d-drawn, qa-3d-fps and qa-3d-model`);
    }
  }
});

test('G3: with a "3d": true plan\'s checks map the names it marks run are required, defined or not, once each; blocked and n/a ones are not, also when defined and listed', () => {
  const map = { 'qa-3d-drawn': 'run', 'qa-3d-motion': 'run', 'qa-3d-fallback': 'blocked: WebGL cannot be turned off here', 'qa-3d-budget': 'run', 'qa-3d-model': 'run',
    'qa-3d-input': 'n/a: the lamp only turns by itself', 'qa-3d-game': 'n/a: not a game', 'qa-3d-fps': 'blocked: no device' };
  const c = normalizeConfig({ version: 1, checks: { unit: { argv: ['x'] }, 'qa-web': { argv: ['w'] }, 'qa-3d-drawn': { argv: ['d'] }, 'qa-3d-fps': { argv: ['f'] } },
    required: { standard: ['unit', 'qa-3d-drawn', 'qa-3d-fps'] } });
  for (const mode of ['quick', 'standard', 'full']) for (const ui of [false, true]) {
    assert.deepEqual(requiredChecks(c, mode, ui, map), ['unit', 'qa-web', 'qa-3d-drawn', 'qa-3d-motion', 'qa-3d-budget', 'qa-3d-model'], `${mode}, ui ${ui}`);
  }
});
