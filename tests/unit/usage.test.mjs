// G49 (run 20261216-1039-cadc): usage readers for failover.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { claudeUsage, recordLimitStop, codexUsage, geminiUsage, LIMIT_PCT } from '../../scripts/lib/usage.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'usage-'));
const NOW = Date.parse('2026-12-16T12:00:00Z'), sec = (t) => Math.floor(t / 1000);
const state = (input, mtime) => {
  const h = tmp(); process.env.MIS_STATE_HOME = h;
  if (input) { const f = join(h, 'statusline-last.json'); writeFileSync(f, JSON.stringify(input)); if (mtime) utimesSync(f, mtime / 1000, mtime / 1000); }
  return h;
};
const rl = (pct, resets) => ({ rate_limits: { five_hour: { used_percentage: pct, resets_at: sec(resets) } } });

test('claude: 95 percent inside a window is limited, below is not', () => {
  assert.equal(LIMIT_PCT, 95);
  state(rl(95, NOW + 3600e3)); assert.equal(claudeUsage(NOW).limited, true);
  state(rl(94, NOW + 3600e3)); assert.equal(claudeUsage(NOW).limited, false);
});
test('claude: a passed reset does not count', () => {
  state(rl(99, NOW - 1000));
  const u = claudeUsage(NOW); assert.equal(u.limited, false); assert.deepEqual(u.windows, []);
});
test('claude: nothing saved is unknown', () => { state(null); assert.ok(claudeUsage(NOW).unknown); });
test('claude: a limit stop with a future resetAt is limited, a passed one is not', () => {
  const h = state(null);
  recordLimitStop({ last_assistant_message: `Claude usage limit reached|${sec(NOW + 3600e3)}` }, NOW);
  assert.equal(claudeUsage(NOW + 60e3).limited, true);
  assert.equal(claudeUsage(NOW + 7200e3).limited, false);
  assert.ok(h);
});
test('claude: a stop without resetAt is cleared once the status line is written after it', () => {
  state(null);
  assert.equal(recordLimitStop({ error: 'rate_limit' }, NOW).resetAt, null);
  assert.equal(claudeUsage(NOW + 1000).limited, true);
  const h = state(rl(10, NOW + 3600e3), NOW + 5000); // new home: copy the stop record
  writeFileSync(join(h, 'limit-stop.json'), JSON.stringify({ at: new Date(NOW).toISOString(), resetAt: null }));
  assert.equal(claudeUsage(NOW + 6000).limited, false);
  const h2 = state(rl(10, NOW + 3600e3), NOW - 5000);
  writeFileSync(join(h2, 'limit-stop.json'), JSON.stringify({ at: new Date(NOW).toISOString(), resetAt: null }));
  assert.equal(claudeUsage(NOW + 6000).limited, true);
});

const codexHome = (days) => {
  const home = tmp();
  for (const [day, name, body] of days) {
    const d = join(home, 'sessions', ...day.split('-')); mkdirSync(d, { recursive: true });
    writeFileSync(join(d, name), body);
  }
  return home;
};
const ev = (pct, extra = {}) => JSON.stringify({ payload: { type: 'token_count', rate_limits: { primary: { used_percent: pct, window_minutes: 300, resets_at: sec(NOW + 3600e3) }, secondary: { used_percent: 10, window_minutes: 10080, resets_at: sec(NOW + 86400e3) }, ...extra } } }) + '\n';
test('codex: newest day, last token_count, .jsonl', () => {
  const home = codexHome([['2026-12-15', 'rollout-a.jsonl', ev(99)], ['2026-12-16', 'rollout-a.jsonl', ev(10) + ev(96)], ['2026-12-14', 'rollout-z.jsonl', ev(99)]]);
  const u = codexUsage({ home, now: NOW });
  assert.equal(u.limited, true); assert.deepEqual(u.windows.map((w) => [w.name, w.usedPct]), [['five_hour', 96], ['seven_day', 10]]);
});
test('codex: .jsonl.zst and rate_limit_reached_type', () => {
  const home = codexHome([['2026-12-16', 'rollout-b.jsonl.zst', zstdCompressSync(Buffer.from(ev(20, { rate_limit_reached_type: 'primary' })))]]);
  const u = codexUsage({ home, now: NOW }); assert.equal(u.limited, true); assert.equal(u.reason, 'reached');
  assert.equal(codexUsage({ home: codexHome([['2026-12-16', 'rollout-c.jsonl', ev(20)]]), now: NOW }).limited, false);
});
test('codex: no logs is unknown, never throws', () => assert.ok(codexUsage({ home: tmp(), now: NOW }).unknown));

