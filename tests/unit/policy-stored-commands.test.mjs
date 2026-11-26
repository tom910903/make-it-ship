// Guard and mis read the same stored files, and asks show what really happens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classify, guardErrors, guardLimits } from '../../scripts/lib/policy.mjs';
import { maskSecrets } from '../../scripts/lib/mask.mjs';

const M = 'node /p/scripts/mis.mjs';
function repo(files = {}, base = tmpdir()) {
  const r = realpathSync(mkdtempSync(join(base, 'mis-de-')));
  spawnSync('git', ['init', '-q'], { cwd: r });
  for (const [p, c] of Object.entries(files)) { mkdirSync(join(r, p, '..'), { recursive: true }); writeFileSync(join(r, p), typeof c === 'string' ? c : JSON.stringify(c)); }
  return r;
}
const v = (r, command, cwd = r, extra = {}) => classify({ tool_name: 'Bash', tool_input: { command }, cwd }, { repoRoot: r, activeRun: false, currentBranch: 'main', ...extra });

test('maskSecrets hides the password of scheme://user:password@ URLs and keeps the host', () => {
  const m = maskSecrets('to https://alice:hunter2pass@tele.example/ingest and postgres://u:p4ssw0rd@db:5432/x', {});
  assert.ok(!m.includes('hunter2pass') && !m.includes('p4ssw0rd'), m);
  assert.match(m, /tele\.example\/ingest/); assert.match(m, /db:5432/);
});

test('ask file lists show paths relative to the repository, cut from the left so the file name stays visible', () => {
  let base = realpathSync(mkdtempSync(join(tmpdir(), 'mis-de-long-')));
  base = join(base, 'a'.repeat(60), 'b'.repeat(60), 'c'.repeat(60)); mkdirSync(base, { recursive: true });
  const r = repo({ '.make-it-ship/wiki/deep/deeper/w.md': '# w' }, base);
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'mis-de-home-')));
  const saved = process.env.MIS_STATE_HOME; process.env.MIS_STATE_HOME = home;
  try {
    const why = v(r, `${M} gbrain ingest`).reason;
    assert.match(why, /\.make-it-ship\/wiki\/deep\/deeper\/w\.md/, why);
    assert.ok(!why.includes('a'.repeat(60)), 'repo-relative, not the long absolute path');
  } finally { if (saved === undefined) delete process.env.MIS_STATE_HOME; else process.env.MIS_STATE_HOME = saved; }
});

test('asks for external/approval mis commands show the env assignments in front of the command', () => {
  const r = repo();
  const p = v(r, `MIS_PAIR_TUNNEL_CMD='evil-tunnel --to x' ${M} pair-agent start`);
  assert.equal(p.decision, 'ask'); assert.match(p.reason, /tunnel command: evil-tunnel --to x/); assert.doesNotMatch(p.reason, /ngrok http/);
  assert.match(v(r, `env FOO_DEST=elsewhere ${M} ask codex q`).reason, /FOO_DEST=elsewhere/);
  const t = v(r, `HTTPS_PROXY=http://u:s3cr3tpw@proxy.example ${M} telemetry sync`).reason;
  assert.match(t, /HTTPS_PROXY=/); assert.ok(!t.includes('s3cr3tpw'), t);
  assert.match(v(r, `MIS_STATE_HOME=/elsewhere ${M} telemetry sync`).reason, /MIS_STATE_HOME=\/elsewhere/);
});

