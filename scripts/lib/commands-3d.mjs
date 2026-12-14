// mis 3d (G3, run 20261130-1619-aa53): tools for 3D work. inspect checks the structure of a GLB or glTF file and prints its statistics
// (model3d.mjs), and hands a USD file to usdchecker from PATH (macOS has it in /usr/bin); without usdchecker a USD file is BLOCKED.
// G39 (run 20261207-1645-6974): inspect also runs the vendored Khronos glTF-Validator on a GLB or glTF file, in a node child of its own.
// assets checks that every 3D and sound file in the repository has a source and license row in design/assets.md.
// blender runs a repository script in a windowless Blender (from PATH or /Applications/Blender.app, no environment variable picks another;
// without one BLOCKED with an install suggestion) and inspects the files it writes under --out.
// G4 (run 20261202-1705-e7f4): ar finds the repository's AR entry points (arEntries in model3d.mjs) and checks the files they link to;
// inspect --arkit hands a USD file to usdchecker --arkit.
// G5 (run 20261203-1246-c1a3): godot runs a Godot project's test script headless (test) or writes its frames with Movie Maker (movie),
// with godot from PATH or /Applications/Godot.app (without either BLOCKED with an install suggestion), for a project, script and scene
// inside the repository only.
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bool, fail, flag, which } from './cli-util.mjs';
import { ASSET_KINDS, LINK_KINDS, arEntries, checkAssets, extOf, inspectGltf } from './model3d.mjs';
import { runTree } from './proc.mjs';
import { repoRoot } from './tree-hash.mjs';

const USAGE = 'usage: mis 3d inspect <file> [--arkit] | ar [<path>…] | assets | blender <script.py> --out <dir> [--timeout <s>] [-- <args>]'
  + ' | godot test <project> --script <file> [--timeout <s>] [-- <args>] | godot movie <project> --out <dir> [--scene <file>] [--frames <n>] [--timeout <s>] [-- <args>]';
// G39 (run 20261207-1645-6974): Before, the note said this was not the Khronos glTF-Validator, so a file that passed could still be invalid
const NOTE = 'errors: a structural check written in Make It Ship (GLB header and chunks, buffer, bufferView and accessor ranges, primitive accessor indices); '
  + 'validator: the Khronos glTF-Validator 2.0.0-dev.3.10 (vendored, a prerelease). An error from either, or a validator that could not finish, makes ok false; '
  + 'its warnings, infos and hints never do.';
const GLTF = /\.(glb|gltf)$/i, USD = /\.usd[acz]?$/i;
const NO_USD = "usdchecker is not on PATH (macOS has it in /usr/bin; elsewhere it comes with Pixar's OpenUSD)";

function inspect(argv, cwd) {
  const args = [...argv], arkit = bool(args, '--arkit'), [file, ...rest] = args; // G4: --arkit before or after the file
  if (!file || rest.length) fail(USAGE);
  const gltf = GLTF.test(file), usd = USD.test(file);
  if (!gltf && !usd) fail(`unsupported file kind: ${basename(file)}. mis 3d inspect reads .glb and .gltf files, and USD files (.usdz, .usd, .usda, .usdc) through usdchecker; fbx, obj and blend are not supported (export glTF instead)`);
  if (arkit && gltf) fail(`--arkit is for USD files (usdchecker --arkit); ${basename(file)} is a glTF file`);
  const abs = resolve(cwd, file);
  if (!existsSync(abs) || !statSync(abs).isFile()) fail(`no such file: ${file}`);
  const r = gltf ? { file: abs, note: NOTE, ...inspectGltf(abs) } : usdcheck(abs, arkit);
  if (gltf) { r.validator = validate(abs); r.ok &&= r.validator.errors === 0; } // a validator that could not finish has no errors count
  if (!r.ok) process.exitCode = 1;
  return r;
}

