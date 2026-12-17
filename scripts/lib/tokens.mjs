// G52 (run 20261217-1524-d498): mis tokens. Before, where a run's tokens went was read by hand from Claude Code transcripts; now this reads them
// (and a run's store) and prints weighted tokens per agent and, for a run, per phase. It reads local files only and opens no connection.
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fail, flag, rootOf } from './cli-util.mjs';
import { loadRun, readEvents } from './state.mjs';

const UNITS = 'weighted tokens = input + 1.25 x 5-minute cache writes + 2 x 1-hour cache writes + 0.1 x cache reads + 5 x output; raw = input + cache writes + cache reads + output; '
  + 'the advisor is counted apart (its own column, never in weighted)';
const BUCKETS = ['discover agents', 'plan critique', 'implementation', 'fixes', 'per-task reviews', 'full review round 1', 're-reviews',
  'main session before the first full review', 'main session during the review loop', 'other agents'];
const DISCOVER = new Set(['explorer', 'analyst', 'document-specialist', 'architect', 'planner', 'product-reviewer']);
const IMPLEMENT = new Set(['implementer', 'executor', 'designer', 'code-simplifier', 'debugger', 'test-engineer', 'writer']);
const REVIEWER = { 'spec-reviewer': 'spec', 'quality-reviewer': 'quality', 'security-reviewer': 'security', 'design-reviewer': 'design' };
// A user line starting with one of these continues the current segment of an agent transcript (tool results and attachments are not prompts either).
const CONTINUES = ['[SYSTEM NOTIFICATION', '[Request interrupted', '<system-reminder>', 'Stop hook feedback:', 'Your response above was cut off'];
const WINDOW_AFTER_LAST_RECORD_MS = 30 * 60000;

/** Weighted tokens of one usage object (the 5-minute and 1-hour cache writes come from cache_creation; without it all writes count as 5-minute). */
export function weigh(u) {
  const { writes5, writes1 } = writes(u);
  return (u.input_tokens || 0) + 1.25 * writes5 + 2 * writes1 + 0.1 * (u.cache_read_input_tokens || 0) + 5 * (u.output_tokens || 0);
}
function writes(u) {
  const cc = u.cache_creation;
  return cc ? { writes5: cc.ephemeral_5m_input_tokens || 0, writes1: cc.ephemeral_1h_input_tokens || 0 } : { writes5: u.cache_creation_input_tokens || 0, writes1: 0 };
}
const rawOf = (u) => { const w = writes(u); return (u.input_tokens || 0) + w.writes5 + w.writes1 + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0); };

/** One message's usage as { weighted, raw, advisor }: iterations of type advisor_message go to advisor, the rest are main. */
export function cost(usage) {
  const its = Array.isArray(usage.iterations) && usage.iterations.length ? usage.iterations : null;
  if (!its) return { weighted: weigh(usage), advisor: 0, raw: rawOf(usage) };
  const c = { weighted: 0, advisor: 0, raw: 0 };
  for (const it of its) {
    if (it.type === 'advisor_message') c.advisor += weigh(it);
    else { c.weighted += weigh(it); c.raw += rawOf(it); }
  }
  return c;
}

const promptText = (o) => {
  const c = o.message?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c) || c.some((b) => b?.type === 'tool_result')) return '';
  return c.filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
};

/** One transcript, line by line: its assistant messages (the last line of an id wins) and, in order, the prompt segments they fall in. */
async function readTranscript(file) {
  const msgs = new Map(), starts = [];
  let pending = true;
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    // shortcut: a line is looked at only when it holds the compact "type":"assistant"/"user" Claude Code writes, so a pretty-printed transcript reads as empty; upgrade if that format changes
    if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.type === 'user') {
      const t = promptText(o).trim();
      if (t && !CONTINUES.some((p) => t.startsWith(p))) pending = true;
      continue;
    }
    const m = o.message, ts = Date.parse(o.timestamp);
    if (o.type !== 'assistant' || !m?.id || !m.usage || Number.isNaN(ts)) continue;
    const key = `${m.id}|${o.requestId ?? ''}`, prev = msgs.get(key);
    let seg = prev?.seg;
    if (!prev) {
      if (pending) { starts.push(ts); pending = false; }
      seg = starts.length - 1;
    }
    msgs.set(key, { key, ts: prev?.ts ?? ts, seg, model: m.model && m.model !== '<synthetic>' ? m.model : null, ...cost(m.usage) });
  }
  return { msgs: [...msgs.values()], starts };
}

const sumOf = (list) => list.reduce((s, m) => { s.weighted += m.weighted; s.raw += m.raw; s.advisor += m.advisor; s.calls += 1; return s; }, { weighted: 0, raw: 0, advisor: 0, calls: 0 });
const whole = (s) => ({ ...s, weighted: Math.round(s.weighted), raw: Math.round(s.raw), advisor: Math.round(s.advisor) });
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const dirsOf = (p) => readdirSync(p, { withFileTypes: true });

