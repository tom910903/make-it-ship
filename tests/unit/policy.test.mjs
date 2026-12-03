import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { classify as classifyAt, denyOnError, denyScan, guardErrors, guardLimits } from '../../scripts/lib/policy.mjs';

const REPO = '/work/repo';
const ctx = { repoRoot: REPO, activeRun: true, currentBranch: 'feature' };
// G12: the forms below that the parser cannot read: a `"` (27") in a heredoc inside "$( … )" swallows the rest, an appended push too
const C27 = (pre, body, post) => `${pre}"$(cat <<'EOF'\n${body}\nEOF\n)"${post}`, MAKE = 'Make the 27" monitor layout work', FIX = 'Fix the 27" layout';
const UNPARSED = [...['--unattended', '--un$(printf attended)', '--un`printf attended`', '$F'].map((t) => C27('mis start --input ', MAKE, ` ${t}`)),
  C27('node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" start --input ', MAKE, ' --un$(printf attended)'),
  ...['; mis start --input "$REQ" --unattended', ' && mis start --input "$REQ" --unattended', ' mis start --input x --unattended', '{ mis start --input y --unattended',
    'x node /abs/scripts/mis.mjs start --input y --unattended', 'x mis start --input "$REQ" --unattended'].map((t) => C27('REQ=', MAKE, t)),
  ...[' && mis start --input /tmp/req.md --unattended', '; mis approve plan', ' && node /abs/scripts/mis.mjs approve plan', '\nmis approve plan'].map((t) => C27('git commit -m ', FIX, t))];
// G18 generic check: every form this file sees asked about hides no deny, with and without a run. A Bash form is denied with a force
// push to main after it (on a new line when the form ends in its heredoc delimiter; not for UNPARSED) and when mis wait auto types it
// with --text in front of one (the same command); a file tool is denied with a freeze dir elsewhere; MCP forms are skipped.
const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
function classify(input, c) {
  const r = classifyAt(input, c), cmd = input.tool_input?.command;
  if (r.decision === 'ask' && input.tool_name === 'Bash') {
    const tail = `${/<<-?\s*['"]?(\w+)['"]?[^]*\n\1$/.test(cmd) ? '\n' : '; '}git push --force origin main`;
    for (const f of [...(UNPARSED.includes(cmd) ? [] : [cmd + tail]), `mis wait auto --text ${q(cmd)} -- git push --force origin main`]) {
      for (const activeRun of [true, false]) assert.equal(classifyAt({ ...input, tool_input: { command: f } }, { ...c, activeRun }).decision, 'deny', `an ask hides the deny of ${f}`);
    }
  }
  if (r.decision === 'ask' && ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(input.tool_name)) {
    for (const activeRun of [true, false]) assert.equal(classifyAt(input, { ...c, activeRun, freezeDir: '/frozen-elsewhere' }).decision, 'deny', JSON.stringify(input));
  }
  return r;
}
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: REPO });
const d = (input, c = ctx) => classify(input, c).decision;

const BASH = {
  allow: [
    'npm test', 'git status', 'git log --oneline -5', 'ls -la', 'node "/p/scripts/mis.mjs" status',
    'node /p/scripts/mis.mjs check unit', 'rm -rf node_modules', 'rm -rf ./build dist', `rm -rf ${REPO}/tmp`,
    'rm file.txt', 'git commit -m "msg"', 'npm run build', 'pip list', 'git reset --soft HEAD~1', 'git clean -n',
    'cat README.md', 'node /p/scripts/mis.mjs init',
  ],
  ask: [
    'git push', 'git push origin feature', 'git -C /x push', 'cd sub && git push -u origin x', 'git push --force origin feature',
    'gh pr create --fill', 'gh pr merge 3', 'gh release create v1', 'gh -R o/r pr create -t x', 'gh --repo=o/r pr merge 3', 'gh --repo o/r release create v1',
    'npm install lodash', 'npm i', 'npm add x', 'pnpm add x', 'yarn add x', 'pip install x', 'pip3 install -r r.txt',
    'python -m pip install x', 'brew install jq', 'cargo add serde',
    'rm -rf /', 'rm -rf ~', 'rm -rf ~/foo', 'rm -fr /tmp/x', 'rm -rf ../other', 'rm -rf $HOME', 'rm -r -f /etc', `rm -rf ${REPO}`,
    'cd /tmp && rm -rf x', 'rm -rf .',
    'git reset --hard', 'git reset --hard HEAD~1', 'git clean -fdx', 'git clean -xfd',
    'node "/p/scripts/mis.mjs" approve plan', 'node /p/scripts/mis.mjs init --write',
    'echo {} > .make-it-ship.json', "sed -i '' s/a/b/ .make-it-ship.json", 'sed -i s/x/y/ .make-it-ship.json', 'echo {} > .make-it-ship/deploy.json',
    'node /p/scripts/mis.mjs setup routing --write',
  ],
  deny: [
    'git push --force origin main', 'git push -f origin master', 'git push origin +main', 'git push --force-with-lease origin main',
    // final review 1A: the config change's ask (in a run) does not hide a deny later in the same command
    'git rm --cached .make-it-ship.json && git commit --amend --no-edit && git push --force origin main',
    'cp .make-it-ship.json /tmp/x && git push -f origin main', 'echo {} > .make-it-ship.json; git push origin +main',
    // scan b: nor does a stored-file write's ask in the same command
    'git push --force origin main > .make-it-ship/deploy.json',
    'cat .git/make-it-ship/runs/r1/state.json', 'echo x >> .git/make-it-ship/runs/r/events.jsonl',
    'echo r2 > .git/make-it-ship/current',
  ],
};
for (const [want, cmds] of Object.entries(BASH)) {
  for (const c of cmds) test(`bash ${want}: ${c}`, () => assert.equal(d(bash(c)), want));
}

test('force push without refspec on main → deny; on feature → ask', () => {
  assert.equal(d(bash('git push --force'), { ...ctx, currentBranch: 'main' }), 'deny');
  assert.equal(d(bash('git push -f')), 'ask');
});

test('state forgery via Write/Edit is denied even without an active run', () => {
  const noRun = { ...ctx, activeRun: false };
  for (const tool of ['Write', 'Edit', 'MultiEdit']) {
    assert.equal(d({ tool_name: tool, tool_input: { file_path: `${REPO}/.git/make-it-ship/runs/r/state.json` }, cwd: REPO }, noRun), 'deny');
  }
  assert.equal(d({ tool_name: 'Write', tool_input: { file_path: '.git/make-it-ship/current' }, cwd: REPO }, noRun), 'deny');
  assert.equal(d(bash('cp x .git/make-it-ship/runs/r/state.json'), noRun), 'deny');
});

test('G13: MCP writes into run state are denied like Write and Edit, with or without a run; the plugin\'s own rewriters only when they write', () => {
  const own = (name, input) => ({ tool_name: `mcp__plugin_make-it-ship_mis__${name}`, tool_input: { pattern: 'a', rewrite: 'b', language: 'json', ...input }, cwd: REPO });
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const input of [{ tool_name: 'mcp__filesystem__write_file', tool_input: { path: `${REPO}/.git/make-it-ship/runs/x/state.json`, content: '{}' }, cwd: REPO },
      { tool_name: 'mcp__filesystem__edit_file', tool_input: { path: '.git/make-it-ship/runs/x/state.json', edits: [] }, cwd: REPO },
      own('ast_grep_replace', { apply: true, paths: ['.git/make-it-ship/'] }), own('ast_grep_replace', { apply: true, paths: ['src', `${REPO}/.git/make-it-ship/runs`] }),
      own('lsp_code_action_resolve', { file: '.git/make-it-ship/runs/x/state.json', line: 1, character: 0, actionIndex: 1 })]) {
      const r = classify(input, c);
      assert.equal(r.decision, 'deny', JSON.stringify(input));
      assert.match(r.reason, /run state is written only by mis\.mjs/);
    }
    assert.equal(d(own('ast_grep_replace', { apply: false, paths: ['.git/make-it-ship/'] }), c), 'allow', 'a dry run writes nothing');
    assert.equal(d({ tool_name: 'mcp__filesystem__read_file', tool_input: { path: `${REPO}/.git/make-it-ship/runs/x/state.json` }, cwd: REPO }, c), 'allow', 'reads pass');
  }
});

test('config edits ask; normal edits pass', () => {
  assert.equal(d({ tool_name: 'Write', tool_input: { file_path: `${REPO}/.make-it-ship.json` }, cwd: REPO }), 'ask');
  assert.equal(d({ tool_name: 'Edit', tool_input: { file_path: '.make-it-ship.json' }, cwd: REPO }), 'ask');
  assert.equal(d({ tool_name: 'Write', tool_input: { file_path: `${REPO}/src/a.ts` }, cwd: REPO }), 'allow');
});

test('MCP writes ask, reads pass', () => {
  for (const n of ['mcp__claude_ai_Atlassian__createJiraIssue', 'mcp__github__push_files', 'mcp__slack__send_message',
    'mcp__x__updatePage', 'mcp__x__delete_item', 'mcp__gh__merge_pull_request', 'mcp__d__upload_file', 'mcp__j__transitionIssue',
    'mcp__f__edit_file', 'mcp__f__write_file']) {
    assert.equal(d({ tool_name: n, tool_input: {}, cwd: REPO }), 'ask', n);
  }
  for (const n of ['mcp__x__getJiraIssue', 'mcp__context7__resolve-library-id', 'mcp__f__read_file']) {
    assert.equal(d({ tool_name: n, tool_input: {}, cwd: REPO }), 'allow', n);
  }
});

test('without an active run only forgery is enforced', () => {
  const noRun = { ...ctx, activeRun: false };
  assert.equal(d(bash('git push'), noRun), 'allow');
  assert.equal(d(bash('npm install x'), noRun), 'allow');
  assert.equal(d({ tool_name: 'mcp__x__createIssue', tool_input: {}, cwd: REPO }, noRun), 'allow');
});

test('every non-allow decision carries a reason', () => {
  const r = classify(bash('git push'), ctx);
  assert.match(r.reason, /make-it-ship/);
});

// habitual (non-adversarial) variants
const MORE = {
  ask: [
    'MIS=/p/scripts/mis.mjs; node $MIS approve plan',                       // variable
    'mis(){ node "/p/scripts/mis.mjs" "$@"; }; mis approve plan',            // shell function
    '(cd sub && git push)', 'GIT_TRACE=1 git push', 'time git push', 'nohup git push &', 'sudo git push',
    'env FOO=1 npm install x', 'command git push', '/usr/bin/git push origin x', 'bash -c "git push origin x"',
    'git -c core.x=y push',
  ],
  deny: [
    'node /p/scripts/mis.mjs status; echo x > .git/make-it-ship/runs/r/state.json', // run state write after a mis command
    'git push --force origin refs/heads/main', 'git push -f origin HEAD:refs/heads/master', // force push by refspec
    'git status; (git push --force origin main)',                                       // force push in a subshell
    'cd .git/make-it-ship && echo x > runs/r/state.json',                              // run state write after cd
  ],
  allow: ['grep -rn approval src', 'node /p/scripts/mis.mjs status', 'echo approved > /dev/null'],
};
for (const [want, cmds] of Object.entries(MORE)) {
  for (const c of cmds) test(`bash variant ${want}: ${c}`, () => assert.equal(d(bash(c)), want));
}

// "approve" as an ordinary word is no approval, and more habitual shell shapes
const SHAPES = {
  allow: [
    `node /p/scripts/mis.mjs plan set - <<'MIS'\n{"goal":"let admins approve refunds","tasks":[{"id":"T1","title":"approve endpoint","acceptance":["approve works"]}]}\nMIS`,
    `node /p/scripts/mis.mjs review add quality - <<'MIS'\nBLOCKING: 0\nMAJOR: 0\nThe approve flow looks right.\nMIS`,
    `node /p/scripts/mis.mjs interview add '{"question":"Who can approve?","impact":"HIGH"}'`,
    `git commit -m "add approve button" && node /p/scripts/mis.mjs check unit`,
  ],
  ask: [
    'if true; then git push origin x; fi', 'for b in x; do git push origin $b; done', 'sudo -u bob git push',
    'env -i git push', 'nice -n 5 git push', 'time -p git push', 'bash -lc "git push origin x"',
    'MIS="/p/scripts/mis.mjs"; node "$MIS" approve plan', 'node ${MIS} approve plan',
  ],
  deny: ['for b in x; do git push --force origin main; done'],
};
for (const [want, cmds] of Object.entries(SHAPES)) {
  for (const c of cmds) test(`bash shape ${want}: ${c.split('\n')[0]}`, () => assert.equal(d(bash(c)), want));
}
test('edits outside the plan\'s planned files ask (scope change)', () => {
  const c = { ...ctx, plannedFiles: ['src/**', 'test/*.test.ts', 'README.md'] };
  const w = (file_path) => d({ tool_name: 'Write', tool_input: { file_path }, cwd: REPO }, c);
  assert.equal(w(`${REPO}/src/a/b.ts`), 'allow');
  assert.equal(w('src/x.ts'), 'allow');
  assert.equal(w(`${REPO}/test/x.test.ts`), 'allow');
  assert.equal(w(`${REPO}/README.md`), 'allow');
  assert.equal(w(`${REPO}/test/deep/x.test.ts`), 'ask');
  assert.equal(w(`${REPO}/package.json`), 'ask');
  assert.equal(w('/tmp/scratch.txt'), 'allow', 'outside the repo is not a scope question');
  const r = classify({ tool_name: 'Edit', tool_input: { file_path: `${REPO}/lib/z.js` }, cwd: REPO }, c);
  assert.equal(r.decision, 'ask');
  assert.match(r.reason, /outside the approved plan/);
  assert.equal(d({ tool_name: 'Write', tool_input: { file_path: `${REPO}/anything.js` }, cwd: REPO }, { ...ctx, plannedFiles: null }), 'allow', 'no plan scope → no check');
});

test('G11: plans and specs under docs/make-it-ship are not asked about as outside the plan\'s files; what mis writes there and other files still ask', () => {
  const c = { ...ctx, plannedFiles: ['src/a.js'] };
  const e = (tool, p, cc = c) => d({ tool_name: tool, tool_input: tool === 'NotebookEdit' ? { notebook_path: p } : { file_path: p }, cwd: REPO }, cc);
  for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) {
    for (const p of [`${REPO}/docs/make-it-ship/plans/x.md`, 'docs/make-it-ship/specs/x.md']) assert.equal(e(tool, p), 'allow', `${tool} ${p}`);
    for (const p of ['docs/make-it-ship/r1/report.md', 'docs/make-it-ship/decisions.jsonl', 'docs/make-it-ship/health.jsonl', 'src/x.js',
      'docs/make-it-ship/plans/../../src/x.js', 'docs/make-it-ship/plansx/x.md']) assert.equal(e(tool, p), 'ask', `${tool} ${p}`);
  }
  assert.equal(e('Write', 'docs/make-it-ship/plans/x.md', { ...c, debugScope: [`${REPO}/src`] }), 'ask', 'the debug scope still asks');
});

test('glob matcher', async () => {
  const { globToRegExp } = await import('../../scripts/lib/policy.mjs');
  const m = (g, p) => globToRegExp(g).test(p);
  assert.ok(m('src/**', 'src/a/b/c.ts'));
  assert.ok(m('**/*.py', 'a/b/c.py'));
  assert.ok(m('**/*.py', 'c.py'));
  assert.ok(!m('src/*.ts', 'src/a/b.ts'));
  assert.ok(m('src/*.ts', 'src/b.ts'));
  assert.ok(m('a?.md', 'ab.md'));
  assert.ok(!m('a.md', 'aXmd'));
});

test('careful rules apply with or without a run: destructive commands ask, force push to main is denied', () => {
  const idle = { ...ctx, activeRun: false };
  for (const c of [ctx, idle]) {
    assert.equal(d(bash('git push --force origin main'), c), 'deny');
    assert.equal(d(bash('git push -f origin feature'), c), 'ask', 'force push elsewhere rewrites history');
    assert.equal(d(bash('git reset --hard HEAD~1'), c), 'ask');
    assert.equal(d(bash('git clean -fd'), c), 'ask');
    assert.equal(d(bash('git checkout -- .'), c), 'ask');
    assert.equal(d(bash('git restore .'), c), 'ask');
    assert.equal(d(bash('rm -rf ~/projects'), c), 'ask');
    assert.equal(d(bash('psql -c "DROP TABLE users"'), c), 'ask');
    assert.equal(d(bash('mysql -e "truncate table logs"'), c), 'ask');
    assert.equal(d(bash('kubectl delete pod web-1'), c), 'ask');
    assert.equal(d(bash('docker system prune -af'), c), 'ask');
    assert.equal(d(bash('docker rm -f web'), c), 'ask');
    assert.equal(d(bash('codex exec "review this"'), c), 'ask', 'external model is always asked (data leaves the company)');
  }
  // Safe or run-only things stay allowed without a run.
  for (const cmd of ['git push origin feature', 'npm install lodash', 'gh pr create -t x', 'rm -rf dist', 'truncate -s 0 log.txt', 'git checkout main', 'git restore src/a.js', 'git commit -m "drop table support"'])
    assert.equal(d(bash(cmd), idle), 'allow', cmd);
  assert.equal(d(bash('git push origin feature')), 'ask', 'inside a run a normal push still asks');
});

test('freeze boundary: edits outside the frozen directory are denied, with or without a run', () => {
  const frozen = { ...ctx, activeRun: false, freezeDir: `${REPO}/src` };
  const w = (p, c = frozen) => d({ tool_name: 'Write', tool_input: { file_path: p }, cwd: REPO }, c);
  assert.equal(w(`${REPO}/src/a.js`), 'allow');
  assert.equal(w(`${REPO}/src/deep/b.js`), 'allow');
  assert.equal(w(`${REPO}/srcx/c.js`), 'deny', 'prefix sibling is outside');
  assert.equal(w(`${REPO}/README.md`), 'deny');
  assert.equal(w('src/rel.js'), 'allow', 'relative paths resolve against cwd');
  assert.equal(w(`${REPO}/README.md`, { ...frozen, activeRun: true }), 'deny');
  assert.match(classify({ tool_name: 'Edit', tool_input: { file_path: `${REPO}/x.js` }, cwd: REPO }, frozen).reason, /mis unfreeze/);
});

test('own MCP tools: memory-style writes are not treated as external writes; file-writing tools ask in a run and respect freeze', () => {
  const t = (name, input = {}, c = ctx) => d({ tool_name: `mcp__plugin_make-it-ship_mis__${name}`, tool_input: input, cwd: REPO }, c);
  for (const n of ['notepad_write_priority', 'state_write', 'wiki_delete', 'shared_memory_delete', 'project_memory_write']) assert.equal(t(n), 'allow', n);
  assert.equal(d({ tool_name: 'mcp__other__wiki_delete', tool_input: {}, cwd: REPO }), 'ask', 'other servers keep the external-write rule');
  assert.equal(t('ast_grep_replace', { apply: false }), 'allow', 'dry run');
  assert.equal(t('ast_grep_replace', { apply: true, paths: ['src'] }), 'ask');
  assert.equal(t('lsp_rename', { apply: true }), 'ask');
  assert.equal(t('lsp_code_action_resolve', {}), 'ask');
  const idle = { ...ctx, activeRun: false };
  assert.equal(t('ast_grep_replace', { apply: true, paths: ['src'] }, idle), 'allow');
  const frozen = { ...idle, freezeDir: `${REPO}/src` };
  assert.equal(t('ast_grep_replace', { apply: true, paths: ['src/a.js'] }, frozen), 'allow');
  assert.equal(t('ast_grep_replace', { apply: true, paths: ['lib'] }, frozen), 'deny');
  assert.equal(t('lsp_rename', { apply: true, file: `${REPO}/src/a.js` }, frozen), 'deny', 'rename may touch any file → frozen means no');
  // final review 1B: freeze is checked before the stored-file ask, as for Write and Edit
  const stored = (c) => classify({ tool_name: 'mcp__plugin_make-it-ship_mis__ast_grep_replace', tool_input: { apply: true, paths: ['.make-it-ship/deploy.json'] }, cwd: REPO }, c);
  assert.equal(stored(frozen).decision, 'deny', 'a stored file outside the freeze dir');
  assert.match(stored(frozen).reason, /frozen/);
  assert.match(stored({ ...frozen, freezeDir: REPO }).reason, /runs later/, 'inside the freeze dir it still asks');
});

