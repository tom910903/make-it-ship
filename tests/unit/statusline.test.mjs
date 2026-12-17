import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { agentInfo, renderHud, renderExtras } from '../../scripts/statusline.mjs';
import { ONE_ROW_ITEMS, PRESETS } from '../../scripts/lib/hud-items.mjs';
import { fakeHome, makeRepo, mis, ROOT, write } from '../helpers.mjs';

const T = 't', C = 'c';
// Tests of what the parts look like on one row opt into that row: the default (focused) puts them on five (statusLine.preset)
const ONE_ROW = { preset: 'custom', items: ONE_ROW_ITEMS };
const state = {
  state: 'EXECUTING', mode: 'standard', riskFlags: [], interview: [], notes: [],
  plan: { tasks: [{ id: 'T1', status: 'DONE' }, { id: 'T2', status: 'IN_PROGRESS' }, { id: 'T3', status: 'TODO' }] },
  evidence: [{ check: 'unit', status: 'PASS', treeHash: T, configHash: C }, { check: 'lint', status: 'FAIL', treeHash: T, configHash: C }, { check: 'e2e', status: 'PASS', treeHash: 'old', configHash: C }],
  reviews: [],
};

test('HUD one-liner format', () => {
  const line = renderHud(state, { treeHash: T, configHash: C, required: ['unit', 'lint', 'e2e', 'build'], dependencyChanged: false });
  assert.equal(line, 'MIS ▸ EXECUTING · T1/3 · unit✓ lint✗ e2e~ build· · FAILED');
});

test('statusline script: idle line without a run, run line plus extras with one', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } } });
  const env = { ...process.env, MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')), CLAUDE_CODE_SESSION_ID: 'S' };
  writeFileSync(join(env.MIS_STATE_HOME, 'config.json'), JSON.stringify({ statusLine: ONE_ROW }));
  const sl = (cwd, extra = {}) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ workspace: { current_dir: cwd }, cwd, session_id: 'S', ...extra }), encoding: 'utf8', env: { ...env, NO_COLOR: '1' } });
  assert.equal(sl(dir).stdout, 'MIS ▸ idle · style full · main\n');
  mis(dir, ['start', '--input', 'x']);
  assert.match(sl(dir).stdout, /^MIS ▸ PLANNING · T0\/0 · unit· · PARTIAL · style full · main\n?$/);
  mis(dir, ['loop', 'start', '--max', '7', 'x'], { env });
  mis(dir, ['style', 'ultra'], { env });
  assert.match(sl(dir, { model: { display_name: 'Opus 5.5' } }).stdout, / · style ULTRA · loop 0\/7 · main · Opus 5\.5\n$/);
  mis(dir, ['style', 'off'], { env });
  assert.doesNotMatch(sl(dir).stdout, /style/);
  assert.equal(sl('/').status, 0, 'non-repo cwd does not crash');
  assert.match(sl('/').stdout, /^MIS ▸ idle/);
});

test('mis init proposes the HUD statusLine (user applies it)', () => {
  const dir = makeRepo({ 'package.json': { scripts: { test: 'node --test' } } });
  const { env } = fakeHome();
  const r = mis(dir, ['init'], { env });
  assert.equal(r.json.hud.statusLine.type, 'command');
  assert.match(r.json.hud.statusLine.command, /scripts\/statusline\.mjs/);
  assert.match(r.json.hud.how, /settings\.json/);
});

test('mis init does not propose the HUD when settings.json already runs a Make It Ship status line', () => {
  const dir = makeRepo({ 'package.json': { scripts: { test: 'node --test' } } });
  const { env, claude } = fakeHome();
  writeFileSync(join(claude, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'node "/x/plugins/cache/make-it-ship/make-it-ship/0.1.0/scripts/statusline.mjs"' } }));
  assert.equal(mis(dir, ['init'], { env }).json.hud, undefined);
  writeFileSync(join(claude, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'my-own-statusline' } }));
  assert.ok(mis(dir, ['init'], { env }).json.hud, 'another status line: still offered (mis setup chains it)');
});

test('HUD shows the session cost when the host provides it (display only, no enforcement)', () => {
  const ctx = { treeHash: T, configHash: C, required: ['unit'], dependencyChanged: false };
  assert.match(renderHud(state, ctx, { total_cost_usd: 1.2345 }), / · \$1\.23$/);
  assert.doesNotMatch(renderHud(state, ctx), /\$/);
});

test('doctor states that token budgets are not enforceable by a plugin', () => {
  const r = mis(makeRepo(), ['doctor']);
  const tb = r.json.checks.find((c) => c.name === 'token-budget');
  assert.equal(tb.status, 'warn');
  assert.match(tb.detail, /not supported/);
});

test('freeze shows in the line; statusLine.chain appends another status line command', () => {
  const dir = makeRepo({ 'src/a.js': '' });
  const home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  const env = { ...process.env, MIS_STATE_HOME: home, NO_COLOR: '1' }; delete env.CLAUDE_CODE_SESSION_ID;
  mis(dir, ['freeze', 'src'], { env });
  writeFileSync(join(home, 'config.json'), JSON.stringify({ statusLine: { ...ONE_ROW, chain: "node -e \"let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log('OTHER '+JSON.parse(s).model.display_name))\"" } }));
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd: dir, model: { display_name: 'M' } }), encoding: 'utf8', env });
  assert.match(r.stdout, /· frozen src · /);
  assert.match(r.stdout, / \| OTHER M\n$/);
  writeFileSync(join(home, 'config.json'), JSON.stringify({ statusLine: { ...ONE_ROW, chain: 'exit 3' } }));
  const bad = spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd: dir }), encoding: 'utf8', env });
  assert.match(bad.stdout, /^MIS ▸ idle/, 'a failing chained command is ignored');
});

