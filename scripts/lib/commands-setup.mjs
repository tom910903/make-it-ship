import { setupRouting } from './commands-always.mjs';
// mis commands of M9-A (setup & lifecycle): setup (global settings + instruction migration, team bootstrap), doctor
// (+ --fix, session), mcp-setup, config, version, update-check, upgrade, uninstall, launch, and cancel --all.
// Absorbs OMC omc-setup/setup/install/doctor/debug/mcp-setup/config/version/update/launch/cancel and gstack
// upgrade/update-check/uninstall/config/settings-hook/team-init/platform-detect (own implementations).
// Everything that edits files outside the repository is dry by default; the executing flag makes the guard ask.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { claudeDir, globalConfig, guardOn, homeDir, planApprovalOn, readHome, readSecret, writeHome, writeSecret } from './home.mjs';
import { connected } from './failover.mjs';
import { isLoopback, localStatus, probeLocal, smoke, writeOpencodeHome } from './opencode.mjs';
import { applyChanges, claudeJsonPath, diffText, isOurStatusLine, KNOWN_MCP, mcpRegistrations, planSetup, PLUGIN_ROOT, statusLineCommand } from './install.mjs';
import { installKind, pluginUpdatesCheck, pluginVersion, updateCheck, upgradeCommands } from './update.mjs';
import { detectConfig, doctor as baseDoctor, writeConfig } from './setup.mjs';
import { CONFIG_FILE } from './config.mjs';
import { repoRoot } from './tree-hash.mjs';
import { which } from './cli-util.mjs';
import { stateRoot, stateRootOr, pidAlive, loadRun, reclaimLock, TERMINAL } from './state.mjs';
import { readLoop, endLoop } from './loop.mjs';
import { readTrace } from './trace.mjs';
import { DEFAULT_PRESET, PRESETS, isItem, isPreset } from './hud-items.mjs';

const fail = (msg) => { throw new Error(msg); };
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const tryRoot = (cwd) => { try { return repoRoot(cwd); } catch { return null; } };
const tryState = (cwd) => { try { return stateRoot(cwd); } catch { return null; } };
// X12 (run 20261207-1645-6974): Before, a relative PATH entry counted, so a repository's own bin/codex was a coding agent on PATH; now which()
const onPath = (name) => which(name) !== null;
// G13: what happens before a command the guard asks about, in each guard state (off is the default)
const ASKS = '(the guard asks first when it is on; nothing asks when it is off)';

// ---------------------------------------------------------------- setup

function setupTeam(args, cwd) {
  const root = repoRoot(cwd);
  const files = [];
  if (!existsSync(join(root, CONFIG_FILE))) {
    const d = detectConfig(root);
    if (d.config) files.push({ path: CONFIG_FILE, content: JSON.stringify(d.config, null, 2) + '\n' });
  }
  const gi = join(root, '.gitignore');
  const ignore = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
  if (!/^\/?\.worktrees\/?$/m.test(ignore)) files.push({ path: '.gitignore', append: '.worktrees/\n' });
  if (!args.includes('--write')) return { dryRun: true, files, next: files.length ? 'mis setup team --write creates these (shared with the team through git)' : 'nothing to add' };
  for (const f of files) {
    if (f.content) writeConfig(root, JSON.parse(f.content));
    else appendFileSync(gi, (ignore && !ignore.endsWith('\n') ? '\n' : '') + f.append);
  }
  return { dryRun: false, files: files.map((f) => ({ path: f.path })) };
}

/** G13: the guard switch is written at once (no dry run); alone it prints the state and the command that changes it. */
function setupGuard([v, ...rest]) {
  if (rest.length || (v !== undefined && v !== 'on' && v !== 'off')) fail('usage: mis setup guard [on|off] (writes at once: no --write, no further words)');
  if (v) config(['set', 'guard', v]);
  const { status, detail } = guardCheck();
  return { guard: guardOn() ? 'on' : 'off', status, detail };
}

/** G21, G41 (run 20261202-0757-da3c): the questions switch, written at once like the guard's; alone it prints the state and the command
 *  that changes it. Before, this was setup plan-approval writing planApproval; now that name is an alias of setup questions. */
function setupQuestions([v, ...rest]) {
  if (rest.length || (v !== undefined && v !== 'on' && v !== 'off')) fail('usage: mis setup questions [on|off] (writes at once: no --write, no further words)');
  if (v) config(['set', 'questions', v]);
  const { status, detail } = questionsCheck();
  return { questions: planApprovalOn() ? 'on' : 'off', status, detail };
}

const FAILOVER_PROVIDERS = ['codex', 'gemini', 'local'];

/** G49 (run 20261216-1039-cadc): mis setup failover [--order a,b,c] [--url u] [--model m] [--key -] [--off]; writes at once like the guard's.
 *  The key is read from stdin only (never argv) and stored in the home at 0600; the opencode home is written, then the server is probed and smoke-tested. */
