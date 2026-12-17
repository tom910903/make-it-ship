import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectQa } from '../../scripts/lib/qa.mjs';
import { requiredChecks, FLOW_SURFACES } from '../../scripts/lib/config.mjs';

// G51 (run 20261217-0807-8858): detectQa proposes qa-flow (top-level flowCheck) when a flow surface is detected.
const repo = (pkg) => { const d = mkdtempSync(join(tmpdir(), 'qa-flow-')); writeFileSync(join(d, 'package.json'), JSON.stringify(pkg)); return d; };
const withChrome = (fn) => { const old = process.env.MIS_BROWSER; process.env.MIS_BROWSER = process.execPath; try { return fn(); } finally { if (old === undefined) delete process.env.MIS_BROWSER; else process.env.MIS_BROWSER = old; } };

test('FLOW_SURFACES lists the four flow surfaces', () => assert.deepEqual(FLOW_SURFACES, ['web', 'cli', 'ios', 'android']));

test('a web repository gets the qa-flow proposal', () => {
  const d = repo({ dependencies: { react: '1' } });
  try {
    const f = withChrome(() => detectQa(d).flowCheck);
    assert.equal(f.name, 'qa-flow');
    assert.deepEqual(f.check, { name: 'qa-flow', argv: ['node', 'qa/flows.mjs'], timeoutSec: 600 });
    assert.equal(f.needsScript, 'qa/flows.mjs');
    assert.match(f.how, /^Write qa\/flows\.mjs: /);
    assert.match(f.how, /FLOW <id> PASS/);
  } finally { rmSync(d, { recursive: true }); }
});

test('a library-only repository and surfacesOnly get no flowCheck', () => {
  const lib = repo({ name: 'lib' }), web = repo({ dependencies: { react: '1' } });
  try {
    assert.equal(detectQa(lib).flowCheck, undefined);
    assert.equal(withChrome(() => detectQa(web, { surfacesOnly: true }).flowCheck), undefined);
  } finally { rmSync(lib, { recursive: true }); rmSync(web, { recursive: true }); }
});

test('every flow surface blocked gives a blocked flowCheck', () => {
  const d = repo({ dependencies: { react: '1' } }), old = process.env.MIS_BROWSER;
  try {
    process.env.MIS_BROWSER = join(d, 'no-such-browser');
    const r = detectQa(d);
    if (r.profiles[0].check) return; // a real Chrome was found elsewhere on this machine: nothing to block
    assert.equal(r.flowCheck.check, null);
    assert.match(r.flowCheck.blocked, /^web: .+/);
    assert.equal(r.flowCheck.name, 'qa-flow');
  } finally { if (old === undefined) delete process.env.MIS_BROWSER; else process.env.MIS_BROWSER = old; rmSync(d, { recursive: true }); }
});

test('requiredChecks never requires a defined qa-flow by default', () => {
  const checks = { unit: { argv: ['x'] }, 'qa-flow': { argv: ['node', 'qa/flows.mjs'] }, 'qa-web': { argv: ['y'] } };
  assert.deepEqual(requiredChecks({ checks, required: {} }, 'quick'), ['unit', 'qa-web']);
  assert.deepEqual(requiredChecks({ checks, required: {} }, 'standard'), ['unit', 'qa-web']);
  assert.deepEqual(requiredChecks({ checks, required: { standard: ['unit'] } }, 'standard'), ['unit', 'qa-web']);
  assert.deepEqual(requiredChecks({ checks, required: { standard: ['unit'], full: ['unit'] } }, 'full'), ['unit', 'qa-web']);
  assert.deepEqual(requiredChecks({ checks, required: { standard: ['unit', 'qa-flow'] } }, 'standard'), ['unit', 'qa-flow', 'qa-web'], 'an explicit list still counts');
});
