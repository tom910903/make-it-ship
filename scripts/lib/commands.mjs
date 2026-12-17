// mis subcommands. Every state change goes through mutate(): lock → change → atomic save + event.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, relative, basename, dirname, isAbsolute } from 'node:path';
import { loadConfig, requiredChecks, validateConfig, CONFIG_FILE, UI_CHECKS, FLOW_SURFACES } from './config.mjs';
import { createRun, loadRun, saveState, withLock, transition, setCurrent, pidAlive, readEvents, TERMINAL, RUN_ID } from './state.mjs';
import { evidenceStatus, PLAN_REVIEWS } from './verdict.mjs';
import { treeHash, repoRoot } from './tree-hash.mjs';
import { validatePlan, hashPlan, flowsNone } from './plan.mjs';
import { planLayoutErrors, LAYOUT_FIX, proposeLayout, layoutCommand, layoutViolations } from './layout.mjs';
import { maskSecrets } from './mask.mjs';
import { failingTests } from './test-names.mjs';
import { verdict as judge } from './verdict.mjs';
import { baseId, changedManifests, changed3d, UI_FILE } from './deps.mjs';
import { spawnSync } from 'node:child_process';
import { writeFileSync, rmSync, readdirSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { renderStatus, renderReport } from './render.mjs';
import { runTree } from './proc.mjs';
import { browseDir, stopCheck } from './browse/client.mjs';
import { REPORT_DIR } from './tree-hash.mjs';
import { detectConfig, writeConfig, projectType } from './setup.mjs';
import { shortcutDebt } from './debt.mjs';
import { planWaves, overlaps } from './parallel.mjs';
import { detectQa } from './qa.mjs';
import { renderShip } from './ship.mjs';
import { loadRuns, retroMetrics, renderRetro } from './retro.mjs';
import { addLearning, refreshLearnings } from './learn.mjs';
import { bridgeScan, listDevices } from './ios.mjs';
import { stateRoot } from './state.mjs';
import { alwaysCommands } from './commands-always.mjs';
import { setupCommands, cancelAll } from './commands-setup.mjs';
import { isOurStatusLine } from './install.mjs';
import { readJson, which } from './cli-util.mjs';
import { claudeDir, guardOn, planApprovalOn, globalConfig } from './home.mjs';
import { limitOr } from './loop.mjs';
import { browseCommands } from './commands-browse.mjs';
import { teamCommands, excludeWorktrees } from './commands-team.mjs';
import { skillCommands } from './commands-skill.mjs';
import { ttyCommands } from './commands-tty.mjs';
import { readLoop, endLoop } from './loop.mjs';
import { flowCommands, questionPrefs, activeDecisions } from './commands-flow.mjs';
import { parsePlanDoc } from './plandoc.mjs';
import { filterQuestions } from './questions.mjs';
import { gitMetrics, renderGitRetro } from './retro.mjs';
import { listLearnings, distillLearnings } from './learn.mjs';
import { modelCommands, probeModels } from './commands-models.mjs';
import { tokenCommands } from './tokens.mjs';
import { researchCommands, approveProposal } from './commands-research.mjs';
import { opsCommands } from './commands-ops.mjs';
import { iosExtra } from './commands-ios.mjs';
import { android } from './commands-android.mjs';
import { telemetryCommands } from './telemetry.mjs';
import { gbrainCommands } from './commands-gbrain.mjs';
import { designCommands } from './commands-design.mjs';
import { pairCommands } from './commands-pair.mjs';
import { helpCommands } from './commands-help.mjs';
import { threeDCommands } from './commands-3d.mjs';
import { delegateCommands } from './commands-delegate.mjs';

const TEMPLATE = fileURLToPath(new URL('../../templates/report.md', import.meta.url));

const MODES = ['quick', 'standard', 'full'];
const REVIEW_KINDS = ['plan-critic', 'product', 'spec', 'quality', 'security', 'design'];
const LEVEL_ORDER = { HIGH: 3, MED: 2, LOW: 1 };

export const fail = (msg) => { throw new Error(msg); };
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// G41 (run 20261202-0757-da3c): RUN_ID is newRunId's form (state.mjs). Security review F4: Before, report, ship and worktree add put the
// runId read from the run's state into the folders they write, so a state directory a .git file (gitdir:) moved out of .git could hold a
// state whose runId ../.. led out of the repository; now such a run writes nothing (mis resume checks its argument the same way, F2)
const runFolder = (s) => (RUN_ID.test(s.runId) ? s.runId : fail('the run state names no run id of the form 20261202-0757-da3c, so nothing is written'));
// Security review F6: Before, a current file naming another folder (../ to another repository's run) made every recording command write
// that run; now a run counts only in its own run id's folder under the state directory. L4 (run 20261207-1645-6974): Before, compared as
// written, so runs/<id> as a link to a folder elsewhere passed; now by real path
const ownFolder = (run) => {
  runFolder(run.state);
  if (realpathSync(run.dir) !== join(realpathSync(run.root), 'runs', run.state.runId)) fail('the run state is not the run its folder names, so nothing is written');
  return run;
};

function requireRun(cwd) {
  const run = loadRun(cwd);
  if (!run) fail('no active run (start one with `mis start --input <file|text>`)');
  return ownFolder(run);
}

function mutate(cwd, fn) {
  const run = requireRun(cwd);
  return withLock(run, () => {
    const fresh = loadRun(cwd, run.state.runId); // re-read under lock
    Object.assign(run, fresh, { reclaimedLock: run.reclaimedLock });
    const { event, result } = fn(run);
    if (!event) return result; // G3 (run 20261201-1556-f925): nothing changed (the current plan set again during execution), nothing saved
    run.state.lastTree = treeHash(cwd); // for `mis resume`: what changed since the last recorded event
    saveState(run, { ...event, ...run.auto }); // what a run recorded by itself: an unattended run's autoApproval (G10), any run's extendedTo (G27)
    return result;
  });
}

/** G49 (run 20261216-1039-cadc): runs fn under the run lock mutate takes, for the runner's main-tree snapshots. withLock is not reentrant
 *  (state.mjs): fn must not call mutate or anything that does (it would wait for its own lock). */
export function withRunLock(cwd, fn) {
  return withLock(requireRun(cwd), fn);
}

function needState(run, allowed, what) {
  if (!allowed.includes(run.state.state)) fail(`${what} is not allowed in state ${run.state.state}`);
}

function flag(args, name) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || v.startsWith('--')) fail(`${name} needs a value`);
  args.splice(i, 2);
  return v;
}

function readJsonArg(cwd, arg) {
  if (!arg) fail('missing JSON argument');
  const p = resolve(cwd, arg);
  const text = arg === '-' ? readFileSync(0, 'utf8') : existsSync(p) ? readFileSync(p, 'utf8') : arg;
  try { return JSON.parse(text); } catch (e) { return fail(`invalid JSON: ${e.message}`); }
}

const hashes = (cwd) => ({ treeHash: treeHash(cwd), configHash: loadConfig(repoRoot(cwd)).configHash });
// G13: with the guard off no guard question was shown; read once per approval, spread into its record and its event (apart from G10's auto)
const guardMark = () => (guardOn() ? {} : { guardOff: true });

function needsApproval(s) { return s.mode !== 'quick' || s.riskFlags.length > 0; }

/** After plan/mode change: raise mode for risk or a 3D plan, and settle PLANNING ⇄ AWAITING_APPROVAL. An amend (G3, run
 *  20261201-1556-f925) goes back to AWAITING_APPROVAL when the plan needs approval and otherwise keeps its state (never PLANNING). */
function settle(s, amend = false) {
  const quick = s.mode === 'quick';
  if (s.riskFlags.length && quick) {
    s.mode = 'standard';
    s.modeReasons.push(`raised to standard: risk flags ${s.riskFlags.join(', ')}`);
  }
  // G3 (run 20261201-1556-f925): a 3D plan is raised like a risk flag (3d.md 3.2), so it needs plan approval; with both, both reasons
  if (s.plan?.['3d'] === true && quick) {
    s.mode = 'standard';
    s.modeReasons.push('raised to standard: a 3D plan ("3d": true)');
  }
  if (amend) { if (needsApproval(s)) transition(s, 'AWAITING_APPROVAL'); return; }
  const want = s.plan && s.mode && needsApproval(s) ? 'AWAITING_APPROVAL' : 'PLANNING';
  if (s.state !== want) transition(s, want);
}

function openAmbiguities(s, cwd) {
  const cfg = loadConfig(repoRoot(cwd)).config;
  const min = LEVEL_ORDER[cfg?.interview.threshold ?? 'HIGH'];
  return s.interview.filter((q) => !q.answer && LEVEL_ORDER[q.impact] >= min);
}

/** G51 (run 20261217-0807-8858): a Standard or Full run whose plan has ui: true or whose repository has a web, cli, ios or android surface names its user flows. */
function flowsNeeded(s, surfaces) {
  return (s.mode === 'standard' || s.mode === 'full') && (s.plan?.ui === true || surfaces.some((p) => FLOW_SURFACES.includes(p.profile)));
}

/** Gates shared by `approve plan`, the quick-mode direct start and an unattended run's own plan approval (beginExecution). */
function executionGates(s, cwd) {
  if (!s.plan) fail('no plan (mis plan set <file>)');
  if (!s.mode) fail('mode not set (mis mode set <quick|standard|full> --reason <text>)');
  if (s.mode !== 'quick') {
    const critic = s.reviews.filter((r) => r.kind === 'plan-critic' && r.planHash === s.planHash).at(-1);
    if (!critic) fail('plan-critic review for the current plan is missing (mis review add plan-critic <file>)');
    if (critic.blocking > 0) fail(`plan-critic review has ${critic.blocking} blocking issue(s); revise the plan`);
  }
  if (s.mode === 'full') {
    const product = s.reviews.filter((r) => r.kind === 'product' && r.planHash === s.planHash).at(-1);
    if (!product) fail('full mode: product review of the current plan is missing (mis review add product -)');
    if (product.blocking > 0) fail(`product review has ${product.blocking} blocking issue(s); revise the plan`);
    if (s.plan.ui && !s.notes.some((n) => n.kind === 'design' && n.planHash === s.planHash)) fail('full mode UI project: record the chosen design for the current plan first (design-explore, then mis note design -)');
  }
  // P1, user decision 2026-11-16: the light design step's lines are read here, not by mis note design (Full's note stays free-form).
  if (s.mode === 'standard' && s.plan.ui) {
    const note = s.notes.filter((n) => n.kind === 'design' && n.planHash === s.planHash).at(-1);
    if (!note) fail('standard mode UI plan: do the light design step (design-explore) and record it for the current plan first: mis note design - with BRIEF:, STACK: and 3D: lines');
    const missing = ['BRIEF', 'STACK', '3D'].filter((k) => !new RegExp(`^${k}:[ \\t]*\\S`, 'mi').test(note.text)).map((k) => `${k}:`);
    if (missing.length) fail(`standard mode UI plan: the latest design note for the current plan is missing ${missing.join(', ')}; BRIEF:, STACK: and 3D: must each be at the start of a line (no list marker or indent), with text after the colon on the same line; record the light design step again: mis note design -`);
  }
  // G51 (run 20261217-0807-8858): Before, a plan with user-facing screens needed no flows; now the plan names them (or says none: <why>) before approval
  if (!s.plan.flows?.length && flowsNeeded(s, detectQa(repoRoot(cwd), { surfacesOnly: true }).profiles)) fail('the plan needs user flows: add "flows" to the plan ("<id> (web|cli|ios|android|desktop): <steps>" from the acceptance criteria, or ["none: <why>"] when no user-facing behavior changes; refused with ui: true), then mis plan set');
  const open = openAmbiguities(s, cwd);
  if (open.length) fail(`unresolved ambiguity: ${open.map((q) => `${q.id} (${q.impact}) ${q.question}`).join('; ')}`);
}