// L8 scope (run 20261207-1645-6974, from T2): Before, the marker showed only while the session's repository was the one the freeze was set
// in, so in a repository nested in it the line said nothing though the guard denies edits there; now as the guard reads it: while cwd's real
// path is that root or inside it, through a link too, and not in another repository
test('the frozen marker shows in a repository nested in the frozen one and through a link to it, not in another repository', () => {
  const dir = makeRepo({ 'src/a.js': '' }), nested = join(dir, 'vendor', 'lib'), other = makeRepo();
  mkdirSync(nested, { recursive: true });
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: nested });
  const alias = join(mkdtempSync(join(tmpdir(), 'mis-alias-')), 'lib');
  symlinkSync(nested, alias);
  const home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  const env = { ...process.env, MIS_STATE_HOME: home, NO_COLOR: '1' }; delete env.CLAUDE_CODE_SESSION_ID;
  writeFileSync(join(home, 'config.json'), JSON.stringify({ statusLine: ONE_ROW }));
  mis(dir, ['freeze', 'src'], { env });
  const line = (cwd) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd }), encoding: 'utf8', env }).stdout;
  for (const cwd of [dir, nested, alias]) assert.match(line(cwd), /· frozen src · /, cwd);
  assert.doesNotMatch(line(other), /frozen/);
});

// L8 r1 (run 20261207-1645-6974, review round 1): Before, the marker compared cwd in the case it was written in, so on a volume that ignores
// case (macOS by default) a cwd naming the frozen repository in another case showed no marker while the guard denied edits there; now both
// sides are in the case the volume keeps, as the guard compares them. Skipped where the volume keeps case apart (Linux CI)
test('the frozen marker shows in a session whose cwd names the frozen repository in another case', (t) => {
  const dir = makeRepo({ 'src/a.js': '' }), flipped = join(dirname(dir), basename(dir).replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())));
  if (!existsSync(flipped)) return t.skip('the volume keeps case apart: the repository path in another case does not exist');
  const home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  const env = { ...process.env, MIS_STATE_HOME: home, NO_COLOR: '1' }; delete env.CLAUDE_CODE_SESSION_ID;
  writeFileSync(join(home, 'config.json'), JSON.stringify({ statusLine: ONE_ROW }));
  mis(dir, ['freeze', 'src'], { env });
  const line = (cwd) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd }), encoding: 'utf8', env }).stdout;
  for (const cwd of [dir, flipped]) assert.match(line(cwd), /· frozen src · /, cwd);
});

// O1 (run 20261207-1645-6974): Before, in a repository whose .git/commondir names another repository's git directory the line showed that
// repository's run and loop; now the state root is refused, so the line is idle there (the error itself is for mis status and mis doctor)
test("in a repository whose commondir is another repository's the line is idle: neither that repository's run nor its loop", () => {
  const victim = makeRepo(), dir = makeRepo(), home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  const env = { ...process.env, MIS_STATE_HOME: home, NO_COLOR: '1' }; delete env.CLAUDE_CODE_SESSION_ID;
  writeFileSync(join(home, 'config.json'), JSON.stringify({ statusLine: ONE_ROW }));
  mis(victim, ['start', '--input', 'theirs'], { env });
  mis(victim, ['loop', 'start', '--max', '7', 'theirs'], { env });
  writeFileSync(join(dir, '.git', 'commondir'), `${join(victim, '.git')}\n`);
  const line = (cwd) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd }), encoding: 'utf8', env }).stdout;
  assert.match(line(victim), /^MIS ▸ PLANNING .*loop 0\/7/, 'the other repository shows its own run and loop');
  assert.match(line(dir), /^MIS ▸ idle/);
  assert.doesNotMatch(line(dir), /PLANNING|loop/);
});

test('a chain that points back at this status line does not recurse', () => {
  const dir = makeRepo();
  const home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  const self = `MIS_STATE_HOME=${home} node ${join(ROOT, 'scripts', 'statusline.mjs')}`;
  writeFileSync(join(home, 'config.json'), JSON.stringify({ statusLine: { ...ONE_ROW, chain: self } }));
  const env = { ...process.env, MIS_STATE_HOME: home, NO_COLOR: '1' }; delete env.CLAUDE_CODE_SESSION_ID;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd: dir }), encoding: 'utf8', env, timeout: 10000 });
  assert.ok(Date.now() - t0 < 3000, 'returns quickly');
  assert.match(r.stdout, /^MIS ▸ idle .* \| MIS ▸ idle[^|]*\n$/, 'chained once, not again');
  const ps = spawnSync('pgrep', ['-f', home], { encoding: 'utf8' });
  assert.equal(ps.stdout.trim(), '', 'no leftover processes');
});

