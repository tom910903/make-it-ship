// plan.json schema (`mis plan set`), hand-rolled.
import { createHash } from 'node:crypto';
// G49 (run 20261216-1039-cadc): CHECKS_3D lives in checks3d.mjs: parallel.mjs reaches config.mjs, which reads CHECKS_3D from here, so it must exist before this module's own imports run
import { CHECKS_3D } from './checks3d.mjs';
import { overlaps } from './parallel.mjs';
export { CHECKS_3D };

export const RISK_FLAGS = ['auth', 'payment', 'pii', 'migration', 'security'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const strArr = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s.trim());
const str = (v) => typeof v === 'string' && v.trim() !== '';

// G3 (run 20261201-1556-f925): "3d": true carries the proposal of 3d.md 3.2, one key per item; checks gives each 3D check
// run, blocked: <reason> or n/a: <reason>.
const PROPOSAL = ['tier', 'tech', 'assets', 'installs', 'budget', 'fallback', 'checks'];
/** Keys by own key: each unknown one is an error, and one error names every missing one. */
function keyErrors(errs, path, v, names) {
  for (const k of Object.keys(v)) if (!names.includes(k)) errs.push(`unknown key: ${path}.${k}`);
  const missing = names.filter((k) => !Object.hasOwn(v, k));
  if (missing.length) errs.push(`${path} is missing: ${missing.join(', ')}`);
}
/** An object item's fields by own key (an unknown key is its own error); true when every field keeps its rule. */
function fields(errs, path, v, rules) {
  if (!isObj(v)) return false;
  for (const k of Object.keys(v)) if (!Object.hasOwn(rules, k)) errs.push(`unknown key: ${path}.${k}`);
  return Object.keys(rules).every((k) => rules[k](Object.hasOwn(v, k) ? v[k] : undefined));
}
const list = (errs, path, v, rules) => Array.isArray(v) && v.length > 0 && v.map((x, i) => fields(errs, `${path}[${i}]`, x, rules)).every(Boolean);
const ITEMS = {
  tier: ['{ level: a whole number 2 to 6, belowFails: a non-empty string }',
    (e, v) => fields(e, '3dProposal.tier', v, { level: (x) => Number.isInteger(x) && x >= 2 && x <= 6, belowFails: str })],
  tech: ['a non-empty array of { platform, name, docs, version }, all non-empty strings, docs an https URL',
    (e, v) => list(e, '3dProposal.tech', v, { platform: str, name: str, docs: (x) => str(x) && URL.canParse(x) && new URL(x).protocol === 'https:', version: str })],
  assets: ['a non-empty array of { what, source, path? }: source code, user, cc0 or blender, path a non-empty string when present',
    (e, v) => list(e, '3dProposal.assets', v, { what: str, source: (x) => ['code', 'user', 'cc0', 'blender'].includes(x), path: (x) => x === undefined || str(x) })],
  installs: ['an array of non-empty strings (it may be empty)', (e, v) => strArr(v)],
  budget: ['{ fps: a whole number above 0, assetMB: a number above 0 }',
    (e, v) => fields(e, '3dProposal.budget', v, { fps: (x) => Number.isInteger(x) && x > 0, assetMB: (x) => Number.isFinite(x) && x > 0 })],
  fallback: ['{ reducedMotion, unavailable }, non-empty strings', (e, v) => fields(e, '3dProposal.fallback', v, { reducedMotion: str, unavailable: str })],
};

function proposalErrors(p) {
  if (!isObj(p)) return [`"3d": true needs "3dProposal", an object with the seven items: ${PROPOSAL.join(', ')}`];
  const errs = [];
  keyErrors(errs, '3dProposal', p, PROPOSAL);
  for (const [k, [rule, ok]] of Object.entries(ITEMS)) if (Object.hasOwn(p, k) && !ok(errs, p[k])) errs.push(`3dProposal.${k} must be ${rule}`);
  if (!Object.hasOwn(p, 'checks')) return errs;
  const c = p.checks;
  if (!isObj(c)) return [...errs, `3dProposal.checks must be an object with the keys ${CHECKS_3D.join(', ')}`];
  keyErrors(errs, '3dProposal.checks', c, CHECKS_3D);
  for (const k of CHECKS_3D.filter((n) => Object.hasOwn(c, n))) {
    const na = k === 'qa-3d-input' || k === 'qa-3d-game'; // only these may not apply: a scene without input, an app that is not a game
    if (!(typeof c[k] === 'string' && (na ? /^(run|(blocked|n\/a): \S.*)$/ : /^(run|blocked: \S.*)$/).test(c[k]))) {
      errs.push(`3dProposal.checks.${k} must be ${na ? '"run", "blocked: <reason>" or "n/a: <reason>"' : '"run" or "blocked: <reason>" (n/a only for qa-3d-input and qa-3d-game)'}`);
    }
  }
  return errs;
}

