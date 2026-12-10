// Pure helpers of the flow commands: secret scan, release, plan documents, plan-tune, diagrams, JSONL merge, decisions, keyword gates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanText, scanPatch, describeFindings, prePushScan, scanHistory, scanTree } from '../../scripts/lib/redact.mjs';
import { nextVersion, changelogRelease, classifyPath, diffScope, prTitle } from '../../scripts/lib/release.mjs';
import { parsePlanDoc } from '../../scripts/lib/plandoc.mjs';
import { validatePlan } from '../../scripts/lib/plan.mjs';
import { filterQuestions, deriveProfile, validateQuestionLog } from '../../scripts/lib/questions.mjs';
import { parseMermaid, toExcalidraw, toSvg, renderDiagram } from '../../scripts/lib/diagram.mjs';
import { mergeJsonl, activeDecisions } from '../../scripts/lib/commands-flow.mjs';
import { detectKeywords } from '../../scripts/lib/keywords.mjs';
import { classify } from '../../scripts/lib/policy.mjs';
import { FAKE } from '../fixtures/fake-secrets.mjs';
import { makeRepo, git, gitShim, ROOT } from '../helpers.mjs';


test('secret scan: finds kinds with file:line and never echoes the value', () => {
  const f = scanText(`ok\ntoken = "${FAKE.gh}"\nkey ${FAKE.aws}\n`, 'src/a.js');
  assert.deepEqual(f.map((x) => [x.line, x.kind]), [[2, 'github-token'], [2, 'secret-assignment'], [3, 'aws-access-key']]);
  assert.ok(!JSON.stringify(f).includes(FAKE.gh));
  assert.doesNotMatch(describeFindings(f), new RegExp(FAKE.aws));
  assert.deepEqual(scanText('const password = process.env.PW; // no literal', 'x'), []);
});

test('secret scan of a patch: only added lines, commit and new-file line numbers', () => {
  const patch = ['commit 0123456789abcdef', '', 'diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1,2 +10,3 @@', ' context', `-old ${FAKE.aws}`, '+fine', `+k ${FAKE.aws}`].join('\n');
  assert.deepEqual(scanPatch(patch), [{ commit: '0123456789ab', file: 'x', line: 12, kind: 'aws-access-key' }]);
});

// G22 (run 20261120-1436-15e6): the guard hook has 15 s for everything, so the pre-push scan takes one deadline that covers the git call
// and scanPatch; past it the scan is unavailable as a timed-out git is (the guard's push ask says so)
test('pre-push secret scan: one deadline covers git and the patch scan; past it the scan reports a timeout', () => {
  const dir = makeRepo(), shim = gitShim(30), path = process.env.PATH;
  process.env.PATH = `${shim.dir}:${path}`;
  try {
    // 1.5 s, so that even under load the shim's sh logs the call before the deadline stops it: git did run and was cut short
    const at = performance.now();
    assert.throws(() => prePushScan(dir, 1500), /^Error: timed out after 1500 ms$/);
    assert.ok(performance.now() - at < 5000, `${Math.round(performance.now() - at)} ms against a git that sleeps 30 s`);
    const scans = () => shim.calls().filter((c) => c.startsWith('log -p ')).length, before = scans();
    assert.ok(before >= 1, 'the scan ran git');
    assert.throws(() => prePushScan(dir, 0), /^Error: timed out after 0 ms$/);
    assert.equal(scans(), before, 'no git call once the deadline has passed');
  } finally { process.env.PATH = path; }
  assert.deepEqual(prePushScan(dir, 10000), { findings: [], commits: 1 });
  const patch = ['commit 0123456789abcdef', '+++ b/x', '@@ -0,0 +1,20000 @@', ...Array(20000).fill(`+k ${FAKE.aws}`)].join('\n');
  assert.equal(scanPatch(patch, Date.now() - 1), null, 'past the deadline');
  assert.equal(scanPatch(patch).length, 20000, 'no deadline: as before');
});

// O9 (run 20261207-1645-6974): Before, the guard's pre-push scan and mis redact scan --history read git log -p with the diff textconv the
// repository's configuration names, so it ran under them; now both pass --no-textconv and read the added lines as they are.
// O9 r1 (run 20261207-1645-6974, review round 1): Before, with the repository's log.showSignature true, both ran the gpg.program it names
// on a commit with a gpgsig header; now both pass --no-show-signature and check no signature
test('the pre-push and history secret scans run no diff textconv and no signature program from the repository configuration (a plain git log -p runs both), and still find the key', () => {
  const dir = makeRepo({ '.gitattributes': '*.txt diff=conv\n', 'k.txt': `k ${FAKE.aws}\n` });
  const d = mkdtempSync(join(tmpdir(), 'mis-textconv-')), conv = join(d, 'conv'), ran = join(d, 'ran'), gpg = join(d, 'gpg'), verified = join(d, 'verified');
  writeFileSync(conv, `#!/bin/sh\necho "$@" >> '${ran}'\ncat "$1"\n`, { mode: 0o755 });
  writeFileSync(gpg, `#!/bin/sh\necho "$@" >> '${verified}'\nexit 1\n`, { mode: 0o755 });
  git(dir, 'config', 'diff.conv.textconv', conv);
  // on top, a commit with a gpgsig header (git checks no signature when it stores the object)
  const signed = `tree ${git(dir, 'rev-parse', 'HEAD^{tree}')}\nparent ${git(dir, 'rev-parse', 'HEAD')}\nauthor T <t@example.com> 1700000000 +0000\ncommitter T <t@example.com> 1700000000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n iQEzBAABCAAdFiEE\n -----END PGP SIGNATURE-----\n\nsigned\n`;
  git(dir, 'update-ref', 'HEAD', spawnSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: dir, input: signed, encoding: 'utf8' }).stdout.trim());
  git(dir, 'config', 'log.showSignature', 'true');
  git(dir, 'config', 'gpg.program', gpg);
  spawnSync('git', ['log', '-p'], { cwd: dir });
  assert.ok(existsSync(ran), 'the control: a plain git log -p runs the textconv');
  assert.ok(existsSync(verified), 'the control: and the signature program');
  rmSync(ran); rmSync(verified);
  assert.deepEqual(prePushScan(dir).findings.map((f) => [f.file, f.line, f.kind]), [['k.txt', 1, 'aws-access-key']]);
  assert.deepEqual(scanHistory(dir).map((f) => [f.file, f.line, f.kind]), [['k.txt', 1, 'aws-access-key']]);
  assert.equal(existsSync(ran), false, 'neither scan ran the textconv');
  assert.equal(existsSync(verified), false, 'neither scan ran the signature program');
});

