// A check script's `mis browse` (MIS_CLI and MIS_CHECK, set by mis check) gets its own daemon beside the session's, and
// mis check stops it before and after the script. Cleanup runs against a stand-in daemon (no Chrome needed); the session
// browser surviving a check runs against the real Chrome where one exists, else that case asserts BLOCKED.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { browserLock, git, makeRepo, mis, MIS, write } from '../helpers.mjs';
import { browseDir } from '../../scripts/lib/browse/client.mjs';
import { findChrome } from '../../scripts/lib/browse/chrome.mjs';
import { validateConfig } from '../../scripts/lib/config.mjs';

const ok = (r) => { assert.equal(r.code, 0, `exit ${r.code}\n${r.err}${r.out}`); return r.json ?? r.out; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const asCheck = (name) => ({ MIS_CLI: MIS, ...(name === undefined ? {} : { MIS_CHECK: name }) });

// Stand-in daemon: answers like daemon.mjs (state.json with pid/port/token, /status, exits on /stop unless argv[4] is
// "stay"), the state written after argv[3] ms (a slow start); its command line is `browse/daemon.mjs <dir>` like the real
// one. It ends by itself after 2 minutes, so a failed test leaves nothing running.
const FAKE = join(mkdtempSync(join(tmpdir(), 'mis-fake-daemon-')), 'browse', 'daemon.mjs');
mkdirSync(dirname(FAKE));
writeFileSync(FAKE, `import { createServer } from 'node:http';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
const dir = process.argv[2];
const server = createServer((req, res) => res.end(JSON.stringify({ ok: true, result: { running: true, pid: process.pid, stateDir: dir } }), () => { if (req.url === '/stop' && process.argv[4] !== 'stay') process.exit(0); }));
server.listen(0, '127.0.0.1', () => setTimeout(() => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + '/state.tmp', JSON.stringify({ pid: process.pid, port: server.address().port, token: 't' }));
  renameSync(dir + '/state.tmp', dir + '/state.json');
}, Number(process.argv[3] ?? 0)));
setTimeout(() => process.exit(0), 120000);
`);
after(() => rmSync(dirname(dirname(FAKE)), { recursive: true, force: true }));
/** Start a process the way mis browse starts a daemon: detached, its launcher gone (so init reaps it, not this test); its pid. */
const detached = (args) => Number(spawnSync(process.execPath, ['-e', `const p = require('node:child_process').spawn(process.execPath, ${JSON.stringify(args)}, { detached: true, stdio: 'ignore' }); p.unref(); console.log(p.pid)`], { encoding: 'utf8' }).stdout);
function startFake(dir) {
  detached([FAKE, dir]);
  for (let i = 0; i < 300 && !existsSync(join(dir, 'state.json')); i++) pause(50);
  return JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).pid;
}
/** A stand-in for a Chrome a daemon started: the owner flag on the given profile (ends by itself after 2 minutes). */
const chromeLike = (profile) => detached(['-e', 'setInterval(() => {}, 1e6); setTimeout(() => process.exit(0), 120000)', '--', '--mis-browse-owner', `--user-data-dir=${profile}`]);
// The check script: reports whether a daemon already ran in its check dir, starts the stand-in there (the state read fails
// if it never comes up) and never stops it; with "hang" it then waits for the check's timeout.
const SCRIPT = `const { execFileSync, spawn } = require('node:child_process'), { existsSync, readFileSync } = require('node:fs');
const st = JSON.parse(execFileSync(process.execPath, [process.env.MIS_CLI, 'browse', 'status'], { encoding: 'utf8' }));
console.log('BEFORE running=' + st.running);
spawn(process.execPath, [${JSON.stringify(FAKE)}, st.stateDir], { detached: true, stdio: 'ignore' }).unref();
for (let i = 0; i < 300 && !existsSync(st.stateDir + '/state.json'); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
console.log('DAEMON pid=' + JSON.parse(readFileSync(st.stateDir + '/state.json', 'utf8')).pid);
if (process.argv[1] === 'hang') setInterval(() => {}, 1e6);`;
// A slow start cut off by the timeout: takes start.lock as the client does (O_EXCL: fails while an orphaned lock is left),
// starts a stand-in that writes its state only after 15 s, and waits for the timeout.
const SLOW = `const dir = process.argv[1], fs = require('node:fs');
fs.mkdirSync(dir, { recursive: true }); fs.closeSync(fs.openSync(dir + '/start.lock', 'wx'));
const p = require('node:child_process').spawn(process.execPath, [${JSON.stringify(FAKE)}, dir, '15000'], { detached: true, stdio: 'ignore' }); p.unref();
console.log('DAEMON pid=' + p.pid);
setInterval(() => {}, 1e6);`;
const daemonPid = (tail) => Number(/DAEMON pid=(\d+)/.exec(tail)?.[1]);

