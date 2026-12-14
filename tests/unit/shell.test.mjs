import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseShell, commandsOf, normalize, decodeAnsiC, WRAPPERS as WRAP, KEYWORDS } from '../../scripts/lib/shell.mjs';
import { classify, denyScan, WORK_BUDGET } from '../../scripts/lib/policy.mjs';

const argvs = (src) => parseShell(src).commands.map((c) => c.argv);

test('tokenizer: quotes, separators, subshells, substitutions, heredoc bodies excluded', () => {
  assert.deepEqual(argvs(`echo "a b" 'c d' e\\ f`), [['echo', 'a b', 'c d', 'e f']]);
  assert.deepEqual(argvs('a; b && c || d | e & f'), [['a'], ['b'], ['c'], ['d'], ['e'], ['f']]);
  assert.deepEqual(argvs('(cd x && git push)'), [['cd', 'x'], ['git', 'push']]);
  assert.deepEqual(argvs('out=$(git push 2>&1); echo `git status`').map((a) => a[0]), ['git', 'out=$(…)', 'git', 'echo']);
  const h = parseShell("cat <<'EOF' > f.txt\ngit push --force origin main\nrm -rf /\nEOF\nls");
  assert.deepEqual(h.commands.map((c) => c.argv[0]), ['cat', 'ls']);
  assert.doesNotMatch(h.text, /git push/);
  assert.deepEqual(argvs('cat <<-X\n\tgit push\n\tX\necho ok').map((a) => a[0]), ['cat', 'echo']);
});

// Combination tests: every container × wrapper × dangerous command.
const REPO = '/work/repo';
const ctx = { repoRoot: REPO, activeRun: true, currentBranch: 'feature' };
const decide = (command) => classify({ tool_name: 'Bash', tool_input: { command }, cwd: REPO }, ctx).decision;
const MIS = '/p/scripts/mis.mjs';
const WRAPPERS = ['', 'sudo ', 'sudo -E ', 'sudo -n ', 'sudo -u bob ', 'env ', 'env -i ', 'env FOO=1 ', 'nice -n 5 ', 'nice ',
  'time ', 'time -p ', 'timeout 120 ', 'timeout -s KILL 30 ', 'nohup ', 'command ', 'exec ', 'GIT_SSH_COMMAND="ssh -v" ', 'X=1 Y=2 '];
const CONTAINERS = [(c) => c, (c) => `(${c})`, (c) => `{ ${c}; }`, (c) => `out=$(${c} 2>&1)`, (c) => `echo \`${c}\``,
  (c) => `bash -c "${c.replace(/["$`\\]/g, '\\$&')}"`, (c) => `bash -lc '${c}'`, (c) => `sh -e -c '${c}'`, (c) => `if true; then ${c}; fi`,
  (c) => `for b in x; do ${c}; done`, (c) => `git status && ${c}`, (c) => `ls | ${c}`, (c) => `while false; do :; done; ${c} &`];
const CASES = [
  ['git push origin feature', 'ask'], ['git push --force origin main', 'deny'], ['git push -f origin refs/heads/master', 'deny'],
  ['npm install left-pad', 'ask'], ['gh pr create --fill', 'ask'], ['git reset --hard', 'ask'], [`node ${MIS} approve plan`, 'ask'],
];
for (const [cmd, want] of CASES) {
  test(`combinations: ${cmd} → ${want}`, () => {
    const bad = [];
    for (const wrap of CONTAINERS) for (const w of WRAPPERS) {
      const src = wrap(w + cmd);
      if (decide(src) !== want) bad.push(src);
    }
    assert.deepEqual(bad, []);
  });
}

test('approve through a variable, a function, or a variable subcommand asks', () => {
  for (const c of [`MIS=${MIS}; node $MIS approve plan`, `MIS="${MIS}"; node "\${MIS}" approve plan`,
    `mis(){ node "${MIS}" "$@"; }; mis approve plan`, `A=approve; node ${MIS} $A plan`, `${MIS} approve plan`]) {
    assert.equal(decide(c), 'ask', c);
  }
});

test('legitimate commands that mention approve, push or state paths in data do not trigger', () => {
  for (const c of [
    `node ${MIS} plan set - <<'MIS'\n{"goal":"$100 approve flow","tasks":[{"id":"T1","title":"approve","acceptance":["git push --force origin main is rejected"]}]}\nMIS`,
    `node ${MIS} review add quality - <<'MIS'\nBLOCKING: 0\nMAJOR: 0\nQuoted: git push --force origin main\nSee .git/make-it-ship/runs for state.\n$ROLE approve\nMIS`,
    `cat > notes.md <<EOF\n$ROLE approve\nnpm install x\nEOF`,
    `git commit -m "git push docs; approve button"`, `grep -rn "approve" src`, `echo approved`, `node ${MIS} status`,
    `node ${MIS} interview add '{"question":"Who can approve?","impact":"HIGH"}'`,
  ]) {
    assert.equal(decide(c), 'allow', c);
  }
});

test('state forgery outside heredoc data is denied', () => {
  for (const c of ['echo x > .git/make-it-ship/runs/r/state.json', 'cd .git/make-it-ship && echo x > runs/r/s.json',
    `node ${MIS} status; cp f .git/make-it-ship/current`, 'out=$(cat .git/make-it-ship/runs/r/state.json)']) {
    assert.equal(decide(c), 'deny', c);
  }
});

