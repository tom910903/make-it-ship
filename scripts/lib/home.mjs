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

/**
 * G21: does mis approve plan ask even with the guard off (planApproval in config.json)? On by default and fail-closed: off only
 * for a JSON object with planApproval "off"; on without the file, without the key, for "on", any other value, JSON that is not
 * an object, invalid JSON and any read error. guard.mjs shows the asks classify() marks planApproval: true (only during a run).
 * Accepted limits of that question: the hook timeout (G22); a session whose cwd is outside the repository (no active run in the
 * hook's context) running cd <repo> && mis approve plan; the one-command form mis start … && mis approve plan, which the hook sees
 * before the run exists (not marked; with the guard on it was not asked at b83cc57 either); a settings change or a MIS_STATE_HOME
 * or HOME prefix in the same command as the approval (the hook and mis read their own environment); direct edits of this
 * config.json, which ask only with the guard on, and so does switching it off outside a run (nothing is marked without one);
 * mis start --unattended, which pre-approves the plan as before (out of scope); a wrapper the guard does not follow (npx, npm
 * exec, find -exec, watch, script, parallel, builtin, $(which mis); not asked with the guard on at b83cc57 either, G12); a
 * program started by a tool other than Bash, such as the plugin's python_repl; and hosts that run no hooks (the Codex adapter,
 * disableAllHooks), where mis approve plan is recorded as asked.
 */
export function planApprovalOn() {
  try { const c = JSON.parse(readFileSync(join(homeDir(), 'config.json'), 'utf8')); return !(isObject(c) && c.planApproval === 'off'); } catch { return true; }
}

export const homeExists = () => existsSync(homeDir());

// Per-session memory (style level, hint counters); keyed by the host session id.
const sid = (id) => `sessions/${String(id || 'default').replace(/[^\w.-]/g, '_')}.json`;
export const readSession = (id) => readHome(sid(id), {}) ?? {};
export const writeSession = (id, s) => writeHome(sid(id), s);
// G32 (run 20261127-1221-9b6d): Before, a hook wrote back the whole session it read on entry, so a field another hook wrote in between
// went back (a Stop's drift n=2 returned to 1 and its reminder repeated); now a hook applies only its own changes to a fresh read.
// shortcut: no lock, so a write that lands between this fresh read and writeHome's rename is still lost; add a lock file if that matters.
export const updateSession = (id, change) => { const s = readSession(id); change(s); writeSession(id, s); return s; };
/** The session a CLI call runs in (Claude Code sets it for Bash tool commands). */
export const envSession = () => process.env.CLAUDE_CODE_SESSION_ID || null;
