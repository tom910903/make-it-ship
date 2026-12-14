// Minimal POSIX-ish shell tokenizer for the guard. Not a full shell: it covers the habitual forms
// (quotes, separators, subshells/groups, $( ) and backticks, heredocs) so the policy sees real commands, and
// heredoc bodies — data such as plans and reviews — are never treated as commands.

// Redirection operator in argv: a value no word can equal, so a quoted '>' stays a literal word (M9 r2 D1).
const REDIR = Symbol('redirect');
// run L Q21 (run 20261203-2004-2df0): an input redirect (<, <<<, <&word) reads its target: listed in inputs as well as in redirects
const INPUT = Symbol('input redirect');
// G12 (run 20261126-1721-6473): bash's \xHH, \NNN, \uHHHH, \UHHHHHHHH and \cX too, a code point capped at 0x10FFFF so that nothing
// throws; the decoded text ends at a NUL, as bash's C string does
const ESC = { n: '\n', t: '\t', r: '\r', e: '\x1b', E: '\x1b', a: '\x07', b: '\b', f: '\f', v: '\v' };
const escCode = (x) => (x[0] === 'c' ? x.charCodeAt(1) & 31 : /^\d/.test(x) ? parseInt(x, 8) & 255 : parseInt(x.slice(1), 16));
/** The text between the quotes of a $'…' (ANSI-C) string, decoded. (c) (run 20261211-1105-e734): Before, one reading for both shells: an escape
 *  it does not know lost its backslash (\q is q) and \cX was a control character; now shell says whose reading it is, and bash keeps the
 *  backslash of an escape it does not know (\q, \$, \8 stay as written) while zsh drops it and reads \c as c (\cA is cA). No shell (the
 *  words of parseShell): the reading it always had. Exported for policy.mjs's scan. */
