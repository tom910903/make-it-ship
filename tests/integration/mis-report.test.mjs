import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync, appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, write, mis, passingReview } from '../helpers.mjs';
import { stateRoot } from '../../scripts/lib/state.mjs';

const CFG = { version: 1, checks: { unit: { argv: ['node', '--test', 'test.mjs'] } } };
const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json ?? r.out; };
const REVIEW = 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nChecked lib.mjs: mul() matches the criterion; test.mjs covers add.\n';

function quickRun() {
  const dir = makeRepo({
    '.make-it-ship.json': CFG,
    'lib.mjs': 'export const add = (a, b) => a + b;\n',
    'test.mjs': "import {test} from 'node:test'; import assert from 'node:assert'; import {add} from './lib.mjs'; test('add', () => assert.equal(add(1,2),3));\n",
  });
  write(dir, { '../plan-q.json': { goal: 'Add mul()', tasks: [{ id: 'T1', title: 'mul', acceptance: ['mul(2,3)===6'] }], howToRun: ['node --test test.mjs'] } });
  ok(mis(dir, ['start', '--input', 'add mul']));
  ok(mis(dir, ['plan', 'set', '../plan-q.json']));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'one function']));
  ok(mis(dir, ['task', 'T1', 'start']));
  write(dir, { 'lib.mjs': 'export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n' });
  return dir;
}

test('quick run end-to-end: no review → PARTIAL; with review → VERIFIED; report has the 8 sections', () => {
  const dir = quickRun();
  ok(mis(dir, ['interview', 'add', JSON.stringify({ question: 'Overflow behavior?', impact: 'MED' })]));
  ok(mis(dir, ['interview', 'resolve', 'Q1', 'use JS number semantics']));
  ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  let v = ok(mis(dir, ['verdict']));
  assert.equal(v.verdict, 'PARTIAL');
  assert.ok(v.reasons.includes('quality review missing for current code'));
  write(dir, { '../rev.md': REVIEW });
  ok(mis(dir, ['review', 'add', 'quality', '../rev.md']));
  v = ok(mis(dir, ['verdict']));
  assert.equal(v.verdict, 'VERIFIED', v.reasons.join());
  const r = ok(mis(dir, ['report']));
  assert.equal(r.verdict, 'VERIFIED');
  assert.equal(r.state, 'REPORTED');
  const md = readFileSync(join(dir, r.path), 'utf8');
  for (const h of ['## 1. 목표와 달성 여부', '## 2. 작업 상태', '## 3. 변경한 기능과 주요 파일', '## 4. 수행한 검증과 실제 결과',
    '## 6. 검증하지 못한 영역과 이유', '## 7. 코드 변경 이후 무효가 된 검증', '## 8. 사용자 결정·배포 전 주의사항', '## 9. 실행·확인 방법', '## 정직성 표기']) {
    assert.ok(md.includes(h), `missing ${h}`);
  }
  assert.match(md, /lib\.mjs/);
  assert.match(md, /node --test test\.mjs/);
  assert.match(md, /VERIFIED/);
  assert.match(md, /토큰 예산/);
  const guardNote = md.match(/^- \*\*가드 상태\*\*:[^\n]*$/m)?.[0] ?? '';
  assert.match(guardNote, /mis approve[^\n]*MIS_STATE_HOME[^\n]*`mis setup guard on && mis approve plan`[^\n]*달라질 수 있다\. /, 'G13 accepted limit (Q11): an environment prefix, or the same command changing the setting first');
  // G21: the accepted limits of the plan-approval question, the list in scripts/lib/home.mjs (planApprovalOn)
  for (const re of [/훅의 시간 제한/, /저장소 밖에서 시작한 세션의 `cd <저장소> && mis approve plan`/, /한 명령으로 쓴 `mis start … && mis approve plan`/,
    /승인과 같은 명령 안의 설정 변경이나 `MIS_STATE_HOME`·`HOME` 접두사/, /`~\/\.make-it-ship\/config\.json`을 직접 고치는 것과 run 밖에서 계획 승인 확인을 끄는 것\(둘 다 가드가 켜져 있을 때만 묻는다\)/,
    /계획 승인을 미리 승인하는 `mis start --unattended`/,
    // the final reviews of run 20261120-0732-208a: wrappers the guard does not follow, tools other than Bash, hosts with no hooks
    /가드가 따라가지 못하는 래퍼 명령\(`npx`, `find -exec`, `watch`, `script` 등, 가드가 켜져 있어도 묻지 않는다\)/, /Bash가 아닌 도구가 띄운 프로그램\(플러그인의 `python_repl` 등\)/,
    /훅이 돌지 않는 호스트\(Codex 어댑터, `disableAllHooks`; 이때 `mis approve plan`은 물은 것으로 기록된다\)\./]) assert.match(guardNote, re);
  const s8 = md.split('## 8. ')[1].split('## 9. ')[0];
  assert.match(s8, /^- 원격 push·PR·배포는 사용자 승인 후에만 수행한다\.$/m, 'the guard is on in the test home: the line as before');
  assert.doesNotMatch(s8, /실행 시간 상한을 넘겨/, 'no runtime extension: no line');
  assert.doesNotMatch(s8, /가드가 꺼진/, 'no approval recorded with the guard off: no count line');
  assert.match(md, /가정: Q1 \(MED\) Overflow behavior\? → use JS number semantics/, 'resolved assumptions are listed for the user');
  // report path is excluded from the tree hash, so reporting does not make evidence stale
  assert.equal(ok(mis(dir, ['verdict'])).verdict, 'VERIFIED');
});

