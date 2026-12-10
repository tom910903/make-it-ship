// G3 (run 20261201-1556-f925): changed3d lists the change's 3D files and 3D dependencies for the verdict. A failed git diff throws, and
// verdictContext turns that into its own reason: never a finding, never the amend guidance, never an exception.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, write, git, mis } from '../helpers.mjs';
import { changed3d, changedManifests } from '../../scripts/lib/deps.mjs';
import { createRun } from '../../scripts/lib/state.mjs';
import { treeHash } from '../../scripts/lib/tree-hash.mjs';
import { verdictContext } from '../../scripts/lib/commands.mjs';
import { verdict } from '../../scripts/lib/verdict.mjs';

const GONE = '0123456789abcdef0123456789abcdef01234567'; // a well-formed commit id that no test repository has

test('changed3d with a missing base commit throws; verdictContext turns the failure into the could-not-run reason, never a finding, the amend guidance or an exception', () => {
  // no .make-it-ship.json, so no dependency manifests: with them changedManifests throws first (critic round 2 note 9)
  const dir = makeRepo({ 'README.md': '# x\n' });
  write(dir, { 'assets/Lamp.GLB': 'glTF' });
  assert.throws(() => changed3d(dir, GONE, treeHash(dir)), (e) => String(e.stderr).includes(`fatal: bad object ${GONE}`));
  const state = { baseCommit: GONE, mode: 'quick', plan: { goal: 'g', tasks: [] } };
  const ctx = verdictContext({ state }, dir);
  assert.deepEqual([ctx.undeclared3d, ctx.undeclared3dError], [[], `fatal: bad object ${GONE}`]);
  const { reasons } = verdict(state, ctx);
  assert.ok(reasons.includes(`the undeclared-3D check could not run (fatal: bad object ${GONE}): fix the repository, then mis verdict again`), reasons.join('\n'));
  assert.ok(!reasons.some((r) => r.startsWith('3D in the change') || r.includes('mis approve plan')), reasons.join('\n'));
});

// critic round 2 note 8: a user's diff.noprefix or diff.mnemonicPrefix must not change the +++ headers changed3d reads
test('changed3d names every 3D dependency on an added line, whatever the user\'s diff prefixes are, also in a directory with a space (git ends that +++ header with a tab)', () => {
  const dir = makeRepo({ 'my app/package.json': { name: 'x' } });
  git(dir, 'config', 'diff.noprefix', 'true');
  git(dir, 'config', 'diff.mnemonicPrefix', 'true');
  write(dir, { 'my app/package.json': '{ "name": "x", "dependencies": { "@types/three": "^0.170.0", "three": "^0.170.0", "@react-three/fiber": "^8.17.10" } }\n' });
  assert.deepEqual(changed3d(dir, git(dir, 'rev-parse', 'HEAD'), treeHash(dir)), ['my app/package.json (three)', 'my app/package.json (@react-three/fiber)']);
});

// G3 (run 20261201-1556-f925, review F4): the repository's attributes, a type change, an odd name, a crafted base commit and the user's
// pathspec variables neither hide a 3D finding nor reach git as an option.
test('changed3d (review F4): a .gitattributes "package.json -diff" does not hide the added three line (--text)', () => {
  const dir = makeRepo({ 'package.json': '{ "name": "x" }\n', '.gitattributes': 'package.json -diff\n' });
  write(dir, { 'package.json': '{ "name": "x", "dependencies": { "three": "^0.170.0" } }\n' });
  assert.deepEqual(changed3d(dir, git(dir, 'rev-parse', 'HEAD'), treeHash(dir)), ['package.json (three)']);
});

test('changed3d (review F4): a symlink at the base commit that is now a .glb file counts (a type change, --diff-filter=AMT)', () => {
  const dir = makeRepo();
  symlinkSync('README.md', join(dir, 'lamp.glb'));
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'link');
  rmSync(join(dir, 'lamp.glb'));
  write(dir, { 'lamp.glb': 'glTF' });
  assert.deepEqual(changed3d(dir, git(dir, 'rev-parse', 'HEAD'), treeHash(dir)), ['lamp.glb']);
});

test('changed3d (review F4): a 3D file whose path holds a double quote is named as it is, not C-quoted (-z)', () => {
  const dir = makeRepo();
  write(dir, { 'we"ird/Lamp.glb': 'glTF' });
  assert.deepEqual(changed3d(dir, git(dir, 'rev-parse', 'HEAD'), treeHash(dir)), ['we"ird/Lamp.glb']);
});

