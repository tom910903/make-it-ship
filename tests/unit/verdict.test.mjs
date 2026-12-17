import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdict, evidenceStatus, currentReviews } from '../../scripts/lib/verdict.mjs';

const T = 'tree1', C = 'cfg1';
const ctx = { treeHash: T, configHash: C, required: ['unit', 'lint'], dependencyChanged: false };
const ev = (check, status, over = {}) => ({ check, status, exitCode: status === 'PASS' ? 0 : 1, treeHash: T, configHash: C, ...over });
const rev = (kind, blocking = 0, over = {}) => ({ kind, blocking, major: 0, treeHash: T, ...over });

// A fully verified standard run; each case mutates one thing.
const base = () => ({
  state: 'VERIFYING', mode: 'standard', riskFlags: [], interview: [], notes: [],
  plan: { tasks: [{ id: 'T1', status: 'DONE' }] },
  evidence: [ev('unit', 'PASS'), ev('lint', 'PASS')],
  reviews: [rev('spec'), rev('quality')],
});

const cases = [
  ['all good → VERIFIED', (s) => s, 'VERIFIED'],
  ['run BLOCKED wins over everything', (s) => { s.state = 'BLOCKED'; s.evidence[0] = ev('unit', 'FAIL'); }, 'BLOCKED'],
  ['required BLOCKED, no FAIL → BLOCKED', (s) => { s.evidence[0] = ev('unit', 'BLOCKED'); }, 'BLOCKED'],
  ['required BLOCKED + FAIL → FAILED', (s) => { s.evidence = [ev('unit', 'BLOCKED'), ev('lint', 'FAIL')]; }, 'FAILED'],
  ['required FAIL → FAILED', (s) => { s.evidence[1] = ev('lint', 'FAIL'); }, 'FAILED'],
  ['blocking review issue → FAILED', (s) => { s.reviews[1] = rev('quality', 2); }, 'FAILED'],
  ['blocking issue on stale review ignored, but review missing → PARTIAL', (s) => { s.reviews[1] = rev('quality', 2, { treeHash: 'old' }); }, 'PARTIAL'],
  ['FAIL beats PARTIAL conditions', (s) => { s.evidence[1] = ev('lint', 'FAIL'); s.plan.tasks[0].status = 'IN_PROGRESS'; }, 'FAILED'],
  ['stale FAIL is STALE not FAIL → PARTIAL', (s) => { s.evidence[1] = ev('lint', 'FAIL', { treeHash: 'old' }); }, 'PARTIAL'],
  ['unfinished task → PARTIAL', (s) => { s.plan.tasks.push({ id: 'T2', status: 'TODO' }); }, 'PARTIAL'],
  ['no plan → PARTIAL', (s) => { s.plan = null; }, 'PARTIAL'],
  ['required check never run → PARTIAL', (s) => { s.evidence.pop(); }, 'PARTIAL'],
  ['tree changed since check → PARTIAL', (s) => { s.evidence[0] = ev('unit', 'PASS', { treeHash: 'old' }); }, 'PARTIAL'],
  ['config changed since check → PARTIAL', (s) => { s.evidence[0] = ev('unit', 'PASS', { configHash: 'old' }); }, 'PARTIAL'],
  ['latest evidence wins (FAIL then PASS)', (s) => { s.evidence.unshift(ev('unit', 'FAIL')); }, 'VERIFIED'],
  ['latest evidence wins (PASS then FAIL)', (s) => { s.evidence.push(ev('unit', 'FAIL')); }, 'FAILED'],
  ['standard without spec review → PARTIAL', (s) => { s.reviews = [rev('quality')]; }, 'PARTIAL'],
  ['review on old tree → PARTIAL', (s) => { s.reviews[0] = rev('spec', 0, { treeHash: 'old' }); }, 'PARTIAL'],
  ['quick needs quality only', (s) => { s.mode = 'quick'; s.reviews = [rev('quality')]; }, 'VERIFIED'],
  ['quick without quality → PARTIAL', (s) => { s.mode = 'quick'; s.reviews = [rev('spec')]; }, 'PARTIAL'],
  ['risk flag without security review → PARTIAL', (s) => { s.riskFlags = ['auth']; }, 'PARTIAL'],
  ['risk flag with security review → VERIFIED', (s) => { s.riskFlags = ['auth']; s.reviews.push(rev('security')); }, 'VERIFIED'],
  ['unresolved HIGH ambiguity → PARTIAL', (s) => { s.interview = [{ id: 'Q1', impact: 'HIGH', answer: null }]; }, 'PARTIAL'],
  ['resolved HIGH / open LOW ok', (s) => { s.interview = [{ id: 'Q1', impact: 'HIGH', answer: 'yes' }, { id: 'Q2', impact: 'LOW', answer: null }]; }, 'VERIFIED'],
  ['dependency change without reason → PARTIAL', (s, c) => { c.dependencyChanged = true; }, 'PARTIAL'],
  ['dependency change with reason → VERIFIED', (s, c) => { c.dependencyChanged = true; s.notes = [{ kind: 'dep', text: 'need x' }]; }, 'VERIFIED'],
  ['no required checks at all → PARTIAL', (s, c) => { c.required = []; }, 'PARTIAL'],
  ['mode not set → PARTIAL', (s) => { s.mode = null; }, 'PARTIAL'],
  ['non-required failing check does not matter', (s) => { s.evidence.push(ev('e2e', 'FAIL')); }, 'VERIFIED'],
];

