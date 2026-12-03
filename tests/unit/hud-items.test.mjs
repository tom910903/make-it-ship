// HUD presets and the user's changes to them (hud-items.mjs): which parts the status line renders, in which order and rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, isCustom, isItem, isPreset, presetName, resolveHudItems } from '../../scripts/lib/hud-items.mjs';

const rows = (list) => list.join(' ').split(' br ').map((r) => r.split(' '));

test('no config: the focused preset; an unknown or prototype preset name falls back to it', () => {
  for (const sl of [undefined, {}, { preset: 'nope' }, { preset: 'toString' }, { chain: 'x' }]) assert.deepEqual(resolveHudItems(sl), PRESETS.focused, JSON.stringify(sl));
  assert.equal(presetName({ preset: 'toString' }), 'focused');
  assert.deepEqual(resolveHudItems({ preset: 'full' }), PRESETS.full);
});

test('remove drops preset parts; add puts a part next to its neighbours in the full preset, in the same row', () => {
  // G40 (run 20261203-2004-2df0): focused has every part of full but worktree, agent, output-style, vim and apikey (its session row)
  assert.deepEqual(rows(resolveHudItems({ add: ['worktree'] }))[2], ['session', 'worktree'], 'worktree: after session, third row');
  assert.deepEqual(rows(resolveHudItems({ add: ['apikey', 'agent'] }))[2], ['session', 'agent', 'apikey'], 'agent and apikey: in full\'s order, whatever the order added');
  assert.deepEqual(resolveHudItems({ preset: 'minimal', add: ['git'] }), ['git', 'model', 'effort', 'fast', 'ctx', '5h', '7d', 'spend', 'loop', 'frozen', 'agents', 'todo'],
    'minimal has no git row: before the part nearest after it in full (model)');
  assert.deepEqual(resolveHudItems({ preset: 'minimal', remove: ['ctx', 'spend'] }), ['model', 'effort', 'fast', '5h', '7d', 'loop', 'frozen', 'agents', 'todo']);
  assert.deepEqual(resolveHudItems({ preset: 'minimal', add: ['ctx', 'br', 'toString'], remove: ['fast'] }), ['model', 'effort', 'ctx', '5h', '7d', 'spend', 'loop', 'frozen', 'agents', 'todo'],
    'a part already in the preset, br and unknown names are ignored');
  assert.ok(!resolveHudItems({ add: ['cost'], remove: ['cost'] }).includes('cost'), 'remove wins');
});

test('every part missing from focused or minimal, added in any order, comes before agents-list', () => {
  const parts = PRESETS.full.filter((k) => k !== 'br');
  for (const preset of ['focused', 'minimal']) {
    const missing = parts.filter((k) => !PRESETS[preset].includes(k));
    for (const add of [missing, [...missing].reverse()].flatMap((m) => m.map((_, i) => [...m.slice(i), ...m.slice(0, i)]))) {
      const list = resolveHudItems({ preset, add });
      assert.equal(list.at(-1), 'agents-list', `${preset} + ${add.join(' ')}`);
      assert.deepEqual(list.filter((k) => k !== 'br').sort(), [...parts].sort(), 'every part once');
    }
  }
});

test('custom: the list as written (rows included); a 0.8.0 config with only items is custom; a named preset wins over leftover items', () => {
  assert.deepEqual(resolveHudItems({ preset: 'custom', items: ['cost', 'br', 'model', 'nope', 'constructor'] }), ['cost', 'br', 'model']);
  assert.deepEqual(resolveHudItems({ items: ['model', 'ctx'] }), ['model', 'ctx']);
  assert.equal(isCustom({ items: ['model'] }), true);
  assert.deepEqual(resolveHudItems({ preset: 'minimal', items: ['model'] }), PRESETS.minimal);
  assert.deepEqual(resolveHudItems({ preset: 'custom' }), [], 'custom without items: the head alone');
});

test('run (the MIS run segment) goes only in a custom list: in add or remove on a preset it is ignored', () => {
  assert.equal(isItem('run'), true);
  assert.deepEqual(resolveHudItems({ add: ['run'] }), PRESETS.focused);
  assert.deepEqual(resolveHudItems({ preset: 'minimal', add: ['run', 'git'] }), ['git', ...PRESETS.minimal]);
  assert.deepEqual(resolveHudItems({ remove: ['run'] }), PRESETS.focused);
  assert.deepEqual(resolveHudItems({ preset: 'custom', items: ['model', 'br', 'run'] }), ['model', 'br', 'run']);
});

test('names are own keys only', () => {
  for (const k of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) { assert.equal(isItem(k), false, k); assert.equal(isPreset(k), false, k); }
  assert.equal(isItem('git'), true);
  assert.equal(isPreset('full'), true);
});
