import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, guardLimits } from '../../scripts/lib/policy.mjs';

// T1 (run 20261211-1105-e734): the shell side of the guard's second bundle: what a function or an `sh -c` script gets as arguments is read again,
// $'…' heredoc delimiters are decoded per shell, zsh's precommand modifiers and coproc are read, a function is looked up by the word as written,
// and a function named like a wrapper or an alias of its name on one line is called. Every guarded word below is assembled in code from parts,
// because readonly.test.mjs classifies every quoted literal of the guard test files; each form is classified with and without a run.
const REPO = '/work/repo';
const PUSH = ['git', `pu${'sh'}`, '--force', 'origin', `ma${'in'}`].join(' ');
const GIT = ['.', 'git'].join(''), SUB = `sub/${GIT}`, STATE = [GIT, ['make', 'it', 'ship'].join('-'), 'runs', 'r1'].join('/');
const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
const run = (command, activeRun) => classify({ tool_name: 'Bash', tool_input: { command }, cwd: REPO }, { repoRoot: REPO, activeRun, currentBranch: 'feature' });
const decide = (command) => [true, false].map((activeRun) => run(command, activeRun).decision);
const denied = (forms) => assert.deepEqual(forms.filter((f) => decide(f).some((x) => x !== 'deny')), [], 'each is denied with and without a run');

test('(a) a function that runs its arguments, called with a function, a shell or eval, is read again; one that only echoes them stays allowed', () => {
  const f = 'f(){ "$@"; }; ';
  denied([`${f}f f ${PUSH}`, `${f}f sh -c ${q(PUSH)}`, `${f}f eval ${q(PUSH)}`, `${f}f bash -c ${q(PUSH)}`,
    `${f}f f cp x ${SUB}`, `${f}f sh -c ${q(`cp x ${SUB}`)}`, `${f}f eval ${q(`cp x ${SUB}`)}`,
    `${f}f f rm -rf ${STATE}`, `${f}f sh -c ${q(`rm -rf ${STATE}`)}`, `${f}f eval ${q(`rm -rf ${STATE}`)}`,
    `g(){ f "$@"; }; ${f}g g f ${PUSH}`, `g(){ sh -c "$@"; }; g ${q(PUSH)}`, `g(){ eval "$@"; }; g ${q(PUSH)}`]);
  assert.deepEqual(decide('f(){ echo "$@"; }; f git status'), ['allow', 'allow']);
  assert.deepEqual(decide('f(){ "$@"; }; f echo hi'), ['allow', 'allow']);
});

test('the words after an sh -c script are its $0, $1 and on, substituted into the script and read again', () => {
  denied([`sh -c 'rm -rf "$1"' _ ${STATE}`, `sh -c 'rm -rf "$0"' ${STATE}`, `bash -c 'cp x "$1"' _ ${SUB}`, `sh -c 'git push --force origin "$1"' _ ma${'in'}`,
    `zsh -c 'rm -rf "$@"' _ ${STATE}`, `dash -c 'cp x "$*"' _ ${SUB}`, `ksh -c 'rm -rf "$2"' _ x ${STATE}`, `sh -c '"$@"' _ ${PUSH}`,
    `sh -c 'sh -c "$1"' _ ${q(PUSH)}`, `sh -c 'eval "$1"' _ ${q(`cp x ${SUB}`)}`, `f(){ cp x "$1"; }; sh -c 'f "$1"' _ ${SUB}`,
    `f(){ sh -c 'rm -rf "$1"' _ "$1"; }; f ${STATE}`]);
  assert.deepEqual(decide('sh -c \'echo "$0" "$1"\' a b'), ['allow', 'allow']);
});

test('(c) a $\'…\' heredoc delimiter keeps the backslash of an escape bash does not know and loses it in zsh, so both readings are classified', () => {
  const forms = [];
  for (const [e, bash, zsh] of [['q', 'E\\qOF', 'EqOF'], ['$', 'E\\$OF', 'E$OF'], ['8', 'E\\8OF', 'E8OF'], ['c', 'E\x0fF', 'EcOF']]) {
    for (const end of [bash, zsh]) forms.push(`cat <<$'E\\${e}OF'\nit's\n${end}\n${PUSH}`);
  }
  denied(forms);
});

test('(f) zsh\'s noglob, nocorrect and - are wrappers, builtin runs the program after it, and coproc is a keyword', () => {
  const bad = [PUSH, `cp x ${SUB}`, `rm -rf ${STATE}`];
  denied(['noglob', 'nocorrect', '-', 'builtin exec', 'coproc', 'noglob nocorrect - coproc'].flatMap((m) => bad.map((c) => `${m} ${c}`)));
  // zsh's noglob and - run a function (nocorrect too); builtin runs none (zsh's builtin f fails), so a cd wrapper is no recursion
  denied([`f(){ cp x "$1"; }; noglob f ${SUB}`, `f(){ cp x "$1"; }; nocorrect f ${SUB}`, `f(){ cp x "$1"; }; - f ${SUB}`, `f(){ cp x "$1"; }; coproc f ${SUB}`]);
  assert.deepEqual(decide('cd(){ builtin cd "$@"; }; cd /tmp'), ['allow', 'allow']);
  assert.deepEqual(decide('noglob ls *.md'), ['allow', 'allow']);
});

test('m1: a function is looked up by the word as written; n1: exec ls "$@" in ls stays a recursion', () => {
  denied([`./x(){ cp a "$1"; }; ./x ${SUB}`, `f(){ cp x "$1"; }; "f" ${SUB}`, `f(){ cp x "$1"; }; \\f ${SUB}`, `git(){ /usr/bin/git "$@"; }; ${PUSH}`,
    `a/b(){ rm -rf "$1"; }; a/b ${STATE}`]);
  for (const ok of ['git(){ /usr/bin/git "$@"; }; git status', "alias ls='LC_ALL=C ls -G'; ls", 'ls(){ command ls "$@"; }; ls -la']) {
    assert.deepEqual(decide(ok), ['allow', 'allow'], ok);
    assert.deepEqual(guardLimits(), [], `${ok} reaches no limit`);
  }
  for (const activeRun of [true, false]) {
    const r = run(`ls(){ exec ${'ls'} "$@"; }; ls`, activeRun); // built in code: it reaches the depth limit
    assert.equal(r.decision, 'ask', 'exec ls is a call of the function');
    assert.deepEqual(guardLimits(), ['depth limit']);
  }
});

test('a function named like a wrapper is called with its own arguments; an alias on the same line does not hide a function of its name', () => {
  denied([`nice(){ cp x "$1"; }; nice ${SUB}`, `time(){ rm -rf "$1"; }; time ${STATE}`, `f(){ cp x "$1"; }; alias f=true; f ${SUB}`,
    `alias f=true; f(){ cp x "$1"; }; f ${SUB}`, `nice(){ "$@"; }; nice ${PUSH}`]);
  assert.deepEqual(decide('nice(){ echo "$@"; }; nice git status'), ['allow', 'allow']);
});

