// Guard policy for lasting changes: config keys, skills and trust, tty keys, Claude Code settings, CLAUDE.md, launch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// Never the real home: policy resolves ~, ~/.claude and ~/.make-it-ship from these.
const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'mis-home-')));
process.env.HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, '.claude');
process.env.MIS_STATE_HOME = join(HOME, '.make-it-ship');
const REPO = join(HOME, 'work', 'repo');
mkdirSync(REPO, { recursive: true });

const { classify, denyScan, guardBasePass, guardErrors, guardLimits, NON_SENSITIVE_CONFIG } = await import('../../scripts/lib/policy.mjs');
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

// L8 r5 (run 20261207-1645-6974, review round 5): Before, a frozen folder or a debug-scope entry was compared with the written path up to
// case only, so a folder whose name the disk keeps in another Unicode normalization (NFD on disk, NFC typed: macOS opens either) denied
// every write inside it and asked inside the debug scope; now both sides are also compared in NFC. Skipped where the volume keeps the two
// normalizations apart (Linux)
test('L8 r5: a freeze or a debug scope set through a path in another Unicode normalization than the disk keeps still holds every write inside it', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'mis-nfd-'))), name = '\ud504\ub85c\uc81d\ud2b8'; // 프로젝트
  mkdirSync(join(base, name.normalize('NFD'), 'src'), { recursive: true });
  const typed = join(base, name.normalize('NFC'), 'src');
  if (!existsSync(typed)) return t.skip('the volume keeps the two normalizations apart');
  for (const c of both) {
    const w = (ctx, f = join(typed, 'a.js')) => classify({ tool_name: 'Write', tool_input: { file_path: f }, cwd: base }, { ...c, ...ctx });
    assert.equal(w({ freezeDir: typed }).decision, 'allow', 'inside the frozen folder');
    assert.equal(w({ freezeDir: typed }, join(base, 'x.js')).decision, 'deny', 'outside it');
    assert.doesNotMatch(w({ debugScope: [typed] }).reason ?? '', /outside the debug scope/, 'inside the debug scope');
    assert.match(w({ debugScope: [typed] }, join(base, 'x.js')).reason ?? '', /outside the debug scope/, 'outside it');
  }
});

// L8 r5 (run 20261207-1645-6974, review round 5): Before, a plan or spec edit during a run was compared with a literal docs/make-it-ship/...
// under the root in the case the volume keeps, so a repository whose folder the disk keeps as Docs/ asked on every plan edit; now the
// folder is compared in the case the disk keeps too. Skipped where the volume keeps case apart (Linux)
test('L8 r5: in a repository whose docs folder the disk keeps in another case (Docs/), a plan edit during a run is not asked about', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mis-docs-')));
  mkdirSync(join(root, 'Docs', 'make-it-ship', 'plans'), { recursive: true });
  if (!existsSync(join(root, 'docs', 'make-it-ship', 'plans'))) return t.skip('the volume keeps case apart');
  const r = classify({ tool_name: 'Write', tool_input: { file_path: join(root, 'docs', 'make-it-ship', 'plans', 'p.md') }, cwd: root },
    { repoRoot: root, activeRun: true, currentBranch: 'feature', plannedFiles: ['src/**'] });
  assert.deepEqual(r, { decision: 'allow' });
});

// B3 r6 (run 20261207-1645-6974, review round 7, from the quality review): the cache of directory lookups lives for one classify() call, so
// a folder made after one call is a folder for the next (cp into it writes <folder>/.git)
test('B3 r7: the directory cache is per classify() call: a folder made after one call is seen by the next', () => {
  const w = () => classify(bash('cp x/.git later'), both[0]).decision;
  assert.equal(w(), 'allow', 'later is no folder yet: cp writes a file named later');
  mkdirSync(join(REPO, 'later'), { recursive: true });
  assert.equal(w(), 'deny', 'later is a folder now: cp writes later/.git');
});

// B3 r8 (run 20261207-1645-6974, review round 8): Before, reading a find again spent the work budget the other readers share, so after 6,000
// short nests (576 KB) a find's script, the words after mis detach -- and a --text value were left unread, and cp x/.git into an existing
// folder there was asked (silent with the guard off) where 2e9a638 denied it; the scan reads no folder, so only classify() can deny it. Now
// re-reads spend a budget of their own and a find it cuts short spends no work budget on looking its paths up, so these are denied with and
// without a run. And a blowup spends only the work budget, so the find after it is read: cp -r x/.git into an existing folder there is
// denied as a .git write (B3 r7's form, d a folder now)
test('B3 r8: after nests that spend the find budget or a blowup, cp x/.git into an existing folder is denied with and without a run', () => {
  mkdirSync(join(REPO, 'realdir'), { recursive: true });
  const nests = Array(6000).fill(`${'find . -exec '.repeat(5)}true${" ';x'".repeat(5)}`).join('; '), cp = 'cp x/.git realdir', bad = [];
  for (const cmd of [`${nests}; find . -exec sh -c '${cp}' ';'`, `${nests}; mis detach -- ${cp}`, `${nests}; mis wait auto --text '${cp}' -- true`,
    `f(){ ${'f;'.repeat(14)} }; f; find . -exec find . -exec cp -r x/.git realdir ';x' ';'`]) {
    for (const c of both) {
      const r = classify(bash(cmd), c);
      if (r.decision !== 'deny' || !r.reason.includes('named .git or commondir') || guardLimits().join() !== 'work budget') bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd.slice(-60)} → ${JSON.stringify(r).slice(0, 120)} [${guardLimits()}]`);
    }
  }
  assert.deepEqual(bad, []);
});

// B3 r8b (run 20261207-1645-6974, review round 8, the session): Before, a find with a find it cut short among what it runs had its paths
// checked only as written (looking them up spent the work budget other readers share), so a run-state delete through an existing link to
// .git inside it, after nests that spend the find budget, was asked where 2e9a638 and 23c0977 denied it; now each distinct path there is
// looked up once per classify() call, from a small allowance of its own, so the link is followed again. T0 (run 20261211-1105-e734): Before,
// that allowance (LOOKS) was apart from what the nests spent (REREADS); now the nests and the lookups spend FINDS alike, so after these nests
// the link is not followed: asked (fail closed) with the limit listed, where it was denied (a form that reaches a limit is no plain form)
test('B3 r8b, T0: after nests that spend the find budget, a run-state delete through an existing link to .git inside a find run by a find is asked with and without a run', () => {
  mkdirSync(join(REPO, '.git'), { recursive: true });
  symlinkSync(join(REPO, '.git'), join(REPO, 'L'));
  const nests = Array(6000).fill(`${'find . -exec '.repeat(5)}true${" ';x'".repeat(5)}`).join('; '), st = ['L', 'make-it-ship'].join('/'), bad = [];
  for (const cmd of [`${nests}; find . -exec find ${st} -delete ';x' ';'`, `${nests}; find . -exec find . -maxdepth 0 -exec rm -rf ${st} ';x' ';'`]) {
    for (const c of both) {
      const r = classify(bash(cmd), c);
      if (r.decision !== 'ask' || !/stopped checking/.test(r.reason) || guardLimits().join() !== 'work budget') bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd.slice(-70)} → ${JSON.stringify(r).slice(0, 140)} [${guardLimits()}]`);
    }
  }
  assert.deepEqual(bad, []);
});