test('with MIS_CLI, mis browse uses <session dir>-check-<MIS_CHECK> (-check without one); a MIS_CHECK that is not a check name is refused', () => {
  const dir = makeRepo(), sd = browseDir(dir, {});
  const stateDir = (env) => ok(mis(dir, ['browse', 'status'], { env })).stateDir;
  assert.equal(stateDir({}), sd);
  assert.equal(stateDir(asCheck()), `${sd}-check`);
  assert.equal(stateDir(asCheck('')), `${sd}-check`, 'an empty MIS_CHECK is no name');
  assert.equal(stateDir(asCheck('qa-web')), `${sd}-check-qa-web`);
  assert.equal(stateDir({ MIS_CHECK: 'qa-web' }), sd, 'MIS_CHECK alone (no MIS_CLI) is not a check script');
  for (const bad of ['../x', 'a/b', '.x', '-x', 'qa-web/.', 'a b']) {
    const r = mis(dir, ['browse', 'goto', 'about:blank'], { env: { ...asCheck(bad), MIS_BROWSER: '/nonexistent/chrome' } });
    assert.notEqual(r.code, 0, bad);
    assert.match(r.err, /MIS_CHECK .* is not a check name/, bad);
  }
  // the rule is the one .make-it-ship.json applies to check names
  for (const name of ['unit', 'qa-web', 'a_b', 'Q1', '../x', 'a/b', '.x', '-x', '_x', 'qa-web/.', 'a b']) {
    const invalid = validateConfig({ version: 1, checks: { [name]: { argv: ['true'] } } }).some((e) => /invalid name/.test(e));
    let refused = false; try { browseDir(dir, asCheck(name)); } catch { refused = true; }
    assert.equal(refused, invalid, name);
  }
  rmSync(dir, { recursive: true, force: true });
});

test('G20 (run 20261126-1302-1a3c): browseDir through an in-repository link of another depth is the real directory\'s; a linked worktree keeps its own dir under the main common dir', () => {
  const dir = makeRepo(), wt = `${dir}-wt`, hash = (top) => createHash('sha256').update(top).digest('hex').slice(0, 12);
  mkdirSync(join(dir, 'a', 'b'), { recursive: true });
  symlinkSync(join('a', 'b'), join(dir, 'lnk')); // git prints ../../.git there, relative to the real a/b: resolved from lnk it names the folder above the repository
  try {
    assert.equal(browseDir(join(dir, 'lnk'), {}), browseDir(join(dir, 'a', 'b'), {}));
    git(dir, 'worktree', 'add', '-q', wt);
    assert.equal(browseDir(wt, {}), join(dir, '.git', 'make-it-ship', 'browse', hash(wt)), 'the main common dir, the worktree top\'s hash');
  } finally { for (const d of [dir, wt]) rmSync(d, { recursive: true, force: true }); }
});

