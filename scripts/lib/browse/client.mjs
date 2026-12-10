// CLI side of the built-in browser: find or start the workspace daemon and send it commands over HTTP.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeDir } from '../home.mjs';
import { CHECK_NAME } from '../config.mjs';
import { stateRootOr } from '../state.mjs';
import { findChrome, chromeArgs, NO_CHROME, OWNER_MARK } from './chrome.mjs';

const DAEMON = fileURLToPath(new URL('./daemon.mjs', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** <git-common-dir>/make-it-ship/browse/<worktree hash>: one daemon per worktree; outside a repo, one per user.
 *  A check script (MIS_CLI, MIS_CHECK set by mis check) gets its own beside it, <dir>-check-<name>: never the session's
 *  cookies, tabs or daemon. Pass env {} for the session's dir. */
export function browseDir(cwd, env = process.env) {
  // O1 (run 20261207-1645-6974): Before, this read the common dir itself, so another repository's (a commondir or .git file pointing there)
  // held this worktree's browser: uninstall and mis browse stop deleted its state there, an upload's local-only lookup read it; now
  // stateRoot's check throws there, outside the catch below (B2: no per-user fallback then)
  const sr = stateRootOr(cwd, null);
  let dir = join(homeDir(), 'browse');
  if (sr) {
    try {
      const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      dir = join(sr, 'browse', createHash('sha256').update(top).digest('hex').slice(0, 12));
    } catch { /* no work tree (a bare repository): one per user, as outside a repository */ }
  }
  if (!env.MIS_CLI) return dir;
  const name = env.MIS_CHECK;
  // the check-name rule of .make-it-ship.json: the name becomes part of a path
  if (name && !CHECK_NAME.test(name)) throw new Error(`MIS_CHECK ${JSON.stringify(name)} is not a check name (letters, digits, _ and -)`);
  return `${dir}-check${name ? `-${name}` : ''}`;
}

const readState = (dir) => { try { return JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')); } catch { return null; } };
const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// Only kill a recorded pid if it is still this directory's process (pids get reused, and other worktrees and checks run
// daemons of their own): every mark must be in its command line, followed by a space or the end.
function ours(pid, ...marks) {
  try {
    const cmd = `${execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()} `;
    return marks.every((m) => cmd.includes(`${m} `));
  } catch { return false; }
}
/** true when it sent the SIGKILL */
const kill = (pid, ...marks) => { try { return alive(pid) && ours(pid, ...marks) && process.kill(pid, 'SIGKILL'); } catch { return false; /* gone */ } };
// a daemon runs `daemon.mjs <its dir>`; a browser carries CHROME_MARK (we started it) and the profile it runs on (chromeProfile:
// the connect profile when connected). PROFILE_MARK: delete only our temp profiles (s.profile, never a connect --profile-dir)
const DAEMON_MARK = 'browse/daemon.mjs', CHROME_MARK = OWNER_MARK, PROFILE_MARK = 'mis-browse-profile-';
const daemonOf = (dir) => `${DAEMON_MARK} ${dir}`, chromeOf = (s) => [CHROME_MARK, `--user-data-dir=${s.chromeProfile ?? s.profile}`];

async function request(s, path, body, timeoutMs) {
  const r = await fetch(`http://127.0.0.1:${s.port}${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(timeoutMs),
  });
  return r.json();
}
async function live(s) {
  if (!s || !alive(s.pid)) return false;
  try { return (await request(s, '/ping', {}, 3000)).ok === true; } catch { return false; }
}

async function waitForDaemon(dir, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const s = readState(dir);
    if (await live(s)) return s;
    await sleep(100);
  }
  let tail = '';
  try { tail = readFileSync(join(dir, 'daemon.log'), 'utf8').trim().split('\n').slice(-5).join('\n'); } catch { /* no log */ }
  throw new Error(`browser daemon did not start within ${ms / 1000}s${tail ? `:\n${tail}` : ''}`);
}

/** The workspace daemon, started if none runs (`localOnly`: the local-only browser; a running daemon keeps its mode). */
export async function ensureDaemon(dir, { localOnly = false } = {}) {
  const s = readState(dir);
  if (await live(s)) return s;
  const exe = findChrome();
  if (!exe) throw new Error(NO_CHROME);
  chromeArgs(process.env.MIS_BROWSE_CHROME_ARGS); // refuse risky flags here, with a clear message, before starting the daemon
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, 'start.lock');
  let fd;
  try { fd = openSync(lock, 'wx'); } catch {
    let age = 0;
    try { age = Date.now() - statSync(lock).mtimeMs; } catch { return ensureDaemon(dir, { localOnly }); }
    if (age > 40000) { rmSync(lock, { force: true }); return ensureDaemon(dir, { localOnly }); }
    return waitForDaemon(dir, 40000); // another call is starting it
  }
  try {
    const old = readState(dir);
    if (await live(old)) return old;
    if (old) { // crashed daemon leftovers: its orphaned browser and temp profile
      kill(old.pid, daemonOf(dir)); kill(old.chromePid, ...chromeOf(old));
      for (let i = 0; i < 30 && alive(old.chromePid); i++) await sleep(100);
      if (old.profile?.includes(PROFILE_MARK)) rmSync(old.profile, { recursive: true, force: true });
      rmSync(join(dir, 'state.json'), { force: true });
    }
    const logFd = openSync(join(dir, 'daemon.log'), 'a');
    // detached with file stdio: a pipe would keep the caller (e.g. spawnSync) waiting for the daemon to exit
    spawn(process.execPath, [DAEMON, dir, ...(localOnly ? ['--local-only'] : [])], { detached: true, stdio: ['ignore', logFd, logFd], env: { ...process.env, MIS_BROWSER_EXE: exe } }).unref();
    closeSync(logFd);
    return await waitForDaemon(dir, 90000); // longer than the 60 s Chrome start bound
  } finally { closeSync(fd); rmSync(lock, { force: true }); }
}

export async function send(dir, body) {
  const s = await ensureDaemon(dir);
  const r = await request(s, '/command', body, 10 * 60 * 1000);
  if (!r.ok) throw new Error(r.error);
  return r.result;
}

export async function status(dir) {
  const s = readState(dir);
  if (!(await live(s))) return { running: false, stateDir: dir };
  return (await request(s, '/status', {}, 5000)).result;
}

export async function stop(dir) {
  const s = readState(dir);
  if (!s) return { stopped: false, reason: 'not running' };
  // wait for only this directory's daemon (it answered, or its command line says so) and browser: a stale state's pids may be another's
  const up = await live(s), daemon = up || ours(s.pid, daemonOf(dir)), chrome = ours(s.chromePid, ...chromeOf(s));
  if (up) await request(s, '/stop', {}, 5000).catch(() => {});
  for (let i = 0; i < 100 && daemon && alive(s.pid); i++) await sleep(100);
  // a killed process keeps its pid until its parent reaps it: return only once the daemon we killed is gone
  const killed = kill(s.pid, daemonOf(dir));
  for (let i = 0; i < 30 && killed && alive(s.pid); i++) await sleep(100);
  for (let i = 0; i < 50 && chrome && alive(s.chromePid); i++) await sleep(100);
  kill(s.chromePid, ...chromeOf(s));
  for (let i = 0; i < 30 && chrome && alive(s.chromePid); i++) await sleep(100);
  // the daemon removes the profile too; this covers a browser helper that wrote into it after that
  if (s.profile?.includes(PROFILE_MARK)) rmSync(s.profile, { recursive: true, force: true, maxRetries: 3 });
  rmSync(join(dir, 'state.json'), { force: true });
  return { stopped: true };
}

/** mis check, before and after its command: a start a killed client left in progress (start.lock, no state yet) is waited
 *  for until the daemon writes its state or the lock passes the client's 90 s start bound (90 s at most, whatever the lock's
 *  mtime says); then the daemon is stopped and the orphaned lock removed, only if no other client replaced it meanwhile. */
export async function stopCheck(dir) {
  const lock = join(dir, 'start.lock'), end = Date.now() + 90000, seen = () => statSync(lock, { throwIfNoEntry: false });
  for (let l = seen(); l && Date.now() - l.mtimeMs < 90000 && Date.now() < end && !readState(dir); l = seen()) await sleep(200);
  const before = seen();
  await stop(dir);
  const after = seen();
  if (before && after?.ino === before.ino && after.mtimeMs === before.mtimeMs) rmSync(lock, { force: true });
}
