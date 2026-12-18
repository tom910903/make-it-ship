import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, mis, ROOT } from '../helpers.mjs';
import { buildCodeMap } from '../../scripts/lib/codemap.mjs';

const HOOKS = join(ROOT, 'scripts', 'hooks.mjs');
const home = () => mkdtempSync(join(tmpdir(), 'mis-home-'));
const hook = (event, input, env = {}) => {
  const e = { ...process.env }; delete e.CLAUDE_CODE_SESSION_ID; Object.assign(e, env); delete e.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [HOOKS, event], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: e });
  let json = null; try { json = JSON.parse(r.stdout); } catch { /* none */ }
  return { code: r.status, out: r.stdout, err: r.stderr, json, ctx: json?.hookSpecificOutput?.additionalContext ?? '' };
};

test('SessionStart: skill discipline, always-on rules, style at the session level, and a codebase map', () => {
  const dir = makeRepo({ 'src/util.js': 'export function slugify(s) {}\nexport const MAX = 3;\n', 'test/util.test.js': 'export function hidden() {}\n' });
  const h = home();
  const r = hook('SessionStart', { hook_event_name: 'SessionStart', source: 'startup', cwd: dir }, { MIS_STATE_HOME: h });
  assert.equal(r.code, 0);
  assert.equal(r.json.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(r.ctx, /invoke it BEFORE answering/);
  assert.match(r.ctx, /Skill tool/);
  assert.match(r.ctx, /failing test/i);
  assert.match(r.ctx, /root cause/i);
  assert.match(r.ctx, /level: full/);
  assert.match(r.ctx, /src\/: slugify, MAX/);
  assert.doesNotMatch(r.ctx, /hidden/, 'test files are not in the map');
  mis(dir, ['style', 'off'], { env: { MIS_STATE_HOME: h, CLAUDE_CODE_SESSION_ID: 'S' } });
  const off = hook('SessionStart', { source: 'startup', cwd: dir, session_id: 'S' }, { MIS_STATE_HOME: h });
  assert.doesNotMatch(off.ctx, /MAKE IT SHIP STYLE/);
  assert.match(off.ctx, /invoke it BEFORE answering/, 'discipline stays even when style is off');
});

// G47 (run 20261207-0930-f6d0), M4 and C7: Before, session start listed every skill with the first sentence of its description (a
// discipline block of 10,275 characters by default), which Claude Code already shows; now the list is gone, the rules stay, and the
// code-change rule leaves the whole suite to mis check inside a run. The bound is on the <MAKE_IT_SHIP> block only, not on the style
// rules and the code map after it; the default settings give the longest block (questions on shortens two rules)
test('G47: SessionStart lists no skills, keeps the skill and always-on rules, runs the whole suite only through mis check in a run, and its discipline block is under 2,000 characters', () => {
  const ctx = hook('SessionStart', { source: 'startup', cwd: makeRepo() }, { MIS_STATE_HOME: home() }).ctx;
  assert.doesNotMatch(ctx, /^- \/make-it-ship:/m, 'no skill list line');
  for (const s of ['<MAKE_IT_SHIP>\nMake It Ship is installed. Its skills are invoked with the Skill tool; when one applies to the request, invoke it BEFORE answering, even for a question that looks simple.\n\nAlways, in every task (not only inside a run):\n',
    '\n- Code change: write a failing test first, watch it fail, then the minimal code, then the whole suite (inside a run, only through mis check).\n']) assert.ok(ctx.includes(s), s);
  const block = ctx.match(/<MAKE_IT_SHIP>[\s\S]*?<\/MAKE_IT_SHIP>/)?.[0];
  assert.ok(block, 'the <MAKE_IT_SHIP> block is in the output');
  assert.ok(block.length < 2000, `the <MAKE_IT_SHIP> block has ${block.length} characters`);
});

// G41 (run 20261202-0757-da3c): SessionStart reads the questions setting. Before, an unclear request was always asked about; now with
// questions off (the default, an empty home) the agent takes the likeliest reading and records it in a run, and asks only before what
// leaves the machine or is hard to undo; with questions on (or a legacy planApproval "on") it asks as before. The question format
// (hooks-tracking.test.mjs) is the same in both
test('G41: SessionStart with questions off (the default) takes the likeliest reading of an unclear request; with questions on it asks before building', () => {
  const dir = makeRepo(), ctx = (config) => {
    const h = home();
    if (config) writeFileSync(join(h, 'config.json'), config);
    return hook('SessionStart', { source: 'startup', cwd: dir }, { MIS_STATE_HOME: h }).ctx;
  };
  const FORMAT = /restate the decision in one line, give your recommendation and why, then 2-4 concrete options \(AskUserQuestion when available\)\.$/m;
  const off = ctx();
  assert.match(off, /^- Unclear request: take the likeliest reading and state it in one line in the reply; inside a run also record it \(mis interview add, then mis interview resolve\); outside a run nothing is written to the repository\.$/m);
  assert.match(off, /^- Asking the user \(with questions off, only before what leaves the machine or is hard to undo, unless the user asked for that action, and about a game request's 3D or 2D when it asks for neither\): restate the decision/m);
  assert.match(off, FORMAT);
  assert.doesNotMatch(off, /ask before building/);
  for (const config of ['{"questions":"on"}', '{"planApproval":"on"}']) {
    const on = ctx(config);
    assert.match(on, /^- Unclear request: ask before building, one question at a time, only what changes the result\.$/m, config);
    assert.match(on, /^- Asking the user: restate the decision/m, config);
    assert.match(on, FORMAT, config);
    assert.doesNotMatch(on, /likeliest reading/, config);
  }
});

test('SessionStart: an active run is announced with the resume command', () => {
  const dir = makeRepo();
  mis(dir, ['start', '--input', 'x']);
  const r = hook('SessionStart', { source: 'resume', cwd: dir }, { MIS_STATE_HOME: home() });
  assert.match(r.ctx, /active Make It Ship run .* PLANNING/i);
  assert.match(r.ctx, /make-it-ship:resume/);
});

// B2 (run 20261207-1645-6974): Before, session start in a repository whose .git/commondir names another repository's git directory pruned
// that repository's finished runs, moved its legacy memory files away and wrote its timeline; and memory, the timeline and the loop, once O1
// refuses such a state root, would have gone on in the home folder. Now none of them writes or deletes anything there or falls back.
test('B2: in a repository whose commondir is another repository\'s, SessionStart writes and deletes nothing in that state root, and memory, the timeline and the loop do not fall back to the home folder', async () => {
  const victim = makeRepo(), dir = makeRepo(), h = home(), sr = join(victim, '.git', 'make-it-ship');
  const old = join(sr, 'runs', '20200101-0000-aaaa');
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, 'state.json'), JSON.stringify({ runId: '20200101-0000-aaaa', state: 'CANCELLED' }));
  const then = new Date(Date.now() - 1000 * 864e5);
  utimesSync(join(old, 'state.json'), then, then); // past the daily cleanup's 90 days
  writeFileSync(join(sr, 'observations.jsonl'), '{"title":"a legacy memory file"}\n'); // what the memory store moves in from a state root
  writeFileSync(join(dir, '.git', 'commondir'), `${join(victim, '.git')}\n`);
  const tree = (d) => readdirSync(d, { recursive: true }).sort().map((f) => (statSync(join(d, f)).isDirectory() ? `${f}/` : `${f} ${readFileSync(join(d, f), 'utf8')}`));
  const before = tree(sr);
  assert.equal(hook('SessionStart', { source: 'startup', cwd: dir, session_id: 'S' }, { MIS_STATE_HOME: h }).code, 0);
  assert.deepEqual(tree(sr), before, 'nothing written or deleted in the refused state root');
  for (const f of ['timeline.jsonl', 'memory', 'loop.json']) assert.equal(existsSync(join(h, f)), false, `no ${f} in the home folder`);
  const { memoryDir } = await import('../../scripts/lib/memory.mjs'), { timelineFile, timelineLog } = await import('../../scripts/lib/timeline.mjs');
  const { readLoop, startLoop } = await import('../../scripts/lib/loop.mjs');
  for (const f of [memoryDir, timelineFile, (cwd) => startLoop(cwd, 'go on', 20, 'S')]) assert.throws(() => f(dir), { code: 'MIS_FOREIGN_ROOT' });
  const homeTimeline = join(process.env.MIS_STATE_HOME, 'timeline.jsonl'), was = existsSync(homeTimeline) ? readFileSync(homeTimeline, 'utf8') : null;
  timelineLog(dir, { event: 'probe' });
  assert.equal(existsSync(homeTimeline) ? readFileSync(homeTimeline, 'utf8') : null, was, 'the timeline writes nowhere');
  assert.deepEqual(readLoop(dir), { active: false });
  // the freeze the guard applies there (B2: it reads the repository on its own) is still announced
  mkdirSync(join(dir, 'src'));
  assert.equal(mis(dir, ['freeze', 'src'], { env: { MIS_STATE_HOME: h } }).code, 0);
  assert.match(hook('SessionStart', { source: 'startup', cwd: dir }, { MIS_STATE_HOME: h }).ctx, new RegExp(`Edits are frozen to ${join(dir, 'src')}: Write/Edit outside it are denied`));
  assert.deepEqual(tree(sr), before);
  const outside = mkdtempSync(join(tmpdir(), 'mis-out-'));
  assert.equal(memoryDir(outside), join(process.env.MIS_STATE_HOME, 'memory'), 'outside any repository the home folder, as before');
});

test('SubagentStart: style rules reach subagents; subagentMatcher limits them; off injects nothing', () => {
  const h = home();
  assert.match(hook('SubagentStart', { agent_type: 'general-purpose' }, { MIS_STATE_HOME: h }).ctx, /level: full/);
  writeFileSync(join(h, 'config.json'), JSON.stringify({ subagentMatcher: '^make-it-ship:' }));
  assert.equal(hook('SubagentStart', { agent_type: 'general-purpose' }, { MIS_STATE_HOME: h }).out, '');
  assert.match(hook('SubagentStart', { agent_type: 'make-it-ship:implementer' }, { MIS_STATE_HOME: h }).ctx, /level: full/);
  writeFileSync(join(h, 'config.json'), JSON.stringify({ subagentMatcher: '(' }));
  assert.match(hook('SubagentStart', { agent_type: 'x' }, { MIS_STATE_HOME: h }).ctx, /level: full/, 'a bad matcher fails open (inject)');
  mis(makeRepo(), ['style', 'off'], { env: { MIS_STATE_HOME: h, CLAUDE_CODE_SESSION_ID: 'S' } });
  assert.equal(hook('SubagentStart', { agent_type: 'x', session_id: 'S' }, { MIS_STATE_HOME: h }).out, '');
});

test('always-on hooks fail open: bad input or an unknown event exits 0 without blocking', () => {
  for (const [ev, input] of [['SessionStart', '{not json'], ['NoSuchEvent', '{}'], ['SubagentStart', '']]) {
    const r = hook(ev, input, { MIS_STATE_HOME: home() });
    assert.equal(r.code, 0, `${ev}: ${r.err}`);
    assert.doesNotMatch(r.out, /"decision"\s*:\s*"block"/);
  }
});

test('code map: one line per folder, shared folders first, budget respected', () => {
  const dir = makeRepo({ 'a/x.py': 'def alpha():\n  pass\nclass Beta:\n  pass\n', 'lib/y.go': 'package y\nfunc Gamma() {}\n', 'node_modules/z.js': 'export function nope() {}\n' });
  const map = buildCodeMap(dir, 2000);
  assert.match(map, /^lib\/: Gamma$/m);
  assert.match(map, /^a\/: alpha, Beta$/m);
  assert.ok(map.indexOf('lib/') < map.indexOf('a/'), 'shared (lib) listed first');
  assert.doesNotMatch(map, /nope/);
  assert.ok(buildCodeMap(dir, 10).length < 200, 'tiny budget lists nothing but the header');
});

test('UserPromptSubmit: keyword context injected, style phrase persists the level, plain prompts inject nothing', () => {
  const dir = makeRepo(), h = home();
  const r = hook('UserPromptSubmit', { prompt: 'ralph: fix the importer', cwd: dir }, { MIS_STATE_HOME: h });
  assert.equal(r.json.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(r.ctx, /make-it-ship:loop/);
  const s = hook('UserPromptSubmit', { prompt: 'normal mode', cwd: dir, session_id: 'S' }, { MIS_STATE_HOME: h });
  assert.match(s.ctx, /Style level is now off/);
  assert.equal(mis(dir, ['style'], { env: { MIS_STATE_HOME: h, CLAUDE_CODE_SESSION_ID: 'S' } }).json.level, 'off');
  assert.equal(hook('UserPromptSubmit', { prompt: 'rename the variable', cwd: dir }, { MIS_STATE_HOME: h }).out, '');
});

test('the style level is per session; the default applies to new sessions', () => {
  const dir = makeRepo(), h = home(), env = { MIS_STATE_HOME: h };
  hook('UserPromptSubmit', { prompt: 'normal mode', cwd: dir, session_id: 'A' }, env);
  assert.doesNotMatch(hook('SessionStart', { cwd: dir, session_id: 'A' }, env).ctx, /MAKE IT SHIP STYLE/, 'session A is off');
  assert.match(hook('SessionStart', { cwd: dir, session_id: 'B' }, env).ctx, /level: full/, 'session B gets the default');
  mis(dir, ['style', 'default', 'ultra'], { env });
  assert.match(hook('SessionStart', { cwd: dir, session_id: 'C' }, env).ctx, /level: ultra/);
  // `mis style lite` run by the model in session D (the host exports CLAUDE_CODE_SESSION_ID to Bash) applies to D only
  mis(dir, ['style', 'lite'], { env: { ...env, CLAUDE_CODE_SESSION_ID: 'D' } });
  assert.match(hook('SubagentStart', { cwd: dir, session_id: 'D', agent_type: 'x' }, env).ctx, /level: lite/);
  assert.match(hook('SubagentStart', { cwd: dir, session_id: 'E', agent_type: 'x' }, env).ctx, /level: ultra/);
});

test('an unwritable home does not drop the keyword context', () => {
  const dir = makeRepo(), f = join(home(), 'file');
  writeFileSync(f, 'x');
  const r = hook('UserPromptSubmit', { prompt: 'tdd this', cwd: dir, session_id: 'A' }, { MIS_STATE_HOME: f });
  assert.match(r.ctx, /TDD mode/);
});

test('the style notice is only given when the level was really saved', () => {
  const dir = makeRepo(), f = join(home(), 'file');
  writeFileSync(f, 'x');
  const r = hook('UserPromptSubmit', { prompt: 'style lite', cwd: dir, session_id: 'A' }, { MIS_STATE_HOME: f });
  assert.doesNotMatch(r.ctx, /Style level is now/);
});
