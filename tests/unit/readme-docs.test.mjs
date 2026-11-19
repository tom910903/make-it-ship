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

for (const f of ['README.md', 'README.ko.md', 'docs/manual-checks.md']) {
  test(`${f}: every /make-it-ship:<skill> and mis <command> it names exists`, () => {
    assert.ok(existsSync(join(ROOT, f)), `${f} exists`);
    assert.deepEqual(unknownNames(readFileSync(join(ROOT, f), 'utf8')), { skills: [], commands: [] });
  });
}

test('README.md and README.ko.md link to each other', () => {
  assert.match(readFileSync(join(ROOT, 'README.md'), 'utf8'), /\]\(README\.ko\.md\)/);
  assert.match(readFileSync(join(ROOT, 'README.ko.md'), 'utf8'), /\]\(README\.md\)/);
});

test('both READMEs give every PARTIAL reason, say rejecting approval stops the run, and match each other', () => {
  const en = readFileSync(join(ROOT, 'README.md'), 'utf8'), ko = readFileSync(join(ROOT, 'README.ko.md'), 'utf8');
  const row = (t) => t.split('\n').find((l) => l.startsWith('| `PARTIAL`'));
  assert.match(row(en), /unmerged task worktrees/); assert.match(row(en), /no required checks defined/);
  assert.match(row(ko), /병합하지 않은 task worktree/); assert.match(row(ko), /필수 check가 정의되지 않음/);
  // G13: with the guard on, its question is the approval; with it off the plan is approved with no question (user decision)
  assert.match(en, /With the guard on, \*\*you approve\*\* the goal, tasks, acceptance criteria and required checks in its question; nothing is built before that, and declining stops the run\. With it off the agent shows the plan and goes on with no question; the approval is recorded with no guard question, which `mis status` and the report show, and you can stop or change the run at any time by saying so\./);
  assert.match(ko, /guard가 켜져 있으면 목표, 작업, 완료 기준, 필수 check를 보고 guard의 질문에서 \*\*사용자가 승인\*\*해야 구현을 시작합니다\. 거절하면 그 자리에서 멈춥니다\. 꺼져 있으면 에이전트가 계획을 보여 준 뒤 묻지 않고 진행하며, 이 승인은 guard 질문 없이 기록되어 `mis status`와 보고서에 나옵니다\. 대화에서 말하면 언제든 run을 멈추거나 바꿀 수 있습니다\./);
  assert.match(en, /Going over `limits` makes the run `BLOCKED`/); assert.match(ko, /`limits`를 넘으면/);
  assert.match(en, /written in Korean/); assert.match(ko, /한국어로 작성/);
  for (const t of [en, ko]) assert.match(t, /mis init --layout --write/);
});

