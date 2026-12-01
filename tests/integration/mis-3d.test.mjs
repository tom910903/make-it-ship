// G3 (run 20261130-1619-aa53): mis 3d inspect. GLB and glTF files get the structural check and statistics (exit 1 on an error), USD files
// go to usdchecker from PATH (a fake one first on PATH here; without one BLOCKED), other kinds are unsupported, and subcommands are own keys.
// The GLB builder repeats the unit test's on purpose (importing a .test.mjs registers its tests again); every file is made in a temp dir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mis, fakeHome, git, makeRepo, write } from '../helpers.mjs';

const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
const pad = (b, fill) => Buffer.concat([b, Buffer.alloc(-b.length & 3, fill)]);
function glb(json, bin) {
  const body = Buffer.concat([chunk(0x4e4f534a, pad(Buffer.from(JSON.stringify(json)), 0x20)), chunk(0x004e4942, pad(bin, 0))]), h = Buffer.alloc(12);
  h.write('glTF'); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([h, body]);
}
const POS = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
const tri = () => ({ asset: { version: '2.0' }, buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
const edit = (f) => { const j = tri(); f(j); return j; };
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'mis-3d-'))); // the real path: mis resolves the file from its own cwd

test('mis 3d inspect: a valid GLB or glTF prints its statistics with the structural-check note (exit 0); a broken GLB prints its errors (exit 1)', () => {
  const h = fakeHome(), dir = tmp(), run = (f) => mis(dir, ['3d', 'inspect', f], { env: h.env });
  writeFileSync(join(dir, 'Lamp.GLB'), glb(tri(), POS));
  const r = run('Lamp.GLB');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.file, join(dir, 'Lamp.GLB'));
  assert.match(r.json.note, /structural check/);
  assert.deepEqual([r.json.ok, r.json.errors, r.json.meshes, r.json.primitives, r.json.triangles], [true, [], 1, 1, 1]);
  mkdirSync(join(dir, 'scene', 'bin'), { recursive: true });
  writeFileSync(join(dir, 'scene', 'bin', 'tri data.bin'), POS);
  writeFileSync(join(dir, 'scene', 'ext.gltf'), JSON.stringify(edit((j) => { j.buffers[0].uri = 'bin/tri%20data.bin'; })));
  writeFileSync(join(dir, 'data.gltf'), JSON.stringify(edit((j) => { j.buffers[0].uri = `data:application/octet-stream;base64,${POS.toString('base64')}`; })));
  writeFileSync(join(dir, 'meshopt.glb'), glb(edit((j) => {
    j.buffers.push({ byteLength: 1200, extensions: { EXT_meshopt_compression: { fallback: true } } });
    j.bufferViews.push({ buffer: 1, byteLength: 1200 });
    j.accessors.push({ bufferView: 1, componentType: 5126, count: 100, type: 'VEC3' }, { componentType: 5126, count: 3, type: 'VEC3' });
  }), POS));
  for (const f of ['scene/ext.gltf', 'data.gltf', 'meshopt.glb']) {
    const g = run(f);
    assert.equal(g.code, 0, `${f}: ${g.err}${g.out}`);
    assert.deepEqual([g.json.ok, g.json.errors, g.json.triangles], [true, [], 1], f);
  }
  const good = glb(tri(), POS), cut = Buffer.from(good.subarray(0, good.length - 8)), magic = Buffer.from(good);
  cut.writeUInt32LE(cut.length, 8); magic.write('glTX');
  writeFileSync(join(dir, 'cut.glb'), cut); writeFileSync(join(dir, 'magic.glb'), magic);
  writeFileSync(join(dir, 'count.glb'), glb(edit((j) => { j.accessors[0].count = 4; }), POS));
  for (const [f, error] of [['cut.glb', /^chunk 1: 36 bytes from byte \d+ run past the end of the GLB/], ['magic.glb', /^bad magic/], ['count.glb', /^accessor 0: 4 elements .* need 48 bytes; bufferView 0 has 36$/]]) {
    const b = run(f);
    assert.equal(b.code, 1, f);
    assert.equal(b.json.ok, false, f);
    assert.match(b.json.errors[0], error, f);
    assert.match(b.json.note, /structural check/, f);
  }
  const none = run('none.glb');
  assert.equal(none.code, 1); assert.match(none.err, /^mis 3d: no such file: none\.glb/);
});

