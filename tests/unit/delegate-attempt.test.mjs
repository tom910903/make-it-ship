// G49 (run 20261216-1039-cadc): attempt helpers, in a temporary git repository with stub CLIs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { brief, runAttempt, changedPaths, resetTo, commitAll, testHashes, pathsWithKey } from '../../scripts/lib/delegate-attempt.mjs';

const RUN = '20261216-1039-cadc', TASK = 'T1', KEY = 'local-key-abc';
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
let tmp, main, wt, bin, base, oldPath;

before(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mis-attempt-')));
  main = join(tmp, 'main'); mkdirSync(main);
  git(main, 'init', '-q', '-b', 'master');
  git(main, 'config', 'user.email', 't@t'); git(main, 'config', 'user.name', 't');
  writeFileSync(join(main, '.gitignore'), 'node_modules/\n.venv/\nbuild.log\n');
  writeFileSync(join(main, 'a.txt'), 'a\n');
  git(main, 'add', '-A'); git(main, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init');
  wt = join(main, '.worktrees', `${RUN}-${TASK}`);
  git(main, 'worktree', 'add', '-q', '-b', `mis/${RUN}/${TASK}`, wt);
  base = git(wt, 'rev-parse', 'HEAD');
  bin = join(tmp, 'bin'); mkdirSync(bin);
  const stub = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  stub('codex', `echo "seen=[$MIS_LOCAL_API_KEY]" > "$SEEN_DIR/codex"; echo '{"usage":{"input_tokens":3,"output_tokens":4}}'`);
  stub('gemini', `echo "seen=[$MIS_LOCAL_API_KEY]" > "$SEEN_DIR/gemini"; echo "this run mentions quota but passes"`);
  stub('opencode', `echo "key is $MIS_LOCAL_API_KEY"; echo "err $MIS_LOCAL_API_KEY" >&2; echo "disabled=$OPENCODE_DISABLE_CLAUDE_CODE"; exit "\${STUB_EXIT:-0}"`);
  oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`; process.env.SEEN_DIR = tmp;
});
after(() => { process.env.PATH = oldPath; rmSync(tmp, { recursive: true, force: true }); });

test('brief lists task, worktree, files minus tests, tests, run command and rules', () => {
  const t = { id: 'T1', title: 'Do it', acceptance: ['works'], design: 'use x', files: ['src/a.mjs', 'tests/a.test.mjs'], tests: ['tests/a.test.mjs'], testCommand: ['node', '--test', 'tests/a.test.mjs'] };
  const b = brief(t, '/w');
  for (const s of ['T1', 'Do it', '/w', 'works', 'use x', 'src/a.mjs', 'Run: node --test tests/a.test.mjs', 'STATUS: DONE|BLOCKED']) assert.ok(b.includes(s), s);
  assert.match(b, /never (edit|change) (the )?tests/i);
  assert.equal(b.split('Files you may change')[1].split('Tests')[0].includes('a.test.mjs'), false);
});

test('runAttempt: pass returns tokens; codex and gemini never see MIS_LOCAL_API_KEY; a passing quota mention is not exhausted', () => {
  const log = join(tmp, 'c.log');
  const c = runAttempt({ provider: 'codex', role: 'implementer', brief: 'b', wt, key: KEY, timeoutMs: 5000, log });
  assert.equal(c.exit, 0); assert.deepEqual(c.tokens, { input: 3, output: 4 });
  assert.equal(readFileSync(join(tmp, 'codex'), 'utf8').trim(), 'seen=[]');
  const g = runAttempt({ provider: 'gemini', role: 'implementer', brief: 'b', wt, key: KEY, timeoutMs: 5000 });
  assert.equal(readFileSync(join(tmp, 'gemini'), 'utf8').trim(), 'seen=[]');
  assert.equal(g.quota, false);
});

test('runAttempt: the local key reaches only opencode and leaves no log or tail', () => {
  const log = join(tmp, 'o.log');
  const r = runAttempt({ provider: 'local', role: 'implementer', brief: 'b', wt, model: 'm', key: KEY, timeoutMs: 5000, log });
  assert.equal(r.exit, 0); assert.ok(!r.tail.includes(KEY)); assert.ok(r.tail.includes('key is ***'));
  assert.ok(!readFileSync(log, 'utf8').includes(KEY)); assert.ok(readFileSync(log, 'utf8').includes('disabled=1'));
});

test('runAttempt: failed exit with a quota message is exhausted; a timeout is not', () => {
  process.env.STUB_EXIT = '1';
  try {
    writeFileSync(join(bin, 'gemini'), '#!/bin/sh\necho "429 RESOURCE_EXHAUSTED" >&2; exit 1\n');
    const q = runAttempt({ provider: 'gemini', role: 'implementer', brief: 'b', wt, key: KEY, timeoutMs: 5000 });
    assert.equal(q.exit, 1); assert.equal(q.quota, true); assert.equal(q.timedOut, false);
    writeFileSync(join(bin, 'codex'), '#!/bin/sh\nexec sleep 5\n');
    const t = runAttempt({ provider: 'codex', role: 'implementer', brief: 'b', wt, key: KEY, timeoutMs: 300 });
    assert.equal(t.timedOut, true); assert.equal(t.exit, 'timeout'); assert.equal(t.quota, false);
  } finally { delete process.env.STUB_EXIT; }
});

test('changedPaths, resetTo and commitAll: ready-time ignored folders stay, attempt ignored files go, .opencode stays', () => {
  mkdirSync(join(wt, 'node_modules/x'), { recursive: true }); writeFileSync(join(wt, 'node_modules/x/index.js'), 'x');
  mkdirSync(join(wt, '.opencode')); writeFileSync(join(wt, '.opencode/opencode.json'), '{}');
  const ready = changedPaths(wt, base).ignored;
  assert.deepEqual(ready, ['node_modules/']);
  writeFileSync(join(wt, 'a.txt'), 'changed\n'); writeFileSync(join(wt, 'new.txt'), 'n'); writeFileSync(join(wt, 'build.log'), 'l');
  const c = changedPaths(wt, base);
  assert.deepEqual(c.paths.sort(), ['a.txt', 'new.txt']);
  assert.deepEqual(c.ignored.sort(), ['build.log', 'node_modules/']);
  resetTo(main, RUN, TASK, wt, base, ready);
  assert.equal(readFileSync(join(wt, 'a.txt'), 'utf8'), 'a\n');
  assert.ok(!existsSync(join(wt, 'new.txt'))); assert.ok(!existsSync(join(wt, 'build.log')));
  assert.ok(existsSync(join(wt, 'node_modules/x/index.js'))); assert.ok(existsSync(join(wt, '.opencode/opencode.json')));
  assert.equal(commitAll(main, RUN, TASK, wt, 'nothing'), null);
  writeFileSync(join(wt, 'b.txt'), 'b');
  const sha = commitAll(main, RUN, TASK, wt, 'T1: b');
  assert.equal(sha, git(wt, 'rev-parse', 'HEAD'));
  resetTo(main, RUN, TASK, wt, base, ready);
  assert.ok(!existsSync(join(wt, 'b.txt')));
});

test('resetTo and commitAll refuse anything but the task worktree; the uncommitted file survives', () => {
  writeFileSync(join(main, 'keep.txt'), 'k');
  assert.throws(() => resetTo(main, RUN, TASK, main, base, []), /task worktree/);
  assert.throws(() => commitAll(main, RUN, TASK, main, 'x'), /task worktree/);
  assert.ok(existsSync(join(main, 'keep.txt')));
  const linked = join(tmp, 'linked');
  git(main, 'worktree', 'add', '-q', '-b', 'other', linked);
  writeFileSync(join(linked, 'keep.txt'), 'k');
  assert.throws(() => resetTo(linked, RUN, TASK, linked, base, []), /task worktree/);
  assert.throws(() => resetTo(main, RUN, 'T2', wt, base, []), /task worktree/); // right folder, wrong task
  assert.ok(existsSync(join(linked, 'keep.txt')));
});

test('testHashes returns git hash-object per file', () => {
  const h = testHashes(wt, ['a.txt']);
  assert.equal(h['a.txt'], git(wt, 'hash-object', 'a.txt'));
});

test('changedPaths lists both sides of a staged rename, and counts a tracked or staged .opencode path (only mis\'s untracked install is left out)', () => {
  const tip = git(wt, 'rev-parse', 'HEAD');
  git(wt, 'mv', 'a.txt', 'moved.txt');
  mkdirSync(join(wt, '.opencode'), { recursive: true }); writeFileSync(join(wt, '.opencode/k.txt'), 'k'); git(wt, 'add', '-f', '.opencode/k.txt');
  const c = changedPaths(wt, tip);
  assert.deepEqual(c.paths.sort(), ['.opencode/k.txt', 'a.txt', 'moved.txt']);
  resetTo(main, RUN, TASK, wt, tip, []);
  assert.equal(readFileSync(join(wt, 'a.txt'), 'utf8'), 'a\n');
});

test('commitAll with a tip: the provider\'s own commits are dropped, one commit carries the net change; pathsWithKey reads staged and unstaged', () => {
  const tip = git(wt, 'rev-parse', 'HEAD');
  writeFileSync(join(wt, 'k.txt'), `secret ${KEY}\n`); git(wt, 'add', 'k.txt');
  git(wt, '-c', 'commit.gpgsign=false', '-c', 'user.name=P', '-c', 'user.email=p@x', 'commit', '-qm', 'provider commit');
  writeFileSync(join(wt, 'k.txt'), 'clean\n');
  writeFileSync(join(wt, 'u.txt'), `untracked ${KEY}\n`); writeFileSync(join(wt, 'plain.txt'), 'x');
  assert.deepEqual(pathsWithKey(wt, tip, KEY, ['k.txt', 'u.txt', 'plain.txt']), ['u.txt']);
  git(wt, 'rm', '-q', '--cached', 'k.txt'); writeFileSync(join(wt, 'k.txt'), `again ${KEY}\n`); git(wt, 'add', 'k.txt'); writeFileSync(join(wt, 'k.txt'), 'clean\n');
  assert.deepEqual(pathsWithKey(wt, tip, KEY, ['k.txt']), [], 'the working tree, as mis add -A will stage it, is clean');
  rmSync(join(wt, 'u.txt'));
  const sha = commitAll(main, RUN, TASK, wt, 'T1: net', tip);
  assert.equal(git(wt, 'rev-parse', 'HEAD~1'), tip);
  assert.equal(git(wt, 'log', '--format=%s', `${tip}..HEAD`), 'T1: net');
  assert.equal(sha, git(wt, 'rev-parse', 'HEAD'));
  assert.ok(!git(wt, 'log', '-p', `${tip}..HEAD`).includes(KEY));
  resetTo(main, RUN, TASK, wt, tip, []);
});

test('commitAll tells a refused soft reset (a merge left in progress) from nothing to commit', () => {
  const tip = git(wt, 'rev-parse', 'HEAD');
  git(wt, 'checkout', '-q', '-b', 'side'); writeFileSync(join(wt, 's.txt'), 's'); git(wt, 'add', 's.txt');
  git(wt, '-c', 'commit.gpgsign=false', '-c', 'user.name=P', '-c', 'user.email=p@x', 'commit', '-qm', 'side');
  git(wt, 'checkout', '-q', `mis/${RUN}/${TASK}`);
  git(wt, '-c', 'user.name=P', '-c', 'user.email=p@x', 'merge', '--no-ff', '--no-commit', 'side');
  assert.equal(commitAll(main, RUN, TASK, wt, 'x', tip), false);
  git(wt, 'merge', '--abort'); git(wt, 'branch', '-q', '-D', 'side');
  assert.equal(commitAll(main, RUN, TASK, wt, 'x', tip), null);
});