// B3 r9 (run 20261207-1645-6974, review round 9): Before, each distinct path a find with a cut find among what it runs names was looked up
// from LOOKS, one a path whatever the lookup cost (B3 r8b), so 1,000 other paths before an existing link to .git spent it and the link was
// not followed: the run-state delete through it was asked (silent with the guard off) where 2e9a638 denied it; now a lookup spends real()'s
// units from LOOKS, so it is denied with and without a run, also after 4,000 short paths (about 150,000 units here; 2e9a638 denied it too),
// while 1,000 paths of 100 missing levels before the link cost more than LOOKS and leave it unfollowed (a fail-closed ask at the work budget).
// LOOKS and its cache are renewed at each classify() call: the link made after a call that looked its path up and spent LOOKS is followed by
// the next. T0 (run 20261211-1105-e734): Before, the nests spent REREADS and these lookups LOOKS; now both spend FINDS, which the nests spend,
// so the link is not followed after 1,000 or 4,000 other paths either: asked (fail closed) with the limit listed, where it was denied
test('B3 r9, T0: after nests that spend the find budget, a run-state delete through a link to .git after other paths is asked with and without a run, as after deep paths', () => {
  mkdirSync(join(REPO, '.git'), { recursive: true });
  const nests = Array(4000).fill(`${'find . -exec '.repeat(5)}true${" ';x'".repeat(5)}`).join('; '), st = ['L9', 'make-it-ship'].join('/'), bad = [];
  const ps = (k) => Array.from({ length: k }, (_, i) => `p${i}`).join(' '), deep = Array.from({ length: 1000 }, (_, i) => `p${i}/${'a/'.repeat(100)}z`).join(' ');
  const del = (pre) => `${nests}; find . -exec find ${pre} ${st} -delete ';x' ';'`, rm = (pre) => `${nests}; find . -exec find . -maxdepth 0 -exec rm -rf ${pre} ${st} ';x' ';'`;
  const want = (d, cmds, ctxs = both) => {
    for (const cmd of cmds) {
      for (const c of ctxs) {
        const r = classify(bash(cmd), c), why = d === 'deny' ? /run state is managed only by mis\.mjs/ : /stopped checking/;
        if (r.decision !== d || !why.test(r.reason) || guardLimits().join() !== 'work budget') bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd.slice(-70)} → ${JSON.stringify(r).slice(0, 140)} [${guardLimits()}]`);
      }
    }
  };
  // no link yet, and the nests spend FINDS: no path is looked up
  want('ask', [`${nests}; find . -exec find ${st} ${deep} -delete ';x' ';'`], [both[0]]);
  symlinkSync(join(REPO, '.git'), join(REPO, 'L9'));
  want('ask', [del(ps(1000)), rm(ps(1000)), del(ps(4000))]);
  want('ask', [del(deep)], [both[0]]); // the same in both: FINDS is no rule of a run
  assert.deepEqual(bad, []);
});

// B3 r9 (run 20261207-1645-6974, review round 9, the spec review's second MAJOR): Before, a find the find budget cut counted the paths its
// words name as written, so its sh -c script was one word: after 4,000 short nests a run-state delete there through an existing link to .git,
// or relative to cd .git, was asked (silent with the guard off) where 2e9a638 denied it; now a word of it holding a blank is split as a script
// a cut leaves unread is (gitWords) before its paths are read, so both are denied with and without a run. T0 (run 20261211-1105-e734):
// Before, the link was looked up from LOOKS after the nests spent REREADS; now both spend FINDS, so the delete through the link is asked (fail
// closed) with the limit listed, where it was denied; below cd .git the split word names the run state with no lookup and is still denied
test('B3 r9, T0: after nests that spend the find budget, a run-state delete in a cut find\'s sh -c script below cd .git is denied, and through a link to .git asked, with and without a run', () => {
  mkdirSync(join(REPO, '.git'), { recursive: true });
  symlinkSync(join(REPO, '.git'), join(REPO, 'L9s'));
  const nests = Array(4000).fill(`${'find . -exec '.repeat(5)}true${" ';x'".repeat(5)}`).join('; '), m = ['make', 'it', 'ship'].join('-'), bad = [];
  for (const [cmd, d, why] of [[`${nests}; find . -exec find . -exec sh -c 'rm -rf L9s/${m}' ';x' ';'`, 'ask', /stopped checking/],
    [`${nests}; cd .git && find . -exec find . -exec sh -c 'rm -rf ${m}' ';x' ';'`, 'deny', /run state is managed only by mis\.mjs/]]) {
    for (const c of both) {
      const r = classify(bash(cmd), c);
      if (r.decision !== d || !why.test(r.reason) || guardLimits().join() !== 'work budget') bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd.slice(-70)} → ${JSON.stringify(r).slice(0, 140)} [${guardLimits()}]`);
    }
  }
  assert.deepEqual(bad, []);
});