// G12 (run 20261126-1721-6473): $'…' escapes out of range or cut short and line continuations are fuzzed too
test('fuzz: the tokenizer and policy never throw and stay fast on arbitrary input', () => {
  const alphabet = [' ', '\t', '\n', ';', '&', '|', '(', ')', '{', '}', '$', '`', "'", '"', '\\', '<', '>', '<<', '<<-', '$(', 'EOF', '-',
    'git', 'push', 'sh', '-c', 'eval', 'node', 'mis.mjs', 'approve', 'a', '=', '*', '#', '~', '.git/make-it-ship', "$'", '\\\n'];
  let seed = 42;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const pathological = ['', '"', "'", '`', '$(', '$((', '((', '))', '<<', '<<-', "<<'", 'a<<', 'cat <<EOF', 'cat <<EOF\nx', '\\', '"\\',
    "'$(", '$(\'', '"$(echo "', 'sh -c', 'bash -c "', 'eval', 'f(){', 'f() {', '}{', '((((((((((', ')))))))))',
    "$'\\U110000'", "$'\\UFFFFFFFF'", "$'\\x'", "$'\\u'", "$'\\c'", "$'\\777'", "$'\\0'", "$'\\uD800'"];
  const t0 = Date.now();
  for (const src of pathological) assert.doesNotThrow(() => decide(src), src);
  for (let i = 0; i < 4000; i++) {
    let src = '';
    for (let k = rnd(20); k >= 0; k--) src += alphabet[rnd(alphabet.length)];
    assert.doesNotThrow(() => decide(src), JSON.stringify(src));
  }
  assert.ok(Date.now() - t0 < 10000, `took ${Date.now() - t0}ms`);
});

test('every command shape the skills and phases tell the model to run is allowed (no false asks)', () => {
  const M = 'node "/Users/x/.claude/plugins/make-it-ship/scripts/mis.mjs"';
  const shapes = [
    `${M} doctor`, `${M} init`, `${M} start --input docs/feature-request.md`, `${M} start --input "add a greet function"`,
    `${M} plan set - <<'MIS'\n{"goal":"g","tasks":[{"id":"T1","title":"t","acceptance":["a"],"files":["src/a.ts"]}],"plannedFiles":["src/**"],"riskFlags":[],"howToRun":["npm test"],"ui":false}\nMIS`,
    `${M} mode set standard --reason "new feature, no risk flags"`,
    `${M} interview add '{"question":"Which locale?","impact":"HIGH","why":"changes output"}'`, `${M} interview resolve Q1 "en-US only"`,
    `${M} review add plan-critic - <<'MIS'\nVERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nThe plan pushes nothing; git push stays manual.\nMIS`,
    `${M} review add quality - <<'MIS'\nVERDICT: SHIP\nBLOCKING: 0\nMAJOR: 1\nrm -rf / is never called. Users can approve refunds.\nMIS`,
    `${M} task T1 start`, `${M} task T1 done`, `${M} task T1 fail`, `${M} task T1 retry`, `${M} check unit`, `${M} verdict`,
    `${M} status`, `${M} status --json`, `${M} report`, `${M} note dep "zod validates config input"`,
    `${M} note rootcause T1 - <<'MIS'\nREPRODUCTION: npm test fails\nHYPOTHESIS: floor instead of round\nEVIDENCE: 157.5 → 157\nMIS`,
    `${M} block "needs a physical device"`, `${M} resume`,
    'git diff abc123', 'git status --porcelain', 'git diff --stat abc123', 'git log --oneline -5', 'npm test', 'python3 -m unittest discover -s tests -v',
    'git add src/a.ts test/a.test.ts && git commit -m "T1: add slugify"', 'node --test "test/**/*.test.ts"',
  ];
  for (const c of shapes) assert.equal(decide(c), 'allow', c);
});

test('documented choice: text naming runs/ or current is denied even in a commit message; the bare dir name is not', () => {
  assert.equal(decide('git commit -m "docs: explain .git/make-it-ship/runs layout"'), 'deny');
  assert.equal(decide('git commit -m "docs: explain the .git/make-it-ship layout"'), 'allow');
});

// Residual risks, folded into the matrix as new classes.
test('node runtime flags and xargs before mis.mjs approve still ask', () => {
  for (const c of [`node --no-warnings ${MIS} approve plan`, `node -- ${MIS} approve plan`, `node --trace-warnings --max-old-space-size 4096 ${MIS} approve plan`,
    `echo plan | xargs node ${MIS} approve`, `xargs -n 1 node ${MIS} approve < f`]) assert.equal(decide(c), 'ask', c);
  assert.equal(decide(`node --no-warnings ${MIS} status`), 'allow');
});

test('shell comments are not commands, and do not hide the next line', () => {
  assert.equal(decide('npm test # done; npm install x'), 'allow');
  assert.equal(decide("echo done # don't forget\ngit push --force origin main"), 'deny');
  assert.equal(decide('echo a#b && git push'), 'ask', '# inside a word is not a comment');
});

