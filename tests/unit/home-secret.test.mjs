import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync, writeFileSync, chmodSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MIS_STATE_HOME = mkdtempSync(join(tmpdir(), 'mis-secret-'));
const { writeSecret, readSecret, homeDir } = await import('../../scripts/lib/home.mjs');
const p = () => join(homeDir(), 'secrets.json');
const mode = () => statSync(p()).mode & 0o777;

test('G49: a new secrets.json is 0600, keys merge, null deletes', () => {
  assert.equal(readSecret('a'), null);
  writeSecret('a', '1');
  assert.equal(mode(), 0o600);
  writeSecret('b', '2');
  assert.equal(readSecret('a'), '1');
  assert.equal(readSecret('b'), '2');
  writeSecret('a', null);
  assert.equal(readSecret('a'), null);
  assert.equal(readSecret('b'), '2');
});

test('G49: an older 0644 file is narrowed to 0600', () => {
  writeFileSync(p(), JSON.stringify({ b: '2' }));
  chmodSync(p(), 0o644);
  writeSecret('c', '3');
  assert.equal(mode(), 0o600);
  assert.equal(readSecret('b'), '2');
});

test('G49: readSecret narrows a wide file', () => {
  chmodSync(p(), 0o644);
  assert.equal(readSecret('c'), '3');
  assert.equal(mode(), 0o600);
  assert.ok(readFileSync(p(), 'utf8').includes('"c"'));
});
