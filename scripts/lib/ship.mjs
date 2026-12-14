// mis ship: PR draft, changelog draft, release checklist. Never pushes; push/PR stay behind the guard.
import { execFileSync } from 'node:child_process';
import { currentVersion, versionAt, prTitle } from './release.mjs';
import { UI_CHECKS } from './config.mjs';

// fsmonitor off (run L r4 §2 (c), run 20261203-2004-2df0): mis ship runs with no prompt, so an agent-written core.fsmonitor must not run
const git = (root, ...a) => { try { return execFileSync('git', ['-c', 'core.fsmonitor=', ...a], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };

/** v<version> prefix only when this run bumped the version (gstack bumps on every ship; Make It Ship only on a release). */
function releasedVersion(root, base) {
  const now = currentVersion(root);
  return now && base && now !== versionAt(root, base) ? now : null;
}

export function renderShip({ root, state: s, verdict: v, ctx, changes, debt }) {
  const branch = git(root, 'branch', '--show-current');
  const base = s.baseCommit;
  const commits = base ? git(root, 'log', '--oneline', `${base}..HEAD`) : '';
  // qO4 (run 20261211-1105-e734): Before, this status could take index.lock to refresh the index; now it passes --no-optional-locks, as the
  // status line's does
  const dirty = git(root, '--no-optional-locks', 'status', '--porcelain', '--', '.', ':(exclude)docs/make-it-ship');
  const changelogTouched = changes.some((c) => /(^|\/)CHANGELOG\.md$/i.test(c.path));
  const ready = v.verdict === 'VERIFIED';
  const tasks = s.plan?.tasks ?? [];
  const isFix = /^\s*(fix|resolve|repair)\b|\b(bug|regression)\b/i.test(`${s.plan?.goal ?? ''} ${s.input?.text ?? ''}`);
  const latest = new Map((s.evidence ?? []).map((e) => [e.check, e]));
  const checks = ctx.required.map((n) => latest.get(n)).filter(Boolean).map((e) => `- \`${(e.argv ?? []).join(' ')}\` → ${e.status} (${e.id})`);
  const box = (ok, text) => `- [${ok ? 'x' : ' '}] ${text}`;
  const L = [];
  L.push(`# Ship 준비 — ${s.runId}`, '');
  L.push(ready ? '**READY** — 판정 VERIFIED. 아래 체크리스트의 수동 항목과 사용자 승인 후 push·PR을 진행한다.'
    : `**NOT READY** — 판정 ${v.verdict}. 배포 준비 완료 아님. 먼저 해결할 것:\n${v.reasons.map((r) => `  - ${r}`).join('\n')}`, '');
  L.push('## PR 초안', '', `**제목**: ${prTitle(s.plan?.goal ?? s.runId, releasedVersion(root, base))}`, '', '**본문**:', '', '### Summary', ...(tasks.map((t) => `- ${t.title} (${t.status})`)), '');
  L.push('### Changes', ...(changes.length ? changes.map((c) => `- ${c.status} \`${c.path}\``) : ['- (없음)']), '');
  L.push('### Verification (machine-checked by `mis check`)', ...(checks.length ? checks : ['- (필수 check 없음)']), `- Verdict: **${v.verdict}** (tree \`${ctx.treeHash.slice(0, 12)}\`)`, '');
  // [surface, check, what]: each surface's QA check and, on the web, a ui plan's qa-a11y and qa-layout (P1), when not required (Quick)
  const optional = (ctx.surfaces ?? []).flatMap((p) => [[p.profile, `qa-${p.profile}`, '실사용 QA'], ...(p.profile === 'web' && s.plan?.ui ? UI_CHECKS.map((n) => [p.profile, n, n]) : [])]);
  // the verdict's reasons stop at a FAIL or BLOCKED: every other required check that has not passed is listed from its checks
  const unpassed = Object.entries(v.checks ?? {}).filter(([n, st]) => st !== 'PASS' && !v.reasons.some((r) => r.startsWith(`required check ${n} `)))
    .map(([n, st]) => `required check ${n}: ${st}`);
  const notVerified = [...v.reasons, ...unpassed, ...optional.filter(([, n]) => !ctx.required.includes(n)
    && !(s.evidence ?? []).some((e) => e.check === n && e.status === 'PASS' && e.treeHash === ctx.treeHash))
    .map(([profile, , what]) => `${profile} 표면: ${what} 미실행${s.mode === 'quick' ? ' (Quick 모드에서는 필수 아님)' : ''}`), ...(debt.length ? [`shortcut 표식 ${debt.length}개 (보고서 10절)`] : [])];
  L.push('### Not verified / risks', ...(notVerified.length ? notVerified.map((r) => `- ${r}`) : ['- 없음']), '');
  if (commits) L.push('### Commits', '```', commits, '```', '');
  L.push('## CHANGELOG 항목 초안', '', `## [Unreleased] - ${new Date().toISOString().slice(0, 10)}`, `### ${isFix ? 'Fixed' : 'Added'}`, ...tasks.map((t) => `- ${t.title}`), '');
  L.push('## 릴리스 체크리스트', '',
    box(ready, `판정 VERIFIED (현재: ${v.verdict})`),
    box(!dirty, '작업 트리 커밋됨'),
    box(branch && !['main', 'master'].includes(branch), `기본 브랜치가 아님 (${branch || 'detached'})`),
    box(changelogTouched, 'CHANGELOG.md 갱신 — ship part A(verify 전)에서 반영. 보고 후라면 follow-up run으로'),
    box(false, '사용자 대상 문서(README 등)가 바뀐 동작과 일치 — 수동 확인'),
    box(false, '원격 push·PR 생성 — 사용자 승인 필요 (guard가 켜져 있으면 사용자에게 묻고, 꺼져 있으면(기본값) 아무것도 먼저 묻지 않으므로 사용자가 이 대화에서 요청했을 때만 실행): `git push -u origin <branch>`, `gh pr create`'),
    '');
  return { ready, markdown: L.join('\n') };
}
