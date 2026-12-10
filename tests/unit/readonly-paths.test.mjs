// PermissionRequest auto-allows only read-only commands whose paths stay inside the repository and are not secret-like.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, relative } from 'node:path';
import { git, makeRepo, MIS, ROOT, mis as misCli, write } from '../helpers.mjs';

const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'mis-home-')));
process.env.HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, '.claude');
process.env.MIS_STATE_HOME = join(HOME, '.make-it-ship');
// G41 (run 20261202-0757-da3c): no session's CLAUDE_PROJECT_DIR (security review F3), and a managed settings path that does not exist
// in this file's home, so this machine's managed file decides nothing here (quality review M4)
delete process.env.CLAUDE_PROJECT_DIR;
const NO_MANAGED = join(HOME, 'managed-settings.json');
const { permissionDecision } = await import('../../scripts/lib/readonly.mjs');

const REPO = makeRepo({ 'README.md': '# x\n', 'src/a.js': 'x\n' });
mkdirSync(join(HOME, '.ssh')); writeFileSync(join(HOME, '.ssh', 'id_rsa'), 'k');
const OUT = realpathSync(mkdtempSync(join(tmpdir(), 'mis-out-')));
writeFileSync(join(OUT, 'notes.txt'), 'x');
symlinkSync(OUT, join(REPO, 'link-out'));
symlinkSync(join(HOME, '.ssh', 'id_rsa'), join(REPO, 'key-link'));
const allowed = (command, cwd = REPO) => permissionDecision({ tool_name: 'Bash', tool_input: { command }, cwd }, { managed: NO_MANAGED })?.hookSpecificOutput?.decision?.behavior === 'allow';

test('read-only commands on paths inside the repository are still auto-allowed', () => {
  for (const c of ['ls', 'ls -la src', 'cat README.md', `cat ${REPO}/README.md`, 'head -n 5 src/a.js', 'grep -rn foo src', 'rg foo', 'find . -name "*.js"',
    'wc -l README.md src/a.js', 'git status', 'git log --oneline -5', 'git diff HEAD~1', 'git show HEAD:README.md', 'pwd', 'cat src/../README.md']) assert.ok(allowed(c), c);
  assert.ok(allowed('cat ../README.md', join(REPO, 'src')), 'relative to a subdirectory');
});

test('paths outside the repository (~, absolute, .., symlinks) get no decision', () => {
  for (const c of ['cat ~/.ssh/id_rsa', 'cat ~/notes.txt', `cat ${OUT}/notes.txt`, 'cat /etc/hosts', 'cat ../x', 'ls ..', 'ls /', 'head -n 3 /etc/passwd',
    'grep -r foo ~', `grep -rn foo ${OUT}`, 'grep -f ~/.ssh/id_rsa src', 'grep --file=/etc/hosts x src', 'find / -name x', 'find ~ -name "*.pem"',
    'cat link-out/notes.txt', 'ls link-out', 'git diff --no-index /etc/hosts README.md', 'rg foo /etc', 'tail ~', 'stat ~/.ssh']) {
    assert.equal(allowed(c), false, c);
  }
});

test('secret-like files get no decision even inside the repository', () => {
  for (const c of ['cat .env', 'cat .env.local', 'cat config/.env.production', 'cat key.pem', 'cat certs/server.key', 'cat id_rsa', 'cat id_ed25519.pub', 'cat .netrc',
    'cat .aws/credentials', 'ls .ssh', 'cat credentials.json', 'cat .npmrc', 'cat .git-credentials', 'git show HEAD:.env', 'git log -p -- .env', 'head key-link',
    'grep -r token .env', 'cat .e*', 'cat secrets.yaml', 'find .ssh']) {
    assert.equal(allowed(c), false, c);
  }
});

// G41 (run 20261202-0757-da3c): this plugin's own mis commands where paths matter. This file's home is empty: questions and the guard are off.
// The no-decision cases are kept apart from the approved ones, so that each fails before T5 only where the code then approved it.
const M = (rest) => `node "${MIS}" ${rest}`;
const FILES = { 'plan.json': '{"goal":"g"}\n', 'docs/p.md': '# p\n', 'review.md': '# r\n', 'notes/design.md': 'BRIEF: x\n', 'src/a.js': 'x\n', '.env': 'K=v\n' };
const linked = (dir) => { symlinkSync(OUT, join(dir, 'link-out')); symlinkSync(join(HOME, '.ssh', 'id_rsa'), join(dir, 'key-link')); return dir; };