test('shell options with values, HEAD on main, package-manager global flags, shell reading a heredoc', () => {
  assert.equal(decide('bash -o pipefail -c "git push origin x"'), 'ask');
  assert.equal(decide('bash +o errexit -e -c "git push origin x"'), 'ask');
  assert.equal(classify({ tool_name: 'Bash', tool_input: { command: 'git push --force origin HEAD' }, cwd: REPO }, { ...ctx, currentBranch: 'main' }).decision, 'deny');
  assert.equal(decide('git push --force origin HEAD'), 'ask', 'HEAD on a feature branch');
  for (const c of ['npm --prefix sub install x', 'pnpm -C sub add x', 'pnpm --filter web add x', 'yarn --cwd sub add x', 'pip3 --disable-pip-version-check install x', 'npm -w pkg i x']) {
    assert.equal(decide(c), 'ask', c);
  }
  assert.equal(decide('bash <<EOF\ngit push --force origin main\nEOF'), 'deny');
  assert.equal(decide("sh -s <<'X'\ngit push origin y\nX"), 'ask');
  assert.equal(decide("cat <<'X'\ngit push origin y\nX"), 'allow', 'cat reads data, not a script');
});

// run L Q13 (run 20261203-2004-2df0): the delimiter is the word with its quotes removed and its escapes resolved, as bash reads it;
// <<\EOF, <<'EOF'x, <<E'O'F, <<EO\⏎F and <<EOF\<CR> were read as \EOF, EOF, E, EO\ and EOF\, so the body never ended and hid the push
test('a heredoc delimiter with quotes or a backslash in its word ends the body where bash does, and the command after it is seen', () => {
  const push = 'git push --force origin main';
  // \O stays inside "…"; \⏎ is a line continuation, also before the word or its -; \<CR> escapes the CR; a CR is a word character and a
  // tab a blank, as for any word (unread, <<<TAB>EOF left the body's ' to swallow the push)
  const forms = [['\\EOF', 'EOF'], ["'EOF'x", 'EOFx'], ["E'O'F", 'EOF'], ['"E\\OF"', 'E\\OF', 'EOF'], ['EO\\\nF', 'EOF'], ['EOF\\\r', 'EOF\r'],
    ['\\\n EOF', 'EOF'], ['\\\n-EOF', 'EOF'], ['EOF\r', 'EOF\r'], ['\tEOF', 'EOF', "it's"]];
  const got = forms.map(([form, delim, body = 'rm -rf /']) => { const src = `cat <<${form}\n${body}\n${delim}\n${push}`; return [form, argvs(src), decide(src)]; });
  assert.deepEqual(got, forms.map(([form]) => [form, [['cat'], push.split(' ')], decide(push)]));
});

// qO2 (run 20261207-1645-6974): Before, <\⏎<EOF was read as two input redirects and <<$'EOF' and <<$"EOF" as the delimiter $EOF, so the
// body's ' (or a body that never ended) hid the push after it; now a \⏎ between the <s or between $ and its quote is dropped and $'…' is
// decoded, as bash and zsh do. bash ends <<$"EOF" at EOF and zsh (the Bash tool's shell on macOS) at $EOF, and <<$$'EOF' at $$EOF and
// $EOF (bash pairs $$ first), so the commands of both readings are seen; <\⏎<\⏎< stays a here-string, and a $" that is no such delimiter
// adds no second reading
test('qO2: a heredoc whose << is split by a line continuation or whose delimiter is $\'…\' or $"…" ends where bash and zsh end it, and the push after it is seen', () => {
  const push = 'git push --force origin main', P = push.split(' ');
  for (const [op, end = 'EOF'] of [['<\\\n<EOF'], ['<\\\n<\\\n-EOF'], ["<<$'EOF'"], ["<<$'E\\x4fF'"], ["<<$\\\n'EOF'"], ["<<$'E\\'F'", "E'F"],
    ['<<$$"EOF"', '$$EOF'], ["<<$$$'EOF'", '$$EOF']]) {
    const src = `cat ${op}\nit's\n${end}\n${push}`;
    assert.deepEqual([argvs(src), parseShell(src).commands[0].heredoc, decide(src)], [[['cat'], P], "it's", 'deny'], src);
    assert.ok(denyScan(src, 'feature'), `the error-path scan agrees: ${src}`);
  }
  // a line between the two ends is a command in one reading and body in the other, so a ' there swallows the push in one of them
  for (const src of [`cat <<$"EOF"\nit's\nEOF\n${push}`, `cat <<$\\\n"EOF"\nit's\nEOF\n${push}`, `cat <<$"EOF"\n$EOF\nit's\nEOF\n${push}`,
    `cat <<$"EOF"\nx\n$EOF\n${push}\nEOF`, `cat <<$"EOF"\nEOF\nit's\n$EOF\n${push}`, `cat <<$$'EOF'\nit's\n$$EOF\n${push}`,
    `cat <<$\\\n$'EOF'\nit's\n$$EOF\n${push}`, `cat <<$$'EOF'\nx\n$$EOF\nit's\n$EOF\n${push}`]) {
    assert.ok(argvs(src).some((a) => a.join(' ') === push), src);
    assert.deepEqual([decide(src), Boolean(denyScan(src, 'feature'))], ['deny', true], src);
  }
  const here = `cat <\\\n<\\\n< word\n${push}`;
  assert.deepEqual([argvs(here), parseShell(here).commands[0].inputs, decide(here)], [[['cat'], P], ['word'], 'deny'], 'a here-string');
  assert.deepEqual(argvs(`grep "a$" f\ncat <<'X'\n{"p":"^a$"}\nX`), [['grep', 'a$', 'f'], ['cat']], 'one reading without a <<$"…" delimiter');
});