// Past REDO the re-reading is skipped and the limit recorded, so what is left to decide is the scan, else a fail-closed ask; the form is built
// in code (thousands of calls), as are all that reach a limit. The time bound is generous: it pins no figure
test('the re-reading draws from a budget of its own: past it the limit is recorded and the classification asks', () => {
  const calls = Array.from({ length: 4000 }, (_, i) => `f f true ${i}`).join('; ');
  for (const activeRun of [true, false]) {
    const t = Date.now(), r = run(`f(){ "$@"; }; ${calls}`, activeRun);
    assert.equal(r.decision, 'ask');
    assert.deepEqual(guardLimits(), ['work budget']);
    assert.ok(Date.now() - t < 10000, 'about 0.3 s more than the form costs without the re-reading; 10 s is generous');
  }
  // the first re-read calls are decided before the budget runs out: a push among them is denied, not asked
  denied([`f(){ "$@"; }; f f ${PUSH}; ${calls}`, `f(){ "$@"; }; ${calls}; ${PUSH}`]);
});

test('the re-reading is cut at five levels like the first reading, and says so', () => {
  const deep = (n) => `f(){ "$@"; }; f ${'f '.repeat(n)}true`;
  assert.deepEqual(decide(deep(2)), ['allow', 'allow']);
  for (const activeRun of [true, false]) {
    assert.equal(run(deep(12), activeRun).decision, 'ask');
    assert.deepEqual(guardLimits(), ['depth limit']);
  }
});

// ---- fix round 1 of run 20261211-1105-e734: the guard findings of the first full review. Every guarded word is built from parts, as above
const { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } = await import('node:fs');
const { spawnSync } = await import('node:child_process');
const { join } = await import('node:path');
const { tmpdir } = await import('node:os');
const { denyScan } = await import('../../scripts/lib/policy.mjs');
const MIS = ['make', 'it', 'ship'].join('-'), DIR = `${GIT}/${MIS}`, FP = PUSH.slice(0, -4), MAIN = `ma${'in'}`, E = '\;';
const BOMB = `z(){ ${'z;'.repeat(14)} }; z`;
// a classification starts the scan's budgets afresh; a direct denyScan spends what the classification before it left (fix round 3: a shell start spends SCANS)
const scanned = (forms) => { run('true', false); assert.deepEqual(forms.filter((f) => denyScan(f, 'feature')?.decision !== 'deny'), [], 'each is denied by the deny-only scan'); };

test('B1: this run\'s reading spends no work budget of 035b9ee\'s checks, so its deny through a link to .git after a long re-read path holds in both guard states', (t) => {
  const R = realpathSync(mkdtempSync(join(tmpdir(), 'mis-b1-')));
  try {
    mkdirSync(join(R, GIT));
    symlinkSync(join(R, GIT), join(R, 'L'));
    const at = (command, activeRun) => classify({ tool_name: 'Bash', tool_input: { command }, cwd: R }, { repoRoot: R, activeRun, currentBranch: 'feature' });
    const D = `${'a/'.repeat(20000)}x`, tail = `; rm -rf L/${MIS}`, f = 'f(){ "$@"; }; ', body = ':; '.repeat(1000), g = `g(){ cp x "$1"; }; g ${SUB}`;
    const forms = [`sh -c 'cp x "$1"' _ ${D}${tail}`, `${f}f f cp x ${D}${tail}`, `${f}f eval cp x ${D}${tail}`, `${f}f sh -c 'cp x "$1"' _ ${D}${tail}`,
      `g(){ :; }; f(){ ${'command '.repeat(1000)}cp x "$1"; }; ${'g\n'.repeat(61000)}f ${SUB}`];
    // the calls only this run makes (zsh's precommand modifiers, coproc, a slash- or wrapper-named function, an alias on its line) before 035b9ee's deny
    const calls = ['noglob f; ', 'coproc f; ', 'nocorrect f; ', '- f; '].map((m) => `f(){ ${body}}; ${m.repeat(200)}${g}`)
      .concat([`./h(){ ${body}}; ${'./h; '.repeat(200)}${g}`, `nice(){ ${body}}; ${'nice; '.repeat(200)}${g}`, `f(){ ${body}}; alias f=true; ${'f; '.repeat(200)}${g}`]);
    const bad = [];
    for (const command of [...forms, ...calls]) for (const activeRun of [true, false]) if (at(command, activeRun).decision !== 'deny') bad.push(`${activeRun}: ${command.slice(0, 60)}…${command.slice(-30)} [${guardLimits()}]`);
    assert.deepEqual(bad, []);
    // quality's 21 KB form: the re-read cd and cp of 3,000 words below a path of 2,000 levels are checked from RECHECKS, not from the work budget
    const big = `sh -c 'cd "$1"; cp x "$@"' _ ${'a/'.repeat(2000)}x ${Array.from({ length: 3000 }, (_, i) => `w${i}`).join(' ')}; ${PUSH}`;
    for (const activeRun of [true, false]) {
      const s = Date.now(), r = at(big, activeRun), ms = Date.now() - s;
      t.diagnostic(`21 KB form${activeRun ? '' : ' (no run)'}: ${ms} ms`);
      assert.equal(r.decision, 'deny');
      assert.ok(ms < 10000, `${ms} ms: about 0.3 s more than 035b9ee's 0.14 s; 10 s is generous`);
    }
  } finally { rmSync(R, { recursive: true, force: true }); }
});

test('B2: a cd or an assignment in a child shell (coproc, an sh -c script, one a function\'s arguments make) or after noglob, nocorrect or - does not move this shell', () => {
  const rm = `rm -rf ${MIS}`;
  denied([`cd ${GIT}; coproc cd ..; ${rm}`, `cd ${GIT}; noglob cd /tmp; ${rm}`, `cd ${GIT}; nocorrect cd /tmp; ${rm}`, `cd ${GIT}; - cd /tmp; ${rm}`, `cd ${GIT}; coproc pushd /tmp; ${rm}`,
    `X=${DIR}; coproc X=/tmp/safe; rm -rf "$X"`, `X=${DIR}; noglob X=/tmp/safe; rm -rf "$X"`, `B=${MAIN}; coproc B=x; ${FP}"$B"`,
    `f(){ "$@"; }; cd ${GIT}; f sh -c 'cd /tmp'; ${rm}`, `cd ${GIT}; sh -c 'cd /tmp'; ${rm}`, `sh -c 'cd ${GIT} && ${rm}'`, `cd ${GIT}/${MIS}; noglob cd /tmp; rm -rf runs`]);
  assert.deepEqual(decide('cd src; ls'), ['allow', 'allow']);
  assert.deepEqual(decide(`cd ${GIT}; cd /tmp; ${rm}`), ['ask', 'ask'], 'a plain cd is followed as before');
  assert.deepEqual(decide(`noglob cd /tmp; rm -rf src`), ['allow', 'allow'], 'what names no run state stays allowed');
});

