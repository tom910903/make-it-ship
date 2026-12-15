// Run state: JSON state + JSONL events under <git-common-dir>/make-it-ship/.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, renameSync, appendFileSync, existsSync, openSync, closeSync, unlinkSync , statSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const real = (p) => { try { return realpathSync.native(p); } catch { return null; } };

// git prints the common dir relative to the real directory (G16): --path-format=absolute needs git 2.31, and an older git echoes it
export function stateRoot(cwd) {
  const here = realpathSync(cwd);
  // stateRoot (run 20261211-1105-e734): Before, a linked worktree spawned git twice (these dirs, then ownCommon's --show-toplevel); now one
  // rev-parse names all three. With no work tree (a bare repository, inside .git) it fails after naming the two dirs, and the two-dir call
  // follows as before; outside a repository it names nothing, and its error is the one stateRoot throws, as the two-dir call's was
  let three = [];
  try { three = git(cwd, 'rev-parse', '--git-dir', '--git-common-dir', '--show-toplevel').split('\n'); } catch (e) { if (!e.stdout) throw e; }
  const both = three.length === 3 ? three.slice(0, 2) : git(cwd, 'rev-parse', '--git-dir', '--git-common-dir').split('\n');
  // a path holding a newline: one call each
  const [gitDir, common] = (both.length === 2 ? both : [git(cwd, 'rev-parse', '--git-dir'), git(cwd, 'rev-parse', '--git-common-dir')]).map((p) => resolve(here, p));
  ownCommon(cwd, here, gitDir, common, three.length === 3 ? three[2] : null);
  return join(common, 'make-it-ship');
}

// O1 (run 20261207-1645-6974), interview items Q2 and Q9: Before, the state root was whatever git named the common dir, so a commondir file or
// a .git file that came with an archive or a clone pointed every mis command, hook, the guard, the status line and the MCP tools at another
// repository's run state; now a common dir git's own records prove to be another repository's stops them with this error, naming the
// pointer. Paths are compared by realpathSync.native, which also gives the case a case-insensitive volume keeps (D-20261207-8819).
// shortcut: a .git file pointing straight at another repository's .git passes as --separate-git-dir, check it too if git ever records
// which repository a separate git dir belongs to (today nothing tells them apart; the reference names this limit).
export const FOREIGN_ROOT = 'MIS_FOREIGN_ROOT';
function ownCommon(cwd, here, gitDir, common, top) {
  const g = realpathSync.native(gitDir), c = realpathSync.native(common);
  if (g === c) return; // a repository, a submodule, --separate-git-dir, a bare repository
  const refuse = (msg) => { throw Object.assign(new Error(msg), { code: FOREIGN_ROOT }); };
  const tail = "so the run state there is not this checkout's: the pointer belongs to another repository; remove or replace it";
  // a linked worktree's git directory is <common>/worktrees/<name>; git reaches any other common dir through a commondir file
  if (dirname(g) !== real(join(c, 'worktrees'))) refuse(`${join(gitDir, 'commondir')} points at ${common}, another repository's git directory, ${tail}`);
  if ((realpathSync.native(here) + sep).startsWith(g + sep)) return; // inside that folder of the common dir itself: no checkout to compare
  // its gitdir file names the .git file of the checkout it belongs to (with worktree.useRelativePaths relative to that folder)
  const own = join(top ?? git(cwd, 'rev-parse', '--show-toplevel'), '.git');
  let back = null; try { back = resolve(g, readFileSync(join(g, 'gitdir'), 'utf8').trim()); } catch { /* none: as a checkout gone */ }
  const target = back && real(back);
  if (target === realpathSync.native(own)) return;
  if (target) refuse(`${own} points at ${gitDir}, the worktree folder of another checkout (${back}), ${tail}`);
  refuse(`${own} points at ${gitDir}, the worktree folder of a checkout that no longer exists (${back ?? 'none recorded'}), so the run state there may not be this checkout's: if you moved this worktree yourself, run git worktree repair; otherwise remove or replace the pointer`);
}