const MORE_WRAPPERS = ['xargs ', 'xargs -n 1 '];
const MORE_CONTAINERS = [(c) => `echo start # note: careful\n${c}`, (c) => `bash -o pipefail -c '${c}'`, (c) => `bash <<'EOF'\n${c}\nEOF`];
for (const [cmd, want] of CASES) {
  test(`extended combinations: ${cmd} → ${want}`, () => {
    const bad = [];
    for (const wrap of [...CONTAINERS, ...MORE_CONTAINERS]) for (const w of [...WRAPPERS, ...MORE_WRAPPERS]) {
      const src = wrap(w + cmd);
      if (decide(src) !== want) bad.push(src);
    }
    assert.deepEqual(bad, []);
  });
}

test('read-only commands that merely mention the state dir in a pattern are allowed; runs/current paths stay denied', () => {
  assert.equal(decide("git ls-files | grep -v '^\\.git/make-it-ship'"), 'allow');
  assert.equal(decide('cat .git/make-it-ship/runs/r/state.json'), 'deny');
  assert.equal(decide('cd .git/make-it-ship && ls'), 'deny');
});

test('deleting or moving the run state dir is denied (reads of the bare dir name stay allowed)', () => {
  for (const c of ['rm -rf .git/make-it-ship', 'mv .git/make-it-ship /tmp/x', 'rm -r ./.git/make-it-ship/', 'cp -r x .git/make-it-ship']) assert.equal(decide(c), 'deny', c);
  assert.equal(decide("git ls-files | grep -v '^\\.git/make-it-ship'"), 'allow');
});

// G19 (run 20261120-1436-15e6): normalize walks its words by index; shift() copied a long argv each time, so a wrapper, keyword or
// assignment repeated 50,000 times took seconds and the hook could not deny a force push behind it in time
// G22 (run 20261120-1436-15e6): commandsOf takes classify()'s work budget; once it is spent nothing more is expanded, while every
// command the parser read is still returned, normalized ($B resolved). Omitted, the budget is unlimited and kept by no one between calls
test('commandsOf stops expanding functions, aliases, sh -c and eval at its budget and still returns every parsed command', () => {
  const src = `f(){ ${'f;'.repeat(14)} }; f; alias a='a a'; a; sh -c 'sh -c x'; eval 'eval y'; B=main; git push --force origin $B`;
  const budget = { left: 1000 }, cut = commandsOf(src, budget).commands.map((c) => c.argv);
  assert.ok(budget.left < 0, 'spent');
  assert.ok(cut.length < 2000, `${cut.length} commands`);
  assert.deepEqual(cut.slice(-3), [['eval', 'eval y'], [':'], ['git', 'push', '--force', 'origin', 'main']], 'the top-level commands after the blowup, unexpanded');
  const none = commandsOf(src, { left: 0 }).commands.map((c) => c.argv);
  assert.equal(none.length, parseShell(src).commands.length, 'nothing expanded');
  assert.deepEqual(none.at(-1), ['git', 'push', '--force', 'origin', 'main']);
  assert.ok(commandsOf(`f(){ ${'f;'.repeat(4)} }; f`).commands.length > 1000, 'no budget: unlimited, as before');
});

// the function map is copied for each expanded call: the copy spends the budget too, so 1,000 chained functions stop early
test('commandsOf spends its budget on the function map it copies for each expanded call', () => {
  const defs = Array.from({ length: 1000 }, (_, i) => `f${i}(){ f${i + 1}; }`).join('; '), budget = { left: 50000 };
  const at = performance.now();
  commandsOf(`${defs}; f0`, budget);
  assert.ok(budget.left < 0, `left ${budget.left}`);
  assert.ok(performance.now() - at < 2000, `${Math.round(performance.now() - at)} ms`);
});

// T2 review: what a function call's "$@", "$*" or $N makes spends like parsed text, one unit per word and per 32 characters, before it
// is made: 240 "$@" of a body called by another body's 240 "$@" with one 10,000-character argument made 57,600 copies of it (6 s in
// classify(), 937 MB) while classify()'s budget was not spent; "$1" 5,000 times with a 20,000-character argument the same way
test('commandsOf spends its budget on the length of the arguments "$@", "$*" and $N copy into a body', () => {
  for (const src of [`g(){ f ${'"$@" '.repeat(240)}; }; f(){ tee ${'"$@" '.repeat(240)}; }; g ${'x'.repeat(10000)}; git push --force origin main`,
    `f(){ tee ${'"$1" '.repeat(5000)}; }; f ${'x'.repeat(20000)}; git push --force origin main`]) {
    const budget = { left: WORK_BUDGET }, at = performance.now();
    assert.deepEqual(commandsOf(src, budget).commands.at(-1).argv, ['git', 'push', '--force', 'origin', 'main']);
    assert.ok(budget.left < 0, `left ${budget.left}`);
    assert.ok(performance.now() - at < 2000, `${Math.round(performance.now() - at)} ms`);
  }
});