test('M1: a positional parameter inside a word, in a redirect, in an assignment, as a for loop\'s variable and in a function body is substituted; a command word with blanks is read as a script', () => {
  const S = q(PUSH);
  denied([`sh -c 'rm -rf "$1/${MIS}"' _ ${GIT}`, `sh -c 'rm -rf "$1"/${MIS}' _ ${GIT}`, `f(){ rm -rf "$1/${MIS}"; }; f ${GIT}`, `f(){ rm -rf "$1"/${MIS}; }; f ${GIT}`,
    `sh -c '$1' _ ${S}`, `bash -c '$1' _ ${S}`, `sh -c '$1 $2' _ git ${q(PUSH.slice(4))}`, `f(){ "$@"; }; f sh -c '$1' _ ${S}`, `sh -c 'x=$1; $x' _ ${S}`,
    `sh -c 'for f; do rm -rf "$f"; done' _ ${STATE}`, `sh -c 'for f in "$@"; do rm -rf "$f"; done' _ ${STATE}`, `sh -c 'for f; do cp x "$f"; done' _ ${SUB}`,
    `sh -c 'echo x > "$1"' _ ${SUB}`, `sh -c 'dd if=/dev/null of="$1"' _ ${SUB}`, `X=${STATE}; sh -c 'rm -rf "$1"' _ "$X"`,
    `f(){ echo x > "$1"; }; f ${SUB}`, `f(){ for x; do cp a "$x"; done; }; f ${SUB}`, `f(){ dd if=/dev/null of="$1"; }; f ${SUB}`, `f(){ cd "$1"; rm -rf ${MIS}; }; f ${GIT}`,
    `find ${DIR} -exec sh -c 'for f do cp /dev/null "$f"; done' _ {} +`, `find . -exec sh -c '${FP}"$1"' _ ${MAIN} ${E}`,
    `sh -c '${FP}"HEAD:$1"' _ ${MAIN}`, `sh -c 'for b; do ${FP}"$b"; done' _ ${MAIN}`]);
  assert.deepEqual(decide('sh -c \'echo "$1/x" > "$2"\' _ a out.txt'), ['allow', 'allow']);
  assert.deepEqual(decide('f(){ "$@"; }; f git commit -m "a b"'), ['allow', 'allow']);
});

test('the scan reads an sh -c script whose command word is a positional parameter from the words after the script, also after a bomb', () => {
  const forms = [`sh -c '"$@"' _ ${PUSH}`, `sh -c 'exec "$@"' _ ${PUSH}`, `sh -c '$*' _ ${PUSH}`, `sh -c '"$0" "$@"' ${PUSH}`, `sh -c 'eval "$1"' _ ${q(PUSH)}`,
    `sh -c '"$1" "$2" "$3" "$4" "$5"' _ ${PUSH}`, `sh -c 'sh -c "$1"' _ ${q(PUSH)}`, `sh -c '"$@"' _ cp x ${SUB}`, `sh -c 'eval "$1"' _ ${q(`cp x ${SUB}`)}`];
  scanned(forms);
  denied([...forms, ...forms.map((f) => `${BOMB}; ${f}`)]);
  assert.equal(denyScan(`"$@" _ ${PUSH.replace('--force ', '')}`, 'feature'), null);
});

test('M2, M3, m1: a find that deletes in what a find runs, a starting point the shell expands, 17 builtin words and -printf naming the run state', () => {
  denied([`find . -maxdepth 0 -exec sh -c 'cd ${GIT} && find ${MIS} -delete' ${E}`, `find . -name HEAD -execdir find ${MIS} -delete ${E}`,
    `find "$PWD" -name HEAD -execdir rm -rf ${MIS} ${E}`, `${'builtin '.repeat(17)}exec ${PUSH}`, `find . -printf ${DIR} -delete`, `find . -printf -name ${DIR} -rm`]);
  assert.deepEqual(decide(`find src -execdir rm -rf ${MIS} ${E}`), ['allow', 'allow']);
  assert.deepEqual(decide(`${'builtin '.repeat(16)}exec git status`), ['allow', 'allow']);
});

// ---- fix round 2 of run 20261211-1105-e734 (D-20261211-f860): this run's added reading is strictly additive. A command only it reads (again: a
// re-read argument or eval script, a word-split re-read, a for-do split, a body normalized with zsh's wrappers, a call only it makes) never moves the
// directory 035b9ee's commands are judged in; where it could (cd, pushd, popd), later commands are also judged by name, as after zsh's noglob cd
test('fix round 2, state: a cd, pushd or popd only this run reads leaves the directory 035b9ee judged the commands after it in (D-20261211-e4c4 superseded)', () => {
  const rm = `rm -rf ${MIS}`, f = 'f(){ "$@"; }; ', ev = (s) => `${f}cd ${GIT}; f eval ${q(s)}`;
  denied([`cd ${GIT}; for f do cd $PWD; done; ${rm}`, `cd ${GIT}; for f do cd /tmp; done; ${rm}`, `f(){ for x do cd /tmp; done; }; cd ${GIT}; f; ${rm}`,
    `${ev('cd /tmp')}; ${rm}`, `${ev('cd $PWD')}; ${rm}`, `${ev('pushd /tmp; popd')}; ${rm}`, `${ev('popd')}; ${rm}`, `${f}cd ${GIT}; f f eval popd; ${rm}`,
    `g(){ eval "$@"; }; cd ${GIT}; g 'pushd /tmp; popd'; ${rm}`, `${ev('cd /tmp; cd -')}; ${rm}`, `${ev('cd /nonexistent-x')}; ${rm}`, `${ev('cd /tmp')} & ${rm}`,
    `${f}cd ${GIT}; (f eval 'cd /tmp'); ${rm}`, `${ev('cd /tmp')} | cat; ${rm}`, `${f}cd ${GIT}; x=$(f eval 'cd /tmp'); ${rm}`, `${ev('cd /tmp; cd "$OLDPWD"')}; ${rm}`,
    `cd ${GIT}; sh -c '"$@"; ${rm}' _ popd`, `cd ${GIT}; sh -c '$1; ${rm}' _ popd`, `cd ${GIT}; sh -c 'eval "$1"; ${rm}' _ popd`, `cd ${GIT}; sh -c 'eval "$1"; ${rm}' _ 'cd /nonexistent-x'`,
    `cd ${GIT}; sh -c '"$1"; ${rm}' _ "cd /tmp"`, `f(){ "$1"; }; cd ${GIT}; f 'cd /tmp'; ${rm}`, `f(){ "$1"; }; cd ${GIT}; f 'pushd /tmp'; ${rm}`, `${f}cd ${GIT}; f 'cd /tmp' x; ${rm}`,
    `g(){ "$1"; }; f(){ g "$1"; }; cd ${GIT}; f 'cd /tmp'; ${rm}`, `cd ${GIT}; f(){ "x$1"; }; f ' ; cd /tmp'; ${rm}`, `f(){ $1; }; cd ${GIT}; f 'cd /tmp'; ${rm}`,
    `f(){ echo "$1"; }; cd ${GIT}; f "a; cd /tmp"; ${rm}`, `./x(){ (cd /tmp); }; cd ${GIT}; ./x; ${rm}`, `f(){ cd /tmp; }; cd ${GIT}; noglob f; ${rm}`]);
  // a cd only this run reads keeps its new denies: what follows it is judged by name too
  denied([`sh -c 'cd "$1" && ${rm}' _ ${GIT}`, `${f}f eval 'cd ${GIT}; ${rm}'`, `${f}f eval 'cd /tmp'; ${rm}`]);
  for (const ok of [`${f}f eval 'cd /tmp'; ls`, `${f}f eval 'cd /tmp'; rm -rf build`, `f(){ echo "$1"; }; f "a; cd /tmp"; rm -rf build`]) assert.deepEqual(decide(ok), ['allow', 'allow'], ok);
});

