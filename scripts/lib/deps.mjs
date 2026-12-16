// Dependency-manifest change detection since the run's base commit (AC#7).
import { execFileSync } from 'node:child_process';

/** baseCommit, or git's empty tree without one; throws when it is not a commit id. review F4 (changed3d), X9 (run 20261207-1645-6974:
 *  changedManifests and changedFiles): only an object id reaches git (a value starting with -- would be read as an option); the throw is
 *  the could-not-run reason */
export function baseId(baseCommit) {
  const base = baseCommit ?? '4b825dc642cb6eb9a060e54bf8d69288fbee4904'; // git's empty tree
  if (!/^[0-9a-f]{7,64}$/.test(base)) throw new Error(`base commit ${JSON.stringify(base)} is not a commit id`);
  return base;
}

/** @returns {string[]} manifest paths that differ between baseCommit and the given tree */
export function changedManifests(cwd, baseCommit, tree, manifests) {
  const specs = manifests.map((m) => `:(glob)**/${m}`);
  const out = execFileSync('git', ['diff', '--name-only', baseId(baseCommit), tree, '--', ...specs], { cwd, encoding: 'utf8' });
  return out.split('\n').filter(Boolean);
}

// G3 (run 20261201-1556-f925): 3D in the change, which the verdict refuses under a plan without "3d": true. JS and TS source is not read.
const EXT_3D = ['glb', 'gltf', 'usdz', 'usd', 'usda', 'usdc', 'fbx', 'obj', 'blend'];
export const DEP_FILES = ['package.json', '*.gradle', '*.gradle.kts', 'libs.versions.toml', '*.swift'];
const NPM_3D = /"(three|@react-three\/[^"]+|@google\/model-viewer)"\s*:/g; // a key: @types/three and three-stdlib are other names
const GROUP_3D = /(?<![\w.])(io\.github\.sceneview|com\.google\.android\.filament|com\.google\.ar)(?=[:.'"])/g;
const SWIFT_3D = /\bimport\s+(?:\w+\s+)?(RealityKit|SceneKit|ARKit)\b/g;
// review F4: the user's pathspec variables would change the :(glob,icase) magic (GIT_LITERAL_PATHSPECS turns it off)
const PATHSPEC_ENV = ['GIT_LITERAL_PATHSPECS', 'GIT_GLOB_PATHSPECS', 'GIT_NOGLOB_PATHSPECS', 'GIT_ICASE_PATHSPECS'];

/** @returns {string[]} the 3D files (extension in any case) added, modified or changed in type between baseCommit and the tree, then
 *  `<file> (<name>)` for each 3D dependency an added line names; throws when git diff fails or baseCommit is not a commit id */
export function changed3d(cwd, baseCommit, tree) {
  const base = baseId(baseCommit);
  const env = { ...process.env };
  for (const k of PATHSPEC_ENV) delete env[k];
  // --no-renames: a file renamed or copied to a 3D name is added; stderr stays in the error (the verdict quotes it), never printed
  const diff = (args, specs) => execFileSync('git', ['-c', 'core.quotePath=false', 'diff', '--no-renames', '--no-ext-diff', ...args,
    base, tree, '--', ...specs], { cwd, env, encoding: 'utf8', stdio: 'pipe', maxBuffer: 256 * 1024 * 1024 });
  // -z: names as they are, never C-quoted; T: a type change (a symlink that became a .glb file) counts
  const files = diff(['--name-only', '-z', '--diff-filter=AMT'], EXT_3D.map((e) => `:(glob,icase)**/*.${e}`)).split('\0').filter(Boolean);
  const deps = new Set();
  let file = null, re = null;
  // explicit prefixes: a user's diff.noprefix or diff.mnemonicPrefix would change the +++ header read here; --text: a -diff or binary
  // attribute would print "Binary files differ" instead of the added lines
  for (const l of diff(['--no-textconv', '--text', '-U0', '--no-color', '--src-prefix=a/', '--dst-prefix=b/'], DEP_FILES.map((f) => `:(glob)**/${f}`)).split('\n')) {
    if (l.startsWith('diff --git ')) file = re = null;
    else if (!re && l.startsWith('+++ b/')) { // the header; a path with a space ends with a tab
      file = l.slice(6).replace(/\t$/, '');
      re = /(^|\/)package\.json$/.test(file) ? NPM_3D : file.endsWith('.swift') ? SWIFT_3D : GROUP_3D;
    } else if (re && l.startsWith('+')) for (const m of l.matchAll(re)) deps.add(`${file} (${m[1]})`);
  }
  // review F9: a found name with a control character (a newline in a file name, a CR in a dependency name) is JSON-quoted, so it cannot
  // split the verdict reason and the report; quotes and non-ASCII names stay as they are
  return [...files, ...deps].map((n) => (/[\x00-\x1f\x7f]/.test(n) ? JSON.stringify(n) : n));
}

// G49 (run 20261216-1039-cadc): Before, UI_FILE lived in commands.mjs; now deps.mjs exports it too, so failover.mjs can read it without
// importing commands.mjs (commands.mjs switches to this import in a later task)
export const UI_FILE = /\.(html?|css|scss|sass|less|jsx|tsx|vue|svelte|astro|xaml|kt|dart|swift)$|(^|\/)res\/layout[^/]*\/[^/]+\.xml$/i;
