// Plan documents (absorbs Superpowers writing-plans / executing-plans, OMC plan, gstack spec): a Markdown plan that a
// person can read and `mis start --plan` can execute. One parser for `mis plan check` and `mis start --plan`.
//
// ## Goal            one paragraph                       (required)
// ## Constraints / ## Non-goals / ## Risk flags          bullet lists (optional)
// ## UI (## 화면)    the screens the work builds or changes (ui: true), or "none"/"없음" (optional; an empty one is missing)
// ## Tasks           ### T1: title, then bullets = acceptance criteria;
//                    optional `Files: a, b` and `Depends on: T1` lines   (required, each task needs a bullet)
// ## Acceptance criteria   bullets                       (required)
// ## Verification    bullets with the commands to run    (required)

const SECTIONS = {
  goal: /^(goal|목표)$/i, constraints: /^(constraints|제약)$/i, nonGoals: /^(non-?goals|out of scope|범위 밖)$/i,
  tasks: /^(tasks|작업)$/i, acceptance: /^(acceptance( criteria)?|수용 기준)$/i, verification: /^(verification( commands)?|how to verify|검증)$/i,
  riskFlags: /^(risk flags|위험 신호)$/i, ui: /^(ui|화면)$/i,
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
    if (f) t.files = list(f[1]);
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
  const plan = {
    goal: (body.goal ?? []).map((l) => l.trim()).filter(Boolean).join(' '),
    ...(bullets(body.constraints ?? []).length ? { constraints: bullets(body.constraints) } : {}),
    ...(bullets(body.nonGoals ?? []).length ? { nonGoals: bullets(body.nonGoals) } : {}),
    acceptance: bullets(body.acceptance ?? []),
    tasks,
    howToRun: bullets(body.verification ?? []).map((c) => c.replace(/^`(.+)`$/, '$1')),
    ...(bullets(body.riskFlags ?? []).length ? { riskFlags: bullets(body.riskFlags).map((x) => x.toLowerCase()) } : {}),
    ...(ui?.length && !none && !unclear ? { ui: true } : {}),
  };
  return { plan, missing };
}