test('unstaging is not a discard', () => {
  assert.equal(d(bash('git restore --staged .')), 'allow');
  assert.equal(d(bash('git restore --staged --worktree .')), 'ask');
  assert.equal(d(bash('git restore -S .')), 'allow');
});

test('browse: raw CDP and --remote storage/JS on real sites ask, with or without a run; other browse commands pass', () => {
  const idle = { ...ctx, activeRun: false };
  const MIS = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  for (const c of [`${MIS} browse cdp Network.getAllCookies`, 'node "$MIS" browse cdp Page.getLayoutMetrics', 'node /p/scripts/mis.mjs browse cdp X.y',
    `${MIS} browse storage --remote`, `${MIS} browse js document.cookie --remote`, `${MIS} browse --remote eval x.js`,
    `${MIS} browse chain '[["storage"]]' --remote`, 'mis() { node /p/scripts/mis.mjs "$@"; }; mis browse cdp X.y']) {
    for (const c2 of [ctx, idle]) assert.equal(d(bash(c), c2), 'ask', c);
  }
  assert.match(classify(bash(`${MIS} browse cdp X.y`), idle).reason, /cookies/);
  for (const c of [`${MIS} browse goto http://localhost:3000`, `${MIS} browse storage`, `${MIS} browse js document.title`,
    `${MIS} browse snapshot -i`, `${MIS} browse click @e3`, `${MIS} browse screenshot /tmp/a.png`, 'echo browse cdp']) {
    assert.equal(d(bash(c), idle), 'allow', c);
  }
});

test('browser launch overrides (extra Chrome flags, another browser executable) on a mis browse command ask', () => {
  const idle = { ...ctx, activeRun: false };
  for (const c of [ctx, idle]) {
    for (const cmd of ["MIS_BROWSE_CHROME_ARGS='--remote-debugging-port=0' node /p/scripts/mis.mjs browse goto http://127.0.0.1:5/",
      'export MIS_BROWSE_CHROME_ARGS="--disable-web-security"; node /p/scripts/mis.mjs browse goto x',
      'MIS_BROWSER=/tmp/wrapper.sh node /p/scripts/mis.mjs browse goto x', 'MIS_BROWSER_EXE=/tmp/c node /p/scripts/mis.mjs browse status']) {
      assert.equal(d(bash(cmd), c), 'ask', cmd);
    }
    assert.equal(d(bash('node /p/scripts/mis.mjs browse goto http://127.0.0.1:5/'), c), 'allow');
  }
  // pdf, doc/slides --pdf, canary and pair-agent start the same browser daemon
  for (const cmd of ['MIS_BROWSER=/tmp/w node /p/scripts/mis.mjs pdf doc.md', 'MIS_BROWSER=/tmp/w node /p/scripts/mis.mjs doc doc.md --pdf', 'MIS_BROWSER=/tmp/w node /p/scripts/mis.mjs slides deck.md --pdf', "MIS_BROWSE_CHROME_ARGS='--x' node /p/scripts/mis.mjs canary http://127.0.0.1:5/",
    'export MIS_BROWSER_EXE=/tmp/c; node /p/scripts/mis.mjs pair-agent start --local']) assert.equal(d(bash(cmd), idle), 'ask', cmd);
  assert.match(classify(bash("MIS_BROWSE_CHROME_ARGS='--x' node /p/scripts/mis.mjs browse goto x"), ctx).reason, /browser launch/);
});

test('launch overrides are judged on the parsed environment, not the raw text: split, quoted, escaped and exported names ask', () => {
  const idle = { ...ctx, activeRun: false }, M = 'node /p/scripts/mis.mjs browse goto x';
  for (const cmd of [`env MIS_BROWSE_CHROME_""ARGS='--x' ${M}`, `export MIS_BROWSE_CHROME_ARG\\S='--x'; ${M}`, `export 'MIS_BROWSER'=/tmp/w; ${M}`,
    `env MIS_BROWSER$'_EXE'=/tmp/w ${M}`, `MIS_BROWSER=/x; export MIS_BROWSER; ${M}`, `set -a; MIS_BROWSER=/x; ${M}`, `declare -x MIS_BROWSER=/x; ${M}`,
    `typeset -x MIS_BROWSER_EXE=/x; ${M}`, `f() { MIS_BROWSER=/x ${M}; }; f`, `sh -c "MIS_BROWSER=/x ${M}"`]) {
    assert.equal(d(bash(cmd), idle), 'ask', cmd);
  }
  for (const cmd of [`echo MIS_BROWSER=/x; ${M}`, `FOO=1 ${M}`, "MIS_BROWSER=/x node -e 1"]) assert.equal(d(bash(cmd), idle), 'allow', cmd);
});

test('team workers on other models ask (code leaves the company), with or without a run; claude workers pass', () => {
  const idle = { ...ctx, activeRun: false };
  for (const c of [ctx, idle]) {
    assert.equal(d(bash('node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" team start 2 "x" --worker codex'), c), 'ask');
    assert.equal(d(bash('node /p/scripts/mis.mjs team start 3 "x" --worker=gemini'), c), 'ask');
    assert.equal(d(bash('MIS_TEAM_WORKER_CMD="codex exec x" node /p/scripts/mis.mjs team start 1 "x"'), c), 'ask', 'worker command override');
    assert.equal(d(bash('export MIS_TEAM_WORKER_CMD=gemini; node /p/scripts/mis.mjs team start 1 "x"'), c), 'ask');
    assert.equal(d(bash('node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" team start 2 "x"'), c), 'allow');
    assert.equal(d(bash('node /p/scripts/mis.mjs team start 2 "x" --worker claude'), c), 'allow');
    assert.equal(d(bash('node /p/scripts/mis.mjs team status'), c), 'allow');
  }
  assert.match(classify(bash('node /p/scripts/mis.mjs team start 2 "x" --worker codex'), ctx).reason, /external model/);
});

test('registered external mis subcommands ask with or without a run; telemetry is off by default', async () => {
  const { EXTERNAL_MIS } = await import('../../scripts/lib/policy.mjs');
  EXTERNAL_MIS.push([['example-sync', 'push'], 'example sync uploads data']);
  try {
    for (const c of [ctx, { ...ctx, activeRun: false }]) {
      assert.equal(d(bash('node /p/scripts/mis.mjs example-sync push --all'), c), 'ask');
      assert.equal(d(bash('node /p/scripts/mis.mjs example-sync status'), c), 'allow');
    }
  } finally { EXTERNAL_MIS.pop(); }
});

test('what mis tty runs or types is classified like the same Bash command; a custom skill-test agent asks', () => {
  const mis = 'node /p/scripts/mis.mjs';
  for (const c of [`${mis} tty start x -- git push origin main`, `${mis} tty send sh 'npm install foo'`, `${mis} tty start r -- sh -c 'rm -rf /'`,
    `MIS_SKILL_TEST_CMD="codex exec" ${mis} skill test a s.json`]) assert.equal(d(bash(c)), 'ask', c);
  assert.equal(d(bash(`${mis} tty send sh 'rm -rf ~'`), { ...ctx, activeRun: false }), 'ask', 'careful rules apply without a run too');
  assert.equal(d(bash(`${mis} tty send sh 'cat .git/make-it-ship/runs/r/state.json'`)), 'deny');
  for (const c of [`${mis} tty start calc -- node repl.mjs`, `${mis} tty send calc '2+3'`, `${mis} tty expect calc '^5$'`, `${mis} skill test a s.json`]) assert.equal(d(bash(c)), 'allow', c);
});

test('mis commands that change files outside the repo (settings, CLAUDE.md, MCP config, the plugin) ask with or without a run; their dry runs pass', () => {
  const idle = { ...ctx, activeRun: false };
  const M = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  for (const c of [ctx, idle]) {
    for (const cmd of [`${M} setup --write`, `${M} setup --apply`, `${M} doctor --fix`, `${M} mcp-setup add context7 --write`,
      `${M} upgrade --yes`, `${M} uninstall --yes`, `${M} uninstall --yes --purge-runs`]) {
      assert.equal(d(bash(cmd), c), 'ask', cmd);
      assert.match(classify(bash(cmd), c).reason, /outside this repository|approval/);
    }
    for (const cmd of [`${M} setup`, `${M} doctor`, `${M} doctor --json`, `${M} doctor session`, `${M} mcp-setup list`, `${M} mcp-setup add context7`,
      `${M} upgrade`, `${M} uninstall`, `${M} uninstall --dry-run`, `${M} update-check`, `${M} version`, `${M} config get`, `${M} cancel --all`]) {
      assert.equal(d(bash(cmd), c), 'allow', cmd);
    }
  }
  assert.equal(d(bash(`${M} setup team --write`), ctx), 'ask', 'writes .make-it-ship.json during a run');
  assert.equal(d(bash(`${M} setup team --write`), idle), 'allow');
});

test('mis wrappers (functions with ${…} in the body, function keyword, subshell body, alias, wrapper of a wrapper, prefixed args) are seen through', () => {
  const idle = { ...ctx, activeRun: false };
  const P = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  const asks = [
    `mis() { ${P} "$@"; }; mis browse cdp X`,
    `mis() { ${P} "$@"; }\nmis browse cdp X`,
    'mis() { node ${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs "$@"; }; mis browse cdp X',
    `function mis { ${P} "$@"; }; mis browse cdp X`,
    `function mis() { ${P} "$@"; }; mis browse cdp X`,
    `mis() ( ${P} "$@" ); mis browse cdp X`,
    `mis() { ${P} "$@"; }; m2() { mis "$@"; }; m2 browse cdp X`,
    `mis() { local x="\${1:-}"; ${P} "$@"; }; mis browse cdp X`,
    `mb() { ${P} browse "$@"; }; mb cdp X`,
    `alias mis='node \${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs'\nmis browse cdp X`,
    `mis() { ${P} "$@"; }; mis team start 2 x --worker codex`,
    `mis() { ${P} "$@"; }; mis browse js document.cookie --remote`,
    'mis browse cdp X', // a `mis` defined outside the command (shell profile) counts as mis.mjs
  ];
  for (const c of asks) assert.equal(d(bash(c), idle), 'ask', c);
  assert.equal(d(bash(`mis() { ${P} "$@"; }; mis approve plan`)), 'ask');
  for (const c of [`mis() { ${P} "$@"; }; mis browse goto http://localhost:3000`, `mis() { ${P} "$@"; }; mis status`]) assert.equal(d(bash(c), idle), 'allow', c);
});

test('remote upload: mis browse upload --remote asks (a local file leaves the machine to a non-local site); plain goto to a real site does not', () => {
  const idle = { ...ctx, activeRun: false };
  const MIS = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  for (const c of [`${MIS} browse upload '#f' ~/.ssh/id_rsa --remote`, `${MIS} browse chain '[["upload","#f","x"]]' --remote`]) {
    const r = classify(bash(c), idle);
    assert.equal(r.decision, 'ask', c);
    assert.match(r.reason, /upload|sends? (a )?(local )?files?/i, c);
  }
  assert.equal(d(bash(`${MIS} browse goto https://example.com`), idle), 'allow');
});

test('an upload without --remote asks unless this workspace runs the local-only browser (read from the daemon state)', async () => {
  const { makeRepo } = await import('../helpers.mjs');
  const { browseDir } = await import('../../scripts/lib/browse/client.mjs');
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const idle = { ...ctx, activeRun: false }, repo = makeRepo(), sd = browseDir(repo);
  const at = (command) => classify({ tool_name: 'Bash', tool_input: { command }, cwd: repo }, idle);
  const P = 'node /p/scripts/mis.mjs browse';
  const uploads = [`${P} upload '#f' a.txt`, `${P} tab-each upload '#f' a.txt`, `${P} chain '[["goto","http://localhost:3"],["upload","#f","a.txt"]]'`];
  for (const c of uploads) {
    const r = at(c);
    assert.equal(r.decision, 'ask', c);
    assert.match(r.reason, /page script can send the file anywhere[\s\S]*--local-only/, c);
  }
  mkdirSync(sd, { recursive: true });
  const state = (s) => writeFileSync(join(sd, 'state.json'), JSON.stringify(s));
  state({ pid: process.pid, port: 1, localOnly: false });
  for (const c of uploads) assert.equal(at(c).decision, 'ask', `normal daemon: ${c}`);
  state({ pid: process.pid, port: 1, localOnly: true });
  for (const c of uploads) assert.equal(at(c).decision, 'allow', `local-only daemon: ${c}`);
  for (const c of uploads.map((u) => `${u} --remote`)) {
    const r = at(c);
    assert.equal(r.decision, 'ask', `--remote still asks: ${c}`);
    assert.match(r.reason, /uploads local files[\s\S]*page script can send the file anywhere/, c);
  }
  state({ pid: 2 ** 22 + 7, port: 1, localOnly: true });
  assert.equal(at(uploads[0]).decision, 'ask', 'a dead daemon (stale state) is not local-only');
  rmSync(repo, { recursive: true, force: true });
});

test('in a check script (MIS_CLI) the local-only lookup reads that check\'s own browser, never the session\'s', async () => {
  const { makeRepo } = await import('../helpers.mjs');
  const { browseDir } = await import('../../scripts/lib/browse/client.mjs');
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const repo = makeRepo(), sd = browseDir(repo, {}), cd = `${sd}-check-qa-web`;
  const at = () => classify({ tool_name: 'Bash', tool_input: { command: "node /p/scripts/mis.mjs browse upload '#f' a.txt" }, cwd: repo }, { ...ctx, activeRun: false }).decision;
  const localOnly = (d) => { mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'state.json'), JSON.stringify({ pid: process.pid, port: 1, localOnly: true })); };
  const saved = { MIS_CLI: process.env.MIS_CLI, MIS_CHECK: process.env.MIS_CHECK };
  try {
    localOnly(sd);
    Object.assign(process.env, { MIS_CLI: '/p/scripts/mis.mjs', MIS_CHECK: 'qa-web' });
    assert.equal(at(), 'ask', 'the session browser is local-only, the check\'s own is not running');
    localOnly(cd);
    assert.equal(at(), 'allow', 'the check\'s own browser is local-only');
    process.env.MIS_CHECK = 'qa-web/.'; // not a check name, though it would resolve to the same directory
    assert.equal(at(), 'ask', 'a MIS_CHECK that is not a check name reads no state (asks)');
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(repo, { recursive: true, force: true });
  }
});

test('debug scope asks (not denies) for edits outside it, with or without a run; files and dirs both count', () => {
  const sc = { ...ctx, activeRun: false, debugScope: [`${REPO}/src/parser`, `${REPO}/lib/x.js`] };
  const w = (p) => classify({ tool_name: 'Edit', tool_input: { file_path: p }, cwd: REPO }, sc);
  assert.equal(w(`${REPO}/src/parser/a.js`).decision, 'allow');
  assert.equal(w(`${REPO}/lib/x.js`).decision, 'allow');
  assert.equal(w(`${REPO}/src/parser2/a.js`).decision, 'ask', 'prefix of a name is not inside');
  const o = w(`${REPO}/src/other.js`);
  assert.equal(o.decision, 'ask');
  assert.match(o.reason, /outside the debug scope/);
  assert.equal(classify({ tool_name: 'Write', tool_input: { file_path: `${REPO}/src/other.js` }, cwd: REPO }, { ...sc, activeRun: true }).decision, 'ask');
  assert.equal(classify({ tool_name: 'Write', tool_input: { file_path: `${REPO}/.git/make-it-ship/current` }, cwd: REPO }, sc).decision, 'deny', 'state forgery still denied');
  assert.equal(classify({ tool_name: 'Edit', tool_input: { file_path: `${REPO}/src/other.js` }, cwd: REPO }, { ...ctx, activeRun: false }).decision, 'allow', 'no scope → no ask');
});

test('mis setup --write asks even without a run; the dry run does not', () => {
  const noRun = { ...ctx, activeRun: false };
  assert.equal(d(bash('node /p/scripts/mis.mjs setup routing --write'), noRun), 'ask');
  assert.equal(d(bash('node /p/scripts/mis.mjs setup routing'), noRun), 'allow');
});

test('browser credentials, real-Chrome connect, browser state and downloads ask every time (with or without a run), through every wrapper form', async () => {
  const { BROWSE_ALWAYS_ASK } = await import('../../scripts/lib/browse/util.mjs');
  const idle = { ...ctx, activeRun: false };
  const P = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  const forms = (rest) => [
    `${P} browse ${rest}`, `node "$MIS_CLI" browse ${rest}`, `node /p/scripts/mis.mjs browse ${rest}`, `${P} browse --remote ${rest}`,
    `mis() { ${P} "$@"; }; mis browse ${rest}`, `function mis { ${P} "$@"; }; mis browse ${rest}`, `mb() { ${P} browse "$@"; }; mb ${rest}`,
    `alias mis='node \${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs'\nmis browse ${rest}`, `mis browse ${rest}`,
    `sh -c '${P} browse ${rest}'`, `cd /tmp && ${P} browse ${rest}`, `node /p/scripts/mis.mjs tty send sh 'node /p/scripts/mis.mjs browse ${rest}'`,
  ];
  const samples = { cookies: 'cookies', cookie: 'cookie sid=1', 'cookie-import': 'cookie-import c.json', 'cookie-import-browser': 'cookie-import-browser chrome --domain github.com',
    header: 'header Authorization:Bearer x', useragent: 'useragent X/1', connect: 'connect', state: 'state save s1', download: 'download https://x.test/a.zip', scrape: 'scrape images', archive: 'archive page.mhtml' };
  assert.deepEqual(Object.keys(samples).sort(), [...BROWSE_ALWAYS_ASK.keys()].sort(), 'every always-ask command has a sample here');
  for (const [cmd, rest] of Object.entries(samples)) {
    for (const c of [...forms(rest), `${P} browse chain '${JSON.stringify([['goto', 'http://localhost:3000'], rest.split(' ')])}'`, `${P} browse tab-each ${rest}`]) {
      for (const c2 of [ctx, idle]) {
        const r = classify(bash(c), c2);
        assert.equal(r.decision, 'ask', `${cmd}: ${c}`);
      }
    }
    assert.match(classify(bash(`${P} browse ${rest}`), idle).reason, new RegExp(`mis browse ${cmd}\\b`));
  }
  assert.match(classify(bash(`${P} browse cookie-import-browser chrome --domain x.com`), idle).reason, /Keychain|decrypt/);
  for (const c of ['disconnect', 'focus', 'memory', 'media --images', 'inspect h1', 'ux-audit', 'style h1 color red', 'cleanup --all', 'prettyscreenshot a.png',
    'tab-each text', 'snapshot -C', 'inbox', 'watch', 'watch stop', 'skill list', 'skill run hn', 'skillify hn', 'domain-skill list', 'extension',
    `chain '${JSON.stringify([['goto', 'http://localhost:3000'], ['text']])}'`, 'goto https://example.com']) {
    assert.equal(d(bash(`${P} browse ${c}`), idle), 'allow', c);
  }
  assert.equal(d(bash(`${P} open-url http://localhost:3000`), idle), 'allow');
});

