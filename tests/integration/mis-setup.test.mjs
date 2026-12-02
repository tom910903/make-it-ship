// mis setup (global settings, instruction migration, team bootstrap), mcp-setup, config, version.
// Every test runs against a temp HOME / CLAUDE_CONFIG_DIR / MIS_STATE_HOME; the real ~/.claude is never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeRepo, mis, ROOT, fakeHome } from '../helpers.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json ?? r.out; };
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const STATUSLINE = join(ROOT, 'scripts', 'statusline.mjs');

// Same layout as a real OMC-managed ~/.claude/CLAUDE.md: two marker blocks (one with an escaped `<\!--`), then the user's own text.
const OWN = '---\n\n# CLAUDE.md\nBehavioral guidelines.\n\n## CodeGraph\nUse codegraph_search.\n';
const CLAUDE_MD = `<!-- OMC:START -->\n<!-- OMC:VERSION:4.15.6 -->\n\n# oh-my-claudecode - Intelligent Multi-Agent Orchestration\nUse /oh-my-claudecode:autopilot.\n## Setup\nSay "setup omc" or run \`/oh-my-claudecode:omc-setup\`.\n\n<!-- OMC:END -->\n\n\n<\\!-- OMC:START -->\n# oh-my-claudecode - Intelligent Multi-Agent Orchestration\nstate_read, notepad_write\n<\\!-- OMC:END -->\n\n${OWN}`;

test('setup: dry run prints the diff and writes nothing', () => {
  const h = fakeHome();
  writeFileSync(join(h.claude, 'settings.json'), JSON.stringify({ model: 'opus', enabledPlugins: { 'x@y': true } }, null, 2));
  writeFileSync(join(h.claude, 'CLAUDE.md'), CLAUDE_MD);
  mkdirSync(join(h.claude, 'rules'));
  writeFileSync(join(h.claude, 'rules', 'a.md'), '# Rules\nUse /oh-my-claudecode:ralph for loops.\nUse shrimp plan_task.\n');
  const before = [sha(join(h.claude, 'settings.json')), sha(join(h.claude, 'CLAUDE.md')), sha(join(h.claude, 'rules', 'a.md'))];
  const r = ok(mis(h.home, ['setup'], { env: h.env }));
  assert.equal(r.dryRun, true);
  const files = r.changes.map((c) => c.file);
  assert.deepEqual(files.sort(), [join(h.claude, 'CLAUDE.md'), join(h.claude, 'settings.json')].sort());
  const settings = r.changes.find((c) => c.file.endsWith('settings.json'));
  assert.match(settings.diff, /\+\s+"statusLine"/);
  assert.ok(settings.diff.includes(STATUSLINE), 'points at this plugin\'s status line');
  const md = r.changes.find((c) => c.file.endsWith('CLAUDE.md'));
  assert.match(md.diff, /^-# oh-my-claudecode/m);
  assert.match(md.diff, /^\+<!-- MIS:START -->/m);
  assert.deepEqual(r.review.map((x) => [x.file, x.line]), [[join(h.claude, 'rules', 'a.md'), 2]], 'only references to the removed plugins; shrimp is the user\'s call');
  assert.match(r.next, /mis setup --write/);
  assert.deepEqual([sha(join(h.claude, 'settings.json')), sha(join(h.claude, 'CLAUDE.md')), sha(join(h.claude, 'rules', 'a.md'))], before, 'nothing written');
  assert.equal(existsSync(h.state), false, 'no state written either');
});

test('setup --write: applies with backups, keeps other keys and the user\'s own text, and is idempotent', () => {
  const h = fakeHome();
  writeFileSync(join(h.claude, 'settings.json'), JSON.stringify({ model: 'opus', statusLine: { type: 'command', command: 'bash ~/my-line.sh' } }, null, 2));
  writeFileSync(join(h.claude, 'CLAUDE.md'), CLAUDE_MD);
  const w = ok(mis(h.home, ['setup', '--write'], { env: h.env }));
  assert.equal(w.dryRun, false);
  assert.ok(w.backups.length >= 2 && w.backups.every((b) => existsSync(b)));
  const s = JSON.parse(readFileSync(join(h.claude, 'settings.json'), 'utf8'));
  assert.equal(s.model, 'opus');
  assert.equal(s.statusLine.command, `node "${STATUSLINE}"`);
  assert.equal(JSON.parse(readFileSync(join(h.state, 'config.json'), 'utf8')).statusLine.chain, 'bash ~/my-line.sh', 'the previous status line is kept as a chain');
  const md = readFileSync(join(h.claude, 'CLAUDE.md'), 'utf8');
  assert.doesNotMatch(md.replace(/<!-- MIS:START -->[\s\S]*<!-- MIS:END -->/, ''), /OMC:START|OMC:END|oh-my-claudecode/);
  assert.equal(md.match(/<!-- MIS:START -->/g).length, 1);
  assert.ok(md.endsWith(OWN), 'user text after the OMC blocks is byte-identical');
  const hashes = [sha(join(h.claude, 'settings.json')), sha(join(h.claude, 'CLAUDE.md'))];
  const again = ok(mis(h.home, ['setup', '--write'], { env: h.env }));
  assert.deepEqual(again.changes, []);
  assert.deepEqual([sha(join(h.claude, 'settings.json')), sha(join(h.claude, 'CLAUDE.md'))], hashes, 'second run changes nothing');
  assert.equal(readFileSync(join(h.claude, 'CLAUDE.md'), 'utf8').match(/MIS:START/g).length, 1);
});

test('setup: missing files are created; an unreadable settings.json is refused, not overwritten', () => {
  const h = fakeHome();
  ok(mis(h.home, ['setup', '--write'], { env: h.env }));
  assert.match(readFileSync(join(h.claude, 'CLAUDE.md'), 'utf8'), /^<!-- MIS:START -->/);
  assert.ok(JSON.parse(readFileSync(join(h.claude, 'settings.json'), 'utf8')).statusLine);
  writeFileSync(join(h.claude, 'settings.json'), '{ broken');
  const r = mis(h.home, ['setup', '--write'], { env: h.env });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /settings\.json.*not valid JSON/);
  assert.equal(readFileSync(join(h.claude, 'settings.json'), 'utf8'), '{ broken');
});

