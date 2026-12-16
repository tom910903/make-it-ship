// Guard policy: pure classification of a PreToolUse call.
// Threat model: careless/habitual mistakes, not an adversarial model (obfuscation is out of scope).
import { resolve, sep, dirname, basename, join, isAbsolute, normalize as normalPath } from 'node:path';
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
// r10b: a form both run-state patterns match, for a path that may be the run state once PATHS is spent
const STATE_FORM = '/.git/make-it-ship/runs/';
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
// to the common directory with the config, hooks and run state, so it is refused the same (git worktree add writes its own). qN2 (run
// 20261207-1645-6974): Before, the message said "a file" for a folder too and not what to do; now it says both
// O3 (run 20261211-1105-e734): the rule holds wherever the file is (in this repository, outside it, below any folder the command names), since the
// pointer works from any place git or mis meets it; it is never limited to the repository's own tree
const GIT_FILE = "writing a file or folder named .git or commondir is not allowed: it points git and mis at another git directory, so mis would write that repository's run state; if you meant it, run it yourself";
const gitName = (p) => ['.git', 'commondir'].includes(basename(p).toLowerCase());
// O2 and sm3 (run 20261207-1645-6974): git reads commondir only as a file, so a folder named commondir points nowhere (classify() only)
const commondir = (p) => basename(p).toLowerCase() === 'commondir';
const MCP_WRITE = /create|update|delete|send|push|merge|upload|transition|edit|write/i;
const CONFIG = '.make-it-ship.json';
// The plugin's own MCP server (M7): its memory/state/wiki writes are local, not external; file rewriters are checked.
const OWN_MCP = 'mcp__plugin_make-it-ship_mis__';
const FILE_WRITERS = ['ast_grep_replace', 'lsp_rename', 'lsp_code_action_resolve'];

/** Real path of a possibly not-yet-existing file: resolve symlinks of the nearest existing ancestor (through real: realpathSync, or
 *  realpathSync.native for the case the volume keeps). */
export function realish(abs, depth = 0, real = realpathSync) {
  let base = abs, rest = '';
  while (!existsSync(base) && dirname(base) !== base) {
    // a dangling symlink still decides where a write lands
    try { if (depth < 8 && lstatSync(base).isSymbolicLink()) return realish(join(resolve(dirname(base), readlinkSync(base)), rest), depth + 1, real); } catch { /* not a link */ }
    rest = rest ? join(basename(base), rest) : basename(base); base = dirname(base);
  }
  try { return rest ? join(real(base), rest) : real(base); } catch { return abs; }
}
// L8 r2 (run 20261207-1645-6974, review round 2): Before, the written path and the frozen folder or debug-scope entry were compared in the
// case they were written in (realpathSync keeps it), so in a session whose cwd names the repository in another case (macOS) a write inside
// the freeze was denied and one inside the debug scope asked; now both sides are compared in the case the volume keeps (realpathSync.native)
const kept = (p) => realish(p, 0, realpathSync.native);
// L8 r2 (the session): the frozen folder and a debug-scope entry are real paths from when they were set (realpathSync), so only their case
// follows the volume: a link made in their place later is not followed (a write through it lands outside the folder set, and stays outside)
// L8 r5 (run 20261207-1645-6974, review round 5): Before, only case set the two sides apart, so a folder whose name the disk keeps in another
// Unicode normalization (NFD on disk, NFC typed; macOS opens either) denied every write inside it; now both sides are compared in NFC too
const nfc = (p) => p.normalize('NFC');
const keptStored = (p) => { const k = kept(p); return nfc(k).toLowerCase() === nfc(p).toLowerCase() ? k : p; };
const outsideFreeze = (abs, dir) => !(nfc(kept(abs)) + sep).startsWith(nfc(keptStored(dir)) + sep);
// M9-F8 debug scope: entries are real paths of files or directories, in the case the volume keeps (kept), as the written path is compared.
const outsideScope = (abs, paths) => { const r = nfc(kept(abs)); return !paths.map(nfc).some((p) => r === p || (r + sep).startsWith(p + sep)); };
/** The file a Claude Code file tool writes for path p: trimmed, then only a leading ~ is the home directory, against cwd (its
 *  expandPath, 2.1.292). guard.mjs picks the worktree context with it too. */
export const toolPath = (p, cwd) => resolve(cwd, p.trim().replace(/^~(?=\/|$)/, homedir()));

import { baseReading, commandsOf, decodeAnsiC, MOVES, normalize, paramOf, parseShell, positionalIn, POSITIONAL_ANY, setWords, startIn, unsure, KEYWORDS, WRAPPERS } from './shell.mjs';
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
// S8 r10 (run 20261207-1645-6974, review round 10, site iv): Before, each file shown was looked up with no budget, so mis gbrain import of a
// path of 40,000 missing levels (78 KB) gave no decision within 15 s in any tree since 035b9ee; now through real(), which spends a budget.
// Ledger r11 (run 20261207-1645-6974, review round 11): Before, the work budget, which 035b9ee never spent here (mis gbrain import of 8,000
// levels, then mis check with a stored run-state delete through a link to .git: asked where 035b9ee denied it); now MORE
const files = (xs, root, n = 10) => { const r = root && realish(root);
  return `${xs.slice(0, n).map((x) => { const p = real(String(x), more); return tail(r && p.startsWith(r + sep) ? p.slice(r.length + 1) : x); }).join(', ')}${xs.length > n ? `, … (${xs.length} in all)` : ''}`; };
const storedWrite = (p, content) => ask(`${p} holds commands or changes that mis runs later (autoresearch evaluator, deploy steps, self-improve proposal); writing it is checked like running them${content ? ` — new content: ${show(content)}` : ''} — needs your approval`);
// M9 r2 N1: the repository root exactly as mis finds it (cli-util rootOf: git rev-parse --show-toplevel, else the dir
// itself), so a stored command is read from the file mis will run. Null for a dir that does not exist. Cached per classify().
let roots = new Map();
const repoOf = (dir) => { if (dir?.length > LONG) return null; if (!roots.has(dir)) roots.set(dir, existsSync(dir) ? rootOf(dir) : null); return roots.get(dir); };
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

// O7 (run 20261207-1645-6974): git's options that take the next word as their value. Before, gitSub and unexpanded() knew only -C and -c,
// so the value of a spaced --git-dir (git --git-dir .git push --force origin main) was read as the subcommand; now both use this list.
// O7 r1 (run 20261207-1645-6974, review round 1): Before, it left out --shallow-file, so git --shallow-file f push --force origin main was
// allowed; now it holds it too
const GIT_VALUE = ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--shallow-file'];
function gitSub(ws) {
  // git [-C dir | -c k=v | --git-dir dir | … | --flag]... <sub>
  if (ws[0] !== 'git') return null;
  let i = 1;
  while (i < ws.length && ws[i].startsWith('-')) i += GIT_VALUE.includes(ws[i]) ? 2 : 1;
  return { sub: ws[i], rest: ws.slice(i + 1) };
}