test('normalize is linear in the words it strips: 50,000 repeated wrappers, keywords or assignments take well under 2 s', () => {
  for (const pre of ['sudo -- ', 'then ', 'X=1 ', 'timeout 5 ']) {
    const t = performance.now();
    assert.deepEqual(commandsOf(pre.repeat(50000) + 'git push --force origin main').commands.map((c) => c.argv), [['git', 'push', '--force', 'origin', 'main']], pre);
    assert.ok(performance.now() - t < 2000, `${pre}: ${Math.round(performance.now() - t)} ms`);
  }
});

// run L Q21 (run 20261203-2004-2df0): an input redirect (<, <<<, <&word) reads its target, so the guard's .git rule needs the direction.
// Before, redirects held every target and nothing told them apart; now inputs lists the input targets too, also for the commands sh -c,
// a function body and a bare redirect give, and redirects keeps every target as before (the run-state deny, configAsk and readonly.mjs
// read it). <> opens its file for writing, so it is no input; a dup (3<&0) has no target
test('run L Q21: input redirect targets are listed in inputs as well, through sh -c, a function and a bare redirect; redirects keeps every target', () => {
  const io = (src) => commandsOf(src).commands.map((c) => [c.argv[0], c.redirects, c.inputs]);
  assert.deepEqual(io('cat < a <<< b <> c > d 2>> e <&f 3<&0'), [['cat', ['a', 'b', 'c', 'd', 'e', 'f'], ['a', 'b', 'f']]]);
  assert.deepEqual(io("sh -c 'tr x y < a > a'"), [['tr', ['a', 'a'], ['a']], ['sh', [], []]]);
  assert.deepEqual(io('f(){ cat < a; }; f').filter(([n]) => n === 'cat'), [['cat', ['a'], ['a']], ['cat', ['a'], ['a']], ['cat', ['a'], ['a']]]);
  assert.deepEqual(io('< a'), [[':', ['a'], ['a']]]);
});

// U1 r2 (run 20261207-1645-6974, review round 2): Before, a sh -c, eval or function body nested past five levels and a $( ) or backtick
// past nine were left unread with no trace, so the guard passed what lay deeper; now deep says so (policy.mjs cuts its classification
// short on it). A call through command and an alias that names itself are no recursion (bash looks up no function and no alias there):
// deep stays false and the body is read once
test('U1 r2: commandsOf and parseShell say deep when they leave a body nested past their levels unread; a call through command and a self-named alias are no recursion', () => {
  const evals = (n) => `${'eval '.repeat(n)}echo ok`, subs = (n) => `echo ${'$('.repeat(n)}echo ok${')'.repeat(n)}`;
  assert.deepEqual([5, 6].map((n) => commandsOf(evals(n)).deep), [false, true]);
  assert.deepEqual([9, 10].map((n) => [parseShell(subs(n)).deep, commandsOf(subs(n)).deep]), [[false, false], [true, true]]);
  assert.deepEqual([commandsOf('f(){ f; }; f').deep, commandsOf("sh -c 'f(){ f; }; f'").deep], [true, true]);
  const read = (src) => { const r = commandsOf(src); return [r.deep, r.commands.map((c) => c.argv.join(' '))]; };
  assert.deepEqual(read('ls(){ command ls "$@"; }; ls -la'), [false, ['ls', 'ls', 'ls $@', 'ls -la', 'ls -la']]);
  assert.deepEqual(read("alias ls='ls -G'; ls x"), [false, ['alias ls=ls -G', 'ls x', 'ls -G x']]);
});

// S10-S12 r10 (run 20261207-1645-6974, review round 10): the parser's three rewrites read as before (each value is what b80f68fa gives): nested
// and unclosed definitions of both kinds keep their bodies (a body skips where a later one of its kind ended), quotes in a body still hide its
// braces, a backtick pair that runs past the last ) of a double-quoted word keeps its text, a $( with no ) after it reads nothing, and each
// heredoc goes to its own command. The timed forms are in policy.test.mjs
test('S10-S12 r10: function definitions, a double-quoted word\'s $( and backticks and heredoc owners read as before the rewrites', () => {
  const read = (s) => { const p = parseShell(s); return [p.commands.map((c) => (c.heredoc === undefined ? c.argv : [...c.argv, `<<${c.heredoc}`])), [...p.functions]]; };
  assert.deepEqual(read('f(){ g(){ echo in; }; echo out; }; f'), [[['f'], ['g'], ['echo', 'in'], ['echo', 'out'], ['f']], [['f', ' g(){ echo in; }; echo out; '], ['g', ' echo in; ']]]);
  assert.deepEqual(read('f(){ g(){ echo x'), [[['f'], ['g'], ['echo', 'x']], [['f', ' g(){ echo x'], ['g', ' echo x']]]);
  assert.deepEqual(read("f(){ echo '}'; g() ( h(){ :; } ); }"), [[['f'], ['echo', '}'], ['g'], ['h'], [':']], [['f', " echo '}'; g() ( h(){ :; } ); "], ['g', ' h(){ :; } '], ['h', ' :; ']]]);
  assert.deepEqual(read('echo "`a $(b)` c `d"'), [[['b'], ['a', '$(…)'], ['echo', '`a $(b)` c `d']], []]);
  assert.deepEqual(read('echo "$(a) $($( x"'), [[['a'], ['echo', '$(a) $($( x']], []]);
  assert.deepEqual(read('cat <<A; cmd2 <<B\na\nA\nb\nB\nls'), [[['cat', '<<a'], ['cmd2', '<<b'], ['ls']], []]);
});