async function setupFailover(args) {
  const val = (f) => {
    const eq = args.find((a) => a.startsWith(`${f}=`));
    if (eq !== undefined) return eq.slice(f.length + 1);
    const i = args.indexOf(f); if (i < 0) return undefined; if (args[i + 1] === undefined) fail(`${f} needs a value`); return args[i + 1];
  };
  const set = (k, v) => config(['set', k, JSON.stringify(v)]);
  const out = { warnings: [] };
  const order = val('--order');
  if (order !== undefined) {
    const o = order.split(',');
    if (o.some((p) => !FAILOVER_PROVIDERS.includes(p)) || new Set(o).size !== o.length) fail(`--order takes a unique subset of ${FAILOVER_PROVIDERS.join(', ')} (got "${order}")`);
    set('failover.order', o);
  }
  if (args.includes('--off')) {
    set('failover.local.url', null); set('failover.local.model', null); writeSecret('failover.local.key', null);
    out.local = { state: 'off', reason: 'switched off' };
  } else {
    const url = val('--url'), model = val('--model'), keyArg = val('--key');
    if (keyArg !== undefined && keyArg !== '-') fail('--key takes - (the key is read from stdin, never from the command line)');
    if (url !== undefined) set('failover.local.url', url);
    if (model !== undefined) set('failover.local.model', model);
    if (keyArg) writeSecret('failover.local.key', readFileSync(0, 'utf8').trim());
    if (url !== undefined || model !== undefined || keyArg) {
      const l = globalConfig().failover?.local ?? {}, key = readSecret('failover.local.key');
      out.local = { url: l.url ?? null, model: l.model ?? null, key: key ? 'stored (0600)' : 'none' };
      if (key && /^http:/.test(l.url ?? '') && !isLoopback(l.url)) {
        const w = `the key would be sent to ${l.url} over plain http; use https`;
        out.warnings.push(w);
        process.stderr.write(`warning: ${w}\n`); // before the probe and smoke requests that carry it
      }
      if (!l.url || !l.model) Object.assign(out.local, { state: 'off', reason: 'set both --url and --model' });
      else if (!onPath('opencode')) Object.assign(out.local, { state: 'off', reason: 'opencode is not on PATH (nothing is installed)' });
      else {
        writeOpencodeHome({ url: l.url, model: l.model });
        const p = await probeLocal({ url: l.url, model: l.model, key });
        if (!p.ok) {
          writeHome('opencode/verified.json', { url: l.url, model: l.model, ok: false, reason: `probe failed at ${p.step}: ${p.detail}` }); // an older pass must not count
          Object.assign(out.local, { state: 'off', reason: `probe failed at ${p.step}: ${p.detail}` });
        }
        else {
          const s = smoke({ url: l.url, model: l.model, key });
          Object.assign(out.local, s.ok ? { state: 'ready' } : { state: 'off', reason: `smoke failed: ${s.reason}` });
        }
      }
    }
  }
  out.order = globalConfig().failover?.order ?? FAILOVER_PROVIDERS;
  return out;
}

/** G49: one line per provider for mis doctor; no network (the last smoke result stands for the local server). */
function failoverCheck() {
  const have = connected({ which: onPath, local: false });
  const l = localStatus();
  const v = l.verified;
  const reason = !l.url || !l.model ? 'not configured (mis setup failover --url --model)' : !l.opencode ? 'opencode is not on PATH (nothing is installed)'
    : !v || v.url !== l.url || v.model !== l.model ? 'not verified (mis setup failover)' : !v.ok ? `smoke failed: ${v.reason}` : null;
  const states = [...['codex', 'gemini'].map((n) => `${n}: ${have.includes(n) ? 'connected' : 'not connected'}`), `local: ${reason ? `off (${reason})` : 'ready'}`];
  return { name: 'failover', status: 'ok', detail: `order ${(globalConfig().failover?.order ?? FAILOVER_PROVIDERS).join(' > ')}; ${states.join('; ')}` };
}

function setup(args, cwd) {
  if (args[0] === 'failover') return setupFailover(args.slice(1));
  if (args[0] === 'team') return setupTeam(args.slice(1), cwd);
  if (args[0] === 'routing') return setupRouting(args, cwd);
  if (args[0] === 'guard') return setupGuard(args.slice(1));
  if (args[0] === 'questions' || args[0] === 'plan-approval') return setupQuestions(args.slice(1));
  if (args[0] !== undefined && !args[0].startsWith('--')) fail('usage: mis setup [--write] | setup team [--write] | setup routing [--write] | setup guard [on|off] | setup questions [on|off] | setup failover [--order a,b,c] [--url u] [--model m] [--key -] [--off]');
  const { changes, review } = planSetup();
  const reviewNote = review.length ? 'These lines refer to plugins Make It Ship replaces; edit them by hand if they no longer apply.' : undefined;
  if (!args.includes('--write') && !args.includes('--apply')) {
    return { dryRun: true, changes: changes.map(({ file, diff }) => ({ file, diff })), review, reviewNote,
      next: changes.length ? `Show the diff to the user. After they approve, run mis setup --write ${ASKS}; backups are kept next to each file.` : 'already set up' };
  }
  const backups = applyChanges(changes);
  return { dryRun: false, changes: changes.map((c) => c.file), backups, review, reviewNote, next: changes.length ? 'Restart Claude Code to load the new status line and CLAUDE.md.' : undefined };
}

// ---------------------------------------------------------------- doctor