const gemini = (lastUpdated, content) => {
  const home = tmp(), d = join(home, 'tmp', 'p', 'chats'); mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'session-1.json'), JSON.stringify({ lastUpdated, messages: [{ type: 'user', content: 'hi' }, { type: 'error', content }] }));
  return home;
};
test('gemini: a quota error today is limited, yesterday is not', () => {
  const today = new Date(NOW).toISOString();
  assert.equal(geminiUsage({ home: gemini(today, 'RESOURCE_EXHAUSTED: quota'), now: NOW }).limited, true);
  assert.equal(geminiUsage({ home: gemini(new Date(NOW - 36 * 3600e3).toISOString(), 'quota exceeded'), now: NOW }).limited, false);
  assert.ok(geminiUsage({ home: tmp(), now: NOW }).unknown);
});

test('codex: reached counts only while the named window still has a future reset', () => {
  const past = { primary: { used_percent: 20, window_minutes: 300, resets_at: sec(NOW - 86400e3) } };
  assert.equal(codexUsage({ home: codexHome([['2026-12-16', 'rollout-d.jsonl', ev(20, { ...past, rate_limit_reached_type: 'primary' })]]), now: NOW }).limited, false);
  assert.equal(codexUsage({ home: codexHome([['2026-12-16', 'rollout-e.jsonl', ev(20, { ...past, rate_limit_reached_type: 'secondary' })]]), now: NOW }).limited, true);
  assert.equal(codexUsage({ home: codexHome([['2026-12-16', 'rollout-f.jsonl', ev(20, { rate_limit_reached_type: 'other' })]]), now: NOW }).limited, true);
});
test('gemini: only a quota error item or the fallback info item is a limit', () => {
  const home = (messages) => { const h = tmp(), d = join(h, 'tmp', 'p', 'chats'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'session-1.json'), JSON.stringify({ lastUpdated: new Date(NOW).toISOString(), messages })); return h; };
  const u = (m) => geminiUsage({ home: home([m]), now: NOW }).limited;
  assert.equal(u({ type: 'gemini', content: 'about the quota and rate limit docs' }), false);
  assert.equal(u({ type: 'error', content: 'network unreachable' }), false);
  assert.equal(u({ type: 'info', content: 'Switched to fallback model gemini-flash' }), true);
  assert.equal(u({ type: 'error', content: '429 quota' }), true);
});
test('claude: a stop without resetAt counts for at most five hours', () => {
  const h = state(null);
  writeFileSync(join(h, 'limit-stop.json'), JSON.stringify({ at: new Date(NOW).toISOString(), resetAt: null }));
  assert.equal(claudeUsage(NOW + 4 * 3600e3).limited, true);
  assert.equal(claudeUsage(NOW + 5 * 3600e3 + 1000).limited, false);
});
test('claude: a quoted reset far in the future is capped at seven days', () => {
  state(null);
  const r = recordLimitStop({ last_assistant_message: `Claude usage limit reached|${sec(Date.parse('2100-01-01T00:00:00Z'))}` }, NOW);
  assert.equal(r.resetAt, new Date(NOW + 7 * 86400e3).toISOString());
});

// G53 (run 20261217-1720-a504): codex tokens and expired windows, gemini today's requests, and the mtime cache (fixtures only).
const ISO = (t) => new Date(t).toISOString();
const cev = (at, tokens, rate, extra = {}) => JSON.stringify({ timestamp: ISO(at), type: 'event_msg', payload: { type: 'token_count', info: tokens == null ? null : { total_token_usage: { total_tokens: tokens } }, ...(rate ? { rate_limits: { ...rate, ...extra } } : {}) } }) + '\n';
const RATE = { primary: { used_percent: 42, window_minutes: 300, resets_at: sec(NOW + 3600e3) }, secondary: { used_percent: 18, window_minutes: 10080, resets_at: sec(NOW - 3600e3) } };
const codexFile = (home) => join(home, 'sessions', '2026', '12', '16', 'rollout-t.jsonl');
const cacheOf = () => JSON.parse(readFileSync(join(process.env.MIS_STATE_HOME, 'hud-usage.json'), 'utf8'));
const touch = (f, t) => utimesSync(f, t / 1000, t / 1000);

