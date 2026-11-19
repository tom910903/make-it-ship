import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failingTests } from '../../scripts/lib/test-names.mjs';
import { FAKE } from '../fixtures/fake-secrets.mjs';

// G14 fixtures: Node 22 output when piped, stack traces dropped and paths shortened. TAP from `node --test a.test.mjs c.test.mjs`:
// a failing nested test under its failing parent, TODO and SKIP tests, names with # and \ (one a TODO named `a\`), a test's own
// output (a # comment line), and c.test.mjs, which fails to load (numbers restart per file).
const TAP = String.raw`TAP version 13
# not ok 9 - printed by a test
# Subtest: parent
    # Subtest: nested passes
    ok 1 - nested passes
      ---
      duration_ms: 0.26725
      type: 'test'
      ...
    # Subtest: nested fails
    not ok 2 - nested fails
      ---
      duration_ms: 0.544041
      type: 'test'
      location: '/tmp/t/a.test.mjs:5:11'
      failureType: 'testCodeFailure'
      error: |-
        Expected values to be strictly equal:

        1 !== 2

      code: 'ERR_ASSERTION'
      name: 'AssertionError'
      expected: 2
      actual: 1
      operator: 'strictEqual'
      ...
    1..2
not ok 1 - parent
  ---
  duration_ms: 1.455
  type: 'test'
  location: '/tmp/t/a.test.mjs:3:1'
  failureType: 'subtestsFailed'
  error: '1 subtest failed'
  code: 'ERR_TEST_FAILURE'
  ...
# Subtest: todo fails
not ok 2 - todo fails # TODO
  ---
  duration_ms: 0.036667
  type: 'test'
  location: '/tmp/t/a.test.mjs:7:1'
  failureType: 'testCodeFailure'
  error: 'x'
  code: 'ERR_TEST_FAILURE'
  ...
# Subtest: skipped
ok 3 - skipped # SKIP not now
  ---
  duration_ms: 0.036125
  type: 'test'
  ...
# Subtest: todo with reason fails
not ok 4 - todo with reason fails # TODO later
  ---
  duration_ms: 0.070125
  type: 'test'
  location: '/tmp/t/a.test.mjs:9:1'
  failureType: 'testCodeFailure'
  error: 'x'
  code: 'ERR_TEST_FAILURE'
  ...
# Subtest: x \# TODO inside
not ok 5 - x \# TODO inside
  ---
  duration_ms: 0.026792
  type: 'test'
  location: '/tmp/t/a.test.mjs:10:1'
  failureType: 'testCodeFailure'
  error: 'y'
  code: 'ERR_TEST_FAILURE'
  ...
# Subtest: back\\slash
not ok 6 - back\\slash
  ---
  duration_ms: 0.023167
  type: 'test'
  location: '/tmp/t/a.test.mjs:11:1'
  failureType: 'testCodeFailure'
  error: 'z'
  code: 'ERR_TEST_FAILURE'
  ...
# Subtest: a\\
not ok 7 - a\\ # TODO
  ---
  duration_ms: 0.2775
  type: 'test'
  location: '/tmp/t/a.test.mjs:12:1'
  failureType: 'testCodeFailure'
  error: 'w'
  code: 'ERR_TEST_FAILURE'
  ...
# Subtest: prints
ok 8 - prints
  ---
  duration_ms: 0.358625
  type: 'test'
  ...
# file:///tmp/t/c.test.mjs:1
# throw new Error('fails to load');
#       ^
# Error: fails to load
#     at file:///tmp/t/c.test.mjs:1:7
# Node.js v22.20.0
# Subtest: /tmp/t/c.test.mjs
not ok 2 - /tmp/t/c.test.mjs
  ---
  duration_ms: 22.532375
  type: 'test'
  location: '/tmp/t/c.test.mjs:1:1'
  failureType: 'testCodeFailure'
  exitCode: 1
  signal: ~
  error: 'test failed'
  code: 'ERR_TEST_FAILURE'
  ...
1..9
# tests 11
# pass 2
# fail 5
# skipped 1
# todo 3
`;