export function decodeAnsiC(s, shell) {
  const re = shell === 'zsh' ? ANSI_ZSH : shell === 'bash' ? ANSI_BASH : ANSI;
  return s.replace(re, (_, n, x) => (n ? String.fromCodePoint(Math.min(escCode(n), 0x10ffff)) : ESC[x] ?? (shell === 'bash' && !`\\'"?`.includes(x) ? `\\${x}` : x))).split('\0')[0];
}
const NUM = 'x[\\dA-Fa-f]{1,2}|u[\\dA-Fa-f]{1,4}|U[\\dA-Fa-f]{1,8}|[0-7]{1,3}';
const ANSI = new RegExp(`\\\\(?:(${NUM}|c[^])|(.))`, 'g'), ANSI_BASH = new RegExp(`\\\\(?:(${NUM}|c[^])|([^]))`, 'g'), ANSI_ZSH = new RegExp(`\\\\(?:(${NUM})|([^]))`, 'g');
const ansiC = (s) => decodeAnsiC(s);
/** index of the first character at or after k that is not part of a line continuation (\⏎) */
const skipNl = (src, k) => { while (src.startsWith('\\\n', k)) k += 2; return k; };
// qO2 (run 20261207-1645-6974): a heredoc delimiter word, and its parts to resolve, as each shell reads them (a \⏎ after a $ joins too).
// bash takes $$ (the shell's PID) as a pair first, then decodes $'…' and reads $"…" as "…"; zsh, the Bash tool's shell on macOS, decodes
// $'…' also right after a $ and has no $"…" ($ then "…"): <<$"EOF" is EOF in bash and $EOF in zsh, <<$$'EOF' $$EOF and $EOF
const DELIM = {
  bash: [/^(?:\$(?:\\\n)*\$|\$(?:\\\n)*'(?:\\[^]|[^'\\])*'|(?:\$(?:\\\n)*)?"(?:\\[^]|[^"\\])*"|'[^']*'|\\[^]|[^ \t\n'"\\;|&<>()])+/,
    /\$(?:\\\n)*\$|\$(?:\\\n)*'((?:\\[^]|[^'\\])*)'|\$?(?:\\\n)*"((?:\\[^]|[^"\\])*)"|'([^']*)'|\\\n|\\([^])/g],
  zsh: [/^(?:\$(?:\\\n)*'(?:\\[^]|[^'\\])*'|'[^']*'|"(?:\\[^]|[^"\\])*"|\\[^]|[^ \t\n'"\\;|&<>()])+/,
    /\$(?:\\\n)*'((?:\\[^]|[^'\\])*)'|"((?:\\[^]|[^"\\])*)"|'([^']*)'|\\\n|\\([^])/g],
};
/** Ledger r11d: [the delimiter word at the start of s, the delimiter], as 035b9ee read them: its word, quotes removed, a $ kept as written */
const baseDelimiter = (s) => { const w = s.match(/^(?:'[^']*'|"(?:\\[^]|[^"\\])*"|\\[^]|[^ \t\n'"\\;|&<>()])+/)?.[0];
  return w === undefined ? null : [w, w.replace(/'([^']*)'|"((?:\\[^]|[^"\\])*)"|\\\n|\\([^])/g, (_, q, d, e) => q ?? e ?? d?.replace(/\\\n|\\(["\\$`])/g, (_, x) => x ?? '') ?? '')]; };
/** [the delimiter word at the start of s, the delimiter], as that shell reads them, or null; in "…" only \$ \` \" \\ \⏎ are escapes */
function delimiter(s, shell) {
  const [word, parts] = DELIM[shell], m = s.match(word);
  return m && [m[0], m[0].replace(parts, (p, a, d, q, e) => (a !== undefined ? decodeAnsiC(a, shell) : d !== undefined ? d.replace(/\\\n|\\(["\\$`])/g, (_, x) => x ?? '')
    : q ?? e ?? (p[0] === '$' ? '$$' : '')))];
}
// r12 (run 20261207-1645-6974, review round 12): Before, 035b9ee's reading was a parameter, so a parse that missed it (policy.mjs's own parse of
// the text, a nested classification, a find's script) read this run's way inside 035b9ee's reading; now the reading is set for a whole pass of
// policy.mjs's classify(), as its budgets are, and apart says whether a parse in 035b9ee's reading met a text this run reads otherwise
let base = false, apart = false;
/** Every parse until the next call reads as 035b9ee did (on: its <<, redirect operator and delimiter rule at every level, no second reading) or
 *  as this run does (off). Returns whether a parse in 035b9ee's reading since the last call met a text this run reads otherwise */
export function baseReading(on) { const a = apart; base = on; apart = false; return a; }

/**
 * @returns {{commands: {argv: string[]}[], text: string, functions: Map<string,string>, vars: Map<string,string>, twoReadings: boolean, deep: boolean}}
 *   text = the source without heredoc bodies (for path-pattern checks); twoReadings = a heredoc delimiter that bash and zsh read apart;
 *   deep = a $( ) or backtick nested past the nine levels read here was left unparsed
 */
export function parseShell(src, depth = 0, zsh = false) {
  const commands = [];
  // G12 (run 20261126-1721-6473): f() \⏎ { … } is f() { … }; backslashes pair as the loop below reads them, so \\⏎ ends a line
  const functions = functionDefs(src.replace(/\\[^]/g, (m) => (m === '\\\n' ? '' : m)));
  let text = '';
  let argv = [];
  let word = null; // null = no word started
  let quoted = false; // the current word has quoted or escaped text (so `'2'>f` is not an fd number)
  let twoReadings = false, deep = false;
  const pendingHeredocs = [];
  // S11 r10 (run 20261207-1645-6974, review round 10): Before, a heredoc's command was searched for among all commands (130,000 heredocs, 893 KB:
  // 16 s in classify()); now it is found by its words (owners), and the heredocs of a line are taken at once rather than shifted one by one
  const owners = new Map();
  const endWord = () => { if (word !== null) { argv.push(word); word = null; } quoted = false; };
  const endCmd = () => { endWord(); if (argv.length) { const c = { argv }; commands.push(c); owners.set(argv, c); } argv = []; };
  // U1 r2 (run 20261207-1645-6974, review round 2): Before, what was nested deeper than nine levels passed with no trace (echo $($( … ten
  // deep … git push --force origin main))); now deep says so, and the guard cuts its classification short (policy.mjs limit())
  const nested = (inner) => {
    if (depth > 8) { deep = true; return; }
    const p = parseShell(inner, depth + 1, zsh);
    commands.push(...p.commands);
    text += ` ${p.text} `;
    for (const [k, v] of p.functions) functions.set(k, v);
    twoReadings ||= p.twoReadings;
    deep ||= p.deep;
  };
  /** index just past the ')' matching the '(' at i (respects quotes and nesting) */
  const matchParen = (i) => {
    let d = 0;
    for (let j = i; j < src.length; j++) {
      const c = src[j];
      if (c === '\\') { j++; continue; }
      if (c === "'") { j = src.indexOf("'", j + 1); if (j < 0) return src.length; continue; }
      if (c === '"') { j = skipDouble(j); continue; }
      if (c === '(') d++;
      else if (c === ')' && --d === 0) return j + 1;
    }
    return src.length;
  };
  const skipDouble = (i) => {
    for (let j = i + 1; j < src.length; j++) {
      if (src[j] === '\\') { j++; continue; }
      if (src[j] === '"') return j;
    }
    return src.length;
  };

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    // heredoc bodies start after the newline that ends the command line
    if (c === '\n') {
      text += c;
      endCmd();
      for (const { delim, strip, argvRef } of pendingHeredocs.splice(0)) {
        let j = i + 1;
        const body = [];
        for (;;) {
          const nl = src.indexOf('\n', j);
          const line = src.slice(j, nl < 0 ? src.length : nl);
          if ((strip ? line.replace(/^\t+/, '') : line) === delim || nl < 0) { i = nl < 0 ? src.length : nl; break; }
          body.push(strip ? line.replace(/^\t+/, '') : line);
          j = nl + 1;
        }
        const owner = owners.get(argvRef);
        if (owner) owner.heredoc = body.join('\n');
      }
      continue;
    }
    if (c === '#' && word === null) { // comment to end of line
      const nl = src.indexOf('\n', i);
      i = (nl < 0 ? src.length : nl) - 1;
      continue;
    }
    if (c === '\\' && src[i + 1] === '\n') { i++; continue; } // G12 (run 20261126-1721-6473): a line continuation, which bash drops, from text too
    text += c;
    if (c === ' ' || c === '\t') { endWord(); continue; }
    if (c === '\\') { word = (word ?? '') + (src[i + 1] ?? ''); quoted = true; text += src[i + 1] ?? ''; i++; continue; }
    if (c === '$' && src[i + 1] === '"') continue; // $"…" (locale string) is a double-quoted string
    if (c === '$' && src[i + 1] === "'") { // $'…' (ANSI-C): \' does not end it
      let j = i + 2;
      while (j < src.length && src[j] !== "'") j += src[j] === '\\' ? 2 : 1;
      word = (word ?? '') + ansiC(src.slice(i + 2, j));
      quoted = true;
      text += src.slice(i + 1, j + 1);
      i = j;
      continue;
    }
    if (c === "'") {
      const j = src.indexOf("'", i + 1);
      const end = j < 0 ? src.length : j;
      word = (word ?? '') + src.slice(i + 1, end);
      quoted = true;
      text += src.slice(i + 1, end + 1);
      i = end;
      continue;
    }
    if (c === '"') {
      const end = skipDouble(i);
      const body = src.slice(i + 1, end);
      // S12 r10 (run 20261207-1645-6974, review round 10): Before, each $( with no ) after it was read on to the end of the quoted text (250,000
      // of them: 22 s in classify()); now the search sees no $( after the last ), where none can match, and a backtick pair's text, which may
      // run past it, is taken from the body itself (same length, same places)
      const last = body.lastIndexOf(')') + 1, seen = body.slice(0, last) + body.slice(last).replaceAll('$(', '$ ');
      for (const m of seen.matchAll(/\$\(([^]*?)\)|`([^`]*)`/g)) nested(m[1] ?? body.slice(m.index + 1, m.index + m[0].length - 1));
      word = (word ?? '') + body.replace(/\\\n|\\(["\\$`])/g, (_, x) => x ?? ''); // a line continuation is dropped here too (G12)
      quoted = true;
      text += src.slice(i + 1, end + 1);
      i = end;
      continue;
    }
    if (c === '$' && src[i + 1] === '(') {
      const end = matchParen(i + 1);
      nested(src.slice(i + 2, end - 1));
      word = (word ?? '') + '$(…)';
      text += src.slice(i + 1, end);
      i = end - 1;
      continue;
    }
    if (c === '`') {
      const j = src.indexOf('`', i + 1);
      const end = j < 0 ? src.length : j;
      nested(src.slice(i + 1, end));
      word = (word ?? '') + '`…`';
      text += src.slice(i + 1, end + 1);
      i = end;
      continue;
    }
    // qO2 (run 20261207-1645-6974): a \⏎ between the <s is dropped too, as bash drops it (<\⏎<EOF is <<EOF; zsh stops at a parse error,
    // running nothing), and the redirect below reads <\⏎<\⏎< as one <<< (Ledger r11d: not in 035b9ee's reading, base)
    const lt = c !== '<' ? -1 : base ? i + 1 : skipNl(src, i + 1);
    if (src[lt] === '<' && src[base ? lt + 1 : skipNl(src, lt + 1)] !== '<') {
      endWord();
      let j = lt + 1;
      // run L Q13: a \⏎ before the - or the word is dropped and a tab skipped like a space, as bash does (<<\⏎-EOF is <<-EOF; zsh reads
      // -EOF, running nothing after it)
      while (src.startsWith('\\\n', j)) j += 2;
      const strip = src[j] === '-';
      if (strip) j++;
      while (src[j] === ' ' || src[j] === '\t' || src.startsWith('\\\n', j)) j += src[j] === '\\' ? 2 : 1;
      // run L Q13 (run 20261203-2004-2df0): the word with its quotes removed and its escapes resolved, as bash reads it (<<\EOF, <<'EOF'x,
      // <<E'O'F, <<EO\⏎F: EOF, EOFx, EOF, EOF; <<"E\OF" is E\OF), ended as any word is (not at a CR). qO2 (run 20261207-1645-6974):
      // Before, $'…' and $"…" were read as $ and a quoted string (<<$'EOF' as $EOF); now as DELIM says, and where bash and zsh read the
      // word apart, zsh's reading is parsed as well (twoReadings, at the end).
      // shortcut: $( ) in the word is still read otherwise and can hide what follows the body, upgrade with matchParen above
      const rest = src.slice(j), b = baseDelimiter(rest), m = base ? b : delimiter(rest, zsh ? 'zsh' : 'bash');
      if (base && ['bash', 'zsh'].some((s) => { const n = delimiter(rest, s); return n?.[0] !== b?.[0] || n?.[1] !== b?.[1]; })) apart = true; // r12: bash or zsh reads it otherwise
      if (m) {
        const z = zsh || base ? m : delimiter(rest, 'zsh');
        if (z?.[0] !== m[0] || z[1] !== m[1]) twoReadings = true;
        pendingHeredocs.push({ delim: m[1], strip, argvRef: argv }); text += src.slice(i + 1, j + m[0].length); i = j + m[0].length - 1;
      }
      continue;
    }
    if (c === '>' || c === '<' || (c === '&' && src[i + 1] === '>')) {
      // redirection operator: > >> >| &> &>> < <> <<< N> N>&M >&- …; the target stays the next word unless it is an fd dup
      if (word !== null && !quoted && /^\d+$/.test(word)) word = null;
      endWord();
      let j = i + 1;
      // qO2: a \⏎ inside the operator is dropped (Ledger r11d: not in 035b9ee's reading)
      for (let k = base ? j : skipNl(src, j); src[k] === '>' || src[k] === '<'; k = base ? j : skipNl(src, j)) j = k + 1;
      // r12: this run reads the operator on past a \⏎; also where it reads a << that 035b9ee did not, or the reverse (<\⏎<, <<\⏎<: 035b9ee
      // reads them up to the \⏎ here, past a << whose delimiter it cannot read)
      if (base && skipNl(src, j) !== j && /[<>]/.test(src[skipNl(src, j)])) apart = true;
      const input = c === '<' && !src.slice(i, j).includes('>'); // <> opens its file for writing
      if (src[j] === '|') j++;
      const dup = src[j] === '&' && /^[0-9-]/.test(src[j + 1] ?? '');
      if (src[j] === '&') j++;
      if (dup) while (/[0-9-]/.test(src[j] ?? '')) j++;
      text += src.slice(i + 1, j);
      i = j - 1;
      if (!dup) argv.push(input ? INPUT : REDIR);
      continue;
    }
    if (c === ';' || c === '|' || c === '&' || c === '(' || c === ')') {
      endCmd();
      continue;
    }
    if ((c === '{' || c === '}') && word === null && /[\s;]|^$/.test(src[i + 1] ?? '')) { endCmd(); continue; }
    word = (word ?? '') + c;
  }
  endCmd();
  // REDIR markers separate redirection targets from argv; drop the operator and its target (an INPUT's target goes to inputs too)
  for (const cmd of commands) {
    const out = [];
    for (let k = 0; k < cmd.argv.length; k++) {
      if (cmd.argv[k] === REDIR || cmd.argv[k] === INPUT) { const input = cmd.argv[k] === INPUT; cmd.redirects ??= []; if (typeof cmd.argv[k + 1] === 'string') { cmd.redirects.push(cmd.argv[++k]); if (input) (cmd.inputs ??= []).push(cmd.argv[k]); } continue; }
      out.push(cmd.argv[k]);
    }
    cmd.argv = out;
  }
  // qO2 (run 20261207-1645-6974): bash ends a <<$"EOF" body at EOF and zsh at $EOF (DELIM), and a line between the two is a command in
  // one reading and body in the other: once per top-level parse that met such a delimiter, the commands of zsh's reading are added
  if (twoReadings && !depth) { const z = parseShell(src, 0, true); for (const c of z.commands) commands.push(c); text += ` ${z.text} `; deep ||= z.deep; } // r11e: one by one
  return { commands, text, functions, twoReadings, deep };
}

/** index of the '"' that closes the double quote opened at i */
function skipDq(src, i) {
  for (let j = i + 1; j < src.length; j++) {
    if (src[j] === '\\') { j++; continue; }
    if (src[j] === '"') return j;
  }
  return src.length;
}

/**
 * Function definitions (`f() {…}`, `f() (…)`, `function f {…}`, `function f() {…}`): name → body. The body ends at the
 * matching brace or paren outside quotes, so `${VAR}` and `$(…)` inside it do not cut it short. A definition-like text
 * inside a string is recorded too: that can only make the guard stricter.
 */
// S10 r10 (run 20261207-1645-6974, review round 10): Before, each definition's body was read on to its closing brace, so nested or unclosed ones
// were read again by each one around them (50,000 unclosed definitions, 244 KB: 16-21 s in classify()); now they are read from the last, and a body
// that reaches where a later one of its kind opens skips to where that one ended, as reading it would: in the same place both read alike
// (a) m1 (run 20261211-1105-e734): a name may hold a slash (./x(){ …; }), as bash and zsh read it
function functionDefs(src) {
  const heads = [...src.matchAll(/(?:^|[\s;&|(){}])(?:function\s+([\w.:/-]+)\s*(?:\(\s*\))?|([\w.:/-]+)\s*\(\s*\))\s*([{(])/g)], ends = new Map(), defs = [];
  for (let n = heads.length - 1; n >= 0; n--) {
    const m = heads[n], open = m.index + m[0].length - 1, o = src[open], c = o === '{' ? '}' : ')';
    let d = 0, j = open;
    for (; j < src.length; j++) {
      const ch = src[j];
      if (ch === '\\') { j++; continue; }
      if (ch === "'") { const k = src.indexOf("'", j + 1); if (k < 0) { j = src.length; break; } j = k; continue; }
      if (ch === '"') { j = skipDq(src, j); continue; }
      if (ch === o && j > open && ends.has(j)) { j = ends.get(j); if (j >= src.length) break; continue; }
      if (ch === o) d++;
      else if (ch === c && --d === 0) break;
    }
    ends.set(open, j);
    defs[n] = [m[1] ?? m[2], src.slice(open + 1, j)];
  }
  return new Map(defs);
}

// Wrapper programs and which of their options take a value. No prototype, so only own keys are wrappers (G19, run
// 20261120-1436-15e6): `toString -x` is an unknown program, not a wrapper whose option list is a function. Both tables are
// exported for policy.mjs's deny-only scan, which strips them without this parser.
export const WRAPPERS = { __proto__: null,
  sudo: ['-u', '-g', '-h', '-p', '-C', '-U', '-r', '-t', '-T', '-D', '-R', '--user', '--group', '--chdir'],
  env: ['-u', '-C', '--unset', '--chdir'],
  nice: ['-n', '--adjustment'],
  time: ['-f', '-o', '--format', '--output'],
  timeout: ['-s', '-k', '--signal', '--kill-after'],
  // (f) (run 20261211-1105-e734): Before, zsh's precommand modifiers noglob, nocorrect, - and builtin were an unknown program's name, so a force push
  // to main after one passed; now they are wrappers (builtin runs no function: zsh's builtin f fails, so only the program after it counts)
  nohup: [], command: [], noglob: [], nocorrect: [], '-': [], builtin: [], exec: ['-a'], stdbuf: ['-i', '-o', '-e'], caffeinate: ['-t', '-w'],
  xargs: ['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a', '--max-args', '--replace', '--delimiter', '--arg-file'],
};
export const KEYWORDS = ['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', 'fi', 'done', 'coproc']; // (f): coproc, a keyword in bash and zsh
const SHELLS = /^(ba|z|da|k)?sh$/;
// B1 (fix round 1 of run 20261211-1105-e734): the words f8e49bd's normalize did not strip, and zsh's precommand modifiers among them, which bash
// does not have (noglob cd /tmp moves zsh's shell only)
const NOVEL = new Set(['noglob', 'nocorrect', '-', 'builtin']);

/**
 * Strip assignments, keywords and wrappers; resolve `$VAR` from earlier assignments.
 * @returns {{argv: string[], script?: string}} script = inline code of `sh -c` / `eval`, to be parsed recursively
 *   (a) (run 20261211-1105-e734): and rest = the words after an `sh -c` script ($0, $1 and on), as written (a $X stays one, not its value), word = the command word as written (after
 *   the wrappers, before its path is cut), all and head = the words and the index of the first not an assignment or keyword (what the shell
 *   looks a function up by: the word as written, wrapper or not)
 *   Fix round 1 (run 20261211-1105-e734): plain = the words as f8e49bd's normalize left them, program first, where a word it did not strip
 *   (noglob, nocorrect, -, builtin, coproc) comes first (fix round 2: the command after it is this run's reading, which policy.mjs lets move no
 *   directory, so zsh, which said noglob, nocorrect or - came first, is gone); coproc = it runs in a child shell; shell = script runs in a child shell (sh -c, bash <<EOF); deep = a run of 17 builtin words
 *   was left unread. An assignment after coproc, noglob, nocorrect or - sets no variable here (bash sets none, zsh none in its shell but for
 *   nocorrect X=v), so the value from before stays
 */
export function normalize(argv, vars, heredoc) {
  let a = argv.map((w) => {
    const m = w.match(/^\$\{?(\w+)\}?$/);
    return m && vars.has(m[1]) ? vars.get(m[1]) : w;
  });
  const env = []; // leading assignments (`K=V cmd`, `env K=V cmd`): the command's environment, shown in asks
  let chdir = false; // `env -C dir`, `sudo -D dir`: the command runs in another directory (M9 r3)
  let head; // the first word that is no assignment or keyword
  let novel, coproc = false, deep = false;
  let s = 0; // the first word not stripped yet: an index, since shift() copies a long argv each time (G19, run 20261120-1436-15e6)
  for (;;) {
    while (s < a.length && /^[A-Za-z_]\w*=/.test(a[s])) { env.push(a[s]); const [k, ...v] = a[s++].split('='); if (novel === undefined) vars.set(k, v.join('=')); }
    // fix round 2 (D-20261211-f860): a word f8e49bd did not strip and nothing after it (noglob alone) is still f8e49bd's command (plain)
    if (s >= a.length) return novel === undefined ? { argv: [], env } : { argv: [], env, plain: [a[novel].split('/').pop(), ...a.slice(novel + 1)] };
    if (KEYWORDS.includes(a[s])) { if (a[s] === 'coproc') { coproc = true; novel ??= s; } s++; continue; }
    head ??= s;
    // builtin cd, pushd and popd stay as they were (policy.mjs follows them as G25 reads them, with its own directory rules). M3 (fix round 1):
    // Before, a run of 17 builtin words was left as one unknown program with no trace (builtin x17 exec <force push> passed); now it is left
    // unread (deep), so the classification is cut short and the scan decides. shortcut: setsPositional overflows on 100,000; upgrade with an
    // iterative setsPositional
    if (a[s] === 'builtin' && /^(cd|pushd|popd)$/.test(a[s + 1])) break;
    if (a[s] === 'builtin' && s + 17 <= a.length && a.slice(s, s + 17).every((w) => w === 'builtin')) { deep = true; break; }
    const name = a[s].split('/').pop();
    if (NOVEL.has(name)) novel ??= s;
    if (name in WRAPPERS) {
      s++;
      while (a[s]?.startsWith('-')) {
        const f = a[s++];
        if (name === 'env' && f === '-S') { return { argv: [], env, chdir, script: a.slice(s).join(' ') }; }
        if ((name === 'env' && /^(-C|--chdir(=|$))/.test(f)) || (name === 'sudo' && /^(-D|--chdir(=|$))/.test(f))) chdir = true;
        if (WRAPPERS[name].includes(f)) { s++; continue; }
        // clustered short options (`env -vC dir`, `env -iS 'cmd'`): the first value-taking letter takes the rest or the next word
        const cl = /^-([A-Za-z0-9]{2,})$/.exec(f);
        if (cl && (name === 'env' || name === 'sudo')) {
          for (let i = 0; i < cl[1].length; i++) {
            const opt = `-${cl[1][i]}`, last = i === cl[1].length - 1;
            if ((name === 'env' && opt === '-C') || (name === 'sudo' && opt === '-D')) chdir = true;
            if (name === 'env' && opt === '-S') return { argv: [], env, chdir, script: (last ? '' : cl[1].slice(i + 1) + ' ') + a.slice(s).join(' ') };
            if (WRAPPERS[name].includes(opt)) { if (last) s++; break; }
          }
        }
        if (name === 'nice' && /^-\d+$/.test(f)) continue;
      }
      if (name === 'timeout' && s < a.length) s++; // DURATION
      continue;
    }
    break;
  }
  const all = a, word = a[s];
  const more = { word, all, head, coproc, deep, plain: novel === undefined ? undefined : [all[novel].split('/').pop(), ...all.slice(novel + 1)] };
  a = a.slice(s);
  if (a[0]?.includes('/') && !a[0].endsWith('.mjs')) a[0] = a[0].split('/').pop();
  if (SHELLS.test(a[0])) {
    // fix round 4 (quality r4 MINOR): f8e49bd's reading of the options (--rcfile and --init-file take no value there), and, where one of them has a
    // value, the script after it as this run's reading (late: commandsOf reads it from redo, besides f8e49bd's): fix round 3's, additive (f860)
    const read = (value) => {
      let k = 1, hasC = false;
      while (/^[-+]/.test(a[k] ?? '')) {
        if (/^[-+][oO]$/.test(a[k]) || (value && /^--(?:rcfile|init-file)$/.test(a[k]))) { k += 2; continue; } // -o pipefail; bash's --rcfile f ("Invoking Bash")
        if (/^-[a-z]*$/i.test(a[k]) && /c/i.test(a[k])) hasC = true; // f8e49bd's -[a-z]*c[a-z]*, without its backtrack through each c (read twice after --rcfile)
        k++;
      }
      // M1 (fix round 1): rest from the words with the variables set before resolved (X=v; sh -c '…' _ "$X"), as the shell passes them
      return hasC && a[k] !== undefined ? { script: a[k], rest: all.slice(all.length - a.length + k + 1) } : { stdin: !hasC && a[k] === undefined };
    };
    const base = read(false), v = a.some((w) => /^--(?:rcfile|init-file)$/.test(w)) ? read(true) : null;
    const lv = v?.script !== undefined ? v : v?.stdin && !base.stdin && heredoc !== undefined ? { script: heredoc } : null;
    const late = lv && (lv.script !== base.script || !sameWords(lv.rest ?? [], base.rest ?? [])) ? { late: lv } : {};
    if (base.script !== undefined) return { argv: a, env, chdir, ...base, shell: true, ...more, ...late };
    if (base.stdin && heredoc !== undefined) return { argv: a, env, chdir, script: heredoc, shell: true, ...more, ...late }; // bash <<EOF
    if (late.late) return { argv: a, env, chdir, ...more, ...late };
  }
  if (a[0] === 'eval') return { argv: a, env, chdir, script: a.slice(1).join(' '), ...more };
  return { argv: a, env, chdir, ...more };
}

/** `$@`, `$*`, `$1`… of a function body → the call's arguments; zero: what `$0` is (an `sh -c` script's, where the call's has no value) */
const POSITIONAL = /^\$\{?([@*]|\d)\}?$/;
const substitute = (argv, args) => argv.flatMap((w) => {
  const m = POSITIONAL.exec(w);
  return !m ? [w] : '@*'.includes(m[1]) ? args : m[1] === '0' ? [w] : args[m[1] - 1] === undefined ? [] : [args[m[1] - 1]];
});
/** M1 (fix round 1 of run 20261211-1105-e734): Before, only a word that was a whole $1, $@ … was replaced, and only in argv, so "$1/make-it-ship",
 *  a redirect to "$1", of="$1" and a for loop over the arguments (for f; do rm -rf "$f"; done) passed; now a positional parameter is found anywhere in
 *  a word, and so is the variable of such a loop (loops: their names, at most 16, read as "$@"). A regex for both, global.
 *  Fix round 3 (security r3 M2): Before, a parameter was found only as $N, ${N}, $@ and $*, so "${1:-y}", "${@:1}" and zsh's $argv passed; now every
 *  spelling of bash's "Shell Parameter Expansion" and zsh's argv (zshparam(1)) counts, read as the parameter's value, the operator not applied (an
 *  over-reading: only more denies): ${N<op>…}, ${@<op>…} and ${*<op>…} for :- - := = :? ? :+ + # ## % %% / // ^ ^^ , ,, @ and :offset, ${10}, $argv,
 *  ${argv}, $argv[…] and ${argv[…]<op>…}, and a loop's ${v<op>…}. Not ${#N} (a length) or ${!N} (indirection). An operand stops at a brace and a
 *  subscript at a $ or [, so that a ${ or an argv[ left open is read once */
const OPERAND = String.raw`(?:[-:=+?#%/^,@][^{}]*)?`;
export const POSITIONAL_ANY = String.raw`\$(?:\{(?:\d+|[@*]|argv(?:\[[^\]{}]*\])?)${OPERAND}\}|argv(?:\[[^\]\s{}$[]*\]|(?!\w))|[\d@*])`;
export const positionalIn = (loops) => new RegExp(`${POSITIONAL_ANY}${loops.length ? `|\\$(?:\\{(?:${loops.join('|')})${OPERAND}\\}|(?:${loops.join('|')})(?!\\w))` : ''}`, 'g');
/** the parameter a match of positionalIn names: its number ('0', '1' …), '@' for all the arguments ($@, $*, ${@:N}, $argv, $argv[N,M], a loop's
 *  variable), or '0@' for $0 and all of them (${@:0}, ${*:0:N}: zsh's and bash 4's offset 0 starts at $0) */
// fix round 4 (security r4 M1): a number is read as one (${01} is $1, ${010} $10), not as the text '01'
export const paramOf = (m) => { const x = /^\$\{?(?:argv\[(\d+)\]|(\d+)|[@*](:\s*0+(?:[:}]|$)))/.exec(m), n = x?.[1] ?? x?.[2]; return n !== undefined ? String(Number(n)) : x?.[3] ? '0@' : '@'; };
const ANY_WORD = new RegExp(`^(?:${POSITIONAL_ANY})$`);
/** Fix round 4 (spec r4 MAJOR-1, security r4 M2 and M3): Before, a spelling the exact reading above did not know (${1:-${HOME}}, ${@:1:${#}},
 *  $argv[$#], ${@[1]}, ${~1}, ${(q)1}, ${!#}) or read wrong (${@:2}, $argv[2,-1], shift, set --) passed, one more each review round; now two
 *  over-reading rules close the class (they only add denies, from REDO and SCANS). Rule A: a word holding the start of a positional parameter (or of a
 *  loop's variable) in any spelling, a $ then, after an optional {, (…) flags or ~ = ^ ! #, a digit, @, *, # or argv, that the exact reading may
 *  read wrong (unsure) is also read with the whole word replaced by each argument and by all of them. Rule B: where the arguments move (MOVES: shift,
 *  set with words, an offset or a subscript of all of them, ${!…}), every such word is, and so is each argument after the first as the first */
const START = String.raw`\$\{?(?:\([^)$]*\)|[~=^!#])*(?:\d|[@*#]|argv\b`;
// (and a word that ends in ${: the parser splits an unquoted ${(q)1} at its parenthesis)
export const startIn = (loops) => new RegExp(`${START}${loops.map((v) => `|${v}\\b`).join('')})|\\$\\{$`);
/** whether w holds a start the exact reading (re, global) may read wrong: one it does not match, one whose match holds another $, or one a subscript follows */
export const unsure = (w, re, st) => {
  if (!w.includes('$')) return false;
  let left = '', at = 0;
  re.lastIndex = 0;
  for (const m of w.matchAll(re)) {
    if (m[0].includes('$', 1) || w[m.index + m[0].length] === '[') return true;
    left += `${w.slice(at, m.index)} `;
    at = m.index + m[0].length;
  }
  return st.test(left + w.slice(at));
};
export const MOVES = /\$\{?(?:[@*]|argv)\s*[:[]|\$\{!/;
/** the words set gives the arguments: those after --, else those that are no option */
export const setWords = (ws) => { const k = ws.indexOf('--'); return k >= 0 ? ws.slice(k + 1) : ws.filter((w) => !/^[-+]/.test(w)); };
/** the names of the for loops among commands that run over the arguments: for v, for v do, for v in "$@" (or any spelling of all of them) */
const loopsOf = (commands) => {
  const v = new Set();
  for (const { argv: a } of commands) {
    if (a[0] === 'for' && /^[A-Za-z_]\w*$/.test(a[1] ?? '') && (a.length === 2 || (a[2] === 'in' && a.length > 3 && a.slice(3).every((w) => ANY_WORD.test(w) && paramOf(w).endsWith('@')))) && v.add(a[1]).size >= 16) break;
  }
  return [...v];
};
/** [the words with each positional parameter (and loop variable) of re replaced: a whole word "$@" or "$v" by each argument, $N by one (none for a
 *  missing one), $0 by zero (kept without), inside a word all the arguments joined by blanks; whether a word a replacement made holds a blank] */
function fill(words, args, zero, re) {
  let blank = false;
  const all = (p) => (p === '0@' && zero !== undefined ? [zero, ...args] : args);
  const out = [];
  for (const w of words) {
    re.lastIndex = 0;
    const m = re.exec(w);
    if (!m) { out.push(w); continue; }
    if (m[0].length === w.length) {
      const p = paramOf(m[0]);
      const v = p.endsWith('@') ? all(p) : p === '0' ? [zero ?? w] : args[p - 1] === undefined ? [] : [args[p - 1]];
      for (const x of v) { out.push(x); blank ||= x !== w && /\s/.test(x); }
      continue;
    }
    const x = w.replace(re, (m0) => { const p = paramOf(m0); return p.endsWith('@') ? all(p).join(' ') : p === '0' ? zero ?? m0 : args[p - 1] ?? ''; });
    out.push(x);
    blank ||= /\s/.test(x) && !/\s/.test(w);
  }
  return { words: out, blank };
}
// U1 r3, r4: only these wrappers keep a function call (time, bash's keyword; exec, and zsh's noglob, nocorrect and -, which run one);
// (f) (run 20261211-1105-e734): builtin is none (zsh's builtin f fails)
const CALLS = new Set(['time', 'exec', 'noglob', 'nocorrect', '-']);
/**
 * (a) m1 (run 20261211-1105-e734): Before, a function was looked up by the command word with its path cut to the last part, so
 * git(){ /usr/bin/git "$@"; } read as a call of itself, and one named like a wrapper (nice(){ …; }; nice x) was stripped as the wrapper; now
 * [name, arguments] of each function n calls: the word as written is looked up first (bash and zsh call a function whose name holds a slash, and
 * "f" or \f calls f), with the words after it; then, as before, the function the program after the wrappers names, unless a wrapper that
 * runs no function came first
 */
function callsOf(n, functions) {
  if (n.head === undefined) return [];
  const lead = n.all[n.head], first = lead.split('/').pop(), out = [];
  if (functions.has(lead)) out.push([lead, n.all.slice(n.head + 1)]);
  if (n.word !== lead && functions.has(n.word) && !(first in WRAPPERS && !CALLS.has(first) && !functions.has(first))) out.push([n.word, n.argv.slice(1)]);
  return out;
}
// B1 (fix round 1): f8e49bd's keywords and wrappers, by which baseCall finds the call it made
const BASE_KEYWORDS = KEYWORDS.filter((k) => k !== 'coproc');
/** B1 (fix round 1): [name, arguments] of the call f8e49bd made for n, the normalized words of c (as 035b9ee, unless a wrapper that runs no
 *  function came first), from the words as its normalize left them (plain), or null */
function baseCall(n, c, functions) {
  const words = n.plain ?? n.argv;
  if (!functions.has(words[0])) return null;
  const first = c.argv.find((w) => !/^[A-Za-z_]\w*=/.test(w) && !BASE_KEYWORDS.includes(w))?.split('/').pop();
  return first in WRAPPERS && !NOVEL.has(first) && first !== 'time' && first !== 'exec' && !functions.has(first) ? null : [words[0], words.slice(1)];
}
const sameWords = (a, b) => a.length === b.length && a.every((w, i) => w === b[i]);

/**
 * All simple commands, recursively expanded through `sh -c` / `eval` and through calls of shell functions and aliases
 * defined in the command (the body's commands with the call's arguments, as the shell runs them), normalized.
 * G22 (run 20261120-1436-15e6): budget is classify()'s work budget ({left}, shared by the whole call; omitted: unlimited). The text
 * parsed (one unit per 32 characters), the function map copied for each call and each expanded command spend it, and once it is
 * spent nothing more is expanded, while every command parsed here is still returned.
 * U1 r2 (run 20261207-1645-6974, review round 2): Before, a sh -c, eval or function body nested deeper than five levels was left unexpanded
 * with no trace, so six evals before a force push to main passed the guard; now deep says that one was (or parseShell's deep), and the
 * guard cuts its classification short (policy.mjs limit()). A call made through command, which looks up no function, is not expanded as
 * one, nor an alias's own name in its value (alias ls='ls -G': bash and zsh expand no alias there), so neither counts as recursion.
 * r12 (run 20261207-1645-6974, review round 12): Before (Ledger r11-r11d), the commands of a reading only this run makes (zsh's second reading,
 * all of a text 035b9ee read otherwise) were marked (again) and spent a budget of their own, and 035b9ee's reading of a script or body was
 * expanded here ahead of this one; now each pass of policy.mjs reads every text one way (baseReading), so all of it spends budget
 * (a) (run 20261211-1105-e734): Before, a command that a function body's arguments made (f(){ "$@"; }; f f <push>, f sh -c '<push>', f eval
 * '<push>') was only normalized, so its script was dropped and a function it names was not called, and the words after an `sh -c` script
 * ($0, $1 and on) were dropped; now each such command is read again (a script expanded, a function called, the words after an `sh -c`
 * script substituted into its commands), one level deeper, from redo, a budget of its own that 035b9ee's checks never spend (omitted: budget;
 * each: what a command it makes spends besides its length, as units of the budget: policy.mjs's checks of the command cost far more than commandsOf's work).
 * Past it the re-reading is skipped, and the caller sees redo.left below zero and records the limit. A command is read again only where
 * a positional word was replaced and the command named no script or function before it (x: f(){ g "$@"; } expanded g with `$@` as its
 * arguments, which the call's own substitution passes on)
 * shortcut: g(){ cp x "$2"; } called by f(){ g "$@"; } sees one word for "$@", so its $2 stays unread, as before; upgrade by reading it again
 * B1 (fix round 1 of run 20261211-1105-e734): Before, the calls, scripts, words and commands only this run reads (a call through noglob,
 * nocorrect, - or coproc, of a function named with a slash or like a wrapper, the body an alias on its line hides, a script after such a word,
 * the wrappers of a body's command, a command a re-reading made inside a body) spent budget, the work budget 035b9ee's checks spend, so a
 * deny of 035b9ee after them was lost; now budget is spent on 035b9ee's reading alone, as 035b9ee spent it (its calls, by f8e49bd's rule,
 * its commands and their whole-word substitution), and all of this run's reading on redo: its commands are pushed besides 035b9ee's, marked
 * again (policy.mjs checks them from a budget of their own), and past redo none is made. B2: a command coproc runs and the commands of a
 * shell's script run in a child shell: each carries sub ({up}: the child shell, in the one around it), so that policy.mjs restores the
 * directory a cd there moved once the child shell ends. M1: a positional parameter inside a word, in a redirect target and as a for loop's
 * variable is replaced in this run's reading, and a replaced word that holds a blank has the command read once more as a script (as eval)
 */
export function commandsOf(src, budget = { left: Infinity }, depth = 0, known = new Map(), redo = budget) {
  // fix round 6: a re-reading that redo cannot pay to parse is left unread before parsing (redo below zero: the caller records the limit)
  if (budget === redo && redo.each !== undefined && redo.left < known.size + (src.length >> 5)) { redo.left = -1; return { commands: [], text: '', functions: new Map(known), deep: false }; }
  const p = parseShell(src);
  const vars = new Map();
  const out = [];
  let text = p.text, deep = p.deep;
  const functions = new Map([...known, ...p.functions]);
  // B1: a name only this run reads (a slash in it, or \0 and the name: the body an alias on its line hides) is copied from redo
  let mine = 0;
  for (const k of known.keys()) if (k.includes('/') || k[0] === '\0') mine++;
  budget.left -= known.size - mine + (src.length >> 5);
  redo.left -= mine;
  const aliased = new Set();
  for (const c of p.commands) {
    if (c.argv[0] !== 'alias') continue;
    // (a) m1: the alias's own name is the first word of its value that is no assignment (alias ls='LC_ALL=C ls -G'). Same line (run
    // 20261211-1105-e734): Before, an alias replaced a function of its name (f(){ cp x "$1"; }; alias f=true; f sub/.git), which the shell
    // calls when both are on one line; now the alias replaces it as before, and the function's body is kept as \0 and its name, called from redo
    for (const def of c.argv.slice(1)) {
      const m = /^([^=\s]+)=([^]*)$/.exec(def);
      if (!m) continue;
      if (functions.has(m[1]) && !aliased.has(m[1]) && !functions.has(`\0${m[1]}`)) functions.set(`\0${m[1]}`, functions.get(m[1]));
      aliased.add(m[1]);
      functions.set(m[1], `${m[2].match(/\S+/g)?.find((w) => !/^[A-Za-z_]\w*=/.test(w)) === m[1] ? 'command ' : ''}${m[2]} "$@"`);
    }
  }
  /** whether n is a script or a call that was expanded (or is read again), so that a command made of it is not read again for its words: not
   *  where the script is a positional word itself (sh -c "$@"), which only the substitution fills in */
  const expanded = (m) => (m.script !== undefined && !ANY_WORD.test(m.script)) || callsOf(m, functions).length > 0;
  /** the command c made by this run's reading (from redo) says so (again), so that policy.mjs checks it from a budget of its own */
  const tag = (c, bud) => (bud === redo && !c.again ? { ...c, again: true } : c);
  /** what a command a re-reading makes spends (bud.each, and one per character of its paths, an eighth of the rest: policy.mjs's checks of a path cost by its length), as units of bud */
  const weigh = (bud, argv) => (bud.each === undefined ? 0 : bud.each + argv.reduce((k, w) => k + (w.includes('/') ? w.length : w.length >> 3), 0));
  /** B2: the commands pushed from index from on run in a child shell (sub: a new one), inside the ones they already run in. Fix round 5: or in
   *  the child shell sub of the command they were read again from. Before, those ran in none, so policy.mjs left sub before them and restored its
   *  directory (f(){ bash <<E with cd .git, $2 and rm -rf $1 in it, called with make-it-ship 'x y', passed, where 035b9ee denied it) */
  const child = (from, sub = {}) => {
    for (let k = from; k < out.length; k++) {
      let s = out[k].sub;
      if (!s) { out[k] = { ...out[k], sub }; continue; }
      while (s !== sub && s.up) s = s.up;
      if (s !== sub) s.up = sub;
    }
  };
  /** commands (of a body or script, already normalized) with the words of a call or script substituted, pushed. 035b9ee's reading: a body's
   *  commands with their whole words $1, $@ … replaced, spending bud (past it the body's rest is dropped, as before); raw: a script's commands
   *  as they are. This run's reading, from redo, besides it: the words as written (wrappers and all: a wrapper stripped before the substitution,
   *  command ls "$@", must not leave a program that is a function's name to be called again as the function), with every positional parameter
   *  and loop variable replaced, in the redirect targets too, pushed where it differs, and read again where one was replaced; a command a
   *  re-reading made (again) is read only so. make: the pushed command from the parsed one, the normalized words and the redirects */
  const feed = (commands, args, zero, bud, make, raw, d) => {
    // what "$@" or "$*" (all of the call's arguments) and $N (one of them) copy into the body is spent before it is made, like
    // parsed text: one unit per word and per 32 characters (T2 review)
    const size = args.reduce((s, a) => s + 1 + (a.length >> 5), 0);
    const spend = (w) => { const q = POSITIONAL.exec(w)?.[1]; return !q || q === '0' ? 1 : '@*'.includes(q) ? size : 1 + ((args[q - 1]?.length ?? 0) >> 5); };
    const loops = loopsOf(commands), re = positionalIn(loops), st = startIn(loops);
    // fix round 4: rule B's arguments are the call's and the words a set gives; rule A reads the words the exact reading may read wrong
    const moves = commands.some((c) => c.argv[0] === 'shift' || (c.argv[0] === 'set' && c.argv.length > 1) || (c.raw ?? c.argv).some((w) => MOVES.test(w)));
    const over = moves ? [...args, ...commands.flatMap((c) => (c.argv[0] === 'set' ? setWords(c.argv.slice(1)) : []))] : args;
    const pick = (w) => (moves ? w.includes('$') && st.test(w) : unsure(w, re, st));
    // what a word costs as weigh charges it; suf[k]: what the arguments from the k-th on cost (a reading is charged before it is made)
    const wt = (w) => (w.includes('/') ? w.length : w.length >> 3), suf = new Array(over.length + 1).fill(0);
    for (let k = over.length - 1; k >= 0; k--) suf[k] = suf[k + 1] + wt(over[k]);
    /** rules A and B for ic, from redo: each picked word replaced by each argument (as words), by all of them (one word) and, where they move, by
     *  the arguments from the second, third … on; each reading pushed (again) and read again as a substitution's is. Fix round 5 (security r5 B1,
     *  quality r5 M1): Before, a word under 8 characters with no / cost nothing, so a 450,000-word command that shifts was copied about 75 times
     *  on REDO and each copy checked in full (879 KB: 10 s in the hook, where 035b9ee took 0.5 s); now each word a reading makes costs one unit
     *  besides its length, as cost() charges T1's reading, and the inputs are picked once */
    const overRead = (ic, words, reds, d) => {
      if (!over.length || redo.left < 0) return;
      const wp = words.map(pick), rp = reds.map(pick), np = wp.filter(Boolean).length + rp.filter(Boolean).length;
      if (!np) return;
      const ip = (ic.inputs ?? []).map(pick);
      const fixed = 1 + (redo.each ?? 0) + words.reduce((n, w, i) => n + (wp[i] ? 0 : 1 + wt(w)), 0) + reds.reduce((n, w, i) => n + (rp[i] ? 0 : 1 + wt(w)), 0);
      // 0: each argument; -1: all of them as one word; 1, 2 …: from the second, third … on, where they move
      // fix round 6: and where they move, the one argument from the second, third … on (a word that selects one parameter after a shift)
      const tail = moves ? Array.from({ length: over.length - 1 }, (_, j) => j + 1) : [];
      for (const [k, one] of [[0], ...(over.length > 1 ? [[-1]] : []), ...tail.map((j) => [j]), ...tail.map((j) => [j, true])]) {
        const from = Math.max(k, 0);
        if ((redo.left -= fixed + np * (suf[from] + (over.length - from))) < 0) return;
        const vals = k < 0 ? [over.join(' ')] : one ? [over[k]] : over.slice(k);
        const ws = words.flatMap((w, i) => (wp[i] ? vals : [w])), rs = reds.map((w, i) => (rp[i] ? vals.join(' ') : w));
        const m = normalize(ws, new Map());
        if (!m.argv.length) continue;
        out.push(tag(make(ic, m, { redirects: rs, inputs: (ic.inputs ?? []).map((t, j) => (ip[j] ? vals.join(' ') : t)) }), redo));
        const at = out.length;
        if (!ic.x) again(m, d, vals.length === 1 && /\s/.test(vals[0]));
        if (ic.sub) child(at, ic.sub);
      }
    };
    const cost = (k, w) => { re.lastIndex = 0; let n = k + 1; for (const m of w.matchAll(re)) { const q = paramOf(m[0]); n += q.endsWith('@') ? size + (q === '0@' ? 1 + ((zero?.length ?? 0) >> 5) : 0) : 1 + ((args[q - 1]?.length ?? zero?.length ?? 0) >> 5); } return n; };
    /** 0: no positional parameter or loop variable in ws; 1: whole words $1, $@ … only; 2: one inside a word, or a loop variable */
    const level = (ws) => {
      let l = 0;
      for (const w of ws) {
        re.lastIndex = 0;
        const m = re.exec(w);
        if (!m || (m[0] === w && paramOf(w) === '0' && zero === undefined)) continue;
        if (m[0] !== w || !POSITIONAL.test(w)) return 2; // fix round 3: a spelling 035b9ee's whole-word substitution does not know is this run's
        l = 1;
      }
      return l;
    };
    for (const ic of commands) {
      const fresh = ic.again === true;
      let mb = null;
      if (raw) out.push(make(ic));
      else if (!fresh) {
        // 035b9ee's substitution, from bud: past it the rest of the body is dropped, as before
        if (bud.left < 0 || (bud.left -= ic.argv.reduce((k, w) => k + spend(w), 0)) < 0) break;
        // fix round 2 (D-20261211-f860): f8e49bd's words (plain), where a word it did not strip came first: the stripped command is this run's,
        // pushed (again) from the copy its body's reading made
        mb = normalize(substitute(ic.argv, args), new Map());
        const kept = mb.plain === undefined ? mb : { argv: mb.plain, env: mb.env, chdir: mb.chdir };
        if (kept.argv.length && ((bud.left -= weigh(bud, kept.argv)) >= 0 || bud !== redo)) out.push(tag(make(ic, kept), bud));
        else if (bud === redo && bud.left < 0) break;
      }
      const words = ic.raw ?? ic.argv, reds = ic.redirects ?? [], lw = level(words), lr = level(reds);
      overRead(ic, words, reds, d);
      if (!lw && !lr && (raw || !fresh)) continue;
      // this run's reading, from redo (past it not read: the caller records the limit), unless it is 035b9ee's: whole words replaced, no wrapper
      const same = mb !== null && lw < 2 && !lr && sameWords(words, ic.argv);
      if (!same && (redo.left < 0 || (redo.left -= words.reduce(cost, 0) + reds.reduce(cost, 0)) < 0)) continue;
      const f = fill(words, args, zero, re), m = same ? mb : normalize(f.words, new Map());
      // pushed where it differs from 035b9ee's: a script's command with a word replaced, a parameter inside a word or in a redirect, a loop's variable
      if (!same && m.argv.length && (raw || fresh || lr || lw === 2 || !sameWords(f.words, substitute(words, args)))) {
        if ((redo.left -= weigh(redo, m.argv)) < 0) continue;
        const r = lr ? fill(reds, args, zero, re).words : reds;
        out.push(tag(make(ic, m, { redirects: r, inputs: lr ? (ic.inputs ?? []).map((t) => fill([t], args, zero, re).words[0] ?? t) : ic.inputs }), redo));
      }
      const at = out.length;
      if (!ic.x && (lw || lr)) again(m, d, f.blank);
      if (ic.sub) child(at, ic.sub);
    }
  };
  /** expand a script (sh -c, eval) of n, a command at level d: its commands, with the words after an `sh -c` script substituted. Fix round 5
   *  (spec r5 BLOCKING-1, quality r5 B1): own = this run's reading only (again, only, late, novel). Before, every script's functions and aliases
   *  went into the table 035b9ee's reading of the later commands looks calls up in, so f(){ echo "$1"; }; f 'g(){ :; }' redefined g, and g main,
   *  a force push to main 035b9ee denied, passed; now such a reading keeps them in its own copy (inner's), used for that reading alone */
  const runScript = (n, bud, d, own = false) => {
    const from = out.length, inner = commandsOf(n.script, bud, d + 1, functions, redo);
    // r11e (run 20261207-1645-6974, the session after round 11d): Before, the expanded commands were spread as push() arguments (250,000
    // of them threw "Maximum call stack size exceeded": fail closed, nothing printed with the guard off, where 035b9ee denied what followed);
    // now they are pushed one by one. B1: the ones a re-reading made are counted from redo
    let mine = 0;
    for (const ic of inner.commands) if (ic.again) mine++;
    bud.left -= inner.commands.length - mine;
    redo.left -= mine;
    const mark = (ic) => tag(n.chdir || n.only ? { ...ic, ...(n.chdir ? { chdir: true } : {}), ...(n.only ? { only: true } : {}) } : ic, bud);
    // a word the shell expands first ($X unset, $( ), a backtick) is no known value: such a call keeps 035b9ee's reading (policy.mjs asks about the $@ left)
    if (n.rest?.length && redo.left >= 0 && !n.rest.some((w) => /[$`]/.test(w))) {
      feed(inner.commands, n.rest.slice(1), n.rest[0], redo, (ic, m, r) => mark(m ? { ...ic, argv: m.argv, raw: m.all, x: expanded(m), ...r } : ic), true, d + 1);
    } else for (const ic of inner.commands) { if ((bud.left -= weigh(bud, ic.argv)) < 0 && bud === redo) break; out.push(mark(ic)); }
    if (n.shell) child(from);
    deep ||= inner.deep;
    text += ` ${inner.text} `;
    if (!own) for (const [k, v] of inner.functions) functions.set(k, v);
  };
  /** expand a call of the function name made at level d: its body's commands with the call's arguments, as the shell runs them */
  const runCall = (name, args, bud, d) => {
    const body = commandsOf(functions.get(name), bud, d + 1, functions, redo);
    deep ||= body.deep;
    let mine = 0;
    for (const ic of body.commands) if (ic.again) mine++;
    bud.left -= body.commands.length - mine;
    redo.left -= mine;
    feed(body.commands, args, undefined, bud, (ic, m, r) => ({ argv: m.argv, raw: m.all, x: expanded(m), redirects: r?.redirects ?? ic.redirects, inputs: r?.inputs ?? ic.inputs, env: ic.env ?? [],
      ...(ic.sub ? { sub: ic.sub } : {}), ...(ic.again ? { again: true } : {}) }), false, d + 1);
  };
  /** the calls this run makes besides 035b9ee's (base) for n, at level d, from redo: the ones callsOf finds, and the hidden body of each name called */
  const moreCalls = (n, base, d) => {
    const calls = callsOf(n, functions).filter(([name, args]) => !base || name !== base[0] || !sameWords(args, base[1]));
    for (const [name, args] of [...(base ? [base] : []), ...calls]) if (functions.has(`\0${name}`)) calls.push([`\0${name}`, args]);
    if (calls.length && d >= 5) deep = true;
    for (const [name, args] of calls) if (d < 5 && redo.left >= 0) runCall(name, args, redo, d);
  };
  /** (a) read a command that substituted words made at level d again: its script, and the functions it calls, one level deeper, from redo;
   *  M1: a word a substitution made that holds a blank (blank) has its words read once more as a script, as eval reads them, for its denies */
  function again(m, d, blank) {
    const calls = callsOf(m, functions);
    if (m.script === undefined && !calls.length && !blank) return;
    if (d >= 5) { deep = true; return; }
    if (redo.left < 0) return;
    redo.left -= 1;
    if (m.script !== undefined) runScript(m, redo, d, true);
    // read for denies only (only): a quoted argument with blanks is one word to the shell, so what reading it as words would ask is no question
    else if (blank && m.all) runScript({ script: m.all.join(' '), only: true }, redo, d, true);
    for (const [name, args] of calls) if (redo.left >= 0) runCall(name, args, redo, d);
  }
  // M1: for f do … (no ; before do) is one command to the parser: besides it (035b9ee's reading), its loop and the command after do are read
  // apart, as this run's (mine). shortcut: they resolve no variable set before; upgrade with a copy of vars
  const commands = [];
  for (const c of p.commands) {
    commands.push(c);
    if (c.argv[0] === 'for' && c.argv[2] === 'do') commands.push({ argv: c.argv.slice(0, 2), mine: true }, { ...c, argv: c.argv.slice(3), mine: true });
  }
  for (const c of commands) {
    const n = normalize(c.argv, c.mine ? new Map() : vars, c.heredoc), from = out.length;
    deep ||= n.deep;
    // B1: a command only this run reads (after a word f8e49bd did not strip, or after for f do) is read from redo, and f8e49bd's words are kept
    const novel = n.plain !== undefined || c.mine === true, b = novel ? redo : budget;
    if (n.script !== undefined && depth < 5 && b.left >= 0) runScript(n, b, depth, novel);
    else deep ||= n.script !== undefined && depth >= 5;
    // fix round 3, 4: a script after --rcfile f or --init-file f is this run's reading, besides f8e49bd's
    if (n.late && depth < 5 && redo.left >= 0) runScript({ ...n, ...n.late, shell: true }, redo, depth, true);
    else deep ||= n.late !== undefined && depth >= 5;
    // `exec 3> f` and a bare `> f` still write f, and a bare `K=V` sets a variable (exported under `set -a`): keep them as a no-op command (`:`)
    // fix round 2 (D-20261211-f860): what a for-do split (mine) makes is this run's reading, so it is marked again and no plain copy is made of it
    if (!n.argv.length) {
      if (n.plain !== undefined && !c.mine) out.push({ argv: n.plain, redirects: c.redirects ?? [], inputs: c.inputs ?? [], env: n.env ?? [] });
      else if (c.redirects?.length || n.env?.length) out.push({ argv: [':'], redirects: c.redirects ?? [], inputs: c.inputs ?? [], env: n.env ?? [], ...(c.mine ? { again: true } : {}) });
    }
    else {
      // the call f8e49bd made, where this run makes it too (m1: git(){ /usr/bin/git "$@"; } no longer calls itself), spends budget
      const calls = callsOf(n, functions), was = c.mine ? null : baseCall(n, c, functions), x = (n.script !== undefined && !ANY_WORD.test(n.script)) || calls.length > 0;
      const base = was && calls.some(([name, args]) => name === was[0] && sameWords(args, was[1])) ? was : null;
      const made = { argv: n.argv, raw: n.all, x, redirects: c.redirects ?? [], inputs: c.inputs ?? [], env: n.env ?? [], chdir: n.chdir };
      if (n.plain !== undefined && !c.mine) out.push({ argv: n.plain, redirects: made.redirects, inputs: made.inputs, env: made.env, chdir: n.chdir });
      if (novel) { if ((redo.left -= weigh(redo, n.argv)) >= 0) out.push({ ...made, again: true }); } else out.push(made);
      // U1 r3 (run 20261207-1645-6974, review round 3): Before, only command before the name ran the program instead of the function, so
      // ls(){ env LC_ALL=C ls "$@"; } read as a recursion and got the depth-limit ask; now no wrapper (env, nice, sudo, xargs, exec ...) runs
      // a shell function, only time, bash's keyword, keeps the call. U1 r4 (review round 4): zsh's exec does run one, and a wrapper's name the
      // command defines as a function or an alias is no wrapper, so both keep the call too (exec f, nice(){ "$@"; }; nice f)
      if (base && depth < 5 && budget.left >= 0) runCall(base[0], base[1], budget, depth);
      else deep ||= base !== null && depth >= 5;
      moreCalls(n, base, depth);
    }
    if (n.coproc) child(from);
  }
  return { commands: out, text, functions, deep };
}
