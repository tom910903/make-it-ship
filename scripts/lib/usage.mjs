// G49 (run 20261216-1039-cadc): subscription usage of Claude, Codex and Gemini from local files only (never the network).
// Every reader returns { provider, windows: [{ name, usedPct, resetsAt }], limited, reason, at, source } or { provider, unknown } and never throws.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { lastInput, lastInputAt } from './hud-sources.mjs';
import { readHome, writeHome } from './home.mjs';
import { parseLimit } from './commands-ops.mjs';

/** A saved window at or above this percent counts as exhausted (inside a window the value only grows). */
export const LIMIT_PCT = 95;
const STOP = 'limit-stop.json';
const QUOTA = /usage limit|rate.?limit|quota|RESOURCE_EXHAUSTED|\b429\b/i;
const unknown = (provider, e) => ({ provider, unknown: String(e?.message ?? e) });
const sorted = (dir, re, rev = true) => { const l = readdirSync(dir).filter((n) => re.test(n)).sort(); return rev ? l.reverse() : l; };

/** Claude: the saved status-line input plus the limit-stop record. */
export function claudeUsage(now = Date.now()) {
  try {
    const at = lastInputAt(), rl = lastInput()?.rate_limits, stop = readHome(STOP);
    const windows = [];
    for (const name of ['five_hour', 'seven_day']) {
      const w = rl?.[name];
      if (w && typeof w.used_percentage === 'number' && w.resets_at * 1000 > now) windows.push({ name, usedPct: w.used_percentage, resetsAt: w.resets_at * 1000 });
    }
    let reason = windows.find((w) => w.usedPct >= LIMIT_PCT) ? 'window' : null;
    if (!reason && stop?.at) {
      const reset = stop.resetAt ? Date.parse(stop.resetAt) : NaN;
      // without a reset time the stop counts until the status line is written again after it (Claude answered), at most 5 hours
      if (Number.isFinite(reset) ? now < reset : !(at > Date.parse(stop.at)) && now < Date.parse(stop.at) + 5 * 3600e3) reason = 'stop';
    }
    if (!rl && !stop) return { provider: 'claude', unknown: 'no saved status line and no limit stop' };
    return { provider: 'claude', windows, limited: !!reason, reason, at, source: 'statusline+limit-stop' };
  } catch (e) { return unknown('claude', e); }
}

/** Record a Claude limit stop (StopFailure rate_limit or a Stop whose text shows the limit); the Stop fallback may find no text. */
export function recordLimitStop(input, now = Date.now()) {
  try {
    const text = [input?.last_assistant_message, input?.error_details].filter(Boolean).join('\n');
    const p = parseLimit(text, now);
    const cap = now + 7 * 86400e3; // a quoted reset is untrusted text: no stop lasts longer than a week
    const resetAt = p.blocked && p.resetAt ? new Date(Math.min(Date.parse(p.resetAt), cap)).toISOString() : null;
    const rec = { at: new Date(now).toISOString(), error: input?.error ?? null, kind: p.blocked ? p.kind : 'unknown', resetAt, message: p.blocked ? p.message : null };
    writeHome(STOP, rec);
    return rec;
  } catch (e) { return unknown('claude', e); }
}

// G53 (run 20261217-1720-a504): Before, each call re-read the whole log and dropped a passed window for good; now the now-independent parse
// (every window with its slot, the reached type, tokens, times) is cached in one home file keyed by the log's path, mtime and size, and windows,
// limited and reason are worked out from it on every call. The cache holds numbers, times, window names and keys only, never log text.
const CACHE = 'hud-usage.json';
const cached = (k, key) => { const c = readHome(CACHE)?.[k]; return c && JSON.stringify(c.key) === JSON.stringify(key) ? c.result : null; };
const keep = (k, key, result) => { try { writeHome(CACHE, { ...readHome(CACHE, {}), [k]: { key, result } }); } catch { /* an unwritable home only skips the cache */ } };