test('SessionStart: one status-line hint per day when no statusLine is set', () => {
  const h = fakeHome();
  const dir = makeRepo();
  const run = () => {
    const e = { ...process.env, ...h.env }; delete e.CLAUDE_CODE_SESSION_ID; delete e.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'hooks.mjs'), 'SessionStart'], { input: JSON.stringify({ source: 'startup', cwd: dir }), encoding: 'utf8', env: e });
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  };
  assert.match(run(), /status line is not set.*mis setup/i);
  assert.doesNotMatch(run(), /status line is not set/i, 'same day: not again');
  writeFileSync(join(h.state, 'notices.json'), JSON.stringify({ statusLine: '2000-01-01' }));
  writeFileSync(join(h.claude, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'x' } }));
  assert.doesNotMatch(run(), /status line is not set/i, 'set: no hint');
});

test('setup team: drafts .make-it-ship.json and .gitignore; init reports the first task type', () => {
  const dir = makeRepo({ 'package.json': { name: 'x', bin: { x: 'cli.js' }, scripts: { test: 'node --test' } } });
  const h = fakeHome();
  const p = ok(mis(dir, ['setup', 'team'], { env: h.env }));
  assert.equal(p.dryRun, true);
  assert.deepEqual(p.files.map((f) => f.path).sort(), ['.gitignore', '.make-it-ship.json']);
  assert.equal(existsSync(join(dir, '.make-it-ship.json')), false);
  ok(mis(dir, ['setup', 'team', '--write'], { env: h.env }));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, '.make-it-ship.json'), 'utf8')).checks.unit.argv, ['npm', 'test']);
  assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\.worktrees\/$/m);
  assert.deepEqual(ok(mis(dir, ['setup', 'team', '--write'], { env: h.env })).files, [], 'nothing left to add');
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8').match(/\.worktrees/g).length, 1);

  assert.equal(ok(mis(dir, ['init'], { env: h.env })).projectType, 'cli');
  const web = makeRepo({ 'package.json': { dependencies: { react: '1' }, scripts: { test: 'vitest' } } });
  assert.equal(ok(mis(web, ['init'], { env: h.env })).projectType, 'web');
  const lib = makeRepo({ 'package.json': { name: 'lib', scripts: { test: 'node --test' } } });
  const l = ok(mis(lib, ['init'], { env: h.env }));
  assert.equal(l.projectType, 'library');
  assert.match(l.firstTask, /test/i);
});

