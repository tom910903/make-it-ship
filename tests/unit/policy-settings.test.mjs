// Guard policy for lasting changes: config keys, skills and trust, tty keys, Claude Code settings, CLAUDE.md, launch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Never the real home: policy resolves ~, ~/.claude and ~/.make-it-ship from these.
const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'mis-home-')));
process.env.HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, '.claude');
process.env.MIS_STATE_HOME = join(HOME, '.make-it-ship');
const REPO = join(HOME, 'work', 'repo');
mkdirSync(REPO, { recursive: true });

const { classify, NON_SENSITIVE_CONFIG } = await import('../../scripts/lib/policy.mjs');
const { CONFIG_KEYS } = await import('../../scripts/lib/commands-setup.mjs');

const M = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: REPO });
const both = [{ repoRoot: REPO, activeRun: true, currentBranch: 'feature' }, { repoRoot: REPO, activeRun: false, currentBranch: null }];
const same = (input, ctxs) => { const ds = ctxs.map((c) => classify(input, c).decision); assert.equal(ds[0], ds[1], `same with and without a run: ${JSON.stringify(input)}`); return ds[0]; };
// G18 generic check: every form decided 'ask' here hides no deny. A Bash form is denied with a force push to main after it and when
// mis wait auto types it with --text in front of one (the same command); a file tool is denied with a freeze dir elsewhere; MCP
// forms are skipped
const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
const decide = (input, ctxs = both) => {
  const d = same(input, ctxs), cmd = input.tool_input?.command;
  if (d === 'ask' && input.tool_name === 'Bash') {
    for (const f of [`${cmd}; git push --force origin main`, `mis wait auto --text ${q(cmd)} -- git push --force origin main`]) assert.equal(same({ ...input, tool_input: { command: f } }, ctxs), 'deny', f);
  }
  if (d === 'ask' && ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(input.tool_name)) assert.equal(same(input, ctxs.map((x) => ({ ...x, freezeDir: join(HOME, 'frozen') }))), 'deny', JSON.stringify(input));
  return d;
};
const expectAll = (want, cmds) => { for (const c of cmds) assert.equal(decide(typeof c === 'string' ? bash(c) : c), want, typeof c === 'string' ? c : JSON.stringify(c)); };

test('mis config set of a key that runs a command or contacts a URL asks; other keys pass; the guard list matches the schema', () => {
  expectAll('ask', [`${M} config set statusLine.chain "touch /tmp/x"`, `${M} config set update.source http://example.invalid/v`,
    `${M} config set telemetry.endpoint https://example.invalid`, `${M} config set $K x`, `${M} config set bogus.key 1`,
    `${M} telemetry endpoint https://example.invalid`, `mis config set statusLine.chain x`]);
  expectAll('allow', [`${M} config set style.default lite`, `${M} config set proactive false`, `${M} config set simplifier.enabled true`,
    `${M} config get statusLine.chain`, `${M} config get`, `${M} telemetry endpoint`.replace('endpoint', 'status')]);
  const schemaSafe = Object.entries(CONFIG_KEYS).filter(([, s]) => !s.sensitive).map(([k]) => k).sort();
  assert.deepEqual([...NON_SENSITIVE_CONFIG].sort(), schemaSafe, 'guard allow-list = non-sensitive keys of the config schema');
  for (const k of ['statusLine.chain', 'update.source', 'telemetry.endpoint']) assert.equal(CONFIG_KEYS[k].sensitive, true, k);
  for (const [k, s] of Object.entries(CONFIG_KEYS)) assert.ok(typeof s.doc === 'string' && s.doc.length > 10 && typeof s.check === 'function', `${k} has a doc and a check`);
});

test('G13: setting the guard to anything but on, and rm or mv of ~/.make-it-ship or its config.json, ask; switching it on and printing it pass', () => {
  const cfg = join(HOME, '.make-it-ship', 'config.json');
  expectAll('ask', [`${M} config set guard off`, `${M} config set guard '"off"'`, `${M} config set guard true`, `${M} config set guard $V`, `${M} setup guard off`,
    `${M} setup guard ''`, 'mis setup guard off', 'rm -rf ~/.make-it-ship', 'mv ~/.make-it-ship ~/.make-it-ship.bak', 'rm ~/.make-it-ship/config.json',
    'mv ~/.make-it-ship/config.json /tmp/x', 'mv ~/.make-it-ship/ /tmp/x', 'mv $HOME/.make-it-ship /tmp/x', 'mv "${HOME}/.make-it-ship" /tmp/x',
    'cd ~ && mv .make-it-ship x', 'cd ~/.make-it-ship && rm config.json',
    { tool_name: 'Write', tool_input: { file_path: cfg, content: '{"guard":"off"}' }, cwd: REPO },
    { tool_name: 'Edit', tool_input: { file_path: cfg, old_string: '"on"', new_string: '"off"' }, cwd: REPO },
    // a leading ~ is the home directory, as in the shell checks
    ...['Write', 'Edit', 'MultiEdit'].map((tool) => ({ tool_name: tool, tool_input: { file_path: '~/.make-it-ship/config.json' }, cwd: REPO })),
    { tool_name: 'NotebookEdit', tool_input: { notebook_path: '~/.make-it-ship/config.json' }, cwd: REPO }]);
  expectAll('allow', [`${M} config set guard on`, `${M} setup guard on`, `${M} setup guard`, 'mis setup guard on', `${M} config get guard`,
    // the other files of the home are no guard switch, and copying the home leaves it in place
    'ls ~/.make-it-ship', 'rm ~/.make-it-ship/trace.jsonl', "echo '{}' > ~/.make-it-ship/freeze.json", 'cp -r ~/.make-it-ship /tmp/b']);
  for (const c of [`${M} setup guard off`, `${M} config set guard true`]) assert.match(classify(bash(c), both[1]).reason, /turns the guard off/, c);
});

