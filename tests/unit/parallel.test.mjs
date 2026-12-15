import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planWaves, overlaps } from '../../scripts/lib/parallel.mjs';

const t = (id, files, dependsOn, status = 'TODO') => ({ id, files, dependsOn, status });

test('ownership overlap', () => {
  assert.ok(overlaps(['src/a.js'], ['src/a.js']));
  assert.ok(overlaps(['src/**'], ['src/a/b.js']));
  assert.ok(overlaps(['src/*.js'], ['src/**']));
  assert.ok(!overlaps(['src/a/**'], ['src/b/**']));
  assert.ok(!overlaps(['src/a.js'], ['test/a.test.js']));
  assert.ok(overlaps(['**/*.md'], ['docs/x.md']));
});

test('independent tasks share a wave; shared files and dependencies split waves', () => {
  const r = planWaves([
    t('T1', ['src/a/**', 'test/a.test.js']),
    t('T2', ['src/b/**', 'test/b.test.js']),
    t('T3', ['src/a/x.js']),              // overlaps T1
    t('T4', ['src/c.js'], ['T2']),        // depends on T2
    t('T5', undefined),                    // no ownership → runs alone
  ]);
  assert.deepEqual(r.waves, [['T1', 'T2'], ['T3', 'T4'], ['T5']]);
  assert.match(r.notes.join(' '), /T5.*no files/);
});

test('done tasks are skipped and satisfy dependencies; cycles and unknown deps are errors', () => {
  assert.deepEqual(planWaves([t('T1', ['a'], [], 'DONE'), t('T2', ['b'], ['T1'])]).waves, [['T2']]);
  assert.throws(() => planWaves([t('T1', ['a'], ['T2']), t('T2', ['b'], ['T1'])]), /cycle/);
  assert.throws(() => planWaves([t('T1', ['a'], ['T9'])]), /unknown task T9/);
});

// G45 (run 20261215-1322-e1d4): planWaves(tasks, { max }) splits a wave of more than max tasks in plan order
test('max splits every wave into consecutive waves of at most max, dependents still after their dependencies', () => {
  const five = ['T1', 'T2', 'T3', 'T4', 'T5'].map((id) => t(id, [`${id}.txt`]));
  assert.deepEqual(planWaves(five, { max: 3 }).waves, [['T1', 'T2', 'T3'], ['T4', 'T5']]);
  assert.deepEqual(planWaves(five).waves, [['T1', 'T2', 'T3', 'T4', 'T5']], 'no max: as before');
  const dep = [...five, t('T6', ['T6.txt'], ['T1'])];
  assert.deepEqual(planWaves(dep, { max: 2 }).waves, [['T1', 'T2'], ['T3', 'T4'], ['T5'], ['T6']]);
});