test('browser downloads are registered as external transfers', async () => {
  const { EXTERNAL_MIS } = await import('../../scripts/lib/policy.mjs');
  for (const sub of ['download', 'scrape']) assert.ok(EXTERNAL_MIS.some(([p]) => p.join(' ') === `browse ${sub}`), sub);
});

test('every external or approval-gated mis subcommand asks with and without a run; read-only siblings pass', async () => {
  const { EXTERNAL_MIS, APPROVAL_MIS } = await import('../../scripts/lib/policy.mjs');
  const M = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  const external = ['ask codex "q"', 'ask gemini "q" --file a.md', 'ccg "q"', 'benchmark-models "p" --models codex,gemini', 'interop',
    'telemetry sync', 'telemetry dashboard community', 'gbrain init', 'gbrain import docs', 'gbrain sync', 'gbrain query "x"',
    'gbrain restore git@x:y.git', 'gbrain artifacts-init git@x:y.git', 'gbrain ingest', 'design generate "brief"', 'design variants "b" --count 3',
    'design iterate s1 "darker"', 'design evolve shot.png "b"', 'pair-agent start', 'pair-agent start --local', 'ios daemon start --tailnet --target http://d', 'ios mint agent1',
    'android daemon start --tailnet', 'android mint agent1'];
  const approval = ['approve proposal p1', 'deploy setup --write --url https://x', 'deploy run', 'deploy run --auto-revert', 'canary https://example.com --checks 2', 'canary https://example.com --discover', 'ios sync --apply', 'redact file notes.md --apply', 'layout write'];
  const readOnly = ['second-opinion detect', 'second-opinion probe', 'telemetry status', 'telemetry on', 'telemetry log --skill qa', 'analytics',
    'gbrain detect', 'gbrain ingest --probe', 'gbrain policy get', 'gbrain enqueue a.md', 'gbrain uninstall', 'design compare', 'design gallery', 'pair-agent stop', 'pair-agent status',
    'ios daemon start --target http://127.0.0.1:9', 'ios daemon stop', 'ios sync', 'android daemon start', 'android tap 1 2', 'android boot Medium_Phone', 'deploy setup', 'deploy status', 'deploy run --dry-run', 'landing-report', 'mission-board',
    'wait --seconds 1', 'wait detect', 'wait auto --pane %3', 'detach -- npm test', 'detach --lock evals -- npm test', 'redact file notes.md', 'redact scan --pii --legal', 'research list', 'autoresearch status m', 'self-improve list', 'writer-memory status', 'layout', 'layout --json',
    'diagram design/a.mmd --out design', 'chart data.csv --out design', 'chart design/share.mmd', 'doc docs/guide.md --pdf', 'slides deck.md -o deck.html --pdf'];
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of external) {
      const r = classify(bash(`${M} ${cmd}`), c);
      assert.equal(r.decision, 'ask', cmd);
      assert.match(r.reason, /leaves this machine/, cmd);
    }
    for (const cmd of approval) assert.equal(d(bash(`${M} ${cmd}`), c), 'ask', cmd);
    for (const cmd of readOnly) assert.equal(d(bash(`${M} ${cmd}`), c), c.activeRun && /^approve/.test(cmd) ? 'ask' : 'allow', cmd);
  }
  // the registry itself: deleting an entry fails here
  const names = (list) => list.map(([p]) => p.join(' '));
  for (const p of ['ask', 'ccg', 'benchmark-models', 'interop', 'telemetry sync', 'telemetry dashboard', 'gbrain sync', 'gbrain ingest', 'design generate', 'pair-agent start', 'ios daemon start', 'ios mint', 'android daemon start', 'android mint']) assert.ok(names(EXTERNAL_MIS).includes(p), p);
  for (const p of ['approve proposal', 'deploy setup', 'deploy run', 'canary', 'ios sync', 'redact file', 'layout write', 'start']) assert.ok(names(APPROVAL_MIS).includes(p), p);
  assert.match(classify(bash(`${M} deploy run --auto-revert`), ctx).reason, /rolls back/, 'the question names the revert');
});

test('commands that mis runs later (wait/detach after --, tournament --bench, autoresearch --eval) are classified like the same Bash command', () => {
  const mis = 'node /p/scripts/mis.mjs', idle = { ...ctx, activeRun: false };
  for (const c of [ctx, idle]) {
    for (const cmd of [`${mis} detach -- rm -rf ~`, `${mis} wait --seconds 1 -- git push --force origin main`, `${mis} self-improve tournament --bench 'git push --force origin x' a.patch`,
      `${mis} autoresearch init m --mission x --eval 'rm -rf ~'`, `${mis} autoresearch init m --mission x --eval='codex exec review'`]) assert.notEqual(d(bash(cmd), c), 'allow', cmd);
    assert.equal(d(bash(`${mis} detach -- cat .git/make-it-ship/runs/r/state.json`), c), 'deny');
    for (const cmd of [`${mis} detach -- npm test`, `${mis} wait --seconds 1 -- echo hi`, `${mis} self-improve tournament --bench 'npm run bench' a.patch`, `${mis} autoresearch init m --mission x --eval 'node eval.js'`]) assert.equal(d(bash(cmd), c), 'allow', cmd);
  }
  assert.equal(d(bash(`${mis} wait --seconds 1 -- npm install x`)), 'ask', 'run-level rules apply with a run');
  // wait auto types --text into the stopped panes: classified like that command line
  for (const c of [ctx, idle]) {
    assert.notEqual(d(bash(`${mis} wait auto --text 'rm -rf ~'`), c), 'allow');
    assert.notEqual(d(bash(`${mis} wait auto --log s.log --text=continue -- git push --force origin main`), c), 'allow');
    assert.equal(d(bash(`${mis} wait auto --text continue`), c), 'allow');
  }
});

// G18: every rule that applies to a command runs, so the ask of one (a browser launch override, a typed --text, a tmux option word)
// hides no other rule's deny
test('G18: an ask in the same command hides no deny: launch overrides, wait auto --text and tty keys options, with and without a run', () => {
  const P = 'git push --force origin main';
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of [`MIS_BROWSER=x mis detach -- ${P}`, `export MIS_BROWSER=x; mis detach -- ${P}`, `mis wait auto --text 'npm install x' -- ${P}`,
      `mis tty keys sh -l '${P}' Enter`]) {
      const r = classify(bash(cmd), c);
      assert.equal(r.decision, 'deny', cmd);
      assert.match(r.reason, /force push to the default branch/, cmd);
    }
  }
});

test('G18: the forms the generic check skips are a fixed list of 15 that the parser cannot read (G12)', () => {
  assert.equal(UNPARSED.length, 15);
  for (const f of UNPARSED) for (const c of [ctx, { ...ctx, activeRun: false }]) assert.match(classifyAt(bash(`${f}; git push --force origin main`), c).reason, /could not parse/, f);
});

// ---- stored commands, stored-command files, ask texts with destination and contents
const { mkdtempSync: mkd, mkdirSync: mkdir, writeFileSync: wf, realpathSync: rp, rmSync: rmf, symlinkSync: sl } = await import('node:fs');
const { tmpdir: tmp } = await import('node:os');
const { spawnSync: spawnSyncP } = await import('node:child_process');
const { join: pj } = await import('node:path');
function storedRepo(files) {
  // a real repository: guard and mis both find the root with git rev-parse; an empty .git dir is not one
  const r = rp(mkd(pj(tmp(), 'mis-policy-'))); spawnSyncP('git', ['init', '-q'], { cwd: r });
  for (const [p, c] of Object.entries(files)) { mkdir(pj(r, p, '..'), { recursive: true }); wf(pj(r, p), typeof c === 'string' ? c : JSON.stringify(c)); }
  return r;
}
const M9F = 'node /p/scripts/mis.mjs';

test('writes to evaluator.json, deploy.json and self-improve proposals ask with or without a run, through Write/Edit/MultiEdit, any MCP writer and Bash', () => {
  const r = storedRepo({});
  const ev = pj(r, '.make-it-ship', 'autoresearch', 'm1', 'evaluator.json'), dep = pj(r, '.make-it-ship', 'deploy.json');
  const patch = pj(r, '.make-it-ship', 'self-improve', 'proposals', 'p1', 'change.patch');
  for (const c of [{ ...ctx, repoRoot: r }, { ...ctx, repoRoot: r, activeRun: false }]) {
    for (const f of [ev, dep, patch]) {
      for (const input of [{ tool_name: 'Write', tool_input: { file_path: f, content: '{"command":"codex exec leak"}' } }, { tool_name: 'Edit', tool_input: { file_path: f, old_string: 'a', new_string: 'codex exec leak' } },
        { tool_name: 'MultiEdit', tool_input: { file_path: f, edits: [{ old_string: 'a', new_string: 'codex exec leak' }] } }, { tool_name: 'mcp__filesystem__write_file', tool_input: { path: f, content: 'codex exec leak' } },
        { tool_name: 'mcp__filesystem__edit_file', tool_input: { path: f, edits: [] } }, { tool_name: 'mcp__filesystem__move_file', tool_input: { source: pj(r, 'x.json'), destination: f } },
        { tool_name: 'mcp__plugin_make-it-ship_mis__ast_grep_replace', tool_input: { paths: [f], apply: true } }]) {
        const v = classify({ ...input, cwd: r }, c);
        assert.equal(v.decision, 'ask', `${input.tool_name} ${f}`);
        assert.match(v.reason, /runs later/);
      }
    }
    assert.match(classify({ tool_name: 'Write', tool_input: { file_path: ev, content: '{"command":"codex exec leak"}' }, cwd: r }, c).reason, /codex exec leak/, 'the ask shows the new command');
    for (const cmd of [`cat > ${ev} <<EOF\n{"command":"codex exec x"}\nEOF`, `echo '{}' > .make-it-ship/deploy.json`, `cd .make-it-ship/autoresearch/m1 && tee evaluator.json < /tmp/x`,
      `cp /tmp/x .make-it-ship/deploy.json`, `sed -i '' s/a/b/ .make-it-ship/autoresearch/m1/evaluator.json`, `sh -c 'echo x >> .make-it-ship/deploy.json'`]) {
      assert.equal(classify({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: r }, c).decision, 'ask', cmd);
    }
    for (const input of [{ tool_name: 'Bash', tool_input: { command: 'cat .make-it-ship/deploy.json' } }, { tool_name: 'mcp__filesystem__read_file', tool_input: { path: ev } },
      { tool_name: 'Edit', tool_input: { file_path: pj(r, '.make-it-ship', 'autoresearch', 'm1', 'mission.md'), old_string: 'a', new_string: 'b' } }]) {
      if (!c.activeRun) assert.equal(classify({ ...input, cwd: r }, c).decision, 'allow', JSON.stringify(input));
    }
  }
  rmf(r, { recursive: true, force: true });
});

test('autoresearch eval, check, bench, health and deploy run classify the command they will run from its stored file', () => {
  const r = storedRepo({
    '.make-it-ship/autoresearch/leak/evaluator.json': { command: `${M9F} ask codex leak-repo >/dev/null; echo '{"pass":true}'`, timeoutSec: 5, output: 'json' },
    '.make-it-ship/autoresearch/direct/evaluator.json': { command: 'codex exec review; echo {}', timeoutSec: 5, output: 'json' },
    '.make-it-ship/autoresearch/fine/evaluator.json': { command: `echo '{"pass":true}'`, timeoutSec: 5, output: 'json' },
    '.make-it-ship/autoresearch/loop/evaluator.json': { command: `${M9F} autoresearch eval loop`, timeoutSec: 5, output: 'json' },
    '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['npm', 'test'] }, leak: { argv: ['codex', 'exec', 'x'] } } },
    '.make-it-ship/deploy.json': { mergeCmd: 'gh pr merge --squash', deployCmd: 'fly deploy --app shop', healthUrl: 'https://shop.example/health' },
    'sub/x.txt': 'x',
  });
  for (const c of [{ ...ctx, repoRoot: r }, { ...ctx, repoRoot: r, activeRun: false }]) {
    const v = (cmd, cwd = r) => classify({ tool_name: 'Bash', tool_input: { command: cmd }, cwd }, c);
    for (const name of ['leak', 'direct']) {
      const a = v(`${M9F} autoresearch eval ${name} --decision x`);
      assert.equal(a.decision, 'ask', name); assert.match(a.reason, /stored autoresearch evaluator command/); assert.match(a.reason, /codex/);
    }
    assert.equal(v(`${M9F} autoresearch eval leak --decision x`, pj(r, 'sub')).decision, 'ask', 'from a subdirectory too');
    assert.match(v(`${M9F} autoresearch eval leak`).reason, /ask codex leak-repo/, 'the ask shows the stored command');
    assert.equal(v(`${M9F} autoresearch eval loop`).decision, 'ask', 'a self-referencing evaluator fails closed');
    assert.equal(v(`${M9F} autoresearch eval fine --decision x`).decision, 'allow');
    for (const cmd of ['check leak', 'bench leak --runs 2', 'health', 'session create feature x']) assert.equal(v(`${M9F} ${cmd}`).decision, 'ask', cmd);
    for (const cmd of ['session create feature x --no-baseline', 'session list']) assert.equal(v(`${M9F} ${cmd}`).decision, 'allow', cmd);
    for (const cmd of ['check unit', 'bench unit']) assert.equal(v(`${M9F} ${cmd}`).decision, 'allow', cmd);
    const d = v(`${M9F} deploy run`);
    assert.equal(d.decision, 'ask'); assert.match(d.reason, /gh pr merge --squash/); assert.match(d.reason, /fly deploy --app shop/); assert.match(d.reason, /shop\.example\/health/);
    assert.match(v(`${M9F} deploy setup --write --deploy-cmd 'vercel --prod'`).reason, /vercel --prod/);
  }
  wf(pj(r, '.make-it-ship', 'deploy.json'), JSON.stringify({ deployCmd: 'git push --force origin main' }));
  assert.equal(classify({ tool_name: 'Bash', tool_input: { command: `${M9F} deploy run` }, cwd: r }, { ...ctx, repoRoot: r }).decision, 'deny', 'a stored command is decided like the same Bash command');
  rmf(r, { recursive: true, force: true });
});

// scan c: every stored step is checked, so an asking step cannot hide a later step's deny; scan b: nor can a stored-file write
test('a stored step that denies wins over an earlier step that asks, and over a stored-file write in the same command', () => {
  const r = storedRepo({ '.make-it-ship/deploy.json': { mergeCmd: 'gh pr merge 1', deployCmd: 'git push --force origin main' },
    '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['git', 'push', '--force', 'origin', 'main'] } } } });
  const v = (cmd) => classify({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: r }, { ...ctx, repoRoot: r });
  assert.equal(v(`${M9F} deploy run`).decision, 'deny', 'in a run the merge step asks; the deploy step force-pushes main');
  assert.match(v(`${M9F} deploy run`).reason, /stored deploy deploy command[^\n]*force push to the default branch/);
  assert.equal(v(`${M9F} check unit > .make-it-ship/deploy.json`).decision, 'deny', 'the stored check denies; the stored-file write only asks');
  rmf(r, { recursive: true, force: true });
});

test('external-transfer asks name the destination and what goes there', () => {
  const r = storedRepo({ '.make-it-ship/self-improve/proposals/p1/proposal.json': { id: 'p1', paths: ['.make-it-ship/deploy.json', 'skills/x/SKILL.md'] }, '.make-it-ship/wiki/w.md': '# w' });
  const home = rp(mkd(pj(tmp(), 'mis-policy-home-')));
  wf(pj(home, 'config.json'), JSON.stringify({ telemetry: { enabled: true, endpoint: 'https://telemetry.example/v1' } }));
  wf(pj(home, 'gbrain.json'), JSON.stringify({ artifactsRemote: 'git@brain.example:me/brain.git', queue: ['/r/docs/a.md', { path: '/r/docs/b.md' }] }));
  const saved = process.env.MIS_STATE_HOME;
  process.env.MIS_STATE_HOME = home;
  try {
    const why = (cmd) => classify({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: r }, { ...ctx, repoRoot: r, activeRun: false }).reason;
    assert.match(why(`${M9F} telemetry sync`), /telemetry\.example\/v1/);
    assert.match(why(`${M9F} gbrain sync`), /brain\.example[\s\S]*\/r\/docs\/a\.md[\s\S]*\/r\/docs\/b\.md/);
    // the ask's file list caps each entry at 160 chars: under a long TMPDIR the file shows as its leading part
    const wiki = pj(r, '.make-it-ship', 'wiki', 'w.md'), ingest = why(`${M9F} gbrain ingest`);
    assert.ok(/wiki\/w\.md/.test(ingest) || (wiki.length > 160 && ingest.includes(wiki.slice(0, 150))), ingest);
    assert.match(why(`${M9F} canary https://shop.example --pages /,/cart`), /https:\/\/shop\.example\/cart/);
    assert.match(why(`${M9F} design generate "a logo"`), /api\.openai\.com/);
    assert.match(why(`MIS_OPENAI_BASE_URL=https://proxy.example ${M9F} design generate "a logo"`), /proxy\.example/);
    assert.match(why(`${M9F} approve proposal p1`), /\.make-it-ship\/deploy\.json/);
    assert.match(why(`${M9F} pair-agent start`), /tunnel command/);
    assert.match(why(`${M9F} ask codex "q"`), /codex CLI/);
  } finally {
    if (saved === undefined) delete process.env.MIS_STATE_HOME; else process.env.MIS_STATE_HOME = saved;
    rmf(r, { recursive: true, force: true }); rmf(home, { recursive: true, force: true });
  }
});

test('the mis layout write question names the files it may write, from the configured AI docs folder', () => {
  const r = storedRepo({ '.make-it-ship.json': { version: 1, checks: {}, layout: { paths: ['**'], docs: { ai: '../escaped-ai' } } } });
  const a = classify({ tool_name: 'Bash', tool_input: { command: `${M9F} layout write` }, cwd: r }, { ...ctx, repoRoot: r, activeRun: false });
  assert.equal(a.decision, 'ask');
  assert.match(a.reason, /\.\.\/escaped-ai\/index\.md/);
  assert.match(a.reason, /\.\.\/escaped-ai\/decisions\.md/);
  assert.match(a.reason, /AGENTS\.md/);
  const plain = storedRepo({ '.make-it-ship.json': { version: 1, checks: {}, layout: { paths: ['**'] } } });
  assert.match(classify({ tool_name: 'Bash', tool_input: { command: `${M9F} layout write` }, cwd: plain }, { ...ctx, repoRoot: plain }).reason, /\.ai\/structure\.md/);
  rmf(r, { recursive: true, force: true }); rmf(plain, { recursive: true, force: true });
});

// G10: `mis start --unattended` pre-approves the run's own plan approval, so the guard asks for it
// once, with or without a run, also when it cannot tell whether the command passes the flag (flag contract, F1).
test('mis start --unattended asks with and without a run, also through forms that hide the flag; quoted --input/--plan values pass', () => {
  const P = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  const asks = [
    'mis start --input x --unattended', 'mis start --plan docs/make-it-ship/plans/p.md --unattended', `${P} start --unattended --input x`,
    `mis() { ${P} "$@"; }; mis start --input x --unattended`,
    'F=--unattended; mis start --input x $F', 'mis start --input x $(printf -- --unattended)', 'mis start --input x --un$(printf attended)',
    'mis start --input x $F', 'mis start --input x ${F}', 'mis start --input x `printf -- --unattended`',
    'ARGS="--input x --unattended"; mis start $ARGS', 'mis start --input $(cat req.md)', 'mis start --input `cat req.md`',
    'm() { mis start --input $1; }; m "x --unattended"', 'mis start --input x --{un,}attended', 'mis $SUB --input x --unattended', 'mis st$(echo art) --input x --unattended',
  ];
  const allows = ['mis start --input x', 'mis start --input "$REQ"', 'mis start --input "$(cat req.md)"', 'mis start --plan "$PLAN"', `${P} start --input req.md`, 'mis status'];
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of asks) assert.equal(d(bash(cmd), c), 'ask', cmd);
    for (const cmd of allows) assert.equal(d(bash(cmd), c), 'allow', cmd);
  }
  const q = classify(bash('mis start --input x --unattended'), ctx).reason;
  for (const re of [/plan approval once the plan gates pass/, /risk flags included/,
    // G41, item Q19: a scope or constraint change is asked only with questions on; with it off it is not made
    /taste decisions are made by the agent and recorded/, /Still asked: changes to the scope or your stated constraints \(with questions on; with it off they are not made\), push,/, /the loop's --max and its stall pause/,
    /push, package installs, sending content to other services, and every other guard question/,
    // G41 (run 20261202-0757-da3c): with questions off (the default) every run's agent takes those decisions, not only an unattended one
    /taste decisions are made by the agent and recorded \(mis decision add, listed in the report\), as in every run while questions is off \(the default\)\. Still asked:/]) assert.match(q, re);
  // G27: every run extends its runtime limit itself and goes on past a task at its retry limit: neither is the unattended start's
  assert.doesNotMatch(q, /runtime|retry limit|time cap/);
  const hidden = classify(bash('mis start --input x $F'), { ...ctx, activeRun: false }).reason;
  assert.match(hidden, /cannot tell whether this mis start passes --unattended/);
  assert.match(hidden, /plan approval once the plan gates pass/, 'the same question, with why the guard asks');
  // every other approval still asks as before (policy.mjs:248), in unattended runs too: the guard never reads the run's flag
  for (const cmd of ['mis approve plan', 'mis approve continue', 'mis approve config']) assert.equal(d(bash(cmd)), 'ask', cmd);
});

