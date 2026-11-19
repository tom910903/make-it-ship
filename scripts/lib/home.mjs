// Per-user state outside any repo (style level, global config, loop/freeze state of the always-on layer).
// Run state stays in <git-common-dir>/make-it-ship and is written only by mis.mjs; this is a separate tree.
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const homeDir = () => process.env.MIS_STATE_HOME || join(homedir(), '.make-it-ship');
/** Claude Code's config directory (settings.json, CLAUDE.md, rules/, plugins/). */
export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');

const DEFAULTS = { style: { default: 'full' }, keywords: { disabled: [] }, subagentMatcher: null };
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function readHome(name, fallback = null) {
  try { return JSON.parse(readFileSync(join(homeDir(), name), 'utf8')); } catch { return fallback; }
}

export function writeHome(name, value) {
  const p = join(homeDir(), name), tmp = `${p}.${process.pid}.tmp`;
  // G13: a writer that read config.json through readHome's fallback would replace it, dropping the guard setting with it
  // (lstat: a broken symlink is such a file too).
  if (name === 'config.json' && lstatSync(p, { throwIfNoEntry: false }) && !isObject(readHome(name))) throw new Error(`${p} is not a valid JSON object; fix or remove it`);
  mkdirSync(dirname(p), { recursive: true });
  if (value === null) { rmSync(p, { force: true }); return; }
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, p);
}

/** Global config merged over defaults; a missing or broken file means defaults. */
export function globalConfig() {
  const c = readHome('config.json', {}) ?? {};
  return { ...DEFAULTS, ...c, style: { ...DEFAULTS.style, ...c.style }, keywords: { ...DEFAULTS.keywords, ...c.keywords } };
}

export function setGlobalConfig(patch) {
  const c = readHome('config.json', {}) ?? {};
  writeHome('config.json', { ...c, ...patch });
}

/**
 * G13: is the guard on (guard in config.json)? Fail-closed: off only without the file (a broken symlink counts as a
 * file), for a JSON object without guard, or for guard "off"; on for "on", any other value, JSON that is not an object,
 * invalid JSON and any other read error.
 * Accepted limit (Q11): the hook and mis approve each read it through their own environment (MIS_STATE_HOME), so an
 * environment prefix can make them differ; the threat model is careless mistakes (policy.mjs:2).
 */
export function guardOn() {
  let p, c;
  try { p = join(homeDir(), 'config.json'); c = JSON.parse(readFileSync(p, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') return true;
    try { lstatSync(p); return true; } catch (l) { return l.code !== 'ENOENT'; } // ENOENT through a broken symlink: on
  }
  return !isObject(c) || (c.guard !== undefined && c.guard !== 'off');
}

export const homeExists = () => existsSync(homeDir());

// Per-session memory (style level, hint counters); keyed by the host session id.
const sid = (id) => `sessions/${String(id || 'default').replace(/[^\w.-]/g, '_')}.json`;
export const readSession = (id) => readHome(sid(id), {}) ?? {};
export const writeSession = (id, s) => writeHome(sid(id), s);
/** The session a CLI call runs in (Claude Code sets it for Bash tool commands). */
export const envSession = () => process.env.CLAUDE_CODE_SESSION_ID || null;
