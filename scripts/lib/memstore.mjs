// Global memory store (user decision 2026-11-10, like claude-mem): ~/.make-it-ship/memory/projects/<name>-<hash>/ holds one
// project's observations, memories, summaries and cursor. The project key is the git remote (origin first; scheme, userinfo,
// port and .git removed, lowercased) so every clone and worktree of one repository shares it; without a remote the main
// worktree's path (in a bare repository its own directory; in a submodule its own checkout: the core.worktree git reports when
// the common dir's path has a modules segment, resolved against the common dir; in a separate-git-dir repository its working
// tree, a linked worktree its own: git rev-parse --show-toplevel when core.bare is false and the common dir is not named .git),
// outside git the folder's path. Credentials in a remote URL never reach the key, the name or meta.json.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { homeDir } from './home.mjs';
import { FOREIGN_ROOT, stateRoot } from './state.mjs';

export const memoryRoot = () => join(homeDir(), 'memory');
const FILES = ['observations.jsonl', 'memories.jsonl', 'summaries.jsonl', 'memory-cursor.json'];
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
// git prints the common dir relative to the real directory, as stateRoot resolves it: from a link of another depth the
// cwd's own path names another folder (G20, run 20261126-1302-1a3c). O1 (run 20261207-1645-6974): Before, read on its own, so session
// start moved the legacy files out of another repository's state root and memory went into that repository's project; now through
// stateRoot's check, which stops at another repository's common dir (projectKey passes that error on)
const commonDir = (cwd) => dirname(stateRoot(cwd));
// The repository's folder: above the common dir, but in a bare repository (git prints ".") the repository itself, or
// projectDir moves in and deletes the parent folder's own store (G28, run 20261126-1452-c604). Bare is the cwd's answer from
// the same git call: a linked worktree of a bare repository keeps the folder above, so with a remote its first projectDir
// still moves that folder's store (critic m4, later). The flag is the last line, since a path may hold a newline.
// G31 (run 20261127-1221-9b6d): Before, a submodule (common dir <super>/.git/modules/a) got the folder above, one store for every
// submodule without a remote, moved and deleted by the first use of one with a remote; now its own checkout, which git records as
// core.worktree relative to the common dir (its linked worktrees read the same value). Read only under a modules segment (also
// nested: .git/modules/a/modules/n), so outside one a common dir named .git (a normal repository and its linked worktrees) keeps
// one git call (G34 reads core.bare for the others); unset (also in a linked worktree of a submodule whose core.worktree moved to
// config.worktree with extensions.worktreeConfig) keeps the folder above, as before.
// G34 (run 20261130-0828-2d4c): Before, a separate-git-dir repository (git init or clone --separate-git-dir <holder>/r.git) got
// the holder folder above its git dir, one store with every repository whose git dir is kept there and with a session in that
// folder, moved and deleted by the first use after the repository got a remote; now its working tree, git rev-parse
// --show-toplevel, when the common dir is not named .git and has no modules segment and git config --get core.bare prints exactly
// false (as git init writes it): a linked worktree gets its own path, since git does not record the main working tree's. A
// container worktree and a linked worktree of a bare repository read true and keep the folder above. shortcut: a git dir named
// .git elsewhere, one under a modules folder, core.bare unset (also in a linked worktree of a bare repository whose core.bare moved
// to config.worktree) and a session inside the git dir keep the folder above, as before; tell them apart if such layouts turn up.
// X1 (run 20261207-1645-6974): Before, core.bare came from every config file, so a global core.bare false (~/.gitconfig) gave a linked
// worktree of a bare repository whose core.bare moved to config.worktree its own key; now only the repository's own setting counts,
// the local or worktree scope.
// shortcut: a git before 2.26 has no --show-scope (a separate-git-dir repository there keeps the folder above, as before G34),
// read git config --local and --worktree one by one if such a git matters.
const repoRoot = (cwd) => {
  commonDir(cwd); // O1: the state root's check
  const out = git(cwd, ['rev-parse', '--git-common-dir', '--is-bare-repository']), nl = out.lastIndexOf('\n'), common = resolve(real(cwd), out.slice(0, nl));
  if (out.slice(nl + 1) === 'true') return real(common);
  let wt = '';
  if (common.split(sep).includes('modules')) { try { wt = git(cwd, ['config', '--get', 'core.worktree']); } catch { /* unset */ } }
  else if (basename(common) !== '.git') { try { if (/^(local|worktree)\tfalse$/.test(git(cwd, ['config', '--show-scope', '--get', 'core.bare']))) wt = git(cwd, ['rev-parse', '--show-toplevel']); } catch { /* core.bare unset, or inside the git dir: as before */ } }
  return real(wt ? resolve(common, wt) : dirname(common));
};

