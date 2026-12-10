#!/usr/bin/env node
// PreToolUse hook entry. Prints a decision only for ask/deny. On an error the deny-only scan of the raw text decides first (G19);
// otherwise the error asks with the guard on and is recorded with it off, except that with questions on (G41; plan approval in G21) a
// command naming approve still asks. With the guard off (G13) only denies print, and the asks classify() marks planApproval while
// questions is on (G21, G41), except to a team worker (MIS_TEAM_ID), which keeps every ask.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { classify, denyOnError, guardErrors, guardLimits, realish, toolPath, WORK_BUDGET } from './lib/policy.mjs';
import { loadRun } from './lib/state.mjs';
import { guardOn, planApprovalOn } from './lib/home.mjs';

const TEAM_WORKER = Boolean(process.env.MIS_TEAM_ID);
// G13: an ask reaches a person only with the guard on (off by default; Claude Code's own permission settings still apply,
// nothing is ever allowed explicitly). A team worker keeps every ask: in print mode nobody sees it, so it blocks as before.
// An exception reading the setting counts as on: thrown up here it would end the hook, denies included.
const SHOW_ASKS = TEAM_WORKER || (() => { try { return guardOn(); } catch { return true; } })();
// G21, G41 (run 20261202-0757-da3c): questions (off by default; before, plan approval, on by default) prints the asks classify() marks
// planApproval: true (only in a run) even with the guard off, read the same way: an exception counts as on
const PLAN_APPROVAL = (() => { try { return planApprovalOn(); } catch { return true; } })();
const out = (permissionDecision, permissionDecisionReason) =>
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason } }));

function context(cwd) {
  try {
    const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    let currentBranch = null;
    try { currentBranch = execFileSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* detached */ }
    // B2 (run 20261207-1645-6974): Before, a run state that could not be read (since O1, another repository's state root) made this "not a git
    // repository", with no branch, so with the guard off a force push to main passed; now the repository and the branch are read on their
    // own, and such a run state counts as an active run (fail closed): the denies that need the branch hold and a push keeps its scan
    let run;
    try { run = loadRun(cwd); } catch { return { repoRoot, inRepo: true, activeRun: true, currentBranch, plannedFiles: null }; }
    const plan = run?.state.plan;
    // Plan scope applies until the report (incl. a limit BLOCK that may be lifted); after the report, edits are new work
    // (remote writes still ask). In a task worktree (branch mis/<run>/<task>) the scope is that task's files only.
    const inScope = ['PLANNING', 'AWAITING_APPROVAL', 'EXECUTING', 'VERIFYING', 'BLOCKED'].includes(run?.state.state);
    const wt = currentBranch?.match(/^mis\/([^/]+)\/(.+)$/);
    const wtTask = wt && run?.state.runId === wt[1] ? plan?.tasks.find((t) => t.id === wt[2]) : null;
    // Plan scope = top-level plannedFiles plus every task's files (a plan with only task files is scoped too).
    const planFiles = [...(plan?.plannedFiles ?? []), ...(plan?.tasks ?? []).flatMap((t) => t.files ?? [])];
    const plannedFiles = !inScope ? null : wtTask ? (wtTask.files ?? []) : planFiles.length ? planFiles : null;
    // A team worker (MIS_TEAM_ID, set by `mis team` for its worker processes) gets run-level rules: push/PR/install ask.
    return { repoRoot, inRepo: true, activeRun: (!!run && run.state.state !== 'CANCELLED') || TEAM_WORKER, currentBranch, plannedFiles };
  } catch {
    return { repoRoot: cwd, activeRun: TEAM_WORKER, currentBranch: null }; // not a git repo
  }
}