test('changed3d (review F4): a base commit that is not a commit id (--output=x) never reaches git: it throws, verdictContext gives the could-not-run reason, and no file x is written', () => {
  const dir = makeRepo(), NOT_ID = 'base commit "--output=x" is not a commit id';
  assert.throws(() => changed3d(dir, '--output=x', treeHash(dir)), { message: NOT_ID });
  const state = { baseCommit: '--output=x', mode: 'quick', plan: { goal: 'g', tasks: [] } };
  const ctx = verdictContext({ state }, dir);
  assert.deepEqual([ctx.undeclared3d, ctx.undeclared3dError], [[], NOT_ID]);
  assert.ok(verdict(state, ctx).reasons.includes(`the undeclared-3D check could not run (${NOT_ID}): fix the repository, then mis verdict again`));
  assert.equal(existsSync(join(dir, 'x')), false, 'git never read --output=x');
});

// X9 (run 20261207-1645-6974): Before, changedManifests and changedFiles handed the run's base to git as it was, so a base of --output=x
// made git diff write the file x; now they refuse a base that is not a commit id with changed3d's error, before git runs
test('changedManifests and changedFiles (mis report) refuse a base commit that is not a commit id (--output=x): no file x is written', () => {
  const dir = makeRepo(), NOT_ID = 'base commit "--output=x" is not a commit id';
  assert.throws(() => changedManifests(dir, '--output=x', treeHash(dir), ['package.json']), { message: NOT_ID });
  assert.equal(existsSync(join(dir, 'x')), false, 'changedManifests: git never read --output=x');
  createRun(dir, { input: { kind: 'text', text: 'x' }, baseCommit: '--output=x' });
  assert.deepEqual(mis(dir, ['report']).err, `mis report: ${NOT_ID}\n`);
  assert.equal(existsSync(join(dir, 'x')), false, 'changedFiles: git never read --output=x');
  assert.deepEqual(changedManifests(dir, null, treeHash(dir), ['package.json']), [], 'no base: the empty tree, as before');
});

test('changed3d (review F4): GIT_LITERAL_PATHSPECS, or GIT_GLOB_PATHSPECS with GIT_NOGLOB_PATHSPECS, in the environment does not change the :(glob,icase) pathspecs', () => {
  const dir = makeRepo({ 'package.json': '{ "name": "x" }\n' });
  write(dir, { 'assets/Lamp.GLB': 'glTF', 'package.json': '{ "name": "x", "dependencies": { "three": "1" } }\n' });
  const base = git(dir, 'rev-parse', 'HEAD'), tree = treeHash(dir); // before the variables: the tree hash runs git too
  for (const vars of [['GIT_LITERAL_PATHSPECS'], ['GIT_GLOB_PATHSPECS', 'GIT_NOGLOB_PATHSPECS']]) {
    for (const v of vars) process.env[v] = '1';
    try { assert.deepEqual(changed3d(dir, base, tree), ['assets/Lamp.GLB', 'package.json (three)'], vars.join(' ')); } finally { for (const v of vars) delete process.env[v]; }
  }
});

// G3 (run 20261201-1556-f925, review F9): Before, a name holding a newline reached the verdict reason and the report's section 6 as it was
// (-z), so its lines read as the report's own; now a name with a control character is JSON-quoted, on one line (quotes stay raw, above).
test('changed3d (review F9): a 3D file whose name holds a newline is named on one line, JSON-quoted, in the finding and the verdict reason', () => {
  const dir = makeRepo();
  write(dir, { 'evil\n## 7. injected heading\nz.glb': 'glTF' });
  const state = { baseCommit: git(dir, 'rev-parse', 'HEAD'), mode: 'quick', plan: { goal: 'g', tasks: [] } };
  const ctx = verdictContext({ state }, dir);
  assert.deepEqual(ctx.undeclared3d, ['"evil\\n## 7. injected heading\\nz.glb"']);
  const reason = verdict(state, ctx).reasons.find((r) => r.startsWith('3D in the change'));
  assert.ok(reason && !reason.includes('\n'), reason);
});

test('changed3d (review F9): a 3D dependency name holding a carriage return (a line ending in Markdown) is JSON-quoted too', () => {
  const dir = makeRepo({ 'package.json': '{ "name": "x" }\n' });
  write(dir, { 'package.json': '{ "name": "x", "dependencies": { "@react-three/a\rb": "1" } }\n' });
  assert.deepEqual(changed3d(dir, git(dir, 'rev-parse', 'HEAD'), treeHash(dir)), ['"package.json (@react-three/a\\rb)"']);
});
