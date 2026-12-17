import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, write, mis, MIS } from '../helpers.mjs';
import { loadRun, readEvents, stateRoot } from '../../scripts/lib/state.mjs';

const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', 'process.exit(0)'] } } };
const PLAN = {
  goal: 'Add a greet() function', constraints: ['no new deps'],
  tasks: [{ id: 'T1', title: 'greet', acceptance: ['greet("a") returns "hi a"'] }],
};
// G3 (run 20261201-1556-f925): a plan with screens records its 3D decision, so the ui fixtures say "3d": false with a reason.
const UI_PLAN = { ...PLAN, ui: true, '3d': false, '3dReason': 'a settings form gains nothing from 3D', flows: ['settings (web): open the form, change a value, save'] }; // G51: a ui plan names its flows
const CRITIC_OK = 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nLooks fine.\n';
const CRITIC_BAD = 'VERDICT: REVISE\nBLOCKING: 1\nMAJOR: 0\n\nMissing tests.\n';

function setup(plan = PLAN) {
  const dir = makeRepo({ '.make-it-ship.json': CFG, 'req.md': '# Requirements\nAdd greet\n' });
  write(dir, { 'plan.json': plan, 'critic-ok.md': CRITIC_OK, 'critic-bad.md': CRITIC_BAD });
  return dir;
}
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const no = (r, re) => { assert.notEqual(r.code, 0, `expected failure, got: ${r.out}`); assert.match(r.err, re); };
const state = (dir) => ok(mis(dir, ['status', '--json'])).state;

test('start: text and file inputs', () => {
  const dir = setup();
  const a = ok(mis(dir, ['start', '--input', 'add a greet function']));
  assert.match(a.runId, /^\d{8}-\d{4}-[0-9a-f]{4}$/);
  assert.equal(state(dir).input.kind, 'text');
  no(mis(dir, ['start', '--input', 'again']), /active run/);
  ok(mis(dir, ['cancel']));
  ok(mis(dir, ['start', '--input', 'req.md']));
  const s = state(dir);
  assert.equal(s.input.kind, 'file');
  assert.equal(s.input.ref, 'req.md');
  assert.match(s.input.sha256, /^[0-9a-f]{64}$/);
  assert.match(s.baseCommit, /^[0-9a-f]{40}$/);
  assert.equal(s.state, 'PLANNING');
});

test('commands without a run fail clearly', () => {
  no(mis(setup(), ['plan', 'set', 'plan.json']), /no active run/);
});

// mis.mjs looks commands up by own key: a name every object inherits is an unknown command, not a function to run
test('mis toString, constructor and __proto__ exit 2 with the usage line, like any unknown command', () => {
  const dir = setup(), unknown = mis(dir, ['nosuch']);
  assert.equal(unknown.code, 2); assert.match(unknown.err, /^usage: mis </);
  for (const name of ['toString', 'constructor', '__proto__']) {
    const r = mis(dir, [name]);
    assert.deepEqual([r.code, r.out, r.err], [unknown.code, unknown.out, unknown.err], name);
  }
});

// G29 (run 20261126-1452-c604): mis interview add looks the impact up by own key. Before, toString, constructor and __proto__ were stored
// as impacts (exit 0); now each is refused like an unknown impact.
test('G29: mis interview add with impact toString, constructor or __proto__ is refused like an unknown impact and stores nothing', () => {
  const dir = setup();
  ok(mis(dir, ['start', '--input', 'x']));
  const add = (impact) => mis(dir, ['interview', 'add', JSON.stringify({ question: 'Which locale?', impact })]);
  const unknown = add('nosuch');
  assert.equal(unknown.code, 1); assert.match(unknown.err, /needs "impact": HIGH\|MED\|LOW/);
  for (const name of ['toString', 'constructor', '__proto__']) {
    const r = add(name);
    assert.deepEqual([r.code, r.out.replaceAll(name, 'nosuch'), r.err.replaceAll(name, 'nosuch')], [unknown.code, unknown.out, unknown.err], name);
  }
  assert.deepEqual(state(dir).interview, []);
});

test('plan set: schema errors are reported, valid plan stored', () => {
  const dir = setup();
  ok(mis(dir, ['start', '--input', 'x']));
  const bad = [
    [{ ...PLAN, goal: '' }, /goal/],
    [{ ...PLAN, extra: 1 }, /unknown key: extra/],
    [{ ...PLAN, tasks: [{ id: 'T1', title: 't', acceptance: [] }] }, /acceptance/],
    [{ ...PLAN, tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }, { id: 'T1', title: 'u', acceptance: ['b'] }] }, /duplicate task id T1/],
    [{ ...PLAN, riskFlags: ['weather'] }, /riskFlags/],
    [{ ...PLAN, riskFlags: ['hardware'] }, /riskFlags/], // removed by user decision 2026-10-21
  ];
  for (const [p, re] of bad) {
    write(dir, { 'p.json': p });
    no(mis(dir, ['plan', 'set', 'p.json']), re);
  }
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  const s = state(dir);
  assert.equal(s.plan.tasks[0].status, 'TODO');
  assert.match(s.planHash, /^[0-9a-f]{64}$/);
});

test('mode set: reason required, risk flags forbid quick and auto-raise', () => {
  const dir = setup();
  ok(mis(dir, ['start', '--input', 'x']));
  no(mis(dir, ['mode', 'set', 'quick']), /--reason/);
  no(mis(dir, ['mode', 'set', 'turbo', '--reason', 'r']), /quick\|standard\|full/);
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'one-line change']));
  write(dir, { 'risky.json': { ...PLAN, riskFlags: ['auth'] } });
  ok(mis(dir, ['plan', 'set', 'risky.json']));
  let s = state(dir);
  assert.equal(s.mode, 'standard', 'risk raises quick to standard');
  assert.ok(s.modeReasons.some((r) => /auth/.test(r)));
  no(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']), /risk flags/);
  ok(mis(dir, ['mode', 'set', 'full', '--reason', 'bigger']));
  s = state(dir);
  assert.equal(s.mode, 'full');
  assert.equal(s.state, 'AWAITING_APPROVAL');
});