test('non-VERIFIED report never claims ready to ship; failing check → FAILED', () => {
  const dir = quickRun();
  write(dir, { 'test.mjs': "import {test} from 'node:test'; import assert from 'node:assert'; test('x', () => assert.equal(1,2));\n" });
  ok(mis(dir, ['check', 'unit']));
  const r = ok(mis(dir, ['report']));
  assert.equal(r.verdict, 'FAILED');
  const md = readFileSync(join(dir, r.path), 'utf8');
  assert.match(md, /배포 준비 완료 아님/);
  assert.doesNotMatch(md.replace(/배포 준비 완료 아님/g, ''), /배포 준비 완료/);
});

test('human status, block and cancel', () => {
  const dir = quickRun();
  const out = ok(mis(dir, ['status']));
  assert.match(out, /EXECUTING · mode quick/);
  assert.match(out, /\[IN_PROGRESS\] T1 mul/);
  assert.match(out, /^Guard: on; plan approval: on$/m, 'G13: the guard is on in the test home (G21: plan approval is on by default)');
  assert.match(ok(mis(dir, ['status'], { env: { MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) } })), /^Guard: off \(continue and config approvals are recorded with no guard question; mis setup guard on turns it on\); plan approval: on \(mis approve plan asks even with the guard off\)$/m, 'an empty home: guard off, plan approval on');
  const both = mkdtempSync(join(tmpdir(), 'mis-home-'));
  writeFileSync(join(both, 'config.json'), '{"planApproval":"off"}');
  assert.match(ok(mis(dir, ['status'], { env: { MIS_STATE_HOME: both } })), /^Guard: off \(approvals are recorded with no guard question; mis setup guard on turns it on\); plan approval: off \(mis setup plan-approval on turns it on\)$/m, 'both off: status reads the setting');
  const b = ok(mis(dir, ['block', 'needs', 'hardware']));
  assert.equal(b.state, 'BLOCKED');
  assert.equal(ok(mis(dir, ['verdict'])).verdict, 'BLOCKED');
  assert.notEqual(mis(dir, ['cancel']).code, 0, 'terminal BLOCKED cannot transition');
  const r = ok(mis(dir, ['report']));
  assert.equal(r.verdict, 'BLOCKED');
  assert.ok(existsSync(join(dir, r.path)));
  assert.match(readFileSync(join(dir, r.path), 'utf8'), /needs hardware/);
});