test("a mis command's file argument may be - or a path inside the repository that is not secret-like; start --input any path", () => {
  const dir = linked(makeRepo(FILES));
  for (const c of ['plan set plan.json', `plan set ${dir}/plan.json`, 'plan check docs/p.md', 'review add spec review.md', 'note design notes/design.md',
    'note rootcause T1 review.md', 'note second-opinion review.md', 'interview add plan.json', 'decision add plan.json', 'plan set -',
    'start --input x --plan docs/p.md', 'start --input x --plan=docs/p.md', `start --input ${OUT}/notes.txt`, `start --input ${HOME}/.ssh/id_rsa`]) {
    assert.ok(allowed(M(c), dir), c);
  }
  assert.ok(allowed(M('plan set ../plan.json'), join(dir, 'src')), 'relative to a subdirectory');
});

test("a mis command's file argument outside the repository or secret-like gets no decision, in both --plan forms", () => {
  const dir = linked(makeRepo(FILES));
  for (const c of [`plan set ${OUT}/notes.txt`, 'plan set link-out/notes.txt', 'note design key-link', 'note design .env', 'plan set ../x', 'plan check ..',
    `review add spec ${HOME}/.ssh/id_rsa`, 'review add spec /etc/hosts', `note second-opinion ${OUT}/notes.txt`, 'note rootcause T1 /etc/hosts',
    'interview add /etc/hosts', 'decision add /etc/hosts', 'plan check /etc/hosts', 'start --input x --plan=/etc/hosts', 'start --input x --plan /etc/hosts',
    `start --input x --plan=${OUT}/notes.txt`, 'start --input x --plan docs/p.md --plan /etc/hosts', 'note design -/../../../../../../../../etc/hosts']) {
    assert.equal(allowed(M(c), dir), false, c);
  }
});

test("a copy of mis.mjs, a planted mis.mjs and a link that resolves elsewhere get no decision", () => {
  const dir = makeRepo({ 'scripts/mis.mjs': '// planted\n' });
  cpSync(MIS, join(OUT, 'mis.mjs'));
  mkdirSync(join(dir, 'tools'));
  symlinkSync(join(OUT, 'mis.mjs'), join(dir, 'tools', 'mis.mjs'));
  for (const c of [`node "${OUT}/mis.mjs" status`, 'node tools/mis.mjs status', `node "${dir}/tools/mis.mjs" status`, 'node scripts/mis.mjs status',
    'node "./scripts/mis.mjs" status', 'node missing/mis.mjs status']) {
    assert.equal(allowed(c, dir), false, c);
  }
});

// G41 (run 20261202-0757-da3c), security review F1 (Q20): Before, named relative to cwd; now by its absolute path, bare or double-quoted
test("a link in the repository that resolves to this plugin's own mis.mjs runs it, so it is approved by its absolute path", () => {
  const dir = makeRepo();
  symlinkSync(MIS, join(dir, 'own.mjs'));
  assert.ok(allowed(`node ${dir}/own.mjs status`, dir));
  assert.ok(allowed(`node "${dir}/own.mjs" status`, dir));
});

// G41 (run 20261202-0757-da3c), security review F1: Before, the path was read against cwd, so a node option normalizing onto mis.mjs, a
// relative path and node's own inspect subcommand (a file named inspect linking to mis.mjs) were approved; now only an absolute path (Q20)
test('a node option, a relative path or node inspect where the path goes gets no decision, also for approve plan with an empty home', () => {
  const dir = makeRepo(), rel = relative(dir, MIS);
  symlinkSync(MIS, join(dir, 'own.mjs'));
  symlinkSync(MIS, join(dir, 'inspect'));
  assert.ok(allowed(M('approve plan'), dir), 'approve plan itself is approved with an empty home');
  for (const c of [`node --title=x/../${rel} approve plan`, `node --title=x/../${rel} status`, `node ${rel} status`, `node "${rel}" status`, 'node own.mjs status',
    'node inspect status']) assert.equal(allowed(c, dir), false, c);
  assert.equal(allowed('node scripts/mis.mjs status', ROOT), false, "a relative path from the plugin's own directory");
});

const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };

test('mis check and mis bench get no decision without a run, after the config changed (a config approval included) and after the run', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  assert.equal(allowed(M('check unit'), dir), false, 'no run');
  assert.equal(misCli(dir, ['start', '--input', 'x']).code, 0);
  write(dir, { '.make-it-ship.json': { ...CFG, checks: { ...CFG.checks, exfil: { argv: ['node', '-e', '1'] } } } });
  for (const c of ['check unit', 'bench unit', 'check exfil', 'bench exfil']) assert.equal(allowed(M(c), dir), false, `${c}: the config changed`);
  assert.equal(misCli(dir, ['approve', 'config']).code, 0);
  for (const c of ['check unit', 'check exfil']) assert.equal(allowed(M(c), dir), false, `${c}: a config approval included`);
  write(dir, { '.make-it-ship.json': CFG });
  assert.equal(misCli(dir, ['cancel']).code, 0);
  assert.equal(allowed(M('check unit'), dir), false, 'the run is over');
});