test('codex: tokens, eventAt and an expired window in windowsAll only', () => {
  state(null);
  const home = codexHome([['2026-12-16', 'rollout-t.jsonl', cev(NOW - 5000, 10, RATE) + cev(NOW - 2000, 1234567, RATE) + cev(NOW - 1000, null, RATE)]]);
  const u = codexUsage({ home, now: NOW });
  assert.equal(u.tokens, 1234567); assert.equal(u.eventAt, NOW - 2000);
  assert.deepEqual(u.windows.map((w) => w.name), ['five_hour']);
  assert.deepEqual(u.windowsAll.map((w) => [w.name, w.usedPct, w.resetsAt]), [['five_hour', 42, NOW + 3600e3], ['seven_day', 18, NOW - 3600e3]]);
});
test('codex: token usage without rate_limits is known, with no windows', () => {
  state(null);
  const u = codexUsage({ home: codexHome([['2026-12-16', 'rollout-t.jsonl', cev(NOW, 77, null)]]), now: NOW });
  assert.deepEqual([u.unknown, u.windows, u.windowsAll, u.limited, u.reason, u.tokens], [undefined, [], [], false, null, 77]);
});
test('codex: a cache hit reads no log, a changed file misses, an expired window drops out on a hit', () => {
  state(null);
  const body = cev(NOW - 1000, 500, { primary: { used_percent: 99, window_minutes: 300, resets_at: sec(NOW + 3600e3) } });
  const home = codexHome([['2026-12-16', 'rollout-t.jsonl', body]]), f = codexFile(home);
  touch(f, NOW - 60e3);
  const a = codexUsage({ home, now: NOW });
  assert.equal(a.limited, true);
  writeFileSync(f, 'x'.repeat(body.length)); touch(f, NOW - 60e3); // garbage, same size and mtime
  const b = codexUsage({ home, now: NOW });
  assert.deepEqual([b.tokens, b.limited, b.at], [500, true, a.at]);
  const c = codexUsage({ home, now: NOW + 7200e3 }); // past the reset: windows drops it, windowsAll keeps it
  assert.deepEqual([c.windows, c.windowsAll.length, c.limited], [[], 1, false]);
  writeFileSync(f, cev(NOW, 9, null)); touch(f, NOW - 30e3);
  assert.equal(codexUsage({ home, now: NOW }).tokens, 9);
  const txt = JSON.stringify(cacheOf()); assert.ok(!txt.includes('xxxx') && !txt.includes('event_msg'));
});
test('codex: reached comes out the same on a hit, a missing slot gives no reason', () => {
  state(null);
  const home = codexHome([['2026-12-16', 'rollout-t.jsonl', cev(NOW, 1, RATE, { rate_limit_reached_type: 'primary' })]]);
  const r = [codexUsage({ home, now: NOW }), codexUsage({ home, now: NOW })];
  assert.deepEqual(r.map((u) => [u.limited, u.reason]), [[true, 'reached'], [true, 'reached']]);
  const home2 = codexHome([['2026-12-16', 'rollout-t.jsonl', cev(NOW, 1, { secondary: RATE.primary, rate_limit_reached_type: 'primary' })]]);
  const r2 = [codexUsage({ home: home2, now: NOW }), codexUsage({ home: home2, now: NOW })];
  assert.deepEqual(r2.map((u) => [u.limited, u.reason]), [[false, null], [false, null]]);
});

