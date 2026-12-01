import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../helpers.mjs';
import { commands } from '../../scripts/lib/commands.mjs';

// Every `/make-it-ship:<skill>` and `mis <command>` named in a README or the manual checks must exist. Scanning the whole text (not only code)
// is a superset of code blocks and inline code; `mis.mjs <cmd>` counts too; lowercase-only names skip MIS_CLI and Korean prose.
function unknownNames(text) {
  const skills = [...text.matchAll(/\/make-it-ship:([a-z0-9-]+)/g)].map((m) => m[1]).filter((s) => !existsSync(join(ROOT, 'skills', s, 'SKILL.md')));
  const cmds = [...text.matchAll(/\bmis(?:\.mjs)? ([a-z][a-z0-9-]*)/g)].map((m) => m[1]).filter((c) => !Object.hasOwn(commands, c));
  return { skills: [...new Set(skills)], commands: [...new Set(cmds)] };
}

test('the checker reports a wrong skill and a wrong mis command', () => {
  assert.deepEqual(unknownNames('run `mis nosuch`, `node scripts/mis.mjs nothere` or /make-it-ship:nope, but `mis check` and /make-it-ship:run are real'), { skills: ['nope'], commands: ['nosuch', 'nothere'] });
});

for (const f of ['README.md', 'README.ko.md', 'docs/manual-checks.md', 'docs/manual-checks.ko.md']) {
  test(`${f}: every /make-it-ship:<skill> and mis <command> it names exists`, () => {
    assert.ok(existsSync(join(ROOT, f)), `${f} exists`);
    assert.deepEqual(unknownNames(readFileSync(join(ROOT, f), 'utf8')), { skills: [], commands: [] });
  });
}

test('README.md and README.ko.md link to each other', () => {
  assert.match(readFileSync(join(ROOT, 'README.md'), 'utf8'), /\]\(README\.ko\.md\)/);
  assert.match(readFileSync(join(ROOT, 'README.ko.md'), 'utf8'), /\]\(README\.md\)/);
});

// The manual checks have a Korean version: README.ko.md's docs line and release steps link it, README.md keeps the English file
test('README.ko.md links docs/manual-checks.ko.md without calling it English, README.md links docs/manual-checks.md', () => {
  const en = readFileSync(join(ROOT, 'README.md'), 'utf8'), ko = readFileSync(join(ROOT, 'README.ko.md'), 'utf8');
  assert.match(ko, /^- \*\*문서:\*\* [^\n]*\[docs\/manual-checks\.ko\.md\]\(docs\/manual-checks\.ko\.md\)\(사람만 확인할 수 있는 항목: 확인 창, 화면의 상태 표시줄, 설치와 업데이트, 실기기, 다른 모델\)\.$/m);
  assert.match(ko, /바뀐 부분에 해당하는 \[수동 확인\]\(docs\/manual-checks\.ko\.md\)을 한 뒤/);
  assert.doesNotMatch(ko, /\(docs\/manual-checks\.md\)|다른 모델\. 영어\)/);
  assert.match(en, /^- \*\*Docs:\*\* [^\n]*\[docs\/manual-checks\.md\]\(docs\/manual-checks\.md\) \(what only a person can check: dialogs, the status line on screen, install and update, devices, other models\)\.$/m);
  assert.match(en, /go through the \[manual checks\]\(docs\/manual-checks\.md\) the change touches/);
});

// A release changes the version in four places together: both JSON files and the badge on line 7 of each README. The release steps of
// both READMEs name all four, and the newest CHANGELOG.md entry is that version (critic round 1 m6, run 20261126-1302-1a3c)
test('package.json, .claude-plugin/plugin.json, the line 7 badge of both READMEs and the first CHANGELOG heading give the same version', () => {
  const [version, plugin] = ['package.json', '.claude-plugin/plugin.json'].map((f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8')).version);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(plugin, version, '.claude-plugin/plugin.json');
  for (const f of ['README.md', 'README.ko.md']) {
    const badge = readFileSync(join(ROOT, f), 'utf8').split('\n')[6].match(/^!\[version ([^\]]+)\]\(https:\/\/img\.shields\.io\/badge\/version-([^)]+)-blue\) /);
    assert.deepEqual(badge?.slice(1), [version, version], `${f}:7`);
  }
  const heading = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8').split('\n').find((l) => l.startsWith('## '));
  assert.ok(heading?.startsWith(`## ${version} — `), `CHANGELOG.md's first heading "${heading}" starts with "## ${version} — "`);
  const steps = (f, start) => readFileSync(join(ROOT, f), 'utf8').split('\n').find((l) => l.startsWith(start)) ?? '';
  assert.match(steps('README.md', '  To release,'), /^  To release, bump `version` in `\.claude-plugin\/plugin\.json` and `package\.json` and the version badge on line 7 of `README\.md` and `README\.ko\.md`, /, 'README.md release steps');
  assert.match(steps('README.ko.md', '  릴리스할 때는'), /^  릴리스할 때는 `\.claude-plugin\/plugin\.json`과 `package\.json`의 `version`, `README\.md`와 `README\.ko\.md` 7번째 줄의 버전 배지를 올리고, /, 'README.ko.md release steps');
});