let raw = '', branch = null; // outside the try: the catch reads the command text (G21) and the current branch (G19)
try {
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw);
  const cwd = (typeof input.cwd === 'string' && input.cwd) || process.cwd();
  // A file edit is scoped by the worktree that holds the file, not by the session cwd (main session editing a task worktree), read
  // as classify() reads the path (Q6)
  const file = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  let at = file ? toolPath(String(file), cwd) : cwd;
  while (file && !existsSync(at) && dirname(at) !== at) at = dirname(at);
  if (file && existsSync(at) && !statSync(at).isDirectory()) at = dirname(at);
  // only another worktree of the same repo; .git/ internals (no top level) or a nested repo keep the session's context. git prints
  // the common dir relative to the real directory (G16): --path-format=absolute needs git 2.31, and an older git echoes it
  const gitDir = (d) => { try { return resolve(realpathSync(d), execFileSync('git', ['rev-parse', '--show-toplevel', '--git-common-dir'], { cwd: d, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n')[1]); } catch { return null; } };
  const own = file ? gitDir(at) : null;
  // A freeze belongs to the repository it was set in (or to non-repo paths when set outside one).
  const ctx = context(own && own === gitDir(cwd) ? at : cwd);
  branch = ctx.currentBranch;
  let freezeDir = null, debugScope = null, sessionRoot = cwd; // the session's repository (CLAUDE.md outside it asks)
  try {
    const f = (await import('./lib/home.mjs')).readHome('freeze.json');
    // Scope by the session's repository (cwd), not the target file's: a frozen session may not write anywhere else.
    const sessionCtx = context(cwd);
    sessionRoot = sessionCtx.repoRoot;
    const root = sessionCtx.inRepo ? realpathSync(sessionCtx.repoRoot) : null;
    // L8, m9 (run 20261207-1645-6974): Before, one set in a repository held only while the session's repository was that one, so a session
    // in a repository nested in it had neither; now while the session cwd's real path is that root or inside it (realish never throws,
    // so no error drops the freeze). One set outside any repository holds outside them, as before.
    // L8 r1 (run 20261207-1645-6974, review round 1): Before, the cwd kept the case it was written in, so on a volume that ignores case
    // (macOS) a cwd naming the root in another case had neither; now both sides are in the case the volume keeps (realpathSync.native, as
    // state.mjs compares paths, D-20261207-8819), realish where a path does not exist, so still no error drops them
    const real = (p) => { try { return realpathSync.native(p); } catch { return realish(p); } };
    const here = real(resolve(cwd)), holds = (r) => (r ? (here + sep).startsWith(real(r) + sep) : !root);
    if (f?.dir && holds(f.root)) freezeDir = f.dir;
    const s = (await import('./lib/home.mjs')).readHome('debug-scope.json');
    if (s?.paths?.length && holds(s.root)) debugScope = s.paths;
  } catch { /* no home */ }
  const started = performance.now();
  let r = classify(input, { ...ctx, freezeDir, debugScope, sessionRoot });
  const first = performance.now() - started;
  // M9-B: scan the commits a push would send for secrets; the result goes into the push ask (never blocks silently), so the command
  // is classified again with it. G22 (run 20261120-1436-15e6): not for a deny, nor for a classification its work budget or depth
  // limit cut short (an ask anyway), and only for what the hook's 15 s leave after the time it has spent (start-up, git, the first
  // classification, the parse below) and a second classification like the first, at most 8 s: with none left, neither runs.
  // Skipped when no ask would be printed (G13): its result only feeds an ask. With questions on (G41; plan approval in G21), a command
  // naming approve may print a push ask that the plan-approval marker joined (G21), so it runs then too, only in a run (nothing is marked
  // without one).
  // Parsed commands, not raw text: a heredoc body (a review that mentions git push) must not trigger a git log -p.
  const isPush = (c) => c.argv[0]?.endsWith('git') && c.argv.includes('push');
  if (r.decision !== 'deny' && !guardLimits().length && (SHOW_ASKS || (PLAN_APPROVAL && ctx.activeRun && /\bapprove\b/.test(String(input.tool_input?.command ?? '')))) && input.tool_name === 'Bash' && ctx.inRepo && /\bpush\b/.test(String(input.tool_input?.command ?? ''))
      && (await import('./lib/shell.mjs')).commandsOf(String(input.tool_input.command), { left: WORK_BUDGET }).commands.some(isPush)) {
    const ms = Math.floor(Math.min(8000, 13000 - performance.now() - first)); // performance.now(): the time since the hook started
    if (ms > 0) {
      let pushScan;
      try { pushScan = (await import('./lib/redact.mjs')).prePushScan(ctx.repoRoot, ms); } catch (e) { pushScan = { error: e.message.split('\n')[0].slice(0, 120) }; }
      r = classify(input, { ...ctx, freezeDir, debugScope, pushScan, sessionRoot });
    }
  }
  const shown = r.decision !== 'allow' && (SHOW_ASKS || r.decision === 'deny' || (PLAN_APPROVAL && r.planApproval === true));
  // classify()'s decision is traced either way; an ask the guard did not print is marked shown: false (G13). What a rule threw (fail
  // closed, G18) is the error whatever the decision, as the catch below records one, so `mis doctor session` lists it also when an
  // earlier ask or a deny decided the command. A limit that cut the classification short (G22) is the limit.
  const errors = guardErrors(), limits = guardLimits();
  try { (await import('./lib/trace.mjs')).appendTrace({ cwd, hook: 'PreToolUse', tool: input.tool_name, decision: r.decision, reason: r.reason,
    ...(r.decision !== 'allow' && !shown && { shown: false }), ...(errors.length > 0 && { error: [...new Set(errors)].join('; ').slice(0, 300) }),
    ...(limits.length > 0 && { limit: limits.join('; ') }) }); } catch { /* tracing is optional */ }
  if (shown) out(r.decision, r.reason);
} catch (e) {
  // G19 (run 20261120-1436-15e6): a guard error never drops a deny, in both states: the deny-only scan of the raw Bash command (for
  // another tool, a run-state path among its input's strings) decides first, in its own try, so that its own error cannot end the hook
  const input = (() => { try { return JSON.parse(raw); } catch { return null; } })();
  const denied = (() => { try { return denyOnError(input, branch); } catch { return null; } })();
  // G21, the one exception to G19's path, with or without a run (apart from "without a run nothing is marked"): with questions on
  // (G41; plan approval in G21), a command whose text holds the word approve may be a plan approval, so its fail-closed ask is printed
  // even with the guard off and an approval recorded as asked had its question shown. Input that is not valid JSON has no text: nothing
  // is printed.
  const approval = PLAN_APPROVAL && (() => { try { return /\bapprove\b/.test(String(JSON.parse(raw).tool_input?.command ?? '')); } catch { return false; } })();
  if (denied) out('deny', denied.reason);
  else if (SHOW_ASKS || approval) out('ask', `make-it-ship guard error (fail-closed): ${e.message}`);
  // G13: an error the guard did not print is still recorded, so `mis doctor session` lists it (hookErrors), and so is the error behind
  // the scan's deny (G19), as classify()'s errors are; with the input's cwd and tool, which trace_timeline needs
  if (denied || !(SHOW_ASKS || approval)) {
    try { (await import('./lib/trace.mjs')).appendTrace({ cwd: input?.cwd, hook: 'PreToolUse', tool: input?.tool_name, error: String(e?.message ?? e).slice(0, 300), ...(denied ? { decision: 'deny', reason: denied.reason } : { shown: false }) }); } catch { /* tracing is optional */ }
  }
}