/** G17: executionGates for the Stop hook's loop, which must not throw: null when they pass, else the first refusal. */
export function gateRefusal(s, cwd) {
  try { executionGates(s, cwd); return null; } catch (e) { return e.message; }
}

/** Move into EXECUTING: quick low-risk runs may skip approval; an unattended run (G10, pre-approved by the user at
 *  `mis start --unattended`) records the plan approval itself once the same gates pass; everything else must be approved already. */
function beginExecution(run, cwd) {
  const s = run.state;
  if (s.state === 'PLANNING' || s.state === 'AWAITING_APPROVAL') {
    // G3 (run 20261201-1556-f925): an amended plan is never approved by the run itself, so after an amend an unattended run asks too
    if (needsApproval(s) && (!s.unattended || s.planAmended)) fail(`plan approval required before execution (mode ${s.mode ?? 'unset'}${s.riskFlags.length ? ', risk flags' : ''}): mis approve plan`);
    executionGates(s, cwd);
    if (needsApproval(s)) {
      s.approvals.push({ action: 'plan', auto: true, ...hashes(cwd), planHash: s.planHash, mode: s.mode, at: new Date().toISOString() }); // X7: mode
      run.auto = { ...run.auto, autoApproval: 'plan' };
    }
    transition(s, 'EXECUTING');
  } else if (s.state === 'VERIFYING') transition(s, 'EXECUTING');
}

// ---------------------------------------------------------------- commands

function start(args, cwd) {
  const planDoc = flag(args, '--plan');
  const input = flag(args, '--input') ?? planDoc;
  // flag() reads only the first of each; a second one left over could carry --unattended past the guard's check of the values
  if (args.includes('--input') || args.includes('--plan')) fail('--input and --plan may each be given once');
  if (!input) fail('usage: mis start --input <file|text> [--plan <plan.md>] [--unattended] [--fast]');
  // G10: only the exact word the guard asks about turns it on; any other spelling is refused, never read either way
  const odd = args.find((a) => /unattended/i.test(a) && a !== '--unattended');
  if (odd) fail(`${odd}: only the exact word --unattended starts an unattended run`);
  const unattended = args.includes('--unattended'), fast = args.includes('--fast'); // G45: fast changes no gate, only how many implementers run at once
  const fromDoc = planDoc ? planFromDoc(cwd, planDoc) : null;
  const root = repoRoot(cwd);
  const prev = loadRun(cwd);
  if (prev && !TERMINAL.includes(prev.state.state)) fail(`active run ${prev.state.runId} is ${prev.state.state}; resume it or \`mis cancel\` first`);
  // G45 (run 20261215-1322-e1d4): Before, a new run could start over the previous run's WIP commit; now it is refused until the commit is off the branch
  const left = prev ? wipOnBranch(prev.state, root) : [];
  if (left.length) fail(`run ${prev.state.runId} left WIP commit(s) on the branch (${left.map((w) => w.commit.slice(0, 7)).join(', ')}): run \`mis worktree unwip\`, then mis start again`);
  const cfg = loadConfig(root);
  if (cfg.errors.length) fail(`.make-it-ship.json invalid: ${cfg.errors.join('; ')}`);
  const p = resolve(cwd, input);
  const inp = existsSync(p) && !input.includes('\n')
    ? { kind: 'file', ref: relative(root, p), sha256: sha256(readFileSync(p)) }
    : { kind: 'text', text: input };
  let baseCommit = null;
  try { baseCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* no commits yet */ }
  const run = createRun(cwd, { input: inp, baseCommit, configHash: cfg.configHash, maxRuntimeMinutes: cfg.config?.limits.maxRuntimeMinutes ?? 120, unattended, fast });
  const out = { runId: run.state.runId, state: run.state.state, ...(unattended ? { unattended } : {}), ...(fast ? { fast } : {}), config: cfg.exists ? 'ok' : 'missing (run `mis init`)' };
  if (fromDoc) Object.assign(out, setPlan(cwd, fromDoc), { tasks: fromDoc.tasks.map((t) => `${t.id}: ${t.title}`) });
  return out;
}

/** Plan JSON from a plan document (docs/make-it-ship/plans/<slug>.md); refuses missing sections and schema errors. */
function planFromDoc(cwd, file) {
  const p = resolve(cwd, file);
  if (!existsSync(p)) fail(`plan document not found: ${file}`);
  const { plan: pl, missing } = parsePlanDoc(readFileSync(p, 'utf8'));
  if (missing.length) fail(`plan document is missing: ${missing.join(', ')}`);
  const errs = validatePlan(pl);
  if (errs.length) fail(`plan invalid: ${errs.join('; ')}`);
  checkLayout(cwd, pl);
  return pl;
}

/** Plan stage: with a "layout" in the config, refuse planned files outside it (user decision 2026-10-22).
 * D3: an invalid config fails closed (its layout cannot be read), as `mis start` does. */
function layoutErrors(cwd, p) {
  const c = loadConfig(repoRoot(cwd));
  if (c.errors.length) return [`.make-it-ship.json invalid: ${c.errors.join('; ')} (the layout cannot be checked; fix the config, then mis approve config during a run)`];
  return planLayoutErrors(p, c.config?.layout);
}
function checkLayout(cwd, p) {
  const c = loadConfig(repoRoot(cwd));
  if (c.errors.length) fail(`.make-it-ship.json invalid: ${c.errors.join('; ')}`); // D3: same refusal as mis start
  const errs = layoutErrors(cwd, p);
  if (errs.length) fail(`plan does not follow the project layout (.make-it-ship.json "layout"):\n${errs.map((e) => `- ${e}`).join('\n')}\n${LAYOUT_FIX}`);
}

// G3 (run 20261201-1556-f925): a task the new plan keeps as it was (id, title, acceptance, files, dependsOn; missing reads as []) keeps
// its status and counters; a new or changed one starts over. A task with an unmerged worktree may not be dropped or changed on any set:
// mis worktree merge needs its task, and the verdict waits for the merge.
// G49 (run 20261216-1039-cadc): Before, design, tests and testCommand were not part of the key; now a change to any restarts the task
const taskKey = (t) => JSON.stringify([t.title, t.acceptance, t.files ?? [], t.dependsOn ?? [], t.design ?? '', t.tests ?? [], t.testCommand ?? []]);
function carryTasks(s, tasks) {
  const old = new Map((s.plan?.tasks ?? []).map((t) => [t.id, t]));
  const kept = (t) => old.has(t.id) && taskKey(old.get(t.id)) === taskKey(t);
  for (const [id, w] of Object.entries(s.worktrees ?? {})) {
    if (tasks.some((t) => t.id === id && kept(t))) continue;
    if (!w.merged) fail(`task ${id} has an unmerged worktree (${w.branch}): a plan that drops or changes it is refused; keep the task as it is, or finish and merge it first (mis worktree merge ${id})`);
    // X6 (run 20261207-1645-6974): Before, a task the new plan restarts kept its merged worktree's record, so mis worktree add refused it
    // (already has a worktree); now the record goes with the task as it was
    delete s.worktrees[id];
  }
  return tasks.map((t) => {
    if (!kept(t)) return { ...t, status: 'TODO', attempts: 0 };
    const { status, attempts, extraAttempts, failedSeq, startSeq } = old.get(t.id);
    return { ...t, status, attempts, extraAttempts, failedSeq, startSeq }; // an unset counter stays unset (JSON drops undefined)
  });
}

function setPlan(cwd, p) {
  const planHash = hashPlan(p);
  return mutate(cwd, (run) => {
    const s = run.state;
    // G3 (run 20261201-1556-f925): Before, a running plan could not change; now a set in EXECUTING or VERIFYING amends it
    needState(run, ['PLANNING', 'AWAITING_APPROVAL', 'EXECUTING', 'VERIFYING'], 'plan set');
    const amend = s.state === 'EXECUTING' || s.state === 'VERIFYING';
    if (amend && planHash === s.planHash) return { result: { state: s.state, planHash, mode: s.mode, unchanged: 'this is the current plan (same planHash): nothing changed' } };
    s.plan = { ...p, tasks: carryTasks(s, p.tasks) };
    s.planHash = planHash;
    s.riskFlags = p.riskFlags ?? [];
    if (amend) s.planAmended = true; // for the rest of the run: the verdict, beginExecution, mode set, the loop, resume and status read it
    settle(s, amend);
    // review F8: the verdict reads this mark in any state (mis cancel leaves AWAITING_APPROVAL too); only mis approve plan clears it
    if (amend && s.state === 'AWAITING_APPROVAL') s.approvalPending = true;
    return { event: { type: 'plan', planHash, tasks: p.tasks.length, ...(amend ? { amended: true } : {}) }, result: { state: s.state, planHash, mode: s.mode } };
  });
}

function plan([sub, file], cwd) {
  if (sub === 'check' && file) {
    const p = resolve(cwd, file);
    if (!existsSync(p)) fail(`plan document not found: ${file}`);
    const { plan: pl, missing } = parsePlanDoc(readFileSync(p, 'utf8'));
    const errors = missing.length ? [] : validatePlan(pl);
    if (!missing.length && !errors.length) errors.push(...layoutErrors(cwd, pl));
    const out = { ok: !missing.length && !errors.length, missing, errors, tasks: pl.tasks.length, howToRun: pl.howToRun, ui: pl.ui === true };
    if (!out.ok) { console.log(JSON.stringify(out, null, 2)); process.exitCode = 1; return undefined; }
    return out;
  }
  if (sub !== 'set' || !file) fail('usage: mis plan set <json-file|-> | check <plan.md>');
  const p = readJsonArg(cwd, file);
  const errs = validatePlan(p);
  if (errs.length) fail(`plan invalid: ${errs.join('; ')}`);
  checkLayout(cwd, p);
  return setPlan(cwd, p);
}

function mode([sub, m, ...rest], cwd) {
  const reason = flag(rest, '--reason');
  if (sub !== 'set' || !MODES.includes(m)) fail('usage: mis mode set <quick|standard|full> --reason <text>');
  if (!reason) fail('--reason is required');
  return mutate(cwd, (run) => {
    const s = run.state;
    needState(run, ['PLANNING', 'AWAITING_APPROVAL'], 'mode set');
    if (m === 'quick' && s.riskFlags.length) fail(`risk flags (${s.riskFlags.join(', ')}) require standard or full`);
    if (m === 'quick' && s.plan?.['3d'] === true) fail('a 3D plan ("3d": true) requires standard or full'); // G3 (run 20261201-1556-f925)
    // G3: an approved run is back here only by an amend; quick would drop the spec review and the qa-* checks it was approved with
    if (m === 'quick' && s.mode !== 'quick' && (s.planAmended || s.approvals.some((a) => a.action === 'plan'))) fail('an approved run cannot be lowered to quick');
    // X7 (run 20261207-1645-6974): Before, only quick was refused, so a run approved in full could go to standard and drop the product
    // review; now no mode below the highest one a plan approval recorded (an approval recorded before this change names none: the current
    // mode counts for it)
    const approved = Math.max(-1, ...s.approvals.filter((a) => a.action === 'plan').map((a) => MODES.indexOf(a.mode ?? s.mode)));
    if (MODES.indexOf(m) < approved) fail(`an approved run cannot be lowered below ${MODES[approved]}`);
    s.mode = m;
    s.modeReasons = [reason];
    settle(s);
    return { event: { type: 'mode', mode: m, reason }, result: { mode: m, state: s.state } };
  });
}