// G21: turning plan approval off asks like turning the guard off, and in a run with the plan-approval marker (the hook shows it with
// the guard off); a key the guard cannot read may be planApproval, so its ask gains the marker
test('G21: setting plan approval to anything but on asks with the marker in a run; switching it on and printing it pass', () => {
  // G41 (run 20261202-0757-da3c): planApproval and setup plan-approval now write questions, so the question names it
  const OFF = 'make-it-ship: this turns questions off: the agent would then take the recommended default where it would ask, and mis approve plan would run with no question — needs your approval';
  const offs = [`${M} config set planApproval off`, `${M} config set planApproval '"off"'`, `${M} config set planApproval true`, `${M} config set planApproval $V`,
    `${M} config set planApproval ''`, `${M} setup plan-approval off`, `${M} setup plan-approval ''`, 'mis setup plan-approval off', `${M} setup plan-approval off --write`];
  expectAll('ask', offs);
  expectAll('allow', [`${M} config set planApproval on`, `${M} setup plan-approval on`, `${M} setup plan-approval`, 'mis setup plan-approval', `${M} config get planApproval`]);
  for (const c of offs) {
    assert.deepEqual(classify(bash(c), both[0]), { decision: 'ask', reason: OFF, planApproval: true }, c);
    assert.deepEqual(classify(bash(c), both[1]), { decision: 'ask', reason: OFF }, `${c}: without a run nothing is marked`);
  }
  for (const [c, r] of [[`${M} config set $K off`, both[0]], [`${M} config set $K off`, both[1]], [`${M} config set bogus.key off`, both[0]]]) {
    const x = classify(bash(c), r);
    assert.match(x.reason, /stores a command or URL that Make It Ship runs or contacts later \(or a key the guard cannot check\)/, c);
    assert.equal(x.planApproval, r.activeRun && c.includes('$K') ? true : undefined, `${c} run=${r.activeRun}`);
  }
});

// G41 (run 20261202-0757-da3c): questions joins the config keys the guard lets through, paired with the schema (turning it off asks
// through its own rule, policy.test.mjs); planApproval stays as its old name. Before, mis config set questions asked as an unknown key
// and mis setup questions on --write as mis setup --write
test('G41: questions and planApproval are non-sensitive keys of the config schema; switching questions on and printing it pass', () => {
  for (const k of ['questions', 'planApproval']) {
    assert.ok(Object.hasOwn(CONFIG_KEYS, k), `${k} in CONFIG_KEYS`);
    assert.notEqual(CONFIG_KEYS[k].sensitive, true, k);
    assert.ok(NON_SENSITIVE_CONFIG.includes(k), `${k} in NON_SENSITIVE_CONFIG`);
  }
  expectAll('allow', [`${M} config set questions on`, `${M} setup questions on`, `${M} setup questions`, 'mis setup questions on', `${M} config get questions`,
    `${M} setup questions on --write`]);
});

// G41 (run 20261202-0757-da3c): the loop limits join the config keys the guard lets through, paired with the schema (the test above at
// the top). Before, mis config set loop.max asked as a key the guard cannot check
test('G41: loop.max and loop.stallLimit are non-sensitive keys of the config schema; setting and printing them pass', () => {
  for (const k of ['loop.max', 'loop.stallLimit']) {
    assert.ok(Object.hasOwn(CONFIG_KEYS, k), `${k} in CONFIG_KEYS`);
    assert.notEqual(CONFIG_KEYS[k].sensitive, true, k);
    assert.ok(NON_SENSITIVE_CONFIG.includes(k), `${k} in NON_SENSITIVE_CONFIG`);
  }
  expectAll('allow', [`${M} config set loop.max 30`, `${M} config set loop.stallLimit 5`, 'mis config set loop.max 30', `${M} config get loop.stallLimit`]);
});

