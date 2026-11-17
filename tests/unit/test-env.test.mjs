import { test } from 'node:test';
import assert from 'node:assert/strict';

// helpers.mjs is imported here, after the variables are set (each test file runs in its own process): a static import would run first and check nothing.
test('importing the test helpers removes an inherited MIS_CLI and MIS_CHECK, so a suite run by mis check spawns mis as a user would', async () => {
  process.env.MIS_CLI = '/x/scripts/mis.mjs'; process.env.MIS_CHECK = 'unit'; process.env.FORCE_COLOR = '3';
  await import('../helpers.mjs');
  assert.equal(process.env.MIS_CLI, undefined);
  assert.equal(process.env.MIS_CHECK, undefined);
  assert.equal(process.env.FORCE_COLOR, undefined, 'a fixture server would print its port as a colored number');
});