/** The project directory, the sessions to read and the --run option, from the arguments. */
function target(args, cwd) {
  let runId; let wantRun = false;
  const re = args.findIndex((a) => a.startsWith('--run=')); // --run=<id>, like the other flags' --name=value
  if (re >= 0) { wantRun = true; runId = args.splice(re, 1)[0].slice(6) || undefined; }
  const ri = args.indexOf('--run');
  if (ri >= 0) { wantRun = true; if (args[ri + 1] && !args[ri + 1].startsWith('--')) runId = args.splice(ri, 2)[1]; else args.splice(ri, 1); }
  const session = flag(args, '--session'), project = flag(args, '--project'), until = flag(args, '--until');
  if (args.length) fail('usage: mis tokens [--session <id|path>] [--run [<runId>]] [--project <dir>] [--until <ISO time>]');
  const untilMs = until === undefined ? undefined : Date.parse(until);
  if (until !== undefined && Number.isNaN(untilMs)) fail(`--until needs an ISO time, not "${until}"`);
  if (project !== undefined && session?.endsWith('.jsonl')) fail('--session <path> names its own directory: drop --project, or pass --session a session id');
  let dir;
  if (project !== undefined) {
    dir = resolve(cwd, project);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) fail(`--project ${project} is not an existing directory`);
  } else if (session !== undefined && session.endsWith('.jsonl')) {
    dir = dirname(resolve(cwd, session));
  } else {
    const base = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
    dir = join(base, rootOf(cwd).replace(/[^A-Za-z0-9]/g, '-'));
  }
  let ids;
  if (session !== undefined) {
    const path = session.endsWith('.jsonl');
    if (!path && !/^[A-Za-z0-9_-]+$/.test(session)) fail(`--session takes a session id or a path ending in .jsonl, not "${session}"`);
    const file = path ? resolve(cwd, session) : join(dir, `${session}.jsonl`);
    if (!existsSync(file)) fail(`no transcript ${file}`);
    ids = [basename(file, '.jsonl')];
  } else {
    const files = existsSync(dir) ? dirsOf(dir).filter((e) => e.isFile() && e.name.endsWith('.jsonl')).map((e) => ({ id: e.name.slice(0, -6), m: statSync(join(dir, e.name)).mtimeMs })) : [];
    if (!files.length) fail(`no transcripts found in ${dir}`);
    ids = wantRun ? files.map((f) => f.id).sort() : [files.sort((a, b) => b.m - a.m || (a.id < b.id ? -1 : 1))[0].id];
  }
  return { dir, ids, wantRun, runId, untilMs };
}

