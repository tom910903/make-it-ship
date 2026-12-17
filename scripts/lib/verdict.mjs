// Verdict rules. The model never decides the verdict; this function does.

/** Effective status of one evidence record against the current tree/config. */
export function evidenceStatus(e, { treeHash, configHash }) {
  if (e.status === 'BLOCKED') return 'BLOCKED';
  if (e.treeHash !== treeHash || e.configHash !== configHash) return 'STALE';
  return e.status;
}

const latestBy = (items, key) => {
  const m = new Map();
  for (const it of items) m.set(it[key], it);
  return m;
};

export const PLAN_REVIEWS = ['plan-critic', 'product']; // gate plan approval (bound to the plan hash), not the code verdict

// G3 (run 20261201-1556-f925): after an amend a review counts only for the plan it reviewed (records carry planHash), so the amended
// criteria get reviewed; a run never amended judges code reviews by the tree alone, as before.
export const olderPlan = (state, r) => state.planAmended === true && r.planHash !== state.planHash;

/** Latest code review per kind that was made on the current tree (and, after an amend, of the current plan). */
export function currentReviews(state, treeHash) {
  return latestBy((state.reviews ?? []).filter((r) => r.treeHash === treeHash && !PLAN_REVIEWS.includes(r.kind) && !olderPlan(state, r)), 'kind');
}

/** G3: approval counts per planHash. A run that needs approval (as commands.mjs needsApproval, or a 3D plan) and was amended, or has
 *  plan approvals that record a planHash, needs one of the current plan; an approval without a planHash (older runs) never matches. */
function planChanged(state) {
  const needs = state.mode !== 'quick' || (state.riskFlags ?? []).length > 0 || state.plan?.['3d'] === true;
  const hashed = (state.approvals ?? []).filter((a) => a.action === 'plan' && a.planHash);
  return needs && (hashed.length > 0 || state.planAmended === true) && !hashed.some((a) => a.planHash === state.planHash);
}

export function requiredReviews(state) {
  const kinds = state.mode === 'quick' ? ['quality'] : ['spec', 'quality'];
  if ((state.riskFlags ?? []).length) kinds.push('security');
  // G51 (run 20261217-0807-8858): Before, a ui plan needed no design review; now a ui Standard/Full plan does
  if (state.plan?.ui === true && state.mode !== 'quick') kinds.push('design');
  return kinds;
}

/**
 * @param state run state
 * @param ctx {treeHash, configHash, required: string[], dependencyChanged: boolean, undeclared3d?: string[], undeclared3dError?: string|null, flowsRequired?: boolean}
 * @returns {{verdict:'VERIFIED'|'PARTIAL'|'BLOCKED'|'FAILED', reasons:string[], checks:Record<string,string>}}
 */
