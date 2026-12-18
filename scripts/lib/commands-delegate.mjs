// G49 (run 20261216-1039-cadc): mis delegate brief|ready|status|providers|<task> and mis usage. Before, nothing handed a task to another model;
// now delegateTask runs one task through the providers of its chain; the runner (run) is added to SUBS below.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRun } from './state.mjs';
import { repoRoot } from './tree-hash.mjs';
import { MIS_CLI_ENV, bool, fail, flag, which } from './cli-util.mjs';
import { loadConfig, requiredChecks } from './config.mjs';
import { overlaps, planWaves } from './parallel.mjs';
import { opsCommands } from './commands-ops.mjs';
import { homeDir, readSecret, globalConfig, guardOn } from './home.mjs';
import { PROVIDERS } from './commands-models.mjs';
import { chainFor, connected, nextStep, scopeViolations } from './failover.mjs';
import { claudeUsage, codexUsage, geminiUsage } from './usage.mjs';
import { fileURLToPath } from 'node:url';
import { installInto, localStatus, probeLocal } from './opencode.mjs';
import { brief, changedPaths, commitAll, committedPaths, pathsWithKey, resetTo, runAttempt, testHashes } from './delegate-attempt.mjs';

const USAGE = 'usage: mis delegate brief <task> | ready <task> | status | providers [--probe] | run [--detach] [--pane %N] | <task> [--provider codex|gemini|local]';
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

/** The local model counts as connected when setup configured it, opencode is on PATH and the last smoke passed for this url and model (no network). */
export const localReady = (l = localStatus()) => !!(l.url && l.model && l.opencode && l.verified?.ok && l.verified.url === l.url && l.verified.model === l.model);
/** Providers that hold a key or login, from local facts only. */
export const connectedNow = () => connected({ which, local: localReady() });

function taskOf(cwd, id) {
  const run = loadRun(cwd);
  if (!run) fail('no active run');
  const task = run.state.plan?.tasks.find((t) => t.id === id);
  if (!task) fail(`no task ${id ?? ''} in plan`);
  return { state: run.state, task };
}

/** Is the runner of this run alive: the lock mis detach --lock writes (pid first), checked with kill -0. */
export function runnerActive(runId) {
  try {
    const pid = Number(readFileSync(join(homeDir(), 'locks', `delegate-${runId}.lock`), 'utf8').split(' ')[0]);
    process.kill(pid, 0);
    return true;
  } catch (e) { return e?.code === 'EPERM'; }
}

function briefCmd([id], cwd) {
  const { state, task } = taskOf(cwd, id);
  return brief(task, state.worktrees?.[task.id]?.path ?? repoRoot(cwd));
}

// commands.mjs imports this module, so it is loaded when needed (a static import would be a cycle)
async function ready([id], cwd) {
  const { state, task } = taskOf(cwd, id);
  const missing = ['design', 'tests', 'testCommand'].filter((k) => !task[k]?.length);
  if (missing.length) fail(`task ${id} cannot be handed over: no ${missing.join(', ')} in the plan`);
  if (task.status !== 'TODO') fail(`task ${id} is ${task.status}`);
  const w = Object.hasOwn(state.worktrees ?? {}, id) ? state.worktrees[id] : undefined;
  if (!w || w.merged) fail(`task ${id} has no unmerged worktree (mis worktree add ${id})`);
  const wt = w.path;
  const missingTests = task.tests.filter((f) => !existsSync(join(wt, f)));
  if (missingTests.length) fail(`test files do not exist in the worktree: ${missingTests.join(', ')}`);
  const stray = changedPaths(wt, w.base).paths.filter((p) => !task.tests.includes(p));
  if (stray.length) fail(`only the tests may change before handover; also changed: ${stray.join(', ')}`);
  const r = spawnSync(task.testCommand[0], task.testCommand.slice(1), { cwd: wt, env: MIS_CLI_ENV(), encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024 });
  if (r.error) fail(`the test command did not run: ${r.error.message}`);
  if (r.status === 0) fail('the tests pass before implementation; they test nothing new');
  const exit = r.status ?? r.signal;
  const tail = `${r.stdout ?? ''}${r.stderr ? `\n${r.stderr}` : ''}`.slice(-2000);
  const ignored = changedPaths(wt, w.base).ignored; // after the run: what the test command left behind is ignored too
  const commit = commitAll(w.root, state.runId, id, wt, `${id}: failing tests (design-first)`) ?? git(wt, 'rev-parse', 'HEAD').stdout.trim();
  const rec = { task: id, provider: 'claude', result: 'ready', commit, hashes: testHashes(wt, task.tests), exit: typeof exit === 'number' ? exit : -1, ignored, tail };
  (await import('./commands.mjs')).recordDelegation(cwd, rec);
  return { task: id, commit, exit: rec.exit, tests: task.tests, ignored };
}