// X10 r1 (run 20261207-1645-6974, review round 1): Before, X10's statSync with throwIfNoEntry skipped only a missing entry, so a tracked
// symlink loop (ELOOP) or a tracked file in a folder that cannot be read (EACCES) stopped the tree scan; now every entry stat cannot read
// is skipped, as existsSync skipped them before X10
test('X10 r1: the tree secret scan finishes past a tracked symlink loop and still finds the planted key', () => {
  const dir = makeRepo({ 'a.js': `const k = "${FAKE.aws}";\n` });
  symlinkSync('loop2', join(dir, 'loop1')); symlinkSync('loop1', join(dir, 'loop2'));
  git(dir, 'add', '-A');
  assert.throws(() => statSync(join(dir, 'loop1')), { code: 'ELOOP' }, 'the control: stat cannot read the tracked link');
  assert.deepEqual(scanTree(dir).map((f) => [f.file, f.line, f.kind]), [['a.js', 1, 'aws-access-key']]);
});

test('X10 r1: the tree secret scan finishes past a tracked file in a folder it cannot read and still finds the planted key', { skip: process.getuid?.() === 0 && 'root reads a mode-000 folder' }, () => {
  const dir = makeRepo({ 'a.js': `const k = "${FAKE.aws}";\n`, 'locked/b.txt': 'b\n' }), locked = join(dir, 'locked');
  chmodSync(locked, 0o000);
  try {
    assert.throws(() => statSync(join(locked, 'b.txt')), { code: 'EACCES' }, 'the control: stat cannot read the tracked file');
    assert.deepEqual(scanTree(dir).map((f) => [f.file, f.line, f.kind]), [['a.js', 1, 'aws-access-key']]);
  } finally { chmodSync(locked, 0o755); }
});