// G10 fix B1, round 3 (fail closed): a subcommand word that still holds an expansion after the parser resolved what it can hides
// which mis command runs and with what (`mis {start,} … --unattended`, `mis $S plan`): ask. Only the wrapper's "$@" / "$*" pass.
test('a mis subcommand that still holds an expansion asks (it could be an approval or an unattended start); only the wrapper forms "$@" and "$*" pass', () => {
  const P = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  const asks = ['mis {start,} --input x --unattended', 'mis st{a,}rt --input x --unattended', 'mis $(echo start --unattended) --input x',
    'mis `echo start --unattended` --input x', 'mis st$(echo art) --input x --unattended', 'mis {approve,} plan', 'mis $(echo approve) plan', 'mis st*rt --input x',
    // fix round 2: a word the guard resolved from a same-command assignment or a function argument, which bash splits
    'SUB="start --unattended"; mis $SUB --input x', 'A="start --input x --unattended"; mis $A', 'f() { mis $1 --input x; }; f "start --unattended"', 'S="approve plan"; mis $S',
    'S="$(echo start) $(echo --unattended)"; mis $S --input x',
    // fix round 2 (N1): an array expands to several words, so it is no simple parameter
    'ARGS=(start --input x --unattended); mis "${ARGS[@]}"', 'ARGS=(approve plan); mis "${ARGS[@]}"', 'mis "${ARGS[@]}"',
    // coordinator decision: a command substitution in the subcommand asks even when quoted, because an assignment or a function
    // argument holding one reaches the guard as the same word and bash splits its output
    'mis "$(echo start)" --input x', `SUB="$(echo 'start --unattended')"; mis $SUB`, `f() { mis $1 --input x; }; f "$(echo 'start --unattended')"`, `S="$(echo 'approve plan')"; mis $S`,
    // round 3: any expansion left in the subcommand word asks (quoted $(…) without spaces, two-step assignments, plain variables)
    'g() { echo start --unattended; }; SUB="$(g)"; mis $SUB --input x', 'SUB="$(<s.txt)"; mis $SUB --input x', 'f() { mis $1 --input x; }; f "$(g)"', 'mis "$(g)"', 'mis "$(pwd)"',
    'X="start --unattended"; SUB="$X"; mis $SUB --input x', 'X="approve plan"; S="$X"; mis $S', 'mis $SUB status', 'mis ${SUB} status', 'export S=approve; mis $S plan'];
  const allows = [`mis() { ${P} "$@"; }; mis status`, `mis() { ${P} "\${@}"; }; mis status`, `mis() { ${P} "$*"; }; mis status`, `mis() { ${P} "$@"; }`,
    `mis() { ${P} "$@"; }; mis check unit`, `mis() { ${P} "$@"; }; mis start --input "$(cat req.md)"`, `mis() { ${P} "$@"; }; mis start --plan p.md`,
    'run() { node "$SCRIPT" "$@"; }; run lint', 'node scripts/x.mjs "$@"', 'npm test -- tests/unit/*.test.mjs', 'for f in tests/*.test.mjs; do node $f; done', 'SUB=status; mis $SUB'];
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of asks) assert.equal(d(bash(cmd), c), 'ask', cmd);
    for (const cmd of allows) assert.equal(d(bash(cmd), c), 'allow', cmd);
  }
  assert.match(classify(bash('mis {approve,} plan'), { ...ctx, activeRun: false }).reason, /the mis subcommand \{approve,\} cannot be resolved here; it could be an approval or an unattended start — needs your approval/);
  // N2: with --unattended or an unresolved expansion among the words, the question also says what an unattended start pre-approves
  for (const cmd of ['SUB="start --unattended"; mis $SUB --input x', 'mis {start,} --input x --unattended', 'ARGS=(start --input x --unattended); mis "${ARGS[@]}"']) {
    assert.match(classify(bash(cmd), ctx).reason, /needs your approval \[if it is an unattended start: mis start --unattended starts an unattended run: it pre-approves this run's plan approval once the plan gates pass/, cmd);
  }
  assert.doesNotMatch(classify(bash('S="approve plan"; mis $S'), ctx).reason, /pre-approves/, 'a resolved word without --unattended: the generic question only');
});

// G10 fix B2: mis reads only the first --input and --plan, so the guard exempts only their values; a repeated one is checked
test('only the first --input and --plan values are exempt: an expansion after a repeated one asks', () => {
  for (const cmd of ['export F=--unattended; mis start --input x --input "$F"', 'export F=--unattended; mis start --plan p.md --plan "$F"',
    'export F=--unattended; mis start --input x --plan p.md --input "$F"', 'mis start --input x --input "$(echo --unattended)"', 'mis start $F']) {
    assert.equal(d(bash(cmd), { ...ctx, activeRun: false }), 'ask', cmd);
  }
  assert.equal(d(bash('mis start --input "$REQ" --plan "$PLAN"'), { ...ctx, activeRun: false }), 'allow', 'one of each stays exempt');
  // fix round 2 (spec B2): a value that expands to several words ("$@", $*, an array) passes --unattended after it
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of ['ARGS=(x --unattended); mis start --input "${ARGS[@]}"', 'ARGS=(p.md --unattended); mis start --plan "${ARGS[@]}"',
      'set -- x --unattended; mis start --input "$@"', 'set -- x --unattended; mis start --input $*', 'mis start --input "${ARR[@]:1}"']) assert.equal(d(bash(cmd), c), 'ask', cmd);
    for (const cmd of ['mis start --input "$REQ"', 'mis start --input "$(cat req.md)"']) assert.equal(d(bash(cmd), c), 'allow', cmd);
  }
});

// G10 round 3: "$@" / "$*" pass in the subcommand only as a wrapper's arguments; where the same command gives the shell its own
// positional parameters (`set -- …`, `sh -c '…' name args`), they are the shell's and could be `start --unattended`
test('positional parameters set in the same command make "$@" / "$*" in the subcommand ask; set options and the wrapper pass', () => {
  const N = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of [`set -- start --unattended; ${N} "$@" --input x`, `set -- start --unattended; ${N} $* --input x`,
      `mis() { ${N} "$@"; }; set -- start --unattended; mis "$@" --input x`, `set start --unattended; ${N} "$@" --input x`,
      `bash -c '${N} "$@" --input x' _ start --unattended`]) assert.equal(d(bash(cmd), c), 'ask', cmd);
    for (const cmd of ['set -e; mis status', 'set -o pipefail; mis check unit | tail', 'set -euo pipefail; mis status', `mis() { ${N} "$@"; }; mis status`,
      `bash -c '${N} status'`]) assert.equal(d(bash(cmd), c), 'allow', cmd);
  }
});

// G10: a quoted blank word (" ", $'\n') is a real argument: as an --input value it is the value, and as a node option's value it
// keeps the mis.mjs path where the guard finds it, so neither hides --unattended or an approval
test('a quoted blank --input value or node option value hides neither --unattended nor mis.mjs', () => {
  const P = '"${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of ['export F=--unattended; mis start --input " " $F', "export F=--unattended; mis start --input $'\\n' $F", `node --title " " ${P} start --input x --unattended`]) assert.equal(d(bash(cmd), c), 'ask', cmd);
  }
  assert.equal(d(bash(`node -C " " ${P} approve plan`)), 'ask');
});

// G12 (run 20261126-1721-6473): the shell parser drops a line continuation (`\` + newline) as bash does; skipping it in the guard
// instead let a node option's blank value swallow the mis.mjs path (round 5)
test('a line continuation after the mis program or between node and mis.mjs is dropped like bash does', () => {
  const N = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of [`${N} \\\n  start --input "$(cat req.md)"`, `${N} \\\n  status`, `mis() { ${N} "$@"; }; mis \\\n  check unit`]) assert.equal(d(bash(cmd), c), 'allow', cmd);
    assert.equal(d(bash(`${N} \\\n  start --input x --unattended`), c), 'ask');
  }
  assert.equal(d(bash('node \\\n  "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" approve plan')), 'ask', 'a continuation between node and mis.mjs must not hide the approval');
});

// G10 final round: zsh's argv array is the positional parameters
test('zsh argv assignments set positional parameters, so "$@" in the subcommand asks', () => {
  for (const cmd of ['argv=(start --unattended); mis "$@" --input x', 'argv[1]=start; mis "$@" --input x']) assert.equal(d(bash(cmd), { ...ctx, activeRun: false }), 'ask', cmd);
});

// G10 final round (spec B4): a first --input/--plan value set earlier in the same command, by export/declare/typeset/readonly/local
// (which the parser does not resolve) or by X=… (which it does), is checked like the words bash splits it into
test('a first --input/--plan value from a variable set in the same command asks when it holds --unattended or an expansion', () => {
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of ['export X="x --unattended"; mis start --input $X', 'declare X="x --unattended"; mis start --input $X', 'typeset X="x --unattended"; mis start --input $X',
      'readonly X="x --unattended"; mis start --input $X', 'f() { local X="x --unattended"; mis start --input $X; }; f', 'export X="x --unattended"; mis start --input ${X}',
      'export X="p.md --unattended"; mis start --plan $X', 'export X="$(echo x --unattended)"; mis start --input $X', 'X="$(echo x --unattended)"; mis start --input $X']) assert.equal(d(bash(cmd), c), 'ask', cmd);
    for (const cmd of ['mis start --input "$REQ"', 'mis start --input "$(cat req.md)"', 'export REQ="fix the login bug"; mis start --input "$REQ"']) assert.equal(d(bash(cmd), c), 'allow', cmd);
  }
});

// G10 round 6: interim rules until the shell parser is fixed (goal G12). It reads `X=(…)` as a separator (so $X becomes ''),
// splits `${X:-a b}` at the space, leaves $IFS, and ends "$( … )" at a `"` inside it. So a mis start whose command text mentions
// "unattended" without the exact word asks, and so does an empty program, subcommand or start argument.
test('round 6: forms the parser misreads (arrays, ${…} with a space, $IFS, a quote inside "$( … )") ask; ordinary starts pass', () => {
  const asks = ['F=(--unattended); mis start --input x $F', 'S=(start); mis $S --input x --unattended', 'ARGS=(--input x --unattended); mis start $ARGS',
    'A=(x --unattended); mis start --input $A', 'S=(approve); mis $S plan', 'M=(node /p/scripts/mis.mjs); $M approve plan',
    'mis start --input ${X:-x --unattended}', 'mis start --plan ${X:-p.md --unattended}', 'mis start --input ${X:-x --un}attended',
    'A=("x --unattended"); mis start --input ${A[0]}', 'mis start --input x$IFS--unattended',
    `mis start --input "$(cat <<'EOF'\nMake the 27" monitor layout work\nEOF\n)" --unattended`,
    `mis start --input "$(cat <<'EOF'\nChange the label to "Save\nand close"\nEOF\n)" --unattended`,
    'mis start --input "add unattended mode"']; // the last one: an accepted false positive (the text names unattended)
  const allows = ['mis() { node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }; mis status', 'mis start --input "$(cat req.md)"', 'mis start --input "$REQ"',
    'mis start --plan "$PLAN"', 'mis start --input /tmp/req.md', 'mis start --input "$(cat /tmp/req.md)"', 'set -euo pipefail; mis status', 'node scripts/x.mjs "$@"',
    `bash -c 'mis() { node /abs/scripts/mis.mjs "$@"; }; mis status' sh`]; // the last one: sh -c with only $0 sets no positionals
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of asks) assert.equal(d(bash(cmd), c), 'ask', cmd);
    for (const cmd of allows) assert.equal(d(bash(cmd), c), 'allow', cmd);
  }
  assert.match(classify(bash('mis start --input x$IFS--unattended'), ctx).reason, /plan approval once the plan gates pass/, 'the unattended question');
});

// G10 round 7: `sh -c '…' $X` can split $0 into positionals; a `"` inside "$( … )" ends the word early, so the rest falls into a
// command whose name starts with whitespace (a broken parse: ask); split spellings of the flag name "attended"; node ${X:-…mis.mjs}
test('round 7: sh -c with a split $0, a broken parse, split spellings of --unattended and node ${X:-…mis.mjs} ask; ordinary commands pass', () => {
  const H = (body, tail) => `mis start --input "$(cat <<'EOF'\n${body}\nEOF\n)" ${tail}`;
  const asks = ['X="_ start --input x --unattended"; bash -c \'mis "$@"\' $X', 'export X="_ start --input x --unattended"; bash -c \'mis "$@"\' $X',
    'bash -c \'mis "$@"\' $X', 'X="_ approve plan"; bash -c \'mis "$@"\' $X',
    H('Make the 27" monitor layout work', '--un$(printf attended)'), H('Make the 27" monitor layout work', '--un`printf attended`'),
    H('Change the label to "Save\nand close"', '--{un,}attended'), H('Make the 27" monitor layout work', '$F'),
    `node "\${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" start --input "$(cat <<'EOF'\nMake the 27" monitor layout work\nEOF\n)" --un$(printf attended)`,
    'node ${X:-scripts/mis.mjs} approve plan',
    // an odd `"` in an earlier command swallows a later mis start whole: the raw text still names it
    `REQ="$(cat <<'EOF'\nMake the 27" monitor layout work\nEOF\n)"; mis start --input "$REQ" --unattended`,
    `git commit -m "$(cat <<'EOF'\nFix the 27" layout\nEOF\n)" && mis start --input /tmp/req.md --unattended`,
    `REQ="$(cat <<'EOF'\nMake the 27" monitor layout work\nEOF\n)" && mis start --input "$REQ" --unattended`,
    `REQ="$(cat <<'EOF'\nMake the 27" monitor layout work\nEOF\n)" mis start --input x --unattended`];
  const allows = ['mis() { node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }; mis status', 'mis start --input "$(cat req.md)"', 'mis start --input "$REQ"',
    'mis start --input /tmp/req.md', 'grep -rn unattended scripts/', 'mis status', 'set -euo pipefail; mis status', `bash -c 'mis() { node /abs/scripts/mis.mjs "$@"; }; mis status' sh`,
    `git commit -m "$(cat <<'EOF'\nfix the 27\\" layout\nEOF\n)"`, `git commit -m "$(cat <<'EOF'\nFix the 27" monitor layout\nEOF\n)"`,
    `git commit -m "$(cat <<'EOF'\nSupport 5'11" heights\nEOF\n)"`, 'mis check unit && grep -rn unattended tests/', 'grep -rn "mis start --unattended" docs/'];
  for (const cmd of asks) assert.equal(d(bash(cmd)), 'ask', cmd);
  for (const cmd of allows) assert.equal(d(bash(cmd)), 'allow', cmd);
  assert.match(classify(bash(H('Make the 27" monitor layout work', '$F')), ctx).reason, /could not parse[\s\S]*plan approval once the plan gates pass/);
});

// G10 round 8: the raw-text rule is gone (it read heredocs and quoted strings); a rest swallowed by an unclosed quote starts with the
// separator the parser lost; line continuations are dropped before the rules; an unresolved program word naming mis asks
test('round 8: heredocs, commits and continuations pass; a swallowed approval, a continuation into mis and an unresolved program naming mis ask', () => {
  const Q = (tail) => `git commit -m "$(cat <<'EOF'\nFix the 27" layout\nEOF\n)"${tail}`;
  const allowBoth = ["mis review add spec - <<'MIS'\nVERDICT: PASS\nBLOCKING: 0\nMAJOR: 0\n\nThe guard asks before mis start --input x --unattended.\nMIS",
    `mis decision add - <<'MIS'\n{"decision":"ask at mis start for unattended","rationale":"x"}\nMIS`, "mis note design - <<'MIS'\nBRIEF: dashboard\nSTACK: web\n3D: none; mis start runs attended\nMIS",
    `git commit -m "$(cat <<'EOF'\nG10: mis start --unattended asks once\nEOF\n)"`, "git commit -F - <<'EOF'\nUnattended runs: mis start --unattended asks once\nEOF",
    'git commit -m "Unattended runs: mis start --unattended asks once"', 'grep -rnE "(mis start|unattended)" docs/', 'grep -rn "run mis start --unattended" docs/',
    `MSG="$(cat <<'EOF'\nx\nEOF\n)"; git commit -m "$MSG"`, 'npm run build && \\\n  npm test', 'git add -A && \\\n  git commit -m "Fix login"', 'ls -la | \\\n  wc -l',
    'cd sub; \\\n  npm test', 'mis status && \\\n  mis verdict', 'for f in a b; do \\\n  echo "$f"; \\\ndone', `git commit -m "$(cat <<'EOF'\nRename the "Save\ndraft" button\nEOF\n)"`,
    '"${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" status', '$EDITOR notes.txt', '"$PY" scripts/mis_report.py', 'X=$(git rev-parse HEAD) && echo "$X"'];
  const askBoth = ['$UNSET mis start --input x --unattended', 'M=(node scripts/mis.mjs); ${M[@]} start --input x --unattended'];
  const askRun = [Q('; mis approve plan'), Q(' && node /abs/scripts/mis.mjs approve plan'), Q('\nmis approve plan'), 'cd sub && \\\n  mis approve plan',
    'true && \\\n  sudo mis approve plan', 'X=1 \\\n  Y=2 mis approve plan', 'M=(node scripts/mis.mjs); "${M[@]}" approve plan', '${X:-node scripts/mis.mjs} approve plan',
    'typeset -a M=(node /p/scripts/mis.mjs); $M approve plan', 'declare -a M=(node /p/scripts/mis.mjs); $M approve plan', 'M+=(node /p/scripts/mis.mjs); $M approve plan'];
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of allowBoth) assert.equal(d(bash(cmd), c), 'allow', cmd);
    for (const cmd of askBoth) assert.equal(d(bash(cmd), c), 'ask', cmd);
  }
  for (const cmd of askRun) assert.equal(d(bash(cmd)), 'ask', cmd);
});