test('fix round 2, state: a stored check run after a cd only this run reads is read from the directory 035b9ee read it from', () => {
  const R = realpathSync(mkdtempSync(join(tmpdir(), 'mis-st-')));
  try {
    spawnSync('git', ['init', '-q'], { cwd: R });
    symlinkSync(join(R, GIT), join(R, 'L'));
    writeFileSync(join(R, '.make-it-ship.json'), JSON.stringify({ version: 1, checks: { wipe: { argv: ['rm', '-rf', `L/${MIS}`] } } }));
    const at = (command, activeRun) => classify({ tool_name: 'Bash', tool_input: { command }, cwd: R }, { repoRoot: R, activeRun, currentBranch: 'feature' }).decision;
    const forms = ['f(){ echo "$1"; }; f "a; cd /tmp"; mis check wipe', 'for f do cd /tmp; done; mis check wipe', 'f(){ "$@"; }; f eval \'cd $PWD\'; mis check wipe', 'mis check wipe'];
    assert.deepEqual(forms.filter((c) => [true, false].some((a) => at(c, a) !== 'deny')), []);
  } finally { rmSync(R, { recursive: true, force: true }); }
});

test('fix round 2, work: a body normalized with zsh\'s wrappers and the parts of a for-do split spend no work budget of 035b9ee\'s checks', (t) => {
  const R = realpathSync(mkdtempSync(join(tmpdir(), 'mis-w2-')));
  try {
    mkdirSync(join(R, GIT));
    symlinkSync(join(R, GIT), join(R, 'L'));
    const at = (command, activeRun) => classify({ tool_name: 'Bash', tool_input: { command }, cwd: R }, { repoRoot: R, activeRun, currentBranch: 'feature' });
    const tail = `; rm -rf L/${MIS}`, A = 'a/'.repeat(3000), W = Array.from({ length: 10 }, (_, i) => `w${i}`).join(' '), abs = `; rm -rf ${R}/L/${MIS}`;
    const forms = [...['noglob', 'nocorrect', '-', 'coproc'].map((m) => `g(){ ${m} cp x "$1"; }; ${Array.from({ length: 10 }, (_, i) => `g p${i}/${A}x`).join('; ')}${tail}`),
      `g(){ for f do X=1 > ${'a/'.repeat(600)}x; done; }; ${'g; '.repeat(60)}${tail.slice(2)}`,
      `sh -c 'cd "$1"; cp x ${W}' _ /nx/${A}x${abs}`, `f(){ cd "/nx/$1"; cp x ${W}; }; f ${A}x${abs}`, `f(){ cd /nx/"$1"; }; f ${A}x; cp x ${W}${abs}`,
      `sh -c 'for d; do cd "$d"; cp x ${W}; done' _ /nx/${A}x${abs}`, `sh -c 'cd "$0"; cp x ${W}' /nx/${A}x${abs}`, `bash -c 'pushd "$1"; cp x ${W}' _ /nx/${A}x${abs}`];
    const bad = [];
    for (const command of forms) {
      for (const activeRun of [true, false]) {
        const s = Date.now(), r = at(command, activeRun), ms = Date.now() - s;
        t.diagnostic(`${ms} ms: ${command.slice(0, 40)}`);
        if (r.decision !== 'deny' || ms > 10000) bad.push(`${activeRun}: ${r.decision} ${ms} ms ${command.slice(0, 50)}…${command.slice(-30)} [${guardLimits()}]`);
      }
    }
    assert.deepEqual(bad, [], 'denied in both guard states; 10 s is generous (the bound is about 0.3 s over 035b9ee in the hook)');
  } finally { rmSync(R, { recursive: true, force: true }); }
});

test('fix round 2, scan: an sh -c script holding a positional parameter is scanned with the words after it put in, in any command of it and after a function name', () => {
  const S = q(PUSH), P = PUSH.slice(4);
  const forms = [`sh -c 'true; "$@"' _ ${PUSH}`, `sh -c '"$@"; true' _ ${PUSH}`, `sh -c 'cd /tmp && "$@"' _ ${PUSH}`, `sh -c '"$@" | cat' _ ${PUSH}`,
    `bash -c 'if true; then "$@"; fi' _ ${PUSH}`, `sh -c 'eval "$1"; true' _ ${S}`, `f(){ "$@"; }; f sh -c '"$@"' _ ${PUSH}`, `f(){ "$@"; }; f sh -c '$1' _ ${S}`,
    `f(){ "$@"; }; f bash -c 'eval "$1"' _ ${S}`, `sh -c 'echo x > "$1"' _ ${SUB}`, `sh -c 'of="$1"; dd if=/dev/null of="$1"' _ ${SUB}`, `sh -c 'for f; do cp x "$f"; done' _ ${SUB}`,
    `sh -c 'cp x "$1"; true' _ ${SUB}`, `sh -c '${FP}"$1"; true' _ ${MAIN}`, `sh -c 'git "$@"' _ ${P}`, `sh -c 'git "$1" --force origin ${MAIN}' _ ${P.split(' ')[0]}`, `bash -e -o pipefail -c 'true; "$@"' _ ${PUSH}`];
  scanned(forms);
  denied([...forms, ...forms.map((f) => `${BOMB}; ${f}`)]);
  assert.equal(denyScan(`sh -c 'echo "$1"; true' _ ${PUSH}`, 'feature'), null, 'a script that only echoes its words');
  assert.equal(denyScan(`sh -c 'cp x "$1"' _ out.txt`, 'feature'), null);
  // a double quote left open after the script, or as it, is read in one pass (a backtrack through each split of its runs took minutes at 30 words),
  // and so is a run of -o words before -c (each reads one way: a value of -o starts with no - or +); fix round 3: a shell with more than 16 option
  // words is denied (fail closed), as the scan reads at most 16 on each side of -c
  const MANY = { decision: 'deny', reason: 'make-it-ship: too many options of a shell for the guard to check this command; run its parts as separate commands' };
  for (const [open, want] of [[`sh -c "${'a'.repeat(100000)}`, null], [`sh -c '$1' _ x "${'a '.repeat(100000)}`, null], [`x; sh ${'-o '.repeat(40)}-c`, MANY], [`x; sh ${'-o x '.repeat(100000)}-c`, MANY]]) {
    run('true', false);
    const s = Date.now();
    assert.deepEqual(denyScan(open, 'feature'), want);
    assert.ok(Date.now() - s < 5000, `${Date.now() - s} ms; 5 s is generous`);
  }
});

