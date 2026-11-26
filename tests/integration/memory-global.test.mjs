// Global memory store, cross-project search, claude-mem import (user decisions 2026-11-10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, git, mis } from '../helpers.mjs';
import { normalizeRemote, folderNames, projectKey, projectDir, memoryRoot, readMeta } from '../../scripts/lib/memstore.mjs';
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