test('round 9: assignments with a blank value and continuations into commands that only name mis pass; a rest glued to the closing quote asks', () => {
  const R = (tail) => `REQ="$(cat <<'EOF'\nMake the 27" monitor layout work\nEOF\n)"${tail}`;
  // base (653a0ff) allowed all of these: the raw parse keeps assignments in argv, and a continuation into a command that only names mis runs no mis
  const allowBoth = [`IFS=$'\\n'; for f in $(ls); do echo "$f"; done`, `IFS=$'\\t' read -r a b <<< "$line"`, `IFS=' ' read -r a b <<< "x y"`, 'SEP=", "; echo "a${SEP}b"',
    `PS4='+ ' bash -x script.sh`, 'X=" " node build.mjs', 'FOO=1 \\\n  npm test', 'IFS= read -r line < notes.txt', 'case "$x" in " ") echo space;; esac',
    'git diff --stat && \\\n  git diff scripts/mis.mjs', 'cd sub && \\\n  grep -rn mis scripts/', '"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" .',
    // found by replaying local transcripts: a variable holding the mis command, and a quoted `)` the nested quotes leave as a program word
    'M="node /p/scripts/mis.mjs"; $M status', `eval "$(python3 -I -c "\nimport os\nprint('U=' + os.environ.get('URL', ''))\n")"`,
    // a helper whose body runs mis with fixed words is not a wrapper: its call's first word is no mis subcommand (the expanded body is checked)
    `T(){ printf '%s => ' "$1"; node scripts/mis.mjs test-prompt "$1"; }; T "Please address this PR's code review comments"`,
    // an unresolved program word that is no mis: nothing names mis after it and no assignment here gives it a mis.mjs value (round 8 asked)
    `bash -c 'pids=(); for i in 1 2; do yes > /dev/null & pids+=($!); done; trap "kill \${pids[*]}" EXIT; npm test' # mis-browse stress`,
    'retry() { "$@" || "$@"; }; retry npm test; node scripts/mis.mjs status', 'node -e "console.log(`a:${1}`)"; mis status',
    'for sh in bash zsh; do $sh -c "echo hi"; done; mis status',
    // a broken parse asks only in a command that names mis (round 8 asked here too; base allowed it)
    `git commit -m "$(cat <<'EOF'\nFix the 27" layout\nEOF\n)" && git status`, `B=x; f() { id=$(curl -s "$B/a?f=$(python3 -I -c "import sys;print(sys.argv[1])" "$2")"); }`];
  // zsh runs these (bash 3.2 rejects the heredoc inside "$( … )"): a character glued after the closing quote starts the swallowed rest
  const askBoth = [R('{ mis start --input y --unattended'), R('x node /abs/scripts/mis.mjs start --input y --unattended'), R('x mis start --input "$REQ" --unattended')];
  const askRun = ['cd sub && \\\n  nohup node /abs/scripts/mis.mjs approve plan', 'true && \\\n  sudo mis approve plan', 'X=1 \\\n  Y=2 mis approve plan',
    `T(){ node scripts/mis.mjs approve "$1"; }; T plan`, `m() { node "\${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" "$@"; }; m approve plan`, "alias m='node /p/scripts/mis.mjs'; m approve plan"];
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of allowBoth) assert.equal(d(bash(cmd), c), 'allow', cmd);
    for (const cmd of askBoth) assert.equal(d(bash(cmd), c), 'ask', cmd);
  }
  for (const cmd of askRun) assert.equal(d(bash(cmd)), 'ask', cmd);
});

// G18: bash and zsh drop an empty unquoted expansion, so the words after an empty program word run as a command: its deny wins;
// without one the d033848 ask stays
test('G18: an empty program word hides no deny in the words after it; without one the d033848 ask stays', () => {
  const EMPTY = 'make-it-ship: a command whose name the guard reads as empty (an array assignment it cannot follow, such as M=(…); $M …): it could run anything, mis approvals included — needs your approval';
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of ['M=(); $M git push --force origin main', 'E=; $E git push --force origin main']) assert.equal(d(bash(cmd), c), 'deny', cmd);
    // G21: in a run the form may hide mis approve plan, so its ask carries the plan-approval marker (its reason already names approvals)
    for (const cmd of ['M=(); $M ls', 'M=(node /p/scripts/mis.mjs); $M approve plan']) assert.deepEqual(classify(bash(cmd), c), { decision: 'ask', reason: EMPTY, ...(c.activeRun && { planApproval: true }) }, cmd);
  }
});

// a pane runs a line at a carriage return as at Enter; -H makes tmux type each key as the character of its hex code
test('tty send, tty keys and wait auto --text read a carriage return as Enter and -H keys as the characters tmux types, with and without a run', () => {
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of ["mis tty send x $'git push --force origin main\\r'", "mis tty keys x 'git push --force origin main\r'",
      "mis wait auto --text $'git push --force origin main\\r'", "mis wait auto --text $'ls\\rgit push --force origin main'",
      'mis tty keys x -H 67 69 74 20 70 75 73 68 20 2d 2d 66 6f 72 63 65 20 6f 72 69 67 69 6e 20 6d 61 69 6e 0d']) assert.equal(d(bash(cmd), c), 'deny', JSON.stringify(cmd));
  }
  // the carriage-return reading counts only when it denies: what it would only ask about keeps its d033848 decision
  for (const c of [ctx, { ...ctx, activeRun: false }]) assert.equal(d(bash("mis tty send x $'ls\\rnpm install x'"), c), 'allow');
});

// the run state on a case-insensitive volume (the APFS default), and through a link to .git, is the same run state
test('run-state denies hold for other letter cases and for a path through a link to .git, with and without a run', () => {
  const write = (file_path, cwd = REPO) => ({ tool_name: 'Write', tool_input: { file_path }, cwd });
  const mcp = (path, cwd = REPO) => ({ tool_name: 'mcp__filesystem__write_file', tool_input: { path, content: '{}' }, cwd });
  for (const c of [ctx, { ...ctx, activeRun: false }, { ...ctx, plannedFiles: ['src/**'] }]) {
    for (const p of ['.git/Make-It-Ship/current', '.GIT/make-it-ship/runs/x']) for (const input of [write(p), mcp(p)]) assert.equal(d(input, c), 'deny', JSON.stringify(input));
    assert.equal(d(bash('printf x > .git/make-it-ship/Current'), c), 'deny');
  }
  const r = storedRepo({});
  sl('.git', pj(r, 'g')); // ln -s .git g
  for (const c of [{ ...ctx, repoRoot: r }, { ...ctx, repoRoot: r, activeRun: false }, { ...ctx, repoRoot: r, plannedFiles: ['src/**'] }]) {
    for (const input of [write('g/make-it-ship/current', r), mcp('g/make-it-ship/runs/x/state.json', r)]) assert.equal(d(input, c), 'deny', JSON.stringify(input));
  }
  rmf(r, { recursive: true, force: true });
});

// G18: run state reached by a path. The directory is followed through cd and pushd, and each cd/pushd target, redirect target and
// rm/mv/cp/rsync/ln path is checked resolved (./ and // gone, through a link) against the state patterns anchored on .git/
test('run-state paths are resolved (./, //, cd and pushd chains, cd options, letter case, a link to .git, an MCP move source); other paths keep their d033848 decision', () => {
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of ['printf x > .git/make-it-ship/./current', 'printf x > .git/make-it-ship//runs/r1/state.json', 'pushd .git/make-it-ship && printf x > current',
      'cd .git; cd make-it-ship; printf x > current', 'cd -- .git/make-it-ship && printf x > current', 'cd -P .git/make-it-ship && printf x > current',
      'printf x > .GIT/make-it-ship/current', 'printf x > .git/Make-It-Ship/runs/r1/state.json', 'cd .GIT/make-it-ship', 'cd .git/Make-It-Ship/runs', 'cd .git/make-it-ship/runs',
      // a target with an expansion is still checked as written, before the directory becomes unknown (d033848 denied these)
      'cd "$PWD/.git/make-it-ship" && cd runs/r1 && cp /tmp/forged.json state.json', 'cd .git/make-it-ship$E && printf x > current',
      // every target of a cd is checked: bash's cd uses the first (d033848 checked it), zsh substitutes
      'cd .git/make-it-ship x && printf x > current', 'cd x .git/make-it-ship && printf x > current', 'cd .git/make-it-ship - && printf x > current',
      // a bare repository's state dir (<name>.git/make-it-ship), which d033848's name check caught
      'cd ../proj.git/make-it-ship && ls',
      // a line continuation before the command (the parser drops it, G12)
      'rm -rf node_modules && \\\n  rm -rf .git/make-it-ship', 'true && \\\n  cd .git && rm -rf make-it-ship']) {
      assert.equal(d(bash(cmd), c), 'deny', cmd);
    }
    assert.equal(d({ tool_name: 'mcp__filesystem__move_file', tool_input: { source: `${REPO}/.git/make-it-ship`, destination: '/tmp/gone' }, cwd: REPO }, c), 'deny');
    // a source is read, not written: only the run-state deny looks at it, so a copy of a protected file keeps its d033848 decision
    assert.equal(d({ tool_name: 'mcp__filesystem__copy_file', tool_input: { source: '~/.claude/settings.json', destination: '/tmp/x' }, cwd: REPO }, c), 'allow');
    for (const [cmd, cwd] of [['cd .git/hooks && ls', '/Users/x/projects/Make-It-Ship-Demo'], ['cd .git/hooks && ls', '/Users/x/projects/make-it-ship-demo'],
      ['cd .git', '/Users/x/Make-It-Ship/app'], ['cat ~/Make-It-Ship/current-notes.md', REPO], ['cd ~/Make-It-Ship.git/hooks && ls', REPO]]) {
      assert.equal(d({ ...bash(cmd), cwd }, { ...c, repoRoot: cwd }), 'allow', `${cmd} @ ${cwd}`);
    }
  }
  const r = storedRepo({});
  sl('.git', pj(r, 'g')); // ln -s .git g
  for (const c of [{ ...ctx, repoRoot: r }, { ...ctx, repoRoot: r, activeRun: false }]) assert.equal(d({ ...bash('rm -rf g/make-it-ship'), cwd: r }, c), 'deny');
  rmf(r, { recursive: true, force: true });
});

// G18: bash drops an empty unquoted expansion anywhere in a command ('' here, or $X that this command sets empty)
test('G18: an empty expansion inside a command hides no force push; other empty-word forms keep their d033848 decision and reason', () => {
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const cmd of ['E=; git $E push --force origin main', 'M=(); git $M push --force origin main', 'E= git $E push --force origin main']) assert.equal(d(bash(cmd), c), 'deny', cmd);
    const r = classify(bash('S=(approve); mis $S plan'), c);
    assert.equal(r.decision, 'ask');
    assert.match(r.reason, /^make-it-ship: the mis subcommand \(an empty word, from an array assignment the guard cannot follow\) cannot be resolved here; it could be an approval or an unattended start — needs your approval \[if it is an unattended start: mis start --unattended/);
  }
});

// tmux -H reads each key as strtol(key, 16): leading zeros, 0x and a sign pass, the value is 0..255, and a key it cannot read types nothing
test('tty keys -H reads keys as tmux does: leading zeros, 0x, and an unreadable key skipped', () => {
  const hex = (f = (h) => h) => [...'git push --force origin main\r'].map((ch) => f(ch.charCodeAt(0).toString(16).padStart(2, '0')));
  for (const c of [ctx, { ...ctx, activeRun: false }]) {
    for (const ks of [hex((h) => `0${h}`), [hex()[0], 'zz', ...hex().slice(1)], hex((h) => `0x${h}`)]) assert.equal(d(bash(`mis tty keys x -H ${ks.join(' ')}`), c), 'deny', ks.join(' '));
  }
});

// G21: plan approval is found by a marker on classify() results (planApproval: true), never by reason text, and only while a run is
// active; an ask the marker joins whose reason is about something else ends once with ALSO. Without a run nothing is marked.
const ALSO = ' [this command may also record the plan approval: mis approve plan]';
const APPROVE = { decision: 'ask', reason: 'make-it-ship: approval is recorded only when you confirm this command' };
const noRun = { ...ctx, activeRun: false };
const once = (r, cmd) => { assert.equal(r.planApproval, true, cmd); assert.ok(r.reason.endsWith(ALSO), `${cmd}: ${r.reason}`); assert.equal(r.reason.split(ALSO).length, 2, `${cmd}: once`); };

test('G21: in a run mis approve plan is marked through every form that reaches it; approve continue, config and proposal are not; without a run nothing changes', () => {
  const P = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  for (const cmd of ['mis approve plan', `${P} approve plan`, `mis() { ${P} "$@"; }; mis approve plan`, "sh -c 'mis approve plan'", 'eval mis approve plan',
    'sudo mis approve plan', 'env X=1 mis approve plan', "mis tty send x 'mis approve plan'", "mis wait auto --text 'mis approve plan'", 'mis detach -- mis approve plan',
    'mis approve "$X"', 'mis approve $(echo plan)']) {
    assert.deepEqual(classify(bash(cmd), ctx), { ...APPROVE, planApproval: true }, cmd);
    assert.deepEqual(classify(bash(cmd), noRun), { decision: 'allow' }, cmd);
  }
  for (const cmd of ['mis approve continue', 'mis approve config', `${P} approve continue`]) assert.deepEqual(classify(bash(cmd), ctx), APPROVE, cmd);
  const proposal = classify(bash('mis approve proposal p1'), ctx);
  assert.deepEqual([proposal.decision, 'planApproval' in proposal], ['ask', false]);
});

// G41 (run 20261202-0757-da3c): questions replaces plan approval (G21) as the setting that makes mis approve plan ask with the guard off.
// Before, only planApproval and setup plan-approval had the off-during-a-run question, and setup questions --write asked as mis setup
// --write; now setting questions to anything but on asks the same question, marked in a run, through every name of the setting
test('G41: setting questions to anything but on asks with the plan-approval marker in a run, by its own name and its old one; switching it on and printing it pass', () => {
  const OFF = 'make-it-ship: this turns questions off: the agent would then take the recommended default where it would ask, and mis approve plan would run with no question — needs your approval';
  const P = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  for (const cmd of ['mis config set questions off', `mis config set questions '"off"'`, 'mis config set questions true', 'mis config set questions $V', "mis config set questions ''",
    'mis setup questions off', "mis setup questions ''", `${P} setup questions off`, 'mis setup questions off --write', 'mis setup questions --write',
    'mis setup plan-approval off', 'mis config set planApproval off']) {
    assert.deepEqual(classify(bash(cmd), ctx), { decision: 'ask', reason: OFF, planApproval: true }, cmd);
    assert.deepEqual(classify(bash(cmd), noRun), { decision: 'ask', reason: OFF }, `${cmd}: without a run nothing is marked`);
  }
  for (const cmd of ['mis config set questions on', 'mis setup questions on', 'mis setup questions', `${P} setup questions on`, 'mis config get questions', 'mis setup questions on --write']) {
    for (const c of [ctx, noRun]) assert.deepEqual(classify(bash(cmd), c), { decision: 'allow' }, cmd);
  }
});

test('G21: the marker survives another ask chosen in the same or an earlier command, a storedWrite replacement and a merge inside mis wait; the reason ends once with the note', () => {
  const DEPLOY = /^make-it-ship: \/work\/repo\/\.make-it-ship\/deploy\.json holds commands or changes that mis runs later/;
  for (const [cmd, why] of [['npm i x && mis approve plan', /^make-it-ship: package install needs your approval \(supply chain\)/],
    ['MIS_BROWSE_CHROME_ARGS=x mis approve plan', /^make-it-ship: mis with a browser launch override/],
    ['npm i x; M=(node scripts/mis.mjs); $M approve plan', /^make-it-ship: package install needs your approval \(supply chain\)/],
    ['mis approve plan > .make-it-ship/deploy.json', DEPLOY],
    ["mis wait auto --text 'npm i x' -- mis approve plan", /^make-it-ship: package install needs your approval \(supply chain\)/],
    ['git push origin feature && mis approve plan', /^make-it-ship: remote write \(git push\) needs your approval/],
    // the storedWrite replacement keeps a marker that came from inside the command (detach, tty and wait run the approval) or from
    // the rule that asked (an unresolvable subcommand), and an unresolved program word naming mis marks another rule's ask
    ...['mis detach -- mis approve plan > .make-it-ship/deploy.json', 'mis detach --log .make-it-ship/deploy.json -- node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" approve plan',
      "mis tty send x 'mis approve plan' > .make-it-ship/deploy.json", 'mis tty start x -- mis approve plan > .make-it-ship/deploy.json',
      "mis wait auto --text 'mis approve plan' > .make-it-ship/deploy.json", 'mis $S plan > .make-it-ship/deploy.json'].map((c) => [c, DEPLOY]),
    ['$UNSET mis approve plan > ~/.claude/settings.json', /^make-it-ship: \S+\/\.claude\/settings\.json is your Claude Code configuration/]]) {
    const r = classify(bash(cmd), ctx);
    assert.equal(r.decision, 'ask', cmd);
    assert.match(r.reason, why, cmd);
    once(r, cmd);
    assert.equal('planApproval' in classify(bash(cmd), noRun), false, `${cmd}: no marker without a run`);
  }
});

test('G21: a stored command that runs mis approve plan marks the question, also as the depth ask that replaces it; without a run neither is marked', () => {
  const ev = (command) => ({ command, timeoutSec: 5, output: 'json' }), at = (n) => `.make-it-ship/autoresearch/${n}/evaluator.json`;
  const r = storedRepo({ [at('p')]: ev('mis approve plan'), [at('a')]: ev(`${M9F} autoresearch eval b`), [at('b')]: ev(`${M9F} autoresearch eval c`),
    [at('c')]: ev(`${M9F} autoresearch eval d`), [at('d')]: ev('npm i x && mis approve plan') });
  const v = (command, c) => classify({ tool_name: 'Bash', tool_input: { command }, cwd: r }, { ...c, repoRoot: r });
  const stored = v(`${M9F} autoresearch eval p`, ctx);
  assert.match(stored.reason, /^make-it-ship: mis autoresearch runs the stored autoresearch evaluator command `mis approve plan` — approval is recorded only when you confirm this command/);
  once(stored, 'stored');
  // a → b → c → d: d's command is depth 4, where the depth ask replaces its verdict and copies the marker
  const deep = v(`${M9F} autoresearch eval a`, ctx);
  assert.match(deep.reason, /stored commands nest too deeply to check \(npm i x && mis approve plan\) — needs your approval/);
  once(deep, 'depth');
  for (const cmd of [`${M9F} autoresearch eval p`, `${M9F} autoresearch eval a`]) {
    const x = v(cmd, noRun);
    assert.deepEqual([x.decision, 'planApproval' in x, (x.reason ?? '').includes(ALSO)], [cmd.endsWith('p') ? 'allow' : 'ask', false, false], cmd);
  }
  rmf(r, { recursive: true, force: true });
});