/** stateRoot, or `outside` when cwd is in no git repository; another repository's state root still throws (O1, B2: no fallback then). */
export function stateRootOr(cwd, outside) {
  try { return stateRoot(cwd); } catch (e) { if (e.code === FOREIGN_ROOT) throw e; return outside; }
}

const pad = (n) => String(n).padStart(2, '0');
export function newRunId(now = new Date()) {
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}-${randomBytes(2).toString('hex')}`;
}

// §5.3. BLOCKED/CANCELLED reachable from any non-terminal state. G3 (run 20261201-1556-f925): an amended plan (mis plan set in EXECUTING
// or VERIFYING) goes back to AWAITING_APPROVAL when it needs approval.
// G37 (run 20261203-2004-2df0): both tables have no prototype, so toString or __proto__ is an unknown state (it threw before).
const NEXT = {
  __proto__: null,
  PLANNING: ['AWAITING_APPROVAL', 'EXECUTING'],
  AWAITING_APPROVAL: ['PLANNING', 'EXECUTING'],
  EXECUTING: ['VERIFYING', 'AWAITING_APPROVAL'],
  VERIFYING: ['EXECUTING', 'REPORTED', 'AWAITING_APPROVAL'],
};
export const TERMINAL = ['REPORTED', 'BLOCKED', 'CANCELLED'];
// SPEC_CHANGES (PROPOSALS b): a code review recorded after the report reopens it; nothing else leaves a terminal state.
const REOPEN = { __proto__: null, REPORTED: ['VERIFYING'] };

export function canTransition(from, to) {
  if (TERMINAL.includes(from)) return (REOPEN[from] ?? []).includes(to);
  return to === 'BLOCKED' || to === 'CANCELLED' || (NEXT[from] ?? []).includes(to);
}

export function transition(state, to) {
  if (!canTransition(state.state, to)) throw new Error(`illegal transition ${state.state} -> ${to}`);
  state.state = to;
}

function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

const event = (run, ev) => appendFileSync(join(run.dir, 'events.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...ev }) + '\n');

export function createRun(cwd, { input, baseCommit = null, configHash = 'none', maxRuntimeMinutes = 120, unattended = false, fast = false, now = new Date() }) {
  const root = stateRoot(cwd);
  const runId = newRunId(now);
  const dir = join(root, 'runs', runId);
  mkdirSync(join(dir, 'logs'), { recursive: true });
  const state = {
    schema: 1, runId, state: 'PLANNING', mode: null, modeReasons: [], riskFlags: [],
    input, baseCommit, configHash,
    startedAt: now.toISOString(), deadlineAt: new Date(now.getTime() + maxRuntimeMinutes * 60000).toISOString(),
    plan: null, planHash: null, approvals: [], evidence: [], reviews: [], interview: [], notes: [], blockedReason: null,
    ...(unattended ? { unattended: true } : {}), // G10: set only here, by `mis start --unattended` (the guard asks for it)
    ...(fast ? { fast: true } : {}), // G45: set only here, by `mis start --fast`
  };
  const run = { root, dir, state };
  atomicWrite(join(dir, 'state.json'), JSON.stringify(state, null, 2));
  event(run, { type: 'start', runId });
  atomicWrite(join(root, 'current'), runId);
  return run;
}

// newRunId's form; G41 (run 20261202-0757-da3c) kept a copy in commands.mjs and readonly.mjs (L7a, run 20261207-1645-6974: one, here)
export const RUN_ID = /^\d{8}-\d{4}-[0-9a-f]{4}$/;

/** @returns {{root:string, dir:string, state:object}|null} */
export function loadRun(cwd, runId) {
  const root = stateRoot(cwd);
  const id = runId ?? (existsSync(join(root, 'current')) ? readFileSync(join(root, 'current'), 'utf8').trim() : null);
  // L1 (run 20261207-1645-6974): Before, the id the current file or a caller (the MCP trace tool's runId) named was joined to runs/ as it
  // was, so ../ led to another folder and a state naming another run counted; now only an id of newRunId's form whose state names that id
  if (typeof id !== 'string' || !RUN_ID.test(id)) return null;
  const dir = join(root, 'runs', id);
  if (!existsSync(join(dir, 'state.json'))) return null;
  const state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
  return state?.runId === id ? { root, dir, state } : null;
}

export function setCurrent(run) { atomicWrite(join(run.root, 'current'), run.state.runId); }

export function saveState(run, ev) {
  atomicWrite(join(run.dir, 'state.json'), JSON.stringify(run.state, null, 2));
  event(run, ev);
}

export function readEvents(run) {
  const f = join(run.dir, 'events.jsonl');
  if (!existsSync(f)) return [];
  // X8 r0 (run 20261211-1105-e734): Before, a line that is not JSON (a torn last append) threw, and mis report now reads the events; now
  // such a line is skipped and the others are kept
  return readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

export const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * O_EXCL lock with PID. A lock whose PID is dead is reclaimed (sets run.reclaimedLock).
 * A live holder is waited for up to waitMs (default MIS_LOCK_WAIT_MS or 30s): locks are held only for short writes.
 */
export function withLock(run, fn, { waitMs = Number(process.env.MIS_LOCK_WAIT_MS ?? 30000) } = {}) {
  const lock = join(run.dir, 'lock');
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      const fd = openSync(lock, 'wx');
      try { writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); }
      catch (w) { try { unlinkSync(lock); } catch { /* gone */ } throw w; }
      finally { closeSync(fd); }
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const seen = readLock(lock);
      const seenIno = (() => { try { return statSync(lock).ino; } catch { return null; } })();
      const pid = seen && (() => { try { return JSON.parse(seen).pid; } catch { return null; } })();
      // dead owner, or an empty/garbled lock old enough that its writer must have crashed mid-create
      const orphan = !pid && seen !== null && (() => { try { return Date.now() - statSync(lock).mtimeMs > ORPHAN_LOCK_MS; } catch { return false; } })();
      if ((pid && !pidAlive(pid)) || orphan) {
        if (reclaimLock(lock, seen, seenIno)) { run.reclaimedLock = { pid }; continue; }
      }
      if (Date.now() >= until) throw new Error(`run is locked by pid ${pid}`);
      sleepMs(20 + Math.floor(Math.random() * 30));
    }
  }
  try { return fn(); } finally { try { unlinkSync(lock); } catch { /* already gone */ } }
}

const readLock = (lock) => { try { return readFileSync(lock, 'utf8'); } catch { return null; } };

/** Remove a stale lock only if it is still exactly the one judged stale: its owner may have exited and a new owner
 *  taken the lock since we read it. Reclaimers are serialized by a short-lived `.reclaim` file. */
// shortcut: a reclaimer that stalls (SIGSTOP) or dies for over 5s while holding `.reclaim` can have the marker removed by
// another and overlap with it; the reclaim step is a read+unlink of microseconds, so this is accepted
// rather than built on heavier primitives.
export const ORPHAN_LOCK_MS = 5000;
export function reclaimLock(lock, seen, seenIno = null) {
  const r = `${lock}.reclaim`;
  try { closeSync(openSync(r, 'wx')); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    try { if (Date.now() - statSync(r).mtimeMs > ORPHAN_LOCK_MS) unlinkSync(r); } catch { /* gone */ }
    return false;
  }
  // same content AND same file: an empty lock looks like every brand-new lock, so the inode tells them apart; inode numbers
  // can be reused at once (ext4), so a lock without a pid must also still be older than the orphan age
  const noPid = (() => { try { return !JSON.parse(seen).pid; } catch { return true; } })();
  try {
    const st = statSync(lock);
    if (readLock(lock) === seen && (seenIno === null || st.ino === seenIno) && (!noPid || Date.now() - st.mtimeMs > ORPHAN_LOCK_MS)) unlinkSync(lock);
  } catch { /* gone */ } finally { try { unlinkSync(r); } catch { /* gone */ } }
  return true;
}