async function mcpTools() {
  const { loadTools } = await import('../mcp/registry.mjs');
  const expected = (await loadTools()).length;
  const p = spawn(process.execPath, [join(PLUGIN_ROOT, 'scripts', 'mcp', 'server.mjs')], { stdio: ['pipe', 'pipe', 'ignore'] });
  try {
    const got = await new Promise((res, rej) => {
      let buf = '';
      const timer = setTimeout(() => rej(new Error('no tools/list answer within 15s')), 15000);
      p.on('error', rej);
      p.stdout.on('data', (d) => {
        buf += d;
        for (const line of buf.split('\n').slice(0, -1)) {
          try { const m = JSON.parse(line); if (m.id === 2) { clearTimeout(timer); res(m.result?.tools?.length ?? 0); } } catch { /* partial */ }
        }
        buf = buf.slice(buf.lastIndexOf('\n') + 1);
      });
      const send = (o) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mis-doctor', version: '0' } } });
      send({ method: 'notifications/initialized' });
      send({ id: 2, method: 'tools/list' });
    });
    return { name: 'mcp', status: got === expected && got > 0 ? 'ok' : 'error', detail: `MCP server answered tools/list with ${got} tools (registry: ${expected})` };
  } catch (e) {
    return { name: 'mcp', status: 'error', detail: `MCP server did not start: ${e.message}` };
  } finally { p.kill(); }
}

function hooksCheck() {
  const hj = readJson(join(PLUGIN_ROOT, 'hooks', 'hooks.json'));
  if (!hj?.hooks) return { name: 'hooks', status: 'error', detail: 'hooks/hooks.json missing or invalid' };
  const cmds = Object.values(hj.hooks).flat().flatMap((m) => m.hooks ?? []).map((h) => h.command);
  const missing = cmds.flatMap((c) => [...c.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)/g)].map((m) => m[1])).filter((f) => !existsSync(join(PLUGIN_ROOT, f)));
  return { name: 'hooks', status: missing.length ? 'error' : 'ok', detail: missing.length ? `hook scripts missing: ${missing.join(', ')}` : `${Object.keys(hj.hooks).length} events, ${cmds.length} commands` };
}

/** Broken things `--fix` can repair: [{check, fix()}]. */
function fixables(cwd) {
  const out = [];
  const sp = join(claudeDir(), 'settings.json');
  const s = readJson(sp);
  const cmd = s?.statusLine?.command;
  const path = cmd?.match(/"([^"]*statusline\.mjs)"|(\S*statusline\.mjs)/)?.slice(1).find(Boolean);
  if (isOurStatusLine(cmd) && cmd !== statusLineCommand() && path && !existsSync(path)) {
    const change = { file: sp, before: readFileSync(sp, 'utf8'), after: JSON.stringify({ ...s, statusLine: { ...s.statusLine, command: statusLineCommand() } }, null, 2) + '\n' };
    out.push({ check: { name: 'statusLine', status: 'error', detail: `statusLine points at a missing file ${path} (an old plugin version?)`, diff: diffText(sp, change.before, change.after) },
      fix: () => applyChanges([change]) });
  }
  const sr = tryState(cwd);
  if (sr) {
    for (const id of existsSync(join(sr, 'runs')) ? readdirSync(join(sr, 'runs')) : []) {
      const lock = join(sr, 'runs', id, 'lock');
      let seen = null; try { seen = readFileSync(lock, 'utf8'); } catch { /* no lock */ }
      let pid = null; try { pid = JSON.parse(seen).pid; } catch { /* unreadable lock: its owner is unknown, treat as stale */ }
      if (seen !== null && !(pid && pidAlive(pid))) {
        out.push({ check: { name: `lock:${id}`, status: 'error', detail: `stale run lock (pid ${pid ?? '?'} is not running)` }, fix: () => reclaimLock(lock, seen) });
      }
    }
    const modes = join(sr, 'memory', 'modes');
    for (const f of existsSync(modes) ? readdirSync(modes).filter((n) => n.endsWith('.json')) : []) {
      if (readJson(join(modes, f)) === null) out.push({ check: { name: `mode:${f.slice(0, -5)}`, status: 'error', detail: `${join(modes, f)} is not valid JSON` }, fix: () => renameSync(join(modes, f), join(modes, `${f}.broken`)) });
    }
  }
  return out;
}

// O1 (run 20261207-1645-6974, D-20261207-8819): Before, a state root that is another repository's read here as no run state; now this check
// names the refusal (tryState stays null for it, so doctor --fix, uninstall and cancel --all read, fix and remove nothing there)
function stateCheck(cwd) {
  try { mkdirSync(homeDir(), { recursive: true }); accessSync(homeDir(), constants.W_OK); }
  catch (e) { return { name: 'state', status: 'error', detail: `${homeDir()} not writable: ${e.message}` }; }
  let sr = null, refused = null; try { sr = stateRootOr(cwd, null); } catch (e) { refused = e.message; }
  return { name: 'state', status: refused ? 'error' : 'ok', detail: `${homeDir()} writable${sr ? `; run state in ${sr}` : ''}${refused ? `; run state refused: ${refused}` : ''}` };
}

/** G13: the guard's state and the command that changes it; warn when it is on only because config.json is broken or holds another value. */
function guardCheck() {
  const g = readHome('config.json')?.guard, p = join(homeDir(), 'config.json');
  // G21, G41 (run 20261202-0757-da3c): with questions on (off by default; before, plan approval, on by default) mis approve plan still asks
  if (!guardOn()) return { name: 'guard', status: 'ok', detail: planApprovalOn() ? 'off (the default): no question before risky actions, only mis approve plan asks (questions is on), and the denies stay; mis setup guard on turns it on'
    : 'off (the default): nothing asks before risky actions, the denies stay; mis setup guard on turns it on' };
  if (g === 'on') return { name: 'guard', status: 'ok', detail: 'on: risky actions ask you first; mis setup guard off turns it off (that asks first)' };
  // an object without guard is off above, so no guard here means the file is not a readable JSON object
  return { name: 'guard', status: 'warn', detail: g === undefined ? `on, because ${p} is not a readable JSON object; fix or remove it` : `on, because guard is ${JSON.stringify(g)} in ${p} and only "on" and "off" count; mis setup guard on|off sets it` };
}