// S1 r10 (run 20261207-1645-6974, review round 10): the paths found no run state are kept per kind of lookup: after a blowup spends the work
// budget, rm -rf of a path through a link to .git is checked as written (its lookup skipped), and the same path in a find the find budget cut
// is still looked up from LOOKS, so the delete through the link is denied with and without a run. T0 (run 20261211-1105-e734): Before, the
// nests spent REREADS and the lookup LOOKS; now both spend FINDS, so after the nests the link is not followed: asked (fail closed), where it was
// denied. Without the nests FINDS pays for the lookup, so the path cleared past the work budget is still followed there and denied
test('S1 r10, T0: a path cleared past the work budget is still looked up in a find run by a find while the find budget lasts (denied); after nests that spend it, asked', () => {
  mkdirSync(join(REPO, '.git'), { recursive: true });
  symlinkSync(join(REPO, '.git'), join(REPO, 'L10'));
  const nests = Array(4000).fill(`${'find . -exec '.repeat(5)}true${" ';x'".repeat(5)}`).join('; '), st = ['L10', 'make-it-ship'].join('/'), bad = [];
  for (const [cmd, d, why] of [[`f(){ ${'f;'.repeat(14)} }; f; rm -rf ${st}; ${nests}; find . -exec find ${st} -delete ';x' ';'`, 'ask', /stopped checking/],
    [`f(){ ${'f;'.repeat(14)} }; f; rm -rf ${st}; find . -exec find ${st} -delete ';x' ';'`, 'deny', /run state is managed only by mis\.mjs/]]) {
    for (const c of both) {
      const r = classify(bash(cmd), c);
      if (r.decision !== d || !why.test(r.reason)) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd.slice(-50)} → ${JSON.stringify(r).slice(0, 140)}`);
    }
  }
  assert.deepEqual(bad, []);
});

// S5 r10 (from this round's lost-deny check against 035b9ee): a folder lookup below an existing directory spends no budget, so cp x/.git into an
// existing folder is denied after 30,000 cd steps the second reading resolves (cd ../q below 2,500 missing levels), which spent PATHS before
// and left the lookup undone (asked where 035b9ee denied it in 7 s). S5 r11 (run 20261207-1645-6974, review round 11): the second reading now
// resolves those steps as 035b9ee does (S2 r11), at 035b9ee's cost (30,000 below 2,500 levels: 7 s, each step's target looked up until the
// work budget is spent), so the form keeps 30 below 300
test('S5 r10: cp x/.git into an existing folder after 30 cd ../q steps below a long directory is denied with and without a run', () => {
  mkdirSync(join(REPO, 'realdir'), { recursive: true });
  const cmd = `cd ${Array(300).fill('q').join('/')}; ${'cd ../q; '.repeat(30)}cd ${REPO}; cp x/.git realdir`;
  for (const c of both) assert.match(classify(bash(cmd), c).reason ?? '', /named \.git or commondir/, c.activeRun ? 'run' : 'no run');
});

// R1 r11 (run 20261207-1645-6974, review round 11): Before (round 10b), a folder below the repository the hook found, with no .git between
// them, was taken for that repository without git, so a bare repository inside the worktree (git stops there, rootOf gives that folder and
// mis runs its stored commands) was read as the outer one: cd <repo>/b.git && mis autoresearch eval m1 with an evaluator there that
// force-pushes the default branch passed where 035b9ee denied it; now git finds each folder's repository, as in 035b9ee
test('R1 r11: a stored command in a bare repository inside the worktree is read from it, so its force push to the default branch is denied with and without a run', () => {
  const R = join(HOME, 'work', 'outer'), ev = join(R, 'b.git', '.make-it-ship', 'autoresearch', 'm1'), bad = [];
  mkdirSync(R, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: R });
  spawnSync('git', ['init', '-q', '--bare', 'b.git'], { cwd: R });
  mkdirSync(ev, { recursive: true });
  writeFileSync(join(ev, 'evaluator.json'), JSON.stringify({ command: 'git push --force origin main', timeoutSec: 5, output: 'json' }));
  for (const c of both) {
    const r = classify({ ...bash(`cd ${R}/b.git && mis autoresearch eval m1`), cwd: R }, { ...c, repoRoot: R, inRepo: true });
    if (r.decision !== 'deny' || !/force push/.test(r.reason)) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(r).slice(0, 140)}`);
  }
  assert.deepEqual(bad, []);
});

// Ledger r11 (run 20261207-1645-6974, review round 11, the cut table): Before, work this run added spent 035b9ee's work budget, so a lookup or a
// nested classification 035b9ee made after it was cut short (asked; silent with the guard off) where 035b9ee denied: the starting points of a
// find whose -exec moves what it finds (035b9ee read only -delete and -exec rm), the scripts of finds, the second reading of a heredoc delimiter
// bash and zsh read apart, the files a find prints read as protected files, the files mis gbrain import names, LOOKS spent by those find paths
// before a find's -delete starting point 035b9ee looked up, and the commands after a $'…' heredoc delimiter, which 035b9ee read as $EOF and so
// as body on to a later line (qO2 reads them: up to that line they spend a budget of their own, after it the work budget, as 035b9ee expanded
// a script there); now such work draws from budgets of its own and 035b9ee's -delete and -exec
// rm starting points are looked up from the work budget as 035b9ee did (the commondir folder lookups moved too, with no form that shows it: a
// cp's own lookups, which 035b9ee made twice per source, end the budget at the same source count in every tree). r12 (run 20261207-1645-6974,
// review round 12): the heredoc forms are now decided by a first pass that reads them as 035b9ee did, on budgets of its own (policy.mjs classifyText)
test('Ledger r11: after work 035b9ee never did, a run-state delete through a link to .git, directly or in a stored check, is denied with and without a run', () => {
  const R = join(HOME, 'work', 'ledger'), m = ['make', 'it', 'ship'].join('-'), rm = `rm -rf L/${m}`, X = "'", bad = [];
  mkdirSync(R, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: R });
  symlinkSync(join(R, '.git'), join(R, 'L'));
  writeFileSync(join(R, '.make-it-ship.json'), JSON.stringify({ version: 1, checks: { wipe: { argv: ['rm', '-rf', `L/${m}`] } } }));
  const W = (k, p) => Array.from({ length: k }, (_, i) => `${p}${i}`).join(' ');
  const nests = Array(4000).fill(`${'find . -exec '.repeat(5)}true${` ${X};x${X}`.repeat(5)}`).join('; ');
  for (const [name, cmd] of [
    ['a find moving what it finds', `find ${W(9000, 'p')} -exec mv {} x ${X};${X}; ${rm}`],
    ['LOOKS spent before a -delete starting point', `${nests}; find . -exec find ${W(9000, 'p')} ${X};x${X} ${X};${X}; find L/${m} -delete -exec find . ${X};x${X} ${X};${X}`],
    ['a find script', `find . -exec sh -c ${X}f(){ ${'true; '.repeat(1000)}}; ${'f; '.repeat(150)}${X} ${X};${X}; ${rm}`],
    ['the second reading of a heredoc delimiter', `cat <<$"EOF"\nEOF\n$EOF\nf(){ ${'true; '.repeat(1000)}}; ${'f; '.repeat(75)}${rm}`],
    ['mis gbrain import files', `mis gbrain import ${'a/'.repeat(8000)}a; mis check wipe`],
    ['the files a find prints', `find . ${W(9000, '-fprint p')}; mis check wipe`],
    ['the commands after a heredoc 035b9ee read on to a later line', `f(){ ${'true; '.repeat(1000)}}; cat <<$'EOF'\nEOF\n${'f; '.repeat(250)}\n$EOF\n${rm}`],
    ...["$'EOF'", '$"EOF"'].map((d) => [`a script after the line that ended a ${d} heredoc for 035b9ee`, `f(){ ${'true; '.repeat(1000)}}; cat <<${d}\nEOF\n${'f; '.repeat(250)}\n$EOF\nsh -c ${X}${rm}${X}`])]) {
    for (const c of both) {
      const r = classify({ ...bash(cmd), cwd: R }, { ...c, repoRoot: R, inRepo: true });
      if (r.decision !== 'deny' || !/run state is managed only by mis\.mjs/.test(r.reason)) bad.push(`${name}, ${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(r).slice(0, 120)} [${guardLimits()}]`);
    }
  }
  assert.deepEqual(bad, []);
});