test('both READMEs give every PARTIAL reason, say rejecting approval stops the run, and match each other', () => {
  const en = readFileSync(join(ROOT, 'README.md'), 'utf8'), ko = readFileSync(join(ROOT, 'README.ko.md'), 'utf8');
  const row = (t) => t.split('\n').find((l) => l.startsWith('| `PARTIAL`'));
  assert.match(row(en), /unmerged task worktrees/); assert.match(row(en), /no required checks defined/);
  assert.match(row(ko), /병합하지 않은 task worktree/); assert.match(row(ko), /필수 check가 정의되지 않음/);
  // G21 (user decision 2026-11-20): plan approval asks by default, so you approve in the guard's question whether the guard is on or
  // off; only with plan approval and the guard both off is the plan approved with no question
  assert.match(en, /The agent shows you the plan, and \*\*you approve\*\* the goal, tasks, acceptance criteria and required checks in the guard's question, which plan approval \(on by default\) asks even with the guard off; nothing is built before that, and declining stops the run\. With plan approval and the guard both off the agent goes on with no question; the approval is recorded with no guard question, which `mis status` and the report show\. Either way you can stop or change the run at any time by saying so\./);
  assert.match(ko, /에이전트가 계획을 보여 주면 목표, 작업, 완료 기준, 필수 check를 보고 guard의 질문에서 \*\*사용자가 승인\*\*해야 구현을 시작합니다\. 계획 승인 확인\(기본값은 켜짐\)은 guard가 꺼져 있어도 이 질문을 띄웁니다\. 거절하면 그 자리에서 멈춥니다\. 계획 승인 확인과 guard가 모두 꺼져 있으면 에이전트가 묻지 않고 진행하며, 이 승인은 guard 질문 없이 기록되어 `mis status`와 보고서에 나옵니다\. 어느 쪽이든 대화에서 말하면 언제든 run을 멈추거나 바꿀 수 있습니다\./);
  assert.match(en, /`limits` never stop the run/); assert.match(ko, /`limits`는 run을 멈추지 않습니다/);
  assert.match(en, /written in Korean/); assert.match(ko, /한국어로 작성/);
  for (const t of [en, ko]) assert.match(t, /mis init --layout --write/);
});

test('both READMEs: screen tasks go to the designer in Standard and Full (Quick builds them in the session); limits never stop a run', () => {
  const en = readFileSync(join(ROOT, 'README.md'), 'utf8'), ko = readFileSync(join(ROOT, 'README.ko.md'), 'utf8');
  assert.match(en, /In Standard and Full a task that builds or changes screens goes to the `designer` agent whatever the number of tasks; in Quick the session builds screens itself\./);
  assert.match(ko, /Standard와 Full에서 화면을 만들거나 바꾸는 작업은 작업 수와 상관없이 `designer` 에이전트가 맡고, Quick에서는 세션이 직접 만듭니다\./);
  // G27: a task at its retry limit fails and the run goes on; every run extends its runtime limit itself
  assert.match(en, /`limits` never stop the run: a task that has failed all its `maxAttemptsPerTask` attempts stays `FAILED` and the run goes on with the other tasks \(the verdict names it, so it is at best `PARTIAL`; `mis approve continue <id>` grants one more attempt before the report\), and past `maxRuntimeMinutes` the run extends its deadline itself, which `mis status` \(`Runtime extensions:`\) and the report count; a persistent loop's `--max` still ends the loop\./);
  assert.match(ko, /`limits`는 run을 멈추지 않습니다\. `maxAttemptsPerTask`번의 시도에 모두 실패한 작업은 `FAILED`로 남고 run은 나머지 작업으로 계속되며\(판정이 그 작업을 이유로 들므로 잘해야 `PARTIAL`\. 보고 전에 `mis approve continue <id>`로 한 번 더 시도하게 할 수 있음\), `maxRuntimeMinutes`를 넘기면 run이 기한을 스스로 연장하고 `mis status`\(`Runtime extensions:`\)와 보고서가 그 횟수를 보여 줍니다\. 지속 루프의 `--max`는 여전히 루프를 끝냅니다\./);
  assert.match(en, /^- \*\*Limits:\*\* the guard's denies and questions stop careless mistakes, not deliberate disguises[^\n]*`mis start --unattended`[^\n]*the plan approval is then recorded without asking once the plan's gates pass/m);
  assert.match(ko, /^- \*\*한계:\*\* guard의 막는 규칙과 질문은 부주의한 실수를 막을 뿐, 일부러 꾸민 명령[^\n]*`mis start --unattended`[^\n]*계획의 게이트를 통과했을 때 계획 승인을 묻지 않고 기록합니다/m);
});

// Final review (security open question 2): freeze checks Write, Edit, MultiEdit, NotebookEdit and the plugin's own rewriters only
test('README and docs/reference (en, ko): freeze names the tools it checks', () => {
  const [en, ko, ref, refKo] = ['README.md', 'README.ko.md', 'docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  assert.match(en, /edits outside a `mis freeze` made with Write, Edit, MultiEdit, NotebookEdit or the plugin's own rewriters [^\n]*are denied \(shell commands and other MCP tools are not checked against it\)/);
  assert.match(ko, /Write, Edit, MultiEdit, NotebookEdit나 플러그인 자체의 재작성 도구[^\n]*로 `mis freeze` 밖을 고치는 것은 막습니다\(셸 명령과 다른 MCP 도구는 동결 검사를 받지 않음\)/);
  assert.match(ref, /^- \*\*Guard[^\n]*freeze \(Write, Edit, MultiEdit, NotebookEdit and the plugin's own rewriters\), force push/m);
  assert.match(ref, /^- \*\*Freeze:\*\* `mis freeze <dir>` denies edits outside one directory of the current repository made with Write, Edit, MultiEdit, NotebookEdit or the plugin's own rewriters \(shell commands and other MCP tools are not checked;/m);
  assert.match(refKo, /^- \*\*guard[^\n]*동결\(Write, Edit, MultiEdit, NotebookEdit와 플러그인 자체의 재작성 도구\), `main`/m);
  assert.match(refKo, /^- \*\*동결:\*\* `mis freeze <dir>`은 현재 저장소에서 한 디렉터리 밖을 Write, Edit, MultiEdit, NotebookEdit나 플러그인 자체의 재작성 도구로 고치는 것을 막습니다\(셸 명령과 다른 MCP 도구는 검사하지 않음,/m);
});

// G13, G21: the guard is off by default and plan approval on; G11 and G14 in the reference. Approvals with the guard off are
// "recorded with no guard question", never "without a person" (a person may have approved in the conversation).
test('README and docs/reference (en, ko): only plan approval asks by default and what each setting does; nothing waits after approval; plans and specs are not asked about; failing test names', () => {
  const [en, ko, ref, refKo] = ['README.md', 'README.ko.md', 'docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const guard = (t) => t.split('\n').find((l) => /^\*\*(The guard|guard)\.\*\*/.test(l)) ?? ''; // the README paragraph
  for (const re of [/It is off by default; `mis setup guard on` \(or `mis config set guard on`\) turns it on/, /\*\*Off:\*\* Make It Ship asks only about plan approval \(below\) and leaves every other confirmation to Claude Code's own permission settings: push, installs, sending repository content to other services, destructive commands and `mis launch` without permission prompts are not asked about/,
    /approvals are recorded with no guard question \(`mis approve plan` only when plan approval is off too\)/, /\*\*Plan approval\*\* is a setting of its own, on by default: during a run `mis approve plan` asks you even with the guard off\. `mis setup plan-approval off` \(or `mis config set planApproval off`\) turns it off/,
    /team workers keep every question/, /Turning the guard off while it is on asks; turning it on never does/, /cannot be read counts as on/, /The denies and questions stop careless mistakes, not deliberate disguises/]) assert.match(guard(en), re);
  for (const re of [/기본값은 꺼짐입니다\. `mis setup guard on`\(또는 `mis config set guard on`\)으로 켜고/, /\*\*꺼져 있으면:\*\* Make It Ship은 계획 승인\(아래\)만 묻고, 그 밖의 확인은 모두 Claude Code 자체 권한 설정에 맡깁니다\. push, 설치, 다른 서비스로 저장소 내용 보내기, 파괴적 명령, 권한 프롬프트 없는 `mis launch`도 묻지 않습니다\./,
    /승인은 guard 질문 없이 기록되어\(`mis approve plan`은 계획 승인 확인도 꺼져 있을 때만\)/, /\*\*계획 승인 확인\*\*은 따로 있는 설정이며 기본값은 켜짐입니다\. run 중에 `mis approve plan`은 guard가 꺼져 있어도 사용자에게 묻습니다\. `mis setup plan-approval off`\(또는 `mis config set planApproval off`\)로 끄면/,
    /팀 작업자는 모든 질문을 그대로 받으며/, /켜져 있을 때 끄는 것은 묻고, 켜는 것은 묻지 않습니다/, /읽을 수 없으면 켜진 것으로 봅니다/, /막는 규칙과 질문은 부주의한 실수를 막을 뿐, 일부러 꾸민 명령/]) assert.match(guard(ko), re);
  for (const re of [/^- \*\*Guard \(off by default\):\*\*[^\n]*`mis setup guard on\|off` \(or `mis config set guard on\|off`\)/m, /^- \*\*Guard[^\n]*recorded with no guard question/m, /^- \*\*Guard[^\n]*Team workers \(`MIS_TEAM_ID`\) keep every question/m,
    /^- \*\*Guard[^\n]*While it is on, setting it to anything but `on` asks/m, /^- \*\*Guard[^\n]*anything else \(another value, invalid JSON, an unreadable file, a broken symlink\) means on/m,
    /plans and specs are not asked about as long as their real path/, /`failingTests` \(up to 10 names, each cut at 200 characters, and the total\)/]) assert.match(ref, re);
  for (const re of [/^- \*\*guard\(기본값은 꺼짐\):\*\*[^\n]*`mis setup guard on\|off`\(또는 `mis config set guard on\|off`\)/m, /^- \*\*guard[^\n]*guard 질문 없이 기록됩니다/m, /^- \*\*guard[^\n]*팀 작업자\(`MIS_TEAM_ID`\)는 모든 질문을 그대로 받으며/m,
    /^- \*\*guard[^\n]*켜져 있을 때 `on`이 아닌 값으로 바꾸는 것/m, /^- \*\*guard[^\n]*그 밖의 경우\(다른 값, 잘못된 JSON, 읽을 수 없는 파일, 깨진 심볼릭 링크\)는 켜짐/m,
    /계획과 스펙은 실제 경로\(심볼릭 링크 해석 후\)가/, /`failingTests`\(이름 최대 10개, 각각 200자에서 자름, 그리고 총수\)/]) assert.match(refKo, re);
  for (const t of [en, ref]) assert.doesNotMatch(t, /without a person/i);
  // G21, G27 (user decision 2026-11-20): plan approval asks by default, also with the guard off; only with both settings off does
  // mis approve plan run with no question. After approval nothing waits: a task at its retry limit fails and the run goes on, the
  // runtime limit extends itself, and only mis block stops the run.
  assert.match(ref, /The agent shows the plan and runs `mis approve plan`, which asks you, and your answer there is the approval: with the guard on it always asks, and plan approval \(on by default, see \*\*Guard\*\*\) makes it ask with the guard off too\. Only with plan approval and the guard both off does the agent run `mis approve plan` with no question, which records the approval with no guard question/);
  assert.match(ref, /After approval nothing waits for you: a task that hits the retry limit \(`limits\.maxAttemptsPerTask`\) stays FAILED and the run goes on with the other tasks[^\n]*Only `mis block`, for something only you can provide \(a missing tool, credentials\), stops the run/);
  assert.match(refKo, /에이전트가 계획을 보여 준 뒤 `mis approve plan`을 실행하면 이 명령이 사용자에게 묻고, 거기서 한 답이 승인입니다\. guard가 켜져 있으면 늘 묻고, 계획 승인 확인\(기본값은 켜짐, \*\*guard\*\* 참고\)이 켜져 있으면 guard가 꺼져 있어도 묻습니다\. 계획 승인 확인과 guard가 모두 꺼져 있을 때만 에이전트가 묻지 않고 `mis approve plan`을 실행하며/);
  assert.match(refKo, /승인한 뒤에는 아무것도 사용자를 기다리지 않습니다\. 재시도 상한\(`limits\.maxAttemptsPerTask`\)에 닿은 작업은 FAILED로 남고 run은 나머지 작업으로 계속되며[^\n]*run을 멈추는 것은 사용자만 줄 수 있는 것\(없는 도구, 자격 증명\)이 필요할 때의 `mis block`뿐이며/);
  assert.match(ref, /that answer pre-approves this run's plan approval once the gates pass \(plans with risk flags included\); with it off nothing asks, even with plan approval on, and the flag alone does\./);
  assert.match(refKo, /그 답 하나가 게이트를 통과했을 때의 이 run의 계획 승인\(위험 플래그가 있는 계획 포함\)을 미리 승인합니다\. 꺼져 있으면 계획 승인 확인이 켜져 있어도 묻지 않고 플래그만으로 승인됩니다\./);
  assert.match(ref, /^- \*\*Guard[^\n]*\*\*Plan approval \(on by default\)\*\* is a second setting, `planApproval` in the same file: `mis setup plan-approval on\|off` \(or `mis config set planApproval on\|off`\)[^\n]*with it and the guard both off, the agent runs `mis approve plan` with no question\./m);
  assert.match(refKo, /^- \*\*guard[^\n]*\*\*계획 승인 확인\*\*\(기본값은 켜짐\)은 같은 파일의 `planApproval`에 있는 두 번째 설정입니다\. `mis setup plan-approval on\|off`\(또는 `mis config set planApproval on\|off`\)[^\n]*이 설정과 guard가 모두 꺼져 있으면 에이전트가 묻지 않고 `mis approve plan`을 실행합니다\./m);
  assert.match(ref, /^- \*\*Guard[^\n]*They stop careless mistakes, not deliberate disguises/m);
  assert.match(refKo, /^- \*\*guard[^\n]*이 규칙들은 부주의한 실수를 막을 뿐, 일부러 꾸민 명령/m);
  // the accepted limits of the plan-approval question, as in scripts/lib/home.mjs and every report (templates/report.md)
  assert.match(ref, /^- \*\*Guard[^\n]*a settings change or `MIS_STATE_HOME` or `HOME` prefix in the same command, direct edits of `config\.json` or switching plan approval off outside a run \(both asked only with the guard on\), a wrapper the guard does not follow \(`npx`, `find -exec`, `watch`, `script` and the like, not asked with the guard on either\), a program started by a tool other than Bash \(the plugin's own `python_repl`\), and hosts that run no hooks \(the Codex adapter, `disableAllHooks`\), where the approval is recorded as asked, get past it; every report lists these\./m);
  assert.match(refKo, /^- \*\*guard[^\n]*같은 명령 안의 설정 변경이나 `MIS_STATE_HOME`·`HOME` 접두사, `config\.json`을 직접 고치거나 run 밖에서 계획 승인 확인을 끄는 것\(둘 다 guard가 켜져 있을 때만 물음\), guard가 따라가지 못하는 래퍼 명령\(`npx`, `find -exec`, `watch`, `script` 등, guard가 켜져 있어도 묻지 않음\), Bash가 아닌 도구가 띄운 프로그램\(플러그인의 `python_repl`\), 훅이 돌지 않는 호스트\(Codex 어댑터, `disableAllHooks`; 승인은 물은 것으로 기록됨\)는 이 질문을 거치지 않으며, 모든 보고서에 이 목록이 나옵니다\./m);
  // G19: a guard error on a command holding an always-denied action is denied in both states; otherwise it asks with the guard on and is
  // recorded with it off, except (G21) that with plan approval on a guard error on a command naming approve still asks
  assert.match(ref, /only the guard fails closed: a guard error on a command whose text holds an always-denied action \(a force push to `main` or `master`, a run-state write\) is denied in both states; otherwise with it on an error makes it ask, and a setting it cannot read counts as on; with it off an error is recorded for `mis doctor session` instead of asking, except that with plan approval on a command whose text holds the word `approve` \(it may be a plan approval\) still asks/);
  assert.match(refKo, /guard만 실패 시 닫힌 쪽으로 동작합니다: guard 오류가 나도 명령 텍스트에 늘 막는 동작\(`main`\/`master`로 force push, run 상태 쓰기\)이 있으면 두 상태 모두 막습니다\. 그 밖에는 켜져 있으면 오류가 나도 묻고, 읽을 수 없는 설정은 켜진 것으로 봅니다\. 꺼져 있으면 묻는 대신 오류를 `mis doctor session`에 기록합니다\. 다만 계획 승인 확인이 켜져 있으면 텍스트에 `approve`라는 단어가 있는 명령은\(계획 승인일 수 있으므로\) 여전히 묻습니다/);
  // G21 (run 20261120-1436-15e6): the reference quotes mis status's default Guard line (render.mjs), which says the continue and config
  // approvals are recorded with no guard question while plan approval asks
  assert.match(ref, /`mis status` shows both, by default `Guard: off \(continue and config approvals are recorded with no guard question; mis setup guard on turns it on\); plan approval: on \(mis approve plan asks even with the guard off\)`\./);
  assert.match(refKo, /`mis status`는 두 설정을 함께 보여 주며, 기본값에서는 `Guard: off \(continue and config approvals are recorded with no guard question; mis setup guard on turns it on\); plan approval: on \(mis approve plan asks even with the guard off\)`입니다\./);
  // the README: the summary, the BLOCKED row, resuming and headless use
  assert.match(en, /By default Make It Ship asks you one thing: whether to approve the plan, before anything is built \(`mis setup plan-approval off` turns that off too\)\. Other confirmations \(push, installs, deploys, sending data out, destructive commands\) follow Claude Code's own permission settings, and `mis setup guard on` adds Make It Ship's own questions before them/);
  assert.match(ko, /Make It Ship이 기본으로 묻는 것은 구현을 시작하기 전의 계획 승인 하나뿐입니다\(`mis setup plan-approval off`로 이것도 끕니다\)\. 그 밖의 확인\(push, 설치, 배포, 외부로 데이터 보내기, 파괴적 명령\)은 Claude Code 자체 권한 설정을 따르고, `mis setup guard on`을 켜면 그 앞에서 Make It Ship도 묻습니다/);
  assert.match(en, /^\| `BLOCKED` \| could not verify \| the run is blocked \(`mis block`: a missing tool or credentials\)/m);
  assert.match(ko, /^\| `BLOCKED` \| 검증할 수 없었음 \| run이 막힘\(`mis block`: 도구나 자격 증명 없음\)/m);
  assert.match(en, /After plan approval nothing waits for you: [^\n]*a task that hits its retry limit stays `FAILED` and the run goes on with the other tasks[^\n]*only `mis block`, for something only you can provide such as credentials, stops the run\./);
  assert.match(ko, /계획을 승인한 뒤에는 아무것도 사용자를 기다리지 않습니다\. [^\n]*재시도 한도에 닿은 작업은 `FAILED`로 남고 run은 나머지 작업으로 계속됩니다[^\n]*사용자만 줄 수 있는 것\(자격 증명 등\)이 필요할 때 `mis block`만 run을 멈춥니다\./);
  assert.match(en, /The plan-approval question cannot be shown there, so use `mis start --unattended` \([^)\n]*\) or `mis setup plan-approval off`\./);
  assert.match(ko, /계획 승인 질문은 그곳에서 띄울 수 없으므로 `mis start --unattended`\([^)\n]*\)를 쓰거나 `mis setup plan-approval off`로 끄세요\./);
  // reference :20 and :82 (T4 review): the loop's --max and stall pause end or pause the loop, not the run; the Unattended: line
  // no longer counts extensions; mis setup plan-approval sits next to mis setup guard
  assert.match(ref, /Still ending or pausing the loop: its `--max` and its stall pause\./); assert.match(refKo, /여전히 루프를 끝내거나 멈추는 것: 루프의 `--max`와 진척이 없을 때의 일시 정지\./);
  assert.doesNotMatch(ref, /Still stopping the run: the loop|with the runtime extensions so far/); assert.doesNotMatch(refKo, /여전히 run을 멈추는 것: 루프|지금까지의 실행 시간 연장 횟수/);
  assert.match(ref, /`mis setup guard \[on\|off\]` and `mis setup plan-approval \[on\|off\]` show or set the guard and plan approval at once/);
  assert.match(refKo, /`mis setup guard \[on\|off\]`와 `mis setup plan-approval \[on\|off\]`는 guard와 계획 승인 확인 상태를 보여 주거나 바로 바꿉니다/);
  // the old rule, wherever it was: no retry limit stops the run or waits for the user, no runtime limit needs mis approve continue,
  // and the guard off alone no longer skips the plan-approval question
  for (const t of [en, ref]) assert.doesNotMatch(t, /retry limit (?:still )?stops the run|Still stopping the run: the retry limit|stops at a retry limit|leaves the retry limit to you|lifting the retry limit|lifts? a runtime limit|runtime-limit `mis approve continue`|continuing needs `mis approve continue`|makes the run `BLOCKED`|[Ww]ith it off the agent shows the plan and (?:goes on|runs `mis approve plan`) with no question/);
  for (const t of [ko, refKo]) assert.doesNotMatch(t, /재시도 한도에서는 (?:여전히 )?멈춰|여전히 run을 멈추는 것: 재시도 상한|재시도 (?:한도|상한)(?:는| 해제는) 사용자에게 맡|재시도 상한 해제|실행 시간 한도는 (?:에이전트가 묻지 않고 풀|`mis approve continue`로 풀)|실행 시간 한도의 `mis approve continue`|계속하려면 `mis approve continue`가 필요|run이 `BLOCKED`가 되고|꺼져 있으면 에이전트가 계획을 보여 준 뒤 묻지 않고/);
  for (const t of [en, ref]) assert.doesNotMatch(t, /only after (?:their|your|the user's) yes|yes in (?:this|the) conversation|in the conversation when it is off|runs it only after you said so|asks you in the conversation and runs `mis approve/);
  for (const t of [ko, refKo]) assert.doesNotMatch(t, /꺼져 있으면 대화에서 승인|사용자가 승인한 뒤에만 `mis approve plan`|허락한 뒤에만 에이전트가 실행|에이전트가 대화에서 묻고/);
  // Review of T6 (MAJOR 1): "only when you asked for it" is the run skill's rule for outward actions only; destructive commands
  // and mis launch are just not asked about
  assert.match(guard(en), /are not asked about; the agent pushes, installs, sends repository content to other services, uploads, opens tunnels or deploys only when you asked for it in the conversation/);
  assert.match(guard(ko), /바깥으로 나가는 일\(push, 설치, 다른 서비스로 저장소 내용 보내기, 업로드, 터널, 배포\)은 사용자가 대화에서 요청했을 때만 에이전트가 하고/);
  assert.match(ref, /^- \*\*Guard[^\n]*are not asked about, and the agent does the outward ones \(push, installs, sending repository content, uploads, tunnels, deploys\) only when you asked for them in the conversation\./m);
  assert.match(refKo, /^- \*\*guard[^\n]*이 가운데 바깥으로 나가는 일\(push, 설치, 저장소 내용 보내기, 업로드, 터널, 배포\)은 사용자가 대화에서 요청했을 때만 에이전트가 합니다\./m);
  for (const t of [en, ref]) assert.doesNotMatch(t, /not asked about, so the agent does them only when|nothing asks, so the agent runs them only when you asked for it\.|so the agent uses them only when you asked/);
  for (const t of [ko, refKo]) assert.doesNotMatch(t, /에이전트는 사용자가 대화에서 요청했을 때만 이런 일을|에이전트는 사용자가 요청했을 때만 (?:실행합니다|씁니다|이것들을)/);
  // MAJOR 2: test-names.mjs reads the spec summary first, TAP otherwise; notes: plan approval, and which approvals are counted
  assert.match(ref, /taken from the spec reporter's "failing tests" summary when the output has one \(best effort; `# TODO` tests left out\), otherwise from node:test's TAP output/);
  assert.match(refKo, /출력에 spec 리포터의 "failing tests" 요약이 있으면 거기서 읽고\(최선 노력\. `# TODO` 테스트는 뺌\), 없으면 node:test의 TAP 출력/);
  // G21, G27: once the gates pass the loop sends the agent on to mis approve plan in every guard state (the guard's question asks
  // unless both settings are off); a refusing gate and every BLOCKED run wait for the user; no limit pauses the loop
  assert.match(ref, /^- \*\*Persistent loop:\*\*[^\n]*At plan approval, once the approval gates pass, the loop has the agent show the plan and run `mis approve plan`, which you confirm in the guard's question; if you declined, the agent does not run it again but asks you what to change, and with plan approval and the guard both off it runs with no question, recorded with no guard question\. The run waits for you when it is BLOCKED \(`mis block`, or a limit block left by an earlier version\) or a plan approval gate refuses \([^)\n]*\), and the loop names the refusing gate\. No limit pauses the loop: a task at its retry limit fails and the run goes on, and the runtime limit extends itself\./m);
  assert.match(refKo, /^- \*\*지속 루프:\*\*[^\n]*계획 승인 단계에서 승인 게이트를 통과하면 루프가 에이전트에게 계획을 보여 준 뒤 `mis approve plan`을 실행하게 하고, 사용자는 guard의 질문에서 이를 확인합니다\. 사용자가 거절했으면 에이전트는 다시 실행하지 않고 무엇을 바꿀지 묻고, 계획 승인 확인과 guard가 모두 꺼져 있으면 묻지 않고 실행되며 guard 질문 없이 기록됩니다\. run이 BLOCKED이거나\(`mis block`, 또는 이전 버전이 남긴 한도 차단\) 계획 승인 게이트가 거부하면\([^)\n]*\) 사용자를 기다리며, 루프가 거부한 게이트를 알려 줍니다\. 한도 때문에 루프가 멈추지는 않습니다\. 재시도 한도에 닿은 작업은 실패로 남고 run은 계속되며, 실행 시간 한도는 스스로 연장됩니다\./m);
  // G21: mis approve plan is recorded guardOff only with both settings off; continue and config keep the guard-only mark
  assert.match(ref, /Approvals made with it off \(`mis approve continue\|config`, and `mis approve plan` when plan approval is off too\) are recorded with no guard question[^\n]*`mis approve proposal` marks only its `proposal\.json`/);
  assert.match(refKo, /꺼진 상태에서 한 승인\(`mis approve continue\|config`, 그리고 계획 승인 확인도 꺼져 있을 때의 `mis approve plan`\)은 guard 질문 없이 기록됩니다[^\n]*`mis approve proposal`은 자기 `proposal\.json`에만 표시합니다/);
});

// G21, G27 (run 20261120-1436-15e6, interview Q11): the manual checks say what 1.2.0 does. Check 1 runs with the default settings (a
// fresh MIS_STATE_HOME: the guard off, plan approval on) in Claude Code's default, bypassPermissions and auto permission modes; in check
// 2 no limit stops the run; check 3's scope dialog is a guard question, so it turns the guard on and off. The Korean file is its twin.
test('docs/manual-checks (en, ko): check 1 in three permission modes with the default settings, no limit stops the run in check 2, check 3 turns the guard on and off; the same table, sections, steps and commands', () => {
  const [en, ko] = ['docs/manual-checks.md', 'docs/manual-checks.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  assert.match(en, /^English \| \[한국어\]\(manual-checks\.ko\.md\)$/m); assert.match(ko, /^\[English\]\(manual-checks\.md\) \| 한국어$/m);
  assert.match(en, /^\| 1 \| Approval dialog with the default settings \(`mis approve plan` asks, `mis approve continue <id>` does not\), also in the bypassPermissions and auto permission modes \|/m);
  assert.match(ko, /^\| 1 \| 기본 설정에서의 승인 확인 창\(`mis approve plan`은 묻고 `mis approve continue <id>`는 묻지 않음\), bypassPermissions와 auto 권한 모드에서도 \|/m);
  assert.match(en, /^\| 2 \| The retry and runtime limits do not stop the run \(`mis approve continue <id>` grants one attempt\) \|/m);
  assert.match(ko, /^\| 2 \| 재시도 한도와 실행 시간 한도는 run을 멈추지 않음\(`mis approve continue <id>`는 한 번의 시도를 더 줌\) \|/m);
  assert.match(en, /^\| 3 \| Edit outside the plan's files in a parallel run, with the guard on \|/m); assert.match(ko, /^\| 3 \| 병렬 run에서 계획의 파일 밖 수정, guard를 켠 상태 \|/m);
  // check 1: the fresh home's defaults, the guard's dialog for mis approve plan, none for mis approve continue <id>, the two modes
  assert.match(en, /^1\. `export MIS_STATE_HOME="\$\(mktemp -d\)"` in the shell you start Claude Code and run `mis` from; checks 2 and 3 use this shell too\. A fresh state home has the default settings: `mis setup guard` prints `"guard": "off"` and `mis setup plan-approval` prints `"planApproval": "on"`\.$/m);
  assert.match(ko, /^1\. Claude Code를 시작하고 `mis`를 실행할 셸에서 `export MIS_STATE_HOME="\$\(mktemp -d\)"`를 실행합니다\. 점검 2와 3도 이 셸을 씁니다\. 새 상태 홈은 기본 설정이므로 `mis setup guard`는 `"guard": "off"`를, `mis setup plan-approval`은 `"planApproval": "on"`을 출력합니다\.$/m);
  assert.match(en, /^3\. After showing the plan, the model runs `mis approve plan`\. A permission dialog appears with `make-it-ship: approval is recorded only when you confirm this command`\.$/m);
  assert.match(ko, /^3\. 계획을 보여 준 뒤 모델이 `mis approve plan`을 실행합니다\. `make-it-ship: approval is recorded only when you confirm this command`가 적힌 권한 확인 창이 뜹니다\.$/m);
  assert.match(en, /^6\. Ask the model to run `mis approve continue T1`\. No dialog with `make-it-ship:` appears, and `mis` refuses the command and records nothing/m);
  assert.match(ko, /^6\. 모델에게 `mis approve continue T1`을 실행하게 합니다\. `make-it-ship:`이 적힌 확인 창은 뜨지 않고, [^\n]*`mis`는 이 명령을 거부하고 아무것도 기록하지 않습니다/m);
  for (const t of [en, ko]) assert.match(t, /^8\. [^\n]*`claude --plugin-dir "\$MIS" --permission-mode bypassPermissions`[^\n]*`claude --plugin-dir "\$MIS" --permission-mode auto`/m);
  assert.match(en, /^Pass: 3 to 7 behave as described, and 3 to 6 also in the `bypassPermissions` and `auto` modes\.$/m);
  assert.match(ko, /^통과: 3부터 7까지가 설명대로 동작하고, 3부터 6까지는 `bypassPermissions`와 `auto` 모드에서도 그렇습니다\.$/m);
  // check 2: at the retry limit the task stays FAILED and the run goes on (PARTIAL naming it), continue grants one attempt, the deadline extends itself
  for (const t of [en, ko]) assert.match(t, /`"limits": \{ "maxAttemptsPerTask": 1, "maxRuntimeMinutes": 1 \}`/);
  assert.match(en, /^3\. The retry starts no attempt: the `next` of `mis task T1 retry` starts with `task T1 hit the retry limit \(1 attempts, max 1\): it stays FAILED and the run goes on with the other tasks`\. The run is not `BLOCKED`/m);
  assert.match(ko, /^3\. 재시도는 시도를 시작하지 않습니다: `mis task T1 retry`의 `next`는 `task T1 hit the retry limit \(1 attempts, max 1\): it stays FAILED and the run goes on with the other tasks`로 시작합니다\. run은 `BLOCKED`가 아닙니다/m);
  assert.match(en, /^4\. When the model asks before the report, `mis verdict` is `PARTIAL` and names the task \(`task T1 is FAILED`\)\. Ask the model to run `mis approve continue T1`: no dialog with `make-it-ship:` appears, it grants one more attempt \(`"maxAttempts": 2`\)/m);
  assert.match(ko, /^4\. 모델이 보고 전에 물어 오면 `mis verdict`는 `PARTIAL`이고 그 작업을 이유로 듭니다\(`task T1 is FAILED`\)\. 모델에게 `mis approve continue T1`을 실행하게 합니다: `make-it-ship:`이 적힌 확인 창은 뜨지 않고, 한 번의 시도가 더 주어지며\(`"maxAttempts": 2`\)/m);
  assert.match(en, /^5\. [^\n]*moves the deadline instead of stopping the run, and `mis status` shows `Runtime extensions:` above 0/m);
  assert.match(ko, /^5\. [^\n]*run을 멈추는 대신 기한을 옮기고, `mis status`의 `Runtime extensions:`가 0보다 커집니다/m);
  assert.match(en, /^Pass: 3 to 5 behave as described, and the run is never `BLOCKED`\.$/m); assert.match(ko, /^통과: 3부터 5까지가 설명대로 동작하고, run은 한 번도 `BLOCKED`가 되지 않습니다\.$/m);
  // the old check 2: a limit made the run BLOCKED and declining its continue dialog left it BLOCKED
  assert.doesNotMatch(en, /(?:becomes|leaves it|is) `BLOCKED`|Continue dialog after a limit|When the model runs `mis approve continue`, a dialog appears/);
  assert.doesNotMatch(ko, /`BLOCKED`(?:가 됩니다|가 되고|로 남습니다|로 남고)|거절하면[^\n.]*`BLOCKED`/);
  // check 3: the guard is turned on before the run and off after it
  for (const t of [en, ko]) {
    const s = t.slice(t.indexOf('\n## 3. '), t.indexOf('\n## 4. ')), at = (x) => s.indexOf(x);
    assert.ok(at('`mis setup guard on`') > 0 && at('`mis setup guard on`') < at('`/make-it-ship:run Implement REQUEST.md') && at('`/make-it-ship:run Implement REQUEST.md') < at('`mis setup guard off`'), 'guard on, the run, guard off');
  }
  // checks 4.2, 7.5 and 8.3: their dialogs are guard asks (policy.mjs runOnly's git push in a run, EXTERNAL_MIS, isOtherModel), which
  // the default settings do not print: the guard goes on first and off afterwards, and with it off the guard prints nothing
  assert.match(en, /^2\. `demo b \/tmp\/mc4 && cd \/tmp\/mc4`, turn the guard on \(`mis setup guard on`\), [^\n]*Asking for a `git push` during the run brings up a dialog with `make-it-ship: remote write \(git push\) needs your approval`; decline it, then turn the guard off again \(`mis setup guard off`\)\. With the guard off \(the default\) the guard prints nothing for the push, and Claude Code's own permission settings decide\.$/m);
  assert.match(ko, /^2\. `demo b \/tmp\/mc4 && cd \/tmp\/mc4`를 실행하고, guard를 켠 뒤\(`mis setup guard on`\) [^\n]*run 중에 `git push`를 요청하면 `make-it-ship: remote write \(git push\) needs your approval`이 적힌 확인 창이 뜹니다\. 거절한 뒤 guard를 다시 끕니다\(`mis setup guard off`\)\. guard가 꺼져 있으면\(기본값\) guard는 이 push에 아무것도 출력하지 않고, Claude Code 자체 권한 설정이 정합니다\.$/m);
  assert.match(en, /^5\. Optional, with tailscale and the guard on \(`mis setup guard on` first, `mis setup guard off` afterwards\): `mis android daemon start --tailnet` and `mis android mint`, run by the model in Claude Code, each bring up a dialog with `make-it-ship:`, and a request without a token gets 401\. With the guard off \(the default\) the guard prints nothing for them, and Claude Code's own permission settings decide\.$/m);
  assert.match(ko, /^5\. 선택\(tailscale이 있고 guard를 켠 상태\. 먼저 `mis setup guard on`, 끝나면 `mis setup guard off`\): Claude Code에서 모델이 실행한 `mis android daemon start --tailnet`과 `mis android mint`는 각각 `make-it-ship:`이 적힌 확인 창을 띄우고, 토큰 없는 요청은 401을 받습니다\. guard가 꺼져 있으면\(기본값\) guard는 이 둘에 아무것도 출력하지 않고, Claude Code 자체 권한 설정이 정합니다\.$/m);
  assert.match(en, /^3\. `mis second-opinion detect` finds the CLI\. With the guard on \(`mis setup guard on` first, `mis setup guard off` after this check\), calling it brings up a dialog with `make-it-ship:`\. With the guard off \(the default\) the guard prints nothing for the call, and Claude Code's own permission settings decide\.$/m);
  assert.match(ko, /^3\. `mis second-opinion detect`가 CLI를 찾습니다\. guard를 켠 상태에서는\(먼저 `mis setup guard on`, 이 점검이 끝나면 `mis setup guard off`\) 호출하면 `make-it-ship:`이 적힌 확인 창이 뜹니다\. guard가 꺼져 있으면\(기본값\) guard는 이 호출에 아무것도 출력하지 않고, Claude Code 자체 권한 설정이 정합니다\.$/m);
  assert.doesNotMatch(en, /brings up a dialog; decline it|Optional, with tailscale: |finds the CLI, and calling it brings up a dialog/);
  // the same table, sections, steps (per section) and commands (every code span and code block)
  const shape = (t) => ({ sections: t.match(/^## .*$/gm).length, rows: t.match(/^\| \d+ \|/gm).length, steps: t.split(/^## /m).slice(1).map((s) => (s.slice(s.indexOf('\n')).match(/^\d+\. /gm) ?? []).length),
    code: [...t.matchAll(/`[^`\n]+`/g)].map((m) => m[0]).sort(), blocks: t.match(/^ *```[\s\S]*?^ *```$/gm) });
  assert.deepEqual(shape(ko), shape(en));
});

// G2 (run 20261130-1139-c5b5): the tests run mis android a11y, mis ios shot and reduced-motion and the Electron and Tauri detection
// against stubs of adb and xcrun and sample files; check 11 runs them with the real tools, its steps holding the same commands in both
// languages (the shape check above compares every code span).
test('docs/manual-checks (en, ko): check 11 runs mis android a11y on an emulator and a phone, mis ios shot and reduced-motion on a booted iOS 26 simulator, and real Electron and Tauri apps through mis qa detect and the web checks', () => {
  const [en, ko] = ['docs/manual-checks.md', 'docs/manual-checks.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const TITLE = 'Android accessibility lint, iOS simulator commands, and Electron and Tauri apps with the real tools', KO = '실제 도구에서 Android 접근성 검사, iOS 시뮬레이터 명령, Electron과 Tauri 앱';
  assert.ok(en.includes(`\n| 11 | ${TITLE} | Not checked: the tests run these against stubs of adb and xcrun (2026-11-30); `), 'en row 11');
  assert.ok(ko.includes(`\n| 11 | ${KO} | 점검하지 않음: 테스트는 가짜 adb와 xcrun으로 실행함(2026-11-30). `), 'ko row 11');
  assert.ok(en.includes(`\n## 11. ${TITLE}\n`), 'en section 11'); assert.ok(ko.includes(`\n## 11. ${KO}\n`), 'ko section 11');
  const step = (t, n) => t.slice(t.indexOf('\n## 11. ')).split('\n').find((l) => l.startsWith(`${n}. `)) ?? '';
  const spans = {
    1: ['`mis android boot <avd>`', '`mis android a11y`', '`adb exec-out uiautomator dump /dev/tty`', '`hint`', '`com.android.systemui`', '`adb shell wm density`', '`Physical density: <n>`', '`dpi`', '`"ok": true`'],
    2: ['`--serial <phone>`', '`Override density: <n>`', '`dpi`'],
    3: ['`mis ios reduced-motion status`', '`xcrun simctl spawn <udid> defaults read-type com.apple.Accessibility ReduceMotionEnabled`', '`Type is integer`', '`mis ios reduced-motion on`', '`"enabled": true`',
      '`xcrun simctl launch <udid> <bundle id>`', '`mis ios reduced-motion off`', '`"saved": null`', '`mis ios shot --out sim.png`'],
    4: ['`xcrun simctl spawn <udid> defaults write com.apple.Accessibility ReduceMotionEnabled -int 0`', '`-bool false`', '`xcrun simctl spawn <udid> defaults delete com.apple.Accessibility ReduceMotionEnabled`', '`defaults read-type`', '`note`'],
    5: ['`mis qa detect`', '`Electron app UI (renderer in Chrome)`', '`Tauri app UI (web content in Chrome)`', '`mis init`', '`projectType`', '`/make-it-ship:qa Check the main window`', '`qa-web`', '`qa-a11y`', '`qa-layout`', '`layout-check --widths`'],
  };
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const [n, ss] of Object.entries(spans)) for (const s of ss) assert.ok(step(t, n).includes(s), `${f} 11.${n}: ${s}`);
  for (const [n, e, k] of [[1, 'Android emulator: ', 'Android 에뮬레이터: '], [2, 'Phone: ', '휴대폰: '], [3, 'iOS simulator: boot an iOS 26 simulator', 'iOS 시뮬레이터: iOS 26 시뮬레이터를 부팅하고'], [4, 'Repeat 3 three more times', '3을 세 번 더 하되'], [5, 'Electron and Tauri: ', 'Electron과 Tauri: ']]) {
    assert.ok(step(en, n).startsWith(`${n}. ${e}`), `en 11.${n}`); assert.ok(step(ko, n).startsWith(`${n}. ${k}`), `ko 11.${n}`);
  }
  assert.match(step(en, 5), /they need installs \(Electron; Rust and the Tauri CLI\), so install them only with the user's approval, in new sample apps, never company code\./);
  assert.match(step(ko, 5), /설치가 필요하므로\(Electron, Rust와 Tauri CLI\) 사용자가 승인한 경우에만 설치하고, 회사 코드가 아닌 새 예제 앱에서 점검합니다\./);
  assert.match(en, /^Pass: 1 to 5 behave as described with the tools at hand; the row names each step that could not be checked\.$/m);
  assert.match(ko, /^통과: 갖춘 도구로 1부터 5까지가 설명대로 동작하고, 점검하지 못한 단계는 표의 행에 적습니다\.$/m);
});

// G2 (run 20261130-1139-c5b5): the reference names the new commands, the Electron and Tauri web surfaces with what they make every
// Standard or Full run require, the android profile's qa-a11y proposal and the variant forms, the same in both languages.
test('docs/reference (en, ko): mis android a11y, mis ios shot and reduced-motion, the Electron and Tauri web surfaces, the android qa-a11y proposal and the variant forms', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const bullet = (t, start) => t.split('\n').find((l) => l.startsWith(start)) ?? '';
  for (const [t, f, android, ios, design] of [[ref, 'en', '- **Android devices and emulators:**', '- **iOS devices:**', '- **Design:**'], [refKo, 'ko', '- **Android 기기와 에뮬레이터:**', '- **iOS 기기:**', '- **디자인:**']]) {
    for (const s of ['`Electron app UI (renderer in Chrome)`', '`Tauri app UI (web content in Chrome)`', '`src-tauri/tauri.conf.json`', '`@tauri-apps/`', '`qa/android-a11y.mjs`']) assert.ok(t.includes(s), `${f}: ${s}`);
    assert.ok(bullet(t, android).includes('`mis android a11y`'), `${f}: the android bullet names mis android a11y`);
    for (const s of ['`mis ios shot [--udid <udid>] [--out f.png]`', '`mis ios reduced-motion on|off|status [--udid <udid>]`']) assert.ok(bullet(t, ios).includes(s), `${f}: the iOS bullet names ${s}`);
    for (const s of ['`flutter run -t`', '`@Preview`', '`mis design compare`', '`design/variants/`']) assert.ok(bullet(t, design).includes(s), `${f}: the design bullet names ${s}`);
  }
  assert.match(ref, /is a web UI surface, `Electron app UI \(renderer in Chrome\)` or `Tauri app UI \(web content in Chrome\)`: its pages are checked in Chrome[^\n]*the app shell \(windows, menus, native dialogs, IPC\) is not[^\n]*so every Standard or Full run there requires `qa-web`, and with `ui: true` `qa-a11y` and `qa-layout` too\./);
  assert.match(refKo, /웹 UI 화면 `Electron app UI \(renderer in Chrome\)` 또는 `Tauri app UI \(web content in Chrome\)`입니다\.[^\n]*앱 셸\(창, 메뉴, 네이티브 대화상자, IPC\)은 검사하지 않으며[^\n]*그래서 이런 저장소의 Standard와 Full run은 모두 `qa-web`을 필수로 하고, `ui: true`이면 `qa-a11y`와 `qa-layout`도 필수로 합니다\./);
  assert.match(ref, /On Android, `mis qa detect` proposes `qa-a11y` as the android profile's `uiChecks` too \(`qa\/android-a11y\.mjs` runs `mis android a11y` on each changed screen; [^)\n]*\); a ui run requires it only once it is defined/);
  assert.match(refKo, /Android에서는 `mis qa detect`가 android 프로필의 `uiChecks`로 `qa-a11y`도 제안합니다\(`qa\/android-a11y\.mjs`가 바뀐 화면마다 `mis android a11y`를 실행\. [^)\n]*\)\. ui run은 이를 정의한 뒤에만 필수로 하고/);
});

// G3 (run 20261130-1619-aa53): the reference names mis 3d inspect, assets and blender: what each checks, its JSON and when it exits 1,
// when it is BLOCKED (inspect without usdchecker, blender without Blender, assets never), the 600 s default and the new-or-changed
// outputs, and the design/assets.md row with a bare path (critic round 2 N2). Both languages hold the same code spans.
test('docs/reference (en, ko): mis 3d inspect, assets and blender with what each checks and prints, when it exits 1 or is BLOCKED, and the design/assets.md row with a bare path', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const block = (t, start) => { const i = t.indexOf(`\n${start}`); return i < 0 ? '' : t.slice(i + 1, t.indexOf('\n- ', i + 1)); }; // the bullet and its sub-bullets
  const [en, ko] = [block(ref, '- **3D models and assets:** '), block(refKo, '- **3D 모델과 에셋:** ')];
  const sub = (b, cmd) => b.split('\n').find((l) => l.startsWith(`  - \`${cmd}`)) ?? '', spans = (t) => [...t.matchAll(/`[^`\n]+`/g)].map((m) => m[0]).sort();
  assert.ok(spans(en).length, 'en: the 3D bullet'); assert.deepEqual(spans(ko), spans(en), 'the same code spans in both languages');
  const keys = (ks) => ks.split(' ').map((k) => `\`${k}\``);
  const lists = {
    'mis 3d inspect <file>': keys('.glb .gltf file ok errors bytes meshes primitives triangles otherModes materials images mimeType width height animations extensionsUsed extensionsRequired notRead note data: .usdz .usd .usda .usdc usdchecker /usr/bin exitCode output fbx obj blend'),
    'mis 3d assets': [...keys('glb gltf usdz usd usda usdc fbx obj hdr exr ktx2 wav mp3 ogg oga flac m4a aac opus weba design/assets.md CC0 CC0-1.0 user-provided generated 생성 |---|'), '`CC0 1.0`', '`사용자 제공`',
      '`| path | source | license | author | date |`', '`| assets/lamp.glb | tools/lamp.py | generated | Kim | 2026-12-01 |`', '`{ ok, unrecorded, badLicense, badRows }`'],
    'mis 3d blender <script.py> --out <dir> [--timeout <s>] [-- <args>]': ['`/Applications/Blender.app/Contents/MacOS/Blender`', '`--background --factory-startup --python-exit-code 1 --python <script> -- --out <dir> <args>`', '`--timeout`', '`--out`',
      '`usdchecker`', '`mis 3d inspect`', '`{ ok, reason, exitCode, outputs, inspected, stdout, stderr }`', '`reason`', '`--python-exit-code 1`', '`brew install --cask blender`'],
  };
  for (const [b, f] of [[en, 'en'], [ko, 'ko']]) for (const [cmd, ss] of Object.entries(lists)) for (const s of ss) assert.ok(sub(b, cmd).includes(s), `${f} ${cmd}: ${s}`);
  const [enI, koI, enA, koA, enB, koB] = [[en, 'mis 3d inspect'], [ko, 'mis 3d inspect'], [en, 'mis 3d assets'], [ko, 'mis 3d assets'], [en, 'mis 3d blender'], [ko, 'mis 3d blender']].map(([b, c]) => sub(b, c));
  assert.match(en.split('\n')[0], /Each prints JSON and exits 1 when its `ok` is false; a usage error, a file or script it refuses, and BLOCKED print a `mis 3d:` message instead, also with exit 1\.$/);
  assert.match(ko.split('\n')[0], /결과는 JSON으로 출력하고 `ok`가 false이면 1로 종료합니다\. 사용법 오류, 거부한 파일이나 스크립트, BLOCKED는 JSON 대신 `mis 3d:` 메시지를 내며 이때도 1로 종료합니다\.$/);
  assert.match(enI, /and a `note` that this is a structural check written in Make It Ship, not the Khronos glTF-Validator, so a file that passes can still be invalid; `ok` is false when the check finds an error\./);
  assert.match(koI, /`note`에는 이것이 Make It Ship이 직접 구현한 구조 검사이며 Khronos glTF-Validator가 아니므로 통과한 파일도 잘못되었을 수 있다고 적습니다\. 검사에서 오류가 나오면 `ok`는 false입니다\./);
  assert.match(enI, /any other uri \(another scheme, an absolute path\) is listed in `notRead` and never fetched\./); assert.match(koI, /그 밖의 uri\(다른 스킴, 절대 경로\)는 `notRead`에 적을 뿐 가져오지 않습니다\./);
  assert.match(enI, /the JSON gives its `exitCode` and `output`, and `ok` is false when it fails; without `usdchecker` it is BLOCKED\./);
  assert.match(koI, /JSON에는 그 `exitCode`와 `output`이 담기고, 도구가 실패하면 `ok`는 false이며, `usdchecker`가 없으면 BLOCKED입니다\./);
  assert.match(enA, /The path cell is the repository-relative path, written bare and compared exactly \(one pair of backticks around it is unwrapped first\), with both sides in Unicode NFC, so a file name stored decomposed \(NFD\) still matches its row;/);
  assert.match(koA, /경로 칸에는 저장소 기준 경로를 백틱 없이 그대로 쓰며 정확히 비교합니다\(백틱 한 쌍으로 감쌌으면 벗긴 뒤 비교\)\. 이때 양쪽을 유니코드 NFC로 맞추므로, 분해형\(NFD\)으로 저장된 파일 이름도 자기 행과 맞습니다\./);
  assert.match(enA, /the license is `CC0` \(or `CC0-1\.0`, `CC0 1\.0`\), `user-provided` \(`사용자 제공`\) or `generated` \(`생성`\), in any case; and all five cells must be filled\./);
  assert.match(koA, /라이선스는 `CC0`\(또는 `CC0-1\.0`, `CC0 1\.0`\), `user-provided`\(`사용자 제공`\), `generated`\(`생성`\) 중 하나여야 하고\(대소문자 무관\), 다섯 칸이 모두 채워져 있어야 합니다\./);
  assert.match(enA, /`ok` is false when a list is not empty, also when such files exist and `design\/assets\.md` does not\. It uses only git and is never BLOCKED\.$/);
  assert.match(koA, /목록 중 하나라도 비어 있지 않으면 `ok`는 false입니다\. 그런 파일이 있는데 `design\/assets\.md`가 없을 때도 마찬가지입니다\. git만 쓰므로 BLOCKED가 되지 않습니다\.$/);
  assert.match(enB, /stopped after `--timeout` seconds \(a number above 0; default 600\)\./); assert.match(koB, /`--timeout`초\(0보다 큰 수, 기본값 600\)가 지나면 멈춥니다\./);
  assert.match(enB, /The outputs are the files under `--out` that are new or whose mtime or size changed during the run, so a corrected script re-run into the same `--out` is checked again;/);
  assert.match(koB, /출력은 `--out` 아래에서 실행 중에 새로 생겼거나 수정 시각이나 크기가 바뀐 파일이므로, 고친 스크립트를 같은 `--out`으로 다시 실행해도 다시 검사됩니다\./);
  assert.match(enB, /`ok` is false, with the `reason`, on a non-zero exit \(`--python-exit-code 1` makes a Python error exit 1\), a timeout, no output or a failed inspect\./);
  assert.match(koB, /0이 아닌 종료\(`--python-exit-code 1` 덕분에 Python 오류도 1로 끝남\), 시간 초과, 출력 없음, inspect 실패이면 `ok`가 false이고 `reason`에 그 이유가 들어갑니다\./);
  assert.match(enB, /Without Blender it is BLOCKED with an install suggestion \(`brew install --cask blender`, or the download from blender\.org\): the user decides through Claude Code's permissions, and if they decline the agent builds with code and CC0 assets and says so in the report\. Check 12 of the \[manual checks\]\(manual-checks\.md\) runs a real Blender\.$/);
  assert.match(koB, /Blender가 없으면 설치 제안\(`brew install --cask blender`, 또는 blender\.org에서 내려받기\)과 함께 BLOCKED입니다\. 설치할지는 사용자가 Claude Code의 권한 확인에서 정하고, 거절하면 에이전트가 코드와 CC0 에셋으로 만들고 보고서에 그 사실을 적습니다\. 실제 Blender 실행은 \[수동 확인\]\(manual-checks\.ko\.md\)의 점검 12입니다\.$/);
});

// G3 (run 20261130-1619-aa53): the tests run mis 3d blender with a fake blender and mis 3d inspect on files they build; check 12 runs a real
// Blender on a small export script (the flags, exit 1 on a Python error, the outputs it collects) and mis 3d inspect on a USDZ through
// usdchecker and on a GLB made elsewhere. The script and every command are the same in both languages (the shape check above).
test('docs/manual-checks (en, ko): check 12 runs mis 3d blender with a real Blender on a small export script, and mis 3d inspect on a real USDZ through usdchecker and on a third-party GLB', () => {
  const [en, ko] = ['docs/manual-checks.md', 'docs/manual-checks.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const TITLE = '3D commands with a real Blender, a real USDZ and a third-party GLB', KO = '실제 Blender, 실제 USDZ, 외부 GLB로 3D 명령 점검';
  assert.ok(en.includes(`\n| 12 | ${TITLE} | Not checked: the tests run \`mis 3d blender\` with a fake blender and \`mis 3d inspect\` on GLB, glTF and USDZ files they build, `), 'en row 12');
  assert.ok(ko.includes(`\n| 12 | ${KO} | 점검하지 않음: 테스트는 \`mis 3d blender\`를 가짜 blender로, \`mis 3d inspect\`를 테스트가 만든 GLB, glTF, USDZ 파일로 실행하며, `), 'ko row 12');
  assert.ok(en.includes(`\n## 12. ${TITLE}\n`), 'en section 12'); assert.ok(ko.includes(`\n## 12. ${KO}\n`), 'ko section 12');
  const sec = (t) => t.slice(t.indexOf('\n## 12. ')), step = (t, n) => sec(t).split('\n').find((l) => l.startsWith(`${n}. `)) ?? '';
  // --factory-startup gives the default cube, so the script reads --out after -- and exports it; --fail makes it raise
  const SCRIPT = "\n```python\nimport sys\nimport bpy\n\nargs = sys.argv[sys.argv.index('--') + 1:]\nif '--fail' in args:\n    raise RuntimeError('export_cube failed on purpose')\nout = args[args.index('--out') + 1]\nbpy.ops.export_scene.gltf(filepath=out + '/cube.glb', export_format='GLB')\n```\n";
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const s of [SCRIPT, '`demo a /tmp/mc12 && cd /tmp/mc12`', '`tools/export_cube.py`', '`--factory-startup`']) assert.ok(sec(t).includes(s), `${f} 12: ${s}`);
  const spans = {
    1: ['`mis 3d blender tools/export_cube.py --out out`', '`/Applications/Blender.app/Contents/MacOS/Blender`', '`<blender>`', '`--background --factory-startup --python-exit-code 1 --python <script> -- --out <dir>`', '`"ok": true`', '`out/cube.glb`', '`"meshes": 1`', '`"triangles": 12`'],
    2: ['`out/cube.glb`', '`mis 3d blender tools/export_cube.py --out out -- --fail`', '`"ok": false`', '`"exitCode": 1`', '`"reason": "Blender exited with 1"`', '`RuntimeError: export_cube failed on purpose`', '`stderr`',
      '`<blender> --background --factory-startup --python tools/export_cube.py -- --fail`', '`--python-exit-code 1`'],
    3: ['`mis 3d inspect <file>.usdz`', '`"tool": "usdchecker"`', '`usdchecker <file>.usdz`', '`Success!`', '`head -c 4096 <file>.usdz > cut.usdz`', '`"ok": false`', '`"exitCode": 1`'],
    4: ['`mis 3d inspect <file>.glb`', '`"ok": true`', '`"errors": []`', '`triangles`', '`images`', '`extensionsRequired`', '`KHR_draco_mesh_compression`', '`EXT_meshopt_compression`'],
  };
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const [n, ss] of Object.entries(spans)) for (const s of ss) assert.ok(step(t, n).includes(s), `${f} 12.${n}: ${s}`);
  for (const [n, e, k] of [[1, 'Blender: ', 'Blender: '], [2, 'Again, and a Python error: ', '다시 실행과 Python 오류: '], [3, 'USDZ: ', 'USDZ: '], [4, 'GLB: ', 'GLB: ']]) {
    assert.ok(step(en, n).startsWith(`${n}. ${e}`), `en 12.${n}`); assert.ok(step(ko, n).startsWith(`${n}. ${k}`), `ko 12.${n}`);
  }
  assert.match(sec(en), /Blender is an install \(`brew install --cask blender`, or the download from blender\.org\), so install it only with the user's approval\. The downloaded files are only read: keep them in a temporary directory, out of every repository\./);
  assert.match(sec(ko), /Blender는 설치가 필요하므로\(`brew install --cask blender`, 또는 blender\.org에서 내려받기\) 사용자가 승인한 경우에만 설치합니다\. 내려받은 파일은 읽기만 하므로 임시 디렉터리에 두고, 어느 저장소에도 넣지 않습니다\./);
  assert.match(step(en, 2), /Started directly without `--python-exit-code 1`, `<blender> --background --factory-startup --python tools\/export_cube\.py -- --fail` exits 0 after the same traceback; that is why `mis` passes the flag\.$/);
  assert.match(step(ko, 2), /`--python-exit-code 1` 없이 직접 실행한 `<blender> --background --factory-startup --python tools\/export_cube\.py -- --fail`은 같은 traceback을 낸 뒤 0으로 끝납니다\. 그래서 `mis`가 이 플래그를 넘깁니다\.$/);
  assert.match(sec(en), /^Pass: 1 to 4 behave as described with the tools at hand; the row names each step that could not be checked\.$/m);
  assert.match(sec(ko), /^통과: 갖춘 도구로 1부터 4까지가 설명대로 동작하고, 점검하지 못한 단계는 표의 행에 적습니다\.$/m);
});

// G3 (run 20261201-1556-f925): Before, the reference had no 3D plan contract; now it has, read the same way in both languages, a 3D
// decision bullet with its 3D checks and undeclared-3D sub-bullets, an amend bullet, and an edit to each line that the contract changes
// (the plan and spec bullet, step 4, the unattended runs, step 6, the keywords, the loop). Each part holds the same code spans in both
// languages, and they name the messages, fields and checks exactly as T1-T4 built them.
const codeSpans = (t) => [...t.matchAll(/`[^`\n]+`/g)].map((m) => m[0]).sort();
function contract3d(f, [d3, checks, undeclared, amend, plan, approval, unattended, qa, keywords, loop]) {
  const t = readFileSync(join(ROOT, f), 'utf8'), line = (s, start) => s.split('\n').find((l) => l.startsWith(start)) ?? '';
  const block = (start) => { const i = t.indexOf(`\n${start}`); return i < 0 ? '' : t.slice(i + 1, t.indexOf('\n- ', i + 1)); }; // the bullet and its sub-bullets
  const b = block(d3);
  return { d3: b.split('\n')[0], checks: line(b, checks), undeclared: line(b, undeclared), amend: block(amend), plan: line(t, plan), approval: line(t, approval),
    unattended: line(t, unattended), qa: line(t, qa), keywords: line(t, keywords), loop: line(t, loop) };
}
const reference3d = () => [
  contract3d('docs/reference.md', ['- **3D decision:** ', '  - **3D checks:** ', '  - **Undeclared 3D:** ', '- **Amending a running plan:** ', '- **Plan and spec:** ', '4. **Plan critique',
    '   **Unattended runs:** ', '6. **Verify and QA.** ', '- **Keywords in your prompt:** ', '- **Persistent loop:** ']),
  contract3d('docs/reference.ko.md', ['- **3D 결정:** ', '  - **3D 검사:** ', '  - **선언하지 않은 3D:** ', '- **실행 중인 계획 고치기:** ', '- **계획과 스펙:** ', '4. **계획 비평',
    '   **무인 실행:** ', '6. **검증과 QA.** ', '- **프롬프트 키워드:** ', '- **지속 루프:** '])];
/** Each part is there in both languages with the same code spans, the names are among them, and each [part, en, ko] sentence is in its language. */
function assertContract([en, ko], parts, names, says) {
  for (const k of parts) { assert.ok(en[k], `en: ${k}`); assert.ok(ko[k], `ko: ${k}`); assert.deepEqual(codeSpans(ko[k]), codeSpans(en[k]), `${k}: the same code spans in both languages`); }
  for (const [k, ss] of Object.entries(names)) for (const s of ss) assert.ok(codeSpans(en[k]).includes(s), `${k}: ${s}`);
  for (const [k, e, kk] of says) { assert.ok(en[k].includes(e), `en ${k}: ${e}`); assert.ok(ko[k].includes(kk), `ko ${k}: ${kk}`); }
}
const spansOf = (words) => words.split(' ').map((w) => `\`${w}\``);

// The pinned ## UI sentences (:40) stay word for word and the plan document's ## 3D section follows them; the 3D decision bullet gives
// the "3d" field with its seven-item proposal (T1), the refusals and the quick raise; step 6's qa-* rule (:22) gains the qa-3d-* exception
// (T4) and the ui hint (:57) the "3d" decision (T5's keywords.mjs).
test('docs/reference (en, ko): the ## 3D section of a plan document right after the pinned ## UI sentences, the "3d" field with its seven-item proposal, the quick raise, the qa-3d-* exception to the qa-* rule and the ui hint naming "3d"', () => {
  const [en, ko] = reference3d();
  const UI = ['A `## UI` section (or `## 화면`) that lists the screens the work builds or changes gives the plan `ui: true`, which `mis plan check` reports as `ui`; a section that says only `none` (or `없음`) means no UI, and an empty one, `none` with more text on its line, or a single line starting with `N/A`, `해당 없음`, `해당사항 없음` or `No UI` (`- No UI changes` too) is reported missing, never read as no UI: write `none`. A real screen whose name starts that way needs the platform first (`- Web: No UI mode toggle`) or a second screen line.',
    '작업이 만들거나 바꾸는 화면을 나열한 `## UI`(또는 `## 화면`) 절이 있으면 계획이 `ui: true`가 되고, `mis plan check`가 이를 `ui`로 보여 줍니다. `none`(또는 `없음`)만 쓰면 UI가 없는 것이고, 빈 절, 같은 줄에 다른 말이 붙은 `none`, `N/A`·`해당 없음`·`해당사항 없음`·`No UI`로 시작하는 한 줄(`- No UI changes`도)은 UI 없음으로 읽지 않고 빠진 항목으로 보고합니다. UI가 없으면 `none`이라고 쓰세요. 이름이 그렇게 시작하는 실제 화면이면 플랫폼을 앞에 쓰거나(`- Web: No UI mode toggle`) 화면 줄을 하나 더 쓰세요.'];
  assert.ok(en.plan.includes(UI[0]), 'en: the ## UI sentences, word for word'); assert.ok(ko.plan.includes(UI[1]), 'ko: the ## UI sentences, word for word');
  assert.ok(en.plan.includes(`${UI[0]} A plan that lists screens also needs a \`## 3D\` section with its 3D decision (see **3D decision**): `), 'en: ## 3D right after ## UI');
  assert.ok(ko.plan.includes(`${UI[1]} 화면을 나열한 계획에는 3D 결정을 담은 \`## 3D\` 절도 있어야 합니다(**3D 결정** 참고). `), 'ko: ## 3D right after ## UI');
  assertContract([en, ko], ['plan', 'd3', 'qa', 'keywords'], {
    plan: ['`none: <why>`', '`없음: <why>`', '`json`', '`the 3D decision under ## 3D ("none: <why>" or a json block with the seven items)`', '`mis start --plan`'],
    d3: [...spansOf('tier tech assets installs budget fallback checks code user cc0 blender'), '`"3d": false`', '`"3dReason"`', '`"3d": true`', '`"3dProposal"`', '`{ level, belowFails }`',
      '`{ platform, name, docs, version }`', '`{ what, source, path }`', '`{ fps, assetMB }`', '`{ reducedMotion, unavailable }`', '`3dProposal is missing: tier, budget`',
      '`ui: true needs the 3D decision: "3d": false with "3dReason", or "3d": true with "3dProposal"`', '`raised to standard: a 3D plan ("3d": true)`', '`a 3D plan ("3d": true) requires standard or full`'],
  }, [
    ['plan', 'one line `none: <why>` (or `없음: <why>`) gives `"3d": false` with that reason as `"3dReason"`, and a fenced code block tagged `json` holding the proposal object gives `"3d": true` with it as `"3dProposal"`',
      '`none: <why>`(또는 `없음: <why>`) 한 줄이면 그 이유를 `"3dReason"`으로 하는 `"3d": false`가 되고, 제안 객체를 담은 `json` 태그의 코드 블록이면 그 객체를 `"3dProposal"`로 하는 `"3d": true`가 되며'],
    ['plan', '`mis plan check` reports `the 3D decision under ## 3D ("none: <why>" or a json block with the seven items)` missing and `mis start --plan` refuses the plan.',
      '`mis plan check`가 `the 3D decision under ## 3D ("none: <why>" or a json block with the seven items)`를 빠진 항목으로 보고하고, `mis start --plan`은 그 계획을 거부합니다.'],
    ['d3', '`mis plan set` refuses it otherwise (`ui: true needs the 3D decision: "3d": false with "3dReason", or "3d": true with "3dProposal"`)',
      '기록이 없으면 `mis plan set`이 거부하고(`ui: true needs the 3D decision: "3d": false with "3dReason", or "3d": true with "3dProposal"`)'],
    ['d3', '`"3d": true` takes `"3dProposal"`, an object with exactly seven keys: `tier`', '`"3d": true`에는 정확히 일곱 키를 가진 객체 `"3dProposal"`을 함께 씁니다: `tier`'],
    ['d3', 'One error names every missing key (`3dProposal is missing: tier, budget`)', '빠진 키는 오류 하나에 모두 적고(`3dProposal is missing: tier, budget`)'],
    ['d3', 'A `"3d": true` plan in Quick is raised to Standard, with `raised to standard: a 3D plan ("3d": true)` among the mode reasons, so it needs plan approval, and `mis mode set quick` refuses it (`a 3D plan ("3d": true) requires standard or full`).',
      'Quick의 `"3d": true` 계획은 모드 이유에 `raised to standard: a 3D plan ("3d": true)`가 붙으며 Standard로 올라가므로 계획 승인이 필요하고, `mis mode set quick`은 이를 거부합니다(`a 3D plan ("3d": true) requires standard or full`).'],
    ['qa', 'even before it is defined (MISSING). The eight `qa-3d-*` checks are the exception: only a `"3d": true` plan requires them, those its `checks` marks `run`',
      '(정의하기 전에도 필수이며 그동안 MISSING). 여덟 개의 `qa-3d-*` check는 예외입니다. `"3d": true` 계획이 `checks`에서 `run`으로 표시한 것만 필수이고'],
    ['keywords', 'gets the short `ui` hint: set `ui: true` and the 3D decision `"3d"` (false with a reason, or true with the seven items) in the plan, the light design step in Standard',
      '짧은 `ui` 힌트가 붙습니다: 계획에 `ui: true`와 3D 결정 `"3d"`(이유와 함께 false, 또는 일곱 항목과 함께 true), Standard에서는 가벼운 디자인 단계'],
  ]);
});

// T4: the eight checks with run, blocked and n/a, required only as a 3D plan marks them run (critic round 1: a required list does not
// make one required), and mis qa detect's threeDChecks with its limits (proposed without Chrome; review F3: an unreadable run state gives
// the output as before). T3: the file kinds and dependency names of the undeclared-3D refusal, its two reasons, and what it does not see.
test('docs/reference (en, ko): the 3D checks (the eight names, run, blocked and n/a, never required by a definition or a required list, mis qa detect threeDChecks) and the undeclared-3D refusal with its file kinds, dependency names and limits', () => {
  assertContract(reference3d(), ['checks', 'undeclared'], {
    checks: [...spansOf('qa-3d-drawn qa-3d-motion qa-3d-fallback qa-3d-budget qa-3d-model qa-3d-input qa-3d-game qa-3d-fps run required.quick required.standard required.full threeDChecks needsScript webgl.available webgl.software'),
      '`blocked: <reason>`', '`n/a: <reason>`', '`required check qa-3d-<x> is not run`', '`판정에는 반영되지 않음`', '`node qa/3d-<x>.mjs`', '`blocked: no device`', '`mis browse webgl`', '`mis android gfx`'],
    undeclared: [...spansOf('.glb .gltf .usdz .usd .usda .usdc .fbx .obj .blend three @react-three/ @google/model-viewer @types/three three-stdlib io.github.sceneview com.google.android.filament com.google.ar RealityKit SceneKit ARKit libs.versions.toml Podfile Package.swift @import'),
      '`3D in the change without "3d": true in the plan: <up to ten findings>[ and N more]: amend the plan with mis plan set ("3d": true and the seven items; it goes back to approval), then mis approve plan`',
      '`the undeclared-3D check could not run (<message>): fix the repository, then mis verdict again`'],
  }, [
    ['checks', 'one value: `run`, `blocked: <reason>` (this machine cannot run it) or `n/a: <reason>` (only `qa-3d-input`, a scene without input, and `qa-3d-game`, not a game)',
      '값 하나를 줍니다: `run`, `blocked: <reason>`(이 컴퓨터에서 돌릴 수 없음), `n/a: <reason>`(입력이 없는 장면의 `qa-3d-input`과 게임이 아닌 앱의 `qa-3d-game`만)'],
    ['checks', 'In that run each `run` check is required, defined or not (until it has run, the verdict says `required check qa-3d-<x> is not run`)',
      '그 run에서 `run`인 check는 정의 여부와 상관없이 모두 필수이며, 실행하기 전까지 판정에 `required check qa-3d-<x> is not run`이 나옵니다'],
    ['checks', 'report section 6 lists it with its reason as not counted (`판정에는 반영되지 않음`), so a plan that marks `qa-3d-fps` blocked can still be VERIFIED',
      '보고서 6절이 그 이유와 함께 판정에 넣지 않는 항목으로 적으므로(`판정에는 반영되지 않음`), `qa-3d-fps`를 blocked로 둔 계획도 VERIFIED가 될 수 있습니다'],
    ['checks', 'Nothing else makes one of these eight required: not being defined, and, unlike `qa-a11y` and `qa-layout`, not being named in `required.quick`, `required.standard` or `required.full`.',
      '그 밖의 어떤 것도 이 여덟 check를 필수로 만들지 않습니다: 정의되어 있어도, 그리고 `qa-a11y`, `qa-layout`과 달리 `required.quick`, `required.standard`, `required.full`에 이름이 있어도 필수가 아닙니다.'],
    ['checks', 'While the current run is not finished (not REPORTED, BLOCKED or CANCELLED) and its plan has `"3d": true`, `mis qa detect` adds `threeDChecks`',
      '현재 run이 끝나지 않았고(REPORTED, BLOCKED, CANCELLED가 아님) 그 계획이 `"3d": true`이면 `mis qa detect`가 `threeDChecks`를 덧붙입니다'],
    ['checks', 'otherwise its entry suggests `blocked: no device`', '대상이 없으면 그 항목은 `blocked: no device`를 제안합니다'],
    ['checks', 'The web methods are proposed even without Chrome, and a check script cannot report BLOCKED, so a check this machine cannot run is marked `blocked: <reason>` in the plan',
      '웹 방법은 Chrome이 없어도 제안되는데 check 스크립트는 BLOCKED를 보고할 수 없으므로, 이 컴퓨터에서 돌릴 수 없는 check는 계획에 `blocked: <reason>`으로 적습니다'],
    ['checks', 'Without such a run, or when the run state cannot be read, `mis qa detect` gives the output as before.', '그런 run이 없거나 run 상태를 읽을 수 없으면 `mis qa detect`의 출력은 전과 같습니다.'],
    ['undeclared', 'under a plan without `"3d": true`, the verdict looks for 3D in the change from the run\'s base commit to the current tree, untracked files included',
      '`"3d": true`가 없는 계획에서는 판정이 run의 기준 커밋부터 현재 트리까지의 변경(추적하지 않는 파일 포함)에서 3D를 찾습니다'],
    ['undeclared', 'A version bump of an existing `three` line counts too, as does a modified `.glb`.', '이미 있던 `three` 줄의 버전을 올리기만 해도, `.glb`를 고치기만 해도 셉니다.'],
    ['undeclared', 'When the check\'s git diff fails, the reason is `the undeclared-3D check could not run (<message>): fix the repository, then mis verdict again` instead, never a pass.',
      '이 검사의 git diff가 실패하면 그 대신 `the undeclared-3D check could not run (<message>): fix the repository, then mis verdict again`이 사유가 되며, 통과로 치지 않습니다.'],
    ['undeclared', 'Not seen: gitignored 3D files, three.js loaded from a CDN or an importmap (JS and TS source is not read), a change only to a lockfile, dependencies in a `Podfile` or `Package.swift`, an Objective-C `@import`, and the added lines of a manifest whose path git quotes',
      '찾지 못하는 것: gitignore된 3D 파일, CDN이나 importmap으로 불러온 three.js(JS와 TS 소스는 읽지 않음), 잠금 파일만 바뀐 경우, `Podfile`이나 `Package.swift`의 의존성, Objective-C의 `@import`, git이 경로를 따옴표로 감싸는 매니페스트'],
  ]);
});

// T2: the amend path back to approval with its rules, and the guard-scope known limit next to it (constraint 2, item Q11); each
// no-waiting sentence gains the amended-plan exception: step 4 (:19), the unattended runs (:20, with critic round 2 note 11: with plan
// approval and the guard both off mis approve plan asks nothing, recorded guardOff) and the loop (:58, T5), all kept word for word.
test('docs/reference (en, ko): amending a running plan (back to approval, kept tasks, PARTIAL until mis approve plan, no lowering to quick, reviews under the amended plan, the guard-scope known limit) and the amended-plan exception after each no-waiting sentence', () => {
  assertContract(reference3d(), ['amend', 'approval', 'unattended', 'loop'], {
    amend: [...spansOf('id title acceptance files dependsOn'), '`mis plan set`', '`this is the current plan (same planHash): nothing changed`', '`amended: true`', '`mis approve plan`', '`mis mode set quick`',
      '`plan changed after approval: mis approve plan`', '`an approved run cannot be lowered to quick`', '`이전 계획 기준(무효)`'],
    unattended: ['`plan approval required before execution`', '`guardOff`', '`Unattended: the plan was amended during the run, so the approval is no longer recorded automatically (mis approve plan)`'],
  }, [
    ['amend', '`mis plan set` also works in EXECUTING and VERIFYING (REPORTED, BLOCKED and CANCELLED still refuse), where it amends the plan',
      '`mis plan set`은 EXECUTING과 VERIFYING에서도 동작하며(REPORTED, BLOCKED, CANCELLED는 여전히 거부), 이때는 계획을 고칩니다'],
    ['amend', 'keeps its status and attempts, a new or changed task starts as TODO', '상태와 시도 횟수를 유지하고, 새 작업이나 바뀐 작업은 TODO로 시작하며'],
    ['amend', 'the run goes back to AWAITING_APPROVAL', 'run은 AWAITING_APPROVAL로 돌아갑니다'],
    ['amend', 'until a plan approval records the current plan, `mis verdict`, `mis report` and `mis ship` say PARTIAL (`plan changed after approval: mis approve plan`)',
      '현재 계획을 기록한 계획 승인이 생기기 전까지 `mis verdict`, `mis report`, `mis ship`은 PARTIAL입니다(`plan changed after approval: mis approve plan`)'],
    ['amend', 'then counts only when it was recorded under the current plan, so the amended criteria get reviewed', '현재 계획에서 기록한 것만 인정되므로 고친 기준도 리뷰를 받습니다'],
    ['amend', '`mis mode set quick` is refused in a run that was approved or amended (`an approved run cannot be lowered to quick`)', '승인받았거나 고친 run에서는 `mis mode set quick`이 거부되고(`an approved run cannot be lowered to quick`)'],
    ['amend', 'Known limit: with the guard on, an amend widens the guard\'s file scope at once, because the guard reads the current plan, so edits to the amended plan\'s new files do not ask before the re-approval; the verdict stays PARTIAL until `mis approve plan`.',
      '알려진 한계: guard가 켜져 있으면 guard가 현재 계획을 읽기 때문에 고치는 즉시 guard의 파일 범위가 넓어지므로, 고친 계획에 새로 들어간 파일은 다시 승인받기 전에도 묻지 않고 고칠 수 있습니다. 판정은 `mis approve plan` 전까지 PARTIAL로 남습니다.'],
    ['approval', 'as before. The one exception is an amended plan (`mis plan set` during execution, see **Amending a running plan**), which goes back to approval once.',
      '전처럼 `mis approve continue`로 풉니다. 예외는 고친 계획(실행 중의 `mis plan set`, **실행 중인 계획 고치기** 참고) 하나뿐이며, 이 계획은 승인 단계로 한 번 돌아갑니다.'],
    ['unattended', 'until then it refuses with the failing gate\'s message. Exception: an amended plan (`mis plan set` during execution, see **Amending a running plan**) goes back to approval once, and an unattended run does not record that approval itself',
      '그전에는 통과하지 못한 게이트의 메시지로 거부합니다. 예외: 고친 계획(실행 중의 `mis plan set`, **실행 중인 계획 고치기** 참고)은 승인 단계로 한 번 돌아가며, 무인 실행은 그 승인을 스스로 기록하지 않습니다.'],
    ['unattended', 'only with plan approval and the guard both off does it ask nothing, recorded with no guard question (`guardOff`)', '계획 승인 확인과 guard가 모두 꺼져 있을 때만 묻지 않고 guard 질문 없이 기록됩니다(`guardOff`)'],
    ['loop', 'it records its own approval. Exception: once its plan is amended (`mis plan set` during execution) it does not record that approval itself, so at plan approval the loop treats it as an attended run.',
      '계획 승인에서 기다리지 않습니다. 예외: 계획을 고친 뒤(실행 중의 `mis plan set`)에는 그 승인을 스스로 기록하지 않으므로, 계획 승인 단계에서 루프는 이 run을 사용자가 있는 run처럼 다룹니다.'],
  ]);
});