function interview([sub, ...rest], cwd) {
  if (sub === 'add') {
    const q = readJsonArg(cwd, rest[0]);
    if (typeof q.question !== 'string' || !q.question.trim()) fail('interview item needs "question"');
    if (!Object.hasOwn(LEVEL_ORDER, q.impact)) fail('interview item needs "impact": HIGH|MED|LOW');
    if (q.qid !== undefined && !/^[a-z0-9][a-z0-9-]{1,63}$/.test(q.qid)) fail('"qid" must be kebab-case (a stable id for question preferences)');
    // plan-tune: a skip preference resolves non-HIGH items with their stated default; HIGH items are always asked.
    const skipped = filterQuestions([q], questionPrefs(cwd)).skip.length > 0;
    return mutate(cwd, (run) => {
      const s = run.state;
      if (TERMINAL.includes(s.state)) fail(`run is ${s.state}`);
      const item = { id: `Q${s.interview.length + 1}`, question: q.question, impact: q.impact, why: q.why ?? null, answer: null,
        ...(q.qid ? { qid: q.qid } : {}), ...(q.default ? { default: q.default } : {}) };
      if (skipped) Object.assign(item, { answer: `${q.default ?? 'the stated default'} (skipped by the user's question preference)`, skippedByPreference: true });
      s.interview.push(item);
      return { event: { type: 'interview-add', id: item.id, impact: item.impact }, result: item };
    });
  }
  if (sub === 'resolve') {
    const [id, ...answer] = rest;
    if (!id || !answer.length) fail('usage: mis interview resolve <id> <answer>');
    return mutate(cwd, (run) => {
      const q = run.state.interview.find((x) => x.id === id);
      if (!q) fail(`no interview item ${id}`);
      q.answer = answer.join(' ');
      return { event: { type: 'interview-resolve', id }, result: q };
    });
  }
  return fail('usage: mis interview <add <json>|resolve <id> <answer>>');
}

const pastDeadline = (s) => s.deadlineAt && Date.now() > Date.parse(s.deadlineAt);
// G49 (run 20261216-1039-cadc): Before, limits read the config of cwd's repository; now root may name another (check's configRoot)
const limits = (cwd, root = cwd) => loadConfig(repoRoot(root)).config?.limits ?? { maxAttemptsPerTask: 2, maxRuntimeMinutes: 120 };
/** G10, G27: past the deadline every run extends it itself (no time cap, no question), recorded as an automatic continue; the
 *  command's event carries the new deadline as extendedTo. */
function extendDeadline(run, lim) {
  const s = run.state;
  s.deadlineAt = new Date(Date.now() + lim.maxRuntimeMinutes * 60000).toISOString();
  s.approvals.push({ action: 'continue', auto: true, deadlineAt: s.deadlineAt, at: new Date().toISOString() });
  run.auto = { ...run.auto, extendedTo: s.deadlineAt };
}

function approve([what, id, ...rest], cwd) {
  if (what === 'proposal') return approveProposal(id, cwd, rest); // self-improve: no run needed; the guard asks when it is on
  if (what === 'continue') return approveContinue(id, cwd);
  if (what === 'config') return approveConfig(cwd);
  if (what !== 'plan') fail('usage: mis approve <plan|continue <task>|config|proposal <id>>');
  return mutate(cwd, (run) => {
    const s = run.state;
    needState(run, ['PLANNING', 'AWAITING_APPROVAL'], 'approve plan');
    executionGates(s, cwd);
    // G21: with plan approval on the guard shows this question even when it is off, so guardOff only when both are off
    const h = hashes(cwd), g = planApprovalOn() ? {} : guardMark();
    s.approvals.push({ action: 'plan', ...h, planHash: s.planHash, mode: s.mode, at: new Date().toISOString(), ...g }); // X7: the mode set may not go below
    delete s.approvalPending; // review F8: the amend's mark (setPlan)
    transition(s, 'EXECUTING');
    return { event: { type: 'approve', action: 'plan', ...h, ...g }, result: { state: s.state } };
  });
}

/** The user accepts the current .make-it-ship.json after it changed during the run. */
function approveConfig(cwd) {
  return mutate(cwd, (run) => {
    const s = run.state;
    if (TERMINAL.includes(s.state)) fail(`run is ${s.state}`);
    const { configHash } = loadConfig(repoRoot(cwd)), g = guardMark();
    s.approvals.push({ action: 'config', configHash, at: new Date().toISOString(), ...g });
    return { event: { type: 'approve', action: 'config', configHash, ...g }, result: { configHash } };
  });
}

/** G27: one more attempt for a task that failed at its retry limit, before the report (the run went on without it). A limit block
 *  written before G27 is lifted as before, whatever task is named: deadline extended, its blocked task granted one more attempt. */
function approveContinue(id, cwd) {
  const lim = limits(cwd);
  return mutate(cwd, (run) => {
    const s = run.state, g = guardMark();
    if (s.state === 'BLOCKED') {
      if (s.blockKind !== 'limit') fail('approve continue only lifts a runtime/retry limit block');
      if (s.blockedTask) {
        const t = s.plan.tasks.find((x) => x.id === s.blockedTask);
        t.extraAttempts = (t.extraAttempts ?? 0) + 1;
      }
      s.state = s.blockedFrom;
      s.deadlineAt = new Date(Date.now() + lim.maxRuntimeMinutes * 60000).toISOString();
      Object.assign(s, { blockedReason: null, blockKind: null, blockedTask: null, blockedFrom: null });
      s.approvals.push({ action: 'continue', at: new Date().toISOString(), ...g });
      return { event: { type: 'approve', action: 'continue', ...g }, result: { state: s.state, deadlineAt: s.deadlineAt } };
    }
    if (TERMINAL.includes(s.state)) fail(`run is ${s.state}: a finished run gets no more attempts — start a follow-up run (mis start)`);
    if (!id) fail('usage: mis approve continue <task> (one more attempt for a FAILED task at its retry limit)');
    const t = s.plan?.tasks.find((x) => x.id === id);
    if (!t) fail(`no task ${id} in plan`);
    const max = lim.maxAttemptsPerTask + (t.extraAttempts ?? 0);
    if (t.status !== 'FAILED') fail(`task ${id} is ${t.status}: mis approve continue grants an attempt only to a FAILED task at its retry limit`);
    if (t.attempts < max) fail(`task ${id} is below its retry limit (${t.attempts} of ${max} attempts): retry it with mis task ${id} retry`);
    t.extraAttempts = t.attempts - lim.maxAttemptsPerTask + 1; // exactly one attempt past those made, also after the limit was lowered
    s.approvals.push({ action: 'continue', task: id, at: new Date().toISOString(), ...g });
    return { event: { type: 'approve', action: 'continue', task: id, ...g },
      result: { id, state: s.state, attempts: t.attempts, maxAttempts: t.attempts + 1, next: `mis task ${id} retry (after a root-cause note since its last failure)` } };
  });
}

/** Strict review header: `BLOCKING: n` and `MAJOR: n` must each appear exactly once. */
export function parseReview(text) {
  const count = (key) => {
    const m = [...text.matchAll(new RegExp(`^${key}:[ \\t]*(\\d+)[ \\t]*$`, 'gm'))];
    if (m.length !== 1) fail(`review must contain exactly one "${key}: <number>" line (found ${m.length})`);
    return Number(m[0][1]);
  };
  return { blocking: count('BLOCKING'), major: count('MAJOR') };
}

/**
 * A code review that lets the run pass (BLOCKING 0) must show it looked at this change (review 2026-11-10, ISSUE-004): a body
 * beyond the header, a VERDICT line (when given) that agrees with the counts, and at least one changed file named. Returns
 * the changed files it names (its scope). Only checked when added, so reviews already recorded keep counting.
 */