test('agents (with stale count) and todos sit between frozen and the branch; absent when zero', () => {
  assert.equal(renderExtras({ style: 'full', agents: { running: 2, stale: 1 }, todo: { done: 1, total: 3 }, branch: 'main' }), ' · style full · agents 2 (1 stale) · todo 1/3 · main');
  assert.equal(renderExtras({ style: 'full', agents: { running: 1, stale: 0 }, branch: 'main' }), ' · style full · agents 1 · main');
  assert.equal(renderExtras({ style: 'full', agents: { running: 0, stale: 0 }, todo: null, branch: 'main' }), ' · style full · main', 'format unchanged without agents/todos');
});

test('gauges: context and 5-hour / 7-day plan usage render as 10-cell bars with time to reset; absent windows are skipped', () => {
  const now = 1_000_000_000_000;
  const limits = { five_hour: { used_percentage: 23.5, resets_at: now / 1000 + 3 * 3600 + 42 * 60 }, seven_day: { used_percentage: 41.2, resets_at: now / 1000 + 2 * 86400 + 5 * 3600 } };
  assert.equal(renderExtras({ ctxPct: 42, limits, now }), ' · ctx ████░░░░░░ 42% · 5h ██░░░░░░░░ 24% (3h42m) · 7d ████░░░░░░ 41% (2d5h)');
  assert.equal(renderExtras({ ctxPct: 42, limits: { seven_day: { used_percentage: 0 } } }), ' · ctx ████░░░░░░ 42% · 7d ░░░░░░░░░░ 0%');
  assert.equal(renderExtras({ ctxPct: 42 }), ' · ctx ████░░░░░░ 42%', 'API key users have no rate_limits');
  assert.equal(renderExtras({ ctxPct: 130 }), ' · ctx ██████████ 130%', 'the bar never overflows');
});

test('colors: threshold colors on gauges (green < 70 <= yellow < 85 <= red), status colors on checks and verdict; plain without color', () => {
  const g = (p) => renderExtras({ ctxPct: p, color: true });
  assert.match(g(42), /\x1b\[32m████/);
  assert.match(g(75), /\x1b\[33m████████/);
  assert.match(g(90), /\x1b\[31m█████████/);
  const line = renderHud(state, { treeHash: T, configHash: C, required: ['unit', 'lint'], dependencyChanged: false }, null, true);
  assert.match(line, /unit\x1b\[32m✓/);
  assert.match(line, /lint\x1b\[31m✗/);
  assert.match(line, /\x1b\[31m\x1b\[1mFAILED/);
  assert.equal(line.replace(/\x1b\[[\d;]*m/g, ''), renderHud(state, { treeHash: T, configHash: C, required: ['unit', 'lint'], dependencyChanged: false }), 'colors add no text');
});

test('statusline script colors its output unless NO_COLOR is set', () => {
  const dir = makeRepo();
  const env = { ...process.env, MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) }; delete env.NO_COLOR;
  const run = (e) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd: dir }), encoding: 'utf8', env: e }).stdout;
  assert.match(run(env), /\x1b\[/);
  assert.doesNotMatch(run({ ...env, NO_COLOR: '1' }), /\x1b\[/);
});

test('host items: effort, thinking, fast, PR, spend, cost, lines, duration, prompt cache, worktree, session, agent, vim, output style from the Claude Code input', () => {
  const now = 1_000_000_000_000, s = now / 1000;
  const host = {
    effort: { level: 'high' }, thinking: { enabled: true }, fast_mode: true, pr: { number: 12, review_state: 'CHANGES_REQUESTED' },
    cost: { total_cost_usd: 3.456, total_duration_ms: 4_380_000, total_lines_added: 120, total_lines_removed: 35 },
    prompt_cache: { warm: true, expires_at: s + 250, hit_ratio: 0.92 }, worktree: { name: 'feat-x' }, session_name: 'hud-work',
    agent: { name: 'reviewer' }, vim: { mode: 'NORMAL' }, output_style: { name: 'Explanatory' },
  };
  const limits = { spend_limit: { used_percentage: 40, used_usd: 12, limit_usd: 30, resets_at: s + 86400 } };
  assert.equal(renderExtras({ branch: 'main', model: 'Opus', limits, host, now }),
    ' · main · PR #12 changes requested · Opus · effort high · think · fast · spend ████░░░░░░ 40% $12.00/$30.00 (1d0h) · $3.46 · +120 -35 · 1h13m · cache 5m 92% · wt feat-x · hud-work · @reviewer · vim NORMAL · out Explanatory');
  assert.equal(renderExtras({ host: { thinking: { enabled: false }, fast_mode: false, output_style: { name: 'default' }, cost: { total_lines_added: 0, total_lines_removed: 0 }, prompt_cache: { warm: false, hit_ratio: null } }, now }),
    ' · cache cold', 'off flags, the default style and zero lines are hidden; a cold cache says so');
});

test('statusLine.items picks and orders the parts, br starts a new row; mis hud set/add/remove/reset edits it', () => {
  const home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  const env = { MIS_STATE_HOME: home };
  const dir = makeRepo();
  const input = JSON.stringify({ cwd: dir, model: { display_name: 'Opus' }, effort: { level: 'max' }, context_window: { used_percentage: 42 }, cost: { total_cost_usd: 1 } });
  const sl = () => spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input, encoding: 'utf8', env: { ...process.env, ...env, NO_COLOR: '1' } }).stdout;
  // G40 (run 20261203-2004-2df0): the focused rows (repository, model and usage, session, time and cost, activity); the session row has nothing here, so it is left out
  assert.equal(sl(), 'MIS ▸ idle · main\nOpus · effort max · ctx ████░░░░░░ 42%\n$1.00\nstyle full\n', 'default: the focused preset; ctx from context_window');
  assert.deepEqual(mis(dir, ['hud', 'set', 'effort', 'model', 'br', 'cost'], { env }).json.items, ['effort', 'model', 'br', 'cost']);
  assert.equal(sl(), 'MIS ▸ idle · effort max · Opus\n$1.00\n');
  assert.deepEqual(mis(dir, ['hud', 'remove', 'br', 'model'], { env }).json.items, ['effort', 'cost']);
  assert.deepEqual(mis(dir, ['hud', 'add', 'effort', 'ctx'], { env }).json.items, ['cost', 'effort', 'ctx'], 'add moves a present item to the end');
  assert.equal(sl(), 'MIS ▸ idle · $1.00 · effort max · ctx ████░░░░░░ 42%\n');
  const bad = mis(dir, ['hud', 'add', 'nope'], { env });
  assert.equal(bad.code, 1);
  assert.match(bad.err, /unknown HUD item nope/);
  const all = mis(dir, ['hud', 'reset'], { env }).json;
  assert.ok(all.available.find((i) => i.name === 'effort').on);
  assert.equal(all.preset, 'focused');
  assert.deepEqual(all.items, PRESETS.focused, 'reset: back to the default preset, rows included');
  assert.equal(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).statusLine.items, undefined);
  assert.equal(mis(dir, ['config', 'set', 'statusLine.items', '["model","nope"]'], { env }).code, 1, 'config set validates the names too');
});

test('a run head drops its own cost when the cost item is on, so the dollars show once', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } } });
  const home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  const env = { ...process.env, MIS_STATE_HOME: home, NO_COLOR: '1' }; delete env.CLAUDE_CODE_SESSION_ID;
  mis(dir, ['start', '--input', 'x'], { env });
  mis(dir, ['hud', 'set', 'cost', 'branch'], { env }); // cost on in a short list (the default, focused, has it too since G40)
  const sl = () => spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd: dir, cost: { total_cost_usd: 2 } }), encoding: 'utf8', env }).stdout;
  assert.equal(sl().match(/\$2\.00/g).length, 1);
  mis(dir, ['hud', 'remove', 'cost'], { env });
  assert.match(sl(), /PARTIAL · \$2\.00 · /, 'without the cost item the run head shows it, as before');
});

