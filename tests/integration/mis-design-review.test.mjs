// G51 (run 20261217-0807-8858): a ui Standard or Full run needs a design review that cites a screenshot (and DESIGN.md when there is one).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, mis, write, passingReview } from '../helpers.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const no = (r, re) => { assert.notEqual(r.code, 0, `expected failure, got: ${r.out}`); assert.match(r.err, re); };
const PASS = { argv: ['node', '-e', 'console.log("FLOW home PASS")'] };
const CFG = { version: 1, checks: { unit: PASS, 'qa-flow': PASS, 'qa-a11y': PASS, 'qa-layout': PASS } };
const NOTE = 'BRIEF: a lamp that turns\nSTACK: html: plain\n3D: none\n';
const CRITIC = 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nThe plan covers its criteria.\n';
const PLAN = { goal: 'g', ui: true, '3d': false, '3dReason': 'flat screens', flows: ['home (cli): open the home screen'], tasks: [{ id: 'T1', title: 't', acceptance: ['home shows'] }] };
// names a changed file (app.js) and no repository file otherwise, since passingReview would cite every .png and DESIGN.md itself
const design = (extra = '') => `VERDICT: SHIP\nBLOCKING: 0\nMAJOR: 0\n\nReviewed app.js: the home screen follows the chosen variant. ${extra}\n`;

/** A ui run in `mode`, code done and checked, spec and quality reviews in: only the design review is open. */
function run(mode, files = {}) {
  const dir = makeRepo({ '.make-it-ship.json': CFG, ...files });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify(PLAN) }));
  ok(mis(dir, ['mode', 'set', mode, '--reason', 'r']));
  if (mode !== 'quick') {
    ok(mis(dir, ['review', 'add', 'plan-critic', '-'], { input: CRITIC }));
    ok(mis(dir, ['note', 'design', '-'], { input: NOTE }));
    ok(mis(dir, ['approve', 'plan']));
  }
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  write(dir, { 'app.js': 'export {};\n', 'docs/a.png': 'x' });
  for (const c of ['unit', 'qa-flow', 'qa-a11y', 'qa-layout']) ok(mis(dir, ['check', c]));
  for (const k of ['spec', 'quality']) ok(mis(dir, ['review', 'add', k, '-'], { input: passingReview(dir) }));
  return dir;
}

test('a ui Standard run without a design review is PARTIAL, with a design review citing a screenshot it is VERIFIED', () => {
  const dir = run('standard');
  const v = ok(mis(dir, ['verdict']));
  assert.equal(v.verdict, 'PARTIAL');
  assert.ok(v.reasons.includes('design review missing for current code'), v.reasons.join());
  ok(mis(dir, ['review', 'add', 'design', '-'], { input: design('docs/a.png') }));
  assert.equal(ok(mis(dir, ['verdict'])).verdict, 'VERIFIED');
});

test('a passing design review is refused unless it cites an existing .png inside the repository (and DESIGN.md when there is one); the refusal says what is missing', () => {
  const dir = run('standard', { 'DESIGN.md': '# tokens\n' });
  no(mis(dir, ['review', 'add', 'design', '-'], { input: design() }), /\.png screenshot.*DESIGN\.md/s);
  no(mis(dir, ['review', 'add', 'design', '-'], { input: design('docs/gone.png DESIGN.md') }), /\.png screenshot/);
  no(mis(dir, ['review', 'add', 'design', '-'], { input: design('/etc/shot.png ../x.png DESIGN.md') }), /\.png screenshot/);
  no(mis(dir, ['review', 'add', 'design', '-'], { input: design('docs/a.png') }), /^(?!.*\.png screenshot).*DESIGN\.md/s);
  ok(mis(dir, ['review', 'add', 'design', '-'], { input: design('./docs/a.png and DESIGN.md') }));
  ok(mis(dir, ['review', 'add', 'design', '-'], { input: design('**docs/a.png** and DESIGN.md') })); // markdown bold around the path
});

test('a blocking design review needs no screenshot and gives FAILED; a quick ui run needs no design review', () => {
  const dir = run('standard');
  ok(mis(dir, ['review', 'add', 'design', '-'], { input: 'VERDICT: FIX-FIRST\nBLOCKING: 1\nMAJOR: 0\n\nThe main action is cut off.\n' }));
  const v = ok(mis(dir, ['verdict']));
  assert.equal(v.verdict, 'FAILED');
  assert.ok(v.reasons.includes('design review has 1 blocking issue(s)'), v.reasons.join());
  const quick = run('quick');
  const q = ok(mis(quick, ['verdict']));
  assert.equal(q.verdict, 'VERIFIED', q.reasons.join());
  assert.ok(!('qa-flow' in q.checks));
});