export function verdict(state, ctx) {
  const latest = latestBy(state.evidence ?? [], 'check');
  const checks = {};
  for (const name of ctx.required) checks[name] = latest.has(name) ? evidenceStatus(latest.get(name), ctx) : 'MISSING';
  const req = Object.entries(checks);
  const blocked = req.filter(([, s]) => s === 'BLOCKED').map(([n]) => n);
  const failed = req.filter(([, s]) => s === 'FAIL').map(([n]) => n);
  const reviews = currentReviews(state, ctx.treeHash);
  const blockingReviews = [...reviews.values()].filter((r) => r.blocking > 0);

  if (state.state === 'BLOCKED') return { verdict: 'BLOCKED', reasons: [`run blocked: ${state.blockedReason ?? 'unknown'}`], checks };
  if (blocked.length && !failed.length) return { verdict: 'BLOCKED', reasons: blocked.map((n) => `required check ${n} could not run`), checks };

  // G51 (run 20261217-0807-8858): with ctx.flowsRequired the plan names its user flows (id = text before ' (') and the latest
  // non-stale qa-flow evidence reports each: FLOW <id> FAIL is FAILED (PASS or FAIL status), an unreported id is PARTIAL
  const flows = state.plan?.flows ?? [];
  const noFlows = ctx.flowsRequired && !flows.length;
  const flowIds = ctx.flowsRequired && !String(flows[0]).startsWith('none:') ? flows.map((f) => String(f).split(' (')[0]) : [];
  const qf = latest.get('qa-flow');
  const qfStatus = qf && evidenceStatus(qf, ctx);
  const flowMap = flowIds.length && (qfStatus === 'PASS' || qfStatus === 'FAIL') ? qf.flows ?? {} : null;
  const flowFails = flowMap ? flowIds.filter((id) => flowMap[id] === 'FAIL').map((id) => `flow ${id} failed in qa-flow`) : [];

  const fails = [
    ...failed.map((n) => `required check ${n} failed`),
    ...flowFails,
    ...blockingReviews.map((r) => `${r.kind} review has ${r.blocking} blocking issue(s)`),
  ];
  if (fails.length) return { verdict: 'FAILED', reasons: fails, checks };

  const partial = [];
  if (!state.mode) partial.push('mode not set');
  if (!ctx.required.length) partial.push('no required checks defined: nothing was machine-verified');
  const tasks = state.plan?.tasks;
  if (!tasks) partial.push('no plan');
  else for (const t of tasks) if (t.status !== 'DONE') partial.push(`task ${t.id} is ${t.status}`);
  // G3 (run 20261201-1556-f925, review F1, F8): an amend that went back to approval marks the run (approvalPending) until mis approve plan,
  // whatever its hash (a plan set back to an older approved one included) and its state (a cancelled run included), so it stays PARTIAL
  if (planChanged(state) || state.approvalPending === true) partial.push('plan changed after approval: mis approve plan');
  for (const [n, s] of req) if (s === 'STALE' || s === 'MISSING') partial.push(`required check ${n} is ${s === 'STALE' ? 'stale (code or config changed)' : 'not run'}`);
  if (noFlows) partial.push('no user flows named in the plan: add "flows" ("<id> (<surface>): <steps>", or ["none: <why>"]) from the acceptance criteria (mis plan set; an amend goes back to approval)');
  if (flowMap && qfStatus === 'PASS') for (const id of flowIds) if (!Object.hasOwn(flowMap, id)) partial.push(`flow ${id} was not reported by qa-flow (its script prints FLOW ${id} PASS)`);
  for (const k of requiredReviews(state)) if (!reviews.has(k)) partial.push(`${k} review missing for current code`);
  for (const q of state.interview ?? []) if (q.impact === 'HIGH' && !q.answer) partial.push(`HIGH ambiguity ${q.id} unresolved`);
  for (const [id, w] of Object.entries(state.worktrees ?? {})) {
    if (!w.merged) partial.push(`task ${id} worktree not merged${w.conflicts?.length ? ` (conflicts: ${w.conflicts.join(', ')})` : ''}`);
  }
  for (const c of ctx.wipOnBranch ?? []) partial.push(`WIP commit ${c.slice(0, 7)} (mis worktree add of a fast run) is still on the branch: run mis worktree unwip`);
  if (ctx.configChangedUnapproved) {
    partial.push(state.state === 'REPORTED'
      ? '.make-it-ship.json changed after the report: a reported run is final (only a later code review reopens it) — start a follow-up run (mis start) to verify with the new config'
      // G41 (run 20261202-0757-da3c): before, it said to ask the user in every case; with questions off the agent decides (run skill)
      : '.make-it-ship.json changed during the run without approval (mis approve config: with questions on ask the user first; with it off approve only a change that adds a check or that the user asked for)');
  }
  if (ctx.dependencyChanged && !(state.notes ?? []).some((n) => n.kind === 'dep')) partial.push('dependency manifest changed without a recorded reason (mis note dep)');
  // G3 (run 20261201-1556-f925): 3D files or dependencies under a plan without "3d": true (verdictContext); a failed diff never reads as none
  if (ctx.undeclared3dError) partial.push(`the undeclared-3D check could not run (${ctx.undeclared3dError}): fix the repository, then mis verdict again`);
  const d3 = ctx.undeclared3d ?? [];
  if (d3.length) partial.push(`3D in the change without "3d": true in the plan: ${d3.slice(0, 10).join(', ')}${d3.length > 10 ? ` and ${d3.length - 10} more` : ''}: amend the plan with mis plan set ("3d": true and the seven items; it goes back to approval), then mis approve plan`);
  if (partial.length) return { verdict: 'PARTIAL', reasons: partial, checks };

  return { verdict: 'VERIFIED', reasons: [], checks };
}