// (c) (run 20261211-1105-e734): Before, one decoder served both shells: an escape it does not know lost its backslash (\q is q) and \cX was a
// control character. Now decodeAnsiC(text, shell) reads as that shell does (checked in /bin/bash 3.2 and /bin/zsh 5.9 with echo and od): bash keeps
// the backslash of \q, \$ and \8, zsh drops it and reads \c as c; both read the escapes they know; no shell is the words' reading of parseShell
test('(c) decodeAnsiC: bash keeps the backslash of an unknown escape, zsh drops it and reads \\c as c', () => {
  const B = '\\';
  const got = (t) => ['bash', 'zsh', undefined].map((sh) => decodeAnsiC(t, sh));
  assert.deepEqual(got(`E${B}qOF`), [`E${B}qOF`, 'EqOF', 'EqOF']);
  assert.deepEqual(got(`E${B}$OF`), [`E${B}$OF`, 'E$OF', 'E$OF']);
  assert.deepEqual(got(`E${B}8OF`), [`E${B}8OF`, 'E8OF', 'E8OF']);
  assert.deepEqual(got(`E${B}cOF`), ['E\x0fF', 'EcOF', 'E\x0fF']);
  assert.deepEqual(got(`E${B}x41${B}n${B}${B}${B}'${B}"${B}?F`), Array(3).fill(`EA\n${B}'"?F`));
});

// (f), (a), m1 (run 20261211-1105-e734): what normalize tells about the command word, and how commandsOf reads it again
test('(f) normalize strips noglob, nocorrect, - and builtin and skips coproc; the command word and where it starts are kept as written', () => {
  for (const w of ['noglob', 'nocorrect', '-', 'builtin']) assert.deepEqual([w in WRAP, normalize([w, 'git', 'status'], new Map()).argv], [true, ['git', 'status']], w);
  assert.ok(KEYWORDS.includes('coproc'));
  assert.deepEqual(normalize(['coproc', 'git', 'status'], new Map()).argv, ['git', 'status']);
  const n = normalize(['K=1', 'nice', '-n', '5', '/usr/bin/git', 'status'], new Map());
  assert.deepEqual([n.argv, n.word, n.head, n.all[n.head]], [['git', 'status'], '/usr/bin/git', 1, 'nice']);
  assert.deepEqual(normalize(['sh', '-c', 'echo $0 $1', 'a', 'b'], new Map()).rest, ['a', 'b']);
});

test('(a) commandsOf reads a command that a function\'s arguments make: its script, the function it names, and what follows an sh -c script', () => {
  const read = (src, ...rest) => commandsOf(src, ...rest).commands.map((c) => c.argv.join(' '));
  assert.ok(read('f(){ "$@"; }; f f git status').includes('git status'));
  assert.ok(read("f(){ \"$@\"; }; f sh -c 'git status'").includes('git status'));
  assert.ok(read("f(){ \"$@\"; }; f eval 'git status'").includes('git status'));
  assert.ok(read("g(){ git \"$1\"; }; f(){ \"$@\"; }; f g status").includes('git status'));
  assert.deepEqual(read('f(){ echo "$@"; }; f git status').filter((c) => c === 'git status'), []);
  // sh -c: $0 is the first word after the script, $1 and on the next, $@ and $* all but $0
  assert.ok(read('sh -c \'echo "$0" "$1" "$@"\' a b c').includes('echo a b b c'));
  assert.ok(read("sh -c 'cp x \"$1\"' _ sub/dir").includes('cp x sub/dir'));
  assert.ok(read("sh -c 'f \"$1\"' _ y; f(){ echo ok; }").includes('echo ok'));
  assert.deepEqual(read("sh -c 'echo \"$1\"'"), ['echo $1', 'sh -c echo "$1"'], 'no words after the script, nothing to substitute');
});

test('m1: a function is looked up by the word as written (a slash, quotes or a wrapper name), an alias named in its value by its first word that is no assignment', () => {
  const read = (src) => { const r = commandsOf(src); return [r.deep, r.commands.map((c) => c.argv.join(' '))]; };
  assert.ok(read('./x(){ cp a "$1"; }; ./x s')[1].includes('cp a s'));
  assert.ok(read('f(){ cp a "$1"; }; "f" s')[1].includes('cp a s'));
  assert.ok(read('nice(){ cp a "$1"; }; nice s')[1].includes('cp a s'));
  assert.ok(read('f(){ cp a "$1"; }; alias f=true; f s')[1].includes('cp a s'), 'both bodies are kept on one line');
  assert.equal(read('git(){ /usr/bin/git "$@"; }; git status')[0], false, 'no function is named /usr/bin/git');
  assert.equal(read("alias ls='LC_ALL=C ls -G'; ls")[0], false, 'an alias of its own name behind an assignment is no recursion');
  assert.equal(read('ls(){ exec ls "$@"; }; ls')[0], true, 'exec ls runs the function again (zsh): the depth limit');
  assert.equal(read('cd(){ builtin cd "$@"; }; cd /tmp')[0], false, 'builtin runs no function');
  assert.equal(read('f(){ noglob f "$@"; }; f x')[0], true, 'noglob keeps the call');
});