/** Every main session's messages and every agent's segments, each message counted once across all the files (see the plan, G52 T1). */
async function readAll(dir, ids) {
  const seen = new Set(), mains = [];
  for (const id of ids) {
    const t = await readTranscript(join(dir, `${id}.jsonl`));
    mains.push({ id, first: Math.min(...t.msgs.map((m) => m.ts)), msgs: t.msgs });
  }
  mains.sort((a, b) => a.first - b.first || (a.id < b.id ? -1 : 1));
  const main = [];
  for (const s of mains) for (const m of s.msgs) if (!seen.has(m.key)) { seen.add(m.key); main.push(m); }
  const copies = new Map(); // agent id -> its largest copy
  for (const id of [...ids].sort()) {
    const sub = join(dir, id, 'subagents');
    if (!existsSync(sub)) continue;
    for (const e of dirsOf(sub)) {
      const a = /^agent-(.+)\.jsonl$/.exec(e.name);
      if (!a || !e.isFile()) continue;
      const size = statSync(join(sub, e.name)).size, cur = copies.get(a[1]);
      if (!cur || size > cur.size) copies.set(a[1], { size, file: join(sub, e.name) }); // equal sizes keep the first, the session whose name sorts first
    }
  }
  const agents = [];
  for (const id of [...copies.keys()].sort()) {
    const { file } = copies.get(id), t = await readTranscript(file);
    let meta = {};
    try { meta = JSON.parse(readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch { /* a missing meta gives type unknown */ }
    const segs = t.starts.map((start) => ({ start, msgs: [] }));
    for (const m of t.msgs) if (!seen.has(m.key)) { seen.add(m.key); segs[m.seg].msgs.push(m); }
    agents.push({ id, type: String(meta.agentType || 'unknown').replace(/^[^:]*:/, ''), description: meta.description ?? '', segs: segs.filter((s) => s.msgs.length) });
  }
  return { main, agents };
}

/** The implementation end and the first full review, from the run's records and the agents' segments (never from the review records alone). */
function phases(state, events, agents, from, to) {
  const ms = (s) => Date.parse(s);
  const lastTask = events.filter((e) => e.type === 'task' && (e.action === 'done' || e.action === 'fail')).map((e) => ms(e.at)).filter(Number.isFinite).at(-1);
  const lastApproval = (state.approvals ?? []).filter((a) => a.action === 'plan').map((a) => ms(a.at)).filter(Number.isFinite).at(-1);
  const reviewSegs = agents.flatMap((a) => (REVIEWER[a.type] ? a.segs.map((s) => ({ kind: REVIEWER[a.type], start: s.start })) : []));
  const R = lastTask === undefined ? undefined : (state.reviews ?? []).filter((r) => Object.values(REVIEWER).includes(r.kind) && ms(r.at) < lastTask).sort((a, b) => ms(a.at) - ms(b.at))[0];
  let end = lastTask ?? lastApproval ?? from;
  if (R) {
    const before = reviewSegs.filter((s) => s.kind === R.kind && s.start < ms(R.at)).map((s) => s.start);
    if (before.length) end = Math.max(...before);
  }
  const first = Math.min(to, ...reviewSegs.filter((s) => s.start >= end).map((s) => s.start));
  return { end, first };
}

function bucketOf(type, start, { end, first }, rounds) {
  const kind = REVIEWER[type];
  if (DISCOVER.has(type)) return 'discover agents';
  if (type === 'critic') return 'plan critique';
  if (IMPLEMENT.has(type)) return start < first ? 'implementation' : 'fixes';
  if (!kind) return 'other agents';
  if (start < end) return 'per-task reviews';
  if (rounds.has(kind)) return 're-reviews';
  rounds.add(kind);
  return 'full review round 1';
}

async function tokens(args, cwd) {
  const t = target(args, cwd);
  const { main, agents } = await readAll(t.dir, t.ids);
  let from = -Infinity, to = t.untilMs ?? Infinity, run = null, state, events;
  if (t.wantRun) {
    run = loadRun(cwd, t.runId);
    if (!run) fail(t.runId ? `no run ${t.runId}` : 'no current run (give a run id: mis tokens --run <runId>)');
    state = run.state; events = readEvents(run);
    from = Date.parse(state.startedAt);
    if (t.untilMs === undefined) {
      const stamps = [...(state.approvals ?? []).map((a) => a.at), ...(state.reviews ?? []).map((r) => r.at), ...(state.evidence ?? []).map((e) => e.endedAt), ...events.map((e) => e.at)]
        .map((s) => Date.parse(s)).filter(Number.isFinite);
      to = Math.max(from, ...stamps) + WINDOW_AFTER_LAST_RECORD_MS;
    }
  }
  const inWin = (ms) => ms >= from && ms <= to;
  const mainIn = main.filter((m) => inWin(m.ts));
  const segsIn = agents.map((a) => ({ ...a, segs: a.segs.filter((s) => inWin(s.start)) })).filter((a) => a.segs.length);
  const all = [...mainIn, ...segsIn.flatMap((a) => a.segs.flatMap((s) => s.msgs))];
  const scope = { projectDir: t.dir, sessions: t.ids, run: run ? state.runId : null, from: iso(from), to: iso(to), implementationEnd: null, firstFullReview: null };
  const result = { scope, units: UNITS, totals: whole(sumOf(all)), main: whole(sumOf(mainIn)) };

  const rows = new Map(), perAgent = segsIn.map((a) => {
    const segs = a.segs.map((s) => ({ start: iso(s.start), ...whole(sumOf(s.msgs)), models: s.msgs.map((m) => m.model).filter(Boolean) }));
    return { ...a, total: sumOf(a.segs.flatMap((s) => s.msgs)), segments: segs };
  });
  for (const a of perAgent) {
    const r = rows.get(a.type) ?? { type: a.type, count: 0, weighted: 0, raw: 0, advisor: 0, models: new Set() };
    r.count += 1; r.weighted += a.total.weighted; r.raw += a.total.raw; r.advisor += a.total.advisor;
    a.segments.forEach((s) => s.models.forEach((x) => r.models.add(x)));
    rows.set(a.type, r);
  }
  result.agents = [...rows.values()].sort((a, b) => b.weighted - a.weighted).map(({ models, ...r }) => ({ ...whole(r), models: [...models].sort() }));
  result.biggest = [...perAgent].sort((a, b) => b.total.weighted - a.total.weighted).slice(0, 5)
    .map((a) => ({ type: a.type, description: a.description, weighted: Math.round(a.total.weighted), segments: a.segments.map((s) => ({ start: s.start, weighted: s.weighted })) }));

  if (run) {
    const ph = phases(state, events, segsIn, from, to);
    scope.implementationEnd = iso(ph.end); scope.firstFullReview = iso(ph.first);
    const sums = new Map(BUCKETS.map((b) => [b, []]));
    const rounds = new Set();
    const segList = segsIn.flatMap((a) => a.segs.map((s) => ({ type: a.type, ...s }))).sort((a, b) => a.start - b.start);
    for (const s of segList) sums.get(bucketOf(s.type, s.start, ph, rounds)).push(...s.msgs);
    for (const m of mainIn) sums.get(m.ts < ph.first ? BUCKETS[7] : BUCKETS[8]).push(m);
    const total = result.totals.weighted;
    result.buckets = BUCKETS.map((bucket) => { const s = whole(sumOf(sums.get(bucket))); return { bucket, weighted: s.weighted, raw: s.raw, advisor: s.advisor, share: total ? Math.round((s.weighted / total) * 1000) / 1000 : 0 }; });
  }
  return result;
}

export const tokenCommands = { tokens };