test('both READMEs: screen tasks go to the designer in Standard and Full (Quick builds them in the session); an unattended run has no time cap', () => {
  const en = readFileSync(join(ROOT, 'README.md'), 'utf8'), ko = readFileSync(join(ROOT, 'README.ko.md'), 'utf8');
  assert.match(en, /In Standard and Full a task that builds or changes screens goes to the `designer` agent whatever the number of tasks; in Quick the session builds screens itself\./);
  assert.match(ko, /Standard와 Full에서 화면을 만들거나 바꾸는 작업은 작업 수와 상관없이 `designer` 에이전트가 맡고, Quick에서는 세션이 직접 만듭니다\./);
  assert.match(en, /Going over `limits` makes the run `BLOCKED`; continuing needs `mis approve continue`, which asks you when the guard is on; with it off the agent runs it with no question past the runtime limit \(recorded with no guard question\) and leaves the retry limit to you\. A run started with `mis start --unattended` \(with the guard on it asks you once; with it off nothing asks\) has no time cap: [^\n]*the retry limit and a persistent loop's `--max` remain\./);
  assert.match(ko, /`limits`를 넘으면 run이 `BLOCKED`가 되고, 계속하려면 `mis approve continue`가 필요합니다\. guard가 켜져 있으면 이 명령이 사용자에게 묻고, 꺼져 있으면 실행 시간 한도에서는 에이전트가 묻지 않고 실행하며\(guard 질문 없이 기록\) 재시도 한도는 사용자에게 맡깁니다\. `mis start --unattended`로 시작한 run\(guard가 켜져 있으면 한 번 묻고, 꺼져 있으면 묻지 않음\)은 시간 상한이 없어서 [^\n]*재시도 상한과 지속 루프의 `--max`는 그대로 남습니다\./);
  assert.match(en, /^- \*\*Limits:\*\*[^\n]*`mis start --unattended`[^\n]*lifting the retry limit/m);
  assert.match(ko, /^- \*\*한계:\*\*[^\n]*`mis start --unattended`[^\n]*재시도 상한 해제/m);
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

// G13: the guard is off by default; G11 and G14 in the reference. Approvals with it off are "recorded with no guard question", never
// "without a person" (a person may have approved in the conversation).
test('README and docs/reference (en, ko): the guard is off by default and what each state does; plans and specs are not asked about; failing test names', () => {
  const [en, ko, ref, refKo] = ['README.md', 'README.ko.md', 'docs/reference.md', 'docs/reference.ko.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const guard = (t) => t.split('\n').find((l) => /^\*\*(The guard|guard)\.\*\*/.test(l)) ?? ''; // the README paragraph
  for (const re of [/It is off by default; `mis setup guard on` \(or `mis config set guard on`\) turns it on/, /\*\*Off:\*\* nothing asks first: push, installs, sending repository content to other services, destructive commands and `mis launch` without permission prompts are not asked about/,
    /approvals are recorded with no guard question/, /team workers keep every question/, /Turning the guard off while it is on asks; turning it on never does/, /cannot be read counts as on/]) assert.match(guard(en), re);
  for (const re of [/기본값은 꺼짐입니다\. `mis setup guard on`\(또는 `mis config set guard on`\)으로 켜고/, /\*\*꺼져 있으면:\*\* 아무것도 먼저 묻지 않습니다\. push, 설치, 다른 서비스로 저장소 내용 보내기, 파괴적 명령, 권한 프롬프트 없는 `mis launch`도 묻지 않습니다\./,
    /승인은 guard 질문 없이 기록되어/, /팀 작업자는 모든 질문을 그대로 받으며/, /켜져 있을 때 끄는 것은 묻고, 켜는 것은 묻지 않습니다/, /읽을 수 없으면 켜진 것으로 봅니다/]) assert.match(guard(ko), re);
  for (const re of [/^- \*\*Guard \(off by default\):\*\*[^\n]*`mis setup guard on\|off` \(or `mis config set guard on\|off`\)/m, /^- \*\*Guard[^\n]*recorded with no guard question/m, /^- \*\*Guard[^\n]*Team workers \(`MIS_TEAM_ID`\) keep every question/m,
    /^- \*\*Guard[^\n]*While it is on, setting it to anything but `on` asks/m, /^- \*\*Guard[^\n]*anything else \(another value, invalid JSON, an unreadable file, a broken symlink\) means on/m,
    /plans and specs are not asked about as long as their real path/, /`failingTests` \(up to 10 names, each cut at 200 characters, and the total\)/]) assert.match(ref, re);
  for (const re of [/^- \*\*guard\(기본값은 꺼짐\):\*\*[^\n]*`mis setup guard on\|off`\(또는 `mis config set guard on\|off`\)/m, /^- \*\*guard[^\n]*guard 질문 없이 기록됩니다/m, /^- \*\*guard[^\n]*팀 작업자\(`MIS_TEAM_ID`\)는 모든 질문을 그대로 받으며/m,
    /^- \*\*guard[^\n]*켜져 있을 때 `on`이 아닌 값으로 바꾸는 것/m, /^- \*\*guard[^\n]*그 밖의 경우\(다른 값, 잘못된 JSON, 읽을 수 없는 파일, 깨진 심볼릭 링크\)는 켜짐/m,
    /계획과 스펙은 실제 경로\(심볼릭 링크 해석 후\)가/, /`failingTests`\(이름 최대 10개, 각각 200자에서 자름, 그리고 총수\)/]) assert.match(refKo, re);
  for (const t of [en, ref]) assert.doesNotMatch(t, /without a person/i);
  // User decision (G13): with the guard off, mis approve plan and a runtime-limit mis approve continue run with no question; a
  // conversation yes before them would bring back the confirmation the user turned off. Only the retry limit waits for the user.
  assert.match(ref, /with it off the agent shows the plan and runs `mis approve plan` with no question, which records the approval with no guard question/);
  assert.match(ref, /^- \*\*Guard[^\n]*With it off, the run skill runs `mis approve plan` and a runtime-limit `mis approve continue` with no question, and a retry limit still stops the run for your decision\./m);
  assert.match(refKo, /꺼져 있으면 에이전트가 계획을 보여 준 뒤 묻지 않고 `mis approve plan`을 실행하며/);
  assert.match(refKo, /^- \*\*guard[^\n]*꺼져 있으면 run 스킬이 `mis approve plan`과 실행 시간 한도의 `mis approve continue`를 묻지 않고 실행하고, 재시도 한도에서는 여전히 멈춰 사용자의 결정을 기다립니다\./m);
  assert.match(en, /with it off, the agent lifts a runtime limit itself with no question, recorded as such, and stops at a retry limit for your decision/);
  assert.match(ko, /꺼져 있으면 실행 시간 한도는 에이전트가 묻지 않고 풀며\(그렇게 기록됨\), 재시도 한도에서는 멈춰 사용자의 결정을 기다립니다/);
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
  // G17: the loop waits for you at plan approval and a runtime limit only with the guard on; a refusing gate and a retry limit in both states
  assert.match(ref, /^- \*\*Persistent loop:\*\*[^\n]*With the guard on, the run waits for you when it is BLOCKED or awaiting plan approval\. With it off, the loop has the agent show the plan and run `mis approve plan` once the approval gates pass, and lift a runtime limit with `mis approve continue`, both with no question and recorded with no guard question; a retry limit, any other block and a plan approval whose gate refuses \([^)\n]*\) still wait for you, and the loop names the refusing gate\./m);
  assert.match(refKo, /^- \*\*지속 루프:\*\*[^\n]*guard가 켜져 있으면 run이 BLOCKED이거나 계획 승인을 기다릴 때 사용자를 기다립니다\. 꺼져 있으면 루프가 에이전트를 계속 일하게 하여, 승인 게이트를 통과한 계획은 보여 준 뒤 `mis approve plan`을 실행하고 실행 시간 한도는 `mis approve continue`로 풀게 합니다\. 둘 다 묻지 않고 실행되며 guard 질문 없이 기록됩니다\. 재시도 한도, 그 밖의 차단, 게이트가 거부하는 계획 승인\([^)\n]*\)에서는 여전히 사용자를 기다리며, 루프가 거부한 게이트를 알려 줍니다\./m);
  assert.match(ref, /Approvals made with it off \(`mis approve plan\|continue\|config`\) are recorded with no guard question[^\n]*`mis approve proposal` marks only its `proposal\.json`/);
  assert.match(refKo, /꺼진 상태에서 한 승인\(`mis approve plan\|continue\|config`\)은 guard 질문 없이 기록됩니다[^\n]*`mis approve proposal`은 자기 `proposal\.json`에만 표시합니다/);
});
