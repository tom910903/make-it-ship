// O5 and sm8 (run 20261207-1645-6974): Before, ten git helpers of mis that read the working tree or the index passed no fsmonitor flag, so
// an agent-written core.fsmonitor ran under them (mis redact scan, session, diff-scope, context save, mission-board, layout, ios sync, self-
// improve tournament, gbrain sync, the deepinit_manifest and merge readiness tools), and the others passed core.fsmonitor=false, which a git
// before 2.36 reads as the name of a hook to run; now every one passes -c core.fsmonitor= (the empty value, off in every git). This git reads
// false as off too, so the marker tests of the others (tree-hash, hud-sources, codemap, layout, mis-ship, mis-worktree, mis-3d) passed with
// either value: the last test here pins the value itself. Each case also checks the helper's result, since some of them swallow a failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, write, git, mis, fakeHome, SYS_PATH, ROOT } from '../helpers.mjs';
import { FAKE } from '../fixtures/fake-secrets.mjs';
import { collectEvidence } from '../../scripts/lib/merge-readiness.mjs';
import { tools } from '../../scripts/mcp/tools/knowledge.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };

/** .git/config's core.fsmonitor names a hook that appends to a marker file and prints nothing; git runs it when it reads the index, so
 *  a plain git status (the control) writes the marker. Returns the marker's path, removed again. */
function fsmonitorHook(dir) {
  const d = mkdtempSync(join(tmpdir(), 'mis-fsmonitor-')), hook = join(d, 'hook'), ran = join(d, 'ran');
  writeFileSync(hook, `#!/bin/sh\necho "$@" >> '${ran}'\n`, { mode: 0o755 });
  git(dir, 'config', 'core.fsmonitor', hook);
  spawnSync('git', ['status'], { cwd: dir });
  assert.ok(existsSync(ran), 'the control: a plain git status runs the hook');
  rmSync(ran);
  return ran;
}

test('mis redact scan --history (the git helper of redact.mjs) runs no core.fsmonitor hook from .git/config, and finds the planted key', () => {
  const dir = makeRepo({ 'a.js': `k = "${FAKE.aws}"\n` }), ran = fsmonitorHook(dir);
  const r = mis(dir, ['redact', 'scan', '--history']);
  assert.deepEqual(r.json?.findings.map((f) => `${f.where} ${f.file}`), ['tree a.js', 'history a.js'], r.err);
  assert.equal(existsSync(ran), false, 'the scan ran the hook');
});

test('mis session create, list and remove (gitOut and gitTry of commands-team.mjs) run no core.fsmonitor hook from .git/config', () => {
  const dir = makeRepo(), ran = fsmonitorHook(dir), env = { env: { MIS_TMUX_SOCKET: `mis-test-fsm${process.pid}`, TMUX: '' } };
  const s = ok(mis(dir, ['session', 'create', 'feature', 'x', '--no-baseline'], env));
  writeFileSync(join(s.path, 'wip.txt'), 'x\n');
  assert.equal(ok(mis(dir, ['session', 'list'], env)).find((x) => x.name === 'feat-x')?.dirty, true);
  rmSync(join(s.path, 'wip.txt'));
  assert.equal(ok(mis(dir, ['session', 'remove', 'feat-x'], env)).removed, true);
  assert.equal(existsSync(s.path), false);
  assert.equal(existsSync(ran), false, 'a session command ran the hook');
});

test('mis diff-scope and mis context save (the git helper of commands-flow.mjs) run no core.fsmonitor hook from .git/config', () => {
  const dir = makeRepo({ 'src/a.js': '1\n' }), ran = fsmonitorHook(dir);
  write(dir, { 'src/a.js': '2\n', 'src/b.js': '1\n' });
  assert.deepEqual(ok(mis(dir, ['diff-scope'])).code, ['src/a.js', 'src/b.js']);
  assert.equal(ok(mis(dir, ['context', 'save', 'c1'])).changedFiles, 2);
  assert.equal(existsSync(ran), false, 'diff-scope or context save ran the hook');
});

test('mis mission-board (the git helper of commands-ops.mjs) runs no core.fsmonitor hook from .git/config', () => {
  const dir = makeRepo(), ran = fsmonitorHook(dir);
  write(dir, { 'new.txt': 'x\n' });
  assert.deepEqual(ok(mis(dir, ['mission-board'])).worktrees.map((w) => w.changes), [1]);
  assert.equal(existsSync(ran), false, 'mission-board ran the hook');
});