const T0 = NOW - 3600e3, YDAY = NOW - 36 * 3600e3;
const gmsg = (id, type, ts, extra = {}) => ({ id, type, timestamp: ISO(ts), content: [{ text: 'SECRET-TEXT' }], ...extra });
const jl = (...recs) => recs.map((r) => JSON.stringify(r)).join('\n') + '\n';
const gHome = (files, mtime = NOW - 1000) => {
  const home = tmp();
  for (const [rel, body] of Object.entries(files)) { const f = join(home, 'tmp', 'p', 'chats', rel); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, body); touch(f, mtime); }
  return home;
};
test('gemini: a .jsonl-only home counts today, a duplicated id once with its last tokens, $set skipped, yesterday and torn lines ignored', () => {
  state(null);
  const home = gHome({
    'session-1.jsonl': jl({ $set: { lastUpdated: 'x' } }, gmsg('u1', 'user', T0), gmsg('m1', 'gemini', T0, { model: 'g' }), gmsg('m1', 'gemini', T0, { tokens: { total: 100 } }), gmsg('m2', 'gemini', YDAY, { tokens: { total: 5 } }), gmsg('m3', 'gemini', T0)) + '{"id":"m4","type":"gem',
    'sub1/agent.jsonl': jl(gmsg('s1', 'gemini', T0, { tokens: { total: 20 } })),
  });
  const u = geminiUsage({ home, now: NOW });
  assert.deepEqual([u.unknown, u.limited, u.reason, u.windows, u.today], [undefined, false, null, [], { requests: 3, tokens: 120, limitAt: null }]);
  assert.equal(u.at, T0); // G57: a .jsonl session's at is its last message's time (m3), not the file's
  assert.ok(!JSON.stringify(cacheOf()).includes('SECRET-TEXT') && !JSON.stringify(u).includes('SECRET-TEXT'));
});
test('gemini: .json sessions, a files not written today are not counted, fallback info and quota error give limitAt', () => {
  state(null);
  const msgs = [gmsg('e0', 'error', YDAY, { content: '429 quota' }), gmsg('m1', 'gemini', T0, { tokens: { total: 7 } }), gmsg('i1', 'info', T0 + 1000, { content: 'Switched to fallback model x' }), gmsg('e1', 'error', T0 + 2000, { content: '429 quota' }), gmsg('m2', 'gemini', T0 + 3000)];
  const home = gHome({ 'session-1.json': JSON.stringify({ lastUpdated: ISO(NOW), messages: msgs }) });
  const u = geminiUsage({ home, now: NOW });
  assert.deepEqual(u.today, { requests: 2, tokens: 7, limitAt: T0 + 2000 });
  assert.equal(u.limited, false);
  const old = gHome({ 'session-1.json': JSON.stringify({ lastUpdated: ISO(NOW), messages: msgs }) }, YDAY);
  assert.deepEqual(geminiUsage({ home: old, now: NOW }).today, { requests: 0, tokens: 0, limitAt: null });
});
test('gemini: nothing recorded is unknown, a cache hit gives the same numbers', () => {
  state(null);
  assert.ok(geminiUsage({ home: tmp(), now: NOW }).unknown);
  const home = gHome({ 'session-1.jsonl': jl(gmsg('m1', 'gemini', T0, { tokens: { total: 3 } })) }), f = join(home, 'tmp', 'p', 'chats', 'session-1.jsonl');
  const a = geminiUsage({ home, now: NOW }), body = readFileSync(f, 'utf8');
  writeFileSync(f, 'x'.repeat(body.length)); touch(f, NOW - 1000);
  assert.deepEqual(geminiUsage({ home, now: NOW }), a);
});
test('gemini: a torn session .json never puts its text in a result, an error or the cache', () => {
  state(null);
  const torn = '{"messages":[{"content":"MARKERWORD', good = jl(gmsg('m1', 'gemini', T0, { tokens: { total: 4 } }));
  const tornHome = gHome({ 'session-1.json': torn, 'session-2.jsonl': good });
  touch(join(tornHome, 'tmp', 'p', 'chats', 'session-1.json'), NOW - 500); // G57: the torn .json is the newest session record
  const only = geminiUsage({ home: tornHome, now: NOW });
  assert.ok(only.unknown); assert.ok(!JSON.stringify(only).includes('MARKERWORD'));
  const home = gHome({ 'session-1.json': torn, 'session-2.jsonl': good }), f = join(home, 'tmp', 'p', 'chats', 'session-3.json');
  writeFileSync(f, JSON.stringify({ lastUpdated: ISO(NOW), messages: [] })); touch(f, NOW - 500);
  const u = geminiUsage({ home, now: NOW });
  assert.deepEqual(u.today, { requests: 1, tokens: 4, limitAt: null });
  const txt = JSON.stringify([u, cacheOf()]); assert.ok(!txt.includes('MARKERWORD'));
});

