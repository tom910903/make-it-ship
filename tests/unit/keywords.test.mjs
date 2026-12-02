import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectKeywords, styleSwitch, learnedSkills, promptContext } from '../../scripts/lib/keywords.mjs';
import { makeRepo, mis, write } from '../helpers.mjs';

const names = (p, opts) => detectKeywords(p, opts).map((m) => m.name);

test('every keyword triggers in English and Korean', () => {
  const cases = {
    cancel: ['cancelomc please', 'stopomc'],
    loop: ['ralph: fix the login bug', '랄프: 끝까지 해줘'],
    run: ['autopilot: add csv export', 'build me an app for notes', 'I want a cli that counts words', 'handle it all', '오토파일럿으로 해줘'],
    ultragoal: ['ultragoal ship these three things'],
    parallel: ['ulw refactor the parsers', 'ultrawork this', '울트라워크로 해줘'],
    'second-opinion': ['ccg on this design', '씨씨지 돌려줘'],
    'plan-consensus': ['ralplan the migration', '랄플랜 해줘'],
    interview: ['deep interview me about the feature', '딥인터뷰 하자'],
    simplify: ['deslop the parser', 'clean up the dead code and duplication'],
    tdd: ['tdd this change', 'test first please', '테스트 퍼스트로'],
    review: ['code review the diff', '코드 리뷰 해줘'],
    'security-review': ['security review the auth module', '보안 리뷰 부탁'],
    think: ['ultrathink about the cache', 'think hard here', '울트라씽크'],
    search: ['deepsearch for the retry logic', 'search the codebase for retries', '딥 서치 해줘'],
    analyze: ['deep-analyze this crash', '딥 분석 해줘'],
    wiki: ['wiki this finding', 'wiki add the auth notes'],
  };
  for (const [name, prompts] of Object.entries(cases)) {
    for (const p of prompts) assert.ok(names(p).includes(name), `${name} ← "${p}" got ${names(p)}`);
  }
});

test('reference content does not trigger: code, quotes, URLs, paths, questions about a keyword', () => {
  for (const p of [
    'see `ralph` in the docs', '```\nralph\n```', 'https://example.com/ralph/ulw', 'open docs/ralph/notes.md',
    '> code review the diff', 'what is ralph?', 'how do I use ultrawork?', '랄프 사용법이 뭐야?', 'the ralph mode keeps looping, why?',
  ]) assert.deepEqual(names(p), [], p);
});

test('conflicts: cancel wins alone; loop absorbs run; disabled keywords are dropped', () => {
  assert.deepEqual(names('cancelomc and ralph'), ['cancel']);
  assert.deepEqual(names('ralph: autopilot the importer'), ['loop']);
  assert.deepEqual(names('ralph: tdd this', { disabled: ['tdd'] }), ['loop']);
  const m = detectKeywords('code review the diff')[0];
  assert.match(m.context, /make-it-ship:review/);
});