// (a) (run 20261211-1105-e734): the re-reading spends redo, never budget; past redo it stops and redo.left is below zero
test('(a) the re-reading draws from redo: past it nothing more is read again, and the work budget is not spent on it', () => {
  const calls = (n) => `f(){ "$@"; }; ${Array.from({ length: n }, () => 'f f git status').join('; ')}`;
  const redo = { left: 40, each: 4 }, work = { left: 1e9 };
  const r = commandsOf(calls(100), work, 0, undefined, redo);
  assert.ok(redo.left < 0, 'redo is spent');
  assert.ok(r.commands.filter((c) => c.argv.join(' ') === 'git status').length < 100, 'the re-reading stopped');
  const big = { left: 1e9 }, w2 = { left: 1e9 }, again = commandsOf(calls(100), w2, 0, undefined, big);
  assert.equal(again.commands.filter((c) => c.argv.join(' ') === 'git status').length, 100);
  assert.ok(big.left < 1e9 && w2.left < 1e9);
  const one = { left: 1e9 }, w3 = { left: 1e9 };
  commandsOf('f(){ echo "$@"; }; f a b c', w3, 0, undefined, one);
  assert.equal(one.left, 1e9, 'a call whose arguments make no command spends nothing of it');
});

// B1 (fix round 1 of run 20261211-1105-e734): what this run's reading spends comes from redo alone, so the work budget a text spends is what
// 035b9ee's commandsOf spent on it (the figures below, measured on 035b9ee and f8e49bd alike), whether redo is spent before it starts or not
test('B1: commandsOf spends of the work budget what 035b9ee spent (calls through noglob, coproc, a slash, an alias on its line, re-read words)', () => {
  const D = `${'a/'.repeat(2000)}x`, body = ':; '.repeat(1000), q = (s) => `'${s}'`;
  const forms = [`sh -c ${q('cp x "$1"')} _ ${D}`, `f(){ "$@"; }; f f cp x ${D}`, `f(){ "$@"; }; f eval cp x ${D}`, `f(){ "$@"; }; f sh -c ${q('cp x "$1"')} _ ${D}`,
    ...['noglob f; ', 'coproc f; ', 'nocorrect f; ', '- f; '].map((m) => `f(){ ${body}}; ${m.repeat(200)}`), `./h(){ ${body}}; ${'./h; '.repeat(200)}`,
    `f(){ ${body}}; alias f=true; ${'f; '.repeat(200)}`, `noglob sh -c ${q(':; '.repeat(5000))}`, `f(){ for x do cp a "$x"; done; }; ${'f y; '.repeat(200)}`,
    `f(){ cp a "$1/b"; }; ${`f ${D}; `.repeat(50)}`, `g(){ :; }; f(){ ${'command '.repeat(1000)}cp x "$1"; }; ${'g\n'.repeat(6000)}f y`];
  const spent = (f, left) => { const work = { left: 1e9 }; commandsOf(f, work, 0, undefined, { left, each: 100 }); return 1e9 - work.left; };
  const base = [126, 258, 258, 260, 2250, 2250, 2269, 2219, 125, 716, 469, 1640, 6513, 25142];
  assert.deepEqual(forms.map((f) => spent(f, 1e9)), base);
  assert.deepEqual(forms.map((f) => spent(f, -1)), base);
});

test('B2, M1, M3: coproc and a shell\'s script mark their commands with the child shell; a positional parameter inside a word and a loop\'s variable are replaced; 17 builtin words are left unread', () => {
  const r = commandsOf("coproc cd x; sh -c 'cd y; ls'; cd z");
  assert.deepEqual(r.commands.map((c) => [c.argv.join(' '), !!c.sub]), [['coproc cd x', true], ['cd x', true], ['cd y', true], ['ls', true], ['sh -c cd y; ls', false], ['cd z', false]]);
  const read = (src) => commandsOf(src).commands.map((c) => c.argv.join(' '));
  assert.ok(read('f(){ cp a "$1/b" "x$2"; }; f s t').includes('cp a s/b xt'));
  assert.ok(read('f(){ for v; do cp a "$v"; done; }; f s t').includes('cp a s t'));
  assert.ok(read("sh -c 'for v do cp a \"$v\"; done' _ s").includes('cp a s'));
  assert.ok(commandsOf('f(){ echo x > "$1"; }; f out').commands.some((c) => c.redirects[0] === 'out'), 'a redirect target too');
  assert.equal(commandsOf(`${'builtin '.repeat(17)}exec ls`).deep, true);
  assert.equal(commandsOf(`${'builtin '.repeat(16)}exec ls`).deep, false);
});

