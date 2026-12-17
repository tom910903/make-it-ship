// PermissionRequest auto-allow (M9-F3, absorbs OMC permission-handler; see THIRD_PARTY_NOTICES.md).
// A Bash call is auto-allowed only when it is one plain read-only command by the guard's own shell parser AND the guard
// allows it with and without an active run AND no user `permissions.ask` rule covers it AND every path it names is
// inside the repository (symlinks resolved) and not secret-like (M9 r1 D3). Anything else: no decision.
// G41 (run 20261202-0757-da3c): Before, only those; now also this plugin's own mis commands in one exact form (ownMis), and neither
// is approved for a request to run outside the sandbox or in plan, auto, dontAsk or an unknown permission mode.
import { execFileSync } from 'node:child_process';
import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseShell } from './shell.mjs';
import { classify, realish } from './policy.mjs';
import { guardOn, planApprovalOn } from './home.mjs';
import { loadRun, TERMINAL, RUN_ID } from './state.mjs'; // RUN_ID: newRunId's form, as mis resume checks it
import { loadConfig } from './config.mjs';

// Any shell metacharacter (pipes, lists, redirects, substitutions, variables, escapes, groups, newlines) → no decision.
const META = /[;&|<>`$\\\n\r(){}]/;
const PLAIN = new Set(['ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'stat', 'which', 'grep', 'rg', 'find', 'du', 'df', 'whoami', 'uname', 'echo', 'basename', 'dirname', 'realpath', 'readlink']);
const GIT_READ = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'blame', 'branch']);
const GIT_BRANCH_FLAGS = new Set(['-a', '-r', '-v', '-vv', '--list', '--show-current', '--all', '--remotes', '--verbose']);
// B1 r5 (run 20261207-1645-6974, review round 5): Before, -rm was missing, so find . -rm was approved with no dialog; now it is here, since
// bfs (the Bash tool's find) takes it as -delete
// T2 (run 20261211-1105-e734): Before, -printf and -files0-from did not count; now they do (a find that takes a list the guard never reads, or whose
// -printf value the guard reads as a value of its own, is no read)
const FIND_ACTIONS = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete', '-rm', '-fprint', '-fprint0', '-fprintf', '-fls', '-printf', '-files0-from']);

/** One read-only command with no shell metacharacters, wrappers, assignments, redirects or heredocs. */
export function readOnlyCommand(cmd) {
  const src = String(cmd ?? '').trim();
  if (!src || META.test(src)) return false;
  const { commands } = parseShell(src);
  if (commands.length !== 1) return false;
  const [c] = commands;
  if (c.redirects?.length || c.heredoc !== undefined) return false;
  const [name, ...args] = c.argv;
  if (!name || name.includes('/') || name.includes('=')) return false;
  if (name === 'git') {
    const [sub, ...rest] = args;
    if (!GIT_READ.has(sub)) return false; // also rejects git -c/-C/--exec-path… before the subcommand
    if (rest.some((a) => /^--(output|ext-diff|textconv)/.test(a))) return false;
    return sub !== 'branch' || rest.every((a) => GIT_BRANCH_FLAGS.has(a));
  }
  if (!PLAIN.has(name)) return false;
  if (name === 'find' && args.some((a) => FIND_ACTIONS.has(a))) return false;
  if (name === 'rg' && args.some((a) => a.startsWith('--pre'))) return false;
  return true;
}

// Any path component that names a credential or secret store.
const SECRET = /^(?:\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ppk|keychain(?:-db)?|asc|gpg)|id_[a-z0-9_]+(?:\.pub)?|\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.azure|\.gcloud|\.netrc|_netrc|\.npmrc|\.pypirc|\.pgpass|\.htpasswd|\.git-credentials|credentials(?:\..*)?|secrets?(?:\..*)?|keychains?|\.password-store)$/i;
const FIND_PATTERNS = new Set(['-name', '-iname', '-path', '-ipath', '-wholename', '-iwholename', '-regex', '-iregex', '-lname', '-ilname']);
const GLOB = /[*?[\]]/;

const secret = (p) => p.split(/[/:]/).some((c) => SECRET.test(c));

/** One path word: not secret-like, and its real path is inside `root` with no secret-like component. */
function pathSafe(w, cwd, root) {
  if (secret(w)) return false;
  const real = realish(resolve(cwd, w.replace(/^~(?=\/|$)/, homedir())));
  return (real + sep).startsWith(root + sep) && !real.slice(root.length).split(sep).some((c) => SECRET.test(c));
}

/** Every path a read-only command names stays inside `root` (real paths) and none is secret-like. */
// shortcut: a recursive grep of an in-repo directory may still read a secret file inside it (rg skips hidden/ignored
// files, grep -r does not); checking every file under the directory would be needed to close that.
function pathsSafe(name, args, cwd, root) {
  if (name === 'git') return !args.includes('--no-index') && !args.some(secret); // git itself refuses paths outside the repository
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (name === 'find' && FIND_PATTERNS.has(a)) { i++; continue; } // a name pattern, not a path
    if (a.startsWith('-')) { if (a.includes('=')) words.push(a.slice(a.indexOf('=') + 1)); continue; }
    words.push(a);
  }
  const pattern = ['grep', 'rg'].includes(name) && !args.some((a) => /^(-e|-f|--regexp|--file)(=|$)/.test(a)) ? args.find((x) => !x.startsWith('-')) : undefined;
  // a glob: the shell expands it to names we cannot see (cat .e* → .env)
  return words.every((w) => (w === pattern || !GLOB.test(w)) && pathSafe(w, cwd, root));
}

/** Repository root of cwd (real path), or cwd itself outside a repository. */
function rootOf(cwd) {
  try { return realish(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { return realish(resolve(cwd)); }
}

// G41 (run 20261202-0757-da3c): Claude Code's managed settings file by platform, at the paths it documents (no environment variable
// moves it). shortcut: its managed-settings.d/ drop-ins, a macOS profile, the Windows registry and server-managed settings are not read.
export const MANAGED_SETTINGS = Object.freeze({ darwin: '/Library/Application Support/ClaudeCode/managed-settings.json',
  linux: '/etc/claude-code/managed-settings.json', win32: 'C:\\Program Files\\ClaudeCode\\managed-settings.json' });

/** The settings files whose ask rules count: the managed file, the user's, cwd's project files and, from a subdirectory, the git top
 *  level's (G41; before, only the user's and cwd's). G41, quality review M4: the managed path can be given (tests); the default is the
 *  platform's. G41, security review F3: Before, from a nested repository (a submodule, a vendored clone) the project Claude Code was
 *  started in went unread; now its files count too (CLAUDE_PROJECT_DIR, which Claude Code gives hooks). They can only add ask rules. */
export function settingsFiles(cwd, root, managed = MANAGED_SETTINGS[process.platform] ?? MANAGED_SETTINGS.linux) {
  const project = (d) => [join(d, '.claude', 'settings.json'), join(d, '.claude', 'settings.local.json')];
  const started = process.env.CLAUDE_PROJECT_DIR;
  return [managed, join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json'),
    ...project(cwd), ...(cwd === root ? [] : project(root)), ...(started && started !== cwd && started !== root ? project(started) : [])];
}

/** X11 (run 20261207-1645-6974): Before, a rule was read only up to a final * or :*, so one with a * in the middle such as
 *  Bash(node * check *) matched nothing; now each * stands for any text (a final :* as a final *). Matched part by part, leftmost first,
 *  never by a regular expression: a project's settings file is repository content, and a rule of many *s must not make the hook hang. */
function ruleMatches(rule, cmd) {
  const [first, ...rest] = rule.replace(/:\*$/, '*').split('*');
  if (!rest.length) return cmd === first;
  const last = rest.pop();
  let at = first.length;
  if (!cmd.startsWith(first)) return false;
  for (const part of rest) { const i = cmd.indexOf(part, at); if (i < 0) return false; at = i + part.length; }
  return cmd.length - last.length >= at && cmd.endsWith(last);
}

/** User `permissions.ask` rules for Bash in `files`. A matching rule keeps the prompt; with strict (a mis command, G41) so does a file
 *  that exists but cannot be read or parsed. */
export function askedByUser(cmd, files, strict = false) {
  for (const f of files) {
    let rules = [];
    try {
      rules = JSON.parse(readFileSync(f, 'utf8'))?.permissions?.ask ?? [];
      if (!Array.isArray(rules)) throw new Error('permissions.ask is not a list');
    } catch (e) { if (strict && !['ENOENT', 'ENOTDIR'].includes(e.code)) return true; continue; }
    for (const r of rules) {
      if (r === 'Bash') return true;
      const m = String(r).match(/^Bash\((.*)\)$/);
      if (m && ruleMatches(m[1], cmd)) return true;
    }
  }
  return false;
}

const guardAllows = (command, cwd, root, runs) =>
  runs.every((activeRun) => classify({ tool_name: 'Bash', tool_input: { command }, cwd }, { repoRoot: root, activeRun, currentBranch: null }).decision === 'allow');

// G41 (run 20261202-0757-da3c, decision 4): this plugin's own mis commands that classify() allows in and out of a run.
const SAFE = new Set(['status', 'verdict', 'report', 'check', 'task', 'review add', 'plan set', 'plan check', 'mode set', 'interview add',
  'interview resolve', 'note', 'decision add', 'decision search', 'start', 'resume', 'goal list', 'goal add', 'goal done', 'doctor', 'version',
  'help', 'loop status', 'qa detect', 'parallel plan', 'learn list', 'learn search', 'worktree add', 'worktree merge', 'worktree unwip', 'bench', 'ship', 'tokens']);
// These exact argv only while questions and the guard both read off; classify() asks for them in a run, so only out of one counts.
const GATES = [['approve', 'plan'], ['approve', 'config'], ['init', '--write']].map((a) => JSON.stringify(a));
// Subcommands mis reads a file argument of: every word after them (after its kind for note, whose dep takes text) is checked.
const READS = new Set(['plan set', 'plan check', 'interview add', 'decision add', 'review add', 'note']);
// Outside quoted spans: a shell metacharacter, a home or glob expansion, a comment, or a word starting with = (zsh, the Bash tool's
// shell on macOS, expands =cmd to a command's path). G41, security review open question 3 (Q20): and ^, a glob under zsh's extendedglob.
const UNSAFE = /[;&|<>`$\\\n\r(){}~*?[\]#^]|(?:^|[ \t=])=/;
const HEREDOC = /[ \t]<<'([A-Za-z_][A-Za-z0-9_]*)'[ \t]*$/;
const MODES = [undefined, null, 'default', 'acceptEdits', 'bypassPermissions'];
const OWN_MIS = fileURLToPath(new URL('../mis.mjs', import.meta.url));
const switchOn = (read) => { try { return read(); } catch { return true; } };

/** s with each quoted span as _, the spans found left to right; null for an unterminated quote or a double-quoted span holding $, a
 *  backtick, a backslash or '. G41, quality review M3a (Q16): Before, a double-quoted span was kept and checked like unquoted text; now
 *  it is blanked too, since inside double quotes bash and zsh expand only those (and the closing quote): ( ) ; ? # = ~ * [ ] are text.
 *  G41, security review F5: an empty span ("" or '') is nothing, since zsh still reads ""=cmd as a word starting with =. */
function outsideQuotes(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const q = s[i];
    if (q !== "'" && q !== '"') { out += q; continue; }
    const j = s.indexOf(q, i + 1);
    if (j < 0 || (q === '"' && /[$`\\']/.test(s.slice(i + 1, j)))) return null;
    out += j === i + 1 ? '' : '_';
    i = j;
  }
  return out;
}

/** The real path of the first executable node on PATH (read now; an empty or relative entry counts from cwd), or null. */
function firstNode(cwd) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const p = resolve(cwd, dir, 'node');
    try { if (statSync(p).isFile()) { accessSync(p, constants.X_OK); return realpathSync(p); } } catch { /* the shell looks further */ }
  }
  return null;
}

/** check and bench: an active run whose .make-it-ship.json still has the hash mis start recorded (an approved change does not count). */
function startConfig(cwd, root) {
  try { const run = loadRun(cwd); return !!run && !TERMINAL.includes(run.state.state) && loadConfig(root).configHash === run.state.configHash; } catch { return false; }
}

/** G41: one command running this plugin's own mis.mjs with a listed subcommand, in the exact form of run 20261202-0757-da3c (critic
 *  rounds 1-4). The heredoc is checked here, not with shell.mjs's delimiter parsing: only a <<'WORD' that ends the first line passes (Q13). */
function ownMis(raw, cwd, managed) {
  if (!raw.startsWith('node ') || /[\0\r]/.test(raw)) return false;
  const lines = raw.split('\n');
  const hd = lines[0].match(HEREDOC);
  if (hd && lines.at(-1) === '') lines.pop(); // exactly one newline after the terminator
  if (hd ? lines.length < 2 || lines.at(-1) !== hd[1] || lines.slice(1, -1).includes(hd[1]) : lines.length > 1) return false;
  const head = hd ? lines[0].slice(0, hd.index) : lines[0]; // only the heredoc body is exempt from the checks
  const plain = outsideQuotes(head);
  if (plain === null || UNSAFE.test(plain)) return false;
  const text = lines.join('\n'), { commands } = parseShell(text);
  if (commands.length !== 1 || commands[0].redirects?.length || commands[0].heredoc !== (hd ? lines.slice(1, -1).join('\n') : undefined)) return false;
  const [node, path, ...words] = commands[0].argv;
  // node, then the path bare or double-quoted: no assignment before node, no node option after it. G41, security review F1 (Q20): Before,
  // the path was read against cwd, so --title=x/../<rel> or a data: URL ending in //../../<rel> normalized onto mis.mjs while node ran
  // other code; now it must be absolute (so never an option) and is never resolved against cwd
  if (node !== 'node' || !path || !isAbsolute(path) || ![`node ${path}`, `node "${path}"`].some((h) => head === h || head.startsWith(`${h} `))) return false;
  try { if (realpathSync(path) !== realpathSync(OWN_MIS)) return false; } catch { return false; }
  const root = rootOf(cwd), file = (w) => w === '-' || (!GLOB.test(w) && pathSafe(w, cwd, root));
  let runs = [true, false];
  if (GATES.includes(JSON.stringify(words))) {
    if (switchOn(planApprovalOn) || switchOn(guardOn)) return false;
    runs = [false];
  } else {
    const n = SAFE.has(`${words[0]} ${words[1]}`) ? 2 : SAFE.has(words[0]) && !words[0].includes(' ') ? 1 : 0;
    const sub = words.slice(0, n).join(' '), rest = words.slice(n);
    if (!n || (sub === 'doctor' && rest.some((w) => w.startsWith('--fix')))) return false;
    // G41, security review F2: Before, resume took any word, which mis joined to its state directory (a path made a state.json in the
    // working tree the current run); now none, or one run id
    if (sub === 'resume' && (rest.length > 1 || (rest.length === 1 && !RUN_ID.test(rest[0])))) return false;
    // start: never --unattended (mis refuses other spellings); --input may name any path (mis keeps only its sha256 and a ref)
    const plans = rest.flatMap((w, i) => (w === '--plan' ? [rest[i + 1] ?? ''] : w.startsWith('--plan=') ? [w.slice(7)] : []));
    if (sub === 'start' && (rest.some((w) => /unattended/i.test(w)) || !plans.every(file))) return false;
    if (READS.has(sub) && !(sub === 'note' && rest[0] === 'dep') && !rest.slice(sub === 'note' ? 1 : 0).every(file)) return false;
    if ((sub === 'check' || sub === 'bench') && !startConfig(cwd, root)) return false;
  }
  if (!guardAllows(text, cwd, root, runs) || askedByUser(text, settingsFiles(cwd, root, managed), true)) return false;
  // a repository-local node (node_modules/.bin first on PATH) would run instead of the user's
  const bin = firstNode(cwd);
  return bin !== null && !(bin + sep).startsWith(root + sep);
}

/** PermissionRequest hook output, or null (no decision: the normal permission prompt). `managed`: the managed settings path (G41, for
 *  tests; hooks.mjs gives none, so the platform's counts). */
export function permissionDecision(input, { managed } = {}) {
  if (input?.tool_name !== 'Bash') return null;
  // G41: a request to run outside Claude Code's sandbox stays the user's call, and so does every permission mode but these
  if (input.tool_input?.dangerouslyDisableSandbox || !MODES.includes(input.permission_mode)) return null;
  const raw = String(input.tool_input?.command ?? '');
  const cmd = raw.trim();
  const cwd = input.cwd || process.cwd();
  const allow = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
  if (!readOnlyCommand(cmd)) return ownMis(raw, cwd, managed) ? allow : null;
  const root = rootOf(cwd);
  const [name, ...args] = parseShell(cmd).commands[0].argv;
  if (!pathsSafe(name, args, cwd, root)) return null;
  if (!guardAllows(cmd, cwd, root, [true, false])) return null; // G41: with the git top level as repoRoot, as guard.mjs does
  if (askedByUser(cmd, settingsFiles(cwd, root, managed))) return null;
  return allow;
}