/** git@host:o/r.git, https://u:tok@host/o/r.git, ssh://git@host:22/o/r → host/o/r */
export function normalizeRemote(url) {
  let u = String(url).trim();
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(u);
  // userinfo up to the last @ that a host follows (a password may hold unencoded @ or /)
  u = u.replace(/[?#].*$/, '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^.*@(?=[^@/:]+[/:])/, ''); // a query may hold another URL
  u = scheme ? u.replace(/^([^/:]+):\d*(?=\/)/, '$1') : u.replace(/^([^/:]+):/, '$1/');
  return u.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase();
}

/** Folder names this project goes by locally (claude-mem labels projects by the session's folder name). */
export function folderNames(cwd) {
  try { return [...new Set([basename(git(cwd, ['rev-parse', '--show-toplevel'])), basename(repoRoot(cwd))])]; } // G31: the same root as the key
  catch { return [basename(real(cwd))]; }
}

export function projectKey(cwd) {
  let root;
  try { root = repoRoot(cwd); } catch (e) { if (e.code === FOREIGN_ROOT) throw e; const p = real(cwd); return { key: p, name: basename(p) || 'root' }; }
  let remotes = [];
  try { remotes = git(cwd, ['config', '--get-regexp', '^remote\\..*\\.url$']).split('\n').filter(Boolean).map((l) => l.split(/\s+/)); } catch { /* no remote */ }
  const url = (remotes.find(([k]) => k === 'remote.origin.url') ?? remotes[0])?.[1];
  if (url) { const key = normalizeRemote(url); return { key, name: basename(key) || key }; }
  return { key: root, name: basename(root) };
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9가-힯._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';
export const dirFor = ({ key, name }) => join(memoryRoot(), 'projects', `${slug(name)}-${createHash('sha256').update(key).digest('hex').slice(0, 10)}`);
export const readMeta = (dir) => { try { return JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')); } catch { return null; } };
export const writeMeta = (dir, patch) => writeFileSync(join(dir, 'meta.json'), JSON.stringify({ ...readMeta(dir), ...patch }, null, 2) + '\n');

function move(from, to) {
  try { renameSync(from, to); } catch { copyFileSync(from, to); rmSync(from, { force: true }); } // another disk: copy then delete
}

/** The 0.6.0 stores (<git-common-dir>/make-it-ship/*, home/observations/<hash>.jsonl) move into a project dir that has none. */
function migrateLegacy(cwd, dir) {
  const found = [];
  try { const old = join(commonDir(cwd), 'make-it-ship'); for (const f of FILES) if (existsSync(join(old, f))) found.push([join(old, f), f]); } catch { /* outside git */ }
  const oldNonGit = join(homeDir(), 'observations', `${createHash('sha256').update(resolve(cwd)).digest('hex').slice(0, 16)}.jsonl`);
  if (existsSync(oldNonGit)) found.push([oldNonGit, 'observations.jsonl']);
  for (const [from, f] of found) if (!existsSync(join(dir, f))) move(from, join(dir, f));
}

/** This project's memory folder (created, with legacy files moved in, on first use). */
export function projectDir(cwd) {
  const k = projectKey(cwd), dir = dirFor(k);
  if (!existsSync(join(dir, 'meta.json'))) {
    mkdirSync(dir, { recursive: true });
    try { migrateLegacy(cwd, dir); } catch { /* best effort */ }
    // a remote added later: the memory kept under the repository's path moves along
    try {
      const root = repoRoot(cwd), byPath = dirFor({ key: root, name: basename(root) });
      if (k.key !== root && existsSync(byPath)) { for (const f of FILES) if (existsSync(join(byPath, f)) && !existsSync(join(dir, f))) move(join(byPath, f), join(dir, f)); rmSync(byPath, { recursive: true, force: true }); }
    } catch { /* outside git */ }
    writeMeta(dir, { key: k.key, name: k.name, created: new Date().toISOString() });
  }
  return dir;
}

export function listProjects() {
  const root = join(memoryRoot(), 'projects');
  if (!existsSync(root)) return [];
  return readdirSync(root).map((d) => ({ dir: join(root, d), meta: readMeta(join(root, d)) })).filter((p) => p.meta);
}