export function reviewScope(text, counts, changed) {
  const v = text.match(/^VERDICT:[ \t]*(\S+)/m)?.[1]?.toUpperCase();
  if (v && ['SHIP', 'PASS', 'ACCEPT', 'APPROVE'].includes(v) && counts.blocking > 0) fail(`VERDICT ${v} contradicts BLOCKING: ${counts.blocking}`);
  if (v && ['FAIL', 'FIX-FIRST', 'REJECT'].includes(v) && counts.blocking === 0 && counts.major === 0) fail(`VERDICT ${v} contradicts BLOCKING: 0 and MAJOR: 0`);
  if (counts.blocking > 0) return [];
  const body = text.replace(/^(VERDICT|BLOCKING|MAJOR):.*$/gm, '').replace(/[\s#*`>|_-]+/g, '');
  if (body.length < 20) fail('review has no body: a passing review must say what it checked (files, criteria, what was not checked)');
  // the path or file name as its own token: a.js must not count inside data.json
  const named = (n) => new RegExp(`(?<![\\w./-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-]|\\.\\w)`).test(text);
  const scope = changed.filter((f) => named(f) || named(f.split('/').pop()));
  if (changed.length && !scope.length) fail(`review names none of the changed files (${changed.slice(0, 10).join(', ')}${changed.length > 10 ? ', …' : ''}): a passing review must cite what it reviewed (file:line)`);
  return scope;
}

/** G51 (run 20261217-0807-8858): Before, a passing design review needed only a changed file; now it cites a screenshot (an existing .png inside the repository, relative to its root) and DESIGN.md when there is one. */
function designEvidence(text, root) {
  const real = realpathSync(root);
  const shot = (text.match(/[^\s`'"()<>[\]*]+\.png\b/gi) ?? []).some((p) => {
    if (isAbsolute(p)) return false;
    try { const f = realpathSync(resolve(root, p)); return !relative(real, f).startsWith('..') && statSync(f).isFile(); } catch { return false; }
  });
  const missing = [...(shot ? [] : ['an existing .png screenshot path inside the repository (relative to its root, e.g. docs/make-it-ship/<run>/screens/<flow>-1.png)']),
    ...(existsSync(join(root, 'DESIGN.md')) && !text.includes('DESIGN.md') ? ['the name DESIGN.md'] : [])];
  if (missing.length) fail(`a passing design review must cite ${missing.join(' and ')}`);
}

function review([sub, kind, file], cwd) {
  if (sub !== 'add' || !REVIEW_KINDS.includes(kind) || !file) fail(`usage: mis review add <${REVIEW_KINDS.join('|')}> <md-file|->`);
  const src = resolve(cwd, file);
  if (file !== '-' && !existsSync(src)) fail(`review file not found: ${file}`);
  const text = file === '-' ? readFileSync(0, 'utf8') : readFileSync(src, 'utf8');
  const counts = parseReview(text);
  return mutate(cwd, (run) => {
    const s = run.state;
    const reopen = s.state === 'REPORTED' && !PLAN_REVIEWS.includes(kind);
    if (TERMINAL.includes(s.state) && !reopen) fail(`run is ${s.state}`);
    const tree = treeHash(cwd);
    let scope;
    if (!PLAN_REVIEWS.includes(kind)) {
      // the code under review: files changed since the run started, without mis's own folder (plans, reports)
      const changed = changedFiles(repoRoot(cwd), s.baseCommit, tree).map((c) => c.path.split(' → ').pop()).filter((f) => !f.startsWith(`${REPORT_DIR}/`));
      scope = reviewScope(text, counts, changed);
    }
    if (kind === 'design' && counts.blocking === 0) designEvidence(text, repoRoot(cwd));
    if (reopen) transition(s, 'VERIFYING');
    const n = s.reviews.length + 1;
    mkdirSync(join(run.dir, 'reviews'), { recursive: true });
    const dest = `reviews/${n}-${kind}.md`;
    writeFileSync(join(run.dir, dest), text);
    const rec = { kind, treeHash: tree, planHash: s.planHash, ...counts, file: dest, at: new Date().toISOString(),
      runId: s.runId, baseCommit: s.baseCommit ?? null, sha256: createHash('sha256').update(text).digest('hex'), ...(scope ? { scope } : {}) };
    s.reviews.push(rec);
    if (!reopen) return { event: { type: 'review', kind, ...counts }, result: rec };
    const reopened = 'REPORTED -> VERIFYING';
    return { event: { type: 'review', kind, ...counts, reopened }, result: { ...rec, reopened, next: 'the reported run was reopened for this review; run mis report again for the final verdict' } };
  });
}

function task([id, action], cwd) {
  if (!id || !['start', 'done', 'fail', 'retry', 'release'].includes(action)) fail('usage: mis task <id> <start|done|fail|retry|release>');
  const lim = limits(cwd);
  return mutate(cwd, (run) => {
    const s = run.state;
    const t = s.plan?.tasks.find((x) => x.id === id);
    if (!t) fail(`no task ${id} in plan`);
    const late = (action === 'start' || action === 'retry') && !TERMINAL.includes(s.state) && pastDeadline(s);
    if (action === 'retry') {
      if (t.status !== 'FAILED') fail(`task ${id} is ${t.status}; only a FAILED task can be retried`);
      needState(run, ['EXECUTING', 'VERIFYING'], 'task retry'); // a finished run gets no limit event either
      const max = lim.maxAttemptsPerTask + (t.extraAttempts ?? 0);
      // G27: nothing waits for the user: the task stays FAILED, the run stays as it is (the verdict names the task)
      if (t.attempts >= max) {
        return { event: { type: 'limit', task: id, attempts: t.attempts, max }, result: { id, status: t.status, attempts: t.attempts, state: s.state,
          next: `task ${id} hit the retry limit (${t.attempts} attempts, max ${max}): it stays FAILED and the run goes on with the other tasks (the report lists it); mis approve continue ${id} grants one more attempt before the report (the user's call)` } };
      }
      const rc = s.notes.filter((n) => n.kind === 'rootcause' && n.task === id && n.seq > (t.failedSeq ?? 0));
      if (!rc.length) fail(`no root-cause note since task ${id} failed: investigate, then mis note rootcause ${id} - (REPRODUCTION/HYPOTHESIS/EVIDENCE)`);
      if (s.state === 'VERIFYING') transition(s, 'EXECUTING');
      t.status = 'IN_PROGRESS';
      t.attempts += 1;
      t.startSeq = s.delegSeq = (s.delegSeq ?? 0) + 1;
    } else if (action === 'release') {
      // G49 (run 20261216-1039-cadc): the runner's case, no provider could try the task: back to TODO with the attempt its start took. Only a
      // task whose delegation notes since its last start are all exhausted (and there is one) may go back; a session-started task has none
      needState(run, ['EXECUTING', 'VERIFYING'], 'task release');
      if (t.status !== 'IN_PROGRESS') fail(`task ${id} is ${t.status}, not IN_PROGRESS`);
      const since = s.notes.filter((n) => n.kind === 'delegation' && n.task === id && n.seq > (t.startSeq ?? 0));
      if (!since.length || since.some((n) => n.result !== 'exhausted')) fail(`task ${id} is released only when every delegation note since its start is exhausted (and there is one): no provider could try it`);
      t.status = 'TODO';
      t.attempts -= 1;
    } else if (action === 'start') {
      beginExecution(run, cwd);
      needState(run, ['EXECUTING'], 'task start');
      if (t.status === 'FAILED') fail(`task ${id} failed before; use mis task ${id} retry after recording a root cause`);
      if (t.status !== 'TODO') fail(`task ${id} is ${t.status}`);
      t.status = 'IN_PROGRESS';
      t.attempts += 1;
      t.startSeq = s.delegSeq = (s.delegSeq ?? 0) + 1; // G49: the marker mis task release compares delegation notes with (a counter: times can tie)
    } else {
      needState(run, ['EXECUTING', 'VERIFYING'], `task ${action}`);
      if (t.status !== 'IN_PROGRESS') fail(`task ${id} is ${t.status}, not IN_PROGRESS`);
      t.status = action === 'done' ? 'DONE' : 'FAILED';
      if (action === 'fail') t.failedSeq = s.seq = (s.seq ?? 0) + 1;
    }
    if (late) extendDeadline(run, lim); // after the retry limit: a retry it refuses starts no work and extends nothing
    return { event: { type: 'task', id, action, attempts: t.attempts }, result: { id, status: t.status, attempts: t.attempts, state: s.state } };
  });
}

// G49 (run 20261216-1039-cadc): Before, check read the checks and limits from cwd's own .make-it-ship.json; now opts.configRoot (in-process only,
// mis.mjs passes two arguments) names another root's, so the runner's worktree checks never read a config the worktree could have changed
async function check([name], cwd, opts = {}) {
  if (!name) fail('usage: mis check <name>');
  const root = repoRoot(cwd);
  const cfgRoot = opts.configRoot ? repoRoot(opts.configRoot) : root;
  const cfg = loadConfig(cfgRoot);
  if (cfg.errors.length) fail(`.make-it-ship.json invalid: ${cfg.errors.join('; ')}`);
  // 1) reserve an evidence id under the lock; 2) run the command WITHOUT the lock (parallel worktrees);
  // 3) record under the lock. A running/<pid>.json marker lets `mis resume` detect a killed check.
  const pre = mutate(cwd, (run) => {
    const s = run.state;
    if (TERMINAL.includes(s.state)) fail(`run is ${s.state}`);
    if (pastDeadline(s)) extendDeadline(run, limits(cwd, cfgRoot));
    s.evidenceSeq = (s.evidenceSeq ?? s.evidence.length) + 1;
    const id = `E${s.evidenceSeq}`;
    return { event: { type: 'check-start', id, check: name }, result: { id, dir: run.dir, runId: s.runId } };
  });
  const { id, dir } = pre;
  const marker = join(dir, 'running', `${process.pid}.json`);
  mkdirSync(join(dir, 'running'), { recursive: true });
  writeFileSync(`${marker}.tmp`, JSON.stringify({ pid: process.pid, id, check: name, startedAt: new Date().toISOString() }));
  renameSync(`${marker}.tmp`, marker);
  const checks = cfg.config?.checks ?? {}, def = Object.hasOwn(checks, name) ? checks[name] : undefined;
  const rec = { id, check: name, argv: def?.argv ?? null, exitCode: null, status: 'BLOCKED', reason: null,
    treeHash: treeHash(root), configHash: cfg.configHash, log: `logs/${id}.log`, startedAt: new Date().toISOString(), endedAt: null };
  let output = '';
  if (!def) rec.reason = cfg.exists ? `check "${name}" is not defined in .make-it-ship.json` : 'no .make-it-ship.json (run `mis init`)';
  else {
    const env = { CI: '1', ...process.env, MIS_CLI: fileURLToPath(new URL('../mis.mjs', import.meta.url)), MIS_CHECK: name };
    // G51 (run 20261217-0807-8858): only qa-flow gets a folder for its screenshots, under docs/make-it-ship (outside the tree hash)
    if (name === 'qa-flow') { env.MIS_SHOTS = join(root, REPORT_DIR, runFolder(pre), 'screens'); mkdirSync(env.MIS_SHOTS, { recursive: true }); }
    // The script's `mis browse` runs the check's own daemon, detached: outside the process group a timeout kills. Stop one a
    // killed check left before, and one the script left or a timeout cut off (even mid-start) after. A submodule or GIT_DIR
    // (another common dir) and a script that runs `mis browse` outside the repo (the per-user dir, which worktrees share) get
    // daemons this leaves alone: the idle timeout ends those.
    const daemon = browseDir(root, env);
    await stopCheck(daemon).catch(() => {});
    const r = await runTree(def.argv, { cwd: root, timeoutMs: def.timeoutSec * 1000, env });
    await stopCheck(daemon).catch(() => {});
    output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    if (r.error?.code === 'ENOENT') rec.reason = `command not found: ${def.argv[0]}`;
    else if (r.error?.code === 'ETIMEDOUT' || (r.signal && r.status === null)) rec.reason = `timed out after ${def.timeoutSec}s`;
    else if (r.error) rec.reason = `could not run: ${r.error.message}`;
    else { rec.exitCode = r.status; rec.status = r.status === 0 ? 'PASS' : 'FAIL'; }
  }
  rec.endedAt = new Date().toISOString();
  // ANSI codes go first, as for the failing tests' names (G14): one inside a secret hides it from the masking (G18)
  const masked = maskSecrets(stripVTControlCharacters(`$ ${(def?.argv ?? [name]).join(' ')}\n${output}${rec.reason ? `\n[make-it-ship] BLOCKED: ${rec.reason}\n` : ''}`));
  // G14: a FAIL names the failing tests, from the masked output (a secret in a test name is not stored)
  if (rec.status === 'FAIL') { const t = failingTests(masked); if (t.total) rec.failingTests = t; }
  // G51 (run 20261217-0807-8858): qa-flow's lines FLOW <id> PASS|FAIL, from the masked output, become evidence flows (the last line for an id wins)
  if (name === 'qa-flow') rec.flows = Object.fromEntries([...masked.matchAll(/^FLOW ([a-z0-9][a-z0-9-]*) (PASS|FAIL)[ \t]*$/gm)].map((m) => [m[1], m[2]]));
  writeFileSync(join(dir, rec.log), masked);
  return mutate(cwd, (run) => {
    const s = run.state;
    s.evidence.push(rec);
    rmSync(marker, { force: true });
    const tail = masked.split('\n').slice(-40).join('\n');
    const warnings = [];
    const manifests = cfg.config?.dependencyManifests ?? [];
    const changed = manifests.length ? changedManifests(root, s.baseCommit, rec.treeHash, manifests) : [];
    if (changed.length && !s.notes.some((n) => n.kind === 'dep')) {
      warnings.push(`dependency manifest changed (${changed.join(', ')}) without a recorded reason: remove the dependency or run mis note dep "<why>"; the verdict stays PARTIAL until then`);
    }
    return { event: { type: 'check', id, check: name, status: rec.status, exitCode: rec.exitCode }, result: { ...rec, warnings, tail } };
  });
}

/** Current hashes + required checks + dependency change, as verdict context. */
export function verdictContext(run, cwd) {
  const root = repoRoot(cwd);
  const cfg = loadConfig(root);
  const tree = treeHash(root);
  const manifests = cfg.config?.dependencyManifests ?? [];
  const changed = manifests.length ? changedManifests(root, run.state.baseCommit, tree, manifests) : [];
  // G3 (run 20261201-1556-f925): Before, 3D in the change went unseen; now a plan without "3d": true gets its 3D files and dependencies
  // (the verdict refuses them). A failed diff is its own reason, never a finding and never an exception: the status line and hooks call this.
  let undeclared3d = [], undeclared3dError = null;
  if (run.state.plan && run.state.plan['3d'] !== true) {
    try { undeclared3d = changed3d(root, run.state.baseCommit, tree); } catch (e) { undeclared3dError = `${e.stderr ?? ''}`.trim().split('\n').pop() || e.message; }
  }
  const ui = run.state.plan?.ui === true;
  // G3 (run 20261201-1556-f925): Before, a 3D plan's checks map was not read; now the 3D checks it marks run are required (requiredChecks)
  const checks3d = run.state.plan?.['3d'] === true ? run.state.plan['3dProposal']?.checks : null;
  const required = cfg.config ? requiredChecks(cfg.config, run.state.mode, ui, checks3d) : [];
  const surfaces = detectQa(root, { surfacesOnly: true }).profiles.map(({ profile, surface }) => ({ profile, surface }));
  if (cfg.config && run.state.mode && run.state.mode !== 'quick') {
    for (const p of surfaces) if (!required.includes(`qa-${p.profile}`)) required.push(`qa-${p.profile}`);
    // P1, user decision Q1: a ui plan on the web needs accessibility and layout checks, also before they are defined (MISSING)
    if (ui && surfaces.some((p) => p.profile === 'web')) for (const n of UI_CHECKS) if (!required.includes(n)) required.push(n);
  }
  // G51 (run 20261217-0807-8858): Before, flows were not read; now a run that needs them requires qa-flow unless the plan says none (a Quick plan requires nothing new)
  const flowsRequired = flowsNeeded(run.state, surfaces);
  if (cfg.config && flowsRequired && run.state.plan?.flows?.length && !flowsNone(run.state.plan) && !required.includes('qa-flow')) required.push('qa-flow');
  const s = run.state;
  const configChangedUnapproved = s.configHash !== cfg.configHash && !(s.approvals ?? []).some((a) => a.action === 'config' && a.configHash === cfg.configHash);
  return { treeHash: tree, configHash: cfg.configHash, required, flowsRequired, surfaces, configChangedUnapproved,
    wipOnBranch: wipOnBranch(s, root).map((w) => w.commit), dependencyChanged: changed.length > 0, changedManifests: changed, undeclared3d, undeclared3dError, configErrors: cfg.errors, configExists: cfg.exists };
}

function verdictCmd(args, cwd) {
  return mutate(cwd, (run) => {
    const s = run.state;
    const ctx = verdictContext(run, cwd);
    const v = judge(s, ctx);
    const cfgProblem = !ctx.configExists ? 'no .make-it-ship.json: no required checks are defined'
      : ctx.configErrors.length ? `.make-it-ship.json invalid: ${ctx.configErrors.join('; ')}` : null;
    if (cfgProblem) { v.reasons.push(cfgProblem); if (v.verdict === 'VERIFIED') v.verdict = 'PARTIAL'; }
    if (s.state === 'EXECUTING') transition(s, 'VERIFYING');
    const warnings = uiWarnings(s, () => changedFiles(repoRoot(cwd), s.baseCommit, ctx.treeHash));
    return { event: { type: 'verdict', verdict: v.verdict, treeHash: ctx.treeHash }, result: { ...v, warnings, treeHash: ctx.treeHash, changedManifests: ctx.changedManifests, state: s.state } };
  });
}

function status(args, cwd) {
  const run = requireRun(cwd);
  if (args.includes('--json')) return { state: run.state };
  // G52 (run 20261217-1524-d498): Before, the record checks read the whole state (every review's text path and counts, the plan); now they read this summary
  if (args.includes('--counts')) {
    const s = run.state;
    return { runId: s.runId, state: s.state, mode: s.mode, planHash: s.planHash, baseCommit: s.baseCommit,
      reviews: { total: s.reviews.length, last: s.reviews.slice(-8).map(({ kind, blocking, major, planHash, treeHash, at }) => ({ kind, blocking, major, planHash, treeHash, at })) },
      interviewAnswered: s.interview.filter((q) => q.answer).length, notes: s.notes.length, decisions: flowCommands.decision(['search', '--all'], cwd).decisions.length };
  }
  return renderStatus(run.state, { ...verdictContext(run, cwd), guardOn: guardOn(), planApprovalOn: planApprovalOn(), parallelMax: parallelMax() });
}

function changedFiles(root, base, tree) {
  // quotePath off: git quotes non-ASCII paths ("app/\353…") by default; a large change outgrows the default 1 MiB buffer
  const out = execFileSync('git', ['-c', 'core.quotePath=false', 'diff', '--name-status', baseId(base), tree], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return out.split('\n').filter(Boolean).map((l) => { const [st, ...p] = l.split('\t'); return { status: st, path: p.join(' → ') }; });
}

// G38 (run 20261203-2004-2df0): UI_FILE (Kotlin, Dart and Swift files and Android layouts count as UI files; told by path alone) lives in deps.mjs since
// G49 (run 20261216-1039-cadc), where failover.mjs reads it too

/** P1: UI files the change adds or edits under a plan without ui: true. For mis verdict and mis report only (a warning, never the
 *  verdict): verdictContext serves the status line and hooks, so it runs only pathspec-narrowed diffs (dependency manifests and, G3,
 *  undeclared 3D), never this full list of changed files. `changes` is called only then. */
function uiWarnings(s, changes) {
  if (s.plan?.ui) return [];
  let files;
  // a failed diff: a note instead of the list (no warning would read as "no UI files"), never a failed verdict
  try { files = changes().filter((c) => c.status !== 'D').map((c) => c.path.split(' → ').pop()).filter((f) => UI_FILE.test(f)); } catch { return ['UI-file check skipped: git diff failed']; }
  return files.length ? [`UI files changed but the plan does not set ui: true, which in Standard and Full adds the design gate and requires qa-a11y and qa-layout on a web surface or when they are defined (a warning: the verdict is unchanged): ${files.slice(0, 10).join(', ')}${files.length > 10 ? ` and ${files.length - 10} more` : ''}`] : [];
}

/** LAYOUT D2: human docs changed in the run whose translation is missing from the reported tree (report §6 only, not the verdict). */
function changedLayoutGaps(root, tree, changes) {
  const layout = loadConfig(root).config?.layout;
  if (!layout?.docs) return [];
  const all = execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', tree], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\0').filter(Boolean);
  const changed = new Set(changes.filter((c) => c.status !== 'D').map((c) => c.path.split(' → ').pop()));
  return layoutViolations(all, layout).missingTranslation.filter((m) => changed.has(m.file));
}

/** G10: decisions the run's agent took instead of asking (`mis decision add` with "source": "approval-gate", recorded at or after
 *  the run started), listed in the report (G41, run 20261202-0757-da3c: every run's; before, only an unattended run's), never dropped
 *  silently: a line that is not a JSON object (a merge conflict, `null`) neither stops the report nor vanishes, its number is listed instead. */
function gateDecisions(root, since) {
  const f = join(root, REPORT_DIR, 'decisions.jsonl'), events = [], unreadable = [];
  (existsSync(f) ? readFileSync(f, 'utf8').split('\n') : []).forEach((l, i) => {
    if (!l.trim()) return;
    let e = null; try { e = JSON.parse(l); } catch { /* listed below */ }
    if (e && typeof e === 'object' && !Array.isArray(e)) events.push(e); else unreadable.push(i + 1);
  });
  return { decisions: activeDecisions(events).filter((d) => d.source === 'approval-gate' && d.at >= since), unreadable };
}

function report(args, cwd) {
  return mutate(cwd, (run) => {
    const s = run.state;
    const folder = runFolder(s);
    const root = repoRoot(cwd);
    const ctx = verdictContext(run, cwd);
    const v = judge(s, ctx);
    if (!ctx.configExists || ctx.configErrors.length) {
      v.reasons.push(!ctx.configExists ? 'no .make-it-ship.json: no required checks are defined' : `.make-it-ship.json invalid: ${ctx.configErrors.join('; ')}`);
      if (v.verdict === 'VERIFIED') v.verdict = 'PARTIAL';
    }
    if (s.state === 'EXECUTING') transition(s, 'VERIFYING');
    if (s.state === 'VERIFYING') transition(s, 'REPORTED');
    const rel = `${REPORT_DIR}/${folder}/report.md`;
    mkdirSync(join(root, REPORT_DIR, folder), { recursive: true });
    const changes = changedFiles(root, s.baseCommit, ctx.treeHash);
    const gate = gateDecisions(root, s.startedAt);
    const screens = join(root, REPORT_DIR, folder, 'screens');
    const shots = existsSync(screens) ? readdirSync(screens) : [];
    // X8 (run 20261211-1105-e734): the plan amends (mis plan set in EXECUTING or VERIFYING), one report line each with its time
    const amends = readEvents(run).filter((e) => e.type === 'plan' && e.amended);
    writeFileSync(join(root, rel), renderReport(TEMPLATE, { state: s, ctx: { ...ctx, parallelMax: parallelMax() }, verdict: v, changes, warnings: uiWarnings(s, () => changes), layout: changedLayoutGaps(root, ctx.treeHash, changes), debt: shortcutDebt(root),
      gateDecisions: gate.decisions, gateUnreadable: gate.unreadable, amends, shots, guardOn: guardOn(), planApprovalOn: planApprovalOn(), generatedAt: new Date().toISOString() }));
    s.lastReport = { path: rel, verdict: v.verdict, treeHash: ctx.treeHash };
    return { event: { type: 'report', verdict: v.verdict, path: rel }, result: { path: rel, verdict: v.verdict, reasons: v.reasons, state: s.state } };
  });
}

function block(args, cwd) {
  const reason = args.join(' ').trim();
  if (!reason) fail('usage: mis block <reason>');
  return mutate(cwd, (run) => {
    transition(run.state, 'BLOCKED');
    run.state.blockedReason = reason;
    return { event: { type: 'block', reason }, result: { state: 'BLOCKED', reason } };
  });
}

const ROOTCAUSE_PARTS = ['REPRODUCTION', 'HYPOTHESIS', 'EVIDENCE'];

// G49 (run 20261216-1039-cadc): a delegation note's fields. ready and exhausted are recorded only by mis delegate ready and the runner
// (recordDelegation), never by the CLI form
const DELEGATION_PROVIDERS = ['codex', 'gemini', 'local', 'claude', 'runner'];
const DELEGATION_RESULTS = ['ready', 'pass', 'fail', 'scope', 'exhausted', 'timeout', 'error', 'merge-refused', 'rebase-conflict', 'left-for-claude', 'skipped', 'main-busy', 'review'];
const strs = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isNum = (v) => Number.isFinite(v);
const DELEGATION_FIELDS = {
  attempt: (v) => v === 1 || v === 2, role: (v) => typeof v === 'string', reason: (v) => typeof v === 'string', checks: strs, ms: isNum,
  tokens: (v) => v && isNum(v.input) && isNum(v.output), commit: (v) => typeof v === 'string', hashes: (v) => v && typeof v === 'object' && Object.values(v).every((x) => typeof x === 'string'),
  tail: (v) => typeof v === 'string' && v.length <= 2000, findings: isNum, exit: isNum, paths: strs, ignored: strs,
};
function delegationRec(task, o, internal) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) fail('delegation note must be a JSON object');
  if (!DELEGATION_PROVIDERS.includes(o.provider)) fail(`delegation note provider must be one of ${DELEGATION_PROVIDERS.join(', ')}`);
  if (!DELEGATION_RESULTS.includes(o.result)) fail(`delegation note result must be one of ${DELEGATION_RESULTS.join(', ')}`);
  if (!internal && o.provider === 'runner') fail('provider runner is recorded only by the runner');
  if (!internal && ['ready', 'exhausted'].includes(o.result)) fail(`result ${o.result} is recorded only by mis delegate ready and the runner`);
  for (const [k, v] of Object.entries(o)) {
    if (k === 'provider' || k === 'result') continue;
    if (!Object.hasOwn(DELEGATION_FIELDS, k)) fail(`delegation note: unknown key ${k}`);
    if (!DELEGATION_FIELDS[k](v)) fail(`delegation note: invalid ${k}${k === 'tail' ? ' (a string of at most 2000 characters)' : ''}`);
  }
  return { kind: 'delegation', task, ...o };
}
const pushNote = (cwd, rec) => mutate(cwd, (run) => {
  if (TERMINAL.includes(run.state.state)) fail(`run is ${run.state.state}`);
  if (rec.task && !run.state.plan?.tasks.some((t) => t.id === rec.task)) fail(`no task ${rec.task} in plan`);
  if (rec.kind === 'rootcause') rec.seq = run.state.seq = (run.state.seq ?? 0) + 1;
  if (rec.kind === 'delegation') rec.seq = run.state.delegSeq = (run.state.delegSeq ?? 0) + 1; // its own counter, compared with a task's startSeq (not seq: failedSeq's values stay as they were)
  if (rec.kind === 'design') rec.planHash = run.state.planHash;
  rec.at = new Date().toISOString();
  run.state.notes.push(rec);
  return { event: { type: 'note', kind: rec.kind }, result: rec };
});
/** Records a delegation note of any result (ready and exhausted included), for commands-delegate.mjs; same validation as mis note delegation. */
export const recordDelegation = (cwd, { task, ...o }) => pushNote(cwd, delegationRec(task, o, true));