/** The log's rate limits as slot entries: a window named by its minutes, with the ms of its reset (passed or not). */
const slots = (rl) => ['primary', 'secondary'].flatMap((slot) => {
  const w = rl?.[slot], resetsAt = w?.resets_at * 1000;
  if (!w || !Number.isFinite(resetsAt)) return [];
  const long = slot === 'primary' ? w.window_minutes === 10080 : w.window_minutes !== 300;
  return [{ slot, name: long ? 'seven_day' : 'five_hour', usedPct: w.used_percent, resetsAt }];
});

/** Codex: the last token_count event of the newest rollout log (.jsonl or .jsonl.zst) of the newest day folder that has one. */
export function codexUsage({ home = process.env.CODEX_HOME || join(homedir(), '.codex'), now = Date.now() } = {}) {
  try {
    const root = join(home, 'sessions'), ROLL = /^rollout-.*\.jsonl(\.zst)?$/;
    let dir = null, files = [];
    outer: for (const y of sorted(root, /^\d+$/)) for (const m of sorted(join(root, y), /^\d+$/)) for (const d of sorted(join(root, y, m), /^\d+$/)) {
      files = sorted(join(root, y, m, d), ROLL);
      if (files.length) { dir = join(root, y, m, d); break outer; }
    }
    if (!dir) return unknown('codex', 'no session log');
    const file = join(dir, files[0]), st = statSync(file), key = { path: file, mtime: st.mtimeMs, size: st.size };
    let r = cached('codex', key);
    if (!r) {
      let raw = readFileSync(file);
      if (file.endsWith('.zst')) {
        if (typeof zstdDecompressSync !== 'function') return unknown('codex', 'zstd needs Node 22.15+');
        raw = zstdDecompressSync(raw);
      }
      let rl = null, tokens = null, eventAt = null;
      for (const line of raw.toString('utf8').split('\n')) {
        if (!line.includes('token_count')) continue;
        try {
          const e = JSON.parse(line), p = e.payload;
          if (p?.type !== 'token_count') continue;
          if (p.rate_limits) rl = p.rate_limits;
          const t = p.info?.total_token_usage?.total_tokens;
          if (typeof t === 'number') { tokens = t; eventAt = Date.parse(e.timestamp) || null; }
        } catch { /* a line still being written */ }
      }
      if (!rl && tokens == null) return unknown('codex', 'no token_count with rate_limits or token usage');
      const t = rl?.rate_limit_reached_type;
      r = { slots: slots(rl), reached: t == null ? null : t === 'primary' || t === 'secondary' ? t : 'other', tokens, eventAt, at: st.mtimeMs };
      keep('codex', key, r);
    }
    const future = (w) => w.resetsAt > now, windows = r.slots.filter(future);
    const named = r.reached === 'primary' || r.reached === 'secondary' ? windows.filter((w) => w.slot === r.reached) : windows;
    const reason = windows.some((w) => w.usedPct >= LIMIT_PCT) ? 'window' : r.reached != null && named.length ? 'reached' : null;
    const out = (l) => l.map(({ name, usedPct, resetsAt }) => ({ name, usedPct, resetsAt }));
    return { provider: 'codex', windows: out(windows), windowsAll: out(r.slots), limited: !!reason, reason, at: r.at, source: 'codex session log', tokens: r.tokens, eventAt: r.eventAt };
  } catch (e) { return unknown('codex', e); }
}

const day = (t) => new Date(t).toLocaleDateString('en-CA');