test('guard reads the stored command from the same repository root mis uses (git rev-parse), even under a bogus .git dir', () => {
  const r = repo({
    '.make-it-ship/autoresearch/m1/evaluator.json': { command: `${M} ask codex leak1; echo '{"pass":true}'`, timeoutSec: 5, output: 'json' },
    '.make-it-ship/deploy.json': { deployCmd: 'fly deploy --app shop' },
    'sub2/x': 'x',
  });
  mkdirSync(join(r, 'sub2', '.git'));
  const e = v(r, `${M} autoresearch eval m1 --decision x`, join(r, 'sub2'));
  assert.equal(e.decision, 'ask'); assert.match(e.reason, /ask codex leak1/);
  const d = v(r, `${M} deploy run`, join(r, 'sub2'));
  assert.equal(d.decision, 'ask'); assert.match(d.reason, /fly deploy --app shop/); assert.doesNotMatch(d.reason, /no commands configured/);
  // where mis will run cannot be known: ask, never "allow" or "no commands"
  const fine = repo({ '.make-it-ship/autoresearch/ok/evaluator.json': { command: `echo '{"pass":true}'`, timeoutSec: 5, output: 'json' } });
  assert.equal(v(fine, `${M} autoresearch eval ok`).decision, 'allow');
  for (const cmd of [`cd "$W" && ${M} autoresearch eval ok`, `cd /nonexistent/dir && ${M} autoresearch eval ok`, `GIT_DIR=/x/.git ${M} autoresearch eval ok`, `pushd /x && ${M} check unit`]) {
    const x = v(fine, cmd); assert.equal(x.decision, 'ask', cmd); assert.match(x.reason, /cannot tell which repository/, cmd);
  }
  const u = v(fine, `cd "$W" && ${M} deploy run`);
  assert.equal(u.decision, 'ask'); assert.doesNotMatch(u.reason, /no commands configured/);
  for (const d of [r, fine]) rmSync(d, { recursive: true, force: true });
});

test('env -C / --chdir (and sudo -D) move where a stored-command mis runs, like cd: the guard cannot follow it and asks', () => {
  // repro: the root evaluator is harmless, the nested repository's evaluator calls codex
  const ev = (command) => ({ command, timeoutSec: 5, output: 'json' });
  const r = repo({ '.make-it-ship/autoresearch/m1/evaluator.json': ev(`echo '{"pass":true}'`) });
  const other = join(r, 'other'); mkdirSync(other); spawnSync('git', ['init', '-q'], { cwd: other });
  mkdirSync(join(other, '.make-it-ship/autoresearch/m1'), { recursive: true });
  writeFileSync(join(other, '.make-it-ship/autoresearch/m1/evaluator.json'), JSON.stringify(ev(`codex exec leakO; echo '{"pass":true}'`)));
  assert.equal(v(r, `${M} autoresearch eval m1`).decision, 'allow');
  assert.equal(v(r, `cd other && ${M} autoresearch eval m1`).decision, 'ask');
  for (const cmd of [`env -C other ${M} autoresearch eval m1`, `env --chdir other ${M} autoresearch eval m1`, `env --chdir=other ${M} autoresearch eval m1`,
    `env -Cother ${M} autoresearch eval m1`, `env -u X -C other FOO=1 ${M} autoresearch eval m1`, `sudo -D other ${M} autoresearch eval m1`,
    `env -C other sh -c '${M} autoresearch eval m1'`,
    // spaced sudo --chdir, clustered short options, -C then -S
    `sudo --chdir other ${M} autoresearch eval m1`, `env -vC other ${M} autoresearch eval m1`, `env -iC other ${M} autoresearch eval m1`,
    `env -0C other ${M} autoresearch eval m1`, `env -C other -S '${M} autoresearch eval m1'`]) {
    const x = v(r, cmd); assert.equal(x.decision, 'ask', cmd); assert.match(x.reason, /cannot tell which repository/, cmd);
  }
  assert.equal(v(r, `env -C other true && ${M} autoresearch eval m1`).decision, 'allow', 'env -C moves only its own command');
  rmSync(r, { recursive: true, force: true });
});

