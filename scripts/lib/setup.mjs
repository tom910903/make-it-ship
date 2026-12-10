// mis init (config detection) and mis doctor (environment checks). No run needed.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { CONFIG_FILE, loadConfig, validateConfig } from './config.mjs';
import { claudeDir } from './home.mjs';
import { detectQa } from './qa.mjs';
import { stateRootOr } from './state.mjs';

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const has = (root, f) => existsSync(join(root, f));

const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.py', 'requirements.txt', 'Cargo.toml', 'go.mod', 'Package.swift', 'Gemfile'];
const FIRST_TASK = {
  web: 'Web app: start with one user journey (load, main action, error state) and a qa-web check (mis qa detect).',
  cli: 'CLI: start with one command\'s happy path and bad input, run as a subprocess in a qa-cli check.',
  library: 'Library: start from the public API with a failing unit test, then make it pass.',
  unknown: 'No project manifest found: describe the goal first; checks must be added to .make-it-ship.json by hand.',
};

/** First-task type (absorbs gstack-first-task-detect): web | cli | library | unknown. File checks only, no toolchain probes. */
export function projectType(root) {
  const surfaces = detectQa(root, { surfacesOnly: true }).profiles.map((p) => p.profile);
  const type = surfaces.includes('web') || surfaces.includes('api') || surfaces.includes('ios') || surfaces.includes('android') ? 'web'
    : surfaces.includes('cli') ? 'cli' : MANIFESTS.some((f) => has(root, f)) ? 'library' : 'unknown';
  return { projectType: type, firstTask: FIRST_TASK[type] };
}

/** @returns {{config:object|null, detected:string[], message:string}} */
export function detectConfig(root) {
  const checks = {};
  const detected = [];
  const pkg = readJson(join(root, 'package.json'));
  if (pkg?.scripts) {
    const pm = has(root, 'pnpm-lock.yaml') ? 'pnpm' : has(root, 'yarn.lock') ? 'yarn' : 'npm';
    const s = pkg.scripts;
    if (s.test && !/no test specified/.test(s.test)) checks.unit = { argv: [pm, 'test'], timeoutSec: 600 };
    for (const k of ['typecheck', 'lint', 'build']) if (s[k]) checks[k] = { argv: [pm, 'run', k], timeoutSec: 600 };
    detected.push(`package.json scripts (${pm})`);
  }
  if (!checks.unit) {
    const pyproject = has(root, 'pyproject.toml') ? readFileSync(join(root, 'pyproject.toml'), 'utf8') : '';
    const testDir = ['tests', 'test'].find((d) => has(root, d) && readdirSync(join(root, d)).some((f) => /^test_.*\.py$|_test\.py$/.test(f)));
    if (/pytest/.test(pyproject)) { checks.unit = { argv: ['python3', '-m', 'pytest', '-q'], timeoutSec: 600 }; detected.push('pyproject (pytest)'); }
    else if (testDir) { checks.unit = { argv: ['python3', '-m', 'unittest', 'discover', '-s', testDir, '-v'], timeoutSec: 600 }; detected.push(`python unittest (${testDir}/)`); }
  }
  if (!checks.unit && has(root, 'Makefile') && /^test:/m.test(readFileSync(join(root, 'Makefile'), 'utf8'))) { checks.unit = { argv: ['make', 'test'], timeoutSec: 600 }; detected.push('Makefile test target'); }
  if (!checks.unit && has(root, 'Cargo.toml')) { checks.unit = { argv: ['cargo', 'test'], timeoutSec: 900 }; detected.push('Cargo'); }
  if (!checks.unit && has(root, 'go.mod')) { checks.unit = { argv: ['go', 'test', './...'], timeoutSec: 900 }; detected.push('Go'); }
  if (!checks.unit && has(root, 'Package.swift')) { checks.unit = { argv: ['swift', 'test'], timeoutSec: 1200 }; detected.push('SwiftPM'); }
  if (!Object.keys(checks).length) {
    return { config: null, detected, message: 'No test or build command detected. Define checks in .make-it-ship.json by hand; until then nothing is machine-verified and the verdict cannot be VERIFIED.' };
  }
  const names = Object.keys(checks);
  const config = { version: 1, checks, required: { quick: checks.unit ? ['unit'] : names, standard: names },
    limits: { maxAttemptsPerTask: 2, maxRuntimeMinutes: 120 } };
  const errs = validateConfig(config);
  if (errs.length) throw new Error(`internal: detected config invalid: ${errs.join('; ')}`);
  return { config, detected, message: 'Proposed .make-it-ship.json. Show it to the user; write with `mis init --write` after they confirm.' };
}

export function writeConfig(root, config) {
  const p = join(root, CONFIG_FILE);
  if (existsSync(p)) throw new Error(`${CONFIG_FILE} already exists; edit it instead`);
  writeFileSync(p, JSON.stringify(config, null, 2) + '\n');
  return p;
}

const DUPLICATES = ['oh-my-claudecode', 'superpowers', 'ponytail', 'gstack'];

export function doctor(cwd) {
  const checks = [];
  const major = Number(process.versions.node.split('.')[0]);
  checks.push({ name: 'node', status: major >= 22 ? 'ok' : 'error', detail: `node ${process.versions.node} (need >= 22)` });
  let root = null;
  try { root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a repo */ }
  // O1 (run 20261207-1645-6974, D-20261207-8819): Before, a repository whose state root is another repository's read as git ok, or as no
  // repository where there is no work tree; now this check names why mis refuses its state root
  let refused = null; try { stateRootOr(cwd, null); } catch (e) { refused = e.message; }
  checks.push({ name: 'git', status: root && !refused ? 'ok' : 'error', detail: refused ?? root ?? 'not inside a git repository' });
  if (root) {
    const c = loadConfig(root);
    checks.push({ name: 'config', status: !c.exists ? 'warn' : c.errors.length ? 'error' : 'ok',
      detail: !c.exists ? `${CONFIG_FILE} missing (run mis init)` : c.errors.length ? c.errors.join('; ') : `${Object.keys(c.config.checks).length} check(s)` });
  }
  const files = [join(claudeDir(), 'settings.json'), ...(root ? [join(root, '.claude', 'settings.json'), join(root, '.claude', 'settings.local.json')] : [])];
  const found = new Set();
  for (const f of files) {
    for (const [k, v] of Object.entries(readJson(f)?.enabledPlugins ?? {})) {
      const name = k.split('@')[0];
      if (v === true && DUPLICATES.includes(name)) found.add(name);
    }
  }
  if (existsSync(join(claudeDir(), 'skills', 'gstack'))) found.add('gstack (~/.claude/skills/gstack)');
  checks.push({ name: 'plugins', status: found.size ? 'warn' : 'ok',
    detail: found.size ? `overlapping plugins enabled in settings (may not be loaded in this session): ${[...found].join(', ')}. Make It Ship works without them; their hooks may add duplicate prompts or reviews.` : 'no overlapping plugins' });
  checks.push({ name: 'token-budget', status: 'warn', detail: 'token/cost budgets are not supported: a plugin cannot read or cap token usage. A retry limit is enforced instead: a task at it fails and the run goes on (mis approve continue <id> grants one more attempt before the report); a run past its runtime limit extends it itself, and mis loop start --max still caps a persistent loop; the HUD shows session cost when Claude Code provides it.' });
  return { ok: !checks.some((c) => c.status === 'error'), checks };
}
