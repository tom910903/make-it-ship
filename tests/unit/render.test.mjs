import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { renderStatus, renderReport } from '../../scripts/lib/render.mjs';
import { parseReview } from '../../scripts/lib/commands.mjs';
import { verdict } from '../../scripts/lib/verdict.mjs';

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
Guard: on; questions: on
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

// G3 (run 20261201-1556-f925): an amended plan is never approved by the run itself. Before, an amended unattended run's status said the
// approval is recorded automatically and listed no plan approval; now it asks like an attended run, and the verdict names the approval.
test('status: an unattended run whose plan was amended lists approve the plan under "Needs your decision" and no longer says the approval is recorded automatically', () => {
  const out = renderStatus({ ...state, unattended: true, planAmended: true, planHash: 'H2' }, ctx);
  assert.match(out, /^Unattended: the plan was amended during the run, so the approval is no longer recorded automatically \(mis approve plan\)$/m);
  assert.doesNotMatch(out, /recorded automatically \(by the first/);
  assert.match(out, /\nNeeds your decision:\n  - approve the plan \(mis approve plan\)\n  - answer Q1: Which IdP\?\nVerdict now: PARTIAL\n/);
  assert.match(out, /^  - plan changed after approval: mis approve plan$/m);
  assert.match(out, /\nReviews on current code:\n  spec  missing\n/, 'the spec review records no planHash, so after the amend it is not of the current plan');
  const off = renderStatus({ ...state, unattended: true, planAmended: true }, { ...ctx, guardOn: false, planApprovalOn: false });
  assert.match(off, /^  - approve the plan \(mis approve plan; the guard and questions are off, so it runs with no guard question\)$/m);
});

// G3 (run 20261201-1556-f925), critic round 2 note 5: Before, the report judged a code review by its tree only; after an amend a code
// review of an older plan reads as no longer valid and its major issues leave §8, as the verdict (currentReviews) has it.
test('report: after an amend a code review of an older plan is 이전 계획 기준(무효) and its major issues are not listed; a run never amended reads as before', () => {
  const TEMPLATE = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
  const s = { ...state, state: 'EXECUTING', planHash: 'H2', plan: { goal: 'Add login', tasks: [{ id: 'T1', title: 'form', status: 'DONE', attempts: 1, acceptance: ['a'] }] },
    reviews: [{ kind: 'quality', treeHash: T, planHash: 'H1', blocking: 0, major: 2, file: 'reviews/1-quality.md' }] };
  const report = (st) => renderReport(TEMPLATE, { state: st, ctx, verdict: verdict(st, ctx), changes: [], guardOn: true, planApprovalOn: true, generatedAt: 'now' });
  const before = report(s);
  assert.match(before, /^- quality: blocking 0, major 2 — 현재 코드 기준 \(`reviews\/1-quality\.md`\)$/m);
  assert.match(before, /^- quality 리뷰의 major 이슈 2건 확인 필요 \(`reviews\/1-quality\.md`\)$/m);
  const after = report({ ...s, planAmended: true });
  assert.match(after, /^- quality: blocking 0, major 2 — 이전 계획 기준\(무효\) \(`reviews\/1-quality\.md`\)$/m);
  assert.doesNotMatch(after, /major 이슈/);
  assert.match(report({ ...s, planAmended: true, reviews: [{ ...s.reviews[0], planHash: 'H2' }] }), /— 현재 코드 기준 [\s\S]*quality 리뷰의 major 이슈 2건/, 'a review of the current plan counts');
});

// G3 (run 20261201-1556-f925), criterion 7: Before, the report did not show the 3D checks a plan marks blocked or n/a; now §6 lists each
// with its reason as not counted toward the verdict, in the order of the eight names (not of the map); run ones and a plan without
// "3d": true add no line.
test('report §6: each 3D check the plan marks blocked or n/a is listed with its reason as not counted toward the verdict', () => {
  const TEMPLATE = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
  const checks = { 'qa-3d-drawn': 'run', 'qa-3d-motion': 'run', 'qa-3d-fallback': 'run', 'qa-3d-budget': 'run', 'qa-3d-model': 'run',
    'qa-3d-fps': 'blocked: no device', 'qa-3d-input': 'n/a: the lamp only turns by itself', 'qa-3d-game': 'n/a: not a game' };
  const plan = { goal: 'Show the lamp', tasks: [{ id: 'T1', title: 'lamp', status: 'DONE', attempts: 1, acceptance: ['a'] }] };
  const report = (p) => renderReport(TEMPLATE, { state: { ...state, plan: p }, ctx, verdict: verdict({ ...state, plan: p }, ctx), changes: [], guardOn: true, planApprovalOn: true, generatedAt: 'now' });
  const six = (md) => md.split('## 6. 검증하지 못한 영역과 이유\n')[1].split('\n## ')[0].split('\n');
  assert.deepEqual(six(report({ ...plan, '3d': true, '3dProposal': { checks } })).filter((l) => l.includes('3D 검사')), [
    '- 3D 검사 `qa-3d-input`: 해당 없음 (계획) — the lamp only turns by itself; 판정에는 반영되지 않음',
    '- 3D 검사 `qa-3d-game`: 해당 없음 (계획) — not a game; 판정에는 반영되지 않음',
    '- 3D 검사 `qa-3d-fps`: BLOCKED (계획) — no device; 판정에는 반영되지 않음',
  ]);
  assert.doesNotMatch(report({ ...plan, '3d': false, '3dReason': 'a settings form' }), /3D 검사/);
  assert.doesNotMatch(report(plan), /3D 검사/);
});

// G4 (run 20261202-1705-e7f4), 3d.md:217: Before, no report line named AR placement or AR frame rate; now a "3d": true plan of tier level 5
// (AR) gets one §6 line right after its 3D check lines: both, on real devices, BLOCKED for mis (manual checks 13 and 14) and not counted
// toward the verdict. Levels 2, 3, 4 and 6, a proposal without a tier (as in the test above) and "3d": false get none; the other lines stay.
test('report §6 (G4): a tier 5 (AR) plan gets one line after the 3D check lines naming AR placement and AR frame rate on real devices as BLOCKED (manual checks 13 and 14), not counted toward the verdict; other levels and no tier get none', () => {
  const TEMPLATE = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
  const checks = { 'qa-3d-drawn': 'run', 'qa-3d-motion': 'run', 'qa-3d-fallback': 'run', 'qa-3d-budget': 'run', 'qa-3d-model': 'run', 'qa-3d-input': 'run',
    'qa-3d-game': 'n/a: not a game', 'qa-3d-fps': 'blocked: no device' };
  const plan = (tier, on = true) => ({ goal: 'Place the chair', tasks: [{ id: 'T1', title: 'chair', status: 'DONE', attempts: 1, acceptance: ['a'] }],
    '3d': on, '3dProposal': { ...(tier && { tier }), checks } });
  const tier = (level) => ({ level, belowFails: 'a still image cannot stand in the room' });
  const report = (p) => renderReport(TEMPLATE, { state: { ...state, plan: p }, ctx, verdict: verdict({ ...state, plan: p }, ctx), changes: [], guardOn: true, planApprovalOn: true, generatedAt: 'now' });
  const six = (p) => report(p).split('## 6. 검증하지 못한 영역과 이유\n')[1].split('\n## ')[0].split('\n');
  const AR = '- 실기기의 AR 배치와 AR 프레임 속도: BLOCKED (tier 5 계획) — mis로는 검사할 수 없어 수동 점검 13과 14(`docs/manual-checks.md`)로 확인; 판정에는 반영되지 않음';
  const four = six(plan(tier(4))), at = four.indexOf('- 3D 검사 `qa-3d-fps`: BLOCKED (계획) — no device; 판정에는 반영되지 않음') + 1;
  assert.deepEqual(four.filter((l) => l.includes('3D 검사')), ['- 3D 검사 `qa-3d-game`: 해당 없음 (계획) — not a game; 판정에는 반영되지 않음',
    '- 3D 검사 `qa-3d-fps`: BLOCKED (계획) — no device; 판정에는 반영되지 않음']);
  assert.deepEqual(six(plan(tier(5))), [...four.slice(0, at), AR, ...four.slice(at)], 'level 5: this one line more, right after the 3D check lines');
  for (const level of [2, 3, 6]) assert.deepEqual(six(plan(tier(level))), four, `level ${level}`);
  assert.deepEqual(six(plan(undefined)), four, 'a proposal without a tier');
  assert.doesNotMatch(report(plan(tier(5), false)), /AR 배치|3D 검사/, '"3d": false');
  assert.deepEqual(verdict({ ...state, plan: plan(tier(5)) }, ctx), verdict({ ...state, plan: plan(tier(4)) }, ctx), 'the verdict is as for level 4');
});

// G13, G21: the guard and plan-approval settings as mis status read them; with either on mis approve plan asks, so only with both off
// are approvals recorded with no guard question; with the guard off and plan approval on, the continue and config approvals still are
// (run 20261120-1436-15e6). The approvals recorded with the guard off are counted, whatever the state now. G41 (run 20261202-0757-da3c):
// the second setting is questions (off by default), switched by mis setup questions
test('status: the Guard line shows the guard and the plan-approval setting in each of their four states, and counts the approvals recorded with the guard off', () => {
  const guard = (s, c) => renderStatus(s, c).split('\n').filter((l) => l.startsWith('Guard:'));
  const s = { ...state, approvals: [{ action: 'plan', guardOff: true }, { action: 'config' }, { action: 'continue', auto: true }, { action: 'continue', guardOff: true }] };
  for (const [guardOn, planApprovalOn, g, p] of [
    [true, true, 'Guard: on', 'questions: on'],
    [true, false, 'Guard: on', 'questions: off (mis approve plan still asks while the guard is on)'],
    [false, true, 'Guard: off (continue and config approvals are recorded with no guard question; mis setup guard on turns it on)', 'questions: on (mis approve plan asks even with the guard off)'],
    [false, false, 'Guard: off (approvals are recorded with no guard question; mis setup guard on turns it on)', 'questions: off (mis setup questions on turns it on)'],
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
  assert.deepEqual(line(false, false), ['  - approve the plan (mis approve plan; the guard and questions are off, so it runs with no guard question)']);
});

// G41 (run 20261202-0757-da3c): report section 8 names the questions setting. Before, its mis approve plan line named plan approval
// (계획 승인 확인) and mis setup plan-approval on; now questions (질문 설정) and mis setup questions on, in each of the four states
test('report §8: the mis approve plan line names the questions setting in each of the four states', () => {
  const TEMPLATE = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
  const s = { ...state, plan: { goal: 'Add login', tasks: [{ id: 'T1', title: 'form', status: 'DONE', attempts: 1, acceptance: ['a'] }] } };
  const line = (guardOn, planApprovalOn) => renderReport(TEMPLATE, { state: s, ctx, verdict: verdict(s, ctx), changes: [], guardOn, planApprovalOn, generatedAt: 'now' })
    .split('## 8. ')[1].split('## 9. ')[0].split('\n').filter((l) => l.includes('mis approve plan'));
  const ASKS = '- 질문 설정(questions)이 켜져 있어 `mis approve plan`은 확인 창으로 묻는다.';
  assert.deepEqual(line(true, true), [ASKS]);
  assert.deepEqual(line(false, true), [ASKS]);
  assert.deepEqual(line(true, false), ['- 질문 설정(questions)이 꺼져 있지만 가드가 켜져 있어 `mis approve plan`은 확인 창으로 묻는다.']);
  assert.deepEqual(line(false, false), ['- 질문 설정(questions)과 가드가 모두 꺼져 있어 `mis approve plan`은 묻지 않고 실행되며 확인 창 없이 기록된다(`mis setup questions on`으로 켜면 묻는다).']);
});

// G41 (run 20261202-0757-da3c): Before, §8's decision line named the approval gate (승인 단계 질문 대신) and a config approval recorded with
// no question showed only in the count; now the line says the agent decided instead of asking, and each such config approval has its own
// line (a config approval the guard asked for, and other approvals, stay in the count only)
test('report §8: the decisions the agent took instead of asking, and each config approval recorded with no question on its own line', () => {
  const TEMPLATE = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
  const s = { ...state, plan: { goal: 'Add login', tasks: [{ id: 'T1', title: 'form', status: 'DONE', attempts: 1, acceptance: ['a'] }] },
    approvals: [{ action: 'config', configHash: 'h1', at: 't1', guardOff: true }, { action: 'config', configHash: 'h2', at: 't2' }, { action: 'plan', at: 't3', guardOff: true }] };
  const gateDecisions = [{ id: 'D-1', decision: 'Name it mul', rationale: 'the short name', active: true }, { id: 'D-2', decision: 'Call it times', rationale: 'first idea', active: false, supersededBy: 'D-1' }];
  const s8 = renderReport(TEMPLATE, { state: s, ctx, verdict: verdict(s, ctx), changes: [], gateDecisions, guardOn: true, planApprovalOn: true, generatedAt: 'now' })
    .split('## 8. ')[1].split('## 9. ')[0].split('\n');
  assert.deepEqual(s8.filter((l) => l.includes('에이전트가 정한 결정')), ['- 묻는 대신 에이전트가 정한 결정: Name it mul — the short name (D-1)', '- 묻는 대신 에이전트가 정한 결정: Call it times — first idea (D-2, D-1로 대체됨)']);
  assert.deepEqual(s8.filter((l) => l.includes('확인 창 없이')), ['- 가드가 꺼진 상태에서 확인 창 없이 기록된 승인이 2건 있다.',
    '- 확인 창 없이 기록된 설정 승인(`mis approve config`): t1, configHash `h1` — 승인된 `.make-it-ship.json`에서 필수 check가 빠지거나 바뀌지 않았는지 확인해야 한다.']);
});

// X8 (run 20261211-1105-e734): Before, the report named no plan amend (mis status names one only for an unattended run); now §8 has one
// line per amend the caller passes from the run's events, with its time and the new plan's task count, and none without an amend
test('report §8 (X8): one line per plan amend, in the order given, with its time and task count; none without an amend', () => {
  const TEMPLATE = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
  const s = { ...state, plan: { goal: 'Add login', tasks: [{ id: 'T1', title: 'form', status: 'DONE', attempts: 1, acceptance: ['a'] }] } };
  const amendLines = (amends) => renderReport(TEMPLATE, { state: s, ctx, verdict: verdict(s, ctx), changes: [], amends, guardOn: true, planApprovalOn: true, generatedAt: 'now' })
    .split('## 8. ')[1].split('## 9. ')[0].split('\n').filter((l) => l.includes('계획 변경(amend)'));
  const amends = [{ at: '2026-12-11T01:02:03.004Z', type: 'plan', planHash: 'H2', tasks: 2, amended: true }, { at: '2026-12-11T05:06:07.008Z', type: 'plan', planHash: 'H3', tasks: 3, amended: true }];
  assert.deepEqual(amendLines(amends), ['- 실행 중 계획 변경(amend): 2026-12-11T01:02:03.004Z, 작업 2개', '- 실행 중 계획 변경(amend): 2026-12-11T05:06:07.008Z, 작업 3개']);
  assert.deepEqual(amendLines([]), []);
  assert.deepEqual(amendLines(undefined), [], 'a caller that passes none');
});

// G45 (run 20261215-1322-e1d4): a fast run has a Fast: status line and one report decision naming the cap; other runs have neither
test('a fast run has a Fast: status line and a report decision with the cap; a run that is not fast has neither', () => {
  const out = renderStatus({ ...state, fast: true }, { ...ctx, parallelMax: 4 });
  assert.match(out, /^Fast: on, at most 4 implementers at once \(parallel\.max\)/m);
  assert.doesNotMatch(renderStatus(state, { ...ctx, parallelMax: 4 }), /^Fast:/m);
  const TEMPLATE = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
  const rep = (s0) => { const s = { ...s0, plan: { ...s0.plan, tasks: s0.plan.tasks.map((x) => ({ ...x, acceptance: ['a'] })) } }; return renderReport(TEMPLATE, { state: s, ctx: { ...ctx, parallelMax: 4 }, verdict: verdict(s, ctx), changes: [], guardOn: true, planApprovalOn: true, generatedAt: 'now' }); };
  assert.match(rep({ ...state, fast: true }), /빠른 실행 \(mis start --fast\).*최대 4개/);
  assert.doesNotMatch(rep(state), /빠른 실행/);
});

// G45 (run 20261215-1322-e1d4, T3): the WIP commits of a fast run
test('status and report name each WIP commit: still on the branch with mis worktree unwip, or no longer on it', () => {
  const wip = [{ commit: 'a'.repeat(40), parent: 'b'.repeat(40), index: 'c'.repeat(40), task: 'T1', at: 'now' }, { commit: 'd'.repeat(40), parent: 'a'.repeat(40), index: 'e'.repeat(40), task: 'T2', at: 'now' }];
  const s0 = { ...state, fast: true, wip };
  const c = { ...ctx, parallelMax: 3, wipOnBranch: ['a'.repeat(40)] };
  const out = renderStatus(s0, c);
  assert.match(out, /^WIP: aaaaaaa mis: WIP before the worktrees of run .* is on the branch; mis worktree unwip takes it off$/m);
  assert.doesNotMatch(out, /WIP: ddddddd/);
  assert.doesNotMatch(renderStatus(state, c), /^WIP:/m);
  const TEMPLATE = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
  const s = { ...s0, plan: { ...s0.plan, tasks: s0.plan.tasks.map((x) => ({ ...x, acceptance: ['a'] })) } };
  const rep = renderReport(TEMPLATE, { state: s, ctx: c, verdict: verdict(s, ctx), changes: [], guardOn: true, planApprovalOn: true, generatedAt: 'now' });
  assert.match(rep, /WIP 커밋 aaaaaaa .*아직 현재 브랜치에 있다.*mis worktree unwip/);
  assert.match(rep, /WIP 커밋 ddddddd .*더 이상 없다/);
});

// G49 (run 20261216-1039-cadc): the delegation trail, the handover decisions and the per-provider comparison table
const TEMPLATE49 = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
const s49 = { runId: '20261019-0953-ab12', state: 'EXECUTING', mode: 'standard', plan: { goal: 'G', tasks: [{ id: 'T1', title: 'form', status: 'DONE', attempts: 1, acceptance: ['a'] }, { id: 'T2', title: 'session', status: 'TODO', attempts: 2, acceptance: ['b'] }] }, evidence: [], notes: [{ kind: 'second-opinion', text: 'x' }] };
const c49 = { treeHash: T, configHash: C, required: ['unit'], guardOn: true, planApprovalOn: true };
const rep49 = (s) => renderReport(TEMPLATE49, { state: s, ctx: c49, verdict: verdict(s, c49), changes: [], guardOn: true, planApprovalOn: true, generatedAt: 'now' });
const d = (task, provider, result, more = {}) => ({ kind: 'delegation', task, provider, result, at: 'now', ...more });

test('a run without delegation notes renders its status and report exactly as before (hashes of the output before G49)', async () => {
  const { createHash } = await import('node:crypto');
  const h = (x) => createHash('sha256').update(x).digest('hex').slice(0, 16);
  assert.equal(h(renderStatus(s49, c49)), 'd6194f1e230907aa');
  assert.equal(h(rep49(s49)), 'f439e7cd7120b197');
});

test('delegation notes: trail on the task lines, a handover decision per provider, and the comparison table with a Claude row and a findings column', () => {
  const notes = [
    d('T1', 'local', 'ready'),
    d('T1', 'local', 'fail', { attempt: 1, tokens: { input: 10, output: 5 }, findings: 1 }),
    d('T1', 'local', 'fail', { attempt: 2, role: 'fixer', tokens: { input: 1, output: 1 } }),
    d('T1', 'codex', 'pass', { attempt: 1, reason: 'Claude 사용량 한도', tokens: { input: 100, output: 50 }, findings: 2 }),
    d('T2', 'codex', 'exhausted', { attempt: 1 }),
    d('T2', 'claude', 'pass', { attempt: 1, tokens: { input: 7, output: 3 } }),
    d('T2', 'claude', 'left-for-claude'),
  ];
  const s = { ...s49, notes };
  const trail1 = 'local ✗ → local(fixer) ✗ → codex ✓', re1 = trail1.replace('(', '\\(').replace(')', '\\)');
  assert.match(renderStatus(s, c49), new RegExp(`^  \\[DONE\\] T1 form · ${re1}$`, 'm'));
  assert.match(renderStatus(s, c49), /^  \[TODO\] T2 session \(attempt 2\) · codex ⊘ → claude ✓ → left for Claude$/m);
  const rep = rep49(s);
  assert.match(rep, new RegExp(`T1 form — 수용 기준: a — 구현: ${re1}`));
  assert.match(rep, /위임: T1 → codex \(Claude 사용량 한도\)/);
  assert.match(rep, /\| local \| 1 \| 0\/1 \| 1 \| 1 \| 1 \| 17 \|/);
  assert.match(rep, /\| codex \| 2 \| 1\/2 \| 0 \| 1 \| 2 \| 150 \|/);
  assert.match(rep, /\| claude \| 1 \| 1\/1 \| 0 \| 0 \| 0 \| 10 \|/);
  assert.match(rep, /\| provider \| 작업 \| 1회차 check 통과율 \| 재시도 \| 승계 \| 리뷰 지적 \| 토큰 \|/);
});

test('review notes put findings on the implementing provider without a step, a first try or an escalation; runner errors stay out of the table', () => {
  const s = { ...s49, notes: [
    d('T1', 'codex', 'pass', { attempt: 1, tokens: { input: 1, output: 1 } }),
    d('T1', 'codex', 'review', { findings: 3 }),
    d('T2', 'claude', 'pass', { attempt: 1 }),
    d('T2', 'claude', 'review', { findings: 2 }),
    d('T2', 'runner', 'error'),
  ] };
  const rep = rep49(s);
  assert.match(rep, /\| codex \| 1 \| 1\/1 \| 0 \| 0 \| 3 \| 2 \|/);
  assert.match(rep, /\| claude \| 1 \| 1\/1 \| 0 \| 0 \| 2 \| 0 \|/);
  assert.doesNotMatch(rep, /\| runner \|/);
  assert.match(renderStatus(s, c49), /^  \[DONE\] T1 form · codex ✓$/m);
});

test('a review note whose provider has no pass or fail on the task still puts its findings on that provider\'s row', () => {
  const s = { ...s49, notes: [d('T1', 'claude', 'review', { findings: 2 })] };
  assert.match(rep49(s), /\| claude \| 0 \| 0\/0 \| 0 \| 0 \| 2 \| 0 \|/);
});

// G51 (run 20261217-0807-8858): the user flows block, with the flows' screenshots linked
const TEMPLATE51 = fileURLToPath(new URL('../../templates/report.md', import.meta.url));
const flowsOf = (flows, evidence = [], shots) => {
  const s = { ...s49, plan: { ...s49.plan, flows }, evidence };
  return renderReport(TEMPLATE51, { state: s, ctx: { ...c49, required: [] }, verdict: verdict(s, c49), changes: [], guardOn: true, planApprovalOn: true, generatedAt: 'now', ...(shots ? { shots } : {}) });
};
const FLOWS = ['login (web): sign in', 'export (cli): run export'];

test('flows block: PASS, FAIL and no report per flow with the evidence id and status, and only that flow\'s files linked', () => {
  const ev = [{ id: 'E7', check: 'qa-flow', status: 'PASS', treeHash: T, configHash: C, flows: { login: 'PASS' } }];
  const out = flowsOf(FLOWS, ev, ['login-1.png', 'login-2.png', 'export.txt', 'login-x.png', 'logins-1.png', 'evil](x).png', 'Login-1.png', 'export-1.txt']);
  assert.match(out, /사용자 흐름 \(qa-flow, 스크린샷은 증거\):/);
  assert.match(out, /login \(web\): sign in.*PASS.*E7/);
  assert.match(out, /export \(cli\): run export.*보고 없음.*E7/);
  assert.match(out, /!\[login-1\.png\]\(screens\/login-1\.png\) !\[login-2\.png\]\(screens\/login-2\.png\)/);
  assert.match(out, /\[export\.txt\]\(screens\/export\.txt\)/);
  assert.doesNotMatch(out, /login-x|logins-1|evil|Login-1|export-1/);
  assert.match(flowsOf(['constructor (web): x'], [{ ...ev[0], flows: {} }]), /constructor \(web\): x: 보고 없음/);
  const bad = flowsOf(FLOWS, [{ ...ev[0], status: 'FAIL', flows: { login: 'FAIL' } }]);
  assert.match(bad, /login \(web\): sign in.*FAIL/);
});

test('flows block: STALE evidence is shown, no qa-flow evidence says it did not run', () => {
  const ev = [{ id: 'E7', check: 'qa-flow', status: 'PASS', treeHash: 'old', configHash: C, flows: { login: 'PASS' } }];
  assert.match(flowsOf(FLOWS, ev), /login \(web\).*E7.*STALE/);
  assert.match(flowsOf(FLOWS), /login \(web\): sign in.*\(qa-flow 미실행\)/);
});

test('flows block: none renders one line, no flows renders nothing', () => {
  assert.match(flowsOf(['none: no user-facing change']), /^사용자 흐름: none: no user-facing change$/m);
  assert.doesNotMatch(flowsOf(['none: x']), /사용자 흐름 \(qa-flow/);
  assert.doesNotMatch(flowsOf(undefined), /사용자 흐름/);
  assert.doesNotMatch(flowsOf([]), /사용자 흐름/);
});