function status(_args, cwd) {
  const state = loadRun(cwd)?.state;
  if (!state?.plan) fail('no run with a plan');
  const usage = [claudeUsage(), codexUsage(), geminiUsage()];
  const have = connectedNow(), limited = Object.fromEntries(usage.filter((u) => u.limited).map((u) => [u.provider, true]));
  const notes = (state.notes ?? []).filter((n) => n.kind === 'delegation');
  const tasks = state.plan.tasks.map((t) => {
    const mine = notes.filter((n) => n.task === t.id);
    const route = chainFor(t, state.plan, { connected: have, claudeLimited: !!limited.claude, limited });
    return { id: t.id, status: t.status, ready: mine.some((n) => n.result === 'ready'), route, trail: mine.filter((n) => n.result !== 'ready').map((n) => `${n.provider} ${n.result}${n.result === 'main-busy' && n.paths?.length ? ` ${n.paths.join(', ')}` : ''}`) };
  });
  return { runner: { active: runnerActive(state.runId) }, usage, tasks };
}

const TRACKS = 'the repository tracks .opencode/, so mis cannot install the local model\'s files there';
const tracksOpencode = (root) => !!git(root, 'ls-files', '.opencode').stdout.trim();

async function providers(args, cwd) {
  let no = false; // a repository that tracks .opencode/ cannot take the local install
  try { no = tracksOpencode(repoRoot(cwd)); } catch { /* not a repository: nothing there tracks .opencode/ */ }
  const have = connectedNow().filter((p) => p !== 'local' || !no), local = { ...localStatus(), ready: localReady() && !no, ...(no ? { reason: TRACKS } : {}) };
  const list = Object.fromEntries(['codex', 'gemini'].map((n) => [n, { cli: !!which(n), key: PROVIDERS[n].keys.some((k) => process.env[k]), auth: existsSync(PROVIDERS[n].authFile()) }]));
  const out = { connected: have, providers: list, local };
  if (bool(args, '--probe')) { // the only network use: one request to the configured local server
    const l = globalConfig().failover?.local;
    out.probe = l?.url && l?.model ? await probeLocal({ url: l.url, model: l.model, key: readSecret('failover.local.key') }) : { ok: false, step: 'config', detail: 'no local model configured' };
  }
  return out;
}

// ---------------------------------------------------------------- per-task pipeline

/** The required checks of a config for this run, none when the config is missing or invalid. */
const requiredNames = (cfg, state) => (cfg.config && !cfg.errors.length ? requiredChecks(cfg.config, state.mode, state.plan.ui === true, state.plan['3d'] === true ? state.plan['3dProposal']?.checks : null) : []);

const PLAN_DOCS = ['docs/make-it-ship/plans/', 'docs/make-it-ship/specs/'];
const OWN_EXCLUDE = ['.worktrees/', '.opencode/'];
const gitPath = (root, p) => resolve(root, git(root, 'rev-parse', '--git-path', p).stdout.trim());
const lines = (p) => { try { return readFileSync(p, 'utf8').split('\n'); } catch { return []; } };

/** The main tree as the runner compares it: status entries by path (status and git hash-object id, not HEAD: a merge or WIP commit moves
 *  HEAD without being an escape), the shared config key by key (branch.* left out: pushes and tools write it), the hooks files and info/exclude.
 *  unreadable names what could not be read: compare treats it as an escape (fail closed). */