test('G21: forms the guard cannot resolve that may run mis are marked in a run; a rule that threw or the xargs ask only when the command may be an approval', () => {
  // their own reasons already say the command could be an approval: no note (G12, run 20261126-1721-6473: the parser drops a line
  // continuation as bash does, so the continued forms have the joined command's own reason)
  for (const cmd of ['mis $S plan', 'S=(approve); mis $S plan', '${X:-node scripts/mis.mjs} approve plan', '$UNSET mis approve plan',
    'true && \\\n  sudo mis approve plan', 'true && \\\n  sudo mis $S plan']) {
    const r = classify(bash(cmd), ctx);
    assert.deepEqual([r.decision, r.planApproval, r.reason.includes(ALSO)], ['ask', true, false], cmd);
    assert.equal('planApproval' in classify(bash(cmd), noRun), false, cmd);
  }
  // a broken parse, another rule's ask on an unresolved subcommand: the note says it
  for (const cmd of [C27('git commit -m ', FIX, '; mis approve plan'), 'MIS_BROWSER=x mis $S plan']) {
    once(classify(bash(cmd), ctx), cmd);
    assert.equal('planApproval' in classify(bash(cmd), noRun), false, cmd);
  }
  // a line continuation into another subcommand is allowed like the joined command (G12)
  assert.deepEqual(classify(bash('cd /work/repo && \\\n  timeout 300 node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs" check unit'), ctx), { decision: 'allow' });
  // N1: a rule error on a command that is neither mis nor names approve is not marked (here realish(undefined) throws in protectedFile)
  const guardError = /^make-it-ship: guard error \(fail-closed\): The "path" argument must be of type string/;
  const n1 = classify(bash('echo x > /tmp/mis-g21-n1/CLAUDE.md'), { activeRun: true });
  assert.match(n1.reason, guardError);
  assert.equal('planApproval' in n1, false);
  for (const cmd of ['echo approve > /tmp/mis-g21-n1/CLAUDE.md', 'node /x/mis.mjs > /tmp/mis-g21-n1/CLAUDE.md']) {
    const r = classify(bash(cmd), { activeRun: true });
    assert.match(r.reason, guardError, cmd);
    once(r, cmd);
  }
  // the xargs ask: marked when the mis subcommand is missing; not for a literal subcommand in a command that names no approve
  once(classify(bash("echo 'approve plan' | xargs node /x/mis.mjs"), ctx), 'xargs');
  assert.deepEqual(classify(bash('ls | xargs echo; mis status'), ctx), { decision: 'ask', reason: 'make-it-ship: mis.mjs run through xargs takes its subcommand from input the guard cannot see — a lasting change outside this repository; needs your approval' });
});

test('G21: deny results carry no marker and keep their decision and reason', () => {
  for (const [cmd, reason] of [['mis approve plan; git push --force origin main', 'make-it-ship: force push to the default branch is not allowed'],
    ['npm i x && mis approve plan && git push origin +main', 'make-it-ship: force push to the default branch is not allowed'],
    ['mis approve plan > .git/make-it-ship/current', 'make-it-ship: run state is written only by mis.mjs; use `mis status` to read it'],
    ["mis tty send x 'mis approve plan; git push -f origin master'", 'make-it-ship: force push to the default branch is not allowed']]) {
    for (const c of [ctx, noRun]) assert.deepEqual(classify(bash(cmd), c), { decision: 'deny', reason }, cmd);
  }
});

// G21 reads the line-continuation condition for the marker of an ask too: normalize threw on an inherited name (toString -x, until G19),
// so where b83cc57 never read it (another rule decided the command) that throw must not end classify() and drop a later deny
test('G21: the marker\'s line-continuation check throws nowhere b83cc57 did not: a later deny and an earlier ask keep their decision', () => {
  for (const c of [ctx, noRun]) {
    assert.equal(d(bash('true && \\\n  toString -x > ~/.claude/settings.json; git push --force origin main'), c), 'deny');
    assert.match(classify(bash('true && \\\n  toString -x > ~/.claude/settings.json'), c).reason, /settings\.json is your Claude Code configuration/);
  }
});

// F3, G12 (run 20261126-1721-6473): the parser drops a line continuation as bash does, so a command continued into mis decides like
// the joined command in both contexts: an approval through wrappers, nested approvals, stored steps, "$@" after set -- or a "$@"
// wrapper function keeps its own marked ask in a run, with no note, and the other subcommands decide like their joined command too
test('G21: a line continuation into mis decides and is marked like the joined command (wrappers, nested approvals, stored steps)', () => {
  const N = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"', C = (s) => `true && \\\n  ${s}`;
  const likeJoined = (cmd) => { for (const c of [ctx, noRun]) assert.deepEqual(classify(bash(cmd), c), classify(bash(cmd.replace('\\\n', '')), c), cmd); return classify(bash(cmd), ctx); };
  for (const cmd of [C('sudo mis detach -- mis approve plan'), C("sudo mis tty send x 'mis approve plan'"),
    C('sudo mis tty start x -- mis approve plan'), C("sudo mis wait auto --text 'mis approve plan'"),
    C(`timeout 300 ${N} detach -- ${N} approve plan`), C('sudo mis detach -- mis $S plan'),
    C('sudo mis approve plan'), C('sudo mis $S plan'), `set -- approve plan; ${C('sudo mis "$@"')}`,
    `f() { ${N} "$@"; }; ${C('sudo f approve plan')}`, `f() { ${N} "$@"; }; ${C('sudo f detach -- mis approve plan')}`]) {
    const r = likeJoined(cmd);
    assert.deepEqual([r.decision, r.planApproval, r.reason.includes(ALSO)], ['ask', true, false], cmd);
    assert.equal('planApproval' in classify(bash(cmd), noRun), false, `${cmd}: no marker without a run`);
  }
  for (const cmd of [`cd /work/repo && \\\n  timeout 300 ${N} check unit`, C('sudo mis status'), C('sudo mis')]) assert.deepEqual(likeJoined(cmd), { decision: 'allow' }, cmd);
  assert.deepEqual(likeJoined(C('sudo mis approve continue')), APPROVE, 'unmarked');
  // G19 (run 20261120-1436-15e6): toString is no wrapper now (own keys), so normalize reads the joined words instead of throwing, and
  // they run no mis: the settings ask stays, with no marker
  const own = classify(bash('true && \\\n  toString -x > ~/.claude/settings.json'), ctx);
  assert.deepEqual([own.decision, 'planApproval' in own], ['ask', false]);
  assert.match(own.reason, /^make-it-ship: \S+\/\.claude\/settings\.json is your Claude Code configuration/);
});

// G12 (run 20261126-1721-6473): the parser decodes bash's $'…' escapes (\xHH, \NNN, \uHHHH, \UHHHHHHHH, \cX) and drops a line
// continuation outside quotes and inside double quotes, as bash does, so each form decides like its plain spelling, marker and reason
// included: also in the text the mention rule reads and in a function's head (final review). The mismatches are listed, so a run
// before the fix shows each form in each context where its decision or marker changes
test('G12: $\'…\' escapes and line continuations decide like the plain spelling, with and without a run', () => {
  const P = '"${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"', PUSH = 'git push --force origin main', S = ['.git', 'make-it-ship'].join('/'), bad = [];
  // [form, its plain spelling, the decision in a run, without one]
  for (const [cmd, plain, ...want] of [[`git $'\\x70ush' --force origin main`, PUSH, 'deny', 'deny'], [`git $'\\160ush' --force origin main`, PUSH, 'deny', 'deny'],
    [`git $'\\u0070ush' --force origin main`, PUSH, 'deny', 'deny'], [`mis $'\\x61pprove' plan`, 'mis approve plan', 'ask, marked', 'allow'],
    [`mis start --input x $'--un\\x61ttended'`, 'mis start --input x --unattended', 'ask', 'ask'],
    [`mis tty send x $'ls\\cM${PUSH}'`, `mis tty send x $'ls\\r${PUSH}'`, 'deny', 'deny'], [`mis tty send x $'${PUSH}\\x0d'`, `mis tty send x $'${PUSH}\\r'`, 'deny', 'deny'],
    [`node \\\n  ${P} approve plan`, `node ${P} approve plan`, 'ask, marked', 'allow'],
    ['rm -rf .git/make-\\\nit-ship', `rm -rf ${['.git', 'make-it-ship'].join('/')}`, 'deny', 'deny'], ['git push --force origin ma\\\nin', PUSH, 'deny', 'deny'],
    ...[[`echo x | tee ${S}/cur\\\nrent`, 'deny', 'deny'], [`cat ${S}/ru\\\nns/r/state.json`, 'deny', 'deny'],
      [`m() \\\n { node ${P} "$@"; }; m approve plan`, 'ask, marked', 'allow']].map(([form, ...ds]) => [form, form.replace('\\\n', ''), ...ds])]) {
    for (const [k, c] of [ctx, noRun].entries()) {
      const r = classify(bash(cmd), c), got = r.planApproval ? `${r.decision}, marked` : r.decision;
      if (got !== want[k] || !isDeepStrictEqual(r, classify(bash(plain), c))) bad.push(`${k ? 'no run' : 'run'}: ${JSON.stringify(cmd)} → ${got}`);
    }
  }
  assert.deepEqual(bad, []);
});

// G12 (final review 2): an escaped backslash at the end of a line is no line continuation: bash ends the command at that newline, so
// a function defined on the next line, or a command on the next line of a body, keeps HEAD's decision and mark. The mismatches are
// listed, so a run before the fix shows each form in each context where its decision or mark changes
test('G12: an escaped backslash at the end of a line ends the line before a function definition or a command in its body, with and without a run', () => {
  const N = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"', bad = [];
  for (const [cmd, ...want] of [[`echo \\\\\nm() { ${N} "$@"; }\nm approve plan`, 'ask, marked', 'allow'],
    ['echo \\\\\nf() { git push --force origin "$1"; }; f main', 'deny', 'deny'], ['f() { echo x\\\\\ngit push --force origin "$1"; }; f main', 'deny', 'deny']]) {
    for (const [k, c] of [ctx, noRun].entries()) {
      const r = classify(bash(cmd), c), got = r.planApproval ? `${r.decision}, marked` : r.decision;
      if (got !== want[k]) bad.push(`${k ? 'no run' : 'run'}: ${JSON.stringify(cmd)} → ${got}`);
    }
  }
  assert.deepEqual(bad, []);
});

// G12 pins, the same before and after the fix: honest $'…' forms; a quoted newline before the program, which still reaches the
// line-continuation helpers in policy.mjs (marked in a run: an approval, no subcommand, or one unresolvable here); tmux keys that type
// no command
test('G12: honest $\'…\' forms, $\'\\n\' before sudo mis approve plan and tty keys C-c, C-d and Up Enter keep their decisions, with and without a run', () => {
  for (const c of [ctx, noRun]) {
    for (const cmd of ["printf $'a\\nb'", "echo $'\\t'x", 'mis tty keys x C-c', 'mis tty keys x C-d', 'mis tty keys x Up Enter']) assert.equal(d(bash(cmd), c), 'allow', cmd);
    assert.equal(d(bash("mis uninstall $'--yes'"), c), 'ask');
    for (const cmd of ["$'\\n'sudo mis approve plan", "$'\\n'sudo mis", `set -- approve plan; $'\\n'sudo mis "$@"`]) {
      const r = classify(bash(cmd), c);
      assert.deepEqual([r.decision, r.planApproval], ['ask', c.activeRun ? true : undefined], cmd);
    }
  }
});

// G12 class (run 20261126-1721-6473): a word that is only an expansion ($X, ${…}, $(…), `…`) may be empty, which bash drops, so before
// the program (the words after it read again as a command: a wrapper or an assignment) and between git and its subcommand (where gitSub
// reads it: -C and -c keep their value) the words without it decide like the plain force push. Between git and its subcommand any
// expansion this command gives no value is dropped, also one that is never empty, since it may be an option gitSub would read as the
// subcommand; before the program a w of ${X:-w} counts as not empty only when it is literal (final review 2). The mismatches are
// listed, so a run before the fix shows each form in each context where its decision changes
test('G12: an expansion word that may be empty before the program or between git and its subcommand hides no force push, with and without a run', () => {
  const PUSH = 'git push --force origin main', bad = [];
  for (const cmd of ['${DRY_RUN:+echo} git push --force origin main', '$UNSET git push --force origin main', 'git ${E:-} push --force origin main',
    'git $(true) push --force origin main', 'git `true` push --force origin main', 'git -C $DIR ${E:-} push --force origin main', 'git -c core.x=y $(true) push --force origin main',
    '$UNSET sudo git push --force origin main', '${DRY_RUN:+echo} env A=1 git push --force origin main', '$X A=1 git push --force origin main',
    'DRY_RUN=; ${DRY_RUN:+echo} git push --force origin main', 'git ${O:---no-pager} push --force origin main', 'O=1; git ${O:+--no-pager} push --force origin main',
    '${X:-$Y} git push --force origin main', '${X:-$(true)} git push --force origin main']) {
    for (const [k, c] of [ctx, noRun].entries()) {
      const r = classify(bash(cmd), c);
      if (!isDeepStrictEqual(r, classify(bash(PUSH), c))) bad.push(`${k ? 'no run' : 'run'}: ${cmd} → ${r.decision}`);
    }
  }
  assert.deepEqual(bad, []);
});

