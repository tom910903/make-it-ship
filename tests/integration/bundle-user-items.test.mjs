// The bundle's user-facing items (run 20261207-1645-6974) that a mis command shows: X2 (mis android --serial without adb) and X13 (input
// to a child that exits 0 before reading it). Every mis call gets a temp HOME and state home (fakeHome); stubs on PATH stand in for
// dot and git apply, and the agent command is a shell line, so nothing real runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, mis, fakeHome, SYS_PATH } from '../helpers.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };

// X2 (run 20261207-1645-6974): Before, --serial skipped the device lookup and with it the check for adb, so without adb a command
// failed with adb's own error (spawnSync adb ENOENT); now it is BLOCKED, as Android QA is without adb (mis android devices).
test('X2: mis android with --serial and no adb is BLOCKED, not an adb error', () => {
  const h = fakeHome(), dir = makeRepo(), env = { ...h.env, PATH: `${h.bin}:${SYS_PATH}`, ANDROID_HOME: '', ANDROID_SDK_ROOT: '' };
  for (const a of [['ui'], ['tap', '1', '2'], ['daemon', 'start']]) {
    const r = mis(dir, ['android', ...a, '--serial', 'emulator-5554'], { env });
    assert.equal(r.code, 1, a.join(' '));
    assert.match(r.err, /^mis android: BLOCKED: adb is unavailable \(install Android SDK platform-tools\): Android QA is BLOCKED$/m, a.join(' '));
  }
});

// X13 (run 20261207-1645-6974): a child that exits 0 without reading its input makes the write of that input fail with EPIPE, always
// once the input is past the child's stdin buffer (a socket: about 64 KB on macOS, about 210 KB on Linux), so the input here is 1 MB.
// spawnSync then returns the EPIPE error with the child's own exit status 0. Before, mis skill test took it as a failed agent command;
// now its exit status decides. mis skill graphs, mis self-improve propose (git apply --numstat, then --check) and mis approve proposal
// (git apply) went by the exit status already: these tests pin it (they pass before the fix too).
const BIG = 'x'.repeat(1_000_000);
const epipe = (file, args) => { const r = spawnSync(file, args, { input: BIG, encoding: 'utf8' }); assert.deepEqual([r.error?.code, r.status], ['EPIPE', 0], 'the stub sets up the case'); };
const SKILL = (name, body) => `---\nname: ${name}\ndescription: Use when a test needs a learned skill.\ntriggers: [${name} trigger]\n---\n\n${body}`;

test('X13: mis skill test takes an agent command that exits 0 without reading its prompt as the run it is', () => {
  const h = fakeHome(), dir = makeRepo({ '.make-it-ship/skills/big/SKILL.md': SKILL('big', '# Big\n\nSay PICKED.\n'), 'scenario.json': JSON.stringify({ prompt: BIG, expect: ['PICKED'] }) });
  epipe('sh', ['-c', 'echo PICKED']);
  const r = ok(mis(dir, ['skill', 'test', 'big', 'scenario.json'], { env: { ...h.env, MIS_SKILL_TEST_CMD: 'echo PICKED' } }));
  assert.deepEqual([r.status, r.scenarios[0].baseline.pass, r.scenarios[0].withSkill.pass], ['NO_RED', true, true]);
});

test('X13: mis skill graphs writes what a dot that exits 0 without reading its input printed', () => {
  const h = fakeHome(), dir = makeRepo({ '.make-it-ship/skills/drawn/SKILL.md': SKILL('drawn', `# Drawn\n\n\`\`\`dot\ndigraph flow { a -> b }\n// ${BIG}\n\`\`\`\n`) });
  writeFileSync(join(h.bin, 'dot'), '#!/bin/sh\necho "<svg/>"\n', { mode: 0o755 });
  epipe(join(h.bin, 'dot'), ['-Tsvg']);
  const r = ok(mis(dir, ['skill', 'graphs', 'drawn'], { env: h.env }));
  assert.deepEqual(r.files.map((f) => readFileSync(f, 'utf8')), ['<svg/>\n']);
});

test('X13: mis self-improve propose and mis approve proposal take a git apply that exits 0 without reading the patch as the success it is', () => {
  const h = fakeHome(), dir = makeRepo({ 'CLAUDE.md': 'old\n', 'big.diff': `--- a/CLAUDE.md\n+++ b/CLAUDE.md\n@@ -1 +1 @@\n-old\n+${BIG}\n` });
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  // git apply prints its numstat (only for --numstat) and exits 0 without reading the patch; every other git call is the real git
  writeFileSync(join(h.bin, 'git'), `#!/bin/sh\nif [ "$1" = apply ]; then case " $* " in *" --numstat "*) printf '1\\t1\\tCLAUDE.md\\000' ;; esac; exit 0; fi\nexec '${real}' "$@"\n`, { mode: 0o755 });
  epipe(join(h.bin, 'git'), ['apply', '--check', '-']);
  const p = ok(mis(dir, ['self-improve', 'propose', 'big', '--patch', 'big.diff'], { env: h.env }));
  assert.deepEqual([p.status, p.paths], ['proposed', ['CLAUDE.md']]);
  const a = ok(mis(dir, ['approve', 'proposal', p.id, '--sha', p.patchSha.slice(0, 12)], { env: h.env }));
  assert.deepEqual([a.status, a.paths], ['applied', ['CLAUDE.md']]);
});