// G3 (run 20261130-1619-aa53, review F8): T1's other unit-test files through the CLI too ("runs mis 3d inspect on them")
test('mis 3d inspect: a length mismatch exits 1; a GLB with a PNG in a bufferView, a mode-1 primitive and both extension lists, and a .gltf with a data-URI JPEG (APP0 before SOF0) and KTX2 header exit 0 with those statistics', () => {
  const h = fakeHome(), dir = tmp(), run = (f) => mis(dir, ['3d', 'inspect', f], { env: h.env });
  const good = glb(tri(), POS), long = Buffer.from(good);
  long.writeUInt32LE(good.length + 4, 8);
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 3, 0, 0, 0, 2]), bin = Buffer.concat([POS, png]); // a PNG signature and IHDR: 3 x 2
  const exts = { extensionsUsed: ['KHR_materials_unlit', 'KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'] };
  const seg = (m, body) => Buffer.concat([Buffer.from([0xff, m, 0, body.length + 2]), body]); // a JPEG segment under 254 bytes
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')), seg(0xc0, Buffer.from([8, 0, 4, 0, 5, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]))]); // SOF0: 5 x 4
  const ktx2 = Buffer.alloc(28);
  Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]).copy(ktx2); ktx2.writeUInt32LE(8, 20); ktx2.writeUInt32LE(6, 24);
  writeFileSync(join(dir, 'long.glb'), long);
  writeFileSync(join(dir, 'rich.glb'), glb({ ...tri(), buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: png.length }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }, { attributes: { POSITION: 0 }, mode: 1 }] }], images: [{ bufferView: 1, mimeType: 'image/png' }], ...exts }, bin));
  writeFileSync(join(dir, 'images.gltf'), JSON.stringify({ asset: { version: '2.0' }, images: [['jpeg', jpeg], ['ktx2', ktx2]].map(([t, b]) => ({ uri: `data:image/${t};base64,${b.toString('base64')}` })) }));
  const l = run('long.glb');
  assert.deepEqual([l.code, l.json?.ok, l.json?.errors], [1, false, [`length mismatch: the header says ${good.length + 4} bytes, the file has ${good.length}`]]);
  const r = run('rich.glb');
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual([r.json.otherModes, r.json.triangles, r.json.images, r.json.extensionsUsed, r.json.extensionsRequired],
    [[1], 1, [{ mimeType: 'image/png', bytes: png.length, width: 3, height: 2 }], exts.extensionsUsed, exts.extensionsRequired]);
  const i = run('images.gltf');
  assert.equal(i.code, 0, i.err + i.out);
  assert.deepEqual(i.json.images, [{ mimeType: 'image/jpeg', bytes: jpeg.length, width: 5, height: 4 }, { mimeType: 'image/ktx2', bytes: 28, width: 8, height: 6 }]);
});

test('mis 3d inspect: a USD file (.usdz, .usd, .usda, .usdc in any case) goes to usdchecker from PATH with its absolute path; its exit code and output are reported', () => {
  const h = fakeHome(), dir = tmp(), log = join(h.home, 'usdchecker.log');
  writeFileSync(join(h.bin, 'usdchecker'), `#!${process.execPath}
require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');
if (process.argv[2].includes('bad')) { console.log('Error: no defaultPrim'); console.log('Failed!'); process.exit(1); }
console.log('Success!');
`);
  chmodSync(join(h.bin, 'usdchecker'), 0o755);
  const files = ['scene.usdz', 'bad.USDZ', 'cube.usda', 'cube.usdc', 'cube.usd'];
  for (const f of files) writeFileSync(join(dir, f), 'read by usdchecker only');
  const run = (f) => mis(dir, ['3d', 'inspect', f], { env: h.env });
  const good = run('scene.usdz');
  assert.equal(good.code, 0, good.err);
  assert.deepEqual(good.json, { file: join(dir, 'scene.usdz'), tool: 'usdchecker', ok: true, exitCode: 0, output: 'Success!' });
  const bad = run('bad.USDZ');
  assert.equal(bad.code, 1);
  assert.deepEqual(bad.json, { file: join(dir, 'bad.USDZ'), tool: 'usdchecker', ok: false, exitCode: 1, output: 'Error: no defaultPrim\nFailed!' });
  for (const f of ['cube.usda', 'cube.usdc', 'cube.usd']) assert.equal(run(f).code, 0, f);
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)), files.map((f) => [join(dir, f)]));
});