// G15: the injected text says what each guard state does; the company policy warning stays word for word
test('second-opinion: the context says what each guard state does and keeps "company policy may forbid it"', () => {
  const { context } = detectKeywords('ccg on this design').find((k) => k.name === 'second-opinion');
  assert.match(context, /sends code outside the company boundary, so it needs the user's approval \(with the guard on it asks the user; with it off \(the default\) nothing asks first, so do it only when the user asked for it in this conversation; company policy may forbid it\)\./);
});

test('style switch phrases (incl. migrating ponytail wording)', () => {
  assert.equal(styleSwitch('normal mode please'), 'off');
  assert.equal(styleSwitch('stop ponytail'), 'off');
  assert.equal(styleSwitch('ponytail ultra'), 'ultra');
  assert.equal(styleSwitch('스타일 꺼줘'), 'off');
  assert.equal(styleSwitch('a normal request'), null);
});

test('learned skills: frontmatter triggers in repo and home dirs, at most 3', () => {
  const dir = makeRepo(), home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  write(dir, { '.make-it-ship/skills/csv/SKILL.md': '---\nname: csv-export\ndescription: How we export CSV\ntriggers: [csv, export]\n---\nbody' });
  write(home, { 'skills/deploy/SKILL.md': '---\nname: deploy\ndescription: Deploy steps\ntriggers: ["배포"]\n---\nbody' });
  const hit = learnedSkills('add CSV download and 배포 it', dir, home);
  assert.deepEqual(hit.map((s) => s.name).sort(), ['csv-export', 'deploy']);
  assert.match(hit.find((s) => s.name === 'deploy').path, /skills\/deploy\/SKILL\.md$/);
  assert.deepEqual(learnedSkills('nothing relevant', dir, home), []);
});

test('mis test-prompt shows matches, style switch, and the injected context without changing state', () => {
  const dir = makeRepo(), env = { MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) };
  const r = mis(dir, ['test-prompt', 'ralph: fix it'], { env }).json;
  assert.deepEqual(r.matches, ['loop']);
  assert.match(r.context, /make-it-ship:loop/);
  assert.equal(mis(dir, ['test-prompt', 'normal mode'], { env }).json.style, 'off');
  assert.equal(mis(dir, ['style'], { env }).json.level, 'full', 'test-prompt is a dry run');
});

test('names, quotes, complaints and casual words do not start modes', () => {
  for (const p of [
    'Ralph from QA reported a bug in login, fix it', 'Our new intern Ralph wrote this module', 'Rename the ralph variable to worker',
    'He said "ralph" was the codename', '랄프가 어제 회의에서 말한 버그 고쳐줘', 'ralph keeps looping, make it stop', '랄프가 계속 반복돼, 멈춰줘',
    'the UW campus map is broken',
  ]) assert.ok(!names(p).includes('loop') && !names(p).includes('parallel'), `${p}: ${names(p)}`);
  assert.deepEqual(names('stop the ralph loop'), ['cancel']);
  for (const p of ['ralph: fix the importer', '/ralph finish it', 'ralph mode: port the parser', '랄프: 끝까지 해줘', '랄프 모드로 진행: 해줘'])
    assert.deepEqual(names(p), ['loop'], p);
});

test('Japanese variants', () => {
  const cases = { loop: 'ラルフ: 直して', run: 'オートパイロットで作って', parallel: 'ウルトラワークで', 'second-opinion': 'シーシージー', 'plan-consensus': 'ラルプランして', interview: 'ディープインタビューしよう', tdd: 'テストファーストで', review: 'コードレビューして', 'security-review': 'セキュリティレビューして', think: 'ウルトラシンク', search: 'ディープサーチして', analyze: 'ディープアナライズして' };
  for (const [n, p] of Object.entries(cases)) assert.ok(names(p).includes(n), `${n} ← ${p}: ${names(p)}`);
});

test('style phrases only when the prompt is just the phrase', () => {
  assert.equal(styleSwitch('the router falls back to normal mode when wifi drops; fix it'), null);
  assert.equal(styleSwitch('Normal mode.'), 'off');
  assert.equal(styleSwitch('please stop ponytail'), 'off');
  assert.equal(styleSwitch('use ponytail ultra for the parser rewrite'), null);
});