/** G41 (run 20261202-0757-da3c): the questions state and the command that changes it, warned like guardCheck when it is on only
 *  because config.json is broken or holds another value. Before, this was the plan-approval check (on unless planApproval "off"). */
function questionsCheck() {
  const c = readHome('config.json'), p = join(homeDir(), 'config.json');
  if (!planApprovalOn()) return { name: 'questions', status: 'ok', detail: 'off (the default): where a phase would ask, the agent takes the recommended default and records it, and mis approve plan runs with no question while the guard is off; what leaves the machine or is hard to undo is still asked; mis setup questions on turns it on' };
  // the value home.mjs read: questions, else the planApproval an earlier version wrote
  const [k, v] = c?.questions !== undefined ? ['questions', c.questions] : ['planApproval', c?.planApproval];
  if (v === 'on') return { name: 'questions', status: 'ok', detail: 'on: the agent asks you where a phase says to ask, and mis approve plan asks even with the guard off; mis setup questions off turns it off' };
  // an object without either is off above, so no value here means the file is not a readable JSON object
  return { name: 'questions', status: 'warn', detail: v === undefined ? `on, because ${p} is not a readable JSON object; fix or remove it` : `on, because ${k} is ${JSON.stringify(v)} in ${p} and only "on" and "off" count; mis setup questions on|off sets it` };
}

async function sessionDiag(cwd) {
  const sr = tryState(cwd);
  let run = null; try { run = loadRun(cwd); } catch { /* not a repo */ }
  const latest = sr && readJson(join(sr, 'team', 'latest.json'));
  const team = latest && readJson(join(sr, 'team', latest.id, 'team.json'));
  const gates = [];
  if (sr && existsSync(join(sr, 'merge-readiness'))) {
    for (const f of readdirSync(join(sr, 'merge-readiness')).filter((n) => n.endsWith('.json'))) { const g = readJson(join(sr, 'merge-readiness', f)); if (g?.active) gates.push({ file: f, phase: g.phase }); }
  }
  const root = tryRoot(cwd);
  // Entries written by older versions or hand edits may lack a string cwd or not be objects: skip and count them.
  const all = readTrace(), trace = all.filter((e) => e && typeof e === 'object' && !Array.isArray(e) && (e.cwd === undefined || typeof e.cwd === 'string'));
  return {
    run: run ? { id: run.state.runId, state: run.state.state, active: !TERMINAL.includes(run.state.state) } : null,
    loop: readLoop(cwd),
    team: team ? { id: team.id, session: team.session, ended: team.endedAt ?? null } : null,
    freeze: readHome('freeze.json'),
    mergeReadiness: gates,
    hookErrors: trace.filter((e) => e.error && (!root || !e.cwd || e.cwd.startsWith(root))).slice(-10),
    // G13: shown: false marks an ask the guard did not print (it was off)
    recentHooks: trace.slice(-5).map(({ at, hook, tool, decision, shown }) => ({ at, hook, tool, decision, shown })),
    malformedTraceEntries: all.length - trace.length,
  };
}

const AGENTS = ['claude', 'codex', 'gemini', 'cursor-agent', 'aider', 'opencode'];

async function doctor(args, cwd) {
  if (args[0] === 'session') return sessionDiag(cwd);
  const r = baseDoctor(cwd);
  const settings = readJson(join(claudeDir(), 'settings.json'));
  r.checks.push({ name: 'plugin', status: 'ok', detail: `make-it-ship ${pluginVersion()} at ${PLUGIN_ROOT} (${installKind().kind} install)` });
  r.checks.push(pluginUpdatesCheck(process.env, settings?.env, readJson(claudeJsonPath())));
  r.checks.push(hooksCheck());
  r.checks.push(await mcpTools());
  const sl = settings?.statusLine?.command;
  r.checks.push({ name: 'statusLine', status: isOurStatusLine(sl) ? 'ok' : 'warn', detail: !sl ? 'not set (mis setup)' : isOurStatusLine(sl) ? sl : `another status line is set: ${sl} (mis setup chains it after ours)` });
  r.checks.push(stateCheck(cwd));
  r.checks.push(guardCheck());
  r.checks.push(questionsCheck());
  r.checks.push(failoverCheck());
  const agents = AGENTS.filter(onPath); // PATH presence only: never run another model's CLI
  r.checks.push({ name: 'coding-agents', status: 'ok', detail: agents.length ? `on PATH: ${agents.join(', ')}` : 'none on PATH' });
  const put = (c) => { const i = r.checks.findIndex((x) => x.name === c.name); if (i >= 0) r.checks[i] = c; else r.checks.push(c); };
  let broken = fixables(cwd);
  if (args.includes('--fix')) {
    r.fixed = broken.map((b) => { b.fix(); return b.check.name; });
    broken = fixables(cwd);
    for (const n of r.fixed) put({ name: n, status: 'ok', detail: 'repaired' });
  }
  for (const b of broken) put(b.check);
  r.ok = !r.checks.some((c) => c.status === 'error');
  if (broken.length && !args.includes('--fix')) r.next = `mis doctor --fix repairs the items marked fixable ${ASKS}`;
  return r;
}

