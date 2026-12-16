import { cpSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeHome } from '../helpers.mjs';

/** Every file under root except git objects, as a path list. */
function files(root, out = []) {
  for (const e of readdirSync(root, { withFileTypes: true })) {
    if (e.name === 'objects' && root.endsWith('.git')) continue;
    const p = join(root, e.name);
    if (e.isDirectory()) files(p, out); else if (e.isFile()) out.push(p);
  }
  return out;
}

/**
 * A copy of a prepared template (a repo, and optionally a fake home, with the run, the plan and worktrees in it) at fresh paths: the copy is the same
 * state a setup would build with a dozen mis calls. Paths the run, git worktrees and logs hold are rewritten from the template's to the copy's.
 */
export function cloneFixture(tmpl) {
  const h = tmpl.h ? fakeHome() : null;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mis-test-')));
  cpSync(tmpl.dir, dir, { recursive: true });
  const pairs = [[tmpl.dir, dir]];
  if (h) { cpSync(tmpl.h.home, h.home, { recursive: true }); pairs.push([tmpl.h.home, h.home]); }
  for (const f of [...(h ? files(h.home) : []), ...files(dir)]) {
    if (statSync(f).size > 5e6) continue;
    let s = readFileSync(f, 'latin1'), t = s;
    for (const [from, to] of pairs) t = t.split(from).join(to);
    if (t !== s) writeFileSync(f, t, 'latin1');
  }
  return { h, dir };
}
