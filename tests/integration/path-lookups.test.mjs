// X12 (run 20261207-1645-6974): Before, more tool lookups than cli-util's which() (run N N1) took relative PATH entries (bin, ./bin, an
// empty entry read as .), so a repository's own codex, gh, caffeinate, language server or Chrome counted as installed or ran in place of
// the installed one: mis second-opinion detect, mis doctor's coding agents, mis detach's caffeinate, mis deploy's gh, lsp.mjs's which()
// (the language servers, python3 for python_repl, tsc, ast-grep) and Chrome's lookup on Linux; now each takes only absolute entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, mis, fakeHome, SYS_PATH } from '../helpers.mjs';
import { which } from '../../scripts/lib/lsp.mjs';
import { findChrome } from '../../scripts/lib/browse/chrome.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const tools = (dir) => {
  mkdirSync(dir, { recursive: true });
  for (const t of ['codex', 'gh', 'caffeinate', 'google-chrome', 'tool']) writeFileSync(join(dir, t), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return dir;
};
// a repository holding every tool in bin/ and at its root (what an empty PATH entry reads), and an absolute directory holding them too
const repo = makeRepo();
tools(join(repo, 'bin')); tools(repo);
const abs = tools(realpathSync(mkdtempSync(join(tmpdir(), 'mis-abs-bin-'))));
// SYS_PATH keeps /usr/bin, which holds caffeinate on macOS: a PATH of its links without it
const bare = mkdtempSync(join(tmpdir(), 'mis-no-caf-'));
for (const f of readdirSync(SYS_PATH)) if (f !== 'caffeinate') symlinkSync(join(SYS_PATH, f), join(bare, f));
/** fn() with the cwd in the repository, restored after */
function inRepo(fn) {
  const cwd = process.cwd();
  process.chdir(repo);
  try { return fn(); } finally { process.chdir(cwd); }
}
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) assert.fail('timed out'); await new Promise((r) => setTimeout(r, 100)); } };

test('mis second-opinion detect lists no CLI found only under a relative PATH entry; one under an absolute entry still counts', () => {
  for (const rel of ['bin', './bin']) assert.deepEqual(ok(mis(repo, ['second-opinion', 'detect'], { env: { PATH: `${rel}:${bare}` } })).available, [], rel);
  assert.deepEqual(ok(mis(repo, ['second-opinion', 'detect'], { env: { PATH: `bin:${abs}:${bare}` } })).available, [{ name: 'codex', path: join(abs, 'codex') }]);
});

test("mis doctor's coding-agents check names no agent found only under a relative PATH entry", () => {
  const h = fakeHome(), agents = (PATH) => ok(mis(repo, ['doctor'], { env: { ...h.env, PATH } })).checks.find((c) => c.name === 'coding-agents').detail;
  assert.equal(agents(`bin:${bare}`), 'none on PATH');
  assert.equal(agents(`bin:${abs}:${bare}`), 'on PATH: codex');
});

test('mis detach wraps the job in no caffeinate found only under a relative or an empty PATH entry', async () => {
  const h = fakeHome();
  for (const [PATH, caffeinate] of [[`bin:${bare}`, false], [`:${bare}`, false], [`bin:${abs}:${bare}`, true]]) {
    const r = ok(mis(repo, ['detach', '--', 'true'], { env: { ...h.env, PATH } }));
    assert.equal(r.caffeinate, caffeinate, PATH);
    await until(() => existsSync(r.log) && /mis-detach EXIT=/.test(readFileSync(r.log, 'utf8')));
  }
});

test('mis deploy run --dry-run proposes no gh pr checks for a gh found only under a relative PATH entry', () => {
  ok(mis(repo, ['deploy', 'setup', '--deploy-cmd', 'true', '--write'], { env: { PATH: bare } }));
  assert.equal(ok(mis(repo, ['deploy', 'run', '--dry-run'], { env: { PATH: `bin:${bare}` } })).ci, null);
  assert.equal(ok(mis(repo, ['deploy', 'run', '--dry-run'], { env: { PATH: `bin:${abs}:${bare}` } })).ci, 'gh pr checks');
});

test("lsp.mjs's which() (language servers, python3 for python_repl, tsc, ast-grep) takes no relative PATH entry", () => {
  inRepo(() => {
    for (const rel of ['bin', './bin']) assert.equal(which('tool', rel), null, rel);
    assert.equal(which('tool', `bin:${abs}`), join(abs, 'tool'));
  });
});

test("Chrome's lookup on Linux takes no relative PATH entry", () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'linux' });
  try {
    inRepo(() => {
      // not null: a Linux runner may hold a real Chrome in /usr/bin, which the lookup also reads
      assert.notEqual(findChrome({ PATH: 'bin' }), join('bin', 'google-chrome'));
      assert.equal(findChrome({ PATH: `bin:${abs}` }), join(abs, 'google-chrome'));
    });
  } finally { Object.defineProperty(process, 'platform', platform); }
});
