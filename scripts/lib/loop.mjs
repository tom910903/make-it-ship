// Persistent loop mode (absorbs OMC ralph/autopilot persistence; see THIRD_PARTY_NOTICES.md).
// The Stop hook keeps the session working until the run is REPORTED with verdict VERIFIED, the run waits for the user
// (see loopDecision), the iteration limit is hit, or the user cancels. Ending is evidence-based, never self-declared.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { stateRootOr } from './state.mjs';
import { guardOn, homeDir, planApprovalOn } from './home.mjs';

// B2 (run 20261207-1645-6974): Before, every stateRoot error fell back to the home folder; now another repository's state root (O1) throws,
// so readLoop reads no loop and writeLoop writes none there
function loopPath(cwd) {
  return join(stateRootOr(cwd, homeDir()), 'loop.json');
}

export function readLoop(cwd) {
  try { return JSON.parse(readFileSync(loopPath(cwd), 'utf8')); } catch { return { active: false }; }
}

export function writeLoop(cwd, s) {
  const p = loopPath(cwd);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(`${p}.tmp`, JSON.stringify(s, null, 2) + '\n');
  renameSync(`${p}.tmp`, p);
  return s;
}

// G41 (run 20261202-0757-da3c): Before, every loop paused after 3 continues without progress; now the loop file keeps the stall limit it
// started with (mis loop start passes loop.stallLimit), which loopDecision reads
export function startLoop(cwd, task, max = 20, session = null, stallLimit = STALL_LIMIT) {
  if (!task) throw new Error('usage: mis loop start [--max N] <task>');
  if (!Number.isInteger(max) || max < 1) throw new Error('--max must be a positive integer');
  if (readLoop(cwd).active) throw new Error('a loop is already active (mis loop status / mis loop cancel)');
  if (stateRootOr(cwd, null) === null && !session) throw new Error('outside a git repository a loop must be started from a Claude Code session');
  return writeLoop(cwd, { active: true, task, iteration: 0, max, stallLimit, startedAt: new Date().toISOString(), session });
}

/** The loop holds only its own session: bind it on first sight, ignore other sessions. */
export function loopForSession(cwd, sessionId) {
  const l = readLoop(cwd);
  if (!l.active || !sessionId) return l;
  if (!l.session) return writeLoop(cwd, { ...l, session: sessionId });
  return l.session === sessionId ? l : { active: false, otherSession: l.session };
}

/** Cancel by the user: only the owning session (or a terminal outside any session) may end a session-bound loop. */
export function cancelLoop(cwd, session) {
  const l = readLoop(cwd);
  if (l.active && l.session && session && l.session !== session) throw new Error(`the active loop belongs to another session (${l.session}); cancel it there`);
  return endLoop(cwd, 'cancelled');
}

export function endLoop(cwd, why) {
  const s = readLoop(cwd);
  return existsSync(loopPath(cwd)) ? writeLoop(cwd, { ...s, active: false, endedAt: new Date().toISOString(), endReason: why }) : { active: false };
}

export const STALL_LIMIT = 3;
/** G41 (run 20261202-0757-da3c): v when it is a positive whole number, else fallback. A loop limit that is not one (a hand-edited
 *  loop.max or loop.stallLimit, or a loop file's stallLimit, such as "x" or 0) is ignored where it is used. */
export const limitOr = (v, fallback) => (Number.isInteger(v) && v >= 1 ? v : fallback);

/** Did this run produce new evidence for a loop that started at `since`? A report after the loop started, preceded
 *  by a check after the loop started (or by the run itself starting after it). Re-reporting an old run is not enough. */