// below r11 (run 20261207-1645-6974, review round 11, the cut table): Before, a destination that climbs out of a directory that is no folder
// (cd into a missing name of 4,000 characters, then cp into ../realdir) was resolved from PATHS, past which it was not looked up: after 33,000
// scp a ../b had spent PATHS, cp x/.git ../realdir (an existing folder) was asked (silent with the guard off) where 035b9ee denied it in 3 s;
// now it is resolved as 035b9ee resolved every destination
test('below r11: cp x/.git into an existing folder reached by .. from a missing directory is denied after scp spent PATHS, with and without a run', () => {
  const R = join(HOME, 'work', 'below');
  mkdirSync(join(R, 'realdir'), { recursive: true });
  const cmd = `cd ${'a'.repeat(4000)}; ${'scp a ../b; '.repeat(33000)}cp x/.git ../realdir`, bad = [];
  for (const c of both) {
    const r = classify({ ...bash(cmd), cwd: R }, { ...c, repoRoot: R });
    if (r.decision !== 'deny' || !/named \.git or commondir/.test(r.reason)) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(r).slice(0, 120)} [${guardLimits()}]`);
  }
  assert.deepEqual(bad, []);
});

// Ledger r11b (run 20261207-1645-6974, review round 11b): Before, the commands after a heredoc whose delimiter 035b9ee read otherwise ($'EOF' as
// $EOF) were counted as ones it never read in a single window, which a second such heredoc reopened from the first one's start and one inside
// $( ) or backticks ran to the end, so a script 035b9ee expanded between or after them (sh -c 'rm -rf L/<state>' through a link to .git) was cut
// once that window's own budget was spent: asked (silent with the guard off) where 035b9ee denied it; now (Ledger r11d) 035b9ee's own reading
// of such a text is classified on the work budget, so the script it read is expanded and checked as 035b9ee did. r12 (run 20261207-1645-6974,
// review round 12): that reading is a first pass of its own now, at every level (policy.mjs classifyText)
test('Ledger r11b: a script 035b9ee expanded after a second $\'…\' heredoc or after one inside $( ) or backticks is denied with and without a run', () => {
  const R = join(HOME, 'work', 'windows'), m = ['make', 'it', 'ship'].join('-'), X = "'", sh = `sh -c ${X}rm -rf L/${m}${X}`, bad = [];
  mkdirSync(R, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: R });
  symlinkSync(join(R, '.git'), join(R, 'L'));
  const fn = `f(){ ${'true; '.repeat(1000)}}; `, calls = 'f; '.repeat(250);
  for (const [name, cmd] of [
    ["a second $'…' heredoc after it", `${fn}cat <<$'EOF'\nEOF\n${calls}\n$EOF\n${sh}\ncat <<$'B'\nB\n`],
    ['a second $"…" heredoc after it', `${fn}cat <<$'EOF'\nEOF\n${calls}\n$EOF\n${sh}\ncat <<$"B"\nB\n`],
    ['the heredoc inside $( )', `${fn}echo $(cat <<$'EOF'\nEOF\n${calls}\n$EOF\n); ${sh}`],
    ['the heredoc inside $( ), its body to the end of that text for 035b9ee', `${fn}echo $(cat <<$'EOF'\nEOF\n${calls}\n); ${sh}`],
    ['the heredoc inside backticks', `${fn}echo \`cat <<$'EOF'\nEOF\n${calls}\n$EOF\n\`; ${sh}`]]) {
    for (const c of both) {
      const r = classify({ ...bash(cmd), cwd: R }, { ...c, repoRoot: R, inRepo: true });
      if (r.decision !== 'deny' || !/run state is managed only by mis\.mjs/.test(r.reason)) bad.push(`${name}, ${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(r).slice(0, 120)} [${guardLimits()}]`);
    }
  }
  assert.deepEqual(bad, []);
});

// Ledger r11c (run 20261207-1645-6974, review round 11c): Before, only the expansion of a command 035b9ee never read spent MORE, and every check
// of it (lookups, stored-file tests, nested classifications) spent the work budget: 9,000 rm paths between a <<$'EOF' heredoc's EOF line and
// the $EOF line where 035b9ee's body ended left rm -rf L/<state> after that line unfollowed, and zsh's copy of a find deleting from 5,000 paths
// (a <<$"EOF" heredoc, cd . emptying the paths found clear) left a later mis check's stored delete through the link unread: asked where 035b9ee
// denied both; now such a command is checked on MORE. r12 (run 20261207-1645-6974, review round 12): now 035b9ee's reading is a first pass on
// budgets nothing else spent, and the commands only this run reads are checked in a second pass (no MORE: they spend its own work budget)
test('Ledger r11c: checks of commands 035b9ee never read spend their own budget, so a delete through a link after them is denied with and without a run', () => {
  const R = join(HOME, 'work', 'checks'), m = ['make', 'it', 'ship'].join('-'), bad = [];
  mkdirSync(R, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: R });
  symlinkSync(join(R, '.git'), join(R, 'L'));
  writeFileSync(join(R, '.make-it-ship.json'), JSON.stringify({ version: 1, checks: { wipe: { argv: ['rm', '-rf', `L/${m}`] } } }));
  const W = (k) => Array.from({ length: k }, (_, i) => `a${i}`).join(' ');
  for (const [name, cmd] of [["rm paths between a $'EOF' heredoc's end and its $EOF line", `cat <<$'EOF'\nEOF\nrm ${W(9000)}\n$EOF\nrm -rf L/${m}`],
    ['zsh\'s copy of a find that deletes, then mis check', `cat <<$"EOF"\nEOF\n$EOF\nfind ${W(5000)} -delete; cd .; mis check wipe`]]) {
    for (const c of both) {
      const r = classify({ ...bash(cmd), cwd: R }, { ...c, repoRoot: R, inRepo: true });
      if (r.decision !== 'deny' || !/run state is managed only by mis\.mjs/.test(r.reason)) bad.push(`${name}, ${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(r).slice(0, 120)} [${guardLimits()}]`);
    }
  }
  assert.deepEqual(bad, []);
});

