import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderStatus } from '../../scripts/lib/render.mjs';
import { parseReview } from '../../scripts/lib/commands.mjs';

const T = 't1', C = 'c1';
const state = {
  runId: '20261019-0953-ab12', state: 'AWAITING_APPROVAL', mode: 'standard', modeReasons: ['new feature'], riskFlags: ['auth'],
  plan: { goal: 'Add login', tasks: [{ id: 'T1', title: 'form', status: 'DONE', attempts: 1 }, { id: 'T2', title: 'session', status: 'IN_PROGRESS', attempts: 2 }] },
  evidence: [{ id: 'E1', check: 'unit', status: 'PASS', treeHash: 'old', configHash: C }, { id: 'E2', check: 'lint', status: 'PASS', treeHash: T, configHash: C }],
  reviews: [{ kind: 'spec', treeHash: T, blocking: 0, major: 1 }, { kind: 'quality', treeHash: 'old', blocking: 0, major: 0 }],
  interview: [{ id: 'Q1', impact: 'HIGH', question: 'Which IdP?', answer: null }, { id: 'Q2', impact: 'LOW', question: 'Color?', answer: 'blue' }],
  blockedReason: null,
};
const ctx = { treeHash: T, configHash: C, required: ['unit', 'lint', 'e2e'], dependencyChanged: false, guardOn: true, planApprovalOn: true };

test('status snapshot', () => {
  const expected = `MIS run 20261019-0953-ab12 · AWAITING_APPROVAL · mode standard (new feature)
Goal: Add login
Risk flags: auth
Runtime extensions: 0 (a run past its deadline extends it itself)
Guard: on; plan approval: on
Tasks (1/2 done):
  [DONE] T1 form
  [IN_PROGRESS] T2 session (attempt 2)
Required checks:
  unit  STALE  E1
  lint  PASS  E2
  e2e  MISSING
Reviews on current code:
  spec  0 blocking / 1 major
  quality  missing
  security  missing
Open questions:
  Q1 (HIGH) Which IdP?
Needs your decision:
  - approve the plan (mis approve plan)
  - answer Q1: Which IdP?
Verdict now: PARTIAL
  - task T2 is IN_PROGRESS
  - required check unit is stale (code or config changed)
  - required check e2e is not run
  - quality review missing for current code
  - security review missing for current code
  - HIGH ambiguity Q1 unresolved
`;
  assert.equal(renderStatus(state, ctx), expected);
});

test('review parser is strict', () => {
  assert.deepEqual(parseReview('VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 2\n'), { blocking: 0, major: 2 });
  assert.throws(() => parseReview('All good, no issues.'), /BLOCKING/);
  assert.throws(() => parseReview('BLOCKING: 0\n'), /MAJOR/);
  assert.throws(() => parseReview('BLOCKING: 0\nMAJOR: 0\nBLOCKING: 1\n'), /exactly one "BLOCKING/);
  assert.throws(() => parseReview('BLOCKING: none\nMAJOR: 0\n'), /BLOCKING/);
  assert.throws(() => parseReview('**BLOCKING: 0**\nMAJOR: 0\n'), /BLOCKING/);
});

// G10: an unattended run says so and does not ask for the plan approval. G27: every run extends its runtime limit itself, so the
// count of those automatic extensions is its own line, attended runs included.
test('status: an unattended run has an Unattended: line and "Needs your decision" no longer lists the plan approval; every run has a Runtime extensions: line counting the automatic ones', () => {
  const approvals = [{ action: 'continue', auto: true, deadlineAt: 'd1' }, { action: 'continue', auto: true, deadlineAt: 'd2' }, { action: 'continue' }];
  const out = renderStatus({ ...state, unattended: true, approvals }, ctx);
  assert.match(out, /^Unattended: the plan approval is recorded automatically \(by the first mis task <id> start or mis worktree add <id>, once the gates pass\)$/m);
  assert.match(out, /^Runtime extensions: 2 \(a run past its deadline extends it itself\)$/m);
  assert.doesNotMatch(out, /approve the plan/);
  assert.match(out, /\nNeeds your decision:\n  - answer Q1: Which IdP\?\nVerdict now:/);
  const attended = renderStatus({ ...state, approvals }, ctx);
  assert.doesNotMatch(attended, /Unattended/, 'attended: no such line');
  assert.match(attended, /^Runtime extensions: 2 \(a run past its deadline extends it itself\)$/m, 'attended runs extend it too');
});

// G13, G21: the guard and plan-approval settings as mis status read them; with either on mis approve plan asks, so only with both off
// are approvals recorded with no guard question; with the guard off and plan approval on, the continue and config approvals still are
// (run 20261120-1436-15e6). The approvals recorded with the guard off are counted, whatever the state now.
test('status: the Guard line shows the guard and the plan-approval setting in each of their four states, and counts the approvals recorded with the guard off', () => {
  const guard = (s, c) => renderStatus(s, c).split('\n').filter((l) => l.startsWith('Guard:'));
  const s = { ...state, approvals: [{ action: 'plan', guardOff: true }, { action: 'config' }, { action: 'continue', auto: true }, { action: 'continue', guardOff: true }] };
  for (const [guardOn, planApprovalOn, g, p] of [
    [true, true, 'Guard: on', 'plan approval: on'],
    [true, false, 'Guard: on', 'plan approval: off (mis approve plan still asks while the guard is on)'],
    [false, true, 'Guard: off (continue and config approvals are recorded with no guard question; mis setup guard on turns it on)', 'plan approval: on (mis approve plan asks even with the guard off)'],
    [false, false, 'Guard: off (approvals are recorded with no guard question; mis setup guard on turns it on)', 'plan approval: off (mis setup plan-approval on turns it on)'],
  ]) {
    assert.deepEqual(guard(state, { ...ctx, guardOn, planApprovalOn }), [`${g}; ${p}`], `guard ${guardOn}, plan approval ${planApprovalOn}`);
    assert.deepEqual(guard(s, { ...ctx, guardOn, planApprovalOn }), [`${g}; approvals recorded with it off: 2; ${p}`], `guard ${guardOn}, plan approval ${planApprovalOn}`);
  }
});

// G21: the plan-approval line under "Needs your decision" reads as at d033848 when mis approve plan asks (the guard or plan approval
// on) and says it runs with no guard question only when both are off.
test('status at plan approval: "Needs your decision" says mis approve plan runs with no guard question only with the guard and plan approval off', () => {
  const line = (guardOn, planApprovalOn) => renderStatus(state, { ...ctx, guardOn, planApprovalOn }).split('\n').filter((l) => l.includes('approve the plan'));
  for (const [g, p] of [[true, true], [true, false], [false, true]]) assert.deepEqual(line(g, p), ['  - approve the plan (mis approve plan)'], `guard ${g}, plan approval ${p}`);
  assert.deepEqual(line(false, false), ['  - approve the plan (mis approve plan; the guard and plan approval are off, so it runs with no guard question)']);
});