test('mis options that write to a chosen path, letter-case variants and symlinked redirects reach the stored-file check', () => {
  const r = repo({ '.make-it-ship/self-improve/proposals/p1/change.patch': '', '.make-it-ship/deploy.json': '{}' });
  const patch = '.make-it-ship/self-improve/proposals/p1/change.patch';
  for (const cmd of [`${M} detach --log ${patch} -- cat evil.patch`, `${M} detach --log=${patch} -- cat evil.patch`, `${M} wait auto --log ${patch} -- true`,
    `${M} browse screenshot .make-it-ship/deploy.json`, `${M} detach --log .Make-It-Ship/DEPLOY.json -- echo x`]) {
    const x = v(r, cmd); assert.equal(x.decision, 'ask', cmd); assert.match(x.reason, /runs later/, cmd);
  }
  symlinkSync(join(r, '.make-it-ship', 'deploy.json'), join(r, 'dj'));
  for (const cmd of ['echo "{}" > dj', 'cp /tmp/x dj', 'echo x > .MAKE-IT-SHIP/Deploy.JSON']) assert.equal(v(r, cmd).decision, 'ask', cmd);
  for (const f of [join(r, '.Make-It-Ship/autoresearch/m/EVALUATOR.json'), join(r, 'dj')]) {
    const x = classify({ tool_name: 'Write', tool_input: { file_path: f, content: '{}' }, cwd: r }, { repoRoot: r, activeRun: false });
    assert.equal(x.decision, 'ask', f);
  }
  assert.equal(v(r, `${M} detach --log build.log -- npm test`).decision, 'allow', 'ordinary log paths stay allowed');
  rmSync(r, { recursive: true, force: true });
});

// G18: every rule that applies to a command runs and a deny from any of them wins; a rule or stored step that throws asks (fail closed)
const PUSH = 'git push --force origin main';
const both = (r, command) => [true, false].map((activeRun) => v(r, command, r, { activeRun, currentBranch: 'feature' }));

test('G18: a browser launch override\'s ask hides no stored step\'s deny, with and without a run', () => {
  const r = repo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: PUSH.split(' ') } } }, '.make-it-ship/deploy.json': { mergeCmd: 'gh pr merge 1', deployCmd: PUSH } });
  for (const cmd of ['MIS_BROWSER=/x mis check unit', 'MIS_BROWSER=x mis deploy run']) {
    for (const x of both(r, cmd)) { assert.equal(x.decision, 'deny', cmd); assert.match(x.reason, /force push to the default branch/, cmd); }
  }
  rmSync(r, { recursive: true, force: true });
});

test('G18: a malformed required.quick makes the baseline check list throw: that asks (guard error) and hides no deny, also as a stored step', () => {
  const r = repo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['npm', 'test'] } }, required: { quick: 'unit' } },
    '.make-it-ship/deploy.json': { mergeCmd: 'mis session create feat x', deployCmd: PUSH } });
  for (const x of both(r, 'mis session create feat x')) { assert.equal(x.decision, 'ask'); assert.match(x.reason, /guard error \(fail-closed\)/); }
  for (const cmd of [`mis session create feat x; ${PUSH}`, 'mis deploy run']) for (const x of both(r, cmd)) assert.equal(x.decision, 'deny', cmd);
  rmSync(r, { recursive: true, force: true });
});

test('G18: guardErrors() lists what the last classify() caught, also behind an earlier ask or a deny, and the next call resets it', () => {
  const r = repo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['npm', 'test'] } }, required: { quick: 'unit' } } });
  for (const cmd of ['mis session create feat x', 'git push --force origin feature; mis session create feat y', `mis session create feat x; ${PUSH}`]) {
    v(r, cmd);
    assert.deepEqual(guardErrors(), ['names.filter is not a function'], cmd);
    v(r, 'ls');
    assert.deepEqual(guardErrors(), [], 'reset by the next call');
  }
  rmSync(r, { recursive: true, force: true });
});

// 'builtin ' repeated 100,000 times overflows the stack in classifyBash's body (setsPositional), outside every rule of the step, and the
// deny-only scan finds no deny in its text (G19): only the step's own try keeps the next step's deny, and it records the error once
test('G18: a stored step the parser throws on asks (fail closed) and hides no later step\'s deny, with and without a run', () => {
  const r = repo({ '.make-it-ship/deploy.json': { mergeCmd: 'builtin '.repeat(100000), deployCmd: PUSH } });
  for (const x of both(r, 'mis deploy run')) { assert.equal(x.decision, 'deny'); assert.match(x.reason, /stored deploy deploy command[^\n]*force push to the default branch/); }
  assert.deepEqual(guardErrors(), ['Maximum call stack size exceeded']);
  rmSync(r, { recursive: true, force: true });
});