// G39 (run 20261207-1645-6974): the vendored validator runs only in a node child of its own (gltf-validate.mjs): it changes
// Function.prototype, so it never loads into mis, its hooks, the status line or the MCP server. The child prints at most MAX_ISSUES
// messages, each under 8 KB (it cuts a pointer at 1,000 characters, which JSON escapes to 6 bytes each at most), so maxBuffer fits them.
// MIS_GLTF_VALIDATOR_SCRIPT and MIS_GLTF_VALIDATOR_TIMEOUT_MS are test-only overrides (a child that hangs or crashes), never config keys.
const VALIDATOR = fileURLToPath(new URL('gltf-validate.mjs', import.meta.url)), MAX_ISSUES = 100;

/** The glTF-Validator's findings on file, { errors, warnings, infos, hints, truncated, messages } as gltf-validate.mjs prints them, or
 *  { reason } when it timed out (10 minutes, as usdchecker's), failed or printed no report, so a model is never passed unchecked. */
function validate(file) {
  const timeout = Number(process.env.MIS_GLTF_VALIDATOR_TIMEOUT_MS) || 10 * 60000;
  const r = spawnSync(process.execPath, [process.env.MIS_GLTF_VALIDATOR_SCRIPT || VALIDATOR, file, String(MAX_ISSUES)],
    { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 + MAX_ISSUES * 8192 });
  if (r.error?.code === 'ETIMEDOUT') return { reason: `timed out after ${timeout / 1000} s` };
  if (r.error) return { reason: `failed: ${r.error.message}` };
  if (r.status !== 0) return { reason: `exited with ${r.status ?? r.signal}${r.stderr.trim() ? `: ${r.stderr.trim().split('\n')[0]}` : ''}` };
  try { return JSON.parse(r.stdout); } catch { return { reason: 'printed no report' }; }
}

/** usdchecker's verdict on a USD file, with arkit usdchecker --arkit (ARKit's rules too, which AR Quick Look needs): the absolute path is
 *  its only file argument, so a file name cannot become an option. */
function usdcheck(file, arkit) {
  const tool = which('usdchecker');
  if (!tool) fail(`BLOCKED: ${NO_USD}, so ${file} cannot be checked`);
  const r = spawnSync(tool, arkit ? ['--arkit', file] : [file], { encoding: 'utf8', timeout: 10 * 60000 });
  if (r.error) fail(`usdchecker failed: ${r.error.message}`);
  return { file, tool: 'usdchecker', ok: r.status === 0, exitCode: r.status, output: `${r.stdout}${r.stderr}`.trim() };
}

/** The files git ls-files -co --exclude-standard lists at root (untracked ones too, gitignored ones not), each once. -z: else git quotes
 *  a non-ASCII name ("assets/\353\252\250…"); a Set: a path in a merge conflict is listed once per stage. fsmonitor off (run L r4 §2 (c),
 *  run 20261203-2004-2df0): an agent-written core.fsmonitor must not run under mis 3d, which a qa-3d-model check runs through mis check. */