test('approve plan: gated by HIGH ambiguity and plan critic bound to current plan', () => {
  const dir = setup();
  ok(mis(dir, ['start', '--input', 'x']));
  no(mis(dir, ['approve', 'plan']), /no plan/);
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  no(mis(dir, ['approve', 'plan']), /mode/);
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
  ok(mis(dir, ['interview', 'add', JSON.stringify({ question: 'Which locale?', impact: 'HIGH' })]));
  ok(mis(dir, ['interview', 'add', JSON.stringify({ question: 'Color?', impact: 'LOW' })]));
  no(mis(dir, ['approve', 'plan']), /plan-critic/);
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-bad.md']));
  no(mis(dir, ['approve', 'plan']), /blocking/);
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  no(mis(dir, ['approve', 'plan']), /Q1/);
  no(mis(dir, ['interview', 'resolve', 'Q9', 'x']), /Q9/);
  ok(mis(dir, ['interview', 'resolve', 'Q1', 'en-US only']));
  // plan changes after critique → critique is stale
  write(dir, { 'plan2.json': { ...PLAN, goal: 'Add greet and wave' } });
  ok(mis(dir, ['plan', 'set', 'plan2.json']));
  no(mis(dir, ['approve', 'plan']), /plan-critic/);
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  const a = ok(mis(dir, ['approve', 'plan']));
  assert.equal(a.state, 'EXECUTING');
  const s = state(dir);
  assert.equal(s.approvals[0].action, 'plan');
  assert.match(s.approvals[0].treeHash, /^[0-9a-f]{40}$/);
  assert.equal(s.approvals[0].planHash, s.planHash);
  assert.ok(!('guardOff' in s.approvals[0]), 'the guard is on in the test home: no guardOff, as before');
  // G3 (run 20261201-1556-f925): Before, mis plan set was refused in EXECUTING; now it amends the running plan (plan.json differs from
  // the approved plan2.json) and goes back to approval (mis-amend.test.mjs pins the amend path and a REPORTED run's refusal)
  assert.equal(ok(mis(dir, ['plan', 'set', 'plan.json'])).state, 'AWAITING_APPROVAL');
  assert.equal(state(dir).state, 'AWAITING_APPROVAL');
  const ev = readEvents(loadRun(dir)).at(-1);
  assert.deepEqual([ev.type, ev.amended], ['plan', true]);
});

// G13: with the guard off no guard question was shown, so mis approve marks the record and its event guardOff (apart from G10's auto).
// G21: mis approve plan asks whenever the guard or plan approval (on by default) is on, so it is marked only with both off; mis approve
// config and continue keep the guard's mark. G41 (run 20261202-0757-da3c): the setting is questions, off by default, so an empty home
// marks all three, and the guard-off-only home turns questions on
test('mis approve plan, config and continue: guardOff: true and no auto where no question was shown (plan: guard and plan approval off; config, continue: guard off); else no key', () => {
  const home = (config) => { const h = mkdtempSync(join(tmpdir(), 'mis-home-')); if (config) writeFileSync(join(h, 'config.json'), config); return { env: { MIS_STATE_HOME: h } }; };
  for (const [why, opts, planOff, restOff] of [['the guard on (the test home)', {}, false, false], ['the guard off, questions on', home('{"questions":"on"}'), false, true],
    ['an empty home: the guard and questions off (the defaults)', home(), true, true],
    ['plan approval off too', home('{"planApproval":"off"}'), true, true], ['the guard on, plan approval off', home('{"guard":"on","planApproval":"off"}'), false, false]]) {
    const dir = setup();
    write(dir, { '.make-it-ship.json': { ...CFG, limits: { maxAttemptsPerTask: 1 } } }); // before mis start: the run's config
    ok(mis(dir, ['start', '--input', 'x']));
    ok(mis(dir, ['plan', 'set', 'plan.json']));
    ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
    ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
    assert.equal(ok(mis(dir, ['approve', 'plan'], opts)).state, 'EXECUTING');
    ok(mis(dir, ['approve', 'config'], opts));
    ok(mis(dir, ['task', 'T1', 'start']));
    ok(mis(dir, ['task', 'T1', 'fail']));
    assert.equal(ok(mis(dir, ['task', 'T1', 'retry'])).status, 'FAILED', 'G27: at its retry limit the task stays FAILED; mis approve continue T1 grants an attempt');
    assert.equal(ok(mis(dir, ['approve', 'continue', 'T1'], opts)).state, 'EXECUTING');
    const recs = state(dir).approvals, evs = readEvents(loadRun(dir)).filter((e) => e.type === 'approve');
    assert.deepEqual([recs.map((a) => a.action), evs.map((e) => e.action)], [['plan', 'config', 'continue'], ['plan', 'config', 'continue']]);
    for (const x of [...recs, ...evs]) {
      const off = x.action === 'plan' ? planOff : restOff;
      assert.deepEqual([x.guardOff, 'guardOff' in x, 'auto' in x], off ? [true, true, false] : [undefined, false, false], `${why}: ${JSON.stringify(x)}`);
    }
  }
});

