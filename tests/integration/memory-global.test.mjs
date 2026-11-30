// Global memory store, cross-project search, claude-mem import (user decisions 2026-11-10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { makeRepo, git, mis } from '../helpers.mjs';
import { normalizeRemote, folderNames, projectKey, projectDir, memoryRoot, readMeta, dirFor, writeMeta, listProjects } from '../../scripts/lib/memstore.mjs';
import { obsFile, readObservations } from '../../scripts/lib/observe.mjs';
import { importClaudeMem } from '../../scripts/lib/claude-mem-import.mjs';
import { readMemories, readSummaries } from '../../scripts/lib/summarize.mjs';

const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const withHome = (fn) => { const old = process.env.MIS_STATE_HOME; process.env.MIS_STATE_HOME = tmp('mis-home-'); try { return fn(process.env.MIS_STATE_HOME); } finally { process.env.MIS_STATE_HOME = old; } };

test('normalizeRemote: one repository in every URL form, never its credentials', () => {
  for (const u of ['git@github.com:Tom/Make-It-Ship.git', 'https://u:ghp_secret123@github.com/Tom/Make-It-Ship.git', 'ssh://git@github.com:22/Tom/Make-It-Ship', 'https://github.com/Tom/Make-It-Ship/', 'https://tok@github.com/Tom/Make-It-Ship.git?x=1'])
    assert.equal(normalizeRemote(u), 'github.com/tom/make-it-ship', u);
  // r1: unencoded @ or / in a password, and user:pw@ without a scheme
  for (const u of ['https://user:p@ss@github.com/Tom/Make-It-Ship.git', 'https://user:p/ss@github.com/Tom/Make-It-Ship.git', 'user:tok@github.com:Tom/Make-It-Ship.git', 'user:tok@github.com/Tom/Make-It-Ship.git', 'https://github.com/Tom/Make-It-Ship?x=https://u:t@h/'])
    assert.equal(normalizeRemote(u), 'github.com/tom/make-it-ship', u);
});

test('projectDir r1: a remote added later keeps the memory made before it', () => withHome(() => {
  const dir = makeRepo();
  writeFileSync(obsFile(dir), JSON.stringify({ id: 'x', at: '2026-11-10T00:00:00Z', type: 'change', title: 'Before the remote' }) + '\n');
  git(dir, 'remote', 'add', 'origin', 'git@github.com:org/late.git');
  assert.equal(readObservations(dir)[0]?.title, 'Before the remote');
}));

test('projectKey: clones of one remote share a key and folder; no remote → main worktree path; credentials never stored', () => withHome(() => {
  const a = makeRepo(), b = makeRepo(), c = makeRepo();
  git(a, 'remote', 'add', 'origin', 'https://me:ghp_tok123456@github.com/Org/App.git');
  git(b, 'remote', 'add', 'origin', 'git@github.com:org/app.git');
  assert.deepEqual(projectKey(a), { key: 'github.com/org/app', name: 'app' });
  assert.equal(projectDir(a), projectDir(b));
  assert.notEqual(projectDir(a), projectDir(c));
  assert.equal(projectKey(join(a)).name, 'app');
  mkdirSync(join(c, 'sub'));
  assert.equal(projectDir(join(c, 'sub')), projectDir(c), 'a subfolder is the same project');
  const all = readdirSync(join(memoryRoot(), 'projects')).map((d) => readFileSync(join(memoryRoot(), 'projects', d, 'meta.json'), 'utf8')).join('');
  assert.doesNotMatch(all, /ghp_tok|me:/);
  const plain = tmp('mis-plain-');
  assert.equal(projectKey(plain).name, plain.split('/').pop());
}));

test('projectDir: the 0.6.0 per-repository files move into the global folder once', () => withHome(() => {
  const dir = makeRepo();
  const old = join(dir, '.git', 'make-it-ship');
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, 'observations.jsonl'), JSON.stringify({ id: 'x', at: '2026-11-10T00:00:00Z', type: 'change', title: 'Edited a' }) + '\n');
  writeFileSync(join(old, 'memories.jsonl'), JSON.stringify({ id: 1, at: '2026-11-10T00:00:00Z', type: 'feature', title: 'Old memory' }) + '\n');
  assert.equal(readObservations(dir)[0].title, 'Edited a');
  assert.equal(readMemories(dir)[0].title, 'Old memory');
  assert.ok(!existsSync(join(old, 'observations.jsonl')));
  assert.ok(obsFile(dir).startsWith(memoryRoot()));
}));

