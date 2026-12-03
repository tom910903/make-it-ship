// mis 3d (G3, run 20261130-1619-aa53): tools for 3D work. inspect checks the structure of a GLB or glTF file and prints its statistics
// (model3d.mjs), and hands a USD file to usdchecker from PATH (macOS has it in /usr/bin); without usdchecker a USD file is BLOCKED.
// assets checks that every 3D and sound file in the repository has a source and license row in design/assets.md.
// blender runs a repository script in a windowless Blender (from PATH or /Applications/Blender.app, no environment variable picks another;
// without one BLOCKED with an install suggestion) and inspects the files it writes under --out.
// G4 (run 20261202-1705-e7f4): ar finds the repository's AR entry points (arEntries in model3d.mjs) and checks the files they link to;
// inspect --arkit hands a USD file to usdchecker --arkit.
// G5 (run 20261203-1246-c1a3): godot runs a Godot project's test script headless (test) or writes its frames with Movie Maker (movie),
// with godot from PATH or /Applications/Godot.app (without either BLOCKED with an install suggestion), for a project, script and scene
// inside the repository only.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { bool, fail, flag, which } from './cli-util.mjs';
import { ASSET_KINDS, arEntries, checkAssets, extOf, inspectGltf } from './model3d.mjs';
import { runTree } from './proc.mjs';
import { repoRoot } from './tree-hash.mjs';

const USAGE = 'usage: mis 3d inspect <file> [--arkit] | ar [<path>…] | assets | blender <script.py> --out <dir> [--timeout <s>] [-- <args>]'
  + ' | godot test <project> --script <file> [--timeout <s>] [-- <args>] | godot movie <project> --out <dir> [--scene <file>] [--frames <n>] [--timeout <s>] [-- <args>]';