// G13: the push/PR/deploy line follows the guard state at report time; approvals recorded with it off are counted from their records.
test('report section 8: the push/PR/deploy line follows the guard state at report time, and approvals recorded with the guard off are counted', () => {
  const dir = quickRun(), off = { env: { MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) } }; // an empty home: the guard is off
  const s8 = (r) => readFileSync(join(dir, r.path), 'utf8').split('## 8. ')[1].split('## 9. ')[0];
  ok(mis(dir, ['approve', 'config'], off));
  ok(mis(dir, ['approve', 'config']));
  ok(mis(dir, ['task', 'T1', 'done']));
  const a = s8(ok(mis(dir, ['report'], off)));
  assert.match(a, /^- 가드가 꺼진 상태에서 확인 창 없이 기록된 승인이 1건 있다\.$/m);
  assert.match(a, /^- 가드가 꺼져 있어 원격 push·PR·배포 전에 아무것도 묻지 않는다[^\n]*mis setup guard on/m);
  assert.doesNotMatch(a, /사용자 승인 후에만 수행한다\./);
  const b = s8(ok(mis(dir, ['report'])));
  assert.match(b, /^- 가드가 꺼진 상태에서 확인 창 없이 기록된 승인이 1건 있다\.$/m, 'counted from the records, whatever the state now');
  assert.match(b, /^- 원격 push·PR·배포는 사용자 승인 후에만 수행한다\.$/m);
  assert.doesNotMatch(b, /아무것도 묻지 않는다/);
});

// G21: section 8 states the plan-approval setting at report time (report() reads planApprovalOn()): with it or the guard on,
// mis approve plan asks; with both off it runs with no question and is recorded with no guard question.
test('report section 8: the plan-approval line says mis approve plan asks with plan approval or the guard on, and runs with no question with both off', () => {
  const dir = quickRun();
  const home = (config) => { const h = mkdtempSync(join(tmpdir(), 'mis-home-')); if (config) writeFileSync(join(h, 'config.json'), config); return { env: { MIS_STATE_HOME: h } }; };
  const line = (opts) => readFileSync(join(dir, ok(mis(dir, ['report'], opts)).path), 'utf8').split('## 8. ')[1].split('## 9. ')[0].split('\n').filter((l) => l.includes('mis approve plan'));
  ok(mis(dir, ['task', 'T1', 'done']));
  const ASKS = '- 계획 승인 확인이 켜져 있어 `mis approve plan`은 확인 창으로 묻는다.';
  assert.deepEqual(line(home()), [ASKS], 'an empty home: the guard off, plan approval on (the default)');
  assert.deepEqual(line({}), [ASKS], 'the test home: the guard on, plan approval on');
  assert.deepEqual(line(home('{"guard":"on","planApproval":"off"}')), ['- 계획 승인 확인이 꺼져 있지만 가드가 켜져 있어 `mis approve plan`은 확인 창으로 묻는다.']);
  assert.deepEqual(line(home('{"planApproval":"off"}')), ['- 계획 승인 확인과 가드가 모두 꺼져 있어 `mis approve plan`은 묻지 않고 실행되며 확인 창 없이 기록된다(`mis setup plan-approval on`으로 켜면 묻는다).']);
});

test('plan and review can be piped on stdin (no temp files in the repo)', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  const r = ok(mis(dir, ['review', 'add', 'quality', '-'], { input: 'BLOCKING: 1\nMAJOR: 2\n' }));
  assert.equal(r.blocking, 1);
  assert.equal(r.major, 2);
  assert.notEqual(mis(dir, ['review', 'add', 'quality', '-'], { input: 'looks good' }).code, 0);
});

test('report labels plan reviews by plan, not by code', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['review', 'add', 'product', '-'], { input: 'BLOCKING: 0\nMAJOR: 0\n' }));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g2', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['review', 'add', 'plan-critic', '-'], { input: 'BLOCKING: 0\nMAJOR: 0\n' }));
  const md = readFileSync(join(dir, ok(mis(dir, ['report'])).path), 'utf8');
  assert.match(md, /product: blocking 0, major 0 — 이전 계획 기준\(무효\)/);
  assert.match(md, /plan-critic: blocking 0, major 0 — 현재 계획 기준/);
});