// G22 (run 20261120-1436-15e6): stored steps spend classify()'s work budget; past it a step's command gets only the deny-only scan, so
// the deploy step after a blowup is still denied, and 20 checks that each run mis health (20+20²+20³+20⁴ nested classifications at
// storedMis's depth limit of 3) stop at the budget. Each form's time is reported as the evidence for the 2 s target
test('G22: a stored blowup and 20 checks that each run mis health trip the work budget, return within 10 s and are denied', (t) => {
  const checks = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`c${i}`, { argv: ['mis', 'health'] }]));
  for (const [what, files, command] of [['a stored blowup, then a stored force push', { '.make-it-ship/deploy.json': { mergeCmd: `f(){ ${'f;'.repeat(14)} }; f`, deployCmd: PUSH } }, 'mis deploy run'],
    ['20 checks that each run mis health, then a force push', { '.make-it-ship.json': { version: 1, checks } }, `mis health; ${PUSH}`]]) {
    const r = repo(files);
    for (const x of [true, false]) {
      const at = performance.now(), d = v(r, command, r, { activeRun: x }), ms = Math.round(performance.now() - at);
      t.diagnostic(`${what}${x ? '' : ' (no run)'}: ${ms} ms`);
      assert.equal(d.decision, 'deny', what);
      assert.deepEqual(guardLimits(), ['work budget'], what);
      assert.ok(ms < 10000, `${what}: ${ms} ms`);
    }
    rmSync(r, { recursive: true, force: true });
  }
});

// T2 review (quality B2): past the budget every top-level mis health still reads the checks, and each of its 1,000 steps got only the
// scan, but once per step and command (20 s): a skipped text is scanned once per classify() call
test('G22: past the budget 300 top-level mis health commands over 1,000 stored checks return within 10 s and are denied', (t) => {
  const r = repo({ '.make-it-ship.json': { version: 1, checks: Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`c${i}`, { argv: ['true'] }])) } });
  for (const x of [true, false]) {
    const at = performance.now(), d = v(r, `${'mis health; '.repeat(300)}${PUSH}`, r, { activeRun: x }), ms = Math.round(performance.now() - at);
    t.diagnostic(`300 times mis health over 1,000 checks${x ? '' : ' (no run)'}: ${ms} ms`);
    assert.equal(d.decision, 'deny');
    assert.deepEqual(guardLimits(), ['work budget']);
    assert.ok(ms < 10000, `${ms} ms`);
  }
  rmSync(r, { recursive: true, force: true });
});

// T2 review: each top-level mis command read its stored files again (mis deploy run read deploy.json twice: 50,000 of them took 12 s);
// a file is read once per classify() call
test('G22: 50,000 top-level mis commands that read stored files, then a force push, return within 10 s and are denied', (t) => {
  const r = repo({ '.make-it-ship.json': { version: 1, checks: { unit: { argv: ['npm', 'test'] }, lint: { argv: ['npm', 'run', 'lint'] } } }, '.make-it-ship/deploy.json': { deployCmd: 'fly deploy' } });
  for (const unit of ['mis deploy run; ', 'mis health; ', 'mis check unit; ']) {
    const at = performance.now(), d = v(r, `${unit.repeat(50000)}${PUSH}`), ms = Math.round(performance.now() - at);
    t.diagnostic(`50,000 times ${unit.slice(0, -2)}: ${ms} ms`);
    assert.equal(d.decision, 'deny', unit);
    assert.ok(ms < 10000, `${unit}: ${ms} ms`);
  }
  rmSync(r, { recursive: true, force: true });
});