// G20 (run 20261126-1302-1a3c): repo/lnk → repo/a/b, a link of another depth. git prints ../../.git there, relative to the
// real a/b: resolved from lnk it names the folder above the repository.
const linked = (dir) => { mkdirSync(join(dir, 'a', 'b'), { recursive: true }); symlinkSync(join('a', 'b'), join(dir, 'lnk')); return join(dir, 'lnk'); };

test('G20: through an in-repository link of another depth the key, the store, its files and the folder names are the real directory\'s; without a remote a linked worktree shares the main worktree\'s key', () => withHome(() => {
  const dir = makeRepo(), lnk = linked(dir), wt = `${dir}-wt`;
  const view = (cwd) => [projectKey(cwd), projectDir(cwd), obsFile(cwd), folderNames(cwd)];
  assert.deepEqual(view(lnk), view(join(dir, 'a', 'b')));
  git(dir, 'worktree', 'add', '-q', wt);
  assert.deepEqual(projectKey(wt), projectKey(dir));
}));

test('G20: the first use through such a link leaves a parent folder\'s own store and its files where they are', () => withHome(() => {
  const parent = realpathSync(tmp('mis-parent-')), dir = join(parent, 'repo');
  renameSync(makeRepo(), dir); // directly under the parent folder: ../../.git resolved from lnk names the parent's
  git(dir, 'remote', 'add', 'origin', 'git@github.com:org/linked.git'); // a remote: projectDir moves in the store kept under the repository's path
  const lnk = linked(dir), own = projectDir(parent);
  writeFileSync(join(own, 'observations.jsonl'), JSON.stringify({ id: 'p', at: '2026-11-26T00:00:00Z', type: 'change', title: 'The parent folder\'s own' }) + '\n');
  projectDir(lnk);
  assert.deepEqual([existsSync(join(own, 'meta.json')), existsSync(join(own, 'observations.jsonl')), readObservations(lnk).map((o) => o.title)], [true, true, []]);
}));

test('G20: the first use through such a link moves in the repository\'s own 0.6.0 files', () => withHome(() => {
  const dir = makeRepo(), old = join(dir, '.git', 'make-it-ship');
  git(dir, 'remote', 'add', 'origin', 'git@github.com:org/legacy.git'); // a remote: the key was right before G20 too, so only the 0.6.0 lookup is under test
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, 'observations.jsonl'), JSON.stringify({ id: 'x', at: '2026-11-10T00:00:00Z', type: 'change', title: 'Edited a' }) + '\n');
  assert.deepEqual(readObservations(linked(dir)).map((o) => o.title), ['Edited a']);
}));

// G28 (run 20261126-1452-c604): a bare repository p/mirror.git directly under a parent folder p. git prints "." as its common
// dir, so the folder above it, p, was taken as the repository. For the next CHANGELOG: a bare repository without a remote
// starts a new store keyed by itself (its earlier records stay under the parent folder's key, visible with mis memory
// projects and search --all), and the claude-mem import matches its rows by the bare repository's name, no longer by the
// parent folder's (claude-mem-import.mjs:46, :59). A container layout (a .git file pointing at a bare .bare) changes only for
// the container directory itself when it has no remote: it gets the .bare directory's key, while its worktree (e.g.
// proj/main) keeps the proj key.
const bareIn = (p) => { const bare = join(p, 'mirror.git'); git(p, 'init', '-q', '--bare', bare); return bare; };