test('user decision: only prefix forms start the loop; every other mention is a model-judged hint; off-requests cancel', () => {
  for (const p of ['ralph: fix the importer', 'ralph: fix the end-to-end tests', 'ralph: why does login fail on Safari? make the e2e suite pass',
    "ralph: don't break the public API while fixing the parser", '/ralph finish it', 'ralph mode: port the parser', '랄프: 끝까지 해줘',
    '랄프 모드로 진행: 로그인이 왜 깨져? 테스트 통과할 때까지', 'ラルフ: 直して'])
    assert.deepEqual(names(p), ['loop'], p);
  for (const p of ['turn off ralph', 'disable ralph', 'ralph stop', 'ralph off', 'ralph cancel', 'end ralph', 'stop the ralph loop',
    'ralph: stop', 'ralph: off', 'ralph mode: off', '/ralph off', '/ralph cancel', '랄프 모드로 진행: 그만', 'ralph 그만', '랄프 꺼줘', 'ラルフを止めて', 'cancelomc'])
    assert.deepEqual(names(p), ['cancel'], p);
  for (const p of ['use ralph to finish the migration', 'start ralph on the parser', '랄프로 끝까지 해줘', 'ラルフで直して', 'how do I use ralph?', 'why did you start ralph?',
    'we stopped using ralph last week, just fix it normally', 'Use ralph? No thanks.', '랄프로는 안 될 것 같아', '랄프로선 무리야', 'ラルフでさえ無理', 'Use Ralph’s patch',
    'Ralph Lauren page is broken, fix it', 'Ralph fixed the bug already', 'Thanks Ralph', 'the ralph loop is stuck again', "don't use ralph anymore", 'ralph.config.js is wrong, fix it'])
    assert.ok(!names(p).includes('loop') && !names(p).includes('cancel'), `${p}: ${names(p)}`);
  assert.deepEqual(names('use ralph to finish the migration'), ['loop-hint']);
  assert.match(detectKeywords('Ralph fixed it')[0].context, /only if the user is asking/i);
  for (const p of ["ralph: don't stop ralph until tests pass", 'do not cancel ralph', 'never disable ralph'])
    assert.ok(!names(p).includes('cancel'), `${p}: ${names(p)}`);
  for (const p of ['stop mis-labelling the axes', 'stop the loop in parser.js and add a test first'])
    assert.ok(!names(p).includes('cancel'), p);
});

test('same principle as the loop: cancel only when the whole prompt is a short off-request; everything else with ralph is a hint', () => {
  for (const p of ['turn off ralph', 'disable ralph', 'ralph stop', 'ralph off', 'ralph cancel', 'end ralph', 'stop the ralph loop', 'ralph: stop', 'ralph: stop please',
    'ralph: cancel the loop', 'ralph: turn off', '/ralph off', '/ralph cancel', 'ralph mode: off', '랄프 꺼줘', '랄프: 꺼줘', '랄프: 그만해', '랄프: 중지', 'ralph 그만',
    '랄프 모드로 진행: 그만', 'ラルフを止めて', 'ラルフ: やめて', 'ラルフ：停止', 'cancelomc', 'Ralph, stop.'])
    assert.deepEqual(names(p), ['cancel'], p);
  for (const p of ["don’t stop ralph", "please don't ever stop ralph", "I didn't stop ralph, it stopped by itself", '랄프 그만두지 마', '랄프 취소하지 마세요', 'ラルフを止めないで',
    'add a button to stop ralph', '랄프 취소 버튼 만들어줘', 'ラルフを止めるボタンを追加して', 'disable Ralph’s account', 'In the end Ralph fixed it himself', 'cancel mis.json load when offline',
    'https://ci.example.com/job/42 ralph: why is this red?', '`npm test` ralph: flaky', '/ralph-lauren.png is broken, replace it'])
    assert.ok(!names(p).includes('cancel') && !names(p).includes('loop'), `${p}: ${names(p)}`);
  // prefix + an off stem is handed to the model: never cancel, never auto-loop
  for (const p of ["ralph: don’t stop ralph until tests pass", "ralph: please don't ever stop ralph", '랄프: 끝날 때까지 랄프 그만두지 마', 'ラルフ: ラルフを止めないで、テストが通るまで'])
    assert.deepEqual(names(p), ['loop-hint'], p);
  assert.match(detectKeywords('add a button to stop ralph')[0].context, /mis loop cancel/);
});

