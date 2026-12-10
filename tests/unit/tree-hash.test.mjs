// run L r4 §2 (c) (run 20261203-2004-2df0): the tree hash runs with no prompt (mis check, verdict, status) and by itself (the status
// line), so every git call in tree-hash.mjs passes -c core.fsmonitor= (the empty value): a core.fsmonitor hook an agent wrote into
// .git/config never runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, makeRepo } from '../helpers.mjs';
import { treeHash } from '../../scripts/lib/tree-hash.mjs';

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

test('treeHash runs no core.fsmonitor hook from .git/config (a plain git status does), and the hash stays the same', () => {
  const dir = makeRepo({ 'a.txt': 'a\n', 'docs/make-it-ship/plans/p.md': '# plan\n' }); // a plan: the git add -f of the inputs runs too
  const h = treeHash(dir), ran = fsmonitorHook(dir);
  assert.equal(treeHash(dir), h);
  assert.equal(existsSync(ran), false, 'no git call of the tree hash ran the hook');
});
