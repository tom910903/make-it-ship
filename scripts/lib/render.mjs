// Human-readable status and report (templates/report.md).
import { readFileSync } from 'node:fs';
import { evidenceStatus, currentReviews, requiredReviews, verdict, olderPlan } from './verdict.mjs';
import { renderDebt } from './debt.mjs';
import { REPORT_DIR } from './tree-hash.mjs';
import { THREE_D_CHECKS } from './config.mjs';

const latestEvidence = (state) => new Map((state.evidence ?? []).map((e) => [e.check, e]));
// approvals mis recorded by itself: an unattended run's 'plan' once the gates passed (G10), every run's 'continue' per runtime extension (G27)
const autoApprovals = (s, action) => (s.approvals ?? []).filter((a) => a.auto && a.action === action);
// G13: approvals mis approve recorded with the guard off (no guard question was shown), counted whatever the state is now
const guardOffCount = (s) => (s.approvals ?? []).filter((a) => a.guardOff).length;

// G49 (run 20261216-1039-cadc): Before, nothing showed who implemented a task; now the delegation notes (commands-delegate) give a trail per task
const MARK = { pass: '✓', fail: '✗', scope: '✗', timeout: '✗', error: '✗', exhausted: '⊘' };
const steps = (s, id) => (s.notes ?? []).filter((n) => n.kind === 'delegation' && n.task === id && MARK[n.result]);
/** `local ✗ → local(fixer) ✗ → codex ✓`, then `left for Claude`; '' when the task has no delegation note. */
const trail = (s, id) => {
  const left = (s.notes ?? []).some((n) => n.kind === 'delegation' && n.task === id && n.result === 'left-for-claude');
  const t = steps(s, id).map((n) => `${n.provider}${n.role === 'fixer' ? '(fixer)' : ''} ${MARK[n.result]}`);
  if (left) t.push('left for Claude');
  return t.join(' → ');
};
/** The comparison table (Markdown) of the providers' steps, '' without any step. */
function delegationTable(s) {
  const by = new Map();
  for (const t of s.plan?.tasks ?? []) {
    const st = steps(s, t.id).filter((n) => n.result !== 'error');
    const provs = [...new Set(st.map((n) => n.provider))];
    const row = (p) => by.get(p) ?? by.set(p, { tasks: 0, first: 0, retries: 0, esc: 0, findings: 0, tokens: 0 }).get(p);
    const reviews = (s.notes ?? []).filter((x) => x.kind === 'delegation' && x.task === t.id && x.result === 'review');
    // a review note counts only for the provider that implemented the task, with or without a step of its own
    for (const n of reviews) if (!provs.includes(n.provider)) row(n.provider).findings += n.findings ?? 0;
    provs.forEach((p, i) => {
      const r = row(p);
      const mine = st.filter((n) => n.provider === p);
      r.tasks++;
      r.first += mine.some((n) => (n.attempt ?? 1) === 1 && n.result === 'pass') ? 1 : 0;
      r.retries += mine.filter((n) => n.attempt === 2).length;
      r.esc += i < provs.length - 1 ? 1 : 0;
      for (const n of reviews.filter((x) => x.provider === p)) r.findings += n.findings ?? 0;
      for (const n of mine) { r.findings += n.findings ?? 0; r.tokens += (n.tokens?.input ?? 0) + (n.tokens?.output ?? 0); }
    });
  }
  if (!by.size) return '';
  return ['| provider | 작업 | 1회차 check 통과율 | 재시도 | 승계 | 리뷰 지적 | 토큰 |', '|---|---|---|---|---|---|---|',
    ...[...by].map(([p, r]) => `| ${p} | ${r.tasks} | ${r.first}/${r.tasks} | ${r.retries} | ${r.esc} | ${r.findings} | ${r.tokens} |`)].join('\n');
}