test('release: semver bumps, keep-a-changelog release, PR title prefix, diff scope', () => {
  assert.equal(nextVersion('1.2.3', 'patch'), '1.2.4');
  assert.equal(nextVersion('1.2.3', 'minor'), '1.3.0');
  assert.equal(nextVersion('1.2.3', 'major'), '2.0.0');
  assert.equal(nextVersion(null, 'minor'), '0.1.0');
  assert.throws(() => nextVersion('1.2', 'patch'), /MAJOR.MINOR.PATCH/);
  assert.equal(changelogRelease('# Changelog\n\n## [Unreleased]\n- a\n', '1.3.0', '2026-10-20'), '# Changelog\n\n## [Unreleased]\n\n## [1.3.0] - 2026-10-20\n- a\n');
  assert.match(changelogRelease('# Changelog\n\n## [1.0.0]\n', '1.0.1', '2026-10-20'), /^# Changelog\n\n## \[1\.0\.1\] - 2026-10-20\n/);
  assert.equal(prTitle('Add export', '1.3.0'), 'v1.3.0 Add export');
  assert.equal(prTitle('v1.2.0 Add export', '1.3.0'), 'v1.3.0 Add export');
  assert.equal(prTitle('Add export', null), 'Add export');
  assert.deepEqual(diffScope(['src/a.ts', 'test/a.test.ts', 'src/b.spec.js', 'README.md', 'docs/x.png', 'package.json', '.github/workflows/ci.yml', 'tsconfig.json', 'app/main.py', 'tests/test_x.py']), {
    code: ['src/a.ts', 'app/main.py'], test: ['test/a.test.ts', 'src/b.spec.js', 'tests/test_x.py'], docs: ['README.md', 'docs/x.png'], config: ['package.json', '.github/workflows/ci.yml', 'tsconfig.json'] });
  assert.equal(classifyPath('Makefile'), 'config');
});

const PLAN_MD = `# Plan: CSV export

## Goal
Users can export the table as CSV.

## Constraints
- no new dependencies

## Tasks
### T1: CSV serializer
Files: src/csv.js, test/csv.test.js
- [ ] quotes fields containing commas
- [ ] header row first
### T2: Export button
Depends on: T1
- clicking Export downloads table.csv

## Acceptance criteria
- exported file opens in a spreadsheet with the same rows

## Verification
- \`npm test\`
`;

test('plan document: required sections, tasks with acceptance, mapped to a valid plan', () => {
  const { plan, missing } = parsePlanDoc(PLAN_MD);
  assert.deepEqual(missing, []);
  assert.deepEqual(validatePlan(plan), []);
  assert.equal(plan.goal, 'Users can export the table as CSV.');
  assert.deepEqual(plan.tasks.map((t) => [t.id, t.title, t.acceptance.length]), [['T1', 'CSV serializer', 2], ['T2', 'Export button', 1]]);
  assert.deepEqual(plan.tasks[0].files, ['src/csv.js', 'test/csv.test.js']);
  assert.deepEqual(plan.tasks[1].dependsOn, ['T1']);
  assert.deepEqual(plan.howToRun, ['npm test']);
  assert.deepEqual(plan.constraints, ['no new dependencies']);
  const bad = parsePlanDoc('# P\n## Goal\nx\n## Tasks\n### T1: a\nno bullets\n');
  assert.deepEqual(bad.missing, ['acceptance', 'verification', 'acceptance criteria of task T1']);
  assert.deepEqual(parsePlanDoc('nothing').missing, ['goal', 'tasks', 'acceptance', 'verification']);
});

test('plan document: a ## UI section listing screens gives ui: true, "none" gives no ui, an empty one is missing', () => {
  // G3 (run 20261201-1556-f925): screens now need the 3D decision, so the screen lists carry a ## 3D none: line
  const withUi = (ui, d3) => PLAN_MD.replace('## Tasks', `## UI\n${ui}\n\n${d3 ? `## 3D\n${d3}\n\n` : ''}## Tasks`);
  for (const screens of ['- Export button on the table screen (web)', 'The table screen gets an Export button', '*Settings* screen', '**Settings** screen (web)', '- none\n*Settings* screen']) {
    const { plan, missing } = parsePlanDoc(withUi(screens, 'none: a table and a settings form gain nothing from 3D'));
    assert.deepEqual(missing, [], screens);
    assert.equal(plan.ui, true, screens);
    assert.deepEqual(validatePlan(plan), []);
  }
  for (const none of ['none', '- none', '- None.', '- [ ] none', '- none\n\n---']) {
    const { plan, missing } = parsePlanDoc(withUi(none));
    assert.deepEqual(missing, [], none);
    assert.equal('ui' in plan, false, none);
  }
  assert.equal('ui' in parsePlanDoc(PLAN_MD).plan, false, 'no ## UI section: no ui, as before');
  for (const empty of ['', '<!-- the screens, or none -->', '- ', '---', '- - -']) assert.deepEqual(parsePlanDoc(withUi(empty)).missing, ['screens under ## UI (or "none")'], empty);
  // "none" with more text is neither none nor a screen list: refused, never read as no ui (it would skip the design gate)
  for (const odd of ['- none (CLI only)', '- none of the current screens; adds a Settings page']) assert.deepEqual(parsePlanDoc(withUi(odd)).missing, ['screens under ## UI (or "none")'], odd);
});

// Like every other section, ## UI has a Korean alias, and "없음" means none.
const koPlan = (ui, d3) => `# 계획: CSV 내보내기\n\n## 목표\n표를 CSV로 내보낸다.\n\n## 화면\n${ui}\n\n${d3 ? `## 3D\n${d3}\n\n` : ''}## 작업\n### T1: 내보내기 버튼\n- 누르면 table.csv를 내려받는다\n\n## 수용 기준\n- 스프레드시트에서 같은 행으로 열린다\n\n## 검증\n- \`npm test\`\n`;

test('plan document in Korean: ## 화면 is the UI section, "없음" gives no ui, an empty one is missing', () => {
  const listed = parsePlanDoc(koPlan('- 표 화면의 내보내기 버튼 (웹)', '없음: 표 화면에는 3D가 필요 없다'));
  assert.deepEqual(listed.missing, []);
  assert.equal(listed.plan.ui, true);
  assert.deepEqual(validatePlan(listed.plan), []);
  for (const none of ['없음', '- 없음', '- 없음.', '- None']) {
    const { plan, missing } = parsePlanDoc(koPlan(none));
    assert.deepEqual(missing, [], none);
    assert.equal('ui' in plan, false, none);
  }
  assert.equal('ui' in parsePlanDoc(PLAN_MD.replace('## Tasks', '## UI\n- 없음\n\n## Tasks')).plan, false, '"없음" under ## UI too');
  assert.deepEqual(parsePlanDoc(koPlan('')).missing, ['screens under ## UI (or "none")']);
  assert.deepEqual(parsePlanDoc(koPlan('- 없음 (백엔드만)')).missing, ['screens under ## UI (or "none")']);
});

test('plan document: a ## UI or ## 화면 section that only says N/A, 해당 없음 or No UI is refused as unclear, with no ui', () => {
  const withUi = (ui) => PLAN_MD.replace('## Tasks', `## UI\n${ui}\n\n## Tasks`);
  for (const doc of [withUi, koPlan]) {
    for (const unclear of ['N/A', '- n/a.', '해당 없음', '- 해당없음', '해당사항 없음', '해당 사항 없음', 'No UI', 'No  UI', '- No UI changes']) {
      const { plan, missing } = parsePlanDoc(doc(unclear));
      assert.deepEqual(missing, ['screens under ## UI (or "none")'], unclear);
      assert.equal('ui' in plan, false, unclear);
    }
  }
});

test('plan schema: a ui that is not true or false is refused with the screens it means, desktop included', () => {
  assert.deepEqual(validatePlan({ ...parsePlanDoc(PLAN_MD).plan, ui: 'yes' }), ['ui must be true or false (UI project: Web, desktop, iOS or Android screens)']);
});

// G3 (run 20261201-1556-f925): a plan with screens records its 3D decision (3d.md 3.1-3.2): "3d": false with why, or "3d": true with the
// seven-item proposal. One error names every missing item; each malformed item, mixed pair and unknown key is its own error.
const PROPOSAL = {
  tier: { level: 4, belowFails: 'a turntable video cannot be turned by the user' },
  tech: [{ platform: 'web', name: 'three.js', docs: 'https://threejs.org/docs/', version: 'r170' }],
  assets: [{ what: 'lamp model', source: 'blender', path: 'assets/lamp.glb' }, { what: 'floor texture', source: 'cc0' }],
  installs: [],
  budget: { fps: 60, assetMB: 5 },
  fallback: { reducedMotion: 'the lamp stands still', unavailable: 'a still image of the lamp' },
  checks: { 'qa-3d-drawn': 'run', 'qa-3d-motion': 'run', 'qa-3d-fallback': 'run', 'qa-3d-budget': 'run', 'qa-3d-model': 'run',
    'qa-3d-input': 'n/a: the lamp only turns by itself', 'qa-3d-game': 'n/a: not a game', 'qa-3d-fps': 'blocked: no device' },
};
const NO_3D = 'ui: true needs the 3D decision: "3d": false with "3dReason", or "3d": true with "3dProposal"';

test('plan schema (G3): ui: true needs the 3D decision; "3d": false takes a reason and "3d": true the proposal, never both; a ui that is not a boolean keeps its one error', () => {
  const plan = (extra) => validatePlan({ ...parsePlanDoc(PLAN_MD).plan, ...extra });
  assert.deepEqual(plan({ ui: true }), [NO_3D]);
  assert.deepEqual(plan({ ui: 'yes' }), ['ui must be true or false (UI project: Web, desktop, iOS or Android screens)'], 'checked with ui === true: still one error');
  for (const fine of [{ ui: true, '3d': false, '3dReason': 'a table gains nothing from 3D' }, { ui: true, '3d': true, '3dProposal': PROPOSAL },
    { ui: false, '3d': false, '3dReason': 'no screens' }, { '3d': true, '3dProposal': PROPOSAL }, {}]) assert.deepEqual(plan(fine), [], JSON.stringify(fine).slice(0, 50));
  assert.deepEqual(plan({ ui: true, '3d': 'no', '3dReason': 'x' }), ['"3d" must be true or false']);
  for (const why of [undefined, '', '  ', 3]) assert.deepEqual(plan({ ui: true, '3d': false, '3dReason': why }), ['"3d": false needs "3dReason", a non-empty string'], String(why));
  for (const p of [undefined, null, [], 'three.js']) {
    assert.deepEqual(plan({ ui: true, '3d': true, '3dProposal': p }), ['"3d": true needs "3dProposal", an object with the seven items: tier, tech, assets, installs, budget, fallback, checks'], String(p));
  }
  assert.deepEqual(plan({ ui: true, '3d': true, '3dProposal': PROPOSAL, '3dReason': 'x' }), ['"3dReason" goes only with "3d": false']);
  assert.deepEqual(plan({ ui: true, '3d': false, '3dReason': 'x', '3dProposal': PROPOSAL }), ['"3dProposal" goes only with "3d": true']);
  assert.deepEqual(plan({ '3dReason': 'x' }), ['"3dReason" goes only with "3d": false'], 'a reason needs "3d": false');
  assert.deepEqual(plan({ ui: true, '3dProposal': PROPOSAL }), [NO_3D, '"3dProposal" goes only with "3d": true']);
});

test('plan schema (G3): the proposal names every missing item in one error, each malformed item and unknown key in its own, by own key', () => {
  const threeD = (proposal) => validatePlan({ ...parsePlanDoc(PLAN_MD).plan, ui: true, '3d': true, '3dProposal': proposal });
  const { tier, budget, ...rest } = PROPOSAL;
  assert.deepEqual(threeD(rest), ['3dProposal is missing: tier, budget']);
  assert.deepEqual(threeD({}), ['3dProposal is missing: tier, tech, assets, installs, budget, fallback, checks']);
  const RULE = {
    tier: '{ level: a whole number 2 to 6, belowFails: a non-empty string }',
    tech: 'a non-empty array of { platform, name, docs, version }, all non-empty strings, docs an https URL',
    assets: 'a non-empty array of { what, source, path? }: source code, user, cc0 or blender, path a non-empty string when present',
    installs: 'an array of non-empty strings (it may be empty)',
    budget: '{ fps: a whole number above 0, assetMB: a number above 0 }',
    fallback: '{ reducedMotion, unavailable }, non-empty strings',
  };
  const [tech] = PROPOSAL.tech, { platform, ...noPlatform } = tech;
  for (const [k, bad] of [['tier', 4], ['tier', { level: 1, belowFails: 'x' }], ['tier', { level: 7, belowFails: 'x' }], ['tier', { level: 4.5, belowFails: 'x' }],
    ['tier', { level: '4', belowFails: 'x' }], ['tier', { level: 4, belowFails: ' ' }], ['tier', { level: 4 }],
    ['tech', []], ['tech', tech], ['tech', [noPlatform]], ['tech', [{ ...tech, version: '' }]], ['tech', [{ ...tech, docs: 'http://threejs.org/docs/' }]],
    ['tech', [{ ...tech, docs: 'threejs.org/docs' }]], ['tech', [tech, { ...tech, docs: 'https://' }]],
    ['assets', []], ['assets', [{ what: 'lamp', source: 'shop' }]], ['assets', [{ what: 'lamp', source: 'cc0', path: '' }]], ['assets', [{ source: 'code' }]],
    ['installs', 'three'], ['installs', ['blender', '']], ['installs', null],
    ['budget', { fps: 0, assetMB: 5 }], ['budget', { fps: 59.9, assetMB: 5 }], ['budget', { fps: 60, assetMB: 0 }], ['budget', { fps: 60, assetMB: '5' }], ['budget', { fps: 60 }],
    ['fallback', { reducedMotion: 'still', unavailable: '' }], ['fallback', { reducedMotion: 'still' }], ['fallback', 'a still image']]) {
    assert.deepEqual(threeD({ ...PROPOSAL, [k]: bad }), [`3dProposal.${k} must be ${RULE[k]}`], `${k}: ${JSON.stringify(bad)}`);
  }
  assert.deepEqual(threeD({ ...PROPOSAL, tier: 4, budget: {} }), [`3dProposal.tier must be ${RULE.tier}`, `3dProposal.budget must be ${RULE.budget}`], 'one error per malformed item');
  for (const fine of [{ tier: { level: 2, belowFails: 'x' } }, { tier: { level: 6, belowFails: 'x' } }, { assets: [{ what: 'a', source: 'code' }, { what: 'b', source: 'user', path: 'b.glb' }] },
    { installs: ['three@0.170.0', 'Blender 4.2'] }, { budget: { fps: 50, assetMB: 0.5 } }, { tech: [{ ...tech, docs: 'HTTPS://threejs.org/docs/' }] }]) {
    assert.deepEqual(threeD({ ...PROPOSAL, ...fine }), [], JSON.stringify(fine));
  }
  // checks: exactly the eight names, each run, blocked: <reason> or n/a: <reason>, and n/a only for qa-3d-input and qa-3d-game
  const checks = (c) => threeD({ ...PROPOSAL, checks: c });
  const NOT_NA = (n) => `3dProposal.checks.${n} must be "run" or "blocked: <reason>" (n/a only for qa-3d-input and qa-3d-game)`;
  assert.deepEqual(checks({ ...PROPOSAL.checks, 'qa-3d-drawn': 'n/a: nothing is drawn' }), [NOT_NA('qa-3d-drawn')]);
  const { 'qa-3d-fps': fps, ...noFps } = PROPOSAL.checks;
  assert.deepEqual(checks(noFps), ['3dProposal.checks is missing: qa-3d-fps']);
  for (const v of ['blocked:', 'blocked: ', 'blocked:no device', 'BLOCKED: no device', 'skip', '', 1, ['run']]) assert.deepEqual(checks({ ...PROPOSAL.checks, 'qa-3d-fps': v }), [NOT_NA('qa-3d-fps')], JSON.stringify(v));
  for (const v of ['n/a', 'n/a:', 'n/a: ']) assert.deepEqual(checks({ ...PROPOSAL.checks, 'qa-3d-game': v }), ['3dProposal.checks.qa-3d-game must be "run", "blocked: <reason>" or "n/a: <reason>"'], v);
  assert.deepEqual(checks({ ...PROPOSAL.checks, 'qa-3d-input': 'run', 'qa-3d-game': 'blocked: no gamepad here', 'qa-3d-fps': 'run' }), []);
  assert.deepEqual(checks(['run']), ['3dProposal.checks must be an object with the keys qa-3d-drawn, qa-3d-motion, qa-3d-fallback, qa-3d-budget, qa-3d-model, qa-3d-input, qa-3d-game, qa-3d-fps']);
  // unknown keys, also names every object inherits, in the proposal, in its objects and in checks
  assert.deepEqual(threeD({ ...PROPOSAL, engine: 'three', toString: 'x' }), ['unknown key: 3dProposal.engine', 'unknown key: 3dProposal.toString']);
  assert.deepEqual(threeD({ ...PROPOSAL, tier: { ...PROPOSAL.tier, why: 'x' }, tech: [{ ...tech, url: 'x' }], assets: [PROPOSAL.assets[0], { ...PROPOSAL.assets[1], license: 'CC0' }],
    budget: { ...PROPOSAL.budget, constructor: 1 }, fallback: { ...PROPOSAL.fallback, sound: 'off' }, checks: { ...PROPOSAL.checks, 'qa-3d-extra': 'run', constructor: 'run' } }),
  ['unknown key: 3dProposal.tier.why', 'unknown key: 3dProposal.tech[0].url', 'unknown key: 3dProposal.assets[1].license', 'unknown key: 3dProposal.budget.constructor',
    'unknown key: 3dProposal.fallback.sound', 'unknown key: 3dProposal.checks.qa-3d-extra', 'unknown key: 3dProposal.checks.constructor']);
});

// G3 (run 20261201-1556-f925, review F5): Before, about 200k proposal errors overflowed the stack (errs.push(...)) and mis plan set said
// only "Maximum call stack size exceeded"; now each error is pushed on its own.
test('plan schema (G3, review F5): a proposal with 300000 bad tech entries returns its errors instead of throwing', () => {
  const tech = Array.from({ length: 300000 }, () => ({ ...PROPOSAL.tech[0], x: 1 }));
  const errs = validatePlan({ ...parsePlanDoc(PLAN_MD).plan, '3d': true, '3dProposal': { ...PROPOSAL, tech } });
  assert.deepEqual([errs.length, errs[0], errs.at(-1)], [300000, 'unknown key: 3dProposal.tech[0].x', 'unknown key: 3dProposal.tech[299999].x']);
});

test('plan document (G3): ## 3D gives the decision, none: or 없음: with the reason and a json block the proposal; screens without it, another form, an empty reason or broken json are missing', () => {
  const MISSING = 'the 3D decision under ## 3D ("none: <why>" or a json block with the seven items)';
  const doc = (ui, d3) => PLAN_MD.replace('## Tasks', `${ui === undefined ? '' : `## UI\n${ui}\n\n`}${d3 === undefined ? '' : `## 3D\n${d3}\n\n`}## Tasks`);
  const SCREENS = '- Export button on the table screen (web)';
  for (const [d3, why] of [['none: a table gains nothing from 3D', 'a table gains nothing from 3D'], ['- none: a table', 'a table'], ['- [ ] None : a table.', 'a table.'],
    ['없음: 표 화면에는 3D가 필요 없다', '표 화면에는 3D가 필요 없다'], ['* 없음:표', '표'], ['none: a table\n\n---', 'a table']]) {
    const { plan, missing } = parsePlanDoc(doc(SCREENS, d3));
    assert.deepEqual(missing, [], d3);
    assert.deepEqual([plan.ui, plan['3d'], plan['3dReason'], '3dProposal' in plan], [true, false, why, false], d3);
    assert.deepEqual(validatePlan(plan), [], d3);
  }
  const ko = parsePlanDoc(koPlan('- 표 화면의 내보내기 버튼 (웹)', '- 없음: 표 화면에는 3D가 필요 없다'));
  assert.deepEqual([ko.missing, ko.plan.ui, ko.plan['3d'], ko.plan['3dReason']], [[], true, false, '표 화면에는 3D가 필요 없다']);
  const json = parsePlanDoc(doc(SCREENS, `\`\`\`json\n${JSON.stringify(PROPOSAL, null, 2)}\n\`\`\``));
  assert.deepEqual(json.missing, []);
  assert.deepEqual([json.plan.ui, json.plan['3d'], json.plan['3dProposal'], '3dReason' in json.plan], [true, true, PROPOSAL, false]);
  assert.deepEqual(validatePlan(json.plan), []);
  const { budget, ...noBudget } = PROPOSAL; // a parsed proposal goes through validatePlan like a plan set
  assert.deepEqual(validatePlan(parsePlanDoc(doc(SCREENS, `\`\`\`json\n${JSON.stringify(noBudget)}\n\`\`\``)).plan), ['3dProposal is missing: budget']);
  assert.deepEqual(parsePlanDoc(doc(SCREENS)).missing, [MISSING], 'screens under ## UI without ## 3D');
  assert.deepEqual(parsePlanDoc(koPlan('- 표 화면의 내보내기 버튼 (웹)')).missing, [MISSING], 'screens under ## 화면 without ## 3D');
  for (const odd of ['', '<!-- none: <why>, or a json block -->', 'none', '- none:', 'none:   ', 'none (a table)', 'no 3D', 'none: a\nnone: b',
    '```json\n{}', '```\n{}\n```', 'A lamp to turn around\n```json\n{}\n```']) {
    const { plan, missing } = parsePlanDoc(doc(SCREENS, odd));
    assert.deepEqual(missing, [MISSING], odd);
    assert.equal('3d' in plan, false, odd);
  }
  const broken = '{ "tier": { "level": 4 }, }';
  let parseError; try { JSON.parse(broken); } catch (e) { parseError = e.message; }
  assert.deepEqual(parsePlanDoc(doc(SCREENS, `\`\`\`json\n${broken}\n\`\`\``)).missing, [`${MISSING}: the json block does not parse: ${parseError}`]);
  // ## UI none (or no ## UI) needs no ## 3D; a ## 3D section there is read the same way, and one in neither form is missing too
  for (const ui of ['- none', undefined]) assert.deepEqual(parsePlanDoc(doc(ui)).missing, [], String(ui));
  const noUi = parsePlanDoc(doc(undefined, 'none: a command-line tool'));
  assert.deepEqual([noUi.missing, 'ui' in noUi.plan, noUi.plan['3d'], noUi.plan['3dReason']], [[], false, false, 'a command-line tool']);
  assert.deepEqual(parsePlanDoc(doc('- none', 'maybe later')).missing, [MISSING]);
  // empty, unclear and odd ## UI sections list no screens: their one missing item, as before
  for (const ui of ['', 'N/A', '- none (CLI only)']) assert.deepEqual(parsePlanDoc(doc(ui)).missing, ['screens under ## UI (or "none")'], ui);
});

// G3 (run 20261201-1556-f925, review F2): Before, a plan document that kept the plan phase's ## 3D template line passed as "3d": false with
// the placeholder as its reason; now that line is an HTML comment, so the 3D decision is missing. The line is read from plan.md.
test('plan document (G3, review F2): the plan phase\'s ## 3D template line, kept as written in plan.md, leaves the 3D decision missing', () => {
  const tpl = readFileSync(join(ROOT, 'skills/run/phases/plan.md'), 'utf8').split('\n'), at = tpl.indexOf('## 3D');
  assert.notEqual(at, -1, 'the plan document template has a ## 3D line');
  const { plan, missing } = parsePlanDoc(PLAN_MD.replace('## Tasks', `## UI\n- Export button on the table screen (web)\n\n## 3D\n${tpl[at + 1]}\n\n## Tasks`));
  assert.deepEqual([missing, '3d' in plan], [['the 3D decision under ## 3D ("none: <why>" or a json block with the seven items)'], false], tpl[at + 1]);
});

test('plan-tune: skip preferences drop MED/LOW items only; HIGH is always asked', () => {
  const items = [{ qid: 'test-runner', impact: 'LOW' }, { qid: 'auth-provider', impact: 'HIGH' }, { qid: 'naming', impact: 'MED' }, { impact: 'LOW' }];
  const { ask, skip } = filterQuestions(items, { 'test-runner': 'skip', 'auth-provider': 'skip', naming: 'ask' });
  assert.deepEqual(skip.map((q) => q.qid), ['test-runner']);
  assert.deepEqual(ask.map((q) => q.qid), ['auth-provider', 'naming', undefined]);
  assert.match(validateQuestionLog({ qid: 'Bad Id', question: 'q', chosen: 'a' }).join(), /qid/);
});

test('plan-tune profile: fixture log → fixed output', () => {
  const log = [
    { qid: 'test-runner', question: 'Runner?', impact: 'LOW', recommended: 'node --test', chosen: 'node --test' },
    { qid: 'test-runner', question: 'Runner?', impact: 'LOW', recommended: 'node --test', chosen: 'node --test' },
    { qid: 'test-runner', question: 'Runner?', impact: 'LOW', recommended: 'node --test', chosen: 'node --test' },
    { qid: 'db', question: 'DB?', impact: 'HIGH', recommended: 'sqlite', chosen: 'postgres' },
  ];
  assert.deepEqual(deriveProfile(log, { naming: 'skip' }), {
    answered: 4, followedRecommendation: 75, style: 'trusts-recommendations', byImpact: { HIGH: 1, LOW: 3 },
    repeatedQuestions: ['test-runner'], skipPreferences: ['naming'],
    hints: ['Lead with the recommendation; keep options short.', '"test-runner" was asked 3 times; offer a skip preference (mis question pref set test-runner skip) if the answer never changes.'],
  });
  assert.equal(deriveProfile([]).style, 'unknown');
});

test('diagram: mermaid flowchart → excalidraw elements and svg', () => {
  const g = parseMermaid('flowchart LR\n  A[Client] -->|HTTP| B(API)\n  B --> C{DB}\n  C --- A');
  assert.deepEqual(g.nodes.map((n) => [n.id, n.label]), [['A', 'Client'], ['B', 'API'], ['C', 'DB']]);
  assert.deepEqual(g.edges.map((e) => [e.from, e.to, e.label]), [['A', 'B', 'HTTP'], ['B', 'C', null], ['C', 'A', null]]);
  const ex = toExcalidraw(g);
  assert.equal(ex.type, 'excalidraw');
  assert.ok(Array.isArray(ex.elements));
  assert.equal(ex.elements.filter((e) => e.type === 'rectangle').length, 3);
  assert.equal(ex.elements.filter((e) => e.type === 'arrow').length, 3);
  assert.equal(ex.elements.find((e) => e.type === 'text').text, 'Client');
  assert.match(toSvg(g), /^<svg[\s\S]*Client[\s\S]*<\/svg>$/);
  assert.throws(() => parseMermaid('sequenceDiagram\nA->>B: x'), /flowchart/);
  assert.throws(() => parseMermaid('graph TD\nA --> '), /cannot parse/);
});

test('diagram: renderDiagram covers flowchart subgraphs, sequence, class, ER and state; unsupported syntax throws', () => {
  const safe = (svg) => {
    assert.match(svg, /^<svg[\s\S]*<\/svg>$/);
    assert.doesNotMatch(svg, /<script/i);
    assert.doesNotMatch(svg, /(fill|stroke)="#/, 'colors go through <style> classes');
    assert.match(svg, /@media \(prefers-color-scheme: dark\)/);
    assert.equal(svg.match(/https?:\/\/[^"]*/g).filter((u) => u !== 'http://www.w3.org/2000/svg').length, 0);
  };
  const f = renderDiagram('%% c\nflowchart TD\n  subgraph api [API layer]\n    A[<script>x</script>] --> B\n  end\n  C --> A\n  classDef hot fill:#f00\n  class A hot');
  assert.equal(f.kind, 'flowchart');
  assert.deepEqual(f.groups.map((s) => [s.id, s.title, s.nodes]), [['api', 'API layer', ['A', 'B']]]);
  assert.ok(f.excalidraw.elements.some((e) => e.type === 'frame' && e.name === 'API layer'));
  safe(f.svg);
  assert.match(f.svg, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(f.svg, /API layer/);
  for (const bad of ['subgraph a\nsubgraph b\nX\nend\nend', 'subgraph a\nX\nend\na --> X', 'subgraph a\nX', 'end', 'subgraph a\nX\nend\nsubgraph b\nX\nend'])
    assert.throws(() => renderDiagram(`flowchart TD\n${bad}`), /cannot parse/, bad);

  const s = renderDiagram(`sequenceDiagram
  autonumber
  participant A as Alice
  actor B as <b>Bob</b>
  loop every minute
    A->>B: ping
    B-->>A: pong
  end
  alt ok
    A-xB: fail
  else retry
    A--xB: again
  end
  opt maybe
    B->A: solid
  end
  B-->A: dotted
  Note right of B: thinks
  Note over A,B: shared`);
  assert.equal(s.kind, 'sequence');
  assert.equal(s.excalidraw, null);
  assert.deepEqual(s.nodes.map((p) => [p.id, p.label, p.actor]), [['A', 'Alice', false], ['B', '<b>Bob</b>', true]]);
  assert.deepEqual(s.edges.map((m) => [m.from, m.to, m.arrow, m.text]), [['A', 'B', '->>', 'ping'], ['B', 'A', '-->>', 'pong'], ['A', 'B', '-x', 'fail'],
    ['A', 'B', '--x', 'again'], ['B', 'A', '->', 'solid'], ['B', 'A', '-->', 'dotted']]);
  safe(s.svg);
  for (const t of ['1. ping', 'loop [every minute]', 'alt [ok]', '[retry]', 'opt [maybe]', 'thinks', 'shared', '&lt;b&gt;Bob']) assert.ok(s.svg.includes(t), t);
  for (const bad of ['A-)B: x', 'A->>+B: x', 'activate A', 'par x', 'else', 'end', 'loop x', 'A->>B', 'rect rgb(0,0,0)'])
    assert.throws(() => renderDiagram(`sequenceDiagram\n${bad}`), /cannot parse/, bad);

  const c = renderDiagram(`classDiagram
  class Animal {
    +String name
    +eat() void
  }
  Animal : +int age
  Animal <|-- Duck
  Duck "1" *-- "many" Egg : lays
  Pond o-- Duck
  Duck --> Food
  Duck ..> Water
  Duck ..|> Swimmer
  Duck -- Bird`);
  assert.equal(c.kind, 'class');
  const animal = c.nodes.find((n) => n.id === 'Animal');
  assert.deepEqual(animal.sections, [['+String name', '+int age'], ['+eat() void']]);
  assert.deepEqual(c.edges.map((e) => [e.from, e.to, e.rel]), [['Animal', 'Duck', '<|--'], ['Duck', 'Egg', '*--'], ['Pond', 'Duck', 'o--'],
    ['Duck', 'Food', '-->'], ['Duck', 'Water', '..>'], ['Duck', 'Swimmer', '..|>'], ['Duck', 'Bird', '--']]);
  assert.deepEqual([c.edges[1].fromLabel, c.edges[1].toLabel, c.edges[1].label], ['1', 'many', 'lays']);
  safe(c.svg);
  for (const bad of ['class Box~T~', '<<interface>> Shape', 'A <--> B', 'class A {\n<<service>>\n}', 'class A {\nx'])
    assert.throws(() => renderDiagram(`classDiagram\n${bad}`), /cannot parse/, bad);

  const e = renderDiagram(`erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ LINE-ITEM : "contains"
  CUSTOMER }|..|{ DELIVERY-ADDRESS : uses
  CUSTOMER {
    string name PK
    string email UK "unique"
  }`);
  assert.equal(e.kind, 'er');
  assert.deepEqual(e.edges.map((r) => [r.from, r.to, r.fromLabel, r.toLabel, r.label, r.dashed]), [['CUSTOMER', 'ORDER', '1', '0..*', 'places', false],
    ['ORDER', 'LINE-ITEM', '1', '1..*', 'contains', false], ['CUSTOMER', 'DELIVERY-ADDRESS', '1..*', '1..*', 'uses', true]]);
  assert.deepEqual(e.nodes.find((n) => n.id === 'CUSTOMER').sections, [['string name PK', 'string email UK "unique"']]);
  safe(e.svg);
  for (const bad of ['A only one to zero or more B : x', 'A ||--o{ B', 'p[Person] {\n}'])
    assert.throws(() => renderDiagram(`erDiagram\n${bad}`), /cannot parse/, bad);

  const st = renderDiagram('stateDiagram-v2\n  state "Waiting for input" as Idle\n  [*] --> Idle\n  Idle --> Busy : start\n  Busy : working hard\n  Busy --> [*]');
  assert.equal(st.kind, 'state');
  assert.deepEqual(st.edges.map((x) => [x.from, x.to, x.label]), [['[*]start', 'Idle', null], ['Idle', 'Busy', 'start'], ['Busy', '[*]end', null]]);
  assert.deepEqual(st.nodes.map((n) => [n.id, n.label, n.shape ?? 'box']), [['Idle', 'Waiting for input', 'box'], ['[*]start', '', 'start'], ['Busy', 'working hard', 'box'], ['[*]end', '', 'end']]);
  safe(st.svg);
  for (const bad of ['state Big {\nA --> B\n}', 'note right of A : x', 'state f <<fork>>', '--'])
    assert.throws(() => renderDiagram(`stateDiagram-v2\n${bad}`), /cannot parse/, bad);

  const links = renderDiagram('flowchart LR\n  A --- B\n  B -.-> C\n  C ==> D');
  assert.deepEqual(links.edges.map((x) => [x.end, x.dashed, x.thick]), [[null, undefined, undefined], [undefined, true, undefined], [undefined, undefined, true]]);
  assert.match(links.svg, /class="edge dashed" marker-end/);
  assert.match(links.svg, /class="edge thick" marker-end/);
  assert.equal(links.excalidraw.elements.find((x) => x.id === 'edge-0').endArrowhead, null);
  for (const empty of ['flowchart TD', 'classDiagram', 'erDiagram', 'stateDiagram-v2', 'sequenceDiagram\nloop x\nend'])
    assert.throws(() => renderDiagram(empty), /cannot parse: .*empty diagram/, empty);
  for (const head of ['pie title x', 'xychart-beta', 'gantt', 'stateDiagram', '---\ntitle: x\n---\nflowchart TD'])
    assert.throws(() => renderDiagram(`${head}\nA`), /unsupported diagram type/, head);
});

// G30 (run 20261127-1221-9b6d): renderDiagram looks the diagram type up by own key. Before, a first line toString or constructor failed
// with "function is not iterable" and __proto__ with "object is not iterable" (mis diagram, and mermaid blocks in mis doc, pdf and slides);
// now each is an unsupported diagram type.
test('G30: a diagram whose first line is toString, constructor or __proto__ is an unsupported diagram type, like nosuch', () => {
  const thrown = (head) => { try { renderDiagram(`${head}\nA`); } catch (e) { return e.message.replaceAll(head, 'nosuch'); } return 'no error'; };
  assert.match(thrown('nosuch'), /^unsupported diagram type: nosuch \(supported: flowchart, /);
  for (const name of ['toString', 'constructor', '__proto__']) assert.equal(thrown(name), thrown('nosuch'), name);
});

test('JSONL union merge and decision supersede view', () => {
  assert.equal(mergeJsonl('{"a":1}\n{"b":2}\n', '{"a":1}\n{"c":3}\n'), '{"a":1}\n{"b":2}\n{"c":3}\n');
  const ev = [{ type: 'decide', id: 'D1', decision: 'x' }, { type: 'decide', id: 'D2', decision: 'y' }, { type: 'supersede', id: 'D1', by: 'D2' }];
  assert.deepEqual(activeDecisions(ev).map((d) => [d.id, d.active, d.supersededBy]), [['D1', false, 'D2'], ['D2', true, null]]);
});

test('router: vague execution requests get the interview gate; real requests and "just do it" do not', () => {
  const n = (p) => detectKeywords(p).map((m) => m.name);
  for (const p of ['build it', 'just build it now', 'implement this', 'make it.', '그냥 만들어줘', '알아서 구현해줘']) assert.deepEqual(n(p), ['clarify'], p);
  for (const p of ['just do it', 'ship it', 'build me an app for notes', 'make it faster by caching the parsed config', 'implement the CSV export in src/csv.js']) assert.ok(!n(p).includes('clarify'), p);
  assert.deepEqual(n('ralphthon a todo app'), ['ralphthon']);
  assert.ok(n('deepinit this repo').includes('deepinit'));
  assert.ok(n('autoplan the plan').includes('autoplan'));
  assert.ok(n('office hours: an idea for a CLI').includes('office-hours'));
  assert.ok(n('ponytail-audit').includes('audit'));
  assert.ok(n('audit the whole repo').includes('audit'));
  assert.deepEqual(n('check the health of the API'), []);
});

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: '/r' });
const ctx = { repoRoot: '/r', activeRun: false, currentBranch: 'feature' };
const finding = { findings: [{ file: 'src/a.js', line: 3, kind: 'github-token', commit: 'abc' }], commits: 2 };

test('guard pre-push secret scan: findings ask with file:line even without a run; the ask shows the scan; never deny', () => {
  assert.equal(classify(bash('git push'), { ...ctx, pushScan: { findings: [], commits: 2 } }).decision, 'allow');
  const r = classify(bash('git push origin feature'), { ...ctx, pushScan: finding });
  assert.equal(r.decision, 'ask');
  assert.match(r.reason, /SECRET SCAN: 1 possible secret.*src\/a\.js:3 \(github-token, abc\)/);
  const inRun = classify(bash('git push'), { ...ctx, activeRun: true, pushScan: { findings: [], commits: 4 } });
  assert.equal(inRun.decision, 'ask');
  assert.match(inRun.reason, /secret scan: clean, 4 unpushed commit/);
  assert.match(classify(bash('git push'), { ...ctx, activeRun: true, pushScan: { error: 'timeout' } }).reason, /secret scan unavailable: timeout/);
  assert.equal(classify(bash('git push --force origin main'), { ...ctx, pushScan: finding }).decision, 'deny');
});

test('guard: creating or deleting a tag asks; listing does not', () => {
  for (const c of ['git tag v1.2.0', 'git tag -a v1 -m rel', 'git tag -d v1']) assert.equal(classify(bash(c), ctx).decision, 'ask', c);
  for (const c of ['git tag', 'git tag -l', 'git tag --list "v*"', 'git tag --contains HEAD']) assert.equal(classify(bash(c), ctx).decision, 'allow', c);
});