test('mis 3d inspect: without usdchecker on PATH (a temp dir holding only a link to git) a USD file is BLOCKED', () => {
  const h = fakeHome(), dir = tmp(), bin = mkdtempSync(join(tmpdir(), 'mis-bin-'));
  symlinkSync(spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(), join(bin, 'git'));
  writeFileSync(join(dir, 'scene.usdz'), 'x');
  const r = mis(dir, ['3d', 'inspect', 'scene.usdz'], { env: { ...h.env, PATH: bin } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /^mis 3d: BLOCKED: usdchecker is not on PATH/);
});

test('mis 3d inspect: fbx, obj, blend and x.constructor are unsupported (exit 1)', () => {
  const h = fakeHome(), dir = tmp();
  for (const f of ['model.fbx', 'model.OBJ', 'scene.blend', 'x.constructor']) {
    writeFileSync(join(dir, f), 'x');
    const r = mis(dir, ['3d', 'inspect', f], { env: h.env });
    assert.equal(r.code, 1, f);
    assert.match(r.err, new RegExp(`^mis 3d: unsupported file kind: ${f.replace('.', '\\.')}`), f);
  }
});

// own keys (critic-r1 m3, as G29 for mis android): a subcommand named like an Object.prototype member is unknown
test('mis 3d toString, constructor and __proto__ fail with the usage like mis 3d nosuch; so do no subcommand and inspect without one file', () => {
  const h = fakeHome(), dir = tmp(), unknown = mis(dir, ['3d', 'nosuch'], { env: h.env });
  assert.equal(unknown.code, 1); assert.match(unknown.err, /^mis 3d: usage: mis 3d /);
  for (const name of ['toString', 'constructor', '__proto__']) {
    const r = mis(dir, ['3d', name], { env: h.env });
    assert.deepEqual([r.code, r.out.replaceAll(name, 'nosuch'), r.err.replaceAll(name, 'nosuch')], [unknown.code, unknown.out, unknown.err], name);
  }
  for (const a of [[], ['inspect'], ['inspect', 'a.glb', 'b.glb']]) {
    const r = mis(dir, ['3d', ...a], { env: h.env });
    assert.deepEqual([r.code, r.out, r.err], [unknown.code, unknown.out, unknown.err], a.join(' '));
  }
});

const REAL = existsSync('/usr/bin/usdchecker') && existsSync('/usr/bin/usdzip');
test('mis 3d inspect with the real /usr/bin/usdchecker: a USDZ built here with usdzip passes, a junk one fails', { skip: !REAL && 'no /usr/bin/usdchecker and usdzip (macOS has them)' }, () => {
  const h = fakeHome(), dir = tmp(), env = { ...h.env, PATH: '/usr/bin:/bin' };
  writeFileSync(join(dir, 'cube.usda'), '#usda 1.0\n(\n    defaultPrim = "Root"\n    metersPerUnit = 1\n    upAxis = "Y"\n)\n\ndef Xform "Root" (\n    kind = "component"\n)\n{\n    def Cube "Box"\n    {\n        double size = 0.2\n    }\n}\n');
  const z = spawnSync('/usr/bin/usdzip', ['cube.usdz', 'cube.usda'], { cwd: dir, encoding: 'utf8' });
  assert.equal(z.status, 0, z.stderr);
  const r = mis(dir, ['3d', 'inspect', 'cube.usdz'], { env });
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual([r.json.tool, r.json.ok, r.json.exitCode], ['usdchecker', true, 0]);
  assert.match(r.json.output, /Success!/);
  writeFileSync(join(dir, 'junk.usdz'), 'not a usdz');
  const j = mis(dir, ['3d', 'inspect', 'junk.usdz'], { env });
  assert.equal(j.code, 1, j.err);
  assert.deepEqual([j.json.ok, j.json.exitCode], [false, 1]);
  assert.match(j.json.output, /Failed to open stage/);
});

// G3 (run 20261130-1619-aa53): mis 3d assets. Every 3D and sound file among git ls-files -co --exclude-standard (gitignored and deleted
// files left out) needs a | path | source | license | author | date | row in design/assets.md with a CC0, user-provided or generated
// license. Each repository is a temp one (makeRepo), and its "assets" are a byte each, never a real model or sound.
const assets = (cwd, h) => mis(cwd, ['3d', 'assets'], { env: h.env });
const TABLE = '# Assets\n\n| path | source | license | author | date |\n|---|---|---|---|---|\n'; // rows below it start at line 5
const row = (path, license = 'CC0', source = 'https://example.com/a') => `| ${path} | ${source} | ${license} | Kim | 2026-12-01 |\n`;
const passing = { ok: true, unrecorded: [], badLicense: [], badRows: [] };

test('mis 3d assets: with no 3D or sound file it passes without design/assets.md (exit 0); it takes no argument', () => {
  const h = fakeHome(), dir = makeRepo({ 'README.md': '# demo\n', 'notes.obj.txt': 'x', 'cover.png': 'x' });
  const r = assets(dir, h);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json, passing);
  const unknown = mis(dir, ['3d', 'nosuch'], { env: h.env }), extra = mis(dir, ['3d', 'assets', 'design/assets.md'], { env: h.env });
  assert.deepEqual([extra.code, extra.out, extra.err], [unknown.code, unknown.out, unknown.err]);
});

test('mis 3d assets: a .glb without design/assets.md is unrecorded (exit 1) until its row is added; so is a new file of each 3D and sound kind, in any case (.ogg, .GLB)', () => {
  const h = fakeHome(), dir = makeRepo({ 'assets/lamp.glb': 'x' });
  const missing = assets(dir, h);
  assert.equal(missing.code, 1, missing.err);
  assert.deepEqual(missing.json, { ...passing, ok: false, unrecorded: ['assets/lamp.glb'] });
  write(dir, { 'design/assets.md': TABLE + row('assets/lamp.glb') });
  const fixed = assets(dir, h);
  assert.equal(fixed.code, 0, fixed.out);
  assert.deepEqual(fixed.json, passing);
  const kinds = ['glb', 'gltf', 'usdz', 'usd', 'usda', 'usdc', 'fbx', 'obj', 'hdr', 'exr', 'ktx2', 'wav', 'mp3', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'weba'];
  const added = ['sounds/click.ogg', 'assets/Chair.GLB', 'assets/table.glb', ...kinds.map((k) => `kinds/x.${k}`)];
  write(dir, Object.fromEntries(added.map((f) => [f, 'x'])));
  const r = assets(dir, h);
  assert.equal(r.code, 1, r.err);
  assert.deepEqual(r.json, { ...passing, ok: false, unrecorded: added.sort() });
});

