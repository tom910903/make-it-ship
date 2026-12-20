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
  // off; only with plan approval and the guard both off is the plan approved with no question. G41 (run 20261202-0757-da3c): Before,
  // plan approval was on by default; now questions is off by default, so you approve in the guard's question only with questions or the guard on
  assert.match(en, /The agent shows you the plan\. With questions and the guard both off \(the default\) it goes on with no question, and the approval is recorded with no guard question, which `mis status` and the report show\. With questions on \(`mis setup questions on`\) or the guard on, \*\*you approve\*\* the goal, tasks, acceptance criteria and required checks in the guard's question; nothing is built before that, and declining stops the run\. Either way you can stop or change the run at any time by saying so\./);
  assert.match(ko, /에이전트가 계획을 보여 줍니다\. 질문 설정과 guard가 모두 꺼져 있으면\(기본값\) 묻지 않고 진행하며, 이 승인은 guard 질문 없이 기록되어 `mis status`와 보고서에 나옵니다\. 질문 설정을 켜거나\(`mis setup questions on`\) guard를 켜면 목표, 작업, 완료 기준, 필수 check를 보고 guard의 질문에서 \*\*사용자가 승인\*\*해야 구현을 시작하며, 거절하면 그 자리에서 멈춥니다\. 어느 쪽이든 대화에서 말하면 언제든 run을 멈추거나 바꿀 수 있습니다\./);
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

// L8, m9 (run 20261207-1645-6974): Before, a freeze or a debug scope held only while the session's repository was the one it was set in, and
// the freeze line said other repositories were not affected; now both lines say each holds in every session whose working directory, by
// its real path, is that repository's root or inside it, a nested repository included, and not in a repository outside it
test('docs/reference (en, ko): a freeze and a debug scope hold in the sessions in the repository they were set in, a nested repository included', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  assert.ok(ref.includes("(shell commands and other MCP tools are not checked; symlinks are followed). It holds in every session whose working directory, by its real path, is that repository's root or inside it, a repository nested in it included; sessions in a repository outside it are not affected. `mis unfreeze` lifts it.\n"), 'en: freeze');
  assert.ok(refKo.includes('(셸 명령과 다른 MCP 도구는 검사하지 않음, 심볼릭 링크는 따라감). 작업 디렉터리의 실제 경로가 그 저장소의 루트이거나 그 안인 세션 모두에 적용되며, 그 안에 중첩된 저장소도 포함됩니다. 그 밖의 저장소에 있는 세션은 영향을 받지 않습니다. `mis unfreeze`로 풉니다.\n'), 'ko: freeze');
  assert.ok(ref.includes('the debug phase sets it once the root cause is located. Like a freeze, it holds in every session whose working directory, by its real path, is the root of the repository it was set in or inside it, a repository nested in it included.\n'), 'en: debug scope');
  assert.ok(refKo.includes('debug 단계는 근본 원인을 찾으면 이 범위를 설정합니다. 동결처럼, 작업 디렉터리의 실제 경로가 범위를 설정한 저장소의 루트이거나 그 안인 세션 모두에 적용되며, 그 안에 중첩된 저장소도 포함됩니다.\n'), 'ko: debug scope');
  assert.ok(!ref.includes('other repositories are not affected') && !refKo.includes('다른 저장소는 영향 없음'), 'the old wording is gone');
});