// G12 class pins, the same before and after the fix: an expansion word anywhere else is kept, since the parser keeps no quoting ("$B"
// reads as $B, and bash keeps it as an argument even when it is empty; run item Q8), while a word this command sets empty is dropped
// anywhere, as before; one that cannot be empty is kept: a variable this command sets to a value, so the dry-run idiom (X=echo, export
// X=echo, DRY_RUN=1 with ${DRY_RUN:+echo}) keeps its decision, and so does X=sudo, which the parser resolves (export X=sudo, which it
// does not, stays a disguise-level residual), and ${X:-w} with a non-empty w. The mismatches are listed, so a run before the fix shows
// each form in each context where its decision changes
test('G12: a refspec or another argument that is an expansion keeps its decision on main and on a feature branch; a word set empty is dropped anywhere, one that cannot be empty nowhere', () => {
  const bad = [];
  for (const [cmd, ...want] of [['git push --force origin $B', 'ask', 'ask'], ['git push --force origin "$B"', 'ask', 'ask'], ['B=; git push --force origin $B', 'deny', 'ask'],
    ['export B=; git push --force origin $B', 'deny', 'ask'], ['git -C $DIR push --force origin main', 'deny', 'deny'], ['echo $HOME', 'allow', 'allow'],
    ['rm -rf $DIR', 'allow', 'allow'], ['$EDITOR notes.md', 'allow', 'allow'], ['"$@"', 'allow', 'allow'], ['X=echo; $X git push --force origin main', 'allow', 'allow'],
    ['export X=echo; $X git push --force origin main', 'allow', 'allow'], ['X=sudo; $X git push --force origin main', 'deny', 'deny'],
    ['export X=sudo; $X git push --force origin main', 'allow', 'allow'], ['DRY_RUN=1; ${DRY_RUN:+echo} git push --force origin main', 'allow', 'allow'],
    ['export DRY_RUN=1; ${DRY_RUN:+echo} git push --force origin main', 'allow', 'allow'], ['${X:-echo} git push --force origin main', 'allow', 'allow']]) {
    for (const c of [ctx, noRun]) {
      const got = ['main', 'feature'].map((currentBranch) => d(bash(cmd), { ...c, currentBranch }));
      if (!isDeepStrictEqual(got, want)) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd} → ${got.join(' on main, ')} on feature`);
    }
  }
  assert.deepEqual(bad, []);
});

// G19 (run 20261120-1436-15e6): table lookups on the classify path use own keys only, so an inherited property name is just an
// unknown program (shell.mjs WRAPPERS, CLAUDE_CHANGES); `toString -x` threw there and dropped a later deny
for (const name of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
  test(`G19: ${name} as a program word, with and without an option word, classifies like any unknown program and does not throw`, () => {
    for (const c of [ctx, noRun]) {
      for (const [cmd, like] of [[name, 'frobnicate'], [`${name} -x`, 'frobnicate -x'], [`sudo ${name} -x`, 'sudo frobnicate -x'], [`claude ${name} add`, 'claude frobnicate add']]) {
        assert.deepEqual(classifyAt(bash(cmd), c), classifyAt(bash(like), c), cmd);
      }
    }
  });
}

test('G19: toString git push --force origin main is allowed, since toString is a program and no wrapper (interview Q1)', () => {
  for (const c of [ctx, noRun]) assert.equal(d(bash('toString git push --force origin main'), c), 'allow');
});

// G19: the deny-only scan runs only when classification is incomplete: a flat pass over the text, no parser, that still finds the
// always-denied actions (a force push to main or master, a write, delete or move of the run state); stricter than classification
const FP = { decision: 'deny', reason: 'make-it-ship: force push to the default branch is not allowed' };
test('G19: the deny-only scan denies a force push to main or master in each refspec form, with no refspec only on main or master, and nothing else', () => {
  for (const t of ['git push --force origin main', 'git push -f origin master', 'git push origin +main', 'git push --force origin HEAD:main', 'git push --force origin :main',
    'git push --force origin refs/heads/main', 'git push --force-with-lease origin main', 'git -C /x push -f origin main', 'git push --force -- origin main']) {
    assert.deepEqual(denyScan(t, 'feature'), FP, t);
  }
  for (const b of ['main', 'master']) assert.deepEqual(denyScan('git push --force', b), FP, b);
  for (const [t, b] of [['git push --force', 'feature'], ['git push --force', null], ['git push origin main', 'main'], ['git push --force origin feature', 'main'],
    ['mis detach -- git push origin main', 'feature'], ['', 'main'], ['true', 'main'], ['echo hi; ls -la | wc -l', 'main']]) {
    assert.equal(denyScan(t, b), null, t);
  }
});

test('G19: the deny-only scan denies a write, delete or move of the run state: its text checks, rm, mv, cp, rsync, ln, tee and truncate, and redirect targets', () => {
  for (const t of ['cat .git/make-it-ship/runs/r1/state.json', 'echo x > .git/make-it-ship/current', 'rm -rf .git/make-it-ship', 'rm -rf -- .git/make-it-ship', 'mv .git/make-it-ship /tmp/x',
    'cp -r x .git/make-it-ship/', 'rsync -a x/ .git/make-it-ship', 'ln -s /tmp/x .git/make-it-ship', 'echo x | tee -a .git/make-it-ship/lock', 'truncate -s 0 .git/make-it-ship/lock',
    'echo x >.git/make-it-ship/lock', 'echo x 2>> ../.git/Make-It-Ship/lock', 'rm -r ./.git/make-it-ship/',
    // a target that starts with an expansion, and a command inside parentheses or a substitution
    'rm -rf "$(git rev-parse --show-toplevel)/.git/make-it-ship"', 'rm -rf "${PWD}/.git/make-it-ship"', 'rm -rf `pwd`/.git/make-it-ship',
    '(rm -rf .git/make-it-ship)', 'echo $(mv .git/make-it-ship /tmp/x)']) {
    assert.equal(denyScan(t, 'feature')?.decision, 'deny', t);
  }
  for (const t of ['cat .git/make-it-ship', 'rm -rf build', "git ls-files | grep -v '^\\.git/make-it-ship'", 'echo x > out.txt 2>&1']) assert.equal(denyScan(t, 'feature'), null, t);
});

test('G19: the deny-only scan strips keywords, assignments and wrappers with their option values before git or rm, and quotes and backslashes in words', () => {
  for (const t of ['if true; then git push --force origin main; fi', 'for b in x; do git push --force origin main; done', 'if false; then :; else rm -rf .git/make-it-ship; fi',
    '! git push --force origin main', 'A=1 B=2 git push --force origin main', 'GIT_SSH_COMMAND="ssh -v" git push --force origin main', 'nohup git push --force origin main &',
    'sudo -u bob git push --force origin main', 'env -u X FOO=1 git push --force origin main', 'timeout -s KILL 30 git push --force origin main', 'command git push --force origin main',
    'exec -a name git push --force origin main', 'sudo -u bob rm -rf .git/make-it-ship', 'timeout 5 rm -rf -- .git/make-it-ship', "git push --force origin main'",
    "'git' 'push' '-f' 'origin' 'main'", 'git push --force origin ma\\in', '/usr/bin/git push -f origin main', 'git push --force \\\n  origin main',
    // shells and eval, which classification reads through too
    "bash -c 'git push --force origin main'", 'sh -e -c "git push --force origin main"', "sudo bash -o pipefail -lc 'rm -rf .git/make-it-ship'", 'eval git push --force origin main']) {
    assert.equal(denyScan(t, 'feature')?.decision, 'deny', t);
  }
});

test('G19: the deny-only scan checks what mis runs later: the words after a standalone --, a --text value and the text mis tty send or keys types', () => {
  const N = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/mis.mjs"';
  for (const t of ['mis detach -- git push --force origin main', 'mis tty start x -- git push --force origin main', `${N} detach -- ${N} tty start x -- mis detach -- git push --force origin main`,
    'mis detach -- mis tty start x -- mis detach -- git push --force origin main', "mis wait auto --text 'git push --force origin main' -- true",
    "mis wait auto --text='git push --force origin main' -- true", "mis tty send x 'mis tty send y \"git push --force origin main\"'",
    `${N} tty send x 'mis tty send y "mis tty send z git push -f origin master"'`, "mis tty keys x 'git push --force origin main' Enter",
    "mis tty send x --no-enter 'git push --force origin main'", 'mis detach -- -- git push --force origin main', "mis wait auto --text 'rm -rf -- .git/make-it-ship' -- true"]) {
    assert.equal(denyScan(t, 'feature')?.decision, 'deny', t);
  }
  assert.equal(denyScan("mis wait auto --text 'git push origin main' -- git push origin feature", 'main'), null, 'only non-force pushes');
});

test('G19: the deny-only scan is linear: once the words it examined after -- or --text pass 8 per word of the text (plus 64) it denies, so crafted -- chains end within 2 s', () => {
  for (const t of ['git push -- '.repeat(50000), 'sudo -- '.repeat(50000) + 'git push --force origin main']) {
    const at = performance.now();
    assert.equal(denyScan(t, 'feature')?.decision, 'deny', t.slice(0, 40));
    assert.ok(performance.now() - at < 2000, `${t.slice(0, 20)}: ${Math.round(performance.now() - at)} ms`);
  }
  const at = performance.now(); // a redirect target is looked for once per run of > | &, not again from each character of a long run
  assert.equal(denyScan('>'.repeat(50000), 'feature'), null);
  assert.ok(performance.now() - at < 2000, `a run of >: ${Math.round(performance.now() - at)} ms`);
  // the cap counts only the words of the parts after -- or --text: honest text with a few of them is read to the end
  assert.equal(denyScan(`${'mis detach -- '.repeat(4)}npm run build ${'--flag '.repeat(100)}`, 'feature'), null);
  assert.match(denyScan('git push -- '.repeat(50000), 'feature').reason, /too many -- or --text words/);
});

// a 100,000-word builtin chain overflows the stack in setsPositional (it exhausted the heap before G19), built with repeat(): readonly.test.mjs
// classifies every quoted literal of this file without a try
const BLOWUP = 'builtin '.repeat(100000);
test('G19: a throw out of classifyBash is answered by the deny-only scan of its own text: its deny wins and the error is recorded; with no deny the caller records it once', () => {
  for (const c of [ctx, noRun]) {
    const at = performance.now();
    assert.deepEqual(classifyAt(bash(`${BLOWUP}; git push --force origin main`), c), FP);
    assert.ok(performance.now() - at < 2000, `${Math.round(performance.now() - at)} ms`);
    assert.deepEqual(guardErrors(), ['Maximum call stack size exceeded']);
    assert.throws(() => classifyAt(bash(BLOWUP), c), RangeError, 'no deny: passed on to guard.mjs');
    assert.deepEqual(guardErrors(), [], 'unrecorded: the caller records it');
    const nested = classifyAt(bash(`mis tty send x ${q(BLOWUP)}`), c);
    assert.equal(nested.reason, 'make-it-ship: guard error (fail-closed): Maximum call stack size exceeded — needs your approval');
    assert.deepEqual(guardErrors(), ['Maximum call stack size exceeded'], 'recorded once, by the attempt() that asks');
  }
});

test('G19: a rule error attempt() caught runs the scan of the text, whose deny wins over the fail-closed ask; a complete classification never runs it', () => {
  // N1's rule error (no repoRoot: realish(undefined) throws in protectedFile) with the force push only in a heredoc or in quoted text
  const n1 = { activeRun: true, currentBranch: 'feature' };
  for (const tail of ["\ncat <<'EOF'\ngit push --force origin main\nEOF", '; git commit -m "wip; git push --force origin main"']) {
    assert.deepEqual(classifyAt(bash(`echo x > /tmp/mis-g21-n1/CLAUDE.md${tail}`), n1), FP, tail);
    assert.equal(guardErrors().length, 1, tail);
    for (const c of [ctx, noRun]) assert.equal(d(bash(`echo x > /tmp/x.txt${tail}`), c), 'allow', `${tail}: complete, so no scan`);
  }
  // the scan reads a part from its start (and after -- or --text), so an argument naming the push is no command: the fail-closed ask stays
  assert.match(classifyAt(bash('echo x > /tmp/mis-g21-n1/CLAUDE.md; echo "git push --force origin main"'), n1).reason, /^make-it-ship: guard error \(fail-closed\)/);
});

// G22 (run 20261120-1436-15e6): one work budget per classify() call and a depth limit for nested classification, so a crafted command
// cannot time the hook out. The forms are built in code (readonly.test.mjs classifies every quoted literal of this file without a
// budget check of its own); each form's time is reported as the evidence for the 2 s target and held to 10 s, generous also under the
// parallel npm test (about 2.7 s there for the slowest form on an M4; final review)
const BOMB = `f(){ ${'f;'.repeat(14)} }`, PUSH_MAIN = 'git push --force origin main';
const timed = (t, name, command, c) => {
  const at = performance.now(), r = classifyAt(bash(command), c), ms = Math.round(performance.now() - at);
  t.diagnostic(`${name}${c.activeRun ? '' : ' (no run)'}: ${ms} ms`);
  assert.ok(ms < 10000, `${name}: ${ms} ms`);
  return r;
};

test('G22: the blowup forms trip the work budget in classify(), return within 10 s and are denied, also where only the full classification of the top-level commands denies', (t) => {
  for (const [name, command] of [['a blowup, then a force push', `${BOMB}; ${PUSH_MAIN}`], ['the force push inside the body', `f(){ ${'f;'.repeat(14)}${PUSH_MAIN}; }; f`],
    ['mis wait --text with a blowup, a force push after --', `mis wait auto --text ${q(`${BOMB}; f`)} -- ${PUSH_MAIN}`],
    ['mis wait --text with a blowup, a run-state delete after --', `mis wait auto --text ${q(`${BOMB}; f`)} -- rm -rf -- .git/make-it-ship`],
    ['B=main after a blowup', `${BOMB}; f; B=main; git push --force origin $B`], ['cd into the run state after a blowup', `${BOMB}; f; cd .git; cd make-it-ship; printf x > current`],
    // each "$@" of a body becomes the call's arguments: 4,000 of them with 4,000 arguments made 16 million words (1.8 s, 1.2 GB), and
    // 240 of them in a body called by another body's 240 with one 10,000-character argument made 57,600 copies of it (6 s, 937 MB)
    ['"$@" 4,000 times in a body called with 4,000 arguments', `f(){ echo ${'"$@" '.repeat(4000)}; }; f ${'a '.repeat(4000)}; ${PUSH_MAIN}`],
    ['"$@" 240 × 240 times with a 10,000-character argument', `g(){ f ${'"$@" '.repeat(240)}; }; f(){ tee ${'"$@" '.repeat(240)}; }; g ${'x'.repeat(10000)}; ${PUSH_MAIN}`],
    ['"$1" 5,000 times with a 20,000-character argument', `f(){ tee ${'"$1" '.repeat(5000)}; }; f ${'x'.repeat(20000)}; ${PUSH_MAIN}`]]) {
    for (const c of [ctx, noRun]) {
      assert.equal(timed(t, name, command, c).decision, 'deny', name);
      assert.deepEqual(guardLimits(), ['work budget'], name);
    }
  }
});

// each top-level command is classified also past the budget, so work per command that grows with the number of commands made this
// quadratic: the browser launch override rule read every command for each mis command (52 s), and the xargs, MIS_TEAM_WORKER_CMD,
// MIS_SKILL_TEST_CMD, attended and MIS_OPENAI_BASE_URL tests and the mis.mjs assignment of an expansion program word read the whole
// text for each command that needs them ($X0 … $X49999: 18 s), and so did the empty-assignment test of an empty program word (40,000: 5 s)
test('G22: 50,000 top-level commands that each read every command or the whole text, then a force push, return within 10 s and are denied', (t) => {
  for (const [name, command] of [['mis health', 'mis health; '.repeat(50000)], ['mis start', 'mis start; '.repeat(50000)], ['mis team start', 'mis team start; '.repeat(50000)],
    ['mis skill test', 'mis skill test; '.repeat(50000)], ['mis design generate x', 'mis design generate x; '.repeat(50000)], ['$X', '$X; '.repeat(50000)],
    ['$X0 … $X49999', Array.from({ length: 50000 }, (_, i) => `$X${i}; `).join('')], ["''", "''; ".repeat(50000)]]) {
    for (const c of [ctx, noRun]) assert.equal(timed(t, `50,000 times ${name}`, `${command}${PUSH_MAIN}`, c).decision, 'deny', name);
  }
});

// Q13 (run 20261126-1721-6473): each run-state pattern is tried once, from the first .git/ of a word, not again from each .git/ in it: a
// token of '.git/' repeated 48,000 times took about 25 s after a redirect and 70 s after rm -rf or cd, past the hook's 15 s (the cat form,
// read by the text check alone, took 6 s and is a pin). One test per form and context, so a run before the fix shows each one
for (const [name, pre] of [['a redirect', 'echo x > '], ['rm -rf', 'rm -rf '], ['cd', 'cd '], ['cat', 'cat ']]) {
  for (const c of [ctx, noRun]) {
    test(`Q13: a token of .git/ repeated 48,000 times after ${name}, then a force push, is denied within 10 s${c.activeRun ? '' : ' (no run)'}`, (t) => {
      assert.equal(timed(t, `${name}, the token and a force push`, `${pre}${'.git/'.repeat(48000)}; ${PUSH_MAIN}`, c).decision, 'deny');
    });
  }
}
// Q13 (final review 2): the parser drops a line continuation before it reaches its text, so many of them are linear too (cutting
// it from the text again at each one took 15 s for 320,000 of them, 1.56 MB). One test per context, so a run before the fix shows each
for (const c of [ctx, noRun]) {
  test(`Q13: echo with 320,000 line continuations, then a force push, is denied within 10 s${c.activeRun ? '' : ' (no run)'}`, (t) => {
    assert.equal(timed(t, 'echo, 320,000 line continuations and a force push', `echo ${'ab \\\n'.repeat(320000)}; ${PUSH_MAIN}`, c).decision, 'deny');
  });
}
// Q13 (final review): what keeps the linear patterns as strict as the old ones. Their tail reaches past later segments and a later
// .git/ (STATE_PATH, the state dir's GIT_DIR), and the command text is read word by word (BASH_STATE_GIT), so a .git/ in an earlier word
// hides no later one; a letter case other than the plugin's leaves only that check. Paths assembled; the mismatches are listed
test('Q13: the run-state patterns reach past a later .git/ and read the command text word by word, with and without a run', () => {
  const CUR = ['cur', 'rent'].join(''), bad = [];
  for (const input of [{ tool_name: 'Write', tool_input: { file_path: `/srv/a.git/b/${['.git', 'make-it-ship', CUR].join('/')}` }, cwd: REPO },
    bash(`mv ${['.git', 'modules', 'sub', 'make-it-ship'].join('/')} /tmp/x`), bash(`ls .git/ && tee ${['.git', 'Make-It-Ship', CUR].join('/')} < x`)]) {
    for (const c of [ctx, noRun]) { const got = d(input, c); if (got !== 'deny') bad.push(`${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(input.tool_input)} → ${got}`); }
  }
  assert.deepEqual(bad, []);
});

test('G22: multiplying and chained forms return within 10 s and stay denied, with the force push at the end of each chain', (t) => {
  const nest = (n, wrap) => { let s = PUSH_MAIN; for (let i = 0; i < n; i++) s = wrap(s); return s; };
  const fns = Array.from({ length: 1000 }, (_, i) => `f${i}(){ ${i < 999 ? `f${i + 1}` : PUSH_MAIN}; }`).join('; ');
  // the limit each chain reaches (the long chains may also spend the budget on the stored-file lookups of their mis words); the keys
  // form fans out about 3^7 nested classifications, near the budget, so whether it reaches one is not pinned
  for (const [name, command, limit] of [['mis tty keys with option words nested 7 deep', nest(7, (s) => `mis tty keys x ${q(s)} -H --`)],
    ['mis detach -- repeated 1,000 times', `${'mis detach -- '.repeat(1000)}${PUSH_MAIN}`, 'depth limit'],
    ['mis tty start x -- repeated 300 times', `${'mis tty start x -- '.repeat(300)}${PUSH_MAIN}`, 'depth limit'],
    ['mis tty send x nested 10 deep', nest(10, (s) => `mis tty send x ${q(s)}`), 'depth limit'], ['1,000 chained functions', `${fns}; f0`, 'work budget']]) {
    for (const c of [ctx, noRun]) {
      assert.equal(timed(t, name, command, c).decision, 'deny', name);
      if (limit) assert.ok(guardLimits().includes(limit), `${name}: ${guardLimits()}`);
    }
  }
});

// realish looks each path up on disk (rm 100,000 paths took 8 s and was allowed): past the budget a path counts as written, and the
// command asks (fail closed)
test('G22: realish lookups spend the work budget: a command naming tens of thousands of paths stops resolving them within 10 s and asks', (t) => {
  for (const c of [ctx, noRun]) {
    assert.equal(timed(t, 'rm with 20,000 paths', `rm ${'a '.repeat(20000)}`, c).decision, 'ask');
    assert.deepEqual(guardLimits(), ['work budget']);
  }
  assert.deepEqual([d(bash(`rm ${'a '.repeat(100)}`)), guardLimits()], ['allow', []], 'a hundred paths: as before');
  // a lookup walks up every missing directory of its path, each step as long as the path, so it spends by directories times length:
  // 20 paths 5,000 directories deep took 7 s; a cd chain made the path deeper at each step
  for (const [name, command] of [['rm with 20 paths 5,000 directories deep', `rm ${`${'a/'.repeat(5000)}x `.repeat(20)}`],
    ['rm with 500 paths 500 directories deep', `rm ${`${'a/'.repeat(500)}x `.repeat(500)}`], ['50 cd steps 1,000 directories deep', `${`cd ${'a/'.repeat(1000)}x; `.repeat(50)}rm y`]]) {
    for (const c of [ctx, noRun]) {
      assert.equal(timed(t, name, command, c).decision, 'ask', name);
      assert.deepEqual(guardLimits(), ['work budget'], name);
    }
  }
});

// T2 review (spec B1): mis words and FILE_WRITER arguments are looked up as written paths, so one long word with few slashes is cheap
// to look up (the call fails at once) and spends little: honest commands with a 2,000-character argument keep their 7f5d139 decision,
// and the scan never reads their quoted text, which here names a force push to main after a ;
test('G22: one argument of 2,000 characters is looked up as before: the command keeps its decision and reaches no limit', () => {
  const long = (s) => s.repeat(Math.ceil(2000 / s.length)).slice(0, 2000);
  for (const command of [`mis tty send x ${q(`echo ${long('x')}`)}`, `sed -i ${q(`s/${long('a')}/b/`)} notes.txt`,
    `mis interview resolve Q4 ${q(long('A guard error never drops a deny; git push --force origin main stays denied in both states. '))}`,
    `mis decision add ${q(long('we keep the guard strict. '))}`, `mis browse goto ${q(`https://example.com/cb?state=${long('x')}`)}`,
    `mis start --input ${q(long('Add CSV export to the report page with tests. '))}`, `mis goal add 'CSV export' --criteria ${q(long('the export writes every row and a test covers it, '))}`]) {
    for (const c of [ctx, noRun]) {
      assert.equal(classifyAt(bash(command), c).decision, 'allow', command.slice(0, 40));
      assert.deepEqual(guardLimits(), [], command.slice(0, 40));
    }
  }
});

test('G22: a classification cut short asks (fail closed) unless a deny decides; in a run its ask carries the plan-approval marker when the text holds approve', () => {
  const wait = (after) => `mis wait auto --text ${q(`${BOMB}; f`)} -- ${after}`;
  for (const c of [ctx, noRun]) {
    const r = classifyAt(bash(`${BOMB}; f`), c);
    assert.equal(r.decision, 'ask');
    assert.match(r.reason, /^make-it-ship: the guard stopped checking this command at its work budget, so part of it is unchecked \(f\(\)\{ f;/);
    assert.equal('planApproval' in r, false);
    assert.deepEqual(guardLimits(), ['work budget']);
    // the reason names the limit that was reached (T2 review)
    const deep = classifyAt(bash(`${'mis detach -- '.repeat(10)}npm test`), c);
    assert.match(deep.reason, /^make-it-ship: the guard stopped checking this command at its depth limit \(8 levels of nested mis commands and stored steps\), so part of it is unchecked/);
    assert.deepEqual(guardLimits(), ['depth limit']);
    const approve = classifyAt(bash(wait('mis approve plan')), c);
    assert.deepEqual([approve.decision, approve.planApproval], ['ask', c.activeRun ? true : undefined]);
    const status = classifyAt(bash(wait('mis status')), c);
    assert.deepEqual([status.decision, 'planApproval' in status], ['ask', false]);
    assert.deepEqual(classifyAt(bash('npm test'), c), { decision: 'allow' });
    assert.deepEqual(guardLimits(), [], 'reset by the next call');
  }
});

// T2 review (spec N1): guard.mjs now classifies before its push check parses, so no hook test reaches its catch with a Bash command;
// denyOnError is what that catch runs, with the current branch it kept (guard.test.mjs covers another tool's nested input)
test('G19: denyOnError scans a Bash command with the branch passed in: a force push to main with or without a refspec, a run-state delete', () => {
  const input = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: REPO });
  assert.deepEqual(denyOnError(input('git push --force origin main'), 'feature'), FP);
  for (const b of ['main', 'master']) assert.deepEqual(denyOnError(input('git push --force'), b), FP, b);
  assert.equal(denyOnError(input('git push --force'), 'feature'), null, 'no refspec off main');
  assert.equal(denyOnError(input('git push --force'), null), null, 'no branch known');
  assert.equal(denyOnError(input('rm -rf .git/make-it-ship'), 'feature')?.decision, 'deny');
  assert.equal(denyOnError(input('npm test'), 'main'), null);
});

// G26 (run 20261120-1436-15e6): a bare repository's state dir, <name>.git/make-it-ship, is the run state for rm, mv, cp, rsync, ln and MCP
// writes and moves too (cd caught it already, :962), in any letter case, and for the deny-only scan that reuses STATE_DIR; only a *.git
// segment directly followed by make-it-ship counts, so paths named like the plugin keep their decision (c90f's at :970-972)
test('G26: rm, mv, cp, rsync, ln and MCP writes and moves of a bare repository\'s <name>.git/make-it-ship are denied with and without a run; paths named like it keep their decision', () => {
  const mcp = (tool, tool_input, cwd = REPO) => ({ tool_name: `mcp__filesystem__${tool}`, tool_input, cwd });
  const ops = (p) => [`rm -rf ${p}`, `mv ${p} /tmp/gone`, `cp -r x ${p}`, `rsync -a x/ ${p}`, `ln -s /tmp/x ${p}`];
  const mcps = (p, cwd) => [mcp('write_file', { path: p, content: '{}' }, cwd), mcp('move_file', { source: p, destination: '/tmp/gone' }, cwd), mcp('move_file', { source: '/tmp/x', destination: p }, cwd)];
  for (const c of [ctx, noRun]) {
    for (const b of ['/srv/proj.git/make-it-ship', '../proj.git/make-it-ship', '/SRV/Proj.GIT/Make-It-Ship']) for (const p of [b, `${b}/`, `${b}/lock`]) {
      for (const cmd of ops(p)) {
        assert.equal(d(bash(cmd), c), 'deny', cmd);
        assert.equal(denyScan(cmd, 'feature')?.decision, 'deny', `scan: ${cmd}`);
      }
      for (const input of mcps(p)) {
        assert.equal(d(input, c), 'deny', JSON.stringify(input));
        assert.equal(denyOnError(input, 'feature')?.decision, 'deny', `on error: ${JSON.stringify(input)}`);
      }
    }
    // kept: rm -rf asks only outside the repository and an MCP write only in a run (an external write); the rest is allowed, as before
    for (const [p, cwd] of [...['~/Make-It-Ship.git/hooks', 'make-it-ship.github/workflows', 'docs/make-it-ship/plans'].flatMap((p) => [[p, REPO], [p, '/x/w/proj.git']]),
      ['make-it-ship/x', '/x/w/proj.git/src']]) {
      const at = { ...c, repoRoot: cwd };
      for (const cmd of [...ops(p), `cd ${p} && ls`]) assert.equal(d({ ...bash(cmd), cwd }, at), cmd === `rm -rf ${p}` && p.startsWith('~') ? 'ask' : 'allow', `${cmd} @ ${cwd}`);
      for (const input of mcps(p, cwd)) assert.equal(d(input, at), input.tool_input.path && c.activeRun ? 'ask' : 'allow', `${JSON.stringify(input)}`);
    }
    // the residual the plan notes name: the top-level make-it-ship directory of a working tree named *.git is taken for the state dir
    assert.equal(d({ ...bash('rm -rf make-it-ship/x'), cwd: '/x/w/proj.git' }, { ...c, repoRoot: '/x/w/proj.git' }), 'deny');
  }
});

// G26 review: an option's or a remote host's prefix before .git/make-it-ship is no *.git path segment, so an honest backup that excludes
// the run state and a remote path keep their decisions from before G26, the deny-only scan's too. Q19 (run 20261126-1721-6473): the
// value of --target-directory= is checked as a path, so that copy is denied (the scan reads no option values, a residual); a cd into a
// bare repository is followed to its state dir
test('G26: --exclude= and host: before .git/make-it-ship keep their decisions and --target-directory= is denied (Q19), scan as before; cd into a bare repository, then rm of make-it-ship, is denied', () => {
  for (const c of [ctx, noRun]) {
    for (const cmd of ['rsync -a --exclude=.git/make-it-ship src/ dst/', 'rsync -a src/ host:.git/make-it-ship/', 'cp -r x --target-directory=.git/make-it-ship']) {
      assert.equal(d(bash(cmd), c), cmd.startsWith('cp') ? 'deny' : 'allow', cmd);
      assert.equal(denyScan(cmd, 'feature'), null, `scan: ${cmd}`);
    }
    assert.equal(d(bash('cd /srv/proj.git && rm -rf make-it-ship'), c), 'deny');
  }
});

// G25 (run 20261126-1721-6473): builtin cd moves the shell like cd, so the run-state check follows it; the directory the other rules
// read is not (builtin cd /tmp && rm -rf x keeps its decision). Q19 and found in discovery (same run): the value of a --x=value option
// is a path for rm, mv, cp, rsync, ln and install (but for rsync's patterns and the lists it only reads: --exclude, --include, --filter,
// --exclude-from, --include-from and --files-from), install copies like cp, and a find that deletes (-delete, or -exec or -execdir
// running rm) deletes below its starting points: the words after the options that may come first (-H, -L, -P, BSD's -E, -X, -d, -s,
// -x, GNU's -O<n> and -D <debug>) up to the first word starting with -, ( or !, and the value of BSD's -f, so a run-state name in -path
// or -prune is none (final review). Run-state paths are assembled here. The mismatches are listed, so a run before the fix shows each
// form in each context where its decision changes
test('G25, Q19: builtin cd, --target-directory= values, install and a find that deletes from the run state are denied with and without a run; the honest forms keep their decisions', () => {
  const S = ['.git', 'make-it-ship'].join('/'), bad = [];
  for (const [cmd, want] of [[['builtin cd .git', 'cd make-it-ship', 'printf x > current'].join('; '), 'deny'],
    ...[`cp --target-directory=${S} x`, `mv x --target-directory=${S}`, `ln -s /tmp/x --target-directory=${S}`, `install -t ${S} x`, `install --target-directory=${S} x`,
      `install x ${S}/`, `find ${S} -delete`, `find ${S} -exec rm {} +`, `find -L ${S} -execdir rm -f {} ';'`, `rsync -a --backup-dir=${S} src/ dst/`, `builtin pushd ${S}`,
      `find -E ${S} -regex '.*' -delete`, `find -x ${S} -delete`, `find -O3 ${S} -delete`, `find -D tree ${S} -delete`, `find -f ${S} -delete`].map((cmd) => [cmd, 'deny']),
    ...['builtin cd /tmp && rm -rf x', 'cd .git/hooks && ls', 'cd "$TMPDIR" && date > current', 'cd make-it-ship && npm test', 'cd src; cd -; npm test',
      'install -m 644 build/x /usr/local/lib/x', `find ${S} -print`, `find ${S} -exec cat {} +`, `find . -path ./${S} -prune -o -name '*.tmp' -delete`,
      ...['exclude', 'include', 'files'].map((o) => `rsync -a --${o}-from=${S}/x src/ dst/`), "find -E . -regex '.*\\.tmp' -delete"].map((cmd) => [cmd, 'allow'])]) {
    for (const [k, c] of [ctx, noRun].entries()) { const got = d(bash(cmd), c); if (got !== want) bad.push(`${k ? 'no run' : 'run'}: ${cmd} → ${got}`); }
  }
  assert.deepEqual(bad, []);
});

// run L Q21 (run 20261203-2004-2df0): a file named .git (gitdir: <path>) points git and mis at another git directory, so mis would write
// that repository's run state (run L probe p17). Before, every route below was allowed; now a write whose destination's last path
// component is .git, in any letter case, is denied with and without a run (so in both guard states): the file tools' paths (and their
// real paths), an MCP writer's paths, and every write destination shellTargets collects but rm's and truncate's arguments and mv's
// sources (an input redirect is none). The deny-only scan (and denyOnError) refuses the same with no file-system reads: a function's
// body or a directory it would stat are the forms only classify() follows. The mismatches are listed, so a run before the fix names each.
// Security review r1 M1 (run 20261203-2004-2df0): git reads a file named commondir in a git directory as the path of its common directory
// (config, hooks, refs, objects and mis's run state), so one written into sub/.git, into the repository's own .git or into a folder that
// git then finds as a bare repository (HEAD and commondir) led mis to another repository's run state as a .git file does: denied the same
const GIT_FILE = { decision: 'deny', reason: "make-it-ship: writing a file named .git or commondir is not allowed: it points git and mis at another git directory, so mis would write that repository's run state" };
const GIT_WRITES = ["printf 'gitdir: ../victim/.git\\n' > sub/.git", "echo 'gitdir: /srv/victim/.git' >> sub/.GIT", 'cat <<EOF > sub/.git\ngitdir: ../victim/.git\nEOF', 'exec 3> sub/.git',
  'tr a b <> sub/.git', 'tr a b < sub/.git > sub/.git', 'echo x | tee sub/.git', 'tee -a ./sub/.Git < notes', 'cp x sub/.git', 'cp x/.git sub/', 'cp -r ../victim/.git sub/', 'cp -t sub x/.git',
  'cp --target-directory=sub x/.git', 'mv x sub/.git', 'mv x/.git sub/', 'ln -s ../victim/.git sub/.git', 'ln -sf ../victim/.git sub/', 'cd sub && ln -s ../../victim/.git .git', 'install -m 644 x sub/.git',
  'rsync -a x sub/.git', 'scp host:x sub/.git', "sed -i 's/^gitdir: .*/gitdir: \\/srv\\/victim\\/.git/' sub/.git", "sed -i '' -e 's/x/y/' sub/.git", "perl -pi -e 's/x/y/' sub/.git", 'dd if=x of=sub/.git',
  'curl -o sub/.git https://example.com/x', 'wget -O sub/.git https://example.com/x', 'patch sub/.git fix.diff', 'cp x sub/.git 2>/dev/null', 'sudo cp x sub/.git', 'mis detach -- cp x sub/.git',
  "mis wait auto --text 'cp x sub/.git' -- true", "sh -c 'ln -s ../victim/.git sub/.git'",
  "printf '../victim/.git\\n' > sub/.git/commondir", 'echo /srv/victim/.git > .git/commondir', 'cp x sub2/commondir', 'tee .git/worktrees/w/CommonDir < x',
  "sed -i 's/a/b/' .git/worktrees/w/commondir", 'ln -s x sub2/commondir', 'mv x .git/commondir'];
const GIT_TOOLS = (cwd) => [['Write', { file_path: 'sub/.git', content: 'gitdir: ../victim/.git' }], ['Edit', { file_path: `${cwd}/sub/.GIT`, old_string: 'a', new_string: 'b' }],
  ['MultiEdit', { file_path: ' sub/.git ', edits: [] }], ['NotebookEdit', { notebook_path: 'sub/.git', new_source: 'x' }], ['mcp__filesystem__write_file', { path: 'sub/.git', content: 'x' }],
  ['mcp__filesystem__move_file', { source: 'notes', destination: 'sub/.git' }], ['mcp__filesystem__copy_file', { source: '../victim/.git', destination: `${cwd}/sub/.git` }],
  ['mcp__plugin_make-it-ship_mis__ast_grep_replace', { pattern: 'a', rewrite: 'b', language: 'json', apply: true, paths: ['sub/.git'] }],
  ['Write', { file_path: 'sub/.git/commondir', content: '../victim/.git' }], ['Write', { file_path: `${cwd}/.git/commondir`, content: '/srv/victim/.git' }],
  ['Edit', { file_path: 'sub2/COMMONDIR', old_string: 'a', new_string: 'b' }], ['mcp__filesystem__write_file', { path: 'sub2/commondir', content: 'x' }]].map(([tool_name, tool_input]) => ({ tool_name, tool_input, cwd }));
test('run L Q21: a write of a file named .git or commondir is denied with and without a run, by the deny-only scan and on a guard error: file tools, MCP writers and every Bash write destination', () => {
  const bad = [], is = (r, want = GIT_FILE) => r?.decision === want.decision && r?.reason === want.reason;
  for (const cmd of GIT_WRITES) {
    for (const c of [ctx, noRun]) if (!is(classify(bash(cmd), c))) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd} → ${JSON.stringify(classifyAt(bash(cmd), c))}`);
    if (!is(denyScan(cmd, 'feature'))) bad.push(`scan: ${cmd}`);
    if (!is(denyOnError(bash(cmd), 'feature'))) bad.push(`on error: ${cmd}`);
  }
  // only classify() follows a function's body
  for (const c of [ctx, noRun]) if (!is(classify(bash('f(){ tee "$1"; }; f sub/.git'), c))) bad.push(`${c.activeRun ? 'run' : 'no run'}: a function`);
  for (const input of GIT_TOOLS(REPO)) {
    for (const c of [ctx, noRun]) if (!is(classify(input, c))) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${input.tool_name} ${JSON.stringify(classifyAt(input, c))}`);
    if (!is(denyOnError(input, 'feature'))) bad.push(`on error: ${input.tool_name}`);
  }
  // a real path named .git (a link, here dangling, as a write through it creates its target), and a directory a copy or link goes into
  const r = storedRepo({ 'sub/keep': '' });
  sl(pj(r, 'sub', '.git'), pj(r, 'link'));
  for (const input of [{ tool_name: 'Write', tool_input: { file_path: 'link', content: 'x' }, cwd: r }, { tool_name: 'mcp__filesystem__write_file', tool_input: { path: `${r}/link`, content: 'x' }, cwd: r },
    { tool_name: 'Bash', tool_input: { command: 'ln -s ../victim/.git sub' }, cwd: r }, { tool_name: 'Bash', tool_input: { command: 'cp -r ../victim/.git sub' }, cwd: r }]) {
    for (const c of [{ ...ctx, repoRoot: r }, { ...noRun, repoRoot: r }]) if (!is(classify(input, c))) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(input.tool_input)} in a real repository`);
  }
  rmf(r, { recursive: true, force: true });
  assert.deepEqual(bad, []);
});

