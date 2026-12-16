// G49 (run 20261216-1039-cadc): usage readers for failover.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs';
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