test('G28: the first use in a bare repository with a remote leaves the parent folder\'s own store and its files where they are', () => withHome(() => {
  const p = realpathSync(tmp('mis-parent-')), bare = bareIn(p);
  git(bare, 'remote', 'add', 'origin', 'git@github.com:org/mirror.git'); // a remote: projectDir moves in the store kept under the repository's path
  const own = projectDir(p);
  writeFileSync(join(own, 'observations.jsonl'), JSON.stringify({ id: 'p', at: '2026-11-26T00:00:00Z', type: 'change', title: 'The parent folder\'s own' }) + '\n');
  projectDir(bare);
  assert.deepEqual([existsSync(join(own, 'meta.json')), existsSync(join(own, 'observations.jsonl')), readObservations(bare).map((o) => o.title)], [true, true, []]);
}));

test('G28: without a remote a bare repository is keyed by its own directory, not by the parent folder', () => withHome(() => {
  const p = realpathSync(tmp('mis-parent-')), bare = bareIn(p);
  assert.deepEqual(projectKey(bare), { key: bare, name: 'mirror.git' });
  assert.notEqual(projectKey(bare).key, projectKey(p).key);
}));

// Without a remote, so the keys are paths. Bare is decided per cwd: git prints false in a linked worktree of the bare
// repository, so the worktree keeps the parent folder's key and the bare directory and its worktree now use different keys
// (unifying them is later work, critic F2).
test('G28: a bare repository\'s folder name is its own and its subfolder shares its key, a .git folder shares its repository\'s key, a linked worktree of a bare repository keeps the parent folder\'s key', () => withHome(() => {
  const p = realpathSync(tmp('mis-parent-')), bare = bareIn(p), dir = makeRepo();
  assert.deepEqual(folderNames(bare), ['mirror.git']);
  assert.deepEqual(projectKey(join(bare, 'refs')), projectKey(bare));
  assert.deepEqual(projectKey(join(dir, '.git')), projectKey(dir));
  git(dir, 'push', '-q', bare, 'main'); // a branch to check out: in an empty bare repository worktree add needs git 2.42
  git(bare, 'worktree', 'add', '-q', join(p, 'wt'), 'main');
  assert.equal(projectKey(join(p, 'wt')).key, p);
}));