test('mcp-setup: list shows known servers and where each is registered; add prints the command and runs it only with --write', () => {
  const h = fakeHome();
  const dir = makeRepo({ '.mcp.json': { mcpServers: { github: { command: 'npx' } } } });
  writeFileSync(join(h.claude, '.claude.json'), JSON.stringify({ mcpServers: { context7: { command: 'npx' } } }));
  const l = ok(mis(dir, ['mcp-setup', 'list'], { env: h.env }));
  const by = Object.fromEntries(l.servers.map((s) => [s.name, s]));
  assert.deepEqual(by.context7.registered, ['user']);
  assert.deepEqual(by.github.registered, ['project']);
  assert.deepEqual(by.filesystem.registered, []);

  const log = join(h.home, 'claude-argv');
  writeFileSync(join(h.bin, 'claude'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\n`);
  chmodSync(join(h.bin, 'claude'), 0o755);
  const dry = ok(mis(dir, ['mcp-setup', 'add', 'context7'], { env: h.env }));
  assert.deepEqual(dry.argv.slice(0, 4), ['claude', 'mcp', 'add', '--scope']);
  assert.equal(dry.ran, false);
  assert.equal(existsSync(log), false);
  const run = ok(mis(dir, ['mcp-setup', 'add', 'context7', '--write'], { env: h.env }));
  assert.equal(run.ran, true);
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), dry.argv.slice(1));
  const needsKey = mis(dir, ['mcp-setup', 'add', 'github', '--write'], { env: { ...h.env, GITHUB_PERSONAL_ACCESS_TOKEN: '' } });
  assert.notEqual(needsKey.code, 0);
  assert.match(needsKey.err, /GITHUB_PERSONAL_ACCESS_TOKEN/);
  assert.notEqual(mis(dir, ['mcp-setup', 'add', 'nope'], { env: h.env }).code, 0);
});

test('config get|set validates keys and values; version shows plugin, node and commit', () => {
  const h = fakeHome();
  assert.equal(ok(mis(h.home, ['config', 'get', 'style.default'], { env: h.env })).value, 'full');
  ok(mis(h.home, ['config', 'set', 'style.default', 'lite'], { env: h.env }));
  ok(mis(h.home, ['config', 'set', 'keywords.disabled', '["ralph"]'], { env: h.env }));
  ok(mis(h.home, ['config', 'set', 'update.check', 'false'], { env: h.env }));
  ok(mis(h.home, ['config', 'set', 'maintenance.retainDays', '0'], { env: h.env }));
  const c = JSON.parse(readFileSync(join(h.state, 'config.json'), 'utf8'));
  assert.deepEqual([c.style.default, c.keywords.disabled, c.update.check, c.maintenance.retainDays], ['lite', ['ralph'], false, 0]);
  for (const bad of [['nope', '1'], ['style.default', 'loud'], ['keywords.disabled', 'ralph'], ['subagentMatcher', '('], ['maintenance.retainDays', '-1']]) {
    const r = mis(h.home, ['config', 'set', ...bad], { env: h.env });
    assert.equal(r.code, 1, bad.join(' '));
  }
  assert.equal(mis(h.home, ['config', 'get', 'nope'], { env: h.env }).code, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(h.state, 'config.json'), 'utf8')), c, 'invalid sets wrote nothing');
  const all = ok(mis(h.home, ['config', 'get'], { env: h.env }));
  assert.equal(all.config.style.default, 'lite');

  const v = ok(mis(h.home, ['version'], { env: h.env }));
  assert.equal(v.version, JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version);
  assert.equal(v.node, process.versions.node);
  assert.match(v.commit, /^[0-9a-f]{40}$/);
});

test('G13: config set guard and setup guard write on or off at once; other values and further words are refused, naming on and off; setup guard alone prints the state and the command that changes it', () => {
  const h = fakeHome(), guard = () => JSON.parse(readFileSync(join(h.state, 'config.json'), 'utf8')).guard;
  const alone = ok(mis(h.home, ['setup', 'guard'], { env: h.env }));
  assert.equal(alone.guard, 'off');
  assert.match(alone.detail, /^off \(the default\)[\s\S]*mis setup guard on/);
  assert.equal(existsSync(h.state), false, 'printing the state writes nothing');
  assert.equal(ok(mis(h.home, ['setup', 'guard', 'on'], { env: h.env })).guard, 'on');
  assert.equal(guard(), 'on');
  assert.match(ok(mis(h.home, ['setup', 'guard'], { env: h.env })).detail, /^on\b[\s\S]*mis setup guard off/);
  ok(mis(h.home, ['setup', 'guard', 'off'], { env: h.env }));
  assert.equal(guard(), 'off');
  ok(mis(h.home, ['config', 'set', 'guard', 'on'], { env: h.env }));
  assert.equal(guard(), 'on');
  ok(mis(h.home, ['config', 'set', 'guard', 'off'], { env: h.env }));
  assert.equal(guard(), 'off');
  for (const bad of [['config', 'set', 'guard', 'true'], ['config', 'set', 'guard', '"ON"'], ['config', 'set', 'guard', 'maybe'], ['setup', 'guard', 'maybe'],
    ['setup', 'guard', 'on', '--write'], ['setup', 'guard', '--write'], ['setup', 'guard', 'on', 'now']]) {
    const r = mis(h.home, bad, { env: h.env });
    assert.equal(r.code, 1, bad.join(' '));
    assert.match(r.err, /\bon\b.*\boff\b/, bad.join(' '));
  }
  assert.equal(guard(), 'off', 'refused values wrote nothing');
  // the next steps that run a command the guard asks about say what each guard state does
  assert.match(ok(mis(h.home, ['setup'], { env: h.env })).next, /mis setup --write \(the guard asks first when it is on; nothing asks when it is off\)/);
  assert.match(ok(mis(h.home, ['config', 'get'], { env: h.env })).docs['statusLine.chain'], /asks first when the guard is on; nothing asks when it is off/);
});

test('G13: config get guard returns the state the guard uses, also when config.json is broken', () => {
  const h = fakeHome(), get = () => ok(mis(h.home, ['config', 'get', 'guard'], { env: h.env })).value;
  assert.equal(get(), 'off', 'no config.json: the default');
  mkdirSync(h.state, { recursive: true });
  for (const [config, want] of [['{"guard":"on",', 'on'], ['{"guard":true}', 'on'], ['{"guard":"off"}', 'off'], ['{"style":{"default":"lite"}}', 'off']]) {
    writeFileSync(join(h.state, 'config.json'), config);
    assert.equal(get(), want, config);
  }
});

// G21: plan approval is a setting beside the guard: on by default, written at once, read fail-closed. G41 (run 20261202-0757-da3c):
// the setting is now questions (off by default); setup plan-approval and config set planApproval are its old names and write questions
test('G21: setup plan-approval and config set planApproval write on or off at once; other values and further words are refused; setup plan-approval alone prints the state', () => {
  const h = fakeHome(), read = () => JSON.parse(readFileSync(join(h.state, 'config.json'), 'utf8')), file = () => read().questions;
  const alone = ok(mis(h.home, ['setup', 'plan-approval'], { env: h.env }));
  assert.equal(alone.questions, 'off');
  assert.match(alone.detail, /^off \(the default\): [^;]*mis approve plan runs with no question while the guard is off;[\s\S]*mis setup questions on turns it on$/);
  assert.equal(existsSync(h.state), false, 'printing the state writes nothing');
  assert.equal(ok(mis(h.home, ['setup', 'plan-approval', 'off'], { env: h.env })).questions, 'off');
  assert.equal(file(), 'off');
  assert.match(ok(mis(h.home, ['setup', 'plan-approval'], { env: h.env })).detail, /^off \(the default\): [^;]*mis approve plan runs with no question while the guard is off;[\s\S]*mis setup questions on turns it on$/);
  ok(mis(h.home, ['setup', 'plan-approval', 'on'], { env: h.env }));
  assert.equal(file(), 'on');
  ok(mis(h.home, ['config', 'set', 'planApproval', 'off'], { env: h.env }));
  assert.equal(file(), 'off');
  assert.equal(read().planApproval, undefined, 'the old names write questions, never planApproval');
  for (const bad of [['config', 'set', 'planApproval', 'true'], ['config', 'set', 'planApproval', '"OFF"'], ['setup', 'plan-approval', 'maybe'],
    ['setup', 'plan-approval', 'off', '--write'], ['setup', 'plan-approval', '--write'], ['setup', 'plan-approval', 'on', 'now']]) {
    const r = mis(h.home, bad, { env: h.env });
    assert.equal(r.code, 1, bad.join(' '));
    assert.match(r.err, /\bon\b.*\boff\b/, bad.join(' '));
  }
  assert.equal(file(), 'off', 'refused values wrote nothing');
  assert.match(mis(h.home, ['setup', 'nope'], { env: h.env }).err, /setup questions \[on\|off\]/, 'the setup usage names it');
  assert.match(ok(mis(h.home, ['config', 'get'], { env: h.env })).docs.planApproval, /^on or off: the old name of questions; setting it sets questions/);
  assert.doesNotMatch(ok(mis(h.home, ['config', 'get'], { env: h.env })).docs.guard, /nothing asks first/, 'the guard key no longer says nothing asks');
});

test('G21: config get planApproval returns the state the guard uses, also when config.json is broken', () => {
  const h = fakeHome(), get = () => ok(mis(h.home, ['config', 'get', 'planApproval'], { env: h.env })).value;
  assert.equal(get(), 'off', 'no config.json: the default (G41: questions, off)');
  mkdirSync(h.state, { recursive: true });
  for (const [config, want] of [['{"planApproval":"off",', 'on'], ['{"planApproval":false}', 'on'], ['{"planApproval":"off"}', 'off'], ['{"guard":"off"}', 'off'],
    ['{"planApproval":"on"}', 'on'], ['{"questions":"on","planApproval":"off"}', 'on']]) {
    writeFileSync(join(h.state, 'config.json'), config);
    assert.equal(get(), want, config);
  }
});

// G41 (run 20261202-0757-da3c): questions is a setting beside the guard, off by default, written at once like it and read fail-closed.
// Before, it did not exist: mis setup questions printed the setup usage and mis config set|get questions failed as an unknown key
test('G41: setup questions and config set questions write on or off at once; other values and further words are refused; setup questions alone prints the state; config get questions reads it fail-closed', () => {
  const h = fakeHome(), read = () => JSON.parse(readFileSync(join(h.state, 'config.json'), 'utf8'));
  const get = () => ok(mis(h.home, ['config', 'get', 'questions'], { env: h.env })).value;
  const OFF = 'off (the default): where a phase would ask, the agent takes the recommended default and records it, and mis approve plan runs with no question while the guard is off; what leaves the machine or is hard to undo is still asked; mis setup questions on turns it on';
  const ON = 'on: the agent asks you where a phase says to ask, and mis approve plan asks even with the guard off; mis setup questions off turns it off';
  assert.equal(get(), 'off', 'no config.json: the default');
  assert.deepEqual(ok(mis(h.home, ['setup', 'questions'], { env: h.env })), { questions: 'off', status: 'ok', detail: OFF });
  assert.equal(existsSync(h.state), false, 'printing the state writes nothing');
  assert.deepEqual(ok(mis(h.home, ['setup', 'questions', 'on'], { env: h.env })), { questions: 'on', status: 'ok', detail: ON });
  assert.equal(read().questions, 'on');
  assert.deepEqual(ok(mis(h.home, ['setup', 'questions'], { env: h.env })), { questions: 'on', status: 'ok', detail: ON });
  ok(mis(h.home, ['setup', 'questions', 'off'], { env: h.env }));
  assert.equal(read().questions, 'off');
  assert.deepEqual(ok(mis(h.home, ['config', 'set', 'questions', 'on'], { env: h.env })), { key: 'questions', value: 'on' });
  assert.equal(read().questions, 'on');
  assert.deepEqual(ok(mis(h.home, ['config', 'set', 'planApproval', 'off'], { env: h.env })), { key: 'questions', value: 'off' }, 'the old name answers with the key it wrote');
  assert.deepEqual(read(), { questions: 'off' });
  for (const bad of [['config', 'set', 'questions', 'true'], ['config', 'set', 'questions', '"ON"'], ['config', 'set', 'questions', 'maybe'], ['setup', 'questions', 'maybe'],
    ['setup', 'questions', 'on', '--write'], ['setup', 'questions', '--write'], ['setup', 'questions', 'on', 'now']]) {
    const r = mis(h.home, bad, { env: h.env });
    assert.equal(r.code, 1, bad.join(' '));
    assert.match(r.err, /\bon\b.*\boff\b/, bad.join(' '));
  }
  assert.deepEqual(read(), { questions: 'off' }, 'refused values wrote nothing');
  const { docs, keys } = ok(mis(h.home, ['config', 'get'], { env: h.env }));
  assert.ok(keys.includes('questions') && keys.includes('planApproval'), keys.join());
  assert.equal(docs.questions, 'on or off (default off): on, the agent asks you where a phase says to ask and mis approve plan asks even with the guard off; off, the agent takes the recommended default and records it, and mis approve plan runs with no question while the guard is off (mis setup questions on|off sets it too)');
  assert.equal(docs.guard, 'on or off (default off): on, the guard asks you before risky actions; off, it asks nothing but mis approve plan while questions is on, and the denies stay (mis setup guard on|off sets it too) (changing it asks first when the guard is on; nothing asks when it is off)');
  // the state the guard uses: fail-closed like the guard's, a written questions before a legacy planApproval
  for (const [config, want] of [['{"questions":"off",', 'on'], ['{"questions":true}', 'on'], ['{"questions":"OFF"}', 'on'], ['{"questions":"off"}', 'off'], ['{"questions":"on"}', 'on'],
    ['{"guard":"on"}', 'off'], ['{"planApproval":"on"}', 'on'], ['{"planApproval":"off"}', 'off'], ['{"questions":"off","planApproval":"on"}', 'off'], ['["on"]', 'on']]) {
    writeFileSync(join(h.state, 'config.json'), config);
    assert.equal(get(), want, config);
  }
});

// G41 (run 20261202-0757-da3c): the loop limits are settings, each a positive whole number. Before, mis config set|get loop.max and
// loop.stallLimit failed as unknown keys
test('G41: config set|get loop.max and loop.stallLimit take a positive whole number; any other value is refused, naming the key, and writes nothing', () => {
  const h = fakeHome(), read = () => JSON.parse(readFileSync(join(h.state, 'config.json'), 'utf8'));
  const get = (key) => ok(mis(h.home, ['config', 'get', key], { env: h.env })).value;
  assert.equal(get('loop.max'), null, 'not set: mis loop start uses 20');
  assert.deepEqual(ok(mis(h.home, ['config', 'set', 'loop.max', '30'], { env: h.env })), { key: 'loop.max', value: 30 });
  assert.deepEqual(ok(mis(h.home, ['config', 'set', 'loop.stallLimit', '5'], { env: h.env })), { key: 'loop.stallLimit', value: 5 });
  assert.deepEqual([get('loop.max'), get('loop.stallLimit')], [30, 5]);
  assert.deepEqual(read(), { loop: { max: 30, stallLimit: 5 } });
  for (const key of ['loop.max', 'loop.stallLimit']) {
    for (const bad of ['0', '-1', '2.5', 'x', '"30"', 'true', 'null']) {
      const r = mis(h.home, ['config', 'set', key, bad], { env: h.env });
      assert.equal(r.code, 1, `${key} ${bad}`);
      assert.match(r.err, new RegExp(`invalid value for ${key.replace('.', '\\.')}: .*a positive whole number`), `${key} ${bad}`);
    }
  }
  assert.deepEqual(read(), { loop: { max: 30, stallLimit: 5 } }, 'refused values wrote nothing');
  const { docs, keys } = ok(mis(h.home, ['config', 'get'], { env: h.env }));
  assert.ok(keys.includes('loop.max') && keys.includes('loop.stallLimit'), keys.join());
  assert.equal(docs['loop.max'], 'a positive whole number (default 20): the continues a persistent loop gets before it stops, read by mis loop start (its --max N overrides it for that loop)');
  assert.equal(docs['loop.stallLimit'], 'a positive whole number (default 3): the continues in a row without progress after which a persistent loop pauses, read by mis loop start');
});

// G29 (run 20261126-1452-c604): mcp-setup and config look names up by own key. Before, mcp-setup add toString (constructor, __proto__)
// failed with "Cannot read properties of undefined (reading 'map')", mcp-setup list left servers registered under those names out of
// other, config get toString and constructor printed on, config get __proto__ failed with "state is not a function" and config set
// failed with "is not a function"; now each is an unknown name.
test('G29: mcp-setup add and config get|set refuse toString, constructor and __proto__ like an unknown name; mcp-setup list counts servers registered under them as other', () => {
  const h = fakeHome(), names = ['toString', 'constructor', '__proto__'];
  // JSON text: in an object literal __proto__ sets the prototype instead of adding a key
  const dir = makeRepo({ '.mcp.json': `{ "mcpServers": { ${['nosuch', ...names].map((n) => `"${n}": { "command": "x" }`).join(', ')} } }` });
  assert.deepEqual(ok(mis(dir, ['mcp-setup', 'list'], { env: h.env })).other, ['nosuch', ...names]);
  for (const args of [['mcp-setup', 'add', 'nosuch'], ['config', 'get', 'nosuch'], ['config', 'set', 'nosuch', '1']]) {
    const unknown = mis(dir, args, { env: h.env });
    assert.equal(unknown.code, 1, args.join(' '));
    for (const name of names) {
      const r = mis(dir, args.map((a) => (a === 'nosuch' ? name : a)), { env: h.env });
      assert.deepEqual([r.code, r.out.replaceAll(name, 'nosuch'), r.err.replaceAll(name, 'nosuch')], [unknown.code, unknown.out, unknown.err], `${args.join(' ')} with ${name}`);
    }
  }
});