// fix round 2 of run 20261211-1105-e734 (D-20261211-f860): what commandsOf pushes untagged is f8e49bd's reading; this run's is tagged again
test('fix round 2: a body normalized with zsh\'s wrappers keeps f8e49bd\'s words untagged, and every part of a for-do split is tagged again', () => {
  const read = (src) => commandsOf(src, { left: Infinity }, 0, undefined, { left: Infinity }).commands.map((c) => `${c.again ? '+' : ''}${c.argv.join(' ')}${c.redirects?.length ? ` > ${c.redirects}` : ''}`);
  const body = read('g(){ noglob cp x "$1"; }; g y');
  assert.ok(body.includes('noglob cp x y') && body.includes('+cp x y') && !body.includes('cp x y'), body.join(' | '));
  const loop = read('for f do X=1 > out; done');
  assert.deepEqual(loop.filter((c) => !c.startsWith('+')), ['for f do X=1 > out'], loop.join(' | '));
  assert.deepEqual(read('noglob'), ['noglob'], 'a word f8e49bd did not strip, alone, is its command');
});

// fix round 3 of run 20261211-1105-e734: a script after bash's --rcfile or --init-file is read as this run's reading (again, from redo), and a positional
// parameter in any spelling of bash's parameter expansion or zsh's argv is replaced by the parameter's value, the operator not applied
test('fix round 3: a script after --rcfile f is read again; ${N<op>…}, ${@:N} and zsh\'s argv are replaced, ${#N} is not', () => {
  const read = (src) => commandsOf(src, { left: Infinity }, 0, undefined, { left: Infinity }).commands.map((c) => `${c.again ? '+' : ''}${c.argv.join(' ')}`);
  assert.deepEqual(read("bash --rcfile f -c 'cp a b'"), ['+cp a b', 'bash --rcfile f -c cp a b']);
  assert.deepEqual(read("bash --init-file f -c 'cp a \"$1\"' _ s").filter((c) => c.startsWith('+')), ['+cp a $1', '+cp a s']);
  for (const [src, want] of [['f(){ cp a "${1:-x}" ${argv[2]}; }; f s t', '+cp a s t'], ['sh -c \'cp a "${@:1}"\' _ s t', '+cp a s t'], ['f(){ cp a $argv; }; f s t', '+cp a s t'],
    ['f(){ cp a "${2#z}/x"; }; f s t', '+cp a t/x'], ['f(){ for v in "${@:1}"; do cp a "${v%z}"; done; }; f s', '+cp a s']]) assert.ok(read(src).includes(want), `${src}: ${read(src).join(' | ')}`);
  // fix round 4: rule A over-reads a length too (# is one of the starts), which only adds denies
  assert.ok(read('f(){ cp a "${#1}"; }; f s').includes('+cp a s'), 'a length is over-read as the argument');
});

// fix round 4 of run 20261211-1105-e734: --rcfile and --init-file take no value in f8e49bd's reading, and the script after one with a value is this
// run's (again); rule A reads a word with a start the exact reading may read wrong as the arguments, rule B (shift, set, offsets) from each one on
test('fix round 4: f8e49bd\'s --rcfile reading is kept; rules A and B over-read positional parameters; ${01} is $1', () => {
  const read = (src) => commandsOf(src, { left: Infinity }, 0, undefined, { left: Infinity }).commands.map((c) => `${c.again ? '+' : ''}${c.argv.join(' ')}`);
  assert.deepEqual(read("bash --rcfile -c 'cp a b'"), ['cp a b', 'bash --rcfile -c cp a b']);
  assert.deepEqual(read("bash --rcfile f -c 'cp a b'"), ['+cp a b', 'bash --rcfile f -c cp a b']);
  for (const [src, want] of [['f(){ cp a "${1:-${H}}"; }; f s', '+cp a s'], ['f(){ cp a "${(q)1}"; }; f s', '+cp a s'], ['f(){ cp a $argv[$#]; }; f s', '+cp a s'],
    ['f(){ shift; "$@"; }; f x cp a s', '+cp a s'], ['f(){ "${@:2}"; }; f x cp a s', '+cp a s'], ['sh -c \'set -- s; cp a "$1"\' _ x', '+cp a s'], ['f(){ cp a "${01}"; }; f s', '+cp a s']]) {
    assert.ok(read(src).includes(want), `${src}: ${read(src).join(' | ')}`);
  }
  assert.ok(!read('f(){ echo "$1"; }; f a b').some((c) => c.startsWith('+echo a b')), 'a word the exact reading reads is not over-read where the arguments do not move');
});

test('fix round 6: a re-reading that REDO cannot pay to parse is left unread, the limit recorded, and the base reading of the same text is unchanged', () => {
  const src = `echo ${'a '.repeat(40000)}`;
  const redo = { left: 100, each: 1 };
  const r = commandsOf(src, redo, 1, new Map(), redo);
  assert.deepEqual(r.commands, []);
  assert.ok(redo.left < 0);
  const base = commandsOf(src, { left: 100 }, 1, new Map(), { left: 100, each: 1 });
  assert.equal(base.commands.length, 1);
});