test('a prompt made only of ralph words, off words and filler cancels (any language, with or without prefix); anything else does not', () => {
  for (const p of ['ralph: please stop', 'ralph: stop, please', 'ralph: stop now', 'ralph: stop it', 'ralph: quit', 'ralph: stop?', '랄프: 그만해줘', '랄프: 멈춰줘', '랄프: 꺼 주세요',
    '랄프: 중지해', '랄프: 종료', '랄프 모드: 꺼', 'ラルフ: 止めてください', 'ラルフ: キャンセル', 'ラルフモード: 停止', 'Please, stop ralph', 'turn ralph off', 'stop ralph now', 'exit ralph',
    '랄프를 꺼줘', '랄프 모드 꺼줘', '랄프 종료', 'ラルフを止めてください', 'ralph：stop'])
    assert.deepEqual(names(p), ['cancel'], p);
  assert.deepEqual(names('ralph: end-to-end tests are red, fix them'), ['loop']);
  for (const p of ["ralph: don't stop", 'ralph: stop the server from crashing on boot', 'ralph: 서버 종료 버그 고쳐줘'])
    assert.deepEqual(names(p), ['loop-hint'], `${p}: prefix with an off stem goes to the model`);
  for (const p of ['add a button to stop ralph', '랄프 취소 버튼 만들어줘', 'ラルフを止めるボタンを追加して', 'In the end Ralph fixed it himself', "don't stop ralph", 'stop ralph from deleting files'])
    assert.ok(!names(p).includes('cancel'), `${p}: ${names(p)}`);
  assert.deepEqual(names('ralph：fix it'), ['loop'], 'full-width colon prefix');
});

test('token rule — any polite ending, punctuation, mixed languages, inner commas; one prefix shape shared by loop and cancel', () => {
  for (const p of ['ラルフ: 停止してください', 'ラルフ: キャンセルしてください', '랄프: 중지하세요', '랄프: 멈춰요', '랄프: 꺼줘요', '랄프 꺼주세요', 'ラルフを止めて下さい',
    'ralph: stop…', 'ralph: stop;', '랄프: 꺼줘~', 'stop ralph…', '랄프, 꺼줘', 'ラルフ、止めて', 'ralph — stop', '랄프 stop', 'stop 랄프', 'ラルフ stop', 'ralph 꺼줘', '랄프 그만 꺼',
    '랄프 모드로 해: 꺼줘'])
    assert.deepEqual(names(p), ['cancel'], p);
  for (const p of ['랄프: 데이터 꺼내는 함수 고쳐줘', '랄프 그만두지 마', '랄프: 멈추지 말고 계속해', 'ralph ralph ralph ralph ralph ralph 꺼줘'])
    assert.ok(!names(p).includes('cancel'), `${p}: ${names(p)}`);
  assert.deepEqual(names('랄프 모드로 해: 로그인 고쳐줘'), ['loop']);
});

test('harmless by construction: negated or noun uses of off stems never cancel; a prefix with any off stem is a hint, never a loop', () => {
  for (const p of ['랄프 끄지말아줘', '랄프: 종료안해', 'ラルフを止めるな', 'ラルフ: 停止しない', 'ラルフは止めなくていい', '랄프: 정지화면 꺼줘', '랄프: 취소선 꺼줘',
    '랄프: 끄집어내줘', '랄프: 종료일 취소해', '랄프 그만큼 해줘'])
    assert.ok(!names(p).includes('cancel'), `${p}: ${names(p)}`);
  for (const p of ['ralph: 모드를 꺼', 'ラルフ: モードを止めて', '랄프: 루프를 꺼줘', '랄프 모드를 꺼줘', 'ラルフモードを止めて'])
    assert.deepEqual(names(p), ['cancel'], p);
  for (const p of ['랄프: 정지화면 꺼줘', 'ralph: 서버 종료 버그 고쳐줘', 'ralph: stop the server from crashing on boot', '랄프: 종료안해'])
    assert.ok(!names(p).includes('loop'), `${p}: ${names(p)}`);
});