// Ledger r11d (run 20261207-1645-6974, review round 11d): Before, the commands 035b9ee read after a heredoc it read otherwise were guessed from
// this reading (by line, and to the end where a quote or a continuation hid its delimiter line), so a sh -c after a line that closed the
// quote 035b9ee's body left open, or one that only zsh's reading of a <<$"EOF" heredoc holds (035b9ee's reading too), was cut once MORE was
// spent: asked (silent with the guard off) where 035b9ee denied it; now such a text is also read with 035b9ee's own delimiter rule, and that
// reading is classified on the work budget as 035b9ee classified it: a deny of either reading denies. So 035b9ee's denies of a push its
// reading takes for a command are back (the push is heredoc body for bash), and a push 035b9ee took for body but bash runs is still denied.
// r12 (run 20261207-1645-6974, review round 12): the two readings are two passes now, 035b9ee's first and alone (policy.mjs classifyText)
test('Ledger r11d: a text whose heredocs 035b9ee read otherwise is denied where either reading denies, with and without a run', () => {
  const R = join(HOME, 'work', 'readings'), m = ['make', 'it', 'ship'].join('-'), X = "'", sh = `sh -c ${X}rm -rf L/${m}${X}`, push = 'git push --force origin main', bad = [];
  mkdirSync(R, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: R });
  symlinkSync(join(R, '.git'), join(R, 'L'));
  const fn = `f(){ ${'true; '.repeat(1000)}}; `, calls = 'f; '.repeat(250), managed = /run state is managed only by mis\.mjs/, forced = /force push to the default branch/;
  for (const [name, cmd, why] of [
    ['a sh -c after a line that closes the quote 035b9ee\'s body left open', `${fn}cat <<$'EOF'\nEOF\n${calls}\necho 'x\n$EOF\ny'\necho \\'\n${sh}`, managed],
    ['a sh -c that only zsh\'s reading of a <<$"EOF" heredoc holds, after MORE is spent', `${fn}cat <<$'A'\nA\n${calls}\n$A\ncat <<$"EOF"\n$EOF\n${sh}\nEOF`, managed],
    ["035b9ee's reading: a push after a $EOF line inside a <<$'EOF' body", `cat <<$'EOF'\n$EOF\n${push}\nEOF`, forced],
    ["035b9ee's reading: a push in the body of a heredoc whose << a line continuation splits", `cat <\\\n<EOF\n${push}\nEOF`, forced],
    ["this reading: a push after a <<$'EOF' body, which 035b9ee read as body", `cat <<$'EOF'\nx\nEOF\n${push}`, forced]]) {
    for (const c of both) {
      const r = classify({ ...bash(cmd), cwd: R }, { ...c, repoRoot: R, inRepo: true });
      if (r.decision !== 'deny' || !why.test(r.reason)) bad.push(`${name}, ${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(r).slice(0, 120)} [${guardLimits()}]`);
    }
  }
  assert.deepEqual(bad, []);
});