// G31 (run 20261127-1221-9b6d): submodules a and b of one superproject, without a remote. Their common dirs are
// <super>/.git/modules/a and /b, so the folder above, <super>/.git/modules, keyed both: they shared one store, folderNames(a) was
// ['a', 'modules'], and the first use of a after it got a remote moved b's records along and deleted the shared store. Now a
// submodule is keyed by its own checkout, which git records as core.worktree. For the next CHANGELOG: a submodule without a
// remote starts a new store keyed by its checkout (the earlier records stay under the shared modules key, visible with mis memory
// projects and search --all), and the claude-mem import no longer matches rows labeled modules.
const submodules = () => {
  const sup = makeRepo();
  for (const s of ['a', 'b']) { git(sup, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', makeRepo(), s); git(join(sup, s), 'remote', 'remove', 'origin'); }
  return [sup, join(sup, 'a'), join(sup, 'b')];
};

test('G31: submodules without a remote are keyed by their own checkouts, a subfolder and a linked worktree of one share its key, and its folder names are its own', () => withHome(() => {
  const [sup, a, b] = submodules(), wt = `${sup}-a-wt`, own = { key: a, name: 'a' };
  mkdirSync(join(a, 'sub'));
  git(a, 'worktree', 'add', '-q', '--detach', wt);
  assert.deepEqual([projectKey(a), projectKey(b), projectKey(join(a, 'sub')), projectKey(wt), folderNames(a)], [own, { key: b, name: 'b' }, own, own, ['a']]);
}));

// A submodule of a separate-git-dir superproject: its common dir is <p>/store/sup.git/modules/c, with no .git folder in the path,
// so the modules segment (not a .git/modules path) is what finds it.
test('G31: a submodule of a separate-git-dir superproject is keyed by its own checkout', () => withHome(() => {
  const p = realpathSync(tmp('mis-parent-')), wt = join(p, 'wt'), c = join(wt, 'c');
  mkdirSync(wt); mkdirSync(join(p, 'store')); git(wt, 'init', '-q', '-b', 'main', '--separate-git-dir', join(p, 'store', 'sup.git'));
  git(wt, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', makeRepo(), 'c'); git(c, 'remote', 'remove', 'origin');
  assert.deepEqual([projectKey(c), folderNames(c)], [{ key: c, name: 'c' }, ['c']]);
}));

test('G31: the first use of a submodule after it gets a remote moves only its own records, the other submodule\'s and the shared .git/modules store\'s stay', () => withHome(() => {
  const [sup, a, b] = submodules(), key = join(sup, '.git', 'modules'), shared = dirFor({ key, name: 'modules' });
  const rec = (title) => JSON.stringify({ id: title, at: '2026-11-27T00:00:00Z', type: 'change', title }) + '\n', titles = (cwd) => readObservations(cwd).map((o) => o.title);
  mkdirSync(shared, { recursive: true }); // the store both submodules used before G31: the fixed code never creates it
  writeMeta(shared, { key, name: 'modules' });
  writeFileSync(join(shared, 'observations.jsonl'), rec('The shared store\'s'));
  appendFileSync(obsFile(a), rec('a\'s')); appendFileSync(obsFile(b), rec('b\'s'));
  git(a, 'remote', 'add', 'origin', 'git@github.com:org/a.git'); // a remote: projectDir moves in the store kept under the repository's path
  projectDir(a);
  assert.deepEqual([existsSync(join(shared, 'observations.jsonl')), listProjects().some((p) => p.dir === shared), titles(a), titles(b)], [true, true, ['a\'s'], ['b\'s']]);
}));

// Regression pins, passing before and after G31 and G34: these common dirs' paths have no modules segment, and each is named .git
// or a bare repository's (core.bare true), so the keys and folder names stay (no remote, so the keys are paths). G34 (run
// 20261130-0828-2d4c): the separate-git-dir repository, keyed before by the folder that holds its git dir (p/store, folder names
// ['sep', 'store']), is keyed by its working tree.
test('G31, G34: a normal repository, its linked worktree, a bare repository, a superproject and its linked worktree and the container .bare layout keep their keys and folder names; a separate-git-dir repository is keyed by its working tree', () => withHome(() => {
  const [sup] = submodules(), dir = makeRepo(), p = realpathSync(tmp('mis-parent-')), bare = bareIn(p), proj = join(p, 'proj'), sep = join(p, 'sep');
  git(dir, 'worktree', 'add', '-q', `${dir}-wt`);
  git(sup, 'worktree', 'add', '-q', '--detach', `${sup}-wt`);
  mkdirSync(proj); git(proj, 'init', '-q', '--bare', '.bare'); git(dir, 'push', '-q', join(proj, '.bare'), 'main'); // the container layout: proj/.git is a file pointing at a bare .bare
  writeFileSync(join(proj, '.git'), 'gitdir: ./.bare\n'); git(proj, 'worktree', 'add', '-q', join(proj, 'main'), 'main');
  mkdirSync(sep); mkdirSync(join(p, 'store')); git(sep, 'init', '-q', '--separate-git-dir', join(p, 'store', 'sep.git'));
  const k = (key) => ({ key, name: basename(key) }), view = (cwd) => [projectKey(cwd), folderNames(cwd)];
  assert.deepEqual([dir, `${dir}-wt`, bare, sup, `${sup}-wt`, proj, join(proj, 'main'), sep].map(view), [[k(dir), [basename(dir)]], [k(dir), [`${basename(dir)}-wt`, basename(dir)]],
    [k(bare), ['mirror.git']], [k(sup), [basename(sup)]], [k(sup), [`${basename(sup)}-wt`, basename(sup)]], [k(join(proj, '.bare')), ['proj']], [k(proj), ['main', 'proj']], [k(sep), ['sep']]]);
}));

// Regression pins, passing before and after G34 (no remote, so the keys are paths): a linked worktree of a bare repository whose
// core.bare moved to config.worktree (extensions.worktreeConfig) reads core.bare unset and keeps the folder above, and a repository
// whose .git is a symlink to its git dir has a common dir named .git.
test('G34: a bare repository whose core.bare moved to config.worktree, its linked worktree, and a repository whose .git is a symlink, from its top and a subfolder, keep their keys and folder names', () => withHome(() => {
  const sym = makeRepo(), p = realpathSync(tmp('mis-parent-')), bare = bareIn(p), wt = join(p, 'wt');
  git(sym, 'push', '-q', bare, 'main'); // a branch to check out
  git(bare, 'config', 'extensions.worktreeConfig', 'true'); git(bare, 'config', '--unset', 'core.bare'); git(bare, 'config', '--worktree', 'core.bare', 'true');
  git(bare, 'worktree', 'add', '-q', wt, 'main');
  renameSync(join(sym, '.git'), `${sym}.git`); symlinkSync(`${sym}.git`, join(sym, '.git')); mkdirSync(join(sym, 'sub'));
  const k = (key) => ({ key, name: basename(key) }), view = (cwd) => [projectKey(cwd), folderNames(cwd)];
  assert.deepEqual([bare, wt, sym, join(sym, 'sub')].map(view), [[k(bare), ['mirror.git']], [k(p), ['wt', basename(p)]], [k(sym), [basename(sym)]], [k(sym), [basename(sym)]]]);
}));

// G34 (run 20261130-0828-2d4c): a separate-git-dir repository p/sep whose git dir is p/store/sep.git. git records no working tree
// for it, so the folder holding its git dir, p/store, keyed it: one store with every repository whose git dir is kept there and
// with a session in p/store itself, moved and deleted by the first use after the repository got a remote. Now its working tree
// keys it, a linked worktree its own path (git does not record the main working tree's path). For the next CHANGELOG: without a
// remote a separate-git-dir repository starts a new store keyed by its working tree (a linked worktree by its own path), earlier
// records stay under the holder folder's key (mis memory projects, mis memory search <words> --all), and the claude-mem import
// runs once more without the holder's name.
const separate = () => {
  const p = realpathSync(tmp('mis-parent-')), holder = join(p, 'store'), [sep, two, wt] = ['sep', 'two', 'sep-wt'].map((n) => join(p, n));
  mkdirSync(holder);
  for (const w of [sep, two]) git(p, 'init', '-q', '-b', 'main', '--separate-git-dir', join(holder, `${basename(w)}.git`), w);
  git(sep, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init'); // a commit for the linked worktree; -c, so a global signing setting cannot fail it
  git(sep, 'worktree', 'add', '-q', '--detach', wt);
  return { holder, sep, two, wt };
};

test('G34: without a remote a separate-git-dir repository, its subfolder and a second one whose git dir sits in the same folder are keyed by their own working trees with their own folder names, a linked worktree by its own path', () => withHome(() => {
  const { sep, two, wt } = separate(), own = { key: sep, name: 'sep' }, view = (cwd) => [projectKey(cwd), folderNames(cwd)];
  mkdirSync(join(sep, 'sub'));
  assert.deepEqual([sep, join(sep, 'sub'), two, wt].map(view), [[own, ['sep']], [own, ['sep']], [{ key: two, name: 'two' }, ['two']], [{ key: wt, name: 'sep-wt' }, ['sep-wt']]]);
}));

// The holder folder's own store, as a session in p/store outside git makes it. Each test has its own home, so its projectDir is
// the first for the remote key and reaches the move block.
for (const from of ['main working tree', 'linked worktree']) test(`G34: the first use from a separate-git-dir repository's ${from} after it gets a remote leaves the holder folder's own store in place and listed`, () => withHome(() => {
  const { holder, sep, wt } = separate(), cwd = from === 'linked worktree' ? wt : sep, own = dirFor({ key: holder, name: 'store' });
  mkdirSync(own, { recursive: true }); writeMeta(own, { key: holder, name: 'store' });
  writeFileSync(join(own, 'observations.jsonl'), JSON.stringify({ id: 'h', at: '2026-11-30T00:00:00Z', type: 'change', title: 'The holder folder\'s own' }) + '\n');
  git(sep, 'remote', 'add', 'origin', 'git@github.com:org/sep.git'); // a remote: projectDir moves in the store kept under the repository's path
  projectDir(cwd);
  assert.deepEqual([existsSync(join(own, 'meta.json')), existsSync(join(own, 'observations.jsonl')), listProjects().some((p) => p.dir === own), readObservations(cwd).map((o) => o.title)], [true, true, true, []]);
}));

// A claude-mem database built with node:sqlite, the same tables and columns as claude-mem 10.6.2.
async function claudeMemDb() {
  const { DatabaseSync } = await import('node:sqlite');
  const f = join(tmp('mis-cm-'), 'claude-mem.db'), db = new DatabaseSync(f);
  db.exec(`CREATE TABLE observations (id INTEGER PRIMARY KEY, memory_session_id TEXT, project TEXT, text TEXT, type TEXT, title TEXT, subtitle TEXT, facts TEXT, narrative TEXT, concepts TEXT, files_read TEXT, files_modified TEXT, prompt_number INTEGER, discovery_tokens INTEGER, created_at TEXT, created_at_epoch INTEGER, content_hash TEXT);
    CREATE TABLE session_summaries (id INTEGER PRIMARY KEY, memory_session_id TEXT, project TEXT, request TEXT, investigated TEXT, learned TEXT, completed TEXT, next_steps TEXT, files_read TEXT, files_edited TEXT, notes TEXT, prompt_number INTEGER, discovery_tokens INTEGER, created_at TEXT, created_at_epoch INTEGER);`);
  const o = db.prepare('INSERT INTO observations (id, memory_session_id, project, type, title, subtitle, facts, narrative, concepts, files_read, files_modified, discovery_tokens, created_at_epoch) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  o.run(4939, 'm1', 'app', 'discovery', 'Pie syntax\n### fake header', 'sub', '["f1","token=abcdefghijklmnop1234"]', 'narr', '["parsing"]', '["a.mjs"]', '["b.mjs"]', 1200, Date.parse('2026-11-04T04:51:00Z'));
  o.run(4940, 'm1', 'app', 'bugfix', 'Meta refresh blocked', null, 'not json', null, null, null, null, 0, Date.parse('2026-11-04T04:52:00Z'));
  o.run(5000, 'm2', 'other', 'feature', 'Other project thing', null, '[]', null, '[]', '[]', '[]', 10, Date.parse('2026-11-05T00:00:00Z'));
  db.prepare('INSERT INTO session_summaries (id, memory_session_id, project, request, learned, created_at_epoch) VALUES (?,?,?,?,?,?)').run(1913, 'm1', 'app', 'Harden docs', 'CSP blocks scripts', Date.parse('2026-11-04T05:00:00Z'));
  db.close();
  return f;
}

test('importClaudeMem: this project by folder name, masked one-line text, prefixed ids, once; --all files the rest under their names', async () => {
  const f = await claudeMemDb();
  const home = tmp('mis-home-'), old = process.env.MIS_STATE_HOME;
  process.env.MIS_STATE_HOME = home;
  try {
    const dir = makeRepo();
    git(dir, 'remote', 'add', 'origin', 'git@github.com:org/app.git');
    assert.deepEqual(await importClaudeMem(dir, { dbPath: f }), { project: 'app', observations: 2, summaries: 1 });
    const mem = readMemories(dir);
    assert.deepEqual(mem.map((m) => m.id), ['cm4939', 'cm4940']);
    assert.deepEqual([mem[0].at, mem[0].work, mem[0].files, mem[0].concepts], ['2026-11-04T04:51:00.000Z', 1200, ['a.mjs', 'b.mjs'], ['parsing']]);
    assert.doesNotMatch(JSON.stringify(mem), /\\n|abcdefghijklmnop1234/);
    assert.deepEqual(mem[1].facts, []);
    assert.deepEqual(readSummaries(dir).map((s) => [s.id, s.request, s.learned]), [['cmS1913', 'Harden docs', 'CSP blocks scripts']]);
    assert.equal(readMeta(projectDir(dir)).claudeMem.observations, 2);
    assert.deepEqual(await importClaudeMem(dir, { dbPath: f }), { project: 'app', observations: 0, summaries: 0 }, 'a second run adds nothing');
    const all = await importClaudeMem(dir, { dbPath: f, all: true });
    assert.deepEqual(all.projects.map((p) => [p.project, p.observations]).sort(), [['app', 0], ['other', 1]]);
    const s = mis(dir, ['memory', 'search', 'project', 'thing', '--all'], { env: { MIS_STATE_HOME: home } });
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(s.json.map((r) => [r.id, r.project]), [['cm5000', 'other']]);
    assert.deepEqual(mis(dir, ['memory', 'search', 'thing'], { env: { MIS_STATE_HOME: home } }).json, [], 'without --all only this project');
    assert.match(mis(dir, ['memory', 'projects'], { env: { MIS_STATE_HOME: home } }).out, /app[\s\S]*other/);
    const again = await importClaudeMem(makeRepo(), { dbPath: f, all: true });
    assert.equal(again.projects.find((p) => p.project === 'app'), undefined, '--all skips a project that already imported its rows');
    const missing = await importClaudeMem(makeRepo(), { dbPath: '/nonexistent.db' });
    assert.match(missing.error, /no claude-mem database/);
  } finally { process.env.MIS_STATE_HOME = old; }
});

test('SessionStart imports this project\'s claude-mem history once in the background; memory.importClaudeMem false skips it', async () => {
  const { spawnSync } = await import('node:child_process');
  const { ROOT } = await import('../helpers.mjs');
  const f = await claudeMemDb();
  const start = (dir, home) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'hooks.mjs'), 'SessionStart'], { input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's', cwd: dir, source: 'startup' }), encoding: 'utf8', env: { ...process.env, MIS_STATE_HOME: home, MIS_CLAUDE_MEM_DB: f } });
  const dir = makeRepo();
  git(dir, 'remote', 'add', 'origin', 'git@github.com:org/app.git');
  const home = tmp('mis-home-');
  assert.equal(start(dir, home).status, 0);
  const mem = () => { const old = process.env.MIS_STATE_HOME; process.env.MIS_STATE_HOME = home; try { return readMemories(dir); } finally { process.env.MIS_STATE_HOME = old; } };
  for (let i = 0; i < 80 && mem().length < 2; i++) spawnSync('sleep', ['0.1']);
  assert.deepEqual(mem().map((m) => m.id), ['cm4939', 'cm4940']);
  assert.match(start(dir, home).stdout, /cm4940 .*Meta refresh blocked/, 'the next session shows them');
  const off = tmp('mis-home-');
  writeFileSync(join(off, 'config.json'), JSON.stringify({ memory: { importClaudeMem: false } }));
  start(dir, off);
  spawnSync('sleep', ['1']);
  const old = process.env.MIS_STATE_HOME; process.env.MIS_STATE_HOME = off;
  try { assert.deepEqual(readMemories(dir), []); } finally { process.env.MIS_STATE_HOME = old; }
});

