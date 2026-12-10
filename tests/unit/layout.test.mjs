import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, makeRepo } from '../helpers.mjs';
import { validateConfig, normalizeConfig } from '../../scripts/lib/config.mjs';
import { layoutViolations, planLayoutErrors, proposeLayout, renderStructure } from '../../scripts/lib/layout.mjs';

const BASE = { version: 1, checks: { unit: { argv: ['npm', 'test'] } } };
const LAYOUT = { paths: ['src/**', 'tests/**', 'docs/**', '.ai/**', '*.md', 'package.json'],
  purposes: { 'src/**': 'application code' }, docs: { human: 'docs', ai: '.ai', languages: ['en', 'ko'] } };

test('config: layout is optional, validated, and kept by normalizeConfig', () => {
  assert.deepEqual(validateConfig(BASE), []);
  assert.equal('layout' in normalizeConfig(BASE), false, 'absent layout = feature off');
  assert.deepEqual(validateConfig({ ...BASE, layout: LAYOUT }), []);
  assert.deepEqual(normalizeConfig({ ...BASE, layout: LAYOUT }).layout, LAYOUT);
  const bad = [
    [{ paths: [] }, /layout.paths must be a non-empty string array/],
    [{ paths: 'src/**' }, /layout.paths/],
    [{ paths: ['src/**'], extra: 1 }, /unknown key: layout.extra/],
    [{ paths: ['src/**'], purposes: { 'lib/**': 'x' } }, /layout.purposes: "lib\/\*\*" is not in layout.paths/],
    [{ paths: ['src/**'], docs: { human: 'docs', languages: ['ko'] } }, /layout.docs.languages must include "en"/],
    [{ paths: ['src/**'], docs: { human: 'docs', languages: ['en', 'Korean'] } }, /layout.docs.languages/],
    [{ paths: ['src/**'], docs: { human: '', ai: '.ai' } }, /layout.docs.human/],
    [{ paths: ['src/**'], docs: { web: 'x' } }, /unknown key: layout.docs.web/],
    ['x', /layout must be an object/],
  ];
  for (const [layout, re] of bad) assert.match(validateConfig({ ...BASE, layout }).join('\n'), re, JSON.stringify(layout));
});

test('layoutViolations: outside paths and missing translations; .ai/ and docs/make-it-ship/ need no pair', () => {
  const v = layoutViolations(['src/a.js', 'lib/b.js', 'README.md', 'docs/guide/x.md', 'docs/guide/y.ko.md', 'docs/guide/z.md', 'docs/guide/z.ko.md',
    '.ai/index.md', 'docs/make-it-ship/plans/p.md', 'docs/notes.txt'], LAYOUT);
  assert.deepEqual(v.outside, ['lib/b.js']);
  assert.deepEqual(v.missingTranslation, [{ file: 'docs/guide/x.md', missing: 'docs/guide/x.ko.md' }, { file: 'docs/guide/y.ko.md', missing: 'docs/guide/y.md' }]);
  // a planned glob must sit inside a layout path; globs are not pair-checked
  assert.deepEqual(layoutViolations(['src/**', 'docs/**', '**/*.ts'], LAYOUT), { outside: ['**/*.ts'], missingTranslation: [] });
  // without docs rules only paths are checked
  assert.deepEqual(layoutViolations(['docs/x.md'], { paths: ['docs/**'] }), { outside: [], missingTranslation: [] });
});

test('planLayoutErrors: every violation with where it is and how to fix it', () => {
  const plan = { goal: 'g', plannedFiles: ['src/**', 'lib/**'], tasks: [{ id: 'T1', title: 't', acceptance: ['a'], files: ['src/a.js', 'docs/guide/x.md'] }] };
  const errs = planLayoutErrors(plan, LAYOUT);
  assert.equal(errs.length, 2);
  assert.match(errs[0], /plannedFiles: lib\/\*\* is outside the layout/);
  assert.match(errs[1], /tasks\[0\]\.files: docs\/guide\/x\.md needs its translation docs\/guide\/x\.ko\.md/);
  assert.deepEqual(planLayoutErrors({ ...plan, plannedFiles: ['src/**'], tasks: [{ ...plan.tasks[0], files: ['src/a.js', 'docs/guide/x.md', 'docs/guide/x.ko.md'] }] }, LAYOUT), []);
  assert.deepEqual(planLayoutErrors(plan, undefined), [], 'no layout: nothing checked');
});