export function freshEvidence(run, since) {
  try {
    const ev = readFileSync(join(run.dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.at >= since);
    const lastReport = ev.findLastIndex((e) => e.type === 'report');
    return lastReport >= 0 && ev.slice(0, lastReport).some((e) => e.type === 'check' || e.type === 'start');
  } catch { return false; }
}

/** Decide what the Stop hook does for an active loop. run = loadRun(cwd) or null; v = verdict result or null;
 *  reentrant = the host's stop_hook_active (the model already continued once because of this hook);
 *  reportedAt = time of the run's last report (only a report written after the loop started counts);
 *  refusal = at AWAITING_APPROVAL, commands.mjs gateRefusal(): null when mis approve plan's gates pass, else the first refusal
 *  (undefined when it could not be computed). */
export function loopDecision(loop, run, v, reentrant = false, fresh = false, refusal) {
  const state = run?.state.state;
  if (state === 'REPORTED' && v?.verdict === 'VERIFIED' && fresh) return { end: 'verified', message: `Make It Ship loop finished: run ${run.state.runId} is REPORTED with verdict VERIFIED.` };
  // G21: once mis approve plan's gates pass, the loop sends an attended run's agent on to it in every guard state (the guard's dialog
  // asks unless the guard and questions, G41's name for plan approval, are both off); a refusing gate, a gate check that did not run and every BLOCKED run
  // wait for the user (G27: no limit blocks a run any more, so a limit block is one left from before)
  // G10: an unattended run records its own approval (its first mis task start), so nothing waits for the user there; G3 (run
  // 20261201-1556-f925): an amended plan is never approved by the run itself, so from its amend on the run takes the attended path
  const asks = state === 'AWAITING_APPROVAL' && (!run.state.unattended || run.state.planAmended === true);
  const approve = asks && refusal === null;
  if (state === 'BLOCKED') return { message: `Make It Ship loop paused: run ${run.state.runId} is BLOCKED (${run.state.blockedReason ?? 'needs the user'}). The user must resolve it; the loop resumes on the next stop after that.` };
  if (asks && !approve) return { message: refusal
    ? `Make It Ship loop paused: run ${run.state.runId} is waiting for plan approval and mis approve plan refuses (${refusal}). The user must resolve it; the loop resumes on the next stop after that.`
    : `Make It Ship loop paused: run ${run.state.runId} is waiting for the user to approve the plan (mis approve plan). The loop resumes after that.` };
  if (loop.iteration >= loop.max) return { end: 'limit', message: `Make It Ship loop stopped at its iteration limit (${loop.max}) without a VERIFIED report. Tell the user what is left.` };
  // No progress between re-entrant stops → pause instead of nagging (the host also caps consecutive blocks).
  const sig = JSON.stringify([run?.state.runId, state, run?.state.plan?.tasks?.map((t) => t.status), run?.state.evidence?.length, run?.state.reviews?.length, v?.verdict, v?.reasons]);
  const stall = reentrant && loop.sig === sig ? (loop.stall ?? 0) + 1 : 0;
  // G41: a loop file from before has no stallLimit and keeps 3; used as it is, 0 would pause at every stop and "x" never
  const limit = limitOr(loop.stallLimit, STALL_LIMIT);
  if (stall >= limit) return { save: { sig, stall: 0 }, message: `Make It Ship loop paused: no progress after ${limit} continues (run ${state ?? 'not started'}, verdict ${v?.verdict ?? 'n/a'}). Tell the user what blocks progress; the loop resumes on the next stop after a change, or cancel it with mis loop cancel.` };
  const n = loop.iteration + 1;
  const status = !run || state === 'CANCELLED'
    ? 'There is no active run yet: invoke /make-it-ship:run with the task.'
    : state === 'REPORTED' && !fresh
    ? `Run ${run.state.runId} has no new evidence since this loop started (a report alone does not count): start a new run with /make-it-ship:run, a report alone never ends the loop.`
    : approve && (guardOn() || planApprovalOn())
    ? `Run ${run.state.runId} is waiting for plan approval and its gates pass. Show the user the plan, then run mis approve plan, which the user confirms in the guard's dialog. If the user declined it, do not run it again: ask the user what to change.`
    : approve
    ? `Run ${run.state.runId} is waiting for plan approval and its gates pass. The guard and questions are off, so show the user the plan, then run mis approve plan with no question (recorded with no guard question).`
    : `Run ${run.state.runId} is ${state}, verdict ${v?.verdict ?? 'unknown'}${v?.reasons?.length ? `: ${v.reasons.slice(0, 5).join('; ')}` : ''}. Continue from there (/make-it-ship:resume if unsure); write the report with mis report once the verdict is VERIFIED.`;
  return { iterate: n, save: { sig, stall }, block: `[MAKE IT SHIP LOOP ${n}/${loop.max}] The work is not verified yet, so keep going.\nTask: ${loop.task}\n${status}\nThe loop ends by itself when the run is REPORTED with verdict VERIFIED. If the user asks to stop, run mis loop cancel.` };
}