test('mis 3d assets: CC0, CC0-1.0, CC0 1.0, user-provided, 사용자 제공, generated and 생성 (any case) pass under the header and |---| rows, as do a Korean file name and a path cell in one pair of backticks (exit 0)', () => {
  const licenses = ['CC0', 'CC0-1.0', 'CC0 1.0', 'user-provided', '사용자 제공', 'generated', '생성', 'cc0', 'Generated'];
  const h = fakeHome(), files = licenses.map((_, i) => `assets/m${i}.glb`), korean = row('assets/모델.glb', '사용자 제공', '사용자 제공');
  const table = TABLE + files.map((f, i) => row(f, licenses[i])).join('') + korean + row('`sounds/bell.wav`', 'generated', 'tools/bell.py');
  const dir = makeRepo({ ...Object.fromEntries([...files, 'assets/모델.glb', 'sounds/bell.wav'].map((f) => [f, 'x'])), 'design/assets.md': table });
  const r = assets(dir, h);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(r.json, passing);
  // the Korean name is listed, not skipped: without -z git quotes it ("assets/\353\252\250…glb"), and the quoted name is no .glb
  write(dir, { 'design/assets.md': table.replace(korean, '') });
  const without = assets(dir, h);
  assert.deepEqual([without.code, without.json], [1, { ...passing, ok: false, unrecorded: ['assets/모델.glb'] }]);
});

test('mis 3d assets: an MIT row is badLicense, a row with a missing column or an empty cell is badRows, a path in two pairs of backticks records nothing (each exit 1); rows of other files are not checked', () => {
  const h = fakeHome(), dir = makeRepo({ 'a/x.glb': 'x' }), others = row('a/gone.glb', 'MIT') + '| fonts/Inter.woff2 | OFL |\n';
  const short = '| a/x.glb | https://example.com/a | CC0 | 2026-12-01 |';
  for (const [rows, want] of [
    [row('a/x.glb', 'MIT'), { badLicense: [{ line: 5, path: 'a/x.glb', license: 'MIT' }] }],
    [`${short}\n`, { badRows: [{ line: 5, row: short }] }],
    [row('a/x.glb', 'CC0', ''), { badRows: [{ line: 5, row: '| a/x.glb |  | CC0 | Kim | 2026-12-01 |' }] }],
    [row('``a/x.glb``'), { unrecorded: ['a/x.glb'] }],
  ]) {
    write(dir, { 'design/assets.md': TABLE + rows + others });
    const r = assets(dir, h);
    assert.equal(r.code, 1, rows);
    assert.deepEqual(r.json, { ...passing, ok: false, ...want }, rows);
  }
  write(dir, { 'design/assets.md': TABLE + row('a/x.glb') + others });
  const ok = assets(dir, h);
  assert.deepEqual([ok.code, ok.json], [0, passing]);
});

test('mis 3d assets: untracked files count, gitignored and deleted tracked ones do not, and a run from a subdirectory gives the same result', () => {
  const h = fakeHome(), dir = makeRepo({ '.gitignore': 'build/\n', 'build/out.glb': 'x', 'assets/old.wav': 'x', 'assets/kept.glb': 'x',
    'src/app/ding.wav': 'x', 'design/assets.md': TABLE + row('src/app/ding.wav', 'generated', 'src/app/ding.py') });
  rmSync(join(dir, 'assets', 'old.wav'));
  write(dir, { 'assets/new.mp3': 'x' });
  const top = assets(dir, h), sub = assets(join(dir, 'src', 'app'), h);
  assert.equal(top.code, 1, top.err);
  assert.deepEqual(top.json, { ...passing, ok: false, unrecorded: ['assets/kept.glb', 'assets/new.mp3'] });
  assert.deepEqual([sub.code, sub.json], [top.code, top.json]);
});

test('mis 3d assets: a .glb in a merge conflict (git ls-files lists it once per stage) is listed once', () => {
  const h = fakeHome(), dir = makeRepo({ 'a/x.glb': 'base' });
  git(dir, 'checkout', '-qb', 'other'); write(dir, { 'a/x.glb': 'theirs' }); git(dir, 'commit', '-qam', 'theirs');
  git(dir, 'checkout', '-q', 'main'); write(dir, { 'a/x.glb': 'ours' }); git(dir, 'commit', '-qam', 'ours');
  assert.notEqual(spawnSync('git', ['merge', 'other'], { cwd: dir }).status, 0);
  const r = assets(dir, h);
  assert.equal(r.code, 1, r.err);
  assert.deepEqual(r.json, { ...passing, ok: false, unrecorded: ['a/x.glb'] });
});