// G51 (run 20261217-0807-8858): Before, a plan named no user flows; now "flows" lists them as "<id> (<surface>): <steps>", or says
// "none: <why>" alone for a change with no user-facing behavior. desktop is a valid surface though detection never proposes it.
export const FLOW_RE = /^([a-z0-9][a-z0-9-]*) \((web|cli|ios|android|desktop)\): (\S.*)$/;
const NONE_RE = /^none: \S/;
/** The flow ids of a plan ([] for none or missing). */
export const flowIds = (p) => (Array.isArray(p?.flows) ? p.flows.map((f) => FLOW_RE.exec(f)?.[1]).filter(Boolean) : []);
/** True when the plan says "none: <why>" for its flows. */
export const flowsNone = (p) => Array.isArray(p?.flows) && p.flows.length === 1 && NONE_RE.test(p.flows[0]);
function flowErrors(p, errs) {
  const f = p.flows;
  if (!(strArr(f) && f.length)) return errs.push('flows must be a non-empty array of strings: "<id> (web|cli|ios|android|desktop): <steps>" or one "none: <why>"');
  const seen = new Set();
  for (const e of f) {
    if (/^none(:|$)/.test(e)) {
      if (f.length > 1 || !NONE_RE.test(e)) errs.push(`flows entry "${e}": "none: <why>" must be the only entry, with a non-empty reason`);
      else if (p.ui === true) errs.push('flows "none" is refused with ui: true: a ui plan changes screens, so it names its flows');
      continue;
    }
    const m = FLOW_RE.exec(e);
    if (!m) errs.push(`flows entry "${e}" must look like "<id> (web|cli|ios|android|desktop): <steps>", the id lower-case letters, digits and -`);
    else if (seen.has(m[1])) errs.push(`duplicate flow id ${m[1]}`);
    else seen.add(m[1]);
  }
}

export function validatePlan(p) {
  const errs = [];
  if (!isObj(p)) return ['plan must be an object'];
  const keys = ['goal', 'constraints', 'nonGoals', 'acceptance', 'tasks', 'plannedFiles', 'riskFlags', 'howToRun', 'ui', '3d', '3dReason', '3dProposal', 'flows'];
  for (const k of Object.keys(p)) if (!keys.includes(k)) errs.push(`unknown key: ${k}`);
  if (typeof p.goal !== 'string' || !p.goal.trim()) errs.push('goal must be a non-empty string');
  for (const k of ['constraints', 'nonGoals', 'acceptance', 'plannedFiles', 'howToRun']) {
    if (p[k] !== undefined && !strArr(p[k])) errs.push(`${k} must be an array of non-empty strings`);
  }
  if (p.ui !== undefined && typeof p.ui !== 'boolean') errs.push('ui must be true or false (UI project: Web, desktop, iOS or Android screens)');
  // G3 (run 20261201-1556-f925): a plan with screens records its 3D decision (3d.md 3.1). Checked with ui === true, so a ui that is
  // not a boolean keeps its one error; a plan without ui may still set "3d".
  const d3 = p['3d'];
  if (d3 !== undefined && typeof d3 !== 'boolean') errs.push('"3d" must be true or false');
  else {
    if (p.ui === true && d3 === undefined) errs.push('ui: true needs the 3D decision: "3d": false with "3dReason", or "3d": true with "3dProposal"');
    if (p['3dReason'] !== undefined && d3 !== false) errs.push('"3dReason" goes only with "3d": false');
    if (p['3dProposal'] !== undefined && d3 !== true) errs.push('"3dProposal" goes only with "3d": true');
    if (d3 === false && !str(p['3dReason'])) errs.push('"3d": false needs "3dReason", a non-empty string');
    // review F5: one push per error; a spread of about 200k arguments overflows the stack
    if (d3 === true) for (const e of proposalErrors(p['3dProposal'])) errs.push(e);
  }
  if (p.flows !== undefined) flowErrors(p, errs);
  if (p.riskFlags !== undefined && !(strArr(p.riskFlags) && p.riskFlags.every((f) => RISK_FLAGS.includes(f)))) {
    errs.push(`riskFlags must be a subset of ${RISK_FLAGS.join(', ')}`);
  }
  if (!Array.isArray(p.tasks) || !p.tasks.length) errs.push('tasks must be a non-empty array');
  else {
    const seen = new Set();
    for (const [i, t] of p.tasks.entries()) {
      if (!isObj(t)) { errs.push(`tasks[${i}] must be an object`); continue; }
      for (const k of Object.keys(t)) if (!['id', 'title', 'acceptance', 'files', 'dependsOn', 'design', 'tests', 'testCommand'].includes(k)) errs.push(`unknown key: tasks[${i}].${k}`);
      if (typeof t.id !== 'string' || !/^[A-Za-z][\w-]*$/.test(t.id)) errs.push(`tasks[${i}].id must be an identifier like T1`);
      else if (seen.has(t.id)) errs.push(`duplicate task id ${t.id}`);
      else seen.add(t.id);
      if (typeof t.title !== 'string' || !t.title.trim()) errs.push(`tasks[${i}].title must be a non-empty string`);
      if (!strArr(t.acceptance) || !t.acceptance.length) errs.push(`tasks[${i}].acceptance must list at least one criterion`);
      for (const k of ['files', 'dependsOn']) if (t[k] !== undefined && !strArr(t[k])) errs.push(`tasks[${i}].${k} must be a string array`);
      // G49 (run 20261216-1039-cadc): Before, a task had no design, tests or test command; now all three are optional, and each test path must be matched by an entry of files
      if (t.design !== undefined && !str(t.design)) errs.push(`tasks[${i}].design must be a non-empty string`);
      if (t.testCommand !== undefined && !(strArr(t.testCommand) && t.testCommand.length)) errs.push(`tasks[${i}].testCommand must be a non-empty string array`);
      if (t.tests !== undefined) {
        if (!strArr(t.tests)) errs.push(`tasks[${i}].tests must be a string array`);
        else if (!t.tests.every((x) => strArr(t.files) && overlaps([x], t.files))) errs.push(`tasks[${i}].tests must be listed in files`);
      }
    }
  }
  return errs;
}

export const hashPlan = (p) => createHash('sha256').update(JSON.stringify(p)).digest('hex');