test('English inflections and full-width letters of off stems keep a prefix prompt from auto-looping; "no" is not an off word', () => {
  for (const p of ['ralph: stopped', 'ralph: stopping', 'ralph: stops', 'ralph: cancelled', '/ralph cancelling', 'ralph: quitting', 'ralph: disabled', 'ralph: exiting',
    'ralph: aborting', 'ralph: killed', 'ralph: halted', 'ralph mode: stopped, thanks', 'ralph: ｓｔｏｐ'])
    assert.ok(!names(p).includes('loop'), `${p}: ${names(p)}`);
  for (const p of ['ralph: no stop', 'stop ralph? no']) assert.ok(!names(p).includes('cancel'), p);
  assert.deepEqual(names('ralph: end-to-end tests are red, fix them'), ['loop']);
});

test('katakana/hiragana off spellings and full-width prefixes', () => {
  for (const p of ['ラルフ: ヤメテ', 'ralph: ﾔﾒﾃ', 'ralph: とめて']) assert.ok(!names(p).includes('loop'), p);
  assert.deepEqual(names('ｒａｌｐｈ: fix the parser'), ['loop']);
});

test('team and session skills are explicit-only (no always-on keyword for "team")', () => {
  for (const p of ['our team wants csv export', 'ask the team to review this', 'omc-teams', 'team 3 fix the build', 'psm review pr 12'])
    assert.deepEqual(names(p), [], p);
});

test('UI requests get a short hint (ui: true, the light design step, the designer); other prompts, reference content and questions do not', () => {
  for (const p of ['build a login screen', 'redesign the dashboard layout', 'make an AR viewer', '로그인 화면 만들어줘', '대시보드 디자인 개선해줘', '3D 제품 뷰어 만들어줘',
    '3D뷰어 만들어줘', 'AR로 미리보기 만들어줘'])
    assert.ok(names(p).includes('ui'), `${p}: ${names(p)}`);
  for (const p of ['build it', 'check the health of the API', 'what is a dashboard?', '그냥 만들어줘', 'ralphthon a todo app', 'fix `page.goto` timeouts',
    'the log says "dashboard not found", fix the lookup', 'fix the import in src/pages/login.tsx', 'https://example.com/dashboard is down, fix it',
    'ARIA roles', 'an array of ar values', 'app', '만들어'])
    assert.ok(!names(p).includes('ui'), `${p}: ${names(p)}`);
  // lowest priority: after run and loop-hint; the loop absorbs it like run
  assert.deepEqual(names('use ralph to build the login screen'), ['loop-hint', 'ui']);
  for (const p of ['ralph: build the login screen', '랄프: 로그인 화면 만들어줘']) assert.deepEqual(names(p), ['loop'], p);
  const ui = detectKeywords('build a login screen').find((m) => m.name === 'ui');
  assert.match(ui.context, /set "ui": true in the plan.*Standard.*light design step.*`mis design search`.*`--stack`.*3D.*before approval.*make-it-ship:designer/);
  const line = promptContext([ui], null, []);
  assert.ok(line.length <= 250, `${line.length}: ${line}`);
  const p = 'build me a dashboard';
  assert.deepEqual(names(p), ['run', 'ui']);
  const injected = promptContext(detectKeywords(p), styleSwitch(p), []);
  assert.ok(injected.length < 1200, `${injected.length}: ${injected}`);
});

// G3 (run 20261201-1556-f925): Before, the ui hint named only the light step's 3D; now it names the plan's "3d" decision too, within the
// 250 characters of the test above (the limit is not raised) and with the words its pin reads in their order.
test('G3: the ui hint names the plan\'s "3d" decision: false with a reason, or true with the 7 items', () => {
  const ui = detectKeywords('build a login screen').find((m) => m.name === 'ui');
  assert.match(ui.context, /set "ui": true in the plan and "3d" \(false \+ reason, or true \+ 7 items\)/);
});

