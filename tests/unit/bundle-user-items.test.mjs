// The bundle's user-facing items (run 20261207-1645-6974) that a library call shows: X1 (the memory store's core.bare) and X14
// (__proto__ in a wiki page). The mis commands' items are in tests/integration/bundle-user-items.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { makeRepo, git } from '../helpers.mjs';
import { folderNames, projectKey } from '../../scripts/lib/memstore.mjs';
import { WIKI_DIR, allPages, readPage } from '../../scripts/lib/wiki.mjs';

// X1 (run 20261207-1645-6974): Before, the memory store read core.bare from every config file, so a global core.bare false
// (~/.gitconfig) made a linked worktree of a bare repository whose core.bare moved to config.worktree (it reads core.bare unset) look
// like a separate-git-dir repository and keyed it by its own path; now only the repository's own setting (local or worktree scope)
// counts, so it keeps the folder above, and separate-git-dir repositories, with core.bare in config or in config.worktree, keep their
// working trees. No remote, so the keys are paths.
test('X1: a global core.bare false does not change a project key; the repository\'s own core.bare false, local or per worktree, still does', () => {
  const p = realpathSync(mkdtempSync(join(tmpdir(), 'mis-parent-'))), bare = join(p, 'mirror.git'), wt = join(p, 'wt'), holder = join(p, 'store');
  const [sep, sepWt] = ['sep', 'sep-wt'].map((n) => join(p, n));
  git(p, 'init', '-q', '--bare', bare);
  git(makeRepo(), 'push', '-q', bare, 'main');
  git(bare, 'config', 'extensions.worktreeConfig', 'true'); git(bare, 'config', '--unset', 'core.bare'); git(bare, 'config', '--worktree', 'core.bare', 'true');
  git(bare, 'worktree', 'add', '-q', wt, 'main');
  mkdirSync(holder);
  for (const w of [sep, sepWt]) git(p, 'init', '-q', '-b', 'main', '--separate-git-dir', join(holder, `${basename(w)}.git`), w);
  git(sepWt, 'config', 'extensions.worktreeConfig', 'true'); git(sepWt, 'config', '--unset', 'core.bare'); git(sepWt, 'config', '--worktree', 'core.bare', 'false');
  const global = join(p, 'global.gitconfig'), old = process.env.GIT_CONFIG_GLOBAL;
  writeFileSync(global, '[core]\n\tbare = false\n');
  process.env.GIT_CONFIG_GLOBAL = global;
  try {
    const view = (cwd) => [projectKey(cwd), folderNames(cwd)];
    assert.deepEqual([wt, sep, sepWt].map(view), [[{ key: p, name: basename(p) }, ['wt', basename(p)]], [{ key: sep, name: 'sep' }, ['sep']],
      [{ key: sepWt, name: 'sep-wt' }, ['sep-wt']]]);
  } finally {
    if (old === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = old;
  }
});

// X14 (run 20261207-1645-6974): Before, the frontmatter went into a plain object, so a __proto__: line with an object value became that
// object's prototype and the page read its title and fields from it; now the object has no prototype, so __proto__ is a key nothing reads.
test('X14: a __proto__: line in a wiki page\'s frontmatter changes no prototype: no title or field comes from it', () => {
  const dir = makeRepo(), wiki = join(dir, WIKI_DIR);
  mkdirSync(wiki, { recursive: true });
  writeFileSync(join(wiki, 'only-proto.md'), '---\n__proto__: {"title":"Injected","tags":["x"]}\n---\n\n# Injected\n');
  writeFileSync(join(wiki, 'real.md'), '---\ntitle: "Real"\n__proto__: {"category":"decision","confidence":"high","tags":["x"]}\n---\n\n# Real\n');
  assert.equal(readPage(dir, 'only-proto'), null, 'no title of its own, so it does not parse');
  const real = readPage(dir, 'real');
  assert.deepEqual([real.fm.title, real.fm.category, real.fm.confidence, real.fm.tags], ['Real', 'reference', 'medium', []]);
  assert.deepEqual([allPages(dir).pages.map((x) => x.name), allPages(dir).unparseable], [['real'], ['only-proto']]);
  assert.equal({}.title, undefined, 'Object.prototype untouched');
});
