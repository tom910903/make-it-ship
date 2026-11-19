// G14: the failing tests a failed check names, read from its output: the spec reporter's summary, else node:test TAP.
import { stripVTControlCharacters } from 'node:util';
import { maskSecrets } from './mask.mjs';

// a TAP test point: its indentation, "not ", and its description (the name, with # written as \# and \ as \\, then a directive)
const POINT = /^( *)(not )?ok \d+(?: - (.*))?$/;
// a # TODO or # SKIP directive: its # follows a space, so it is never the \# of a name
const DIRECTIVE = /\s#\s*(?:todo|skip)\b/i;
// a failing test in the spec reporter's summary: name (duration), then " # TODO" or a todo's reason
const SPEC = /^✖ (.*) \([\d.]+ms\)( # .*)?$/;

/** {total, names} of the failing tests in a check's (masked) output: at most 10 names, each masked again and cut at 200 characters.
 *  Masked again since an ANSI code inside a secret hid it from the output's masking and stripping the code joins it; before the cut,
 *  which could leave a piece too short to match. */
export function failingTests(output) {
  const lines = stripVTControlCharacters(output).split(/\r?\n/); // \r\n: a check run through a pty
  // G14: the spec reporter prints a test's own output as it is (TAP lines too), TAP as # comment lines: a summary header at
  // the line start comes only from the spec reporter
  const names = lines.includes('✖ failing tests:') ? specNames(lines) : lines.includes('TAP version 13') ? tapNames(lines) : [];
  // a cut through an emoji would leave half of its surrogate pair
  return { total: names.length, names: names.slice(0, 10).map((n) => maskSecrets(n).slice(0, 200).replace(/[\ud800-\udbff]$/, '')) };
}

function tapNames(lines) {
  const names = [];
  for (let i = 0; i < lines.length; i++) {
    const m = POINT.exec(lines[i]); // never a # comment line: Subtest headers, and a test's own output under --test
    if (!m) continue;
    // G14: its YAML block closes only at a ... with the indentation of its ---, since an assertion message in it can quote
    // nested TAP with its own --- and ...
    const indent = /^( *)---$/.exec(lines[i + 1] ?? '')?.[1];
    let parent = false;
    if (indent !== undefined) {
      const end = lines.indexOf(`${indent}...`, i + 2);
      parent = lines.slice(i + 2, end < 0 ? lines.length : end).includes(`${indent}failureType: 'subtestsFailed'`);
      i = end < 0 ? lines.length : end;
    }
    // a parent failed because a subtest did: the subtest is named
    if (m[2] && !parent && !DIRECTIVE.test(m[3] ?? '')) names.push((m[3] ?? '').replace(/\\([\\#])/g, '$1'));
  }
  return names;
}

// shortcut: only the last summary is read (a check that runs node --test twice with the spec reporter names the last run's failures), read each summary if such checks appear
function specNames(lines) {
  return lines.slice(lines.lastIndexOf('✖ failing tests:') + 1).map((l) => SPEC.exec(l)).filter((m) => m && !m[2]).map((m) => m[1]);
}