test('OMC parts: repo, git changes, time since the prompt, last skill, call counts, background tasks, API key source; each hidden without a value', () => {
  const now = 1_000_000_000_000;
  const items = ['repo', 'git', 'prompt', 'skill', 'calls', 'bg', 'apikey'];
  assert.equal(renderExtras({ items, now, repo: 'make-it-ship', gitStatus: { staged: 2, modified: 3, untracked: 1, ahead: 1, behind: 2 }, promptAt: now - 83_000,
    stats: { tools: 42, agents: 7, skills: 3, skill: 'review', bg: 2 }, apiKey: 'env' }),
  ' · repo make-it-ship · +2 !3 ?1 ⇡1 ⇣2 · prompt 1m23s · skill review · 🔧42 🤖7 ⚡3 · bg 2 · key env');
  assert.equal(renderExtras({ items, now, gitStatus: { staged: 0, modified: 0, untracked: 0, ahead: 0, behind: 0 }, stats: { tools: 5, agents: 0, skills: 0, bg: 0 } }),
    ' · 🔧5', 'a clean tree, zero counters and no prompt yet show nothing');
  assert.equal(renderExtras({ items: ['prompt'], now, promptAt: now - 13_000 }), ' · prompt 13s');
  assert.equal(renderExtras({ items: ['prompt'], now, promptAt: now - (2 * 3600 + 3 * 60) * 1000 }), ' · prompt 2h3m');
});

test('agents-list: a row per running subagent (type without the plugin prefix, running time), 3 at most then +N more; its rows end the current row', () => {
  const now = 1_000_000_000_000;
  const a = (type, s) => ({ type, startedAt: now - s * 1000 });
  assert.equal(renderExtras({ items: ['branch', 'agents-list', 'model'], branch: 'main', model: 'Opus', agentList: [a('make-it-ship:explorer', 125), a('', 13)], now }),
    ' · main\n├─ explorer 2m5s\n└─ agent 13s\nOpus');
  assert.equal(renderExtras({ items: ['agents-list'], agentList: [a('a', 4), a('b', 3), a('c', 2), a('d', 1), a('e', 0)], now }), '\n├─ a 4s\n├─ b 3s\n├─ c 2s\n└─ +2 more');
  assert.equal(renderExtras({ items: ['agents-list', 'model'], model: 'Opus', agentList: [], now }), ' · Opus');
});