for (const [name, mutate, expected] of cases) {
  test(`verdict: ${name}`, () => {
    const s = base(); const c = { ...ctx };
    mutate(s, c);
    const r = verdict(s, c);
    assert.equal(r.verdict, expected, JSON.stringify(r.reasons));
    if (expected !== 'VERIFIED') assert.ok(r.reasons.length > 0, 'non-VERIFIED explains why');
  });
}

test('evidence status', () => {
  assert.equal(evidenceStatus(ev('u', 'PASS'), ctx), 'PASS');
  assert.equal(evidenceStatus(ev('u', 'FAIL', { configHash: 'x' }), ctx), 'STALE');
  assert.equal(evidenceStatus(ev('u', 'BLOCKED', { treeHash: 'x' }), ctx), 'BLOCKED');
});

test('verdict reports per-check status incl. MISSING', () => {
  const s = base(); s.evidence.pop();
  assert.deepEqual(verdict(s, ctx).checks, { unit: 'PASS', lint: 'MISSING' });
});

// G3 (run 20261201-1556-f925): approval counts per planHash. Before, a run whose plan changed after (or without) its approval was
// VERIFIED (run-k critic probe verdict-state.mjs); now it is PARTIAL until mis approve plan when the run needs approval (mode not
// quick, risk flags, or "3d": true). A run never amended keeps today's verdict.
const CHANGED = 'plan changed after approval: mis approve plan';
const hashed = () => ({ ...base(), planHash: 'H2', reviews: [rev('spec', 0, { planHash: 'H2' }), rev('quality', 0, { planHash: 'H2' })] });
for (const [name, mutate, reasons] of [
  ['an approval of an older planHash only', (s) => { s.approvals = [{ action: 'plan', planHash: 'H1' }]; }, [CHANGED]],
  ['amended, AWAITING_APPROVAL with every task DONE and no approvals', (s) => { Object.assign(s, { planAmended: true, state: 'AWAITING_APPROVAL', approvals: [] }); }, [CHANGED]],
  ['amended, only an approval without planHash', (s) => { Object.assign(s, { planAmended: true, approvals: [{ action: 'plan' }] }); }, [CHANGED]],
  ['amended, a quick run with risk flags', (s) => { Object.assign(s, { planAmended: true, mode: 'quick', riskFlags: ['auth'] }); s.reviews.push(rev('security', 0, { planHash: 'H2' })); }, [CHANGED]],
  ['amended, a quick run with a 3D plan', (s) => { Object.assign(s, { planAmended: true, mode: 'quick' }); s.plan['3d'] = true; }, [CHANGED]],
  ['amended, the current planHash approved', (s) => { Object.assign(s, { planAmended: true, approvals: [{ action: 'plan', planHash: 'H1' }, { action: 'plan', planHash: 'H2' }] }); }, []],
  // G3 (run 20261201-1556-f925, review F1, F8): a plan set back to an older approved hash after an amend; the amend's mark (approvalPending,
  // cleared only by mis approve plan), not the state, keeps the verdict PARTIAL, also once the run is cancelled
  ['amended, approvalPending, AWAITING_APPROVAL, the current planHash approved before the amend', (s) => { Object.assign(s, { planAmended: true, approvalPending: true, state: 'AWAITING_APPROVAL', approvals: [{ action: 'plan', planHash: 'H2' }] }); }, [CHANGED]],
  ['amended, approvalPending, CANCELLED, the current planHash approved before the amend', (s) => { Object.assign(s, { planAmended: true, approvalPending: true, state: 'CANCELLED', approvals: [{ action: 'plan', planHash: 'H2' }] }); }, [CHANGED]],
  ['amended, no approvalPending (approved after the amend), CANCELLED', (s) => { Object.assign(s, { planAmended: true, state: 'CANCELLED', approvals: [{ action: 'plan', planHash: 'H1' }, { action: 'plan', planHash: 'H2' }] }); }, []],
  ['never amended, no approvals', (s) => { s.approvals = []; }, []],
  ['never amended, an approval without planHash', (s) => { s.approvals = [{ action: 'plan' }]; }, []],
  ['amended, a quick run without risk flags, an older approval', (s) => { Object.assign(s, { planAmended: true, mode: 'quick', approvals: [{ action: 'plan', planHash: 'H1' }] }); }, []],
  ['amended, the current planHash recorded by another action does not count',(s) => { Object.assign(s, { planAmended: true, approvals: [{ action: 'config', planHash: 'H2' }] }); }, [CHANGED]],
]) {
  test(`G3 verdict: ${name} → ${reasons.length ? 'PARTIAL, plan changed' : 'no plan-changed reason'}`, () => {
    const s = hashed();
    mutate(s);
    const r = verdict(s, ctx);
    assert.deepEqual([r.verdict, r.reasons], [reasons.length ? 'PARTIAL' : 'VERIFIED', reasons]);
  });
}