// G3 (run 20261130-1619-aa53, review F4): git on Linux, or with core.precomposeunicode false, lists a name as stored, here in NFD
test('mis 3d assets: with core.precomposeunicode false a file name stored in NFD matches its row written in NFC (exit 0); reports give the path as git lists it', () => {
  const h = fakeHome(), dir = makeRepo(), nfc = 'assets/모델.glb'.normalize('NFC'), nfd = nfc.normalize('NFD');
  git(dir, 'config', 'core.precomposeunicode', 'false');
  write(dir, { [nfd]: 'x', 'design/assets.md': TABLE + row(nfc) });
  const r = assets(dir, h);
  assert.deepEqual([r.code, r.json], [0, passing]);
  write(dir, { 'design/assets.md': TABLE + row(nfc, 'MIT') });
  assert.deepEqual(assets(dir, h).json.badLicense, [{ line: 5, path: nfd, license: 'MIT' }]);
  write(dir, { 'design/assets.md': TABLE });
  assert.deepEqual(assets(dir, h).json.unrecorded, [nfd]);
});

// G3 (run 20261130-1619-aa53, review F5): GitHub-flavored Markdown keeps an escaped pipe inside its cell
test('mis 3d assets: an escaped pipe (\\|) inside a cell does not split the row (exit 0)', () => {
  const h = fakeHome(), dir = makeRepo({ 'a/x.glb': 'x', 'design/assets.md': TABLE + row('a/x.glb', 'CC0', 'https://e.com/p?a=1\\|2') });
  const r = assets(dir, h);
  assert.deepEqual([r.code, r.json], [0, passing]);
});

// G3 (run 20261130-1619-aa53): mis 3d blender. The blender is a fake, a node script first on PATH (never a real Blender): it records its
// argv and does what its script asks (JSON here): print stdout and stderr, start a child that sleeps (both pids to a file), wait, then
// write files under --out (base64, with a given mtime if asked), remove --out if asked, and exit with a code. Repositories and outputs
// are temp ones; the no-Blender PATH holds only git.
const py = (s) => JSON.stringify(s), b64 = (b) => b.toString('base64');
const TWO = glb(edit((j) => { j.buffers[0].byteLength = j.bufferViews[0].byteLength = 72; j.accessors[0].count = 6; }), Buffer.concat([POS, POS])); // 2 triangles
const FLAGS = ['--background', '--factory-startup', '--python-exit-code', '1', '--python'];
function fakeBlender(h) {
  const log = join(h.home, 'blender.log');
  writeFileSync(join(h.bin, 'blender'), `#!${process.execPath}
const fs = require('fs'), { dirname, join } = require('path'), a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const s = JSON.parse(fs.readFileSync(a[a.indexOf('--python') + 1], 'utf8')), out = a[a.indexOf('--out') + 1];
process.stdout.write(s.stdout ?? ''); process.stderr.write(s.stderr ?? '');
if (s.pids) fs.writeFileSync(s.pids, process.pid + ' ' + require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' }).pid);
setTimeout(() => {
  for (const [f, b] of Object.entries(s.write ?? {})) {
    fs.mkdirSync(dirname(join(out, f)), { recursive: true }); fs.writeFileSync(join(out, f), Buffer.from(b, 'base64'));
    if (s.mtime) fs.utimesSync(join(out, f), new Date(s.mtime), new Date(s.mtime));
  }
  if (s.rmOut) fs.rmSync(out, { recursive: true, force: true });
  process.exitCode = s.exit ?? 0;
}, s.wait ?? 0);
`, { mode: 0o755 });
  return () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
}
const blender = (cwd, h, ...a) => mis(cwd, ['3d', 'blender', ...a], { env: h.env });
const gitOnly = () => { const bin = mkdtempSync(join(tmpdir(), 'mis-bin-')); symlinkSync(spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(), join(bin, 'git')); return bin; };

test('mis 3d blender: runs blender --background --factory-startup --python-exit-code 1 --python <real script> -- --out <abs dir> <args>, and without --timeout a 1.5 s run is not cut off (the 600 s default; a --timeout after -- is the script\'s)', () => {
  const h = fakeHome(), calls = fakeBlender(h), repo = makeRepo({ 'tools/lamp.py': py({ wait: 1500, write: { 'lamp.glb': b64(glb(tri(), POS)) } }) });
  const r = blender(repo, h, 'tools/lamp.py', '--out', 'public/models', '--', '--size', '2', '--name=a b', '--timeout', '1'), out = join(repo, 'public', 'models');
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(calls(), [[...FLAGS, join(repo, 'tools', 'lamp.py'), '--', '--out', out, '--size', '2', '--name=a b', '--timeout', '1']]);
  assert.deepEqual([r.json.ok, r.json.reason, r.json.exitCode, r.json.outputs], [true, null, 0, [join(out, 'lamp.glb')]]);
  assert.deepEqual(r.json.inspected.map((i) => [i.file, i.ok, i.triangles]), [[join(out, 'lamp.glb'), true, 1]]);
  assert.match(r.json.inspected[0].note, /structural check/);
});