// T8 (run 20261211-1105-e734): Before, a row held the agent's type and running time; now also its model, effort and activity, read from its transcript's tail and meta.json.
const subagent = (id, lines, meta) => {
  const root = mkdtempSync(join(tmpdir(), 'mis-agent-')), t = join(root, 'S.jsonl'), d = join(root, 'S', 'subagents');
  mkdirSync(d, { recursive: true });
  if (lines) writeFileSync(join(d, `agent-${id}.jsonl`), lines.map((o) => (typeof o === 'string' ? o : JSON.stringify(o))).join('\n') + '\n');
  if (meta) writeFileSync(join(d, `agent-${id}.meta.json`), JSON.stringify(meta));
  return t;
};
const asst = (model, effort, ...tools) => ({ type: 'assistant', ...(effort ? { effort } : {}), message: { model, content: tools.map(([name, input]) => ({ type: 'tool_use', name, input })) } });

test('agents-list rows: model, effort, running time and activity from the subagent transcript, plain without one', () => {
  const now = 1_000_000_000_000, a = (info) => ({ type: 'make-it-ship:implementer', startedAt: now - 754_000, info });
  const row = (info) => renderExtras({ items: ['agents-list'], agentList: [a(info)], now }).split('\n')[1];
  assert.equal(row({ model: 'sonnet 5.5', effort: 'medium', activity: 'Implement T7 agent models per role' }), '└─ implementer sonnet 5.5 medium 12m34s Implement T7 agent models per role');
  assert.equal(row(null), '└─ implementer 12m34s');
  assert.equal(row(undefined), '└─ implementer 12m34s');
  // only the first three rows read files
  assert.equal(agentInfo(join(tmpdir(), 'none', 'S.jsonl'), 'S', 'x'), null, 'no files: today\'s row');
  assert.equal(agentInfo(undefined, 'S', 'x'), null);
  assert.equal(agentInfo(join(tmpdir(), 'S.jsonl'), '../x', 'x'), null);
});

test('agentInfo: short model form, the newest model and effort win, synthetic lines and missing effort are skipped, meta.json fills the gaps', () => {
  const t = subagent('a1', [
    asst('claude-opus-4-8', 'high', ['Read', { file_path: '/x' }]), '{not json',
    asst('claude-sonnet-5-5', 'medium', ['Bash', { description: 'Run the unit tests', command: 'npm test' }]),
    asst('<synthetic>', undefined),
    asst('claude-sonnet-5-5', undefined),
    '{"type":"user"', // an unfinished last line
  ], { model: 'haiku', effort: 'low', description: 'Task text' });
  assert.deepEqual(agentInfo(t, 'S', 'a1'), { model: 'sonnet 5.5', effort: 'medium', activity: 'Run the unit tests' });
  const odd = subagent('a2', [asst('gpt-x 1', 'max')]);
  assert.deepEqual(agentInfo(odd, 'S', 'agent-a2'), { model: 'gpt-x 1', effort: 'max', activity: '' }, 'an id starting with agent- is not prefixed twice; another model id as written');
});

test('agentInfo: the activity is the tool description, else the Agent call description from meta.json, else the tool name; a command is never shown', () => {
  const meta = { model: 'sonnet', effort: 'medium', description: 'Restart T1 guard' };
  const bash = ['Bash', { command: 'rm -rf secret-path' }];
  assert.deepEqual(agentInfo(subagent('b1', [asst('claude-sonnet-5-5', 'medium', ['Bash', { description: 'List files', command: 'ls' }])], meta), 'S', 'b1').activity, 'List files');
  assert.equal(agentInfo(subagent('b2', [asst('claude-sonnet-5-5', 'medium', bash)], meta), 'S', 'b2').activity, 'Restart T1 guard');
  assert.equal(agentInfo(subagent('b3', [asst('claude-sonnet-5-5', 'medium', bash)]), 'S', 'b3').activity, 'Bash');
  assert.deepEqual(agentInfo(subagent('b4', [], meta), 'S', 'b4'), { model: 'sonnet', effort: 'medium', activity: 'Restart T1 guard' }, 'no assistant line yet: meta.json');
  assert.deepEqual(agentInfo(subagent('b5', ['garbage'], meta), 'S', 'b5'), { model: 'sonnet', effort: 'medium', activity: 'Restart T1 guard' });
});

test('agentInfo: escape sequences leave no residue, control and bidi characters go, a long Korean text is cut at 48 columns', () => {
  const evil = '\x1b[31mred\x1b[0m \x1b]0;title\x07ok\x1b]8;;http://x\x1b\\link\u202e\u2066\x07\x7f\x85 done\tnow';
  const info = agentInfo(subagent('c1', [asst('claude-sonnet-5-5\x1b[31m', 'medium\x1b[1m', ['Bash', { description: evil }])]), 'S', 'c1');
  assert.equal(info.activity, 'red oklink done now');
  assert.equal(info.effort, 'medium');
  assert.doesNotMatch(JSON.stringify(info), /\[\d+m|\]0;|\]8;|\\u001b|\\u202e/);
  // review round 1 (spec and quality MINOR): U+061C, the Arabic letter mark, is a bidi control too
  assert.equal(agentInfo(subagent('c3', [asst('claude-sonnet-5-5', 'low', ['Bash', { description: 'a\u061cb' }])]), 'S', 'c3').activity, 'ab');
  const ko = '가나다라마바사아자차카타파하'.repeat(3);
  const long = agentInfo(subagent('c2', [asst('claude-sonnet-5-5', 'low', ['Bash', { description: ko }])]), 'S', 'c2').activity;
  assert.equal(long, `${[...ko].slice(0, 23).join('')}…`, '23 wide characters and the ellipsis make 47 columns; the next wide one would pass 48');
});