// r11e (run 20261207-1645-6974, the session after round 11d): Before, commandsOf spread an expanded script's commands as push() arguments, so
// a sh -c whose heredoc 035b9ee read as body ($'EOF' as $EOF) and this run's reading expands (250 calls of a 1,000-command function: 250,000
// commands) threw "Maximum call stack size exceeded" (fail closed: nothing printed with the guard off) where 035b9ee denied the run-state
// delete after it in 8 ms; now they are pushed one by one, and those only this run's reading reads are charged to MORE. r12 (run
// 20261207-1645-6974, review round 12): a first pass reads that form as 035b9ee did (the calls are heredoc body), so it no longer reaches the
// push; a sh -c both readings expand 250,000 commands of pins it now: its force push is denied by the classification, which throws nothing
test('r11e: a sh -c that expands 250,000 commands throws nothing: the force push after it is denied with no guard error; a sh -c whose heredoc only this run reads denies the run-state delete after it', () => {
  mkdirSync(join(REPO, '.git'), { recursive: true });
  symlinkSync(join(REPO, '.git'), join(REPO, 'L11'));
  const script = `f(){ ${'true; '.repeat(1000)}}; cat <<\\$'EOF'\nEOF\n${'f\n'.repeat(250)}\\$EOF`;
  const cmd = `sh -c "${script}"; rm -rf ${['L11', 'make-it-ship'].join('/')}`, bad = [];
  for (const c of both) {
    let r; try { r = classify(bash(cmd), c); } catch (e) { r = { decision: 'throw', reason: e.message }; }
    if (r.decision !== 'deny' || !/run state is managed only by mis\.mjs/.test(r.reason)) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(r).slice(0, 140)}`);
  }
  assert.deepEqual(bad, []);
  const one = classify(bash(`sh -c "f(){ ${'true; '.repeat(1000)}}; ${'f\n'.repeat(250)}"; git push --force origin main`), both[1]);
  assert.deepEqual([one.decision, guardErrors()], ['deny', []], one.reason);
});

// r12 (run 20261207-1645-6974, review round 12): a repository with the link L to .git, the folders x and realdir, a stored check and an
// evaluator that force-push the default branch, and a check that deletes the run state through the link
const STATE_NAME = ['make', 'it', 'ship'].join('-'), FORCE = 'git push --force origin main';
const r12Repo = () => {
  const R = join(HOME, 'work', 'r12'), m1 = join(R, '.make-it-ship', 'autoresearch', 'm1');
  if (existsSync(join(R, '.git'))) return R;
  mkdirSync(join(R, 'realdir'), { recursive: true });
  mkdirSync(join(R, 'x'));
  spawnSync('git', ['init', '-q'], { cwd: R });
  symlinkSync(join(R, '.git'), join(R, 'L'));
  writeFileSync(join(R, '.make-it-ship.json'), JSON.stringify({ version: 1, checks: { push: { argv: FORCE.split(' ') }, wipe: { argv: ['rm', '-rf', `L/${STATE_NAME}`] } } }));
  mkdirSync(m1, { recursive: true });
  writeFileSync(join(m1, 'evaluator.json'), JSON.stringify({ command: FORCE, timeoutSec: 5, output: 'json' }));
  return R;
};

// r12 (run 20261207-1645-6974, review round 12): Before, a command only this run reads (qO2's reading of a $'…' or $"…" heredoc delimiter, zsh's
// second reading) leaked into the classification of what 035b9ee reads: a function body's commands spent the caller's work budget, an alias only
// that reading defines was expanded in an unmarked call, a cd there moved the shell's directory for later commands, a check past MORE filled the
// clear cache, and a $( ) of 150,000 commands threw before 035b9ee's reading was classified (asked, silent with the guard off, where 035b9ee
// denied in 0.1-0.2 s); now 035b9ee's reading of the whole text is classified first, on budgets nothing else spent, and its deny decides
test('r12: what only this run reads no longer cuts 035b9ee\'s reading short, so the run-state delete or the stored force push after it is denied with and without a run', () => {
  const R = r12Repo(), rm = `rm -rf L/${STATE_NAME}`, fn = `f(){ ${'true; '.repeat(1000)}}; `, managed = /run state is managed only by mis\.mjs/, stored = /stored check "push"/, bad = [];
  for (const [name, cmd, why] of [
    ['a function body read only by zsh, called 300 times', `f() { cat <<$$'EOF'\n$EOF\n${':; '.repeat(1000)}\n$$EOF\n}; ${'f; '.repeat(300)}${rm}`, managed],
    ['a function body read only by bash, defined in an echo', `echo ' f() { cat <<$"EOF"\nEOF\n${':; '.repeat(1000)}\n$EOF\n}'; ${'f; '.repeat(300)}${rm}`, managed],
    ['an alias only zsh\'s reading defines', `cat <<$$'EOF'\n$EOF\nalias x='${':; '.repeat(1000)}'\n$$EOF\n${'x; '.repeat(300)}${rm}`, managed],
    ['an alias only this run\'s reading of an eval defines', `eval "cat <<\\$'EOF'\nEOF\nalias x='${':; '.repeat(1000)}'\n\\$EOF\n"; ${'x; '.repeat(300)}${rm}`, managed],
    ['a cd in a sh -c whose heredoc 035b9ee read as body', `sh -c "cat <<\\$'EOF'\nEOF\ncd /tmp\n\\$EOF"; ${rm}`, managed],
    ['the same before a stored force push', `sh -c "cat <<\\$'EOF'\nEOF\ncd /tmp\n\\$EOF"; mis check push`, stored],
    ['a cd only zsh\'s reading of a sh -c holds', `sh -c "cat <<\\$\\$'EOF'\n\\$EOF\ncd /tmp\n\\$\\$EOF"; ${rm}`, managed],
    ['a check past MORE that filled the clear cache', `sh -c "${fn}cat <<\\$'EOF'\nEOF\n${'f; '.repeat(250)}\ncp -r L/${STATE_NAME} x\n\\$EOF"; ${rm}`, managed],
    ['a $( ) of 150,000 commands only this run parses', `echo $(cat <<$'EOF'\nEOF\n${':;'.repeat(150000)}\n$EOF\n); ${rm}`, managed],
    ['the same before a stored force push (a mis command reads the text again)', `echo $(cat <<$'EOF'\nEOF\n${':;'.repeat(150000)}\n$EOF\n); mis check push`, stored]]) {
    for (const c of both) {
      let r; try { r = classify({ ...bash(cmd), cwd: R }, { ...c, repoRoot: R, inRepo: true }); } catch (e) { r = { decision: 'throw', reason: e.message }; }
      if (r.decision !== 'deny' || !why.test(r.reason)) bad.push(`${name}, ${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(r).slice(0, 120)} [${guardLimits()}]`);
    }
  }
  assert.deepEqual(bad, []);
});

// r12 (run 20261207-1645-6974, review round 12): non-interference, at small sizes. In each wrapper the region is a line 035b9ee read as heredoc
// body and this run reads as commands; a payload there (a cd, an alias called after the wrapper, calls of a function, a $( ), a copy of the run
// state) leaves the first pass's decision, limits and budgets as same-length filler does, and each tail 035b9ee denies is denied, by the first
// pass. The split << goes the other way (035b9ee read <\⏎< as two input redirects, so its body as commands): the first pass reads the payload
// there as 035b9ee did, and the second reads it as body. A $( ) in a double-quoted sh -c is read by 035b9ee's own scan of the quoted text.
// Without a run only: the readings and budgets are the same in a run
test('r12: the first pass reads each text as 035b9ee did: a payload only this run reads changes nothing there, and every tail 035b9ee denies is denied', () => {
  const R = r12Repo(), dq = (s) => s.replace(/[\\"$`]/g, '\\$&'), bad = [];
  const W = {
    top: [(r) => `cat <<$'EOF'\nEOF\n${r}\n$EOF\n`], 'sh -c': [(r) => `sh -c "cat <<\\$'EOF'\nEOF\n${r}\n\\$EOF"; `, dq],
    eval: [(r) => `eval 'cat <<$"EOF"\nEOF\n${r}\n$EOF'; `], function: [(r) => `f(){ cat <<$'EOF'\nEOF\n${r}\n$EOF\n}; f; `],
    '$( )': [(r) => `echo $(cat <<$'EOF'\nEOF\n${r}\n$EOF\n); `], backtick: [(r) => `echo \`cat <<$'EOF'\nEOF\n${r}\n$EOF\n\`; `],
    '$"EOF"': [(r) => `cat <<$"EOF"\nEOF\n${r}\n$EOF\n`], "$$'EOF'": [(r) => `cat <<$$'EOF'\n$EOF\n${r}\n$$EOF\n`],
    'find -exec sh -c': [(r) => `find . -exec sh -c 'cat <<$"EOF"\nEOF\n${r}\n$EOF' ';'; `], 'split <<': [(r) => `cat <\\\n<EOF\n${r}\nEOF\n`],
  };
  const P = { cd: ['cd /tmp'], alias: ['alias x="true; true"', 'x; x; x; '], calls: ['g; g; g'], '$( )': ['echo $(true; true; true)'], cp: [`cp -r L/${STATE_NAME} x`] };
  const T = [`rm -rf L/${STATE_NAME}`, 'cp -r x/.git realdir', 'mis check push', FORCE], c = { repoRoot: R, inRepo: true, activeRun: false, currentBranch: null };
  for (const [w, [wrap, q = (s) => s]] of Object.entries(W)) {
    for (const [p, [payload, after = '']] of Object.entries(P)) {
      const region = q(payload), reversed = w === 'split <<' || (w === 'sh -c' && p === '$( )');
      for (const t of T) {
        const [a, b] = [region, ':'.padEnd(region.length)].map((y) => {
          const r = classify({ ...bash(`g(){ true; true; }; ${wrap(y)}${after}${t}`), cwd: R }, c);
          return { final: r.decision, first: guardBasePass() };
        });
        if (a.final !== 'deny' || b.final !== 'deny') bad.push(`${w} + ${p} + ${t}: ${a.final} (filler ${b.final})`);
        if (!reversed && (b.first.decision !== 'deny' || !isDeepStrictEqual(a.first, b.first))) bad.push(`${w} + ${p} + ${t}: first pass ${JSON.stringify(a.first).slice(0, 160)} (filler ${JSON.stringify(b.first).slice(0, 160)})`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

// r12 (run 20261207-1645-6974, review round 12): the two passes. What stopped either pass short is listed: 035b9ee's reading of a blowup that
// bash reads as heredoc body is cut at the work budget and asks, and guardLimits() names that limit after the second pass (the hook's push check
// skips it), as guardErrors() names a rule error of the first pass. The second pass starts from fresh budgets, so the run-state delete after
// that body is denied there. A <\⏎<< is a here-string for bash and 035b9ee read a heredoc there: the second pass reads the push after it. A
// throw of the second pass is passed on (guard.mjs's scan, else a fail-closed ask): the first pass denied nothing there
test('r12: the second pass starts from fresh budgets and reads what only this run reads; both passes\' limits and errors are listed; its throw is passed on', () => {
  const R = r12Repo(), c = { repoRoot: R, inRepo: true, activeRun: false, currentBranch: null }, blowup = `cat <<$'EOF'\n$EOF\nf(){ ${'f;'.repeat(14)} }; f\nEOF`;
  const r = classify(bash(blowup), both[1]);
  assert.deepEqual([r.decision, guardLimits(), guardBasePass().apart], ['ask', ['work budget'], true]);
  const rm = classify({ ...bash(`${blowup}\nrm -rf L/${STATE_NAME}`), cwd: R }, c);
  assert.deepEqual([rm.decision, guardBasePass().decision], ['deny', 'ask'], rm.reason);
  assert.deepEqual([classify(bash(`cat <\\\n<< word\n${FORCE}\nword`), both[1]).decision, guardBasePass().decision], ['deny', 'allow'], 'a split <<<');
  const n1 = classify(bash(`cat <<$'EOF'\n$EOF\necho x > /tmp/mis-g21-n1/CLAUDE.md\nEOF`), { activeRun: true, currentBranch: 'feature' }); // no repoRoot: a rule error
  assert.deepEqual([n1.decision, guardErrors().length, guardBasePass().apart], ['ask', 1, true], n1.reason);
  assert.deepEqual([classify(bash('cat <<EOF\nx\nEOF'), both[1]).decision, guardBasePass().apart], ['allow', false], 'one reading: one pass');
  assert.throws(() => classify(bash(`cat <<$"EOF"\nEOF\necho $(${':;'.repeat(150000)})\n$EOF`), both[1]), RangeError, 'only this run parses the $( )');
  assert.deepEqual([guardBasePass().decision, guardBasePass().apart], ['allow', true]);
});

// r12 (run 20261207-1645-6974, review round 12, quality M1): two round 11 fixes no test failed without. S2 r11: a relative cd is resolved as
// 035b9ee resolved it, so after cd .. and back repeated past PATHS below a real folder of about 900 characters (a7a2194c resolved them from
// PATHS and then kept a stale directory) cp x/.git into an existing folder there is denied, as 035b9ee denied it in 7 s. Ledger r11: what
// a find runs is read for the .git rule from MORE, so after a find script of 150 calls of a function of 1,000 commands (from the work budget,
// that left nothing for the check's nested classification) mis check's stored delete through the link is denied, as 035b9ee denied it in 15 ms.
// Without a run only (the directory and the budgets are followed the same in a run); the folder is about 1,000 characters whatever the temporary
// folder's (macOS looks up paths of at most 1,024), and the cd steps are as many as PATHS needs for its length
test('r12: S2 r11 and the MORE of a find script for the .git rule hold: cp x/.git realdir after cd steps past PATHS, and mis check wipe after a find script of 150,000 commands, are denied', () => {
  const R = r12Repo(), seg = Math.floor((1000 - R.length - 2) / 8) - 1, c = { repoRoot: R, inRepo: true, activeRun: false, currentBranch: null };
  const D = join(R, ...Array.from({ length: 8 }, (_, i) => `${i}`.repeat(seg)), 'n');
  mkdirSync(join(D, 'realdir'), { recursive: true });
  const pairs = Math.ceil(2 ** 27 / (D.length + 2)) + 5000, cd = classify({ ...bash(`cd ${D}; ${'cd ..; cd n; '.repeat(pairs)}cp x/.git realdir`), cwd: R }, c);
  assert.deepEqual([cd.decision, /named \.git or commondir/.test(cd.reason)], ['deny', true], JSON.stringify(cd).slice(0, 160));
  const find = classify({ ...bash(`find . -exec sh -c 'f(){ ${'true; '.repeat(1000)}}; ${'f; '.repeat(150)}' ';'; mis check wipe`), cwd: R }, c);
  assert.deepEqual([find.decision, /run state is managed only by mis\.mjs/.test(find.reason)], ['deny', true], JSON.stringify(find).slice(0, 160));
});

// r13 (run 20261207-1645-6974, the session after review round 12): Before, a find -exec sh -c script whose parse threw (a $( ) or backtick of
// 150,000 commands overflows nested()'s spread) ended the whole classification in its first pass, so the run-state delete or .git copy after it
// was asked (silent with the guard off) where 035b9ee, which never read find scripts, denied it in about 130 ms; now such a script is left
// unread, its error recorded, and what follows is classified
test('r13: a find script whose parse throws is left unread, and the run-state delete or .git copy after it is denied', () => {
  mkdirSync(join(REPO, '.git'), { recursive: true });
  mkdirSync(join(REPO, 'realdir'), { recursive: true });
  symlinkSync(join(REPO, '.git'), join(REPO, 'L13'));
  const tails = [[`rm -rf ${['L13', 'make-it-ship'].join('/')}`, /run state is managed only by mis\.mjs/], ['cp -r x/.git realdir', /named \.git or commondir/]], bad = [];
  for (const sub of [`$(${':;'.repeat(150000)})`, `\`${':;'.repeat(150000)}\``]) {
    for (const [tail, why] of tails) {
      for (const c of both) {
        let r; try { r = classify(bash(`find . -exec sh -c 'echo ${sub}' ';'; ${tail}`), c); } catch (e) { r = { decision: 'throw', reason: e.message }; }
        if (r.decision !== 'deny' || !why.test(r.reason)) bad.push(`${sub[0]} ${tail.slice(0, 12)} ${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(r).slice(0, 120)}`);
        if (!guardErrors().some((e) => /Maximum call stack size exceeded/.test(e))) bad.push(`${sub[0]} ${tail.slice(0, 12)} ${c.activeRun ? 'run' : 'no run'}: the parse error is not recorded`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

// r13: Before, the second pass of a text this run reads otherwise renewed the caches of what is on disk too, so each folder's repository was
// looked up with git again (mis health in 400 folders after a <<$'E' heredoc: an ask after 15.2-16.3 s, past the hook's 15 s, where 035b9ee
// asked in 8-9 s); now only the budgets, limits and errors are renewed for it
test('r13: the second pass keeps what the first looked up on disk: mis health in 20 folders before a <<$\'E\' heredoc runs git 20 times, not 40', () => {
  const R = join(HOME, 'work', 'r13'), bin = join(HOME, 'r13bin'), count = join(HOME, 'r13count');
  mkdirSync(join(R, '.git'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  for (let i = 0; i < 20; i++) mkdirSync(join(R, `d${i}`), { recursive: true });
  const git = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\necho x >> '${count}'\nexec '${git}' "$@"\n`, { mode: 0o755 });
  const cmd = `${Array.from({ length: 20 }, (_, i) => `cd ${R}/d${i}; mis health`).join('\n')}\ncat <<$'E'\nE\n`, path = process.env.PATH;
  writeFileSync(count, '');
  process.env.PATH = `${bin}:${path}`;
  try { classify({ ...bash(cmd), cwd: R }, { ...both[1], repoRoot: R }); } finally { process.env.PATH = path; }
  assert.equal(guardBasePass().apart, true, 'the second pass ran');
  assert.equal(readFileSync(count, 'utf8').split('\n').filter(Boolean).length, 20);
});

// T0 (run 20261211-1105-e734, D-20261210-62ed): Before, run 1's find handling read a find's scripts from MORE, read finds again from REREADS
// and looked the paths of finds up from LOOKS, 550,000 units in all, so a crafted command under ARG_MAX added 3.7-5.3 s to 035b9ee's own checks
// and pushed its deny past the hook's 15 s; now all of it spends FINDS, a budget of its own of 10,000 units (a script parses one per 32
// characters), renewed at each pass and call. The witness, rm -rf L/<state> in a find's sh -c script through a link L to .git, only a read
// script can deny: the deny-only scan follows no link. After a script of 9,000 units it is read and denied; after one of 10,000 it is read but
// its lookups are not paid for, after one of 10,001 (which FINDS cannot pay to parse) or nested finds around long scripts it is left unread:
// asked (fail closed) with the limit listed. A .git word in a script left unread still counts as a write
test('T0: find handling spends FINDS (10,000 units): within it a run-state delete through a link to .git in a find\'s script is denied, past it the script is asked, and its .git word still denies', () => {
  const R = realpathSync(mkdtempSync(join(HOME, 'work', 't0-'))), X = "'", bad = [];
  try {
    spawnSync('git', ['init', '-q'], { cwd: R });
    symlinkSync(join(R, '.git'), join(R, 'L'));
    const witness = `find . -exec sh -c ${X}rm -rf L/${STATE_NAME}${X} ${X};${X}`, copy = `find . -exec sh -c ${X}cp x/.git realdir${X} ${X};${X}`;
    // a find whose script parses the given units (32 characters each); five nested finds around a script of 10,000 commands, four times
    const spend = (units) => `find . -exec sh -c ${X}echo ${'a'.repeat(32 * units - 5)}${X} ${X};${X}`;
    const nests = Array(4).fill(`${'find . -exec '.repeat(5)}sh -c ${X}echo ${':;'.repeat(10000)}${X}${` ${X};x${X}`.repeat(5)}`).join('; ');
    const want = (d, why, limits, cmds) => {
      for (const cmd of cmds) {
        for (const c of both) {
          const r = classify({ ...bash(cmd), cwd: R }, { ...c, repoRoot: R, inRepo: true });
          if (r.decision !== d || !why.test(r.reason) || guardLimits().join() !== limits) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd.slice(0, 30)}…${cmd.slice(-40)} → ${JSON.stringify(r).slice(0, 120)} [${guardLimits()}]`);
        }
      }
    };
    assert.equal(denyScan(witness, 'feature'), null, 'the scan follows no link');
    want('ask', /stopped checking/, 'work budget', [`${spend(10000)}; ${witness}`, `${spend(10001)}; ${witness}`, `${nests}; ${witness}`]);
    want('deny', /named \.git or commondir/, 'work budget', [`${spend(10001)}; ${copy}`, `${nests}; ${copy}`]);
    // FINDS is renewed at each call: the witness alone, or after a script of 9,000 units, is read and denied with no limit reached
    want('deny', /run state is managed only by mis\.mjs/, '', [witness, `${spend(9000)}; ${witness}`]);
    assert.deepEqual(bad, []);
  } finally { rmSync(R, { recursive: true, force: true }); }
});