// G27: past the deadline every run extends it itself, whatever the guard state (G13's guard-off block reason is gone).
test('runtime limit with the guard off or on: mis check past the deadline extends it (an automatic continue, never guardOff) and runs, with no block', () => {
  for (const off of [true, false]) {
    const dir = setup(), opts = off ? { env: { MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) } } : {}; // an empty home: the guard is off
    ok(mis(dir, ['start', '--input', 'x']));
    ok(mis(dir, ['plan', 'set', 'plan.json']));
    ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
    ok(mis(dir, ['task', 'T1', 'start']));
    const f = join(stateRoot(dir), 'runs', state(dir).runId, 'state.json');
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), deadlineAt: new Date(Date.now() - 1000).toISOString() }));
    assert.equal(ok(mis(dir, ['check', 'unit'], opts)).status, 'PASS');
    const s = state(dir);
    assert.deepEqual([s.state, s.blockedReason], ['EXECUTING', null], `guard ${off ? 'off' : 'on'}`);
    assert.ok(Date.parse(s.deadlineAt) > Date.now(), 'extended');
    assert.deepEqual(s.approvals.map((a) => [a.action, a.auto, 'guardOff' in a]), [['continue', true, false]]);
  }
});

test('unapproved execution is refused; quick low-risk skips approval', () => {
  const dir = setup();
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
  no(mis(dir, ['task', 'T1', 'start']), /approv/);
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'tiny']));
  assert.equal(state(dir).state, 'PLANNING');
  ok(mis(dir, ['interview', 'add', JSON.stringify({ question: 'Q?', impact: 'HIGH' })]));
  no(mis(dir, ['task', 'T1', 'start']), /Q1/);
  ok(mis(dir, ['interview', 'resolve', 'Q1', 'a']));
  ok(mis(dir, ['task', 'T1', 'start']));
  assert.equal(state(dir).state, 'EXECUTING');
});

test('full mode: approval needs a product review of the current plan; UI plans also need a recorded design choice', () => {
  const dir = setup(UI_PLAN);
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  ok(mis(dir, ['mode', 'set', 'full', '--reason', 'new app']));
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  no(mis(dir, ['approve', 'plan']), /product review/);
  ok(mis(dir, ['review', 'add', 'product', 'critic-bad.md']));
  no(mis(dir, ['approve', 'plan']), /product review has 1 blocking/);
  ok(mis(dir, ['review', 'add', 'product', 'critic-ok.md']));
  no(mis(dir, ['approve', 'plan']), /design/);
  no(mis(dir, ['note', 'design', '-'], { input: '' }), /design note/);
  ok(mis(dir, ['note', 'design', '-'], { input: '# Chosen: variant B\nDESIGN.md tokens: ...\n' }));
  assert.equal(ok(mis(dir, ['approve', 'plan'])).state, 'EXECUTING');
});

// P1, user decision 2026-11-16: a Standard UI plan no longer approves without the light design step's note (this case approved it before).
const LIGHT_NOTE = 'BRIEF: settings screen; the greeting first, then the form; loading, empty and error states\nSTACK: html-tailwind: forms, accessibility\n3D: none, a form gains nothing from it\n';
const standardUi = () => {
  const dir = setup(UI_PLAN);
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  return dir;
};

test('standard mode does not require product review, but a UI plan needs the light design step note', () => {
  const dir = standardUi();
  no(mis(dir, ['approve', 'plan']), /light design step[\s\S]*mis note design/);
  ok(mis(dir, ['note', 'design', '-'], { input: LIGHT_NOTE }));
  assert.equal(ok(mis(dir, ['approve', 'plan'])).state, 'EXECUTING');
});

test('standard mode UI plan: approval reads BRIEF:, STACK: and 3D: from the latest design note of the current plan; mis note design does not', () => {
  const dir = standardUi();
  ok(mis(dir, ['note', 'design', '-'], { input: 'variant B' })); // free-form, as in Full: recorded, refused at the gate
  no(mis(dir, ['approve', 'plan']), /is missing BRIEF:, STACK:, 3D:;/);
  for (const k of ['BRIEF', 'STACK', '3D']) {
    ok(mis(dir, ['note', 'design', '-'], { input: LIGHT_NOTE.split('\n').filter((l) => !l.startsWith(`${k}:`)).join('\n') }));
    no(mis(dir, ['approve', 'plan']), new RegExp(`is missing ${k}:;`));
  }
  ok(mis(dir, ['note', 'design', '-'], { input: 'BRIEF:\nSTACK: html-tailwind\n3D: none\n' })); // an empty line is missing, not the next line
  no(mis(dir, ['approve', 'plan']), /is missing BRIEF:;/);
  ok(mis(dir, ['note', 'design', '-'], { input: LIGHT_NOTE }));
  ok(mis(dir, ['note', 'design', '-'], { input: 'variant B' }));
  no(mis(dir, ['approve', 'plan']), /is missing BRIEF:, STACK:, 3D:;/, 'the latest note counts');
  ok(mis(dir, ['note', 'design', '-'], { input: LIGHT_NOTE }));
  assert.equal(ok(mis(dir, ['approve', 'plan'])).state, 'EXECUTING');
});

test('standard mode UI plan: a BRIEF: in a list item is missing, and the refusal says the lines go at the start of a line', () => {
  const dir = standardUi();
  ok(mis(dir, ['note', 'design', '-'], { input: '- BRIEF: x\nSTACK: html-tailwind\n3D: none\n' }));
  no(mis(dir, ['approve', 'plan']), /is missing BRIEF:;[^\n]*at the start of a line/);
  no(mis(dir, ['approve', 'plan']), /with text after the colon on the same line;/);
});