test('agentInfo reads only the last 64 KB: a model before it is not shown, and the first partial line is dropped', () => {
  const pad = Array.from({ length: 40 }, () => ({ type: 'user', text: 'y'.repeat(2000) }));
  const t = subagent('d1', [asst('claude-opus-4-8', 'max', ['Read', {}]), ...pad, 'tail']);
  assert.ok(statSync(join(dirname(t), 'S', 'subagents', 'agent-d1.jsonl')).size > 64 * 1024);
  assert.equal(agentInfo(t, 'S', 'd1'), null, 'opus and max only before the tail: not shown (no meta.json either)');
  const small = subagent('d2', [asst('claude-opus-4-8', 'max')]);
  assert.equal(agentInfo(small, 'S', 'd2').model, 'opus 4.8', 'a small file is read from its first line');
});

test('think follows the transcript (the latest reply thought) and falls back to the thinking setting; duration is colored by session health', () => {
  assert.equal(renderExtras({ items: ['thinking'], stats: { think: true }, host: { thinking: { enabled: false } } }), ' · think');
  assert.equal(renderExtras({ items: ['thinking'], stats: { think: false }, host: { thinking: { enabled: true } } }), '', 'the latest reply did not think');
  assert.equal(renderExtras({ items: ['thinking'], stats: {}, host: { thinking: { enabled: true } } }), ' · think', 'no reply yet: the setting');
  const d = (min, ctxPct) => renderExtras({ items: ['duration'], host: { cost: { total_duration_ms: min * 60000 } }, ctxPct, color: true });
  assert.match(d(30, 10), /\x1b\[32m30m/);
  assert.match(d(61, 10), /\x1b\[33m1h01m/);
  assert.match(d(30, 75), /\x1b\[33m30m/);
  assert.match(d(121, 10), /\x1b\[31m2h01m/);
  assert.match(d(30, 90), /\x1b\[31m30m/);
});

// G40 (run 20261203-2004-2df0): focused is the user's layout, full's five rows without worktree, agent, output-style, vim and apikey
test('presets: focused is the default (user decision 2026-11-13) and the user\'s five rows (G40); full holds every part once; the groups split the parts in fours', async () => {
  const { HUD_ITEMS, PRESETS, DEFAULT_PRESET, HUD_GROUPS } = await import('../../scripts/lib/hud-items.mjs');
  assert.equal(DEFAULT_PRESET, 'focused');
  assert.deepEqual(PRESETS.focused, ['repo', 'branch', 'git', 'pr', 'br', 'model', 'effort', 'thinking', 'fast', 'ctx', '5h', '7d', 'spend', 'br',
    'session', 'br', 'duration', 'prompt', 'cost', 'cache', 'lines', 'br', 'skill', 'calls', 'bg', 'loop', 'agents', 'todo', 'frozen', 'style', 'agents-list']);
  assert.deepEqual(PRESETS.minimal, ['model', 'effort', 'fast', 'ctx', '5h', '7d', 'spend', 'loop', 'frozen', 'agents', 'todo']);
  const parts = Object.keys(HUD_ITEMS).filter((k) => k !== 'br' && k !== 'run').sort();
  assert.deepEqual(PRESETS.full.filter((k) => k !== 'br').sort(), parts, 'full: every part exactly once (added parts are placed by it)');
  for (const [p, list] of Object.entries(PRESETS)) for (const k of list) assert.ok(Object.hasOwn(HUD_ITEMS, k), `${p}: ${k}`);
  for (const [p, list] of Object.entries(PRESETS)) assert.equal(list.at(-1) === 'agents-list' || !list.includes('agents-list'), true, `${p}: agents-list makes its own rows, so it comes last`);
  assert.deepEqual(Object.values(HUD_GROUPS).flat().sort(), parts, 'every part in exactly one group');
  for (const [g, ks] of Object.entries(HUD_GROUPS)) assert.ok(ks.length <= 4, `${g}: four at most (one question)`);
  assert.equal(Object.keys(HUD_GROUPS).length, 9); // G53 (run 20261217-1720-a504): 8 groups before, then providers
  assert.deepEqual(HUD_GROUPS.providers, ['codex', 'gemini']);
});

test('run puts the MIS run segment where it stands: every row a line, empty rows dropped (the first too); a chain still ends the first line', async () => {
  const { HUD_ITEMS, HUD_GROUPS } = await import('../../scripts/lib/hud-items.mjs');
  assert.ok(Object.hasOwn(HUD_ITEMS, 'run'));
  for (const list of [...Object.values(PRESETS), ...Object.values(HUD_GROUPS)]) assert.ok(!list.includes('run'), 'in no preset and no group');
  const head = 'MIS ▸ idle';
  assert.equal(renderExtras({ head, items: ['model', 'ctx', 'br', 'run', 'branch'], model: 'Opus', ctxPct: 42, branch: 'main' }), 'Opus · ctx ████░░░░░░ 42%\nMIS ▸ idle · main');
  assert.equal(renderExtras({ head, items: ['model', 'br', 'br', 'branch', 'run'], branch: 'main' }), 'main · MIS ▸ idle', 'nothing on row 1: the first line is the segment\'s row');
  assert.equal(renderExtras({ head, items: ['model'], model: 'Opus' }), ' · Opus', 'without run: the parts after the head, as before');
  const dir = makeRepo(), home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  writeFileSync(join(home, 'config.json'), JSON.stringify({ statusLine: { preset: 'custom', items: ['model', 'br', 'run'], chain: 'echo OTHER' } }));
  const env = { ...process.env, MIS_STATE_HOME: home, NO_COLOR: '1' }; delete env.CLAUDE_CODE_SESSION_ID;
  const sl = (input) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd: dir, ...input }), encoding: 'utf8', env }).stdout;
  assert.equal(sl({ model: { display_name: 'M' } }), 'M | OTHER\nMIS ▸ idle\n');
  assert.equal(sl({}), 'MIS ▸ idle | OTHER\n', 'row 1 empty: the segment\'s row is the first line and the chain ends it');
  // The 1.4.0 release CI (Linux): a chain that exits without reading its input made the write of the input fail with EPIPE, and its
  // output was dropped although it exited 0 (sh is dash there and can win that race). An input larger than the chain's stdin buffer
  // (a socket: about 64 KB on macOS, about 210 KB on Linux) lost it always, so the input here is 1 MB
  assert.equal(sl({ model: { display_name: 'M' }, pad: 'x'.repeat(1_000_000) }), 'M | OTHER\nMIS ▸ idle\n', 'a chain that never reads its input keeps its output');
});

test('full: every part in five themed rows (user layout 2026-11-17)', () => {
  assert.deepEqual(PRESETS.full.join(' ').split(' br '), ['repo branch git pr', 'model effort thinking fast ctx 5h 7d spend codex gemini', 'session worktree agent output-style vim apikey',
    'duration prompt cost cache lines', 'skill calls bg loop agents todo frozen style agents-list']);
});

test('statusline script: apikey names the source and never prints the key', () => {
  const home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  writeFileSync(join(home, 'config.json'), JSON.stringify({ statusLine: { items: ['apikey'] } }));
  const dir = makeRepo();
  const cc = mkdtempSync(join(tmpdir(), 'mis-cc-'));
  const secret = 'sk-ant-api03-SECRET-do-not-print';
  const run = (env, cwd = dir) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd, session_id: 'S' }), encoding: 'utf8', env: { ...process.env, MIS_STATE_HOME: home, CLAUDE_CONFIG_DIR: cc, NO_COLOR: '1', ...env } }).stdout;
  const env = { ...process.env }; delete env.ANTHROPIC_API_KEY;
  assert.equal(spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd: dir }), encoding: 'utf8', env: { ...env, MIS_STATE_HOME: home, CLAUDE_CONFIG_DIR: cc, NO_COLOR: '1' } }).stdout, 'MIS ▸ idle\n', 'no key: nothing');
  assert.equal(run({ ANTHROPIC_API_KEY: secret }), 'MIS ▸ idle · key env\n');
  writeFileSync(join(cc, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_API_KEY: secret } }));
  assert.equal(run({ ANTHROPIC_API_KEY: secret }), 'MIS ▸ idle · key global\n');
  write(dir, { '.claude/settings.local.json': { env: { ANTHROPIC_API_KEY: secret } } });
  const out = run({ ANTHROPIC_API_KEY: secret });
  assert.equal(out, 'MIS ▸ idle · key project\n');
  assert.ok(!out.includes('SECRET'));
});