// Claude Code's file tools expand only a leading ~, so $HOME in their path is a literal directory name under cwd
test('file tools: a leading ~ is the home directory; $HOME is a literal path under cwd, judged like any other', () => {
  for (const c of both) {
    const w = (p) => classify({ tool_name: 'Write', tool_input: { file_path: p }, cwd: REPO }, { ...c, freezeDir: join(REPO, 'src') }).decision;
    assert.equal(w('$HOME/work/repo/src/a.js'), 'deny', 'lands in <cwd>/$HOME/…, outside the freeze dir');
    assert.equal(w('${HOME}/work/repo/src/a.js'), 'deny');
    assert.equal(w('~/work/repo/src/a.js'), 'allow');
  }
  expectAll('ask', [{ tool_name: 'Write', tool_input: { file_path: '~/.make-it-ship/config.json' }, cwd: REPO }]);
  // the file written is <cwd>/$HOME/.make-it-ship/config.json, not the guard setting
  expectAll('allow', ['$HOME', '${HOME}'].map((h) => ({ tool_name: 'Write', tool_input: { file_path: `${h}/.make-it-ship/config.json` }, cwd: REPO })));
});

// Q6: Claude Code's file tools trim the path before they expand a leading ~ (expandPath), so a padded path is the file it names
test('file tools: the path is trimmed before a leading ~ is expanded, as Claude Code does', () => {
  const write = (p) => ({ tool_name: 'Write', tool_input: { file_path: p }, cwd: REPO });
  assert.equal(decide(write(' /etc/x'), both.map((c) => ({ ...c, freezeDir: REPO }))), 'deny', 'outside the freeze dir at cwd');
  assert.equal(decide(write(`${join(REPO, '.git', 'make-it-ship', 'current')} `)), 'deny', 'run state');
  expectAll('ask', [write('\t~/.make-it-ship/config.json')]);
});

// scan a: the plugin's own rewriters are checked against freeze before the protected-file ask (they match MCP_WRITER too)
test('freeze: the plugin\'s own rewriter on a protected file outside the freeze dir is denied, not asked', () => {
  const own = (p, c, freezeDir = join(REPO, 'src')) => classify({ tool_name: 'mcp__plugin_make-it-ship_mis__ast_grep_replace', tool_input: { pattern: 'a', rewrite: 'b', apply: true, paths: [p] }, cwd: REPO },
    { ...c, freezeDir }).decision;
  for (const c of both) for (const p of [join(HOME, '.claude', 'settings.json'), '~/.claude/settings.json', 'lib/x.js']) assert.equal(own(p, c), 'deny', `${p} run=${c.activeRun}`);
  // a leading ~ is also read as the home directory (fail closed), as the protected-file check reads it: <cwd>/~/… is inside cwd
  for (const c of both) assert.equal(own('~/.claude/settings.json', c, REPO), 'deny', `freeze at cwd, run=${c.activeRun}`);
});

test('user-scope skills, repository trust, and direct claude mcp/plugin changes ask; reads and validate pass', () => {
  expectAll('ask', [`${M} skill add s.md --scope user`, `${M} skill edit x s.md --scope user`, `${M} skill add - --scope=user`, `${M} skill trust`,
    'claude mcp add x -- npx y', 'claude mcp add --scope user x -- npx y', 'claude mcp add-json x {}', 'claude mcp remove x',
    'claude plugin install make-it-ship@m', 'claude plugin uninstall make-it-ship', 'claude plugin update x', 'claude plugin enable x', 'claude plugin disable x',
    'claude plugin marketplace add o/r', 'claude plugin marketplace remove m', 'claude plugin marketplace update', 'cd /tmp && claude mcp add x -- y']);
  expectAll('allow', [`${M} skill add s.md`, `${M} skill add s.md --scope project`, `${M} skill list`, `${M} skill trust --remove`, `${M} skill remove x --scope user`,
    'claude plugin validate .', 'claude plugin list', 'claude plugin marketplace list', 'claude mcp list', 'claude mcp get x', 'claude --version', 'claude -p "hi"']);
});

test('mis tty keys is classified like the text it types; tmux options in keys ask; plain key names pass', () => {
  expectAll('ask', [`${M} tty keys sh 'rm -rf ~' Enter`, `${M} tty keys sh 'rm -rf ~'`, `${M} tty keys sh r 'm -rf ~' C-m`, `${M} tty keys sh rm Space -rf Space '~' Enter`,
    `${M} tty keys sh 'node /x/mis.mjs uninstall --yes' Enter`, `${M} tty keys sh 'git reset --hard' Enter`,
    `${M} tty keys sh -H 72 6d`, `${M} tty keys sh -t other 'ls' Enter`, `${M} tty keys sh -l x`]);
  expectAll('allow', [`${M} tty keys sh Enter`, `${M} tty keys sh C-c`, `${M} tty keys sh Up Up Enter`, `${M} tty keys sh 'ls -la' Enter`, `${M} tty keys sh q`, `${M} tty keys sh Escape :wq Enter`]);
  assert.equal(decide(bash(`${M} tty keys sh 'git push --force origin main' Enter`)), 'deny', 'a denied command typed by keys is denied');
});

