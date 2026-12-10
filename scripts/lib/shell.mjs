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
/** The text between the quotes of a $'…' (ANSI-C) string, decoded. */
const ansiC = (s) => s.replace(/\\(?:(x[\dA-Fa-f]{1,2}|u[\dA-Fa-f]{1,4}|U[\dA-Fa-f]{1,8}|[0-7]{1,3}|c[^])|(.))/g,
  (_, n, x) => (n ? String.fromCodePoint(Math.min(escCode(n), 0x10ffff)) : ESC[x] ?? x)).split('\0')[0];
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
  return m && [m[0], m[0].replace(parts, (p, a, d, q, e) => (a !== undefined ? ansiC(a) : d !== undefined ? d.replace(/\\\n|\\(["\\$`])/g, (_, x) => x ?? '')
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
function functionDefs(src) {
  const heads = [...src.matchAll(/(?:^|[\s;&|(){}])(?:function\s+([\w.:-]+)\s*(?:\(\s*\))?|([\w.:-]+)\s*\(\s*\))\s*([{(])/g)], ends = new Map(), defs = [];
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
  nohup: [], command: [], exec: ['-a'], stdbuf: ['-i', '-o', '-e'], caffeinate: ['-t', '-w'],
  xargs: ['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a', '--max-args', '--replace', '--delimiter', '--arg-file'],
};
export const KEYWORDS = ['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', 'fi', 'done'];
const SHELLS = /^(ba|z|da|k)?sh$/;

/**
 * Strip assignments, keywords and wrappers; resolve `$VAR` from earlier assignments.
 * @returns {{argv: string[], script?: string}} script = inline code of `sh -c` / `eval`, to be parsed recursively
 */
export function normalize(argv, vars, heredoc) {
  let a = argv.map((w) => {
    const m = w.match(/^\$\{?(\w+)\}?$/);
    return m && vars.has(m[1]) ? vars.get(m[1]) : w;
  });
  const env = []; // leading assignments (`K=V cmd`, `env K=V cmd`): the command's environment, shown in asks
  let chdir = false; // `env -C dir`, `sudo -D dir`: the command runs in another directory (M9 r3)
  let s = 0; // the first word not stripped yet: an index, since shift() copies a long argv each time (G19, run 20261120-1436-15e6)
  for (;;) {
    while (s < a.length && /^[A-Za-z_]\w*=/.test(a[s])) { env.push(a[s]); const [k, ...v] = a[s++].split('='); vars.set(k, v.join('=')); }
    if (s >= a.length) return { argv: [], env };
    if (KEYWORDS.includes(a[s])) { s++; continue; }
    const name = a[s].split('/').pop();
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
  a = a.slice(s);
  if (a[0]?.includes('/') && !a[0].endsWith('.mjs')) a[0] = a[0].split('/').pop();
  if (SHELLS.test(a[0])) {
    let k = 1;
    let hasC = false;
    while (/^[-+]/.test(a[k] ?? '')) {
      if (/^[-+][oO]$/.test(a[k])) { k += 2; continue; } // -o pipefail
      if (/^-[a-z]*c[a-z]*$/i.test(a[k])) hasC = true;
      k++;
    }
    if (hasC && a[k] !== undefined) return { argv: a, env, chdir, script: a[k] };
    if (!hasC && a[k] === undefined && heredoc !== undefined) return { argv: a, env, chdir, script: heredoc }; // bash <<EOF
  }
  if (a[0] === 'eval') return { argv: a, env, chdir, script: a.slice(1).join(' ') };
  return { argv: a, env, chdir };
}

/** `$@`, `$*`, `$1`… of a function body → the call's arguments */
const POSITIONAL = /^\$\{?([@*]|\d)\}?$/;
const substitute = (argv, args) => argv.flatMap((w) => {
  const m = POSITIONAL.exec(w);
  return !m ? [w] : '@*'.includes(m[1]) ? args : m[1] === '0' ? [w] : args[m[1] - 1] === undefined ? [] : [args[m[1] - 1]];
});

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
 */
export function commandsOf(src, budget = { left: Infinity }, depth = 0, known = new Map()) {
  const p = parseShell(src);
  const vars = new Map();
  const out = [];
  let text = p.text, deep = p.deep;
  const functions = new Map([...known, ...p.functions]);
  budget.left -= known.size + (src.length >> 5);
  for (const c of p.commands) {
    if (c.argv[0] !== 'alias') continue;
    for (const def of c.argv.slice(1)) { const m = /^([^=\s]+)=([^]*)$/.exec(def); if (m) functions.set(m[1], `${m[2].split(/\s/)[0] === m[1] ? 'command ' : ''}${m[2]} "$@"`); }
  }
  for (const c of p.commands) {
    const n = normalize(c.argv, vars, c.heredoc);
    if (n.script !== undefined && depth < 5 && budget.left >= 0) {
      const inner = commandsOf(n.script, budget, depth + 1, functions);
      // r11e (run 20261207-1645-6974, the session after round 11d): Before, the expanded commands were spread as push() arguments (250,000
      // of them threw "Maximum call stack size exceeded": fail closed, nothing printed with the guard off, where 035b9ee denied what followed);
      // now they are pushed one by one
      budget.left -= inner.commands.length;
      for (const ic of inner.commands) out.push(n.chdir ? { ...ic, chdir: true } : ic);
      deep ||= inner.deep;
      text += ` ${inner.text} `;
      for (const [k, v] of inner.functions) functions.set(k, v);
    } else deep ||= n.script !== undefined && depth >= 5;
    // `exec 3> f` and a bare `> f` still write f, and a bare `K=V` sets a variable (exported under `set -a`): keep them as a no-op command (`:`)
    if (!n.argv.length) { if (c.redirects?.length || n.env?.length) out.push({ argv: [':'], redirects: c.redirects ?? [], inputs: c.inputs ?? [], env: n.env ?? [] }); continue; }
    out.push({ argv: n.argv, redirects: c.redirects ?? [], inputs: c.inputs ?? [], env: n.env ?? [], chdir: n.chdir });
    // U1 r3 (run 20261207-1645-6974, review round 3): Before, only command before the name ran the program instead of the function, so
    // ls(){ env LC_ALL=C ls "$@"; } read as a recursion and got the depth-limit ask; now no wrapper (env, nice, sudo, xargs, exec ...) runs
    // a shell function, only time, bash's keyword, keeps the call. U1 r4 (review round 4): zsh's exec does run one, and a wrapper's name the
    // command defines as a function or an alias is no wrapper, so both keep the call too (exec f, nice(){ "$@"; }; nice f)
    const first = c.argv.find((w) => !/^[A-Za-z_]\w*=/.test(w) && !KEYWORDS.includes(w))?.split('/').pop();
    const call = functions.has(n.argv[0]) && !(first in WRAPPERS && first !== 'time' && first !== 'exec' && !functions.has(first));
    if (call && depth < 5 && budget.left >= 0) {
      const body = commandsOf(functions.get(n.argv[0]), budget, depth + 1, functions), inner = body.commands, args = n.argv.slice(1);
      deep ||= body.deep;
      // what "$@" or "$*" (all of the call's arguments) and $N (one of them) copy into the body is spent before it is made, like
      // parsed text: one unit per word and per 32 characters (T2 review)
      const size = args.reduce((s, a) => s + 1 + (a.length >> 5), 0);
      const spend = (w) => { const p = POSITIONAL.exec(w)?.[1]; return !p || p === '0' ? 1 : '@*'.includes(p) ? size : 1 + ((args[p - 1]?.length ?? 0) >> 5); };
      budget.left -= inner.length;
      for (const ic of inner) {
        if ((budget.left -= ic.argv.reduce((k, w) => k + spend(w), 0)) < 0) break;
        const argv = normalize(substitute(ic.argv, args), new Map()).argv;
        if (argv.length) out.push({ argv, redirects: ic.redirects, inputs: ic.inputs, env: ic.env ?? [] });
      }
    } else deep ||= call && depth >= 5;
  }
  return { commands: out, text, functions, deep };
}