test('mis check stops the check\'s daemon before and after its command, also after a timeout; the session daemon stays', () => {
  const dir = makeRepo({ '.make-it-ship.json': { version: 1, checks: {
    leak: { argv: ['node', '-e', SCRIPT], timeoutSec: 30 }, hang: { argv: ['node', '-e', SCRIPT, 'hang'], timeoutSec: 20 } } } });
  ok(mis(dir, ['start', '--input', 'x']));
  const sd = browseDir(dir, {}), session = startFake(sd);
  try {
    const left = startFake(`${sd}-check-leak`);
    const r = ok(mis(dir, ['check', 'leak']));
    assert.equal(r.status, 'PASS', r.tail);
    assert.match(r.tail, /BEFORE running=false/, 'the daemon an earlier (killed) check left was stopped before the command');
    assert.equal(alive(left), false);
    assert.ok(daemonPid(r.tail), r.tail);
    assert.equal(alive(daemonPid(r.tail)), false, 'the daemon the script never stopped was stopped after it');
    assert.equal(existsSync(join(`${sd}-check-leak`, 'state.json')), false);
    const t = ok(mis(dir, ['check', 'hang']));
    assert.match(t.reason, /timed out/);
    assert.ok(daemonPid(t.tail), t.tail);
    assert.equal(alive(daemonPid(t.tail)), false, 'stopped after a timeout too');
    assert.equal(existsSync(join(`${sd}-check-hang`, 'state.json')), false);
    assert.ok(alive(session), 'the session daemon is untouched');
  } finally {
    try { process.kill(session); } catch { /* gone */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a timeout while the check\'s daemon is still starting: mis check waits for the start, stops the daemon and removes the orphaned start.lock', () => {
  const dir = makeRepo(), slow = `${browseDir(dir, {})}-check-slow`;
  write(dir, { '.make-it-ship.json': { version: 1, checks: { slow: { argv: ['node', '-e', SLOW, slow], timeoutSec: 10 } } } });
  ok(mis(dir, ['start', '--input', 'x']));
  try {
    for (const run of ['first', 'immediate rerun']) { // the rerun takes start.lock like the client: an orphaned lock would refuse it
      const r = ok(mis(dir, ['check', 'slow']));
      assert.match(r.reason ?? '', /timed out/, `${run}: ${r.tail}`);
      assert.ok(daemonPid(r.tail), `${run}: ${r.tail}`);
      assert.equal(alive(daemonPid(r.tail)), false, `${run}: the daemon that was still starting is stopped`);
      assert.equal(existsSync(join(slow, 'start.lock')), false, `${run}: no start.lock left`);
      assert.equal(ok(mis(dir, ['browse', 'status'], { env: asCheck('slow') })).running, false, run);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('stop kills only its own directory\'s daemon and browser: stale pids that now belong to another directory\'s are left running', async () => {
  const { stop } = await import('../../scripts/lib/browse/client.mjs');
  const root = mkdtempSync(join(tmpdir(), 'mis-stale-')), mine = join(root, 'h'), other = `${mine}-check-web`; // h is a prefix of h-check-web
  const daemon = startFake(other);
  const chrome = chromeLike(join(root, 'mis-browse-profile-other')); // the other daemon's Chrome: the owner flag, another profile
  try {
    assert.ok(chrome, 'the Chrome stand-in runs');
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, 'state.json'), JSON.stringify({ pid: daemon, port: 1, token: 'stale', chromePid: chrome, profile: join(root, 'mis-browse-profile-mine') }));
    const t0 = Date.now();
    await stop(mine);
    assert.ok(alive(daemon), 'the other directory\'s daemon still runs');
    assert.ok(alive(chrome), 'the other daemon\'s Chrome still runs');
    assert.ok(Date.now() - t0 < 5000, 'no waiting for processes that are not this directory\'s');
    assert.equal(existsSync(join(mine, 'state.json')), false, 'the stale state is gone');
  } finally {
    for (const p of [daemon, chrome]) try { process.kill(p); } catch { /* gone */ }
    rmSync(root, { recursive: true, force: true });
  }
});

test('stop waits for a daemon it had to kill: when it returns the pid is gone, also while this process is the daemon\'s parent', async () => {
  const { stop } = await import('../../scripts/lib/browse/client.mjs');
  const root = mkdtempSync(join(tmpdir(), 'mis-kill-')), dir = join(root, 'h');
  // this process's own child, not detached: killed, it stays a zombie until this process reaps it, which takes an event-loop turn
  const pid = spawn(process.execPath, [FAKE, dir, '0', 'stay'], { stdio: 'ignore' }).pid;
  try {
    for (let i = 0; i < 300 && !existsSync(join(dir, 'state.json')); i++) pause(50);
    assert.ok(existsSync(join(dir, 'state.json')), 'the stand-in started');
    await stop(dir); // it answers /stop but keeps running: stop() waits its 10 s, then kills it
    assert.equal(alive(pid), false, 'the daemon stop() killed is gone when stop() returns');
  } finally {
    try { process.kill(pid); } catch { /* gone */ }
    rmSync(root, { recursive: true, force: true });
  }
});

test('stop reaches a connected Chrome (recorded as chromeProfile, its own user-data-dir) and never deletes that profile', async () => {
  const { stop } = await import('../../scripts/lib/browse/client.mjs');
  const root = mkdtempSync(join(tmpdir(), 'mis-connect-')), dir = join(root, 'h'), connected = join(root, 'Chrome Profile');
  mkdirSync(connected); writeFileSync(join(connected, 'Cookies'), 'keep');
  const chrome = chromeLike(connected);
  try {
    mkdirSync(dir);
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ pid: 2 ** 22 + 9, port: 1, token: 'stale', chromePid: chrome, profile: join(root, 'mis-browse-profile-tmp'), chromeProfile: connected }));
    await stop(dir); // a crashed daemon's leftovers: only its connected Chrome still runs
    assert.equal(alive(chrome), false, 'the connected Chrome is killed');
    assert.ok(existsSync(join(connected, 'Cookies')), 'the connected profile is never deleted');
  } finally {
    try { process.kill(chrome); } catch { /* gone */ }
    rmSync(root, { recursive: true, force: true });
  }
});

test('stopCheck removes only the start.lock it saw: one another client made during the stop stays', async () => {
  const { stopCheck } = await import('../../scripts/lib/browse/client.mjs');
  const root = mkdtempSync(join(tmpdir(), 'mis-lock-')), dir = join(root, 'h-check-x'), lock = join(dir, 'start.lock');
  const pid = startFake(dir);
  try {
    const old = new Date(Date.now() - 10000);
    writeFileSync(lock, ''); utimesSync(lock, old, old);
    setImmediate(() => { rmSync(lock); writeFileSync(lock, 'new'); }); // runs while stop() waits for the daemon's answer
    await stopCheck(dir);
    assert.equal(alive(pid), false, 'the daemon is stopped');
    assert.ok(existsSync(lock), 'the lock another client made meanwhile stays');
    assert.equal(readFileSync(lock, 'utf8'), 'new');
  } finally {
    try { process.kill(pid); } catch { /* gone */ }
    rmSync(root, { recursive: true, force: true });
  }
});

test('real Chrome: check-side goto and stop leave the session browser answering, two checks get two daemons, and a check that never stops its browser leaves none', async () => {
  const WEB = `const { execFileSync } = require('node:child_process');
const b = (...a) => execFileSync(process.execPath, [process.env.MIS_CLI, 'browse', ...a], { encoding: 'utf8' });
b('goto', 'page.html');
console.log('DAEMON pid=' + JSON.parse(b('status')).pid);`;
  const dir = makeRepo({ 'page.html': '<title>P</title><p>x</p>', '.make-it-ship.json': { version: 1, checks: { web: { argv: ['node', '-e', WEB] } } } });
  const ENV = { MIS_BROWSE_IDLE_MS: '180000', MIS_BROWSE_HEADLESS_ONLY: '1' };
  const b = (env, ...a) => mis(dir, ['browse', ...a], { env: { ...ENV, ...env } });
  if (!findChrome()) {
    for (const env of [{}, asCheck('a')]) assert.match(b(env, 'goto', 'page.html').err, /BLOCKED: no Chrome, Chromium or Edge/);
    return;
  }
  const unlock = await browserLock();
  try {
    ok(b({}, 'goto', 'page.html'));
    const session = ok(b({}, 'status'));
    const st = JSON.parse(readFileSync(join(session.stateDir, 'state.json'), 'utf8'));
    assert.equal(st.chromeProfile, st.profile, 'the state names the profile Chrome runs on (the temp one when not connected)');
    ok(b(asCheck('a'), 'goto', 'page.html')); ok(b(asCheck('b'), 'goto', 'page.html'));
    const [a, c] = [ok(b(asCheck('a'), 'status')), ok(b(asCheck('b'), 'status'))];
    assert.equal(a.stateDir, `${session.stateDir}-check-a`);
    assert.equal(new Set([session.pid, a.pid, c.pid]).size, 3, 'session, check a and check b: three daemons');
    ok(b(asCheck('a'), 'stop'));
    assert.equal(alive(a.pid), false);
    assert.equal(ok(b(asCheck('b'), 'status')).pid, c.pid, 'stopping check a left check b');
    ok(b(asCheck('b'), 'stop'));
    const s = ok(b({}, 'status'));
    assert.equal(s.pid, session.pid, 'the session daemon still answers');
    assert.match(s.url, /page\.html$/);
    ok(mis(dir, ['start', '--input', 'x'], { env: ENV }));
    const r = ok(mis(dir, ['check', 'web'], { env: ENV }));
    assert.equal(r.status, 'PASS', r.tail);
    assert.ok(daemonPid(r.tail), r.tail);
    assert.equal(alive(daemonPid(r.tail)), false, 'mis check stopped the browser its script left');
    assert.equal(ok(b({}, 'status')).pid, session.pid);
  } finally {
    for (const env of [{}, asCheck('a'), asCheck('b'), asCheck('web')]) b(env, 'stop');
    unlock();
    rmSync(dir, { recursive: true, force: true });
  }
});
