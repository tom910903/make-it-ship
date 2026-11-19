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
const ctx = { treeHash: T, configHash: C, required: ['unit', 'lint', 'e2e'], dependencyChanged: false, guardOn: true };

test('status snapshot', () => {
  const expected = `MIS run 20261019-0953-ab12 · AWAITING_APPROVAL · mode standard (new feature)
Goal: Add login
Risk flags: auth
Guard: on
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

// G10: an unattended run says so, counts the runtime extensions mis recorded, and does not ask for the plan approval.
test('status of an unattended run: an Unattended: line counts the automatic extensions; "Needs your decision" no longer lists the plan approval', () => {
  const s = { ...state, unattended: true, approvals: [{ action: 'continue', auto: true, deadlineAt: 'd1' }, { action: 'continue', auto: true, deadlineAt: 'd2' }, { action: 'continue' }] };
  const out = renderStatus(s, ctx);
  assert.match(out, /^Unattended: the plan approval and runtime-limit extensions are recorded automatically \(the approval by the first mis task <id> start or mis worktree add <id>, once the gates pass\); runtime extensions so far: 2$/m);
  assert.doesNotMatch(out, /approve the plan/);
  assert.match(out, /\nNeeds your decision:\n  - answer Q1: Which IdP\?\nVerdict now:/);
  assert.doesNotMatch(renderStatus(state, ctx), /Unattended/, 'attended: no such line');
});

// G13: the guard state as mis status read it; the approvals recorded with it off are counted, whatever the state now.
test('status shows Guard: on, or Guard: off saying approvals are recorded with no guard question and how to turn it on; approvals recorded with it off are counted', () => {
  const guard = (s, c) => renderStatus(s, c).split('\n').filter((l) => l.startsWith('Guard:'));
  const OFF = 'Guard: off (approvals are recorded with no guard question; mis setup guard on turns it on)';
  assert.deepEqual(guard(state, { ...ctx, guardOn: false }), [OFF]);
  const s = { ...state, approvals: [{ action: 'plan', guardOff: true }, { action: 'config' }, { action: 'continue', auto: true }, { action: 'continue', guardOff: true }] };
  assert.deepEqual(guard(s, ctx), ['Guard: on; approvals recorded with it off: 2']);
  assert.deepEqual(guard(s, { ...ctx, guardOn: false }), [`${OFF}; approvals recorded with it off: 2`]);
});

// G17: with the guard off mis approve plan runs with no guard question; the line stays under "Needs your decision" (guard on: the snapshot).
test('status at plan approval with the guard off: "Needs your decision" says mis approve plan runs with no guard question', () => {
  assert.match(renderStatus(state, { ...ctx, guardOn: false }), /\nNeeds your decision:\n  - approve the plan \(mis approve plan; the guard is off, so it runs with no guard question\)\n  - answer Q1: Which IdP\?\n/);
});