test('G3: after an amend a spec, quality or security review counts only under the current planHash, so the amended criteria get reviewed; never amended, the tree decides as before', () => {
  const s = { ...hashed(), riskFlags: ['auth'], planAmended: true, approvals: [{ action: 'plan', planHash: 'H2' }],
    reviews: [rev('spec', 0, { planHash: 'H1' }), rev('quality', 0, { planHash: 'H1' }), rev('security', 2, { planHash: 'H1' })] };
  assert.deepEqual(verdict(s, ctx).reasons, ['spec review missing for current code', 'quality review missing for current code', 'security review missing for current code']);
  assert.equal(verdict({ ...s, planAmended: undefined }, ctx).verdict, 'FAILED', 'never amended: the older plan\'s blocking security review counts, as before');
  s.reviews.push(rev('spec', 0, { planHash: 'H2' }), rev('quality', 0, { planHash: 'H2' }), rev('security', 0, { planHash: 'H2' }));
  assert.deepEqual([verdict(s, ctx).verdict, [...currentReviews(s, T).keys()]], ['VERIFIED', ['spec', 'quality', 'security']]);
});

test('plan-level reviews (plan-critic, product) never count toward the code verdict', () => {
  const s = base();
  s.reviews.push({ kind: 'product', blocking: 1, major: 0, treeHash: T, planHash: 'old-plan' });
  s.reviews.push({ kind: 'plan-critic', blocking: 2, major: 0, treeHash: T });
  assert.equal(verdict(s, ctx).verdict, 'VERIFIED');
});

// G3 (run 20261201-1556-f925): Before, 3D in the change never touched the verdict; now the findings verdictContext lists under a plan
// without "3d": true make it PARTIAL with one reason naming up to ten, and a failed diff is its own reason, without the amend guidance.
test('G3: 3D findings make the verdict PARTIAL with one reason naming up to ten and the amend guidance; a failed undeclared-3D diff is its own reason', () => {
  const judge = (c) => { const r = verdict(base(), { ...ctx, ...c }); return [r.verdict, r.reasons]; };
  const found = 'abcdefghijkl'.split('').map((x) => `${x}.glb`);
  assert.deepEqual(judge({ undeclared3d: found, undeclared3dError: null }), ['PARTIAL', ['3D in the change without "3d": true in the plan: a.glb, b.glb, c.glb, d.glb, e.glb, f.glb, g.glb, h.glb, i.glb, j.glb and 2 more: amend the plan with mis plan set ("3d": true and the seven items; it goes back to approval), then mis approve plan']]);
  assert.deepEqual(judge({ undeclared3d: found.slice(0, 10) }), ['PARTIAL', ['3D in the change without "3d": true in the plan: a.glb, b.glb, c.glb, d.glb, e.glb, f.glb, g.glb, h.glb, i.glb, j.glb: amend the plan with mis plan set ("3d": true and the seven items; it goes back to approval), then mis approve plan']]);
  assert.deepEqual(judge({ undeclared3d: ['package.json (three)'] }), ['PARTIAL', ['3D in the change without "3d": true in the plan: package.json (three): amend the plan with mis plan set ("3d": true and the seven items; it goes back to approval), then mis approve plan']]);
  assert.deepEqual(judge({ undeclared3d: [], undeclared3dError: 'fatal: bad object 0123' }), ['PARTIAL', ['the undeclared-3D check could not run (fatal: bad object 0123): fix the repository, then mis verdict again']]);
  assert.deepEqual(judge({ undeclared3d: [], undeclared3dError: null }), ['VERIFIED', []]);
});