test('standard mode UI plan: the light step note is bound to the plan (the identical plan keeps it, a changed plan needs it again)', () => {
  const dir = standardUi();
  ok(mis(dir, ['note', 'design', '-'], { input: LIGHT_NOTE }));
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  write(dir, { 'plan3.json': { ...UI_PLAN, goal: 'Add greet with a settings screen' } });
  ok(mis(dir, ['plan', 'set', 'plan3.json']));
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  no(mis(dir, ['approve', 'plan']), /light design step/);
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  assert.equal(ok(mis(dir, ['approve', 'plan'])).state, 'EXECUTING');
});

test('quick UI plans start without a design step, as before', () => {
  const dir = setup(UI_PLAN);
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'tiny']));
  assert.equal(ok(mis(dir, ['task', 'T1', 'start'])).state, 'EXECUTING');
});

const UI_DOC = (ui, d3) => `# Plan: greet\n\n## Goal\nAdd greet().\n\n## UI\n${ui}\n\n${d3 ? `## 3D\n${d3}\n\n` : ''}## Tasks\n### T1: greet\n- greet("a") returns "hi a"\n\n## Acceptance criteria\n- covered by tests\n\n## Verification\n- \`npm test\`\n`;

test('plan document: a ## UI section listing screens gives ui: true through mis plan check and mis start --plan; "none" gives no ui; an empty one is named', () => {
  const dir = setup();
  const doc = (n) => `docs/make-it-ship/plans/${n}.md`;
  write(dir, { [doc('ui')]: UI_DOC('- Settings screen (web)', 'none: a settings form gains nothing from 3D'), [doc('none')]: UI_DOC('- none'), [doc('empty')]: UI_DOC('') });
  assert.equal(ok(mis(dir, ['plan', 'check', doc('ui')])).ui, true);
  assert.equal(ok(mis(dir, ['plan', 'check', doc('none')])).ui, false);
  const empty = mis(dir, ['plan', 'check', doc('empty')]);
  assert.equal(empty.code, 1);
  assert.deepEqual(empty.json.missing, ['screens under ## UI (or "none")']);
  no(mis(dir, ['start', '--plan', doc('empty')]), /plan document is missing: screens under ## UI/);
  ok(mis(dir, ['start', '--plan', doc('none')]));
  assert.equal(state(dir).plan.ui, undefined);
  ok(mis(dir, ['cancel']));
  ok(mis(dir, ['start', '--plan', doc('ui')]));
  assert.equal(state(dir).plan.ui, true);
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  no(mis(dir, ['approve', 'plan']), /light design step/);
});

// G3 (run 20261201-1556-f925): "3d": true carries the seven-item proposal (3d.md 3.2). mis plan set refuses a ui plan without the 3D
// decision and a proposal with a missing or malformed item, naming each; a 3D plan needs plan approval, as a risk flag does.
const PROPOSAL = {
  tier: { level: 4, belowFails: 'a turntable video cannot be turned by the user' },
  tech: [{ platform: 'web', name: 'three.js', docs: 'https://threejs.org/docs/', version: 'r170' }],
  assets: [{ what: 'lamp model', source: 'blender', path: 'assets/lamp.glb' }],
  installs: ['three'],
  budget: { fps: 60, assetMB: 5 },
  fallback: { reducedMotion: 'the lamp stands still', unavailable: 'a still image of the lamp' },
  checks: { 'qa-3d-drawn': 'run', 'qa-3d-motion': 'run', 'qa-3d-fallback': 'run', 'qa-3d-budget': 'run', 'qa-3d-model': 'run',
    'qa-3d-input': 'n/a: the lamp only turns by itself', 'qa-3d-game': 'n/a: not a game', 'qa-3d-fps': 'blocked: no device' },
};
const PLAN_3D = { ...PLAN, ui: true, '3d': true, '3dProposal': PROPOSAL };
const MISSING_3D = 'the 3D decision under ## 3D ("none: <why>" or a json block with the seven items)';

test('G3: mis plan set refuses a ui plan without the 3D decision and a 3D plan with a missing or malformed item, naming each; valid decisions are stored', () => {
  const dir = setup();
  ok(mis(dir, ['start', '--input', 'x']));
  const refused = (p) => { const r = mis(dir, ['plan', 'set', '-'], { input: JSON.stringify(p) }); assert.equal(r.code, 1, r.out); return r.err; };
  const invalid = (err) => `mis plan: plan invalid: ${err}\n`;
  const proposal = (items) => ({ ...PLAN_3D, '3dProposal': { ...PROPOSAL, ...items } });
  assert.equal(refused({ ...PLAN, ui: true }), invalid('ui: true needs the 3D decision: "3d": false with "3dReason", or "3d": true with "3dProposal"'));
  const { tier, budget, ...rest } = PROPOSAL;
  assert.equal(refused({ ...PLAN_3D, '3dProposal': rest }), invalid('3dProposal is missing: tier, budget'));
  for (const [items, err] of [
    [{ tier: { level: 1, belowFails: 'a still image is level 1' } }, '3dProposal.tier must be { level: a whole number 2 to 6, belowFails: a non-empty string }'],
    [{ tech: [{ ...PROPOSAL.tech[0], docs: 'http://threejs.org/docs/' }] }, '3dProposal.tech must be a non-empty array of { platform, name, docs, version }, all non-empty strings, docs an https URL'],
    [{ assets: [{ what: 'lamp model', source: 'a web shop' }] }, '3dProposal.assets must be a non-empty array of { what, source, path? }: source code, user, cc0 or blender, path a non-empty string when present'],
    [{ installs: 'three' }, '3dProposal.installs must be an array of non-empty strings (it may be empty)'],
    [{ budget: { fps: 0, assetMB: 5 } }, '3dProposal.budget must be { fps: a whole number above 0, assetMB: a number above 0 }'],
    [{ fallback: { reducedMotion: 'the lamp stands still' } }, '3dProposal.fallback must be { reducedMotion, unavailable }, non-empty strings'],
    [{ checks: { ...PROPOSAL.checks, 'qa-3d-drawn': 'n/a: nothing is drawn' } }, '3dProposal.checks.qa-3d-drawn must be "run" or "blocked: <reason>" (n/a only for qa-3d-input and qa-3d-game)'],
  ]) assert.equal(refused(proposal(items)), invalid(err), Object.keys(items)[0]);
  const { 'qa-3d-fps': fps, ...noFps } = PROPOSAL.checks;
  assert.equal(refused(proposal({ checks: noFps })), invalid('3dProposal.checks is missing: qa-3d-fps'));
  assert.equal(refused(proposal({ engine: 'three' })), invalid('unknown key: 3dProposal.engine'));
  assert.equal(refused({ ...PLAN_3D, '3dReason': 'a lamp' }), invalid('"3dReason" goes only with "3d": false'));
  assert.equal(refused({ ...UI_PLAN, '3dProposal': PROPOSAL }), invalid('"3dProposal" goes only with "3d": true'));
  assert.equal(state(dir).plan, null, 'nothing was stored');
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify(PLAN_3D) }));
  assert.deepEqual([state(dir).plan['3d'], state(dir).plan['3dProposal']], [true, PROPOSAL]);
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify(UI_PLAN) }));
  assert.deepEqual([state(dir).plan['3d'], state(dir).plan['3dReason']], [false, 'a settings form gains nothing from 3D']);
});

