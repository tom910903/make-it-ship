// run N N1 (run 20261203-2004-2df0): which() takes only absolute PATH entries. A relative one (bin, ./bin, node_modules/.bin) is read
// from the cwd, so with such an entry on PATH, a repository's own bin/godot ran in place of the installed Godot (or of BLOCKED).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { which } from '../../scripts/lib/cli-util.mjs';

const tool = (dir) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'godot'), '#!/bin/sh\n', { mode: 0o755 }); };
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mis-which-')));
for (const d of ['bin', 'node_modules/.bin']) tool(join(repo, d));
/** fn() with the cwd in a repository holding bin/godot and node_modules/.bin/godot and PATH set to path; both restored after. */
function inRepo(path, fn) {
  const cwd = process.cwd(), PATH = process.env.PATH;
  process.chdir(repo); process.env.PATH = path;
  try { return fn(); } finally { process.chdir(cwd); process.env.PATH = PATH; }
}

for (const entry of ['bin', './bin', 'node_modules/.bin']) test(`which ignores the relative PATH entry ${entry}, though ${entry}/godot exists from the cwd`, () => {
  inRepo(entry, () => {
    assert.ok(existsSync(join(entry, 'godot')), 'the control: the entry holds the tool from the cwd');
    assert.equal(which('godot'), null);
  });
});

test('which finds the tool under an absolute PATH entry, also after a relative entry that holds it', () => {
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'mis-which-abs-')));
  tool(other);
  assert.equal(inRepo(join(repo, 'bin'), () => which('godot')), join(repo, 'bin', 'godot'));
  assert.equal(inRepo(`bin:${other}`, () => which('godot')), join(other, 'godot'));
});