test('report section 6 keeps non-check-specific reasons such as "no required checks defined"', () => {
  const dir = makeRepo();
  ok(mis(dir, ['start', '--input', 'x']));
  const md = readFileSync(join(dir, ok(mis(dir, ['report'])).path), 'utf8');
  const s6 = md.split('## 6. ')[1].split('## 7. ')[0];
  assert.match(s6, /no required checks defined/);
});

test('quick mode: a detected user-facing surface without real-use QA is listed as not verified, verdict unchanged', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG, 'index.html': '<html></html>', 'lib.mjs': 'export const x = 1;\n',
    'test.mjs': "import {test} from 'node:test'; test('x', () => {});\n" });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'r']));
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  const r = ok(mis(dir, ['report']));
  assert.equal(r.verdict, 'VERIFIED', 'quick does not require qa');
  const s6 = readFileSync(join(dir, r.path), 'utf8').split('## 6. ')[1].split('## 7. ')[0];
  assert.match(s6, /web.*실사용 QA.*qa-web/);
});

test('code review after the report reopens the run to VERIFYING; report again (PROPOSALS b)', () => {
  const dir = quickRun();
  ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  let r = ok(mis(dir, ['report']));
  assert.equal(r.verdict, 'PARTIAL');
  assert.equal(r.state, 'REPORTED');
  write(dir, { '../rev.md': REVIEW });
  assert.notEqual(mis(dir, ['review', 'add', 'plan-critic', '../rev.md']).code, 0, 'plan reviews never reopen a reported run');
  const rec = ok(mis(dir, ['review', 'add', 'quality', '../rev.md']));
  assert.equal(rec.reopened, 'REPORTED -> VERIFYING');
  assert.match(rec.next, /mis report/);
  assert.equal(ok(mis(dir, ['status', '--json'])).state.state, 'VERIFYING');
  r = ok(mis(dir, ['report']));
  assert.equal(r.verdict, 'VERIFIED', r.reasons.join());
  assert.equal(r.state, 'REPORTED');
  const events = readFileSync(join(dir, '.git/make-it-ship/runs', r.path.split('/')[2], 'events.jsonl'), 'utf8');
  assert.match(events, /"type":"review","kind":"quality".*"reopened":"REPORTED -> VERIFYING"/);
});

test('BLOCKED and CANCELLED runs are not reopened by a review', () => {
  const dir = quickRun();
  ok(mis(dir, ['block', 'needs', 'a', 'decision']));
  write(dir, { '../rev.md': REVIEW });
  const res = mis(dir, ['review', 'add', 'quality', '../rev.md']);
  assert.notEqual(res.code, 0);
  assert.match(res.err, /run is BLOCKED/);
});

// ISSUE-004 (review 2026-11-10): a bare "BLOCKING: 0 / MAJOR: 0" header made a code review count. A passing code review now
// needs a body that names a changed file, and a VERDICT line that agrees with the counts; the record keeps its scope.
test('a passing code review must say what it checked: header-only, no changed file named, or a contradicting VERDICT is refused', () => {
  const dir = quickRun();
  ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  const add = (input) => mis(dir, ['review', 'add', 'quality', '-'], { input });
  assert.match(add('BLOCKING: 0\nMAJOR: 0\n').err, /no body/);
  assert.match(add('VERDICT: SHIP\nBLOCKING: 0\nMAJOR: 0\n\nAll good, nothing to report here at all.\n').err, /names none of the changed files.*lib\.mjs/);
  assert.match(add('VERDICT: SHIP\nBLOCKING: 0\nMAJOR: 0\n\nChecked corelib.mjs.map and the mylib.mjs2 notes only.\n').err, /names none/, 'a name inside another word does not count');
  assert.match(add('VERDICT: SHIP\nBLOCKING: 2\nMAJOR: 0\n\nlib.mjs: mul() overflows.\n').err, /VERDICT SHIP contradicts BLOCKING: 2/);
  assert.match(add('VERDICT: FAIL\nBLOCKING: 0\nMAJOR: 0\n\nlib.mjs: criterion not met.\n').err, /VERDICT FAIL contradicts/);
  assert.equal(ok(mis(dir, ['verdict'])).verdict, 'PARTIAL', 'no refused review was recorded');
  const rec = ok(add('VERDICT: SHIP\nBLOCKING: 0\nMAJOR: 0\n\nChecked lib.mjs: mul() matches the criterion and test.mjs covers it.\n'));
  assert.deepEqual(rec.scope, ['lib.mjs']);
  assert.match(rec.sha256, /^[0-9a-f]{64}$/);
  assert.ok(rec.runId && rec.baseCommit && rec.treeHash, 'run, base and reviewed tree are recorded');
  assert.equal(ok(mis(dir, ['verdict'])).verdict, 'VERIFIED');
  assert.equal(add('BLOCKING: 1\nMAJOR: 0\n').code, 0, 'a review with blocking issues needs no body: it can only fail the run');
});