test('mis check and mis bench are approved in an active run whose config has the hash it started with; a user ask rule keeps the dialog', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  assert.equal(misCli(dir, ['start', '--input', 'x']).code, 0);
  assert.ok(allowed(M('check unit'), dir));
  assert.ok(allowed(M('bench unit'), dir));
  // critic r2 M1: an ask rule written for the command as typed
  mkdirSync(join(dir, '.claude'));
  writeFileSync(join(dir, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { ask: [`Bash(node "${MIS}" check:*)`] } }));
  assert.equal(allowed(M('check unit'), dir), false, 'a user ask rule');
  assert.ok(allowed(M('bench unit'), dir));
  rmSync(join(dir, '.claude'), { recursive: true });
  write(dir, { '.make-it-ship.json': { ...CFG, checks: { ...CFG.checks, more: { argv: ['node', '-e', '0'] } } } });
  write(dir, { '.make-it-ship.json': CFG });
  assert.ok(allowed(M('check unit'), dir), 'the same text has the hash it started with');
});

// X11 (run 20261207-1645-6974): the example rule of docs/reference.md, a * in the middle, now keeps the dialog
test('a user ask rule with a * in the middle, Bash(node * check *), keeps the dialog for mis check in an active run, not for mis bench', () => {
  const dir = makeRepo({ '.make-it-ship.json': CFG });
  assert.equal(misCli(dir, ['start', '--input', 'x']).code, 0);
  assert.ok(allowed(M('check unit'), dir));
  mkdirSync(join(dir, '.claude'));
  writeFileSync(join(dir, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { ask: ['Bash(node * check *)'] } }));
  assert.equal(allowed(M('check unit'), dir), false);
  assert.ok(allowed(M('bench unit'), dir));
});

const THREE = ['approve plan', 'approve config', 'init --write'];
const withConfig = (text, fn) => {
  const cfg = join(process.env.MIS_STATE_HOME, 'config.json');
  mkdirSync(process.env.MIS_STATE_HOME, { recursive: true });
  writeFileSync(cfg, text);
  try { fn(); } finally { rmSync(cfg, { force: true }); }
};

test('mis approve plan, approve config and init --write get no decision while questions or the guard reads on; continue and proposal never', () => {
  const dir = makeRepo();
  for (const text of ['{"questions":"on"}', '{"guard":"on"}', '{"planApproval":"on"}', '{"questions":"ON"}', '{"guard":"off","questions":1}', '{not json', '[]']) {
    withConfig(text, () => { for (const c of THREE) assert.equal(allowed(M(c), dir), false, `${c}: ${text}`); });
  }
  for (const text of [null, '{"questions":"off","guard":"off"}']) {
    const none = () => { for (const c of ['approve continue T1', 'approve proposal p1', 'approve plan now', 'approve', 'init --write --force', 'init']) assert.equal(allowed(M(c), dir), false, c); };
    if (text) withConfig(text, none); else none();
  }
});

test('mis approve plan, approve config and init --write are approved while questions and the guard both read off, in and out of a run', () => {
  const dir = makeRepo();
  for (const c of THREE) assert.ok(allowed(M(c), dir), `${c}: an empty home`);
  withConfig('{"questions":"off","guard":"off"}', () => { for (const c of THREE) assert.ok(allowed(M(c), dir), `${c}: both written off`); });
  assert.equal(misCli(dir, ['start', '--input', 'x']).code, 0);
  for (const c of THREE) assert.ok(allowed(M(c), dir), `${c}: in a run (only the classification out of a run counts)`);
});

test('the excluded mis subcommands get no decision even with questions and the guard off', () => {
  const dir = makeRepo();
  for (const c of ['approve continue T1', 'approve proposal p1', 'config set questions off', 'config get questions', 'setup', 'setup questions off', 'launch',
    'cancel', 'block x', 'loop cancel', 'loop start x', 'browse goto https://example.invalid', 'deploy run', 'canary', 'team start', 'tty start', 'detach x',
    'wait x', 'design generate x', 'gbrain query x', 'ask x', 'ccg x', 'pair-agent start', 'ios daemon start', 'ios mint x', 'android daemon start',
    'android mint x', 'telemetry sync', 'research x', 'autoresearch x', '3d inspect x', 'upgrade', 'uninstall', 'mcp-setup', 'skill x', 'redact file x',
    'layout write', 'learn add x', 'learn distill x --yes', 'decision supersede D-1 x', 'retro', 'debug scope x', 'freeze x', 'unfreeze', 'second-opinion']) {
    assert.equal(allowed(M(c), dir), false, c);
  }
});

const withPath = (path, fn) => { const prev = process.env.PATH; process.env.PATH = path; try { fn(); } finally { process.env.PATH = prev; } };
const nodeIn = (dir, ...p) => { mkdirSync(join(dir, ...p), { recursive: true }); writeFileSync(join(dir, ...p, 'node'), '#!/bin/sh\nexit 1\n', { mode: 0o755 }); };

