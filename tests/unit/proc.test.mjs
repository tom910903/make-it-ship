// run J Q8 (run 20261203-2004-2df0): runTree decodes stdout and stderr as UTF-8 across reads. Before, each read became a string on its
// own, so a character split between two reads turned into U+FFFD (mis check tails, mis 3d blender and godot output).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTree } from '../../scripts/lib/proc.mjs';

const cwd = mkdtempSync(join(tmpdir(), 'mis-proc-'));
const node = (js, opts = {}) => runTree([process.execPath, '-e', js], { cwd, timeoutMs: 10000, ...opts });

test('runTree keeps 한 whole in stdout and in stderr when its first byte and the rest arrive 300 ms apart', async () => {
  const r = await node(`const b = Buffer.from([0xed, 0x95, 0x9c]), w = (p) => { process.stdout.write(p); process.stderr.write(p); };
    w(b.subarray(0, 1)); setTimeout(() => w(b.subarray(1)), 300);`);
  assert.deepEqual([r.stdout, r.stderr, r.status, r.signal], ['한', '한', 0, null]);
});

test('runTree keeps its exit status, signal and timeout results, drops reads past maxBuffer and captures nothing with capture false', async () => {
  const [exit, signal, slow, big, quiet] = await Promise.all([
    node('process.exit(3)'),
    node('process.kill(process.pid, "SIGTERM"); setTimeout(() => {}, 5000)'),
    node('setTimeout(() => {}, 10000)', { timeoutMs: 200 }),
    node('process.stdout.write("a".repeat(1 << 20))', { maxBuffer: 1 }), // a pipe read holds at most 64 KiB
    node('process.stdout.write("x"); process.stderr.write("y")', { capture: false }),
  ]);
  assert.deepEqual([exit.status, exit.signal, exit.error], [3, null, undefined]);
  assert.deepEqual([signal.status, signal.signal, signal.error], [null, 'SIGTERM', undefined]);
  assert.deepEqual([slow.status, slow.signal, slow.error?.code, slow.error?.message], [null, 'SIGTERM', 'ETIMEDOUT', 'timed out after 200 ms']);
  assert.match(big.stdout, /^a+$/);
  assert.ok(big.stdout.length < 1 << 20, `${big.stdout.length} characters kept of 1 MiB`);
  assert.deepEqual([quiet.stdout, quiet.stderr, quiet.status], ['', '', 0]);
});