const NOTE = 'A structural check written in Make It Ship (GLB header and chunks, buffer, bufferView and accessor ranges, primitive accessor indices), '
  + 'not the Khronos glTF-Validator: a file that passes can still be invalid.';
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
  if (!r.ok) process.exitCode = 1;
  return r;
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
const gitFiles = (root) => [...new Set(execFileSync('git', ['-c', 'core.fsmonitor=false', 'ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\0'))];

/** The 3D and sound files listed at the repository root (untracked ones too; gitignored ones and deleted tracked ones not) against design/assets.md. */
function assets(args, cwd) {
  if (args.length) fail(USAGE);
  const root = repoRoot(cwd), table = join(root, 'design', 'assets.md');
  const files = gitFiles(root).filter((f) => ASSET_KINDS.test(f) && existsSync(join(root, f))).sort();
  const r = checkAssets(files, existsSync(table) ? readFileSync(table, 'utf8') : null);
  if (!r.ok) process.exitCode = 1;
  return r;
}

// G4 (run 20261202-1705-e7f4), mis 3d ar: the files it scans, the ones it skips (by repository-relative path only, so a clone under
// ~/test is still read), and the file kinds T1 (arEntries) lets each link attribute name: a link of another kind has T1's error, which
// stands, so it is not checked again.
const AR_FILES = /\.(?:html?|jsx?|mjs|tsx?|vue|svelte|astro|kt|java)$/i, MB = 1024 * 1024;
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'fixtures', '__fixtures__', 'spec', 'androidTest']), MARKERS = /model-viewer|rel=["']ar["']|scene-viewer/i;
const KINDS = { src: ['glb', 'gltf'], 'ios-src': ['usdz'], href: ['usdz', 'reality'], file: ['glb', 'gltf'] };
const SERVED = "served only if the site serves that directory or the build copies it, as Angular's assets are";
// no literal Quick Look tag in this message: arEntries reads tags in JS strings too, so mis 3d ar would list this file as an entry
const NO_ENTRY = 'no AR entry point: no <model-viewer> with ar, no AR Quick Look link (an <a> whose rel holds ar) and no Scene Viewer intent or URL in the files scanned';

/** What ar does with repository file f: null when it is gone, { reason } not read, { skip, marked } only counted, or { text, disk } to
 *  parse, disk being f as spelled on disk (review F3: git keeps a directory's old spelling after a case-only rename without git mv).
 *  lstat first, so a symbolic link (a tracked one to /dev/zero would be read forever) or a device is never followed; then its native real
 *  path must lie inside the real root (a directory above it may be a link). A file over 1 MB is counted unread; a test or *.min.* file
 *  is read only to name it when it holds a marker. */
function scan(root, f) {
  const abs = join(root, f);
  try {
    const st = lstatSync(abs, { throwIfNoEntry: false });
    if (!st) return null; // a tracked file deleted from the working tree
    if (!st.isFile()) return { reason: st.isSymbolicLink() ? 'a symbolic link: never followed' : 'not a regular file' };
    const real = realpathSync.native(abs);
    if (!real.startsWith(root + sep)) return { reason: 'its real path is outside the repository' };
    if (st.size > MB) return { skip: 'over 1 MB' };
    const buf = readFileSync(abs), dirs = f.split('/'), name = dirs.pop();
    if (buf.includes(0)) return { skip: 'binary' };
    const skip = dirs.some((d) => TEST_DIRS.has(d)) || /\.(?:test|spec|cy)\./.test(name) ? 'test file' : /\.min\./.test(name) ? 'minified' : null;
    return skip ? { skip, marked: MARKERS.test(buf.toString('utf8')) } : { text: buf.toString('utf8'), disk: relative(root, real) };
  } catch (e) { return { reason: `could not be read: ${e.message}` }; }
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
  // directory keeps git's path, so its files still reach scan and its notRead)
  const spelled = new Map(), onDisk = (f) => {
    const d = dirname(f);
    if (!spelled.has(d)) {
      let real = d;
      try { real = relative(root, realpathSync.native(join(root, d))); } catch { /* not on disk */ }
      spelled.set(d, real.toLowerCase() === d.toLowerCase() ? real : d);
    }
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
        if (!KINDS[l.attr.toLowerCase()].includes(x)) { checked.push({ ...l, match: null, result: 'not checked: its file kind is wrong (see errors)' }); continue; }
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
  const dir = resolve(cwd, out);
  if (existsSync(dir) && !statSync(dir).isDirectory()) fail(`--out ${out} is not a directory`); // review F6: before, Node's EEXIST from mkdir
  mkdirSync(dir, { recursive: true });
  const before = snapshot(dir);
  // review F2: setTimeout holds at most 2^31-1 ms (about 24.8 days); a longer --timeout, Infinity too, fired after 1 ms
  const r = await runTree([exe, '--background', '--factory-startup', '--python-exit-code', '1', '--python', real, '--', '--out', dir, ...pass], { cwd, timeoutMs: Math.min(secs * 1000, 2 ** 31 - 1) });
  let after = new Map();
  try { after = snapshot(dir); } catch { /* the script removed --out or put a file there: no outputs */ }
  const outputs = [...after].filter(([f, s]) => before.get(f)?.mtimeMs !== s.mtimeMs || before.get(f)?.size !== s.size).map(([f]) => f).sort();
  const usd = which('usdchecker'), inspected = outputs.filter((f) => GLTF.test(f) || (usd && USD.test(f))).map((f) => {
    try { return inspect([f], cwd); } catch (e) { return { file: f, ok: false, errors: [e.message] }; } // usdcheck's fail() too
  });
  const reason = r.error?.code === 'ETIMEDOUT' ? `timed out after ${secs} s` : r.error ? `could not run ${exe}: ${r.error.message}`
    : r.status !== 0 ? `Blender exited with ${r.status ?? r.signal}` : !outputs.length ? `nothing new or changed under ${dir}`
      : inspected.some((i) => !i.ok) ? 'an output failed mis 3d inspect' : null;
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
  let dir, before, after = new Map();
  if (movie) {
    dir = resolve(cwd, out);
    if (existsSync(dir) && !statSync(dir).isDirectory()) fail(`--out ${out} is not a directory`);
    mkdirSync(dir, { recursive: true });
    before = snapshot(dir);
  }
  const user = pass.length ? ['--', ...pass] : [];
  const cmd = movie ? [exe, '--path', proj, '--write-movie', join(dir, 'frame.png'), '--quit-after', String(frames), ...(resScene ? ['--scene', resScene] : []), ...user]
    : [exe, '--headless', '--path', proj, '--script', resScript, ...user];
  const r = await runTree(cmd, { cwd, timeoutMs: Math.min(secs * 1000, 2 ** 31 - 1) }); // blender's review F2: setTimeout's ceiling
  if (movie) { try { after = snapshot(dir); } catch { /* the game removed --out or put a file there: no outputs */ } }
  const outputs = [...after].filter(([f, s]) => before.get(f)?.mtimeMs !== s.mtimeMs || before.get(f)?.size !== s.size).map(([f]) => f).sort();
  const reason = r.error?.code === 'ETIMEDOUT' ? `timed out after ${secs} s` : r.error ? `could not run ${exe}: ${r.error.message}`
    : r.status !== 0 ? `Godot exited with ${r.status ?? r.signal}` : movie && !outputs.some((f) => /\.png$/i.test(f)) ? `no new or changed .png under ${dir}` : null;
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