// critic-r2 N1: a path list alone misses an overwritten model, and 3d.md:214 re-runs a corrected script into the same --out
test('mis 3d blender: the outputs are the files under --out that are new or whose mtime or size changed: a corrected script re-run into the same --out is collected and inspected again, an untouched file is not', () => {
  const h = fakeHome(); fakeBlender(h);
  const repo = makeRepo({ 'tools/lamp.py': py({ write: { 'lamp.glb': b64(glb(tri(), POS)) } }), 'out/old.glb': 'not a model; never inspected' });
  const lamp = join(repo, 'out', 'lamp.glb'), run = () => blender(repo, h, 'tools/lamp.py', '--out', 'out'), seen = (r) => [r.code, r.json?.outputs, r.json?.inspected.map((i) => [i.file, i.ok, i.triangles])];
  assert.deepEqual(seen(run()), [0, [lamp], [[lamp, true, 1]]]);
  // the corrected script writes other bytes of another size; the fake keeps the mtime, so only the size tells (as on a coarse clock)
  const mtime = '2020-01-01T00:00:00Z';
  utimesSync(lamp, new Date(mtime), new Date(mtime));
  write(repo, { 'tools/lamp.py': py({ write: { 'lamp.glb': b64(TWO) }, mtime }) });
  assert.deepEqual(seen(run()), [0, [lamp], [[lamp, true, 2]]]);
  write(repo, { 'tools/lamp.py': py({ write: { 'lamp.glb': b64(TWO) } }) }); // the same bytes again: only the mtime tells
  assert.deepEqual(seen(run()), [0, [lamp], [[lamp, true, 2]]]);
});

test('mis 3d blender: among the outputs (in subfolders too) .glb and .gltf files are inspected, USD files only with usdchecker on PATH, other files are only listed', () => {
  const h = fakeHome(); fakeBlender(h);
  const usdBin = mkdtempSync(join(tmpdir(), 'mis-usd-')), gitBin = gitOnly(); // PATH is all made here: this Mac's /usr/bin/usdchecker stays out
  writeFileSync(join(usdBin, 'usdchecker'), `#!${process.execPath}\nconsole.log('Success!');\n`, { mode: 0o755 });
  const gltf = JSON.stringify(edit((j) => { j.buffers[0].uri = `data:application/octet-stream;base64,${b64(POS)}`; }));
  const repo = makeRepo({ 'tools/scene.py': py({ write: { 'scene/model.gltf': b64(Buffer.from(gltf)), 'scene.usdz': b64(Buffer.from('usd')), 'preview.png': b64(Buffer.from('png')) } }) });
  for (const [out, PATH, inspected] of [['a', `${h.bin}:${usdBin}:${gitBin}`, ['scene.usdz', 'scene/model.gltf']], ['b', `${h.bin}:${gitBin}`, ['scene/model.gltf']]]) {
    const r = mis(repo, ['3d', 'blender', 'tools/scene.py', '--out', out], { env: { ...h.env, PATH } }), at = (f) => join(repo, out, f);
    assert.equal(r.code, 0, r.err + r.out);
    assert.deepEqual(r.json.outputs, ['preview.png', 'scene.usdz', 'scene/model.gltf'].map(at), out);
    assert.deepEqual(r.json.inspected.map((i) => [i.file, i.ok, i.tool]), inspected.map((f) => [at(f), true, f.endsWith('.usdz') ? 'usdchecker' : undefined]), out);
  }
});