// G10: the report says a run was unattended, what mis recorded without asking, and the decisions taken in place of the
// approval gate's questions (mis decision add, "source": "approval-gate", recorded at or after the run started).
// G27: every run extends its runtime limit itself; section 8 lists those extensions for attended runs too.
test('report of an unattended run: section 8 says so, counts the automatic plan approval, lists the extensions and this run\'s approval-gate decisions; an attended run lists its extensions too', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG, 'lib.mjs': 'export const add = (a, b) => a + b;\n',
    'test.mjs': "import {test} from 'node:test'; import assert from 'node:assert'; import {add} from './lib.mjs'; test('add', () => assert.equal(add(1,2),3));\n" });
  const decide = (d) => ok(mis(dir, ['decision', 'add', JSON.stringify(d)]));
  decide({ decision: 'Earlier gate choice', rationale: 'taken before this run', source: 'approval-gate' });
  ok(mis(dir, ['start', '--input', 'add mul', '--unattended']));
  decide({ decision: 'Name it mul', rationale: 'taste: the short name the request uses', scope: 'plan', source: 'approval-gate' });
  decide({ decision: 'Autoplan choice', rationale: 'autoplan P1: completeness', source: 'autoplan' });
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'Add mul()', tasks: [{ id: 'T1', title: 'mul', acceptance: ['mul(2,3)===6'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'feature']));
  ok(mis(dir, ['review', 'add', 'plan-critic', '-'], { input: 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nLooks fine.\n' }));
  ok(mis(dir, ['task', 'T1', 'start']));
  write(dir, { 'lib.mjs': 'export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n' });
  const root = stateRoot(dir), f = join(root, 'runs', readFileSync(join(root, 'current'), 'utf8').trim(), 'state.json');
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), deadlineAt: new Date(Date.now() - 1000).toISOString() }));
  assert.equal(ok(mis(dir, ['check', 'unit'])).status, 'PASS', 'past the deadline: extended, not blocked');
  ok(mis(dir, ['task', 'T1', 'done']));
  const md = readFileSync(join(dir, ok(mis(dir, ['report'])).path), 'utf8');
  const s8 = md.split('## 8. ')[1].split('## 9. ')[0];
  const deadline = JSON.parse(readFileSync(f, 'utf8')).deadlineAt;
  assert.match(s8, /^- 무인 실행 \(mis start --unattended\): mis가 묻지 않고 계획 승인 1건을 기록했다\.$/m);
  assert.ok(s8.includes(`\n- 실행 시간 상한을 넘겨 mis가 묻지 않고 기한을 1번 연장했다(새 기한: ${deadline}).\n`), s8);
  assert.match(s8, /Name it mul — taste: the short name the request uses/);
  assert.doesNotMatch(md, /Earlier gate choice/, 'recorded before the run started');
  assert.doesNotMatch(md, /Autoplan choice/, 'another source');
  // G27: the limits as they are now, in the report's honesty notes and in mis doctor's token-budget check
  assert.match(md, /^- \*\*미지원\*\*: 토큰 예산[^\n]*재시도 상한을 강제한다: 상한에 닿은 작업은 실패\(FAILED\)로 남고 run은 나머지 작업으로 계속되며, 보고 전에 `mis approve continue <id>`로 한 번 더 시도할 수 있다\. 실행 시간 상한은 넘기면 run이 스스로 연장하고 8절에 그 횟수를 적는다\.$/m);
  const budget = ok(mis(dir, ['doctor'])).checks.find((c) => c.name === 'token-budget').detail;
  assert.match(budget, /not supported[^\n]*A retry limit is enforced instead: a task at it fails and the run goes on \(mis approve continue <id> grants one more attempt before the report\); a run past its runtime limit extends it itself/);
  assert.doesNotMatch(budget, /retry limit and|remain/);
  const attended = quickRun(), root2 = stateRoot(attended), f2 = join(root2, 'runs', readFileSync(join(root2, 'current'), 'utf8').trim(), 'state.json');
  writeFileSync(f2, JSON.stringify({ ...JSON.parse(readFileSync(f2, 'utf8')), deadlineAt: new Date(Date.now() - 1000).toISOString() }));
  assert.equal(ok(mis(attended, ['check', 'unit'])).status, 'PASS', 'an attended run past the deadline: extended, not blocked');
  ok(mis(attended, ['task', 'T1', 'done']));
  const a8 = readFileSync(join(attended, ok(mis(attended, ['report'])).path), 'utf8').split('## 8. ')[1].split('## 9. ')[0];
  assert.doesNotMatch(a8, /무인 실행/, 'an attended report has no such line');
  assert.ok(a8.includes(`\n- 실행 시간 상한을 넘겨 mis가 묻지 않고 기한을 1번 연장했다(새 기한: ${JSON.parse(readFileSync(f2, 'utf8')).deadlineAt}).\n`), a8);
});

