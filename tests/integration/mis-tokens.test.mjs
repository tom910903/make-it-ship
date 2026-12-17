// G52 (run 20261217-1524-d498): mis tokens reads Claude Code transcripts and a run's store, in temporary directories only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, mis } from '../helpers.mjs';
import { createRun } from '../../scripts/lib/state.mjs';

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();
const U = (out, extra = {}) => ({ input_tokens: 0, output_tokens: out, ...extra }); // weighs 5 x out
const asst = (id, min, out, o = {}) => JSON.stringify({ type: 'assistant', timestamp: at(min), requestId: o.req, message: { id, model: o.model ?? 'claude-test', usage: o.usage ?? U(out) } });
const prompt = (min, text, isMeta = false) => JSON.stringify({ type: 'user', timestamp: at(min), isMeta, message: { role: 'user', content: text } });
const toolResult = (min) => JSON.stringify({ type: 'user', timestamp: at(min), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } });
const RESUME = 'The coordinator sent a message while you were working:\nmore';

function world() {
  const repo = makeRepo();
  const claude = mkdtempSync(join(tmpdir(), 'mis-tok-cc-'));
  const dir = join(claude, 'projects', realpathSync(repo).replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const env = { CLAUDE_CONFIG_DIR: claude };
  const main = (sid, lines) => writeFileSync(join(dir, `${sid}.jsonl`), lines.join('\n') + '\n');
  const agent = (sid, aid, type, lines, description = `${type} job`) => {
    const d = join(dir, sid, 'subagents');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, `agent-${aid}.jsonl`), lines.join('\n') + '\n');
    if (type) writeFileSync(join(d, `agent-${aid}.meta.json`), JSON.stringify({ agentType: type, description }));
  };
  const run = (o = {}) => {
    const r = createRun(repo, { input: 'x', now: new Date(T0) });
    Object.assign(r.state, { startedAt: at(0), approvals: o.approvals ?? [{ action: 'plan', at: at(5) }], reviews: (o.reviews ?? []).map(([kind, min]) => ({ kind, at: at(min) })) });
    writeFileSync(join(r.dir, 'state.json'), JSON.stringify(r.state));
    const evs = [{ at: at(0), type: 'start' }, ...(o.tasks ?? []).map(([action, min]) => ({ at: at(min), type: 'task', id: 'T', action }))];
    writeFileSync(join(r.dir, 'events.jsonl'), evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
    return r.state.runId;
  };
  return { repo, dir, env, main, agent, run, tokens: (args) => mis(repo, ['tokens', ...args], { env }) };
}

test('no transcripts: it fails naming the directory it read', () => {
  const w = world();
  const r = w.tokens([]);
  assert.equal(r.code, 1);
  assert.ok(r.err.includes(w.dir), r.err);
});

test('--session by id and by path, iterations with an advisor, a repeated id inside one file counts once (the last line wins)', () => {
  const w = world();
  const adv = { input_tokens: 1, output_tokens: 1, iterations: [{ type: 'message', input_tokens: 10, output_tokens: 2 }, { type: 'advisor_message', input_tokens: 100, output_tokens: 20 }] };
  w.main('s1', [prompt(1, 'hi'), asst('m1', 1, 1), asst('m1', 1, 3), asst('m2', 2, 0, { usage: adv }), asst('m3', 3, 5, { req: 'r1' }), asst('m3', 3, 5, { req: 'r2' }), '{torn']);
  w.main('s2', [asst('x1', 9, 7)]);
  const a = w.tokens(['--session', 's1']);
  assert.equal(a.code, 0, a.err);
  assert.deepEqual(a.json.main, { weighted: 15 + 20 + 25 + 25, raw: 3 + 12 + 5 + 5, advisor: 100 + 100, calls: 4 });
  assert.deepEqual(a.json.scope.sessions, ['s1']);
  assert.match(a.json.units, /advisor/);
  const b = w.tokens(['--session', join(w.dir, 's2.jsonl')]);
  assert.equal(b.json.totals.weighted, 35);
  assert.equal(w.tokens(['--session', '../s1']).code, 1);
  assert.equal(w.tokens(['--session', 'nothere']).code, 1);
  assert.equal(w.tokens(['--session', join(w.dir, 's1.txt')]).code, 1);
  assert.equal(w.tokens(['--project', join(w.dir, 'nope')]).code, 1);
  // a .jsonl path names its own directory: with --project too it is refused, never read from the other directory
  const other = mkdtempSync(join(tmpdir(), 'mis-tok-other-'));
  const both = w.tokens(['--project', other, '--session', join(w.dir, 's2.jsonl')]);
  assert.equal(both.code, 1);
  assert.match(both.err, /--session <path> names its own directory/);
});

test('without --session or --run the newest .jsonl is read, and --project names the directory', () => {
  const w = world();
  w.main('old', [asst('o1', 1, 1)]);
  w.main('new', [asst('n1', 2, 2)]);
  const later = new Date(Date.now() + 5000);
  utimesSync(join(w.dir, 'new.jsonl'), later, later);
  assert.deepEqual(w.tokens([]).json.scope.sessions, ['new']);
  const p = mis(w.repo, ['tokens', '--project', w.dir], { env: { CLAUDE_CONFIG_DIR: join(w.dir, 'nowhere') } });
  assert.deepEqual(p.json.scope.sessions, ['new']);
  assert.equal(p.json.scope.projectDir, w.dir);
});