const gitFiles = (root) => [...new Set(execFileSync('git', ['-c', 'core.fsmonitor=', 'ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\0'))];

/** The 3D and sound files listed at the repository root (untracked ones too; gitignored ones and deleted tracked ones not) against design/assets.md. */
function assets(args, cwd) {
  if (args.length) fail(USAGE);
  const root = repoRoot(cwd), table = join(root, 'design', 'assets.md');
  const files = gitFiles(root).filter((f) => ASSET_KINDS.test(f) && existsSync(join(root, f))).sort();
  const r = checkAssets(files, existsSync(table) ? readFileSync(table, 'utf8') : null);
  if (!r.ok) process.exitCode = 1;
  return r;
}

// G4 (run 20261202-1705-e7f4), mis 3d ar: the files it scans and the ones it skips (by repository-relative path only, so a clone under
// ~/test is still read). A link of a file kind its attribute may not name (LINK_KINDS) has T1's (arEntries') error, which stands, so it
// is not checked again; M7 (run 20261211-1105-e734): Before, that table was repeated here; now it is model3d.mjs's, which arEntries reads.
const AR_FILES = /\.(?:html?|jsx?|mjs|tsx?|vue|svelte|astro|kt|java)$/i, MB = 1024 * 1024;
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'fixtures', '__fixtures__', 'spec', 'androidTest']), MARKERS = /model-viewer|rel=["']ar["']|scene-viewer/i;
const SERVED = "served only if the site serves that directory or the build copies it, as Angular's assets are";
// no literal Quick Look tag in this message: arEntries reads tags in JS strings too, so mis 3d ar would list this file as an entry
const NO_ENTRY = 'no AR entry point: no <model-viewer> with ar, no AR Quick Look link (an <a> whose rel holds ar) and no Scene Viewer intent or URL in the files scanned';

/** What ar does with repository file f: null when it is gone, { reason } not read, { skip, marked } only counted, or { text, disk } to
 *  parse, disk being f as spelled on disk (review F3: git keeps a directory's old spelling after a case-only rename without git mv).
 *  The native real path of its folder must lie inside the real root (a directory above it may be a link); then the file is opened once,
 *  so a symbolic link (a tracked one to /dev/zero would be read forever) is never followed (O_NOFOLLOW) and a FIFO never blocks
 *  (O_NONBLOCK), and only a regular file of at most 1 MB on that descriptor (fstat) is read from it; a bigger one is counted unread.
 *  M8 (run 20261207-1645-6974): Before, lstat, the real path and the read were separate steps on the path, so a file swapped in between
 *  was read anyway. A test or *.min.* file is read only to name it when it holds a marker. */
function scan(root, f) {
  const abs = join(root, f);
  let dir, fd;
  try {
    dir = realpathSync.native(dirname(abs));
    if (dir !== root && !dir.startsWith(root + sep)) return { reason: 'its real path is outside the repository' };
    fd = openSync(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = fstatSync(fd);
    if (!st.isFile()) return { reason: 'not a regular file' };
    if (st.size > MB) return { skip: 'over 1 MB' };
    const buf = readFileSync(fd), dirs = f.split('/'), name = dirs.pop();
    if (buf.includes(0)) return { skip: 'binary' };
    // M5 (run 20261207-1645-6974): Before, any name holding .cy. was a Cypress test, index.cy.html (a page in Welsh) too; now only a
    // .cy.js, .jsx, .mjs, .ts or .tsx file is
    const skip = dirs.some((d) => TEST_DIRS.has(d)) || /\.(?:test|spec)\.|\.cy\.[cm]?[jt]sx?$/.test(name) ? 'test file' : /\.min\./.test(name) ? 'minified' : null;
    return skip ? { skip, marked: MARKERS.test(buf.toString('utf8')) } : { text: buf.toString('utf8'), disk: relative(root, join(dir, basename(abs))) };
  } catch (e) {
    if (e.code === 'ENOENT') return null; // a tracked file (or its folder) deleted from the working tree
    // ELOOP from the open: O_NOFOLLOW met a link (also a dangling one)
    return { reason: dir !== undefined && fd === undefined && e.code === 'ELOOP' ? 'a symbolic link: never followed' : `could not be read: ${e.message}` };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Where path p of a link in repository file f (spelled as on disk, so only p can differ in case) lies: { match, real, warn } (match
 *  repository-relative, real its native real path, warn for a match outside public/ and static/), { error } or { notRead }. In an
 *  .html or .htm file a relative p is tried first from the file's directory (no warning there); then p, as a URL path (../ stops at
 *  the site root), under the nearest directory holding a package.json above f and then the root, each as public/, static/, src/ and
 *  itself. A spelling that differs from the file on disk only by case matches nothing (a case-sensitive server answers 404): an error
 *  unless another candidate matches, and for an https file= (never fetched) only no match. Only a candidate inside the root is looked
 *  at, and only a match whose real path is too is read. */
function locate(root, f, p, https) {
  const tries = [], tried = [], url = posix.join('/', p);
  if (!p.startsWith('/') && /\.html?$/i.test(f)) tries.push([resolve(root, dirname(f), p), true]);
  let pkg = dirname(f), caseOnly;
  while (pkg !== '.' && !existsSync(join(root, pkg, 'package.json'))) pkg = dirname(pkg);
  for (const base of new Set([pkg === '.' ? '' : pkg, ''])) for (const sub of ['public', 'static', 'src', '']) tries.push([join(root, base, sub, url), sub === 'public' || sub === 'static']);
  for (const [abs, quiet] of tries) {
    if (!abs.startsWith(root + sep)) return { notRead: 'it leads outside the repository' };
    const name = relative(root, abs);
    if (tried.includes(name)) continue;
    tried.push(name);
    if (!existsSync(abs)) continue;
    const real = realpathSync.native(abs); // native: the on-disk spelling, so a case-only difference shows
    if (real !== abs && real.toLowerCase() === abs.toLowerCase()) { caseOnly ??= relative(root, real); continue; }
    if (!real.startsWith(root + sep)) return { notRead: 'its real path is outside the repository' };
    if (!lstatSync(real).isFile()) return { notRead: 'not a regular file' };
    return { match: name, real, warn: !quiet };
  }
  if (https) return { notRead: `not in the repository (tried ${tried.join(', ')}): an https URL is never fetched` };
  return { error: caseOnly ? `differs only by case from ${caseOnly} on disk (a case-sensitive server answers 404)` : `no such file in the repository (tried ${tried.join(', ')})` };
}

/** The result of checking a linked file of kind x at its native real path: passed, failed: …, blocked: …, not fully checked: … (a glTF
 *  buffer or image uri not read) or not checked: … (a .reality file). Never an exception, so one file cannot cost the JSON (blender's F1). */
function check(real, x, root) {
  if (x === 'reality') return 'not checked: usdchecker cannot read a .reality file';
  if (x === 'usdz' && !which('usdchecker')) return `blocked: ${NO_USD}`;
  try {
    if (x === 'usdz') { const r = usdcheck(real, true); return r.ok ? 'passed' : `failed: ${r.output || `usdchecker exited with ${r.exitCode}`}`; }
    const r = inspectGltf(real, root);
    return r.errors.length ? `failed: ${r.errors.join('; ')}` : r.notRead.length ? `not fully checked: ${r.notRead.join(', ')} not read` : 'passed';
  } catch (e) { return `failed: ${e.message}`; }
}

/**
 * mis 3d ar [<path>…]: { ok, entries: [{ file, line, kind, links: [{ attr, value, path, match, result }] }], notRead, skipped, warnings,
 * errors } for the files git ls-files -co --exclude-standard lists under the paths (all without one; each must lie inside the
 * repository). notRead holds the links not read ({ file, line, attr, value, reason }; each also named in a warning) and the files not
 * read ({ file, reason }); skipped counts the skipped files per reason and names those holding a marker; warnings and errors are
 * { file, line, message }, T1's merged in. ok: an entry exists and no error, failed link or blocked link does; exit 1 otherwise.
 */
function ar(args, cwd) {
  const root = realpathSync.native(repoRoot(cwd));
  const under = args.map((p) => {
    let real;
    try { real = realpathSync.native(resolve(cwd, p)); } catch { fail(`no such file or directory: ${p}`); }
    if (real !== root && !real.startsWith(root + sep)) fail(`${p} is outside the repository (${real}); mis 3d ar scans only inside it`);
    return relative(root, real);
  });
  // quality review r2 N3: git keeps a directory's old spelling after a case-only rename without git mv, so a file is under a path when
  // its directory as spelled on disk is: its native real path, looked up once per directory, where that differs only in case (a linked
  // directory keeps git's path, so its files still reach scan and its notRead). M4 (run 20261207-1645-6974): Before, only the directory's
  // spelling came from the disk, so a page renamed only in case without git mv was outside a path argument naming its new spelling; now
  // the file's own native real path is tried first, where that differs only in case
  const caseOnly = (p) => {
    let real = p;
    try { real = relative(root, realpathSync.native(join(root, p))); } catch { /* not on disk */ }
    return real.toLowerCase() === p.toLowerCase() ? real : p;
  };
  const spelled = new Map(), onDisk = (f) => {
    const own = caseOnly(f), d = dirname(f);
    if (own !== f) return own;
    if (!spelled.has(d)) spelled.set(d, caseOnly(d));
    return join(spelled.get(d), basename(f));
  };
  // quality review r3 O3: and in NFC, since git lists a name composed (core.precomposeunicode) that macOS tools may store decomposed
  const nfc = under.map((u) => u.normalize('NFC')), inside = (p) => { p = p.normalize('NFC'); return nfc.some((u) => !u || p === u || p.startsWith(`${u}/`)); };
  const files = gitFiles(root).filter((f) => AR_FILES.test(f) && (!under.length || inside(onDisk(f)))).sort();
  const entries = [], notRead = [], warnings = [], errors = [], skipped = { counts: { 'test file': 0, minified: 0, 'over 1 MB': 0, binary: 0 }, named: [] };
  // Q13 (9): a linked file is checked once per run, so pages sharing a model run usdchecker or read the GLB once; keyed by the kind too,
  // since a .reality link is not checked while a .usdz one to the same real file is
  const results = new Map();
  for (const f of files) {
    const s = scan(root, f);
    if (s?.reason) notRead.push({ file: f, reason: s.reason });
    else if (s?.skip) { skipped.counts[s.skip]++; if (s.marked) skipped.named.push({ file: f, reason: s.skip }); }
    if (!s?.text) continue;
    const r = arEntries(s.text, f), errs = [...r.errors], warns = [...r.warnings], byLine = (a, b) => a.line - b.line;
    const unread = (line, l, reason) => {
      notRead.push({ file: f, line, attr: l.attr, value: l.value, reason });
      warns.push({ line, message: `${l.attr}${l.value === undefined ? '' : ` "${l.value}"`} is not read (${reason}), so it is not checked` });
    };
    for (const { line, kind, links } of r.entries) {
      const checked = [];
      for (const l of links) {
        if (l.notRead) { unread(line, l, l.notRead); continue; }
        const x = extOf(l.path);
        if (!LINK_KINDS[l.attr.toLowerCase()].includes(x)) { checked.push({ ...l, match: null, result: 'not checked: its file kind is wrong (see errors)' }); continue; }
        const at = locate(root, s.disk, l.path, kind === 'scene-viewer');
        if (at.notRead) { unread(line, l, at.notRead); continue; }
        if (at.error) {
          errs.push({ line, message: `${l.attr} "${l.value}": ${at.error}` });
          checked.push({ ...l, match: null, result: `not checked: ${at.error}` });
          continue;
        }
        if (at.warn) warns.push({ line, message: `${l.attr} "${l.value}" matched ${at.match}, outside public/ and static/: ${SERVED}` });
        const key = `${x}:${at.real}`;
        if (!results.has(key)) results.set(key, check(at.real, x, root));
        const result = results.get(key);
        if (result.startsWith('not fully')) warns.push({ line, message: `${l.attr} "${l.value}": ${at.match} is ${result}` });
        checked.push({ ...l, match: at.match, result });
      }
      entries.push({ file: f, line, kind, links: checked });
    }
    errors.push(...errs.sort(byLine).map((e) => ({ file: f, ...e })));
    warnings.push(...warns.sort(byLine).map((w) => ({ file: f, ...w })));
  }
  if (!entries.length) errors.push({ file: null, line: null, message: NO_ENTRY });
  const ok = !errors.length && entries.every((e) => e.links.every((l) => !/^(?:failed|blocked)/.test(l.result)));
  if (!ok) process.exitCode = 1;
  return { ok, entries, notRead, skipped, warnings, errors };
}

/** N1 (run 20261207-1645-6974): whether st, the lstat of an existing --out (a link judged as itself, never followed), belongs to another
 *  user than uid; never without a stat (no --out yet) or a uid (Windows). Exported for its unit test, which stubs the stat. */
export const ownedByOther = (st, uid = process.getuid?.()) => !!st && uid !== undefined && st.uid !== uid;

/** blender's and godot movie's --out, made absolute and created when missing. N1: Before, an existing one was used whoever owned it, so on
 *  a shared /tmp the links another account left in a folder it made were followed when Blender or Godot wrote there; now one another
 *  user owns is refused, as one that is not a directory is (review F6: before, Node's EEXIST from mkdir). */
function outDir(cwd, out) {
  const dir = resolve(cwd, out), st = lstatSync(dir, { throwIfNoEntry: false });
  if (ownedByOther(st)) fail(`--out ${out} is owned by another user (uid ${st.uid}): a link they put in it would be followed; use a new folder of your own, such as one mktemp -d makes`);
  if (existsSync(dir) && !statSync(dir).isDirectory()) fail(`--out ${out} is not a directory`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const BLENDER_APP = '/Applications/Blender.app/Contents/MacOS/Blender';

/** path → {mtimeMs, size} of every file under dir. A symlink is not followed: Node 22's recursive readdir follows links, cycles too. */
function snapshot(dir, files = new Map()) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) snapshot(p, files);
    else if (e.isFile()) { const s = statSync(p); files.set(p, { mtimeMs: s.mtimeMs, size: s.size }); }
  }
  return files;
}

/** The outputs of a run, the files under --out that are new or whose mtime or size changed since before (its snapshot), sorted, { outputs },
 *  or with no files the error listing it, { outputs: [], unlisted } (the run removed it or put a file there). X5 (run 20261207-1645-6974):
 *  Before, that error was swallowed as no outputs; now blender and godot movie report it. N9 (run 20261211-1105-e734): Before, each of them
 *  compared the listing with its snapshot in its own copy of one line; now this collects the outputs for both. */
function collectOutputs(dir, before) {
  let after;
  try { after = snapshot(dir); } catch (e) { return { outputs: [], unlisted: `could not list the outputs: ${e.message}` }; }
  return { outputs: [...after].filter(([f, s]) => before.get(f)?.mtimeMs !== s.mtimeMs || before.get(f)?.size !== s.size).map(([f]) => f).sort() };
}

/** The script runs only from inside the repository: its real path (symlinks resolved, a dangling one refused, as inRepo in
 *  commands-flow.mjs checks) goes to --python, and Blender runs in its own process group (runTree) in the caller's directory, where
 *  relative arguments after -- were typed.
 *  G3 (run 20261130-1619-aa53, critic-r2 N1): the outputs are the files under --out that are new or whose mtime or size changed, so a
 *  corrected script re-run into the same --out (3d.md:214) is collected again; the kinds inspect reads go through it. A non-zero exit,
 *  a timeout, no output or a failed inspect is ok: false and exit 1, with Blender's stdout and stderr as they came.
 *  G3 (run 20261130-1619-aa53, review F1): before, an exception after Blender ran (a --out the script removed, a usdchecker that cannot
 *  run, a .gltf inspect could not read) printed only `mis 3d: <message>`, losing this JSON and Blender's output; now collecting the
 *  outputs never throws, and an inspect that throws is that output's { file, ok: false, errors }. */
async function blender(argv, cwd) {
  const args = [...argv], dd = args.indexOf('--'), pass = dd < 0 ? [] : args.splice(dd).slice(1);
  const out = flag(args, '--out'), secs = Number(flag(args, '--timeout') ?? 600), [script, ...rest] = args;
  if (!script || !out || rest.length) fail(USAGE);
  if (!(secs > 0)) fail('--timeout takes a number of seconds above 0'); // else runTree's setTimeout reads NaN or 0 as 1 ms
  let real;
  try { real = realpathSync(resolve(cwd, script)); } catch { fail(`no such file: ${script}`); }
  const root = realpathSync(repoRoot(cwd));
  if (!real.startsWith(root + sep)) fail(`${script} resolves outside the repository (${real}); mis 3d blender runs only scripts inside it`);
  const exe = which('blender') ?? (existsSync(BLENDER_APP) ? BLENDER_APP : null);
  if (!exe) fail(`BLOCKED: Blender is not installed (no blender on PATH, no ${BLENDER_APP}). Suggest installing it: brew install --cask blender, or the download from blender.org; the user decides through Claude Code's permissions. If they decline, build with code and CC0 assets and say so in the report`);
  const dir = outDir(cwd, out), before = snapshot(dir);
  // review F2: setTimeout holds at most 2^31-1 ms (about 24.8 days); a longer --timeout, Infinity too, fired after 1 ms
  const r = await runTree([exe, '--background', '--factory-startup', '--python-exit-code', '1', '--python', real, '--', '--out', dir, ...pass], { cwd, timeoutMs: Math.min(secs * 1000, 2 ** 31 - 1) });
  const { outputs, unlisted } = collectOutputs(dir, before);
  const usd = which('usdchecker'), inspected = outputs.filter((f) => GLTF.test(f) || (usd && USD.test(f))).map((f) => {
    try { return inspect([f], cwd); } catch (e) { return { file: f, ok: false, errors: [e.message] }; } // usdcheck's fail() too
  });
  const reason = r.error?.code === 'ETIMEDOUT' ? `timed out after ${secs} s` : r.error ? `could not run ${exe}: ${r.error.message}`
    : r.status !== 0 ? `Blender exited with ${r.status ?? r.signal}` : unlisted ?? (!outputs.length ? `nothing new or changed under ${dir}`
      : inspected.some((i) => !i.ok) ? 'an output failed mis 3d inspect' : null);
  if (reason) process.exitCode = 1;
  return { ok: !reason, reason, exitCode: r.status, outputs, inspected, stdout: r.stdout, stderr: r.stderr };
}

const GODOT_APP = '/Applications/Godot.app/Contents/MacOS/Godot';

/**
 * G5 (run 20261203-1246-c1a3): mis 3d godot test|movie. <project>, --script and --scene resolve from the caller's directory (a res://
 * value is not taken) to native real paths, as ar's do, so a res:// path keeps the spelling on disk (critic m1): the project lies inside
 * the repository, its root too, and holds a project.godot regular file; the script and the scene are regular files inside the project.
 * Godot runs in the caller's directory and its own process group (runTree), with only the engine options built here and the user's
 * arguments after --, which the engine leaves to OS.get_cmdline_user_args() (Godot 4.7.2 command line docs, checked 2026-12-03).
 * Never -d: a debug run can stop at a debug> prompt on a parse error (gdUnit4's runtest.sh notes it). movie is not --headless, since
 * headless mode disables all rendering; Godot writes <out>/frame00000000.png on and frame.wav (Creating movies). test is ok on exit 0
 * within the timeout; movie also needs a new or changed .png among its outputs, collected as blender's.
 */
async function godot(argv, cwd) {
  const args = [...argv], dd = args.indexOf('--'), pass = dd < 0 ? [] : args.splice(dd).slice(1);
  const script = flag(args, '--script'), scene = flag(args, '--scene'), out = flag(args, '--out'), n = flag(args, '--frames'), t = flag(args, '--timeout');
  const [mode, project, ...rest] = args, movie = mode === 'movie';
  // the mode by its own name, so toString and the like are unknown; test takes none of movie's options, movie no --script
  if (!project || rest.length || (movie ? !out || script !== undefined : mode !== 'test' || !script || [out, scene, n].some((v) => v !== undefined))) fail(USAGE);
  const secs = Number(t ?? 600), frames = Number(n ?? 60);
  if (!(secs > 0)) fail('--timeout takes a number of seconds above 0'); // else runTree's setTimeout reads NaN or 0 as 1 ms
  if (!(Number.isSafeInteger(frames) && frames > 0)) fail('--frames takes a whole number above 0'); // safe: String(frames) is its digits
  const root = realpathSync.native(repoRoot(cwd));
  let proj;
  try { proj = realpathSync.native(resolve(cwd, project)); } catch { fail(`no such directory: ${project}`); }
  if (proj !== root && !proj.startsWith(root + sep)) fail(`${project} resolves outside the repository (${proj}); mis 3d godot runs only projects inside it`);
  const config = join(proj, 'project.godot'); // existsSync: lstatSync's throwIfNoEntry still throws ENOTDIR for a project that is a file
  if (!existsSync(config) || !lstatSync(config).isFile()) fail(`${project} is not a Godot project: it holds no project.godot that is a regular file`);
  const res = (name, f) => { // a link inside the project to a file elsewhere resolves outside it
    let real;
    try { real = realpathSync.native(resolve(cwd, f)); } catch { fail(`no such file: ${f}`); }
    if (!real.startsWith(proj + sep)) fail(`${name} ${f} resolves outside the project ${project} (${real}); mis 3d godot runs only scripts and scenes inside it`);
    if (!statSync(real).isFile()) fail(`${name} ${f} is not a file`);
    return `res://${relative(proj, real).split(sep).join('/')}`;
  };
  const resScript = !movie && res('--script', script), resScene = scene !== undefined && res('--scene', scene);
  const exe = which('godot') ?? (existsSync(GODOT_APP) ? GODOT_APP : null);
  if (!exe) fail(`BLOCKED: Godot is not installed (no godot on PATH, no ${GODOT_APP}). Suggest installing it: brew install --cask godot, or the download from godotengine.org; the user decides through Claude Code's permissions. If they decline, the plan marks the Godot checks blocked: Godot not installed and the report says so`);
  let dir, before;
  if (movie) { dir = outDir(cwd, out); before = snapshot(dir); }
  const user = pass.length ? ['--', ...pass] : [];
  const cmd = movie ? [exe, '--path', proj, '--write-movie', join(dir, 'frame.png'), '--quit-after', String(frames), ...(resScene ? ['--scene', resScene] : []), ...user]
    : [exe, '--headless', '--path', proj, '--script', resScript, ...user];
  const r = await runTree(cmd, { cwd, timeoutMs: Math.min(secs * 1000, 2 ** 31 - 1) }); // blender's review F2: setTimeout's ceiling
  const { outputs, unlisted } = movie ? collectOutputs(dir, before) : {};
  const reason = r.error?.code === 'ETIMEDOUT' ? `timed out after ${secs} s` : r.error ? `could not run ${exe}: ${r.error.message}`
    : r.status !== 0 ? `Godot exited with ${r.status ?? r.signal}` : unlisted ?? (movie && !outputs.some((f) => /\.png$/i.test(f)) ? `no new or changed .png under ${dir}` : null);
  if (reason) process.exitCode = 1;
  return { ok: !reason, reason, exitCode: r.status, ...(movie && { outputs }), stdout: r.stdout, stderr: r.stderr };
}

function threeD([sub, ...args], cwd) {
  if (sub === 'inspect') return inspect(args, cwd);
  if (sub === 'ar') return ar(args, cwd);
  if (sub === 'assets') return assets(args, cwd);
  if (sub === 'blender') return blender(args, cwd);
  if (sub === 'godot') return godot(args, cwd);
  return fail(USAGE);
}

export const threeDCommands = { '3d': threeD };