// G45 (run 20261215-1322-e1d4, T4): a WIP commit of a fast run on the branch (ctx.wipOnBranch) is one PARTIAL reason each, naming mis worktree unwip
test('T4: a WIP commit on the branch makes the verdict PARTIAL with one reason per commit naming mis worktree unwip; none, or no key, does not', () => {
  const a = 'a'.repeat(40), b = 'b'.repeat(40);
  const judge = (c) => { const r = verdict(base(), { ...ctx, ...c }); return [r.verdict, r.reasons]; };
  const reason = (c) => `WIP commit ${c.slice(0, 7)} (mis worktree add of a fast run) is still on the branch: run mis worktree unwip`;
  assert.deepEqual(judge({ wipOnBranch: [a, b] }), ['PARTIAL', [reason(a), reason(b)]]);
  assert.deepEqual(judge({ wipOnBranch: [] }), ['VERIFIED', []]);
  assert.deepEqual(judge({}), ['VERIFIED', []]);
});

// G51 (run 20261217-0807-8858, T1): a ui Standard/Full plan needs a design review; with ctx.flowsRequired the plan must name its flows
// and the latest qa-flow evidence must report each (FLOW <id> PASS|FAIL)
test('G51: design review required for ui standard/full only', () => {
  const judge = (mode, ui, reviews = []) => {
    const s = base(); s.mode = mode; s.plan.ui = ui; s.reviews = [rev('spec'), rev('quality'), ...reviews];
    const r = verdict(s, ctx); return [r.verdict, r.reasons];
  };
  assert.deepEqual(judge('standard', true), ['PARTIAL', ['design review missing for current code']]);
  assert.deepEqual(judge('full', true), ['PARTIAL', ['design review missing for current code']]);
  assert.deepEqual(judge('standard', true, [rev('design')]), ['VERIFIED', []]);
  assert.deepEqual(judge('standard', false), ['VERIFIED', []]);
  assert.deepEqual(judge('standard', undefined), ['VERIFIED', []]);
  const q = base(); q.mode = 'quick'; q.plan.ui = true; q.reviews = [rev('quality')];
  assert.equal(verdict(q, ctx).verdict, 'VERIFIED');
});

test('G51: flow rules apply only with ctx.flowsRequired', () => {
  const judge = (flows, evidence = [], c = { flowsRequired: true }) => {
    const s = base(); s.plan.flows = flows; s.evidence.push(...evidence);
    const r = verdict(s, { ...ctx, ...c }); return [r.verdict, r.reasons];
  };
  const noFlows = 'no user flows named in the plan: add "flows" ("<id> (<surface>): <steps>", or ["none: <why>"]) from the acceptance criteria (mis plan set; an amend goes back to approval)';
  assert.deepEqual(judge(undefined), ['PARTIAL', [noFlows]]);
  assert.deepEqual(judge([]), ['PARTIAL', [noFlows]]);
  assert.deepEqual(judge(undefined, [], {}), ['VERIFIED', []]);
  assert.deepEqual(judge(undefined, [], { flowsRequired: false }), ['VERIFIED', []]);
  assert.deepEqual(judge(['none: refactor only']), ['VERIFIED', []]);
  const flows = ['login (web): open, sign in', 'export (cli): run export'];
  const qf = (status, map, over) => ev('qa-flow', status, { flows: map, ...over });
  assert.deepEqual(judge(flows, [qf('PASS', { login: 'PASS', export: 'PASS' })]), ['VERIFIED', []]);
  assert.deepEqual(judge(flows, [qf('PASS', { login: 'PASS' })]), ['PARTIAL', ['flow export was not reported by qa-flow (its script prints FLOW export PASS)']]);
  // a flow id that is a key of every object (constructor) is reported only when the script printed it
  assert.deepEqual(judge(['constructor (web): x'], [qf('PASS', {})]), ['PARTIAL', ['flow constructor was not reported by qa-flow (its script prints FLOW constructor PASS)']]);
  assert.deepEqual(judge(flows, [qf('FAIL', { login: 'PASS', export: 'FAIL' })]), ['FAILED', ['flow export failed in qa-flow']]);
  assert.deepEqual(judge(flows, [qf('PASS', { login: 'FAIL', export: 'PASS' })]), ['FAILED', ['flow login failed in qa-flow']]);
  // stale evidence counts for nothing: neither reported nor failed
  assert.deepEqual(judge(flows, [qf('PASS', { login: 'FAIL' }, { treeHash: 'old' })]), ['VERIFIED', []]);
  // no qa-flow evidence at all: the check's own rules (required list) apply, no flow reason
  assert.deepEqual(judge(flows), ['VERIFIED', []]);
});
