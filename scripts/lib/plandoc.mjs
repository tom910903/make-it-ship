// Plan documents (absorbs Superpowers writing-plans / executing-plans, OMC plan, gstack spec): a Markdown plan that a
// person can read and `mis start --plan` can execute. One parser for `mis plan check` and `mis start --plan`.
//
// ## Goal            one paragraph                       (required)
// ## Constraints / ## Non-goals / ## Risk flags          bullet lists (optional)
// ## UI (## 화면)    the screens the work builds or changes (ui: true), or "none"/"없음" (optional; an empty one is missing)
// ## 3D              the 3D decision, required with screens: one line "none: <why>" or "없음: <why>" ("3d": false), or a ```json
//                    block with the seven-item proposal ("3d": true); a ## 3D section in neither form is missing
// ## Flows (## 사용자 흐름)  G51: bullets "<id> (web|cli|ios|android|desktop): <steps>", or one "none: <why>" line (optional)
// ## Tasks           ### T1: title, then bullets = acceptance criteria;
//                    optional `Files: a, b` and `Depends on: T1` lines   (required, each task needs a bullet)
//                    G49: optional `Tests: a, b` (each also in Files), `Test command: node --test x.mjs` (split on whitespace, no shell)
//                    and `Design: text` lines (consecutive ones join with newlines)
// ## Acceptance criteria   bullets                       (required)
// ## Verification    bullets with the commands to run    (required)

const SECTIONS = {
  goal: /^(goal|목표)$/i, constraints: /^(constraints|제약)$/i, nonGoals: /^(non-?goals|out of scope|범위 밖)$/i,
  tasks: /^(tasks|작업)$/i, acceptance: /^(acceptance( criteria)?|수용 기준)$/i, verification: /^(verification( commands)?|how to verify|검증)$/i,
  riskFlags: /^(risk flags|위험 신호)$/i, ui: /^(ui|화면)$/i, threeD: /^3d$/i, flows: /^(flows|사용자 흐름)$/i,
};
export const REQUIRED_SECTIONS = ['goal', 'tasks', 'acceptance', 'verification'];

const bullets = (lines) => lines.map((l) => l.match(/^\s*[-*]\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/)?.[1]).filter(Boolean);
const list = (s) => s.split(',').map((x) => x.trim().replace(/^`|`$/g, '')).filter(Boolean);

export function parsePlanDoc(md) {
  const body = {};
  let cur = null;
  for (const line of String(md).replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) { cur = Object.keys(SECTIONS).find((k) => SECTIONS[k].test(h[1])) ?? null; if (cur) body[cur] ??= []; continue; }
    if (cur) body[cur].push(line);
  }
  const tasks = [];
  let t = null;
  for (const line of body.tasks ?? []) {
    const h = line.match(/^###\s+([A-Za-z][\w-]*)\s*[:.)-]\s*(.+?)\s*$/);
    if (h) { t = { id: h[1], title: h[2], acceptance: [] }; tasks.push(t); continue; }
    if (!t) continue;
    const f = line.match(/^\s*files?\s*:\s*(.+)$/i);
    const d = line.match(/^\s*depends on\s*:\s*(.+)$/i);
    const ts = line.match(/^\s*tests?\s*:\s*(.+)$/i);
    const tc = line.match(/^\s*test command\s*:\s*(.+)$/i);
    const ds = line.match(/^\s*design\s*:\s*(.+?)\s*$/i);
    if (f) t.files = list(f[1]);
    else if (ts) t.tests = list(ts[1]);
    else if (tc) t.testCommand = tc[1].trim().split(/\s+/);
    else if (ds) t.design = t.design === undefined ? ds[1] : `${t.design}\n${ds[1]}`;
    else if (d) t.dependsOn = list(d[1]);
    else t.acceptance.push(...bullets([line]));
  }
  const missing = REQUIRED_SECTIONS.filter((k) => !(k === 'goal' ? (body.goal ?? []).join(' ').trim() : k === 'tasks' ? tasks.length : bullets(body[k] ?? []).length));
  for (const x of tasks) if (!x.acceptance.length) missing.push(`acceptance criteria of task ${x.id}`);
  const ui = body.ui?.map((l) => (/^[\s*_-]*$/.test(l) ? '' : (bullets([l])[0] ?? l.trim()))).filter(Boolean); // only separator lines (`---`) drop; a non-bullet line stays text
  const none = ui?.length === 1 && /^(none|없음)\.?$/i.test(ui[0]);
  // "none" with more text (`- none (CLI only)`) is refused, never read as no ui: that would skip the design gate; so are
  // N/A, 해당 없음 and No UI, which are neither "none" nor a screen (no ui: true either)
  const unclear = ui?.length === 1 && !none && /^(none|없음|n\/a|해당\s*(사항\s*)?없음|no\s+ui)(?![a-z])/i.test(ui[0]);
  if (ui && (!ui.length || unclear)) missing.push('screens under ## UI (or "none")');
  const screens = ui?.length && !none && !unclear;
  // G3 (run 20261201-1556-f925): blank and separator lines drop, as under ## UI; then one none: line, or a json fence around the rest
  const d3 = body.threeD?.filter((l) => !/^[\s*_-]*$/.test(l));
  const why = d3?.length === 1 && (bullets(d3)[0] ?? d3[0].trim()).match(/^(?:none|없음)\s*:\s*(\S.*)$/i)?.[1];
  let threeD, broken = '';
  if (why) threeD = { '3d': false, '3dReason': why };
  else if (d3?.length > 1 && /^\s*```json\s*$/i.test(d3[0]) && /^\s*```\s*$/.test(d3.at(-1))) {
    try { threeD = { '3d': true, '3dProposal': JSON.parse(d3.slice(1, -1).join('\n')) }; } catch (e) { broken = `: the json block does not parse: ${e.message}`; }
  }
  if (!threeD && (d3 || screens)) missing.push(`the 3D decision under ## 3D ("none: <why>" or a json block with the seven items)${broken}`);
  // G51 (run 20261217-0807-8858): ## Flows bullets map to flows as the verification bullets map to howToRun; a bare "none: <why>" line counts too
  const flows = bullets(body.flows ?? []).length ? bullets(body.flows) : (body.flows ?? []).map((l) => l.trim()).filter(Boolean);
  const plan = {
    goal: (body.goal ?? []).map((l) => l.trim()).filter(Boolean).join(' '),
    ...(bullets(body.constraints ?? []).length ? { constraints: bullets(body.constraints) } : {}),
    ...(bullets(body.nonGoals ?? []).length ? { nonGoals: bullets(body.nonGoals) } : {}),
    acceptance: bullets(body.acceptance ?? []),
    tasks,
    howToRun: bullets(body.verification ?? []).map((c) => c.replace(/^`(.+)`$/, '$1')),
    ...(bullets(body.riskFlags ?? []).length ? { riskFlags: bullets(body.riskFlags).map((x) => x.toLowerCase()) } : {}),
    ...(screens ? { ui: true } : {}),
    ...(flows.length ? { flows } : {}),
    ...threeD,
  };
  return { plan, missing };
}
