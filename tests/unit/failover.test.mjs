// G49 (run 20261216-1039-cadc): the pure failover decisions
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isEasy, connected, chainFor, nextStep, scopeViolations, IMPLEMENT, tokensFrom } from '../../scripts/lib/failover.mjs';
import { UI_FILE } from '../../scripts/lib/deps.mjs';

const easy = { files: ['src/a.mjs', 'tests/a.test.mjs'], tests: ['tests/a.test.mjs'] };
const withFiles = (...files) => ({ files });

test('isEasy: easy by default, and each disqualifier names itself', () => {
  assert.deepEqual(isEasy(easy, {}), { easy: true, why: '' });
  assert.equal(isEasy(easy, { riskFlags: ['security'] }).easy, false);
  assert.equal(isEasy(withFiles('a.mjs', 'b.mjs', 'a.test.mjs'), {}).why, 'more than two files');
  assert.equal(isEasy(withFiles('src/a.mjs'), {}).why, 'no test file');
  assert.equal(isEasy(withFiles('src/A.tsx', 'a.test.tsx'), { ui: true }).why, 'screen task');
  assert.equal(isEasy(withFiles('src/A.tsx', 'a.test.tsx'), {}).easy, true); // ui not declared
  assert.ok(UI_FILE.test('x/A.tsx'));
});

test('isEasy: dependency manifests (own and configured) and each config-file kind disqualify', () => {
  assert.equal(isEasy(withFiles('package.json', 'a.test.mjs'), {}).why, 'dependency file');
  assert.equal(isEasy(withFiles('app/build.gradle', 'a.test.mjs'), {}).why, 'dependency file');
  assert.equal(isEasy(withFiles('deps.lock', 'a.test.mjs'), {}, ['*.lock']).why, 'dependency file');
  for (const f of ['.make-it-ship.json', '.github/workflows/ci.yml', 'vite.config.ts', 'a/b.yaml', 'x.yml', 'x.toml', 'x.ini', 'x.cfg', 'tsconfig.json']) {
    assert.equal(isEasy(withFiles(f, 'a.test.mjs'), {}).why, 'config file', f);
  }
});

test('isEasy: a glob in files counts by its text, so a glob over tests still needs a test file', () => {
  assert.equal(isEasy(withFiles('src/*.mjs'), {}).why, 'no test file');
});

test('connected: a key or a login file plus the CLI; local only when the caller says so', () => {
  const which = (n) => n !== 'gemini';
  assert.deepEqual(connected({ env: { CODEX_API_KEY: 'k' }, which, exists: () => false }), ['codex']);
  assert.deepEqual(connected({ env: {}, which, exists: () => true, local: true }), ['codex', 'local']);
  assert.deepEqual(connected({ env: { GEMINI_API_KEY: 'k' }, which, exists: () => false }), []); // no gemini CLI
  assert.deepEqual(connected({ env: {}, which: () => true, exists: () => false }), []);
});

test('chainFor: easy goes local first, a limit uses the order, otherwise Claude keeps it', () => {
  const all = ['codex', 'gemini', 'local'];
  assert.deepEqual(chainFor(easy, {}, { connected: all }), { chain: ['local', 'codex', 'gemini'], reason: 'easy' });
  const hard = withFiles('src/a.mjs');
  assert.deepEqual(chainFor(hard, {}, { connected: all, claudeLimited: true }), { chain: ['codex', 'gemini', 'local'], reason: 'limit' });
  assert.deepEqual(chainFor(hard, {}, { connected: all, claudeLimited: true, order: ['gemini', 'codex'] }).chain, ['gemini', 'codex']);
  assert.deepEqual(chainFor(hard, {}, { connected: all }), { chain: [], reason: 'claude' });
  assert.deepEqual(chainFor(easy, {}, { connected: ['codex'] }), { chain: [], reason: 'claude' }); // easy needs local connected
});

test('chainFor: a limited provider is left out of the chain', () => {
  const all = ['codex', 'gemini', 'local'];
  assert.deepEqual(chainFor(withFiles('a.mjs'), {}, { connected: all, claudeLimited: true, limited: { codex: true } }).chain, ['gemini', 'local']);
  assert.deepEqual(chainFor(easy, {}, { connected: all, limited: { codex: true, gemini: true } }).chain, ['local']);
});

test('nextStep: implementer, fixer, then the next provider; exhausted skips without counting; a pass or the end gives null', () => {
  const chain = ['local', 'codex'];
  assert.deepEqual(nextStep(chain, []), { provider: 'local', attempt: 1, role: 'implementer' });
  assert.deepEqual(nextStep(chain, [{ provider: 'local', result: 'fail' }]), { provider: 'local', attempt: 2, role: 'fixer' });
  const two = [{ provider: 'local', result: 'fail' }, { provider: 'local', result: 'scope' }];
  assert.deepEqual(nextStep(chain, two), { provider: 'codex', attempt: 1, role: 'implementer' });
  assert.deepEqual(nextStep(chain, [{ provider: 'local', result: 'exhausted' }]), { provider: 'codex', attempt: 1, role: 'implementer' });
  assert.equal(nextStep(chain, [...two, { provider: 'codex', result: 'fail' }, { provider: 'codex', result: 'fail' }]), null);
  assert.equal(nextStep(chain, [{ provider: 'local', result: 'pass' }]), null);
  assert.equal(nextStep([], []), null);
});

test('scopeViolations: outside files (.opencode/ too), a changed test, but not ignored paths', () => {
  const task = { files: ['src/a.mjs', 'tests/a.test.mjs', 'src/dir/*.mjs'], tests: ['tests/a.test.mjs'] };
  assert.deepEqual(scopeViolations({ paths: ['src/a.mjs', 'src/dir/x.mjs'], ignored: [] }, task, []), []);
  assert.deepEqual(scopeViolations({ paths: ['src/b.mjs', '.opencode/agents/x.md'], ignored: ['node_modules/'] }, task, []), ['src/b.mjs', '.opencode/agents/x.md']);
  assert.deepEqual(scopeViolations({ paths: ['tests/a.test.mjs'], ignored: [] }, task, ['tests/a.test.mjs']), ['tests/a.test.mjs']);
  assert.deepEqual(scopeViolations({ paths: [], ignored: ['dist/'] }, task, []), []);
});

test('IMPLEMENT argv shapes and tokensFrom sums', () => {
  assert.deepEqual(IMPLEMENT.codex('B').argv, ['codex', 'exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', '--json', 'B']);
  assert.deepEqual(IMPLEMENT.gemini('B').argv, ['gemini', '--sandbox', '--yolo', '--output-format', 'json', '-p', 'B']);
  const l = IMPLEMENT.local('B', 'm1', 'fixer');
  assert.deepEqual(l.argv, ['opencode', 'run', '--agent', 'mis-fixer', '--model', 'mis/m1', '--auto', '--format', 'json', 'B']);
  assert.deepEqual(l.env, { OPENCODE_DISABLE_CLAUDE_CODE: '1' });
  assert.equal(IMPLEMENT.codex('B').env, undefined);
  assert.deepEqual(tokensFrom('{"tokens":{"input":3,"output":4}}\nnoise\n{"usage":{"input_tokens":1,"output_tokens":2}}'), { input: 4, output: 6 });
  assert.equal(tokensFrom('nothing\n{"a":1}'), null);
});
