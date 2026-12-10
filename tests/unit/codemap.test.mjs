// run L r4 §2 (c) (run 20261203-2004-2df0): SessionStart builds the codebase map by itself, so its git ls-files passes
// -c core.fsmonitor= (the empty value): a core.fsmonitor hook an agent wrote into .git/config never runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, makeRepo } from '../helpers.mjs';
import { buildCodeMap } from '../../scripts/lib/codemap.mjs';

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

test('buildCodeMap runs no core.fsmonitor hook from .git/config (a plain git status does), and still maps the tracked files', () => {
  const dir = makeRepo({ 'lib/y.go': 'package y\nfunc Gamma() {}\n' }), ran = fsmonitorHook(dir);
  assert.match(buildCodeMap(dir), /^lib\/: Gamma$/m);
  assert.equal(existsSync(ran), false, 'git ls-files ran the hook');
});