export function renderStatus(s, ctx) {
  const L = [];
  L.push(`MIS run ${s.runId} · ${s.state} · mode ${s.mode ?? 'unset'}${s.modeReasons?.length ? ` (${s.modeReasons.join('; ')})` : ''}`);
  if (s.plan) L.push(`Goal: ${s.plan.goal}`);
  if (s.riskFlags?.length) L.push(`Risk flags: ${s.riskFlags.join(', ')}`);
  // G3 (run 20261201-1556-f925): an amended plan is never approved by the run itself, so an amended unattended run asks like an attended one
  const asks = !s.unattended || s.planAmended === true;
  if (s.unattended) L.push(asks ? 'Unattended: the plan was amended during the run, so the approval is no longer recorded automatically (mis approve plan)'
    : 'Unattended: the plan approval is recorded automatically (by the first mis task <id> start or mis worktree add <id>, once the gates pass)');
  if (s.fast) L.push(`Fast: on, at most ${ctx.parallelMax} implementers at once (parallel.max): independent tasks run in worktrees without asking`);
  // G45 (run 20261215-1322-e1d4): a fast run's WIP commit that is still on the branch (ctx.wipOnBranch: the commits commands.mjs found there)
  for (const w of (s.wip ?? []).filter((x) => ctx.wipOnBranch?.includes(x.commit))) L.push(`WIP: ${w.commit.slice(0, 7)} mis: WIP before the worktrees of run ${s.runId} is on the branch; mis worktree unwip takes it off`);
  L.push(`Runtime extensions: ${autoApprovals(s, 'continue').length} (a run past its deadline extends it itself)`);
  const off = guardOffCount(s); // ctx.guardOn, ctx.planApprovalOn: the settings as mis status read them (planApprovalOn: questions, G41)
  // G21: with either on mis approve plan asks, so only with both off is it recorded with no guard question (approve continue and
  // approve config keep the guard-only mark). G41 (run 20261202-0757-da3c): the second setting is questions, off by default (before,
  // plan approval, on by default)
  const plan = ctx.planApprovalOn ? `on${ctx.guardOn ? '' : ' (mis approve plan asks even with the guard off)'}`
    : `off (${ctx.guardOn ? 'mis approve plan still asks while the guard is on' : 'mis setup questions on turns it on'})`;
  L.push(`Guard: ${ctx.guardOn ? 'on' : `off (${ctx.planApprovalOn ? 'continue and config approvals' : 'approvals'} are recorded with no guard question; mis setup guard on turns it on)`}${off ? `; approvals recorded with it off: ${off}` : ''}; questions: ${plan}`);
  if (s.blockedReason) L.push(`Blocked: ${s.blockedReason}`);
  const tasks = s.plan?.tasks ?? [];
  if (tasks.length) {
    L.push(`Tasks (${tasks.filter((t) => t.status === 'DONE').length}/${tasks.length} done):`);
    for (const t of tasks) L.push(`  [${t.status}] ${t.id} ${t.title}${t.attempts > 1 ? ` (attempt ${t.attempts})` : ''}${trail(s, t.id) ? ` · ${trail(s, t.id)}` : ''}`);
  } else L.push('Tasks: no plan yet');
  const latest = latestEvidence(s);
  L.push('Required checks:');
  if (!ctx.required.length) L.push('  (none defined — run `mis init`)');
  for (const name of ctx.required) {
    const e = latest.get(name);
    L.push(e ? `  ${name}  ${evidenceStatus(e, ctx)}  ${e.id}` : `  ${name}  MISSING`);
    const t = e?.failingTests; // G14: the tests a FAIL record names, also once it is STALE (still where to look)
    if (t) L.push(`    failing tests (${t.total}${t.total > t.names.length ? `, first ${t.names.length}` : ''}):`, ...t.names.map((n) => `      - ${n}`));
  }
  const reviews = currentReviews(s, ctx.treeHash);
  L.push('Reviews on current code:');
  for (const k of requiredReviews(s)) {
    const r = reviews.get(k);
    L.push(r ? `  ${k}  ${r.blocking} blocking / ${r.major} major` : `  ${k}  missing`);
  }
  const open = (s.interview ?? []).filter((q) => !q.answer);
  if (open.length) {
    L.push('Open questions:');
    for (const q of open) L.push(`  ${q.id} (${q.impact}) ${q.question}`);
  }
  const decide = [];
  // G21: mis approve plan asks with the guard or plan approval (G41: questions) on, and runs with no guard question only with both off
  // (either way the loop has the agent run it once the gates pass)
  if (s.state === 'AWAITING_APPROVAL' && asks) decide.push(`approve the plan (mis approve plan${ctx.guardOn || ctx.planApprovalOn ? '' : '; the guard and questions are off, so it runs with no guard question'})`);
  for (const q of open) if (q.impact === 'HIGH') decide.push(`answer ${q.id}: ${q.question}`);
  if (s.state === 'BLOCKED') decide.push(`resolve blocker: ${s.blockedReason}`);
  if (decide.length) {
    L.push('Needs your decision:');
    for (const d of decide) L.push(`  - ${d}`);
  }
  const v = verdict(s, ctx);
  L.push(`Verdict now: ${v.verdict}`);
  for (const r of v.reasons) L.push(`  - ${r}`);
  return L.join('\n') + '\n';
}