test('TAP: failing leaf tests are named, \\# and \\\\ undone; a failing parent, TODO and SKIP tests and # comment lines are not; a file that fails to load is named by its path', () => {
  assert.deepEqual(failingTests(TAP), { total: 4, names: ['nested fails', 'x # TODO inside', 'back\\slash', '/tmp/t/c.test.mjs'] });
  assert.deepEqual(failingTests('TAP version 13\nnot ok 1 - a # skip\nnot ok 2 - b # Todo later\n'), { total: 0, names: [] }, 'directives on not ok lines, any case');
});

// An assertion message that quotes nested TAP (`node --test b.test.mjs`): each quoted test has its own --- and ..., deeper than
// the outer block's, so a block that closed at the first ... would leave `not ok 2 - quoted two` outside it.
const QUOTED = String.raw`TAP version 13
# Subtest: quotes nested TAP
not ok 1 - quotes nested TAP
  ---
  duration_ms: 0.507625
  type: 'test'
  location: '/tmp/t/b.test.mjs:4:1'
  failureType: 'testCodeFailure'
  error: |-
    TAP version 13
    not ok 1 - quoted one
      ---
      duration_ms: 1
      failureType: 'testCodeFailure'
      ...
    not ok 2 - quoted two
      ---
      duration_ms: 1
      failureType: 'testCodeFailure'
      ...
    1..2


    1 !== 2

  code: 'ERR_ASSERTION'
  name: 'AssertionError'
  expected: 2
  actual: 1
  operator: 'strictEqual'
  ...
1..1
# tests 1
# fail 1
`;

test('TAP: a YAML block closes only at a ... with the indentation of its ---, so not ok lines quoted in an assertion message are not named', () => {
  assert.deepEqual(failingTests(QUOTED), { total: 1, names: ['quotes nested TAP'] });
});

// The spec reporter (what Node 23+ prints when piped; here Node 22 with --test-reporter=spec and FORCE_COLOR=1) on a.test.mjs,
// b.test.mjs and c.test.mjs: a test's own output comes as it is (TAP lines it printed), the run lists the failing parent and the
// todos, and the summary quotes TAP inside an assertion message.
const SPEC = `TAP version 13
not ok 9 - printed by a test
▶ parent
  \x1b[32m✔ nested passes \x1b[90m(0.25025ms)\x1b[39m\x1b[39m
  \x1b[31m✖ nested fails \x1b[90m(0.717791ms)\x1b[39m\x1b[39m
\x1b[31m✖ parent \x1b[90m(1.31775ms)\x1b[39m\x1b[39m
\x1b[31m✖ todo fails \x1b[90m(0.049792ms)\x1b[39m # TODO\x1b[39m
\x1b[90m﹣ skipped \x1b[90m(0.040333ms)\x1b[39m # not now\x1b[39m
\x1b[31m✖ todo with reason fails \x1b[90m(0.0985ms)\x1b[39m # later\x1b[39m
\x1b[31m✖ x # TODO inside \x1b[90m(0.032625ms)\x1b[39m\x1b[39m
\x1b[31m✖ back\\slash \x1b[90m(0.022292ms)\x1b[39m\x1b[39m
\x1b[31m✖ a\\ \x1b[90m(0.265958ms)\x1b[39m # TODO\x1b[39m
\x1b[32m✔ prints \x1b[90m(0.391166ms)\x1b[39m\x1b[39m
\x1b[31m✖ quotes nested TAP \x1b[90m(0.4635ms)\x1b[39m\x1b[39m
file:///tmp/t/c.test.mjs:1
throw new Error('fails to load');
      ^

Error: fails to load

Node.js v22.20.0
\x1b[31m✖ /tmp/t/c.test.mjs \x1b[90m(21.245875ms)\x1b[39m\x1b[39m
\x1b[34mℹ tests 12\x1b[39m
\x1b[34mℹ pass 2\x1b[39m
\x1b[34mℹ fail 6\x1b[39m
\x1b[34mℹ skipped 1\x1b[39m
\x1b[34mℹ todo 3\x1b[39m

\x1b[31m✖ failing tests:\x1b[39m

test at a.test.mjs:5:11
\x1b[31m✖ nested fails \x1b[90m(0.717791ms)\x1b[39m\x1b[39m
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  1 !== 2


test at a.test.mjs:7:1
\x1b[31m✖ todo fails \x1b[90m(0.049792ms)\x1b[39m # TODO\x1b[39m
  Error: x

test at a.test.mjs:9:1
\x1b[31m✖ todo with reason fails \x1b[90m(0.0985ms)\x1b[39m # later\x1b[39m
  Error: x

test at a.test.mjs:10:1
\x1b[31m✖ x # TODO inside \x1b[90m(0.032625ms)\x1b[39m\x1b[39m
  Error: y

test at a.test.mjs:11:1
\x1b[31m✖ back\\slash \x1b[90m(0.022292ms)\x1b[39m\x1b[39m
  Error: z

test at a.test.mjs:12:1
\x1b[31m✖ a\\ \x1b[90m(0.265958ms)\x1b[39m # TODO\x1b[39m
  Error: w

test at b.test.mjs:4:1
\x1b[31m✖ quotes nested TAP \x1b[90m(0.4635ms)\x1b[39m\x1b[39m
  AssertionError [ERR_ASSERTION]: TAP version 13
  not ok 1 - quoted one
    ---
    duration_ms: 1
    failureType: 'testCodeFailure'
    ...
  not ok 2 - quoted two
    ---
    duration_ms: 1
    failureType: 'testCodeFailure'
    ...
  1..2


  1 !== 2


test at c.test.mjs:1:1
\x1b[31m✖ /tmp/t/c.test.mjs \x1b[90m(21.245875ms)\x1b[39m\x1b[39m
  \x1b[32m'test failed'\x1b[39m
`;