// ---------------------------------------------------------------- mcp-setup

function mcpSetup([sub, name, ...rest], cwd) {
  const root = tryRoot(cwd);
  const reg = mcpRegistrations(root);
  const scopesOf = (n) => ['user', 'local', 'project'].filter((s) => reg[s].includes(n));
  if (sub === 'list' || sub === undefined) {
    return { servers: Object.entries(KNOWN_MCP).map(([n, s]) => ({ name: n, about: s.about, env: s.env ?? [], registered: scopesOf(n) })),
      other: [...new Set([...reg.user, ...reg.local, ...reg.project])].filter((n) => !Object.hasOwn(KNOWN_MCP, n)) };
  }
  if (sub !== 'add' || !Object.hasOwn(KNOWN_MCP, name)) fail(`usage: mis mcp-setup list | add <${Object.keys(KNOWN_MCP).join('|')}> [--scope user|local|project] [--dir <path>] [--write]`);
  const s = KNOWN_MCP[name];
  const i = rest.indexOf('--scope'), scope = i >= 0 ? rest[i + 1] : 'user';
  if (!['user', 'local', 'project'].includes(scope)) fail('--scope must be user, local or project');
  const d = rest.indexOf('--dir'), dir = resolve(cwd, d >= 0 ? rest[d + 1] : root ?? cwd);
  const missing = (s.env ?? []).filter((k) => !process.env[k]);
  const envArgs = (mask) => (s.env ?? []).flatMap((k) => ['-e', `${k}=${mask ? `$${k}` : process.env[k]}`]);
  const tail = [name, ...s.args.map((a) => (a === '<dir>' ? dir : a))];
  const shown = ['claude', 'mcp', 'add', '--scope', scope, ...envArgs(true), ...tail];
  if (!rest.includes('--write')) {
    return { argv: shown, ran: false, registered: scopesOf(name), missingEnv: missing,
      next: missing.length ? `set ${missing.join(', ')} in the environment, then mis mcp-setup add ${name} --write` : `mis mcp-setup add ${name} --write runs it ${ASKS}` };
  }
  if (missing.length) fail(`${name} needs ${missing.join(', ')} in the environment (not set); nothing was run`);
  const r = spawnSync('claude', ['mcp', 'add', '--scope', scope, ...envArgs(false), ...tail], { encoding: 'utf8', cwd: root ?? cwd });
  if (r.error || r.status !== 0) fail(`claude mcp add failed: ${(r.stderr || r.error?.message || '').trim()}`);
  return { argv: shown, ran: true, next: 'restart Claude Code to load the server' };
}

// ---------------------------------------------------------------- config, version

const validRegex = (v) => { try { new RegExp(v); return true; } catch { return false; } };
const bool = (v) => typeof v === 'boolean';
/**
 * Keys of ~/.make-it-ship/config.json: validator, one-line doc, and `sensitive` when the value is a command Make It Ship
 * runs or a URL it contacts, or the guard switch (the guard asks before `mis config set` of those, of guard for any value
 * but on; policy.mjs NON_SENSITIVE_CONFIG lists the rest; questions and its old name planApproval are among them, and a policy
 * rule of their own asks before any value but on). Groups adding a setting, or a hook reading a new key, register it here.
 */