// G10 fix M1: one unreadable line (a merge conflict, a `null`) must not stop the report or drop decisions silently.
test('report of an unattended run: unreadable lines in decisions.jsonl are named in section 8 by number, and the readable decisions are still listed', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x', '--unattended']));
  const decide = (d) => ok(mis(dir, ['decision', 'add', JSON.stringify(d)]));
  decide({ decision: 'First choice', rationale: 'taste one', source: 'approval-gate' });
  appendFileSync(join(dir, 'docs', 'make-it-ship', 'decisions.jsonl'), '<<<<<<< HEAD\nnull\n');
  decide({ decision: 'Second choice', rationale: 'taste two', source: 'approval-gate' });
  const r = mis(dir, ['report']);
  assert.equal(r.code, 0, r.err);
  const s8 = readFileSync(join(dir, r.json.path), 'utf8').split('## 8. ')[1].split('## 9. ')[0];
  assert.match(s8, /First choice — taste one/);
  assert.match(s8, /Second choice — taste two/);
  assert.match(s8, /docs\/make-it-ship\/decisions\.jsonl[^\n]*2, 3번째 줄/);
});

test('report of an unattended run: at most 10 unreadable decisions.jsonl line numbers are shown, with the total', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  ok(mis(dir, ['start', '--input', 'x', '--unattended']));
  ok(mis(dir, ['decision', 'add', JSON.stringify({ decision: 'Kept choice', rationale: 'taste', source: 'approval-gate' })]));
  appendFileSync(join(dir, 'docs', 'make-it-ship', 'decisions.jsonl'), 'null\n'.repeat(12)); // lines 2-13
  const r = mis(dir, ['report']);
  assert.equal(r.code, 0, r.err);
  const s8 = readFileSync(join(dir, r.json.path), 'utf8').split('## 8. ')[1].split('## 9. ')[0];
  assert.match(s8, /decisions\.jsonl의 2, 3, 4, 5, 6, 7, 8, 9, 10, 11번째 줄 등 \(총 12줄\)은/);
  assert.doesNotMatch(s8, /11, 12/);
  assert.match(s8, /Kept choice — taste/);
});