// G10: the run segment names an unattended run after its state, wherever it renders (row 1, or where `run` places it).
test('HUD: an unattended run shows unattended after the state, also where run places the segment', () => {
  const line = renderHud({ ...state, unattended: true }, { treeHash: T, configHash: C, required: ['unit', 'lint', 'e2e', 'build'], dependencyChanged: false });
  assert.equal(line, 'MIS ▸ EXECUTING unattended · T1/3 · unit✓ lint✗ e2e~ build· · FAILED');
  assert.equal(renderExtras({ head: line, items: ['model', 'br', 'run'], model: 'Opus' }), `Opus\n${line}`);
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } } }), home = mkdtempSync(join(tmpdir(), 'mis-home-'));
  writeFileSync(join(home, 'config.json'), JSON.stringify({ statusLine: { preset: 'custom', items: ['model', 'br', 'run'] } }));
  assert.equal(mis(dir, ['start', '--input', 'x', '--unattended']).code, 0);
  const env = { ...process.env, MIS_STATE_HOME: home, NO_COLOR: '1' }; delete env.CLAUDE_CODE_SESSION_ID;
  const out = spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd: dir, model: { display_name: 'M' } }), encoding: 'utf8', env }).stdout;
  assert.match(out, /^M\nMIS ▸ PLANNING unattended · T0\/0 · /);
});

