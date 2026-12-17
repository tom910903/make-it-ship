// G52 (run 20261217-1524-d498): mis status --counts prints the small record summary the record checks read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, mis } from '../helpers.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const REVIEW = 'VERDICT: SHIP\nBLOCKING: 0\nMAJOR: 0\n\nThe plan is sound: a body of a review.\n';

test('mis status --counts: the fields, the last 8 reviews, under 4 KB with 40 reviews, decisions as decision search --all lists them', () => {
  const dir = makeRepo();
  ok(mis(dir, ['start', '--input', 'x']));
  for (let i = 0; i < 40; i++) ok(mis(dir, ['review', 'add', 'plan-critic', '-'], { input: REVIEW }));
  ok(mis(dir, ['note', 'dep', 'one']));
  for (const q of ['a?', 'b?']) ok(mis(dir, ['interview', 'add', JSON.stringify({ question: q, impact: 'HIGH' })]));
  ok(mis(dir, ['interview', 'resolve', 'Q1', 'yes']));
  const d1 = ok(mis(dir, ['decision', 'add', JSON.stringify({ decision: 'one', rationale: 'r' })])).recorded.id;
  ok(mis(dir, ['decision', 'supersede', d1, JSON.stringify({ decision: 'two', rationale: 'r' })]));
  const r = mis(dir, ['status', '--counts']);
  const c = ok(r);
  assert.ok(r.out.length < 4096, `${r.out.length} bytes`);
  const s = ok(mis(dir, ['status', '--json'])).state;
  assert.deepEqual(Object.keys(c).sort(), ['baseCommit', 'decisions', 'interviewAnswered', 'mode', 'notes', 'planHash', 'reviews', 'runId', 'state']);
  assert.deepEqual([c.runId, c.state, c.mode, c.planHash, c.baseCommit], [s.runId, s.state, s.mode, s.planHash, s.baseCommit]);
  assert.equal(c.reviews.total, 40);
  assert.equal(c.reviews.last.length, 8);
  assert.deepEqual(Object.keys(c.reviews.last[0]).sort(), ['at', 'blocking', 'kind', 'major', 'planHash', 'treeHash']);
  assert.deepEqual(c.reviews.last.map((e) => e.at), s.reviews.slice(-8).map((e) => e.at));
  assert.equal(c.interviewAnswered, 1);
  assert.equal(c.notes, 1);
  const listed = ok(mis(dir, ['decision', 'search', '--all'])).decisions.length;
  assert.equal(listed, 2, 'the superseded entry is listed');
  assert.equal(c.decisions, listed);
  const full = ok(mis(dir, ['status', '--json'])).state;
  for (const k of ['plan', 'evidence', 'reviews', 'interview', 'notes']) assert.ok(k in full, `status --json still prints the whole state (${k})`);
  assert.equal(full.reviews.length, 40, 'every review, not the last 8');
  assert.match(mis(dir, ['status']).out, /\S/);
});