export const CONFIG_KEYS = {
  'style.default': { check: (v) => ['off', 'lite', 'full', 'ultra'].includes(v), doc: 'coding style level new sessions start with (off|lite|full|ultra; default full)' },
  'keywords.disabled': { check: (v) => Array.isArray(v) && v.every((s) => typeof s === 'string'), doc: 'prompt keywords that never trigger (names from mis help keywords)' },
  subagentMatcher: { check: (v) => v === null || (typeof v === 'string' && validRegex(v)), doc: 'regex of subagent types that receive the style rules (null: all)' },
  'statusLine.preset': { check: (v) => v === null || v === 'custom' || isPreset(v), doc: `status line preset (${Object.keys(PRESETS).join('|')}|custom; default ${DEFAULT_PRESET}; mis hud lists the parts)` },
  'statusLine.add': { check: (v) => v === null || (Array.isArray(v) && v.every((k) => isItem(k) && k !== 'br' && k !== 'run')), doc: 'status line parts shown on top of the preset (mis hud add)' },
  'statusLine.remove': { check: (v) => v === null || (Array.isArray(v) && v.every((k) => isItem(k) && k !== 'br' && k !== 'run')), doc: 'preset parts the status line leaves out (mis hud remove)' },
  'statusLine.items': { check: (v) => v === null || (Array.isArray(v) && v.every(isItem)), doc: 'status line parts in order, br for a new row, used with preset custom (mis hud set)' },
  'statusLine.chain': { check: (v) => v === null || typeof v === 'string', sensitive: true, doc: 'shell command of your previous status line; the status line runs it on every refresh' },
  'update.check': { check: bool, doc: 'daily update check at session start (default true)' },
  'update.source': { check: (v) => v === null || typeof v === 'string', sensitive: true, doc: 'URL or file the update check reads the latest version from' },
  'maintenance.retainDays': { check: (v) => Number.isInteger(v) && v >= 0, doc: 'days finished run state is kept before the daily cleanup deletes it' },
  'telemetry.enabled': { check: bool, doc: 'record usage events to a local JSONL file (M9-D; default false, nothing is uploaded)' },
  'telemetry.endpoint': { check: (v) => v === null || (typeof v === 'string' && /^https?:\/\//.test(v)), sensitive: true, doc: 'URL that mis telemetry sync uploads events to' },
  'simplifier.enabled': { check: bool, doc: 'Stop hook asks for a code-simplifier pass once per set of edited source files (default false)' },
  'simplifier.maxFiles': { check: (v) => Number.isInteger(v) && v >= 1, doc: 'most recent edited files handed to the simplifier (default 10)' },
  // G41 (run 20261202-0757-da3c): the loop limits, before fixed at 20 (or --max) and 3; mis loop start ignores a hand-edited value that is
  // not a positive whole number
  'loop.max': { check: (v) => Number.isInteger(v) && v >= 1, doc: 'a positive whole number (default 20): the continues a persistent loop gets before it stops, read by mis loop start (its --max N overrides it for that loop)' },
  'loop.stallLimit': { check: (v) => Number.isInteger(v) && v >= 1, doc: 'a positive whole number (default 3): the continues in a row without progress after which a persistent loop pauses, read by mis loop start' },
  // G45 (run 20261215-1322-e1d4): the cap of mis parallel plan; mis parallel plan ignores a hand-edited value that is not a positive whole number
  'parallel.max': { check: (v) => Number.isInteger(v) && v >= 1, doc: 'a positive whole number (default 3): the most tasks one wave of mis parallel plan holds, so at most that many implementers run at once' },
  'memory.observe': { check: bool, doc: 'record one local observation per tool use for mis memory and memory_search (default true; secrets masked, never uploaded)' },
  'memory.summarize': { check: bool, sensitive: true, doc: 'at the end of each turn run claude -p (no tools) to summarize the turn into memories, like claude-mem; costs model tokens (default true)' },
  'memory.model': { check: (v) => v === null || (typeof v === 'string' && /^[\w.-]+$/.test(v)), sensitive: true, doc: 'model of the memory summarizer (default claude-haiku-4-5)' },
  'memory.importClaudeMem': { check: bool, doc: 'import this project\'s ~/.claude-mem history once, in the background, at session start (default true; read-only)' },
  'memory.context': { check: bool, doc: 'session start shows recent memories in claude-mem layout (default true; not on resume)' },
  'memory.contextObservations': { check: (v) => Number.isInteger(v) && v >= 1, doc: 'memories shown at session start (default 50)' },
  'memory.contextMaxChars': { check: (v) => Number.isInteger(v) && v >= 500, doc: 'size budget of the session-start memory block (default 6000)' },
  proactive: { check: bool, doc: 'session start asks for a one-line next-skill suggestion when a piece of work ends (default true)' },
  guard: { check: (v) => v === 'on' || v === 'off', sensitive: true, doc: 'on or off (default off): on, the guard asks you before risky actions; off, it asks nothing but mis approve plan while questions is on, and the denies stay (mis setup guard on|off sets it too)' },
  // G41 (run 20261202-0757-da3c): questions replaces planApproval (on by default, G21); config set writes questions for either name
  questions: { check: (v) => v === 'on' || v === 'off', doc: 'on or off (default off): on, the agent asks you where a phase says to ask and mis approve plan asks even with the guard off; off, the agent takes the recommended default and records it, and mis approve plan runs with no question while the guard is off (mis setup questions on|off sets it too)' },
  // G49 (run 20261216-1039-cadc): the failover settings of mis setup failover; the local API key is not here (secrets.json at 0600)
  'failover.order': { check: (v) => Array.isArray(v) && v.length > 0 && v.every((p) => FAILOVER_PROVIDERS.includes(p)) && new Set(v).size === v.length, sensitive: true, doc: 'providers a limited task is handed to, in order: a unique subset of codex, gemini, local (default all three; mis setup failover --order sets it)' },
  'failover.local.url': { check: (v) => v === null || (typeof v === 'string' && /^https?:\/\//.test(v)), sensitive: true, doc: 'base URL of the local OpenAI-compatible server (for example http://127.0.0.1:1234/v1); contacted by mis setup failover and by handed tasks' },
  'failover.local.model': { check: (v) => v === null || (typeof v === 'string' && v.length > 0 && !/[\x00-\x1f\x7f]|---/.test(v)), doc: 'model name the local server serves' },
  planApproval: { check: (v) => v === 'on' || v === 'off', doc: 'on or off: the old name of questions; setting it sets questions (as mis setup plan-approval on|off does), and a planApproval written by an earlier version counts only while questions is not set' },
};

function config([sub, key, raw]) {
  if (sub === 'get' || sub === undefined) {
    const c = globalConfig();
    if (!key) return { config: c, keys: Object.keys(CONFIG_KEYS), docs: Object.fromEntries(Object.entries(CONFIG_KEYS).map(([k, s]) => [k, `${s.doc}${s.sensitive ? ' (changing it asks first when the guard is on; nothing asks when it is off)' : ''}`])) };
    if (!Object.hasOwn(CONFIG_KEYS, key)) fail(`unknown key ${key} (known: ${Object.keys(CONFIG_KEYS).join(', ')})`);
    // G13, G21, G41: the state the guard uses (on for a broken config.json), where the merged config would say nothing
    const states = { guard: guardOn, questions: planApprovalOn, planApproval: planApprovalOn }, state = Object.hasOwn(states, key) ? states[key] : undefined;
    return { key, value: state ? (state() ? 'on' : 'off') : key.split('.').reduce((o, k) => o?.[k], c) ?? null };
  }
  if (sub !== 'set' || !key || raw === undefined) fail('usage: mis config get [key] | set <key> <value>');
  if (!Object.hasOwn(CONFIG_KEYS, key)) fail(`unknown key ${key} (known: ${Object.keys(CONFIG_KEYS).join(', ')})`);
  let v; try { v = JSON.parse(raw); } catch { v = raw; }
  if (!CONFIG_KEYS[key].check(v)) fail(`invalid value for ${key}: ${raw} (${CONFIG_KEYS[key].doc})`);
  const c = readHome('config.json', {}) ?? {};
  const name = key === 'planApproval' ? 'questions' : key; // G41: the old name writes questions, which home.mjs reads first
  const parts = name.split('.');
  let o = c;
  for (const p of parts.slice(0, -1)) o = o[p] = o[p] && typeof o[p] === 'object' ? o[p] : {};
  o[parts.at(-1)] = v;
  writeHome('config.json', c);
  return { key: name, value: v };
}

function version() {
  let commit = null;
  const g = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: PLUGIN_ROOT, encoding: 'utf8' });
  if (g.status === 0 && existsSync(join(PLUGIN_ROOT, '.git'))) commit = g.stdout.trim();
  else {
    const ip = readJson(join(claudeDir(), 'plugins', 'installed_plugins.json'));
    commit = Object.values(ip?.plugins ?? {}).flat().find((e) => e.installPath === PLUGIN_ROOT)?.gitCommitSha ?? null;
  }
  return { name: 'make-it-ship', version: pluginVersion(), node: process.versions.node, commit, root: PLUGIN_ROOT, install: installKind().kind };
}

// ---------------------------------------------------------------- update, upgrade, uninstall

const updateCheckCmd = (args) => updateCheck({ force: args.includes('--force') });

function upgrade(args) {
  const cmds = upgradeCommands();
  if (!cmds.length) fail('cannot tell how this copy was installed (not a marketplace install or a git checkout); update it the way you installed it');
  if (!args.includes('--yes')) return { commands: cmds.map((c) => c.join(' ')), ran: false, next: `mis upgrade --yes runs these ${ASKS}; restart Claude Code afterwards` };
  const results = cmds.map((c) => {
    const r = spawnSync(c[0], c.slice(1), { encoding: 'utf8' });
    return { command: c.join(' '), exit: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().slice(-2000) };
  });
  try { writeHome('update-check.json', null); } catch { /* cache only */ }
  if (results.some((r) => r.exit !== 0)) fail(`upgrade failed: ${JSON.stringify(results)}`);
  return { ran: true, results, next: 'restart Claude Code to load the new version, then mis setup to check the status line path' };
}

/** Refuse to delete a home that is $HOME, /, or contains the working directory. */
function safeHome(cwd) {
  const h = homeDir();
  if (!existsSync(h)) return null;
  const real = realpathSync(h), cw = realpathSync(cwd);
  if (real === sep || real === realpathSync(homedir()) || (cw + sep).startsWith(real + sep)) fail(`refusing to delete ${real}: it is $HOME, / or contains the working directory`);
  return real;
}

/** The project CLAUDE.md "## Skill routing" section (mis setup routing) is the user's file: uninstall names it, never edits it. */
function routingNote(cwd) {
  const f = join(tryRoot(cwd) ?? cwd, 'CLAUDE.md');
  return existsSync(f) && /^## Skill routing[ \t]*$/m.test(readFileSync(f, 'utf8')) ? `${f} has a "## Skill routing" section (mis setup routing); it is left in place, remove it yourself if you no longer want it` : undefined;
}

async function uninstall(args, cwd) {
  const purgeRuns = args.includes('--purge-runs');
  const remove = [], keep = [], changes = [], processes = [];
  const home = safeHome(cwd);
  if (home) remove.push(home);
  const sp = join(claudeDir(), 'settings.json'), s = readJson(sp);
  if (isOurStatusLine(s?.statusLine?.command)) {
    const { statusLine, ...rest } = s;
    const chain = globalConfig().statusLine?.chain;
    changes.push({ file: sp, before: readFileSync(sp, 'utf8'), after: JSON.stringify(chain ? { ...rest, statusLine: { ...statusLine, command: chain } } : rest, null, 2) + '\n' });
  }
  const mp = join(claudeDir(), 'CLAUDE.md'), md = existsSync(mp) ? readFileSync(mp, 'utf8') : null;
  if (md && /<!-- MIS:START -->/.test(md)) changes.push({ file: mp, before: md, after: md.replace(/<!-- MIS:START -->[\s\S]*?<!-- MIS:END -->\n*/, '') });
  const sr = tryState(cwd);
  const { browseDir, stop } = await import('./browse/client.mjs');
  // the session daemons (env {}: never a check's dir) and the check daemons beside them: <dir>-check, <dir>-check-<name>.
  // O1 (run 20261207-1645-6974): Before, browseDir's own common dir lookup made another repository's browser this checkout's; now a state
  // root that is another repository's (sr null, where browseDir throws) has none here: uninstall reads, stops and deletes nothing there
  const dirs = [...(sr ? [browseDir(cwd, {})] : []), join(homeDir(), 'browse')].flatMap((d) => {
    let names = []; try { names = readdirSync(dirname(d)); } catch { /* nothing started there */ }
    return [d, ...names.filter((n) => n === `${basename(d)}-check` || n.startsWith(`${basename(d)}-check-`)).map((n) => join(dirname(d), n))];
  });
  for (const d of [...new Set(dirs)]) {
    const st = readJson(join(d, 'state.json'));
    if (st?.pid && pidAlive(st.pid)) processes.push({ kind: 'browse', pid: st.pid, dir: d });
  }
  const latest = sr && readJson(join(sr, 'team', 'latest.json'));
  const team = latest && readJson(join(sr, 'team', latest.id, 'team.json'));
  if (team && !team.endedAt) processes.push({ kind: 'team', id: team.id, session: team.session });
  if (sr && existsSync(sr)) (purgeRuns ? remove : keep).push(sr);
  const plan = { remove, settings: changes.map(({ file, before, after }) => ({ file, diff: diffText(file, before, after) })), processes, keep,
    keepNote: keep.length ? 'run records (.git/make-it-ship) are kept; add --purge-runs to delete them' : undefined,
    routingNote: routingNote(cwd) };
  if (!args.includes('--yes')) return { dryRun: true, ...plan, next: `mis uninstall --yes removes the above ${ASKS}; then claude plugin uninstall make-it-ship` };
  for (const p of processes) {
    if (p.kind === 'browse') await stop(p.dir).catch(() => {});
    else try { await (await import('./commands-team.mjs')).teamCommands.team(['shutdown', '--team', p.id], cwd); } catch { /* already gone */ }
  }
  const backups = applyChanges(changes);
  for (const p of remove) rmSync(p, { recursive: true, force: true });
  const k = installKind();
  return { dryRun: false, ...plan, backups, next: `finish with: claude plugin uninstall make-it-ship${k.marketplace ? `@${k.marketplace}` : ''} (or remove --plugin-dir)` };
}

// ---------------------------------------------------------------- launch, cancel --all

const tmuxArgs = (a) => (process.env.MIS_TMUX_SOCKET ? ['-L', process.env.MIS_TMUX_SOCKET, ...a] : a);

async function launch(args, cwd) {
  if (spawnSync('tmux', ['-V']).error) fail('BLOCKED: tmux is not installed (command -v tmux failed); start claude directly instead');
  const { SESSION_VARS } = await import('./commands-team.mjs');
  const name = `mis-${basename(tryRoot(cwd) ?? cwd).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomBytes(2).toString('hex')}`;
  // The new Claude Code must be its own session, not a child of the one that ran this command.
  const unset = Object.keys(process.env).filter((k) => SESSION_VARS.test(k)).flatMap((k) => ['-u', k]);
  const r = spawnSync('tmux', tmuxArgs(['new-session', '-d', '-s', name, '-c', cwd, 'env', ...unset, 'claude', ...args]), { encoding: 'utf8' });
  if (r.status !== 0) fail(`tmux new-session failed: ${(r.stderr || '').trim()}`);
  return { session: name, cwd, attach: `tmux ${process.env.MIS_TMUX_SOCKET ? `-L ${process.env.MIS_TMUX_SOCKET} ` : ''}attach -t ${name}` };
}

/** mis cancel --all [--run]: loop, team, merge-readiness gates of this worktree; the run only with --run. */
export async function cancelAll(args, cwd, cancelRun) {
  const out = { loop: false, team: null, mergeReadiness: [], run: null };
  if (readLoop(cwd).active) { endLoop(cwd, 'cancelled'); out.loop = true; }
  const sr = tryState(cwd);
  if (sr) {
    const latest = readJson(join(sr, 'team', 'latest.json'));
    const team = latest && readJson(join(sr, 'team', latest.id, 'team.json'));
    if (team && !team.endedAt) {
      try { out.team = await (await import('./commands-team.mjs')).teamCommands.team(['shutdown', '--team', team.id], cwd); } catch (e) { out.team = { id: team.id, error: e.message }; }
    }
    const mr = await import('./merge-readiness.mjs');
    const key = mr.worktreeKey(cwd), d = join(sr, 'merge-readiness');
    for (const f of existsSync(d) ? readdirSync(d).filter((n) => n.startsWith(`${key}-`) && n.endsWith('.json')) : []) {
      const sessionId = f.slice(key.length + 1, -5);
      if (mr.cancelGate(cwd, { sessionId })) out.mergeReadiness.push(sessionId);
    }
  }
  if (args.includes('--run')) {
    let run = null; try { run = loadRun(cwd); } catch { /* not a repo */ }
    out.run = run && !TERMINAL.includes(run.state.state) ? cancelRun(cwd) : { state: run?.state.state ?? null, note: 'no active run' };
  } else {
    let run = null; try { run = loadRun(cwd); } catch { /* not a repo */ }
    if (run && !TERMINAL.includes(run.state.state)) out.runKept = `${run.state.runId} (${run.state.state}); add --run to cancel it too`;
  }
  return out;
}

export const setupCommands = { setup, doctor, 'mcp-setup': mcpSetup, config, version, 'update-check': updateCheckCmd, upgrade, uninstall, launch };