function snapshot(root) {
  const unreadable = []; // a git call that fails would give equal values before and after: it is an escape instead
  const status = git(root, '--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames');
  if (status.status !== 0) unreadable.push('git status');
  const rows = status.stdout.split('\0').filter(Boolean)
    .map((e) => [e.slice(0, 2), e.slice(3)]).filter(([, p]) => !p.startsWith('docs/make-it-ship/') || PLAN_DOCS.some((d) => p.startsWith(d)));
  const ids = {}, files = [];
  for (const [, p] of rows) {
    try {
      const st = lstatSync(join(root, p));
      if (st.isSymbolicLink()) ids[p] = `link:${readlinkSync(join(root, p))}`;
      else if (st.isFile() && !p.includes('\n')) files.push(p);
      else ids[p] = `${st.isFile() ? 'file' : 'dir'}:${st.size}:${st.mtimeMs}`; // shortcut: a path with a newline is compared by size and mtime, not content
    } catch { ids[p] = 'gone'; }
  }
  const hashed = files.length ? spawnSync('git', ['hash-object', '--stdin-paths'], { cwd: root, input: `${files.join('\n')}\n`, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout.split('\n') : [];
  if (files.some((_, i) => !hashed[i])) unreadable.push('git hash-object');
  files.forEach((p, i) => { ids[p] = hashed[i]; });
  const entries = Object.fromEntries(rows.map(([x, p]) => [p, `${x}:${ids[p]}`]));
  const config = {};
  const cfg = git(root, 'config', '--file', join(resolve(root, git(root, 'rev-parse', '--git-common-dir').stdout.trim()), 'config'), '--list', '-z');
  if (cfg.status !== 0) unreadable.push('git config');
  for (const e of cfg.stdout.split('\0').filter(Boolean)) {
    const at = e.indexOf('\n'), k = at < 0 ? e : e.slice(0, at);
    if (!k.startsWith('branch.')) (config[k] ??= []).push(at < 0 ? '' : e.slice(at + 1));
  }
  const hooks = {};
  try { // where git looks (core.hooksPath) and the default folder: a changed hooksPath must not hide a hook written to the old one
    for (const dir of new Set([gitPath(root, 'hooks'), join(resolve(root, git(root, 'rev-parse', '--git-common-dir').stdout.trim()), 'hooks')])) {
      for (const n of existsSync(dir) ? readdirSync(dir) : []) {
        const st = lstatSync(join(dir, n));
        hooks[join(dir, n)] = `${st.mode}:${st.isFile() ? createHash('sha1').update(readFileSync(join(dir, n))).digest('hex') : 'x'}`;
      }
    }
  } catch { unreadable.push('git hooks'); }
  return { root, head: git(root, 'rev-parse', 'HEAD').stdout.trim(), entries, config: JSON.stringify(config), configMap: config, hooks, exclude: lines(gitPath(root, 'info/exclude')), gate: loadConfig(root).configHash, unreadable };
}

/** What changed in the main tree between two snapshots: busy = entries for files a plan task names (the session is working there, the attempt
 *  stays), outside = anything else, a path that left the status included (deleted or checked out away), including the git config, hooks and info/exclude lines other than mis's own (an escape). */
function compare(a, b, plan) {
  const planFiles = plan.tasks.flatMap((t) => [...(t.files ?? []), ...(t.tests ?? [])]);
  const busy = [], outside = [...a.unreadable, ...b.unreadable];
  for (const [p, v] of Object.entries(b.entries)) {
    if (a.entries[p] !== v) (PLAN_DOCS.some((d) => p.startsWith(d)) || overlaps([p], planFiles) ? busy : outside).push(p);
  }
  for (const [p, v] of Object.entries(a.entries)) { // gone from the status: an untracked file deleted (a tracked one still exists), or uncommitted work dropped while HEAD stayed
    if (p in b.entries) continue;
    const dropped = v.startsWith('??') ? !existsSync(join(b.root, p)) : a.head === b.head;
    if (dropped) (PLAN_DOCS.some((d) => p.startsWith(d)) || overlaps([p], planFiles) ? busy : outside).push(p);
  }
  for (const k of new Set([...Object.keys(a.configMap), ...Object.keys(b.configMap)])) {
    if (JSON.stringify(a.configMap[k]) !== JSON.stringify(b.configMap[k])) outside.push(`git config ${k}`);
  }
  if (a.gate !== b.gate) outside.push('.make-it-ship.json'); // the gate: also when git ignores the file
  for (const n of new Set([...Object.keys(a.hooks), ...Object.keys(b.hooks)])) if (a.hooks[n] !== b.hooks[n]) outside.push(`git hooks ${n}`);
  for (const l of b.exclude) if (l && !a.exclude.includes(l) && !OWN_EXCLUDE.includes(l)) outside.push(`git info/exclude: ${l}`);
  return { busy, outside };
}

/** A note's fields in the shapes recordDelegation accepts: tail at most 2000 characters (the key masked), only numeric exit, tokens only when read. */
function cleanNote(rec, key) {
  const o = { ...rec };
  if (typeof o.tail === 'string') o.tail = (key ? o.tail.split(key).join('***') : o.tail).slice(-2000);
  if (typeof o.exit !== 'number') delete o.exit;
  for (const k of Object.keys(o)) if (o[k] == null) delete o[k];
  return o;
}

/**
 * Hands one ready task to the providers of its chain, in its own worktree: claim, rebase, then per attempt run, compare the main tree,
 * scope-check, commit and run every required check (the main tree's config) before merging.
 * opts: provider (forced), exhausted (Set of the pass's exhausted providers, added to here).
 * @returns {{task, result: string, exhausted: string[], stop?: boolean}} result: merged, merge-refused, released, left-for-claude (stop is true after
 *  an escape outside the worktree: the pass merges nothing more), rebase-conflict, skipped, no-provider, not-eligible
 */
export async function delegateTask(id, cwd, opts = {}) {
  const mod = await import('./commands.mjs');
  const { state, task } = taskOf(cwd, id);
  const run = loadRun(cwd), exhausted = opts.exhausted ?? new Set();
  const w = Object.hasOwn(state.worktrees ?? {}, id) ? state.worktrees[id] : undefined;
  const ready = (state.notes ?? []).findLast((n) => n.kind === 'delegation' && n.task === id && n.result === 'ready');
  const key = readSecret('failover.local.key');
  const say = (rec) => mod.recordDelegation(cwd, { task: id, ...cleanNote(rec, key) });
  const out = (result, extra = {}) => ({ task: id, result, exhausted: [...exhausted], ...extra });
  const unmet = (task.dependsOn ?? []).find((d) => state.plan.tasks.find((t) => t.id === d)?.status !== 'DONE' || (state.worktrees?.[d] && !state.worktrees[d].merged));
  const why = task.status !== 'TODO' ? `task is ${task.status}` : !ready ? 'no ready note' : !w || w.merged ? 'no unmerged worktree' : unmet ? `dependency ${unmet} is not merged` : '';
  if (why) return out('not-eligible', { why });
  if (!existsSync(w.path)) { // never reset: there is nothing to reset to
    await say({ provider: 'claude', result: 'skipped', reason: 'worktree directory is gone' });
    return out('skipped');
  }
  const { root, path: wt } = w;
  // the chain, before the claim: connected providers that are not limited or exhausted
  // a repository that tracks .opencode/ cannot take the local install: local is not in the chain, so a local-only task stays TODO
  const noLocal = tracksOpencode(root), have = connectedNow().filter((p) => p !== 'local' || !noLocal), usage = { codex: codexUsage(), gemini: geminiUsage() };
  const limited = Object.fromEntries(Object.values(usage).filter((u) => u.limited).map((u) => [u.provider, true]));
  const cfg = loadConfig(root);
  const route = { order: globalConfig().failover?.order, connected: have, claudeLimited: !!claudeUsage().limited, manifests: cfg.config?.dependencyManifests };
  let chain;
  if (opts.provider) {
    if (!['codex', 'gemini', 'local'].includes(opts.provider)) fail(`unknown provider ${opts.provider} (codex, gemini or local)`);
    if (!have.includes(opts.provider)) fail(opts.provider === 'local' && noLocal && connectedNow().includes('local') ? `local cannot run here: ${TRACKS}` : `${opts.provider} is not connected (mis delegate providers)`);
    chain = [opts.provider];
  } else chain = chainFor(task, state.plan, { ...route, limited }).chain;
  const left = chain.filter((p) => !exhausted.has(p));
  if (!left.length) {
    // a note only when the route had providers and limits or exhaustion took them all; no provider connected is silent
    if (chain.length || (!opts.provider && chainFor(task, state.plan, route).chain.length)) await say({ provider: 'claude', result: 'skipped', reason: 'every provider is limited or exhausted' });
    return out('no-provider');
  }
  chain = left;
  try { mod.commands.task([id, 'start'], cwd); } catch (e) { return out('not-eligible', { why: e.message }); } // the session may have claimed it first
  const busy = new Set(), trail = [];
  let res;
  try { res = await attempts(); } catch (e) {
    await say({ provider: 'runner', result: 'error', tail: String(e.message) });
    try { mod.commands.task([id, 'fail'], cwd); } catch { /* the error note stays */ }
    res = out('left-for-claude', { error: String(e.message) });
  }
  // after every task command: a note recorded earlier would keep mis task release from releasing
  if (busy.size) await say({ provider: 'claude', result: 'main-busy', paths: [...busy] });
  return res;

  async function attempts() {
    const g = (...a) => git(wt, ...a);
    const head = git(root, 'rev-parse', 'HEAD').stdout.trim();
    if (g('-c', 'commit.gpgsign=false', 'rebase', head).status !== 0) {
      const tail = `${g('status', '--short').stdout}`;
      g('rebase', '--abort');
      return stopFor('rebase-conflict', 'rebase on main conflicts', tail);
    }
    const readyHead = g('rev-parse', 'HEAD').stdout.trim(), keepIgnored = ready.ignored ?? [];
    const hashes = () => testHashes(wt, task.tests), editedTests = () => task.tests.filter((f) => hashes()[f] !== ready.hashes?.[f]);
    if (editedTests().length) return stopFor('rebase-conflict', 'the tests changed in main since ready', editedTests().join(', '));
    const commits = []; // the commits mis made on the branch since the tests commit, in order (a reset takes them all off)
    const reset = () => { commits.length = 0; resetTo(root, state.runId, id, wt, readyHead, keepIgnored); };
    const logs = join(run.dir, 'logs'); mkdirSync(logs, { recursive: true });
    const timeoutMs = Number(process.env.MIS_DELEGATE_TIMEOUT_MS) || 30 * 60 * 1000;
    const locked = () => mod.withRunLock(cwd, () => snapshot(root));
    let hint = ''; // what the next attempt is told went wrong
    for (let step; (step = nextStep(chain, trail));) {
      const { provider, attempt, role } = step;
      if (provider === 'local') {
        try { installInto(wt, root); } catch { chain = chain.filter((p) => p !== 'local'); continue; } // shortcut: an install that fails (a tracked .opencode/ is dropped before the claim) skips local without a note; add a note if users ask
      }
      const before = locked(), tip = g('rev-parse', 'HEAD').stdout.trim();
      const text = brief(task, wt) + (role === 'fixer' && hint ? `\n## Last attempt\n${key ? hint.split(key).join('***') : hint}\n` : '');
      const r = runAttempt({ provider, role, brief: text, wt, model: globalConfig().failover?.local?.model, key, timeoutMs, log: join(logs, `${id}-${provider}-${attempt}.log`) });
      const seen = compare(before, locked(), state.plan);
      seen.busy.forEach((p) => busy.add(p));
      const note = (result, extra = {}) => { trail.push({ provider, result }); return say({ provider, attempt, role, result, ms: r.ms, tokens: r.tokens, exit: r.exit, ...extra }); };
      // a reset that cannot complete does not lose the stop: the note names the reset error
      const escaped = async (paths) => {
        let reason = 'outside-worktree';
        try { reset(); } catch (e) { reason += ` (the reset failed: ${e.message})`; }
        await note('scope', { reason, paths });
        return stopFor('left-for-claude', 'outside-worktree', '', true);
      };
      if (seen.outside.length) return escaped(seen.outside); // nothing in the main tree is removed
      if (r.quota) { exhausted.add(provider); reset(); hint = ''; await note('exhausted'); continue; }
      if (r.timedOut) { reset(); hint = ''; await note('timeout', { tail: r.tail }); continue; }
      const changed = changedPaths(wt, readyHead);
      // G53 (run 20261217-1720-a504): Before, a reset that threw here lost the scope note and the stop (only runner:error was left); now, as in escaped(), the note names the reset error and the task is left for Claude
      const refuse = async (paths, keyed) => {
        let reason = keyed.length ? 'the local key is in the diff' : null, failed = false;
        try { reset(); } catch (e) { failed = true; reason = `${reason ?? 'scope'} (the reset failed: ${e.message})`; }
        hint = `refused: it changed ${paths.join(', ')}; change only the files named in the brief`;
        await note('scope', { paths, reason });
        return failed ? stopFor('left-for-claude', 'the reset failed after a scope refusal', '', true) : null;
      };
      const keyed = pathsWithKey(wt, tip, key, changed.paths), bad = [...new Set([...scopeViolations(changed, task, editedTests()), ...keyed])];
      if (bad.length) { const stop = await refuse(bad, keyed); if (stop) return stop; continue; }
      // the provider's own commits are dropped (soft reset to tip): one commit of ours carries the net change, and its paths are checked once more
      const sha = commitAll(root, state.runId, id, wt, `${id}: ${provider} attempt ${attempt}`, tip);
      const bad2 = sha ? scopeViolations({ paths: committedPaths(wt, readyHead) }, task, editedTests()) : [];
      if (bad2.length) { const stop = await refuse(bad2, []); if (stop) return stop; continue; }
      if (!sha) {
        reset();
        const left = sha === false; // the reset to tip was refused: a merge is in progress
        hint = left ? 'a merge was left in progress; commit nothing yourself' : 'it changed nothing';
        await note('fail', { reason: left ? 'a merge was left in progress' : typeof r.exit === 'string' ? r.exit : 'no change', tail: r.tail });
        continue;
      }
      commits.push(sha);
      const ran = await runChecks();
      // provider code ran in the checks, passing or failing: the main tree once more before the pass/fail branch
      const late = compare(before, locked(), state.plan);
      late.busy.forEach((p) => busy.add(p));
      if (late.outside.length) return escaped(late.outside);
      // the branch mis merges holds only the commits mis made, HEAD and the branch at the last of them
      const ref = `refs/heads/${w.branch}`;
      if (g('rev-parse', 'HEAD').stdout.trim() !== sha || g('rev-parse', '-q', '--verify', ref).stdout.trim() !== sha
        || g('rev-list', '--reverse', `${readyHead}..${ref}`).stdout.trim() !== commits.join('\n')) return escaped(['the task branch moved during the checks']);
      if (ran.ok) {
        await note('pass', { checks: ran.ids, commit: sha });
        mod.commands.task([id, 'done'], cwd);
        let m;
        try { m = mod.commands.worktree(['merge', id], root); } catch (e) { m = { merged: false, message: e.message }; }
        if (m.merged) return out('merged', { commit: m.commit });
        await say({ provider, result: 'merge-refused', tail: m.message ?? `conflicts: ${(m.conflicts ?? []).join(', ')}` });
        return out('merge-refused');
      }
      hint = ran.tail;
      await note('fail', { checks: ran.ids, tail: ran.tail });
      if (nextStep(chain, trail)?.provider !== provider) reset(); // the fixer builds on the attempt; the next provider starts at the tests
    }
    reset();
    if (trail.length && trail.every((t) => t.result === 'exhausted')) {
      try { mod.commands.task([id, 'release'], cwd); return out('released'); } catch { /* falls through to a failure */ }
    }
    return stopFor('left-for-claude', trail.length ? 'no provider passed' : 'no attempt ran');
  }

  /** Every required check of the main tree's config, run in the worktree, up to the first that does not pass. */
  async function runChecks() {
    const ids = [], names = requiredNames(loadConfig(root), state);
    if (!names.length) return { ok: false, ids, tail: 'no required check is defined in the main tree\'s .make-it-ship.json' };
    for (const n of names) {
      const c = await mod.commands.check([n], wt, { configRoot: root });
      ids.push(c.id);
      if (c.status !== 'PASS') return { ok: false, ids, tail: `${n} ${c.status}${c.reason ? `: ${c.reason}` : ''}\n${c.tail ?? ''}` };
    }
    return { ok: true, ids };
  }

  /** Fails the claimed task with a note left for Claude. */
  async function stopFor(result, reason, tail = '', stop = false) {
    await say({ provider: 'claude', result, reason, tail });
    mod.commands.task([id, 'fail'], cwd);
    return out(result, stop ? { stop } : {});
  }
}

// ---------------------------------------------------------------- runner

const MIS_JS = fileURLToPath(new URL('../mis.mjs', import.meta.url));
const hasReady = (state, t) => t.status === 'TODO' && (state.notes ?? []).some((n) => n.kind === 'delegation' && n.task === t.id && n.result === 'ready');

/** Every required check in the main tree, up to the first that does not pass. */
async function mainChecks(state, cwd) {
  const names = requiredNames(loadConfig(repoRoot(cwd)), state);
  const { commands } = await import('./commands.mjs');
  for (const n of names) {
    const c = await commands.check([n], cwd);
    if (c.status !== 'PASS') return `${n} ${c.status} in the main tree (${c.id}); nothing more is merged in this pass`;
  }
  return null;
}

/**
 * mis delegate run [--detach] [--pane %N]: one pass over the ready TODO tasks in dependency order, each through delegateTask (one exhausted set for
 * the pass). After every merge the required checks run in main: tasks that pass alone can fail together, and then nothing more is merged.
 * With no provider connected nothing is written. With Claude limited and --pane, mis wait auto is started for that pane at the end.
 */
async function runCmd(args, cwd) {
  const pane = flag(args, '--pane');
  if (bool(args, '--detach')) return startRunner(cwd, { why: 'session', pane, skipGuard: true }); // the session ran it: the guard has already asked
  if (!loadRun(cwd)?.state.plan) fail('no run with a plan');
  if (!connectedNow().length) return { ran: false, why: 'no provider is connected (mis delegate providers)' };
  const exhausted = new Set(), seen = new Set(), results = [];
  let merged = false, stopped;
  for (;;) {
    const state = loadRun(cwd).state;
    const id = planWaves(state.plan.tasks).waves.flat().find((t) => !seen.has(t) && hasReady(state, state.plan.tasks.find((x) => x.id === t)));
    if (!id) break;
    seen.add(id);
    const r = await delegateTask(id, cwd, { exhausted });
    results.push({ task: id, result: r.result, ...(r.why ? { why: r.why } : {}), ...(r.error ? { error: r.error } : {}) });
    if (r.stop) { stopped = `${id} wrote outside its worktree; nothing more is merged in this pass`; break; }
    if (r.result !== 'merged') continue;
    merged = true;
    try { stopped = await mainChecks(loadRun(cwd).state, cwd); } catch (e) { stopped = `main check failed to run: ${e.message}`; }
    if (stopped) break;
  }
  const out = { ran: true, results, merged, ...(stopped ? { stopped } : {}) };
  if (pane && claudeUsage().limited) out.resume = opsCommands.detach(['--label', 'resume', '--timeout', '6h', '--', process.execPath, MIS_JS, 'wait', 'auto', '--pane', pane], cwd);
  return out;
}

/**
 * Starts the runner detached (hooks and mis delegate run --detach call it): checks the run, an active runner, a ready task, a connected
 * provider that is not limited and the guard (not for the session's own --detach), then mis detach --lock delegate-<run>. The log is under the user's home, outside every working tree
 * (a task merge needs a clean main tree). Never throws. why is kept in the result for the caller's message.
 * @returns {{started: true, log: string, pid: number, why?: string} | {skipped: string}}
 */
export function startRunner(cwd, { why, pane, skipGuard = false } = {}) {
  try {
    const state = loadRun(cwd)?.state;
    if (!state?.plan || !['EXECUTING', 'VERIFYING'].includes(state.state)) return { skipped: 'no run in EXECUTING or VERIFYING with a plan' };
    // G56: before the ready check, so a runner that has already taken the ready tasks still makes a second start "active"
    if (runnerActive(state.runId)) return { skipped: 'a runner is active' };
    if (!state.plan.tasks.some((t) => hasReady(state, t))) return { skipped: 'no ready TODO task' };
    const have = connectedNow(), usage = { codex: codexUsage(), gemini: geminiUsage() };
    if (!have.some((p) => p === 'local' || !usage[p].limited)) return { skipped: have.length ? 'every connected provider is limited' : 'no provider is connected' };
    if (guardOn() && !skipGuard) return { skipped: 'the guard is on' };
    const d = opsCommands.detach(['--lock', `delegate-${state.runId}`, '--label', 'delegate', '--timeout', '6h', '--log', join(homeDir(), 'logs', `delegate-${state.runId}.log`),
      '--', process.execPath, MIS_JS, 'delegate', 'run', ...(pane ? ['--pane', pane] : [])], cwd);
    return { started: true, log: d.log, pid: d.pid, ...(why ? { why } : {}) };
  } catch (e) { return { skipped: `error: ${e.message}` }; }
}

// G49: a name that is not in SUBS is a task id (mis delegate <task> [--provider p])
const SUBS = { brief: briefCmd, ready, status, providers, run: runCmd };
function delegate([sub, ...args], cwd) {
  if (Object.hasOwn(SUBS, sub ?? '')) return SUBS[sub](args, cwd);
  if (!sub) fail(USAGE);
  const provider = flag(args, '--provider');
  taskOf(cwd, sub); // an unknown word fails here as an unknown task
  return delegateTask(sub, cwd, { provider });
}

/** mis usage: what the three readers know, from local files only. */
const usageCmd = () => ({ claude: claudeUsage(), codex: codexUsage(), gemini: geminiUsage() });

export const delegateCommands = { delegate, usage: usageCmd };
