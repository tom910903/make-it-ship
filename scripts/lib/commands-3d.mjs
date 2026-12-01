// mis 3d (G3, run 20261130-1619-aa53): tools for 3D work. inspect checks the structure of a GLB or glTF file and prints its statistics
// (model3d.mjs), and hands a USD file to usdchecker from PATH (macOS has it in /usr/bin); without usdchecker a USD file is BLOCKED.
// assets checks that every 3D and sound file in the repository has a source and license row in design/assets.md.
// blender runs a repository script in a windowless Blender (from PATH or /Applications/Blender.app, no environment variable picks another;
// without one BLOCKED with an install suggestion) and inspects the files it writes under --out.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { fail, flag, which } from './cli-util.mjs';
import { ASSET_KINDS, checkAssets, inspectGltf } from './model3d.mjs';
import { runTree } from './proc.mjs';
import { repoRoot } from './tree-hash.mjs';

const USAGE = 'usage: mis 3d inspect <file> | assets | blender <script.py> --out <dir> [--timeout <s>] [-- <args>]';
const NOTE = 'A structural check written in Make It Ship (GLB header and chunks, buffer, bufferView and accessor ranges, primitive accessor indices), '
  + 'not the Khronos glTF-Validator: a file that passes can still be invalid.';
const GLTF = /\.(glb|gltf)$/i, USD = /\.usd[acz]?$/i;

function inspect(args, cwd) {
  const [file, ...rest] = args;
  if (!file || rest.length) fail(USAGE);
  const gltf = GLTF.test(file), usd = USD.test(file);
  if (!gltf && !usd) fail(`unsupported file kind: ${basename(file)}. mis 3d inspect reads .glb and .gltf files, and USD files (.usdz, .usd, .usda, .usdc) through usdchecker; fbx, obj and blend are not supported (export glTF instead)`);
  const abs = resolve(cwd, file);
  if (!existsSync(abs) || !statSync(abs).isFile()) fail(`no such file: ${file}`);
  const r = gltf ? { file: abs, note: NOTE, ...inspectGltf(abs) } : usdcheck(abs);
  if (!r.ok) process.exitCode = 1;
  return r;
}

/** usdchecker's verdict on a USD file: the absolute path is its only argument, so a file name cannot become an option. */
function usdcheck(file) {
  const tool = which('usdchecker');
  if (!tool) fail(`BLOCKED: usdchecker is not on PATH (macOS has it in /usr/bin; elsewhere it comes with Pixar's OpenUSD), so ${file} cannot be checked`);
  const r = spawnSync(tool, [file], { encoding: 'utf8', timeout: 10 * 60000 });
  if (r.error) fail(`usdchecker failed: ${r.error.message}`);
  return { file, tool: 'usdchecker', ok: r.status === 0, exitCode: r.status, output: `${r.stdout}${r.stderr}`.trim() };
}

/** The 3D and sound files listed at the repository root (untracked ones too; gitignored ones and deleted tracked ones not) against design/assets.md. */
function assets(args, cwd) {
  if (args.length) fail(USAGE);
  const root = repoRoot(cwd), table = join(root, 'design', 'assets.md');
  // -z: else git quotes a non-ASCII name ("assets/\353\252\250…"); a Set: a path in a merge conflict is listed once per stage
  const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\0');
  const files = [...new Set(listed)].filter((f) => ASSET_KINDS.test(f) && existsSync(join(root, f))).sort();
  const r = checkAssets(files, existsSync(table) ? readFileSync(table, 'utf8') : null);
  if (!r.ok) process.exitCode = 1;
  return r;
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

function threeD([sub, ...args], cwd) {
  if (sub === 'inspect') return inspect(args, cwd);
  if (sub === 'assets') return assets(args, cwd);
  if (sub === 'blender') return blender(args, cwd);
  return fail(USAGE);
}

export const threeDCommands = { '3d': threeD };