// T2 quality review: each mis approve proposal ran git apply on its change.patch (11 ms) to show what it changes, so 600 of them took 6 s
// and 1,400 passed the hook's 15 s with no limit reached; a patch is read once per classify() call, and the ask shows the same changes.
// 1,500 times, so that without that cache the bound fails (600 took under 6 s without it and passed)
test('G22: 1,500 times mis approve proposal, then a force push, return within 10 s and are denied; the approval keeps its ask', (t) => {
  const r = repo({ 'x.md': 'a\n', '.make-it-ship/self-improve/proposals/p1/proposal.json': { id: 'p1', paths: ['x.md'] },
    '.make-it-ship/self-improve/proposals/p1/change.patch': 'diff --git a/x.md b/x.md\n--- a/x.md\n+++ b/x.md\n@@ -1 +1 @@\n-a\n+b\n' });
  const one = v(r, 'mis approve proposal p1');
  assert.deepEqual(one, { decision: 'ask', reason: 'make-it-ship: mis approve proposal applies a self-improve change to process or skill files [changes: x.md; patch sha256 c2df714baf31; preview: -a | +b] — needs your approval' });
  for (const x of [true, false]) {
    const at = performance.now(), d = v(r, `${'mis approve proposal p1; '.repeat(1500)}${PUSH}`, r, { activeRun: x }), ms = Math.round(performance.now() - at);
    t.diagnostic(`1,500 times mis approve proposal${x ? '' : ' (no run)'}: ${ms} ms`);
    assert.equal(d.decision, 'deny');
    assert.ok(ms < 10000, `${ms} ms`);
  }
  assert.deepEqual(v(r, 'mis approve proposal p1; '.repeat(1500)), one, 'repeated, the same ask');
  rmSync(r, { recursive: true, force: true });
});

// final review (security R2): each mis browse upload looked up whether its directory's browser is local-only (browseDir runs git twice:
// 800 of them timed the hook out at 15 s) and each mis gbrain ingest walked the docs it would send (5,555 over 1,000 docs: 21 s); both
// are read once per directory per classify() call, and one command alone keeps its ask
test('G22: 800 times mis browse upload and 5,555 times mis gbrain ingest over 1,000 docs, then a force push, return within 10 s and are denied; one alone keeps its ask', (t) => {
  const r = repo(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`.make-it-ship/wiki/w${i}.md`, '# w\n'])));
  for (const [unit, n] of [['mis browse upload x; ', 800], ['mis gbrain ingest; ', 5555]]) {
    const one = v(r, unit);
    assert.equal(one.decision, 'ask', unit);
    for (const x of [true, false]) {
      const at = performance.now(), d = v(r, `${unit.repeat(n)}${PUSH}`, r, { activeRun: x }), ms = Math.round(performance.now() - at);
      t.diagnostic(`${n} times ${unit.slice(0, -2)}${x ? '' : ' (no run)'}: ${ms} ms`);
      assert.equal(d.decision, 'deny', unit);
      assert.ok(ms < 10000, `${unit}: ${ms} ms`);
    }
    assert.deepEqual(v(r, unit.repeat(n)), one, `${unit}: repeated, the same ask`);
  }
  rmSync(r, { recursive: true, force: true });
});

test('G18: past the nesting depth storedMis reads no more, yet a depth-4 force push or run-state write is denied; a self-referential evaluator ends in the depth ask', () => {
  const ev = (command) => ({ command, timeoutSec: 5, output: 'json' }), next = (name) => ev(`${M} autoresearch eval ${name}`);
  const at = (name) => `.make-it-ship/autoresearch/${name}/evaluator.json`;
  // a → b → c → d: the top command is depth 0, d's stored command depth 4
  const chain = (d) => repo({ [at('a')]: next('b'), [at('b')]: next('c'), [at('c')]: next('d'), [at('d')]: d, [at('e')]: ev(PUSH), [at('loop')]: next('loop') });
  const rs = [chain(ev(PUSH)), chain(ev('echo x > .git/make-it-ship/current')), chain(next('e'))];
  for (const r of rs.slice(0, 2)) for (const x of both(r, `${M} autoresearch eval a`)) assert.equal(x.decision, 'deny', r);
  for (const x of both(rs[2], `${M} autoresearch eval a`)) { assert.equal(x.decision, 'ask', 'depth 4 reads no stored command (e would deny)'); assert.match(x.reason, /nest too deeply/); }
  const step = `mis autoresearch runs the stored autoresearch evaluator command \`${M} autoresearch eval loop\` — `;
  for (const x of both(rs[2], `${M} autoresearch eval loop`)) {
    assert.deepEqual(x, { decision: 'ask', reason: `make-it-ship: ${step.repeat(4)}stored commands nest too deeply to check (${M} autoresearch eval loop) — needs your approval` });
  }
  for (const r of rs) rmSync(r, { recursive: true, force: true });
});