test('spec reporter: the names in the ✖ failing tests: summary, read before TAP since a test\'s own output (TAP lines too) comes as it is; ANSI codes stripped first, the lines that carry a # directive left out', () => {
  assert.deepEqual(failingTests(SPEC), { total: 5, names: ['nested fails', 'x # TODO inside', 'back\\slash', 'quotes nested TAP', '/tmp/t/c.test.mjs'] });
});

test('CRLF output (a check run through a pty: script, docker run -t, ssh -t) names the same tests as LF', () => {
  for (const out of [TAP, QUOTED, SPEC]) assert.deepEqual(failingTests(out.replaceAll('\n', '\r\n')), failingTests(out));
});

test('at most 10 names are kept, each cut at 200 characters without leaving half an emoji, along with the total', () => {
  const tap = ['TAP version 13', `not ok 1 - ${'n'.repeat(250)}`, `not ok 2 - ${'e'.repeat(199)}😀`, ...Array.from({ length: 10 }, (_, i) => `not ok ${i + 3} - t${i + 3}`)].join('\n');
  assert.deepEqual(failingTests(tap), { total: 12, names: ['n'.repeat(200), 'e'.repeat(199), 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10'] });
});

// Final review (security open question 3): an ANSI code inside a secret hides it from the masking of the whole output, and stripping
// the code joins it again, so each name is masked once more (before the cut, so no cut-off piece of a secret stays)
test('a secret split by an ANSI code is masked in the name (TAP and spec), before the 200-character cut', () => {
  const split = `${FAKE.gh.slice(0, 4)}\x1b[31m${FAKE.gh.slice(4)}`;
  assert.deepEqual(failingTests(`TAP version 13\nnot ok 1 - leaks ${split}\n`), { total: 1, names: ['leaks ***'] });
  assert.deepEqual(failingTests(`\u2716 failing tests:\n\n\x1b[31m\u2716 leaks ${split} \x1b[90m(0.1ms)\x1b[39m\n`), { total: 1, names: ['leaks ***'] });
  assert.deepEqual(failingTests(`TAP version 13\nnot ok 1 - ${'n'.repeat(190)} ${split}\n`).names, [`${'n'.repeat(190)} ***`]);
});