// ---- fix round 3 of run 20261211-1105-e734: each class the round 3 reviews found one more spelling of is closed from the shells' documentation (bash's
// "Invoking Bash" and "Shell Parameter Expansion", zsh's zshparam(1) and zshexpn(1), the sh, dash and ksh option syntax). Every guarded word is built from parts
const { denyOnError } = await import('../../scripts/lib/policy.mjs');
const P = PUSH.slice(4), onError = (f) => denyOnError({ tool_name: 'Bash', tool_input: { command: f }, cwd: REPO }, 'feature')?.decision;
/** denied with and without a run, also after a 14-call bomb, by the scan and on the error path */
const everywhere = (forms) => {
  scanned(forms);
  assert.deepEqual(forms.filter((f) => onError(f) !== 'deny'), [], 'each is denied on the error path');
  denied([...forms, ...forms.map((f) => `${BOMB}; ${f}`)]);
};

test('fix round 3, time: the scan reads a bounded number of option words from each shell start, charged before it matches, and looks the text\'s function names up', (t) => {
  const D = `echo ${'$('.repeat(10)}true${')'.repeat(10)}`, S = `sh -c ${'$'}1 _ x; `;
  const forms = { '-/sh x40,000': `x -c y; ${'-/sh '.repeat(40000)}`, '-o sh x40,000': `x -c y; ${'-o sh '.repeat(40000)}`, '+o bash x20,000': `x -c y; ${'+o bash '.repeat(20000)}`,
    '-x/sh x40,000': `x -c y; ${'-x/sh '.repeat(40000)}`, '16,000 names x 16,000 matches': `${Array.from({ length: 16000 }, (_, i) => `x a${i}(){ :; }`).join(' ')}; ${S.repeat(16000)}` };
  const bad = [];
  for (const [k, f] of Object.entries(forms)) {
    let s = Date.now();
    denyScan(f, 'feature');
    t.diagnostic(`${k}: scan ${Date.now() - s} ms`);
    if (Date.now() - s > 5000) bad.push(`scan ${k}: ${Date.now() - s} ms`);
    // quality's form: a nested text that reaches the depth limit is scanned before the force push after it is judged
    for (const activeRun of [true, false]) {
      s = Date.now();
      const r = run(`mis tty send x ${q(`${f}; ${D}`)}; ${PUSH}`, activeRun), ms = Date.now() - s;
      t.diagnostic(`${k}${activeRun ? '' : ' (no run)'}: ${r.decision} ${ms} ms`);
      if (r.decision !== 'deny' || ms > 10000) bad.push(`${activeRun}: ${k} ${r.decision} ${ms} ms`);
    }
  }
  assert.deepEqual(bad, [], 'the scan 5 s and the classification 10 s are generous (035b9ee: 0.25 s in the hook)');
});

test('fix round 3, scan: an sh -c script is found past options on both sides of -c, after a value-taking long option, with a quoted, escaped or path shell name, in env -S and as $\'…\'', () => {
  const g = `'git "$@"' _ ${P}`, BSL = String.fromCharCode(92);
  everywhere([`sh -c -- ${g}`, `sh -c -e ${g}`, `bash -c +e ${g}`, `bash -c -o pipefail ${g}`, `bash -c +o pipefail ${g}`, `zsh -c -x ${g}`, `ksh -c -e -o errexit +x ${g}`,
    `sh -e -c ${g}`, `bash +o pipefail -c ${g}`, `sh -c -- 'cp x "$1"' _ ${SUB}`, `sh -c -- 'echo x > "$1"' _ ${SUB}`, `sh -c -- 'rm -rf "$1"' _ ${STATE}`, `sh -c -- '"$@"' _ ${PUSH}`,
    `f(){ "$@"; }; f sh -c -- ${g}`, `find . -maxdepth 0 -exec sh -c -- '${FP}"$1"' _ ${MAIN} ${E}`,
    `bash --rcfile /dev/null -c ${q(PUSH)}`, `bash --init-file /dev/null -c ${q(PUSH)}`, `bash --rcfile /dev/null -c 'cp x "$1"' _ ${SUB}`, `bash --init-file /dev/null -c ${g}`,
    `bash -O extglob -c ${q(PUSH)}`, `"sh" -c ${g}`, `${BSL}sh -c ${g}`, `s''h -c ${g}`, `"/bin/bash" -c ${g}`, `/bin/"bash" -c ${g}`, `'zsh' -c ${g}`,
    `env -S "sh -c 'git ${BSL}"${BSL}$@${BSL}"' _ ${P}"`, `sh -c $'git "$@"' _ ${P}`, `sh -c $'cp x "$1"' _ ${SUB}`, `sh -c 'git "$@"' _ ${P.slice(0, -4)}$'${MAIN}'`,
    `sh -c 'git "$@"' _ ${P.slice(0, -4)}$'${BSL}x6dain'`, `sh -c '$1' _ $'${PUSH}'`]);
  for (const ok of [`sh -c -- 'echo "$1"' _ ${SUB}`, `"sh" -c 'echo "$@"' _ ${P}`, 'bash --rcfile /dev/null -c ls']) {
    assert.deepEqual(decide(ok), ['allow', 'allow'], ok);
    assert.equal(denyScan(ok, 'feature'), null, ok);
  }
});

test('fix round 3: a positional parameter is read in every spelling bash and zsh give it (${N<op>…}, ${@:N}, zsh\'s argv), as its value with the operator not applied', () => {
  const pe = ['${1:-y}', '${1-y}', '${1:=y}', '${1=y}', '${1:?y}', '${1?y}', '${1:+y}', '${1+y}', '${1#z}', '${1##z}', '${1%z}', '${1%%z}', '${1/z/y}', '${1//z/y}', '${1^}', '${1^^}',
    '${1,}', '${1,,}', '${1@Q}', '${1:0}', '${1:0:99}', '${@:1}', '${@:1:9}', '${*:1}', '${@%z}', '$argv', '${argv}', '$argv[1]', '${argv[1]}', '${argv[@]}', '$argv[1,9]', '${argv[*]}'];
  // in an sh -c script, also in a find's: everywhere
  everywhere([...pe.map((p) => `sh -c 'cp x "${p}"' _ ${SUB}`), `sh -c 'rm -rf "\${1:-y}"' _ ${STATE}`, `sh -c 'git "\${@:1}"' _ ${P}`, `zsh -c 'git $argv' _ ${P}`,
    `sh -c '${FP}"\${1:-x}"' _ ${MAIN}`, `find ${DIR} -exec sh -c 'cp /dev/null "\${1:-x}"' _ {} ${E}`, `find ${DIR} -exec sh -c 'for f; do cp /dev/null "\${f:-x}"; done' _ {} +`,
    `find ${DIR} -exec zsh -c 'cp /dev/null $argv' _ {} +`, `sh -c 'for f in "\${@:1}"; do cp x "$f"; done' _ ${SUB}`,
    // zsh's (and bash 4's) offset 0 starts at $0
    `zsh -c '"\${@:0}"' ${PUSH}`, `zsh -c '\${*:0:9}' ${PUSH}`, `zsh -c 'git "\${@:0}"' ${P}`]);
  // in a function body: classified, with and without a run (the scan reads no function body's positional parameters, as with "$1")
  denied([...pe.map((p) => `f(){ cp x "${p}"; }; f ${SUB}`), `f(){ git "\${@:1}"; }; f ${P}`, `f(){ git $argv; }; f ${P}`, `g(){ cp x $argv[1]; }; g ${SUB}`,
    `g(){ cp x \${argv[1]}; }; g ${SUB}`, `g(){ rm -rf $argv; }; g ${STATE}`, `f(){ ${FP}"\${1:-x}"; }; f ${MAIN}`, `f(){ cd "\${1:-x}"; rm -rf ${MIS}; }; f ${GIT}`]);
  for (const ok of ['sh -c \'echo "${1:-y}"\' _ x', 'f(){ echo $argv; }; f a b', 'sh -c \'cp x "${#1}"\' _ y', 'f(){ cp a "${1:-b}"; }; f out.txt']) {
    assert.deepEqual(decide(ok), ['allow', 'allow'], ok);
    assert.equal(denyScan(ok, 'feature'), null, ok);
  }
});