// G53 (run 20261217-1720-a504): the codex and gemini parts from injected reader results (the shapes codexUsage and geminiUsage return)
test('codex part: windows with percent and time to reset, tokens, age; a passed reset says reset; hidden without data', () => {
  const now = 1_000_000_000_000, items = ['codex'];
  const w = (name, usedPct, resetsAt) => ({ name, usedPct, resetsAt });
  const codex = { provider: 'codex', windowsAll: [w('five_hour', 42, now + 80 * 60000), w('seven_day', 18, now + (3 * 1440 + 120) * 60000)], tokens: 1_200_000, eventAt: now - 4 * 60000, at: now - 99 * 60000 };
  assert.equal(renderExtras({ items, now, codex }), ' · codex 5h 42% (1h20m) 7d 18% (3d2h) 1.2M tok 4m ago');
  assert.match(renderExtras({ items, now, color: true, codex: { ...codex, tokens: 500 } }), /5h \x1b\[32m42%\x1b\[0m \(1h20m\).* 500 tok /);
  assert.match(renderExtras({ items, now, color: true, codex: { ...codex, windowsAll: [w('five_hour', 90, now + 60000)] } }), /5h \x1b\[31m90%/);
  assert.equal(renderExtras({ items, now, codex: { ...codex, windowsAll: [w('five_hour', 42, now - 1), w('seven_day', 18, now + 60000)], tokens: 45_000, eventAt: null } }), ' · codex 5h reset 7d 18% (0h1m) 45k tok 1h39m ago', 'a passed reset, k tokens, age from at');
  assert.equal(renderExtras({ items, now, codex: { ...codex, tokens: null } }), ' · codex 5h 42% (1h20m) 7d 18% (3d2h) 4m ago', 'tokens only when known');
  assert.equal(renderExtras({ items, now, codex: { provider: 'codex', windowsAll: [], tokens: 7, eventAt: now } }), ' · codex 7 tok 0m ago');
  for (const c of [null, undefined, { provider: 'codex', unknown: 'no session log' }, { provider: 'codex', windowsAll: [], tokens: null, at: now }]) assert.equal(renderExtras({ items, now, codex: c }), '', JSON.stringify(c));
});

test('gemini part: requests and tokens today, the time a limit was hit; hidden for nothing today or an unknown reader; a .jsonl-only home shows', () => {
  const items = ['gemini'], at = new Date(2026, 11, 17, 14, 5).getTime();
  const g = (today) => ({ provider: 'gemini', windows: [], limited: false, at, today });
  assert.equal(renderExtras({ items, gemini: g({ requests: 37, tokens: 812_345, limitAt: null }) }), ' · gemini 37 req 812k tok');
  assert.equal(renderExtras({ items, gemini: g({ requests: 37, tokens: 812_345, limitAt: at }) }), ' · gemini 37 req 812k tok limit 14:05');
  assert.equal(renderExtras({ items, gemini: g({ requests: 0, tokens: 0, limitAt: at }) }), ' · gemini 0 req 0 tok limit 14:05');
  assert.equal(renderExtras({ items, gemini: g({ requests: 2, tokens: 0, limitAt: null }) }), ' · gemini 2 req 0 tok', 'a .jsonl-only home is known: shown');
  for (const x of [null, undefined, { provider: 'gemini', unknown: 'no session record' }, g({ requests: 0, tokens: 0, limitAt: null })]) assert.equal(renderExtras({ items, gemini: x }), '', JSON.stringify(x));
});

test('statusLine run: codex and gemini show in the full preset from fixture homes, in neither focused nor minimal', () => {
  const home = mkdtempSync(join(tmpdir(), 'mis-prov-')), state = mkdtempSync(join(tmpdir(), 'mis-state-')), codexHome = join(home, 'codex'), dir = makeRepo();
  const day = new Date(), iso = day.toISOString();
  const roll = join(codexHome, 'sessions', String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
  mkdirSync(roll, { recursive: true });
  const at = Math.floor(day.getTime() / 1000);
  writeFileSync(join(roll, 'rollout-x.jsonl'), JSON.stringify({ timestamp: iso, payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 2_500_000 } },
    rate_limits: { primary: { used_percent: 42, window_minutes: 300, resets_at: at + 3600 }, secondary: { used_percent: 18, window_minutes: 10080, resets_at: at + 86400 } } } }) + '\n');
  const chats = join(home, '.gemini', 'tmp', 'p', 'chats'); mkdirSync(chats, { recursive: true });
  writeFileSync(join(chats, 'session-1.jsonl'), ['u1', 'm1', 'm2'].map((id, i) => JSON.stringify({ id, type: i ? 'gemini' : 'user', timestamp: iso, content: 'PRIVATE-TEXT', tokens: { total: 1000 } })).join('\n') + '\n');
  const run = (preset) => {
    writeFileSync(join(state, 'config.json'), JSON.stringify({ statusLine: { preset } }));
    const env = { ...process.env, HOME: home, CODEX_HOME: codexHome, MIS_STATE_HOME: state, NO_COLOR: '1' }; delete env.CLAUDE_CODE_SESSION_ID;
    return spawnSync(process.execPath, [join(ROOT, 'scripts', 'statusline.mjs')], { input: JSON.stringify({ cwd: dir, model: { display_name: 'M' } }), encoding: 'utf8', env }).stdout;
  };
  const full = run('full');
  assert.match(full, /codex 5h 42% \(\d+h\d+m\) 7d 18% \((\d+d)?\d+h(\d+m)?\) 2\.5M tok \d+m ago · gemini 2 req 2k tok\n/);
  assert.doesNotMatch(full, /PRIVATE-TEXT/);
  for (const p of ['focused', 'minimal']) assert.doesNotMatch(run(p), /codex|gemini/, p);
});