// G13, G21: the guard is off by default and plan approval on; G11 and G14 in the reference. Approvals with the guard off are
// "recorded with no guard question", never "without a person" (a person may have approved in the conversation).
// G41 (run 20261202-0757-da3c): Before, plan approval was the second setting, on by default; now it is questions, off by default.
test('README and docs/reference (en, ko): what the guard and questions (off by default) do; nothing waits after approval; plans and specs are not asked about; failing test names', () => {
  const [en, ko, ref, refKo] = ['README.md', 'README.ko.md', 'docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const guard = (t) => t.split('\n').find((l) => /^\*\*(The guard|guard)\.\*\*/.test(l)) ?? ''; // the README paragraph
  for (const re of [/It is off by default; `mis setup guard on` \(or `mis config set guard on`\) turns it on/, /\*\*Off:\*\* the guard asks only about plan approval while questions is on \(below\) and leaves every other confirmation to Claude Code's own permission settings: push, installs, sending repository content to other services, destructive commands and `mis launch` without permission prompts are not asked about by the guard/,
    /approvals are recorded with no guard question \(`mis approve plan` only when questions is off too\)/, /\*\*Questions\*\* \(`questions`\) is a setting of its own, off by default: off, where a phase would ask, offer or let you pick, the agent takes the recommended default, records it and goes on \(report section 8 lists these decisions\), and with the guard off `mis approve plan` runs with no question\. `mis setup questions on` \(or `mis config set questions on`\) turns it on/,
    /team workers keep every question/, /Turning the guard off while it is on asks; turning it on never does/, /cannot be read counts as on/, /The denies and questions stop careless mistakes, not deliberate disguises/]) assert.match(guard(en), re);
  for (const re of [/기본값은 꺼짐입니다\. `mis setup guard on`\(또는 `mis config set guard on`\)으로 켜고/, /\*\*꺼져 있으면:\*\* guard는 질문 설정이 켜져 있을 때의 계획 승인\(아래\)만 묻고, 그 밖의 확인은 모두 Claude Code 자체 권한 설정에 맡깁니다\. push, 설치, 다른 서비스로 저장소 내용 보내기, 파괴적 명령, 권한 프롬프트 없는 `mis launch`도 guard는 묻지 않습니다\./,
    /승인은 guard 질문 없이 기록되어\(`mis approve plan`은 질문 설정도 꺼져 있을 때만\)/, /\*\*질문 설정\*\*\(`questions`\)은 따로 있는 설정이며 기본값은 꺼짐입니다\. 꺼져 있으면 단계가 묻거나 제안하거나 고르게 할 자리에서 에이전트가 권장 기본값을 골라 기록하고 진행하며\(보고서 8절에 이 결정들이 나옴\), guard가 꺼져 있으면 `mis approve plan`도 묻지 않고 실행됩니다\. `mis setup questions on`\(또는 `mis config set questions on`\)으로 켜면/,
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
  // runtime limit extends itself, and only mis block stops the run. G41: questions (off by default) replaces plan approval (on by default).
  assert.match(ref, /The agent shows the plan and runs `mis approve plan`\. With the guard on it asks you, and with questions on \(off by default, see \*\*Questions\*\*\) it asks you with the guard off too; your answer there is the approval\. With questions and the guard both off \(the default\) the agent runs `mis approve plan` with no question, which records the approval with no guard question/);
  assert.match(ref, /After approval nothing waits for you: a task that hits the retry limit \(`limits\.maxAttemptsPerTask`\) stays FAILED and the run goes on with the other tasks[^\n]*Only `mis block`, for something only you can provide \(a missing tool, credentials\), stops the run/);
  assert.match(refKo, /에이전트가 계획을 보여 준 뒤 `mis approve plan`을 실행합니다\. guard가 켜져 있으면 이 명령이 사용자에게 묻고, 질문 설정\(기본값은 꺼짐, \*\*질문 설정\*\* 참고\)이 켜져 있으면 guard가 꺼져 있어도 묻습니다\. 거기서 한 답이 승인입니다\. 질문 설정과 guard가 모두 꺼져 있으면\(기본값\) 에이전트가 묻지 않고 `mis approve plan`을 실행하며/);
  assert.match(refKo, /승인한 뒤에는 아무것도 사용자를 기다리지 않습니다\. 재시도 상한\(`limits\.maxAttemptsPerTask`\)에 닿은 작업은 FAILED로 남고 run은 나머지 작업으로 계속되며[^\n]*run을 멈추는 것은 사용자만 줄 수 있는 것\(없는 도구, 자격 증명\)이 필요할 때의 `mis block`뿐이며/);
  // G41 (critic round 1 minor 14): with questions on and the guard off, mis start --unattended gets only Claude Code's own dialog
  assert.match(ref, /that answer pre-approves this run's plan approval once the gates pass \(plans with risk flags included\); with it off the guard asks nothing, even with questions on, and the flag alone does: `mis start --unattended` then gets only Claude Code's own permission dialog \(the plugin never approves it at the prompt\), and the run records its plan approval itself\./);
  assert.match(refKo, /그 답 하나가 게이트를 통과했을 때의 이 run의 계획 승인\(위험 플래그가 있는 계획 포함\)을 미리 승인합니다\. 꺼져 있으면 질문 설정이 켜져 있어도 guard는 묻지 않고 플래그만으로 승인됩니다\. 이때 `mis start --unattended`에는 Claude Code 자체 권한 확인 창만 뜨고\(플러그인은 이 명령을 확인 창에서 허용하지 않음\), 그 뒤 run이 계획 승인을 스스로 기록합니다\./);
  assert.match(ref, /^- \*\*Questions \(off by default\):\*\* `questions` in the same `config\.json`: `mis setup questions on\|off` \(or `mis config set questions on\|off`\) sets it at once, and `mis setup questions` and `mis config get questions` print the state in effect\.[^\n]*and with the guard off the agent runs `mis approve plan` with no question\./m);
  assert.match(refKo, /^- \*\*질문 설정\(기본값은 꺼짐\):\*\* 같은 `config\.json`의 `questions`입니다\. `mis setup questions on\|off`\(또는 `mis config set questions on\|off`\)가 바로 기록하고, `mis setup questions`와 `mis config get questions`는 실제로 적용되는 상태를 출력합니다\.[^\n]*guard도 꺼져 있으면 에이전트가 `mis approve plan`을 묻지 않고 실행합니다\./m);
  assert.match(ref, /^- \*\*Guard[^\n]*They stop careless mistakes, not deliberate disguises/m);
  assert.match(refKo, /^- \*\*guard[^\n]*이 규칙들은 부주의한 실수를 막을 뿐, 일부러 꾸민 명령/m);
  // the accepted limits of the plan-approval question, as in scripts/lib/home.mjs and every report (templates/report.md); G41: on the
  // Questions bullet, and switching questions off
  assert.match(ref, /^- \*\*Questions[^\n]*a settings change or `MIS_STATE_HOME` or `HOME` prefix in the same command, direct edits of `config\.json` or switching questions off outside a run \(both asked only with the guard on\), a wrapper the guard does not follow \(`npx`, `find -exec`, `watch`, `script` and the like, not asked with the guard on either\), a program started by a tool other than Bash \(the plugin's own `python_repl`\), and hosts that run no hooks \(the Codex adapter, `disableAllHooks`\), where the approval is recorded as asked, get past it; every report lists these\./m);
  assert.match(refKo, /^- \*\*질문 설정[^\n]*같은 명령 안의 설정 변경이나 `MIS_STATE_HOME`·`HOME` 접두사, `config\.json`을 직접 고치거나 run 밖에서 질문 설정을 끄는 것\(둘 다 guard가 켜져 있을 때만 물음\), guard가 따라가지 못하는 래퍼 명령\(`npx`, `find -exec`, `watch`, `script` 등, guard가 켜져 있어도 묻지 않음\), Bash가 아닌 도구가 띄운 프로그램\(플러그인의 `python_repl`\), 훅이 돌지 않는 호스트\(Codex 어댑터, `disableAllHooks`; 승인은 물은 것으로 기록됨\)는 이 질문을 거치지 않으며, 모든 보고서에 이 목록이 나옵니다\./m);
  // G19: a guard error on a command holding an always-denied action is denied in both states; otherwise it asks with the guard on and is
  // recorded with it off, except (G21) that with plan approval (G41: questions) on a guard error on a command naming approve still asks.
  // run L Q21 (run 20261203-2004-2df0): the deny-only scan refuses a write of a file named .git too, and (security review r1 M1) commondir
  assert.match(ref, /only the guard fails closed: a guard error on a command whose text holds an always-denied action \(a force push to `main` or `master`, a run-state write, a write of a file named `\.git` or `commondir`\) is denied in both states; otherwise with it on an error makes it ask, and a setting it cannot read counts as on; with it off an error is recorded for `mis doctor session` instead of asking, except that with questions on a command whose text holds the word `approve` \(it may be a plan approval\) still asks/);
  assert.match(refKo, /guard만 실패 시 닫힌 쪽으로 동작합니다: guard 오류가 나도 명령 텍스트에 늘 막는 동작\(`main`\/`master`로 force push, run 상태 쓰기, 이름이 `\.git`이나 `commondir`인 파일 쓰기\)이 있으면 두 상태 모두 막습니다\. 그 밖에는 켜져 있으면 오류가 나도 묻고, 읽을 수 없는 설정은 켜진 것으로 봅니다\. 꺼져 있으면 묻는 대신 오류를 `mis doctor session`에 기록합니다\. 다만 질문 설정이 켜져 있으면 텍스트에 `approve`라는 단어가 있는 명령은\(계획 승인일 수 있으므로\) 여전히 묻습니다/);
  // G21 (run 20261120-1436-15e6): the reference quotes mis status's default Guard line (render.mjs); G41: the new default, with
  // questions off, as T1 built it
  assert.match(ref, /`mis status` shows both, by default `Guard: off \(approvals are recorded with no guard question; mis setup guard on turns it on\); questions: off \(mis setup questions on turns it on\)`\./);
  assert.match(refKo, /`mis status`는 두 설정을 함께 보여 주며, 기본값에서는 `Guard: off \(approvals are recorded with no guard question; mis setup guard on turns it on\); questions: off \(mis setup questions on turns it on\)`입니다\./);
  // the README: the summary, the BLOCKED row, resuming and headless use. G41: Before, the summary said the plan approval was the one
  // question; now only what leaves the machine or is hard to undo asks by default, and the plugin approves its own safe mis commands
  assert.match(en, /By default Make It Ship asks you only before what leaves the machine \(a push, a PR, a release or tag push, a deploy, content sent to a service outside the ones your company allows\) or is hard to undo \(discarding work or a branch, `git reset --hard`, `git clean -f`, `git checkout \.`, deleting outside the repository, a force push\), and not even then when you directly asked for that action in the conversation\. Everywhere else the agent takes the recommended default, records it \(the report lists these decisions\) and goes on, and the plan is approved with no question; `mis setup questions on` turns the questions back on\. Claude Code's own permission settings decide each tool call, except that the plugin approves its own safe `mis` commands at the prompt, and `mis setup guard on` adds Make It Ship's own questions before risky actions/);
  assert.match(ko, /Make It Ship이 기본으로 묻는 것은 기기 밖으로 나가는 일\(push, PR, 릴리스나 태그 push, 배포, 회사가 허용한 서비스 밖으로 내용 보내기\)과 되돌리기 어려운 일\(작업이나 브랜치 버리기, `git reset --hard`, `git clean -f`, `git checkout \.`, 저장소 밖 삭제, force push\) 앞에서뿐이며, 사용자가 대화에서 그 일을 직접 요청했으면 그때도 묻지 않습니다\. 그 밖에는 에이전트가 권장 기본값을 골라 기록하고\(보고서에 이 결정들이 나옴\) 진행하며, 계획 승인도 묻지 않고 기록합니다\. `mis setup questions on`으로 질문을 다시 켭니다\. 도구 호출마다의 확인은 Claude Code 자체 권한 설정이 정하되 플러그인 자신의 안전한 `mis` 명령은 플러그인이 확인 창에서 허용하고, `mis setup guard on`을 켜면 위험한 작업 앞에서 Make It Ship도 묻습니다/);
  assert.match(en, /^\| `BLOCKED` \| could not verify \| the run is blocked \(`mis block`: a missing tool or credentials\)/m);
  assert.match(ko, /^\| `BLOCKED` \| 검증할 수 없었음 \| run이 막힘\(`mis block`: 도구나 자격 증명 없음\)/m);
  assert.match(en, /After plan approval nothing waits for you: [^\n]*a task that hits its retry limit stays `FAILED` and the run goes on with the other tasks[^\n]*only `mis block`, for something only you can provide such as credentials, stops the run\./);
  assert.match(ko, /계획을 승인한 뒤에는 아무것도 사용자를 기다리지 않습니다\. [^\n]*재시도 한도에 닿은 작업은 `FAILED`로 남고 run은 나머지 작업으로 계속됩니다[^\n]*사용자만 줄 수 있는 것\(자격 증명 등\)이 필요할 때 `mis block`만 run을 멈춥니다\./);
  assert.match(en, /With questions on, the plan-approval question cannot be shown there, so use `mis start --unattended` \([^)\n]*\) or leave questions off\./);
  assert.match(ko, /질문 설정이 켜져 있으면 계획 승인 질문은 그곳에서 띄울 수 없으므로 `mis start --unattended`\([^)\n]*\)를 쓰거나 질문 설정을 꺼 두세요\./);
  // reference :20 and :82 (T4 review): the loop's --max and stall pause end or pause the loop, not the run; the Unattended: line
  // no longer counts extensions; mis setup plan-approval sits next to mis setup guard
  assert.match(ref, /Still ending or pausing the loop: its `--max` and its stall pause\./); assert.match(refKo, /여전히 루프를 끝내거나 멈추는 것: 루프의 `--max`와 진척이 없을 때의 일시 정지\./);
  assert.doesNotMatch(ref, /Still stopping the run: the loop|with the runtime extensions so far/); assert.doesNotMatch(refKo, /여전히 run을 멈추는 것: 루프|지금까지의 실행 시간 연장 횟수/);
  assert.match(ref, /`mis setup guard \[on\|off\]` and `mis setup questions \[on\|off\]` show or set the guard and questions at once/);
  assert.match(refKo, /`mis setup guard \[on\|off\]`와 `mis setup questions \[on\|off\]`는 guard와 질문 설정 상태를 보여 주거나 바로 바꿉니다/);
  // the old rule, wherever it was: no retry limit stops the run or waits for the user, no runtime limit needs mis approve continue,
  // and the guard off alone no longer skips the plan-approval question
  for (const t of [en, ref]) assert.doesNotMatch(t, /retry limit (?:still )?stops the run|Still stopping the run: the retry limit|stops at a retry limit|leaves the retry limit to you|lifting the retry limit|lifts? a runtime limit|runtime-limit `mis approve continue`|continuing needs `mis approve continue`|makes the run `BLOCKED`|[Ww]ith it off the agent shows the plan and (?:goes on|runs `mis approve plan`) with no question/);
  for (const t of [ko, refKo]) assert.doesNotMatch(t, /재시도 한도에서는 (?:여전히 )?멈춰|여전히 run을 멈추는 것: 재시도 상한|재시도 (?:한도|상한)(?:는| 해제는) 사용자에게 맡|재시도 상한 해제|실행 시간 한도는 (?:에이전트가 묻지 않고 풀|`mis approve continue`로 풀)|실행 시간 한도의 `mis approve continue`|계속하려면 `mis approve continue`가 필요|run이 `BLOCKED`가 되고|꺼져 있으면 에이전트가 계획을 보여 준 뒤 묻지 않고/);
  for (const t of [en, ref]) assert.doesNotMatch(t, /only after (?:their|your|the user's) yes|yes in (?:this|the) conversation|in the conversation when it is off|runs it only after you said so|asks you in the conversation and runs `mis approve/);
  for (const t of [ko, refKo]) assert.doesNotMatch(t, /꺼져 있으면 대화에서 승인|사용자가 승인한 뒤에만 `mis approve plan`|허락한 뒤에만 에이전트가 실행|에이전트가 대화에서 묻고/);
  // Review of T6 (MAJOR 1): "only when you asked for it" is the run skill's rule for outward actions only; destructive commands
  // and mis launch are just not asked about. G41 (run 20261202-0757-da3c): Before, with the guard off the agent did the outward ones only
  // when you asked; now, in both questions settings, it asks before what leaves the machine or is hard to undo unless you directly asked
  assert.match(guard(en), /are not asked about by the guard; the agent itself asks before what leaves the machine or is hard to undo, unless you directly asked for that action in the conversation/);
  assert.match(guard(ko), /기기 밖으로 나가는 일과 되돌리기 어려운 일은 사용자가 대화에서 그 일을 직접 요청하지 않았다면 에이전트가 먼저 묻고/);
  assert.match(ref, /^- \*\*Guard[^\n]*are not asked about by the guard, and the agent asks you before the ones that leave the machine or are hard to undo, unless you directly asked for them in the conversation \(see \*\*What still asks\*\*\)\./m);
  assert.match(refKo, /^- \*\*guard[^\n]*guard는 묻지 않으며, 이 가운데 기기 밖으로 나가는 일과 되돌리기 어려운 일은 사용자가 대화에서 직접 요청하지 않았다면 에이전트가 먼저 묻습니다\(\*\*아직 묻는 것\*\* 참고\)\./m);
  for (const t of [en, ref]) assert.doesNotMatch(t, /not asked about, so the agent does them only when|nothing asks, so the agent runs them only when you asked for it\.|so the agent uses them only when you asked/);
  for (const t of [ko, refKo]) assert.doesNotMatch(t, /에이전트는 사용자가 대화에서 요청했을 때만 이런 일을|에이전트는 사용자가 요청했을 때만 (?:실행합니다|씁니다|이것들을)/);
  // MAJOR 2: test-names.mjs reads the spec summary first, TAP otherwise; notes: plan approval, and which approvals are counted
  assert.match(ref, /taken from the spec reporter's "failing tests" summary when the output has one \(best effort; `# TODO` tests left out\), otherwise from node:test's TAP output/);
  assert.match(refKo, /출력에 spec 리포터의 "failing tests" 요약이 있으면 거기서 읽고\(최선 노력\. `# TODO` 테스트는 뺌\), 없으면 node:test의 TAP 출력/);
  // G21, G27: once the gates pass the loop sends the agent on to mis approve plan in every guard state (the guard's question asks
  // unless both settings are off); a refusing gate and every BLOCKED run wait for the user; no limit pauses the loop. G41: the second
  // setting is questions, off by default, so by default the loop's approval runs with no question
  assert.match(ref, /^- \*\*Persistent loop:\*\*[^\n]*At plan approval, once the approval gates pass, the loop has the agent show the plan and run `mis approve plan`, which you confirm in the guard's question while questions or the guard is on; if you declined, the agent does not run it again but asks you what to change, and with questions and the guard both off \(the default\) it runs with no question, recorded with no guard question\. The run waits for you when it is BLOCKED \(`mis block`, or a limit block left by an earlier version\) or a plan approval gate refuses \([^)\n]*\), and the loop names the refusing gate\. No limit pauses the loop: a task at its retry limit fails and the run goes on, and the runtime limit extends itself\./m);
  assert.match(refKo, /^- \*\*지속 루프:\*\*[^\n]*계획 승인 단계에서 승인 게이트를 통과하면 루프가 에이전트에게 계획을 보여 준 뒤 `mis approve plan`을 실행하게 하고, 질문 설정이나 guard가 켜져 있으면 사용자는 guard의 질문에서 이를 확인합니다\. 사용자가 거절했으면 에이전트는 다시 실행하지 않고 무엇을 바꿀지 묻고, 질문 설정과 guard가 모두 꺼져 있으면\(기본값\) 묻지 않고 실행되며 guard 질문 없이 기록됩니다\. run이 BLOCKED이거나\(`mis block`, 또는 이전 버전이 남긴 한도 차단\) 계획 승인 게이트가 거부하면\([^)\n]*\) 사용자를 기다리며, 루프가 거부한 게이트를 알려 줍니다\. 한도 때문에 루프가 멈추지는 않습니다\. 재시도 한도에 닿은 작업은 실패로 남고 run은 계속되며, 실행 시간 한도는 스스로 연장됩니다\./m);
  // G21: mis approve plan is recorded guardOff only with both settings off; continue and config keep the guard-only mark (G41: questions)
  assert.match(ref, /Approvals made with it off \(`mis approve continue\|config`, and `mis approve plan` when questions is off too\) are recorded with no guard question[^\n]*`mis approve proposal` marks only its `proposal\.json`/);
  assert.match(refKo, /꺼진 상태에서 한 승인\(`mis approve continue\|config`, 그리고 질문 설정도 꺼져 있을 때의 `mis approve plan`\)은 guard 질문 없이 기록됩니다[^\n]*`mis approve proposal`은 자기 `proposal\.json`에만 표시합니다/);
});

// G21, G27 (run 20261120-1436-15e6, interview Q11): the manual checks say what 1.2.0 does. Check 1 runs with the default settings (a
// fresh MIS_STATE_HOME: the guard off, plan approval on) in Claude Code's default, bypassPermissions and auto permission modes; in check
// 2 no limit stops the run; check 3's scope dialog is a guard question, so it turns the guard on and off. The Korean file is its twin.
// G41 (run 20261202-0757-da3c): Before, a fresh home had plan approval on and check 1 began with its dialog; now a fresh home prints
// questions off, the default run approves its plan with no dialog, and questions on brings the dialog back in the three modes.
test('docs/manual-checks (en, ko): check 1 approves with no dialog at the default settings and with the dialog once questions is on, in three permission modes, no limit stops the run in check 2, check 3 turns the guard on and off; the same table, sections, steps and commands', () => {
  const [en, ko] = ['docs/manual-checks.md', 'docs/manual-checks.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  assert.match(en, /^English \| \[한국어\]\(manual-checks\.ko\.md\)$/m); assert.match(ko, /^\[English\]\(manual-checks\.md\) \| 한국어$/m);
  assert.match(en, /^\| 1 \| Plan approval with the default settings \(no dialog\) and with questions on \(`mis approve plan` asks, `mis approve continue <id>` does not\), also in the bypassPermissions and auto permission modes \|/m);
  assert.match(ko, /^\| 1 \| 기본 설정\(확인 창 없음\)과 질문 설정을 켠 상태\(`mis approve plan`은 묻고 `mis approve continue <id>`는 묻지 않음\)에서의 계획 승인, bypassPermissions와 auto 권한 모드에서도 \|/m);
  assert.match(en, /^\| 2 \| The retry and runtime limits do not stop the run \(`mis approve continue <id>` grants one attempt\) \|/m);
  assert.match(ko, /^\| 2 \| 재시도 한도와 실행 시간 한도는 run을 멈추지 않음\(`mis approve continue <id>`는 한 번의 시도를 더 줌\) \|/m);
  assert.match(en, /^\| 3 \| Edit outside the plan's files in a parallel run, with the guard on \|/m); assert.match(ko, /^\| 3 \| 병렬 run에서 계획의 파일 밖 수정, guard를 켠 상태 \|/m);
  // check 1: the fresh home's defaults (questions off), the approval with no dialog, the guard's dialog for mis approve plan once
  // questions is on, none for mis approve continue <id>, the two modes, and questions off again at the end
  assert.match(en, /^1\. `export MIS_STATE_HOME="\$\(mktemp -d\)"` in the shell you start Claude Code and run `mis` from; checks 2 and 3 use this shell too\. A fresh state home has the default settings: `mis setup guard` prints `"guard": "off"` and `mis setup questions` prints `"questions": "off"`\.$/m);
  assert.match(ko, /^1\. Claude Code를 시작하고 `mis`를 실행할 셸에서 `export MIS_STATE_HOME="\$\(mktemp -d\)"`를 실행합니다\. 점검 2와 3도 이 셸을 씁니다\. 새 상태 홈은 기본 설정이므로 `mis setup guard`는 `"guard": "off"`를, `mis setup questions`는 `"questions": "off"`를 출력합니다\.$/m);
  assert.match(en, /^3\. The model records its defaults instead of asking, shows the plan and runs `mis approve plan`: no dialog with `make-it-ship:` appears, and in the default permission mode no permission prompt of Claude Code's either, since the plugin approves its own `mis approve plan` while questions and the guard are off[^\n]*`\/make-it-ship:status` shows `EXECUTING`/m);
  assert.match(ko, /^3\. 모델은 묻는 대신 기본값을 기록하고, 계획을 보여 준 뒤 `mis approve plan`을 실행합니다\. `make-it-ship:`이 적힌 확인 창은 뜨지 않고, 기본 권한 모드에서도 Claude Code 자체 권한 프롬프트가 뜨지 않습니다\. 질문 설정과 guard가 꺼져 있는 동안에는 플러그인이 자신의 `mis approve plan`을 허용하기 때문입니다\.[^\n]*`\/make-it-ship:status`는 `EXECUTING`을 보여 주며/m);
  // T5: only the command typed in full is approved, so a call through the run skill's shell function still gets Claude Code's prompt
  assert.match(en, /^3\. [^\n]*typed in full \(a call through the shell function `mis\(\) \{ … \}` still gets the prompt\)/m);
  assert.match(ko, /^3\. [^\n]*끝까지 그대로 쓰면 마찬가지입니다\(셸 함수 `mis\(\) \{ … \}`를 거친 호출에는 여전히 프롬프트가 뜸\)/m);
  assert.match(en, /^4\. Turn questions on in the shell \(`mis setup questions on`\), [^\n]*After showing the plan, the model runs `mis approve plan`\. A permission dialog appears with `make-it-ship: approval is recorded only when you confirm this command`\.$/m);
  assert.match(ko, /^4\. 셸에서 질문 설정을 켜고\(`mis setup questions on`\), [^\n]*계획을 보여 준 뒤 모델이 `mis approve plan`을 실행합니다\. `make-it-ship: approval is recorded only when you confirm this command`가 적힌 권한 확인 창이 뜹니다\.$/m);
  assert.match(en, /^6\. Ask the model to run `mis approve continue T1`\. No dialog with `make-it-ship:` appears, and `mis` refuses the command and records nothing/m);
  assert.match(ko, /^6\. 모델에게 `mis approve continue T1`을 실행하게 합니다\. `make-it-ship:`이 적힌 확인 창은 뜨지 않고, [^\n]*`mis`는 이 명령을 거부하고 아무것도 기록하지 않습니다/m);
  for (const t of [en, ko]) assert.match(t, /^8\. [^\n]*`claude --plugin-dir "\$MIS" --permission-mode bypassPermissions`[^\n]*`claude --plugin-dir "\$MIS" --permission-mode auto`[^\n]*`mis setup questions off`/m);
  assert.match(en, /^Pass: 3 to 7 behave as described, and 4 to 6 also in the `bypassPermissions` and `auto` modes\.$/m);
  assert.match(ko, /^통과: 3부터 7까지가 설명대로 동작하고, 4부터 6까지는 `bypassPermissions`와 `auto` 모드에서도 그렇습니다\.$/m);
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
    'mis 3d inspect <file>': [...keys('.glb .gltf file ok errors bytes meshes primitives triangles otherModes materials images mimeType width height animations extensionsUsed extensionsRequired notRead note data: .usdz .usd .usda .usdc usdchecker /usr/bin exitCode output fbx obj blend'),
      // G39 (run 20261207-1645-6974): the validator's part of the JSON
      ...keys('THIRD_PARTY_NOTICES.md node validator warnings infos hints messages severity truncated IO_ERROR'), '`{ code, severity, pointer }`', '`{ reason }`', '`timed out after 600 s`'],
    'mis 3d assets': [...keys('glb gltf usdz usd usda usdc fbx obj hdr exr ktx2 wav mp3 ogg oga flac m4a aac opus weba design/assets.md CC0 CC0-1.0 user-provided generated 생성 |---|'), '`CC0 1.0`', '`사용자 제공`',
      '`| path | source | license | author | date |`', '`| assets/lamp.glb | tools/lamp.py | generated | Kim | 2026-12-01 |`', '`{ ok, unrecorded, badLicense, badRows }`'],
    'mis 3d blender <script.py> --out <dir> [--timeout <s>] [-- <args>]': ['`/Applications/Blender.app/Contents/MacOS/Blender`', '`--background --factory-startup --python-exit-code 1 --python <script> -- --out <dir> <args>`', '`--timeout`', '`--out`',
      '`usdchecker`', '`mis 3d inspect`', '`{ ok, reason, exitCode, outputs, inspected, stdout, stderr }`', '`reason`', '`--python-exit-code 1`', '`brew install --cask blender`', '`mis 3d:`', '`could not list the outputs: <message>`'],
  };
  for (const [b, f] of [[en, 'en'], [ko, 'ko']]) for (const [cmd, ss] of Object.entries(lists)) for (const s of ss) assert.ok(sub(b, cmd).includes(s), `${f} ${cmd}: ${s}`);
  const [enI, koI, enA, koA, enB, koB] = [[en, 'mis 3d inspect'], [ko, 'mis 3d inspect'], [en, 'mis 3d assets'], [ko, 'mis 3d assets'], [en, 'mis 3d blender'], [ko, 'mis 3d blender']].map(([b, c]) => sub(b, c));
  // G4 (run 20261202-1705-e7f4): Before, every refusal and BLOCKED was a mis 3d: message; now mis 3d ar refuses a path outside the
  // repository with one too, but reports a missing usdchecker inside its JSON (each USDZ link blocked)
  assert.match(en.split('\n')[0], /Each prints JSON and exits 1 when its `ok` is false; a usage error, a file, path or script it refuses, and BLOCKED print a `mis 3d:` message instead, also with exit 1, but `mis 3d ar` reports a missing `usdchecker` inside its JSON instead\./);
  assert.match(ko.split('\n')[0], /결과는 JSON으로 출력하고 `ok`가 false이면 1로 종료합니다\. 사용법 오류, 거부한 파일·경로·스크립트, BLOCKED는 JSON 대신 `mis 3d:` 메시지를 내며 이때도 1로 종료합니다\. 다만 `mis 3d ar`는 `usdchecker`가 없으면 메시지 대신 JSON 안에 적습니다\./);
  // X15 (run 20261211-1105-e734): Before, the line ended there and the reference named neither rule; now it ends with where the 3D commands
  // look for their tools (absolute PATH entries only, which()) and with Blender's and Godot's output keeping a multi-byte character split
  // between two reads (runTree)
  for (const [b, s] of [[en, 'inside its JSON instead. They look for `usdchecker`, `blender` and `godot` only in absolute PATH entries: one reachable only through a relative entry (`bin`, `./bin`, `node_modules/.bin`) is not found. Blender\'s and Godot\'s output keeps a multi-byte character that is split between two reads (it does not become U+FFFD).'],
    [ko, '메시지 대신 JSON 안에 적습니다. `usdchecker`, `blender`, `godot`은 PATH의 절대 경로 항목에서만 찾으므로, 상대 경로 항목(`bin`, `./bin`, `node_modules/.bin`)으로만 닿는 것은 찾지 못합니다. Blender와 Godot의 출력은 두 번의 읽기 사이에 나뉜 멀티바이트 문자도 그대로 지킵니다(U+FFFD가 되지 않음).']]) {
    assert.ok(b.split('\n')[0].endsWith(s), `the 3D bullet's line ends: ${s}`);
  }
  // G39 (run 20261207-1645-6974): Before, the note said the check was not the Khronos glTF-Validator, so a file that passed could still be
  // invalid; now inspect runs the vendored validator too, in a separate process, and either check's error makes ok false
  for (const [e, k] of [
    ['`mis 3d inspect <file>` checks a `.glb` or `.gltf` file (the extension in any case) twice: a structural check written in Make It Ship (the GLB header and chunks, buffer, bufferView and accessor ranges, and primitive accessor indices), then the Khronos glTF-Validator 2.0.0-dev.3.10, a prerelease vendored with the plugin (`THIRD_PARTY_NOTICES.md`), which also checks what the data means and runs in a separate `node` process stopped after 10 minutes.',
      '`mis 3d inspect <file>`은 `.glb`나 `.gltf` 파일(확장자는 대소문자 무관)을 두 번 검사합니다. 먼저 Make It Ship이 직접 구현한 구조 검사(GLB 헤더와 청크, buffer·bufferView·accessor의 범위, primitive가 가리키는 accessor 번호)를 하고, 그다음 플러그인에 함께 넣은 프리릴리스 Khronos glTF-Validator 2.0.0-dev.3.10(`THIRD_PARTY_NOTICES.md`)이 데이터의 뜻까지 검사합니다. 검증기는 별도의 `node` 프로세스에서 돌고 10분이 지나면 멈춥니다.'],
    ['a `note` that names both checks, and `validator`: the validator\'s counts `errors`, `warnings`, `infos` and `hints`, and its `messages`, each `{ code, severity, pointer }` (`severity` 0 is an error, 1 a warning, 2 information and 3 a hint), errors first and at most 100 (`truncated` is true when it found more).',
      '두 검사를 밝히는 `note`, 그리고 `validator`가 있습니다. 여기에는 검증기가 센 `errors`, `warnings`, `infos`, `hints`와 그 `messages`가 있고, 메시지는 각각 `{ code, severity, pointer }`입니다(`severity`는 0이 오류, 1이 경고, 2가 정보, 3이 힌트). 오류가 먼저 오고 최대 100개이며, 더 있었으면 `truncated`가 true입니다.'],
    ['`ok` is false when either check finds an error, never for a warning, information or a hint; a validator that times out, fails or prints no report makes `validator` `{ reason }` (such as `timed out after 600 s`) and `ok` false, so no file passes unchecked.',
      '어느 검사든 오류가 나오면 `ok`는 false이고, 경고·정보·힌트로는 false가 되지 않습니다. 검증기가 시간을 넘기거나 실패하거나 보고서를 내지 못하면 `validator`는 `{ reason }`(예: `timed out after 600 s`)이고 `ok`는 false이므로, 검사받지 않은 파일이 통과하는 일은 없습니다.'],
    // X4 (run 20261207-1645-6974): an error that is no shape problem is reported as itself
    ['When the glTF JSON does not parse (or a GLB holds none) or does not have the expected shape, the JSON has only `file`, `note`, `ok`, `errors`, `bytes` and `validator`; an error that is no shape problem, such as a buffer file that cannot be read, is reported as itself.',
      'glTF JSON이 파싱되지 않거나(GLB에 JSON이 없을 때도) 예상한 형태가 아니면 JSON에는 `file`, `note`, `ok`, `errors`, `bytes`, `validator`만 있습니다. 형태 문제가 아닌 오류(예: 읽을 수 없는 buffer 파일)는 그 오류 그대로 적습니다.'],
    ['is read, the same files by both checks, and any other uri (another scheme, an absolute path) is listed in `notRead` and never fetched or opened, which the validator reports as `IO_ERROR`, an error.',
      '두 검사 모두 같은 파일을 읽고, 그 밖의 uri(다른 스킴, 절대 경로)는 `notRead`에 적을 뿐 가져오거나 열지 않으며, 검증기는 이를 오류인 `IO_ERROR`로 보고합니다.'],
  ]) { assert.ok(enI.includes(e), `en inspect: ${e}`); assert.ok(koI.includes(k), `ko inspect: ${k}`); }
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
  // X5 (run 20261207-1645-6974): an --out it cannot list after the run is a reason; N1: an --out another user owns is refused
  assert.ok(enB.includes('`ok` is false, with the `reason`, on a non-zero exit (`--python-exit-code 1` makes a Python error exit 1), a timeout, an `--out` it cannot list after the run (`could not list the outputs: <message>`), no output or a failed inspect.'), 'en blender: ok false');
  assert.ok(koB.includes('0이 아닌 종료(`--python-exit-code 1` 덕분에 Python 오류도 1로 끝남), 시간 초과, 실행 뒤 `--out`을 나열하지 못함(`could not list the outputs: <message>`), 출력 없음, inspect 실패이면 `ok`가 false이고 `reason`에 그 이유가 들어갑니다.'), 'ko blender: ok false');
  assert.ok(enB.includes('`--out` is created when missing; an existing `--out` that another user owns (a link counts as itself, never followed) is refused with a `mis 3d:` message before Blender starts, since a link they put in it would be followed.'), 'en blender: another user\'s --out');
  assert.ok(koB.includes('`--out`이 없으면 만들고, 이미 있는 `--out`을 다른 사용자가 소유하면(링크는 따라가지 않고 링크 자체로 판단) 그가 넣어 둔 링크를 따라 쓰게 되므로 Blender를 띄우기 전에 `mis 3d:` 메시지로 거부합니다.'), 'ko blender: another user\'s --out');
  assert.match(enB, /Without Blender it is BLOCKED with an install suggestion \(`brew install --cask blender`, or the download from blender\.org\): the user decides through Claude Code's permissions, and if they decline the agent builds with code and CC0 assets and says so in the report\. Check 12 of the \[manual checks\]\(manual-checks\.md\) runs a real Blender\.$/);
  assert.match(koB, /Blender가 없으면 설치 제안\(`brew install --cask blender`, 또는 blender\.org에서 내려받기\)과 함께 BLOCKED입니다\. 설치할지는 사용자가 Claude Code의 권한 확인에서 정하고, 거절하면 에이전트가 코드와 CC0 에셋으로 만들고 보고서에 그 사실을 적습니다\. 실제 Blender 실행은 \[수동 확인\]\(manual-checks\.ko\.md\)의 점검 12입니다\.$/);
});

// G4 (run 20261202-1705-e7f4): Before, the 3D bullet named inspect, assets and blender; now it describes mis 3d ar as T1 and T2 built it (the
// three entry kinds and their rules, the links not read and why, where a link is looked for, the skipped files, the JSON, ok and exit 1,
// blocked without usdchecker, the known limits, and the four official pages with model-viewer 4.4.0) and inspect's --arkit, in both
// languages. No literal entry point here (an AR tag or a Scene Viewer URL): the whole bullet's code spans are compared by the test above.
test('docs/reference (en, ko): mis 3d ar with the three entry kinds and their rules, the links not read and why, where links are looked for, the skipped files, the JSON, ok and exit 1, blocked without usdchecker, the known limits and the official pages; mis 3d inspect --arkit', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const block = (t, start) => { const i = t.indexOf(`\n${start}`); return i < 0 ? '' : t.slice(i + 1, t.indexOf('\n- ', i + 1)); }; // the bullet and its sub-bullets
  const [en, ko] = [block(ref, '- **3D models and assets:** '), block(refKo, '- **3D 모델과 에셋:** ')];
  const sub = (b, cmd) => b.split('\n').find((l) => l.startsWith(`  - \`${cmd}\``)) ?? '', spans = (t) => [...t.matchAll(/`[^`\n]+`/g)].map((m) => m[0]);
  const [enAr, koAr, enI, koI] = [[en, 'mis 3d ar [<path>…]'], [ko, 'mis 3d ar [<path>…]'], [en, 'mis 3d inspect <file>'], [ko, 'mis 3d inspect <file>']].map(([b, c]) => sub(b, c));
  assert.ok(enAr && koAr, 'the mis 3d ar sub-bullet in both languages');
  const keys = (ks) => ks.split(' ').map((k) => `\`${k}\``);
  const AR = [...keys('html htm js jsx mjs ts tsx vue svelte astro kt java test tests __tests__ fixtures __fixtures__ spec androidTest *.test.* *.spec.* *.cy.js *.cy.jsx *.cy.mjs *.cy.ts *.cy.tsx index.cy.html *.min.* skipped counts minified binary named model-viewer quick-look scene-viewer'),
    ...keys('line kind <a> <area> ar ar-modes src ios-src href rel .glb .gltf .usdz .reality img picture webxr 1.2 &amp; .build() file= ;end; mode=ar_only package=com.google.android.googlequicksearchbox S.browser_fallback_url'),
    ...keys(':src v-bind:src [src] bind:src {…} {{ {% <% <? ${ %s $name https: data: blob: //… http(s): .concat( notRead ?query #fragment .html .htm ../ package.json public/ static/ src/ match passed failed blocked ok qa-3d-model site/ www/ // https:// //host'),
    '`git ls-files -co --exclude-standard`', '`mis 3d:`', '`test file`', '`over 1 MB`', '`a symbolic link: never followed`', '`its real path is outside the repository`', '`appendQueryParameter("file", "…")`',
    '`not a literal (…): known only at run time`', '`a URL: never fetched`', '`built at run time`', '`<!-- … -->`', '`/* … */`', '`{/* … */}`',
    "`served only if the site serves that directory or the build copies it, as Angular's assets are`", '`mis 3d inspect`', '`not fully checked: <uri> not read`', '`usdchecker --arkit <file>`', '`usdchecker`',
    '`blocked: usdchecker is not on PATH …`', '`{ ok, entries, notRead, skipped, warnings, errors }`', '`{ file, line, kind, links }`', '`{ attr, value, path, match, result }`', '`failed: …`', '`blocked: …`',
    '`not fully checked: …`', '`not checked: …`', '`{ file, line, attr, value, reason }`', '`{ file, reason }`', '`{ file, line, message }`', '`no AR entry point: …`'];
  const PAGES = ['https://modelviewer.dev/docs/index.html', 'model-viewer 4.4.0', 'https://webkit.org/blog/8421/viewing-augmented-reality-assets-in-safari-for-ios/',
    'https://developer.apple.com/documentation/arkit/previewing-a-model-with-ar-quick-look', 'https://developers.google.com/ar/develop/scene-viewer', '2026-12-02'];
  for (const [t, f] of [[enAr, 'en'], [koAr, 'ko']]) {
    for (const s of AR) assert.ok(spans(t).includes(s), `${f} mis 3d ar: ${s}`);
    for (const s of PAGES) assert.ok(t.includes(s), `${f} mis 3d ar cites ${s}`);
  }
  assert.deepEqual(spans(koAr).sort(), spans(enAr).sort(), 'mis 3d ar: the same code spans in both languages');
  for (const [e, k] of [
    // M5 (run 20261207-1645-6974): Before, any *.cy.* name was a Cypress test, index.cy.html (a page in Welsh) too
    ['or named `*.test.*` or `*.spec.*`, or a Cypress test named `*.cy.js`, `*.cy.jsx`, `*.cy.mjs`, `*.cy.ts` or `*.cy.tsx`, while a page such as `index.cy.html`, in Welsh, is read)',
      '이름이 `*.test.*`나 `*.spec.*`인 파일, 또는 이름이 `*.cy.js`, `*.cy.jsx`, `*.cy.mjs`, `*.cy.ts`, `*.cy.tsx`인 Cypress 테스트. `index.cy.html` 같은 웨일스어 페이지는 읽음)'],
    // spec review F1: the symlink rule apart for the files scanned and the paths linked
    ['It never follows a symbolic link among the files it scans, and never reads a file whose real path lies outside the repository, scanned or linked (a linked path, its symbolic links included, is resolved to its real path, which must lie inside)',
      '스캔할 파일 중 심볼릭 링크는 따라가지 않고, 실제 경로가 저장소 밖인 파일은 스캔할 파일이든 연결된 파일이든 읽지 않으며(연결된 경로는 그 안의 심볼릭 링크까지 풀어 실제 경로로 보고, 그 경로가 저장소 안이어야 함)'],
    ['but none for a missing `ios-src` while `quick-look` is on, since model-viewer builds the USDZ itself', '다만 `quick-look`이 켜져 있으면 `ios-src`가 없어도 경고하지 않습니다. model-viewer가 USDZ를 직접 만들기 때문입니다.'],
    ['or when its content is plain markup that is not a single `img` or `picture` child element (text, whitespace, comments and the elements inside a `picture` do not count)',
      '내용이 일반 마크업인데 `img`나 `picture` 자식 요소 하나가 아니면 오류입니다(텍스트, 공백, 주석, `picture` 안의 요소는 세지 않음)'],
    // spec review F2 and quality F1: no file= in the href of an <a> or an <area> is an error; a code string with an empty file= is built at run time
    ['An error when it has no `file=` (in the `href` of an `<a>` or an `<area>`, or a complete intent ending in `;end;`)', '`file=`가 없거나(`<a>`나 `<area>`의 `href`, 또는 `;end;`로 끝나는 완전한 인텐트)'],
    ['or ending before `file=` or with an empty `file=`: `built at run time`', '`file=` 전에 끝나거나 `file=`가 비어 있음: `built at run time`'],
    ['when its `file=` is not an absolute https URL (Scene Viewer loads files over HTTPS, and an intent has no base URL)', '`file=`가 https 절대 URL이 아니거나(Scene Viewer는 파일을 HTTPS로 받고, 인텐트에는 기준 URL이 없음)'],
    // spec review N1: the file-kind rule of a URL is http(s) and // only, and not being read is no error by itself
    ['an `http(s):` or `//` URL whose path has an extension still gets the file-kind rule', '경로에 확장자가 있는 `http(s):`나 `//` URL은 파일 종류 규칙을 그대로 받음'],
    ['`notRead` lists it and a warning names it, never counted as passed, and being not read is never by itself an error', '`notRead`에 적고 경고 하나로 알리며, 통과로 치지 않고, 읽지 않았다는 것만으로는 오류가 되지 않습니다'],
    ['under the nearest directory with a `package.json` above the file and then the repository root, each as `public/`, `static/`, `src/` and the directory itself, in that order',
      '파일 위로 가장 가까운 `package.json`이 있는 디렉터리, 그다음 저장소 루트에서 차례로 `public/`, `static/`, `src/`, 그 디렉터리 자체 아래를 찾습니다'],
    ['without `usdchecker` on PATH each USDZ link is `blocked: usdchecker is not on PATH …` inside the JSON while the other links are still checked', 'PATH에 `usdchecker`가 없으면 USDZ 링크마다 JSON 안에서 `blocked: usdchecker is not on PATH …`가 되고, 다른 링크는 그대로 검사합니다'],
    ['`ok` is true when an entry exists and there is no error and no `failed` or `blocked` link, so an app whose links are all bound passes with warnings; otherwise it is false and the command exits 1, also with no entry point (`no AR entry point: …`).',
      '진입점이 있고 오류도 `failed`나 `blocked`인 링크도 없으면 `ok`는 true이므로, 링크가 모두 바인딩된 앱은 경고만 받고 통과합니다. 그 밖에는 false이고 1로 종료하며, 진입점이 없을 때도 마찬가지입니다(`no AR entry point: …`).'],
    // quality review r2 N4: a glob in text opens no block comment
    ['Tags inside `<!-- … -->`, `/* … */` and `{/* … */}` are skipped; a `/*` right after a word character, `.` or `*` (as in `models/*.glb`) opens no comment.',
      '`<!-- … -->`, `/* … */`, `{/* … */}` 안의 태그는 건너뜁니다. 단어 문자, `.`, `*` 바로 뒤의 `/*`(`models/*.glb`처럼)는 주석을 열지 않습니다.'],
    // the known limits (T1 and T2 reports)
    ['Known limits: a static site in a subfolder without a `package.json` (`site/`, `www/`) has its root-absolute paths tried only at the repository root', '알려진 한계: `package.json`이 없는 하위 폴더의 정적 사이트(`site/`, `www/`)는 루트 절대 경로를 저장소 루트에서만 찾습니다.'],
    // spec review N2 and Q13 (6): // line comments are skipped in code files; spec review r2 N6: the backtick and backslash too
    ['a Scene Viewer URL in plain text is read as an entry, as is a tag or URL in a `//` comment of an `.html` or `.htm` file: `//` line comments are skipped only in code files, and only where the `//` follows no colon, quote, backtick, backslash, `=` or word character, so that `https://` and `//host` values stay',
      '일반 텍스트 안의 Scene Viewer URL은 진입점으로 읽고, `.html`이나 `.htm` 파일의 `//` 주석 안에 있는 태그나 URL도 그렇습니다. `//` 줄 주석은 코드 파일에서만, 그것도 `//` 앞에 콜론, 따옴표, 백틱, 백슬래시, `=`, 단어 문자가 없을 때만 건너뛰므로 `https://`와 `//host` 값은 남습니다.'],
    // spec review r2 N5: a // in markup text of a component file
    ['a `//` in the markup text of a component file (`.vue`, `.svelte`, `.astro`, `.jsx`, `.tsx`) is read as a line comment too, so a tag after it on that line is not read',
      '컴포넌트 파일(`.vue`, `.svelte`, `.astro`, `.jsx`, `.tsx`)의 마크업 텍스트에 있는 `//`도 줄 주석으로 읽으므로, 그 줄에서 그 뒤에 오는 태그는 읽지 않습니다.'],
    ['comment blanking is a pattern, not a parser', '주석 지우기는 파서가 아니라 패턴이라서'],
    // spec review r2 N7 and F3: an unclosed tag, or a {…} attribute whose quotes or braces do not pair up, costs only that tag. M2 and M3
    // (run 20261211-1105-e734): Before, it named only a tag start in a string inside the braces; now a JSX element there too (title={<a …>}),
    // and a < before a letter or / in an unquoted attribute value (title=a<b), which readTag reads as another tag's start
    ['a `<model-viewer>`, `<a>` or `<area>` tag is not read when another tag starts before it is closed (a `<` before a letter or `/` in an unquoted attribute value counts as one, as in `title=a<b`), or when the quotes or braces in one of its `{…}` attributes do not pair up before the next tag of its kind (an apostrophe in JSX text or a regex literal holding a lone quote or brace can cause this, as can the start of such a tag in a JSX element or a string inside those braces), while the tags after it are still read',
      '`<model-viewer>`, `<a>`, `<area>` 태그는 닫히기 전에 다른 태그가 시작되거나(따옴표 없는 속성 값에서 글자나 `/` 앞에 오는 `<`도 태그 시작으로 봅니다. 예: `title=a<b`), `{…}` 속성 안의 따옴표나 중괄호가 같은 종류의 다음 태그 전에 짝을 이루지 않으면 읽지 않으며(JSX 텍스트의 아포스트로피나, 짝 없는 따옴표나 중괄호가 든 정규식 리터럴 때문에 생길 수 있고, 그 중괄호 안의 JSX 요소나 문자열에 같은 종류의 태그 시작이 있어도 그렇습니다), 그 뒤의 태그는 그대로 읽습니다.'],
    ['the case-only error shows only on a case-insensitive volume (macOS by default), while on a case-sensitive one such a link is a missing file.', '대소문자만 다른 경우의 오류는 대소문자를 무시하는 볼륨(macOS 기본값)에서만 나오고, 대소문자를 구분하는 볼륨에서는 그런 링크가 없는 파일이 됩니다.'],
  ]) { assert.ok(enAr.includes(e), `en mis 3d ar: ${e}`); assert.ok(koAr.includes(k), `ko mis 3d ar: ${k}`); }
  // inspect --arkit: either position, USD files only, the default argv unchanged
  for (const [t, f] of [[enI, 'en'], [koI, 'ko']]) for (const s of ['`--arkit`', '`usdchecker --arkit <file>`', '`.txt`', '`--arkit is for USD files (usdchecker --arkit); <name> is a glTF file`']) assert.ok(spans(t).includes(s), `${f} inspect: ${s}`);
  assert.ok(enI.includes('without `usdchecker` it is BLOCKED. With `--arkit` (before or after the file) a USD file goes to `usdchecker --arkit <file>` instead'), 'en inspect --arkit');
  assert.ok(koI.includes('`usdchecker`가 없으면 BLOCKED입니다. `--arkit`을 주면(파일 앞이든 뒤든) USD 파일은 `usdchecker --arkit <file>`로 넘어가며'), 'ko inspect --arkit');
  assert.ok(enI.includes('`--arkit` on a `.glb` or `.gltf` file is refused (`--arkit is for USD files (usdchecker --arkit); <name> is a glTF file`), and without it `usdchecker` gets only the file\'s absolute path, as before.'), 'en inspect: glTF refused, default argv');
  assert.ok(koI.includes('`.glb`나 `.gltf` 파일에 `--arkit`을 주면 거부하고(`--arkit is for USD files (usdchecker --arkit); <name> is a glTF file`), 주지 않으면 `usdchecker`는 전처럼 파일의 절대 경로 하나만 받습니다.'), 'ko inspect: glTF refused, default argv');
});

// G5 (run 20261203-1246-c1a3): Before, the 3D bullet's first sentence ended with the Blender scripts and blender's sub-bullet came last; now
// the sentence names Godot, and a mis 3d godot sub-bullet right after blender's gives the two command lines as T1 builds them with an
// example, the paths from the caller's directory, the refusals before Godot starts, the JSON and its ok rules, the BLOCKED message, the
// 600 s default, no -d, movie with a window and its frames, --out outside the repository, --scene and --import with their Godot versions,
// the trust model and the Godot 4.7.2 pages checked on 2026-12-03, ending with check 15. What docs-check.md leaves open (A5-A7) is said to be
// not documented, never stated. The G3 test above compares the whole bullet's code spans in both languages.
test('docs/reference (en, ko): the 3D bullet names Godot, and mis 3d godot test and movie follow blender with their command lines, refusals, JSON and ok rules, BLOCKED message, what the Godot 4.7.2 docs leave open, the trust model and check 15', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const block = (t, start) => { const i = t.indexOf(`\n${start}`); return i < 0 ? '' : t.slice(i + 1, t.indexOf('\n- ', i + 1)); }; // the bullet and its sub-bullets
  const [en, ko] = [block(ref, '- **3D models and assets:** '), block(refKo, '- **3D 모델과 에셋:** ')];
  const spans = (t) => [...t.matchAll(/`[^`\n]+`/g)].map((m) => m[0]), keys = (ks) => ks.split(' ').map((k) => `\`${k}\``);
  const TEST = '`mis 3d godot test <project> --script <file> [--timeout <s>] [-- <args>]`', MOVIE = '`mis 3d godot movie <project> --out <dir> [--scene <file>] [--frames <n>] [--timeout <s>] [-- <args>]`';
  const godot = (b) => { const ls = b.split('\n'), i = ls.findIndex((l) => l.startsWith(`  - ${TEST}`)); return i < 1 ? ['', ''] : [ls[i], ls[i - 1]]; };
  const [[enG, enBefore], [koG, koBefore]] = [godot(en), godot(ko)];
  assert.ok(enG.startsWith(`  - ${TEST} and ${MOVIE} run `) && koG.startsWith(`  - ${TEST}와 ${MOVIE}는 `), 'the mis 3d godot sub-bullet in both languages');
  for (const [b, f] of [[enBefore, 'en'], [koBefore, 'ko']]) assert.ok(b.startsWith('  - `mis 3d blender '), `${f}: right after the blender sub-bullet`);
  // T1's command lines, messages, JSON keys and reasons, and its BLOCKED message in full
  const BLOCKED = "`mis 3d: BLOCKED: Godot is not installed (no godot on PATH, no /Applications/Godot.app/Contents/MacOS/Godot). Suggest installing it: brew install --cask godot, or the download from godotengine.org; the user decides through Claude Code's permissions. If they decline, the plan marks the Godot checks blocked: Godot not installed and the report says so`";
  const GODOT = [TEST, MOVIE, BLOCKED, ...keys('<project> --script --scene res:// mis project.godot --timeout --frames --out test movie /Applications/Godot.app/Contents/MacOS/Godot -- OS.get_cmdline_user_args() -d debug> runtest.sh'),
    ...keys('<n> <out> --headless frame00000000.png frame00000001.png frame.wav editor/movie_writer/fps --write-movie outputs ok reason .png qa-3d-game'), '`mis 3d:`', '`--headless --path <project> --script res://<file> [-- <args>]`',
    '`mis 3d godot test game --script game/tests/test_rules.gd`', '`godot --headless --path <repo>/game --script res://tests/test_rules.gd`', '`--path <project> --write-movie <out>/frame.png --quit-after <n> [--scene res://<file>] [-- <args>]`',
    '`mis 3d assets`', '`{ ok, reason, exitCode, stdout, stderr }`', '`{ ok, reason, exitCode, outputs, stdout, stderr }`', '`mis 3d blender`', '`timed out after <s> s`', '`could not run <godot>: <message>`', '`Godot exited with <code>`',
    '`no new or changed .png under <dir>`', '`GODOT TESTS PASSED`', '`godot --headless --path <project> --import`', '`mis 3d godot`', '`could not list the outputs: <message>`', '`mis check`', '`--import`'];
  const PAGES = ['https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html', 'https://docs.godotengine.org/en/stable/tutorials/animation/creating_movies.html',
    'https://docs.godotengine.org/en/stable/classes/class_moviewriter.html', 'https://docs.godotengine.org/en/stable/classes/class_os.html', 'Godot 4.7.2', '2026-12-03'];
  for (const [t, f] of [[enG, 'en'], [koG, 'ko']]) {
    for (const s of GODOT) assert.ok(spans(t).includes(s), `${f} mis 3d godot: ${s}`);
    for (const s of PAGES) assert.ok(t.includes(s), `${f} mis 3d godot cites ${s}`);
  }
  assert.deepEqual(spans(koG).sort(), spans(enG).sort(), 'mis 3d godot: the same code spans in both languages');
  // the first sentence names Godot; its second sentence, pinned by the G3 test above, stays
  assert.ok(en.split('\n')[0].includes("AR entry points and the files they link to, run Blender scripts, and run a Godot project's test script or record its frames. Each prints JSON"), 'en: the first sentence names Godot');
  assert.ok(ko.split('\n')[0].includes('AR 진입점과 그것이 가리키는 파일을 검사하고, Blender 스크립트를 실행하며, Godot 프로젝트의 테스트 스크립트를 실행하거나 그 프레임을 기록합니다. 결과는 JSON으로'), 'ko: the first sentence names Godot');
  for (const [e, k] of [
    // critic round 3 r3-1: --scene resolves from the caller's directory too; a res:// value is not taken (T1)
    ['`<project>`, `--script` and `--scene` are paths from the caller\'s directory, not `res://` paths (`mis` writes those), resolved to their real paths (symlinks resolved).',
      '`<project>`, `--script`, `--scene`은 호출한 디렉터리 기준의 경로이고 `res://` 경로가 아니며(그 경로는 `mis`가 씀), 실제 경로(심볼릭 링크 해석 후)로 풉니다.'],
    // N1 (run 20261207-1645-6974): an existing --out another user owns is refused too
    ['Before Godot starts it refuses, with a `mis 3d:` message, a project whose real path lies outside the repository (the repository root itself is allowed) or that holds no `project.godot` that is a regular file, a `--script` or `--scene` that is not a regular file inside that project, a bad `--timeout` or `--frames`, an `--out` that is a file, and an existing `--out` that another user owns (a link counts as itself, never followed), since a link they put in it would be followed; `test` takes none of `movie`\'s options, and `movie` no `--script` (a usage error).',
      'Godot을 띄우기 전에, 실제 경로가 저장소 밖이거나(저장소 루트 자체는 허용) 일반 파일인 `project.godot`이 없는 프로젝트, 그 프로젝트 안의 일반 파일이 아닌 `--script`나 `--scene`, 잘못된 `--timeout`이나 `--frames`, 파일인 `--out`, 다른 사용자가 소유한 기존 `--out`(링크는 따라가지 않고 링크 자체로 판단. 그가 넣어 둔 링크를 따라 쓰게 되므로)을 `mis 3d:` 메시지로 거부합니다. `test`는 `movie`의 옵션을 받지 않고 `movie`는 `--script`를 받지 않습니다(사용법 오류).'],
    ['Godot comes from PATH or `/Applications/Godot.app/Contents/MacOS/Godot` (no environment variable picks another) and starts in the caller\'s directory and its own process group, stopped after `--timeout` seconds (a number above 0; default 600).',
      'Godot은 PATH나 `/Applications/Godot.app/Contents/MacOS/Godot`에서 찾으며(다른 위치를 고르는 환경 변수는 없음), 호출한 디렉터리에서 자기 프로세스 그룹으로 시작하고 `--timeout`초(0보다 큰 수, 기본값 600)가 지나면 멈춥니다.'],
    ['`mis` builds the engine options itself and passes the arguments after `--` on unchanged, for the project to read with `OS.get_cmdline_user_args()`.',
      '엔진 옵션은 `mis`가 직접 만들고, `--` 뒤의 인자는 그대로 넘겨 프로젝트가 `OS.get_cmdline_user_args()`로 읽게 합니다.'],
    ['`test` runs `--headless --path <project> --script res://<file> [-- <args>]`: `mis 3d godot test game --script game/tests/test_rules.gd` runs `godot --headless --path <repo>/game --script res://tests/test_rules.gd`.',
      '`test`는 `--headless --path <project> --script res://<file> [-- <args>]`로 실행합니다. 예를 들어 `mis 3d godot test game --script game/tests/test_rules.gd`는 `godot --headless --path <repo>/game --script res://tests/test_rules.gd`를 실행합니다.'],
    // docs-check A5: gdUnit4's runtest.sh (PRIMARY)
    ['It never passes `-d`: a debug run can stop at a `debug>` prompt on a parse error, as gdUnit4\'s `runtest.sh` notes.',
      '`-d`는 넘기지 않습니다. gdUnit4의 `runtest.sh`가 적어 두었듯이 디버그 실행은 구문 오류에서 `debug>` 프롬프트에 멈출 수 있기 때문입니다.'],
    // docs-check A6: --quit-after counts frames in movie mode, and a relative movie path is read from the project folder
    ['`movie` runs `--path <project> --write-movie <out>/frame.png --quit-after <n> [--scene res://<file>] [-- <args>]`, where `<n>` is `--frames` (a whole number above 0; default 60), the number of frames to render before quitting, and `<out>` is `--out` made absolute and created when missing (Godot would read a relative path from the project folder).',
      '`movie`는 `--path <project> --write-movie <out>/frame.png --quit-after <n> [--scene res://<file>] [-- <args>]`로 실행합니다. `<n>`은 `--frames`(0보다 큰 정수, 기본값 60), 곧 끝나기 전에 그릴 프레임 수이고, `<out>`은 절대 경로로 바꾼 `--out`이며 없으면 만듭니다(Godot은 상대 경로를 프로젝트 폴더 기준으로 읽음).'],
    // docs-check A6: headless mode disables all rendering; the PNG names, the WAV beside them, the fixed rate (editor/movie_writer/fps = 60)
    ['It does not pass `--headless`, since headless mode disables all rendering, so it opens a window: Godot writes the frames `frame00000000.png`, `frame00000001.png` and on (eight digits from 0) and the sound in `frame.wav`, at a fixed rate, 60 frames a second unless the project sets another (`editor/movie_writer/fps`).',
      'headless 모드는 렌더링을 모두 끄므로 `--headless`는 넘기지 않으며, 그래서 창이 열립니다. Godot은 프레임을 `frame00000000.png`, `frame00000001.png`부터 차례로(0부터 시작하는 여덟 자리) 쓰고 소리는 `frame.wav`에 쓰며, 속도는 고정되어 프로젝트가 따로 정하지 않으면(`editor/movie_writer/fps`) 초당 60프레임입니다.'],
    // critic round 1 M4: frame.wav is a sound file mis 3d assets counts
    ['Put `--out` outside the repository (a temporary folder) or in a gitignored folder: `frame.wav` is a sound file `mis 3d assets` counts, and the frames would be untracked files.',
      '`--out`은 저장소 밖(임시 폴더)이나 gitignore된 폴더에 두세요. `frame.wav`는 `mis 3d assets`가 세는 소리 파일이고, 프레임은 추적되지 않는 파일이 되기 때문입니다.'],
    ['`--scene` needs Godot 4.5 or later, and its use with `--write-movie` is not documented.', '`--scene`은 Godot 4.5 이상이 필요하며, `--write-movie`와 함께 쓰는 것은 문서에 없습니다.'],
    ['Its JSON is `{ ok, reason, exitCode, stdout, stderr }` for `test` and `{ ok, reason, exitCode, outputs, stdout, stderr }` for `movie`, with Godot\'s stdout and stderr unchanged and the `outputs` collected as `mis 3d blender` collects them (the files under `--out` that are new or changed).',
      'JSON은 `test`가 `{ ok, reason, exitCode, stdout, stderr }`, `movie`가 `{ ok, reason, exitCode, outputs, stdout, stderr }`이고, Godot의 stdout과 stderr를 그대로 담으며, `outputs`는 `mis 3d blender`와 같은 방식으로 모읍니다(`--out` 아래에서 새로 생겼거나 바뀐 파일).'],
    // X5 (run 20261207-1645-6974): an --out it cannot list after the run is a reason
    ['`ok` is false, with the `reason`, on a timeout (`timed out after <s> s`), a Godot that could not start (`could not run <godot>: <message>`), a non-zero exit (`Godot exited with <code>`) and, for `movie`, an `--out` it cannot list after the run (`could not list the outputs: <message>`) or no new or changed `.png` (`no new or changed .png under <dir>`).',
      '시간 초과(`timed out after <s> s`), Godot을 시작하지 못함(`could not run <godot>: <message>`), 0이 아닌 종료(`Godot exited with <code>`), 그리고 `movie`에서 실행 뒤 `--out`을 나열하지 못함(`could not list the outputs: <message>`)이나 새로 생겼거나 바뀐 `.png`가 없음(`no new or changed .png under <dir>`)이면 `ok`가 false이고 `reason`에 그 이유가 들어갑니다.'],
    // docs-check A5 (not documented), so qa-3d-game wants the marker line (T2)
    ['Which code Godot exits with after a script error is not documented, so `qa-3d-game` also wants the test script\'s `GODOT TESTS PASSED` line (**3D checks** above).',
      '스크립트 오류 뒤에 Godot이 어떤 코드로 끝나는지는 문서에 없으므로, `qa-3d-game`은 테스트 스크립트의 `GODOT TESTS PASSED` 줄도 요구합니다(위 **3D 검사** 참고).'],
    // docs-check A7: --import from 4.3; a never-imported project is not documented (critic round 1 m5: may need, not needs)
    ['A fresh checkout whose tests load imported assets may need `godot --headless --path <project> --import` first (Godot 4.3 or later); what Godot does with a project that was never imported is not documented.',
      '가져온 에셋을 불러오는 테스트가 있는 새 체크아웃은 먼저 `godot --headless --path <project> --import`(Godot 4.3 이상)가 필요할 수 있습니다. 한 번도 가져오지 않은 프로젝트를 Godot이 어떻게 다루는지는 문서에 없습니다.'],
    [`Without Godot it prints ${BLOCKED} and exits 1.`, `Godot이 없으면 ${BLOCKED}를 출력하고 1로 종료합니다.`],
    // critic round 1 m6: the trust model; mis 3d godot is not auto-approved (scripts/lib/readonly.mjs unchanged). N8 (run 20261211-1105-e734):
    // Before, it did not say that a check runs mis 3d godot with no prompt of its own, under mis check's approval, nor that the --import
    // command it suggests bypasses the wrapper; now it says both (run N security review, open questions 1 and 2)
    ['The real-path checks keep a script or scene outside the repository from running by mistake; they do not confine the project\'s code, which runs with the user\'s rights, and `mis 3d godot` is not among the **`mis` commands without prompts** (below), though inside a check it runs with no prompt of its own, under `mis check`\'s approval. The `--import` command above runs outside the wrapper, with no real-path check, process group or time limit.',
      '실제 경로 검사는 저장소 밖의 스크립트나 장면을 실수로 실행하는 것만 막을 뿐 프로젝트의 코드를 가두지는 않으며, 그 코드는 사용자의 권한으로 실행됩니다. `mis 3d godot`은 **묻지 않는 `mis` 명령**(아래)에 들지 않지만, check 안에서는 자체 확인 창 없이 `mis check`의 승인으로 실행됩니다. 위의 `--import` 명령은 래퍼 밖에서 실행되므로 실제 경로 검사, 프로세스 그룹, 시간 제한이 없습니다.'],
  ]) { assert.ok(enG.includes(e), `en mis 3d godot: ${e}`); assert.ok(koG.includes(k), `ko mis 3d godot: ${k}`); }
  assert.ok(enG.endsWith('. Check 15 of the [manual checks](manual-checks.md) runs a real Godot.'), 'en: ends with check 15');
  assert.ok(koG.endsWith('. 실제 Godot 실행은 [수동 확인](manual-checks.ko.md)의 점검 15입니다.'), 'ko: ends with check 15');
});

// G3 (run 20261130-1619-aa53): the tests run mis 3d blender with a fake blender and mis 3d inspect on files they build; check 12 runs a real
// Blender on a small export script (the flags, exit 1 on a Python error, the outputs it collects) and mis 3d inspect on a USDZ through
// usdchecker and on a GLB made elsewhere. The script and every command are the same in both languages (the shape check above).
// G5 (run 20261203-1246-c1a3): Before, sec() ran to the end of the file, so a step or Pass line of a later check counted for check 12; now it
// stops at the next ## heading. Step 5 runs the plugin's character template (T4) through mis 3d blender, checks the skin with the
// standard-library GLB check of docs-check-blender.md's How to confirm, and writes in the row what the Blender docs leave open; Pass says 1 to 5.
test('docs/manual-checks (en, ko): check 12 runs mis 3d blender with a real Blender on a small export script and the character template, and mis 3d inspect on a real USDZ through usdchecker and on a third-party GLB', () => {
  const [en, ko] = ['docs/manual-checks.md', 'docs/manual-checks.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const TITLE = '3D commands with a real Blender, a real USDZ and a third-party GLB', KO = '실제 Blender, 실제 USDZ, 외부 GLB로 3D 명령 점검';
  assert.ok(en.includes(`\n| 12 | ${TITLE} | Not checked: the tests run \`mis 3d blender\` with a fake blender and \`mis 3d inspect\` on GLB, glTF and USDZ files they build, `), 'en row 12');
  assert.ok(ko.includes(`\n| 12 | ${KO} | 점검하지 않음: 테스트는 \`mis 3d blender\`를 가짜 blender로, \`mis 3d inspect\`를 테스트가 만든 GLB, glTF, USDZ 파일로 실행하며, `), 'ko row 12');
  assert.ok(en.includes(`\n## 12. ${TITLE}\n`), 'en section 12'); assert.ok(ko.includes(`\n## 12. ${KO}\n`), 'ko section 12');
  const sec = (t) => { const i = t.indexOf('\n## 12. '), j = t.indexOf('\n## ', i + 1); return i < 0 ? '' : t.slice(i, j < 0 ? t.length : j); };
  const step = (t, n) => sec(t).split('\n').find((l) => l.startsWith(`${n}. `)) ?? '';
  // --factory-startup gives the default cube, so the script reads --out after -- and exports it; --fail makes it raise
  const SCRIPT = "\n```python\nimport sys\nimport bpy\n\nargs = sys.argv[sys.argv.index('--') + 1:]\nif '--fail' in args:\n    raise RuntimeError('export_cube failed on purpose')\nout = args[args.index('--out') + 1]\nbpy.ops.export_scene.gltf(filepath=out + '/cube.glb', export_format='GLB')\n```\n";
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const s of [SCRIPT, '`demo a /tmp/mc12 && cd /tmp/mc12`', '`tools/export_cube.py`', '`--factory-startup`']) assert.ok(sec(t).includes(s), `${f} 12: ${s}`);
  const spans = {
    1: ['`mis 3d blender tools/export_cube.py --out out`', '`/Applications/Blender.app/Contents/MacOS/Blender`', '`<blender>`', '`--background --factory-startup --python-exit-code 1 --python <script> -- --out <dir>`', '`"ok": true`', '`out/cube.glb`', '`"meshes": 1`', '`"triangles": 12`',
      '`validator`', '`"errors": 0`'],
    2: ['`out/cube.glb`', '`mis 3d blender tools/export_cube.py --out out -- --fail`', '`"ok": false`', '`"exitCode": 1`', '`"reason": "Blender exited with 1"`', '`RuntimeError: export_cube failed on purpose`', '`stderr`',
      '`<blender> --background --factory-startup --python tools/export_cube.py -- --fail`', '`--python-exit-code 1`'],
    3: ['`mis 3d inspect <file>.usdz`', '`"tool": "usdchecker"`', '`usdchecker <file>.usdz`', '`Success!`', '`head -c 4096 <file>.usdz > cut.usdz`', '`"ok": false`', '`"exitCode": 1`'],
    4: ['`mis 3d inspect <file>.glb`', '`"ok": true`', '`"errors": []`', '`triangles`', '`images`', '`extensionsRequired`', '`KHR_draco_mesh_compression`', '`EXT_meshopt_compression`', '`validator`', '`"errors": 0`'],
    5: ['`cp "$MIS/templates/blender/stylized_character.py" tools/`', '`mis 3d blender tools/stylized_character.py --out out`', '`"ok": true`', '`outputs`', '`out/character.glb`', '`inspected`', '`"animations": 3`',
      '`mis 3d inspect`', '`check_glb.py`', '`python3 check_glb.py out/character.glb`', '`stdout`', '`mode_set`', '`mode_set cannot run here (its poll failed), so the bones cannot be made`', '`idle`', '`jump`', '`walk`',
      '`create_cube`', '`size`', '`PoseBone.location`', '`mode_set did not enter Edit Mode, so the bones cannot be made`', '`mode_set did not leave Edit Mode, so the bones are not written to the armature`'],
  };
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const [n, ss] of Object.entries(spans)) for (const s of ss) assert.ok(step(t, n).includes(s), `${f} 12.${n}: ${s}`);
  // G39 (run 20261207-1645-6974): the tests run the vendored glTF-Validator on the GLB and glTF files they build; a person compares its
  // report on a real Blender export and on a third-party GLB
  for (const [t, f, row, intro, one, four] of [[en, 'en', 'files they build, the GLB and glTF ones through the vendored glTF-Validator too (2026-12-08), the USDZ through',
    'files they build, the GLB and glTF ones through the vendored Khronos glTF-Validator too.', 'and a `validator` with `"errors": 0`: Blender\'s glTF export passes the Khronos glTF-Validator.',
    'For each model `validator` has `"errors": 0`, and its counts agree with the report of the Khronos glTF-Validator\'s web page (https://github.khronos.org/glTF-Validator/) for the same file, which may run a newer version.'],
  [ko, 'ko', 'USDZ 파일로 실행하며, GLB와 glTF는 함께 넣은 glTF-Validator로도 검사하고(2026-12-08), USDZ는', 'USDZ 파일로 실행하며, GLB와 glTF는 함께 넣은 Khronos glTF-Validator로도 검사합니다.',
    '`validator`는 `"errors": 0`입니다. Blender의 glTF 내보내기는 Khronos glTF-Validator를 통과합니다.',
    '모델마다 `validator`는 `"errors": 0`이고, 그 개수는 같은 파일에 대한 Khronos glTF-Validator 웹 페이지(https://github.khronos.org/glTF-Validator/)의 보고와 맞습니다(웹 페이지는 더 새 버전일 수 있음).']]) {
    assert.ok(t.split('\n').find((l) => l.startsWith('| 12 |'))?.includes(row), `${f} row 12: the validator`);
    assert.ok(sec(t).split('\n')[3].includes(intro), `${f} 12: the intro names the validator`);
    assert.ok(step(t, 1).includes(one), `${f} 12.1: the validator`); assert.ok(step(t, 4).includes(four), `${f} 12.4: the validator`);
  }
  for (const [n, e, k] of [[1, 'Blender: ', 'Blender: '], [2, 'Again, and a Python error: ', '다시 실행과 Python 오류: '], [3, 'USDZ: ', 'USDZ: '], [4, 'GLB: ', 'GLB: '], [5, 'Character: ', '캐릭터: ']]) {
    assert.ok(step(en, n).startsWith(`${n}. ${e}`), `en 12.${n}`); assert.ok(step(ko, n).startsWith(`${n}. ${k}`), `ko 12.${n}`);
  }
  // G5: the GLB check of docs-check-blender.md's How to confirm, byte for byte, right after step 5 (mis 3d inspect reports no skins), and
  // what the template's header marks as source only, not documented or inferred, observed on a real Blender (the swing direction too)
  const GLB = '\n```python\nimport json, struct, sys\nd = open(sys.argv[1], "rb").read()\nmagic, ver, _ = struct.unpack_from("<4sII", d, 0); assert magic == b"glTF" and ver == 2\n'
    + 'n, kind = struct.unpack_from("<II", d, 12); assert kind == 0x4E4F534A  # JSON chunk\ng = json.loads(d[20:20 + n])\nassert sorted(a["name"] for a in g["animations"]) == ["idle", "jump", "walk"]\n'
    + 'assert len(g.get("skins", [])) >= 1                     # one shared skin expected (not documented)\nassert all("skin" in nd for nd in g["nodes"] if "mesh" in nd)\nprint("ok", len(g["skins"]), "skins")\n```\n';
  for (const [t, f, pass] of [[en, 'en', 'Pass: '], [ko, 'ko', '통과: ']]) assert.ok(step(t, 5) && sec(t).includes(`\n${step(t, 5)}\n${GLB}\n${pass}`), `${f} 12: the GLB check between step 5 and the Pass line`);
  for (const [e, k] of [
    ['it exits 0 with `"ok": true`, `outputs` lists `out/character.glb`, and its `inspected` result has `"ok": true` and `"animations": 3`.',
      '`"ok": true`와 함께 0으로 끝나고, `outputs`에는 `out/character.glb`가 있으며, `inspected`의 결과는 `"ok": true`이고 `"animations": 3`입니다.'],
    ['`mis 3d inspect` reports no skins, so save the standard-library check below as `check_glb.py` (the GLB layout comes from the Khronos glTF 2.0 spec) and run `python3 check_glb.py out/character.glb`: it prints `ok` and the number of skins (one is expected, which the docs do not promise).',
      '`mis 3d inspect`는 skin을 보고하지 않으므로, 아래의 표준 라이브러리 검사를 `check_glb.py`로 저장하고(GLB 구조는 Khronos glTF 2.0 사양을 따름) `python3 check_glb.py out/character.glb`를 실행하면 `ok`와 skin 수를 출력합니다(하나를 예상하지만 문서가 보장하지는 않음).'],
    // N4's docs part (run 20261211-1105-e734, the session's note to T4): Before, step 5 named only the poll message and no minimum version;
    // now the template's two errors for a mode_set that did not finish (T3) and its Blender 4.4 minimum, checked against the template below
    ['Observations: the docs leave these open; write each in the row. The Blender version (in `stdout`, as in step 1; the template needs Blender 4.4 or later); whether `mode_set` worked in background mode (if not, the script stops with `mode_set cannot run here (its poll failed), so the bones cannot be made`, `mode_set did not enter Edit Mode, so the bones cannot be made` or `mode_set did not leave Edit Mode, so the bones are not written to the armature`);',
      '관찰: 문서가 답하지 않는 것을 각각 표의 행에 적습니다. 쓴 Blender 버전(단계 1처럼 `stdout`에 있음. 템플릿은 Blender 4.4 이상이 필요함), 백그라운드 모드에서 `mode_set`이 동작했는지(동작하지 않으면 스크립트가 `mode_set cannot run here (its poll failed), so the bones cannot be made`, `mode_set did not enter Edit Mode, so the bones cannot be made`, `mode_set did not leave Edit Mode, so the bones are not written to the armature` 중 하나로 멈춤),'],
    ['the three animation names (the check wants `idle`, `jump` and `walk`)', '세 애니메이션의 이름(검사는 `idle`, `jump`, `walk`를 요구함)'],
    ['whether each part follows its bone; whether the arms and legs swing front to back, as meant (the template turns them about each bone\'s X axis, an inference)',
      '각 부위가 자기 뼈를 따라 움직이는지, 팔다리가 의도대로 앞뒤로 흔들리는지(템플릿은 각 뼈의 X축을 중심으로 돌리며, 이는 추론임)'],
    ['the part sizes (meant, in X × Y × Z: the body 0.6 × 0.3 × 0.6, the head 0.4 × 0.4 × 0.4, each arm 0.18 × 0.18 × 0.6, each leg 0.25 × 0.25 × 0.8, 1.8 tall in all, reading `create_cube`\'s `size` as the edge length)',
      '부위 크기(의도한 값, X × Y × Z: 몸통 0.6 × 0.3 × 0.6, 머리 0.4 × 0.4 × 0.4, 팔 0.18 × 0.18 × 0.6, 다리 0.25 × 0.25 × 0.8, 전체 키 1.8. `create_cube`의 `size`를 모서리 길이로 읽은 값)'],
    ['and the axis that moves the body bone up (the template moves it along the bone\'s own Y, a reading of `PoseBone.location` its page does not give, and by the same reading lifts the legs as the body sinks, to keep the feet on the ground).',
      '몸통 뼈를 위로 움직이는 축(템플릿은 뼈 자신의 Y축으로 움직이는데, 이는 `PoseBone.location` 문서가 주지 않는 읽기이며, 같은 읽기로 몸통이 내려갈 때 다리를 올려 발을 땅에 붙임).'],
  ]) { assert.ok(step(en, 5).includes(e), `en 12.5: ${e}`); assert.ok(step(ko, 5).includes(k), `ko 12.5: ${k}`); }
  const tpl = readFileSync(join(ROOT, 'templates/blender/stylized_character.py'), 'utf8');
  const modeErrors = [...tpl.matchAll(/raise RuntimeError\("(mode_set [^"]+)"\)/g)].map((m) => `\`${m[1]}\``);
  assert.equal(modeErrors.length, 3, 'the template raises three mode_set errors');
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const s of modeErrors) assert.ok(step(t, 5).includes(s), `${f} 12.5 names the template's ${s}`);
  assert.match(tpl, /^# Needs Blender 4\.4 or later /m, 'the template\'s minimum is the one step 5 names');
  assert.match(sec(en), /Blender is an install \(`brew install --cask blender`, or the download from blender\.org\), so install it only with the user's approval\. The downloaded files are only read: keep them in a temporary directory, out of every repository\./);
  assert.match(sec(ko), /Blender는 설치가 필요하므로\(`brew install --cask blender`, 또는 blender\.org에서 내려받기\) 사용자가 승인한 경우에만 설치합니다\. 내려받은 파일은 읽기만 하므로 임시 디렉터리에 두고, 어느 저장소에도 넣지 않습니다\./);
  assert.match(step(en, 2), /Started directly without `--python-exit-code 1`, `<blender> --background --factory-startup --python tools\/export_cube\.py -- --fail` exits 0 after the same traceback; that is why `mis` passes the flag\.$/);
  assert.match(step(ko, 2), /`--python-exit-code 1` 없이 직접 실행한 `<blender> --background --factory-startup --python tools\/export_cube\.py -- --fail`은 같은 traceback을 낸 뒤 0으로 끝납니다\. 그래서 `mis`가 이 플래그를 넘깁니다\.$/);
  assert.match(sec(en), /^Pass: 1 to 5 behave as described with the tools at hand; the row names each step that could not be checked\.$/m);
  assert.match(sec(ko), /^통과: 갖춘 도구로 1부터 5까지가 설명대로 동작하고, 점검하지 못한 단계는 표의 행에 적습니다\.$/m);
});

// G4 (run 20261202-1705-e7f4): the tests run mis 3d ar on pages and files they build, never on a phone. Check 13 places the models on a real
// iPhone (AR Quick Look through the Mac's LAN address, the .usdz served as model/vnd.usdz+zip) and a real Android phone (Scene Viewer from
// Chrome through adb reverse, or an https server, the outcome in the row), opens a model-viewer on both and on a desktop (its AR button
// hidden), and records the three behaviors the docs leave open; check 14 measures the AR frame rate (Android: the package that draws Scene
// Viewer, given to mis android gfx; iPhone: Instruments). The steps hold the same commands in both languages (the shape check above).
test('docs/manual-checks (en, ko): check 13 places AR models on a real iPhone and Android phone and opens a model-viewer on both and on a desktop, with the behaviors the docs leave open as observations; check 14 measures the AR frame rate on both', () => {
  const [en, ko] = ['docs/manual-checks.md', 'docs/manual-checks.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const T = { 13: ['AR placement on real devices', '실기기에서 AR 배치'], 14: ['AR frame rate on real devices', '실기기에서 AR 프레임 속도'] };
  assert.ok(en.includes(`\n| 13 | ${T[13][0]} | Not checked: the tests run \`mis 3d ar\` on pages and files they build, the USDZ through a fake \`usdchecker\` and once through the real \`usdchecker --arkit\` where \`/usr/bin\` has it (2026-12-02); no iPhone or Android phone was used |`), 'en row 13');
  assert.ok(ko.includes(`\n| 13 | ${T[13][1]} | 점검하지 않음: 테스트는 \`mis 3d ar\`를 테스트가 만든 페이지와 파일로 실행하며, USDZ는 가짜 \`usdchecker\`로, \`/usr/bin\`에 있으면 한 번은 실제 \`usdchecker --arkit\`로 검사함(2026-12-02). iPhone과 Android 휴대폰은 쓰지 않음 |`), 'ko row 13');
  assert.ok(en.includes(`\n| 14 | ${T[14][0]} | Not checked: no test measures a frame rate in AR, and no iPhone or Android phone was used (2026-12-02) |`), 'en row 14');
  assert.ok(ko.includes(`\n| 14 | ${T[14][1]} | 점검하지 않음: AR에서 프레임 속도를 재는 테스트는 없고, iPhone과 Android 휴대폰은 쓰지 않음(2026-12-02) |`), 'ko row 14');
  for (const n of [13, 14]) { assert.ok(en.includes(`\n## ${n}. ${T[n][0]}\n`), `en section ${n}`); assert.ok(ko.includes(`\n## ${n}. ${T[n][1]}\n`), `ko section ${n}`); }
  const sec = (t, n) => { const i = t.indexOf(`\n## ${n}. `), j = t.indexOf('\n## ', i + 1); return i < 0 ? '' : t.slice(i, j < 0 ? t.length : j); };
  const step = (t, n, k) => sec(t, n).split('\n').find((l) => l.startsWith(`${k}. `)) ?? '';
  // the first paragraphs: what the tests run and what the check does
  assert.ok(sec(en, 13).includes('\n\nThe tests run `mis 3d ar` on pages and files they build, with a fake `usdchecker` and once with the real `usdchecker --arkit`. This check places models with AR Quick Look on a real iPhone and with Scene Viewer on a real Android phone, and opens a `<model-viewer>` on both and on a desktop.'), 'en 13');
  assert.ok(sec(ko, 13).includes('\n\n테스트는 `mis 3d ar`를 테스트가 만든 페이지와 파일로 실행하며, 가짜 `usdchecker`와 한 번은 실제 `usdchecker --arkit`를 씁니다. 이 점검은 실제 iPhone에서 AR Quick Look으로, 실제 Android 휴대폰에서 Scene Viewer로 모델을 놓아 보고, 두 휴대폰과 데스크톱에서 `<model-viewer>`를 엽니다.'), 'ko 13');
  assert.ok(sec(en, 14).includes('\n\nNo test measures a frame rate in AR, and `mis android gfx` and Instruments need the real phone. This check measures it with the model of check 13 placed'), 'en 14');
  assert.ok(sec(ko, 14).includes('\n\nAR에서 프레임 속도를 재는 테스트는 없으며, `mis android gfx`와 Instruments에는 실제 휴대폰이 필요합니다. 이 점검은 점검 13의 모델을 놓은 상태에서'), 'ko 14');
  // Python's http.server sends .usdz as application/octet-stream, so check 13 maps it to the type Safari looks for
  const SERVE = "\n```sh\npython3 -c \"import http.server as s; s.SimpleHTTPRequestHandler.extensions_map['.usdz'] = 'model/vnd.usdz+zip'; s.test(s.SimpleHTTPRequestHandler, port=8000, bind='0.0.0.0')\"\n```\n";
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const s of [SERVE, '`model/vnd.usdz+zip`', '`mis 3d ar`', '`git init`']) assert.ok(sec(t, 13).includes(s), `${f} 13: ${s}`);
  const spans = {
    '13.1': ['`http://<mac-ip>:8000/`', '`ipconfig getifaddr en0`', '`curl -sI http://localhost:8000/<file>.usdz`', '`Content-type: model/vnd.usdz+zip`'],
    '13.2': ['`adb reverse tcp:8000 tcp:8000`', '`http://localhost:8000/`', '`http://localhost:8000`', '`file=`'],
    '13.3': ['`<model-viewer>`', '`ios-src`', '`ar-modes`'],
    '13.4': ['`file=`', '`mis 3d ar`', '`.reality`', '`Content-Type`', '`curl -sI`'],
    '14.1': ['`adb shell dumpsys window | grep mCurrentFocus`', '`com.google.android.googlequicksearchbox`', '`com.google.ar.core`', '`package`', '`mis android gfx <package> --reset`', '`mis android gfx <package>`'],
    '14.2': ['`Game Performance`'],
  };
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const [at, ss] of Object.entries(spans)) for (const s of ss) assert.ok(step(t, ...at.split('.')).includes(s), `${f} ${at}: ${s}`);
  for (const [at, e, k] of [['13.1', 'iPhone: ', 'iPhone: '], ['13.2', 'Android: ', 'Android: '], ['13.3', 'model-viewer: ', 'model-viewer: '], ['13.4', 'Observations: ', '관찰: '], ['14.1', 'Android: ', 'Android: '], ['14.2', 'iPhone: ', 'iPhone: ']]) {
    const [n, s] = at.split('.');
    assert.ok(step(en, n, s).startsWith(`${s}. ${e}`), `en ${at}`); assert.ok(step(ko, n, s).startsWith(`${s}. ${k}`), `ko ${at}`);
  }
  // the outcome of Scene Viewer over plain HTTP goes in the row; the AR button stays hidden on a desktop; the open behaviors are observations
  assert.ok(step(en, 13, 2).includes('Scene Viewer loads files over HTTPS, so a `file=` on `http://localhost:8000` may be refused; then put the model on an https server you already use and give its URL as `file=`. The row says which of the two placed the model.'), 'en 13.2');
  assert.ok(step(ko, 13, 2).includes('Scene Viewer는 파일을 HTTPS로 받으므로 `http://localhost:8000`의 `file=`는 거부될 수 있습니다. 그러면 이미 쓰는 https 서버에 모델을 올리고 그 URL을 `file=`로 줍니다. 둘 중 어느 쪽으로 모델이 놓였는지 표의 행에 적습니다.'), 'ko 13.2');
  assert.ok(step(en, 13, 3).endsWith('and in a desktop browser the AR button stays hidden.'), 'en 13.3'); assert.ok(step(ko, 13, 3).endsWith('데스크톱 브라우저에서는 AR 버튼이 숨겨져 있습니다.'), 'ko 13.3');
  assert.ok(step(en, 13, 4).startsWith('4. Observations: the docs leave three behaviors open; write each in the row.'), 'en 13.4'); assert.ok(step(ko, 13, 4).startsWith('4. 관찰: 문서가 답하지 않는 동작 세 가지를 각각 표의 행에 적습니다.'), 'ko 13.4');
  assert.match(sec(en, 13), /^Pass: 1 to 3 behave as described with the tools at hand; the row names each step that could not be checked\.$/m);
  assert.match(sec(ko, 13), /^통과: 갖춘 도구로 1부터 3까지가 설명대로 동작하고, 점검하지 못한 단계는 표의 행에 적습니다\.$/m);
  assert.match(sec(en, 14), /^Pass: 1 and 2 behave as described with the tools at hand; the row names each step that could not be checked\.$/m);
  assert.match(sec(ko, 14), /^통과: 갖춘 도구로 1과 2가 설명대로 동작하고, 점검하지 못한 단계는 표의 행에 적습니다\.$/m);
});

// G5 (run 20261203-1246-c1a3): the tests run mis 3d godot with a fake godot, never a real one. Check 15 runs a real Godot on a small project:
// a passing and a failing plain test script (the GODOT TESTS PASSED line), a parse error and a run-time error that never calls quit, GUT
// through the wrapper (no -d), a movie with a window, --write-movie with --headless, --scene with --write-movie (Godot 4.5 or later) and a
// clone never imported, without and with --import (Godot 4.3 or later), under check 12's install sentence. Each behavior docs-check.md leaves
// open (exit codes, whether Godot stops, the frame count, the working directory after --path, the files a first run writes) goes in the
// row, never stated. The steps hold the same commands in both languages (the shape check above).
// N5 (run 20261211-1105-e734): Before, red.tscn was a 64 × 64 ColorRect, so most of each frame was the clear color, and step 4 did not try
// qa-3d-motion's method; now the rect fills the window (both anchors at 1.0) and step 4 runs mis frames on the first and last frame of the
// still scene (run N quality review N2, N3)
test('docs/manual-checks (en, ko): check 15 runs mis 3d godot with a real Godot: plain test scripts that pass, fail and break, GUT without -d, movies with a window, with --headless and with --scene, and a clone never imported, the open behaviors written in the row', () => {
  const [en, ko] = ['docs/manual-checks.md', 'docs/manual-checks.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const TITLE = 'Godot tests and movie frames with a real Godot', KO = '실제 Godot으로 테스트와 movie 프레임 점검';
  assert.ok(en.includes(`\n| 15 | ${TITLE} | Not checked: the tests run \`mis 3d godot\` with a fake godot (2026-12-03); Godot and GUT are not installed | | | |\n`), 'en row 15');
  assert.ok(ko.includes(`\n| 15 | ${KO} | 점검하지 않음: 테스트는 \`mis 3d godot\`을 가짜 godot으로 실행함(2026-12-03). Godot과 GUT는 설치되어 있지 않음 | | | |\n`), 'ko row 15');
  assert.ok(en.includes(`\n## 15. ${TITLE}\n`), 'en section 15'); assert.ok(ko.includes(`\n## 15. ${KO}\n`), 'ko section 15');
  const sec = (t) => { const i = t.indexOf('\n## 15. '), j = t.indexOf('\n## ', i + 1); return i < 0 ? '' : t.slice(i, j < 0 ? t.length : j); };
  const step = (t, n) => sec(t).split('\n').find((l) => l.startsWith(`${n}. `)) ?? '';
  // the project: plain scripts that extend SceneTree (docs-check A2, A4 and its How to confirm), a red and a blue scene, a frames folder outside the repository
  const PROJECT = '\n```sh\n' + String.raw`mkdir -p game/tests && touch game/project.godot
printf 'extends SceneTree\nfunc _init():\n\tprint(OS.get_cmdline_user_args())\n\tprint("GODOT TESTS PASSED")\n\tquit(0)\n' > game/tests/pass.gd
printf 'extends SceneTree\nfunc _init():\n\tprint("FAILED: 1 + 1 is not 3")\n\tquit(3)\n' > game/tests/fail.gd
printf 'extends SceneTree\nfunc _init(:\n' > game/tests/parse_err.gd
printf 'extends SceneTree\nfunc _init():\n\tvar n = null\n\tn.foo()\n' > game/tests/rt_err.gd
printf 'extends SceneTree\nfunc _init():\n\tif load("res://red.png") == null:\n\t\tquit(1)\n\telse:\n\t\tprint("GODOT TESTS PASSED")\n\t\tquit(0)\n' > game/tests/load.gd
printf '[gd_scene format=3]\n\n[node name="Root" type="ColorRect"]\nanchor_right = 1.0\nanchor_bottom = 1.0\ncolor = Color(1, 0, 0, 1)\n' > game/red.tscn
sed 's/Color(1, 0, 0, 1)/Color(0, 0, 1, 1)/' game/red.tscn > game/blue.tscn
T="$(mktemp -d)"` + '\n```\n';
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const s of [PROJECT, '`demo a /tmp/mc15 && cd /tmp/mc15`', '`project.godot`', '`SceneTree`', '`pass.gd`', '`load.gd`', '`$T`']) assert.ok(sec(t).includes(s), `${f} 15: ${s}`);
  const spans = {
    1: ['`mis 3d godot test game --script game/tests/pass.gd -- --level=2`', '`godot`', '`/Applications/Godot.app/Contents/MacOS/Godot`', '`<godot>`', '`<godot> --headless --path /private/tmp/mc15/game --script res://tests/pass.gd -- --level=2`',
      '`"ok": true`', '`stdout`', '`--level=2`', '`OS.get_cmdline_user_args()`', '`GODOT TESTS PASSED`', '`mis 3d godot test game --script game/tests/fail.gd`', '`"ok": false`', '`"exitCode": 3`', '`"reason": "Godot exited with 3"`',
      '`game/.godot/`', '`git status --short --ignored`', '`user://`'],
    2: ['`mis 3d godot test game --script game/tests/parse_err.gd --timeout 20`', '`mis 3d godot test game --script game/tests/rt_err.gd --timeout 20`', '`quit()`', '`exitCode`', '`reason`', '`"reason": "timed out after 20 s"`',
      '`"exitCode": null`', '`debug>`', '`-d`', `\`lsof -a -d cwd -p "$(pgrep -nf -- '--path')"\``, '`--path`', '`/private/tmp/mc15`'],
    3: ['`game/addons/gut/`', '`game/.gutconfig.json`', '`res://test`', '`res://.gutconfig.json`', '`mis 3d godot test game --script game/addons/gut/gut_cmdln.gd`', '`-d`', '`exitCode`'],
    4: ['`<godot> --path game --editor`', '`red.tscn`', '`application/run/main_scene`', '`mis 3d godot movie game --out "$T/win" --frames 3`', '`<godot> --path /private/tmp/mc15/game --write-movie $T/win/frame.png --quit-after 3`',
      '`"ok": true`', '`outputs`', '`frame00000000.png`', '`frame.wav`', '`--frames 3`', '`mis frames`', '`.png`', '`"animating": false`'],
    5: ['`--headless`', '`mkdir "$T/hl" && <godot> --headless --path game --write-movie "$T/hl/frame.png" --quit-after 3`'],
    6: ['`--scene`', '`mis 3d godot movie game --out "$T/scene" --scene game/blue.tscn --frames 3`', '`--scene res://blue.tscn`', '`--write-movie`'],
    7: ['`cp "$T/win/frame00000000.png" game/red.png`', '`echo game/.godot/ >> .gitignore && git add -A && git commit -m game`', '`git clone /tmp/mc15 /tmp/mc15c && cd /tmp/mc15c`', '`game/.godot/`',
      '`mis 3d godot test game --script game/tests/load.gd`', '`<godot> --headless --path game --import`', '`--import`', '`.godot/imported/`', '`--headless`'],
  };
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) for (const [n, ss] of Object.entries(spans)) for (const s of ss) assert.ok(step(t, n).includes(s), `${f} 15.${n}: ${s}`);
  for (const [n, e, k] of [[1, 'Plain tests: ', '평범한 테스트: '], [2, 'Script errors: ', '스크립트 오류: '], [3, 'GUT: ', 'GUT: '], [4, 'Movie with a window: ', '창을 띄운 movie: '],
    [5, 'With `--headless`, which `mis` never passes to a movie: ', '`mis`가 movie에 넘기지 않는 `--headless`로: '], [6, '`--scene` (Godot 4.5 or later): ', '`--scene`(Godot 4.5 이상): '], [7, 'A clone that was never imported: ', '한 번도 가져오지 않은 클론: ']]) {
    assert.ok(step(en, n).startsWith(`${n}. ${e}`), `en 15.${n}`); assert.ok(step(ko, n).startsWith(`${n}. ${k}`), `ko 15.${n}`);
  }
  // check 12's install sentence, for Godot and GUT (critic round 2 n6)
  assert.ok(sec(en).includes("Godot and GUT are installs (`brew install --cask godot`, or the download from godotengine.org; GUT 9.7.1, the release for Godot 4.7, copied into the project's `addons/gut/`), so install them only with the user's approval."), 'en 15: the install sentence');
  assert.ok(sec(ko).includes('Godot과 GUT는 설치가 필요하므로(`brew install --cask godot`, 또는 godotengine.org에서 내려받기. GUT는 Godot 4.7용 릴리스인 9.7.1을 프로젝트의 `addons/gut/`에 복사) 사용자가 승인한 경우에만 설치합니다.'), 'ko 15: the install sentence');
  // what the docs state, and each behavior they leave open written in the row
  for (const [n, e, k] of [
    [1, 'and exits 0 with `"ok": true`; its `stdout` shows `--level=2`, which `OS.get_cmdline_user_args()` returned, and holds the line `GODOT TESTS PASSED`.',
      '`"ok": true`와 함께 0으로 끝납니다. `stdout`에는 `OS.get_cmdline_user_args()`가 돌려준 `--level=2`가 보이고 `GODOT TESTS PASSED` 줄이 있습니다.'],
    [1, '`mis 3d godot test game --script game/tests/fail.gd` exits 1 with `"ok": false`, `"exitCode": 3` and `"reason": "Godot exited with 3"`, and has no such line.',
      '`mis 3d godot test game --script game/tests/fail.gd`는 `"ok": false`, `"exitCode": 3`, `"reason": "Godot exited with 3"`과 함께 1로 끝나고, 그런 줄이 없습니다.'],
    [1, 'These first runs may write files: write in the row whether they wrote a `game/.godot/` folder or other files in the project (`git status --short --ignored` lists them) and what they wrote outside it (the project\'s `user://` data folder, logs), before step 4\'s editor opens the project.',
      '이 첫 실행들은 파일을 쓸 수 있습니다. 프로젝트 안에 `game/.godot/` 폴더나 다른 파일을 썼는지(`git status --short --ignored`가 나열함), 프로젝트 밖(프로젝트의 `user://` 데이터 폴더, 로그)에 무엇을 썼는지를 단계 4의 에디터가 프로젝트를 열기 전에 표의 행에 적습니다.'],
    [2, 'The docs say neither which code Godot exits with nor whether it stops: write in the row each run\'s `exitCode` and `reason` (`"reason": "timed out after 20 s"` with `"exitCode": null` when Godot did not stop), and that neither waited at a `debug>` prompt (`mis` passes no `-d`).',
      '문서는 Godot이 어떤 코드로 끝나는지도, 멈추는지도 말하지 않으므로, 실행마다 `exitCode`와 `reason`(Godot이 멈추지 않았으면 `"reason": "timed out after 20 s"`와 `"exitCode": null`), 그리고 어느 실행도 `debug>` 프롬프트에서 기다리지 않았는지(`mis`는 `-d`를 넘기지 않음)를 표의 행에 적습니다.'],
    [2, 'prints the working directory Godot uses after `--path`: write in the row whether it is the caller\'s directory (`/private/tmp/mc15`) or the project.',
      '`--path` 뒤에 Godot이 쓰는 작업 디렉터리를 출력합니다. 그것이 호출한 디렉터리(`/private/tmp/mc15`)인지 프로젝트인지 표의 행에 적습니다.'],
    [3, 'runs GUT headless and without the `-d` that GUT\'s own command line has: write in the row whether GUT ran the tests and ended by itself, its `exitCode` with the failing test (GUT\'s docs: 1 when a test fails) and without it (0), and its `exitCode` after a script error in a test, which GUT\'s docs leave open.',
      'GUT를 창 없이, GUT 자신의 명령줄에 있는 `-d` 없이 실행합니다. GUT가 테스트를 실행하고 스스로 끝났는지, 실패하는 테스트가 있을 때(GUT 문서: 테스트가 실패하면 1)와 없을 때(0)의 `exitCode`, 그리고 GUT 문서가 답하지 않는, 테스트 안의 스크립트 오류 뒤의 `exitCode`를 표의 행에 적습니다.'],
    [4, 'a window opens, and `mis` exits 0 with `"ok": true` and `outputs` listing red frames from `frame00000000.png` on, and `frame.wav`. Write in the row how many frames it wrote for `--frames 3` (recording starts once the splash screen is finished). `mis frames` on the first and the last `.png` of `outputs` gives `"animating": false`, as the scene is still: write in the row what it printed.',
      '창이 열리고, `mis`는 `"ok": true`와 함께 0으로 끝나며 `outputs`에는 `frame00000000.png`부터의 빨간 프레임과 `frame.wav`가 있습니다. `--frames 3`에 몇 장을 썼는지 표의 행에 적습니다(녹화는 스플래시 화면이 끝나면 시작함). `outputs`의 첫 번째와 마지막 `.png`로 실행한 `mis frames`는 장면이 멈춰 있으므로 `"animating": false`를 냅니다. 출력한 내용을 표의 행에 적습니다.'],
    [5, 'Write in the row what it wrote, compared with step 4: the same files, other files or none, and whether its frames are red.', '무엇을 썼는지 단계 4와 비교해 표의 행에 적습니다: 같은 파일인지, 다른 파일인지, 없는지, 그리고 프레임이 빨간지.'],
    [6, 'No doc example puts `--scene` with `--write-movie`: write in the row whether the frames are blue (the scene named) or red (the main scene).',
      '`--scene`과 `--write-movie`를 함께 쓴 문서 예시는 없으므로, 프레임이 파란지(지정한 장면) 빨간지(메인 장면) 표의 행에 적습니다.'],
    // docs-check A7: --import imports and quits, keeping the imports in .godot/imported/; with --headless it is an inference (critic round 1 m5)
    [7, 'the docs do not say what Godot does with a project that was never imported, so write in the row what this run did. Then run `<godot> --headless --path game --import` (Godot 4.3 or later): the docs say `--import` waits for the resources to be imported and quits, keeping them in `.godot/imported/`, but not how it runs with `--headless`, so write in the row whether it quit by itself, what `game/.godot/` holds afterwards and what the same test does now.',
      '한 번도 가져오지 않은 프로젝트를 Godot이 어떻게 다루는지 문서에 없으므로 이 실행이 한 일을 표의 행에 적습니다. 그다음 `<godot> --headless --path game --import`(Godot 4.3 이상)를 실행합니다. 문서는 `--import`가 리소스를 가져올 때까지 기다린 뒤 끝나고 가져온 리소스를 `.godot/imported/`에 둔다고 하지만 `--headless`와 함께일 때는 말하지 않으므로, 스스로 끝났는지, 그 뒤 `game/.godot/`에 무엇이 있는지, 같은 테스트가 이제 어떻게 되는지 표의 행에 적습니다.'],
  ]) { assert.ok(step(en, n).includes(e), `en 15.${n}: ${e}`); assert.ok(step(ko, n).includes(k), `ko 15.${n}: ${k}`); }
  assert.match(sec(en), /^Pass: 1 to 7 behave as described with the tools at hand, and the row holds what each step says to write; the row names each step that could not be checked\.$/m);
  assert.match(sec(ko), /^통과: 갖춘 도구로 1부터 7까지가 설명대로 동작하고 각 단계가 적으라는 것이 표의 행에 있으며, 점검하지 못한 단계는 표의 행에 적습니다\.$/m);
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

// G4 (run 20261202-1705-e7f4): Before, the 3D checks named only mis 3d inspect and mis 3d assets for the model; now they quote the AR
// sentence of qa-3d-model's how as T3 built it (mis 3d inspect --arkit and mis 3d ar in a tier 5 plan), and AR placement and AR frame rate
// on real devices are manual checks 13 and 14, which report section 6 of a tier 5 plan lists in T3's words.
test('docs/reference (en, ko): the 3D checks name mis 3d inspect --arkit and mis 3d ar for a tier 5 (AR) plan, and AR placement and frame rate as manual checks 13 and 14 with the report line', () => {
  const REPORT = '"실기기의 AR 배치와 AR 프레임 속도: BLOCKED (tier 5 계획) — mis로는 검사할 수 없어 수동 점검 13과 14(`docs/manual-checks.md`)로 확인; 판정에는 반영되지 않음"';
  assertContract(reference3d(), ['checks'], { checks: ['`qa-3d-model`', '`how`', '`mis 3d inspect --arkit <file>`', '`mis 3d ar`', '`docs/manual-checks.md`'] }, [
    ['checks', 'For `qa-3d-model` the `how` adds "in a tier 5 (AR) plan, every .usdz the app ships also passes `mis 3d inspect --arkit <file>`, and `mis 3d ar` passes when the app has a model-viewer, a Quick Look link or a Scene Viewer intent";',
      '`qa-3d-model`의 `how`는 "tier 5(AR) 계획이면 앱이 내보내는 모든 .usdz가 `mis 3d inspect --arkit <file>`도 통과하고, 앱에 model-viewer, Quick Look 링크, Scene Viewer 인텐트가 있으면 `mis 3d ar`도 통과한다"는 문장을 덧붙입니다.'],
    ['checks', `AR placement and AR frame rate on real devices are checks 13 and 14 of the [manual checks](manual-checks.md), which report section 6 of a tier 5 plan lists as not counted (${REPORT}).`,
      `실기기의 AR 배치와 AR 프레임 속도는 [수동 확인](manual-checks.ko.md)의 점검 13과 14이며, tier 5 계획의 보고서 6절은 이를 판정에 넣지 않는 항목으로 적습니다(${REPORT}).`],
  ]);
});

// G5 (run 20261203-1246-c1a3): Before, the 3D checks named only the project's fixed-timestep tests for the game, and the Design bullet's still
// frame held for every 3D scene; now the 3D checks quote qa-3d-game's how as T2 built it (qa.mjs, pinned by mis-qa.test.mjs's GAME) with
// qa-3d-motion's game sentence in short, and the Design bullet's still frame carries the game exception in T3's words (its condition and its
// three parts). Each holds the same code spans in both languages; the Design bullet as a whole does not, since its mis design examples are
// translated, so only the inserted clause is compared.
test('docs/reference (en, ko): the 3D checks quote qa-3d-game\'s how with mis 3d godot test and its GODOT TESTS PASSED line, and the Design bullet\'s still frame carries the game exception', () => {
  const HOW = ["the project's fixed-timestep tests (physics and rules stepped at a fixed time step, without a window) pass: on the web, the project's test runner steps the simulation module (`step(state, input, dt)`, no renderer) at a fixed `dt` such as 1/60; a Godot project runs its test script with `mis 3d godot test <project> --script <test.gd> --timeout 300` (below the check's 600 s, so a run that hangs still leaves the JSON) and passes only when the JSON's `ok` is true and a line of its `stdout` equals `GODOT TESTS PASSED` (the docs leave the exit code after a script error open); that test script is a plain one that `extends SceneTree`, never a GUT or gdUnit4 run, which print no such line",
    '프로젝트의 고정 시간 간격 테스트(물리와 규칙을 창 없이 고정 시간 간격으로 진행)가 통과한다. 웹에서는 프로젝트의 테스트 러너가 시뮬레이션 모듈(`step(state, input, dt)`, 렌더러 없음)을 1/60 같은 고정 `dt`로 진행하고, Godot 프로젝트는 `mis 3d godot test <project> --script <test.gd> --timeout 300`으로 테스트 스크립트를 실행해(check의 600초보다 짧으므로 멈춘 실행에서도 JSON이 남음) JSON의 `ok`가 true이고 `stdout`의 한 줄이 `GODOT TESTS PASSED`와 같을 때만 통과한다(스크립트 오류 뒤의 종료 코드는 문서에 없음). 그 테스트 스크립트는 `extends SceneTree`인 평범한 스크립트이며, 그런 줄을 출력하지 않는 GUT나 gdUnit4 실행이 아니다'];
  assertContract(reference3d(), ['checks'], { checks: ['`qa-3d-game`', '`how`', '`step(state, input, dt)`', '`dt`', '`mis 3d godot test <project> --script <test.gd> --timeout 300`', '`ok`', '`stdout`', '`GODOT TESTS PASSED`', '`extends SceneTree`',
    '`qa-3d-motion`', '`mis 3d godot movie`', '`mis frames`'] }, [
    ['checks', `For \`qa-3d-game\` the \`how\` says "${HOW[0]}", and \`qa-3d-motion\`'s adds the game exception of **Design** below, with \`mis 3d godot movie\` and \`mis frames\` for a Godot game's menus and idle screens.`,
      `\`qa-3d-game\`의 \`how\`는 "${HOW[1]}"라고 적고, \`qa-3d-motion\`의 것에는 아래 **디자인**의 게임 예외가 붙어 Godot 게임의 메뉴와 대기 화면은 \`mis 3d godot movie\`와 \`mis frames\`로 검사합니다.`],
  ]);
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8')), line = (t, start) => t.split('\n').find((l) => l.startsWith(start)) ?? '';
  // T3-report.md: the condition and the three parts of designer.md's exception, as in agents/designer.md:17
  const EXC = ['(in a game, a plan whose `checks` mark `qa-3d-game` run, on its menus and idle screens only: its play screen keeps moving, with shake, the automatic camera and flashes off)',
    '(게임, 곧 `checks`가 `qa-3d-game`을 run으로 표시한 계획에서는 메뉴와 대기 화면에서만. 플레이 화면은 흔들림, 자동 카메라, 번쩍임을 끈 채 계속 움직임)'];
  assert.ok(line(ref, '- **Design:** ').includes(`a still frame when the platform's reduced-motion setting is on ${EXC[0]}, a fallback without 3D.`), 'en: the still frame carries the game exception');
  assert.ok(line(refKo, '- **디자인:** ').includes(`플랫폼의 모션 줄이기 설정이 켜졌을 때의 정지 화면${EXC[1]}, 3D를 쓸 수 없을 때의 대체 화면.`), 'ko: the still frame carries the game exception');
  assert.deepEqual(codeSpans(EXC[1]), codeSpans(EXC[0]), 'the game exception: the same code spans in both languages');
});

// T2: the amend path back to approval with its rules, and the guard-scope known limit next to it (constraint 2, item Q11); each
// no-waiting sentence gains the amended-plan exception: step 4 (:19), the unattended runs (:20, with critic round 2 note 11: with plan
// approval and the guard both off mis approve plan asks nothing, recorded guardOff) and the loop (:58, T5), all kept word for word.
// G41 (run 20261202-0757-da3c, run K item Q18): Before, PARTIAL lasted until a plan approval recorded the current plan; now until mis
// approve plan approves the amended plan, whatever was approved before the amend; and the second setting is questions.
test('docs/reference (en, ko): amending a running plan (back to approval, kept tasks, PARTIAL until mis approve plan, no lowering to quick, reviews under the amended plan, the guard-scope known limit) and the amended-plan exception after each no-waiting sentence', () => {
  assertContract(reference3d(), ['amend', 'approval', 'unattended', 'loop'], {
    amend: [...spansOf('id title acceptance files dependsOn'), '`mis plan set`', '`this is the current plan (same planHash): nothing changed`', '`amended: true`', '`mis approve plan`', '`mis mode set quick`',
      '`plan changed after approval: mis approve plan`', '`an approved run cannot be lowered to quick`', '`an approved run cannot be lowered below full`', '`이전 계획 기준(무효)`'],
    unattended: ['`plan approval required before execution`', '`guardOff`', '`Unattended: the plan was amended during the run, so the approval is no longer recorded automatically (mis approve plan)`'],
  }, [
    ['amend', '`mis plan set` also works in EXECUTING and VERIFYING (REPORTED, BLOCKED and CANCELLED still refuse), where it amends the plan',
      '`mis plan set`은 EXECUTING과 VERIFYING에서도 동작하며(REPORTED, BLOCKED, CANCELLED는 여전히 거부), 이때는 계획을 고칩니다'],
    ['amend', 'keeps its status and attempts, a new or changed task starts as TODO', '상태와 시도 횟수를 유지하고, 새 작업이나 바뀐 작업은 TODO로 시작하며'],
    ['amend', 'the run goes back to AWAITING_APPROVAL', 'run은 AWAITING_APPROVAL로 돌아갑니다'],
    ['amend', 'until `mis approve plan` approves the amended plan (an approval recorded before the amend does not count, also when the plan is set back to it or the run is cancelled), `mis verdict`, `mis report` and `mis ship` say PARTIAL (`plan changed after approval: mis approve plan`)',
      '`mis approve plan`이 고친 계획을 승인하기 전까지 `mis verdict`, `mis report`, `mis ship`은 PARTIAL입니다(`plan changed after approval: mis approve plan`). 고치기 전에 기록한 승인은 인정되지 않으며, 계획을 그 승인 때의 계획으로 되돌리거나 run을 취소해도 마찬가지입니다.'],
    ['amend', 'then counts only when it was recorded under the current plan, so the amended criteria get reviewed', '현재 계획에서 기록한 것만 인정되므로 고친 기준도 리뷰를 받습니다'],
    ['amend', '`mis mode set quick` is refused in a run that was approved or amended (`an approved run cannot be lowered to quick`)', '승인받았거나 고친 run에서는 `mis mode set quick`이 거부되고(`an approved run cannot be lowered to quick`)'],
    // X7 (run 20261207-1645-6974): Before, only quick was refused; now no mode below the approved one, and going back to it stays allowed
    ['amend', 'and no mode below the one the plan was approved in is accepted (`an approved run cannot be lowered below full`); raising the mode stays allowed, and so does going back to the approved mode.',
      '계획을 승인받은 모드보다 낮은 모드도 받지 않습니다(`an approved run cannot be lowered below full`). 모드를 올리는 것과 승인받은 모드로 돌아가는 것은 여전히 허용됩니다.'],
    ['amend', 'Known limit: with the guard on, an amend widens the guard\'s file scope at once, because the guard reads the current plan, so edits to the amended plan\'s new files do not ask before the re-approval; the verdict stays PARTIAL until `mis approve plan`.',
      '알려진 한계: guard가 켜져 있으면 guard가 현재 계획을 읽기 때문에 고치는 즉시 guard의 파일 범위가 넓어지므로, 고친 계획에 새로 들어간 파일은 다시 승인받기 전에도 묻지 않고 고칠 수 있습니다. 판정은 `mis approve plan` 전까지 PARTIAL로 남습니다.'],
    ['approval', 'as before. The one exception is an amended plan (`mis plan set` during execution, see **Amending a running plan**), which goes back to approval once.',
      '전처럼 `mis approve continue`로 풉니다. 예외는 고친 계획(실행 중의 `mis plan set`, **실행 중인 계획 고치기** 참고) 하나뿐이며, 이 계획은 승인 단계로 한 번 돌아갑니다.'],
    ['unattended', 'until then it refuses with the failing gate\'s message. Exception: an amended plan (`mis plan set` during execution, see **Amending a running plan**) goes back to approval once, and an unattended run does not record that approval itself',
      '그전에는 통과하지 못한 게이트의 메시지로 거부합니다. 예외: 고친 계획(실행 중의 `mis plan set`, **실행 중인 계획 고치기** 참고)은 승인 단계로 한 번 돌아가며, 무인 실행은 그 승인을 스스로 기록하지 않습니다.'],
    ['unattended', 'only with questions and the guard both off does it ask nothing, recorded with no guard question (`guardOff`)', '질문 설정과 guard가 모두 꺼져 있을 때만 묻지 않고 guard 질문 없이 기록됩니다(`guardOff`)'],
    ['loop', 'it records its own approval. Exception: once its plan is amended (`mis plan set` during execution) it does not record that approval itself, so at plan approval the loop treats it as an attended run.',
      '계획 승인에서 기다리지 않습니다. 예외: 계획을 고친 뒤(실행 중의 `mis plan set`)에는 그 승인을 스스로 기록하지 않으므로, 계획 승인 단계에서 루프는 이 run을 사용자가 있는 run처럼 다룹니다.'],
  ]);
});

// G41 (run 20261202-0757-da3c): Before, plan approval was the one question, on by default, and no doc listed the other points that ask;
// now questions is off by default (T1's names and texts), report section 8 lists the agent's decisions in every run (T2's strings), the
// check reminder waits while a task is open (T3), the loop limits are settings (T4), the plugin approves its own safe mis commands at the
// permission prompt, with what they run and what keeps the dialog (T5), and the reference lists every point that still asks with when it
// applies (always, with questions on, with the guard on). Each part holds the same code spans in both languages; T4's strings are quoted
// as built (the CONFIG_KEYS docs, the refusal, the pause message and the loop file's stallLimit).
function g41Reference(f, [questions, mis, stop, report, asks, guard, loop, config, readonly]) {
  const t = readFileSync(join(ROOT, f), 'utf8'), line = (start) => t.split('\n').find((l) => l.startsWith(start)) ?? '';
  const block = (start) => { const i = t.indexOf(`\n${start}`); return i < 0 ? '' : t.slice(i + 1, t.indexOf('\n- ', i + 1)); }; // the bullet and its sub-bullets
  const i = t.indexOf(`\n## ${asks}\n`);
  return { questions: line(questions), mis: block(mis), stop: line(stop), report: line(report), asks: i < 0 ? '' : t.slice(i + 1, t.indexOf('\n## ', i + 1)), guard: line(guard), loop: line(loop), config: line(config),
    readonly: line(readonly) };
}
test('docs/reference (en, ko): the questions setting with its old planApproval values and doctor texts, the plugin\'s own mis commands approved at the prompt with what they run and what keeps the dialog, the check reminder, the loop settings, section 8 in every run, and every point that still asks with when it applies', () => {
  const parts = [g41Reference('docs/reference.md', ['- **Questions (off by default):** ', '- **`mis` commands without prompts:** ', '- **Stop checks:** ', '7. **Report.** ', 'What still asks', '- **Guard (off by default):** ', '- **Persistent loop:** ', '- `mis config get [key]`', '- **Read-only Bash without prompts:** ']),
    g41Reference('docs/reference.ko.md', ['- **질문 설정(기본값은 꺼짐):** ', '- **묻지 않는 `mis` 명령:** ', '- **종료 전 점검:** ', '7. **보고.** ', '아직 묻는 것', '- **guard(기본값은 꺼짐):** ', '- **지속 루프:** ', '- `mis config get [key]`', '- **묻지 않는 읽기 전용 Bash:** '])];
  assertContract(parts, ['questions', 'mis', 'stop', 'report', 'asks', 'guard', 'loop', 'config', 'readonly'], {
    readonly: ['`permissions.ask`', '`mis`', '`dontAsk`'],
    loop: ['`mis loop start --max N`', '`loop.max`', '`loop.stallLimit`', '`stallLimit`', '`mis loop status`', '`Make It Ship loop paused: no progress after <n> continues …`', '`mis config set`'],
    config: ['`questions`', '`planApproval`', '`loop.max`', '`loop.stallLimit`', '`mis config: invalid value for loop.max: 0 (…)`',
      '`a positive whole number (default 20): the continues a persistent loop gets before it stops, read by mis loop start (its --max N overrides it for that loop)`',
      '`a positive whole number (default 3): the continues in a row without progress after which a persistent loop pauses, read by mis loop start`'],
    questions: ['`questions`', '`mis setup questions on|off`', '`mis config set questions on|off`', '`mis setup questions`', '`mis config get questions`', '`mis interview add`', '`mis interview resolve`', '`mis decision add`',
      '`mis note dep`', '`mis approve plan`', '`mis approve config`', '`"planApproval": "off"`', '`"planApproval": "on"`', '`mis setup plan-approval on|off`', '`mis config set planApproval on|off`',
      '`off (the default): where a phase would ask, the agent takes the recommended default and records it, and mis approve plan runs with no question while the guard is off; what leaves the machine or is hard to undo is still asked; mis setup questions on turns it on`',
      '`on: the agent asks you where a phase says to ask, and mis approve plan asks even with the guard off; mis setup questions off turns it off`',
      '`on, because questions is "OFF" in <path> and only "on" and "off" count; mis setup questions on|off sets it`',
      '`Guard: off (approvals are recorded with no guard question; mis setup guard on turns it on); questions: off (mis setup questions on turns it on)`'],
    mis: [...spansOf('status verdict report check task note start resume doctor version help bench ship node --unattended --fix - configHash qa-*'), '`review add`', '`plan set`', '`plan check`', '`mode set`',
      '`interview add`', '`interview resolve`', '`decision add`', '`decision search`', '`goal list`', '`goal add`', '`goal done`', '`loop status`', '`qa detect`', '`parallel plan`', '`learn list`', '`learn search`',
      '`worktree add`', '`worktree merge`', '`node "<path>/scripts/mis.mjs" <subcommand> …`', '`scripts/mis.mjs`', "`<<'MIS'`", '`start --input`', '`--plan <path>`', '`--plan=<path>`',
      '`mis approve plan`', '`mis approve config`', '`mis init --write`', '`approve continue`', '`approve proposal`', '`config set`', '`config get`', '`loop start`', '`loop cancel`', '`learn add`', '`learn distill`',
      '`decision supersede`', '`layout write`', '`; & | < > $ \\ ( ) { } ~ * ? [ ] # ^`', '`=`', '`==`', '`_`', '`CLAUDE_PROJECT_DIR`',
      ...spansOf('setup launch cancel block browse deploy canary team tty detach wait design gbrain ask ccg pair-agent ios android daemon mint telemetry research autoresearch 3d upgrade uninstall mcp-setup skill redact'),
      '`mis worktree add|merge`', '`post-checkout`', '`post-merge`', '`core.hooksPath`', '`.husky`', '`acceptEdits`', '`curl`', '`wget`', '`nc`', '`Bash(node "<path>/mis.mjs" check:*)`', '`dangerouslyDisableSandbox`',
      '`/Library/Application Support/ClaudeCode/managed-settings.json`', '`/etc/claude-code/managed-settings.json`', '`managed-settings.d`', '`Bash(node * check *)`', '`dontAsk`',
      '`node_modules/.bin/node`', '`claude -p`', '`--plugin-dir`'],
    report: ['`묻는 대신 에이전트가 정한 결정:`', '`mis decision add`', '`"source": "approval-gate"`', '`decisions.jsonl`', '`확인 창 없이 기록된 설정 승인`', '`configHash`',
      '`가드가 꺼져 있어 원격 push·PR·배포 전에 확인 창이 뜨지 않는다`'],
    asks: ['`git reset --hard`', '`git clean -f`', '`git checkout .`', '`mis approve plan`', '`mis start --unattended`', '`claude -p`', '`mis setup --write`', '`mis setup team --write`', '`mis setup routing --write`',
      '`mis doctor --fix`', '`mis mcp-setup add --write`', '`mis upgrade --yes`', '`mis uninstall --yes`', '`mis skill trust`', '`mis approve proposal <id>`', '`mis browse handoff`', '`mis browse resume`',
      '`cookie-import-browser`', '`/make-it-ship:deploy`', '`mis deploy setup --write`', '`mis approve continue <id>`', '`loop.max`', '`loop.stallLimit`', '`mis block`',
      // G41 fix round (spec review F2, notes 2 and 5): the skill scopes by when they ask, and pair-agent among what leaves the machine
      '`/make-it-ship:skill`', '`/make-it-ship:skillify`', '`/make-it-ship:pair-agent`'],
  }, [
    // the setting: what off means, the three choices that are not picks, on, the old planApproval values (T1, item Q9)
    ['questions', 'Off, the agent never waits for an answer: where a phase would ask, offer or let you pick, it takes the recommended option (reversible, nothing lost, the smallest change, the more restrictive choice where access or data exposure is unclear, never wider than your request), records it',
      '꺼져 있으면 에이전트는 답을 기다리지 않습니다: 단계가 묻거나 제안하거나 고르게 할 자리에서 권장 선택지(되돌릴 수 있고, 잃는 것이 없고, 가장 작은 변경이며, 접근이나 데이터 노출이 불분명하면 더 제한적인 쪽이고, 요청보다 넓지 않은 것)를 골라 기록하고'],
    // T6's Questions rule (T6-report.md section 5): the install rule, the one-line choice outside a run, the three choices that are not picks
    ['questions', 'an install, only one the task cannot do without, also with `mis note dep`', '설치는 작업에 꼭 필요한 것만 하고 `mis note dep`도'],
    ['questions', 'outside a run the agent says the choice in one line of its reply instead and nothing is recorded', 'run 밖에서는 아무것도 기록하지 않고 답변 한 줄로 그 선택을 밝히며'],
    ['questions', 'Three choices are not picks even then: a `.make-it-ship.json` change is approved (`mis approve config`) only when it adds a check or you asked for it, and a change that removes a required check or changes a required check\'s `argv` or timeout is reverted and recorded with `mis decision add`; a BLOCKING finding of the critic or the product reviewer left after 3 rounds is met by applying the reviewer\'s own fix (the more restrictive choice) and reviewing again, or by `mis block` with the disagreement; and at the retry limit the agent does not run `mis approve continue` (the report lists the failed task).',
      '이때도 세 가지는 고르는 문제가 아닙니다: `.make-it-ship.json` 변경은 check를 더하거나 사용자가 요청했을 때만 승인하고(`mis approve config`), 필수 check를 빼거나 필수 check의 `argv`나 시간 제한을 바꾸는 변경은 되돌린 뒤 `mis decision add`로 기록합니다. 3라운드 뒤에도 남은 critic이나 product 리뷰어의 BLOCKING 지적에는 리뷰어 자신의 수정안(더 제한적인 쪽)을 적용하고 다시 리뷰하거나, 이견을 적어 `mis block`을 합니다. 재시도 한도에서 에이전트는 `mis approve continue`를 실행하지 않습니다(보고서가 실패한 작업을 적음).'],
    ['questions', 'On, the agent asks where each phase says to ask, one question at a time', '켜져 있으면 에이전트는 단계마다 묻게 된 자리에서 한 번에 하나씩 묻고'],
    ['questions', 'Without `questions` the `planApproval` an earlier version wrote still counts (`"planApproval": "off"` as off, `"planApproval": "on"` as on), and nothing rewrites the file',
      '`questions`가 없으면 이전 버전이 쓴 `planApproval`이 그대로 인정되고(`"planApproval": "off"`는 꺼짐, `"planApproval": "on"`은 켜짐) 아무것도 이 파일을 다시 쓰지 않으며'],
    ['questions', '`mis doctor` shows it as the `questions` check: ', '`mis doctor`는 이를 `questions` 점검으로 보여 줍니다: '],
    // the plugin's own mis commands: the form, the configHash cost, the conditional approvals and the security sentences (critic rounds 1-4)
    // T5 (T5-report.md sections 4-6): the exact form, the in-repository symlink, glob characters in a single-quoted file argument, the
    // excluded words, dontAsk, and the limits (the drop-in folder, a * in the middle of a rule, the shell snapshot's PATH)
    ['mis', 'in one form only: a single command `node "<path>/scripts/mis.mjs" <subcommand> …`', '허용하는 형식은 하나뿐입니다: 명령 하나 `node "<path>/scripts/mis.mjs" <subcommand> …`'],
    // G41 fix round: the path is absolute (security review F1, Q20); double-quoted spans are plain text (quality review M3a, Q16); ^ and ==
    // (Q20, quality review N6); resume takes only a run id (security review F2); later checks in that run (security open question 1)
    ['mis', 'exactly `node`, one space and the path, an absolute path, bare or double-quoted, whose real path (symlinks followed) is this plugin\'s own `scripts/mis.mjs`; a relative path or a node option there gets the dialog. A symlink in the repository to it, named by its absolute path, is approved, while a planted `mis.mjs`, a symlink that leads elsewhere or another copy is not.',
      '정확히 `node`, 공백 하나, 경로 순서이고, 경로는 절대 경로를 따옴표 없이 또는 큰따옴표로 쓰며 실제 경로(심볼릭 링크 해석 후)가 이 플러그인 자신의 `scripts/mis.mjs`여야 합니다. 그 자리에 상대 경로나 node 옵션이 오면 확인 창이 뜹니다. 저장소 안에서 그 파일을 가리키는 심볼릭 링크는 절대 경로로 쓰면 허용하지만, 심어 둔 `mis.mjs`, 다른 곳을 가리키는 심볼릭 링크, 다른 사본은 허용하지 않습니다.'],
    ['mis', 'Outside quoted spans none of `; & | < > $ \\ ( ) { } ~ * ? [ ] # ^`, a backtick, a carriage return, NUL, a word starting with `=` (an empty quoted span before it counts as nothing, as in `""=ls`), or `==` anywhere may appear, and a double-quoted span holds no `$`, backtick, backslash or `\'`: inside double quotes the shell treats only those as special, so other punctuation there is plain text.',
      '따옴표로 감싼 부분 밖에는 `; & | < > $ \\ ( ) { } ~ * ? [ ] # ^`, 백틱, 캐리지 리턴, NUL, `=`로 시작하는 단어(`""=ls`처럼 그 앞의 빈 따옴표는 없는 것으로 봅니다), 어디에든 `==`가 없어야 하고, 큰따옴표로 감싼 부분에는 `$`, 백틱, 백슬래시, `\'`가 없어야 합니다. 큰따옴표 안에서 셸이 특별하게 다루는 것은 이것뿐이므로 그 밖의 문장 부호는 그냥 글자입니다.'],
    ['mis', '`<<\'MIS\'` (a name of letters, digits and `_` that does not start with a digit)', '`<<\'MIS\'`(이름은 영문자, 숫자, `_`로 쓰고 숫자로 시작하지 않음)'],
    ['mis', '`resume` (alone or with a run id)', '`resume`(단독으로 또는 run id 하나와 함께)'],
    ['mis', 'So a call through the shell function `mis() { … }`, which the run skill also allows, gets the dialog; only the command typed in full is approved.',
      '그래서 run 스킬이 함께 허용하는 셸 함수 `mis() { … }`를 거친 호출에는 확인 창이 뜨고, 명령을 끝까지 그대로 쓴 것만 허용합니다.'],
    ['mis', 'every later word of `plan set`, `plan check`, `interview add`, `decision add`, `review add` and `note` (after its kind; `note dep` takes text) is checked the same way, so single-quoted JSON holding `*`, `?`, `[` or `]` gets the dialog, and the heredoc takes the same JSON.',
      '`plan set`, `plan check`, `interview add`, `decision add`, `review add`, `note`(종류 다음부터. `note dep`은 글을 받음)는 뒤따르는 모든 단어를 같은 방식으로 검사하므로, `*`, `?`, `[`, `]`가 든 작은따옴표 JSON에는 확인 창이 뜨고, 같은 JSON을 heredoc으로 넘기면 됩니다.'],
    ['mis', '`mis check` and `mis bench` are approved only while a run is active (not REPORTED, BLOCKED or CANCELLED) and `.make-it-ship.json` still has the `configHash` the run recorded at `mis start`: after any change, a config approval included (for example a new `qa-*` check), later checks in that run show the dialog again (a new run records the hash it starts with).',
      '`mis check`와 `mis bench`는 run이 진행 중이고(REPORTED, BLOCKED, CANCELLED가 아님) `.make-it-ship.json`이 run이 `mis start` 때 기록한 `configHash` 그대로일 때만 허용합니다. 설정 승인을 포함해 무엇이든 바뀐 뒤에는(예: 새 `qa-*` check) 그 run에서 이후의 check에 다시 확인 창이 뜹니다(새 run은 시작할 때의 해시를 기록함).'],
    ['mis', '`mis approve plan`, `mis approve config` and `mis init --write` are approved only while questions and the guard are both off', '`mis approve plan`, `mis approve config`, `mis init --write`는 질문 설정과 guard가 모두 꺼져 있을 때만 허용합니다'],
    ['mis', '`mis check`, `mis bench` and `mis worktree add|merge` run the project\'s own code without a dialog: the configured checks with the tests and scripts they call, including code the agent just changed, and the repository\'s git hooks (`post-checkout`, `post-merge`, a `core.hooksPath` such as `.husky`). So in `acceptEdits` mode an edit followed by one of them runs that code with no prompt.',
      '`mis check`, `mis bench`, `mis worktree add|merge`는 프로젝트 자체 코드를 확인 창 없이 실행합니다: 설정된 check와 그것이 부르는 테스트와 스크립트(에이전트가 방금 고친 코드 포함), 그리고 저장소의 git 훅(`post-checkout`, `post-merge`, `.husky` 같은 `core.hooksPath`). 그래서 `acceptEdits` 모드에서는 편집한 뒤 이 중 하나를 실행하면 그 코드가 프롬프트 없이 돕니다.'],
    ['mis', 'In a repository whose committed `.make-it-ship.json` you do not trust, the first `mis check` runs its commands without a dialog, and the guard does not classify every command that sends data out, such as `curl`, `wget` or `nc`.',
      '커밋된 `.make-it-ship.json`을 믿을 수 없는 저장소에서는 첫 `mis check`가 그 명령을 확인 창 없이 실행하며, guard는 `curl`, `wget`, `nc`처럼 데이터를 밖으로 보내는 명령을 모두 가려내지는 못합니다.'],
    ['mis', 'A permissions ask rule written for the command as typed, for example `Bash(node "<path>/mis.mjs" check:*)`, keeps the dialog.', '입력한 그대로의 명령에 맞춰 쓴 권한 ask 규칙, 예를 들어 `Bash(node "<path>/mis.mjs" check:*)`가 있으면 확인 창이 뜹니다.'],
    ['mis', 'Ask rules delivered another way (a macOS configuration profile, the Windows registry, server-managed settings) are not seen by the hook.', '다른 경로로 전달되는 ask 규칙(macOS 구성 프로필, Windows 레지스트리, 서버 관리 설정)은 훅이 보지 못합니다.'],
    // G41 fix round (security open question 2): Bash(npm run *) ends in *, so the hook matches it. X11 (run 20261207-1645-6974): Before, a
    // rule with a * in the middle such as Bash(node * check *) was not read; now each * stands for any text, so that rule keeps the dialog
    ['mis', 'Nor are the rules in the `managed-settings.d` drop-in folder. The hook matches a bare `Bash` and a rule naming the whole command, where each `*` stands for any text and a final `:*` counts as `*`, so `Bash(node * check *)` keeps the dialog for `mis check`.',
      '`managed-settings.d` 드롭인 폴더의 규칙도 보지 못합니다. 훅은 `Bash` 하나와 명령 전체를 적은 규칙을 맞춰 보며, 규칙의 `*`는 어떤 글이든 대신하고 끝의 `:*`는 `*`로 읽으므로 `Bash(node * check *)`가 있으면 `mis check`에 확인 창이 뜹니다.'],
    // G41 fix round (security review F3): the project Claude Code was started in
    ['mis', 'the git top level\'s too when you work in a subdirectory, and those of the project Claude Code was started in, `CLAUDE_PROJECT_DIR`, when you work in another repository such as a submodule',
      '하위 디렉터리에서 작업하면 git 최상위의 것도, 서브모듈처럼 다른 저장소에서 작업하면 Claude Code를 시작한 프로젝트 `CLAUDE_PROJECT_DIR`의 것도'],
    ['mis', 'The auto-approval never covers a request to leave the sandbox (`dangerouslyDisableSandbox`), plan mode, auto mode or `dontAsk` mode, nor a permission mode it does not know; plain read-only Bash is not approved there either.',
      '자동 허용은 샌드박스를 벗어나려는 요청(`dangerouslyDisableSandbox`), plan 모드, auto 모드, `dontAsk` 모드, 훅이 모르는 권한 모드에는 적용되지 않으며, 이때는 단순 읽기 전용 Bash도 허용하지 않습니다.'],
    ['mis', 'The hook sees Claude Code\'s own PATH, not one set later in a shell profile (the Bash tool runs commands in a shell snapshot with its own PATH)', '훅은 Claude Code 자신의 PATH를 보며, 나중에 셸 프로필에서 설정한 PATH는 보지 못합니다(Bash 도구는 자기 PATH를 지닌 셸 스냅숏에서 명령을 실행함)'],
    // G41 fix round (security review F3): the project Claude Code was started in counts for read-only commands too
    ['readonly', 'no `permissions.ask` rule covers it (yours, the repository root\'s when you work in a subdirectory, those of the project Claude Code was started in when you work in another repository, or the managed settings file\'s, as for the `mis` commands below)',
      '`permissions.ask` 규칙(사용자의 것, 하위 디렉터리에서 작업할 때 저장소 최상위의 것, 다른 저장소에서 작업할 때 Claude Code를 시작한 프로젝트의 것, 관리형 설정 파일의 것. 아래 `mis` 명령과 같음)에 걸리지 않으며'],
    ['readonly', 'and so do a request to leave the sandbox and the plan, auto and `dontAsk` modes.', '샌드박스를 벗어나려는 요청과 plan, auto, `dontAsk` 모드도 마찬가지입니다.'],
    // B1 r5 (run 20261207-1645-6974, review round 5): Before, the line named find without -exec and -delete, while bfs (the Bash tool's find)
    // also deletes with -rm, and find . -rm was approved; now -rm is named with them, as readonly.mjs reads it
    ['readonly', '`find` without `-exec`/`-delete`/`-rm`', '`-exec`/`-delete`/`-rm` 없는 `find`'],
    ['mis', 'In `claude -p` no PermissionRequest runs, so nothing is auto-approved there. A Windows path gets the dialog. With `--plugin-dir` pointing at a working copy, the approved commands run that copy\'s code.',
      '`claude -p`에서는 PermissionRequest가 돌지 않으므로 아무것도 자동 허용되지 않습니다. Windows 경로에는 확인 창이 뜹니다. `--plugin-dir`이 작업 사본을 가리키면 허용된 명령은 그 사본의 코드를 실행합니다.'],
    // T3: the reminder waits for open tasks, and a TODO task waiting on a failed one keeps it quiet (critic round 1 minor 12)
    ['stop', 'but only once no task of the run is TODO or IN_PROGRESS: a stop between tasks gets no reminder and keeps both for later. While a TODO task waits on a failed one, the reminder stays quiet for that run, and the verdict stays PARTIAL.',
      '다만 run의 작업 중 TODO나 IN_PROGRESS인 것이 없을 때만이며, 작업 사이에 멈추면 알림이 없고 두 번의 알림은 나중을 위해 남습니다. 실패한 작업을 기다리는 TODO 작업이 있으면 그 run에서는 알림이 나오지 않고, 판정은 PARTIAL로 남습니다.'],
    // T4: the loop limits are settings read at mis loop start, the loop file keeps its stall limit, bad values refused or ignored
    ['loop', 'the iteration limit is reached (`mis loop start --max N`, else the `loop.max` setting, default 20), or `loop.stallLimit` continues in a row (default 3) make no progress, which pauses it (`Make It Ship loop paused: no progress after <n> continues …`). The loop file keeps the stall limit it started with (`stallLimit`, also in `mis loop status`; a loop started by an earlier version keeps 3)',
      '반복 상한(`mis loop start --max N`, 없으면 `loop.max` 설정, 기본 20)에 닿거나, 진척 없는 계속이 `loop.stallLimit`번(기본 3) 이어질 때까지 멈출 수 없으며, 마지막 경우 루프는 일시 정지합니다(`Make It Ship loop paused: no progress after <n> continues …`). 루프 파일은 시작할 때의 진척 한도를 `stallLimit`으로 지니고(`mis loop status`에도 나옴. 이전 버전이 시작한 루프는 3)'],
    ['config', '`mis config set` refuses any other value (`mis config: invalid value for loop.max: 0 (…)`), and a hand-edited value that is not a positive whole number is ignored where it is used (20 and 3).',
      '`mis config set`은 그 밖의 값을 거부하고(`mis config: invalid value for loop.max: 0 (…)`), 손으로 고친 값이 양의 정수가 아니면 쓰는 곳에서 무시합니다(20과 3).'],
    // T2: section 8 in every run
    ['report', 'Section 8 lists, in every run, the decisions the agent took instead of asking', '8절은 모든 run에서 에이전트가 묻는 대신 정한 결정을 보여 줍니다'],
    // every point that still asks, each with when it applies
    ['asks', '- **What leaves the machine or is hard to undo** (always): ', '- **기기 밖으로 나가는 일과 되돌리기 어려운 일**(언제나): '],
    ['asks', 'content sent to a service outside the ones your company allows (those the session\'s user and organization instructions name)', '회사가 허용한 서비스(세션의 사용자 지시와 조직 지시에 적힌 곳) 밖으로 내용 보내기'],
    ['asks', 'The agent asks before each, unless you directly asked for that action in this conversation; a goal that only implies it does not count.', '사용자가 이 대화에서 그 일을 직접 요청하지 않았다면 에이전트가 하나하나 먼저 묻습니다. 그 일을 함축하기만 하는 목표는 요청으로 치지 않습니다.'],
    ['asks', '- **Each phase\'s questions** (with questions on): ', '- **단계마다의 질문**(질문 설정이 켜져 있을 때): '],
    // L6 (run 20261207-1645-6974): Before, the scope of a new skill /make-it-ship:skill adds was under Skill trust, asked always; now it is
    // among each phase's questions, as skills/skill/SKILL.md says, and the Skill trust bullet keeps only the trust and the removal
    ['asks', 'installs, the scope of a skill `/make-it-ship:skillify` saves and the scope of a new skill `/make-it-ship:skill` adds when it is not obvious, one question at a time;',
      '설치, `/make-it-ship:skillify`가 저장할 스킬의 범위, 분명하지 않을 때 `/make-it-ship:skill`이 더하는 새 스킬의 범위를 한 번에 하나씩 묻습니다.'],
    ['asks', '- **The guard\'s questions** (with the guard on): ', '- **guard의 질문**(guard가 켜져 있을 때): '],
    ['asks', '- **Team workers** (always): ', '- **팀 작업자**(언제나): '],
    ['asks', '- **Claude Code\'s own permission prompts** (always): ', '- **Claude Code 자체 권한 프롬프트**(언제나): '],
    ['asks', '- **Setup, uninstall and the other commands that change files outside the repository** (always): ', '- **설정, 제거와 그 밖에 저장소 밖의 파일을 바꾸는 명령**(언제나): '],
    ['asks', '- **Skill trust** (always): `mis skill trust` before a project skill is offered as instructions, and removing a skill.\n',
      '- **스킬 신뢰**(언제나): 프로젝트 스킬을 지시로 제안하기 전의 `mis skill trust`, 스킬 지우기.\n'],
    ['asks', '- **Self-improve proposals** (always): ', '- **자기 개선 제안**(언제나): '],
    ['asks', '- **Login, CAPTCHA or MFA** (always): ', '- **로그인, CAPTCHA, MFA**(언제나): '],
    ['asks', '- **Importing browser cookies** (always): on macOS `cookie-import-browser` brings up the Keychain dialog', '- **브라우저 쿠키 가져오기**(언제나): macOS에서 `cookie-import-browser`는 "Chrome Safe Storage" 항목에 대한 키체인 대화상자를 띄웁니다'],
    ['asks', '- **Real-device manual checks** (always): ', '- **실기기 수동 확인**(언제나): '],
    ['asks', '- **Saving a lasting instruction** (always): ', '- **오래 지킬 지시 저장**(언제나): '],
    ['asks', '- **Deploy** (always): `/make-it-ship:deploy` confirms each field before `mis deploy setup --write`, and a rollback after a failed deploy is your call.', '- **배포**(언제나): `/make-it-ship:deploy`는 `mis deploy setup --write` 전에 항목마다 확인하고, 실패한 배포 뒤의 롤백은 사용자가 정합니다.'],
    ['asks', '- **`mis approve continue <id>`** (always; your call): ', '- **`mis approve continue <id>`**(언제나, 사용자가 정함): '],
    ['asks', '- **Loop pauses and `mis block`** (always): ', '- **루프 일시 정지와 `mis block`**(언제나): '],
    ['asks', '`mis start --unattended` stays for a run you will not be there to confirm: with questions on and the guard off it gets only Claude Code\'s own permission dialog (the plugin never approves it) and then records its plan approval itself once the gates pass',
      '`mis start --unattended`는 사용자가 확인해 줄 수 없는 run을 위해 남습니다. 질문 설정이 켜져 있고 guard가 꺼져 있으면 Claude Code 자체 권한 확인 창만 뜨고(플러그인은 이 명령을 허용하지 않음), 게이트를 통과하면 계획 승인을 스스로 기록합니다.'],
  ]);
});

// G41 (run 20261202-0757-da3c): the README says the same in short: the old planApproval values, the amended-plan exception of run K's
// Q14 after each no-waiting sentence (:128, :250), the still-asks paragraph pointing to the reference, the plugin's own mis commands with
// the project code they run, the loop settings, what stays for mis start --unattended, and that claude -p approves nothing.
test('both READMEs: the old planApproval values, the amended-plan exception, what still asks, the plugin\'s own mis commands and the code they run, the loop settings, what stays for --unattended, and nothing auto-approved in claude -p', () => {
  const [en, ko] = ['README.md', 'README.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const para = (t, start) => t.split('\n').find((l) => l.startsWith(start)) ?? '';
  const [asksEn, asksKo] = [para(en, '**What still asks.** '), para(ko, '**아직 묻는 것.** ')];
  assert.ok(asksEn && asksKo, 'the still-asks paragraph in both READMEs'); assert.deepEqual(codeSpans(asksKo), codeSpans(asksEn), 'the still-asks paragraph: the same code spans in both languages');
  for (const [e, k] of [
    // what off means for the run's questions and the interview (T6's interview phase, step 4)
    ['It records a default for each question the code cannot answer (with questions on, it asks them, one at a time), then writes a plan that the critic agent reviews.',
      '코드로 답할 수 없는 질문마다 기본값을 골라 기록하고(질문 설정이 켜져 있으면 하나씩 묻고), 계획을 세운 뒤 critic 에이전트가 검토합니다.'],
    ['with questions off (the default) it takes the recommended answer to each and lists it among the spec\'s assumptions, so turn questions on (`mis setup questions on`) to be interviewed.',
      '꺼져 있으면(기본값) 질문마다 권장 답을 골라 스펙의 가정으로 적으므로, 인터뷰를 받으려면 질문 설정을 켜세요(`mis setup questions on`).'],
    ['A `"planApproval"` that an earlier version wrote still counts while `questions` is not set (`"off"` as off, `"on"` as on), and `mis setup plan-approval` is the old name of `mis setup questions`.',
      '이전 버전이 쓴 `"planApproval"`은 `questions`가 없는 동안 그대로 인정되며(`"off"`는 꺼짐, `"on"`은 켜짐), `mis setup plan-approval`은 `mis setup questions`의 옛 이름입니다.'],
    ['stops the run. The one exception is an amended plan (`mis plan set` during execution), which goes back to approval once: with questions or the guard on, `mis approve plan` asks you again, and until it approves the amended plan the verdict stays `PARTIAL`.',
      '`mis block`만 run을 멈춥니다. 예외는 고친 계획(실행 중의 `mis plan set`) 하나뿐이며, 이 계획은 승인 단계로 한 번 돌아갑니다. 질문 설정이나 guard가 켜져 있으면 `mis approve plan`이 다시 묻고, 이 명령이 고친 계획을 승인하기 전까지 판정은 `PARTIAL`로 남습니다.'],
    ['The one exception is an amended plan, which goes back to approval once: an unattended run does not record that approval itself, so with questions or the guard on the run stops there too.',
      '예외는 고친 계획 하나뿐이며 이 계획은 승인 단계로 한 번 돌아갑니다. 무인 실행은 그 승인을 스스로 기록하지 않으므로, 질문 설정이나 guard가 켜져 있으면 그곳에서도 멈춥니다.'],
    ['In `claude -p` no PermissionRequest hook runs, so nothing is auto-approved there', '`claude -p`에서는 PermissionRequest 훅이 돌지 않아 아무것도 자동 허용되지 않으므로'],
    ['Team workers keep every guard question. With questions on, each phase\'s questions and the plan approval come back; with the guard on, its questions do. The [reference](docs/reference.md#what-still-asks) names when each applies.',
      '팀 작업자는 guard 질문을 모두 그대로 받습니다. 질문 설정을 켜면 단계마다의 질문과 계획 승인이, guard를 켜면 guard의 질문이 다시 나옵니다. 각 항목이 언제 해당하는지는 [참조 문서](docs/reference.ko.md#아직-묻는-것)에 있습니다.'],
    ['auto-allow for plain read-only Bash inside the repository and for the plugin\'s own safe `mis` commands. `mis check`, `mis bench` and `mis worktree add|merge` are among them and run the project\'s own code with no dialog (its checks, the tests and scripts they call, its git hooks): in a repository you do not trust, read its `.make-it-ship.json` first, or keep the dialog with a permissions ask rule such as `Bash(node "<path>/mis.mjs" check:*)`',
      '저장소 안 단순 읽기 전용 Bash와 플러그인 자신의 안전한 `mis` 명령 자동 허용이 적용됩니다. 그중 `mis check`, `mis bench`, `mis worktree add|merge`는 프로젝트 자체 코드(check와 그것이 부르는 테스트·스크립트, git 훅)를 확인 창 없이 실행하므로, 믿을 수 없는 저장소에서는 그 `.make-it-ship.json`을 먼저 읽거나 `Bash(node "<path>/mis.mjs" check:*)` 같은 권한 ask 규칙으로 확인 창을 남기세요'],
    ['among them `questions` (above) and the persistent loop\'s `loop.max` (default 20), the continues a loop gets before it stops (`mis loop start --max N` overrides it for one loop), and `loop.stallLimit` (default 3), the continues in a row without progress after which it pauses; both take a positive whole number.',
      '여기에는 `questions`(위 참고)와 지속 루프의 `loop.max`(기본 20, 루프가 멈추기 전까지 받는 계속 횟수. 한 루프만 바꾸려면 `mis loop start --max N`), `loop.stallLimit`(기본 3, 진척 없는 계속이 이만큼 이어지면 루프가 일시 정지)도 있으며, 둘 다 양의 정수만 받습니다.'],
    ['With the guard off it gets only Claude Code\'s own permission dialog (the plugin never approves `--unattended` itself) and then records its plan approval itself, which is what it adds while questions is on: with questions off an attended run\'s plan approval asks nothing either.',
      'guard가 꺼져 있으면 Claude Code 자체 권한 확인 창만 뜨고(플러그인은 `--unattended`를 스스로 허용하지 않음) 그 뒤 계획 승인을 스스로 기록하며, 무인 실행이 더해 주는 것은 질문 설정이 켜져 있을 때의 이 기록입니다. 질문 설정이 꺼져 있으면 사용자가 있는 run의 계획 승인도 묻지 않기 때문입니다.'],
    ['Before a command that sends content to a service outside the ones your company allows (other models, deploys, telemetry, which is off by default) the agent asks you, unless you directly asked for it in the conversation, and with the guard on the guard asks too. Their skills say company policy may forbid them.',
      '회사가 허용한 서비스 밖으로 내용을 보내는 명령(다른 모델, 배포, 기본으로 꺼진 텔레메트리) 앞에서는 사용자가 대화에서 직접 요청하지 않았다면 에이전트가 먼저 묻고, guard가 켜져 있으면 guard도 묻습니다. 해당 스킬은 회사 정책상 금지될 수 있다고 안내합니다.'],
  ]) { assert.ok(en.includes(e), `en: ${e}`); assert.ok(ko.includes(k), `ko: ${k}`); }
});

// run L Q21 and r4 §2 (c) (run 20261203-2004-2df0): the denies that stay in both states add the .git file deny (the G19 pin above names
// it for a guard error too), and a sentence of its own right after the lasting changes outside the repository names the git configuration
// and hooks the guard asks about when it is on, and the risks left (the .git and commondir files git writes itself, a bare repository's
// config, ~/.gitconfig); the same code spans in both languages. Security review r1 M1: the deny names commondir, git's common-directory
// pointer, too. O10, qO3 and sm4 (run 20261207-1645-6974): Before, ~/.gitconfig was listed as not checked and the keys that run commands
// at signing, over ssh, for credentials, as an alias, in a submodule update, for a local remote or through ext:: were not named; now the
// sentence names your ~/.gitconfig and $XDG_CONFIG_HOME/git/config as asked, refs/ and logs/ as not, those keys as asked, and core.editor
// and core.pager as not asked. sm4 r1 (run 20261207-1645-6974, review round 1): Before, it left out refs/ and logs/ anywhere; now only the
// .git's own and a worktree's, and it says a submodule's count, since a submodule's name can hold a /
// X15 (run 20261211-1105-e734): Before, the deny named any shell command, wider than the guard, which denies only a write destination it
// reads in one; now it says so. qS4 (run 20261211-1105-e734): Before, the reason said only that git runs the commands the keys name, also
// for include.path and includeIf.*.path; now it says git reads the config files they include too, as T2's GIT_RUNS does
test('docs/reference (en, ko): the .git and commondir file deny stays in both states; with the guard on writes to a .git directory\'s config and hooks and your git config and a git config of a key that runs commands ask, core.editor and core.pager do not; the risks left', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const DENY = ['force push to `main`/`master`, and no file named `.git` or `commondir` is written (by a file tool or an MCP file tool, or as a write destination the guard reads in a shell command: such a file points git and `mis` at another git directory, so `mis` would write that repository\'s run state). They stop careless mistakes',
    '`main`/`master`로 force push, 그리고 이름이 `.git`이나 `commondir`인 파일은 쓰지 않음(파일 도구나 MCP 파일 도구로 쓰는 것과, guard가 셸 명령에서 읽어 내는 쓰기 대상 모두. 이런 파일은 git과 `mis`를 다른 git 디렉터리로 보내므로 `mis`가 그 저장소의 run 상태를 쓰게 됨). 이 규칙들은'];
  const GIT = ['With the guard on it also asks, as a lasting change to git configuration or hooks, before writes to a `.git` directory\'s `config`, `config.worktree` and `hooks` (anywhere in it, `worktrees/` and `modules/` included, and replacing `hooks` itself; not under the `refs/` and `logs/` of the `.git` itself or of a worktree, which hold branch names, but under a submodule\'s, whose name can hold a `/`) and to your `~/.gitconfig` and `$XDG_CONFIG_HOME/git/config` (`~/.config/git/config` while `XDG_CONFIG_HOME` is unset or empty), and before a `git config` that sets `core.fsmonitor`, `core.hooksPath`, `core.sshCommand`, `core.askPass`, `filter.*`, `diff.*.textconv`, `diff.external`, `diff.*.command`, `merge.*.driver`, `include.path`, `includeIf.*.path`, `gpg.program`, `gpg.*.program`, `gpg.ssh.defaultKeyCommand`, `credential.helper`, `credential.*.helper`, `alias.*`, `submodule.*.update`, `remote.*.uploadpack`, `remote.*.receivepack`, `protocol.allow` or `protocol.*.allow` (in any letter case; also through `set`, `--add` or `--replace-all`, not `--get`, `--list` or another read), since git runs the commands they name or reads the config files they include (the `protocol` keys can allow the `ext::` transport, which runs one); with it off neither asks. It does not ask before `core.editor` and `core.pager`, which name the editor and pager you see. Not checked: the `.git` and `commondir` files git writes itself (`git init --separate-git-dir`, `git clone --separate-git-dir`, `git worktree add`), and writes to a bare repository\'s `config`.',
    'guard가 켜져 있으면 `.git` 디렉터리의 `config`, `config.worktree`, `hooks`(그 안 어디서든, `worktrees/`와 `modules/` 포함, `hooks` 자체를 바꾸는 것도. 브랜치 이름이 담기는 `.git` 자체와 worktree의 `refs/`와 `logs/` 아래는 아니지만, 이름에 `/`가 들어갈 수 있는 서브모듈의 것 아래는 포함)와 사용자의 `~/.gitconfig`, `$XDG_CONFIG_HOME/git/config`(`XDG_CONFIG_HOME`이 없거나 비어 있으면 `~/.config/git/config`)에 쓰기 전과, `core.fsmonitor`, `core.hooksPath`, `core.sshCommand`, `core.askPass`, `filter.*`, `diff.*.textconv`, `diff.external`, `diff.*.command`, `merge.*.driver`, `include.path`, `includeIf.*.path`, `gpg.program`, `gpg.*.program`, `gpg.ssh.defaultKeyCommand`, `credential.helper`, `credential.*.helper`, `alias.*`, `submodule.*.update`, `remote.*.uploadpack`, `remote.*.receivepack`, `protocol.allow`, `protocol.*.allow`를 설정하는 `git config` 전(대소문자 무관. `set`, `--add`, `--replace-all`로도. `--get`, `--list` 같은 읽기는 아님)에도 git 설정이나 훅의 지속적 변경으로 묻습니다. git이 거기 적힌 명령을 실행하거나 거기 적힌 설정 파일을 포함해 읽기 때문이며(`protocol` 키는 명령을 실행하는 `ext::` 전송을 허용할 수 있음), 꺼져 있으면 둘 다 묻지 않습니다. `core.editor`와 `core.pager`는 사용자가 보는 편집기와 페이저를 정하므로 묻지 않습니다. 검사하지 않는 것: git이 직접 쓰는 `.git` 파일과 `commondir` 파일(`git init --separate-git-dir`, `git clone --separate-git-dir`, `git worktree add`), bare 저장소의 `config`에 쓰는 일.'];
  assert.ok(ref.includes(DENY[0]), 'en: the .git file deny among the denies that stay'); assert.ok(refKo.includes(DENY[1]), 'ko: the .git file deny among the denies that stay');
  assert.ok(ref.includes(`with it off none of these asks. ${GIT[0]} \`mis version\``), 'en: the git sentence right after the lasting changes outside the repository');
  assert.ok(refKo.includes(`꺼져 있으면 이 중 아무것도 묻지 않습니다. ${GIT[1]} \`mis version\``), 'ko: the git sentence right after the lasting changes outside the repository');
  assert.deepEqual(codeSpans(DENY[1]), codeSpans(DENY[0]), 'the deny: the same code spans in both languages');
  assert.deepEqual(codeSpans(GIT[1]), codeSpans(GIT[0]), 'the git sentence: the same code spans in both languages');
});

// O1 and B2 (run 20261207-1645-6974): Before, the reference said only where run state lives; now, right after that, which readers stop at a
// state folder git's records show is another repository's (the two forms), what the error says to do (git worktree repair only for a
// checkout moved by hand), what doctor, status, memory, the timeline, the loop, session start and the guard do then, the layouts that keep
// working, and the limit left (a .git file pointing straight at another repository's .git); the same code spans in both languages
test('docs/reference (en, ko): mis and its readers stop at a state folder that is another repository\'s, the error says what to do, the layouts that keep working and the limit left', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const O1 = ["Run state lives in `.git/make-it-ship/`, so it is never committed and never affects the code hash. `mis`, its hooks, the guard, the status line and the MCP tools stop at a state folder that git's own records show is another repository's: a `commondir` file that points outside its repository's `worktrees` folder, or a `.git` file naming a worktree folder whose `gitdir` points back at another checkout. The error names that pointer, which belongs to another repository: remove or replace it; when the checkout it points back at no longer exists, it says to run `git worktree repair` if you moved the worktree yourself. `mis doctor` and `mis status` show the error, memory, the timeline and the loop do not fall back to `~/.make-it-ship` then, session start writes and deletes nothing in that folder, and the guard keeps its denies and, with it on, asks as in a run. Linked worktrees (with an absolute or a relative `gitdir`), submodules, `--separate-git-dir` and bare repositories with worktrees work as before. Known limit: a `.git` file that points straight at another repository's `.git` looks like `--separate-git-dir` (git records nothing that tells them apart), so it is not refused.\n",
    'run 상태는 `.git/make-it-ship/`에 있으므로 커밋되지 않고 코드 해시에도 영향을 주지 않습니다. git 자체 기록으로 다른 저장소의 것임이 드러나는 상태 폴더에서는 `mis`, 그 훅, guard, 상태 표시줄, MCP 도구가 멈춥니다: 자기 저장소의 `worktrees` 폴더 밖을 가리키는 `commondir` 파일, 또는 `gitdir`가 다른 체크아웃을 되가리키는 worktree 폴더를 가리키는 `.git` 파일입니다. 오류는 그 포인터를 적으며, 포인터는 다른 저장소의 것이므로 지우거나 바꾸면 됩니다. 되가리키는 체크아웃이 더는 없으면 worktree를 직접 옮긴 경우 `git worktree repair`를 실행하라고 안내합니다. `mis doctor`와 `mis status`가 그 오류를 보여 주며, 이때 메모리, 타임라인, 루프는 `~/.make-it-ship`으로 대신 가지 않고, 세션 시작은 그 폴더에 아무것도 쓰거나 지우지 않으며, guard는 거부를 그대로 지키고 켜져 있으면 run 안에서처럼 묻습니다. 연결된 worktree(`gitdir`가 절대 경로든 상대 경로든), 서브모듈, `--separate-git-dir`, worktree가 있는 bare 저장소는 전과 같이 동작합니다. 알려진 한계: 다른 저장소의 `.git`을 바로 가리키는 `.git` 파일은 `--separate-git-dir`와 구별되지 않으므로(git에 둘을 가르는 기록이 없음) 거부하지 않습니다.\n'];
  assert.ok(ref.includes(`\n\n${O1[0]}\n## `), 'en: its own paragraph before the next section');
  assert.ok(refKo.includes(`\n\n${O1[1]}\n## `), 'ko: its own paragraph before the next section');
  assert.deepEqual(codeSpans(O1[1]), codeSpans(O1[0]), 'the same code spans in both languages');
});

// run L r4 §2 (c) (run 20261203-2004-2df0): a sub-bullet of the mis commands without prompts, right after the one on the project's own code,
// names the repository configuration the auto-approved git commands run (fsmonitor, the clean filter of a changed tracked file: security
// review r1 open question 1, external diff drivers, textconv: git blame runs it too), the git calls of mis that turn fsmonitor off with the
// slowdown, and the filter drivers and hooks that still run; the same code spans. O5, sm8 and O9 (run 20261207-1645-6974): Before, it named
// neither the flag nor the ten helpers that had none; now -c core.fsmonitor= (why not false), every such command and --no-textconv. O9 r1
// (run 20261207-1645-6974, review round 1): Before, the scans' sentence named only --no-textconv; now --no-show-signature too, and why: the
// repository's log.showSignature would run its gpg.program. O9 r2 (run 20261207-1645-6974, review round 2): Before, it did not say that in a
// partial clone the scans' lazy fetch of a missing object still runs what the remote's configuration names; now it does (remote.<name>.uploadpack)
// O4 (run 20261211-1105-e734): Before, only git status and git diff ran the clean filter, of a changed tracked file; now git blame too, and
// whenever they read a tracked file from the working tree
test('docs/reference (en, ko): what the auto-approved git commands run from the repository configuration, the git calls of mis that turn fsmonitor off with -c core.fsmonitor= and their slowdown, the scans with --no-textconv and --no-show-signature and their lazy fetch in a partial clone, and the filter drivers and hooks that still run', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const FSM = ['Git also runs commands that the repository\'s configuration names: the auto-approved read-only `git status`, `git diff`, `git ls-files` and `git blame` run its `core.fsmonitor`, `git status`, `git diff` and `git blame` the clean filter of a tracked file when they read it from the working tree (`filter.*.clean`, `filter.*.process`), `git diff` its external diff drivers (`diff.external`, `diff.*.command`), and `git diff`, `git show`, `git log -p` and `git blame` its diff textconv (`diff.*.textconv`). `mis` turns `core.fsmonitor` off with `-c core.fsmonitor=` (the empty value; a git before 2.36 reads `false` there as the name of a hook to run) in these git calls of its own, which read the working tree or the index: the working-tree hash (taken by `mis check`, `mis verdict`, `mis status` and the status line), the status line\'s `git status`, `mis ship`, `mis worktree add|merge`, `mis session` and `mis team`, `mis 3d assets` and `mis 3d ar`, `mis redact scan`, `mis layout`, `mis diff-scope`, `mis context save`, `mis deploy run`, `mis mission-board`, `mis self-improve tournament`, `mis gbrain sync` and `mis gbrain ingest` (in its brain repository), `mis ios sync`, the MCP tools `deepinit_manifest` and `merge_readiness_start`, the codebase map at session start, and the layout `mis init` proposes. In a large repository that relies on fsmonitor this can make them slower. `mis redact scan --history` and the guard\'s pre-push secret scan read `git log -p` with `--no-textconv` and `--no-show-signature` (the second so that the repository\'s `log.showSignature` does not run its `gpg.program`). In a partial clone, their lazy fetch of a missing object still runs what the remote\'s configuration names (`remote.<name>.uploadpack`). Filter drivers (`filter.*`) and hooks still run in the git calls of `mis`.',
    'git은 저장소 설정에 적힌 명령도 실행합니다: 자동 허용되는 읽기 전용 `git status`, `git diff`, `git ls-files`, `git blame`은 그 `core.fsmonitor`를, `git status`, `git diff`, `git blame`은 추적 파일을 작업 트리에서 읽을 때 그 clean 필터(`filter.*.clean`, `filter.*.process`)를, `git diff`는 외부 diff 드라이버(`diff.external`, `diff.*.command`)를, `git diff`, `git show`, `git log -p`, `git blame`은 diff textconv(`diff.*.textconv`)를 실행합니다. `mis`는 작업 트리나 index를 읽는 자신의 다음 git 호출에서 `core.fsmonitor`를 `-c core.fsmonitor=`로 끕니다(빈 값입니다. git 2.36 전에는 그 자리의 `false`를 실행할 hook 이름으로 읽습니다): 작업 트리 해시(`mis check`, `mis verdict`, `mis status`와 상태 표시줄이 씀), 상태 표시줄의 `git status`, `mis ship`, `mis worktree add|merge`, `mis session`과 `mis team`, `mis 3d assets`와 `mis 3d ar`, `mis redact scan`, `mis layout`, `mis diff-scope`, `mis context save`, `mis deploy run`, `mis mission-board`, `mis self-improve tournament`, `mis gbrain sync`와 `mis gbrain ingest`(brain 저장소에서), `mis ios sync`, MCP 도구 `deepinit_manifest`와 `merge_readiness_start`, 세션 시작 때의 코드베이스 맵, `mis init`이 제안하는 레이아웃. 그래서 fsmonitor에 기대는 큰 저장소에서는 이 호출들이 느려질 수 있습니다. `mis redact scan --history`와 guard의 push 전 비밀값 검사는 `git log -p`를 `--no-textconv`와 `--no-show-signature`로 읽습니다(두 번째는 저장소의 `log.showSignature`가 그 `gpg.program`을 실행하지 않도록). partial clone에서는 이 검사들이 빠진 객체를 가져오는 lazy fetch가 remote 설정에 적힌 것(`remote.<name>.uploadpack`)을 여전히 실행합니다. 필터 드라이버(`filter.*`)와 훅은 `mis`의 git 호출에서 여전히 실행됩니다.'];
  assert.ok(ref.includes(`such as \`curl\`, \`wget\` or \`nc\`.\n  - ${FSM[0]}\n  - A permissions ask rule`), 'en: a sub-bullet of the mis commands without prompts, after the one on the project\'s own code');
  assert.ok(refKo.includes(`데이터를 밖으로 보내는 명령을 모두 가려내지는 못합니다.\n  - ${FSM[1]}\n  - 입력한 그대로의 명령에 맞춰 쓴 권한 ask 규칙`), 'ko: a sub-bullet of the mis commands without prompts, after the one on the project\'s own code');
  assert.deepEqual(codeSpans(FSM[1]), codeSpans(FSM[0]), 'the same code spans in both languages');
});

// G38 (run 20261203-2004-2df0): Before, the UI-file list of step 6 named web and XAML files only; now it adds .kt, .dart, .swift and the
// Android layout files, the same code spans in both languages
test('docs/reference (en, ko): the UI-file warning lists .kt, .dart, .swift and the Android layout files res/layout*/…xml', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const UI = ['When the change adds or edits UI files (`.html`, `.htm`, `.css`, `.scss`, `.sass`, `.less`, `.jsx`, `.tsx`, `.vue`, `.svelte`, `.astro`, `.xaml`, `.kt`, `.dart`, `.swift` and the Android layout files `res/layout*/…xml`) under a plan without `ui: true`, `mis verdict` (`warnings`) and `mis report` (section 6) name up to 10 of them as a warning; the verdict does not change.',
    '`ui: true`가 아닌 계획에서 변경이 UI 파일(`.html`, `.htm`, `.css`, `.scss`, `.sass`, `.less`, `.jsx`, `.tsx`, `.vue`, `.svelte`, `.astro`, `.xaml`, `.kt`, `.dart`, `.swift`, Android 레이아웃 파일 `res/layout*/…xml`)을 추가하거나 고치면 `mis verdict`(`warnings`)와 `mis report`(6절)가 그중 최대 10개를 경고로 적습니다. 판정은 바뀌지 않습니다.'];
  assert.ok(ref.includes(UI[0]), 'en: the UI-file list'); assert.ok(refKo.includes(UI[1]), 'ko: the UI-file list');
  assert.deepEqual(codeSpans(UI[1]), codeSpans(UI[0]), 'the same code spans in both languages');
});

// G40 (run 20261203-2004-2df0): Before, the Status line bullet said two rows with a two-row example, its add example put `cost` after
// `prompt` (focused has cost now) and manual check 5 said two rows; now the default is the user's five rows, the example block rendered
// from them (renderExtras with PRESETS.focused), the same block and code spans in both languages
test('docs/reference and docs/manual-checks (en, ko): the default status line is five themed rows with its example block, an added worktree lands after session, check 5 says five rows', () => {
  const [ref, refKo, mc, mcKo] = ['docs/reference.md', 'docs/reference.ko.md', 'docs/manual-checks.md', 'docs/manual-checks.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const EXAMPLE = ['```', 'MIS ▸ idle · repo make-it-ship · main · +1 !2 ?1 ⇡1', 'Opus 5.5 · effort max · think · ctx ████░░░░░░ 42% · 5h ██░░░░░░░░ 23% (3h42m) · 7d ███████░░░ 71% (2d4h)',
    'hud-work', '1h13m · prompt 1m23s · $3.46 · cache 5m 92% · +120 -35', 'skill review · 🔧42 🤖7 ⚡3 · bg 1 · agents 2 · todo 1/3 · style full', '├─ explorer 2m5s', '└─ critic 13s', '```']
    .map((l) => `  ${l}\n`).join('');
  const LEAD = ['- **Status line:** five themed rows by default (the `focused` preset; the session row shows only in a named session):',
    '- **상태 표시줄:** 기본은 주제별 다섯 줄입니다(`focused` 프리셋. 세션 줄은 이름이 있는 세션에서만 보임):'];
  const FOCUSED = ['`focused` (the default, above: `full`\'s rows without `worktree`, `agent`, `output-style`, `vim` and `apikey`)',
    '`focused`(기본, 위 예시. `full`의 줄에서 `worktree`, `agent`, `output-style`, `vim`, `apikey`를 뺀 것)'];
  const ADD = ['so `worktree` added to `focused` lands after `session`', '`focused`에 넣은 `worktree`는 `session` 뒤에 옴'];
  const CHECK = ['2. In a repository without a run, the default `focused` preset shows five rows. The first starts with `MIS ▸ idle` and has the repository, branch and git status; the second the model, effort, context and plan usage; the third the session name (only in a named session: without a name the row is left out); the fourth the session time, time since the last prompt, cost, prompt cache and changed lines; the fifth recent activity and the coding style. A part shows only when it has a value.',
    '2. run이 없는 저장소에서 기본 `focused` 프리셋은 다섯 줄을 보여 줍니다. 첫 줄은 `MIS ▸ idle`로 시작하고 저장소, 브랜치, git 상태가 있습니다. 둘째 줄에는 모델, effort, 컨텍스트, 요금제 사용량이, 셋째 줄에는 세션 이름이 있습니다(이름이 있는 세션에서만. 이름이 없으면 이 줄은 빠짐). 넷째 줄에는 세션 시간, 마지막 프롬프트 후 경과 시간, 비용, 프롬프트 캐시, 바뀐 줄 수가, 다섯째 줄에는 최근 활동과 코딩 스타일이 있습니다. 각 항목은 값이 있을 때만 나옵니다.'];
  assert.ok(ref.includes(`\n${LEAD[0]}\n\n${EXAMPLE}`), 'en: the lead and the example block'); assert.ok(refKo.includes(`\n${LEAD[1]}\n\n${EXAMPLE}`), 'ko: the lead and the same example block');
  assert.ok(ref.includes(FOCUSED[0]), 'en: the focused preset'); assert.ok(refKo.includes(FOCUSED[1]), 'ko: the focused preset');
  assert.ok(ref.includes(ADD[0]), 'en: the add example'); assert.ok(refKo.includes(ADD[1]), 'ko: the add example');
  assert.ok(mc.split('\n').includes(CHECK[0]), 'en: check 5 step 2'); assert.ok(mcKo.split('\n').includes(CHECK[1]), 'ko: check 5 step 2');
  for (const [en, ko] of [LEAD, FOCUSED, ADD, CHECK]) assert.deepEqual(codeSpans(ko), codeSpans(en), `the same code spans in both languages: ${en}`);
});

// G47 (run 20261207-0930-f6d0), T3: Before, both READMEs and the reference gave each delegated task a spec and a quality review of its
// own, and session start listed the skills; now a task gets a fresh subagent and no review of its own, the review phase reviews the whole
// change once and fresh delta reviewers check each round of fixes until a round has nothing to fix, the run's last message ends with the
// /compact or /clear line (T1's run skill), and session start keeps the discipline without the list, which Claude Code shows itself.
// Pinned word for word in both languages; no line of the four files keeps the old process.
test('G47: README and docs/reference (en, ko): a fresh subagent per task and no review of its own, one full review then fresh delta reviews, the closing /compact line, session start without the skill list', () => {
  const files = ['README.md', 'README.ko.md', 'docs/reference.md', 'docs/reference.ko.md'], [en, ko, ref, refKo] = files.map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const TASKS = ['Each task is test-first; with 3+ tasks each gets a fresh subagent. In Standard and Full a task that builds or changes screens goes to the `designer` agent whatever the number of tasks; in Quick the session builds screens itself. After all tasks the reviewers check the whole change once; after each round of fixes, fresh reviewers check only the fixes (a delta review), until a round leaves no blocking or major finding to fix.',
    '작업마다 테스트를 먼저 쓰며, 작업이 3개 이상이면 작업마다 새 서브에이전트가 맡습니다. Standard와 Full에서 화면을 만들거나 바꾸는 작업은 작업 수와 상관없이 `designer` 에이전트가 맡고, Quick에서는 세션이 직접 만듭니다. 모든 작업이 끝나면 리뷰어가 변경 전체를 한 번 검토하고, 수정 라운드가 끝날 때마다 새 리뷰어가 그 수정만 검토하며(delta 리뷰), 고칠 blocking이나 major 지적이 남지 않은 라운드에서 끝납니다.'];
  const REPORT = ["The run's last message in the conversation ends with one line suggesting you start the next task after `/compact` (keeps a summary) or `/clear` (starts fresh), so each call reads less context.",
    '대화에서 run의 마지막 메시지는 다음 작업을 `/compact`(요약을 남김)나 `/clear`(새로 시작) 뒤에 시작하라는 한 줄로 끝납니다. 그러면 호출마다 읽는 문맥이 줄어듭니다.'];
  const IMPLEMENT = ["- **Implement and debug:** with 3+ tasks, a fresh subagent works on each task, and the session marks the task done once the agent reports DONE or DONE_WITH_CONCERNS, the task's `mis check` passed and its acceptance criteria are met; no review runs per task. In Standard and Full a task that builds or changes screens goes to the `designer` agent whatever the number of tasks (in a task worktree it follows the implementer's rules: task start, commit, task done); in Quick it stays in the session. After all tasks, one full review per required kind covers the whole change; after each round of fixes, a new reviewer of each kind does a delta review of the fixes, never a resumed one (a kind with no review of the current plan gets a full review). There is no round cap: the loop ends at a round with no BLOCKING and no MAJOR finding to fix, and the report lists the MINOR findings left and every finding rejected with evidence or left out of scope. In the run's plan-critique and review steps the critic and each reviewer record their own review with the `mis review add` command their brief gives, and the session checks the records in `mis status --json`. Competing hypotheses go to parallel tracers, and the trace file feeds the interview when a bug is really a missing requirement.",
    '- **구현과 디버깅:** 작업이 3개 이상이면 작업마다 새 서브에이전트가 맡고, 에이전트가 DONE이나 DONE_WITH_CONCERNS를 보고하고 그 작업의 `mis check`가 통과하고 완료 기준을 채우면 세션이 작업을 완료로 표시합니다. 작업마다 따로 리뷰하지는 않습니다. Standard와 Full에서 화면을 만들거나 바꾸는 작업은 작업 수와 상관없이 `designer` 에이전트가 맡습니다(task worktree에서는 implementer 규칙대로 작업 시작, 커밋, 작업 완료까지 함). Quick에서는 세션이 직접 합니다. 모든 작업이 끝나면 필수 리뷰 종류마다 full 리뷰 한 번이 변경 전체를 보고, 수정 라운드가 끝날 때마다 종류마다 새 리뷰어가 그 수정을 delta 리뷰합니다. 이전 리뷰어를 이어서 재개하지 않으며, 현재 계획의 리뷰가 없는 종류는 full 리뷰를 받습니다. 라운드 상한은 없습니다. 고칠 BLOCKING과 MAJOR 지적이 없는 라운드에서 끝나며, 보고서는 남은 MINOR 지적과 근거로 반박했거나 범위 밖으로 둔 지적을 모두 적습니다. run의 계획 비평과 리뷰 단계에서는 critic과 각 리뷰어가 브리프가 준 `mis review add` 명령으로 자기 리뷰를 직접 기록하고, 세션은 `mis status --json`으로 그 기록을 확인합니다. 경쟁 가설은 병렬 tracer가 맡고, 버그가 사실 요구사항 누락이면 trace 파일이 인터뷰로 넘어갑니다.'];
  const SESSION = ["- **Session start:** the working discipline (a skill that applies is invoked before answering, from the skills Claude Code lists itself; an unclear request: with questions off, the likeliest reading stated in one line and, inside a run, recorded with `mis interview add` and `mis interview resolve`; with questions on, a question before building; then test first, the whole suite inside a run only through `mis check`, root cause before fixes, verify before claiming done, questions as one-line restatement + recommendation + 2-4 options, a one-line next-skill suggestion; `mis config set proactive false` turns the suggestion off), the coding style at the current level, an active-run notice, and a short map of the codebase's top-level functions.",
    '- **세션 시작:** 작업 원칙(맞는 스킬이 있으면 답하기 전에 호출, 스킬 자체는 Claude Code가 직접 보여 줌, 불분명한 요청은 질문 설정이 꺼져 있으면 가장 그럴듯하게 읽고 한 줄로 밝히며 run 안이면 `mis interview add`와 `mis interview resolve`로 기록하고, 켜져 있으면 만들기 전에 묻기, 테스트 먼저, run 안에서 전체 테스트는 `mis check`로만, 수정 전에 근본 원인, 끝났다고 하기 전에 검증, 질문은 한 줄 재진술 + 추천 + 선택지 2~4개, 다음 스킬 한 줄 제안. 제안은 `mis config set proactive false`로 끔), 현재 수준의 코딩 스타일, 진행 중인 run 알림, 코드베이스 최상위 함수의 짧은 지도를 넣습니다.'];
  // README:112 between its pinned neighbours, the closing line at the end of the report paragraph, the two reference lines whole
  assert.ok(en.includes(` by saying so. ${TASKS[0]} Add "and prepare a PR" to ship;`), 'README.md: tasks and reviews');
  assert.ok(ko.includes(` run을 멈추거나 바꿀 수 있습니다. ${TASKS[1]} 배포까지 원하면 `), 'README.ko.md: tasks and reviews');
  assert.ok(en.includes(` Each section says whether it is machine-verified or model judgment. ${REPORT[0]}\n`), 'README.md: the /compact line');
  assert.ok(ko.includes(` 절마다 기계 검증인지 모델 판단인지 표시합니다. ${REPORT[1]}\n`), 'README.ko.md: the /compact line');
  for (const [t, f, s] of [[ref, 'docs/reference.md', IMPLEMENT[0]], [refKo, 'docs/reference.ko.md', IMPLEMENT[1]], [ref, 'docs/reference.md', SESSION[0]], [refKo, 'docs/reference.ko.md', SESSION[1]]]) {
    assert.ok(t.split('\n').includes(s), `${f}: ${s}`);
  }
  for (const [e, k] of [TASKS, REPORT, IMPLEMENT, SESSION]) assert.deepEqual(codeSpans(k), codeSpans(e), `the same code spans in both languages: ${e}`);
  // per-task reviews, a whole re-review after a fix, the explorer in every Standard run, the skill list at session start
  const OLD = /a spec review and a quality review|every task gets a spec review|the same two reviews|re-run the reviews|Standard\/Full: dispatch the \*\*explorer\*\*|the skill list and the working discipline|spec 리뷰와 quality 리뷰를 거칩니다|spec 리뷰 뒤 quality 리뷰|같은 두 리뷰|스킬 목록과 작업 원칙/;
  files.forEach((f, i) => assert.doesNotMatch([en, ko, ref, refKo][i], OLD, f));
});

// G47 (run 20261207-0930-f6d0), T3: since 1.4.1 the critic and the review phase's reviewers record their own reviews with the command
// their brief gives, which the plugin's PermissionRequest hook approves (tests/unit/readonly.test.mjs gives it to the hook, not to a real
// session); check 16 has a person confirm that real agents in a new session in the default permission mode get no permission dialog for it.
// The steps hold the same commands in both languages (the shape check above).
test('docs/manual-checks (en, ko): check 16 has the critic and the review-phase reviewers record their reviews with no permission dialog in a new session in the default permission mode', () => {
  const [en, ko] = ['docs/manual-checks.md', 'docs/manual-checks.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const TITLE = 'A reviewer and the critic record their own reviews with no permission dialog', KO = '리뷰어와 critic이 권한 확인 창 없이 자기 리뷰를 기록';
  const lines = {
    en: [`| 16 | ${TITLE} | Not checked: the tests give the record command with a Markdown review to the plugin's PermissionRequest hook, which allows it in the default permission mode (2026-12-07); no reviewer or critic has run it in a real session | | | |`,
      `## 16. ${TITLE}`,
      `Since 1.4.1, in a run's plan-critique and review steps the critic and each reviewer record their own review with the \`mis review add\` command their brief gives, the plugin's absolute path written out (\`node "<absolute path>/scripts/mis.mjs" review add <kind> - <<'MIS'\`), a form the plugin's PermissionRequest hook approves. The tests give that command to the hook; this check confirms that real agents in a new session get no permission dialog for it in Claude Code's default permission mode.`,
      `1. In a new shell with the default settings (\`export MIS_STATE_HOME="$(mktemp -d)"\`, as in check 1): \`demo a /tmp/mc16 && cd /tmp/mc16\`, start a new Claude Code session in the default permission mode with \`claude --plugin-dir "$MIS"\` and enter \`/make-it-ship:run Implement docs/feature-request.md. Use standard mode.\``,
      "2. Before the plan is approved, the critic runs the record command its brief gives as one Bash call. Claude Code shows no permission dialog for it, neither its own prompt nor one with `make-it-ship:`, and the critic's answer has the line `Recorded: plan-critic`.",
      '3. In the review phase, `make-it-ship:spec-reviewer` and `make-it-ship:quality-reviewer` each run the record command for their kind the same way, with no permission dialog, and answer with `Recorded: spec` or `Recorded: quality`.',
      '4. `mis status --json` lists one `reviews` entry for each agent dispatched, with the counts that agent returned, and the session recorded none of these reviews itself.',
      'Pass: 2 to 4 behave as described.'],
    ko: [`| 16 | ${KO} | 점검하지 않음: 테스트는 Markdown 리뷰를 담은 기록 명령을 플러그인의 PermissionRequest hook에 주고, hook은 기본 권한 모드에서 이를 허용함(2026-12-07). 실제 세션에서 리뷰어나 critic이 실행한 적은 없음 | | | |`,
      `## 16. ${KO}`,
      `1.4.1부터 run의 계획 비평과 리뷰 단계에서 critic과 각 리뷰어는 브리프가 준 \`mis review add\` 명령으로 자기 리뷰를 직접 기록합니다. 이 명령은 플러그인의 절대 경로를 그대로 쓴 형태(\`node "<absolute path>/scripts/mis.mjs" review add <kind> - <<'MIS'\`)이며, 플러그인의 PermissionRequest hook이 이 형태를 허용합니다. 테스트는 이 명령을 hook에 줍니다. 이 점검은 새 세션의 실제 에이전트가 Claude Code의 기본 권한 모드에서 이 명령에 권한 확인 창을 받지 않는지 확인합니다.`,
      `1. 기본 설정인 새 셸에서(점검 1처럼 \`export MIS_STATE_HOME="$(mktemp -d)"\`) \`demo a /tmp/mc16 && cd /tmp/mc16\`를 실행하고, \`claude --plugin-dir "$MIS"\`로 기본 권한 모드의 새 Claude Code 세션을 시작해 \`/make-it-ship:run Implement docs/feature-request.md. Use standard mode.\`를 입력합니다.`,
      '2. 계획 승인 전에 critic이 브리프가 준 기록 명령을 Bash 호출 한 번으로 실행합니다. Claude Code는 이 명령에 권한 확인 창을 띄우지 않으며(자체 프롬프트도, `make-it-ship:`이 적힌 창도 없음), critic의 답에는 `Recorded: plan-critic` 줄이 있습니다.',
      '3. 리뷰 단계에서 `make-it-ship:spec-reviewer`와 `make-it-ship:quality-reviewer`도 각자 종류의 기록 명령을 같은 방식으로 권한 확인 창 없이 실행하고, `Recorded: spec`이나 `Recorded: quality`로 답합니다.',
      '4. `mis status --json`은 보낸 에이전트마다 `reviews` 항목을 하나씩, 그 에이전트가 돌려준 숫자와 함께 보여 주며, 세션은 이 리뷰들을 직접 기록하지 않았습니다.',
      '통과: 2부터 4까지가 설명대로 동작합니다.'],
  };
  for (const [t, f] of [[en, 'en'], [ko, 'ko']]) {
    const all = t.split('\n');
    for (const l of lines[f]) assert.ok(all.includes(l), `${f}: ${l}`);
    assert.ok(t.indexOf(`\n## 16. `) > t.indexOf('\n## 15. '), `${f}: section 16 follows section 15`);
  }
  lines.en.slice(2).forEach((l, i) => assert.deepEqual(codeSpans(lines.ko[i + 2]), codeSpans(l), `the same code spans: ${l}`));
});

// G47 (run 20261207-0930-f6d0), spec re-review round 3: the reference's agent list no longer says the implementer always works in its
// own worktree; delegated without one it works in the session's checkout.
test('G47: the reference names where the implementer works, in both languages', () => {
  assert.ok(readFileSync(join(ROOT, 'docs/reference.md'), 'utf8').includes("`implementer` (one run task, in its own worktree in a parallel run)"));
  assert.ok(readFileSync(join(ROOT, 'docs/reference.ko.md'), 'utf8').includes("`implementer`(run 작업 하나, 병렬 run에서는 자기 worktree에서)"));
});

// X15 (run 20261211-1105-e734): Before, step 1 said you confirm .make-it-ship.json before it is written, also with questions off; the memory
// key left out a --separate-git-dir repository, which memstore.mjs keys by its working tree; and the reference named neither which()'s
// absolute PATH entries (doctor's coding agents) nor a check's output keeping a multi-byte character split between two reads (runTree); now
// it does, the same code spans in both languages. The 1.4.0 Not checked list stays out of public docs (the user's answer).
test('X15: docs/reference (en, ko): init with questions on and off, a check\'s output keeps a split multi-byte character, the --separate-git-dir memory key, doctor\'s absolute PATH entries', () => {
  const [en, ko] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const line = (t, start) => t.split('\n').find((l) => l.startsWith(start)) ?? '';
  for (const [[e, eLine], [k, kLine]] of [
    [['`mis init` proposes `.make-it-ship.json`, which holds the check commands (detected from `package.json`, Python tests, a `Makefile`, Cargo, Go, or SwiftPM). With questions on you confirm it before it is written; with questions off (the default) the agent writes it and says so in its final message.', '1. **Setup.** '],
      ['`mis init`은 `.make-it-ship.json`을 제안합니다. 이 파일에는 check 명령이 들어 있으며 `package.json`, Python 테스트, `Makefile`, Cargo, Go, SwiftPM에서 찾아냅니다. 질문 설정이 켜져 있으면 사용자가 확인한 뒤에 기록하고, 꺼져 있으면(기본값) 에이전트가 기록한 뒤 마지막 메시지에서 그렇게 했다고 밝힙니다.', '1. **설정.** ']],
    [['A check that times out is stopped with its whole process tree (SIGTERM, then SIGKILL after 2 s). A check\'s output keeps a multi-byte character that is split between two reads (it does not become U+FFFD). A failed check names its failing tests', '   For CI, '],
      ['시간을 넘긴 check는 프로세스 트리 전체를 멈춥니다(SIGTERM, 2초 뒤 SIGKILL). check의 출력은 두 번의 읽기 사이에 나뉜 멀티바이트 문자도 그대로 지킵니다(U+FFFD가 되지 않음). 실패한 check는', '   CI에서는 ']],
    [['A bare repository without a remote is keyed by its own directory (its linked worktree keeps the parent folder\'s key; a container layout\'s root, whose `.git` file points at a bare `.bare`, is keyed by the `.bare` directory), a `--separate-git-dir` repository without a remote by its working tree (each linked worktree of it by its own path), and a submodule without a remote by its own checkout;', '- **One store for all projects '],
      ['원격 없는 bare 저장소는 그 저장소 디렉터리로, 원격 없는 `--separate-git-dir` 저장소는 작업 트리로(그 linked worktree는 각자 자기 경로로), 원격 없는 서브모듈은 자기 체크아웃으로 구분합니다. 원격이 없으면 bare 저장소의 linked worktree는 상위 폴더 키를 그대로 쓰고, `.git` 파일이 bare `.bare`를 가리키는 컨테이너 구조의 최상위는 `.bare` 디렉터리로 구분합니다.', '- **모든 프로젝트를 한 곳에']],
    [['questions (`questions`, the same way, see **Questions**) and which coding agents are on PATH (absolute entries only), and whether', '- `mis doctor [--json]`'], ['질문 설정(`questions`, 같은 방식. **질문 설정** 참고), PATH(절대 경로 항목만)에 있는 코딩 에이전트를 점검하고,', '- `mis doctor [--json]`']],
  ]) {
    assert.ok(line(en, eLine).includes(e), `en: ${e}`); assert.ok(line(ko, kLine).includes(k), `ko: ${k}`);
    assert.deepEqual(codeSpans(k), codeSpans(e), `the same code spans: ${e}`);
  }
  assert.doesNotMatch(line(en, '1. **Setup.** '), /\. You confirm it before it is written\./);
  assert.doesNotMatch(line(ko, '1. **설정.** '), /파일은 사용자가 확인한 뒤에만 기록합니다/);
});

// L7d (run 20261211-1105-e734): Before, README :154 gave mis as node scripts/mis.mjs, which reads as a command, and that relative form gets
// the permission dialog; now both READMEs say the skills call it by its absolute path, the only form the plugin auto-approves
test('L7d: both READMEs say the skills call mis by its absolute path, the only auto-approved form', () => {
  const [en, ko] = ['README.md', 'README.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const E = '\n`mis` is the plugin\'s `scripts/mis.mjs`; the skills call it for you by its absolute path, `node "<plugin root>/scripts/mis.mjs" …`, the only form that is auto-approved. `mis help commands` prints all 90 from the code.\n';
  const K = '\n`mis`는 플러그인의 `scripts/mis.mjs`이며, 스킬이 절대 경로 형태인 `node "<plugin root>/scripts/mis.mjs" …`로 대신 실행합니다. 자동 허용되는 형태는 이것뿐입니다. 90개 전체 목록은 `mis help commands`가 코드에서 읽어 출력합니다.\n';
  assert.ok(en.includes(E), 'en'); assert.ok(ko.includes(K), 'ko');
  assert.deepEqual(codeSpans(K), codeSpans(E), 'the same code spans in both languages');
  for (const t of [en, ko]) assert.doesNotMatch(t, /`node scripts\/mis\.mjs`/);
});

// X15 r0 (run 20261211-1105-e734): Before, README's first-run sentence said to confirm the drafted .make-it-ship.json, also with questions
// off, where the agent writes it and says so (the reference's step 1 since X15); now both READMEs say what each setting does
test('X15: both READMEs say how the drafted .make-it-ship.json is written with questions on and off', () => {
  const [en, ko] = ['README.md', 'README.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const E = 'On the first run it detects your test and build commands and drafts `.make-it-ship.json`: with questions on you confirm it before it is written, and with questions off (the default) the agent writes it and says so. Check it either way, because this file decides what must pass.';
  const K = '처음 실행하면 테스트·빌드 명령을 찾아 `.make-it-ship.json` 초안을 만듭니다. 질문 설정이 켜져 있으면 기록하기 전에 사용자가 확인하고, 꺼져 있으면(기본값) 에이전트가 기록한 뒤 그렇게 했다고 밝힙니다. 이 파일이 "무엇이 통과해야 검증된 것인가"를 정하므로 어느 쪽이든 내용을 확인하세요.';
  assert.ok(en.includes(E), 'en'); assert.ok(ko.includes(K), 'ko');
  assert.deepEqual(codeSpans(K), codeSpans(E), 'the same code spans in both languages');
  assert.doesNotMatch(en, /; confirm it, because this file decides/);
});

// T8 (run 20261211-1105-e734): Before, the agents-list row was described as type and running time; now with model, effort and the current activity, in both languages.
test('docs/reference (en, ko), the hud skill and the part list: the agents-list row names model, effort and activity, with identical code spans', async () => {
  const [ref, refKo, skill] = ['docs/reference.md', 'docs/reference.ko.md', 'skills/hud/SKILL.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const { HUD_ITEMS } = await import('../../scripts/lib/hud-items.mjs');
  assert.match(HUD_ITEMS['agents-list'], /model, effort, running time and current activity/);
  assert.match(skill, /with its type, model, effort, running time and current activity/);
  const spans = (t) => t.slice(t.indexOf('`agents-list`'), t.indexOf('`bg`')).match(/`[^`]+`/g);
  assert.deepEqual(spans(refKo), spans(ref));
  assert.ok(spans(ref).includes('`implementer sonnet 5.5 medium 12m34s Implement T7 agent models per role`'));
  assert.match(ref, /agents-list.{0,40}type, `model`, `effort`, running time and current activity/);
  assert.match(refKo, /`agents-list`\(.{0,40}`model`, `effort`, 실행 시간, 현재 작업/);
});

// 1.5.0 (run 20261215-1322-e1d4, T7): fast mode in the reference, both READMEs, the version files and the changelog
test('docs/reference (en, ko): the Fast runs paragraph (the flag, what it changes and does not, parallel.max, linked checkouts, the WIP commit, mis worktree unwip, the limits) and the auto-approved worktree unwip with the commit hooks', () => {
  const read = (f) => readFileSync(join(ROOT, f), 'utf8');
  const fast = (f) => { const t = read(f), i = t.indexOf(f.endsWith('.ko.md') ? '   **빠른 실행:**' : '   **Fast runs:**'); return i < 0 ? '' : t.slice(i, t.indexOf('\n5. **', i)); };
  const [en, ko] = [fast('docs/reference.md'), fast('docs/reference.ko.md')];
  assert.ok(en && ko, 'both references have the Fast runs paragraph');
  assert.deepEqual(codeSpans(ko), codeSpans(en), 'the same code spans in both languages');
  const says = [
    ['`mis start --fast` (only the exact word; `mis status` shows `Fast:` and the report\'s decisions list names it)', '`mis start --fast`(정확한 단어만 인정하며, `mis status`가 `Fast:`를 보여 주고 보고서의 결정 목록에 적힙니다)'],
    ['the run skill uses the parallel phase without asking whenever `mis parallel plan` gives a wave of 2 or more tasks, and `mis worktree add` commits uncommitted changes itself (the WIP commit) instead of refusing',
      'run 스킬은 `mis parallel plan`이 작업 2개 이상의 wave를 내면 묻지 않고 병렬 단계를 쓰고, `mis worktree add`는 커밋하지 않은 변경을 거부하는 대신 스스로 커밋합니다(WIP 커밋)'],
    ['It does not change plan approval, questions, the guard, the reviews (one full review per required kind after the last wave), `mis check` after each wave or `mis verdict`; a run that is not fast still refuses uncommitted changes at `mis worktree add` and `mis worktree merge`.',
      '계획 승인, 질문, guard, 리뷰(마지막 wave 뒤 필요한 종류마다 전체 리뷰 한 번), 각 wave 뒤의 `mis check`, `mis verdict`는 바꾸지 않습니다. 빠르지 않은 run은 `mis worktree add`와 `mis worktree merge`에서 커밋하지 않은 변경을 여전히 거부합니다.'],
    ['Every run, fast or not, splits `mis parallel plan` into waves of at most `parallel.max` tasks (`mis config set parallel.max <n>`, a positive whole number, default 3); the plan prints `max`.',
      '빠른 run이든 아니든 모든 run에서 `mis parallel plan`은 wave를 최대 `parallel.max`개 작업으로 나눕니다(`mis config set parallel.max <n>`, 양의 정수, 기본 3). 계획은 `max`를 출력합니다.'],
    ['`mis worktree add` and `mis worktree merge` work from the main working tree or from any linked checkout (an IDE worktree, a `mis session` worktree), and are refused from a task or team worktree (a `mis/<x>/<y>` branch, or a folder directly in `.worktrees` named `<runId>-<task>` or `team-<id>-w<N>`); a merge must run in the checkout whose add made the worktree.',
      '`mis worktree add`와 `mis worktree merge`는 메인 작업 트리나 연결된 어느 checkout(IDE worktree, `mis session` worktree)에서도 동작하며, task나 team worktree(`mis/<x>/<y>` 브랜치, 또는 `.worktrees` 바로 아래의 `<runId>-<task>`나 `team-<id>-w<N>` 폴더)에서는 거부됩니다. merge는 add가 worktree를 만든 checkout에서 해야 합니다.'],
    ['The WIP commit (a fast add only, after all of add\'s other checks) has the message `mis: WIP before the worktrees of run <id>`. It stages every tracked change, the untracked files a plan task names (a task\'s file or a match of its glob) and an untracked `.make-it-ship.json`; other untracked files stay untracked and block neither add nor merge. `commit.gpgsign` is off for it and the commit hooks run.',
      'WIP 커밋(빠른 add만, add의 다른 모든 검사 뒤)의 메시지는 `mis: WIP before the worktrees of run <id>`입니다. 추적 중인 변경 전부, 계획의 작업이 이름으로 든 추적 안 된 파일(작업의 파일이거나 glob에 맞는 것), 추적 안 된 `.make-it-ship.json`을 stage하며, 다른 추적 안 된 파일은 그대로 두고 add와 merge를 막지 않습니다. 이 커밋에는 `commit.gpgsign`을 끄고 커밋 훅은 실행합니다.'],
    ['It is refused, with no commit and no worktree, during a merge, rebase, cherry-pick or revert, with unmerged paths, intent-to-add paths, or paths staged and changed again; a failed commit (a hook, no identity) puts the index back and a failed `git worktree add` undoes the commit.',
      'merge, rebase, cherry-pick, revert가 진행 중이거나, 병합되지 않은 경로, intent-to-add 경로, stage한 뒤 다시 바뀐 경로가 있으면 커밋도 worktree도 없이 거부합니다. 커밋이 실패하면(훅, 작성자 없음) index를 되돌리고, `git worktree add`가 실패하면 커밋을 취소합니다.'],
    ['It is local and never pushed; the add\'s result and `mis status` (`WIP:` lines) list each WIP commit still on the branch with `mis worktree unwip` as its undo.',
      '커밋은 로컬에만 있고 push하지 않으며, add의 결과와 `mis status`(`WIP:` 줄)가 브랜치에 남은 WIP 커밋마다 되돌리는 방법으로 `mis worktree unwip`을 보여 줍니다.'],
    ['`mis worktree unwip` runs `git reset --soft` to the parent of the earliest WIP commit on the branch and puts the index back as it was before that commit (`git read-tree`), so every change stays in the working tree, files the run created and the committed `.make-it-ship.json` are untracked again, and the tree hash stays the same (the `mis check` evidence stays current).',
      '`mis worktree unwip`은 브랜치에서 가장 이른 WIP 커밋의 부모로 `git reset --soft`를 하고 index를 그 커밋 전 상태로 되돌리므로(`git read-tree`) 모든 변경이 작업 트리에 남고, run이 만든 파일과 커밋된 `.make-it-ship.json`은 다시 추적되지 않으며, 트리 해시는 그대로입니다(`mis check` 증거가 유효하게 남음).'],
    ['The merge and task commits after the WIP commit leave the branch too, and it prints every commit it takes off, commits made by hand included.',
      'WIP 커밋 뒤의 merge와 작업 커밋도 브랜치에서 빠지며, 손으로 만든 커밋을 포함해 빼낸 커밋을 모두 출력합니다.'],
    // G45 (run 20261215-1322-e1d4, review round 2): unwip acts on this checkout's branch; a WIP commit counts whenever it is on the branch again
    ['It takes off the WIP commits on this checkout\'s branch; when they are only on the branch of the checkout that made them (not this checkout\'s) it is refused, naming that checkout, and it is refused, naming up to 5 of them with the count, when the branch holds commits that are not after the WIP commit (a branch merged in from elsewhere), since the reset would take those off too; the refusal names `git rebase --onto <parent> <WIP commit>` for taking the WIP commit off by hand and `git cherry-pick --no-commit <WIP commit>` for getting its changes back uncommitted. It refuses, changing nothing, an index with unmerged, intent-to-add or staged-and-changed-again paths.',
      '이 checkout의 브랜치에 있는 WIP 커밋을 빼내며, 그 커밋을 만든 checkout의 브랜치에만 있고 이 checkout의 것이 아니면 그 checkout을 알리며 거부하고, 브랜치에 WIP 커밋 뒤가 아닌 커밋이 있으면(다른 곳에서 병합해 들어온 브랜치) 그 reset이 그 커밋까지 빼내므로 그 커밋을 최대 5개까지 개수와 함께 알리며 거부하고, 거부 메시지는 WIP 커밋을 직접 빼내는 `git rebase --onto <parent> <WIP commit>`과 그 변경을 커밋하지 않은 상태로 되살리는 `git cherry-pick --no-commit <WIP commit>`을 알려 줍니다. 병합되지 않은 경로, intent-to-add 경로, stage한 뒤 다시 바뀐 경로가 index에 있으면 아무것도 바꾸지 않고 거부합니다.'],
    ['It is refused while a worktree of the run is unmerged unless the run is REPORTED, BLOCKED or CANCELLED, does nothing when no WIP commit is on the branch, and fails, changing nothing, when the saved index was pruned (`git gc --prune=now`), naming `git reset --soft <parent>`.',
      'run의 worktree가 병합되지 않았으면 run이 REPORTED, BLOCKED, CANCELLED가 아닌 한 거부하고, 브랜치에 WIP 커밋이 없으면 아무것도 하지 않으며, 저장해 둔 index가 정리되었으면(`git gc --prune=now`) 아무것도 바꾸지 않고 실패하면서 `git reset --soft <parent>`를 안내합니다.'],
    ['Its limit: `skip-worktree` and `assume-unchanged` marks are not kept, since the index is rebuilt from the saved tree. A recorded WIP commit counts whenever it is on the branch (this checkout\'s or the one that made it), also after it came back by a merge or a `git reset`: `mis verdict` is PARTIAL while one does.',
      '한계: index를 저장한 트리에서 다시 만들기 때문에 `skip-worktree`와 `assume-unchanged` 표시는 유지되지 않습니다. 기록된 WIP 커밋은 브랜치(이 checkout의 것이나 만든 checkout의 것)에 있으면 merge나 `git reset`으로 다시 돌아온 경우에도 셈에 들어가며, 그동안 `mis verdict`는 PARTIAL입니다.'],
    ['A new `mis start` is refused while a finished run\'s WIP commit is still on the branch (it names `mis worktree unwip`), and `mis cancel` lists those commits.',
      '끝난 run의 WIP 커밋이 아직 브랜치에 있으면 새 `mis start`는 거부되고(`mis worktree unwip`을 안내), `mis cancel`은 그 커밋을 나열합니다.'],
    ['Two limits: a gitignored `.make-it-ship.json` is not in the WIP commit, so the task worktrees have no config and an implementer\'s `mis check` there is BLOCKED; and a slow `pre-commit` hook runs while mis holds its state lock, so other mis commands wait up to 30 s (`MIS_LOCK_WAIT_MS`) and then fail.',
      '한계 둘: git이 무시하는 `.make-it-ship.json`은 WIP 커밋에 없으므로 task worktree에 설정이 없고 거기서 implementer의 `mis check`는 BLOCKED가 됩니다. 느린 `pre-commit` 훅은 mis가 상태 잠금을 쥔 채 실행되므로 다른 mis 명령은 최대 30초(`MIS_LOCK_WAIT_MS`) 기다린 뒤 실패합니다.'],
    ['A conflict in a fast run goes first to a `make-it-ship:implementer` dispatched into that worktree with the conflicted files, then to the session.',
      '빠른 run의 충돌은 먼저 충돌한 파일과 함께 그 worktree로 보낸 `make-it-ship:implementer`에게 가고, 그다음 세션에게 갑니다.'],
  ];
  for (const [e, k] of says) { assert.ok(en.includes(e), `en: ${e}`); assert.ok(ko.includes(k), `ko: ${k}`); }
  for (const f of ['docs/reference.md', 'docs/reference.ko.md']) for (const s of ['mis tokens', 'mis status --counts', '8,000']) assert.ok(read(f).includes(s), `${f}: ${s}`); // G52
  const mis = (f) => { const t = read(f), i = t.indexOf('\n- **`mis` commands without prompts:**') < 0 ? t.indexOf('\n- **묻지 않는 `mis` 명령:**') : t.indexOf('\n- **`mis` commands without prompts:**'); return t.slice(i + 1, t.indexOf('\n- ', i + 1)); };
  const [men, mko] = [mis('docs/reference.md'), mis('docs/reference.ko.md')];
  assert.ok(men.includes('`worktree add`, `worktree merge`, `worktree unwip`, `bench`, `tokens` and `ship`') && mko.includes('`worktree add`, `worktree merge`, `worktree unwip`, `bench`, `tokens`, `ship`'), 'worktree unwip in the approved list');
  assert.ok(men.includes('`mis worktree unwip` is approved too (it moves this checkout\'s branch and index, nothing is pushed), and a fast `mis worktree add` also runs the `pre-commit`, `prepare-commit-msg`, `commit-msg` and `post-commit` hooks without a dialog.'), 'en: unwip and the four commit hooks');
  assert.ok(mko.includes('`mis worktree unwip`도 허용합니다(이 checkout의 브랜치와 index만 옮기며 push하지 않음). 빠른 `mis worktree add`는 `pre-commit`, `prepare-commit-msg`, `commit-msg`, `post-commit` 훅도 확인 창 없이 실행합니다.'), 'ko: unwip and the four commit hooks');
  const cfg = (f) => read(f).split('\n').find((l) => l.startsWith('- `mis config get [key]`'));
  assert.ok(cfg('docs/reference.md').includes('`parallel.max` (`a positive whole number (default 3): the most tasks one wave of mis parallel plan holds, so at most that many implementers run at once`)'), 'en: parallel.max in the config line');
  assert.ok(cfg('docs/reference.ko.md').includes('`parallel.max`(`a positive whole number (default 3): the most tasks one wave of mis parallel plan holds, so at most that many implementers run at once`)'), 'ko: parallel.max in the config line');
});

test('README.md and README.ko.md name fast mode and say version 1.9.3, package.json and plugin.json are 1.9.3 and CHANGELOG.md keeps the 1.5.0 entry below 1.9.3, 1.9.2, 1.9.1, 1.9.0, 1.8.0, 1.7.0, 1.6.1, 1.6.0 and 1.5.1', () => {
  const read = (f) => readFileSync(join(ROOT, f), 'utf8');
  assert.ok(read('README.md').split('\n').some((l) => l.startsWith('`/make-it-ship:run`') && l.includes('`mis start --fast`')), 'README.md names fast mode');
  assert.ok(read('README.ko.md').split('\n').some((l) => l.startsWith('`/make-it-ship:run`') && l.includes('`mis start --fast`')), 'README.ko.md names fast mode');
  for (const f of ['README.md', 'README.ko.md']) assert.ok(read(f).includes('![version 1.9.3](https://img.shields.io/badge/version-1.9.3-blue)'), `${f}: the badge`);
  for (const f of ['package.json', '.claude-plugin/plugin.json']) assert.equal(JSON.parse(read(f)).version, '1.9.3', f); // G57 (run 20261221-0820-f28e): Before, 1.9.2; now 1.9.3
  const log = read('CHANGELOG.md'), i = log.indexOf('## 1.5.0 — 2026-12-15\n');
  const j = log.indexOf('## 1.5.1 — 2026-12-16\n');
  assert.ok(log.indexOf('## 1.6.0 — 2026-12-16\n') > 0 && log.indexOf('## 1.6.0 — 2026-12-16\n') < j && j < i, 'the 1.6.0 entry is on top, above 1.5.1');
  const f = log.slice(log.indexOf('## 1.6.0 — 2026-12-16\n'), j);
  const k = log.indexOf('## 1.6.1 — 2026-12-16\n'); // G50: the plan-stage trials
  const k9 = log.indexOf('## 1.9.0 — 2026-12-17\n'); // G53: codex and gemini HUD parts, update check offline, worktree merge by refs/heads, delegate scope note
  assert.ok(k9 > 0 && k9 < log.indexOf('## 1.8.0 — 2026-12-17\n'), 'the 1.9.0 entry is above 1.8.0');
  const k91 = log.indexOf('## 1.9.1 — 2026-12-18\n'); // G55: a game naming neither 3D nor 2D is asked which
  assert.ok(k91 > 0 && k91 < k9, 'the 1.9.1 entry is above 1.9.0');
  const k92 = log.indexOf('## 1.9.2 — 2026-12-18\n'); // G56: a second start while a runner works is skipped as active
  assert.ok(k92 > 0 && k92 < k91, 'the 1.9.2 entry is above 1.9.1');
  const k93 = log.indexOf('## 1.9.3 — 2026-12-21\n'); // G57: Gemini's limit from the newest session record of either kind
  assert.ok(k93 > 0 && k93 < k92 && log.indexOf('\n## ') === k93 - 1, 'the 1.9.3 entry is on top, above 1.9.2');
  for (const s of ['`.jsonl`', 'v0.39', 'subagent']) assert.ok(log.slice(k93, k92).includes(s), `the 1.9.3 entry says ${s}`);
  for (const s of ['`a runner is active`', '`no ready TODO task`', '`--detach`']) assert.ok(log.slice(k92, k91).includes(s), `the 1.9.2 entry says ${s}`);
  for (const s of ['`game-3d`', 'questions off', '`claude -p`']) assert.ok(log.slice(k91, k9).includes(s), `the 1.9.1 entry says ${s}`);
  for (const s of ['`codex`', '`gemini`', '`providers`', 'lower bound', '`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`', '`PLAIN_VERSION`', '`refs/heads/<branch>`', 'git rebase --onto', 'git cherry-pick --no-commit', 'scope note']) assert.ok(log.slice(k9, log.indexOf('## 1.8.0 — 2026-12-17\n')).includes(s), `the 1.9.0 entry says ${s}`);
  for (const f of ['docs/reference.md', 'docs/reference.ko.md']) for (const s of ['`codex`', '`gemini`', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'git rebase --onto', 'git cherry-pick --no-commit', 'refs/heads/<', 'owner/repo']) assert.ok(read(f).includes(s), `${f} says ${s}`);
  const k8 = log.indexOf('## 1.8.0 — 2026-12-17\n'); // G52: mis tokens, status --counts, short skill descriptions, test waits
  const k7 = log.indexOf('## 1.7.0 — 2026-12-17\n'); // G51: the design review, flows, qa-flow, MIS_SHOTS
  assert.ok(k8 > 0 && k8 < k7, 'the 1.8.0 entry is on top, above 1.7.0');
  for (const s of ['`mis tokens`', '`mis status --counts`', 'skill descriptions', 'left unchanged', '16.9M', '68.9M', '38M']) assert.ok(log.slice(k8, k7).includes(s), `the 1.8.0 entry says ${s}`);
  assert.ok(k7 > 0 && k7 < k, 'the 1.7.0 entry is on top of 1.6.1');
  for (const s of ['design review', 'flows', '`qa-flow`', '`MIS_SHOTS`']) assert.ok(log.slice(k7, k).includes(s), `the 1.7.0 entry says ${s}`);
  for (const r of ['README.md', 'README.ko.md']) assert.ok(read(r).includes('`design-reviewer`') && !/21 subagents|서브에이전트 21개/.test(read(r)), `${r} lists design-reviewer in 22 subagents`);
  assert.ok(read('adapters/codex/AGENTS.md').includes('`design-reviewer`'), 'AGENTS.md lists design-reviewer');
  assert.ok(k > 0 && k < log.indexOf('## 1.6.0 — 2026-12-16\n'), 'the 1.6.1 entry is above 1.6.0');
  const g = log.slice(k, log.indexOf('## 1.6.0 — 2026-12-16\n'));
  for (const s of ['`claude -p`', 'manual check 18', 'AskUserQuestion']) assert.ok(g.includes(s), `the 1.6.1 entry says ${s}`);
  for (const s of ['`mis setup failover`', '`mis delegate`', '`mis usage`', '`StopFailure`', '`Stop`', 'manual check 17', 'Gemini']) assert.ok(f.includes(s), `the 1.6.0 entry says ${s}`);
  for (const r of ['README.md', 'README.ko.md']) assert.ok(read(r).split('\n').some((l) => l.startsWith('`/make-it-ship:run`') && l.includes('`mis setup failover`')), `${r} names model failover`);
  assert.ok(i > 0 && i < log.indexOf('## 1.4.2 — 2026-12-11'), 'the 1.5.0 entry is above 1.4.2');
  const entry = log.slice(i, log.indexOf('\n## ', i + 1));
  for (const s of ['`mis start --fast`', '`parallel.max`', 'WIP commit', '`mis worktree unwip`', 'linked checkout', '`make-it-ship:implementer`', '69 s', '45 s', '-35%', '+12.9%', '+1.4%']) assert.ok(entry.includes(s), `the entry says ${s}`);
});

// G51 (run 20261217-0807-8858): the reference names the plan's flows, the qa-flow check with MIS_SHOTS and the required design review, in both languages.
test('docs/reference (en, ko): the flows field, the qa-flow check and the design-reviewer, with the same code spans', () => {
  const [ref, refKo] = ['docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const row = (t, n) => t.split('\n').find((l) => l.startsWith(`${n}. **`)) ?? '';
  const spans = (t) => [...t.matchAll(/`[^`\n]+`/g)].map((m) => m[0]).sort();
  for (const [t, f] of [[ref, 'en'], [refKo, 'ko']]) {
    for (const s of ['`flows`', '`qa-flow`', '`MIS_SHOTS`', '`FLOW <id> PASS`', '`design-reviewer`', '`docs/make-it-ship/<run>/screens`']) assert.ok(row(t, 6).includes(s), `${f} step 6: ${s}`);
    assert.ok(t.split('\n').find((l) => l.startsWith('- **') && l.includes('`qa-tester`')).includes('`design-reviewer`'), `${f}: the read-only list has design-reviewer`);
  }
  const add = (t) => spans(row(t, 6)).filter((c) => /flows|qa-flow|MIS_SHOTS|FLOW|design-reviewer|screens/.test(c));
  assert.deepEqual(add(refKo), add(ref), 'the same new code spans in both languages');
});
