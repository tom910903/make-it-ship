// G49 (run 20261216-1039-cadc): helpers for one handed-over attempt in a task worktree
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { IMPLEMENT, QUOTA, tokensFrom } from './failover.mjs';
import { maskSecrets } from './mask.mjs';

const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const OPENCODE = '.opencode/';
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/** The markdown an attempt reads: the task, what it may change, the tests it must not touch, the command and the rules. */
export function brief(task, wt) {
  const tests = task.tests ?? [], files = (task.files ?? []).filter((f) => !tests.includes(f));
  const bullets = (a) => (a.length ? a.map((x) => `- ${x}`).join('\n') : '- (none)');
  return `# Task ${task.id}: ${task.title}

Worktree: ${wt}

## Acceptance
${bullets(list(task.acceptance))}

## Design
${task.design ?? '(none)'}

## Files you may change
${bullets(files)}

## Tests (do not change)
${bullets(tests)}

Run: ${(task.testCommand ?? []).join(' ')}

## Rules
- Stay in the worktree ${wt}; touch nothing outside it.
- Never edit tests; a needed test change is a question for the reviewer, not an edit.
- No git push, no installs, no network.
- Committing is optional; mis commits what is left.

## Report
End with STATUS: DONE|BLOCKED, the files you changed and the test result.
`;
}

/** Runs one provider CLI in wt. The key reaches only the local provider; output is masked (the exact key too) before a log or tail leaves. */
export function runAttempt({ provider, role, brief: text, wt, model, key, timeoutMs, log }) {
  const { argv, env: extra } = IMPLEMENT[provider](text, model, role);
  const env = { ...process.env, ...extra };
  delete env.MIS_LOCAL_API_KEY;
  if (provider === 'local' && key) env.MIS_LOCAL_API_KEY = key;
  const mask = (s) => maskSecrets(key ? s.split(key).join('***') : s);
  const t0 = Date.now();
  // shortcut: kills only the CLI, not its children; upgrade to a process-group kill like commands-ops.mjs:468 if a provider leaves workers
  const r = spawnSync(argv[0], argv.slice(1), { cwd: wt, env, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024 });
  const ms = Date.now() - t0, timedOut = r.error?.code === 'ETIMEDOUT';
  const exit = r.error ? (timedOut ? 'timeout' : r.error.message) : r.status ?? r.signal;
  const out = r.stdout ?? '', err = r.stderr ?? '';
  const tail = mask(`${out}${err ? `\n${err}` : ''}`).slice(-4000);
  if (log) writeFileSync(log, mask(`${out}\n${err}`).slice(-200000));
  // only a failed exit is read for quota: a passing run may mention it
  const quota = exit !== 0 && !timedOut && QUOTA.test(`${err}\n${out.split('\n').slice(-20).join('\n')}`);
  return { exit, quota, timedOut, ms, tokens: tokensFrom(out), tail };
}

/** Paths changed against `since`, as the working tree would be committed: tracked and staged ones (a rename counts both sides) and untracked ones in `paths`,
 *  ignored entries (collapsed, as git status prints them) in `ignored`. Only mis's own untracked or ignored .opencode/ install is left out. */
export function changedPaths(wt, since) {
  const tracked = git(wt, 'diff', '--name-only', '--no-renames', '-z', since).stdout.split('\0').filter(Boolean);
  const entries = (...flags) => git(wt, 'status', '--porcelain=v1', '-z', '--no-renames', ...flags).stdout.split('\0').filter(Boolean);
  const untracked = entries('--untracked-files=all').filter((e) => e.startsWith('?? ')).map((e) => e.slice(3));
  const ignored = entries('--ignored', '--untracked-files=normal').filter((e) => e.startsWith('!! ')).map((e) => e.slice(3));
  const own = (p) => p.startsWith(OPENCODE);
  return { paths: [...new Set([...tracked, ...untracked.filter((p) => !own(p))])], ignored: ignored.filter((p) => !own(p)) };
}

/** Of `paths`, those whose net change against `tip` holds the key: a tracked path by its diff (staged and unstaged), an untracked one by its content. */
export function pathsWithKey(wt, tip, key, paths) {
  if (!key) return [];
  const tracked = new Set(git(wt, 'ls-files', '-z').stdout.split('\0'));
  return paths.filter((p) => {
    try { return (tracked.has(p) ? git(wt, 'diff', '-a', '--no-renames', tip, '--', `:(literal)${p}`).stdout : readFileSync(join(wt, p), 'utf8')).includes(key); } catch { return false; }
  });
}

/** Paths of the commits since `since`, both sides of a rename. */
export const committedPaths = (wt, since) => git(wt, 'diff', '--name-only', '--no-renames', '-z', since, 'HEAD').stdout.split('\0').filter(Boolean);

/** Throws unless wt is the worktree of this run's task: branch mis/<runId>/<task> and real path <runRoot>/.worktrees/<runId>-<task>. */
function assertTaskWorktree(runRoot, runId, taskId, wt) {
  const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const branch = git(wt, 'symbolic-ref', '-q', '--short', 'HEAD').stdout.trim();
  if (real(wt) !== real(join(runRoot, '.worktrees', `${runId}-${taskId}`)) || branch !== `mis/${runId}/${taskId}`) {
    throw new Error(`${wt} is not the task worktree of ${runId} ${taskId}`);
  }
}

/** Back to `sha`: new untracked files go, and so do ignored entries not in keepIgnored (the ready note's list); .opencode/ stays. */
export function resetTo(runRoot, runId, taskId, wt, sha, keepIgnored = []) {
  assertTaskWorktree(runRoot, runId, taskId, wt);
  git(wt, 'reset', '-q', '--hard', sha);
  git(wt, 'clean', '-fdq', '-e', OPENCODE);
  const root = realpathSync(wt);
  for (const p of changedPaths(wt, sha).ignored) {
    const abs = resolve(root, p);
    if (!keepIgnored.includes(p) && abs.startsWith(root + sep)) rmSync(abs, { recursive: true, force: true });
  }
}

/** Commits everything left in the task worktree; returns the sha, null when there is nothing to commit, false when a merge left in progress refuses the reset. With tip, the branch is first
 *  soft-reset to it: the provider's own commits never reach main and one commit carries the net change. */
export function commitAll(runRoot, runId, taskId, wt, message, tip) {
  assertTaskWorktree(runRoot, runId, taskId, wt);
  if (tip && git(wt, 'reset', '--soft', tip).status !== 0) return false; // a merge in progress refuses it: a commit now would carry the provider's commits
  git(wt, 'add', '-A', '--', '.', ':(exclude).opencode');
  if (git(wt, 'diff', '--cached', '--quiet').status === 0) return null;
  const r = git(wt, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message);
  return r.status === 0 ? git(wt, 'rev-parse', 'HEAD').stdout.trim() : null;
}

/** git hash-object of each file, to see later whether a test file changed. */
export function testHashes(wt, files) {
  return Object.fromEntries(files.map((f) => [f, git(wt, 'hash-object', f).stdout.trim()]));
}