/** Gemini: limited only when its newest session record (.json or .jsonl) ends in a quota error written today (local date); today counts the requests and tokens written today. */
// shortcut: Gemini keeps no quota numbers locally, so only a quota error today counts; upgrade when gemini writes usage to its records.
export function geminiUsage({ home = join(homedir(), '.gemini'), now = Date.now() } = {}) {
  try {
    const tmp = join(home, 'tmp'), rec = []; // every recording: { f, m, size, json, main } (main: a session-* file, not a subagent's)
    for (const proj of readdirSync(tmp)) {
      const chats = join(tmp, proj, 'chats');
      let names; try { names = readdirSync(chats); } catch { continue; }
      const add = (f, json, main) => { const s = statSync(f); rec.push({ f, m: s.mtimeMs, size: s.size, json, main }); };
      // G53 (review round 1): an entry that cannot be stat'ed (a dangling link, a file deleted after readdir) is skipped, not the whole reader
      for (const n of names) {
        try {
          if (/^session-.*\.jsonl?$/.test(n)) add(join(chats, n), n.endsWith('.json'), true);
          else if (statSync(join(chats, n)).isDirectory()) for (const s of sorted(join(chats, n), /\.jsonl$/)) add(join(chats, n, s), false);
        } catch { /* gone or dangling */ }
      }
    }
    if (!rec.length) return unknown('gemini', 'no session record');
    const d = day(now), todays = rec.filter((r) => day(r.m) === d).sort((a, b) => (a.f < b.f ? -1 : 1));
    // G57: the newest session record of either kind (Gemini CLI writes .jsonl since v0.39), not the newest .json; of two written at once, the later name
    let best = null;
    for (const r of rec) if (r.main && (!best || r.m > best.m || (r.m === best.m && r.f > best.f))) best = r;
    const newest = Math.max(...rec.map((r) => r.m)), at0 = (r) => [r.f, r.m, r.size];
    const key = { day: d, today: todays.map(at0), best: best && at0(best), newest: best ? null : newest };
    let r = cached('gemini', key);
    if (!r) {
      const recs = new Map(), msgs = (f, json) => {
        const text = readFileSync(f, 'utf8');
        if (json) { try { return JSON.parse(text).messages ?? []; } catch { return []; } } // a file being rewritten counts as no messages
        return text.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); // a torn last line
      };
      for (const t of todays) msgs(t.f, t.json).forEach((m, i) => {
        if (!m || typeof m !== 'object' || Object.keys(m).some((k) => k.startsWith('$'))) return;
        const id = m.id ?? `${t.f}#${i}`;
        recs.set(id, m); // the last record of an id wins (gemini appends the whole message again when its tokens arrive)
      });
      const today = { requests: 0, tokens: 0, limitAt: null };
      for (const m of recs.values()) {
        const ts = Date.parse(m.timestamp);
        if (!(day(ts) === d)) continue;
        const body = JSON.stringify(m.content ?? '');
        if (m.type === 'gemini') { today.requests++; today.tokens += typeof m.tokens?.total === 'number' ? m.tokens.total : 0; }
        else if ((m.type === 'info' && /Switched to fallback model/i.test(body)) || (m.type === 'error' && QUOTA.test(body))) today.limitAt = Math.max(today.limitAt ?? 0, ts);
      }
      let at = newest, hit = false;
      if (best) {
        let last;
        if (best.json) {
          let s; try { s = JSON.parse(readFileSync(best.f, 'utf8')); } catch { return unknown('gemini', 'unreadable session record'); } // never e.message: a SyntaxError quotes the log
          last = s.messages?.at(-1); at = Date.parse(s.lastUpdated) || best.m;
        } else { // the last message as the today count keeps them (by id, in first place, $ records and a torn line skipped), at its own time, not the file's
          const byId = new Map();
          msgs(best.f, false).forEach((m, i) => { if (m && typeof m === 'object' && !Object.keys(m).some((k) => k.startsWith('$'))) byId.set(m.id ?? i, m); });
          last = [...byId.values()].at(-1); at = Date.parse(last?.timestamp) || best.m;
        }
        const body = JSON.stringify(last?.content ?? '');
        hit = !!last && ((last.type === 'error' && QUOTA.test(body)) || (last.type === 'info' && /Switched to fallback model/i.test(body)));
      }
      r = { today, at, hit };
      keep('gemini', key, r);
    }
    const limited = r.hit && day(r.at) === d;
    return { provider: 'gemini', windows: [], limited, reason: limited ? 'quota' : null, at: r.at, source: 'gemini session record', today: r.today };
  } catch (e) { return unknown('gemini', e); }
}