// G57 (run 20261221-0820-f28e): Before, limited read only the newest session .json, and Gemini CLI writes .jsonl since v0.39, so a home with
// .jsonl records only was never limited; now the newest session record of either kind decides (of two written at once, the later name),
// by its last record ($ records and a torn line skipped), and a subagent's record is not the session's
test('gemini: the newest session record of either kind decides limited', () => {
  state(null);
  const lim = (files, times = {}) => {
    const home = gHome(files);
    for (const [rel, t] of Object.entries(times)) touch(join(home, 'tmp', 'p', 'chats', rel), t);
    return geminiUsage({ home, now: NOW }).limited;
  };
  const quota = gmsg('e1', 'error', T0 + 1000, { content: '429 quota' }), fallback = gmsg('i1', 'info', T0 + 1000, { content: 'Switched to fallback model x' });
  const ok = gmsg('m2', 'gemini', T0 + 2000, { tokens: { total: 1 } }), asJson = (...m) => JSON.stringify({ lastUpdated: ISO(NOW - 1000), messages: m });
  assert.deepEqual([
    lim({ 'session-1.jsonl': jl(gmsg('u1', 'user', T0), quota) }),
    lim({ 'session-1.jsonl': jl(gmsg('u1', 'user', T0), fallback) }),
    lim({ 'session-1.jsonl': jl(quota, { $set: { lastUpdated: ISO(NOW) } }) + '{"id":"m9","type":"gem' }),
    lim({ 'session-1.jsonl': jl(quota, ok, gmsg('m2', 'gemini', T0 + 2000)) }),
    lim({ 'session-1.json': asJson(quota), 'session-2.jsonl': jl(ok) }, { 'session-1.json': NOW - 5000 }),
    lim({ 'session-1.json': asJson(ok), 'session-2.jsonl': jl(quota) }, { 'session-1.json': NOW - 5000 }),
    lim({ 'session-1.jsonl': jl(quota), 'session-2.jsonl': jl(ok) }),
    lim({ 'session-1.jsonl': jl(ok), 'session-2.jsonl': jl(quota) }),
    lim({ 'session-1.jsonl': jl(ok), 'sub1/agent.jsonl': jl(quota) }, { 'session-1.jsonl': NOW - 5000 }),
    // review round 1: the error's own time decides, not the file's, and an earlier message appended again keeps its place
    lim({ 'session-1.jsonl': jl(gmsg('e1', 'error', YDAY, { content: '429 quota' }), { $set: { lastUpdated: ISO(NOW) } }) }),
    lim({ 'session-1.jsonl': jl(gmsg('m1', 'gemini', T0), quota, gmsg('m1', 'gemini', T0, { tokens: { total: 2 } })) }),
  ], [true, true, true, false, false, true, false, true, false, false, true],
  'quota error, fallback switch, quota then $set and a torn line, a later answer, older .json, newer .jsonl, same time twice, subagent, yesterday\'s error with a $set today, re-appended earlier message');
  assert.equal(geminiUsage({ home: gHome({ 'session-1.jsonl': jl(gmsg('e1', 'error', YDAY, { content: '429 quota' })) }, YDAY), now: NOW }).limited, false, 'written yesterday');
});

// G53 review round 1: the last record of an id wins (a later record without tokens counts 0), and an entry of chats/ that cannot be stat'ed is skipped
test('gemini: the last record of an id wins; a dangling symlink in chats/ is skipped, not unknown', () => {
  state(null);
  const home = gHome({ 'session-1.jsonl': jl(gmsg('m1', 'gemini', T0, { tokens: { total: 50 } }), gmsg('m1', 'gemini', T0), gmsg('m2', 'gemini', T0, { tokens: { total: 7 } })) });
  symlinkSync(join(home, 'nowhere'), join(home, 'tmp', 'p', 'chats', 'dangling'));
  const u = geminiUsage({ home, now: NOW });
  assert.equal(u.unknown, undefined);
  assert.deepEqual(u.today, { requests: 2, tokens: 7, limitAt: null });
});