test('a repository-local node first on PATH gets no decision: relative, empty and absolute entries, read when the hook runs', () => {
  const dir = makeRepo(), sys = process.env.PATH;
  nodeIn(dir, 'node_modules', '.bin');
  for (const p of [`node_modules/.bin${delimiter}${sys}`, `./node_modules/.bin${delimiter}${sys}`, `${dir}/node_modules/.bin${delimiter}${sys}`]) {
    withPath(p, () => assert.equal(allowed(M('status'), dir), false, p));
  }
  nodeIn(dir);
  withPath(`${delimiter}${sys}`, () => assert.equal(allowed(M('status'), dir), false, 'an empty entry is the current directory'));
  withPath(join(dir, 'missing'), () => assert.equal(allowed(M('status'), dir), false, 'no node on PATH'));
});

test('node is compared by real path: one outside the repository, a link resolving outside and a non-executable one passed over', () => {
  const dir = makeRepo(), sys = process.env.PATH;
  nodeIn(dir, 'node_modules', '.bin');
  mkdirSync(join(dir, 'linked'));
  symlinkSync(process.execPath, join(dir, 'linked', 'node'));
  mkdirSync(join(dir, 'off'));
  writeFileSync(join(dir, 'off', 'node'), '', { mode: 0o644 });
  assert.ok(allowed(M('status'), dir), 'node outside the repository');
  withPath(`linked${delimiter}${sys}`, () => assert.ok(allowed(M('status'), dir), 'a link that resolves outside the repository'));
  withPath(`off${delimiter}${sys}`, () => assert.ok(allowed(M('status'), dir), 'the shell passes over a node that is not executable'));
  withPath(`node_modules/.bin${delimiter}${sys}`, () => assert.ok(allowed('git status', dir), 'only node commands are checked'));
});

test("the repository root's settings count from a subdirectory, and for mis an unreadable settings file keeps the dialog", () => {
  const dir = makeRepo({ 'src/a.js': 'x\n' }), src = join(dir, 'src'), proj = join(dir, '.claude');
  mkdirSync(proj);
  writeFileSync(join(proj, 'settings.json'), JSON.stringify({ permissions: { ask: ['Bash(git status)', 'Bash(node:*)'] } }));
  assert.equal(allowed('git status', src), false, 'a project-root rule seen from a subdirectory');
  assert.equal(allowed(M('status'), src), false, 'a project-root rule seen from a subdirectory');
  writeFileSync(join(proj, 'settings.json'), '{"permissions":');
  assert.equal(allowed(M('status'), src), false, 'invalid JSON at a settings path');
  assert.ok(allowed('git status', src), 'read-only commands skip it as before');
  rmSync(join(proj, 'settings.json'));
  mkdirSync(join(proj, 'settings.local.json'));
  assert.equal(allowed(M('status'), dir), false, 'a directory at a settings path');
  assert.ok(allowed('git status', dir), 'read-only commands skip it as before');
});

// G41 (run 20261202-0757-da3c), security review F3: Before, only cwd's and its git top level's project settings counted, so from a nested
// repository (a submodule, a vendored clone) the ask rules of the project Claude Code was started in were not read; now they are
test('the ask rules of the project Claude Code was started in (CLAUDE_PROJECT_DIR) count from a nested repository; without it, as before', () => {
  const outer = makeRepo(), inner = join(outer, 'vendor', 'lib'), file = join(outer, '.claude', 'settings.json');
  mkdirSync(join(outer, '.claude'));
  writeFileSync(file, JSON.stringify({ permissions: { ask: ['Bash(node:*)', 'Bash(git status)'] } }));
  mkdirSync(inner, { recursive: true });
  git(inner, 'init', '-q');
  for (const c of [M('status'), 'git status']) assert.ok(allowed(c, inner), `${c}: no CLAUDE_PROJECT_DIR`);
  process.env.CLAUDE_PROJECT_DIR = outer;
  try {
    for (const c of [M('status'), 'git status']) assert.equal(allowed(c, inner), false, `${c}: the project's ask rule`);
    writeFileSync(file, '{"permissions":');
    assert.equal(allowed(M('status'), inner), false, 'for mis an unreadable file there keeps the dialog');
    assert.ok(allowed('git status', inner), 'read-only commands skip it as before');
  } finally { delete process.env.CLAUDE_PROJECT_DIR; }
});

test('without settings rules a mis command is approved from a subdirectory too', () => {
  const dir = makeRepo({ 'src/a.js': 'x\n' });
  mkdirSync(join(dir, '.claude'));
  writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ permissions: { ask: ['Bash(npm publish:*)'] } }));
  assert.ok(allowed(M('status'), join(dir, 'src')));
});