function note([kind, ...rest], cwd) {
  let rec;
  if (kind === 'dep') {
    const text = rest.join(' ').trim();
    if (!text) fail('usage: mis note dep <reason the dependency is needed>');
    rec = { kind, text };
  } else if (kind === 'rootcause') {
    const [taskId, file] = rest;
    if (!taskId || !file) fail('usage: mis note rootcause <task> <md-file|->');
    const text = file === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(cwd, file), 'utf8');
    const missing = ROOTCAUSE_PARTS.filter((p) => !new RegExp(`^${p}:\\s*\\S`, 'mi').test(text));
    if (missing.length) fail(`root-cause note needs non-empty ${missing.map((p) => `${p}:`).join(', ')} lines`);
    rec = { kind, task: taskId, text };
  } else if (kind === 'design') {
    const [file] = rest;
    if (!file) fail('usage: mis note design <md-file|->');
    const text = file === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(cwd, file), 'utf8');
    if (!text.trim()) fail('design note is empty: describe the chosen variant and the design system');
    rec = { kind, text };
  } else if (kind === 'second-opinion') {
    const [file] = rest;
    const text = !file ? '' : file === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(cwd, file), 'utf8');
    if (!text.trim()) fail('usage: mis note second-opinion <file|-> (the other model\'s review, verbatim)');
    rec = { kind, text };
  } else if (kind === 'delegation') {
    const [taskId, arg] = rest;
    if (!taskId || !arg) fail('usage: mis note delegation <task> <json|->');
    rec = delegationRec(taskId, readJsonArg(cwd, arg), false);
  } else fail('usage: mis note <dep <text>|rootcause <task> <file|->|design <file|->|second-opinion <file|->|delegation <task> <json|->>');
  return pushNote(cwd, rec);
}