test('planLayoutErrors: "narrow the glob" only for a glob broader than an allowed path; otherwise move or change the layout', () => {
  const hint = (f) => planLayoutErrors({ plannedFiles: [f], tasks: [] }, { ...LAYOUT, paths: ['src/lib/**', 'docs/**'] })[0];
  for (const f of ['src/**', '**']) assert.match(hint(f), /; narrow the glob to an allowed path$/, f);
  for (const f of ['lib/**', 'lib/a.js', '**/*.ts']) {
    assert.match(hint(f), /; move it under an allowed path or change the layout$/, f);
    assert.doesNotMatch(hint(f), /narrow/, f);
  }
});

test('renderStructure: rules, purposes and doc rules, deterministic (the generated part of .ai/structure.md)', () => {
  const md = renderStructure(LAYOUT);
  assert.match(md, /^## Allowed paths/m);
  assert.match(md, /- `src\/\*\*` — application code/);
  assert.match(md, /- `tests\/\*\*`\n/);
  assert.match(md, /docs\/guide\/x\.md.*docs\/guide\/x\.ko\.md/);
  assert.match(md, /`\.ai\/`.*English/);
  assert.match(md, /docs\/make-it-ship\//);
  assert.equal(renderStructure(LAYOUT), md);
});

test('config: layout doc folders must be repo-relative and stay inside the repo', () => {
  for (const p of ['../up', 'docs/../..', './docs', 'docs/./x', '/abs', '~/docs', '~', 'docs\\guide', '', 'a//b']) {
    for (const k of ['human', 'ai']) assert.match(validateConfig({ ...BASE, layout: { paths: ['src/**'], docs: { [k]: p } } }).join('\n'), new RegExp(`layout.docs.${k}`), `${k}: ${p}`);
  }
  for (const p of ['docs', '.ai', 'documentation/human', 'a.b/c']) assert.deepEqual(validateConfig({ ...BASE, layout: { paths: ['src/**'], docs: { ai: p } } }), [], p);
});

test('planLayoutErrors: a glob covering human docs is refused (list each doc and its translations); report and .ai/ globs pass', () => {
  const errs = (f) => planLayoutErrors({ plannedFiles: [f], tasks: [] }, LAYOUT);
  for (const f of ['docs/**', 'docs/guide/*.md', 'docs/guide/**', 'docs/*']) assert.match(errs(f).join('\n'), /plannedFiles: .* is a glob that covers human docs under docs\/; list each doc and its translations explicitly/, f);
  // `?` hiding part of a doc name
  for (const f of ['docs/guide/x.m?', 'docs/guide/x?md', 'docs/guide/x.??']) assert.match(errs(f).join('\n'), /is a glob that covers human docs/, f);
  // an entry listed in plannedFiles and in a task reports each problem once per place, never twice in one line
  const dup = planLayoutErrors({ plannedFiles: ['docs/guide/x.md'], tasks: [{ files: ['docs/guide/x.md'] }] }, LAYOUT);
  assert.equal(new Set(dup).size, dup.length);
  for (const f of ['docs/make-it-ship/**', 'docs/make-it-ship/plans/*.md', '.ai/**', '.ai/modules/*.md', 'src/**', 'docs/img/*.png']) assert.deepEqual(errs(f), [], f);
  assert.deepEqual(planLayoutErrors({ plannedFiles: ['docs/**'], tasks: [] }, { paths: ['docs/**'] }), [], 'no doc rules: globs are fine');
});

test('a doc with a language suffix not in languages gets an "unknown language suffix" message, not x.ja.ko.md', () => {
  const v = layoutViolations(['docs/guide/x.ja.md', 'docs/guide/x.md', 'docs/guide/x.ko.md'], LAYOUT);
  assert.deepEqual(v.missingTranslation, [{ file: 'docs/guide/x.ja.md', missing: 'docs/guide/x.ja.ko.md', unknownLanguage: 'ja' }]);
  const [e] = planLayoutErrors({ plannedFiles: ['docs/guide/x.ja.md'], tasks: [] }, LAYOUT);
  assert.match(e, /plannedFiles: docs\/guide\/x\.ja\.md has an unknown language suffix "ja" \(languages: en, ko\); add "ja" to layout\.docs\.languages, or if "\.ja" is part of the name add docs\/guide\/x\.ja\.ko\.md/);
});

test('deepinit never overwrites the .ai/index.md map: the root doc goes to .ai/modules/_root.md, index.md gets a link line; the keyword hint names .ai/', async () => {
  const { readFileSync } = await import('node:fs');
  const discover = readFileSync(new URL('../../skills/run/phases/discover.md', import.meta.url), 'utf8');
  const step = discover.split('\n').find((l) => l.startsWith('- **deepinit**'));
  assert.doesNotMatch(step, /the root → `\.ai\/index\.md`/);
  assert.match(step, /the root → `\.ai\/modules\/_root\.md`/);
  assert.match(step, /never overwrite `\.ai\/index\.md`/i);
  const { keywordTable } = await import('../../scripts/lib/keywords.mjs');
  assert.match(keywordTable().find((k) => k.name === 'deepinit').action, /`\.ai\/modules\/<dir path>\.md`/);
});

test('plan phase: list the .ai/ docs the run updates in plannedFiles, and human docs file by file', async () => {
  const { readFileSync } = await import('node:fs');
  const plan = readFileSync(new URL('../../skills/run/phases/plan.md', import.meta.url), 'utf8');
  const layout = plan.split('\n').find((l) => l.includes('**Layout**'));
  assert.match(layout, /`\.ai\/decisions\.md`.*plannedFiles|plannedFiles.*`\.ai\/decisions\.md`/);
  assert.match(layout, /not a glob/);
});

/** run L r4 §2 (c) (run 20261203-2004-2df0): .git/config's core.fsmonitor names a hook that appends to a marker file and prints nothing;
 *  git runs it when it reads the index, so a plain git status (the control) writes the marker. Returns the marker's path, removed again. */
function fsmonitorHook(dir) {
  const d = mkdtempSync(join(tmpdir(), 'mis-fsmonitor-')), hook = join(d, 'hook'), ran = join(d, 'ran');
  writeFileSync(hook, `#!/bin/sh\necho "$@" >> '${ran}'\n`, { mode: 0o755 });
  git(dir, 'config', 'core.fsmonitor', hook);
  spawnSync('git', ['status'], { cwd: dir });
  assert.ok(existsSync(ran), 'the control: a plain git status runs the hook');
  rmSync(ran);
  return ran;
}
// mis init (auto-approved with questions and the guard off) proposes the layout, so its git ls-files passes -c core.fsmonitor=
// (the empty value)
test('proposeLayout runs no core.fsmonitor hook from .git/config (a plain git status does), and still lists the tracked entries', () => {
  const dir = makeRepo({ 'README.md': '# demo\n', 'src/a.js': '1\n' }), ran = fsmonitorHook(dir);
  assert.deepEqual([proposeLayout(dir).paths.slice(0, 2), existsSync(ran)], [['README.md', 'src/**'], false]);
});

// G36 (run 20261203-2004-2df0): renderStructure, which mis layout write puts in .ai/structure.md, takes a purpose only from an own key
// of layout.purposes. Before, the paths toString, constructor and __proto__ printed an inherited function or object as their purpose.
test('G36: renderStructure prints no purpose for the paths toString, constructor and __proto__', () => {
  const names = ['toString', 'constructor', '__proto__'], lines = renderStructure({ ...LAYOUT, paths: [...LAYOUT.paths, ...names] }).split('\n');
  assert.deepEqual(names.map((n) => lines.find((l) => l.startsWith(`- \`${n}\``))), names.map((n) => `- \`${n}\``));
  assert.ok(lines.includes('- `src/**` — application code'), 'an own purpose still prints');
});