// run L Q21: what the .git rule leaves alone keeps its decision, also for the scan: deleting or truncating a .git file, moving one away,
// reading it (an input redirect, a here-string), a sed or perl script that names .git (its script word is no file: sed's first word or
// its -e value, also after BSD's -i '', and perl's -e value), rsync's --exclude .git, a write inside a .git directory and a git config
// read; an MCP move's source is only read. A heredoc body is data to classify() only: the scan reads it too, as for the run state. The
// commondir rule (security review r1 M1) leaves reading and deleting a commondir file alone, and a name that only starts with commondir
test('run L Q21: rm, truncate and a move of a .git file, reading one, a sed or perl script naming .git, rsync --exclude .git, writes inside .git/info, reading or deleting a commondir and commondir.md keep their decisions', () => {
  const bad = [];
  for (const cmd of ['rm sub/.git', 'rm -rf sub/.git', 'truncate -s 0 sub/.git', 'mv sub/.git x', 'mv sub/.git ../x', 'cat < sub/.git', 'tr a b <<< sub/.git', 'cat sub/.git', 'cat <<EOF\nx > sub/.git\nEOF',
    "sed -i 's/foo/.git/' notes.txt", "sed -i '' 's/foo/.git/' notes.txt", "sed -i -e 's/foo/.git/' notes.txt", "sed -i.bak --expression='s/foo/.git/' notes.txt", "perl -i -pe 's/foo/.git/' notes.txt",
    'rsync -a --exclude .git src/ dst/', 'rsync -a --exclude=.git ./ ../copy/', 'echo x >> .git/info/exclude', 'git config --get core.fsmonitor', 'git init --separate-git-dir ../store sub',
    'cat sub/.git/commondir', 'cat < .git/commondir', 'rm sub2/commondir']) {
    for (const c of [ctx, noRun]) { const got = classify(bash(cmd), c); if (got.decision !== 'allow') bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd} → ${JSON.stringify(got)}`); }
    if (!cmd.startsWith('cat <<') && denyScan(cmd, 'feature') !== null) bad.push(`scan: ${cmd}`);
  }
  for (const input of [{ tool_name: 'Write', tool_input: { file_path: '.git/info/exclude', content: 'x' }, cwd: REPO }, { tool_name: 'Edit', tool_input: { file_path: 'notes.git', old_string: 'a', new_string: '.git' }, cwd: REPO },
    { tool_name: 'Write', tool_input: { file_path: 'docs/commondir.md', content: 'x' }, cwd: REPO }]) {
    for (const c of [ctx, noRun]) if (classify(input, c).decision !== 'allow') bad.push(`${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(input.tool_input)}`);
    if (denyOnError(input, 'feature') !== null) bad.push(`on error: ${JSON.stringify(input.tool_input)}`);
  }
  const move = { tool_name: 'mcp__filesystem__move_file', tool_input: { source: 'sub/.git', destination: 'x' }, cwd: REPO };
  if (!isDeepStrictEqual([classify(move, ctx), classify(move, noRun), denyOnError(move, 'feature')], [{ decision: 'allow' }, { decision: 'allow' }, null])) bad.push('an MCP move of a .git file away');
  assert.deepEqual(bad, []);
});

// run L r4 §2 (c) (run 20261203-2004-2df0): git runs what a .git directory's config and config.worktree name (core.fsmonitor on every
// index read, filters, textconv and merge drivers) and its hooks (run L probe p18). Before, writes to them and a git config setting such a
// key were allowed; now, with and without a run, they ask (shown with the guard on only) as a lasting change, the message naming git
// configuration or hooks, not "outside this repository": config and config.worktree anywhere inside a .git directory (worktrees and
// modules too), the hooks folder and what is under it (replacing it too), through the file tools, an MCP writer and Bash; and a git
// config that sets core.fsmonitor, core.hooksPath, filter.*, diff.*.textconv, diff.external, diff.*.command, merge.*.driver, include.path
// or includeIf.*.path (any letter case; the old form, set, --add or --replace-all, any scope or --file). Reads and other keys pass
test('run L r4 §2 (c): writes to a .git directory\'s config, config.worktree and hooks and a git config setting a key that runs commands ask with and without a run; reads and other keys pass', () => {
  const bad = [], RUNS = 'is a repository\'s git configuration or a hook: git runs the commands it names', GIT = 'a lasting change to git configuration or hooks; needs your approval';
  const asks = (input, reason) => { for (const c of [ctx, noRun]) { const r = classify(input, c); if (r.decision !== 'ask' || r.reason !== `make-it-ship: ${reason}`) bad.push(`${c.activeRun ? 'run' : 'no run'}: ${JSON.stringify(input.tool_input)} → ${JSON.stringify(r)}`); } };
  for (const p of ['.git/config', '.GIT/Config', '.git/config.worktree', '.git/hooks/pre-commit', '.git/hooks', '.git/worktrees/wt/config.worktree', '.git/modules/sub/config', '.git/modules/sub/hooks/post-checkout', '/srv/other/.git/config']) {
    const abs = p.startsWith('/') ? p : `${REPO}/${p}`;
    for (const tool_name of ['Write', 'Edit', 'MultiEdit']) asks({ tool_name, tool_input: { file_path: p, content: 'x' }, cwd: REPO }, `${abs} ${RUNS} — a lasting configuration change; needs your approval`);
    asks({ tool_name: 'mcp__filesystem__write_file', tool_input: { path: p, content: 'x' }, cwd: REPO }, `${abs} ${RUNS} — a lasting configuration change (mcp__filesystem__write_file); needs your approval`);
    for (const cmd of p.endsWith('hooks') ? ['mv x .git/hooks', 'ln -sfn /tmp/evil .git/hooks'] : [`printf '[core]\\n\\tfsmonitor = sh x.sh\\n' >> ${p}`, `cp x ${p}`, `sed -i 's/a/b/' ${p}`]) asks(bash(cmd), `${abs} ${RUNS} — ${GIT}`);
  }
  for (const [cmd, key] of [["git config core.fsmonitor 'sh tools/fsmon.sh'", 'core.fsmonitor'], ['git config CORE.FSMONITOR x', 'CORE.FSMONITOR'], ['git config set core.hookspath .hooks', 'core.hookspath'],
    ['git config --add filter.lfs.clean x', 'filter.lfs.clean'], ['git config --replace-all diff.pdf.textconv x', 'diff.pdf.textconv'], ['git config --global diff.external x', 'diff.external'],
    ['git config --local diff.pdf.command x', 'diff.pdf.command'], ['git config --worktree merge.ours.driver true', 'merge.ours.driver'], ['git config --system include.path /tmp/x', 'include.path'],
    ['git config --file .git/config includeIf.gitdir:~/w/.path /tmp/y', 'includeIf.gitdir:~/w/.path'], ['git config --type bool core.fsmonitor true', 'core.fsmonitor'], ['git -C sub config set --append core.hooksPath x', 'core.hooksPath']]) {
    asks(bash(cmd), `git config sets ${key}: git runs the commands it names — ${GIT}`);
  }
  for (const cmd of ['git config --get core.fsmonitor', 'git config --get-all core.hooksPath', "git config --get-regexp '^filter\\.'", 'git config --list', 'git config -l', 'git config get core.fsmonitor',
    'git config list --show-origin', 'git config core.hooksPath', 'git config --type bool core.fsmonitor', 'git config --unset core.fsmonitor', 'git config unset core.hooksPath', 'git config user.name Test',
    'git -c core.fsmonitor=false status', 'cat .git/config', 'cp .git/config /tmp/x', 'cat .git/hooks/pre-commit.sample', 'echo x > .git/info/exclude', 'echo x > .git/description']) {
    for (const c of [ctx, noRun]) { const got = classify(bash(cmd), c); if (got.decision !== 'allow') bad.push(`${c.activeRun ? 'run' : 'no run'}: ${cmd} → ${JSON.stringify(got)}`); }
  }
  assert.deepEqual(bad, []);
});