test('two sessions sharing ids count them once; the same agent file under two sessions is one agent read from its largest copy', () => {
  const w = world();
  w.main('s1', [asst('m1', 1, 1), asst('m2', 2, 2)]);
  w.main('s2', [asst('m1', 1, 1), asst('m2', 2, 2), asst('m3', 3, 4)]); // a fork: copies m1 and m2
  w.agent('s1', 'a1', 'explorer', [prompt(4, 'go'), asst('e1', 4, 8)]);
  w.agent('s2', 'a1', 'explorer', [prompt(4, 'go'), asst('e1', 4, 8), asst('e2', 5, 16)]);
  w.agent('s2', 'a2', 'explorer', [prompt(6, 'go'), asst('m2', 6, 2), asst('e3', 6, 32)]); // an id the main session already holds
  assert.equal(w.tokens(['--run']).code, 1); // no run yet: refused
  const s = w.tokens(['--session', 's1']); // one session: its own file and agents
  assert.equal(s.json.totals.weighted, 5 * (1 + 2 + 8));
  const all = w.run();
  const full = w.tokens(['--run', all, '--until', at(100)]);
  assert.equal(full.code, 0, full.err);
  assert.equal(full.json.main.calls, 3);
  assert.equal(full.json.totals.weighted, 5 * (1 + 2 + 4 + 8 + 16 + 32));
  const ex = full.json.agents.find((a) => a.type === 'explorer');
  assert.equal(ex.count, 2);
  assert.deepEqual(ex.models, ['claude-test']);
});

function scenario() {
  const w = world();
  const run = w.run({
    tasks: [['start', 8], ['done', 20], ['done', 40]],
    reviews: [['spec', 52], ['quality', 53]],
  });
  w.main('s1', [asst('m0', -5, 1000), asst('m1', 1, 1), prompt(2, 'x'), toolResult(3), asst('m2', 30, 2), asst('m3', 60, 4), asst('m4', 61, 8), asst('m9', 500, 1000)]);
  w.main('s2', [asst('m1', 1, 1), asst('m2', 30, 2)]); // a fork repeating two ids
  const A = (aid, type, lines) => w.agent('s1', aid, type, lines);
  A('exp', 'explorer', [prompt(2, 'x'), asst('a1', 2, 16)]);
  A('prod', 'make-it-ship:product-reviewer', [prompt(3, 'x'), asst('a2', 3, 32)]);
  A('crit', 'make-it-ship:critic', [prompt(4, 'x'), asst('a3', 4, 64)]);
  A('impl', 'make-it-ship:implementer', [JSON.stringify({ type: 'attachment', timestamp: at(-300) }), prompt(9, 'x'), asst('a4', 10, 128),
    prompt(56, RESUME, true), asst('a16', 57, 3)]); // resumed after the first full review: that segment is fixes
  A('pt1', 'make-it-ship:spec-reviewer', [prompt(24, 'x'), asst('a5', 25, 256)]);
  A('pt2', 'make-it-ship:quality-reviewer', [prompt(34, 'x'), asst('a6', 35, 512)]);
  A('spec', 'make-it-ship:spec-reviewer', [prompt(44, 'x'), JSON.stringify({ type: 'user', timestamp: at(44), isMeta: true, message: { content: '<system-reminder>\nx\n</system-reminder>' } }),
    asst('a7', 45, 1024), toolResult(45), prompt(45, 'Stop hook feedback:\nfix it'), asst('a8', 46, 8192),
    prompt(59, RESUME, true), asst('a9', 60, 2048), prompt(69, RESUME, true), prompt(69, 'second line'), asst('a10', 70, 4096)]);
  A('qual', 'make-it-ship:quality-reviewer', [prompt(46, 'x'), asst('a11', 47, 16384)]);
  A('fix', 'make-it-ship:implementer', [prompt(54, 'x'), asst('a12', 55, 32768)]);
  A('gp', 'general-purpose', [prompt(49, 'x'), asst('a13', 50, 65536)]);
  A('nometa', null, [prompt(51, 'x'), asst('a14', 51, 131072)]);
  A('late', 'explorer', [prompt(300, 'x'), asst('a15', 300, 999999)]);
  w.agent('s2', 'impl', 'make-it-ship:implementer', [prompt(9, 'x'), asst('a4', 10, 128)]); // a smaller copy of the same agent
  return { w, run };
}

