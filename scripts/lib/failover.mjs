// G49 (run 20261216-1039-cadc): pure failover decisions (easy rule, connected providers, chains, next step, scope check, provider argv).
// No fs or spawn except through injected functions.
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { PROVIDERS } from './commands-models.mjs';
import { DEP_FILES, UI_FILE } from './deps.mjs';
import { globToRegExp } from './policy.mjs';
import { overlaps } from './parallel.mjs';

export const TEST_FILE = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[^/]+$|(^|\/)test_[^/]+$|_test\.[^/]+$/;
// dotfiles (.make-it-ship.json), *.config.*, tsconfig*.json, .github/, and yaml, yml, toml, ini, cfg files
export const CONFIG_FILE = /(^|\/)\.[^/]+$|(^|\/)[^/]*\.config\.[^/]+$|(^|\/)[jt]sconfig[^/]*\.json$|^\.github\/|\.(ya?ml|toml|ini|cfg)$/i;
/** A provider's quota or rate-limit message */
export const QUOTA = /\b429\b|RESOURCE_EXHAUSTED|rate.?limit|quota|usage limit|insufficient_quota/i;

/** @returns {{easy: boolean, why: string}} why names the first disqualifier (empty when easy) */
export function isEasy(task, plan, manifests = []) {
  const files = task.files ?? [];
  const patterns = [...new Set([...manifests, ...DEP_FILES])].map(globToRegExp);
  const no = (why) => ({ easy: false, why });
  if (plan?.riskFlags?.length) return no('risk flags');
  if (files.length > 2) return no('more than two files');
  if (!files.some((f) => TEST_FILE.test(f))) return no('no test file');
  if (plan?.ui === true && files.some((f) => UI_FILE.test(f))) return no('screen task');
  if (files.some((f) => patterns.some((re) => re.test(basename(f))))) return no('dependency file');
  if (files.some((f) => CONFIG_FILE.test(f))) return no('config file');
  return { easy: true, why: '' };
}

/** @returns {string[]} the providers that hold a key or login; which(name) and exists(path) are injected, local is the caller's probe */
export function connected({ env = process.env, which = () => false, exists = existsSync, local = false } = {}) {
  const out = [];
  for (const n of ['codex', 'gemini']) {
    const p = PROVIDERS[n];
    if (which(n) && (p.keys.some((k) => env[k]) || exists(p.authFile()))) out.push(n);
  }
  if (local) out.push('local');
  return out;
}

/** @param limited providers at their limit, e.g. {codex: true}; they are left out of the chain */
export function chainFor(task, plan, { order = ['codex', 'gemini', 'local'], connected: have = [], claudeLimited = false, manifests = [], limited = {} } = {}) {
  const ok = (names) => names.filter((n) => have.includes(n) && !limited[n]);
  if (have.includes('local') && isEasy(task, plan, manifests).easy) return { chain: ok(['local', 'codex', 'gemini']), reason: 'easy' };
  if (claudeLimited) return { chain: ok(order), reason: 'limit' };
  return { chain: [], reason: 'claude' };
}

/** trail: delegation notes [{provider, result}]. Per provider attempt 1 is the implementer, attempt 2 the fixer; exhausted skips it
 *  without counting, a pass ends it; null after the last provider (left for Claude) */
export function nextStep(chain, trail = []) {
  if (trail.some((n) => n.result === 'pass')) return null;
  for (const provider of chain) {
    const mine = trail.filter((n) => n.provider === provider);
    if (mine.some((n) => n.result === 'exhausted')) continue;
    if (mine.length === 0) return { provider, attempt: 1, role: 'implementer' };
    if (mine.length === 1) return { provider, attempt: 2, role: 'fixer' };
  }
  return null;
}

/** changed = {paths (tracked and untracked), ignored}; ignored paths are never merged, so they never count */
export function scopeViolations(changed, task, changedTests = []) {
  const tests = task.tests ?? [];
  const allowed = (task.files ?? []).filter((f) => !tests.includes(f));
  const out = (changed.paths ?? []).filter((p) => !overlaps([p], allowed));
  for (const t of changedTests) if (!out.includes(t)) out.push(t);
  return out;
}

/** Provider argv for one implementation attempt; the runner commits, never the provider. Local's env gets MIS_LOCAL_API_KEY from the caller */
export const IMPLEMENT = {
  codex: (brief) => ({ argv: ['codex', 'exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', '--json', brief] }),
  gemini: (brief) => ({ argv: ['gemini', '--sandbox', '--yolo', '--output-format', 'json', '-p', brief] }),
  local: (brief, model, role) => ({
    argv: ['opencode', 'run', '--agent', `mis-${role}`, '--model', `mis/${model}`, '--auto', '--format', 'json', brief],
    env: { OPENCODE_DISABLE_CLAUDE_CODE: '1' },
  }),
};

/** @returns {{input: number, output: number} | null} token sums over the JSON lines of a provider's stdout */
export function tokensFrom(stdout) {
  let input = 0, output = 0, seen = false;
  for (const line of String(stdout ?? '').split('\n')) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const t = j?.tokens ?? {}, u = j?.usage ?? {};
    const i = t.input ?? u.input_tokens, o = t.output ?? u.output_tokens;
    if (typeof i === 'number' || typeof o === 'number') { input += i ?? 0; output += o ?? 0; seen = true; }
  }
  return seen ? { input, output } : null;
}
