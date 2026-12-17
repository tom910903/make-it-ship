// G52 (run 20261217-1524-d498): mis tokens, the weights and the module's imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../helpers.mjs';
import { weigh, cost } from '../../scripts/lib/tokens.mjs';

test('weigh: input 1, 5-minute writes 1.25, 1-hour writes 2, cache reads 0.1, output 5', () => {
  const u = { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 400, ephemeral_1h_input_tokens: 50 }, cache_creation_input_tokens: 450 };
  assert.equal(weigh(u), 100 + 1.25 * 400 + 2 * 50 + 0.1 * 1000 + 5 * 10);
  assert.equal(weigh({}), 0);
});

test('weigh: without the cache_creation object, cache_creation_input_tokens counts as 5-minute writes', () => {
  assert.equal(weigh({ input_tokens: 1, cache_creation_input_tokens: 80 }), 1 + 1.25 * 80);
});

test('cost: iterations split into main and advisor, raw counts every token but the advisor, no iterations means main = weigh(usage)', () => {
  const it = (type, input, out) => ({ type, input_tokens: input, output_tokens: out, cache_read_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 8, ephemeral_1h_input_tokens: 2 } });
  const c = cost({ input_tokens: 999, output_tokens: 999, iterations: [it('message', 10, 1), it('advisor_message', 1000, 100), it('message', 20, 2)] });
  assert.equal(c.weighted, (10 + 10 + 4 + 10 + 5) + (20 + 10 + 4 + 10 + 10));
  assert.equal(c.advisor, 1000 + 10 + 4 + 10 + 500);
  assert.equal(c.raw, (10 + 8 + 2 + 100 + 1) + (20 + 8 + 2 + 100 + 2));
  const plain = { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 30, cache_creation_input_tokens: 4 };
  assert.deepEqual(cost(plain), { weighted: weigh(plain), advisor: 0, raw: 5 + 4 + 30 + 2 });
});

test('tokens.mjs reads local files only: node:fs, node:path, node:os, node:readline and repository files, never fetch', () => {
  const src = readFileSync(join(ROOT, 'scripts/lib/tokens.mjs'), 'utf8');
  const from = [...src.matchAll(/^import .* from '([^']+)';/gm)].map((m) => m[1]);
  assert.ok(from.length);
  for (const f of from) assert.ok(f.startsWith('./') || ['node:fs', 'node:path', 'node:os', 'node:readline'].includes(f), f);
  assert.doesNotMatch(src, /\bfetch\s*\(|node:https?|node:net|import\(/);
});