const list = (items, empty) => (items.length ? items.map((i) => `- ${i}`).join('\n') : empty);
// G14: the failing tests a FAIL record names, in its table cell: | is escaped so a name cannot end the cell
const failingCell = (t) => (t ? ` — 실패한 테스트: ${t.names.map((n) => `\`${n.replaceAll('|', '\\|')}\``).join(', ')}${t.total > t.names.length ? ` 등 (총 ${t.total}개)` : ''}` : '');

// G51 (run 20261217-0807-8858): Before, the report did not show the plan's user flows; now a block after the checks table gives each flow's
// qa-flow result and links its screenshots. Only names of the form <id>-<digits>.png or <id>.txt are linked, so a file name cannot break the markdown
const SHOT_NAME = /^[a-z0-9][a-z0-9.-]*\.(png|txt)$/;
function flowsBlock(flows, e, ctx, shots) {
  if (!flows?.length) return '';
  if (flows[0].startsWith('none:')) return `사용자 흐름: ${flows[0]}`;
  const lines = ['사용자 흐름 (qa-flow, 스크린샷은 증거):'];
  for (const f of flows) {
    const id = f.split(' (')[0];
    const result = e ? `${e.flows && Object.hasOwn(e.flows, id) ? e.flows[id] : '보고 없음'} (${e.id}, ${evidenceStatus(e, ctx)})` : '(qa-flow 미실행)';
    const links = shots.filter((n) => SHOT_NAME.test(n) && (n === `${id}.txt` || (n.startsWith(`${id}-`) && /^\d+\.png$/.test(n.slice(id.length + 1)))))
      .map((n) => (n.endsWith('.png') ? `![${n}](screens/${n})` : `[${n}](screens/${n})`));
    lines.push(`- ${f}: ${result}`, ...(links.length ? [`  ${links.join(' ')}`] : []));
  }
  return lines.join('\n');
}

/**
 * @param data {state, ctx, verdict, changes: {status,path}[], warnings: string[] (listed in §6, not in the verdict),
 *   gateDecisions: decisions the agent took instead of asking (§8; G41: every run's, before only an unattended run's),
 *   gateUnreadable: numbers of decisions.jsonl lines that could not be read for them (§8), amends: the run's plan amend events (§8, X8),
 *   guardOn: the guard state at report time (§8), planApprovalOn: the questions setting at report time (§8; G41, before the plan-approval
 *   setting), shots: file names in the run's screens directory (G51), generatedAt}
 */
export function renderReport(templatePath, { state: s, ctx, verdict: v, changes, warnings = [], layout = [], debt = [], gateDecisions = [], gateUnreadable = [], amends = [], shots = [], guardOn, planApprovalOn, generatedAt }) {
  const latest = latestEvidence(s);
  const tasks = s.plan?.tasks ?? [];
  const evRows = (s.evidence ?? []).map((e) => `| ${e.id} | ${e.check} | \`${(e.argv ?? []).join(' ')}\` | ${e.exitCode ?? '—'} | ${e.status}${e.reason ? ` (${e.reason})` : ''}${failingCell(e.failingTests)} | ${evidenceStatus(e, ctx)} | ${e.endedAt ?? ''} |`);
  const flowsText = flowsBlock(s.plan?.flows, latest.get('qa-flow'), ctx, shots);
  const checks = (evRows.length
    ? ['| ID | check | 명령(argv) | exit | 기록 당시 | 현재 코드 기준 | 종료 시각 |', '|---|---|---|---|---|---|---|', ...evRows].join('\n')
    : '실행된 check가 없다.') + (flowsText ? `\n\n${flowsText}` : '');
  const opinions = (s.notes ?? []).filter((n) => n.kind === 'second-opinion').map((n) => `second opinion (다른 모델, 판정에 미반영): ${n.text.trim().split('\n')[0]}`);
  // G3 (run 20261201-1556-f925): after an amend a code review of an older plan no longer counts (verdict.mjs currentReviews)
  const basis = (r) => (['plan-critic', 'product'].includes(r.kind) || olderPlan(s, r)
    ? (r.planHash === s.planHash ? '현재 계획 기준' : '이전 계획 기준(무효)')
    : (r.treeHash === ctx.treeHash ? '현재 코드 기준' : '이전 코드 기준(무효)'));
  const reviews = (s.reviews ?? []).map((r) => `${r.kind}: blocking ${r.blocking}, major ${r.major} — ${basis(r)} (\`${r.file}\`)`);
  const unverified = [];
  for (const name of ctx.required) {
    const e = latest.get(name);
    if (!e) unverified.push(`필수 check \`${name}\`: 실행하지 않음`);
    else if (e.status === 'BLOCKED') unverified.push(`필수 check \`${name}\`: 실행 불가 — ${e.reason}`);
  }
  // G3 (run 20261201-1556-f925): the 3D checks a "3d": true plan marks blocked: <reason> or n/a: <reason>, never required (requiredChecks)
  const checks3d = s.plan?.['3d'] === true ? s.plan['3dProposal']?.checks ?? {} : {};
  for (const n of THREE_D_CHECKS.filter((x) => Object.hasOwn(checks3d, x) && checks3d[x] !== 'run')) {
    const v = checks3d[n];
    unverified.push(`3D 검사 \`${n}\`: ${v.startsWith('blocked: ') ? 'BLOCKED' : '해당 없음'} (계획) — ${v.slice(v.indexOf(': ') + 2)}; 판정에는 반영되지 않음`);
  }
  // G4 (run 20261202-1705-e7f4), 3d.md:217: Before, no line named AR placement or AR frame rate; now a tier 5 (AR) plan lists both as BLOCKED,
  // left to manual checks 13 and 14 and not counted toward the verdict
  if (s.plan?.['3d'] === true && s.plan['3dProposal']?.tier?.level === 5) unverified.push('실기기의 AR 배치와 AR 프레임 속도: BLOCKED (tier 5 계획) — mis로는 검사할 수 없어 수동 점검 13과 14(`docs/manual-checks.md`)로 확인; 판정에는 반영되지 않음');
  for (const r of v.reasons) if (!r.startsWith('required check ')) unverified.push(r);
  unverified.push(...warnings);
  for (const p of ctx.surfaces ?? []) {
    const e = latest.get(`qa-${p.profile}`);
    if (ctx.required.includes(`qa-${p.profile}`)) continue; // already listed above as a required check
    if (!e || evidenceStatus(e, ctx) !== 'PASS') unverified.push(`${p.profile} 표면(${p.surface}): 실사용 QA(qa-${p.profile}) ${e ? `결과 ${evidenceStatus(e, ctx)}` : '미실행'}${s.mode === 'quick' ? ' — Quick 모드라 판정에는 필수가 아님' : ''}`);
  }
  for (const m of layout) unverified.push(`구조 규칙(layout): 이번 실행에서 바뀐 사람용 문서 \`${m.file}\`에 번역 \`${m.missing}\`이 없음${m.unknownLanguage ? ` (또는 "${m.unknownLanguage}"가 layout.docs.languages에 없는 언어)` : ''} — \`mis layout\`로 확인, 판정에는 반영되지 않음`);
  const stale = (s.evidence ?? []).filter((e) => e.status !== 'BLOCKED' && evidenceStatus(e, ctx) === 'STALE')
    .map((e) => `${e.id} \`${e.check}\` (${e.status}) — 이후 코드 또는 설정이 바뀌어 무효`);
  const decisions = [];
  if (v.verdict !== 'VERIFIED') decisions.push(`판정이 ${v.verdict}이므로 아직 배포 대상이 아니다. 6절의 항목을 먼저 해결해야 한다.`);
  for (const q of (s.interview ?? []).filter((x) => !x.answer)) decisions.push(`미해결 질문 ${q.id} (${q.impact}): ${q.question}`);
  for (const q of (s.interview ?? []).filter((x) => x.answer)) decisions.push(`가정: ${q.id} (${q.impact}) ${q.question} → ${q.answer} (다르면 알려 달라)`);
  for (const r of (s.reviews ?? []).filter((x) => x.major > 0 && x.treeHash === ctx.treeHash && !olderPlan(s, x))) decisions.push(`${r.kind} 리뷰의 major 이슈 ${r.major}건 확인 필요 (\`${r.file}\`)`);
  if (s.blockedReason) decisions.push(`차단 사유: ${s.blockedReason}`);
  const lastBench = new Map((s.notes ?? []).filter((n) => n.kind === 'bench').map((n) => [n.check, n]));
  for (const b of lastBench.values()) {
    if (b.status === 'REGRESSION' || b.status === 'WARN') decisions.push(`성능 ${b.status === 'REGRESSION' ? '회귀' : '저하 경고'}: ${b.check} 중앙값 ${b.baselineMs}ms → ${b.medianMs}ms (${b.deltaPct > 0 ? '+' : ''}${b.deltaPct}%)`);
  }
  if (ctx.changedManifests?.length) decisions.push(`의존성 매니페스트 변경: ${ctx.changedManifests.join(', ')}`);
  if (s.unattended) decisions.push(`무인 실행 (mis start --unattended): mis가 묻지 않고 계획 승인 ${autoApprovals(s, 'plan').length}건을 기록했다.`);
  if (s.fast) decisions.push(`빠른 실행 (mis start --fast): 독립 작업을 worktree에서 한 번에 최대 ${ctx.parallelMax}개까지 동시에 구현하도록 했다.`);
  for (const w of s.wip ?? []) decisions.push(`빠른 실행의 WIP 커밋 ${w.commit.slice(0, 7)} (작업 ${w.task}의 worktree 생성 전 로컬 커밋): ${ctx.wipOnBranch?.includes(w.commit) ? '아직 현재 브랜치에 있다. mis worktree unwip으로 걷어낸다.' : '현재 브랜치에 더 이상 없다.'}`);
  const ext = autoApprovals(s, 'continue');
  if (ext.length) decisions.push(`실행 시간 상한을 넘겨 mis가 묻지 않고 기한을 ${ext.length}번 연장했다(새 기한: ${ext.at(-1).deadlineAt}).`);
  // X8 (run 20261211-1105-e734): Before, the report named no plan amend (mis status names one only for an unattended run); now one line
  // per amend the run's events record, with its time
  for (const e of amends) decisions.push(`실행 중 계획 변경(amend): ${e.at}, 작업 ${e.tasks}개`);
  // G41 (run 20261202-0757-da3c): Before, the line named the approval gate's questions (승인 단계 질문 대신); now any question, in every run
  for (const d of gateDecisions) decisions.push(`묻는 대신 에이전트가 정한 결정: ${d.decision} — ${d.rationale} (${d.id}${d.active ? '' : `, ${d.supersededBy}로 대체됨`})`);
  if (gateUnreadable.length) decisions.push(`${REPORT_DIR}/decisions.jsonl의 ${gateUnreadable.slice(0, 10).join(', ')}번째 줄${gateUnreadable.length > 10 ? ` 등 (총 ${gateUnreadable.length}줄)` : ''}은 JSON 객체로 읽을 수 없어 위 결정 목록에 넣지 못했다 — 그 줄을 직접 확인해야 한다.`);
  // G49: one line per provider a task went to (not Claude), with the reason its note gives, and one for a task left for Claude
  for (const t of tasks) {
    const all = (s.notes ?? []).filter((n) => n.kind === 'delegation' && n.task === t.id);
    for (const p of [...new Set(steps(s, t.id).map((n) => n.provider))].filter((x) => x !== 'claude')) {
      const reason = all.find((n) => n.provider === p && n.reason)?.reason;
      decisions.push(`위임: ${t.id} → ${p}${reason ? ` (${reason})` : ''}`);
    }
    if (all.some((n) => n.result === 'left-for-claude')) decisions.push(`위임: ${t.id}은 외부 provider가 끝내지 못해 Claude에게 남겼다.`);
  }
  const off = guardOffCount(s);
  if (off) decisions.push(`가드가 꺼진 상태에서 확인 창 없이 기록된 승인이 ${off}건 있다.`);
  // G41 (run 20261202-0757-da3c), critic round 1 M4: Before, a config approval recorded with no question showed only in the count; now each
  // is named, so a check the agent changed and approved itself is seen
  for (const a of (s.approvals ?? []).filter((x) => x.action === 'config' && x.guardOff)) decisions.push(`확인 창 없이 기록된 설정 승인(\`mis approve config\`): ${a.at}, configHash \`${a.configHash}\` — 승인된 \`.make-it-ship.json\`에서 필수 check가 빠지거나 바뀌지 않았는지 확인해야 한다.`);
  // G41 (run 20261202-0757-da3c): the setting is questions (질문 설정), off by default; before, plan approval (계획 승인 확인), on by default
  decisions.push(planApprovalOn || guardOn ? `질문 설정(questions)이 ${planApprovalOn ? '켜져' : '꺼져 있지만 가드가 켜져'} 있어 \`mis approve plan\`은 확인 창으로 묻는다.`
    : '질문 설정(questions)과 가드가 모두 꺼져 있어 `mis approve plan`은 묻지 않고 실행되며 확인 창 없이 기록된다(`mis setup questions on`으로 켜면 묻는다).');
  // G41 (run 20261202-0757-da3c): Before, with the guard off the line said nothing asks before a remote push, PR or deploy; now the agent
  // asks in both questions settings unless the user directly asked for that action (with the guard on its dialog asks, as before).
  // Quality review N2: the line keeps the warning that no dialog comes first, since the agent's question is a rule, not enforced
  decisions.push(guardOn ? '원격 push·PR·배포는 사용자 승인 후에만 수행한다.' : '가드가 꺼져 있어 원격 push·PR·배포 전에 확인 창이 뜨지 않는다. 에이전트는 질문 설정과 관계없이 그 전에 사용자에게 먼저 묻는다(사용자가 이 대화에서 그 작업을 직접 요청했으면 묻지 않는다; `mis setup guard on`으로 켜면 가드도 확인 창으로 묻는다).');
  const howto = [...(s.plan?.howToRun ?? []).map((c) => `\`${c}\``),
    ...ctx.required.map((n) => latest.get(n)?.argv).filter(Boolean).map((a) => `\`${a.join(' ')}\` (필수 check 재실행)`)];
  const fields = {
    runId: s.runId, verdict: v.verdict, treeHash: ctx.treeHash, mode: `${s.mode ?? 'unset'}${s.modeReasons?.length ? ` — ${s.modeReasons.join('; ')}` : ''}`,
    generatedAt,
    readiness: v.verdict === 'VERIFIED' ? '배포 준비 완료 (정의된 검증 범위 안에서)' : '배포 준비 완료 아님',
    goal: s.plan ? `목표: ${s.plan.goal}\n\n달성 여부: ${v.verdict === 'VERIFIED' ? '수용 조건과 필수 검증이 현재 코드 기준으로 충족됨' : `미달성 또는 미확인 (${v.verdict})`}${s.plan.constraints?.length ? `\n\n제약: ${s.plan.constraints.join('; ')}` : ''}` : '계획이 기록되지 않았다.',
    tasks: tasks.length ? tasks.map((t) => `- [${t.status}] ${t.id} ${t.title} — 수용 기준: ${t.acceptance.join('; ')}${trail(s, t.id) ? ` — 구현: ${trail(s, t.id)}` : ''}`).join('\n') : '작업 없음',
    changes: list(changes.map((c) => `${c.status} \`${c.path}\``), '기준 커밋 이후 변경된 파일이 없다.'),
    checks,
    reviews: list([...reviews, ...opinions], '기록된 리뷰가 없다.'),
    unverified: list(unverified, '없음'),
    stale: list(stale, '없음'),
    decisions: list(decisions, '없음') + (delegationTable(s) ? `\n\n위임 비교:\n\n${delegationTable(s)}` : ''),
    howto: list(howto, '기록된 실행 방법이 없다.'),
    shortcuts: renderDebt(debt),
  };
  return readFileSync(templatePath, 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => String(fields[k] ?? ''));
}