test('mis 3d blender: a non-zero exit (its stdout and stderr reported unchanged), a broken GLB output, no output and a timeout (which ends the fake and its child) each exit 1', () => {
  const h = fakeHome(); fakeBlender(h);
  const stdout = 'Blender 4.2.0 (fake)\n  read prefs\n', stderr = 'Traceback (most recent call last):\n  File "tools/bad.py", line 3, in <module>\nRuntimeError: 내보내기 실패 é\n\n';
  const pids = join(h.home, 'pids'), good = glb(tri(), POS), cut = Buffer.from(good.subarray(0, good.length - 8));
  cut.writeUInt32LE(cut.length, 8);
  const repo = makeRepo({ 'tools/bad.py': py({ stdout, stderr, exit: 1 }), 'tools/broken.py': py({ write: { 'broken.glb': b64(cut) } }), 'tools/none.py': py({}),
    'tools/slow.py': py({ stdout: 'started\n', pids, wait: 30000 }) });
  const bad = blender(repo, h, 'tools/bad.py', '--out', 'o1');
  assert.equal(bad.code, 1, bad.err);
  assert.deepEqual(bad.json, { ok: false, reason: 'Blender exited with 1', exitCode: 1, outputs: [], inspected: [], stdout, stderr });
  const broken = blender(repo, h, 'tools/broken.py', '--out', 'o2');
  assert.equal(broken.code, 1, broken.err);
  assert.deepEqual([broken.json.reason, broken.json.outputs, broken.json.inspected[0].ok], ['an output failed mis 3d inspect', [join(repo, 'o2', 'broken.glb')], false]);
  assert.match(broken.json.inspected[0].errors[0], /^chunk 1: 36 bytes from byte \d+ run past the end of the GLB/);
  const none = blender(repo, h, 'tools/none.py', '--out', 'o3');
  assert.equal(none.code, 1, none.err);
  // the fake wrote nothing, so mis made the missing --out
  assert.deepEqual([none.json.reason, none.json.outputs, existsSync(join(repo, 'o3'))], [`nothing new or changed under ${join(repo, 'o3')}`, [], true]);
  const slow = blender(repo, h, 'tools/slow.py', '--out', 'o4', '--timeout', '1');
  assert.equal(slow.code, 1, slow.err);
  assert.deepEqual([slow.json.reason, slow.json.exitCode, slow.json.stdout], ['timed out after 1 s', null, 'started\n']);
  const alive = readFileSync(pids, 'utf8').split(' ').map(Number).filter((pid) => {
    for (let i = 0; i < 30; i++) { try { process.kill(pid, 0); } catch { return false; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
    return true;
  });
  for (const pid of alive) process.kill(pid, 'SIGKILL');
  assert.deepEqual(alive, [], 'the fake and its child were ended');
});

test('mis 3d blender: a script outside the repository (a sibling folder named like it too), a link in it to a script outside and a dangling link are refused before Blender runs; the inside script named through a symlinked path to the repository runs as its real path', () => {
  const h = fakeHome(), calls = fakeBlender(h), outside = tmp(), script = py({ write: { 'lamp.glb': b64(glb(tri(), POS)) } });
  writeFileSync(join(outside, 'evil.py'), script);
  const repo = makeRepo({ 'tools/lamp.py': script }), sibling = `${repo}-x`; // the repository's path + "-x": inside only by string prefix
  write(sibling, { 'evil.py': script });
  symlinkSync(join(outside, 'evil.py'), join(repo, 'tools', 'evil.py'));
  symlinkSync(join(repo, 'tools', 'gone.orig.py'), join(repo, 'tools', 'gone.py'));
  for (const [s, error] of [[join(outside, 'evil.py'), /^mis 3d: .*evil\.py resolves outside the repository/], [join(sibling, 'evil.py'), /^mis 3d: .*-x\/evil\.py resolves outside the repository/],
    ['tools/evil.py', /^mis 3d: tools\/evil\.py resolves outside the repository/], ['tools/gone.py', /^mis 3d: no such file: tools\/gone\.py/]]) {
    const r = blender(repo, h, s, '--out', 'out');
    assert.equal(r.code, 1, s);
    assert.match(r.err, error, s);
  }
  assert.deepEqual(calls(), [], 'Blender never ran');
  const link = join(tmp(), 'repo');
  symlinkSync(repo, link);
  const r = blender(repo, h, join(link, 'tools', 'lamp.py'), '--out', 'out');
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(calls(), [[...FLAGS, join(repo, 'tools', 'lamp.py'), '--', '--out', join(repo, 'out')]]);
});

test('mis 3d blender: with no blender on PATH (a temp dir holding only a link to git) and no /Applications/Blender.app it is BLOCKED with the install suggestion, and --out is not made', { skip: existsSync('/Applications/Blender.app') && '/Applications/Blender.app exists' }, () => {
  const h = fakeHome(), repo = makeRepo({ 'tools/lamp.py': py({}) });
  const r = mis(repo, ['3d', 'blender', 'tools/lamp.py', '--out', 'out'], { env: { ...h.env, PATH: gitOnly() } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /^mis 3d: BLOCKED: Blender is not installed/);
  for (const s of ['brew install --cask blender', 'blender.org', "Claude Code's permissions", 'CC0', 'say so in the report']) assert.ok(r.err.includes(s), s);
  assert.equal(existsSync(join(repo, 'out')), false);
});

test('mis 3d blender: no script, no --out, two scripts or a --timeout that is not seconds above 0 fail before Blender runs; a blender that cannot start is reported (exit 1)', () => {
  const h = fakeHome(), calls = fakeBlender(h), repo = makeRepo({ 'tools/lamp.py': py({}) }), usage = mis(repo, ['3d', 'nosuch'], { env: h.env });
  for (const a of [[], ['tools/lamp.py'], ['--out', 'out'], ['tools/lamp.py', 'tools/lamp.py', '--out', 'out']]) {
    const r = blender(repo, h, ...a);
    assert.deepEqual([r.code, r.out, r.err], [usage.code, usage.out, usage.err], a.join(' '));
  }
  for (const t of ['0', '-5', '10m']) {
    const r = blender(repo, h, 'tools/lamp.py', '--out', 'out', '--timeout', t);
    assert.equal(r.code, 1, t);
    assert.match(r.err, /^mis 3d: --timeout takes a number of seconds above 0/, t);
  }
  assert.deepEqual(calls(), []);
  chmodSync(join(h.bin, 'blender'), 0o644);
  const r = blender(repo, h, 'tools/lamp.py', '--out', 'out');
  assert.equal(r.code, 1, r.err);
  assert.match(r.json.reason, /^could not run .*blender: .*EACCES/);
});

// G3 (run 20261130-1619-aa53, review F6): before, Node's own "EEXIST: file already exists, mkdir"
test('mis 3d blender: an --out that names a file is refused before Blender runs', () => {
  const h = fakeHome(), calls = fakeBlender(h), repo = makeRepo({ 'tools/lamp.py': py({}), afile: 'x' });
  const r = blender(repo, h, 'tools/lamp.py', '--out', 'afile');
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /^mis 3d: --out afile is not a directory/);
  assert.deepEqual(calls(), [], 'Blender never ran');
});

// G3 (run 20261130-1619-aa53, review F2): setTimeout holds at most 2^31-1 ms and fires after 1 ms for more
test('mis 3d blender: a --timeout past what setTimeout holds (3000000 s, Infinity) lets a 300 ms run finish (exit 0) without a TimeoutOverflowWarning', () => {
  const h = fakeHome(); fakeBlender(h);
  const repo = makeRepo({ 'tools/lamp.py': py({ wait: 300, write: { 'lamp.glb': b64(glb(tri(), POS)) } }) });
  for (const t of ['3000000', 'Infinity']) {
    const r = blender(repo, h, 'tools/lamp.py', '--out', `out-${t}`, '--timeout', t);
    assert.deepEqual([r.code, r.json?.ok, r.json?.reason], [0, true, null], `${t}: ${r.err}`);
    assert.doesNotMatch(r.err, /TimeoutOverflowWarning/, t);
  }
});

// G3 (run 20261130-1619-aa53, review F1): before, an exception after Blender ran (usdchecker that cannot run, a removed --out, a .gltf
// inspect could not read) printed only `mis 3d: <message>`, losing this JSON and Blender's stdout and stderr (T3: "unchanged")
const LOG = 'Blender 4.2.0 (fake)\nlog marker\n', TRACE = 'Traceback (most recent call last):\n  File "tools/x.py", line 3\nRuntimeError: export failed\n';
test('mis 3d blender: a failed run whose .usdz output meets a usdchecker that cannot run keeps the JSON, Blender\'s stdout and stderr, and the usdchecker error in inspected (exit 1)', () => {
  const h = fakeHome(); fakeBlender(h);
  writeFileSync(join(h.bin, 'usdchecker'), `#!${process.execPath}\nconsole.log('Success!');\n`, { mode: 0o644 }); // found on PATH; spawnSync fails with EACCES
  const repo = makeRepo({ 'tools/usd.py': py({ stdout: LOG, stderr: TRACE, write: { 'x.usdz': b64(Buffer.from('usd')) }, exit: 1 }) }), usdz = join(repo, 'out', 'x.usdz');
  const r = blender(repo, h, 'tools/usd.py', '--out', 'out');
  assert.equal(r.code, 1, r.err);
  assert.deepEqual([r.json?.reason, r.json?.stdout, r.json?.stderr, r.json?.outputs], ['Blender exited with 1', LOG, TRACE, [usdz]]);
  assert.deepEqual(r.json.inspected.map((i) => [i.file, i.ok]), [[usdz, false]]);
  assert.match(r.json.inspected[0].errors[0], /usdchecker/);
});

test('mis 3d blender: a failed run whose script removed --out keeps the JSON with no outputs and Blender\'s stdout and stderr unchanged (exit 1)', () => {
  const h = fakeHome(); fakeBlender(h);
  const repo = makeRepo({ 'tools/rm.py': py({ stdout: LOG, stderr: TRACE, rmOut: true, exit: 1 }) });
  const r = blender(repo, h, 'tools/rm.py', '--out', 'out');
  assert.equal(r.code, 1, r.err);
  assert.deepEqual(r.json, { ok: false, reason: 'Blender exited with 1', exitCode: 1, outputs: [], inspected: [], stdout: LOG, stderr: TRACE });
});

test('mis 3d blender: an exit-0 run that leaves a .gltf whose buffers is an object keeps the JSON: that output fails inspect (exit 1)', () => {
  const h = fakeHome(); fakeBlender(h);
  const repo = makeRepo({ 'tools/shape.py': py({ stdout: LOG, write: { 'scene.gltf': b64(Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: {} }))) } }) });
  const r = blender(repo, h, 'tools/shape.py', '--out', 'out'), gltf = join(repo, 'out', 'scene.gltf');
  assert.equal(r.code, 1, r.err);
  assert.deepEqual([r.json?.reason, r.json?.stdout, r.json?.outputs, r.json?.inspected.map((i) => [i.file, i.ok])], ['an output failed mis 3d inspect', LOG, [gltf], [[gltf, false]]]);
});