test('G3: a "3d": true plan in quick mode is raised to standard with its own reason and needs plan approval; mis mode set quick is refused for it', () => {
  const dir = setup(PLAN_3D);
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']));
  const r = ok(mis(dir, ['plan', 'set', 'plan.json']));
  assert.deepEqual([r.mode, r.state], ['standard', 'AWAITING_APPROVAL']);
  assert.deepEqual(state(dir).modeReasons, ['small', 'raised to standard: a 3D plan ("3d": true)']);
  no(mis(dir, ['mode', 'set', 'quick', '--reason', 'tiny']), /^mis mode: a 3D plan \("3d": true\) requires standard or full\n$/);
  assert.equal(state(dir).mode, 'standard');
  no(mis(dir, ['task', 'T1', 'start']), /plan approval required before execution \(mode standard\)/);
  // with risk flags too: the risk-flag sentence as before, then the 3D one; the risk-flag refusal comes first
  const both = setup({ ...PLAN_3D, riskFlags: ['security'] });
  ok(mis(both, ['start', '--input', 'x']));
  ok(mis(both, ['mode', 'set', 'quick', '--reason', 'small']));
  ok(mis(both, ['plan', 'set', 'plan.json']));
  assert.deepEqual(state(both).modeReasons, ['small', 'raised to standard: risk flags security', 'raised to standard: a 3D plan ("3d": true)']);
  no(mis(both, ['mode', 'set', 'quick', '--reason', 'tiny']), /risk flags \(security\) require standard or full/);
  // the plan before the mode: quick is refused, standard is fine
  const later = setup(PLAN_3D);
  ok(mis(later, ['start', '--input', 'x']));
  ok(mis(later, ['plan', 'set', 'plan.json']));
  no(mis(later, ['mode', 'set', 'quick', '--reason', 'tiny']), /a 3D plan \("3d": true\) requires standard or full/);
  assert.equal(state(later).mode, null);
  assert.equal(ok(mis(later, ['mode', 'set', 'standard', '--reason', 'a 3D screen'])).state, 'AWAITING_APPROVAL');
});