test('UI/UX, UX/UI and AR/VR are UI words, not paths; inside code, quotes, a URL or a real path, or as lower-case ar/vr, they do not count', () => {
  for (const p of ['UI/UX 개선해줘', 'improve the ui/ux of the app', 'build an AR/VR viewer', 'UX/UI 다시 잡아줘', '앱 UI/UX를 개선해줘'])
    assert.ok(names(p).includes('ui'), `${p}: ${names(p)}`);
  for (const p of ['`UI/UX` 고쳐줘', 'the label "UI/UX" has a typo, fix it', 'fix the import in src/ui/ux.js', 'ar/vr', 'fix ui/ux.js',
    'UI/UX가이드/문서.md 고쳐줘', 'open https://example.com/?q=AR/VR'])
    assert.ok(!names(p).includes('ui'), `${p}: ${names(p)}`);
});

test('ui: single-quoted text and @/, ~/ or [ paths are reference content; apostrophes are not quotes', () => {
  for (const p of ["the error says 'page not found', fix the lookup", 'the error says ‘page not found’, fix the lookup', "label 'UI/UX' typo, fix it",
    "'로그인 페이지'를 고쳐줘", 'fix the import of @/pages/index.vue', 'fix ~/app/dashboard/x.js', 'fix [src/pages/x.tsx]'])
    assert.ok(!names(p).includes('ui'), `${p}: ${names(p)}`);
  for (const p of ["don't break the login screen", "fix the screen's header", 'build a login screen', 'fix the ‘Save’ button on the login screen',
    "fix the 'Save' button on the login screen", 'in @/lib/x.js the login screen breaks, fix it']) assert.deepEqual(names(p), ['ui'], p);
});

test('ui: an unclosed ‘ does not rescan the line, so a long paste stays far under the 5 s hook timeout', () => {
  const p = `${'‘'.repeat(100_000)} fix the settings page`, t0 = performance.now();
  assert.deepEqual(names(p), ['ui']);
  const ms = performance.now() - t0;
  assert.ok(ms < 500, `${Math.round(ms)} ms`);
});

test('mis test-prompt shows the ui hint and mis help lists its rule', () => {
  const dir = makeRepo(), env = { MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) };
  const r = mis(dir, ['test-prompt', '로그인 화면 만들어줘'], { env }).json;
  assert.deepEqual(r.matches, ['ui']);
  assert.match(r.context, /\[MAKE IT SHIP: ui\].*make-it-ship:designer/);
  assert.deepEqual(mis(dir, ['test-prompt', 'an array of ar values'], { env }).json.matches, []);
  assert.match(mis(dir, ['help', 'keywords'], { env }).out, /`ui` — .*화면.*\(\?:AR\|VR\)/);
});

// G41 (run 20261202-0757-da3c): Before, these hints told the agent to ask (the interview questions first, taste decisions left to the
// user, which office-hours mode, the plan to the user for approval); now they point to the run skill's Questions rule, which asks
// only with questions on. Item Q15: the deep-interview hint too (before, "asking only high-impact questions one at a time").
test('G41: the ralphthon, autoplan, office-hours, ralplan and deep-interview hints point to the Questions rule instead of asking', () => {
  for (const [name, p] of [['ralphthon', 'ralphthon a todo app'], ['autoplan', 'autoplan the export plan'], ['office-hours', 'office hours for my idea'], ['plan-consensus', 'ralplan the migration'],
    ['interview', 'deep interview me about the feature']]) {
    const { context } = detectKeywords(p).find((k) => k.name === name);
    assert.match(context, /the Questions rule of \/make-it-ship:run/, name);
    assert.doesNotMatch(context, /Ask the interview questions first|taste decisions left to the user|ask which if unclear|to the user for approval/, name);
  }
});