// ---- fix round 4 of run 20261211-1105-e734: four rounds found one more spelling each, so the classes are closed by over-reading rules, not by lists:
// they only add denies, and they draw on REDO and SCANS. Every guarded word is built from parts
test('fix round 4, time: a run of quotes, backslashes or $\'\\x22\' escapes is read once at a shell start, in the scan and in a nested text', (t) => {
  const BSL = String.fromCharCode(92), D = `echo ${'$('.repeat(10)}true${')'.repeat(10)}`, N = 100000;
  const runs = { 'x100,000 "': `x -c y; ${'"'.repeat(N)}x`, "x100,000 '": `x -c y; ${"'".repeat(N)}x`, 'x100,000 \\': `x -c y; ${BSL.repeat(N)}x`,
    'x100,000 mixed': `x -c y; ${`"'${BSL}`.repeat(N / 2)}x`, 'x100,000 "…"/': `x -c y; ${'"'.repeat(N)}/${'"'.repeat(N)}x`, "$'\\x22' x100,000": `x -c y; $'${`${BSL}x22`.repeat(N)}'x` };
  const bad = [];
  for (const [k, f] of Object.entries(runs)) {
    run('true', false);
    const s = Date.now();
    denyScan(f, 'feature');
    t.diagnostic(`${k}: scan ${Date.now() - s} ms`);
    if (Date.now() - s > 5000) bad.push(`scan ${k}: ${Date.now() - s} ms`);
  }
  // the reviewers' forms: a nested text that reaches the depth limit is scanned before the force push after it is judged
  const inner = q(`${D}; : ${'"'.repeat(8000)}; x -c y`), eq = q(`${D}; : $'${`${BSL}x22`.repeat(4000)}'; x -c y`);
  for (const f of [`mis tty send x ${inner}; ${PUSH}`, `mis autoresearch init --eval ${inner}; ${PUSH}`, `mis wait auto --text ${inner}; ${PUSH}`, `mis tty send x ${eq}; ${PUSH}`]) {
    for (const activeRun of [true, false]) {
      const s = Date.now(), r = run(f, activeRun), ms = Date.now() - s;
      t.diagnostic(`${f.slice(0, 24)}${activeRun ? '' : ' (no run)'}: ${r.decision} ${ms} ms`);
      if (r.decision !== 'deny' || ms > 10000) bad.push(`${activeRun}: ${f.slice(0, 30)} ${r.decision} ${ms} ms`);
    }
  }
  assert.deepEqual(bad, [], 'the scan 5 s and the classification 10 s are generous (035b9ee: 0.15 s in the hook)');
});

test('fix round 4: a word holding the start of a positional parameter in any spelling is also read as every argument and as all of them', () => {
  const D = '$', S = q(PUSH);
  // in an sh -c script, also in a find's: everywhere
  everywhere([`sh -c 'cp x "${D}{1:-${D}{HOME}}"' _ ${SUB}`, `sh -c 'rm -rf "${D}{1:-${D}{TMPDIR}}"' _ ${STATE}`, `sh -c 'git "${D}{@:1:${D}{#}}"' _ ${P}`,
    `zsh -c 'cp x "${D}{argv[${D}{#}]}"' _ ${SUB}`, `zsh -c 'cp x ${D}argv[${D}#]' _ ${SUB}`, `zsh -c 'git ${D}argv[1,${D}#]' _ ${P}`, `zsh -c 'git ${D}@[1,-1]' _ ${P}`,
    ...['@[1,-1]', '@[1]', '1[1,-1]', '~1', '=1', '^1', '(q)1', '(@)argv', 'argv[-1]', '01', '!#'].flatMap((p) => [`zsh -c 'cp x "${D}{${p}}"' _ ${SUB}`, `zsh -c 'cp x ${D}{${p}}' _ ${SUB}`]),
    `bash -c 'cp x "${D}{!#}"' _ y ${SUB}`,
    `sh -c '${FP}"${D}{1:-${D}2}"' _ '' ${MAIN}`, `zsh -c '${FP}"${D}{@[1]}"' _ ${MAIN}`, `zsh -c '${FP}${D}@[1]' _ ${MAIN}`, `zsh -c '${FP}${D}{(Q)1}' _ ${MAIN}`,
    `bash -c '${D}{!#}' _ ${S}`, `bash -c '${D}{!#}' _ x ${S}`, `zsh -c '"${D}{(@)@}"' _ ${PUSH}`,
    `sh -c 'for f; do cp x "${D}{f[0]}"; done' _ ${SUB}`, `find ${DIR} -exec sh -c 'for f; do cp /dev/null "${D}{f[@]}"; done' _ {} +`,
    `find ${DIR} -exec zsh -c 'for f; do cp /dev/null ${D}{f[1,-1]}; done' _ {} +`, `find ${DIR} -exec sh -c 'cp /dev/null "${D}{1:-${D}{x}}"' _ {} ${E}`]);
  denied([`f(){ cp x "${D}{1:-${D}{HOME}}"; }; f ${SUB}`, `f(){ git "${D}{@:1:${D}{#}}"; }; f ${P}`, `f(){ cp x ${D}argv[${D}#]; }; f ${SUB}`, `f(){ cp x "${D}{!#}"; }; f ${SUB}`,
    `f(){ cp x "${D}{01}"; }; f ${SUB}`, `f(){ "${D}{(@)@}"; }; f ${PUSH}`]);
  for (const ok of [`sh -c 'echo "${D}{1:-${D}{HOME}}"' _ x`, `f(){ cp x "${D}{1:-${D}{HOME}}"; }; f out.txt`, `zsh -c 'cp x ${D}argv[${D}#]' _ out.txt`]) {
    assert.deepEqual(decide(ok), ['allow', 'allow'], ok);
    assert.equal(denyScan(ok, 'feature'), null, ok);
  }
});

test('fix round 4: where a script or body shifts, sets or slices its arguments, each argument after the first is also read as a command start', () => {
  const D = '$', S = q(PUSH);
  everywhere([`sh -c '"${D}{@:2}"' _ x ${PUSH}`, `bash -c '"${D}{*:2}"' _ x ${PUSH}`, `sh -c '"${D}{@:2:9}"' _ x ${PUSH}`, `bash -c '"${D}{@: -5}"' _ x y ${PUSH}`,
    `zsh -c '${D}argv[2,-1]' _ x ${PUSH}`, `zsh -c '${D}{argv[2,-1]}' _ x ${PUSH}`, `zsh -c '"${D}{@:2}"' _ x ${PUSH}`, `zsh -c '"${D}{@[2,-1]}"' _ x ${PUSH}`,
    `zsh -c '${D}@[2,-1]' _ x ${PUSH}`, `sh -c 'eval "${D}{@: -1}"' _ x ${S}`, `zsh -c 'eval ${D}argv[-1]' _ x ${S}`, `find . -maxdepth 0 -exec sh -c '"${D}{@:2}"' _ x ${PUSH} {} ${E}`,
    `sh -c 'shift; "${D}@"' _ x ${PUSH}`, `sh -c 'set -- "${D}@"; shift; "${D}@"' _ x ${PUSH}`, `sh -c 'shift; git "${D}@"' _ a ${P}`, `sh -c 'shift; cp x "${D}1"' _ a ${SUB}`,
    `sh -c 'set -- ${SUB}; cp x "${D}1"' _ a`]);
  denied([`f(){ "${D}{@:2}"; }; f x ${PUSH}`, `f(){ "${D}{@:3}"; }; f x y ${PUSH}`, `f(){ ${D}argv[2,-1]; }; f x ${PUSH}`, `f(){ eval "${D}{@:2}"; }; f x ${S}`,
    `f(){ shift; "${D}@"; }; f x ${PUSH}`, `f(){ cd "${D}1" && shift && "${D}@"; }; f . ${PUSH}`, `f(){ shift 2; "${D}@"; }; f x y ${PUSH}`, `f(){ shift; cp x "${D}1"; }; f a ${SUB}`]);
  for (const ok of [`f(){ shift; echo "${D}@"; }; f x ${PUSH}`, `sh -c 'shift; echo "${D}@"' _ x ${PUSH}`, `sh -c '"${D}{@:2}"' _ x ls -la`]) {
    assert.deepEqual(decide(ok), ['allow', 'allow'], ok);
    assert.equal(denyScan(ok, 'feature'), null, ok);
  }
});

test('fix round 4: at a shell start the scan reads its option, -c and script words unquoted, in any quoting', () => {
  const g = `'git "$@"' _ ${P}`, BSL = String.fromCharCode(92), DQ = '"';
  everywhere([`sh "-c" ${g}`, `sh '-c' ${g}`, `sh -${BSL}c ${g}`, `sh $'-c' ${g}`, `sh "-e" -c ${g}`, `sh -c "--" ${g}`, `sh "-c" 'cp x "$1"' _ ${SUB}`,
    `sh -c 'git '${DQ}${BSL}${DQ}${BSL}$@${BSL}${DQ}${DQ} _ ${P}`, `sh -c git${BSL} ${BSL}${DQ}${BSL}$@${BSL}${DQ} _ ${P}`]);
  for (const ok of [`sh "-c" 'echo "$@"' _ ${P}`, `sh '-c' 'git "$@"' _ status`]) {
    assert.deepEqual(decide(ok), ['allow', 'allow'], ok);
    assert.equal(denyScan(ok, 'feature'), null, ok);
  }
});

test('fix round 4: BSD sed\'s -I edits in place, so a find that runs it on the run state overwrites it', () => {
  everywhere([`find ${DIR} -exec sed -I '' 1d {} ${E}`, `find ${DIR} -exec sed -I.bak 1d {} ${E}`, `find ${DIR} -type f -exec sed -I '' 1d {} +`,
    `find ${DIR} -exec sed -n -I '' p {} ${E}`, `find ${DIR} -exec sh -c 'sed -I "" 1d "$1"' _ {} ${E}`]);
  denied([`cd ${GIT} && find ${MIS} -exec sed -I '' 1d {} ${E}`]);
  for (const ok of [`find src -exec sed -I '' 1d {} ${E}`, `find ${DIR} -exec sed -n p {} ${E}`]) {
    assert.deepEqual(decide(ok), ['allow', 'allow'], ok);
    assert.equal(denyScan(ok, 'feature'), null, ok);
  }
});

test('fix round 4: --rcfile and --init-file keep f8e49bd\'s reading (no value), and the script after one with a value is read as this run\'s', () => {
  denied([`bash --rcfile -c ${q(PUSH)}`, `bash --init-file -c ${q(PUSH)}`, `bash --rcfile -c -c ${q(PUSH)}`, `bash --rcfile -c 'cp a ${SUB}'`,
    `bash --rcfile /dev/null -c ${q(PUSH)}`, `bash --init-file /dev/null -c 'cp x "$1"' _ ${SUB}`]);
});

// ---- fix round 5 of run 20261211-1105-e734: the round 5 delta reviews' regressions. Every guarded word is built from parts
test('fix round 5: a function or alias that only this run\'s reading of a script defines (an echoed argument, a late rcfile script, a novel command) leaves 035b9ee\'s functions as they were', () => {
  const g = `g(){ ${FP}"$1"; }; `, G0 = q('g(){ :; }'), rm = `rm -rf ${MIS}`, cdf = `f(){ cd ${GIT}; }; `, back = q('f(){ cd -; }'), D = '$';
  // an argument that holds a definition, read as a script by this run only: the shell only echoes it (or defines it in a child shell)
  denied([`${g}f(){ echo "$1"; }; f ${G0}; g ${MAIN}`, `${g}f(){ sh -c "$1"; }; f ${G0}; g ${MAIN}`, `${g}f(){ printf %s "$1"; }; f ${G0}; g ${MAIN}`,
    `${g}f(){ "$@"; }; f ${G0}; g ${MAIN}`, `${g}f(){ "${D}{@:2}"; }; f x ${G0}; g ${MAIN}`, `${g}f(){ "${D}{1:-x}"; }; f ${G0}; g ${MAIN}`,
    `${g}f(){ shift; "$@"; }; f x ${G0}; g ${MAIN}`, `${g}f(){ x "${D}{@:2}"; }; f x ${G0}; g ${MAIN}`, `${g}f(){ echo "${D}{@:2}"; }; f x ${G0}; g ${MAIN}`,
    `${g}f(){ echo "${D}{1:-x}"; }; f ${G0}; g ${MAIN}`, `${g}f(){ echo "$1"; }; f 'function g { :; }'; g ${MAIN}`, `${g}f(){ echo "$1"; }; f 'alias g=:'; g ${MAIN}`,
    `g(){ cp x "$1"; }; f(){ "${D}{@:2}"; }; f x ${G0}; g ${SUB}`]);
  // a late rcfile script, a novel command's script and a script a function's arguments make: each runs in a child shell
  denied([`${cdf}bash --rcfile x -c ${back} _ /tmp; f; ${rm}`, `${cdf}bash --init-file x -c ${back} _ /tmp; f; ${rm}`, `${cdf}bash --rcfile x -c 'f(){ popd; }'; f; ${rm}`,
    `${cdf}bash --rcfile x -c 'f(){ cd "$1"; }' _ /tmp; f; ${rm}`, `${cdf}bash --rcfile x -c 'f(){ cd ${D}HOME; }'; f; ${rm}`,
    ...['noglob sh', 'nocorrect bash', '- sh', 'coproc sh', 'builtin exec sh'].map((m) => `${cdf}${m} -c ${back}; f; ${rm}`), `${cdf}for x do sh -c ${back}; done; f; ${rm}`,
    `${cdf}g(){ "$@"; }; g sh -c ${back}; f; ${rm}`, `${cdf}g(){ noglob "$@"; }; g sh -c ${back}; f; ${rm}`, `${cdf}g(){ $1; }; g "sh -c ${back}"; f; ${rm}`,
    `${cdf}g(){ "$@"; }; g eval 'sh -c "f(){ cd -; }"'; f; ${rm}`, `${cdf}./g(){ "$@"; }; ./g sh -c ${back}; f; ${rm}`,
    `${cdf}noglob sh -c ${back}; f; mv ${MIS} /tmp/x`, `${cdf}noglob sh -c ${back}; f; find ${MIS} -delete`, `${cdf}noglob sh -c ${back}; f; cp -r x ${MIS}/y`]);
  // 035b9ee's own reading of a script still defines what it defines (an eval runs in this shell)
  denied([`eval 'g(){ ${FP}"$1"; }'; g ${MAIN}`]);
  assert.deepEqual(decide(`f(){ echo "$1"; }; f ${G0}; echo ok`), ['allow', 'allow']);
});

test('fix round 5, time: rules A and B charge each word a reading copies, so a shifting script of many short words is read about as fast as 035b9ee reads it, also as a stored check', (t) => {
  const D = '$', T = `${String.fromCharCode(92)};`, W = ' a'.repeat(450000), K = Array.from({ length: 80 }, (_, i) => `s${i}`).join(' ');
  const forms = { 'shift (879 KB)': `g(){ :; }; sh -c 'shift; g x "$@"${W}' _ ${K}; ${PUSH}`, '${@:2}': `g(){ :; }; sh -c 'g x "${D}{@:2}"${W}' _ ${K}; ${PUSH}`,
    '$argv[2,-1]': `g(){ :; }; zsh -c 'g x ${D}argv[2,-1]${W}' _ ${K}; ${PUSH}`, eval: `sh -c 'shift; eval x "$@"${W}' _ ${K}; ${PUSH}`,
    'find eval': `find . -maxdepth 0 -exec sh -c 'shift; eval x "$@"${W}' _ ${K} {} ${T}; ${PUSH}`, body: `g(){ :; }; f(){ shift; g x "$@"${' a'.repeat(100000)}; }; f ${K}; ${PUSH}` };
  const bad = [];
  for (const [k, f] of Object.entries(forms)) {
    for (const activeRun of [true, false]) {
      const s = Date.now(), r = run(f, activeRun), ms = Date.now() - s;
      t.diagnostic(`${k}${activeRun ? '' : ' (no run)'}: ${r.decision} ${ms} ms`);
      if (r.decision !== 'deny' || ms > 5000) bad.push(`${activeRun}: ${k} ${r.decision} ${ms} ms`);
    }
  }
  // the same form as a stored check: the Bash command is 11 bytes
  const R = realpathSync(mkdtempSync(join(tmpdir(), 'mis-r5-')));
  try {
    spawnSync('git', ['init', '-q'], { cwd: R });
    writeFileSync(join(R, '.make-it-ship.json'), JSON.stringify({ version: 1, checks: { x: { argv: ['sh', '-c', forms['shift (879 KB)']] } } }));
    for (const activeRun of [true, false]) {
      const s = Date.now(), r = classify({ tool_name: 'Bash', tool_input: { command: 'mis check x' }, cwd: R }, { repoRoot: R, activeRun, currentBranch: 'feature' }), ms = Date.now() - s;
      t.diagnostic(`stored${activeRun ? '' : ' (no run)'}: ${r.decision} ${ms} ms`);
      if (r.decision !== 'deny' || ms > 5000) bad.push(`${activeRun}: stored ${r.decision} ${ms} ms`);
    }
  } finally { rmSync(R, { recursive: true, force: true }); }
  assert.deepEqual(bad, [], 'denied; 5 s is generous (035b9ee: about 0.5 s in the hook)');
});

test('fix round 5: a find that runs bash --rcfile f -c \'<a .git write>\' writes .git, as the script after an rcfile value is read in findRuns', () => {
  const T = `${String.fromCharCode(92)};`, rc = (s, o = '--rcfile') => `find . -maxdepth 0 -exec bash ${o} f -c ${q(s)} ${T}`;
  denied([rc(`cp x ${SUB}`), rc(`cp x ${SUB}`, '--init-file'), rc(`mv x ${SUB}`), rc(`tee ${SUB}`), rc(`echo x > ${SUB}`)]);
  assert.deepEqual(decide(rc('cp x y')), ['allow', 'allow']);
});

test('fix round 5: a command only this run reads from a call\'s argument runs in the child shell of the command it came from, so the directory of that shell holds for 035b9ee\'s commands after it', () => {
  const hd = (line) => `f(){ bash <<E\ncd ${GIT}\n${line}\nrm -rf $1\nE\n}; `;
  denied([`${hd('$2')}f ${MIS} 'x y'`, `${hd('eval $2')}f ${MIS} 'x y'`, `${hd('$2')}f ${MIS} 'sh -c :'`, `${hd('$2')}f ${MIS} 'cd /tmp'`]);
  assert.deepEqual(decide(`${hd('$2')}f build 'x y'`), ['allow', 'allow']);
});

test('fix round 6: rule B also reads a word that selects one parameter after a shift as the one argument from k on', () => {
  denied([`f(){ shift; cp x "$1"; }; f a ${SUB} b`, `sh -c 'shift; cp x "$1"' _ a ${SUB} b`, `f(){ shift 2; cp x "$1"; }; f a b ${SUB} c`, `sh -c 'shift 2; cp x "$1"' _ a b ${SUB} c`]);
  assert.deepEqual(decide('f(){ shift; echo "$1"; }; f a b'), ['allow', 'allow']);
});

test('fix round 6, time: a 900 KB form whose re-reading REDO cannot pay for is denied, quickly, with and without a run', () => {
  const big = `${'echo a; '.repeat(110000)}`;
  const forms = [`f(){ "$@"; }; f eval ${q(big)}; ${PUSH}`, `bash --rcfile x -c ${q(big)}; ${PUSH}`, `f(){ ${big}}; noglob f x; ${PUSH}`];
  for (const f of forms) for (const a of [true, false]) {
    const t = Date.now();
    assert.equal(run(f, a).decision, 'deny');
    assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
  }
});