test('G3: mis plan check and mis start --plan read ## 3D: none: gives "3d": false with the reason, a json block the proposal; screens without it are refused', () => {
  const dir = setup();
  const doc = (n) => `docs/make-it-ship/plans/${n}.md`, SCREENS = '- Settings screen (web)';
  const broken = '{ "tier": { "level": 4 }, }';
  let parseError; try { JSON.parse(broken); } catch (e) { parseError = e.message; }
  const { budget, ...noBudget } = PROPOSAL;
  const json = (v) => `\`\`\`json\n${v}\n\`\`\``;
  write(dir, { [doc('none')]: UI_DOC(SCREENS, 'none: a settings form gains nothing from 3D'), [doc('json')]: UI_DOC(SCREENS, json(JSON.stringify(PROPOSAL, null, 2))),
    [doc('missing')]: UI_DOC(SCREENS), [doc('broken')]: UI_DOC(SCREENS, json(broken)), [doc('invalid')]: UI_DOC(SCREENS, json(JSON.stringify(noBudget))) });
  for (const n of ['none', 'json']) assert.equal(ok(mis(dir, ['plan', 'check', doc(n)])).ok, true, n);
  for (const [n, missing] of [['missing', MISSING_3D], ['broken', `${MISSING_3D}: the json block does not parse: ${parseError}`]]) {
    const r = mis(dir, ['plan', 'check', doc(n)]);
    assert.deepEqual([r.code, r.json?.missing], [1, [missing]], n);
  }
  const inv = mis(dir, ['plan', 'check', doc('invalid')]);
  assert.deepEqual([inv.code, inv.json?.errors], [1, ['3dProposal is missing: budget']], 'a parsed proposal goes through validatePlan');
  no(mis(dir, ['start', '--plan', doc('missing')]), /^mis start: plan document is missing: the 3D decision under ## 3D \("none: <why>" or a json block with the seven items\)\n$/);
  no(mis(dir, ['start', '--plan', doc('invalid')]), /^mis start: plan invalid: 3dProposal is missing: budget\n$/);
  no(mis(dir, ['status']), /no active run/);
  ok(mis(dir, ['start', '--plan', doc('none')]));
  let s = state(dir);
  assert.deepEqual([s.plan.ui, s.plan['3d'], s.plan['3dReason'], '3dProposal' in s.plan], [true, false, 'a settings form gains nothing from 3D', false]);
  ok(mis(dir, ['cancel']));
  ok(mis(dir, ['start', '--plan', doc('json')]));
  s = state(dir);
  assert.deepEqual([s.plan.ui, s.plan['3d'], s.plan['3dProposal']], [true, true, PROPOSAL]);
  no(mis(dir, ['mode', 'set', 'quick', '--reason', 'small']), /a 3D plan \("3d": true\) requires standard or full/);
});

test('full mode: product review and design choice are bound to the current plan (a plan change needs both again)', () => {
  const dir = setup(UI_PLAN);
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  ok(mis(dir, ['mode', 'set', 'full', '--reason', 'new app']));
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  ok(mis(dir, ['review', 'add', 'product', 'critic-ok.md']));
  ok(mis(dir, ['note', 'design', '-'], { input: 'variant B' }));
  write(dir, { 'plan3.json': { ...UI_PLAN, goal: 'Add greet with a settings screen' } });
  ok(mis(dir, ['plan', 'set', 'plan3.json']));
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  no(mis(dir, ['approve', 'plan']), /product review/);
  ok(mis(dir, ['review', 'add', 'product', 'critic-ok.md']));
  no(mis(dir, ['approve', 'plan']), /design/);
  ok(mis(dir, ['note', 'design', '-'], { input: 'variant B, adjusted for settings' }));
  assert.equal(ok(mis(dir, ['approve', 'plan'])).state, 'EXECUTING');
});

// G10: `mis start --unattended` (asked once by the guard) is the only way to make a run unattended.
test('start --unattended stores unattended: true and prints it; without it there is no key; only the exact word counts; the usage line names it', () => {
  const dir = setup();
  const a = ok(mis(dir, ['start', '--input', 'x', '--unattended']));
  assert.equal(a.unattended, true);
  assert.equal(state(dir).unattended, true);
  ok(mis(dir, ['cancel']));
  assert.equal(ok(mis(dir, ['start', '--input', 'x'])).unattended, undefined);
  assert.ok(!('unattended' in state(dir)), 'attended: the state has no unattended key');
  ok(mis(dir, ['cancel']));
  for (const w of ['--unattended=1', '--unattended=true', '--Unattended', '-unattended']) no(mis(dir, ['start', '--input', 'x', w]), /only the exact word --unattended/);
  assert.equal(state(dir).state, 'CANCELLED', 'a refused spelling starts no run');
  no(mis(dir, ['start']), /usage: mis start --input <file\|text> \[--plan <plan\.md>\] \[--unattended\]/);
  const doc = 'docs/make-it-ship/plans/none.md';
  write(dir, { [doc]: UI_DOC('- none') });
  const b = ok(mis(dir, ['start', '--unattended', '--plan', doc]));
  assert.equal(b.unattended, true);
  assert.deepEqual([state(dir).unattended, state(dir).plan.tasks.length], [true, 1]);
});

test('nothing else sets unattended: a plan JSON carrying it is an unknown key, and a check script (MIS_CLI) cannot run mis start --unattended', () => {
  const dir = setup();
  ok(mis(dir, ['start', '--input', 'x']));
  write(dir, { 'u.json': { ...PLAN, unattended: true } });
  no(mis(dir, ['plan', 'set', 'u.json']), /unknown key: unattended/);
  assert.ok(!('unattended' in state(dir)));
  ok(mis(dir, ['cancel']));
  no(mis(dir, ['start', '--input', 'x', '--unattended'], { env: { MIS_CLI: MIS } }), /cannot run inside a check script/);
  assert.equal(state(dir).state, 'CANCELLED', 'no run was started');
  assert.equal(ok(mis(dir, ['start', '--input', 'x'], { env: { MIS_CLI: MIS } })).unattended, undefined, 'an attended start is not refused there');
});

// G10 (option B): an unattended run records its own plan approval in beginExecution, after the same gates as mis approve plan.
const unattendedRun = (plan = PLAN, m = 'standard') => {
  const dir = setup(plan);
  ok(mis(dir, ['start', '--input', 'x', '--unattended']));
  ok(mis(dir, ['plan', 'set', 'plan.json']));
  ok(mis(dir, ['mode', 'set', m, '--reason', 'feature']));
  return dir;
};
const autoPlan = (s) => s.approvals.filter((a) => a.action === 'plan' && a.auto === true);

test('unattended: mis task start is refused with the gate\'s own message while a gate fails, then records the plan approval itself', () => {
  const dir = unattendedRun();
  no(mis(dir, ['task', 'T1', 'start']), /plan-critic review for the current plan is missing/);
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-bad.md']));
  no(mis(dir, ['task', 'T1', 'start']), /plan-critic review has 1 blocking/);
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  ok(mis(dir, ['interview', 'add', JSON.stringify({ question: 'Which locale?', impact: 'HIGH' })]));
  no(mis(dir, ['task', 'T1', 'start']), /unresolved ambiguity: Q1/);
  assert.deepEqual(state(dir).approvals, [], 'nothing is recorded while a gate fails');
  ok(mis(dir, ['interview', 'resolve', 'Q1', 'en-US only']));
  assert.equal(ok(mis(dir, ['task', 'T1', 'start'])).state, 'EXECUTING');
  const s = state(dir);
  assert.equal(s.approvals.length, 1);
  const [a] = s.approvals;
  assert.deepEqual([a.action, a.auto, a.planHash], ['plan', true, s.planHash]);
  assert.match(a.treeHash, /^[0-9a-f]{40}$/);
  assert.match(a.configHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(readEvents(loadRun(dir)).filter((e) => e.autoApproval).map((e) => [e.type, e.id, e.autoApproval]), [['task', 'T1', 'plan']], 'events.jsonl shows it');
});

test('unattended: a Standard ui plan needs its light design note and a Full run its product review and design note before the approval is recorded', () => {
  const dir = unattendedRun(UI_PLAN);
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  no(mis(dir, ['task', 'T1', 'start']), /light design step/);
  ok(mis(dir, ['note', 'design', '-'], { input: LIGHT_NOTE }));
  ok(mis(dir, ['task', 'T1', 'start']));
  assert.equal(autoPlan(state(dir)).length, 1);
  const full = unattendedRun(UI_PLAN, 'full');
  ok(mis(full, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  no(mis(full, ['task', 'T1', 'start']), /product review of the current plan is missing/);
  ok(mis(full, ['review', 'add', 'product', 'critic-ok.md']));
  no(mis(full, ['task', 'T1', 'start']), /record the chosen design/);
  ok(mis(full, ['note', 'design', '-'], { input: 'variant B' }));
  assert.equal(ok(mis(full, ['task', 'T1', 'start'])).state, 'EXECUTING');
  assert.equal(autoPlan(state(full)).length, 1);
});

test('unattended: a plan with risk flags is approved the same way once the gates pass', () => {
  const dir = unattendedRun({ ...PLAN, riskFlags: ['auth'] });
  no(mis(dir, ['task', 'T1', 'start']), /plan-critic review for the current plan is missing/);
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  assert.equal(ok(mis(dir, ['task', 'T1', 'start'])).state, 'EXECUTING');
  const s = state(dir);
  assert.deepEqual([s.riskFlags, autoPlan(s).map((a) => a.planHash)], [['auth'], [s.planHash]]);
});

test('unattended: mis worktree add records the plan approval the same way, refused with the gate\'s message while a gate fails', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG }); // a clean main tree: plan and review on stdin
  ok(mis(dir, ['start', '--input', 'x', '--unattended']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify(PLAN) }));
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
  no(mis(dir, ['worktree', 'add', 'T1']), /plan-critic review for the current plan is missing/);
  ok(mis(dir, ['review', 'add', 'plan-critic', '-'], { input: CRITIC_OK }));
  assert.match(ok(mis(dir, ['worktree', 'add', 'T1'])).branch, /^mis\/.+\/T1$/);
  const s = state(dir);
  assert.equal(s.state, 'EXECUTING');
  assert.deepEqual(autoPlan(s).map((a) => a.planHash), [s.planHash]);
  assert.equal(readEvents(loadRun(dir)).find((e) => e.type === 'worktree-add').autoApproval, 'plan');
});