test('--run buckets by agent order: the keys and their order, per-task reviews, round 1, resumed reviewers (re-reviews), fixes, a late agent out of the window', () => {
  const { w, run } = scenario();
  const r = w.tokens(['--run', run]);
  assert.equal(r.code, 0, r.err);
  const b = Object.fromEntries(r.json.buckets.map((x) => [x.bucket, x.weighted]));
  assert.deepEqual(r.json.buckets.map((x) => x.bucket), ['discover agents', 'plan critique', 'implementation', 'fixes', 'per-task reviews', 'full review round 1', 're-reviews',
    'main session before the first full review', 'main session during the review loop', 'other agents']);
  assert.deepEqual(b, {
    'discover agents': 5 * (16 + 32), 'plan critique': 5 * 64, implementation: 5 * 128, fixes: 5 * (32768 + 3), 'per-task reviews': 5 * (256 + 512),
    'full review round 1': 5 * (1024 + 8192 + 16384), 're-reviews': 5 * (2048 + 4096),
    'main session before the first full review': 5 * (1 + 2), 'main session during the review loop': 5 * (4 + 8), 'other agents': 5 * (65536 + 131072),
  });
  const sum = r.json.buckets.reduce((s, x) => s + x.weighted, 0);
  assert.equal(r.json.totals.weighted, sum);
  assert.equal(r.json.scope.run, run);
  assert.equal(r.json.scope.implementationEnd, at(40));
  assert.equal(r.json.scope.firstFullReview, at(45));
  assert.equal(r.json.scope.from, at(0));
  assert.equal(r.json.scope.to, at(53 + 30));
  assert.ok(Math.abs(r.json.buckets.reduce((s, x) => s + x.share, 0) - 1) < 0.01);
  // the same run read as the current one, and with --run=<id>
  assert.equal(w.tokens(['--run']).json.scope.run, run);
  assert.deepEqual(w.tokens([`--run=${run}`]).json.buckets, r.json.buckets);
});

test('--run window: it ends 30 minutes after the latest record, and --until overrides it', () => {
  const { w, run } = scenario();
  const r = w.tokens(['--run', run]);
  assert.equal(r.json.scope.to, at(53 + 30));
  const u = w.tokens(['--run', run, '--until', at(44)]);
  assert.equal(u.json.scope.to, at(44));
  assert.equal(u.json.buckets.find((x) => x.bucket === 'fixes').weighted, 0);
  assert.equal(w.tokens(['--run', run, '--until', 'soon']).code, 1);
});

test('agents sorted by weighted, biggest sums a resumed agent over its segments', () => {
  const { w, run } = scenario();
  const r = w.tokens(['--run', run]);
  const types = r.json.agents.map((a) => a.type);
  assert.equal(types[0], 'unknown'); // 131072 out
  assert.deepEqual(types.slice(0, 3), ['unknown', 'general-purpose', 'implementer']);
  const sorted = r.json.agents.map((a) => a.weighted);
  assert.deepEqual(sorted, [...sorted].sort((a, b) => b - a));
  const impl = r.json.agents.find((a) => a.type === 'implementer');
  assert.equal(impl.count, 2);
  assert.equal(r.json.biggest.length, 5);
  const spec = r.json.biggest.find((a) => a.type === 'spec-reviewer' && a.weighted === 5 * (1024 + 8192 + 2048 + 4096));
  assert.ok(spec, JSON.stringify(r.json.biggest));
  assert.equal(spec.segments.length, 3);
  assert.equal(spec.segments.reduce((s, x) => s + x.weighted, 0), spec.weighted);
});

test('G45 shape: reviewers, a fix implementer, the records, task done, then delta reviewers (round 1 = first reviewers, fixes, re-reviews, per-task 0)', () => {
  const w = world();
  const run = w.run({ tasks: [['start', 5], ['done', 40]], reviews: [['spec', 32], ['quality', 33]] });
  w.main('s1', [asst('m1', 1, 1)]);
  const A = (aid, type, lines) => w.agent('s1', aid, type, lines);
  A('impl', 'implementer', [prompt(9, 'x'), asst('b1', 10, 2)]);
  A('s1r', 'spec-reviewer', [prompt(19, 'x'), asst('b2', 20, 4)]);
  A('q1r', 'quality-reviewer', [prompt(20, 'x'), asst('b3', 21, 8)]);
  A('fix', 'implementer', [prompt(29, 'x'), asst('b4', 30, 16)]);
  A('d1', 'spec-reviewer', [prompt(49, 'x'), asst('b5', 50, 32)]);
  A('d2', 'quality-reviewer', [prompt(50, 'x'), asst('b6', 51, 64)]);
  const r = w.tokens(['--run', run]);
  const b = Object.fromEntries(r.json.buckets.map((x) => [x.bucket, x.weighted]));
  assert.equal(r.json.scope.implementationEnd, at(20));
  assert.equal(b['full review round 1'], 5 * (4 + 8));
  assert.equal(b.fixes, 5 * 16);
  assert.equal(b['re-reviews'], 5 * (32 + 64));
  assert.equal(b['per-task reviews'], 0);
  assert.equal(b.implementation, 5 * 2);
});

test('a run with no task event ends its implementation at the last plan approval; its token total is read from the whole window', () => {
  const w = world();
  const run = w.run({ approvals: [{ action: 'plan', at: at(5) }, { action: 'plan', at: at(10) }] });
  w.main('s1', [asst('m1', 1, 1), asst('m2', 12, 2)]);
  const r = w.tokens(['--run', run]);
  assert.equal(r.json.scope.implementationEnd, at(10));
  assert.equal(r.json.main.calls, 2);
});
