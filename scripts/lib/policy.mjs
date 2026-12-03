// Guard policy: pure classification of a PreToolUse call.
// Threat model: careless/habitual mistakes, not an adversarial model (obfuscation is out of scope).
import { resolve, sep, dirname, basename, join, isAbsolute } from 'node:path';
import { existsSync, lstatSync, readlinkSync, realpathSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const R = 'make-it-ship';
const allow = { decision: 'allow' };
const ask = (reason) => ({ decision: 'ask', reason: `${R}: ${reason}` });
const deny = (reason) => ({ decision: 'deny', reason: `${R}: ${reason}` });

// The run-state patterns anchored on .git/ ignore case, as STORED_FILE does: on APFS/NTFS .git/Make-It-Ship/current is the same file.
// Q13 (run 20261126-1721-6473): each is tried once, from the first .git/ of the text, whose tail reaches every later .git/ too (also past
// a line break or an empty segment, which only denies more), not again from each .git/: a token of '.git/' repeated 48,000 times took
// 70 s after rm -rf or cd, past the hook's 15 s. A command text is checked word by word (BASH_STATE_GIT), because the path of a later
// word cannot be reached across a space from the first .git/ of an earlier one
const fromFirst = (head, tail) => ({ test: (s) => { const m = head.exec(s); return m !== null && tail.test(s.slice(m.index)); } });
const STATE_PATH = fromFirst(/\.git\//i, /^\.git\/(?:[^]*\/)?make-it-ship\/(?:runs\/|current$)/i);
// The state directory itself or anything in it: what rm/mv/cp/rsync/ln/install of it, a find deleting from it and MCP file writers
// (G13) may not touch. G26 (run 20261120-1436-15e6): a bare repository's <name>.git/make-it-ship too, but only directly below the *.git
// segment, so docs/make-it-ship of a working tree named *.git is no state (its top-level make-it-ship/ is taken for one: the residual the
// plan names). The <name> holds no = or :, since words are tested as written: --exclude=.git/make-it-ship and host:.git/make-it-ship are
// an option and a remote path
const GIT_DIR = fromFirst(/(?:^|\/)\.git\//i, /^\/?\.git\/(?:[^/]*\/)*make-it-ship(?:\/|$)/i), BARE_DIR = /(^|\/)[^/=:]+\.git\/make-it-ship(?:\/|$)/i;
const STATE_DIR = { test: (s) => GIT_DIR.test(s) || BARE_DIR.test(s) };
const GIT_NAMED = fromFirst(/\.git\//i, /^\.git\/(?:[^/]*\/)*make-it-ship/i); // a cd target by name below a .git/ (d033848)
// Any mention of the state dir in a shell command is denied: mis.mjs never takes state paths as arguments.
const BASH_STATE = /make-it-ship\/(?:runs|current)\b/; // §7: state paths; `cd` into the state dir is checked separately
const GIT_WORD = fromFirst(/\.git\//i, /^\.git\/(?:\S*\/)?make-it-ship\/(?:runs|current)\b/i);
const BASH_STATE_GIT = { test: (s) => s.split(/\s+/).some((w) => GIT_WORD.test(w)) }; // in any letter case only under .git/ (~/Make-It-Ship/x is no state)
const bashState = (s) => BASH_STATE.test(s) || BASH_STATE_GIT.test(s);
// run L Q21 (run 20261203-2004-2df0): a file named .git (gitdir: <path>) points git and mis at another git directory, so mis would write
// that repository's run state (run L probe p17): no tool or command writes one, with or without a run. Its last path component is
// compared in any letter case, as the state patterns are; git writes its own (git init --separate-git-dir, git worktree add). Security
// review r1 M1: a file named commondir in a git directory (or in a folder git finds as a bare repository) is the same kind of pointer,
// to the common directory with the config, hooks and run state, so it is refused the same (git worktree add writes its own)
const GIT_FILE = "writing a file named .git or commondir is not allowed: it points git and mis at another git directory, so mis would write that repository's run state";
const gitName = (p) => ['.git', 'commondir'].includes(basename(p).toLowerCase());
const MCP_WRITE = /create|update|delete|send|push|merge|upload|transition|edit|write/i;
const CONFIG = '.make-it-ship.json';
// The plugin's own MCP server (M7): its memory/state/wiki writes are local, not external; file rewriters are checked.
const OWN_MCP = 'mcp__plugin_make-it-ship_mis__';
const FILE_WRITERS = ['ast_grep_replace', 'lsp_rename', 'lsp_code_action_resolve'];

/** Real path of a possibly not-yet-existing file: resolve symlinks of the nearest existing ancestor. */
export function realish(abs, depth = 0) {
  let base = abs, rest = '';
  while (!existsSync(base) && dirname(base) !== base) {
    // a dangling symlink still decides where a write lands
    try { if (depth < 8 && lstatSync(base).isSymbolicLink()) return realish(join(resolve(dirname(base), readlinkSync(base)), rest), depth + 1); } catch { /* not a link */ }
    rest = rest ? join(basename(base), rest) : basename(base); base = dirname(base);
  }
  try { return rest ? join(realpathSync(base), rest) : realpathSync(base); } catch { return abs; }
}
const outsideFreeze = (abs, dir) => !(realish(abs) + sep).startsWith(dir + sep);
// M9-F8 debug scope: entries are real paths of files or directories.
const outsideScope = (abs, paths) => { const r = realish(abs); return !paths.some((p) => r === p || (r + sep).startsWith(p + sep)); };
/** The file a Claude Code file tool writes for path p: trimmed, then only a leading ~ is the home directory, against cwd (its
 *  expandPath, 2.1.292). guard.mjs picks the worktree context with it too. */
export const toolPath = (p, cwd) => resolve(cwd, p.trim().replace(/^~(?=\/|$)/, homedir()));

import { commandsOf, normalize, parseShell, KEYWORDS, WRAPPERS } from './shell.mjs';
import { describeFindings } from './redact.mjs';
import { BROWSE_ALWAYS_ASK, alwaysAskIn, uploadsIn } from './browse/util.mjs';
import { browseDir } from './browse/client.mjs';
import { maskSecrets } from './mask.mjs';
import { claudeDir, homeDir } from './home.mjs';
import { ingestCandidates } from './commands-gbrain.mjs';
import { rootOf } from './cli-util.mjs';
import { proposalPatch } from './commands-research.mjs';
import { INPUT_DIRS } from './tree-hash.mjs';

// M9 fix1 D1/D6: files holding commands or changes that mis runs or applies later. Writing one is asked like running it
// (a stored command is a Bash command run later), with or without a run, through any tool.
// Case-insensitive (M9 r2 N4): on APFS/NTFS `.Make-It-Ship/DEPLOY.json` is the same file; elsewhere an extra ask is harmless.
const STORED_FILE = /(?:^|\/)\.make-it-ship\/(?:autoresearch\/[^/]+\/evaluator\.json|deploy\.json|self-improve\/proposals\/[^/]+\/(?:change\.patch|proposal\.json))$/i;
const isStored = (abs) => STORED_FILE.test(abs) || STORED_FILE.test(real(abs));
const FILE_WRITER = /^(sed|perl|tee|mv|cp|ln|rsync|dd|install|truncate|patch)$/;
const READ_MCP = /(^|_)(read|get|list|search|query|find|view|stat|info|tree)(_|$)/i;
// G22 (T2 review): the environment maskSecrets masks the values of, copied once per classify() call: reading process.env again for each
// text took 60 µs, so 50,000 asks with a stored command or destination took 10 s
let envVars = process.env;
/** Masked, one-line, truncated: stored commands and endpoints shown in an ask (and kept in the trace log). */
const show =(s, n = 300) => { const t = maskSecrets(String(s), envVars).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const list = (xs, n = 10) => `${xs.slice(0, n).map((x) => show(x, 160)).join(', ')}${xs.length > n ? `, … (${xs.length} in all)` : ''}`;
/** M9 r2 N6: file paths relative to the repository and cut from the left, so the file name always stays visible. */
const tail = (s, n = 160) => { const t = show(s, Infinity); return t.length > n ? `…${t.slice(-(n - 1))}` : t; };
const files = (xs, root, n = 10) => { const r = root && realish(root);
  return `${xs.slice(0, n).map((x) => { const p = realish(String(x)); return tail(r && p.startsWith(r + sep) ? p.slice(r.length + 1) : x); }).join(', ')}${xs.length > n ? `, … (${xs.length} in all)` : ''}`; };
const storedWrite = (p, content) => ask(`${p} holds commands or changes that mis runs later (autoresearch evaluator, deploy steps, self-improve proposal); writing it is checked like running them${content ? ` — new content: ${show(content)}` : ''} — needs your approval`);
// M9 r2 N1: the repository root exactly as mis finds it (cli-util rootOf: git rev-parse --show-toplevel, else the dir
// itself), so a stored command is read from the file mis will run. Null for a dir that does not exist. Cached per classify().
let roots = new Map();
const repoOf = (dir) => { if (!roots.has(dir)) roots.set(dir, existsSync(dir) ? rootOf(dir) : null); return roots.get(dir); };
// G22 (T2 review): a file is read and parsed once per classify() call (each top-level mis health read the checks again); the parsed
// object is shared, so a reader that changes it copies it first
let reads = new Map(), patches = new Map();
const readJsonAt = (f) => {
  if (f && !reads.has(f)) reads.set(f, (() => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } })());
  return f ? reads.get(f) : null;
};
// the same for what a change.patch changes (git apply, 11 ms: each repeated mis approve proposal ran it again); null when it is missing
const patchAt = (f, root) => { if (!patches.has(f)) patches.set(f, existsSync(f) ? proposalPatch(root, readFileSync(f)) : null); return patches.get(f); };
const inRepo = (dir, ...p) => { const r = repoOf(dir); return r ? join(r, ...p) : null; };
const mcpPaths = (ti) => Object.entries(ti).filter(([k]) => /path|destination|file|target/i.test(k)).flatMap(([, v]) => [].concat(v)).filter((v) => typeof v === 'string');

const branchName = (ref) => ref.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '');

function gitSub(ws) {
  // git [-C dir | -c k=v | --flag]... <sub>
  if (ws[0] !== 'git') return null;
  let i = 1;
  while (i < ws.length && ws[i].startsWith('-')) i += ws[i] === '-C' || ws[i] === '-c' ? 2 : 1;
  return { sub: ws[i], rest: ws.slice(i + 1) };
}

// G12 (run 20261126-1721-6473): a word that is only an expansion ($X, ${…}, $(…), `…`), which may be empty: bash drops it then
const EXPANSION = /^(?:\$(?:\w+|\{[^}]*\})|\$\(…\)|`…`)$/;
/** The words without the expansion words before the program (the words after them read again as a command, so that a wrapper or an
 *  assignment there is undone) and between git and its subcommand, where gitSub reads it (-C and -c keep their value); null when there
 *  is none. Never a refspec or another argument: the parser keeps no quoting, and bash keeps an empty "$B" (run item Q8). Nor a
 *  variable this command sets to a value (fromVar), which cannot be empty; before the program neither a word that cannot be empty
 *  otherwise: ${X:+w} once this command sets X to a value, and ${X:-w}, ${X:=w} or ${X:?w} with a literal w (the dry-run idiom:
 *  export X=echo; $X git push …, DRY_RUN=1; ${DRY_RUN:+echo} git push …). Between git and its subcommand such a word is dropped all
 *  the same (final review 2): it may be an option (${O:---no-pager}) that gitSub would read as the subcommand */
function unexpanded(ws, fromVar) {
  const unknown = (w) => EXPANSION.test(w) && !fromVar(w);
  const empty = (w) => { const [, x, op] = /^\$\{(\w+):([-=?+])[^$`]+\}$/.exec(w) ?? []; return unknown(w) && !(op && (op !== '+' || fromVar(`$${x}`))); };
  let k = 0;
  while (k < ws.length && empty(ws[k])) k++;
  const xs = k ? normalize(ws.slice(k), new Map()).argv : ws, drop = new Set();
  for (let i = 1; xs[0] === 'git' && i < xs.length;) {
    if (xs[i].startsWith('-')) i += xs[i] === '-C' || xs[i] === '-c' ? 2 : 1;
    else if (unknown(xs[i])) drop.add(i++);
    else break;
  }
  return k || drop.size ? xs.filter((_, i) => !drop.has(i)) : null;
}

/** gh [-R o/r | --repo o/r | --repo=o/r]... <sub> <verb>: the global repo flag may come before the subcommand (review 2026-11-10). */
function ghSub(ws) {
  if (ws[0] !== 'gh') return null;
  let i = 1;
  while (i < ws.length && ws[i].startsWith('-')) i += ws[i] === '-R' || ws[i] === '--repo' ? 2 : 1;
  return ws.slice(i);
}

/** Pre-push secret scan result (computed by guard.mjs, M9-B): shown in every push ask; never shows secret values. */
function scanNote(ctx) {
  const s = ctx.pushScan;
  if (!s) return '';
  if (s.error) return ` [secret scan unavailable: ${s.error}]`;
  if (!s.findings.length) return ` [secret scan: clean, ${s.commits} unpushed commit(s)]`;
  return ` [SECRET SCAN: ${s.findings.length} possible secret(s) in unpushed commits: ${describeFindings(s.findings)} — remove and rotate them before pushing]`;
}

function classifyPush(rest, ctx) {
  const force = rest.some((w) => /^(-f|--force|--force-with-lease)(=|$)/.test(w) || /^-[a-z]*f/.test(w));
  const refs = rest.filter((w) => !w.startsWith('-'));
  const targets = refs.slice(1).map(branchName).map((b) => (b === 'HEAD' ? ctx.currentBranch : b));
  const plusMain = refs.slice(1).some((r) => r.startsWith('+') && ['main', 'master'].includes(branchName(r)));
  const onMain = targets.some((t) => t === 'main' || t === 'master') || (!targets.length && ['main', 'master'].includes(ctx.currentBranch));
  if ((force && onMain) || plusMain) return deny('force push to the default branch is not allowed');
  if (force) return ask(`force push rewrites remote history; other people may lose work${scanNote(ctx)}`);
  return ask(`remote write (git push) needs your approval${scanNote(ctx)}`);
}

function dangerousRmTarget(t, cwd, repoRoot) {
  if (t === '/' || t.startsWith('~') || /\$\{?HOME\b/.test(t)) return true;
  const abs = real(resolve(cwd, t));
  if (abs === real(resolve(homedir()))) return true;
  return abs === repoRoot || !(abs + sep).startsWith(repoRoot + sep);
}

/** mis subcommand of a command, if it invokes mis.mjs (node <path>/mis.mjs, the script directly, or a shell function wrapping it). */
const NODE_VALUE_FLAGS = ['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--env-file', '--title'];
function misSub(ws, functions) {
  if (['node', 'nodejs', 'bun', 'deno'].includes(ws[0])) {
    let k = ws[0].startsWith('node') || ws[1] !== 'run' ? 1 : 2; // bun|deno run <file>
    while (ws[k]?.startsWith('-')) {
      if (['-e', '-p', '--eval', '--print'].includes(ws[k])) return null;
      k += NODE_VALUE_FLAGS.includes(ws[k]) || /^\d+$/.test(ws[k + 1] ?? '') ? 2 : 1;
    }
    if (/(^|\/)mis\.mjs$/.test(ws[k] ?? '') || (/mis\.mjs/.test(ws[k] ?? '') && /[$`{}*?[]/.test(ws[k]))) return ws.slice(k + 1); // also ${X:-…/mis.mjs}
    if (/^\$\{?\w+\}?$/.test(ws[k] ?? '')) return ws.slice(k + 1); // unresolved variable: could be mis.mjs
    return null;
  }
  if (/(^|\/)mis\.mjs$/.test(ws[0])) return ws.slice(1);
  if (ws[0] === 'mis') return ws.slice(1); // the skills' shorthand, possibly defined in the user's shell profile
  // a function or alias is a mis wrapper when it passes its arguments straight on; for a helper that runs `mis test-prompt "$1"` the
  // call's first word is no subcommand (G10 round 9), and the parser checks the expanded call either way
  if (functions.has(ws[0]) && /mis\.mjs["']?\s+["']?\$\{?[@*]/.test(functions.get(ws[0]))) return ws.slice(1);
  return null;
}

// G18: every rule that applies runs, so an ask cannot hide another rule's deny: a deny wins, else the first ask (in rule order),
// else allow. A rule that throws asks (fail closed) and hides no other rule's deny; its message is kept for the guard's trace,
// since an earlier ask or a deny can decide the command instead.
let caught = [];
/** The masked messages of what the last classify() call caught (attempt). */
export const guardErrors = () => caught;
// G22 (run 20261120-1436-15e6): one work budget per classify() call, so that a crafted command cannot time the hook out. Its unit is
// about one expanded command's work: commandsOf spends one per expanded command, per function it copies and per 32 characters it
// parses; a realish lookup on the Bash path spends REALISH, and a nested classification (a stored step, a tty-typed line or keys
// variant, the words after --, a --text value, joinedMarked's) spends NESTED. Nested classification also stops at DEPTH levels. Past
// either limit a nested text gets only the deny-only scan, a classification that hit one runs the scan on its own text too, and what
// it could not check is unresolved: a fail-closed ask. The guard's test corpus never comes near them (readonly.test.mjs).
export const WORK_BUDGET = 250000;
const REALISH = 4, NESTED = 50, DEPTH = 8;
let work = { left: WORK_BUDGET }, level = 0, limits = new Set(), hits = 0, skipped = new Map();
/** What stopped the last classify() call short ('work budget', 'depth limit'): empty when it checked everything. */
export const guardLimits = () => [...limits];
const limit = (why) => { limits.add(why); hits++; };
// A lookup walks up each missing directory of its path (about 4 µs each), each step working on the whole path, so it spends REALISH,
// three per directory and directories times length over 1,024: a long word with few slashes (mis interview resolve Q4 '<answer>') is
// cheap to look up and spends little. readonly.mjs calls realish outside classify(), so the exported one never reads the budget; past
// it the path counts as written (what is no string throws as before)
const real = (p) => {
  if (level === 0 || typeof p !== 'string') return realish(p);
  const d = p.split('/').length;
  if ((work.left -= REALISH + 3 * d + d * p.length / 1024) >= 0) return realish(p);
  limit('work budget');
  return p;
};
const attempt = (rule) => { try { return rule(); } catch (e) { const m = show(e?.message ?? e, 160); caught.push(m); return ask(`guard error (fail-closed): ${m} — needs your approval`); } };
// G21: plan approval is found by a marker on classify() results (planApproval: true), never by reason text, and set only while a
// run is active. An ask whose own reason is the approval (or says the command could be one) gets it from its rule (marked); an ask
// the marker joins whose reason is about something else ends, once, with ALSO (also). A deny is never marked.
const ALSO = ' [this command may also record the plan approval: mis approve plan]';
const marked = (r, on) => (on ? { ...r, planApproval: true } : r);
const also = (r) => (r.decision !== 'ask' || r.planApproval ? r : { ...r, reason: `${r.reason}${ALSO}`, planApproval: true });
/** G21 (a): mis approve with a next word that is not literally continue, config or proposal (mis approve "$X" may be plan). */
const approvesPlan = (m) => m?.[0] === 'approve' && !['continue', 'config', 'proposal'].includes(m[1]);
const pick = (rules) => { const rs = rules.map(attempt), r = rs.find((x) => x.decision === 'deny') ?? rs.find((x) => x.decision === 'ask') ?? allow; return rs.some((x) => x.planApproval) ? also(r) : r; };

// G19 (run 20261120-1436-15e6): the deny-only scan, for a classification that is incomplete (something threw during it). A flat pass
// over the text, with no parser, no I/O and no recursion, that still finds the always-denied actions: a force push to main or master,
// and a write, delete or move of the run state. A run-state write is a redirect target, or an rm, mv, cp, rsync, ln, tee or truncate
// word with a run-state word anywhere in the same segment between ; & | and newlines, its words split at blanks ( ) { } and backticks
// too, since a target may start with $(…), ${…} or `…`. For a force push it splits at ; & | newlines $( ) backticks ( ) { } and reads
// each part's words twice, with quotes and backslashes stripped (a line mis types or re-quotes is checked as a command) and as the
// shell splits them (GIT_SSH_COMMAND="ssh -v" git push …). A part is checked from its start and again after each standalone -- or
// --text word (what mis detach, tty start and wait run later), past assignments, keywords, wrappers with their option values and mis
// tty send|keys <pane>. Stricter than classification: quoted text and heredoc bodies count. Its walk is linear: once the words it
// examined after -- or --text reach 8 times the text's words plus 64, which only crafted text does, it denies. The state patterns it
// reuses are linear too (Q13, run 20261126-1721-6473). Run L Q21 (run 20261203-2004-2df0): a write of a file named .git too, a redirect
// target or a part's write destination (scanFrom)
const SCAN_SEP = /\$\(|[;&|\n\r(){}`]/;
const SHELL_WORDS = /(?:[^\s'"]+|'[^']*'?|"[^"]*"?)+/g;
const stateWord = (w) => STATE_PATH.test(w) || STATE_DIR.test(w);
const scanWords = (ws) => ws.flatMap((w) => { const x = w.replace(/['"\\]/g, ''); return x.startsWith('--text=') ? ['--text', x.slice(7)] : x ? [x] : []; });
export function denyScan(text, branch) {
  const t = text.replace(/\\\r?\n/g, ' '), flat = t.replace(/['"\\]/g, ''); // a line continuation joins its lines, as in bash
  if (bashState(flat)) return deny('run state is written only by mis.mjs; use `mis status` to read it');
  // a redirect target; tried from the start of each run of > | & only, so that a long run is not matched again from each of its characters
  // (an output one: < and <<< hold no >, <> does). Run L Q21 (run 20261203-2004-2df0): one named .git is denied too
  for (const m of flat.matchAll(/(?<![>|&])[|&]*>[>|&]*\s*([^\s;&|<>(){}`]+)/g)) {
    if (stateWord(m[1])) return deny('run state is written only by mis.mjs');
    if (gitName(m[1])) return deny(GIT_FILE);
  }
  for (const s of flat.split(/[;&|\n\r]/)) {
    const ws = s.split(/[\s(){}`]+/);
    if (ws.some((w) => /(?:^|\/)(?:rm|mv|cp|rsync|ln|tee|truncate)$/.test(w)) && ws.some(stateWord)) return deny('run state is managed only by mis.mjs (deleting or moving it destroys the run history)');
  }
  const parts = t.split(SCAN_SEP), stripped = parts.map((p) => scanWords(p.split(/\s+/)));
  const cap = 8 * stripped.reduce((n, ws) => n + ws.length, 0) + 64;
  let seen = 0;
  for (const ws of [...stripped, ...parts.map((p) => scanWords(p.match(SHELL_WORDS) ?? []))]) {
    for (let k = -1; k < ws.length; k++) {
      if (k >= 0 && ws[k] !== '--' && ws[k] !== '--text') continue;
      // only the parts after -- or --text count: each part is read from its start once per reading anyway
      if (k >= 0 && (seen += ws.length - k - 1) >= cap) return deny('too many -- or --text words for the guard to check this command; run its parts as separate commands');
      const r = scanFrom(ws, k + 1, branch);
      if (r) return r;
    }
  }
  return null;
}
/** The force push to main or master of the command at ws[i], past its assignments, keywords, wrappers and a mis tty send|keys <pane>. */
function scanFrom(ws, i, branch) {
  for (let w = ws[i]; w !== undefined; w = ws[i]) {
    const name = w.split('/').pop(), p = w === 'mis' || /(^|\/)mis\.mjs$/.test(w) ? i + 1 : /^node(js)?$/.test(name) && /mis\.mjs$/.test(ws[i + 1] ?? '') ? i + 2 : -1;
    if (/^[A-Za-z_]\w*=/.test(w) || KEYWORDS.includes(w)) i++;
    else if (name in WRAPPERS) { for (i++; ws[i]?.startsWith('-'); i++) if (WRAPPERS[name].includes(ws[i])) i++; if (name === 'timeout') i++; }
    else if (/^(?:(?:ba|z|da|k)?sh|eval)$/.test(name)) { for (i++; /^[-+]/.test(ws[i] ?? ''); i++) if (/^[-+]o$/.test(ws[i])) i++; } // sh -c '…', as classification reads it
    else if (p > 0 && ws[p] === 'tty' && (ws[p + 1] === 'send' || ws[p + 1] === 'keys')) { i = p + 3; while (ws[i]?.startsWith('-')) i++; } // --no-enter, tmux options
    else break;
  }
  if (i >= ws.length) return null;
  const c = ws.slice(i);
  c[0] = c[0].split('/').pop();
  const g = gitSub(c), push = g?.sub === 'push' ? classifyPush(g.rest, { currentBranch: branch }) : null;
  if (push?.decision === 'deny') return push;
  // run L Q21 (run 20261203-2004-2df0): a write destination named .git, as classify() collects it but with no file-system reads (a cp,
  // mv, ln, install, rsync or scp into a directory only when its last word ends with /), from the words without their redirects (judged
  // above), to the end and again up to a later -- or --text (mis wait auto --text '<cmd>' -- …). shellTargets spreads its words, which
  // throws past about 120,000 of them: the scan's other denies still run then
  const end = c.findIndex((w, k) => k > 0 && (w === '--' || w === '--text'));
  const named = (x) => { try { return gitTargets(x.filter((w, k) => !/^\d*(?:[<>]|&>)/.test(w) && !/^\d*(?:[<>]+[|&]?|&>>?)$/.test(x[k - 1] ?? '')), [], null).some(gitName); } catch { return false; } };
  return named(c) || (end > 0 && named(c.slice(0, end))) ? deny(GIT_FILE) : null;
}
/** G19: what guard.mjs's catch still denies once classify() threw: the deny-only scan of a Bash command; for another tool, any string
 *  of its input (every key, nested objects and arrays as bounded as mcpPathsDeep walks them) that is the run state, against cwd, and
 *  (run L Q21) a path-like key's value named .git. */
export function denyOnError(input, branch) {
  const ti = input.tool_input ?? {}, cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd();
  if (input.tool_name === 'Bash') return denyScan(String(ti.command ?? ''), branch);
  if (mcpPathsDeep(ti, /^/).some((p) => stateWord(resolve(cwd, p)))) return deny('run state is written only by mis.mjs');
  // run L Q21 (run 20261203-2004-2df0): a path named .git under a path-like key (a file tool's path, an MCP writer's destination; not a
  // move's source, a content or a pattern), read as the file tools read it, with no real-path lookup
  return mcpPathsDeep(ti).some((p) => gitName(toolPath(p, cwd))) ? deny(GIT_FILE) : null;
}

/** G19 (run 20261120-1436-15e6): whenever something throws during a classification, the deny-only scan of its own text runs and its
 *  deny wins. A throw out of the body (the parser, setsPositional, misSub, joinedMis) is recorded when that deny answers it, and is
 *  passed on unrecorded otherwise, so that the caller's attempt() asks (fail closed) and records it once; a rule error attempt()
 *  caught inside the call (caught grew) runs the scan too, and its deny wins over the fail-closed ask. */
function classifyBash(cmd, ctx, cwd) {
  // G22: a nested classification spends NESTED, and past the work budget or at the depth limit only the scan of its text runs
  if (level > 0 && (level >= DEPTH || (work.left -= NESTED) < 0)) return stopped(cmd, ctx, level >= DEPTH ? 'depth limit' : 'work budget');
  const errs = caught.length, cut = hits;
  let r;
  level++;
  try { r = classifyCommands(cmd, ctx, cwd); } catch (e) {
    const s = denyScan(cmd, ctx.currentBranch);
    if (!s) throw e;
    caught.push(show(e?.message ?? e, 160));
    return s;
  } finally { level--; }
  if (hits > cut && r.decision !== 'deny') return stopped(cmd, ctx, null, r);
  return caught.length > errs && r.decision !== 'deny' ? denyScan(cmd, ctx.currentBranch) ?? r : r;
}

/** G22: a classification the work budget or the depth limit cut short (why: the limit that skipped it whole). The deny-only scan of
 *  its text decides first; otherwise its own ask stays, or the fail-closed ask naming the limit, and in a run either carries the
 *  plan-approval marker when the text holds approve (like the other forms the guard cannot resolve, G21). A skipped text is answered
 *  once per classify() call (past the budget each top-level mis health skips the same stored checks again), its limit noted each time */
function stopped(cmd, ctx, why, r = allow) {
  if (why) limit(why);
  const k = why && `${why}\n${cmd}`, hit = why ? [why] : [...limits];
  if (k && skipped.has(k)) return skipped.get(k);
  const s = denyScan(cmd, ctx.currentBranch) ?? (r.decision === 'ask' ? r : ask(`the guard stopped checking this command at its ${hit.join(' and ')}${hit.includes('depth limit') ? ` (${DEPTH} levels of nested mis commands and stored steps)` : ''}, so part of it is unchecked (${show(cmd, 80)}) — needs your approval`));
  const a = ctx.activeRun && /\bapprove\b/.test(cmd) ? also(s) : s;
  if (k) skipped.set(k, a);
  return a;
}

// Q19 (run 20261126-1721-6473): the paths a word of rm, mv, cp, rsync, ln or install names: the word unless it is an option, and the
// value of a --x=value option but for rsync's patterns and the lists it only reads (--exclude, --include, --filter, --exclude-from,
// --include-from, --files-from)
const argPaths = (a) => (!a.startsWith('-') ? [a]
  : /^--(?!(?:exclude|include|filter|exclude-from|include-from|files-from)=)[\w-]+=([^]*)$/.exec(a)?.slice(1) ?? []);
/** Found in discovery (same run): what a find deletes (-delete, or -exec or -execdir running rm) is below its starting points, the words
 *  after the options that may come first (-H, -L, -P, BSD's -E, -X, -d, -s and -x, GNU's -O<n> and -D <debug>, final review) up to
 *  the first word starting with -, ( or !, and the value of BSD's -f, which names one, so a name in -path or -prune is none; [] for
 *  other finds */
function deletesFrom(args) {
  if (!args.includes('-delete') && !args.some((a, i) => /^-exec(?:dir)?$/.test(a) && /(?:^|\/)rm$/.test(args[i + 1] ?? ''))) return [];
  const starts = [];
  let i = 0;
  while (/^-(?:[HLPEXdsx]|O\d+|D|f)$/.test(args[i] ?? '')) {
    if (args[i] === '-f' && i + 1 < args.length) starts.push(args[i + 1]);
    i += args[i] === '-D' || args[i] === '-f' ? 2 : 1;
  }
  const end = args.findIndex((a, k) => k >= i && /^[-(!]/.test(a));
  return [...starts, ...args.slice(i, end < 0 ? args.length : end)];
}

function classifyCommands(cmd, ctx, cwd) {
  const { commands, text, functions } = commandsOf(cmd, work);
  if (work.left < 0) limit('work budget'); // G22: expansion stopped; every command parsed is still classified below
  // Heredoc bodies are data (plans, reviews) and are excluded from `text`.
  if (bashState(text)) return deny('run state is written only by mis.mjs; use `mis status` to read it');
  for (const c of commands) if (c.redirects.some(bashState)) return deny('run state is written only by mis.mjs');
  let dir = cwd;
  // Run state reached by a path (G18): the shell's directory is followed through cd (builtin cd too, G25) and pushd with a literal
  // target (null once it cannot be: $X, a backtick, cd -, popd), and each cd/pushd target, redirect target, rm/mv/cp/rsync/ln/install
  // path (a --x=value option's value too, Q19) and starting point of a find that deletes is checked as written, resolved against it
  // (./ and // gone) and through links. A redirect writes one file, so only the run state itself (runs/, current) counts for it, as for
  // Write and Edit
  let at = cwd;
  const resolved = (p) => { const h = expandHome(p); return at !== null || isAbsolute(h) ? resolve(at ?? sep, h) : null; };
  const forms = (p) => { const a = resolved(p); return [p, ...(a ? [a, real(a)] : [])]; };
  const inState = (p) => forms(p).some((x) => STATE_PATH.test(x) || STATE_DIR.test(x));
  for (const { argv: raw, redirects } of commands) {
    // a quoted newline before the command ($'\n'…) is a word of its own (shell.mjs); builtin cd is cd (G25, run 20261126-1721-6473)
    const ws = joined(raw).argv, [n, ...args] = ws[0] === 'builtin' ? ws.slice(1) : ws;
    if ((['rm', 'mv', 'cp', 'rsync', 'ln', 'install'].includes(n) && args.some((a) => STATE_DIR.test(a) || argPaths(a).some(inState)))
        || (n === 'find' && deletesFrom(args).some(inState))) {
      return deny('run state is managed only by mis.mjs (deleting or moving it destroys the run history)');
    }
    if (redirects.some((t) => forms(t).some((x) => STATE_PATH.test(x)))) return deny('run state is written only by mis.mjs');
    if (!['cd', 'pushd', 'popd'].includes(n)) continue;
    const ts = n === 'popd' ? [] : args.filter((w) => w === '-' || !w.startsWith('-'));
    // every target is checked (bash's cd takes the first, zsh's two-word cd substitutes) before the directory becomes unknown, also
    // by name below a .git/ as d033848 did (an expansion glued to it, a bare repository's <name>.git/make-it-ship)
    if (ts.some((t) => inState(t) || GIT_NAMED.test(t))) return deny('run state is written only by mis.mjs');
    const t = n === 'popd' || ts.length > 1 ? '-' : ts[0] ?? (n === 'cd' ? '~' : '-');
    if (t === '-' || /[$`]/.test(t)) { at = null; continue; }
    at = resolved(t);
  }
  // Careful rules (M6-07, absorbs gstack careful) apply with or without a run; the rest only while a run is active.
  // Final review 1A: an ask, not a return, so a deny later in the command (a force push to main) still wins.
  const configAsk = ctx.activeRun && (commands.some((c) => c.redirects.some((t) => t.endsWith(CONFIG))) ||
      (text.includes(CONFIG) && /\b(sed\s+-i|tee|mv|cp|rm)\b/.test(text))) ? ask('changing .make-it-ship.json invalidates existing evidence') : null;
  // G10 rounds 7-9, for a parser limit left as a residual of run 20261126-1721-6473: a `"` inside "$( … )" ends the word early and the
  // rest of the command falls into one program word that starts with the separator the parser lost (whitespace, ; & |), or with a
  // character glued to the closing quote and then holds a mis word (`)"x mis start …`); a real program name never does, so the parse
  // is broken: ask. Checked on the raw parse too, since normalize cuts a program word holding a `/` to its basename (shell.mjs); the
  // mis-word test only there, since normalize puts a variable's value in one word (`M="node …/mis.mjs"; $M status`). Only for a command
  // that names mis: what this hides is a mis approval or an unattended start, and nested quotes in valid code (`"$(python3 -c "…"
  // "$2")"`) misparse the same way.
  const edge = (w) => /^[\s;&|]|\s$/.test(w);
  const broken = !/\bmis\b|mis\.mjs/.test(cmd) ? undefined : commands.map((c) => programWord(c.argv)).find(edge) ??
    parseShell(cmd).commands.map((c) => programWord(c.argv)).find((w) => edge(w) || (/\s/.test(w) && w.split(/\s+/).some((t) => /^(?:mis|\S*mis\.mjs)$/.test(t))));
  let verdict = configAsk ?? (broken !== undefined ? ask(`the guard could not parse this command (a quote swallowed the rest: ${show(broken, 80)}) [if it holds an unattended start: ${UNATTENDED}] — needs your approval`) : allow);
  if (ctx.activeRun && broken !== undefined) verdict = also(verdict); // G21 (b): the swallowed rest may be mis approve plan
  let lost = false; // lost: the shell's directory can no longer be followed (cd $X, cd -, pushd)
  const positional = commands.some((c) => setsPositional(c)); // "$@" here may be the shell's own parameters, not a wrapper's
  const fromVar = sameCommandVars(commands); // B4: variables set earlier in this command, for the --input/--plan value check
  // G22 (T2 review): what reads every command or the whole text is read once here, not again for each command that needs it (a text
  // of repeated commands made that quadratic). misVars: the names assigned a value naming mis.mjs in the same segment (X=…mis.mjs,
  // X+=(…mis.mjs)), at the start of the text or after a blank, ( or separator
  const launch = launchOverride(commands), xargs = /\bxargs\b/.test(text), team = /\bMIS_TEAM_WORKER_CMD=/.test(text), skill = /\bMIS_SKILL_TEST_CMD=/.test(text);
  const attended = /attended/i.test(cmd), openai = /\bMIS_OPENAI_BASE_URL=(\S+)/.exec(text)?.[1], misVars = new Set();
  for (const s of text.split(/[;&|\n]/)) for (const v of s.slice(0, s.lastIndexOf('mis.mjs') + 1).matchAll(/(?<![^\s(])(\w+)\+?=/g)) misVars.add(v[1]);
  const hidden = commands.some(({ env: e = [] }) => e.some((x) => /^[A-Za-z_]\w*=$/.test(x))); // an empty-valued X=, for an empty program word below
  for (const { argv: raw, redirects, inputs, env = [], chdir } of commands) {
    const { argv: ws, dropped } = joined(raw);
    if (['cd', 'pushd', 'popd'].includes(ws[0])) {
      if (ws[0] === 'cd' && ws[1] && ws[1] !== '-' && !/[$`]/.test(ws[1])) dir = resolve(dir, ws[1].replace(/^~/, homedir())); else lost = true;
      continue;
    }
    // G10 round 6, for a parser limit left as a residual of run 20261126-1721-6473 (it does not follow `X=(…)`):
    // `M=(node …/mis.mjs); $M approve plan` reaches it as an empty program
    // (an unclosed quote at the end of a heredoc commit also leaves an empty word: only an empty-valued X= marks the array case)
    if (ws[0] === '') {
      // bash and zsh drop an empty unquoted expansion, so the words after it run as a command: only its deny counts here (G18)
      const k = ws.findIndex((w) => w !== '');
      const rest = k < 0 ? allow : attempt(() => classifyBash(ws.slice(k).map((w) => `'${w.replace(/'/g, `'\\''`)}'`).join(' '), ctx, dir));
      if (rest.decision === 'deny') return rest;
      // G21 (b): in a run the form may be mis approve plan: its own ask is marked, or the marker joins an earlier command's ask
      if (verdict.decision === 'allow' && hidden) verdict = marked(ask('a command whose name the guard reads as empty (an array assignment it cannot follow, such as M=(…); $M …): it could run anything, mis approvals included — needs your approval'), ctx.activeRun);
      else if (ctx.activeRun && hidden) verdict = also(verdict);
      continue;
    }
    const m = misSub(ws, functions);
    // M9 r2 N3: mis options that write to a path of your choice (detach --log, browse screenshot, --out=...) count as writes
    const misPaths = (m ?? []).flatMap((w) => (!w.startsWith('-') ? [w] : /^--[\w-]+=./.test(w) ? [w.slice(w.indexOf('=') + 1)] : []));
    const written = [...(redirects ?? []), ...(FILE_WRITER.test(ws[0] ?? '') ? ws.slice(1).filter((w) => !w.startsWith('-')) : []), ...misPaths];
    const stored = written.map((t) => resolve(dir, t.replace(/^~/, homedir()))).find(isStored);
    const errs = caught.length; // G21 (c): whether a rule of this command threw
    let r = pick([() => careful(ws, ctx, dir, functions), () => otherModelTeam(m, team), () => browserLaunchOverride(m, launch), () => misInner(m, skill, ctx, dir),
      () => storedMis(m, ctx, dir, openai, env, lost || chdir || (dir !== cwd && !existsSync(dir))), () => externalMis(m, dir, openai, env), () => unresolvedSub(m, positional, ctx.activeRun),
      () => hiddenUnattended(m, fromVar, attended), () => outsideRepoMis(misSub(ws, functions)), () => lastingChange(ws, misSub(ws, functions), xargs, redirects, dir, ctx),
      () => gitFile(ws, redirects, inputs, dir), () => (ctx.activeRun ? runOnly(ws, ctx, functions) : allow)]);
    // bash and zsh drop an empty unquoted expansion: '' here or $X that this command sets empty anywhere, and before the program or
    // between git and its subcommand also a word that may be empty (unexpanded, G12). A careful rule's deny on the words without them
    // wins (G18); the other rules keep the words (mis $S plan with S=(approve) still asks as before)
    const blank = (w) => { const x = /^\$\{?(\w+)\}?$/.exec(w)?.[1]; return w === '' || (x !== undefined && (env.includes(`${x}=`) || fromVar(w) === '')); };
    const kept = ws.filter((w) => !blank(w)), bare = unexpanded(kept, fromVar);
    if (r.decision !== 'deny' && (bare || kept.length < ws.length)) { const x = attempt(() => careful(bare ?? kept, ctx, dir, functions)); if (x.decision === 'deny') r = x; }
    // G10 rounds 8-9: a program the guard cannot follow that may still run mis. After a dropped quoted newline before the program
    // ($'\n'sudo mis approve plan; the parser drops a line continuation itself since G12), normalize never saw the real program, so it
    // runs again on the joined words. An unresolved program word can be mis when a mis word follows it ($UNSET mis …, ${X:-node
    // scripts/mis.mjs} …) or this command gives its variable a value naming mis.mjs (M=(…), typeset -a M=(…), M+=(…)); other program
    // words ($!, "$@", a template) pass.
    // G21 (b) reads this condition for the marker of an ask in a run too, where a throw of normalize (an inherited name such as
    // toString -x threw until G19) counts as may-run-mis: b83cc57 never read it there, and a throw would drop a later command's deny
    const joinedMis = () => misSub(normalize(ws, new Map()).argv, functions);
    const continued = !m && dropped && (r.decision === 'allow' ? joinedMis() : ctx.activeRun && r.decision === 'ask' && (() => { try { return joinedMis(); } catch { return []; } })());
    if (r.decision === 'allow' && continued) r = ask(`a line continuation hides which program runs here (${show(ws.join(' '), 80)}) and it runs mis — needs your approval`);
    const v = /^\$\{?(\w+)/.exec(ws[0] ?? '')?.[1];
    const expanded = !m && /[$`]/.test(ws[0] ?? '') && (ws.slice(1, 3).some((w) => /^mis$|mis\.mjs/.test(w)) || (v && misVars.has(v)));
    if (r.decision === 'allow' && expanded) r = marked(ask(`${UNATTENDED} [the program word ${show(ws[0], 60)} is an expansion the guard cannot resolve and may be mis: it could be an approval or an unattended start] — needs your approval`), ctx.activeRun);
    // writing a stored file asks like running it, after this command's checks so that their deny (a force push) still wins (scan b);
    // the replacement keeps the plan-approval marker of the ask it replaces (G21)
    if (stored && r.decision !== 'deny') r = r.planApproval ? also(storedWrite(stored)) : storedWrite(stored);
    // G21: in a run one condition per command marks its result, whatever its own decision: (a) a plan approval and (b) an unresolvable
    // subcommand mark their rules' asks (runOnly, unresolvedSub), kept by pick() and above; (b) the other forms the guard cannot resolve
    // that may run mis: an unresolved program word, or a quoted newline before a mis command that is marked as the joined command
    // would be without it (its resolved mis words, wrappers and functions already undone, classified again as `mis …`, re-quoted as
    // misInner does, for the marker only, never the decision: nested approvals, stored steps; `$'\n'timeout 300 node …/mis.mjs check
    // unit` is not) or that has no subcommand (or words normalize cannot read) or one unresolvable here ("$@" after set --, which the
    // re-quoted command no longer sees); (c) a command that may be an approval (its words hold approve, or it runs mis with no
    // subcommand) and that got an ask from a rule that threw or the xargs ask
    const joinedMarked = () => !continued.length || unresolvable(continued, positional)
      || attempt(() => classifyBash(['mis', ...continued].map((w) => `'${w.replace(/'/g, `'\\''`)}'`).join(' '), ctx, dir)).planApproval === true;
    if (ctx.activeRun && ((continued && joinedMarked()) || expanded
        || ((caught.length > errs || (m && xargs)) && (/\bapprove\b/.test(ws.join(' ')) || m?.length === 0)))) r = also(r);
    if (r.decision === 'deny') return r;
    if (r.decision === 'ask' && verdict.decision === 'allow') verdict = r;
    else if (r.planApproval) verdict = also(verdict);
  }
  // stored commands can name each other (an evaluator that runs mis autoresearch eval): past a few levels storedMis reads no more
  // and the command asks (fail closed), unless one of its rules denies (G18); the depth ask copies the verdict's marker (G21)
  if ((ctx.depth ?? 0) <= 3) return verdict;
  const deep = ask(`stored commands nest too deeply to check (${show(cmd, 120)}) — needs your approval`);
  return verdict.planApproval ? also(deep) : deep;
}

/** shell.mjs drops a line continuation (`\` + newline) as bash does (G12, run 20261126-1721-6473), but a quoted newline is a word "\n"
 *  of its own ($'\n') or glued to the next word ($'\n'sudo): leading "\n" words go, and argv[0] loses a leading newline when no space
 *  follows in it ("\nmis approve plan" stays: that is the rest of a command an unclosed quote swallowed). Nowhere else: a blank word
 *  inside is a real argument. */
function joined(argv) {
  let i = 0;
  while (argv[i] === '\n') i++;
  const ws = argv.slice(i);
  if (/^\n\S+$/.test(ws[0] ?? '')) ws[0] = ws[0].slice(1);
  return { argv: ws, dropped: i > 0 || ws[0] !== argv[0] };
}
/** The program word of a parsed command, past leading assignments (the raw parse keeps `IFS=' ' read …` in argv) and quoted newlines. */
function programWord(argv) {
  let i = 0;
  while (/^[A-Za-z_]\w*=/.test(argv[i] ?? '')) i++;
  return joined(argv.slice(i)).argv[0] ?? '';
}

const SQL_CLIENTS = /^(psql|mysql|mariadb|sqlite3|sqlcmd|duckdb|clickhouse-client|cockroach|snowsql|bq|mongosh)$/;
const DESTRUCTIVE = [
  [/\bdrop\s+(table|database|schema)\b/i, 'SQL DROP permanently deletes database objects'],
  [/\btruncate\s+(table\s+)?[a-z_]\w*/i, 'SQL TRUNCATE deletes all rows of a table'],
];

function localOnlyBrowser(dir) {
  try {
    const s = JSON.parse(readFileSync(join(browseDir(dir), 'state.json'), 'utf8'));
    process.kill(s.pid, 0);
    return s.localOnly === true;
  } catch { return false; }
}
// G22 (final review): whether a directory's browser is local-only (browseDir runs git twice) and the docs gbrain would ingest from a root
// (a directory walk) are read once per classify() call: each repeated mis browse upload read it again (800 of them took 16 s)
let browsers = new Map(), ingests = new Map();
const localOnly = (dir) => { if (!browsers.has(dir)) browsers.set(dir, localOnlyBrowser(dir)); return browsers.get(dir); };
const ingestOf = (root) => { if (!ingests.has(root)) ingests.set(root, ingestCandidates(root)); return ingests.get(root); };

function careful(ws, ctx, dir, functions) {
  const browse = misSub(ws, functions);
  if (browse?.[0] === 'browse') {
    // M8: the browser daemon refuses storage/js/eval/upload on non-local pages without --remote, and cdp inside chain
    if (browse[1] === 'cdp') return ask('raw Chrome DevTools Protocol (mis browse cdp) can read cookies and storage of any site in the browser');
    // M9-E: credentials, the user's Chrome, saved state and downloads ask every time, wherever they appear
    const hit = alwaysAskIn(browse.slice(1))[0];
    if (hit) return ask(`mis browse ${hit} ${BROWSE_ALWAYS_ASK.get(hit)} — credential access needs your approval every time`);
    if (browse.includes('--remote')) {
      const sub = browse.find((w) => !w.startsWith('-') && w !== 'browse') ?? '';
      if (sub === 'upload' || uploadsIn(browse.slice(1)) || (sub === 'chain' && /upload/.test(browse.join(' ')))) {
        return ask(`mis browse ${sub} --remote uploads local files to a non-local site: data leaves this machine (internal data must not go to outside services), and a page script can send the file anywhere, not only where the form posts`);
      }
      return ask(`mis browse ${sub} --remote reads or changes cookies/storage, runs JavaScript, or browses with imported credentials (logged-in cookies) on a non-local site`);
    }
    // M8 R3-1: unconfirmed upload only with the local-only browser running (the daemon refuses it otherwise, so a stale or
    // forged state file can only skip a question, never let a file out)
    if (uploadsIn(browse.slice(1)) && !localOnly(dir)) {
      return ask('mis browse upload attaches a local file to a page, and a page script can send the file anywhere (workers, other pages, beacons, WebRTC), not only where the form posts. Unconfirmed upload needs the local-only browser (`mis browse start --local-only`); otherwise use --remote');
    }
  }
  if (browse?.[0] === 'setup' && browse[1] === 'routing' && browse.includes('--write')) return ask('mis setup routing --write changes the project CLAUDE.md; check the dry-run diff first — needs your approval');
  const g = gitSub(ws);
  if (g?.sub === 'push') {
    const r = classifyPush(g.rest, ctx);
    // Outside a run a plain push is allowed, unless the pre-push scan found secrets: then the user decides (never a silent block).
    return r.decision === 'deny' || /force/.test(r.reason) || ctx.pushScan?.findings?.length ? r : allow;
  }
  if (g?.sub === 'tag' && g.rest.some((w) => !w.startsWith('-')) && !g.rest.some((w) => ['-l', '--list', '-v', '--verify', '--contains', '--no-contains', '--points-at', '--merged', '--no-merged'].includes(w))) {
    return ask('creating or deleting a git tag marks a release; confirm the tag');
  }
  if (g?.sub === 'reset' && g.rest.includes('--hard')) return ask('git reset --hard discards local changes');
  if (g?.sub === 'clean' && g.rest.some((w) => /^-[a-z]*f/.test(w) || w === '--force')) return ask('git clean -f deletes untracked files');
  const unstageOnly = g?.sub === 'restore' && g.rest.some((w) => w === '--staged' || w === '-S') && !g.rest.some((w) => w === '--worktree' || w === '-W');
  if ((g?.sub === 'checkout' || g?.sub === 'restore') && !unstageOnly && g.rest.filter((w) => w !== '--').some((w) => w === '.' || w === ':/')) return ask(`git ${g.sub} . discards all uncommitted changes`);
  if (isOtherModel(ws)) return ask('sends repository content to an external model service (second opinion) — needs your approval');
  if (ws[0] === 'kubectl' && ws[1] === 'delete') return ask('kubectl delete removes cluster resources');
  if (ws[0] === 'docker' && ((ws[1] === 'rm' && ws.includes('-f')) || (ws[1] === 'system' && ws[2] === 'prune'))) return ask(`docker ${ws[1]} ${ws[2] ?? ''} removes containers or images`);
  if (SQL_CLIENTS.test(ws[0] ?? '')) {
    const sql = ws.slice(1).join(' ');
    for (const [re, why] of DESTRUCTIVE) if (re.test(sql)) return ask(why);
  }
  if (ws[0] === 'rm') {
    const flags = ws.slice(1).filter((w) => w.startsWith('-'));
    const recursive = flags.some((f) => f === '--recursive' || /^-[a-zA-Z]*[rR]/.test(f));
    const targets = ws.slice(1).filter((w) => !w.startsWith('-'));
    if (recursive && targets.some((t) => dangerousRmTarget(t, dir, ctx.repoRoot))) return ask('recursive delete outside the repository');
  }
  return allow;
}

function runOnly(ws, ctx, functions) {
  const g = gitSub(ws);
  const mis = misSub(ws, functions);
  if (mis?.[0] === 'approve') return marked(ask('approval is recorded only when you confirm this command'), approvesPlan(mis)); // G21 (a)
  if ((mis?.[0] === 'init' || (mis?.[0] === 'setup' && mis[1] === 'team')) && mis.includes('--write')) return ask('writing .make-it-ship.json changes verification rules');
  if (g?.sub === 'push') return classifyPush(g.rest, ctx);
  const gh = ghSub(ws);
  if (gh && ((gh[0] === 'pr' && ['create', 'merge'].includes(gh[1])) || gh[0] === 'release')) return ask(`remote write (gh ${gh[0]} ${gh[1] ?? ''}) needs your approval`);
  if (isInstall(ws)) return ask('package install needs your approval (supply chain)');
  return allow;
}

/**
 * M8 R2-3/R3-3: launch overrides change what the browser runs with (flags, or a wrapper executable that can add any flag).
 * Judged on the parsed commands (names unquoted and unescaped by the shell parser): a command's own assignments, bare
 * assignments (exported by `set -a`) and the names given to export/declare/typeset/readonly/local. shortcut: names built at
 * run time (printf -v, read, source) are not seen (R2-4); the daemon still refuses flags outside the allow list.
 */
const LAUNCH_VARS = new Set(['MIS_BROWSE_CHROME_ARGS', 'MIS_BROWSER', 'MIS_BROWSER_EXE']);
const DECLARE = ['export', 'declare', 'typeset', 'readonly', 'local']; // builtins that set variables the parser does not resolve
/** Whether the command sets a launch override: read once per command list (G22: once per mis command was quadratic, T2 review) */
const launchOverride = (commands) => commands.some(({ argv, env = [] }) => [...env,
  ...(DECLARE.includes(argv[0]) ? argv.slice(1).filter((w) => !w.startsWith('-')) : [])].some((w) => LAUNCH_VARS.has(w.split('=')[0])));
function browserLaunchOverride(mis, launch) {
  if (!mis?.length || !launch) return allow; // any mis command: browse, pdf, canary and pair-agent all start the browser daemon
  return ask('mis with a browser launch override (MIS_BROWSE_CHROME_ARGS / MIS_BROWSER): extra flags or another executable can open a DevTools port or turn off web security — needs your approval');
}

/** M8: `mis team start --worker codex|gemini` (or a worker command override) launches another model in tmux panes. */
// M9 D0: mis subcommands that send data outside the company boundary always ask, with or without a run.
// Each entry: [mis argv prefix, reason, {when?: flag that must be present, unless?: flag that exempts}].
// Groups adding an external command register it here as a literal (guard.mjs loads only this file) and test it.
const OTHER_MODEL = 'sends your prompt and repository content to another model service (codex/gemini/claude CLI); company policy may forbid it';
export const EXTERNAL_MIS = [
  [['browse', 'download'], "mis browse download requests a remote URL with the browser's cookies"],
  [['browse', 'scrape'], "mis browse scrape requests every media URL of the page with the browser's cookies"],
  [['ask'], `mis ask ${OTHER_MODEL}`],
  [['ccg'], `mis ccg ${OTHER_MODEL}`],
  [['benchmark-models'], `mis benchmark-models ${OTHER_MODEL}`],
  [['interop'], `mis interop starts a Codex pane that ${OTHER_MODEL}`],
  [['telemetry', 'sync'], 'mis telemetry sync uploads local usage events to the configured endpoint'],
  [['telemetry', 'dashboard'], 'mis telemetry dashboard queries an external aggregate endpoint'],
  ...['init', 'import', 'sync', 'query', 'restore', 'artifacts-init'].map((s) => [['gbrain', s], `mis gbrain ${s} talks to gbrain (its engine, MCP or git remote may be outside this machine)`]),
  [['gbrain', 'ingest'], 'mis gbrain ingest writes session and artifact text into gbrain', { unless: '--probe' }],
  ...['generate', 'variants', 'iterate', 'evolve'].map((s) => [['design', s], `mis design ${s} sends your design brief (and images) to the OpenAI image API`]),
  [['pair-agent', 'start'], 'mis pair-agent start lets another AI agent drive your browser (and opens a public tunnel unless --local)'],
  [['ios', 'daemon', 'start'], 'mis ios daemon start --tailnet exposes the iOS QA relay on your tailnet', { when: '--tailnet' }],
  [['ios', 'mint'], 'mis ios mint grants a remote agent a token for the iOS QA relay on your tailnet'],
  [['android', 'daemon', 'start'], 'mis android daemon start --tailnet exposes the Android QA relay (screen and input) on your tailnet', { when: '--tailnet' }],
  [['android', 'mint'], 'mis android mint grants a remote agent a token for the Android QA relay on your tailnet'],
];
// G10 (option B): the one question that lets a run record its own plan approval. mis takes only this
// exact word, and nothing else sets it (a plan JSON cannot carry it; under MIS_CLI this question refuses it, mis.mjs).
// G41 (run 20261202-0757-da3c): with questions off (the default) every run's agent takes the approval gate's decisions, so it says so.
// Item Q19: a change to the scope or the stated constraints is asked only with questions on; with it off it is not made
const UNATTENDED = "mis start --unattended starts an unattended run: it pre-approves this run's plan approval once the plan gates pass (plans with risk flags included); the approval gate's taste decisions are made by the agent and recorded (mis decision add, listed in the report), as in every run while questions is off (the default). Still asked: changes to the scope or your stated constraints (with questions on; with it off they are not made), push, package installs, sending content to other services, and every other guard question; the loop's --max and its stall pause still end or pause the loop";
// M9-D: local actions that change the project or touch a deployment only after the user confirms (never silently).
export const APPROVAL_MIS = [
  [['start'], UNATTENDED, { when: '--unattended' }],
  [['approve', 'proposal'], 'mis approve proposal applies a self-improve change to process or skill files'],
  [['deploy', 'setup'], 'mis deploy setup --write saves the deploy configuration (commands that land-and-deploy will run)', { when: '--write' }],
  [['deploy', 'run'], 'mis deploy run --auto-revert merges and deploys, and if the health check fails it rolls back (the configured rollback command, or git revert of the merge and a redeploy)', { when: '--auto-revert', unless: '--dry-run' }],
  [['deploy', 'run'], 'mis deploy run merges and deploys (runs the configured deploy commands)', { unless: '--dry-run' }],
  [['canary'], 'mis canary loads your deployed site repeatedly in the browser'],
  [['redact', 'file'], 'mis redact file --apply rewrites the file with personal data and secrets replaced', { when: '--apply' }],
  [['ios', 'sync'], 'mis ios sync --apply overwrites the debug bridge files in this project', { when: '--apply' }],
  [['layout', 'write'], 'mis layout write writes .ai/ doc skeletons and marked sections in .ai/structure.md, the project AGENTS.md and CLAUDE.md'],
];
const hit = (mis) => ([prefix, , o = {}]) => prefix.every((w, i) => mis[i] === w) && (!o.when || mis.includes(o.when)) && (!o.unless || !mis.includes(o.unless));
function externalMis(mis, dir = '.', openai = undefined, env = []) {
  if (!mis) return allow;
  // M9 r2 N7: assignments in front of the command can change where data goes (a tunnel command, a proxy, another home)
  const envNote = env.length ? ` [env: ${list(env)}]` : '';
  const e = EXTERNAL_MIS.find(hit(mis));
  if (e) return ask(`${e[1]}${detail(mis, dir, openai, env)}${envNote} — data leaves this machine; needs your approval`);
  const l = APPROVAL_MIS.find(hit(mis));
  return l ? ask(`${l[1]}${detail(mis, dir, openai, env)}${envNote} — needs your approval`) : allow;
}

// The wrapper forms that pass the call's arguments on ($@, "$@", ${@}, $*, "$*", ${*}): the only expansions let through
const PARAM = /\$(?:[@*]|\{[@*]\})/g;
/** `set -- a b`, `set a b` or `sh -c '…' name a b` give the shell its own positional parameters, so "$@" in that command is
 *  not a wrapper's arguments; option forms (`set -e`, `set -euo pipefail`) do not. In zsh, argv is the positional parameters.
 *  The command starts at argv[k]: `builtin` passes an index, not a copy of the rest, which exhausted the heap when repeated
 *  (G19, run 20261120-1436-15e6); so many builtins still overflow the stack, a RangeError that classifyBash catches. */
function setsPositional({ argv, env = [] }, k = 0) {
  const cmd = argv[k];
  if ([cmd, ...env].some((w) => /^argv(\[[^\]]*\])?\+?=/.test(w ?? ''))) return true; // argv=(…), argv[1]=…, argv+=(…)
  if (cmd === 'builtin') return setsPositional({ argv }, k + 1);
  if (cmd === 'set') {
    for (let i = k + 1; i < argv.length; i++) {
      if (argv[i] === '--' || argv[i] === '-' || !/^[-+]/.test(argv[i])) return true;
      if (/^[-+]\w*o$/.test(argv[i])) i++; // -o / -euo take an option name
    }
    return false;
  }
  const c = /^(ba|z|da|k)?sh$/.test(cmd ?? '') ? argv.findIndex((w, i) => i > k && /^-[a-z]*c[a-z]*$/i.test(w)) : -1;
  // -c, the script and $0 come first; a word after them is $1, and so is a $0 word bash may split (`bash -c '…' $X`)
  return c >= 0 && (argv.length > c + 3 || /[\s$`{}*?[]/.test(argv[c + 2] ?? ''));
}
const holdsFlag = (w) => w.split(/\s+/).includes('--unattended'); // as one of the words bash may split it into
/** G10 fix B1, round 3 (fail closed): a subcommand word that still holds any expansion after the shell parser resolved what
 *  it can ($VAR, $(…), a backtick, braces, a glob, or whitespace that bash splits) hides which mis command runs and with what
 *  (an approval, an unattended start), so any mis command with one asks. Only the wrapper forms above pass. Round 6: so does
 *  an empty subcommand, which the parser makes of an array it cannot follow (`S=(approve); mis $S plan`; a parser limit left as a
 *  residual of run 20261126-1721-6473).
 *  In a run its ask carries the plan-approval marker (G21 (b), which reads the same condition). */
const unresolvable = (mis, positional) => { const w = mis?.[0] ?? ''; return (mis?.length > 0 && w === '') || /[$`{*?[\s]/.test(positional ? w : w.replace(PARAM, '')); };
function unresolvedSub(mis, positional, run) {
  if (!unresolvable(mis, positional)) return allow;
  const w = mis[0], empty = w === '';
  // N2: when the words may hold --unattended, the question also says what an unattended start would pre-approve
  const maybe = mis.some((x) => x === '' || holdsFlag(x) || /[$`{*?[]/.test(x));
  return marked(ask(`the mis subcommand ${empty ? '(an empty word, from an array assignment the guard cannot follow)' : show(w, 80)} cannot be resolved here; it could be an approval or an unattended start — needs your approval${maybe ? ` [if it is an unattended start: ${UNATTENDED}]` : ''}`), run);
}

/** G10 B4: what a first --input/--plan value stands for when a variable set earlier in the same command gives it: `$X` set by
 *  export, declare, typeset, readonly or local (the parser does not resolve those) or by a bare X=… (the parser resolves its $X but
 *  not ${X:+w}, which unexpanded reads: G12, run 20261126-1721-6473), or a word the parser resolved from X=…; null otherwise
 *  (`"$REQ"` from outside the command, a quoted "$(cat req.md)"). */
function sameCommandVars(commands) {
  const named = new Map(commands.flatMap(({ argv: [b, ...a], env = [] }) => (DECLARE.includes(b) ? a : b === ':' && !a.length ? env : []))
    .filter((w) => /^[A-Za-z_]\w*=/.test(w)).map((w) => [w.slice(0, w.indexOf('=')), w.slice(w.indexOf('=') + 1)]));
  const resolved = new Set(commands.flatMap(({ env = [] }) => env).map((e) => e.slice(e.indexOf('=') + 1)));
  return (w) => { const n = /^\$\{?(\w+)\}?$/.exec(w)?.[1]; return n !== undefined && named.has(n) ? named.get(n) : resolved.has(w) ? w : null; };
}

/**
 * G10 flag contract: a `mis start` that may pass --unattended where the guard cannot see it asks the same question. Like the
 * fail-closed rule for program names (misSub), a subcommand the guard cannot resolve counts as `start`. Asks for: an argument
 * outside the first --input/--plan value with an expansion the guard cannot resolve; a first --input/--plan value that can
 * become several words (an unquoted command substitution, "$@", $* or an array), or that comes from a variable set earlier in
 * the same command (export/declare/typeset/readonly/local X=…, or X=… which the parser resolved) holding --unattended or an
 * expansion; a word holding --unattended among whitespace-separated words; an empty word. Quoted values (`--input "$REQ"`,
 * `--input "$(cat req.md)"`) pass: the shell parser marks only unquoted substitutions `$(…)`.
 * Round 6, for the parser limits left as residuals of run 20261126-1721-6473: it reads `X=(…)` as a separator, splits `${X:-a b}` at
 * the space, leaves $IFS and ends "$( … )" at a `"` inside it, so a start whose command text mentions "unattended" asks too (the text
 * is the whole command, heredocs included: a request that only mentions the word asks as well).
 */
function hiddenUnattended(mis, fromVar, attended) {
  const unresolved = /[$`]/.test(mis?.[0] ?? '');
  if (mis?.[0] !== 'start' && !unresolved) return allow;
  // mis reads only the first --input and the first --plan (flag(); it refuses a repeated one): only their values are exempt
  const args = mis.slice(1), valueOf = (i) => (i > 0 ? ['--input', '--plan'].find((f) => args.indexOf(f) === i - 1) ?? null : null);
  const why = (w, i) => {
    if (w === '') return 'an empty word, which the parser makes of an array assignment it cannot follow';
    // the exact word with a literal `start` never gets here: the APPROVAL_MIS entry asked first
    if (w === '--unattended') return `its subcommand ${show(mis[0], 40)} is an expansion the guard cannot resolve`;
    if (holdsFlag(w)) return `${show(w, 80)} holds --unattended as a word bash may split off`;
    if (!valueOf(i)) return /[$`{}*?[]/.test(w) ? `${show(w, 80)} holds an expansion the guard cannot resolve` : null;
    if (/\$\(…\)|`…`|\$\{?[@*]|\[[@*]\]/.test(w)) return `the ${valueOf(i)} value ${show(w, 80)} can become several words (an unquoted command substitution, "$@", $* or an array), and mis reads only the first as the value`;
    const v = fromVar(w); // B4: a variable set earlier in this command, which bash splits into words when it is unquoted
    return v !== null && (holdsFlag(v) || /[$`]/.test(v)) ? `the ${valueOf(i)} value ${show(w, 80)} comes from a variable set in this command (${show(v, 80)}), which bash splits into words` : null;
  };
  // only a literal start: a wrapper body (`mis "$@"`) would otherwise ask for any command text that names the word
  const r = args.map(why).find(Boolean) ?? (mis[0] === 'start' && attended // /attended/i over the command text: also split spellings, --un$(printf attended)
    ? 'the command text mentions "attended" but the shell parser shows no exact --unattended word (an array, a ${…} default with a space, $IFS, a split spelling or a `"` inside "$( … )" can hide it)' : null);
  return r ? ask(`${UNATTENDED} [the guard cannot tell whether this mis start passes --unattended: ${r}] — needs your approval`) : allow;
}

const DEPLOY_STEPS = [['mergeCmd', 'merge'], ['deployCmd', 'deploy'], ['statusCmd', 'status'], ['ciCmd', 'CI'], ['rollbackCmd', 'rollback']];
const DEPLOY_FLAGS = { '--merge-cmd': 'mergeCmd', '--deploy-cmd': 'deployCmd', '--status-cmd': 'statusCmd', '--ci-cmd': 'ciCmd', '--rollback-cmd': 'rollbackCmd', '--health': 'healthUrl' };
const flagOf = (mis, f) => { const i = mis.findIndex((w) => w === f || w.startsWith(`${f}=`)); return i < 0 ? undefined : mis[i].startsWith(`${f}=`) ? mis[i].slice(f.length + 1) : mis[i + 1]; };
const deploySteps = (c) => DEPLOY_STEPS.filter(([k]) => c[k]).map(([k, n]) => `${n}: \`${show(c[k], 160)}\``).concat(c.healthUrl ? [`health check: ${show(c.healthUrl, 160)}`] : []).join('; ');

/** M9 fix1 D6: where the data goes and exactly what is sent or run, read from the same files mis will read. */
function detail(mis, dir, openai, env = []) { // openai: the MIS_OPENAI_BASE_URL the command text sets
  try {
    const [a, b] = mis;
    const envOf = (k) => env.find((e) => e.startsWith(`${k}=`))?.slice(k.length + 1);
    if (['telemetry', 'gbrain'].includes(a) && (envOf('MIS_STATE_HOME') !== undefined || envOf('HOME') !== undefined)) return ' [destination: read from the home set on the command line; not checked]';
    if (a === 'telemetry') {
      const ep = readJsonAt(join(homeDir(), 'config.json'))?.telemetry?.endpoint;
      return ep ? ` [destination: ${show(ep)}]` : ' [no endpoint configured: nothing would be sent]';
    }
    if (a === 'gbrain') {
      const g = readJsonAt(join(homeDir(), 'gbrain.json')) ?? {}, root = repoOf(dir);
      const fs = b === 'sync' ? (g.queue ?? []).map((x) => (typeof x === 'string' ? x : x.path))
        : b === 'ingest' && root ? ingestOf(root) : b === 'import' ? [resolve(dir, mis[2] ?? '.')] : [];
      const remote = ['restore', 'artifacts-init'].includes(b) ? mis[2] : g.artifactsRemote;
      return ` [git remote: ${remote ? show(remote) : 'none'}; gbrain engine: as configured in ~/.gbrain/config.json${['sync', 'ingest', 'import'].includes(b) ? `; files (${fs.length}): ${fs.length ? files(fs, root) : 'none'}` : ''}]`;
    }
    if (a === 'design') return ` [destination: ${show(openai ?? process.env.MIS_OPENAI_BASE_URL ?? 'https://api.openai.com')}]`;
    if (a === 'ask' && b) return ` [to: the ${show(b, 40)} CLI]`;
    if (a === 'pair-agent') return mis.includes('--local') ? ' [no tunnel: 127.0.0.1 only]' : ` [tunnel command: ${show(envOf('MIS_PAIR_TUNNEL_CMD') ?? process.env.MIS_PAIR_TUNNEL_CMD ?? 'ngrok http <port>')}]`;
    if (a === 'canary') {
      const url = mis.slice(1).find((w, i, xs) => /^https?:\/\//.test(w) && !['--pages', '--interval', '--checks', '--max-pages'].includes(xs[i - 1]));
      const pages = String(flagOf(mis, '--pages') ?? (mis.includes('--discover') ? '' : '/')).split(',').filter(Boolean);
      return url ? ` [targets: ${list(pages.map((p) => { try { return new URL(p, url).href; } catch { return p; } }))}${mis.includes('--discover') ? `, plus same-origin pages of ${show(url)} found in its sitemap and links` : ''}]` : '';
    }
    if (a === 'layout' && b === 'write') {
      // LAYOUT D1: the real targets, from the configured AI docs folder taken verbatim (layout.mjs imports this module, so the names are listed here)
      const ai = readJsonAt(inRepo(dir, '.make-it-ship.json'))?.layout?.docs?.ai ?? '.ai';
      return ` [files (created if missing; existing ones change only inside MIS markers): ${['index', 'product', 'structure', 'tech', 'conventions', 'decisions'].map((f) => show(`${ai}/${f}.md`, 160)).join(', ')}, AGENTS.md, CLAUDE.md]`;
    }
    if (a === 'deploy') {
      const c = { ...readJsonAt(inRepo(dir, '.make-it-ship', 'deploy.json')) }; // a copy: setup's flags change it
      if (b === 'setup') for (const [f, k] of Object.entries(DEPLOY_FLAGS)) { const v = flagOf(mis, f); if (v !== undefined) c[k] = v; }
      return ` [${b === 'setup' ? 'saves' : 'runs'}: ${deploySteps(c) || 'no commands configured'}]`;
    }
    if (a === 'approve' && b === 'proposal' && /^[\w.-]+$/.test(mis[2] ?? '')) {
      // M9 r2 N3: what git apply will really change, read from change.patch itself (proposal.json only claims it)
      const d = inRepo(dir, '.make-it-ship', 'self-improve', 'proposals', mis[2]), p = readJsonAt(d && join(d, 'proposal.json'));
      const claimed = p?.paths ? `; proposal.json claims: ${files(p.paths)}` : '';
      const x = d ? patchAt(join(d, 'change.patch'), repoOf(dir)) : null;
      if (!x) return ` [change.patch missing: nothing would be applied${claimed}]`;
      if (x.error) return ` [change.patch is not a valid patch (${show(x.error, 120)})${claimed}]`;
      const pin = flagOf(mis, '--sha'), differs = String(x.paths) !== String(p?.paths ?? '');
      const changed = p?.patchSha && p.patchSha !== x.sha ? ' — WARNING: change.patch CHANGED since it was proposed (mis will refuse it)' : '';
      const pinned = pin && !x.sha.startsWith(pin) ? ` — WARNING: --sha ${show(pin, 64)} differs from the patch (mis will refuse it)` : '';
      return ` [changes: ${files(x.paths)}${differs ? claimed : ''}; patch sha256 ${x.sha.slice(0, 12)}; preview: ${show(x.preview, 300)}${changed}${pinned}]`;
    }
  } catch { /* no detail: the registry reason still asks */ }
  return '';
}

/** M9 fix1 D1: mis subcommands that run a command stored in a file (evaluator, checks, deploy steps): classified like that Bash command. */
function storedCommands(mis, dir) {
  const [a, b] = mis;
  if (a === 'autoresearch' && b === 'eval' && /^[a-z0-9][a-z0-9-]*$/.test(mis[2] ?? '')) {
    const e = readJsonAt(inRepo(dir, '.make-it-ship', 'autoresearch', mis[2], 'evaluator.json'));
    return typeof e?.command === 'string' ? [['autoresearch evaluator', e.command]] : [];
  }
  // mis session create runs the quick checks in the new worktree as a baseline (unless --no-baseline)
  if (['check', 'bench', 'health'].includes(a) || (a === 'session' && b === 'create' && !mis.includes('--no-baseline'))) {
    const cfg = readJsonAt(inRepo(dir, '.make-it-ship.json')), checks = cfg?.checks ?? {};
    const names = a === 'health' ? Object.keys(checks).filter((n) => !n.startsWith('qa-')) : a === 'session' ? cfg?.required?.quick ?? Object.keys(checks) : [b];
    const q = (w) => `'${String(w).replace(/'/g, `'\\''`)}'`;
    return names.filter((n) => Object.hasOwn(checks, n) && Array.isArray(checks[n]?.argv)).map((n) => [`check "${n}"`, checks[n].argv.map(q).join(' ')]);
  }
  if (a === 'deploy' && b === 'run' && !mis.includes('--dry-run')) {
    const c = readJsonAt(inRepo(dir, '.make-it-ship', 'deploy.json')) ?? {};
    return DEPLOY_STEPS.filter(([k]) => typeof c[k] === 'string').map(([k, n]) => [`deploy ${n}`, c[k]]);
  }
  return [];
}
// mis subcommands that read stored commands or changes from the repository (storedCommands, approve proposal)
const READS_STORED = (m) => (m[0] === 'autoresearch' && m[1] === 'eval') || ['check', 'bench', 'health'].includes(m[0]) || (m[0] === 'session' && m[1] === 'create' && !m.includes('--no-baseline'))
  || (m[0] === 'deploy' && m[1] === 'run' && !m.includes('--dry-run')) || (m[0] === 'approve' && m[1] === 'proposal');
function storedMis(mis, ctx, dir, openai, env = [], lost = false) {
  if (!mis || (ctx.depth ?? 0) > 3) return allow; // past the nesting depth: no reading, no recursion (classifyBash asks)
  // M9 r2 N1: fail closed when the guard cannot read the files mis will read
  if (READS_STORED(mis) && (lost || env.some((e) => /^GIT_(DIR|WORK_TREE)=/.test(e)))) {
    const why = `mis ${mis.slice(0, 2).join(' ')} runs commands or changes stored in the repository, but the guard cannot tell which repository it will run in (cd to a variable or a missing dir, pushd, env -C, GIT_DIR); run it from that directory so the guard can show them`;
    const own = EXTERNAL_MIS.find(hit(mis)) ?? APPROVAL_MIS.find(hit(mis)); // its reason, without details read from the wrong dir
    return ask(`${own ? `${own[1]} [${why}]` : why}${env.length ? ` [env: ${list(env)}]` : ''} — needs your approval`);
  }
  // every step is checked, so a step that asks cannot hide a later one that denies (scan c); else the first that asks. A step
  // that throws, also outside its rules (in the shell parser), asks (fail closed) and hides no other step's deny (G18)
  const steps = storedCommands(mis, dir).map(([what, cmd]) => ({ what, cmd, r: attempt(() => classifyBash(cmd, { ...ctx, depth: (ctx.depth ?? 0) + 1 }, repoOf(dir) ?? dir)) })); // mis runs them at the root
  const s = steps.find((x) => x.r.decision === 'deny') ?? steps.find((x) => x.r.decision === 'ask');
  if (!s) return allow;
  const why = `mis ${mis[0]} runs the stored ${s.what} command \`${show(s.cmd)}\` — ${s.r.reason.replace(`${R}: `, '').replace(ALSO, '')}`;
  // a command that asks anyway (deploy run) keeps its own question, which lists every stored command
  const own = s.r.decision === 'ask' ? externalMis(mis, dir, openai, env) : allow;
  const r = own.decision === 'ask' ? ask(`${own.reason.replace(`${R}: `, '')} [${why}]`) : { decision: s.r.decision, reason: `${R}: ${why}` };
  return steps.some((x) => x.r.planApproval) ? also(r) : r; // G21: a step's marker, its note once at the end (never on a deny)
}

/** Text typed into a pane, classified as one line as before; a pane also ends a line at a carriage return as at Enter, and that
 *  reading counts only when it denies (G18) */
function typedLine(text, ctx, dir) {
  const r = classifyBash(text, ctx, dir);
  if (r.decision === 'deny' || !text.includes('\r')) return r;
  const cr = attempt(() => classifyBash(text.replace(/\r/g, '\n'), ctx, dir));
  return cr.decision === 'deny' ? cr : r;
}

/** M9-C: `mis tty start -- <cmd>` runs and `mis tty send <text>` types a command line: classify it as that Bash command. */
function misInner(mis, skill, ctx, dir) { // skill: the command text sets MIS_SKILL_TEST_CMD
  if (mis?.[0] === 'skill' && mis[1] === 'test' && skill) return ask('a custom skill-test agent command (MIS_SKILL_TEST_CMD) may send the skill and scenarios to another service — needs your approval');
  const q = (w) => `'${String(w).replace(/'/g, `'\\''`)}'`;
  // M9-D: commands that mis runs for you later are classified like the same Bash command now.
  const inline = (f) => { const i = (mis ?? []).findIndex((w) => w === f || w.startsWith(`${f}=`)); return i < 0 ? null : mis[i].startsWith(`${f}=`) ? mis[i].slice(f.length + 1) : mis[i + 1] ?? null; };
  // mis wait auto types --text into the limit-stopped panes: in a shell pane that text runs as a command (a carriage return ends a
  // line like Enter, as for tty send). Both it and the command after -- are checked (G18).
  if (['wait', 'detach'].includes(mis?.[0])) {
    return pick([() => (mis[0] === 'wait' && mis[1] === 'auto' && inline('--text') ? typedLine(inline('--text'), ctx, dir) : allow),
      () => (mis.includes('--') ? classifyBash(mis.slice(mis.indexOf('--') + 1).map(q).join(' '), ctx, dir) : allow)]);
  }
  const later = mis?.[0] === 'self-improve' && mis[1] === 'tournament' ? inline('--bench') : mis?.[0] === 'autoresearch' && mis[1] === 'init' ? inline('--eval') : null;
  if (later) return classifyBash(later, ctx, dir);
  if (mis?.[0] !== 'tty') return allow;
  if (mis[1] === 'start' && mis.includes('--')) return classifyBash(mis.slice(mis.indexOf('--') + 1).map(q).join(' '), ctx, dir);
  if (mis[1] === 'send') return typedLine(mis.slice(3).filter((w) => w !== '--no-enter').join(' '), ctx, dir);
  if (mis[1] === 'keys') return ttyKeys(mis.slice(3), ctx, dir);
  return allow;
}

// tmux send-keys types a word that is not a key name literally, so `keys` is classified as the text it types (M9 r1 D2).
const TMUX_KEY = /^(?:(?:[CMS]-)+(?:.|[A-Z]\w*)|\^.|Enter|Escape|Tab|BTab|Space|BSpace|Up|Down|Left|Right|Home|End|PageUp|PgUp|PPage|PageDown|PgDn|NPage|Insert|IC|Delete|DC|F\d{1,2}|KP\w+)$/;
const NEWLINE_KEY = /^(?:Enter|KPEnter|C-[mj]|\^[MJ])$/;
// A word tmux may take as a send-keys option (flags c:FHKlMN:Rt:X); `-1` is not one. tmux may permute options, so any such
// word before the first `--` asks. A leading `--` is always consumed; a later one is consumed by a permuting getopt but
// typed by tmux's own parser, so the text is classified both ways and the stricter decision wins.
const TMUX_OPTION = /^-[FHKlMRX]*(?:[FHKlMRX]|[cNt].*)$/;
// -H: tmux reads each key as strtol(key, 16) (blanks, a sign, 0x and leading zeros pass); a key it cannot read whole as 0..255 types nothing
const hexKey = (k) => { const m = /^\s*([+-]?)(?:0x)?([0-9a-f]+)$/i.exec(k), n = m ? parseInt(m[1] + m[2], 16) : NaN; return n >= 0 && n <= 255 ? String.fromCharCode(n) : ''; };
function ttyKeys(words, ctx, dir) {
  const dd = words.indexOf('--'), end = dd < 0 ? words.length : dd;
  const option = words.slice(0, end).some((k) => TMUX_OPTION.test(k)) ? ask('mis tty keys passes words starting with "-" to tmux as options (hex input, another pane) — needs your approval') : allow;
  // Other key names (C-c, Up, ...) type nothing; text on both sides of them is joined, which can only make this stricter.
  const typed = (ks) => () => typedLine(ks.map((k) => (k === 'Space' ? ' ' : NEWLINE_KEY.test(k) ? '\n' : TMUX_KEY.test(k) ? '' : k)).join(''), ctx, dir);
  const without = dd < 0 ? words : [...words.slice(0, dd), ...words.slice(dd + 1)];
  // G18: the option ask hides no deny in the typed text, also as tmux types it when it takes the option words (and the value
  // after -c, -N or -t) as options, and with -H, which types each key as the character of its hex code
  const keys = without.filter((k, i) => i >= end || !(TMUX_OPTION.test(k) || /^-[FHKlMRX]*[cNt]$/.test(without[i - 1] ?? '')));
  const hex = words.slice(0, end).some((k) => TMUX_OPTION.test(k) && /^-[FHKlMRX]*H/.test(k)) ? [typed(keys.map(hexKey))] : [];
  return pick([() => option, ...(dd > 0 ? [typed(words)] : []), typed(without), ...(option === allow ? [] : [typed(keys)]), ...hex]);
}

// M9-A: mis subcommands that change files outside this repository (~/.claude settings and CLAUDE.md, MCP config,
// the installed plugin, ~/.make-it-ship) always ask, with or without a run. Their default (dry) forms only print.
function outsideRepoMis(m) {
  if (!m) return allow;
  const [sub, a] = m, has = (f) => m.includes(f);
  const why = (sub === 'setup' && !['team', 'guard', 'questions', 'plan-approval'].includes(a) && (has('--write') || has('--apply'))) ? 'mis setup --write edits ~/.claude/settings.json and ~/.claude/CLAUDE.md (review the diff from `mis setup` first)'
    : (sub === 'doctor' && has('--fix')) ? 'mis doctor --fix repairs ~/.claude/settings.json and Make It Ship state'
    : (sub === 'mcp-setup' && a === 'add' && has('--write')) ? 'mis mcp-setup add --write registers an MCP server in your Claude Code config'
    : (sub === 'upgrade' && has('--yes')) ? 'mis upgrade --yes updates the installed plugin'
    : (sub === 'uninstall' && has('--yes')) ? 'mis uninstall --yes deletes Make It Ship state and settings entries (see `mis uninstall` for the list)'
    : null;
  return why ? ask(`${why} — changes files outside this repository; needs your approval`) : allow;
}

// M9 r1 D1/D8/D9/D10/D13: lasting changes outside this repository that a wrapper's ask alone would not catch.
// Keys of `mis config` that neither run a command nor contact a URL (commands-setup.mjs CONFIG_KEYS without `sensitive`;
// a test keeps the two equal). Any other key, including an unknown or variable one, asks.
export const NON_SENSITIVE_CONFIG = ['style.default', 'keywords.disabled', 'subagentMatcher', 'statusLine.preset', 'statusLine.add', 'statusLine.remove', 'statusLine.items', 'update.check', 'maintenance.retainDays',
  'telemetry.enabled', 'simplifier.enabled', 'simplifier.maxFiles', 'loop.max', 'loop.stallLimit', 'proactive', 'memory.observe', 'memory.importClaudeMem', 'memory.context', 'memory.contextObservations', 'memory.contextMaxChars',
  'questions', 'planApproval']; // G21, G41: switching them off asks through their own rule in lastingChange
// No prototype, so only own keys are looked up (G19, run 20261120-1436-15e6): `claude toString add` threw there
const CLAUDE_CHANGES = { __proto__: null, mcp: ['add', 'add-json', 'add-from-claude-desktop', 'remove', 'reset-project-choices'], plugin: ['install', 'i', 'uninstall', 'remove', 'update', 'enable', 'disable'],
  'plugin marketplace': ['add', 'remove', 'rm', 'update'], config: ['set', 'add', 'remove'] };
// --settings (a file or JSON) can set permissions.defaultMode: any --settings on launch asks (M9 r2 D3)
const BYPASS = (m) => m.some((w, i) => /^--(?:allow-)?dangerously-skip-permissions(?:=|$)|^--permission-mode=bypassPermissions$|^--settings(?:=|$)/.test(w)
  || (w === '--permission-mode' && m[i + 1] === 'bypassPermissions'));
/** argv after the `claude` program: direct, or run from the package by npx/bunx/pnpm dlx/yarn dlx/npm exec; else null. */
function claudeArgs(ws) {
  if (ws[0] === 'claude') return ws.slice(1);
  if (!['npx', 'bunx', 'pnpm', 'yarn', 'npm'].includes(ws[0])) return null;
  const k = ws.findIndex((w) => /^@anthropic-ai\/claude-code(?:@[^/]*)?$/.test(w));
  if (k < 0) return null;
  const rest = ws.slice(k + 1);
  if (rest[0] === '--') rest.shift();
  if (rest[0] === 'claude') rest.shift(); // npx -p @anthropic-ai/claude-code claude …
  return rest;
}
const expandHome = (p) => p.replace(/^~(?=\/|$)/, homedir()).replace(/^\$\{?HOME\}?(?=\/|$)/, homedir());
const under = (p, d) => (p + sep).startsWith(d + sep);

/** Why writing `abs` is a lasting change to Claude Code or Make It Ship configuration, or null. */
// shortcut: paths compare case-insensitively everywhere (macOS APFS default), so a case-sensitive volume over-asks for
// odd-case names like ~/.claude/Settings.json; detect the volume's case rule if that ever matters.
const lc = (p) => p.toLowerCase();
const CLAUDE_MD = /^claude(?:\.local)?\.md$/;
// run L r4 §2 (c) (run 20261203-2004-2df0): git runs what a .git directory's config and config.worktree name (core.fsmonitor at each
// index read, filters, textconv and merge drivers) and its hooks, anywhere in it (worktrees/<name>/, modules/<name>/): config files, the
// hooks folder and what is under it. Tried once, from the first .git/ segment, so a word of 48,000 .git/ stays linear (Q13); the reason
// ends in GIT_RUNS, which lastingChange reads to name git configuration, not a change outside this repository
const GIT_CONFIG = fromFirst(/(?:^|\/)\.git\//, /^\/?\.git\/(?:[^]*\/)?(?:config(?:\.worktree)?$|hooks(?:\/|$))/), GIT_RUNS = ': git runs the commands it names';
function protectedFile(abs, repoRoot) {
  const home = lc(homedir()), mh = lc(homeDir()), cds = [...new Set([claudeDir(), join(homedir(), '.claude')].flatMap((c) => [lc(c), lc(real(c))]))];
  for (const shown of new Set([abs, real(abs)])) {
    const p = lc(shown), name = basename(p), d = dirname(p);
    if (cds.includes(d) && (/^settings.*\.json$/.test(name) || name === 'claude.md')) return `${shown} is your Claude Code configuration (used by every session)`;
    // skills, agents, commands and rules are instructions in every session; hooks scripts run in every session
    if (cds.some((c) => ['skills', 'agents', 'commands', 'rules', 'hooks'].some((x) => under(p, join(c, x))))) return `${shown} is in your Claude Code configuration (skills, agents, commands, rules or hooks used by every session)`;
    if (p === join(home, '.claude.json') || cds.some((c) => p === join(c, '.claude.json'))) return `${shown} holds your Claude Code MCP servers and project settings`;
    if (basename(d) === '.claude' && /^settings.*\.json$/.test(name)) return `${shown} is Claude Code settings (permissions and hooks that run commands)`;
    if (CLAUDE_MD.test(name) && !under(p, lc(real(repoRoot)))) return `${shown} is a ${basename(shown)} outside this repository (instructions for other sessions)`;
    // G13: the home itself too, since moving or removing it takes config.json and the guard setting with it
    if (p === mh || p === join(mh, 'config.json') || under(p, join(mh, 'skills')) || p === join(mh, 'trusted-repos.json')) return `${shown} is Make It Ship user configuration (applies to every repository)`;
    if (GIT_CONFIG.test(p)) return `${shown} is a repository's git configuration or a hook${GIT_RUNS}`;
  }
  return null;
}

// M9 r2 D4: MCP tools that may write a file, by a verb in the name (`set`/`put` only as a word: not settings, input).
const MCP_WRITER = (name) => /write|edit|create|update|patch|insert|move|copy|rename|replace|delete|remove|append|save|upload/i.test(name)
  || /(?:^|[_\-.])(?:set|put)(?=$|[_\-.]|[A-Z0-9])|(?:^|[_\-.])(?:Set|Put)/.test(name);
/** Path-like strings anywhere in an MCP tool input (nested objects/arrays, bounded); `file:` URLs become paths. */
function mcpPathsDeep(input, keys = /path|file|dest|target|uri|url/i) {
  const out = [];
  let budget = 500;
  const walk = (v, keyed, depth) => {
    if (--budget < 0 || depth > 6) return;
    if (typeof v === 'string') {
      if (!keyed) return;
      if (/^file:/i.test(v)) { try { out.push(fileURLToPath(v)); } catch { /* not a local file URL */ } } else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) out.push(v);
    } else if (Array.isArray(v)) for (const x of v) walk(x, keyed, depth + 1);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, keys.test(k), depth + 1);
  };
  walk(input, false, 0);
  return out;
}

/** Files a shell command writes, moves or deletes (redirects, tee, cp/mv/ln/install/rsync destinations, sed/perl -i, dd of=, rm). */
function shellTargets(ws, redirects, dir) {
  const [n, ...rest] = ws, args = rest.filter((w) => !w.startsWith('-'));
  const t = [...redirects];
  const ti = rest.findIndex((w) => w === '-t' || w.startsWith('--target-directory'));
  // a copy or move into a directory writes dest/<basename of each source>
  const intoDir = (dest, srcs) => {
    let isDir = dest.endsWith('/');
    try { isDir ||= dir !== null && statSync(resolve(dir, expandHome(dest))).isDirectory(); } catch { /* not there: a file name */ } // dir null: no reads (denyScan)
    return isDir ? srcs.map((a) => join(dest, basename(a))) : [];
  };
  const valueOf = (short, long) => rest.flatMap((w, i) => (new RegExp(`^-[a-zA-Z]*${short}$`).test(w) ? [rest[i + 1]] : w === long ? [rest[i + 1]] : w.startsWith(`${long}=`) ? [w.slice(long.length + 1)] : []));
  if (n === 'tee' || n === 'mv' || n === 'rm' || n === 'truncate') t.push(...args, ...(n === 'mv' && args.length > 1 ? intoDir(args.at(-1), args.slice(0, -1)) : []));
  else if (['cp', 'install', 'ln', 'rsync', 'scp'].includes(n)) {
    if (ti >= 0) { const dirArg = rest[ti].includes('=') ? rest[ti].split('=')[1] : rest[ti + 1]; t.push(dirArg, ...args.filter((a) => a !== dirArg).map((a) => join(dirArg, basename(a)))); }
    else if (args.length) t.push(args.at(-1), ...intoDir(args.at(-1), args.slice(0, -1)));
  } else if ((n === 'sed' || n === 'perl') && rest.some((w) => /^-[a-zA-Z]*i|^--in-place/.test(w))) t.push(...args);
  else if (n === 'dd') t.push(...rest.filter((w) => w.startsWith('of=')).map((w) => w.slice(3)));
  else if (n === 'curl') t.push(...valueOf('o', '--output'));
  else if (n === 'wget') t.push(...valueOf('O', '--output-document'));
  else if (n === 'patch') t.push(...args);
  return t.filter(Boolean);
}

/** Run L Q21 (run 20261203-2004-2df0): the write destinations the .git rule judges: shellTargets' (dir null: no file-system reads)
 *  without rm's and truncate's arguments, mv's sources (mv is read as cp), sed's script (its -e, -f, --expression or --file value, else
 *  its first word: an empty one is BSD's -i '' suffix), perl's -e values and rsync's patterns and lists (--exclude .git src/ dst/) */
function gitTargets(ws, outs, dir) {
  const [n, ...rest] = ws;
  if (n === 'rm' || n === 'truncate') return outs;
  const value = { __proto__: null, sed: /^-[nrsuzEa]*[ef]$|^--(?:expression|file)$/, perl: /^-[acnpsStTuUvwWXl]*[eE]$/, rsync: /^(?:-f|--(?:exclude|include|filter|exclude-from|include-from|files-from))$/ }[n];
  const drop = new Set(value ? rest.flatMap((w, i) => (value.test(w) ? [i + 1] : [])) : []);
  if (n === 'sed' && !rest.some((w) => /^-[nrsuzEa]*[ef]|^--(?:expression|file)(?:=|$)/.test(w))) drop.add(rest.findIndex((w) => w && !w.startsWith('-')));
  return shellTargets([n === 'mv' ? 'cp' : n, ...rest.filter((_, i) => !drop.has(i))], outs, dir);
}
/** Run L Q21: a write whose destination is named .git, an input redirect's target (inputs, shell.mjs) not counting */
function gitFile(ws, redirects, inputs = [], dir) {
  let j = 0; // inputs is a subsequence of redirects, so one pass drops each input target once (tr a b < x > x still writes x)
  const outs = redirects.filter((t) => (t === inputs[j] ? (j++, false) : true));
  return gitTargets(ws, outs, dir).some(gitName) ? deny(GIT_FILE) : allow;
}

// run L r4 §2 (c) (run 20261203-2004-2df0): keys, in any letter case, whose value git runs or reads as more configuration: at each index
// read (fsmonitor, filters), at a commit or checkout (hooks), in a diff (textconv and diff drivers) or merge (merge drivers), or an include
const GIT_RUN_KEY = /^(?:core\.(?:fsmonitor|hookspath)|filter\..+|diff\.(?:external|.+\.(?:textconv|command))|merge\..+\.driver|include\.path|includeif\..+\.path)$/;
/** The key a git config command sets to a value (the old form, set, --add, --replace-all, any scope or --file) when it is one of these:
 *  such a key followed by another word, so that option values (--file f, --type t) need no list; null for a read or unset form */
function gitConfigKey(ws) {
  const g = gitSub(ws);
  if (g?.sub !== 'config') return null;
  const words = g.rest.filter((w) => !w.startsWith('-'));
  if (['get', 'list', 'unset', 'rename-section', 'remove-section', 'edit'].includes(words[0]) || g.rest.some((w) => /^(?:--(?:get(?:-[\w-]+)?|list|unset(?:-all)?|rename-section|remove-section|edit)|-[le])$/.test(w))) return null;
  return words.find((w, i) => i + 1 < words.length && GIT_RUN_KEY.test(lc(w))) ?? null;
}

function lastingChange(ws, m, xargs, redirects, dir, ctx) {
  // G21 (interview Q3), like the guard rule below: any planApproval value but the exact word on asks (mis setup plan-approval alone
  // only prints it), in a run with the plan-approval marker, so that with the guard off the one default question is not switched off unseen.
  // G41 (run 20261202-0757-da3c): the setting is questions now (off by default), and the old names write it, so all of them ask this
  if (m && ((m[0] === 'config' && m[1] === 'set' && ['questions', 'planApproval'].includes(m[2]) && m[3] !== 'on') || (m[0] === 'setup' && ['questions', 'plan-approval'].includes(m[1]) && m[2] !== undefined && m[2] !== 'on'))) {
    return marked(ask('this turns questions off: the agent would then take the recommended default where it would ask, and mis approve plan would run with no question — needs your approval'), ctx.activeRun);
  }
  const why = (() => {
    if (m) {
      const [sub, a] = m, has = (f) => m.includes(f);
      if (xargs) return 'mis.mjs run through xargs takes its subcommand from input the guard cannot see';
      // G13: any guard value but the exact word on asks (mis setup guard alone only prints it): once it is off, no later question reaches you
      if ((sub === 'config' && a === 'set' && m[2] === 'guard' && m[3] !== 'on') || (sub === 'setup' && a === 'guard' && m[2] !== undefined && m[2] !== 'on')) return 'this turns the guard off (any value but on does): from then on nothing asks before risky actions, only the denies stay';
      if (sub === 'config' && a === 'set' && m[2] !== 'guard' && !NON_SENSITIVE_CONFIG.includes(m[2])) return `mis config set ${m[2] ?? ''} stores a command or URL that Make It Ship runs or contacts later (or a key the guard cannot check)`;
      if (sub === 'telemetry' && a === 'endpoint' && m[2] !== undefined) return 'mis telemetry endpoint sets the URL that usage events are uploaded to';
      if (sub === 'skill' && ['add', 'edit'].includes(a) && (has('--scope=user') || m.some((w, i) => w === '--scope' && m[i + 1] === 'user'))) return 'a user-scope skill is offered in every repository\'s prompts as an instruction to follow';
      if (sub === 'skill' && a === 'trust' && !has('--remove')) return 'mis skill trust lets this repository\'s .make-it-ship/skills be followed as instructions';
      if (sub === 'launch' && BYPASS(m)) return 'mis launch starts Claude Code without permission prompts in a detached tmux session nobody watches';
    }
    const cl = claudeArgs(ws);
    // global flags may come first and some take an optional value (--debug [filter]): look for the subcommand anywhere
    for (let i = 0; cl && i < cl.length; i++) {
      const key = cl[i] === 'plugin' && cl[i + 1] === 'marketplace' ? 'plugin marketplace' : cl[i];
      const verb = key === 'plugin marketplace' ? cl[i + 2] : cl[i + 1];
      if (CLAUDE_CHANGES[key]?.includes(verb)) return `claude ${key} ${verb} changes your Claude Code configuration for every session`;
    }
    const key = gitConfigKey(ws);
    if (key) return `git config sets ${show(key, 80)}${GIT_RUNS}`;
    for (const p of shellTargets(ws, redirects ?? [], dir)) { const w = protectedFile(resolve(dir, expandHome(p)), ctx.sessionRoot ?? ctx.repoRoot); if (w) return w; }
    return null;
  })();
  // run L r4 §2 (c): git configuration (the repository's, or yours with git config --global) and hooks are no change outside this repository
  const r = why ? ask(`${why} — a lasting change ${why.endsWith(GIT_RUNS) ? 'to git configuration or hooks' : 'outside this repository'}; needs your approval`) : allow;
  // G21, G41: a key the guard cannot read ($K) may be questions or planApproval: in a run its ask (a key the guard cannot check) carries the marker
  return marked(r, ctx.activeRun && r.decision === 'ask' && m?.[0] === 'config' && m[1] === 'set' && /[$`{*?[\s]/.test(m[2] ?? ''));
}

function otherModelTeam(mis, team) { // team: the command text sets MIS_TEAM_WORKER_CMD
  if (mis?.[0] !== 'team' || mis[1] !== 'start') return allow;
  const w = mis.find((a, i) => a.startsWith('--worker=') || mis[i - 1] === '--worker');
  if ((w && !/^(--worker=)?claude$/.test(w)) || team) {
    return ask('team workers on another model (codex/gemini or a custom worker command) send repository content to an external model service — needs your approval');
  }
  return allow;
}

function isOtherModel(ws) {
  if (ws[0] === 'codex' || ws[0] === 'gemini') return !ws.slice(1).every((w) => ['--version', '-V', '--help', '-h'].includes(w));
  return ws[0] === 'omc' && ws[1] === 'ask';
}

const PM_VALUE_FLAGS = ['--prefix', '-C', '--dir', '--filter', '-F', '--cwd', '-w', '--workspace', '--global-folder', '--registry', '--cache'];
function isInstall(argv) {
  const ws = [argv[0]];
  for (let k = 1; k < argv.length; k++) {
    if (argv[k].startsWith('-') && ws.length === 1 && ['npm', 'pnpm', 'yarn', 'pip', 'pip3'].includes(argv[0])) { if (PM_VALUE_FLAGS.includes(argv[k])) k++; continue; }
    ws.push(argv[k]);
  }
  const [a, b] = ws;
  if (['npm', 'pnpm'].includes(a) && ['i', 'install', 'add'].includes(b)) return true;
  if (a === 'yarn' && b === 'add') return true;
  if (/^pip3?$/.test(a) && b === 'install') return true;
  if (/^python3?$/.test(a) && b === '-m' && /^pip3?$/.test(ws[2]) && ws[3] === 'install') return true;
  if (a === 'brew' && b === 'install') return true;
  if (a === 'cargo' && b === 'add') return true;
  return false;
}

/** Minimal glob: `**` any depth, `*` within a segment, `?` one char. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += glob[i + 2] === '/' ? 2 : 1; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/**
 * @param input PreToolUse hook input {tool_name, tool_input, cwd}
 * @param ctx {repoRoot, activeRun, currentBranch, plannedFiles?: string[]|null, freezeDir?: string|null, debugScope?: string[]|null, sessionRoot?: string}
 * @returns {{decision:'allow'|'ask'|'deny', reason?:string}}
 */
export function classify(input, ctx) {
  roots = new Map();
  caught = [];
  work = { left: WORK_BUDGET }; level = 0; limits = new Set(); hits = 0; skipped = new Map(); reads = new Map(); patches = new Map(); browsers = new Map(); ingests = new Map(); envVars = { ...process.env };
  const tool = input.tool_name ?? '';
  const ti = input.tool_input ?? {};
  const cwd = input.cwd ?? ctx.repoRoot;
  if (tool === 'Bash') return classifyBash(String(ti.command ?? ''), ctx, cwd);
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const p = ti.file_path ?? ti.notebook_path;
    if (!p) return allow;
    // as Claude Code's file tools read it (toolPath): $HOME/x is a literal path under cwd (G13: ~/.make-it-ship/config.json is the protected file)
    const abs = toolPath(p, cwd);
    if (STATE_PATH.test(abs) || STATE_PATH.test(realish(abs))) return deny('run state is written only by mis.mjs'); // also through a link to .git
    if (gitName(abs) || gitName(realish(abs))) return deny(GIT_FILE); // run L Q21: also through a link to a path named .git
    if (ctx.freezeDir && outsideFreeze(abs, ctx.freezeDir)) return deny(`edits are frozen to ${ctx.freezeDir} (run mis unfreeze to lift)`);
    if (isStored(abs)) return storedWrite(abs, ti.content ?? ti.new_string ?? ti.edits?.map((e) => e.new_string).join(' | ') ?? ti.new_source);
    if (ctx.debugScope?.length && outsideScope(abs, ctx.debugScope)) return ask(`${abs} is outside the debug scope (${ctx.debugScope.join(', ')}); a fix outside the hypothesis widens the change (mis debug scope --clear to lift)`);
    const pf = protectedFile(abs, ctx.sessionRoot ?? ctx.repoRoot); // the target's own repo would always contain it
    if (pf) return ask(`${pf} — a lasting configuration change; needs your approval`);
    if (!ctx.activeRun) return allow;
    if (abs.endsWith(sep + CONFIG)) return ask('changing .make-it-ship.json invalidates existing evidence');
    const inRepo = (abs + sep).startsWith(ctx.repoRoot + sep);
    if (inRepo && ctx.plannedFiles?.length) {
      const rel = abs.slice(ctx.repoRoot.length + 1);
      // G11: plans and specs (tree-hash INPUT_DIRS) are not asked about. By real path under the real root, so a link in them
      // (or plans/ itself as a link) cannot widen this; what mis writes in docs/make-it-ship itself (reports, ledgers) still asks.
      if (!outsideScope(abs, INPUT_DIRS.map((d) => join(realish(ctx.repoRoot), d)))) return allow;
      if (!ctx.plannedFiles.some((g) => globToRegExp(g).test(rel))) return ask(`${rel} is outside the approved plan's files; editing it widens the scope`);
    }
    return allow;
  }
  // the plugin's own tools write files only as these rewriters (code.mjs): lsp_code_action_resolve always, the others with apply
  const own = tool.startsWith(OWN_MCP) ? tool.slice(OWN_MCP.length) : null;
  const ownWrites = own === 'lsp_code_action_resolve' || (FILE_WRITERS.includes(own) && ti.apply === true);
  const writer = tool.startsWith('mcp__') && MCP_WRITER(tool.split('__').slice(2).join('__'));
  const deep = writer || ownWrites ? mcpPathsDeep(ti) : [];
  // G13 (plan-critic M1): writes into run state are denied like Write and Edit, with or without a run and before any ask (with
  // the guard off an ask passes unseen); an own tool only when it writes, so a rewriter's dry run passes. A move's or copy's source
  // counts here (moving the run state away destroys it), not for the protected-file asks below (a source is only read there)
  const moved = writer || ownWrites ? mcpPathsDeep(ti, /path|file|dest|target|uri|url|source|src|from/i) : [];
  if ((own === null ? writer : ownWrites) && moved.some((p) => STATE_DIR.test(resolve(cwd, p)) || STATE_DIR.test(realish(resolve(cwd, p))))) return deny('run state is written only by mis.mjs');
  // run L Q21 (run 20261203-2004-2df0): nor a file named .git, by the paths it writes (a move's or copy's source is only read)
  if ((own === null ? writer : ownWrites) && deep.some((p) => gitName(resolve(cwd, p)) || gitName(realish(resolve(cwd, p))))) return deny(GIT_FILE);
  // freeze (a deny) before the protected-file and stored-file asks, as for Write and Edit (final review 1B, scan a): the own
  // rewriters ast_grep_replace and lsp_rename are MCP writers too
  if (ownWrites && ctx.freezeDir) {
    const paths = own === 'ast_grep_replace' ? [].concat(ti.paths ?? []) : [];
    // a leading ~ or $HOME both ways (fail closed): ast-grep takes it literally (under cwd), the protected-file check as the home directory
    const outside = (p) => outsideFreeze(resolve(cwd, p), ctx.freezeDir);
    if (!paths.length || paths.some((p) => outside(p) || outside(expandHome(p)))) return deny(`edits are frozen to ${ctx.freezeDir} (run mis unfreeze to lift)`);
  }
  if (writer) {
    for (const p of deep) { const pf = protectedFile(resolve(cwd, expandHome(p)), ctx.sessionRoot ?? ctx.repoRoot); if (pf) return ask(`${pf} — a lasting configuration change (${tool}); needs your approval`); }
  }
  if (tool.startsWith(OWN_MCP)) {
    if (!ownWrites) return allow;
    const stored = mcpPaths(ti).map((p) => resolve(cwd, p)).find(isStored);
    if (stored) return storedWrite(stored);
    return ctx.activeRun ? ask(`${own} rewrites files outside the plan's per-file check; confirm the change`) : allow;
  }
  if (tool.startsWith('mcp__')) {
    const name = tool.split('__').slice(2).join('__');
    const stored = !READ_MCP.test(name) || MCP_WRITE.test(name) ? mcpPaths(ti).map((p) => resolve(cwd, p)).find(isStored) : null;
    if (stored) return storedWrite(stored, ti.content ?? ti.edits?.map((e) => e.newText ?? e.new_string).join(' | '));
    if (ctx.activeRun && MCP_WRITE.test(name)) return ask(`external write via MCP (${tool}) needs your approval`);
  }
  return allow;
}