test('importClaudeMem r1: a bad row never stops the import, an error still leaves the marker; the folder name also matches', async () => {
  const f = await claudeMemDb();
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(f);
  db.prepare('INSERT INTO observations (id, project, type, title, created_at_epoch) VALUES (?,?,?,?,?)').run(4941, 'app', 'change', 'Bad time', 1e300);
  db.close();
  const old = process.env.MIS_STATE_HOME; process.env.MIS_STATE_HOME = tmp('mis-home-');
  try {
    const dir = makeRepo();
    git(dir, 'remote', 'add', 'origin', 'git@github.com:org/renamed-on-github.git');
    const local = join(tmp('mis-mv-'), 'app');
    (await import('node:fs')).renameSync(dir, local);
    const r = await importClaudeMem(local, { dbPath: f });
    assert.deepEqual([r.observations, r.summaries], [3, 1], 'matched by the folder name app');
    assert.equal(readMemories(local).find((m) => m.id === 'cm4941').at, new Date(0).toISOString());
    const broken = join(tmp('mis-cm-'), 'broken.db');
    new DatabaseSync(broken).close();
    const e = await importClaudeMem(makeRepo(), { dbPath: broken });
    assert.match(e.error, /no such table/);
  } finally { process.env.MIS_STATE_HOME = old; }
});