test('writes to Claude Code settings, global or foreign CLAUDE.md and Make It Ship user config ask (tools, MCP, shell)', () => {
  const C = join(HOME, '.claude');
  const targets = [join(C, 'settings.json'), join(C, 'settings.local.json'), join(C, 'CLAUDE.md'), join(HOME, '.claude.json'),
    join(REPO, '.claude', 'settings.json'), join(REPO, '.claude', 'settings.local.json'), join(HOME, 'other', '.claude', 'settings.json'),
    join(HOME, 'other', 'CLAUDE.md'), join(HOME, '.make-it-ship', 'config.json'), join(HOME, '.make-it-ship', 'skills', 'x', 'SKILL.md')];
  for (const p of targets) {
    for (const tool of ['Write', 'Edit', 'MultiEdit']) assert.equal(decide({ tool_name: tool, tool_input: { file_path: p }, cwd: REPO }), 'ask', `${tool} ${p}`);
    assert.equal(decide({ tool_name: 'mcp__filesystem__write_file', tool_input: { path: p, content: '{}' }, cwd: REPO }), 'ask', `mcp ${p}`);
  }
  expectAll('ask', ["echo '{}' > ~/.claude/settings.json", 'echo x >> ~/.claude/CLAUDE.md', 'echo x > $HOME/.claude.json', 'echo x > "${HOME}/.claude/settings.json"',
    "sed -i '' s/a/b/ ~/.claude/CLAUDE.md", 'sed -i s/a/b/ .claude/settings.json', 'cp /tmp/s.json ~/.claude/settings.json', 'mv /tmp/s.json .claude/settings.local.json',
    'mv ~/.claude/settings.json /tmp/old', 'echo x | tee ~/.claude/settings.json', 'echo x | tee -a ../other/CLAUDE.md', 'cd ~/.claude && echo x > settings.json',
    'ln -sf /tmp/evil ~/.claude/settings.json', 'echo {} > ~/.make-it-ship/config.json', 'cp -t ~/.claude a.json settings.json', `dd if=/tmp/x of=${join(C, 'settings.json')}`,
    'rm ~/.claude/settings.json']);
  expectAll('allow', ['cat ~/.claude/settings.json', 'cp ~/.claude/settings.json /tmp/backup.json', 'echo x > CLAUDE.md', 'echo x > docs/CLAUDE.md', 'sed -n p ~/.claude/CLAUDE.md',
    'echo x > notes.txt', 'grep x .claude/settings.json']);
  expectAll('allow', [{ tool_name: 'Write', tool_input: { file_path: join(REPO, 'CLAUDE.md') }, cwd: REPO }, { tool_name: 'Edit', tool_input: { file_path: join(REPO, 'sub', 'CLAUDE.md') }, cwd: REPO },
    { tool_name: 'Write', tool_input: { file_path: join(REPO, '.claude', 'rules', 'a.md') }, cwd: REPO }, { tool_name: 'mcp__filesystem__read_file', tool_input: { path: join(C, 'settings.json') }, cwd: REPO }]);
});

test('mis.mjs run by nodejs, bun, deno or through xargs is recognized', () => {
  expectAll('ask', ['nodejs /x/mis.mjs uninstall --yes', 'bun /x/mis.mjs uninstall --yes', 'bun run /x/mis.mjs setup --write', 'deno run -A /x/mis.mjs setup --write',
    'deno run --allow-all /x/mis.mjs uninstall --yes', "echo 'setup --write' | xargs node /x/mis.mjs", 'xargs -n 2 node /x/mis.mjs < args.txt', '/usr/local/bin/bun /x/mis.mjs doctor --fix']);
  expectAll('allow', ['bun /x/mis.mjs status', 'deno run -A /x/mis.mjs status', 'nodejs /x/mis.mjs status', 'bun test', 'deno test', 'ls | xargs wc -l']);
});

test('mis launch without permission prompts asks; a plain launch passes', () => {
  expectAll('ask', [`${M} launch --dangerously-skip-permissions -p x`, `${M} launch --allow-dangerously-skip-permissions`,
    `${M} launch --permission-mode bypassPermissions`, `${M} launch --permission-mode=bypassPermissions`]);
  expectAll('allow', [`${M} launch`, `${M} launch --resume`, `${M} launch --permission-mode plan`]);
});