test('unattended: quick without risk flags records no approval; mis approve plan there records one without auto; an attended run still needs it', () => {
  const quick = unattendedRun(PLAN, 'quick');
  assert.equal(ok(mis(quick, ['task', 'T1', 'start'])).state, 'EXECUTING');
  assert.deepEqual(state(quick).approvals, []);
  const dir = unattendedRun();
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  assert.equal(ok(mis(dir, ['approve', 'plan'])).state, 'EXECUTING');
  const [a] = state(dir).approvals;
  assert.equal(a.action, 'plan');
  assert.ok(!('auto' in a), 'approved by the user: no auto');
  assert.ok(!('guardOff' in a), 'the guard is on in the test home: no guardOff');
  const att = setup();
  ok(mis(att, ['start', '--input', 'x']));
  ok(mis(att, ['plan', 'set', 'plan.json']));
  ok(mis(att, ['mode', 'set', 'standard', '--reason', 'feature']));
  ok(mis(att, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  no(mis(att, ['task', 'T1', 'start']), /plan approval required before execution/);
  assert.deepEqual(state(att).approvals, []);
});

// G13 keeps G10 apart: an automatic approval is auto: true whatever the guard state, never guardOff (that marks mis approve).
test('unattended with the guard off: the plan approval mis task start records itself keeps auto: true and gets no guardOff', () => {
  const dir = unattendedRun();
  ok(mis(dir, ['review', 'add', 'plan-critic', 'critic-ok.md']));
  ok(mis(dir, ['task', 'T1', 'start'], { env: { MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) } })); // an empty home: the guard is off
  assert.deepEqual(state(dir).approvals.map((a) => [a.action, a.auto, 'guardOff' in a]), [['plan', true, false]]);
  assert.deepEqual(readEvents(loadRun(dir)).filter((e) => e.autoApproval).map((e) => [e.type, e.autoApproval, 'guardOff' in e]), [['task', 'plan', false]]);
});

// G10 fix B2: mis reads only the first --input and --plan; a second one left over could carry --unattended past the guard.
test('mis start refuses a repeated --input or --plan and starts no run; one of each is fine', () => {
  const dir = setup();
  const doc = 'docs/make-it-ship/plans/none.md';
  write(dir, { [doc]: UI_DOC('- none') });
  for (const args of [['--input', 'x', '--input', 'y'], ['--plan', doc, '--plan', doc], ['--input', 'x', '--input', '--unattended'], ['--input', 'x', '--plan', doc, '--input', '--unattended']]) {
    no(mis(dir, ['start', ...args]), /--input and --plan may each be given once/);
  }
  no(mis(dir, ['status']), /no active run/);
  const a = ok(mis(dir, ['start', '--input', 'x', '--plan', doc, '--mode', 'quick']));
  assert.equal(a.unattended, undefined, 'other leftover arguments are still ignored');
});

test('start: an --input text that mentions unattended starts an attended run (only the exact flag word counts)', () => {
  const dir = setup();
  assert.equal(ok(mis(dir, ['start', '--input', 'Run this unattended: add mul()'])).unattended, undefined);
  const s = state(dir);
  assert.ok(!('unattended' in s));
  assert.equal(s.input.text, 'Run this unattended: add mul()');
});

// G49 (run 20261216-1039-cadc): optional task fields design, tests and testCommand
test('plan task fields: design, tests, testCommand validate and parse', async () => {
  const { validatePlan } = await import('../../scripts/lib/plan.mjs');
  const { parsePlanDoc } = await import('../../scripts/lib/plandoc.mjs');
  const task = (x) => ({ ...PLAN, tasks: [{ ...PLAN.tasks[0], ...x }] });
  assert.deepEqual(validatePlan(task({ files: ['src/*.mjs', 'tests/a.test.mjs'], tests: ['src/x.mjs', 'tests/a.test.mjs'], design: 'd', testCommand: ['node', '--test'] })), []);
  assert.deepEqual(validatePlan(task({ tests: ['a.test.mjs'] })), ['tasks[0].tests must be listed in files']);
  assert.deepEqual(validatePlan(task({ files: ['src/x.mjs'], tests: ['a.test.mjs'] })), ['tasks[0].tests must be listed in files']);
  assert.deepEqual(validatePlan(task({ design: ' ' })), ['tasks[0].design must be a non-empty string']);
  assert.deepEqual(validatePlan(task({ testCommand: [] })), ['tasks[0].testCommand must be a non-empty string array']);
  assert.deepEqual(validatePlan(task({ testCommand: 'node' })), ['tasks[0].testCommand must be a non-empty string array']);
  const md = '## Goal\ng\n## Tasks\n### T1: a\n- does x\nFiles: src/*.mjs, t/a.test.mjs\nTests: t/a.test.mjs\nTest command: node --test  t/a.test.mjs\nDesign: line one\nDesign: line two\n### T2: b\n- y\n## Acceptance criteria\n- z\n## Verification\n- `x`\n';
  const { plan, missing } = parsePlanDoc(md);
  assert.deepEqual(missing, []);
  assert.deepEqual([plan.tasks[0].tests, plan.tasks[0].testCommand, plan.tasks[0].design], [['t/a.test.mjs'], ['node', '--test', 't/a.test.mjs'], 'line one\nline two']);
  assert.deepEqual(plan.tasks[0].acceptance, ['does x']);
  assert.deepEqual(plan.tasks[1], { id: 'T2', title: 'b', acceptance: ['y'] });
  assert.deepEqual(validatePlan(plan), []);
});

// G51 (run 20261217-0807-8858): plan flows, in JSON and in a markdown plan
test('G51: flows validate (format, surface, duplicate id, none) and parse from ## Flows and ## 사용자 흐름', async () => {
  const { validatePlan, flowIds, flowsNone, FLOW_RE } = await import('../../scripts/lib/plan.mjs');
  const { parsePlanDoc } = await import('../../scripts/lib/plandoc.mjs');
  const withFlows = (flows, x = {}) => ({ ...PLAN, ...x, flows });
  const good = ['login (web): open /login, sign in', 'tray-menu (desktop): click the tray icon', 'help (cli): run --help'];
  assert.deepEqual(validatePlan(withFlows(good)), []);
  assert.deepEqual(flowIds(withFlows(good)), ['login', 'tray-menu', 'help']);
  assert.deepEqual(validatePlan(withFlows(['none: only an internal refactor'])), []);
  assert.deepEqual(validatePlan(withFlows(['none-selected (web): pick nothing, see the empty state'])), []);
  assert.deepEqual([flowIds(withFlows(['none: r'])), flowsNone(withFlows(['none: r'])), flowsNone(withFlows(good)), flowsNone(PLAN), flowIds(PLAN)], [[], true, false, false, []]);
  assert.ok(FLOW_RE.test('a1 (ios): x'));
  assert.deepEqual(validatePlan(withFlows(['Login (web): x'])).length, 1);
  assert.match(validatePlan(withFlows(['Login (web): x']))[0], /Login \(web\): x/);
  assert.match(validatePlan(withFlows(['a (tv): x']))[0], /a \(tv\): x/);
  const dup = validatePlan(withFlows(['a (web): x', 'a (cli): y']));
  assert.equal(dup.length, 1);
  assert.match(dup[0], /duplicate flow id a/);
  assert.match(validatePlan(withFlows(['none: ']))[0], /none/);
  assert.match(validatePlan(withFlows(['none: r', 'a (web): x']))[0], /none/);
  assert.match(validatePlan(withFlows(['none: r'], { ...UI_PLAN }))[0], /ui: true/);
  assert.deepEqual(validatePlan(withFlows(good, { ...UI_PLAN })), []);
  assert.match(validatePlan(withFlows([]))[0], /flows/);
  assert.match(validatePlan(withFlows('a (web): x'))[0], /flows/);
  const doc = (h, body) => `## Goal\ng\n## ${h}\n${body}\n## Tasks\n### T1: a\n- x\n## Acceptance criteria\n- z\n## Verification\n- \`x\`\n`;
  for (const h of ['Flows', '사용자 흐름']) {
    const { plan, missing } = parsePlanDoc(doc(h, '- login (web): open /login\n- help (cli): run --help'));
    assert.deepEqual([missing, plan.flows], [[], ['login (web): open /login', 'help (cli): run --help']]);
    assert.deepEqual(parsePlanDoc(doc(h, 'none: no user-facing change')).plan.flows, ['none: no user-facing change']);
    assert.deepEqual(parsePlanDoc(doc(h, '- none: no user-facing change')).plan.flows, ['none: no user-facing change']);
  }
  assert.equal('flows' in parsePlanDoc(doc('Notes', '- a')).plan, false);
});