function resume([runId, ...more], cwd) {
  // G41 (run 20261202-0757-da3c), security review F2: Before, any word was joined to the state directory, so a path made a state.json
  // written in the working tree the current run; now only a run id of newRunId's form (state.mjs), refused before loadRun
  if (more.length || (runId !== undefined && !RUN_ID.test(runId))) fail('usage: mis resume [<run id>]: a run id looks like 20261202-0757-da3c (mis status shows it)');
  const run = loadRun(cwd, runId);
  if (!run) fail(runId ? `no run ${runId}` : 'no run to resume');
  ownFolder(run); // F6: the current file may name another folder
  setCurrent(run);
  return mutate(cwd, (r) => {
    const s = r.state;
    const ctx = verdictContext(r, cwd);
    const changed = s.lastTree ? changedFiles(repoRoot(cwd), s.lastTree, ctx.treeHash) : [];
    const staleEvidence = s.evidence.filter((e) => e.status !== 'BLOCKED' && evidenceStatus(e, ctx) === 'STALE').map((e) => ({ id: e.id, check: e.check, was: e.status }));
    const inProgressTasks = (s.plan?.tasks ?? []).filter((t) => t.status === 'IN_PROGRESS').map((t) => t.id);
    const openQuestions = s.interview.filter((q) => !q.answer).map((q) => `${q.id} (${q.impact}) ${q.question}`);
    const interruptedChecks = [];
    const runningDir = join(r.dir, 'running');
    for (const f of existsSync(runningDir) ? readdirSync(runningDir).filter((x) => /^\d+\.json$/.test(x)) : []) {
      let m; try { m = JSON.parse(readFileSync(join(runningDir, f), 'utf8')); } catch { m = { pid: parseInt(f, 10) }; } // cut short by a crash: the name holds the pid
      if (pidAlive(m.pid)) continue;
      interruptedChecks.push({ id: m.id, check: m.check, startedAt: m.startedAt });
      rmSync(join(runningDir, f), { force: true });
    }
    const next = [];
    for (const c of interruptedChecks) next.push(`check ${c.check} (${c.id}) was killed before finishing; its result was not recorded — re-run it`);
    if (r.reclaimedLock) next.push(`a previous mis process (pid ${r.reclaimedLock.pid}) died mid-command; its result was not recorded — re-run it`);
    // G27: mis writes no limit block any more; one written before is lifted by mis approve continue in every guard state
    if (s.state === 'BLOCKED') next.push(`blocked: ${s.blockedReason}${s.blockKind === 'limit' ? ' (a limit block left from before: mis approve continue lifts it)' : ''}`);
    // G3 (run 20261201-1556-f925): an amended plan is never approved by the run itself, so an amended unattended run asks like an attended one
    const asks = !s.unattended || s.planAmended === true;
    if (s.state === 'AWAITING_APPROVAL' && asks) next.push('plan approval: mis approve plan');
    if (s.state === 'AWAITING_APPROVAL' && !asks) { // G10: mis approve plan would ask a user who is away
      const ready = s.plan.tasks.find((t) => t.status === 'TODO' && (t.dependsOn ?? []).every((d) => s.plan.tasks.find((x) => x.id === d)?.status === 'DONE'));
      next.push(`unattended: mis task ${ready?.id ?? '<id>'} start records the plan approval once the gates pass (a refusal names the gate to fix)`);
    }
    if (changed.length) next.push(`review ${changed.length} file(s) changed since the last recorded step before continuing`);
    if (staleEvidence.length) next.push(`re-run stale checks: ${[...new Set(staleEvidence.map((e) => e.check))].join(', ')}`);
    for (const t of inProgressTasks) next.push(`task ${t} was in progress: verify its state, then continue or mark it`);
    if (!next.length) next.push(TERMINAL.includes(s.state) ? `run is ${s.state}; nothing to resume` : 'continue with the next TODO task');
    return {
      event: { type: 'resume', reclaimedLock: r.reclaimedLock ?? null, interrupted: interruptedChecks.length, changed: changed.length },
      result: { runId: s.runId, state: s.state, reclaimedLock: r.reclaimedLock ?? null, interruptedChecks, changedSinceLastEvent: changed, staleEvidence, inProgressTasks, openQuestions, next },
    };
  });
}

