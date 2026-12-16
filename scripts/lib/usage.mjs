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

const fromRl = (w, name, now) => (w && w.resets_at * 1000 > now ? { name, usedPct: w.used_percent, resetsAt: w.resets_at * 1000 } : null);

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
    const file = join(dir, files[0]);
    let raw = readFileSync(file);
    if (file.endsWith('.zst')) {
      if (typeof zstdDecompressSync !== 'function') return unknown('codex', 'zstd needs Node 22.15+');
      raw = zstdDecompressSync(raw);
    }
    let rl = null;
    for (const line of raw.toString('utf8').split('\n')) {
      if (!line.includes('token_count')) continue;
      try { const p = JSON.parse(line).payload; if (p?.type === 'token_count' && p.rate_limits) rl = p.rate_limits; } catch { /* a line still being written */ }
    }
    if (!rl) return unknown('codex', 'no token_count with rate_limits');
    const windows = [fromRl(rl.primary, rl.primary?.window_minutes === 10080 ? 'seven_day' : 'five_hour', now), fromRl(rl.secondary, rl.secondary?.window_minutes === 300 ? 'five_hour' : 'seven_day', now)].filter(Boolean);
    const named = rl.rate_limit_reached_type === 'primary' ? [fromRl(rl.primary, 'p', now)] : rl.rate_limit_reached_type === 'secondary' ? [fromRl(rl.secondary, 's', now)] : windows;
    const reason = windows.some((w) => w.usedPct >= LIMIT_PCT) ? 'window' : rl.rate_limit_reached_type != null && named.some(Boolean) ? 'reached' : null;
    return { provider: 'codex', windows, limited: !!reason, reason, at: statSync(file).mtimeMs, source: 'codex session log' };
  } catch (e) { return unknown('codex', e); }
}

const day = (t) => new Date(t).toLocaleDateString('en-CA');

/** Gemini: limited only when its newest session record ends in a quota error written today (local date). */
// shortcut: Gemini keeps no quota numbers locally, so only a quota error today counts; upgrade when gemini writes usage to its records.
export function geminiUsage({ home = join(homedir(), '.gemini'), now = Date.now() } = {}) {
  try {
    const tmp = join(home, 'tmp');
    let best = null;
    for (const proj of readdirSync(tmp)) {
      const chats = join(tmp, proj, 'chats');
      let names; try { names = sorted(chats, /^session-.*\.json$/); } catch { continue; }
      for (const n of names) { const m = statSync(join(chats, n)).mtimeMs; if (!best || m > best.m) best = { f: join(chats, n), m }; }
    }
    if (!best) return unknown('gemini', 'no session record');
    const s = JSON.parse(readFileSync(best.f, 'utf8')), last = s.messages?.at(-1);
    const at = Date.parse(s.lastUpdated) || best.m;
    const body = JSON.stringify(last?.content ?? '');
    const hit = last && ((last.type === 'error' && QUOTA.test(body)) || (last.type === 'info' && /Switched to fallback model/i.test(body)));
    const limited = !!hit && day(at) === day(now);
    return { provider: 'gemini', windows: [], limited, reason: limited ? 'quota' : null, at, source: 'gemini session record' };
  } catch (e) { return unknown('gemini', e); }
}