// G12 (run 20261126-1721-6473): a word that is only an expansion ($X, ${…}, $(…), `…`), which may be empty: bash drops it then
const EXPANSION = /^(?:\$(?:\w+|\{[^}]*\})|\$\(…\)|`…`)$/;
/** The words without the expansion words before the program (the words after them read again as a command, so that a wrapper or an
 *  assignment there is undone) and between git and its subcommand, where gitSub reads it (GIT_VALUE's options keep their value); null when there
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
    if (xs[i].startsWith('-')) i += GIT_VALUE.includes(xs[i]) ? 2 : 1;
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
  // S3 r10 (run 20261207-1645-6974, review round 10): Before, each target was resolved against the shell's directory also past the work budget
  // (60,000 below a cd into 2,500 missing levels took 10-16 s); now none is there, where its lookup is skipped and the classification cut short
  if (work.left < 0) { limit('work budget'); return false; }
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
// B3 r6 (run 20261207-1645-6974, review round 6): Before, reading again a find that a find runs (findRuns: directly or in a script;
// execTargets: directly) spent nothing; now it spends one per 32 words it reads again
// B3 r8 (run 20261207-1645-6974, review round 8): Before, such a re-read spent this budget (at least one unit since B3 r7, plus one per 32
// words), so many short nests left what later readers read unread (a find's script, the words after mis detach --, a --text value); now it
// spends the same units from REREADS, a budget of its own, and never this one. REREADS is measured: the crafted forms of rounds 5-8 take at
// most 5-7 s in the hook at a load of 4-5 (11-13 s at 250,000), and a find run directly that runs 130,000 commands (36,567 units, B3 r5's
// test) is still read whole. Past it the classification is cut short as past this budget, under the same name ('work budget')
// Ledger r11 (run 20261207-1645-6974, review round 11, the cut table): Before, work this run added spent this budget too, so a lookup or a
// nested classification 035b9ee made after it was cut short where 035b9ee denied (find p0 … p8999 -exec mv {} x \; then rm -rf L/<state>
// through a link to .git: 035b9ee denied it in 7 ms, the checkout asked); now this budget is spent only on what 035b9ee spent it on, and the
// work added since draws from MORE, a budget of the same size of its own (the scripts of finds, the second reading of a heredoc delimiter bash
// and zsh read apart, the folder and file lookups of the .git rule, the protected-file asks of a find's targets and the files mis gbrain names),
// or from LOOKS (the find paths 035b9ee never looked up). Past MORE that work is skipped and the classification cut short, as past this budget.
// r12 (run 20261207-1645-6974, review round 12): Before, the second reading of such a delimiter drew from MORE too; now a pass of its own reads
// 035b9ee's reading first (classifyText), and the second pass spends this budget on every reading's commands
// T0 (run 20261211-1105-e734, D-20261210-62ed): Before, the find handling run 1 added drew from MORE (a find's scripts and the protected files
// among what it writes), REREADS (reading a find again) and LOOKS (the paths of finds 035b9ee never looked up), 550,000 units in all, so a
// crafted form under ARG_MAX added 3.7-5.3 s to 035b9ee's own checks and pushed its deny past the hook's 15 s; now all of it draws from FINDS,
// one budget of its own in the same units, renewed per pass. Its size is measured: at a load of 5 the costliest unit, a dense script read five
// finds deep, takes about 20 µs, so 10,000 units add about 0.2 s (quality r13's cn forms: +0.2 s where f8e49bd added 5 s; spec r13's: +0.15 s
// where it added 3-4 s). Past it a find's script is left unread (a cut find counts as deleting from the paths its words name, an unread
// script's .git and commondir words as writes), no path of it is looked up, and the classification is cut short ('work budget'); no other
// budget is spent in its place
// T2 (run 20261211-1105-e734): Before, the deny-only scan read the text once; now it also reads each command start after the function names the text
// defines (two more readings of the start) and, where the text holds $', two copies of it with each $'…' decoded. They draw from SCANS, a budget of
// its own that 035b9ee's checks and the other budgets never spend, renewed per pass and by denyOnError: a start that a defined name begins costs 24 and,
// for each other reading that starts elsewhere, the words it reads and four; the words after a find's -exec, -execdir, -ok or -okdir, up to the next, cost
// their number and three; a copy costs twice its characters. Past it the extra reading is skipped and the limit recorded (the scan has read the text as
// written, and a classification that reached the limit asks unless a deny decides). The size is measured: a unit takes about 0.4 µs (at a load of 5
// a copy of 760 KB with 60,000 commands took 0.55 s, 60,000 calls of a function with a -- word 0.3 s of readings), so 500,000 add about 0.2 s
// T1 (run 20261211-1105-e734, D-20261210-8c34): Before, a command that a function's or an `sh -c` script's substituted arguments made
// (f(){ "$@"; }; f f <push>, f sh -c '<push>', sh -c 'rm -rf "$1"' _ <state>) was not read again, so the forms passed; now shell.mjs's commandsOf reads
// it again (a script expanded, a function called, the words after the script substituted), one level deeper, from REDO, a budget of its own that
// 035b9ee's checks never spend (nor FINDS or MORE), renewed per pass. A command it makes spends REREAD units and one per character of its paths
// (an eighth of the other words) besides what commandsOf spends, because policy.mjs's checks of a command cost far more than its making; and
// the work those checks spend (a path in a deep directory: 10,000 units, 30 ms) is charged to RECHECKS, a fifth of it, in classifyCommands's
// loops (meter). Past either the reading, or the checks of what it made, is skipped and the classification cut short ('work budget'): the scan
// decides, else an ask. The sizes are measured at a load of 8-12, in-process and in the hook, on trees that alternate (f f true 20,000 times, a
// call of a function with 40,000 words ten times over, 800 calls with 600-character paths, 1,500 calls of cd, rm, cp or tee below a cd into 1,000
// levels): they add 0.05-0.2 s each, much of it the scan that any limit runs
export const WORK_BUDGET = 250000;
const REALISH = 4, NESTED = 50, DEPTH = 8, FINDS = 10000, REDO = 8000, REREAD = 100, RECHECKS = 4000, SCANS = 500000, PATHS = 2 ** 27, JOINS = 2 ** 27, MORE = WORK_BUDGET;
let work = { left: WORK_BUDGET }, more = { left: MORE }, finds = { left: FINDS }, redo = { left: REDO, each: REREAD }, rechecks = { left: RECHECKS }, scans = { left: SCANS }, level = 0, limits = new Set(), hits = 0, skipped = new Map(), looked = new Map(), paths = PATHS, joins = JOINS, followed = false;
// B3 r8b (run 20261207-1645-6974, review round 8, the session): a path in a find with a cut find among what it runs is looked up once per
// classify() call, from LOOKS lookups of distinct paths of its own, not from the work budget: thousands of nests repeat a few paths, and a
// link to .git among them is followed again; past LOOKS a path counts as written, as past the work budget
// B3 r9 (run 20261207-1645-6974, review round 9): Before, each lookup spent one of 1,000 whatever it cost, so a path of 40,000 missing levels,
// or 1,000 paths below a cd into 1,000 missing ones, took the hook past 15 s (no decision printed in either guard state), and a link after
// 1,000 short paths was not followed; now each spends real()'s units (lookupCost) from LOOKS, renewed with the cache at each classify() call.
// LOOKS holds the work budget's 250,000, which 2e9a638 spent on these lookups, so its boundary holds: after 6,000 nests it denied a delete
// through the link after 5,000 short paths or one of 9,000 missing levels and asked after 8,000 or 12,000, as now (100,000 asked from 3,000
// and 7,000). Measured at a load of 4: a lookup takes 0.4 µs a unit for a short path and 3.5 µs for one of 10,000 levels, so LOOKS takes at
// most about 1 s (its largest lookup, about 10,400 levels), and the crafted forms of round 9 take 0.3-1.9 s in the hook at a load of 5-6.
// Once LOOKS is spent a path is refused before its cost is reckoned, as before (splitting each of 20,000 paths below a deep cd took 4 s)
// S1 r10 (run 20261207-1645-6974, review round 10): followed says a lookup here led into the run state, whose result the cache returns again
// T0 (run 20261211-1105-e734): Before, from LOOKS, and a path past it was refused with no limit recorded; now from FINDS, and a refused one
// cuts the classification short
const realOnce = (p) => { if (looked.has(p)) return looked.get(p); if (finds.left < 0 || (finds.left -= lookupCost(p)) < 0) { limit('work budget'); return p; } const r = realish(p); looked.set(p, r); followed ||= stateWord(r); return r; };
/** What stopped the last classify() call short ('work budget', 'depth limit'): empty when it checked everything. */
export const guardLimits = () => [...limits];
const limit = (why) => { limits.add(why); hits++; };
// A lookup walks up each missing directory of its path (about 4 µs each), each step working on the whole path, so it spends REALISH,
// three per directory and directories times length over 1,024: a long word with few slashes (mis interview resolve Q4 '<answer>') is
// cheap to look up and spends little. readonly.mjs calls realish outside classify(), so the exported one never reads the budget; past
// it the path counts as written (what is no string throws as before)
const lookupCost = (p) => { const d = p.split('/').length; return REALISH + 3 * d + d * p.length / 1024; };
const real = (p, b = work) => { // b: the budget it spends (MORE for a lookup 035b9ee never made, Ledger r11)
  if (level === 0 || typeof p !== 'string') return realish(p);
  // S9 r10 (run 20261207-1645-6974, review round 10): Before, a path past the budget was still split to reckon its cost (30 ns a character),
  // each time it was read; now it is returned at once
  if (b.left >= 0 && (b.left -= lookupCost(p)) >= 0) return realish(p);
  limit('work budget');
  return p;
};
// S1 and S2 r10 (run 20261207-1645-6974, review round 10): resolving a path against the shell's directory reads both, so checking many paths
// below a long directory grew as their product (20,000 paths below a cd into 20,000 missing levels: 14.6 s in the hook). What the fixes below
// still resolve against a directory longer than SHORT (a path whose form may hold the run state, a lookup's path its budget does not pay for)
// spends its characters from PATHS, a budget of its own that a blowup, the find budget and a cp's joins never spend: past it the path is not
// resolved (null) and the classification is cut short (the scan decides, else an ask). A directory of at most SHORT characters (a real one) is
// resolved against with no budget, as each check then costs at most that and its path. S2 r11 (run 20261207-1645-6974, review round 11):
// Before, a cd target the second reading did not join as written spent PATHS too; now it is resolved as in 035b9ee (see there)
const SHORT = 128;
const against = (d, p) => {
  if (isAbsolute(p) || d.length <= SHORT || (paths -= d.length + p.length) >= 0) return resolve(d, p);
  limit('work budget');
  return null;
};
// what every run-state pattern needs: a segment ending in .git and, after it, one that is make-it-ship (a resolved path holds them, in that
// order, only where the directory, the directory and then the path, or the path does, as resolving keeps or drops whole segments in order);
// tried from the first .git/, as the patterns are (Q13)
const GIT_SEGMENT = /\.git(?:\/|$)/i, STATE_SEGMENT = /(?:^|\/)make-it-ship(?:\/|$)/i;
const gitThenState = (s) => { const m = /\.git\//i.exec(s); return m !== null && STATE_SEGMENT.test(s.slice(m.index)); };
// a path longer than a system call takes (PATH_MAX: 1,024 on macOS, 4,096 on Linux) names nothing on disk
const LONG = 4096;
// a relative path of plain names (no empty, . or .. segment), which resolve() joins to a directory it made with one separator
const PLAIN = /^(?!\.\.?(?:\/|$))[^/]+(?:\/(?!\.\.?(?:\/|$))[^/]+)*$/;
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
// and a write, delete or move of the run state. A run-state write is a redirect target, or an rm, rmdir, unlink, shred, mv, cp, rsync, ln,
// install, tee, truncate, dd, -delete or -rm word with a run-state word anywhere in the same segment between ; & | and newlines, its words
// split at blanks ( ) { } and backticks too, since a target may start with $(…), ${…} or `…`. For a force push it splits at ; & |
// newlines $( ) backticks ( ) { } and reads
// each part's words twice, with quotes and backslashes stripped (a line mis types or re-quotes is checked as a command) and as the
// shell splits them (GIT_SSH_COMMAND="ssh -v" git push …). A part is checked from its start and again after each standalone -- or
// --text word (what mis detach, tty start and wait run later), past assignments, keywords, wrappers with their option values and mis
// tty send|keys <pane>. Stricter than classification: quoted text and heredoc bodies count. Its walk is linear: once the words it
// examined after -- or --text reach 8 times the text's words plus 64, which only crafted text does, it denies. The state patterns it
// reuses are linear too (Q13, run 20261126-1721-6473). Run L Q21 (run 20261203-2004-2df0): a write of a file named .git too, a redirect
// target or a part's write destination (scanFrom)
const SCAN_SEP = /\$\(|[;&|\n\r(){}`]/;
const SHELL_WORDS = /(?:[^\s'"]+|'[^']*'?|"[^"]*"?)+/g;
// O10 r3 and U2 r3 (run 20261207-1645-6974, review round 3): Before, every reading split at ; & | and line breaks also inside quotes and
// after a backslash, so a quoted script (sh -c 'set -e; cp "$1" sub/.git' _ {}) or an -exec after \; (find <state> -exec true \; -exec
// unlink {} \;) lost its command; now the segments the shell splits (at ; & | and line breaks outside quotes and backslashes) are read
// whole as well, by the run-state rule and by the walk. One match, each alternative starting with its own character: linear
const SHELL_SEGMENTS = /(?:[^;&|\n\r'"\\]+|'[^']*'?|"(?:[^"\\]+|\\[^])*"?|\\[^])+/g; // O10 r4: runs, not one character a step (RangeError at 8.4M)
// B1 r5 (run 20261207-1645-6974, review round 5): Before, only find's -delete counted, so find <state> -rm passed; now -rm too, which bfs
// (the Bash tool's find) takes as -delete
const WIPES = /(?:^|\/)(?:rm|rmdir|unlink|shred|mv|cp|rsync|ln|install|tee|truncate|dd)$|^-(?:delete|rm)$/;
const stateWord = (w) => STATE_PATH.test(w) || STATE_DIR.test(w);
// O10 r2 (run 20261207-1645-6974, review round 2): Before, a word kept the blanks an unclosed quote took in (sub/.git ' \ in a segment of
// sh -c 'cd x && cp {} sub/.git' \; is sub/.git with a blank after it); now each word is trimmed
const scanWords = (ws) => ws.flatMap((w) => { const x = w.replace(/['"\\]/g, '').trim(); return x.startsWith('--text=') ? ['--text', x.slice(7)] : x ? [x] : []; });
export function denyScan(text, branch) {
  // O10 r4 (run 20261207-1645-6974, review round 4): Before, an error inside the scan (a RangeError from a regex on a segment of millions of
  // characters) reached denyOnError, which then denied nothing; now what the scan cannot read is refused (fail closed)
  try { return scanText(text, branch); } catch { return deny('the guard could not read this command, so it is refused (fail closed); run its parts as separate commands'); }
}
// T2 (g) (run 20261211-1105-e734): Before, the scan read the text as written, so a name or a branch spelled with $'…' (cp x sub/$'.git', git push
// --force origin $'main') passed it where classify() denied it; now, when the text holds $', the scan also reads a copy with each $'…' decoded as
// bash decodes it and a copy decoded as zsh does (shell.mjs's decodeAnsiC), one linear pass each, and the first deny wins
const ANSI_STRING = /\$'((?:\\[^]|[^'\\])*)'/g;
// Fix round 3 (security r3 M1, withdrawing Q29's default): Before, only scanOne read the decoded copy, so an sh -c script or a word after it written as
// $'…' passed; now, where the text holds a -c word, scanShells reads one more copy per shell, each $'…' decoded and put in double quotes with " \ $ and `
// escaped (what the shell passes on), charged to SCANS as the first
function scanText(text, branch) {
  const r = scanOne(text, branch) ?? scanShells(text, branch);
  if (r || !text.includes("$'")) return r;
  for (const shell of ['bash', 'zsh']) {
    if ((scans.left -= 2 * text.length) < 0) { limit('work budget'); break; }
    const copy = text.replace(ANSI_STRING, (_, x) => decodeAnsiC(x, shell));
    if (copy === text) continue;
    const c = scanOne(copy, branch);
    if (c) return c;
    if (!SH_GATE.test(copy)) continue;
    if ((scans.left -= 2 * text.length) < 0) { limit('work budget'); break; }
    const s = scanShells(text.replace(ANSI_STRING, (_, x) => `"${decodeAnsiC(x, shell).replace(/["\\$`]/g, '\\$&')}"`), branch);
    if (s) return s;
  }
  return null;
}
// T2 (a) (run 20261211-1105-e734): the names the text defines as functions, by one linear regex (shell.mjs's functionDefs heads), no parser
const FUNCTION_HEADS = /(?:^|[\s;&|(){}])(?:function\s+([\w.:/-]+)\s*(?:\(\s*\))?|([\w.:/-]+)\s*\(\s*\))\s*[{(]/g;
const definedNames = (t) => (t.includes('(') || t.includes('function') ? new Set([...t.matchAll(FUNCTION_HEADS)].map((m) => m[1] ?? m[2])) : new Set());
// Fix round 2 of run 20261211-1105-e734 (spec r2 MAJOR-1, security r2 M1): Before, only an sh -c script whose command word was a positional parameter
// was read from the words after it (scanFrom), so one with another command before or after it (sh -c 'true; "$@"' _ <push>), a positional inside a
// command (sh -c 'git "$@"' _ push …) or as a write target (sh -c 'echo x > "$1"' _ sub/.git) passed the scan where classify() denies it; now each
// `<shell> <options> -c <script> <words>` of the text (-o and +o take a value, one that starts with no - or +, so that each word reads one way), found by one regex, whose script holds a positional parameter (or the variable of a for loop over them)
// is scanned once more as a copy with them put in: $0 the first word after the script, $N the N-th after it, $@ and $* (and the loop's variable)
// all but $0. The copy spends its size from SCANS (past it the limit is recorded), and it is scanned with the text's function names, once, no deeper
// (a "…" is read atomically, by a lookahead and a backreference, so that one left open costs one pass, not a backtrack through each split of its runs)
// Fix round 3 (quality r3 B1, security r3 M1, spec r3 MINOR-3): Before, a word that both started a shell and read as an option (-/sh, the sh of -o sh)
// made the lazy option loop read every later word from each start, charged nothing, and a script was found only right after -c, after a shell name
// written plainly; now each side of -c reads at most SH_OPTS option words (--, -e, +e, -x, -o v, +o v, -O v, and bash's --rcfile f and --init-file f:
// the options sh, dash, ksh, bash and zsh take), a shell with more of them is denied (fail closed), every shell start spends SCANS before the regex
// runs, and the name may hold quotes and backslashes or a path ("sh", \sh, s''h, "/bin/bash", env -S "sh -c …"). A script after a value-taking option
// scanStart does not skip (-O v, --rcfile f) is scanned even with no positional parameter. Each word reads one way: a value starts with no - or +
// Fix round 4 (quality r4 B1, security r4 B1 and M1, spec r4 MAJOR-1): Before, the quote runs of a shell name (["'\\]*, side by side) and a path
// class that also took quotes split one run of quotes every way (a word of 3,200 quotes took 26 s, a force push after it lost its deny), and the
// option, -c and script words were read only as written (sh "-c", sh -\c, sh $'-c', 'git '"\"\$@\"" passed); now each quote run of the name is
// read one way (a lookahead and a backreference: atomic, linear), each start spends SCANS as it is found, and the words after the name are read
// one by one with a sticky regex and unquoted ("…", '…', backslashes, $'…' decoded for bash and for zsh, adjacent parts joined) before their
// options, -c and script are read: at most SH_OPTS option words (17 or more: denied, fail closed), then from a script on to the end of its segment,
// and a start inside the words of the one before reads its options only. The script is scanned with its positional parameters put in: exactly as
// before, and by shell.mjs's rules A and B (unsure words and, where the arguments move, every one, as all the arguments and from each one on)
const SH_OPTS = 16, SH_GATE = /-[^\s-]*c|\$'/; // a -c in any quoting, or a $'…' (no - is read twice: linear)
let shq = 0;
const shQ = () => String.raw`(?=(?<w${++shq}>["'\\]*))\k<w${shq}>`;
const SH_STARTS = new RegExp(String.raw`(?<![^\s;&|(){}\x60])${shQ()}(?:[^\s;&|(){}\x60]*\/)?${shQ()}(?:b${shQ()}a|z|d${shQ()}a|k)?${shQ()}s${shQ()}h${shQ()}\s+`, 'g');
const SH_TOKEN = /[ \t]*((?:[^\s;&|'"\\$]+|\$'(?:[^'\\]+|\\[^])*'?|\$|\\[^]|'[^']*'?|"(?:[^"\\]+|\\[^])*"?)+)/y;
const SH_PART = /\$'((?:[^'\\]+|\\[^])*)'?|'([^']*)'?|"((?:[^"\\]+|\\[^])*)"?|\\([^])/g;
const unquoted = (w, shell) => w.replace(SH_PART, (_, a, q, d, e) => (a !== undefined ? decodeAnsiC(a, shell) : q ?? e ?? d.replace(/\\([$`"\\])/g, '$1')));
const SH_VALUE = /^(?:[-+][oO]|--rcfile|--init-file)$/, SH_LATE = /^(?:[-+]O|--rcfile|--init-file)$/;
const cWord = (w) => /^-[A-Za-z]*$/.test(w) && w.includes('c'); // -c, -ec, -lc (two letter runs around a c backtrack through each c)
const MOVES_TEXT = /(?:^|[\s;&|(){}])(?:shift(?![\w-])|set\s+[^\s;&|])/, SET_TEXT = /(?:^|[\s;&|(){}])set\s+([^;&|\n\r]*)/g;
const LOOP_VAR = /(?:^|[\s;&|(){}])for\s+([A-Za-z_]\w*)\s*(?:[;\n]|do\b|in\s+["']?\$\{?(?:[@*]|argv))/g;
const MANY = 'too many options of a shell for the guard to check this command; run its parts as separate commands';
/** body with each match of re replaced by f(match), spending SCANS per replacement; null past it */
const filled = (body, re, f) => { let over = false; const c = body.replace(re, (x) => { const v = f(x); over ||= (scans.left -= v.length) < 0; return over ? '' : v; }); return over ? null : c; };
function scanShells(text, branch) {
  const t = text.replace(/\\\r?\n/g, ' ');
  if (!SH_GATE.test(t)) return null;
  let fns = null, end = 0;
  for (const st of t.matchAll(SH_STARTS)) {
    if ((scans.left -= 2 * SH_OPTS + 2) < 0) { limit('work budget'); return null; }
    const raw = [];
    let at = st.index + st[0].length; // where the next word starts (a sticky regex that fails starts again at 0)
    const word = (i) => { while (raw.length <= i) { SH_TOKEN.lastIndex = at; const m = SH_TOKEN.exec(t); if (!m) return undefined; raw.push(m[1]); at = SH_TOKEN.lastIndex; } return raw[i]; };
    const shells = [];
    for (const shell of ['bash', 'zsh']) {
      if (shell === 'zsh' && !raw.some((w) => w.includes("$'"))) break; // the two decode only $'…' apart
      const u = (i) => { const w = word(i); return w === undefined ? undefined : unquoted(w, shell); };
      let i = 0, n = 0, c = false, late = false;
      for (let w = u(0); w !== undefined && /^[-+]/.test(w); w = u(i)) {
        if (++n > SH_OPTS) return deny(MANY);
        late ||= SH_LATE.test(w);
        c ||= cWord(w);
        i += SH_VALUE.test(w) && !/^[-+]/.test(u(i + 1) ?? '-') ? 2 : 1;
      }
      if (!c || st.index < end || word(i) === undefined) continue;
      shells.push({ shell, i, late });
      while (word(raw.length) !== undefined); // the words after the script, to the end of the segment
    }
    if (!shells.length) continue;
    end = at;
    for (const { shell, i, late } of shells) {
      const body = unquoted(raw[i], shell), loops = [...body.matchAll(LOOP_VAR)].slice(0, 16).map((x) => x[1]);
      const re = positionalIn(loops), sr = startIn(loops), plain = !re.test(body) && !sr.test(body);
      if (plain && !late) continue;
      if ((scans.left -= body.length + 4) < 0) { limit('work budget'); return null; }
      const rest = raw.slice(i + 1).map((w) => unquoted(w, shell)), all = rest.slice(1).join(' ');
      const copies = [plain ? body : filled(body, re, (x) => { const p = paramOf(x); return p === '@' ? all : p === '0@' ? rest.join(' ') : rest[p] ?? ''; })];
      // rules A and B: a word from a start on, as all the arguments (the scan splits it into words) and, where they move, from each one on
      const moves = MOVES.test(body) || MOVES_TEXT.test(body);
      if (!plain && (moves || body.split(/\s+/).some((w) => unsure(w, re, sr)))) {
        const over = [...rest.slice(1), ...(moves ? [...body.matchAll(SET_TEXT)].flatMap((m) => setWords(m[1].split(/\s+/).filter(Boolean))) : [])];
        const words = new RegExp(`(?:${sr.source})[^\\s;&|'"]*`, 'g');
        for (let k = 0; k < (moves ? over.length : 1); k++) {
          if ((scans.left -= body.length + 4) < 0) { limit('work budget'); return null; }
          copies.push(filled(body, words, () => over.slice(k).join(' ')));
        }
      }
      for (const copy of copies) {
        if (copy === null) { limit('work budget'); return null; }
        const r = scanOne(copy, branch, fns ??= definedNames(t));
        if (r) return r;
      }
    }
  }
  return null;
}
function scanOne(text, branch, outer = null) {
  const t = text.replace(/\\\r?\n/g, ' '), flat = t.replace(/['"\\]/g, ''); // a line continuation joins its lines, as in bash
  if (bashState(flat)) return deny('run state is written only by mis.mjs; use `mis status` to read it');
  // a redirect target; tried from the start of each run of > | & only, so that a long run is not matched again from each of its characters
  // (an output one: < and <<< hold no >, <> does). Run L Q21 (run 20261203-2004-2df0): one named .git is denied too
  for (const m of flat.matchAll(/(?<![>|&])[|&]*>[>|&]*\s*([^\s;&|<>(){}`]+)/g)) {
    if (stateWord(m[1])) return deny('run state is written only by mis.mjs');
    if (gitName(m[1])) return deny(GIT_FILE);
  }
  // U2 r2 (run 20261207-1645-6974, review round 2): Before, only rm, mv, cp, rsync, ln, tee and truncate counted, so find <state> -exec
  // unlink {} \; or find <state> -delete passed; now rmdir, unlink, shred, install, dd and -delete too, as classify() denies them
  const segments = t.match(SHELL_SEGMENTS) ?? [];
  for (const s of [...flat.split(/[;&|\n\r]/), ...segments.map((x) => x.replace(/['"\\]/g, ''))]) {
    const ws = s.split(/[\s(){}`;&|]+/);
    if (ws.some((w) => WIPES.test(w)) && ws.some(stateWord)) return deny('run state is managed only by mis.mjs (deleting or moving it destroys the run history)');
    // T2 (e): and so is one holding a wipe and a word that names the run state once what a find finds is put as .git (rm -rf {}/make-it-ship)
    if (FOUND.test(s) && ws.some((w) => WIPES.test(w)) && s.split(/[\s`;&|()]+/).some((w) => { const x = asGit(w); return x !== w && stateWord(x); })) return deny('run state is managed only by mis.mjs (deleting or moving it destroys the run history)');
    // T2 (e) (run 20261211-1105-e734): Before, a find of the run state whose script overwrote what it found by a redirect (sh -c ': > "$1"' _ {}) or
    // by sed -i or perl -i passed the scan; now a segment holding a run-state word together with an output > to a word that names a variable or what the find finds
    // (a redirect to /tmp/x is a read of the state, as classify() allows it) or such a sed or perl is denied (fix round 2: or ruby, gawk or awk, IN_PLACE)
    if ((/>>?\s*[^\s;&|<>()]*(?:\$|\{\})/.test(s) || (ws.some((w) => /(?:^|\/)(?:sed|perl|ruby)$/.test(w)) && ws.some((w) => IN_PLACE.test(w))) || (ws.some((w) => /(?:^|\/)sed$/.test(w)) && ws.some((w) => SED_I.test(w))) || (ws.some((w) => /(?:^|\/)g?awk$/.test(w)) && ws.some((w) => INPLACE_AWK.test(w)))) && ws.some(stateWord)) return deny('run state is managed only by mis.mjs (deleting or moving it destroys the run history)');
  }
  // fix round 3 (quality r3 B1): the outer names are looked up, not copied for each copy scanShells reads
  const own = definedNames(t), fns = outer ? { has: (n) => own.has(n) || outer.has(n) } : own, parts = t.split(SCAN_SEP), stripped = parts.map((p) => scanWords(p.split(/\s+/)));
  // S16 r10 (run 20261207-1645-6974, review round 10): Before, only the words read again counted, so a long word after many -- words was read
  // again for each (a million plain words, a thousand -- and a word of 1 MB took 2.8 s); now their characters count too, against eight times
  // the text's plus 4,096 (as the word cap adds 64 words: ten nested mis detach -- read 1,130 characters again), read only up to that cap
  const cap = 8 * stripped.reduce((n, ws) => n + ws.length, 0) + 64, chars = 8 * stripped.reduce((n, ws) => ws.reduce((m, w) => m + w.length, n), 0) + 4096;
  const after = (ws, k, max) => { let n = 0; for (let j = k + 1; j < ws.length && n < max; j++) n += ws[j].length; return n; };
  const walk = (lists) => {
    let seen = 0, read = 0;
    for (const ws of lists) {
      for (let k = -1; k < ws.length; k++) {
        if (k >= 0 && ws[k] !== '--' && ws[k] !== '--text') continue;
        // only the parts after -- or --text count: each part is read from its start once per reading anyway
        if (k >= 0 && ((seen += ws.length - k - 1) >= cap || (read += after(ws, k, chars - read)) >= chars)) return deny('too many -- or --text words for the guard to check this command; run its parts as separate commands');
        const r = scanFrom(ws, k + 1, branch, fns);
        if (r) return r;
      }
      // T2 (b) (run 20261211-1105-e734): Before, only a leading -exec was skipped, so a force push the first -exec of a find ran (find . -exec git push
      // --force origin main \;) passed the scan; now what follows each -exec, -execdir, -ok or -okdir word, up to the next one, is read as a command start
      const at = [];
      for (let k = 1; k < ws.length; k++) if (ws[k].charCodeAt(0) === 45 && EXEC_WORD.test(ws[k])) at.push(k);
      // (the .git writes of what a find runs are read from the find itself, by findTargets, so only the push is read here); a slice spends SCANS
      for (let j = 0; j < at.length; j++) {
        const end = at[j + 1] ?? ws.length;
        if ((scans.left -= end - at[j] + 3) < 0) { limit('work budget'); break; }
        const r = scanFrom(ws.slice(at[j] + 1, end), 0, branch, fns, true);
        if (r) return r;
      }
    }
    return null;
  };
  // O8 and qN1 (run 20261207-1645-6974): Before, a {} word split a part (cp {} sub/.git passed) and a comment was read as words (in cp x
  // sub/.git # note, note was the destination); now each segment between ; & | and line breaks is read once more, whole, up to its first
  // word that starts with # as written ('# y' is quoted, no comment), with a walk and a cap of its own
  const uncommented = (s) => { const ws = s.match(SHELL_WORDS) ?? [], c = ws.findIndex((w) => w.startsWith('#')); return scanWords(c < 0 ? ws : ws.slice(0, c)); };
  return walk([...stripped, ...parts.map((p) => scanWords(p.match(SHELL_WORDS) ?? []))])
    ?? walk(t.split(/[;&|\n\r]/).map(uncommented)) ?? walk(segments.map(uncommented));
}
/** The index of the command at ws[i] past its assignments, keywords, wrappers with their option values, shells with their options and a
 *  mis tty send|keys <pane>, as the deny-only scan reads it (scanFrom, and what a find runs: findTargets with dir null). O10 r2 (run
 *  20261207-1645-6974, review round 2): Before, a segment that started with -exec (find . -exec cat {} \; -exec cp {} sub/.git \;) was read
 *  from -exec, which is no command; now a leading -exec, -execdir, -ok or -okdir is skipped, also before a force push, which only the scan
 *  denies there (classify() does not read a push find runs) */
// T2 (a) (run 20261211-1105-e734): Before, a function the text defines was no wrapper, so a call through one (f(){ "$@"; }; f git push --force origin
// main) passed the scan; now, with fns (the names the text defines), the start is read two more ways: mode 1 skips every defined name as a wrapper is
// skipped, mode 2 all but the last of a run of them (git(){ command git "$@"; }; f(){ "$@"; }; f git …: git is the program there, and both are names).
// A name right after a wrapper that runs no function is a program (nice f), and a run of names may hold the wrappers that keep a call (CALLED)
const CALLED = new Set(['time', 'exec', 'noglob', 'nocorrect', '-']);
const EXEC_WORD = /^-(?:exec|execdir|ok|okdir)$/;
function scanStart(ws, i, fns = null, mode = 0) {
  if (/^-(?:exec|execdir|ok|okdir)$/.test(ws[i] ?? '')) i++;
  let last = -1, blocked = false;
  for (let w = ws[i]; w !== undefined; w = ws[i]) {
    if (fns && !blocked && fns.has(w)) { if (mode === 2) last = i; i++; continue; }
    const name = w.split('/').pop(), p = w === 'mis' || /(^|\/)mis\.mjs$/.test(w) ? i + 1 : /^node(js)?$/.test(name) && /mis\.mjs$/.test(ws[i + 1] ?? '') ? i + 2 : -1;
    let wrapper = false;
    if (/^[A-Za-z_]\w*=/.test(w) || KEYWORDS.includes(w)) i++;
    else if (name in WRAPPERS) { for (i++; ws[i]?.startsWith('-'); i++) if (WRAPPERS[name].includes(ws[i])) i++; if (name === 'timeout') i++; wrapper = true; }
    else if (/^(?:(?:ba|z|da|k)?sh|eval)$/.test(name)) { for (i++; /^[-+]/.test(ws[i] ?? ''); i++) if (/^[-+]o$/.test(ws[i])) i++; } // sh -c '…', as classification reads it
    else if (p > 0 && ws[p] === 'tty' && (ws[p + 1] === 'send' || ws[p + 1] === 'keys')) { i = p + 3; while (ws[i]?.startsWith('-')) i++; } // --no-enter, tmux options
    else break;
    const keeps = wrapper && CALLED.has(name);
    if (!keeps && last >= 0) { i = last; last = -1; fns = null; blocked = false; } // mode 2: anything but a name or such a wrapper ends the run, whose last name is the program
    else blocked = wrapper && !keeps;
  }
  return last >= 0 ? last : i;
}
/** A command's words without its redirects (an operator word and the target after it), as the scan reads them */
const unredirected = (x) => x.filter((w, k) => !/^\d*(?:[<>]|&>)/.test(w) && !/^\d*(?:[<>]+[|&]?|&>>?)$/.test(x[k - 1] ?? ''));
/** The force push to main or master of the command at ws[i], past its assignments, keywords, wrappers and a mis tty send|keys <pane>. */
// Spec MAJOR-1 (fix round 1 of run 20261211-1105-e734): Before, the start of an sh -c script whose command word is a positional parameter (sh -c
// '"$@"' _ <push>, sh -c 'eval "$1"' _ '<push>') was read as that word, so the scan passed what classify() denies; now, after a shell or eval,
// such a start is read once more from the words after the script: past the positional words and, unless the word is $0, the $0 slot (SCANS)
const SCAN_POSITIONAL = new RegExp(`^(?:${POSITIONAL_ANY})$`), SCAN_SHELL = /^(?:(?:ba|z|da|k)?sh|eval)$/;
function scanFrom(ws, i, branch, fns = null, pushOnly = false) {
  const at = scanStart(ws, i), r = scanAt(ws, at, branch, pushOnly);
  if (r) return r;
  if (SCAN_POSITIONAL.test(ws[at] ?? '')) {
    let shell = false;
    for (let k = i; k < at && !shell; k++) shell = SCAN_SHELL.test(ws[k].split('/').pop());
    if (shell) {
      let x = at;
      while (SCAN_POSITIONAL.test(ws[x] ?? '')) x++;
      if (!paramOf(ws[at]).startsWith('0')) x++;
      if ((scans.left -= ws.length - x + 4) < 0) { limit('work budget'); return null; }
      const p = scanAt(ws, scanStart(ws, x), branch, pushOnly);
      if (p) return p;
    }
  }
  if (!fns?.has(ws[at])) return null; // the other readings differ only where the command word is a name the text defines
  // T2 (a): the two other readings, only where they start the command elsewhere; each start the reading reaches spends SCANS (the two readings
  // of its start and, for each that differs, its words), and past it they are skipped
  if ((scans.left -= 24) < 0) { limit('work budget'); return null; }
  const one = scanStart(ws, i, fns, 1), two = scanStart(ws, i, fns, 2);
  for (const x of two === one ? [one] : [one, two]) {
    if (x === at) continue;
    if ((scans.left -= ws.length - x + 4) < 0) { limit('work budget'); return null; }
    const r = scanAt(ws, x, branch, pushOnly);
    if (r) return r;
  }
  return null;
}
function scanAt(ws, i, branch, pushOnly = false) {
  if (i >= ws.length) return null;
  const c = ws.slice(i);
  c[0] = c[0].split('/').pop();
  const g = gitSub(c), push = g?.sub === 'push' ? classifyPush(g.rest, { currentBranch: branch }) : null;
  if (push?.decision === 'deny') return push;
  if (pushOnly) return null;
  // run L Q21 (run 20261203-2004-2df0): a write destination named .git, as classify() collects it but with no file-system reads (a cp,
  // mv, ln, install, rsync or scp into a directory only when its last word ends with /), from the words without their redirects (judged
  // above), to the end and again up to a later -- or --text (mis wait auto --text '<cmd>' -- …). O6 (run 20261207-1645-6974): Before, a
  // throw here (shellTargets spread 120,000 words into push) passed the command; now it denies (fail closed)
  const end = c.findIndex((w, k) => k > 0 && (w === '--' || w === '--text'));
  const named = (x) => gitTargets(unredirected(x), [], null).some(gitName);
  try { return named(c) || (end > 0 && named(c.slice(0, end))) ? deny(GIT_FILE) : null; } catch { return deny('the guard could not check where this command writes, so it is refused (fail closed); run its parts as separate commands'); }
}
/** G19: what guard.mjs's catch still denies once classify() threw: the deny-only scan of a Bash command; for another tool, any string
 *  of its input (every key, nested objects and arrays as bounded as mcpPathsDeep walks them) that is the run state, against cwd, and
 *  (run L Q21) a path-like key's value named .git. */
export function denyOnError(input, branch) {
  scans = { left: SCANS };
  const ti = input.tool_input ?? {}, cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd();
  if (input.tool_name === 'Bash') return denyScan(String(ti.command ?? ''), branch);
  if (mcpPathsDeep(ti, /^/).some((p) => stateWord(resolve(cwd, p)))) return deny('run state is written only by mis.mjs');
  // run L Q21 (run 20261203-2004-2df0): a path named .git under a path-like key (a file tool's path, an MCP writer's destination; not a
  // move's source, a content or a pattern), read as the file tools read it, with no real-path lookup. sm7 (run 20261207-1645-6974): Before,
  // any tool's (a Read of sub/.git); now a tool that writes files or one whose name the guard cannot read
  const tool = input.tool_name, writes = typeof tool !== 'string' || ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', `${OWN_MCP}lsp_code_action_resolve`].includes(tool)
    || (tool.startsWith('mcp__') && MCP_WRITER(tool.split('__').slice(2).join('__')));
  return writes && mcpPathsDeep(ti).some((p) => gitName(toolPath(p, cwd))) ? deny(GIT_FILE) : null;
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
  // U1 r2 (run 20261207-1645-6974, review round 2): Before, the depth limit's reason named only the nested mis commands and stored steps;
  // now it covers the shell nesting commandsOf, parseShell and a find's script read too, so the reason names that as well
  const s = denyScan(cmd, ctx.currentBranch) ?? (r.decision === 'ask' ? r : ask(`the guard stopped checking this command at its ${hit.join(' and ')}${hit.includes('depth limit') ? ` (${DEPTH} levels of nested mis commands and stored steps, 5 of sh -c, eval, function and find scripts, 9 of $( ) and backticks)` : ''}, so part of it is unchecked (${show(cmd, 80)}) — needs your approval`));
  const a = ctx.activeRun && /\bapprove\b/.test(cmd) ? also(s) : s;
  if (k) skipped.set(k, a);
  return a;
}

// Q19 (run 20261126-1721-6473): the paths a word of rm, mv, cp, rsync, ln or install names: the word unless it is an option, and the
// value of a --x=value option but for rsync's patterns and the lists it only reads (--exclude, --include, --filter, --exclude-from,
// --include-from, --files-from)
const argPaths = (a) => (!a.startsWith('-') ? [a]
  : /^--(?!(?:exclude|include|filter|exclude-from|include-from|files-from)=)[\w-]+=([^]*)$/.exec(a)?.slice(1) ?? []);
/** Found in discovery (same run): what a find deletes (-delete or -rm, or a command it runs that deletes, wipes) is below its starting
 *  points, the words after the options that may come first (-H, -L, -P, BSD's -E, -X, -d, -s and -x, GNU's -O<n> and -D <debug>, final
 *  review) that do not start with - nor are ( or ! (n2 r6) and are no name pattern (FIND_NAMES_NOTHING's value), and the value of BSD's -f, which
 *  names one, so a name in -path is none; [] for other finds. runs: findRuns(args) */
// B1 r5 (run 20261207-1645-6974, review round 5): Before, only -delete counted and the starting points ended at the first word starting
// with -, ( or !, so bfs (the Bash tool's find), which takes -rm as -delete and the paths after the expression as starting points too,
// deleted the run state with find <state> -rm and find -delete <state>; now -rm counts, and so does every such word after the expression
// (the more restrictive reading: an -newer or -samefile value and what -exec runs too)
// O10 r1 (run 20261207-1645-6974, review round 1, part A's report): Before, only an rm right after -exec or -execdir counted, so a wrapper
// or a shell in front of it (-exec env rm, sudo rm, xargs rm, sh -c 'rm …', eval rm) deleted from the run state with no deny; now each
// command -exec or -execdir runs is read past its wrappers (normalize) and through a shell's or eval's script, as findTargets reads it; a
// script left unread once the work budget is spent counts as deleting (G22: the classification is cut short).
// U2 r2 (run 20261207-1645-6974, review round 2): Before, only rm counted, and only the starting points: with the run state as one, -exec
// unlink, rmdir, mv, truncate, cp /dev/null {} or a find with -delete passed, and so did a run-state path in what find runs (find .
// -maxdepth 0 -exec rm -rf <state> \;); now findRuns reads what a find runs for both checks: wipes names the commands that delete or
// overwrite what the find finds, and classifyCommands checks each command as it checks a top-level one
/** The commands a find runs: each -exec, -execdir, -ok and -okdir command, split as findTargets splits them, past its wrappers
 *  (normalize), a shell's or eval's script parsed into its commands, and a find among those, run directly or in a script, read the same
 *  way and carrying in from the starting points it deletes below (deletesFrom of its own words and commands); null for a script left
 *  unread at the work budget or past five levels, or a find run directly past five, which counts as deleting (the classification is cut
 *  short), and for a find left unread at the work budget (B3 r6), which carries every path its words name in from */
// B2 r5 and B3 r5 (run 20261207-1645-6974, review round 5): Before, a find run here was checked only as a command (rm, mv, cp, rsync, ln
// or install), so one deleting from its own starting points passed (find . -maxdepth 0 -exec find <state> -delete ';'), and one run
// directly was read for -delete only, on the premise that the outer find took the ; or {} + its -exec would need, which holds under one
// splitting only (bfs and GNU's find pass ';x' on, macOS's ends the inner -exec there); now each such find carries what it deletes from, which
// classifyCommands checks as a top-level find's, and one run directly is read for what it runs too, as deep as a script's find
// O10 r4 and U2 r4 (run 20261207-1645-6974, review round 4): Before, a find's command ended only where GNU's find ends it (a ; word, or {}
// then a + word, after -exec and -execdir), so a command hidden after ';x' passed, where macOS's find, which also ends one at a word
// starting with ; and at {} then a word starting with + (-ok's and -okdir's too), runs it; now both splittings are read.
// B4 r5 (run 20261207-1645-6974, review round 5): Before, both splittings were returned also where they were the same, so each level of
// finds in scripts read every command twice (2^depth); now macOS's adds only the commands GNU's does not have
const findCommands = (args) => {
  const seen = new Set();
  return [false, true].flatMap((mac) => {
    const out = [];
    for (let i = 0; i < args.length; i++) {
      if (!/^-(?:exec|execdir|ok|okdir)$/.test(args[i])) continue;
      const k = i + 1, plus = mac || args[i].startsWith('-exec');
      while (++i < args.length && !(mac ? args[i].startsWith(';') : args[i] === ';') && !(plus && args[i - 1] === '{}' && (mac ? args[i].startsWith('+') : args[i] === '+')));
      const end = i === args.length && args[i - 1] === '+' ? i - 1 : i, key = `${k} ${end}`;
      // T2 U5 (run 20261211-1105-e734): dir says the command runs in each found file's folder (-execdir, -okdir), not in the shell's
      if (!seen.has(key)) { seen.add(key); const c = args.slice(k, end); c.dir = /dir$/.test(args[k - 1]); out.push(c); }
    }
    return out;
  });
};
// S7 r10 (run 20261207-1645-6974, review round 10): Before, reading a find again spent one unit and one per 32 words whatever their length, so
// the words a cut or the depth limit leaves unread, split by characters, were read again for little (a 4.9 MB form took 6 s in the hook); now
// it spends one more per 1,024 characters
const reread = (ws) => 1 + (ws.length >> 5) + (ws.reduce((n, w) => n + w.length, 0) >> 10);
function findRuns(args, depth = 0) {
  const out = [];
  // a loop, not push(...runs), which overflows the stack past about 120,000 commands (O6). B3 r6 (run 20261207-1645-6974, review round 6):
  // Before, a find was read again here at each level with no work budget spent; now that spends one unit per 32 words, and once the budget
  // is spent the find is not read: it counts as deleting (null), from every path its words name (argPaths, as an rm's), so its starting
  // points and the paths its own words name are still checked, also ones relative to a cd, which only classify() follows (what a script it
  // runs names is not read)
  const nested = (c, tag) => {
    // B3 r7 (review round 7): at least one unit per re-read, or a find of under 32 words is read again for free. B3 r8 (run
    // 20261207-1645-6974, review round 8): Before, from the work budget; now from REREADS, and a find it cuts short is marked (cut). B3 r9
    // (run 20261207-1645-6974, review round 9): Before, a cut find's words were read as written, so its sh -c script was one word and a
    // run-state delete there through a link to .git or below cd .git passed after nests that spend REREADS (asked; silent with the guard
    // off) where 2e9a638 denied it; now a word holding a blank is split as an unread script is (unreadWords) before its paths are read.
    // T0 (run 20261211-1105-e734): from FINDS now (see WORK_BUDGET), and each word split once per call (unreadPaths)
    const a = c.argv.slice(1), cut = (finds.left -= reread(c.argv)) < 0, runs = cut ? [null] : findRuns(a, depth + 1);
    if (cut) limit('work budget');
    out.push({ ...c, ...tag, from: cut ? unreadPaths(a) : deletesFrom(a, runs), cut }); for (const x of runs) out.push(x);
  };
  for (const c of findCommands(args)) {
    // T2 (run 20261211-1105-e734): each command carries which find's slice it came from (sc), that find's words (of) and whether it runs in
    // each found file's folder (dir): U5's reading of a cd in a script and of -execdir
    // fix round 4: a script only after --rcfile f or --init-file f (shell.mjs's late) is read as fix round 3 read it
    const n0 = normalize(c, new Map()), n = n0.script === undefined && n0.late ? { ...n0, ...n0.late } : n0, tag = { dir: c.dir, sc: ++slices, of: args };
    if (n.script === undefined) {
      if (n.argv[0] !== 'find') out.push({ ...n, ...tag });
      else if (depth < 5) nested(n, tag);
      else { limit('depth limit'); out.push({ ...n, ...tag }, null); }
      continue;
    }
    // Ledger r11 (run 20261207-1645-6974, review round 11): Before, a script was read from the work budget, which 035b9ee never spent on it (a
    // find whose sh -c script calls a function of 1,000 commands 150 times, then rm -rf L/<state> through a link to .git: asked where 035b9ee
    // denied it); now from MORE
    // r13 (run 20261207-1645-6974, the session after review round 12): Before, a parse that threw here (a $( ) or backtick of 150,000 commands
    // overflows nested()'s spread) ended the whole classification, so what followed the find was asked (silent with the guard off) where 035b9ee,
    // which never read find scripts, denied it; now the script is left unread, its error recorded, and the classification goes on
    let r = null;
    // r14 (the session after review round 13): a parse that throws spends nothing before it throws, so the same script read again (26 calls
    // of a function: 14-16 s) threw each time; now a throw spends what is left of MORE, and the scripts after it in this pass are left unread.
    // T0 (run 20261211-1105-e734): Before, from MORE, and a script was parsed whole while any of the budget was left (one of 900 KB: 0.8 s);
    // now from FINDS, and a script FINDS cannot pay to parse is left unread and spends what is left of it, as a throw does
    if (depth < 5 && finds.left < n.script.length >> 5) finds.left = -1;
    // M1 (fix round 1): an sh -c script with words after it is read as the command it is, so that they are substituted into it ($1, "$@")
    const src = n.rest?.length ? c.map((w) => `'${w.replace(/'/g, `'\\''`)}'`).join(' ') : n.script;
    if (depth < 5 && finds.left >= 0) try { r = commandsOf(src, finds, depth + (src === n.script), undefined, redo); } catch (e) { caught.push(show(e?.message ?? e, 160)); finds.left = -1; }
    if (finds.left < 0 || redo.left < 0) limit('work budget');
    else if (!r || r.deep) limit('depth limit');
    if (!r || r.deep || finds.left < 0) out.push(null);
    const loops = loopVars(r?.commands);
    if (loops.length) tag.loops = loops;
    for (const c of r?.commands ?? []) if (c.argv[0] === 'find') nested(c, tag); else out.push({ ...c, ...tag });
  }
  return out;
}
let slices = 0;
// what deletes or overwrites the files a find finds: {} where find puts each, or a positional parameter, where sh -c '…' _ {} puts it
// T2 (e) (run 20261211-1105-e734): Before, only a whole word {} or $1-$9, $@ and $* was what a find found, so cp x ./{}, cp x {}.bak, a script's
// "$0" and a for loop's variable (for f; do cp /dev/null "$f"; done) overwrote the run state with no deny, as did a redirect (: > "$1") and sed -i or
// perl -i; now each of them counts anywhere in a word, and a command's output redirects and in-place edits are wipes
// fix round 3 (security r3 M2): every spelling of a positional parameter (shell.mjs's POSITIONAL_ANY: "${1:-x}", $argv …)
// fix round 4 (security r4 M2): and the start of one in any spelling (shell.mjs's rule A: ${1:-${x}}, ${@[1]}, ${(q)1}), read as what the find found
const FOUND = new RegExp(String.raw`\{\}|${POSITIONAL_ANY}|${startIn([]).source}`);
const FOUND_ALL = new RegExp(String.raw`\{\}|${POSITIONAL_ANY}`, 'g');
const DELETES = (w) => w === '-delete' || w === '-rm';
// fix round 2 (spec r2 MAJOR-2): an in-place edit: sed's, perl's or ruby's -i (alone or in -pi, -i.bak), --in-place, and gawk's or awk's -i inplace
// (--include=inplace); the scan reads the same words in a segment
// fix round 3 (spec r3 MAJOR-1): perl's and ruby's -0 and perl's -l take digits, so a cluster may hold them before the i (-0pi, -0777pi)
// fix round 4 (security r4 M4): BSD sed's -I (macOS's /usr/bin/sed) edits in place too (perl's -I names an include folder)
const IN_PLACE = /^-[a-zA-Z0-9]*i|^--in-place/, INPLACE_AWK = /^(?:-i|--include=?)?inplace(?:\.awk)?$/, SED_I = /^-[a-zA-Z0-9]*I/;
const inPlace = (n, a) => (['sed', 'perl', 'ruby'].includes(n) && a.some((w) => IN_PLACE.test(w) || (n === 'sed' && SED_I.test(w)))) || (/^g?awk$/.test(n) && a.some((w) => INPLACE_AWK.test(w)));
/** The variables a script's for loops take the found files in (for f; do …, for f in "$@"; do …) */
const loopVars = (cs) => (cs ?? []).filter((c) => c.argv[0] === 'for' && c.argv.length > 1 && (c.argv.length === 2 || (c.argv[2] === 'in' && c.argv.slice(3).some((w) => FOUND.test(w))))).map((c) => c.argv[1]);
// fix round 3: a variable a word names ($v, ${v}, ${v<op>…}), looked up among a slice's loop variables (one set per slice), so that a word costs
// its length, not its length for each loop (before, a word was searched once per loop variable, and for $v also matched $vx, another variable)
const VAR_REF = /\$(?:\{([A-Za-z_]\w*)(?:[-:=+?#%/^,@][^{}]*)?\}|([A-Za-z_]\w*))/g, loopSets = new WeakMap();
const loopSet = (loops) => { let s = loopSets.get(loops); if (!s) loopSets.set(loops, (s = new Set(loops))); return s; };
// fix round 4 (security r4 M2): a loop variable is found from the start of a reference on, in any spelling (${f[0]}, ${f[@]}, ${f[1,-1]}, ${(q)f})
const VAR_START = /\$\{?(?:\([^)$]*\)|[~=^!#])*([A-Za-z_]\w*)/g;
const found = (w, loops) => FOUND.test(w) || (loops?.length > 0 && [...w.matchAll(VAR_START)].some((m) => loopSet(loops).has(m[1])));
/** w with what the find finds replaced by .git, to test whether it may name the run state: rm -rf {}/make-it-ship below a find of .git */
const asGit = (w, loops) => { const x = w.replace(FOUND_ALL, '.git'); return loops?.length ? x.replace(VAR_REF, (m, a, b) => (loopSet(loops).has(a ?? b) ? '.git' : m)) : x; };
const wipes = (c) => { const [n, ...a] = c.argv, f = (w) => found(w, c.loops); return /^(?:rm|rmdir|unlink|shred|truncate|mv)$/.test(n) || (n === 'find' && a.some(DELETES))
  || (['cp', 'install', 'ln', 'rsync'].includes(n) && f(a.at(-1) ?? '')) || (n === 'tee' && a.some(f)) || (n === 'dd' && a.some((w) => w.startsWith('of=') && f(w.slice(3))))
  || (inPlace(n, a) && a.some(f)) || outputs(c.redirects ?? [], c.inputs).some(f); };
// T2 (run 20261211-1105-e734): Before, the starting points were the words after the leading options that did not start with - and were no pattern's
// value, so a value-taking primary's value read as the next primary's (find . -printf -name <state> -rm, find . -name -name <state> -delete, -fprintf,
// BSD's -f after the first word, -f<state> attached) hid the state; now the words are read left to right: -printf, the patterns, -regextype and -D take
// a value that names nothing, -fprintf one that does and a format, BSD's -f one value or an attached one, and an unknown dash word one value (fail
// safe: it counts as a starting point), and a word that is none of these is a starting point. -delete and -rm still delete wherever they stand
// (find <state> -printf -delete), the values of -newer and -samefile and -files0-from (a list the guard reads no file of) count as starting
// points, and so do the words of what -exec runs (the more restrictive reading of B1 r5). own: the words outside any -exec
const FIND_FLAGS = /^(?:--|-(?:not|and|or|a|o|true|false|prune|print0?|ls|delete|rm|quit|empty|executable|readable|writable|nouser|nogroup|depth|d|xdev|mount|follow|daystart|ignore_readdir_race|noignore_readdir_race|noleaf|nowarn|warn|help|version|[HLPEXsx]|O\d+))$/;
const FIND_NAMES_NOTHING = /^-(?:printf|regextype|D|i?name|i?path|i?wholename|i?regex|i?lname)$/;
const namesGit = (v) => stateWord(v) || /(?:^|\/)\.git(?:\/|$)/i.test(v);
function findStarts(args) {
  const own = [], run = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-(?:exec|execdir|ok|okdir)$/.test(a)) { while (++i < args.length && args[i] !== ';' && !(args[i] === '+' && args[i - 1] === '{}')) if (!/^-|^[(!]$/.test(args[i])) run.push(args[i]); }
    // m1 (fix round 1 of run 20261211-1105-e734): a -printf format or an -fprintf one that names the run state or a .git path still counts, as
    // f8e49bd read it (find . -printf <state> -delete deletes it: find . reaches .git), fail safe as the values of -newer and -samefile
    else if (FIND_NAMES_NOTHING.test(a)) { if (a === '-printf' && i + 1 < args.length && namesGit(args[i + 1])) own.push(args[i + 1]); i++; }
    else if (a === '-fprintf') { if (i + 1 < args.length) own.push(args[i + 1]); if (i + 2 < args.length && namesGit(args[i + 2])) own.push(args[i + 2]); i += 2; }
    else if (/^-f(?!(?:print0?|printf|ls|ollow|type|alse|iles0-from)$)./.test(a)) own.push(a.slice(2));
    else if (FIND_FLAGS.test(a) || /^[(!]$/.test(a)) continue;
    else if (a.startsWith('-')) { if (i + 1 < args.length) own.push(args[++i]); }
    else own.push(a);
  }
  return { own, run };
}
function deletesFrom(args, runs) {
  if (!args.some(DELETES) && !runs.some((c) => !c || wipes(c))) return [];
  const { own, run } = findStarts(args);
  return [...own, ...run];
}
/** Ledger r11 (run 20261207-1645-6974, review round 11): the starting points 035b9ee looked up from the work budget, as its deletesFrom read
 *  them: a find's with -delete, or -exec or -execdir running rm, the words after the leading options up to the first starting with -, ( or !,
 *  and the value of BSD's -f */
function baseStarts(args) {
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

/** T1 (run 20261211-1105-e734): the commands of classifyCommands to check, in order, for one loop over them. A command the re-reading made (again)
 *  is checked as any, and the work its checks spent (a path in a deep directory: 10,000 units, 30 ms) is charged to RECHECKS, a fifth of it, since
 *  REDO paid for making it and not for checking it; once RECHECKS is spent the commands the re-reading made after that are left unchecked (035b9ee
 *  never read them) and the classification is cut short, as the reading itself is */
// B1 (fix round 1 of run 20261211-1105-e734): Before, those checks spent the work budget, which 035b9ee's checks spend, and RECHECKS was charged
// after them, so one command a re-reading made (cp x "$1" with a path of 20,000 levels) spent it all and 035b9ee's deny after it (rm -rf L/<state>
// through a link to .git) was lost; now the work budget is swapped for one of RECHECKS's size while such a command is checked, and RECHECKS is
// charged what that one spent: 035b9ee's commands, which shell.mjs keeps besides this run's, are checked on the work budget alone. PATHS and
// JOINS, which 035b9ee's checks spend too, are swapped the same way for pools of a quarter of their size, per pass
let repaths = PATHS >> 2, rejoins = JOINS >> 2;
function* metered(commands) {
  for (const c of commands) {
    if (!c.again) { yield c; continue; }
    if (rechecks.left < 0) { limit('work budget'); continue; }
    const saved = [work, paths, joins], start = rechecks.left * 5;
    work = { left: start }; paths = repaths; joins = rejoins;
    try { yield c; } finally {
      if (work.left < 0) limit('work budget');
      rechecks.left -= Math.ceil((start - work.left) / 5) || 0;
      repaths = paths; rejoins = joins;
      [work, paths, joins] = saved;
    }
  }
}
/** B2 (fix round 1): before c is checked, the child shells (sub, shell.mjs) the commands before it ran in and c does not are left, each restoring
 *  what save() gave when it was entered (restore), and the ones c runs in entered: stack holds [child shell, saved] from the outermost */
function shells(c, stack, save, restore) {
  const chain = [];
  for (let s = c.sub; s; s = s.up) chain.push(s);
  chain.reverse();
  let k = 0;
  while (k < stack.length && k < chain.length && stack[k][0] === chain[k]) k++;
  while (stack.length > k) restore(stack.pop()[1]);
  for (; k < chain.length; k++) stack.push([chain[k], save()]);
}
// r12 (run 20261207-1645-6974, review round 12): Before (Ledger r11-r11d), the commands of a reading only this run makes (zsh's second reading,
// all of a text 035b9ee read otherwise) were marked and their expansion and checks spent MORE, and 035b9ee's reading was merged in here; now
// classifyText classifies 035b9ee's reading in a pass of its own first, so this one spends the work budget on every command, as 035b9ee did
function classifyCommands(cmd, ctx, cwd) {
  const { commands, text, functions, deep: unread } = commandsOf(cmd, work, 0, undefined, redo);
  if (work.left < 0 || redo.left < 0) limit('work budget'); // T1: or the re-reading of substituted arguments (REDO) // G22: expansion stopped; every command parsed is still classified below
  // U1 r2 (run 20261207-1645-6974, review round 2): Before, a body nested past the levels commandsOf reads passed with no trace (six evals
  // before a force push to main); now the classification is cut short as at the work budget: the scan decides, else a fail-closed ask. Past
  // the budget only the budget is named, as it cuts the classification short already (a blowup's body calls itself)
  else if (unread) limit('depth limit');
  // Heredoc bodies are data (plans, reviews) and are excluded from `text`.
  if (bashState(text)) return deny('run state is written only by mis.mjs; use `mis status` to read it');
  for (const c of commands) if (c.redirects.some(bashState)) return deny('run state is written only by mis.mjs');
  let dir = cwd;
  // Run state reached by a path (G18): the shell's directory is followed through cd (builtin cd too, G25) and pushd with a literal
  // target (null once it cannot be: $X, a backtick, cd -, popd), and each cd/pushd target, redirect target, rm/mv/cp/rsync/ln/install
  // path (a --x=value option's value too, Q19) and starting point of a find that deletes is checked as written, resolved against it
  // (./ and // gone) and through links. A redirect writes one file, so only the run state itself (runs/, current) counts for it, as for
  // Write and Edit
  let at = cwd, atNames = null, clear = [new Set(), new Set()];
  // B2 and M1 (fix round 1 of run 20261211-1105-e734): pre: what the folders a relative cd named since the directory became unknown hold, judged by
  // name (null: the directory is known, or no cd since): git, a .git segment, and state, one and then a make-it-ship segment after it. Before, a
  // path relative to an unknown directory was tested as written (f(){ cd "$1"; rm -rf make-it-ship; }; f .git passed); now one that, joined to
  // them, may be the run state counts as it. A cd after noglob, nocorrect or - moves zsh's shell, not bash's: the directory is kept (bash) and the
  // folder is unknown too (zsh), judged by name as may be below .git (git), as U5 judges what -execdir runs
  let pre = null;
  // fix round 2 (D-20261211-f860): alt: the folder a cd, pushd or popd only this run reads (again) may have moved the shell to, judged by name as
  // may be below .git, as pre is (null: none). Before, such a command moved the directory 035b9ee's commands are judged in (f(){ "$@"; }; cd .git;
  // f eval 'pushd /tmp; popd'; rm -rf <name> passed); now it moves nothing 035b9ee followed, and alt judges what follows by name besides
  let alt = null, mine = false;
  const byName = (s, n) => s !== null && (gitThenState(n) || s.state || (s.git && STATE_SEGMENT.test(n)));
  const named = (h) => {
    if ((pre === null && alt === null) || isAbsolute(h)) return [];
    const n = h.length > LONG ? h : normalPath(h);
    return byName(pre, n) || byName(alt, n) ? [STATE_FORM] : [];
  };
  const preStep = (h) => { pre = { git: pre.git || GIT_SEGMENT.test(h), state: pre.state || (pre.git && STATE_SEGMENT.test(h)) || gitThenState(h) }; clear = [new Set(), new Set()]; };
  // S1 r10 (run 20261207-1645-6974, review round 10): Before, every path was resolved against the shell's directory and tested in three forms,
  // so a cut find's 30,000 words below a cd into 20,000 missing levels took 17 s; now a path is tested as written only where no other form can
  // hold the run state: every run-state pattern needs a segment ending in .git and, after it, one that is make-it-ship (gitThenState), so the
  // directory must hold both in that order, or a .git segment with the name in the path, or the path both (a repository below a folder named
  // make-it-ship, as this one, holds the name before .git); and once the budget of its lookup is spent the lookup follows no link (save a cached
  // one that led into the run state). A path whose lookup that budget charges (the cost counts its length) is resolved without PATHS; another,
  // or one whose lookup is cached, spends PATHS below a long directory. atNames: whether the directory holds a .git segment, and one followed by
  // the name (null: not read yet; read once, and kept as cd steps add segments; a .. segment only makes it hold more than it does)
  // R3 r11 (run 20261207-1645-6974, review round 11): Before, every word was normalized, and Node's normalize reads the text again for each
  // leading .. segment, so after a blowup cd ../ repeated 500,000 times gave no decision within 15 s where 035b9ee denied the force push after
  // it in 0.8 s; now a word longer than LONG is read as written. That can only make names() hold more: normalizing keeps or drops whole
  // segments in order and makes none, so the written word holds every segment, and in the same order, that its normal form holds
  const names = (h) => {
    const n = h.length > LONG ? h : normalPath(h);
    if (gitThenState(n)) return true;
    if (at === null || isAbsolute(h)) return false;
    const an = atNames ?? (at.length > SHORT && (paths -= at.length) < 0 ? [true, true] : [GIT_SEGMENT.test(at), gitThenState(at)]);
    if (!mine) atNames = an;
    return an[1] || (an[0] && STATE_SEGMENT.test(n));
  };
  const forms = (p, look = true) => {
    const h = expandHome(p), once = look === 'once', left = once ? finds.left : work.left, more = named(h);
    if (left < 0 && !(once && followed) && !names(h)) return [p, ...more];
    const a = at === null && !isAbsolute(h) ? null : left >= 0 && paths >= 0 ? resolve(at ?? sep, h) : against(at ?? sep, h);
    // r10b (run 20261207-1645-6974, the session after review round 10, concern 1 of its report): Before, a path past PATHS was tested as
    // written only, so a run-state delete after paths that spent PATHS below a long directory (a cd into a.git/ and 20,000 levels, 4,000
    // paths, then cd .git; rm -rf <the name>) was asked where 035b9ee denied it in 4 s; now a path past PATHS whose forms may hold the run
    // state (names) counts as it, as a path past LOOKS counts as written
    if (a === null) return at !== null && names(h) ? [p, STATE_FORM] : [p, ...more];
    const r = once ? realOnce(a) : real(a);
    if (left >= 0 && (once ? finds.left : work.left) === left && (at ?? '').length > SHORT) paths -= a.length; // a cached lookup charged nothing
    return [p, a, r, ...more];
  };
  // S1 r10: clear holds, per kind of lookup, the paths found no run state below the current directory, which a later check of that kind cannot
  // find otherwise (its lookup gives the same, and once its budget is spent the path is tested as resolved before): thousands of nests repeat a
  // few, each read again in full before
  const inState = (p, look = true) => {
    const c = clear[look === 'once' ? 1 : 0];
    if (c.has(p)) return alt !== null && named(expandHome(p)).length > 0; // fix round 2: alt may have come after the path was found clear
    const s = forms(p, look).some((x) => STATE_PATH.test(x) || STATE_DIR.test(x));
    if (!s && !mine) c.add(p);
    return s;
  };
  const managed = ([n, ...args], look = true) => ['rm', 'mv', 'cp', 'rsync', 'ln', 'install'].includes(n) && args.some((a) => STATE_DIR.test(a) || argPaths(a).some((p) => inState(p, look)));
  // T2 (run 20261211-1105-e734): what a find runs, read against the run state beyond a top-level command's paths. found: a command whose words,
  // with what the find finds put as .git, name the run state (rm -rf {}/make-it-ship below a find of .git). U5: -exec and -ok scripts run in the
  // shell's directory, so a literal cd in one is followed from it as a top-level cd is; -execdir and -okdir (and what follows a cd that is no
  // literal) run where the file is found, so their commands are judged by name (a make-it-ship below .git) when a starting point's words
  // name .git, holds a .git entry (one lookup, from FINDS) or is the repository root or one of its ancestors (a comparison of real paths)
  const KEPT = ['rm', 'mv', 'cp', 'rsync', 'ln', 'install'];
  const foundState = (c) => KEPT.includes(c.argv[0]) && c.argv.slice(1).some((a) => (FOUND.test(a) || c.loops?.length) && argPaths(a).some((p) => { const x = asGit(p, c.loops); return x !== p && stateWord(x); }));
  let rootReal = null;
  const entries = new Map();
  const nearGit = (own, from) => own.some((st) => {
    if (/(?:^|\/)\.git(?:\/|$)/i.test(st)) return true;
    // the shell's directory is unknown, or M2 (fix round 1): the starting point is one the shell expands first ($PWD, $(pwd), ~+): it cannot be
    // read, judged by name
    if (from === null || /[$`]|^~[+-]?(?:\/|$)/.test(st)) return true;
    const r = realOnce(resolve(from, expandHome(st)));
    rootReal ??= ctx.repoRoot ? realish(ctx.repoRoot) : '';
    if (rootReal && (r === sep || (rootReal + sep).startsWith(r + sep) || rootReal === r)) return true;
    if (!entries.has(r)) { finds.left -= REALISH; entries.set(r, finds.left >= 0 && lstatSync(join(r, '.git'), { throwIfNoEntry: false }) !== undefined); }
    return entries.get(r);
  });
  const nearHit = new Map(), findRunsOf = new Map();
  const execState = (runs) => {
    let sc, st = null;
    for (const c of runs) {
      if (!c || finds.left < 0) continue;
      if (c.sc !== sc || st === null) { sc = c.sc; st = { dir: c.dir ? null : at, pre: '', free: c.dir === true || at === null }; }
      const b = c.argv[0] === 'builtin' ? 1 : 0, n = c.argv[b];
      if (n === 'cd' || n === 'pushd') {
        const a = c.argv.slice(b + 1), t = a.find((x) => x === '-' || !x.startsWith('-')) ?? '~';
        if (t === '-' || /[$`]/.test(t)) { st.dir = null; st.pre = ''; st.free = true; continue; }
        const h = expandHome(t);
        if (isAbsolute(h)) { st.dir = resolve(h); st.pre = ''; } else if (st.dir !== null) st.dir = resolve(st.dir, h); else st.pre = st.pre ? `${st.pre}/${h}` : h;
        continue;
      }
      // M2 (fix round 1): Before, only rm, mv, cp, rsync, ln and install were judged here, so a find that deletes (cd .git && find <name> -delete,
      // -execdir find <name> -delete) passed; now such a find is judged like rm, from the starting points it deletes below (findRuns' from)
      const del = n === 'find' ? c.from ?? [] : null;
      if (!KEPT.includes(n) && !del?.length) continue;
      const words = del ?? c.argv.slice(b + 1).flatMap(argPaths);
      if (st.dir !== null && st.dir !== at) { const sv = [at, atNames, clear]; at = st.dir; atNames = null; clear = [new Set(), new Set()]; try { if (del ? del.some((p) => STATE_DIR.test(p) || inState(p, 'once')) : managed(c.argv, 'once')) return true; } finally { [at, atNames, clear] = sv; } }
      if (st.dir === null) {
        if (words.some((p) => stateWord(normalPath(st.pre ? `${st.pre}/${p}` : p)))) return true;
        if (st.free) {
          // the starting points are read only for a command whose words name the run state once the folder is .git
          if (!words.some((p) => stateWord(normalPath(`.git/${st.pre ? `${st.pre}/` : ''}${p}`)))) continue;
          if (!nearHit.has(c.of)) nearHit.set(c.of, nearGit(findStarts(c.of).own, at));
          if (nearHit.get(c.of)) return true;
        }
      }
    }
    return false;
  };
  const subs1 = [];
  for (const c of metered(commands)) {
    shells(c, subs1, () => [at, atNames, clear, pre, alt], (x) => { [at, atNames, clear, pre, alt] = x; });
    mine = c.again === true;
    const { argv: raw, redirects } = c;
    // a quoted newline before the command ($'\n'…) is a word of its own (shell.mjs); builtin cd is cd (G25, run 20261126-1721-6473)
    const ws = joined(raw).argv, w = ws[0] === 'builtin' ? ws.slice(1) : ws, [n, ...args] = w, runs = n === 'find' ? findRuns(args) : [];
    if (n === 'find') findRunsOf.set(raw, runs);
    // U2 r2 (run 20261207-1645-6974, review round 2): Before, a run-state path in what a find runs was not read (find . -maxdepth 0 -exec rm
    // -rf <state> \;); now each command a find runs is checked as a top-level command is (B2 r5: a find among them by what it deletes from).
    // B3 r6 (run 20261207-1645-6974, review round 6): Before, the starting points were checked again for each find that holds them, once per
    // level of finds run directly (each check a path lookup); now each word once per command (a Set)
    const from = n === 'find' ? new Set(deletesFrom(args, runs)) : null;
    if (from) for (const c of runs) for (const p of c?.from ?? []) from.add(p);
    // B3 r8 (run 20261207-1645-6974, review round 8): Before, the budget cut a find short only once the work budget was spent, where a path
    // is no longer looked up; now that REREADS cuts it, looking its paths up spent the work budget (a lookup or more per cut nest, so many
    // nests left mis detach -- unread again). So a find with a cut one among what it runs has its paths checked as written and against
    // cd, not looked up, as before (a link to .git there is not followed, as past the work budget). B3 r8b (the session): now each distinct
    // path there is looked up once per call from LOOKS (realOnce), so a link to .git is followed again, and the paths of what the find runs too.
    // Ledger r11 (run 20261207-1645-6974, review round 11): Before, the starting points 035b9ee looked up from the work budget spent LOOKS
    // after a cut find, and the paths 035b9ee never looked up spent the work budget otherwise, so either cut came before a lookup 035b9ee made
    // (find p0 … p8999 -exec mv {} x \; then rm -rf L/<state>, or a cut find of 9,000 paths then find L/<state> -delete: asked where 035b9ee
    // denied them); now those starting points (baseStarts) are looked up from the work budget as 035b9ee did, every other path of a find from LOOKS
    const base = n === 'find' ? baseStarts(args) : [];
    for (const p of base) from.delete(p);
    if (managed(w) || base.some((p) => inState(p)) || (from && ([...from].some((p) => inState(p, 'once')) || runs.some((c) => c && (managed(c.argv, 'once') || foundState(c)))))
        || (runs.length && execState(runs))) {
      return deny('run state is managed only by mis.mjs (deleting or moving it destroys the run history)');
    }
    if (redirects.some((t) => forms(t).some((x) => STATE_PATH.test(x)))) return deny('run state is written only by mis.mjs');
    if (!['cd', 'pushd', 'popd'].includes(n)) continue;
    const ts = n === 'popd' ? [] : args.filter((w) => w === '-' || !w.startsWith('-'));
    // every target is checked (bash's cd takes the first, zsh's two-word cd substitutes) before the directory becomes unknown, also
    // by name below a .git/ as d033848 did (an expansion glued to it, a bare repository's <name>.git/make-it-ship)
    if (ts.some((t) => inState(t) || GIT_NAMED.test(t))) return deny('run state is written only by mis.mjs');
    const t = n === 'popd' || ts.length > 1 ? '-' : ts[0] ?? (n === 'cd' ? '~' : '-');
    // B2 (fix round 1): noglob cd …: bash's directory stays, zsh's is unknown. Fix round 2: so for every cd, pushd and popd only this run reads
    if (mine) { alt = { git: true, state: alt?.state === true }; continue; }
    if (t === '-' || /[$`]/.test(t)) { at = null; pre = { git: false, state: false }; continue; }
    // S2 r10 (run 20261207-1645-6974, review round 10): Before, each cd resolved the whole directory again (25,000 cd steps of one level, 147 KB:
    // 24 s with the second reading below); now a relative target is appended as written, which resolves the same, as every check resolves the
    // directory with the path it tests, and an absolute one is resolved alone (its own length, so no budget). S2 r11 (run 20261207-1645-6974,
    // review round 11): Before, a target with an empty, . or .. segment was appended too, so the directory grew with text resolving drops (cd ./
    // repeated 500,000 times: 1 MB) and each later check resolved all of it while its lookup was charged for the short path it resolves to (20,000
    // paths: 16 s, where 035b9ee took 0.4 s); now such a target is resolved as 035b9ee resolved every cd target, at its cost (the directory's
    // length a step), and only plain names are appended, which resolve() keeps as written. atNames is kept as for an appended target: resolving
    // drops segments and keeps the rest in order, so it can only hold more than the directory does (read again, a step below a long directory
    // spent PATHS each, and 160,000 cd . took every later path for the run state)
    const h = expandHome(t);
    if (isAbsolute(h)) { at = resolve(h); atNames = null; pre = null; } else if (at !== null) { at = PLAIN.test(h) ? `${at}${sep}${h}` : resolve(at, h); if (atNames) atNames = [atNames[0] || GIT_SEGMENT.test(h), atNames[1] || (atNames[0] && STATE_SEGMENT.test(h)) || gitThenState(h)]; }
    if (pre !== null && !isAbsolute(h)) preStep(h);
    if (alt !== null) alt = isAbsolute(h) ? { git: true, state: false } : { git: true, state: alt.state || STATE_SEGMENT.test(h) || gitThenState(h) };
    if (clear[0].size || clear[1].size) clear = [new Set(), new Set()];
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
  // made: dir is a path resolve() made here (or one joined to it as resolve() joins); missing: whether it is no directory (null: not read yet)
  let made = false, missing = null;
  const positional = commands.some((c) => setsPositional(c)); // "$@" here may be the shell's own parameters, not a wrapper's
  const fromVar = sameCommandVars(commands); // B4: variables set earlier in this command, for the --input/--plan value check
  // O2 (run 20261207-1645-6974): whether a command moves the shell (cd, pushd, popd, builtin cd, env -C), after which dir may be stale (a
  // subshell's cd, builtin cd and cd $X are not followed below): gitFile then looks no source up
  const moves = commands.some(({ argv, chdir }) => { const [a, b] = joined(argv).argv; return chdir || ['cd', 'pushd', 'popd'].includes(a === 'builtin' ? b : a); });
  // G22 (T2 review): what reads every command or the whole text is read once here, not again for each command that needs it (a text
  // of repeated commands made that quadratic). misVars: the names assigned a value naming mis.mjs in the same segment (X=…mis.mjs,
  // X+=(…mis.mjs)), at the start of the text or after a blank, ( or separator
  const launch = launchOverride(commands), xargs = /\bxargs\b/.test(text), team = /\bMIS_TEAM_WORKER_CMD=/.test(text), skill = /\bMIS_SKILL_TEST_CMD=/.test(text);
  const attended = /attended/i.test(cmd), openai = /\bMIS_OPENAI_BASE_URL=(\S+)/.exec(text)?.[1], misVars = new Set();
  for (const s of text.split(/[;&|\n]/)) for (const v of s.slice(0, s.lastIndexOf('mis.mjs') + 1).matchAll(/(?<![^\s(])(\w+)\+?=/g)) misVars.add(v[1]);
  const hidden = commands.some(({ env: e = [] }) => e.some((x) => /^[A-Za-z_]\w*=$/.test(x))); // an empty-valued X=, for an empty program word below
  const subs2 = [];
  for (const c of metered(commands)) {
    shells(c, subs2, () => [dir, made, missing, lost], (x) => { [dir, made, missing, lost] = x; });
    const { argv: raw, redirects, inputs, env = [], chdir } = c;
    const { argv: ws, dropped } = joined(raw);
    if (['cd', 'pushd', 'popd'].includes(ws[0])) {
      // S2 r10: Before, each cd resolved the whole directory again; now an absolute target is resolved alone, one of plain names is joined to a
      // directory resolve() made here as resolve() joins it, and another is resolved against the directory. S2 r11 (run 20261207-1645-6974,
      // review round 11): Before, that other target was resolved from PATHS, past which the directory was no longer followed, so after cd steps
      // that spent it (cd . 200,000 times in a real folder, then cd ../../..) cp -r x/.git realdir looked realdir up in the stale directory and
      // passed, and a stored command was read from it, where 035b9ee denied both; now it is resolved as 035b9ee resolves every cd target (at
      // 035b9ee's cost, the directory's length a step), and only what 035b9ee loses is lost (cd -, $X, a backtick, pushd, popd)
      // B2 (fix round 1): noglob cd …: bash's directory stays. Fix round 2 (D-20261211-f860): so it does for every cd, pushd and popd only this run
      // reads (again): dir and lost stay as 035b9ee had them
      if (c.again) continue;
      const x = ws[0] === 'cd' && ws[1] && ws[1] !== '-' && !/[$`]/.test(ws[1]) ? ws[1].replace(/^~/, homedir()) : null;
      const to = x === null ? null : isAbsolute(x) ? resolve(x) : made && PLAIN.test(x) ? `${dir === sep ? '' : dir}${sep}${x}` : resolve(dir, x);
      if (to === null) lost = true; else { dir = to; made = true; missing = null; }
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
      if (c.only) continue; // M1 (fix round 1): a command read for its denies only (shell.mjs)
      // G21 (b): in a run the form may be mis approve plan: its own ask is marked, or the marker joins an earlier command's ask
      if (verdict.decision === 'allow' && hidden) verdict = marked(ask('a command whose name the guard reads as empty (an array assignment it cannot follow, such as M=(…); $M …): it could run anything, mis approvals included — needs your approval'), ctx.activeRun);
      else if (ctx.activeRun && hidden) verdict = also(verdict);
      continue;
    }
    const m = misSub(ws, functions);
    // M9 r2 N3: mis options that write to a path of your choice (detach --log, browse screenshot, --out=...) count as writes
    const misPaths = (m ?? []).flatMap((w) => (!w.startsWith('-') ? [w] : /^--[\w-]+=./.test(w) ? [w.slice(w.indexOf('=') + 1)] : []));
    const written = [...(redirects ?? []), ...(FILE_WRITER.test(ws[0] ?? '') ? ws.slice(1).filter((w) => !w.startsWith('-')) : []), ...misPaths];
    // S3 r10 (run 20261207-1645-6974, review round 10): Before, every path written was resolved against the shell's directory before any was
    // looked up, also past the work budget (tee of 30,000 paths below a cd into 2,500 missing levels: 25 s); now one at a time, each looked up
    // (and charged) before the next, and past the budget tested as written, as its lookup is skipped there too
    let stored;
    for (const t of written) { const p = work.left < 0 ? t : resolve(dir, t.replace(/^~/, homedir())); if (isStored(p)) { stored = p; break; } }
    const errs = caught.length; // G21 (c): whether a rule of this command threw
    let r = pick([() => careful(ws, ctx, dir, functions), () => otherModelTeam(m, team), () => browserLaunchOverride(m, launch), () => misInner(m, skill, ctx, dir),
      () => storedMis(m, ctx, dir, openai, env, () => lost || chdir || (dir !== cwd && (missing ??= dir.length > LONG || !existsSync(dir)))), () => externalMis(m, dir, openai, env), () => unresolvedSub(m, positional, ctx.activeRun),
      () => hiddenUnattended(m, fromVar, attended), () => outsideRepoMis(misSub(ws, functions)), () => lastingChange(ws, misSub(ws, functions), xargs, outputs(redirects, inputs), dir, ctx),
      () => gitFile(ws, redirects, inputs, dir, !moves), () => (ctx.activeRun ? runOnly(ws, ctx, functions) : allow), () => findPushes(findRunsOf.get(raw), ctx)]);
    // bash and zsh drop an empty unquoted expansion: '' here or $X that this command sets empty anywhere, and before the program or
    // between git and its subcommand also a word that may be empty (unexpanded, G12). A careful rule's deny on the words without them
    // wins (G18); the other rules keep the words (mis $S plan with S=(approve) still asks as before)
    // S14 r10 (run 20261207-1645-6974, review round 10): Before, each $X word was looked for in the list of the command's assignments (300,000
    // empty ones before 25,000 $X words: 16 s); now in a set of them
    const empties = new Set(env), blank = (w) => { const x = /^\$\{?(\w+)\}?$/.exec(w)?.[1]; return w === '' || (x !== undefined && (empties.has(`${x}=`) || fromVar(w) === '')); };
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
    if (c.only) continue; // M1 (fix round 1): a command read for its denies only (shell.mjs)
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
// S4 r10 (run 20261207-1645-6974, review round 10): a directory too long to name anything is read once for all (git finds no repository there,
// so each has the per-user browser): Before, each cd step's directory was read again for an upload after it
const localOnly = (dir) => { const k = dir.length > LONG ? '' : dir; if (!browsers.has(k)) browsers.set(k, localOnlyBrowser(dir)); return browsers.get(k); };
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

/** T2 (b) (run 20261211-1105-e734): Before, a push a find ran (find . -exec git push --force origin main \;) was not read by classify(), only by the scan;
 *  now each git command among what it runs gets the push rule of a top-level one: a force push to the default branch is denied, and in a run any other
 *  push asks (outside one it is allowed unless forced or the pre-push scan found secrets, as careful() has it). Only git commands are read, so the 130,000
 *  commands a find may run (B3 r5) cost one comparison each */
function findPushes(runs, ctx) {
  let found = allow; // M1 (fix round 1): a deny wins over an ask before it (git push --force origin "$1", then the same with $1 substituted)
  for (const c of runs ?? []) {
    if (c?.argv[0] !== 'git') continue;
    const g = gitSub(c.argv);
    if (g?.sub !== 'push') continue;
    const r = classifyPush(g.rest, ctx);
    if (r.decision === 'deny') return r;
    if (found === allow && (ctx.activeRun || /force/.test(r.reason) || ctx.pushScan?.findings?.length)) found = r;
  }
  return found;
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
  // G49 (run 20261216-1039-cadc): Before, no mis delegate form asked; now every one but brief, status and providers does (run, ready and a task id hand a task to another model), so a literal prefix cannot list them
  const e = mis[0] === 'delegate' && !['brief', 'status', 'providers'].includes(mis[1]) ? [, `mis delegate ${mis[1] ?? ''} hands a task and its repository content to another model service (codex/gemini/opencode CLI); company policy may forbid it`] : EXTERNAL_MIS.find(hit(mis));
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
  // mis reads only the first --input and the first --plan (flag(); it refuses a repeated one): only their values are exempt. S13 r10 (run
  // 20261207-1645-6974, review round 10): Before, both were looked for once per word and every word was judged though the first reason found is
  // shown (mis start with 100,000 words: 16 s); now each is found once and the words are judged up to the first reason
  const args = mis.slice(1), firsts = ['--input', '--plan'].map((f) => args.indexOf(f)), valueOf = (i) => (i > 0 ? ['--input', '--plan'].find((f, j) => firsts[j] === i - 1) ?? null : null);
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
  let r = null;
  for (let i = 0; r === null && i < args.length; i++) r = why(args[i], i);
  r ??= mis[0] === 'start' && attended // /attended/i over the command text: also split spellings, --un$(printf attended)
    ? 'the command text mentions "attended" but the shell parser shows no exact --unattended word (an array, a ${…} default with a space, $IFS, a split spelling or a `"` inside "$( … )" can hide it)' : null;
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
        : b === 'ingest' && root ? ingestOf(root) : b === 'import' ? [work.left < 0 ? mis[2] ?? '.' : resolve(dir, mis[2] ?? '.')] : []; // S8 r10: as written past the budget
      const remote = ['restore', 'artifacts-init'].includes(b) ? mis[2] : g.artifactsRemote;
      return ` [git remote: ${remote ? show(remote) : 'none'}; gbrain engine: as configured in ~/.gbrain/config.json${['sync', 'ingest', 'import'].includes(b) ? `; files (${fs.length}): ${fs.length ? files(fs, root) : 'none'}` : ''}]`;
    }
    if (a === 'design') return ` [destination: ${show(openai ?? process.env.MIS_OPENAI_BASE_URL ?? 'https://api.openai.com')}]`;
    if (a === 'ask' && b) return ` [to: the ${show(b, 40)} CLI]`;
    if (a === 'pair-agent') return mis.includes('--local') ? ' [no tunnel: 127.0.0.1 only]' : ` [tunnel command: ${show(envOf('MIS_PAIR_TUNNEL_CMD') ?? process.env.MIS_PAIR_TUNNEL_CMD ?? 'ngrok http <port>')}]`;
    if (a === 'canary') {
      const url = mis.slice(1).find((w, i, xs) => /^https?:\/\//.test(w) && !['--pages', '--interval', '--checks', '--max-pages'].includes(xs[i - 1]));
      const pages = String(flagOf(mis, '--pages') ?? (mis.includes('--discover') ? '' : '/')).split(',').filter(Boolean);
      // S15 r10 (run 20261207-1645-6974, review round 10): Before, every page was resolved against the URL though list() shows ten (100,000 pages
      // of a 700 KB URL: 28 s); now only those
      return url ? ` [targets: ${list(pages.map((p, i) => { try { return i < 10 ? new URL(p, url).href : p; } catch { return p; } }))}${mis.includes('--discover') ? `, plus same-origin pages of ${show(url)} found in its sitemap and links` : ''}]` : '';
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
// S4 r10 (run 20261207-1645-6974, review round 10): Before, every command after a cd looked the shell's directory up to pass lost here (a cd
// into a 1 MB name and 300,000 commands: 18 s); now lost is asked for only by a mis command that reads stored commands, and read once a directory
function storedMis(mis, ctx, dir, openai, env = [], lost = () => false) {
  if (!mis || (ctx.depth ?? 0) > 3) return allow; // past the nesting depth: no reading, no recursion (classifyBash asks)
  // M9 r2 N1: fail closed when the guard cannot read the files mis will read
  if (READS_STORED(mis) && (lost() || env.some((e) => /^GIT_(DIR|WORK_TREE)=/.test(e)))) {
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
  'telemetry.enabled', 'simplifier.enabled', 'simplifier.maxFiles', 'loop.max', 'loop.stallLimit', 'parallel.max', 'proactive', 'memory.observe', 'memory.importClaudeMem', 'memory.context', 'memory.contextObservations', 'memory.contextMaxChars',
  'questions', 'planApproval', 'failover.local.model']; // G49: the model name is only a name; G21, G41: switching them off asks through their own rule in lastingChange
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
const GIT_CONFIG = fromFirst(/(?:^|\/)\.git\//, /^\/?\.git\/(?:[^]*\/)?(?:config(?:\.worktree)?$|hooks(?:\/|$))/), GIT_RUNS = ': git runs the commands it names or reads the config files it includes';
// sm4 (run 20261207-1645-6974): Before, a branch named config or hooks (.git/refs/heads/config, .git/logs/refs/heads/hooks) was taken for
// them; now not what is in the refs/ or logs/ folder of the .git itself or of a worktrees/<name> in it (a worktree named refs or logs is no
// such folder). sm4 r1 (run 20261207-1645-6974, review round 1): Before, a submodule's modules/<name>/refs/ and logs/ were left out too, but a
// submodule's name can hold a /, so .git/modules/services/logs/config, the config of a submodule named services/logs, did not ask; now
// nothing under modules/ is left out (a worktree's name has no /), so a branch named config in a submodule asks again, as before this run
const GIT_REFS = fromFirst(/(?:^|\/)\.git\//, /^\/?\.git\/(?:worktrees\/[^/]+\/)?(?:refs|logs)\//);
function protectedFile(abs, repoRoot, b = work) { // b: the budget its lookups spend (Ledger r11)
  const home = lc(homedir()), mh = lc(homeDir()), cds = [...new Set([claudeDir(), join(homedir(), '.claude')].flatMap((c) => [lc(c), lc(real(c, b))]))];
  // O10 (run 20261207-1645-6974): your git configuration, which git reads in every repository (git's own rule: an empty XDG_CONFIG_HOME is unset)
  const gitconfig = [join(home, '.gitconfig'), lc(join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'git', 'config'))];
  for (const shown of new Set([abs, real(abs, b)])) {
    const p = lc(shown), name = basename(p), d = dirname(p);
    if (cds.includes(d) && (/^settings.*\.json$/.test(name) || name === 'claude.md')) return `${shown} is your Claude Code configuration (used by every session)`;
    // skills, agents, commands and rules are instructions in every session; hooks scripts run in every session
    if (cds.some((c) => ['skills', 'agents', 'commands', 'rules', 'hooks'].some((x) => under(p, join(c, x))))) return `${shown} is in your Claude Code configuration (skills, agents, commands, rules or hooks used by every session)`;
    if (p === join(home, '.claude.json') || cds.some((c) => p === join(c, '.claude.json'))) return `${shown} holds your Claude Code MCP servers and project settings`;
    if (basename(d) === '.claude' && /^settings.*\.json$/.test(name)) return `${shown} is Claude Code settings (permissions and hooks that run commands)`;
    if (CLAUDE_MD.test(name) && !under(p, lc(real(repoRoot, b)))) return `${shown} is a ${basename(shown)} outside this repository (instructions for other sessions)`;
    // G13: the home itself too, since moving or removing it takes config.json and the guard setting with it
    if (p === mh || p === join(mh, 'config.json') || under(p, join(mh, 'skills')) || p === join(mh, 'trusted-repos.json')) return `${shown} is Make It Ship user configuration (applies to every repository)`;
    if (GIT_CONFIG.test(p) && !GIT_REFS.test(p)) return `${shown} is a repository's git configuration or a hook${GIT_RUNS}`;
    if (gitconfig.includes(p)) return `${shown} is your git configuration (read in every repository)${GIT_RUNS}`;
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

// B3 r6 (run 20261207-1645-6974, review round 6): Before, a copy's or move's destination was looked up again each time it was read (a cp
// that six finds run directly about 20 times); now each path once per classify() call (dirs, by its resolved path, reset there)
let dirs = new Map();
const isDirAt = (p) => { if (p.length > LONG) return false; if (!dirs.has(p)) { let d = false; try { d = statSync(p).isDirectory(); } catch { /* not there */ } dirs.set(p, d); } return dirs.get(p); };
// S5 r10 (run 20261207-1645-6974, review round 10): Before, each cp, mv, ln, install, rsync or scp looked its destination up as a folder below the
// shell's directory, resolving the whole directory again (30,000 of them below a cd into 2,500 missing levels: 16 s); now a path relative to a
// directory that is no folder (missing, or too long to name anything) is not resolved, as nothing is below it unless it climbs out with ..;
// below an existing folder (at most LONG characters) or an absolute one it is. Null: nothing to look up. below r11 (run 20261207-1645-6974,
// review round 11): Before, one that climbs out was resolved from PATHS, past which it was not looked up (after 33,000 scp a ../b below a cd into
// a missing name of 4,000 characters, cp x/.git ../realdir was asked where 035b9ee denied it); now it is resolved as 035b9ee resolved every
// destination, at its cost (the directory's length a destination)
const below = (d, p) => { const h = expandHome(p); return isAbsolute(h) || isDirAt(d) || h.split('/').includes('..') ? resolve(d, h) : null; };
/** Files a shell command writes, moves or deletes (redirects, tee, cp/mv/ln/install/rsync destinations, sed/perl -i, dd of=, rm). */
function shellTargets(ws, redirects, dir) {
  const [n, ...rest] = ws, args = rest.filter((w) => !w.startsWith('-'));
  let t = [...redirects]; // O6 (run 20261207-1645-6974): concat, since push(...x) of 120,000 words overflows the stack
  const ti = rest.findIndex((w) => w === '-t' || w.startsWith('--target-directory'));
  // a copy or move into a directory writes dest/<basename of each source>. S6 r10 (run 20261207-1645-6974, review round 10): Before, each source
  // was joined to the folder, so 20,000 sources into a folder of 2,500 levels took 11-14 s and the scan of 16,001 into one of 4,000 10-12 s; now
  // the folder is joined once (a plain name ends what join() makes of it, and a missing folder still throws, as in cp a -t), each other name
  // once, and the scan, and classify() once JOINS is spent, keep a plain name alone, which is all the .git rule reads. classify() spends the
  // characters of the joined paths from JOINS, a budget of their own: only the asks about protected files read the joined paths, so spending it
  // can cut no deny short (past it the classification is cut short). JOINS r11 (run 20261207-1645-6974, review round 11): Before, the folder
  // was joined for every copy, also past JOINS and in the scan, so 2,000 scp of 100 sources into a folder of 400 KB a variable names took 26 s
  // in classify() (each command the folder's length, uncharged); now only where JOINS pays for the joined paths, and only for a plain name (a
  // source .., . or empty is joined on its own, as 035b9ee joined each: joining the folder for it too took twice 035b9ee's time on ../ repeated)
  const into = (dest, srcs) => {
    if (!srcs.length) return [];
    const full = dir !== null && ((joins -= srcs.length * dest.length) >= 0 || limit('work budget')), odd = new Map();
    let pre;
    return srcs.map((a) => { const b = basename(a); if (b !== '' && b !== '.' && b !== '..') return full ? (pre ??= join(dest, '_').slice(0, -1)) + b : b; if (!odd.has(b)) odd.set(b, join(dest, b)); return odd.get(b); });
  };
  const intoDir = (dest, srcs) => {
    let isDir = dest.endsWith('/');
    try { isDir ||= dir !== null && ((p) => p !== null && isDirAt(p))(below(dir, dest)); } catch { /* not there: a file name */ } // dir null: no reads (denyScan)
    return isDir ? into(dest, srcs) : [];
  };
  const valueOf = (short, long) => rest.flatMap((w, i) => (new RegExp(`^-[a-zA-Z]*${short}$`).test(w) ? [rest[i + 1]] : w === long ? [rest[i + 1]] : w.startsWith(`${long}=`) ? [w.slice(long.length + 1)] : []));
  if (n === 'tee' || n === 'mv' || n === 'rm' || n === 'truncate') t = t.concat(args, n === 'mv' && args.length > 1 ? intoDir(args.at(-1), args.slice(0, -1)) : []);
  else if (['cp', 'install', 'ln', 'rsync', 'scp'].includes(n)) {
    if (ti >= 0) { const dirArg = rest[ti].includes('=') ? rest[ti].split('=')[1] : rest[ti + 1]; t = t.concat([dirArg], into(dirArg, args.filter((a) => a !== dirArg))); }
    else if (args.length) t = t.concat([args.at(-1)], intoDir(args.at(-1), args.slice(0, -1)));
  } else if ((n === 'sed' || n === 'perl') && rest.some((w) => /^-[a-zA-Z]*i|^--in-place/.test(w))) t = t.concat(args);
  else if (n === 'dd') t = t.concat(rest.filter((w) => w.startsWith('of=')).map((w) => w.slice(3)));
  else if (n === 'curl') t = t.concat(valueOf('o', '--output'));
  else if (n === 'wget') t = t.concat(valueOf('O', '--output-document'));
  else if (n === 'patch') t = t.concat(args);
  return t.filter(Boolean);
}

/** Run L Q21 (run 20261203-2004-2df0): the write destinations the .git rule judges: shellTargets' (dir null: no file-system reads)
 *  without rm's and truncate's arguments, mv's sources (mv is read as cp), sed's script (its -e, -f, --expression or --file value, else
 *  its first word: an empty one is BSD's -i '' suffix), perl's -e values and rsync's patterns and lists (--exclude .git src/ dst/) */
function gitTargets(ws, outs, dir, depth = 0, all = false) {
  const [n, ...rest] = ws;
  if (n === 'rm' || n === 'truncate') return outs;
  if (n === 'find') return findTargets(rest, outs, dir, depth, all);
  const value = { __proto__: null, sed: /^-[nrsuzEa]*[ef]$|^--(?:expression|file)$/, perl: /^-[acnpsStTuUvwWXl]*[eE]$/, rsync: /^(?:-f|--(?:exclude|include|filter|exclude-from|include-from|files-from))$/ }[n];
  const drop = new Set(value ? rest.flatMap((w, i) => (value.test(w) ? [i + 1] : [])) : []);
  if (n === 'sed' && !rest.some((w) => /^-[nrsuzEa]*[ef]|^--(?:expression|file)(?:=|$)/.test(w))) drop.add(rest.findIndex((w) => w && !w.startsWith('-')));
  return shellTargets([n === 'mv' ? 'cp' : n, ...rest.filter((_, i) => !drop.has(i))], outs, dir);
}
const FPRINT = /^-(?:fprint0?|fprintf|fls)$/;
/** O10 (run 20261207-1645-6974): Before, a find wrote nothing for the .git rule; now the files its -fprint, -fprint0, -fprintf and -fls
 *  write, and what it runs for each file it finds, read as a command of its own: the words after -exec or -execdir up to a ; or a {} +
 *  word, after -ok or -okdir up to a ; word (to the end without one, and then without a last + word: find refuses such a command, so
 *  reading it so only denies more). A find run there is read the same way (execTargets), as deep as a script's find: the outer find
 *  takes the ; or {} + the inner one's -exec would need only under one splitting (B3 r5). One pass over the words */
// T2 (run 20261211-1105-e734): all is lastingChange's reading: Before, what a find ran was read for the .git rule only, which leaves out rm's and
// truncate's arguments, so find . -exec rm ~/.gitconfig \; (and -exec rm -rf <a skills folder of your Claude Code configuration>) passed the protected-file
// ask a top-level rm gets; now with all each command it runs is read as shellTargets reads a top-level one
function findTargets(args, outs, dir, depth = 0, all = false) {
  const t = [...outs];
  for (let i = 0; i < args.length; i++) {
    if (FPRINT.test(args[i])) t.push(...args.slice(i + 1, i + 2));
    else if (/^-(?:exec|execdir|ok|okdir)$/.test(args[i])) { const plus = args[i].startsWith('-exec'); while (++i < args.length && args[i] !== ';' && !(plus && args[i] === '+' && args[i - 1] === '{}')); }
  }
  for (const c of findCommands(args)) for (const x of execTargets(c, dir, depth, all)) t.push(x);
  return t;
}
/** O10 r1 (run 20261207-1645-6974, review round 1): Before, the command a find runs (c) was read as written, so a wrapper or a shell in
 *  front of the write (env cp, sudo cp, nice cp, command cp, xargs cp, sh -c 'cp …') hid it; now classify() (a dir) reads it as a command
 *  of its own: normalize strips assignments, keywords and wrappers with their option values, and a shell's or eval's script is parsed,
 *  each of its commands with its own redirects and a find there read the same way, as deep as commandsOf reads (deeper is not read, as
 *  there; past the work budget the classification is cut short, G22). The scan (dir null) keeps its rule of no parser, no I/O and no
 *  recursion: the text of c split at ; & | and line breaks, each segment's words split at blanks and read past what scanStart skips,
 *  without their redirects. A find is read by the scan for its -fprint, -fprint0, -fprintf and -fls (the rule above) at any level. O10 r2
 *  (run 20261207-1645-6974, review round 2): Before, a find run directly was not read at all, so find . -exec find {} -fprint sub/.git \;
 *  passed both; now its printed files are read in both. And the scan read only the joined words, so the arguments after a shell's script
 *  ran as its last command's (sh -c 'cp "$1" sub/.git' _ {} copied to {}); now each word that holds a blank (a quoted script) is read on
 *  its own too. B3 r5 (run 20261207-1645-6974, review round 5): Before, a find run directly was read only for its -fprint, -fprint0,
 *  -fprintf and -fls, on the premise that the outer find took the ; or {} + its -exec would need, which holds under one splitting only
 *  (bfs and GNU's find pass ';x' on, macOS's ends the inner -exec there), so find . -exec find . -exec cp x sub/.git ';x' ';' passed both;
 *  now classify() reads it as a find of its own (findTargets), five levels deep as a script, and the scan reads each segment once more from
 *  each -exec, -execdir, -ok or -okdir word after its first up to the next (scanStart skips that word): what a find there runs, at any
 *  level, in one pass */
function execTargets(c, dir, depth, all = false) {
  const run = (ws) => (ws[0] === 'find' ? ws.flatMap((w, j) => (FPRINT.test(w) ? ws.slice(j + 1, j + 2) : [])) : ws.length ? (all ? shellTargets(ws, [], dir) : gitTargets(ws, [], dir)) : []);
  // O10 r4 (review round 4): the scan reads c's words as find passes them too, so a word holding ; (GNU's cp ';x' sub/.git) splits nothing
  if (dir === null) {
    const read = (ws) => run(unredirected(ws.slice(scanStart(ws, 0)).map((w, j) => (j ? w : basename(w)))));
    return read(c).concat([c.join(' '), ...c.filter((w) => /\s/.test(w))].join('\n').split(/[;&|\n\r]/).flatMap((s) => {
      const ws = scanWords(s.split(/\s+/)), at = ws.flatMap((w, k) => (k && /^-(?:exec|execdir|ok|okdir)$/.test(w) ? [k] : []));
      return [ws, ...at.map((k, j) => ws.slice(k, at[j + 1]))].flatMap(read);
    }));
  }
  // fix round 5 (spec r5 MINOR-1): a script only after --rcfile f or --init-file f (shell.mjs's late) is read, as findRuns reads it
  const n0 = normalize(c, new Map()), n = n0.script === undefined && n0.late ? { ...n0, ...n0.late } : n0, find = n.script === undefined && n.argv[0] === 'find';
  if (n.script === undefined && !find) return run(n.argv);
  // U1 r2 (run 20261207-1645-6974, review round 2): Before, a script past these five levels, or one with a body past commandsOf's, was left
  // unread with no trace; now the classification is cut short (the scan decides, else a fail-closed ask; past the budget, named for it).
  // B3 r5: so is a find run directly, which is read below these levels like a top-level one, its -fprint… files also wherever they stand
  // (run), as before this round. n1 r9 (run 20261207-1645-6974, review round 9): Before, a script here wrote nothing, so six finds around
  // sh -c 'cp x/.git d' asked at the depth limit (seven denied); now its words named .git or commondir count, as a cut script's do (B3 r8)
  if (depth >= 5) { limit(finds.left < 0 ? 'work budget' : 'depth limit'); return find ? run(n.argv).concat(gitWords(n.argv)) : gitWords([n.script]); }
  // B3 r6 (run 20261207-1645-6974, review round 6): Before, a find run directly was read again here at each level with no work budget spent;
  // now that spends one unit per 32 words, and once the budget is spent only its -fprint… files are read (run): the classification is cut short
  // B3 r7 (review round 7): Before, a find of under 32 words spent nothing here, and an unread find's cp -r x/.git <folder> was asked where
  // 2e9a638 denied it; now each re-read spends at least one unit, and an unread find's words named .git or commondir count as writes (the
  // stricter choice, as Q34 is for the run state: a find that only reads such a name past the budget is denied, not asked)
  // B3 r8 (run 20261207-1645-6974, review round 8): Before, from the work budget; now from REREADS (see WORK_BUDGET)
  // T0 (run 20261211-1105-e734): Before, a find read again here spent REREADS and a script MORE; now both spend FINDS (see WORK_BUDGET)
  if (find && (finds.left -= reread(n.argv)) < 0) { limit('work budget'); return run(n.argv).concat(gitWords(n.argv)); }
  if (find) return run(n.argv).concat(findTargets(n.argv.slice(1), [], dir, depth + 1, all));
  // Ledger r11 (run 20261207-1645-6974, review round 11): Before, a script was read from the work budget, which 035b9ee never spent on it; now
  // from MORE, past which its words named .git or commondir count as writes, as before past the work budget
  let inner = { commands: [] };
  // r13: a script whose parse throws is left unread as past MORE (its words named .git or commondir count as writes), its error recorded.
  // T0: so is one FINDS cannot pay to parse, as in findRuns
  if (finds.left < n.script.length >> 5) finds.left = -1;
  if (finds.left >= 0) try { inner = commandsOf(n.script, finds, depth + 1, undefined, redo); } catch (e) { caught.push(show(e?.message ?? e, 160)); finds.left = -1; limit('work budget'); return gitWords([n.script]); } // r14: as findRuns
  if (finds.left < 0 || redo.left < 0) limit('work budget');
  else if (inner.deep) limit('depth limit');
  return inner.commands.flatMap((ic) => (all && ic.argv[0] !== 'find' ? shellTargets(ic.argv, outputs(ic.redirects, ic.inputs), dir) : gitTargets(ic.argv, outputs(ic.redirects, ic.inputs), dir, depth + 1, all))).concat(finds.left < 0 ? gitWords([n.script]) : []);
}
/** B3 r8 (run 20261207-1645-6974, review round 8): Before, what a cut left unread counted only its whole words named .git or commondir, and
 *  only for a find past the budget, so a script there (one word), a find's script left unread past the work budget (after a blowup) or read
 *  only in part, and a find past five levels (quality o2, security n2) wrote cp x/.git <an existing folder> with no deny; now each of these
 *  counts such words as writes, a word holding a blank (a script) split as the scan splits a segment (the stricter choice, as in B3 r7).
 *  B3 r9: unreadWords splits so the words of a find REREADS cuts too, before its paths are read (findRuns). T0 (run 20261211-1105-e734):
 *  Before, a word was split again each time a cut left it unread, and a find's script is left unread under both splittings by three rules
 *  in each copy of a function body (26 calls of a function whose two finds run a 300 KB script: 156 splits, 1.2 s); now each word is split
 *  once per classify() call, and what the cuts read from it is kept: its words named .git or commondir and the paths it names (unreadPaths) */
let unread = new Map();
const unreadOf = (w) => {
  if (!unread.has(w)) { const ws = scanWords(w.split(/[\s(){}`;&|]+/)); unread.set(w, { git: ws.filter(gitName), paths: [...new Set(ws.flatMap(argPaths))] }); }
  return unread.get(w);
};
const unreadPaths = (ws) => ws.flatMap((w) => (/\s/.test(w) ? unreadOf(w).paths : argPaths(w)));
const gitWords = (ws) => ws.flatMap((w) => (/\s/.test(w) ? unreadOf(w).git : gitName(w) ? [w] : []));
/** The redirect targets a command writes: inputs (shell.mjs) is a subsequence of redirects, so one pass drops each input target once (tr
 *  a b < x > x still writes x) */
const outputs = (redirects, inputs = []) => { let j = 0; return redirects.filter((t) => (t === inputs[j] ? (j++, false) : true)); };
/** Run L Q21: a write whose destination is named .git, an input redirect's target not counting. O2 and sm3 (run 20261207-1645-6974):
 *  Before, a destination named commondir that ends with / (cp x.c src/commondir/) and what cp -r or mv of a folder named commondir writes
 *  into a folder (cp -r node_modules/commondir vendor/) were denied, though each can only be a folder; now neither counts. Such a source is
 *  a word before the destination, as written (with a trailing /, BSD cp copies its contents), a folder and no link (cp -r copies a link as
 *  a link), not with -t, and only while the shell's directory is known (known: no command of the text moves it); the destination is never
 *  looked up (rm -rf x; cp evil x). .git keeps its rule: cp -r d sub/.git/ makes sub/.git */
function gitFile(ws, redirects, inputs = [], dir, known = true) {
  const last = ws.findLastIndex((w) => !w.startsWith('-')), into = known && ['cp', 'mv'].includes(ws[0]) && !ws.some((w) => w === '-t' || w.startsWith('--target-directory'));
  // each lookup spends REALISH (G22); past the budget a source counts as no folder and the classification is cut short (limit() is falsy)
  // S5 r10: below() resolves the word (nothing below a directory that is no folder unless it climbs out: below r11). Ledger r11 (run 20261207-1645-6974,
  // review round 11): Before, from the work budget, which 035b9ee never spent on this lookup; now from MORE
  const folder = (w, i) => { try { return into && i > 0 && i < last && commondir(w) && !w.endsWith('/') && ((more.left -= REALISH) >= 0 || limit('work budget'))
    && ((p) => p !== null && lstatSync(p, { throwIfNoEntry: false })?.isDirectory() === true)(below(dir, w)); } catch { return false; } };
  return gitTargets(ws.filter((w, i) => !folder(w, i)), outputs(redirects, inputs), dir).some((p) => gitName(p) && !(commondir(p) && p.endsWith('/'))) ? deny(GIT_FILE) : allow;
}

// run L r4 §2 (c) (run 20261203-2004-2df0): keys, in any letter case, whose value git runs or reads as more configuration: at each index
// read (fsmonitor, filters), at a commit or checkout (hooks), in a diff (textconv and diff drivers) or merge (merge drivers), or an include.
// qO3 (run 20261207-1645-6974): also at signing (gpg programs, the ssh default key command), over ssh or for credentials (core.sshCommand,
// core.askPass, credential helpers), as an alias, in a submodule update, for a fetch or push of a local remote (uploadpack, receivepack),
// and what allows the ext:: transport, which runs a command (protocol.allow). Not core.editor and core.pager: the editor and pager you see
const GIT_RUN_KEY = /^(?:core\.(?:fsmonitor|hookspath|sshcommand|askpass)|filter\..+|diff\.(?:external|.+\.(?:textconv|command))|merge\..+\.driver|include\.path|includeif\..+\.path|gpg\.(?:.+\.)?program|gpg\.ssh\.defaultkeycommand|credential\.(?:.+\.)?helper|alias\..+|submodule\..+\.update|remote\..+\.(?:uploadpack|receivepack)|protocol\.(?:.+\.)?allow)$/;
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
      // G49 (run 20261216-1039-cadc): Before, setup failover was not listed; now its URL, key and order flags ask like the sensitive config keys they write
      if (sub === 'setup' && a === 'failover' && m.some((w) => /^--(?:url|key|order)(?:=|$)/.test(w))) return 'mis setup failover --url, --key or --order stores a URL, a key or a provider order that Make It Ship contacts or follows later (the failover config keys are sensitive)';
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
    // O6 (run 20261207-1645-6974): a list past 120,000 words no longer throws, so past the work budget (each lookup of protectedFile
    // spends it) the rest is left unchecked and the classification cut short (G22: a fail-closed ask unless a deny decides). O10 r1 (run
    // 20261207-1645-6974, review round 1): Before, a find's writes came from shellTargets, which reads no find (find . -fprint ~/.gitconfig
    // did not ask); now from findTargets, as for the .git rule. Ledger r11 (run 20261207-1645-6974, review round 11): Before, a find's own
    // targets were looked up from the work budget, which 035b9ee spent only on its redirects (find . -fprint p0 … -fprint p8999, then mis check
    // with a stored run-state delete through a link to .git: asked where 035b9ee denied it); now they are looked up from MORE. T0 (run
    // 20261211-1105-e734): Before, from MORE; now from FINDS, as the find handling that names them (see WORK_BUDGET)
    const check = (ps, b) => { for (const p of ps) { if (b.left < 0) { limit('work budget'); return null; } const w = protectedFile(resolve(dir, expandHome(p)), ctx.sessionRoot ?? ctx.repoRoot, b); if (w) return w; } return null; };
    return ws[0] === 'find' ? check(redirects ?? [], work) ?? check(findTargets(ws.slice(1), [], dir, 0, true), finds) : check(shellTargets(ws, redirects ?? [], dir), work);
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

/** The budgets, limits and errors of one pass, renewed for each. r13 (run 20261207-1645-6974, the session after review round 12): Before,
 *  the caches of what is on disk were renewed for the second pass too, so each folder's repository was looked up with git again (mis health in
 *  400 folders after a <<$'E' heredoc asked after 15.2-16.3 s, past the hook's 15 s, where 035b9ee asked in 8-9 s); now they last the call */
function freshPass() {
  caught = [];
  work = { left: WORK_BUDGET }; more = { left: MORE }; finds = { left: FINDS }; redo = { left: REDO, each: REREAD }; rechecks = { left: RECHECKS }; scans = { left: SCANS }; looked = new Map(); paths = PATHS; joins = JOINS; repaths = PATHS >> 2; rejoins = JOINS >> 2; followed = false; level = 0; limits = new Set(); hits = 0; skipped = new Map();
}
/** The budgets, limits, errors and caches of one classify() call. */
function fresh() {
  freshPass();
  roots = new Map(); reads = new Map(); patches = new Map(); dirs = new Map(); browsers = new Map(); ingests = new Map(); unread = new Map();
}
let first = null;
/** r12: the first pass of the last classify() call of a Bash text (035b9ee's reading): its decision and reason, the limits it reached, the work
 *  budget and MORE it left, and apart: whether one of its parses met a text this run reads otherwise, so that a second pass read it this run's way */
export const guardBasePass = () => first;
// r12 (run 20261207-1645-6974, review round 12): Before, where this run reads a text otherwise than 035b9ee (a $'…' or $"…" heredoc delimiter,
// <\⏎<, zsh's second reading), both readings were classified in one call on shared budgets and lists: a function body, an alias or a cd only
// this run reads, or a check past MORE, spent the work budget or moved the directory 035b9ee's commands were classified in, and a $( ) of
// 200,000 commands only this run parses threw first (asked; silent with the guard off, where 035b9ee denied); now the whole text is classified
// first as 035b9ee read it (shell.mjs's baseReading, at every level), on budgets nothing else spent, and its deny decides at once. Only where
// one of its parses met a text this run reads otherwise is it classified again, from fresh budgets (r13: the caches of what is on disk are kept), as this run reads it: a deny of
// that pass decides, else its ask, else the first pass's decision; the limits and errors of both are listed. A throw of the second pass is
// passed on: the first one denied nothing
function classifyText(cmd, ctx, cwd) {
  baseReading(true);
  let b, apart;
  try { b = classifyBash(cmd, ctx, cwd); } finally { apart = baseReading(false); }
  first = { decision: b.decision, reason: b.reason, limits: [...limits], left: work.left, more: more.left, apart };
  if (b.decision === 'deny' || !apart) return b;
  const errs = caught, cut = limits;
  freshPass(); // r13: the caches of what is on disk are kept
  const n = classifyBash(cmd, ctx, cwd), r = n.decision !== 'allow' ? n : b;
  caught = [...errs, ...caught]; limits = new Set([...cut, ...limits]);
  return b.planApproval || n.planApproval ? also(r) : r;
}

/**
 * @param input PreToolUse hook input {tool_name, tool_input, cwd}
 * @param ctx {repoRoot, activeRun, currentBranch, plannedFiles?: string[]|null, freezeDir?: string|null, debugScope?: string[]|null, sessionRoot?: string}
 * @returns {{decision:'allow'|'ask'|'deny', reason?:string}}
 */
export function classify(input, ctx) {
  fresh();
  first = null; envVars = { ...process.env };
  const tool = input.tool_name ?? '';
  const ti = input.tool_input ?? {};
  const cwd = input.cwd ?? ctx.repoRoot;
  if (tool === 'Bash') return classifyText(String(ti.command ?? ''), ctx, cwd);
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const p = ti.file_path ?? ti.notebook_path;
    if (!p) return allow;
    // as Claude Code's file tools read it (toolPath): $HOME/x is a literal path under cwd (G13: ~/.make-it-ship/config.json is the protected file)
    const abs = toolPath(p, cwd);
    if (STATE_PATH.test(abs) || STATE_PATH.test(realish(abs))) return deny('run state is written only by mis.mjs'); // also through a link to .git
    if (gitName(abs) || gitName(realish(abs))) return deny(GIT_FILE); // run L Q21: also through a link to a path named .git
    if (ctx.freezeDir && outsideFreeze(abs, ctx.freezeDir)) return deny(`edits are frozen to ${ctx.freezeDir} (run mis unfreeze to lift)`);
    if (isStored(abs)) return storedWrite(abs, ti.content ?? ti.new_string ?? ti.edits?.map((e) => e.new_string).join(' | ') ?? ti.new_source);
    if (ctx.debugScope?.length && outsideScope(abs, ctx.debugScope.map(keptStored))) return ask(`${abs} is outside the debug scope (${ctx.debugScope.join(', ')}); a fix outside the hypothesis widens the change (mis debug scope --clear to lift)`);
    const pf = protectedFile(abs, ctx.sessionRoot ?? ctx.repoRoot); // the target's own repo would always contain it
    if (pf) return ask(`${pf} — a lasting configuration change; needs your approval`);
    if (!ctx.activeRun) return allow;
    if (abs.endsWith(sep + CONFIG)) return ask('changing .make-it-ship.json invalidates existing evidence');
    const inRepo = (abs + sep).startsWith(ctx.repoRoot + sep);
    if (inRepo && ctx.plannedFiles?.length) {
      const rel = abs.slice(ctx.repoRoot.length + 1);
      // G11: plans and specs (tree-hash INPUT_DIRS) are not asked about. By real path under the real root, so a link in them
      // (or plans/ itself as a link) cannot widen this; what mis writes in docs/make-it-ship itself (reports, ledgers) still asks.
      // L8 r5 (review round 5): Before, the folder kept the literal case of docs/make-it-ship/..., so a repository whose disk keeps Docs/ asked
      // on every plan edit; now it is compared in the case the disk keeps (keptStored), as the written path is
      if (!outsideScope(abs, INPUT_DIRS.map((d) => keptStored(join(kept(ctx.repoRoot), d))))) return allow;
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
  // run L Q21 (run 20261203-2004-2df0): nor a file named .git, by the paths it writes (a move's or copy's source is only read). O11 (run
  // 20261207-1645-6974): Before, a delete or remove tool and a key naming a source (source_path, srcPath, from_path: the word at its start or
  // after _ . -, so resource_path still counts) counted as writes too; now they do not. O2 (same run): a tool that creates a directory may
  // make one named commondir, which git never reads as a pointer
  const verb = tool.split('__').slice(2).join('__'), named = (p) => gitName(p) && !(/create_?dir/i.test(verb) && commondir(p));
  if ((own === null ? writer : ownWrites) && !/delete|remove/i.test(verb)
      && mcpPathsDeep(ti, /^(?!(?:[^]*[_.-])?(?:source|src|from))[^]*(?:path|file|dest|target|uri|url)/i).some((p) => named(resolve(cwd, p)) || named(realish(resolve(cwd, p))))) return deny(GIT_FILE);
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