// fsmonitor off (run L r4 §2 (c), run 20261203-2004-2df0): mis worktree add|merge run with no prompt, so an agent-written core.fsmonitor
// must not run under them (the git they start inherits it)
const gitOut = (cwd, ...a) => execFileSync('git', ['-c', 'core.fsmonitor=', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// G49 (run 20261216-1039-cadc), D-20261216-256a: Before, spawnSync's default 1 MiB buffer made git status -uall fail ('git status failed') on a
// repository with 37k untracked files; now 256 MiB, as changedFiles
const gitTry = (cwd, ...a) => spawnSync('git', ['-c', 'core.fsmonitor=', ...a], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

// G45 (run 20261215-1322-e1d4): the most tasks one wave holds, so the most implementers at once: the user's parallel.max, else 3
const parallelMax = () => limitOr(globalConfig().parallel?.max, 3);

function parallel([sub], cwd) {
  if (sub !== 'plan') fail('usage: mis parallel plan');
  const run = requireRun(cwd);
  if (!run.state.plan) fail('no plan');
  const max = parallelMax();
  return { ...planWaves(run.state.plan.tasks, { max }), max };
}

// G45 (run 20261215-1322-e1d4): Before, any linked worktree was refused; now the main tree and any other linked checkout (a session or IDE
// worktree) are allowed and only a task or team worktree is: a branch mis/<x>/<y>, or a folder directly in .worktrees named <runId>-<task>
// or team-<id>-w<N> (also on a detached HEAD, where the folder name decides)
const TASK_FOLDER = new RegExp(`^(${RUN_ID.source.slice(1, -1)}-.+|team-${RUN_ID.source.slice(1, -1)}-w\\d+)$`);
function mainRoot(cwd) {
  const root = repoRoot(cwd);
  if (resolve(root, gitOut(root, 'rev-parse', '--git-dir')) !== resolve(root, gitOut(root, 'rev-parse', '--git-common-dir'))) {
    const branch = gitTry(root, 'symbolic-ref', '-q', '--short', 'HEAD').stdout.trim();
    if (/^mis\/[^/]+\/.+$/.test(branch) || (basename(dirname(root)) === '.worktrees' && TASK_FOLDER.test(basename(root)))) {
      fail('run worktree commands from the main working tree or another checkout, not from a task or team worktree');
    }
  }
  return root;
}

// G45 (run 20261215-1322-e1d4): Before, a dirty main tree refused every worktree add and merge; now a fast run reads the tree itself: git status
// one path at a time (--untracked-files=all finds a named file in a new folder), -z for exact paths
// G45 (run 20261215-1322-e1d4, review round 1): Before, a submodule with its own untracked or modified content counted as a tracked change that
// git add -u cannot stage, so every fast add failed and every fast merge refused; now --ignore-submodules=dirty leaves it out (a submodule whose
// checked-out commit changed still counts)
function treeStatus(root) {
  const r = gitTry(root, '--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=dirty');
  if (r.status !== 0) fail(`git status failed: ${(r.stdout + r.stderr).trim()}`);
  const parts = r.stdout.split('\0'), out = [];
  for (let i = 0; parts[i]; i++) {
    const [x, y] = parts[i];
    out.push({ x, y, path: parts[i].slice(3) });
    if ('RC'.includes(x) || 'RC'.includes(y)) i++; // a rename or copy carries its source as the next entry
  }
  return out;
}
const planFiles = (s) => (s.plan?.tasks ?? []).flatMap((t) => t.files ?? []);
const namedUntracked = (st, s) => st.filter((e) => e.x === '?' && overlaps(planFiles(s), [e.path]));
const trackedChanges = (st) => st.filter((e) => e.x !== '?');

// G45 (run 20261215-1322-e1d4, review round 2): Before, an entry counted only while it was on the HEAD of the checkout that made it and
// not marked off by unwip, so a WIP commit merged into the caller's branch, or one that came back after an unwip, was missed; now it counts
// whenever it is an ancestor of the caller's HEAD or of its maker checkout's HEAD (cwd for an entry without root or whose folder is gone)
const wipRoot = (w, cwd) => (w.root && existsSync(w.root) ? w.root : cwd);
const wipAt = (r, w) => gitTry(r, 'merge-base', '--is-ancestor', w.commit, 'HEAD').status === 0;
/** The run's recorded WIP commits (mis worktree add of a fast run) that are on the caller's branch or on the branch of the checkout that made them. */
export function wipOnBranch(state, cwd) {
  return (state.wip ?? []).filter((w) => [...new Set([cwd, wipRoot(w, cwd)])].some((r) => wipAt(r, w)));
}
const wipResult = (s, root) => wipOnBranch(s, root).map((w) => ({ commit: w.commit, undo: 'mis worktree unwip' }));

/** Fails, naming the paths, when the index has unmerged paths, intent-to-add paths or paths staged and changed again (st: treeStatus). */
function refuseUnsettled(st, before) {
  const bad = (re, what) => { const l = st.filter((e) => re.test(e.x + e.y)); if (l.length) fail(`${what}: ${l.map((e) => e.path).join(', ')}; resolve them before ${before}`); };
  bad(/U|^(AA|DD)$/, 'unmerged paths');
  bad(/^ A$/, 'intent-to-add paths');
  bad(/^[MARC][MD]$/, 'paths staged and changed again');
}

/** A fast add's local WIP commit: the tracked changes, the untracked files a plan task names and an untracked .make-it-ship.json, so the
 *  task worktrees start from the code and config of the main tree. Returns the record, or null when there is nothing to commit; undo(),
 *  called when a later step fails, takes the commit off again. Never touches a working-tree file. */
function wipCommit(s, root, id) {
  const ops = [['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase']];
  const paths = gitOut(root, 'rev-parse', ...ops.flatMap(([name]) => ['--git-path', name])).split('\n'); // one call, one path per line
  ops.forEach(([, what], i) => { if (existsSync(resolve(root, paths[i]))) fail(`a ${what} is in progress: finish or abort it before mis worktree add (the WIP commit needs a settled index)`); });
  const st = treeStatus(root);
  refuseUnsettled(st, 'mis worktree add (the WIP commit would record the wrong content)');
  const untracked = [...namedUntracked(st, s).map((e) => e.path), ...st.filter((e) => e.x === '?' && e.path === CONFIG_FILE).map((e) => e.path)];
  if (!trackedChanges(st).length && !untracked.length) return null;
  const parent = gitOut(root, 'rev-parse', 'HEAD'), index = gitOut(root, 'write-tree');
  const undo = () => { gitTry(root, 'read-tree', index); };
  const run = (...a) => { const r = gitTry(root, ...a); if (r.status !== 0) { undo(); fail(`the WIP commit failed (${a[0] === '-c' ? 'git commit' : `git ${a[0]}`}): ${(r.stdout + r.stderr).trim()}`); } };
  run('add', '-u');
  if (untracked.length) run('--literal-pathspecs', 'add', '--', ...new Set(untracked));
  run('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', `mis: WIP before the worktrees of run ${s.runId}`);
  const commit = gitOut(root, 'rev-parse', 'HEAD');
  (s.wip ??= []).push({ commit, parent, index, task: id, root, at: new Date().toISOString() });
  return { commit, undo: () => { s.wip.pop(); if (!s.wip.length) delete s.wip; gitTry(root, 'reset', '-q', '--soft', parent); undo(); } };
}

/** mis worktree unwip: takes the run's WIP commits off the current branch (git reset --soft to the parent of the earliest, the index put back
 *  as it was before it); no working-tree file is touched, so the tree hash and the evidence of mis check stay as they were. */
function unwip(cwd) {
  const root = mainRoot(cwd);
  return mutate(cwd, (run) => {
    const s = run.state, counted = wipOnBranch(s, root);
    if (!counted.length) return { result: { unwip: false, message: 'no WIP commit of this run is on the current branch: nothing to do' } };
    // G45 (review round 2): Before, the entry's maker decided where unwip ran; now it acts on the entries on this checkout's HEAD and refuses only when they are on another checkout's alone
    const on = counted.filter((w) => wipAt(root, w));
    if (!on.length) fail(`the WIP commit ${counted[0].commit.slice(0, 7)} is on the branch of ${wipRoot(counted[0], root)}, not of ${root}; run mis worktree unwip there`);
    if (Object.values(s.worktrees ?? {}).some((w) => !w.merged) && !TERMINAL.includes(s.state)) fail(`a worktree of run ${s.runId} is not merged yet: merge it (mis worktree merge <task>) before mis worktree unwip`);
    // G53 (run 20261217-1720-a504): Before, parent..HEAD was read twice (rev-list --oneline for the commits taken, again for the foreign check) and git log named the foreign ones; now
    // one read gives each commit's full sha and its abbreviated line, and both uses come from it
    const { parent, index } = on[0];
    const range = gitOut(root, 'rev-list', '--format=%H %h %s', `${parent}..HEAD`).split('\n').filter((l) => l && !/^commit [0-9a-f]+$/.test(l)) // the header lines, not --no-commit-header (git 2.33+)
      .map((l) => ({ full: l.split(' ')[0], line: l.slice(l.indexOf(' ') + 1) }));
    const take = range.map((c) => c.line);
    // G45 (run 20261215-1322-e1d4, review round 3): Before, the reset took off every commit in parent..HEAD; now it refuses, changing nothing, when
    // that range holds a commit that is not after the WIP commit (merged in from elsewhere), since the reset would take it off the branch too
    // shortcut: a worktree added before the WIP commit and merged after it is refused too (its task commits are not after the WIP commit),
    // upgrade by also allowing <worktree base>..<mergeCommit>^2 of the run's merged worktrees if a run hits it
    const after = new Set(gitOut(root, 'rev-list', '--ancestry-path', `${on[0].commit}..HEAD`).split('\n').filter(Boolean)).add(on[0].commit);
    const foreign = range.filter((c) => !after.has(c.full));
    // G53 (run 20261217-1720-a504): Before, the message said "(merged in from elsewhere)" and sent the user to do it by hand without a command; now it names git rebase --onto and git cherry-pick --no-commit to get the WIP changes back
    if (foreign.length) fail(`the branch holds ${foreign.length} commit(s) that are not after the WIP commit ${on[0].commit.slice(0, 7)}: ${foreign.slice(0, 5).map((c) => c.line).join('; ')}; a reset to its parent would take them off too; nothing changed; after checking these commits, take the WIP commit off by hand with \`git rebase --onto ${parent} ${on[0].commit}\` and get its changes back uncommitted with \`git cherry-pick --no-commit ${on[0].commit}\``);
    if (gitTry(root, 'cat-file', '-e', `${index}^{tree}`).status !== 0) fail(`the index saved before the WIP commit (${index}) no longer exists (git gc?): nothing changed; undo by hand with \`git reset --soft ${parent}\``);
    // shortcut: read-tree rebuilds the index from the saved tree, so skip-worktree and assume-unchanged marks set before the WIP commit are
    // not kept, upgrade by saving them (git ls-files -v) at the WIP commit and setting them again here if a user relies on them
    refuseUnsettled(treeStatus(root), 'mis worktree unwip (the saved index would replace the staged content)');
    const reset = gitTry(root, 'reset', '-q', '--soft', parent);
    if (reset.status !== 0) fail(`git reset failed: ${(reset.stdout + reset.stderr).trim()}; the working tree is untouched, undo by hand with \`git reset --soft ${parent}\``);
    // G45 (run 20261215-1322-e1d4, review round 1): Before, a failing read-tree told the user to git reset --soft, which does nothing once the reset ran; now it says HEAD is at the parent
    const read = gitTry(root, 'read-tree', index);
    if (read.status !== 0) fail(`git read-tree failed: ${(read.stdout + read.stderr).trim()}; HEAD is already at ${parent} and the working tree is untouched: restore the index with \`git read-tree ${index}\` (or \`git reset\` to unstage everything)`);
    return { event: { type: 'worktree-unwip', to: parent, commits: take.map((l) => l.split(' ')[0]) },
      result: { unwip: true, commits: take, now: parent, message: `took ${take.length} commit(s) off the branch, now at ${parent.slice(0, 7)}; every change is still in the working tree (the index is as it was before the WIP commit)` } };
  });
}

/** mis worktree add|merge <task>: isolate a task on its own branch, then merge it back (aborting cleanly on conflict). */
function worktree([sub, id], cwd) {
  if (sub === 'unwip' && !id) return unwip(cwd);
  if (!['add', 'merge'].includes(sub) || !id) fail('usage: mis worktree <add|merge> <task> | mis worktree unwip');
  const root = mainRoot(cwd);
  // qO4 (run 20261211-1105-e734): Before, these status checks (here and at merge) could take index.lock to refresh the index; now they
  // pass --no-optional-locks, as the status line's does, so a git the user runs at the same moment does not fail on the lock
  // G45 (run 20261215-1322-e1d4): Before, every run refused a main tree with uncommitted changes here; now a fast run (its state's fast: true)
  // checks inside mutate instead: add commits the tracked changes and the files tasks name as a WIP commit, merge refuses only tracked changes
  // and files tasks name. A run that is not fast checks here, as before.
  const fast = loadRun(cwd)?.state.fast === true;
  if (!fast && gitOut(root, '--no-optional-locks', 'status', '--porcelain')) fail('main working tree has uncommitted changes; commit them first so task worktrees start from the same code');
  return mutate(cwd, (run) => {
    const s = run.state;
    runFolder(s); // the worktree folder and branch carry the run id (F4)
    const t = s.plan?.tasks.find((x) => x.id === id);
    if (!t) fail(`no task ${id} in plan`);
    s.worktrees ??= {}; // own keys (G30, run 20261127-1221-9b6d): a task named toString or constructor has no worktree until add
    if (sub === 'add') {
      if (Object.hasOwn(s.worktrees, id)) fail(`task ${id} already has a worktree: ${s.worktrees[id].path}`);
      if (t.status !== 'TODO') fail(`task ${id} is ${t.status}`);
      beginExecution(run, cwd);
      excludeWorktrees(root);
      const path = join(root, '.worktrees', `${s.runId}-${id}`);
      const branch = `mis/${s.runId}/${id}`;
      const wip = fast ? wipCommit(s, root, id) : null;
      const base = gitOut(root, 'rev-parse', 'HEAD');
      const added = gitTry(root, 'worktree', 'add', '-q', '-b', branch, path, base);
      if (added.status !== 0) { wip?.undo(); fail(`git worktree add failed: ${(added.stdout + added.stderr).trim()}`); }
      s.worktrees[id] = { path, branch, base, root, merged: false, conflicts: null };
      return { event: { type: 'worktree-add', task: id, branch, ...(wip ? { wip: wip.commit } : {}) }, result: { task: id, path, branch, files: t.files ?? [], ...(s.wip ? { wip: wipResult(s, root) } : {}) } };
    }
    const w = Object.hasOwn(s.worktrees, id) ? s.worktrees[id] : undefined;
    if (!w) fail(`task ${id} has no worktree`);
    if (w.merged) fail(`task ${id} is already merged`);
    if (w.root && w.root !== root) fail(`task ${id}'s worktree was added from ${w.root}; merge it there, not from ${root}`);
    if (t.status !== 'DONE') fail(`task ${id} is ${t.status}; finish it (mis task ${id} done) before merging`);
    if (gitOut(w.path, '--no-optional-locks', 'status', '--porcelain')) fail(`worktree ${w.path} has uncommitted changes; commit them on ${w.branch} first`);
    if (fast) {
      const st = treeStatus(root), bad = [...trackedChanges(st), ...namedUntracked(st, s)];
      if (bad.length) fail(`main working tree has uncommitted changes (${bad.map((e) => e.path).join(', ')}); commit or move them first so the merge starts from the same code`);
    }
    // G53 (run 20261217-1720-a504): Before, git merge got the branch name as written, so a tag or a refs/<name> ref of the same short name won; now it gets refs/heads/<name>, with -m keeping the message "Merge branch '<name>'"
    const into = gitTry(root, 'symbolic-ref', '--short', '-q', 'HEAD').stdout?.trim();
    const m = gitTry(root, 'merge', '--no-ff', '-m', `Merge branch '${w.branch}'${into && !['main', 'master'].includes(into) ? ` into ${into}` : ''}`, `refs/heads/${w.branch}`);
    if (m.status !== 0) {
      const conflicts = gitOut(root, 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
      gitTry(root, 'merge', '--abort');
      // G45 (run 20261215-1322-e1d4): Before, a merge git refused with no conflicted path (an untracked file it would overwrite) returned an empty
      // conflict list; now it returns git's message
      if (!conflicts.length) {
        const message = (m.stdout + m.stderr).trim();
        return { event: { type: 'worktree-conflict', task: id, conflicts }, result: { task: id, merged: false, message, next: `git refused the merge with no conflicted path: move the files it names, then mis worktree merge ${id} again` } };
      }
      w.conflicts = conflicts;
      return { event: { type: 'worktree-conflict', task: id, conflicts }, result: { task: id, merged: false, conflicts,
        next: `resolve in ${w.path} (rebase ${w.branch} on the current branch and fix ${conflicts.join(', ')}), then mis worktree merge ${id}` } };
    }
    w.merged = true;
    w.conflicts = null;
    w.mergeCommit = gitOut(root, 'rev-parse', 'HEAD');
    gitTry(root, 'worktree', 'remove', w.path);
    gitTry(root, 'branch', '-d', w.branch);
    return { event: { type: 'worktree-merge', task: id, commit: w.mergeCommit }, result: { task: id, merged: true, commit: w.mergeCommit } };
  });
}

function ship(args, cwd) {
  return mutate(cwd, (run) => {
    const s = run.state;
    const folder = runFolder(s);
    const root = repoRoot(cwd);
    const ctx = verdictContext(run, cwd);
    const v = judge(s, ctx);
    if (!ctx.configExists || ctx.configErrors.length) { v.reasons.push('no valid .make-it-ship.json'); if (v.verdict === 'VERIFIED') v.verdict = 'PARTIAL'; }
    const bridge = bridgeScan(root);
    if (bridge.length) { v.reasons.push(`iOS debug bridge code remains in ${bridge.join(', ')} (remove it: templates/ios-debug-bridge/README.md)`); if (v.verdict === 'VERIFIED') v.verdict = 'PARTIAL'; }
    const { ready, markdown } = renderShip({ root, state: s, verdict: v, ctx, changes: changedFiles(root, s.baseCommit, ctx.treeHash), debt: shortcutDebt(root) });
    const rel = `${REPORT_DIR}/${folder}/ship.md`;
    mkdirSync(join(root, REPORT_DIR, folder), { recursive: true });
    writeFileSync(join(root, rel), markdown + '\n');
    return { event: { type: 'ship', ready, verdict: v.verdict }, result: { ready, verdict: v.verdict, reasons: v.reasons, path: rel } };
  });
}

function retro(args, cwd) {
  const since = flag(args, '--since');
  let days = flag(args, '--days');
  if (since) {
    const m = since.match(/^(\d+)([dw])$/) ?? fail('--since must look like 7d or 2w');
    days = String(Number(m[1]) * (m[2] === 'w' ? 7 : 1));
  }
  const root = repoRoot(cwd);
  const metrics = retroMetrics(loadRuns(stateRoot(cwd)), { sinceMs: days ? Date.now() - Number(days) * 86400000 : 0 });
  const gitm = args.includes('--git') ? gitMetrics(root, Number(days ?? 7)) : null;
  const date = new Date().toISOString().slice(0, 10);
  const rel = `${REPORT_DIR}/retro-${date}.md`;
  mkdirSync(join(root, REPORT_DIR), { recursive: true });
  writeFileSync(join(root, rel), renderRetro(metrics, date) + (gitm ? renderGitRetro(gitm) : ''));
  return { path: rel, metrics, ...(gitm ? { git: gitm } : {}) };
}

function learn([sub, ...rest], cwd) {
  const root = repoRoot(cwd);
  if (sub === 'list') return { entries: refreshLearnings(root) };
  if (sub === 'add') return { entries: addLearning(root, readJsonArg(cwd, rest[0])) };
  if (sub === 'search') {
    const type = flag(rest, '--type');
    const q = rest.join(' ').toLowerCase();
    return { entries: listLearnings(root).filter((e) => (!type || e.type === type) && (!q || `${e.key} ${e.insight} ${(e.files ?? []).join(' ')}`.toLowerCase().includes(q))) };
  }
  if (sub === 'distill') {
    const yes = rest.includes('--yes');
    const src = rest.find((a) => a !== '--yes');
    if (!src) fail('usage: mis learn distill <file|-> [--yes]');
    const text = src === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(cwd, src), 'utf8');
    return distillLearnings(root, text, yes);
  }
  return fail('usage: mis learn add <json|-> | list | search <text> [--type t] | distill <file|-> [--yes]');
}

const OTHER_MODEL_CLIS = ['codex', 'gemini'];

function secondOpinion([sub], cwd) {
  if (sub === 'probe') return probeModels();
  if (sub !== 'detect') fail('usage: mis second-opinion detect|probe');
  // X12 (run 20261207-1645-6974): Before, a CLI under a relative PATH entry (a repository's own bin/codex) was listed; now which():
  // absolute entries only
  const available = OTHER_MODEL_CLIS.map((name) => ({ name, path: which(name) })).filter((a) => a.path);
  return { available, note: 'Optional. Running another model sends repository content to an external service: ask the user first (when the guard is on it also asks while a Make It Ship run is active; when it is off nothing else asks). Record the result with mis note second-opinion - (it does not change the verdict).' };
}

/** mis bench <check> [--runs N]: wall-clock median of N runs, compared with the run's first measurement of that check. */
/** +20% → WARN, +50% → REGRESSION against the run's first measurement. */
export function benchStatus(medianMs, baseMs, failed = null) {
  const deltaPct = baseMs && !failed ? Math.round(((medianMs - baseMs) / baseMs) * 100) : null;
  return { deltaPct, status: failed ? 'FAILED' : !baseMs ? 'BASELINE' : deltaPct > 50 ? 'REGRESSION' : deltaPct > 20 ? 'WARN' : 'OK' };
}

async function bench(args, cwd) {
  const runs = Number(flag(args, '--runs') ?? 5);
  const [name] = args;
  if (!name || !Number.isInteger(runs) || runs < 1 || runs > 50) fail('usage: mis bench <check> [--runs 1-50]');
  const root = repoRoot(cwd);
  const checks = loadConfig(root).config?.checks ?? {}, def = Object.hasOwn(checks, name) ? checks[name] : undefined;
  if (!def) fail(`check "${name}" is not defined in .make-it-ship.json`);
  const times = [];
  let failed = null;
  for (let i = 0; i < runs; i++) {
    const t0 = process.hrtime.bigint();
    const r = await runTree(def.argv, { cwd: root, timeoutMs: def.timeoutSec * 1000, capture: false, env: { CI: '1', ...process.env, MIS_CLI: fileURLToPath(new URL('../mis.mjs', import.meta.url)) } });
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    if (r.status !== 0) { failed = r.error?.message ?? `exit ${r.status ?? r.signal}`; break; }
  }
  times.sort((a, b) => a - b);
  const medianMs = Math.round(times[Math.floor(times.length / 2)]);
  return mutate(cwd, (run) => {
    const s = run.state;
    const base = s.notes.find((n) => n.kind === 'bench' && n.check === name && n.status !== 'FAILED');
    const { deltaPct, status } = benchStatus(medianMs, base?.medianMs, failed);
    const rec = { kind: 'bench', check: name, runs: times.length, medianMs, minMs: Math.round(times[0]), maxMs: Math.round(times.at(-1)),
      baselineMs: base?.medianMs ?? null, deltaPct, status, error: failed, treeHash: treeHash(root), at: new Date().toISOString() };
    s.notes.push(rec);
    return { event: { type: 'bench', check: name, medianMs, status }, result: rec };
  });
}

function ios([sub, ...rest], cwd) {
  if (Object.hasOwn(iosExtra, sub)) return iosExtra[sub](rest, cwd);
  if (sub === 'bridge-scan') {
    const files = bridgeScan(repoRoot(cwd));
    return { files, clean: files.length === 0 };
  }
  if (sub === 'devices') return listDevices();
  return fail('usage: mis ios <bridge-scan|devices|sync [--apply]|daemon start|status|stop|mint <name>|tokens [revoke <name>]|shot [--udid <udid>] [--out f.png]|reduced-motion on|off|status [--udid <udid>]>');
}

function qa([sub], cwd) {
  if (sub !== 'detect') fail('usage: mis qa detect');
  // G3 (run 20261201-1556-f925): Before, the run did not matter here; now a run that is not finished and whose plan has "3d": true also
  // gets threeDChecks, the 3D checks with each detected surface's method. Review F3: the repository first, so outside git the message is
  // git's as before; a run state that cannot be read gives the output as before (no threeDChecks), never a failure
  const root = repoRoot(cwd);
  let threeD = false;
  try { const run = loadRun(cwd); threeD = !!run && !TERMINAL.includes(run.state.state) && run.state.plan?.['3d'] === true; } catch { /* unreadable: as before */ }
  return detectQa(root, undefined, threeD);
}

function cancel(args, cwd) {
  if (args.includes('--all')) return cancelAll(args, cwd, cancelRun);
  return cancelRun(cwd);
}

function cancelRun(cwd) {
  return mutate(cwd, (run) => {
    transition(run.state, 'CANCELLED');
    try { if (readLoop(cwd).active) endLoop(cwd, 'cancelled'); } catch { /* no loop */ }
    const wip = wipResult(run.state, repoRoot(cwd)); // G45 (run 20261215-1322-e1d4): the result lists the run's WIP commits still on the branch
    return { event: { type: 'cancel' }, result: { state: 'CANCELLED', ...(wip.length ? { wip } : {}) } };
  });
}

function init(args, cwd) {
  const root = repoRoot(cwd);
  const r = { ...detectConfig(root), ...projectType(root) };
  if (r.config) r.config.layout = proposeLayout(root); // only here: setup team and memory reuse detectConfig without a layout
  if (!isOurStatusLine(readJson(join(claudeDir(), 'settings.json'))?.statusLine?.command)) r.hud = { // already set up: nothing to offer
    statusLine: { type: 'command', command: `node "${fileURLToPath(new URL('../statusline.mjs', import.meta.url))}"` },
    how: 'Optional HUD: with the user\'s OK, set this as "statusLine" in ~/.claude/settings.json (plugins cannot register it themselves), then restart Claude Code.',
  };
  const cfg = loadConfig(root);
  const hasLayout = () => { try { return JSON.parse(readFileSync(cfg.path, 'utf8')).layout !== undefined; } catch { return false; } };
  if (cfg.exists) { // LAYOUT D6: an existing config is never replaced; only a missing "layout" can be added
    r.layout = proposeLayout(root);
    r.message = hasLayout()
      ? `${CONFIG_FILE} already exists and has a "layout" (not replaced); \`mis layout\` shows it. Change it by editing the config (during a run: mis approve config).`
      : `${CONFIG_FILE} already exists (not replaced). To add only the proposed "layout", show it to the user and after they confirm run \`mis init --layout --write\` (during a run the config change then needs mis approve config).`;
  }
  if (args.includes('--layout') && args.includes('--write')) {
    if (!cfg.exists) fail(`no ${CONFIG_FILE}: run \`mis init --write\` (it includes the layout)`);
    if (hasLayout()) fail(`${CONFIG_FILE} already has a "layout"; edit it instead`);
    const next = { ...JSON.parse(readFileSync(cfg.path, 'utf8')), layout: r.layout };
    const errs = validateConfig(next);
    if (errs.length) fail(`${CONFIG_FILE} would be invalid: ${errs.join('; ')}`);
    writeFileSync(cfg.path, JSON.stringify(next, null, 2) + '\n');
    return { written: cfg.path, layout: r.layout };
  }
  if (args.includes('--write')) {
    if (!r.config) fail(r.message);
    return { written: writeConfig(root, r.config), config: r.config };
  }
  return r;
}

/** Commands by the module that defines them (`mis help` groups by this); later groups override earlier ones. */
export const commandGroups = { core: { init, start, plan, mode, interview, approve, review, task, check, verdict: verdictCmd, status, report, note, resume, parallel, worktree, qa, ship, retro, learn, 'second-opinion': secondOpinion, bench, ios, android, block, cancel, layout: layoutCommand },
  always: alwaysCommands, browse: browseCommands, team: teamCommands, setup: setupCommands, skill: skillCommands, tty: ttyCommands, flow: flowCommands, models: modelCommands,
  research: researchCommands, ops: opsCommands, telemetry: telemetryCommands, gbrain: gbrainCommands, design: designCommands, pair: pairCommands, help: helpCommands,
  '3d': threeDCommands, delegate: delegateCommands, tokens: tokenCommands };
export const commands = Object.assign({}, ...Object.values(commandGroups));
export { requiredChecks };