test('merge readiness evidence (the git helper of merge-readiness.mjs) runs no core.fsmonitor hook from .git/config', () => {
  const dir = makeRepo({ 'a.js': '1\n' }), ran = fsmonitorHook(dir);
  write(dir, { 'a.js': '2\n', 'b.js': '1\n' });
  const ev = collectEvidence(dir);
  assert.deepEqual([ev.changedFiles, ev.untrackedFiles], [['a.js'], ['b.js']]);
  assert.equal(existsSync(ran), false, 'collectEvidence ran the hook');
});

test('mis layout (its git ls-files in layout.mjs) runs no core.fsmonitor hook from .git/config', () => {
  const layout = { paths: ['src/**', '*.md', '.make-it-ship.json'], purposes: { 'src/**': 'application code' }, docs: { human: 'docs', ai: '.ai', languages: ['en', 'ko'] } };
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['node', '-e', 'process.exit(0)'] } }, layout }, 'README.md': '# x\n', 'src/a.js': '1\n' });
  const ran = fsmonitorHook(dir);
  assert.equal(ok(mis(dir, ['layout', '--json'])).files, 3);
  assert.equal(existsSync(ran), false, 'mis layout ran the hook');
});

test('mis ios sync (its git ls-files for the bridge copy in commands-ios.mjs) runs no core.fsmonitor hook from .git/config', () => {
  // the template's copy, so this file names no bridge path (bridge-scan of this repository and mis ship would count it)
  const dir = makeRepo();
  cpSync(join(ROOT, 'templates', 'ios-debug-bridge'), join(dir, 'App'), { recursive: true });
  const ran = fsmonitorHook(dir);
  assert.deepEqual(ok(mis(dir, ['ios', 'sync'])).dest, join(dir, 'App'));
  assert.equal(existsSync(ran), false, 'ios sync ran the hook');
});

test('the deepinit_manifest tool (its git ls-files in knowledge.mjs) runs no core.fsmonitor hook from .git/config', () => {
  const dir = makeRepo({ 'src/a.ts': '', 'src/b.ts': '' }), ran = fsmonitorHook(dir);
  const scan = tools.find((t) => t.name === 'deepinit_manifest').handler({ action: 'scan' }, { cwd: dir });
  assert.equal(scan.directories.find((d) => d.path === 'src')?.fileCount, 2);
  assert.equal(existsSync(ran), false, 'deepinit_manifest ran the hook');
});

test('mis self-improve tournament (the git helper of commands-research.mjs: worktree add, apply, remove) runs no core.fsmonitor hook from .git/config', () => {
  const dir = makeRepo({ '.make-it-ship/score': '1\n' }), ran = fsmonitorHook(dir);
  writeFileSync(join(dir, 'a.diff'), 'diff --git a/.make-it-ship/score b/.make-it-ship/score\n--- a/.make-it-ship/score\n+++ b/.make-it-ship/score\n@@ -1 +1 @@\n-1\n+4\n');
  const bench = `node -e "console.log(JSON.stringify({score:+require('fs').readFileSync('.make-it-ship/score','utf8')}))"`;
  assert.deepEqual(ok(mis(dir, ['self-improve', 'tournament', '--bench', bench, 'a.diff'])).results.map((x) => x.score), [4]);
  assert.equal(existsSync(ran), false, 'the tournament ran the hook');
});

test('mis gbrain sync (the git helper of commands-gbrain.mjs) runs no core.fsmonitor hook from the brain repository\'s .git/config', () => {
  const h = fakeHome(), dir = makeRepo({ 'docs/a.md': '# a\n', 'docs/b.md': '# b\n' });
  writeFileSync(join(h.bin, 'gbrain'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { env: { ...h.env, PATH: `${h.bin}:${SYS_PATH}` } };
  ok(mis(dir, ['gbrain', 'enqueue', 'docs/a.md'], env));
  assert.equal(ok(mis(dir, ['gbrain', 'sync'], env)).committed, true); // the brain repository and its first commit
  const ran = fsmonitorHook(join(h.state, 'brain'));
  ok(mis(dir, ['gbrain', 'enqueue', 'docs/b.md'], env));
  assert.equal(ok(mis(dir, ['gbrain', 'sync'], env)).committed, true);
  assert.equal(existsSync(ran), false, 'gbrain sync ran the hook');
});

// O5: the value itself, which no marker test on this git can tell apart; red before (eight helpers passed core.fsmonitor=false)
test('no git call in scripts/ passes core.fsmonitor=false, which a git before 2.36 reads as a hook named false', () => {
  const mjs = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? mjs(join(d, e.name)) : e.name.endsWith('.mjs') ? [join(d, e.name)] : []));
  assert.deepEqual(mjs(join(ROOT, 'scripts')).filter((f) => readFileSync(f, 'utf8').includes('core.fsmonitor=false')), []);
});
