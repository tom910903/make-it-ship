// G3 (run 20261130-1619-aa53): mis 3d inspect. GLB and glTF files get the structural check and statistics (exit 1 on an error), USD files
// go to usdchecker from PATH (a fake one first on PATH here; without one BLOCKED), other kinds are unsupported, and subcommands are own keys.
// The GLB builder repeats the unit test's on purpose (importing a .test.mjs registers its tests again); every file is made in a temp dir.
// G39 (run 20261207-1645-6974): inspect also runs the vendored Khronos glTF-Validator in a child process, so the models built here are
// valid for it too (POSITION min and max, declared extensions, a complete PNG); its error fails inspect, its other findings do not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { mis, fakeHome, git, makeRepo, write, MIS } from '../helpers.mjs';
import { ownedByOther } from '../../scripts/lib/commands-3d.mjs';
import { encodePng } from '../../scripts/lib/png.mjs';

const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
const pad = (b, fill) => Buffer.concat([b, Buffer.alloc(-b.length & 3, fill)]);
function glb(json, bin) {
  const body = Buffer.concat([chunk(0x4e4f534a, pad(Buffer.from(JSON.stringify(json)), 0x20)), chunk(0x004e4942, pad(bin, 0))]), h = Buffer.alloc(12);
  h.write('glTF'); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([h, body]);
}
const POS = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
// G39: the glTF-Validator wants a POSITION accessor's min and max (MESH_PRIMITIVE_POSITION_ACCESSOR_WITHOUT_BOUNDS is an error)
const tri = () => ({ asset: { version: '2.0' }, buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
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
    j.extensionsUsed = ['EXT_meshopt_compression']; // G39: else the validator's UNDECLARED_EXTENSION error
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
  // G39: a whole PNG of 3 x 2, since the validator reads the image (a signature and IHDR alone is its IMAGE_UNEXPECTED_EOS error)
  const png = encodePng({ width: 3, height: 2, data: new Uint8Array(3 * 2 * 4) }), bin = Buffer.concat([POS, png]);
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

// G39 (run 20261207-1645-6974): Before, inspect ran only the structural check, whose note said a file that passes can still be invalid; now
// the vendored Khronos glTF-Validator also checks each GLB and glTF file, in a child process: its counts and messages (code, severity,
// pointer; errors first) are the JSON's validator, an Error-severity message makes ok false (exit 1), and warnings, infos and hints never do.
const issue = (code, severity, pointer) => ({ code, severity, pointer }), POSITION = '/meshes/0/primitives/0/attributes/POSITION';
const UNUSED = issue('UNUSED_OBJECT', 2, '/meshes/0'), TARGET = issue('BUFFER_VIEW_TARGET_MISSING', 3, POSITION); // no node uses the mesh; no bufferView target
test('G39 mis 3d inspect: a valid GLB passes with zero validator errors, its counts and messages in validator; a GLB whose POSITION accessor has no min and max passes the structural check but fails with the validator\'s code (exit 1); a model with only a validator warning passes', () => {
  const h = fakeHome(), dir = tmp(), run = (f) => mis(dir, ['3d', 'inspect', f], { env: h.env });
  writeFileSync(join(dir, 'valid.glb'), glb(tri(), POS));
  writeFileSync(join(dir, 'unbounded.glb'), glb(edit((j) => { delete j.accessors[0].min; delete j.accessors[0].max; }), POS));
  writeFileSync(join(dir, 'lines.glb'), glb(edit((j) => { j.meshes[0].primitives[0].mode = 1; }), POS)); // 3 vertices make no lines: a warning
  const valid = run('valid.glb');
  assert.deepEqual([valid.code, valid.json?.ok, valid.json?.errors, valid.json?.validator], [0, true, [], { errors: 0, warnings: 0, infos: 1, hints: 1, truncated: false, messages: [UNUSED, TARGET] }], valid.err);
  assert.match(valid.json.note, /structural check[\s\S]*Khronos glTF-Validator 2\.0\.0-dev\.3\.10/);
  const unbounded = run('unbounded.glb');
  assert.deepEqual([unbounded.code, unbounded.json?.ok, unbounded.json?.errors, unbounded.json?.validator], [1, false, [], { errors: 1, warnings: 0, infos: 1, hints: 1, truncated: false,
    messages: [issue('MESH_PRIMITIVE_POSITION_ACCESSOR_WITHOUT_BOUNDS', 0, POSITION), UNUSED, TARGET] }], unbounded.err);
  const lines = run('lines.glb');
  assert.deepEqual([lines.code, lines.json?.ok, lines.json?.validator], [0, true, { errors: 0, warnings: 1, infos: 1, hints: 1, truncated: false,
    messages: [issue('MESH_PRIMITIVE_INCOMPATIBLE_MODE', 1, '/meshes/0/primitives/0'), UNUSED, TARGET] }], lines.err);
});

test('G39 mis 3d inspect: for a .gltf the validator reads a relative uri (../ too) as the structural check does, and never a uri with another scheme or an absolute path: that one is its IO_ERROR (exit 1), while the structural check lists it in notRead', () => {
  const h = fakeHome(), dir = tmp(), run = (f) => mis(dir, ['3d', 'inspect', f], { env: h.env }), bin = join(dir, 'bin', 'tri.bin');
  mkdirSync(join(dir, 'bin')); mkdirSync(join(dir, 'scene'));
  writeFileSync(bin, POS); writeFileSync(join(dir, 'bin', 'tri data.bin'), POS); // had the absolute or file: uri been read, it would pass
  const scene = (name, uri) => writeFileSync(join(dir, 'scene', name), JSON.stringify(edit((j) => { j.buffers[0].uri = uri; })));
  scene('up.gltf', '../bin/tri%20data.bin'); scene('abs.gltf', bin); scene('file.gltf', `file://${bin}`); scene('https.gltf', 'https://example.invalid/tri.bin');
  const up = run('scene/up.gltf');
  assert.deepEqual([up.code, up.json?.ok, up.json?.notRead, up.json?.validator?.errors], [0, true, [], 0], up.err);
  for (const [f, uri] of [['abs.gltf', bin], ['file.gltf', `file://${bin}`], ['https.gltf', 'https://example.invalid/tri.bin']]) {
    const r = run(`scene/${f}`);
    assert.deepEqual([r.code, r.json?.ok, r.json?.errors, r.json?.notRead, r.json?.validator?.errors], [1, false, [], [uri], 1], `${f}: ${r.err}`);
    assert.deepEqual(r.json.validator.messages.filter((m) => m.severity === 0), [issue('IO_ERROR', 0, '/buffers/0/uri')], f);
  }
});

// G39, interview item Q22: the validator's own maxIssues stops at that many issues and leaves an Error found after them uncounted, so the
// child runs it without one: the counts are exact, and it prints at most 100 messages, errors first (truncated true when there were
// more), each pointer cut at 1,000 characters, so the output fits the maxBuffer of commands-3d.mjs
test('G39 mis 3d inspect: a GLB with over 130 issues before its one error counts them all and fails on it; the 100 messages printed start with that error (truncated true), and a pointer is cut at 1,000 characters', () => {
  const h = fakeHome(), dir = tmp(), long = 'x'.repeat(2000);
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 3, 0, 0, 0, 2]), bin = Buffer.concat([POS, png]); // cut short: IMAGE_UNEXPECTED_EOS
  writeFileSync(join(dir, 'many.glb'), glb(edit((j) => {
    j.buffers[0].byteLength = bin.length;
    j.bufferViews.push({ buffer: 0, byteOffset: 36, byteLength: png.length });
    j.images = [{ bufferView: 1, mimeType: 'image/png' }];
    for (let k = 0; k < 130; k++) j.accessors.push({ ...j.accessors[0] }); // each unused: UNUSED_OBJECT, information
    j[long] = 1; // UNEXPECTED_PROPERTY, a warning whose pointer holds the name
  }), bin));
  const r = mis(dir, ['3d', 'inspect', 'many.glb'], { env: h.env }), v = r.json?.validator;
  assert.deepEqual([r.code, r.json?.ok, r.json?.errors, v?.errors, v?.truncated, v?.messages.length, v?.messages[0]], [1, false, [], 1, true, 100, issue('IMAGE_UNEXPECTED_EOS', 0, '/images/0')], r.err);
  assert.ok(v.errors + v.warnings + v.infos + v.hints > 130, `every issue counted: ${JSON.stringify({ ...v, messages: undefined })}`);
  assert.equal(v.messages.find((m) => m.code === 'UNEXPECTED_PROPERTY')?.pointer, `/${'x'.repeat(999)}…`);
});

// G39: a validator that hangs, crashes or prints no report fails inspect with that reason, so a model is never passed unchecked; the
// tests reach these through the test-only overrides of the child script and its timeout
test('G39 mis 3d inspect: a validator that times out, exits non-zero or prints no report makes ok false with that reason (exit 1), the structural check still in the JSON', () => {
  const h = fakeHome(), dir = tmp(), script = (name, text) => { writeFileSync(join(dir, name), text); return join(dir, name); };
  writeFileSync(join(dir, 'valid.glb'), glb(tri(), POS));
  const hang = script('hang.mjs', 'setInterval(() => {}, 1000);\n'), crash = script('crash.mjs', "process.stderr.write('validator broke\\nat line 2\\n'); process.exit(3);\n");
  const junk = script('junk.mjs', "process.stdout.write('not json');\n");
  for (const [child, ms, reason] of [[hang, '500', 'timed out after 0.5 s'], [crash, '', 'exited with 3: validator broke'], [junk, '', 'printed no report']]) {
    const r = mis(dir, ['3d', 'inspect', 'valid.glb'], { env: { ...h.env, MIS_GLTF_VALIDATOR_SCRIPT: child, MIS_GLTF_VALIDATOR_TIMEOUT_MS: ms } });
    assert.deepEqual([r.code, r.json?.ok, r.json?.errors, r.json?.triangles, r.json?.validator], [1, false, [], 1, { reason }], `${reason}: ${r.err}`);
  }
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

// G4 (run 20261202-1705-e7f4): a fake usdchecker first on PATH records each argv (JSON lines) and fails a file whose name starts with bad.
function fakeUsd(h) {
  const log = join(h.home, 'usdchecker.log');
  writeFileSync(join(h.bin, 'usdchecker'), `#!${process.execPath}
require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');
if (require('path').basename(process.argv.at(-1)).startsWith('bad')) { console.log('Error: (usdUtilsValidators:FileExtensionValidator.UnsupportedFileExtensionInPackage) notes.txt'); console.log('Failed!'); process.exit(1); }
console.log('Success!');
`, { mode: 0o755 });
  return () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
}

test('mis 3d inspect --arkit, before or after the file, runs usdchecker --arkit <absolute file> (without it the argv is the file alone); a glTF file with --arkit is refused (exit 1); the usage names ar and --arkit', () => {
  const h = fakeHome(), dir = tmp(), calls = fakeUsd(h), run = (...a) => mis(dir, ['3d', 'inspect', ...a], { env: h.env }), at = (f) => join(dir, f);
  for (const f of ['scene.usdz', 'bad.usdz', 'cube.usda']) writeFileSync(at(f), 'read by usdchecker only');
  writeFileSync(at('Lamp.glb'), glb(tri(), POS));
  const before = run('--arkit', 'scene.usdz'), after = run('scene.usdz', '--arkit');
  assert.deepEqual([before.code, before.json], [0, { file: at('scene.usdz'), tool: 'usdchecker', ok: true, exitCode: 0, output: 'Success!' }], before.err);
  assert.deepEqual([after.code, after.json], [before.code, before.json], after.err);
  const bad = run('--arkit', 'bad.usdz');
  assert.deepEqual([bad.code, bad.json?.ok, bad.json?.exitCode], [1, false, 1], bad.err);
  assert.equal(run('cube.usda', '--arkit').code, 0);
  assert.equal(run('scene.usdz').code, 0);
  assert.deepEqual(calls(), [['--arkit', at('scene.usdz')], ['--arkit', at('scene.usdz')], ['--arkit', at('bad.usdz')], ['--arkit', at('cube.usda')], [at('scene.usdz')]]);
  for (const a of [['--arkit', 'Lamp.glb'], ['Lamp.glb', '--arkit']]) {
    const r = run(...a);
    assert.equal(r.code, 1, a.join(' '));
    assert.match(r.err, /^mis 3d: --arkit is for USD files \(usdchecker --arkit\); Lamp\.glb is a glTF file/, a.join(' '));
  }
  assert.equal(calls().length, 5, 'usdchecker never ran for the glTF file');
  assert.ok(mis(dir, ['3d', 'nosuch'], { env: h.env }).err.includes('usage: mis 3d inspect <file> [--arkit] | ar [<path>…] | assets | blender '));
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
const CUBE = '#usda 1.0\n(\n    defaultPrim = "Root"\n    metersPerUnit = 1\n    upAxis = "Y"\n)\n\ndef Xform "Root" (\n    kind = "component"\n)\n{\n    def Cube "Box"\n    {\n        double size = 0.2\n    }\n}\n';
test('mis 3d inspect with the real /usr/bin/usdchecker: a USDZ built here with usdzip passes, a junk one fails', { skip: !REAL && 'no /usr/bin/usdchecker and usdzip (macOS has them)' }, () => {
  const h = fakeHome(), dir = tmp(), env = { ...h.env, PATH: '/usr/bin:/bin' };
  writeFileSync(join(dir, 'cube.usda'), CUBE);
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

// G4 (run 20261202-1705-e7f4): the gap the goal closes. PATH holds only git and /usr/bin and /bin.
test('mis 3d inspect --arkit and mis 3d ar with the real /usr/bin/usdchecker: a USDZ holding notes.txt passes without --arkit and fails with it; one holding only its usda passes both', { skip: !REAL && 'no /usr/bin/usdchecker and usdzip (macOS has them)' }, () => {
  const h = fakeHome(), env = { ...h.env, PATH: `${gitOnly()}:/usr/bin:/bin` };
  const repo = makeRepo({ 'cube.usda': CUBE, 'notes.txt': 'not a USD file\n', 'index.html': '<a rel="ar" href="models/cube.usdz"><img src="c.jpg"></a>\n<a rel="ar" href="models/withtxt.usdz"><img src="w.jpg"></a>\n' });
  mkdirSync(join(repo, 'models'));
  for (const [out, ...files] of [['models/cube.usdz', 'cube.usda'], ['models/withtxt.usdz', 'cube.usda', 'notes.txt']]) {
    const z = spawnSync('/usr/bin/usdzip', [out, ...files], { cwd: repo, encoding: 'utf8' });
    assert.equal(z.status, 0, z.stderr);
  }
  const inspect = (...a) => mis(repo, ['3d', 'inspect', ...a], { env });
  const plain = inspect('models/withtxt.usdz'), arkit = inspect('--arkit', 'models/withtxt.usdz'), cube = inspect('models/cube.usdz', '--arkit');
  assert.deepEqual([plain.code, plain.json?.ok], [0, true], plain.err + plain.out);
  assert.deepEqual([arkit.code, arkit.json?.ok, arkit.json?.exitCode], [1, false, 1], arkit.err);
  assert.match(arkit.json.output, /FileExtensionValidator\.UnsupportedFileExtensionInPackage[\s\S]*Failed!/);
  assert.deepEqual([cube.code, cube.json?.ok], [0, true], cube.err + cube.out);
  const r = mis(repo, ['3d', 'ar'], { env });
  assert.equal(r.code, 1, r.err);
  assert.deepEqual(r.json.entries.map((e) => e.links.map((l) => [l.match, l.result.split(':')[0]])), [[['models/cube.usdz', 'passed']], [['models/withtxt.usdz', 'failed']]]);
  assert.match(r.json.entries[1].links[0].result, /^failed: [\s\S]*UnsupportedFileExtensionInPackage/);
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

/** run L r4 §2 (c) (run 20261203-2004-2df0): .git/config's core.fsmonitor names a hook that appends to a marker file and prints nothing;
 *  git runs it when it reads the index, so a plain git status (the control) writes the marker. Returns the marker's path, removed again. */
function fsmonitorHook(dir) {
  const d = mkdtempSync(join(tmpdir(), 'mis-fsmonitor-')), hook = join(d, 'hook'), ran = join(d, 'ran');
  writeFileSync(hook, `#!/bin/sh\necho "$@" >> '${ran}'\n`, { mode: 0o755 });
  git(dir, 'config', 'core.fsmonitor', hook);
  spawnSync('git', ['status'], { cwd: dir });
  assert.ok(existsSync(ran), 'the control: a plain git status runs the hook');
  rmSync(ran);
  return ran;
}
// mis 3d's git ls-files (gitFiles, for assets and ar) passes -c core.fsmonitor= (the empty value): an agent-written hook never runs under it
test('mis 3d assets runs no core.fsmonitor hook from .git/config (a plain git status does), and still lists the file', () => {
  const h = fakeHome(), dir = makeRepo({ 'assets/lamp.glb': 'x' }), ran = fsmonitorHook(dir), r = assets(dir, h);
  assert.deepEqual([r.code, r.json, existsSync(ran)], [1, { ...passing, ok: false, unrecorded: ['assets/lamp.glb'] }, false]);
});

// G3 (run 20261130-1619-aa53): mis 3d blender. The blender is a fake, a node script first on PATH (never a real Blender): it records its
// argv and does what its script asks (JSON here): print stdout and stderr, start a child that sleeps (both pids to a file), wait, then
// write files under --out (base64, with a given mtime if asked), remove --out if asked, and exit with a code, or end by a signal if
// asked (N7). Repositories and outputs are temp ones; the no-Blender PATH holds only git.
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
  if (s.signal) process.kill(process.pid, s.signal);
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

// G39 (run 20261207-1645-6974): blender judges an output by inspect's ok, so an error only the glTF-Validator finds fails the run
test('mis 3d blender: an output only the glTF-Validator fails (a POSITION accessor without min and max) is an output that failed mis 3d inspect (exit 1)', () => {
  const h = fakeHome(); fakeBlender(h);
  const repo = makeRepo({ 'tools/lamp.py': py({ write: { 'lamp.glb': b64(glb(edit((j) => { delete j.accessors[0].min; delete j.accessors[0].max; }), POS)) } }) });
  const r = blender(repo, h, 'tools/lamp.py', '--out', 'out');
  assert.deepEqual([r.code, r.json?.reason, r.json?.inspected.map((i) => [i.ok, i.errors, i.validator?.errors])], [1, 'an output failed mis 3d inspect', [[false, [], 1]]], r.err);
});

// X5 (run 20261207-1645-6974): Before, an error listing --out after the run was swallowed (no outputs, so "nothing new or changed"); now
// it is the reason, after a timeout, a start failure and a non-zero exit, which come first as before
test('mis 3d blender: an exit-0 run whose script removed --out reports the error listing --out (exit 1)', () => {
  const h = fakeHome(); fakeBlender(h);
  const repo = makeRepo({ 'tools/rm.py': py({ stdout: LOG, rmOut: true }) }), out = join(repo, 'out');
  const r = blender(repo, h, 'tools/rm.py', '--out', 'out');
  assert.deepEqual([r.code, r.json], [1, { ok: false, reason: `could not list the outputs: ENOENT: no such file or directory, scandir '${out}'`, exitCode: 0, outputs: [], inspected: [], stdout: LOG, stderr: '' }], r.err);
});

// G5 (run 20261203-1246-c1a3): mis 3d godot. The godot is a stub, a node script first on PATH, never a real Godot: it records its argv
// and does what a JSON file asks, the one --script names (res:// under --path) in test mode, --scene's in movie mode or movie.json in the
// project without one: print stdout and stderr (and its cwd if asked), start a child that sleeps (both pids to a file), wait, then write
// that many frames (frame00000000.png on, any bytes) and frame.wav, and any other files, next to --write-movie's path, remove that
// folder if asked (X5), and exit with a code, or end by a signal if asked (N7). Repositories and outputs are temp ones; the no-Godot PATH
// holds only git.
const gd = py; // a stub script or scene is JSON, as fakeBlender's .py files are
function fakeGodot(h) {
  const log = join(h.home, 'godot.log');
  writeFileSync(join(h.bin, 'godot'), `#!${process.execPath}
const fs = require('fs'), { dirname, join } = require('path'), a = process.argv.slice(2), at = (o) => (a.includes(o) ? a[a.indexOf(o) + 1] : undefined);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const s = JSON.parse(fs.readFileSync(join(at('--path'), (at('--script') ?? at('--scene') ?? 'res://movie.json').slice('res://'.length)), 'utf8')), movie = at('--write-movie');
process.stdout.write((s.stdout ?? '') + (s.cwd ? 'cwd ' + process.cwd() + '\\n' : '')); process.stderr.write(s.stderr ?? '');
if (s.pids) fs.writeFileSync(s.pids, process.pid + ' ' + require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' }).pid);
setTimeout(() => {
  for (let i = 0; i < (s.frames ?? 0); i++) fs.writeFileSync(movie.replace(/\\.png$/, String(i).padStart(8, '0') + '.png'), 'png');
  if (s.frames) fs.writeFileSync(movie.replace(/\\.png$/, '.wav'), 'wav');
  for (const [f, c] of Object.entries(s.write ?? {})) fs.writeFileSync(join(dirname(movie), f), c);
  if (s.rmOut) fs.rmSync(dirname(movie), { recursive: true, force: true });
  if (s.signal) process.kill(process.pid, s.signal);
  process.exitCode = s.exit ?? 0;
}, s.wait ?? 0);
`, { mode: 0o755 });
  return () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
}
const godot = (cwd, h, ...a) => mis(cwd, ['3d', 'godot', ...a], { env: h.env });

test('mis 3d godot test, run from a subdirectory, resolves <project> and --script from there and runs godot --headless --path <real project> --script res://<script in it> -- <args> in that directory; exit 0 is ok with godot\'s stdout and stderr, and without --timeout a 1.5 s run is not cut off (the 600 s default; a --timeout after -- is the script\'s)', () => {
  const h = fakeHome(), calls = fakeGodot(h), stdout = 'GODOT TESTS PASSED\n';
  const repo = makeRepo({ 'game/project.godot': '', 'game/tests/test_rules.gd': gd({ stdout, stderr: 'WARNING: stub\n', cwd: true, wait: 1500 }), 'tools/README.md': 'x' });
  const r = godot(join(repo, 'tools'), h, 'test', '../game', '--script', '../game/tests/test_rules.gd', '--', '--level=2', 'a b', '--timeout', '1');
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(calls(), [['--headless', '--path', join(repo, 'game'), '--script', 'res://tests/test_rules.gd', '--', '--level=2', 'a b', '--timeout', '1']]);
  assert.deepEqual(r.json, { ok: true, reason: null, exitCode: 0, stdout: `${stdout}cwd ${join(repo, 'tools')}\n`, stderr: 'WARNING: stub\n' });
});

test('mis 3d godot test: a project at the repository root runs (--path <root>); a project and script named through a symlinked path to the repository, or spelled in another case on a case-insensitive volume, run as their native real paths', () => {
  const h = fakeHome(), calls = fakeGodot(h), root = makeRepo({ 'project.godot': '', 'tests/t.gd': gd({}) }), link = join(tmp(), 'repo');
  symlinkSync(root, link);
  for (const [project, script] of [['.', 'tests/t.gd'], [link, join(link, 'tests', 't.gd')]]) {
    const r = godot(root, h, 'test', project, '--script', script);
    assert.equal(r.code, 0, `${project}: ${r.err}${r.out}`);
  }
  const atRoot = ['--headless', '--path', root, '--script', 'res://tests/t.gd'];
  assert.deepEqual(calls(), [atRoot, atRoot]);
  // critic m1: realpathSync keeps the typed case (Game/…), so the script seemed outside the project and its res:// path had the wrong case
  const repo = makeRepo({ 'game/project.godot': '', 'game/tests/t.gd': gd({}) }), caseless = existsSync(join(repo, 'GAME'));
  const r = godot(repo, h, 'test', 'Game', '--script', 'GAME/Tests/T.gd');
  if (!caseless) { assert.equal(r.code, 1); assert.match(r.err, /^mis 3d: no such directory: Game/); return; } // no Game/ on disk there
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(calls().at(-1), ['--headless', '--path', join(repo, 'game'), '--script', 'res://tests/t.gd']);
});

test('mis 3d godot movie runs godot --path <real project> --write-movie <absolute out>/frame.png --quit-after <n> [--scene res://<scene>] [-- <args>], never --headless, with --frames 60 by default; its outputs are the new or changed files under --out (sorted), and a new .png makes it ok', () => {
  const h = fakeHome(), calls = fakeGodot(h), out = tmp(), at = (f) => join(out, f); // outside the repository: mis 3d assets would count frame.wav
  const repo = makeRepo({ 'game/project.godot': '', 'game/movie.json': gd({ frames: 2 }), 'game/scenes/menu.tscn': gd({ frames: 3, stdout: 'menu\n' }) });
  writeFileSync(at('old.png'), 'from an earlier run');
  const main = godot(repo, h, 'movie', 'game', '--out', out);
  assert.equal(main.code, 0, main.err + main.out);
  assert.deepEqual(main.json, { ok: true, reason: null, exitCode: 0, outputs: ['frame.wav', 'frame00000000.png', 'frame00000001.png'].map(at), stdout: '', stderr: '' });
  const menu = godot(repo, h, 'movie', 'game', '--out', 'shots', '--scene', 'game/scenes/menu.tscn', '--frames', '3', '--timeout', '30', '--', '--reduced-motion'), shot = (f) => join(repo, 'shots', f);
  assert.equal(menu.code, 0, menu.err + menu.out);
  assert.deepEqual(menu.json, { ok: true, reason: null, exitCode: 0, outputs: ['frame.wav', 'frame00000000.png', 'frame00000001.png', 'frame00000002.png'].map(shot), stdout: 'menu\n', stderr: '' });
  assert.deepEqual(calls(), [['--path', join(repo, 'game'), '--write-movie', at('frame.png'), '--quit-after', '60'],
    ['--path', join(repo, 'game'), '--write-movie', shot('frame.png'), '--quit-after', '3', '--scene', 'res://scenes/menu.tscn', '--', '--reduced-motion']]);
});

test('mis 3d godot: a non-zero exit (stdout and stderr as they came, a movie\'s outputs too), a movie whose new or changed files hold no .png, and a timeout (which ends the stub and its child) are ok: false with the reason (exit 1)', () => {
  const h = fakeHome(); fakeGodot(h);
  const stdout = 'Godot Engine v4.7.2.stable (stub)\n', stderr = 'SCRIPT ERROR: Parse Error: 실패 é\n   at: GDScript::reload (res://tests/bad.gd:3)\n', pids = join(h.home, 'pids');
  const repo = makeRepo({ 'game/project.godot': '', 'game/tests/bad.gd': gd({ stdout, stderr, exit: 1 }), 'game/tests/slow.gd': gd({ stdout: 'started\n', pids, wait: 30000 }),
    'game/movie.json': gd({ frames: 1, stdout, stderr, exit: 1 }), 'game/wav.tscn': gd({ write: { 'frame.wav': 'wave' } }) });
  const bad = godot(repo, h, 'test', 'game', '--script', 'game/tests/bad.gd');
  assert.deepEqual([bad.code, bad.json], [1, { ok: false, reason: 'Godot exited with 1', exitCode: 1, stdout, stderr }], bad.err);
  const out = tmp(), at = (f) => join(out, f), movie = godot(repo, h, 'movie', 'game', '--out', out);
  assert.deepEqual([movie.code, movie.json], [1, { ok: false, reason: 'Godot exited with 1', exitCode: 1, outputs: [at('frame.wav'), at('frame00000000.png')], stdout, stderr }], movie.err);
  // the frame of the run before is untouched, so a run that rewrites only frame.wav has no new or changed .png
  const wav = godot(repo, h, 'movie', 'game', '--out', out, '--scene', 'game/wav.tscn');
  assert.deepEqual([wav.code, wav.json], [1, { ok: false, reason: `no new or changed .png under ${out}`, exitCode: 0, outputs: [at('frame.wav')], stdout: '', stderr: '' }], wav.err);
  const slow = godot(repo, h, 'test', 'game', '--script', 'game/tests/slow.gd', '--timeout', '1');
  assert.deepEqual([slow.code, slow.json], [1, { ok: false, reason: 'timed out after 1 s', exitCode: null, stdout: 'started\n', stderr: '' }], slow.err);
  const alive = readFileSync(pids, 'utf8').split(' ').map(Number).filter((pid) => {
    for (let i = 0; i < 30; i++) { try { process.kill(pid, 0); } catch { return false; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
    return true;
  });
  for (const pid of alive) process.kill(pid, 'SIGKILL');
  assert.deepEqual(alive, [], 'the stub and its child were ended');
});

// X5 (run 20261207-1645-6974): as blender's, an error listing --out after an exit-0 run is the reason, no longer "no new or changed .png"
test('mis 3d godot movie: an exit-0 run whose game removed --out reports the error listing --out (exit 1)', () => {
  const h = fakeHome(); fakeGodot(h);
  const repo = makeRepo({ 'game/project.godot': '', 'game/movie.json': gd({ frames: 1, rmOut: true }) }), out = join(tmp(), 'frames');
  const r = godot(repo, h, 'movie', 'game', '--out', out);
  assert.deepEqual([r.code, r.json], [1, { ok: false, reason: `could not list the outputs: ENOENT: no such file or directory, scandir '${out}'`, exitCode: 0, outputs: [], stdout: '', stderr: '' }], r.err);
});

// N7 (run 20261211-1105-e734): Before, no test ended blender or godot by a signal; now the fakes' signal option ends each by one after
// its work, and each command reports that signal as the exit, with exitCode null and the files written before still collected
test('N7 mis 3d blender, godot test and godot movie: a run ended by a signal is ok: false with "exited with <signal>" and exitCode null (exit 1), what it wrote before still in outputs', () => {
  const h = fakeHome(); fakeBlender(h); fakeGodot(h);
  const repo = makeRepo({ 'tools/lamp.py': py({ stdout: LOG, write: { 'lamp.glb': b64(glb(tri(), POS)) }, signal: 'SIGKILL' }), 'game/project.godot': '',
    'game/tests/t.gd': gd({ stdout: 'started\n', signal: 'SIGTERM' }), 'game/movie.json': gd({ frames: 1, signal: 'SIGKILL' }) });
  const lamp = join(repo, 'out', 'lamp.glb'), b = blender(repo, h, 'tools/lamp.py', '--out', 'out');
  assert.deepEqual([b.code, { ...b.json, inspected: b.json?.inspected.map((i) => [i.file, i.ok]) }],
    [1, { ok: false, reason: 'Blender exited with SIGKILL', exitCode: null, outputs: [lamp], inspected: [[lamp, true]], stdout: LOG, stderr: '' }], b.err);
  const t = godot(repo, h, 'test', 'game', '--script', 'game/tests/t.gd');
  assert.deepEqual([t.code, t.json], [1, { ok: false, reason: 'Godot exited with SIGTERM', exitCode: null, stdout: 'started\n', stderr: '' }], t.err);
  const out = tmp(), at = (f) => join(out, f), m = godot(repo, h, 'movie', 'game', '--out', out);
  assert.deepEqual([m.code, m.json], [1, { ok: false, reason: 'Godot exited with SIGKILL', exitCode: null, outputs: [at('frame.wav'), at('frame00000000.png')], stdout: '', stderr: '' }], m.err);
});

// N1 (run 20261207-1645-6974): Before, an existing --out was used whoever owned it, so on a shared /tmp the links another account left in
// a folder it made there were followed when Blender or Godot wrote into it; now an --out another user owns is refused before either runs.
// The owner check reads the stat of --out without following a link (lstat); its unit test stubs that stat, and a small folder root owns
// stands for another user's in the command test (as root it would be the user's own).
test('N1 ownedByOther: a stubbed stat with another uid belongs to another user; the own uid, no stat (no --out yet) and no process.getuid (Windows) do not', () => {
  assert.deepEqual([ownedByOther({ uid: 501 }, 502), ownedByOther({ uid: 502 }, 502), ownedByOther(undefined, 502)], [true, false, false]);
  const me = process.getuid?.() ?? 0, getuid = process.getuid;
  assert.deepEqual([ownedByOther({ uid: me + 1 }), ownedByOther({ uid: me })], [true, false], 'the uid defaults to the process\'s');
  process.getuid = undefined;
  try { assert.equal(ownedByOther({ uid: me + 1 }), false); } finally { process.getuid = getuid; }
});

const ROOT_OWNED = ['/var/empty', '/srv', '/mnt'].find((d) => { try { const s = lstatSync(d); return s.isDirectory() && s.uid === 0; } catch { return false; } });
test('N1 mis 3d blender and mis 3d godot movie refuse an existing --out another user owns (a small folder root owns) before they run', { skip: (process.getuid?.() === 0 && 'root owns it') || (!ROOT_OWNED && 'no /var/empty, /srv or /mnt owned by root') }, () => {
  const h = fakeHome(), blenderCalls = fakeBlender(h), godotCalls = fakeGodot(h), repo = makeRepo({ 'tools/lamp.py': py({}), 'game/project.godot': '' });
  for (const a of [['blender', 'tools/lamp.py', '--out', ROOT_OWNED], ['godot', 'movie', 'game', '--out', ROOT_OWNED]]) {
    const r = mis(repo, ['3d', ...a], { env: h.env });
    assert.equal(r.code, 1, a.join(' '));
    assert.match(r.err, new RegExp(`^mis 3d: --out ${ROOT_OWNED} is owned by another user \\(uid 0\\)`), a.join(' '));
  }
  assert.deepEqual([blenderCalls(), godotCalls()], [[], []], 'neither ran');
});

test('mis 3d godot refuses before godot runs, making nothing under --out (exit 1): a project outside the repository (a sibling folder named like it and a link in it to a project outside too) or without a project.godot regular file, and a --script or --scene outside the project (a link in it to a file elsewhere in the repository too), not a file, a dangling link, a res:// path or a path typed from the project instead of the caller\'s directory', () => {
  const h = fakeHome(), calls = fakeGodot(h), outside = tmp();
  write(outside, { 'project.godot': '', 't.gd': gd({}) });
  const repo = makeRepo({ 'game/project.godot': '', 'game/tests/t.gd': gd({}), 'game/scenes/menu.tscn': gd({}), 'tools/t.gd': gd({}), 'tools/menu.tscn': gd({}),
    'empty/README.md': 'x', 'folder/project.godot/x': 'x', 'linkp/t.gd': gd({}) }), sibling = `${repo}-x`; // the repository's path + "-x": inside only by string prefix
  write(sibling, { 'project.godot': '', 't.gd': gd({}) });
  symlinkSync(outside, join(repo, 'linked'));
  symlinkSync(join(repo, 'game', 'project.godot'), join(repo, 'linkp', 'project.godot'));
  symlinkSync(join(repo, 'tools', 't.gd'), join(repo, 'game', 'tests', 'elsewhere.gd'));
  symlinkSync(join(repo, 'tools', 'menu.tscn'), join(repo, 'game', 'scenes', 'elsewhere.tscn'));
  symlinkSync(join(repo, 'game', 'tests', 'gone.orig.gd'), join(repo, 'game', 'tests', 'gone.gd'));
  symlinkSync(join(repo, 'game', 'scenes', 'gone.orig.tscn'), join(repo, 'game', 'scenes', 'gone.tscn'));
  const movie = (project, ...a) => ['movie', project, '--out', 'out', ...a], test1 = (script) => ['test', 'game', '--script', script];
  const noProject = (p) => new RegExp(`^mis 3d: ${p.replaceAll('.', '\\.')} is not a Godot project: it holds no project\\.godot that is a regular file`);
  for (const [a, error] of [
    [movie(outside), /^mis 3d: \/.* resolves outside the repository \(.*\); mis 3d godot runs only projects inside it/], [movie(sibling), /^mis 3d: .*-x resolves outside the repository/],
    [movie('linked'), /^mis 3d: linked resolves outside the repository/], [movie('nowhere'), /^mis 3d: no such directory: nowhere/],
    [movie('empty'), noProject('empty')], [movie('folder'), noProject('folder')], [movie('linkp'), noProject('linkp')], [movie('tools/t.gd'), noProject('tools/t.gd')],
    [test1(join(outside, 't.gd')), /^mis 3d: --script \/.*t\.gd resolves outside the project game \(/], [test1('tools/t.gd'), /^mis 3d: --script tools\/t\.gd resolves outside the project game \(/],
    [test1('game/tests/elsewhere.gd'), /^mis 3d: --script game\/tests\/elsewhere\.gd resolves outside the project game \(.*\/tools\/t\.gd\); mis 3d godot runs only scripts and scenes inside it/],
    [test1('game/tests'), /^mis 3d: --script game\/tests is not a file/], [test1('game/tests/gone.gd'), /^mis 3d: no such file: game\/tests\/gone\.gd/],
    [test1('res://tests/t.gd'), /^mis 3d: no such file: res:\/\/tests\/t\.gd/], [test1('tests/t.gd'), /^mis 3d: no such file: tests\/t\.gd/],
    [movie('game', '--scene', 'tools/menu.tscn'), /^mis 3d: --scene tools\/menu\.tscn resolves outside the project game \(/],
    [movie('game', '--scene', 'game/scenes/elsewhere.tscn'), /^mis 3d: --scene game\/scenes\/elsewhere\.tscn resolves outside the project game \(/],
    [movie('game', '--scene', 'game/scenes'), /^mis 3d: --scene game\/scenes is not a file/], [movie('game', '--scene', 'game/scenes/gone.tscn'), /^mis 3d: no such file: game\/scenes\/gone\.tscn/],
  ]) {
    const r = godot(repo, h, ...a);
    assert.equal(r.code, 1, a.join(' '));
    assert.match(r.err, error, a.join(' '));
  }
  assert.deepEqual(calls(), [], 'godot never ran');
  assert.equal(existsSync(join(repo, 'out')), false, 'nothing was made under --out');
});

test('mis 3d godot: an --out that is a file, a --timeout that is not seconds above 0 and a --frames that is not a whole number above 0 are refused before godot runs; a godot that cannot start is reported in the JSON (exit 1)', () => {
  const h = fakeHome(), calls = fakeGodot(h), repo = makeRepo({ 'game/project.godot': '', 'game/t.gd': gd({}), afile: 'x' });
  const test1 = ['test', 'game', '--script', 'game/t.gd'], movie = ['movie', 'game', '--out', 'out'];
  const file = godot(repo, h, 'movie', 'game', '--out', 'afile');
  assert.equal(file.code, 1, file.out);
  assert.match(file.err, /^mis 3d: --out afile is not a directory/);
  for (const t of ['0', '-5', '10m']) for (const a of [test1, movie]) {
    const r = godot(repo, h, ...a, '--timeout', t);
    assert.equal(r.code, 1, `${a[0]} ${t}`);
    assert.match(r.err, /^mis 3d: --timeout takes a number of seconds above 0/, `${a[0]} ${t}`);
  }
  for (const n of ['0', '-1', '2.5', 'ten', '1e21']) {
    const r = godot(repo, h, ...movie, '--frames', n);
    assert.equal(r.code, 1, n);
    assert.match(r.err, /^mis 3d: --frames takes a whole number above 0/, n);
  }
  assert.deepEqual(calls(), [], 'godot never ran');
  assert.equal(existsSync(join(repo, 'out')), false, 'nothing was made under --out');
  chmodSync(join(h.bin, 'godot'), 0o644);
  for (const a of [test1, movie]) {
    const r = godot(repo, h, ...a);
    assert.equal(r.code, 1, r.err);
    assert.match(r.json?.reason ?? r.err, /^could not run .*godot: .*EACCES/, a[0]);
  }
});

// own keys (as mis 3d's subcommands): a mode named like an Object.prototype member is unknown
test('mis 3d godot: no mode, an unknown mode, toString, constructor and __proto__, no project, a second project, test without --script or with a movie option, movie without --out or with --script, and an engine option before -- fail with the usage like mis 3d nosuch; the usage names godot test and movie after blender', () => {
  const h = fakeHome(), calls = fakeGodot(h), repo = makeRepo({ 'game/project.godot': '', 'game/t.gd': gd({}) }), usage = mis(repo, ['3d', 'nosuch'], { env: h.env });
  const script = ['--script', 'game/t.gd'];
  for (const a of [[], ['nosuch', 'game', ...script], ...['toString', 'constructor', '__proto__'].map((m) => [m, 'game', ...script]), ['test', ...script], ['movie', '--out', 'out'],
    ['test', 'game', 'game', ...script], ['test', 'game'], ['movie', 'game'], ['test', 'game', ...script, '--out', 'out'], ['test', 'game', ...script, '--scene', 'game/t.gd'],
    ['test', 'game', ...script, '--frames', '3'], ['movie', 'game', '--out', 'out', ...script], ['test', 'game', ...script, '-d']]) {
    const r = godot(repo, h, ...a);
    assert.deepEqual([r.code, r.out, r.err], [usage.code, usage.out, usage.err], a.join(' '));
  }
  assert.deepEqual(calls(), [], 'godot never ran');
  assert.equal(existsSync(join(repo, 'out')), false, 'nothing was made under --out');
  assert.ok(usage.err.endsWith(' | blender <script.py> --out <dir> [--timeout <s>] [-- <args>] | godot test <project> --script <file> [--timeout <s>] [-- <args>] | godot movie <project> --out <dir> [--scene <file>] [--frames <n>] [--timeout <s>] [-- <args>]\n'), usage.err);
});

test('mis 3d godot: with no godot on PATH (a temp dir holding only a link to git) and no /Applications/Godot.app both modes are BLOCKED with the install suggestion, and --out is not made', { skip: existsSync('/Applications/Godot.app') && '/Applications/Godot.app exists' }, () => {
  const h = fakeHome(), repo = makeRepo({ 'game/project.godot': '', 'game/t.gd': gd({}) }), env = { ...h.env, PATH: gitOnly() };
  for (const a of [['test', 'game', '--script', 'game/t.gd'], ['movie', 'game', '--out', 'out']]) {
    const r = mis(repo, ['3d', 'godot', ...a], { env });
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /^mis 3d: BLOCKED: Godot is not installed/, a[0]);
    for (const s of ['brew install --cask godot', 'godotengine.org', "Claude Code's permissions"]) assert.ok(r.err.includes(s), `${a[0]}: ${s}`);
  }
  assert.equal(existsSync(join(repo, 'out')), false);
});

// as blender's review F2: setTimeout holds at most 2^31-1 ms and fires after 1 ms for more
test('mis 3d godot: a --timeout past what setTimeout holds (3000000 s, Infinity) lets a 300 ms run finish (exit 0) without a TimeoutOverflowWarning', () => {
  const h = fakeHome(); fakeGodot(h);
  const repo = makeRepo({ 'game/project.godot': '', 'game/t.gd': gd({ wait: 300 }) });
  for (const t of ['3000000', 'Infinity']) {
    const r = godot(repo, h, 'test', 'game', '--script', 'game/t.gd', '--timeout', t);
    assert.deepEqual([r.code, r.json?.ok, r.json?.reason], [0, true, null], `${t}: ${r.err}`);
    assert.doesNotMatch(r.err, /TimeoutOverflowWarning/, t);
  }
});

// G4 (run 20261202-1705-e7f4): mis 3d ar. Each repository is a temp one; its models come from this file's GLB builder (CUT is cut short)
// and its USDZ files are a few bytes the fake usdchecker above reads. Nothing is fetched: every https link is listed as not read.
const ar3d = (cwd, h, ...a) => mis(cwd, ['3d', 'ar', ...a], { env: h.env });
const GOOD = glb(tri(), POS), CUT = Buffer.from(GOOD.subarray(0, GOOD.length - 8));
CUT.writeUInt32LE(CUT.length, 8);
/** write() for Buffers too (write() JSON-encodes what is not a string). */
const put = (dir, files) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), c); } };
const unchecked = (attr, value, reason) => `${attr} "${value}" is not read (${reason}), so it is not checked`;
const SERVED = ", outside public/ and static/: served only if the site serves that directory or the build copies it, as Angular's assets are";
const NO_SKIPS = { counts: { 'test file': 0, minified: 0, 'over 1 MB': 0, binary: 0 }, named: [] };

test('mis 3d ar: a plain HTML page with relative links (one with a query string) finds them from its own directory, checks the GLB structurally and the USDZ with usdchecker --arkit <absolute file>, and passes (exit 0)', () => {
  const h = fakeHome(), calls = fakeUsd(h);
  const repo = makeRepo({ 'docs/ar/index.html': '<model-viewer src="models/chair.glb?v=3" ios-src="models/chair.usdz" ar></model-viewer>\n<a rel="ar" href="models/chair.usdz#allowsContentScaling=0"><img src="t.jpg"></a>\n' });
  put(repo, { 'docs/ar/models/chair.glb': GOOD, 'docs/ar/models/chair.usdz': 'usd' });
  const r = ar3d(repo, h), link = (attr, value, path) => ({ attr, value, path, match: `docs/ar/${path}`, result: 'passed' });
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(r.json, { ok: true, entries: [
    { file: 'docs/ar/index.html', line: 1, kind: 'model-viewer', links: [link('src', 'models/chair.glb?v=3', 'models/chair.glb'), link('ios-src', 'models/chair.usdz', 'models/chair.usdz')] },
    { file: 'docs/ar/index.html', line: 2, kind: 'quick-look', links: [link('href', 'models/chair.usdz#allowsContentScaling=0', 'models/chair.usdz')] }],
  notRead: [], skipped: NO_SKIPS, warnings: [], errors: [] });
  const usdz = join(repo, 'docs', 'ar', 'models', 'chair.usdz');
  assert.deepEqual(calls(), [['--arkit', usdz]], 'one usdchecker run for the USDZ both links name');
});

// Q13 (9): before, each link ran its own check, so 300 pages linking one USDZ ran usdchecker 300 times
test('mis 3d ar checks each linked file once per run: two pages linking one USDZ and one GLB run usdchecker once, and every link has the result', () => {
  const h = fakeHome(), calls = fakeUsd(h), page = '<model-viewer src="/models/a.glb" ios-src="/models/a.usdz" ar></model-viewer>\n<a rel="ar" href="/models/a.usdz"><img src="t.jpg"></a>\n';
  const repo = makeRepo({ 'a.html': page, 'b.html': page });
  put(repo, { 'public/models/a.glb': GOOD, 'public/models/a.usdz': 'usd' });
  const r = ar3d(repo, h);
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(r.json.entries.map((e) => [e.file, e.links.map((l) => [l.match, l.result])]), [['a.html', [['public/models/a.glb', 'passed'], ['public/models/a.usdz', 'passed']]],
    ['a.html', [['public/models/a.usdz', 'passed']]], ['b.html', [['public/models/a.glb', 'passed'], ['public/models/a.usdz', 'passed']]], ['b.html', [['public/models/a.usdz', 'passed']]]]);
  assert.deepEqual(calls(), [['--arkit', join(repo, 'public', 'models', 'a.usdz')]]);
});

test("mis 3d ar: Vue, React and Svelte components in a monorepo app find root-absolute and relative links under the nearest package.json directory's public/ without a warning; bound links are not read, each named in a warning, never an error (exit 0)", () => {
  const h = fakeHome(); fakeUsd(h);
  const repo = makeRepo({ 'package.json': '{}', 'apps/web/package.json': '{}',
    'apps/web/src/Viewer.vue': '<template>\n  <model-viewer src="/models/a.glb" ios-src="/models/a.usdz" ar></model-viewer>\n  <model-viewer :src="url" ar></model-viewer>\n</template>\n',
    'apps/web/src/components/Viewer.jsx': 'export const V = ({ url }) => (<>\n  <model-viewer src="../models/a.glb" ar />\n  <model-viewer src={url} ar />\n</>);\n',
    'apps/web/src/routes/+page.svelte': '<model-viewer src="models/a.glb" ar />\n' });
  put(repo, { 'apps/web/public/models/a.glb': GOOD, 'apps/web/public/models/a.usdz': 'usd' });
  const r = ar3d(repo, h), at = 'apps/web/public/models/a.glb';
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(r.json.entries.map((e) => [e.file, e.line, e.links.map((l) => [l.attr, l.path, l.match, l.result])]), [
    ['apps/web/src/Viewer.vue', 2, [['src', '/models/a.glb', at, 'passed'], ['ios-src', '/models/a.usdz', 'apps/web/public/models/a.usdz', 'passed']]],
    ['apps/web/src/Viewer.vue', 3, []],
    ['apps/web/src/components/Viewer.jsx', 2, [['src', '../models/a.glb', at, 'passed']]],
    ['apps/web/src/components/Viewer.jsx', 3, []],
    ['apps/web/src/routes/+page.svelte', 1, [['src', 'models/a.glb', at, 'passed']]]]);
  const unread = [['apps/web/src/Viewer.vue', 3, ':src', 'url', 'not a literal (a bound attribute): known only at run time'],
    ['apps/web/src/components/Viewer.jsx', 3, 'src', '{url}', 'not a literal (an expression): known only at run time']];
  assert.deepEqual(r.json.notRead, unread.map(([file, line, attr, value, reason]) => ({ file, line, attr, value, reason })));
  assert.deepEqual(r.json.warnings, unread.map(([file, line, attr, value, reason]) => ({ file, line, message: unchecked(attr, value, reason) })));
  assert.deepEqual([r.json.ok, r.json.errors], [true, []]);
});

test("mis 3d ar: an Angular template's assets/models/a.glb is found at src/assets/models/a.glb, and a /models/c.glb only under web/src/: each passes with a warning naming the match; static/ and the root's public/ match quietly, the package directory itself with a warning (exit 0)", () => {
  const h = fakeHome();
  const repo = makeRepo({ 'package.json': '{}', 'src/app/x/x.component.html': '<model-viewer src="assets/models/a.glb" ar></model-viewer>\n',
    'web/package.json': '{}', 'web/src/pages/Page.tsx': 'export default () => <model-viewer src="/models/c.glb" ar />;\n',
    'web/src/pages/More.jsx': ['/models/s.glb', '/root.glb', '/shared.glb'].map((s) => `export const M = () => <model-viewer src="${s}" ar />;`).join('\n') });
  put(repo, { 'src/assets/models/a.glb': GOOD, 'web/src/models/c.glb': GOOD, 'web/static/models/s.glb': GOOD, 'web/root.glb': GOOD, 'public/shared.glb': GOOD });
  const r = ar3d(repo, h);
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(r.json.entries.map((e) => [e.file, e.links.map((l) => [l.match, l.result])]), [['src/app/x/x.component.html', [['src/assets/models/a.glb', 'passed']]],
    ['web/src/pages/More.jsx', [['web/static/models/s.glb', 'passed']]], ['web/src/pages/More.jsx', [['web/root.glb', 'passed']]], ['web/src/pages/More.jsx', [['public/shared.glb', 'passed']]],
    ['web/src/pages/Page.tsx', [['web/src/models/c.glb', 'passed']]]]);
  assert.deepEqual(r.json.warnings, [{ file: 'src/app/x/x.component.html', line: 1, message: `src "assets/models/a.glb" matched src/assets/models/a.glb${SERVED}` },
    { file: 'web/src/pages/More.jsx', line: 2, message: `src "/root.glb" matched web/root.glb${SERVED}` },
    { file: 'web/src/pages/Page.tsx', line: 1, message: `src "/models/c.glb" matched web/src/models/c.glb${SERVED}` }]);
  assert.deepEqual([r.json.ok, r.json.notRead, r.json.errors], [true, [], []]);
});

test('mis 3d ar: a link differing from its file only by case is an error (on a case-insensitive volume; else the tried-paths error), a missing file names the tried paths, a GLB failing the structural check fails, https links are never fetched (a case-only match of an https file= is no match), .reality and wrong-kind links are not checked, and a bad % is an error, never an exception (exit 1)', () => {
  const h = fakeHome(), calls = fakeUsd(h);
  const intent = (file) => `<a href="intent://arvr.google.com/scene-viewer/1.0?file=${file}#Intent;scheme=https;package=com.google.ar.core;action=android.intent.action.VIEW;S.browser_fallback_url=https://example.com/;end;">AR</a>`;
  const repo = makeRepo({ 'index.html': ['<model-viewer src="models/Chair.glb" ar></model-viewer>', '<model-viewer src="models/broken.glb" ar></model-viewer>',
    '<model-viewer src="/models/none.glb" ar></model-viewer>', '<model-viewer src="https://cdn.example.com/models/chair.glb" ar></model-viewer>',
    intent('https://example.com/models/sv.glb'), intent('https://example.com/models/SV.glb'), intent('https://example.com/models/remote.glb'),
    '<a rel="ar" href="models/chair.reality"><img src="t.jpg"></a>', '<model-viewer src="models/chair.usdz" ar></model-viewer>', '<model-viewer src="models/50%gray.glb" ar></model-viewer>'].join('\n') });
  put(repo, { 'models/chair.glb': GOOD, 'models/broken.glb': CUT, 'public/models/sv.glb': GOOD, 'models/chair.reality': 'x', 'models/chair.usdz': 'usd' });
  const r = ar3d(repo, h), caseless = existsSync(join(repo, 'models', 'CHAIR.GLB'));
  assert.deepEqual([r.code, r.json?.ok], [1, false], r.err);
  const chair = caseless ? 'differs only by case from models/chair.glb on disk (a case-sensitive server answers 404)'
    : 'no such file in the repository (tried models/Chair.glb, public/models/Chair.glb, static/models/Chair.glb, src/models/Chair.glb)';
  const none = 'no such file in the repository (tried public/models/none.glb, static/models/none.glb, src/models/none.glb, models/none.glb)', pct = 'a % in it is not followed by two hex digits';
  assert.deepEqual(r.json.errors, [{ file: 'index.html', line: 1, message: `src "models/Chair.glb": ${chair}` }, { file: 'index.html', line: 3, message: `src "/models/none.glb": ${none}` },
    { file: 'index.html', line: 9, message: 'model-viewer src "models/chair.usdz" is not a .glb or .gltf file' }, { file: 'index.html', line: 10, message: `model-viewer src "models/50%gray.glb": ${pct}` }]);
  const results = r.json.entries.map((e) => e.links.map((l) => [l.match, l.result]));
  assert.match(results[1][0][1], /^failed: chunk 1: 36 bytes from byte \d+ run past the end of the GLB/);
  results[1][0][1] = 'failed';
  assert.deepEqual(results, [[[null, `not checked: ${chair}`]], [['models/broken.glb', 'failed']], [[null, `not checked: ${none}`]], [], [['public/models/sv.glb', 'passed']], [], [],
    [['models/chair.reality', 'not checked: usdchecker cannot read a .reality file']], [[null, 'not checked: its file kind is wrong (see errors)']], []]);
  const fetched = (p) => `not in the repository (tried public${p}, static${p}, src${p}, ${p.slice(1)}): an https URL is never fetched`;
  assert.deepEqual(r.json.notRead, [{ file: 'index.html', line: 4, attr: 'src', value: 'https://cdn.example.com/models/chair.glb', reason: 'a URL: never fetched' },
    { file: 'index.html', line: 6, attr: 'file', value: 'https://example.com/models/SV.glb', reason: fetched('/models/SV.glb') },
    { file: 'index.html', line: 7, attr: 'file', value: 'https://example.com/models/remote.glb', reason: fetched('/models/remote.glb') },
    { file: 'index.html', line: 10, attr: 'src', value: 'models/50%gray.glb', reason: pct }]);
  assert.deepEqual(r.json.warnings.map((w) => w.line), [4, 6, 7, 8, 10]);
  assert.deepEqual(calls(), [], 'the .usdz linked as a src is never checked');
});

// review F3: before, the case rule compared the link with git's spelling of the page's directory, so a page whose directory was renamed
// only in case without git mv (Docs/ to docs/; git still lists Docs/index.html on a case-insensitive volume) had a false case error;
// quality review r2 N3: and a path argument, spelled as on disk, matched none of git's paths, so it found no entry
test('mis 3d ar: a page whose directory differs only in case from git\'s spelling (Docs/ renamed to docs/ without git mv) links the file next to it with no case error (exit 0), also under a path argument naming that directory or the page (on a case-insensitive volume in either spelling)', () => {
  const h = fakeHome(), repo = makeRepo({ 'Docs/index.html': '<model-viewer src="models/a.glb" ar></model-viewer>\n' });
  put(repo, { 'Docs/models/a.glb': GOOD });
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'model');
  renameSync(join(repo, 'Docs'), join(repo, 'docs.tmp')); renameSync(join(repo, 'docs.tmp'), join(repo, 'docs'));
  const r = ar3d(repo, h), caseless = existsSync(join(repo, 'Docs')); // on a case-sensitive volume git lists docs/index.html as untracked
  const found = [[caseless ? 'Docs/index.html' : 'docs/index.html', [['docs/models/a.glb', 'passed']]]];
  assert.deepEqual([r.code, r.json?.errors], [0, []], r.err + r.out);
  assert.deepEqual(r.json.entries.map((e) => [e.file, e.links.map((l) => [l.match, l.result])]), found);
  for (const p of ['docs', 'Docs', 'docs/index.html']) {
    const x = ar3d(repo, h, p);
    if (!caseless && p === 'Docs') { assert.equal(x.code, 1, p); assert.match(x.err, /^mis 3d: no such file or directory: Docs/, p); continue; } // no Docs/ on disk there
    assert.deepEqual([x.code, x.json?.errors, x.json?.entries.map((e) => [e.file, e.links.map((l) => [l.match, l.result])])], [0, [], found], `${p}: ${x.err}${x.out}`);
  }
});

// M4 (run 20261207-1645-6974): Before, only a directory's spelling came from the disk, so a page renamed only in case without git mv
// (Index.html to index.html; git still lists Index.html on a case-insensitive volume) was outside a path argument naming its new
// spelling, and that run found no entry; now the file's own spelling on disk is taken first
test('mis 3d ar <path>: a page renamed only in case without git mv (Index.html to index.html) is found under a path argument naming its new spelling', () => {
  const h = fakeHome(), repo = makeRepo({ 'site/Index.html': '<model-viewer src="a.glb" ar></model-viewer>\n' });
  put(repo, { 'site/a.glb': GOOD });
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'model');
  renameSync(join(repo, 'site', 'Index.html'), join(repo, 'site', 'index.tmp')); renameSync(join(repo, 'site', 'index.tmp'), join(repo, 'site', 'index.html'));
  const caseless = existsSync(join(repo, 'site', 'Index.html')), x = ar3d(repo, h, 'site/index.html'); // on a case-sensitive volume git lists site/index.html as untracked
  assert.deepEqual([x.code, x.json?.errors, x.json?.entries.map((e) => [e.file, e.links.map((l) => [l.match, l.result])])],
    [0, [], [[caseless ? 'site/Index.html' : 'site/index.html', [['site/a.glb', 'passed']]]]], x.err + x.out);
});

// only a spelling that differs in case is taken from the disk: a directory replaced by a link keeps git's path under a path argument
test('mis 3d ar <path>: a page under a tracked directory since replaced by a link outside the repository is listed as not read, as without a path', () => {
  const h = fakeHome(), out = tmp(), repo = makeRepo({ 'site/sub/page.html': 'a page' });
  put(out, { 'page.html': 'outside' });
  rmSync(join(repo, 'site', 'sub'), { recursive: true }); symlinkSync(out, join(repo, 'site', 'sub'));
  for (const args of [[], ['site']]) {
    const r = ar3d(repo, h, ...args);
    assert.deepEqual([r.code, r.json?.entries, r.json?.notRead], [1, [], [{ file: 'site/sub/page.html', reason: 'its real path is outside the repository' }]], `${args}: ${r.err}`);
  }
});

// quality review r3 O3: macOS tools may store a Korean name decomposed (NFD) while git lists it composed (core.precomposeunicode), so
// before, a path argument, resolved as on disk, matched none of git's paths and found no entry; now both sides compare in NFC
test('mis 3d ar <path>: a directory whose name is stored decomposed on disk (a Korean name) is found under a path argument (on a volume that ignores the normalization form, in either form)', () => {
  const nfc = '모델', nfd = nfc.normalize('NFD'), h = fakeHome(), repo = makeRepo();
  put(repo, { [`${nfd}/index.html`]: '<model-viewer src="a.glb" ar></model-viewer>\n', [`${nfd}/a.glb`]: GOOD });
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'nfd');
  const either = existsSync(join(repo, nfc)), shown = (x) => x.json?.entries.map((e) => [e.file.normalize('NFC'), e.links.map((l) => l.result)]);
  for (const p of [nfc, nfd]) {
    const x = ar3d(repo, h, p);
    if (!either && p === nfc) { assert.equal(x.code, 1, p); assert.match(x.err, /^mis 3d: no such file or directory: /, p); continue; } // the composed name is another name there
    assert.deepEqual([x.code, x.json?.errors, shown(x)], [0, [], [[`${nfc}/index.html`, ['passed']]]], `${p === nfc ? 'NFC' : 'NFD'}: ${x.err}${x.out}`);
  }
});

// review F4: each outside target and the FIFO are mode 000, so reading one would fail (EACCES) and change the result: before, a read
// followed by "not read" passed too. Root reads a mode-000 file, so the test is skipped as root.
test('mis 3d ar never reads outside the repository: links leaving it through ../ or a symlink, a glTF buffer outside it, a tracked symlinked page, a tracked link to /dev/zero, a page under a directory replaced by a link and a link to a FIFO are listed as not read, the outside files unreadable', { skip: process.getuid?.() === 0 && 'root reads a mode-000 file' }, (t) => {
  const h = fakeHome(), out = tmp();
  put(out, { 'outside.glb': GOOD, 'tri.bin': POS, 'secret.html': '<model-viewer src="outside.glb" ar></model-viewer>\n', 'sub/page.html': '<model-viewer src="outside.glb" ar></model-viewer>\n' });
  const repo = makeRepo({ 'sub/page.html': 'a page' }), up = relative(repo, join(out, 'outside.glb')), bin = relative(join(repo, 'models'), join(out, 'tri.bin'));
  put(repo, { 'index.html': [up, 'models/link.glb', 'models/scene.gltf', 'models/fifo.glb'].map((s) => `<model-viewer src="${s}" ar></model-viewer>\n`).join(''),
    'models/scene.gltf': JSON.stringify(edit((j) => { j.buffers[0].uri = bin; })) });
  symlinkSync(join(out, 'outside.glb'), join(repo, 'models', 'link.glb'));
  symlinkSync(join(out, 'secret.html'), join(repo, 'page.html'));
  symlinkSync('/dev/zero', join(repo, 'zero.js'));
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'links');
  rmSync(join(repo, 'sub'), { recursive: true }); symlinkSync(join(out, 'sub'), join(repo, 'sub'));
  const fifo = join(repo, 'models', 'fifo.glb'), locked = [...['outside.glb', 'tri.bin', 'secret.html', 'sub/page.html'].map((f) => join(out, f)), fifo];
  assert.equal(spawnSync('mkfifo', [fifo]).status, 0); // after git add: git does not take a FIFO
  for (const f of locked) chmodSync(f, 0o000);
  t.after(() => { for (const f of locked) chmodSync(f, 0o644); }); // so the temp folders can be removed
  const r = ar3d(repo, h);
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(r.json.entries.map((e) => [e.file, e.line, e.links.map((l) => [l.match, l.result])]),
    [['index.html', 1, []], ['index.html', 2, []], ['index.html', 3, [['models/scene.gltf', `not fully checked: ${bin} not read`]]], ['index.html', 4, []]]);
  const outside = 'its real path is outside the repository';
  assert.deepEqual(r.json.notRead, [{ file: 'index.html', line: 1, attr: 'src', value: up, reason: 'it leads outside the repository' },
    { file: 'index.html', line: 2, attr: 'src', value: 'models/link.glb', reason: outside }, { file: 'index.html', line: 4, attr: 'src', value: 'models/fifo.glb', reason: 'not a regular file' },
    { file: 'page.html', reason: 'a symbolic link: never followed' },
    { file: 'sub/page.html', reason: outside }, { file: 'zero.js', reason: 'a symbolic link: never followed' }]);
  assert.deepEqual(r.json.warnings.map((w) => [w.line, w.message]), [[1, unchecked('src', up, 'it leads outside the repository')], [2, unchecked('src', 'models/link.glb', outside)],
    [3, `src "models/scene.gltf": models/scene.gltf is not fully checked: ${bin} not read`], [4, unchecked('src', 'models/fifo.glb', 'not a regular file')]]);
  assert.deepEqual([r.json.ok, r.json.errors], [true, []]);
});

// M8 (run 20261207-1645-6974): Before, big.js was mode 000, as lstat and the size check came before any open; now the size check reads
// the opened file's fstat, so a mode-000 file is one that could not be read, and big.js shows it is never read by its entry after the
// first megabyte, which read would be an error (no models/a.glb at the root)
test('mis 3d ar skips test files, *.min.* files, files over 1 MB and binary files (counts per reason, naming only the skipped test and *.min.* files holding a marker), reads only its extensions, matches the skipped names within the repository-relative path only (this repository lies under a folder named tests), and takes paths inside the repository; the file over 1 MB is never read', () => {
  const h = fakeHome(), repo = join(tmp(), 'tests', 'app'), entry = '<model-viewer src="models/a.glb" ar></model-viewer>\n';
  mkdirSync(repo, { recursive: true }); git(repo, 'init', '-q');
  put(repo, { 'site/index.html': entry, 'site/models/a.glb': GOOD, 'docs/plain.html': '<p>no AR here</p>\n', 'notes.md': entry, 'tool.py': entry,
    'tests/ar.html': entry, 'src/__tests__/util.js': 'export const x = 1;\n', 'src/Viewer.test.tsx': entry, 'e2e/fixtures/page.htm': entry, 'spec/helper.js': 'export const y = 2;\n',
    'vendor/model-viewer.min.js': 'customElements.define("model-viewer",M);const i="intent://arvr.google.com/scene-viewer/1.2?"+p;\n', 'vendor/other.min.mjs': 'export const a=1;\n',
    'big.js': `// ${'x'.repeat(1024 * 1024)}\n${entry}`, 'blob.js': Buffer.concat([Buffer.from(entry), Buffer.from([0])]),
    // Q13 (7): an Android instrumented test and a Cypress test, each a fixture that would be an error if read
    'android/app/src/androidTest/java/x/ArTest.kt': 'val bad = Uri.parse("https://arvr.google.com/scene-viewer/1.0?file=chair.glb")\n', 'cypress/e2e/ar.cy.ts': "cy.mount('<model-viewer ar></model-viewer>');\n" });
  const r = ar3d(repo, h);
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(r.json.entries.map((e) => [e.file, e.links.map((l) => [l.match, l.result])]), [['site/index.html', [['site/models/a.glb', 'passed']]]]);
  assert.deepEqual(r.json.skipped, { counts: { 'test file': 7, minified: 2, 'over 1 MB': 1, binary: 1 }, named: [{ file: 'android/app/src/androidTest/java/x/ArTest.kt', reason: 'test file' },
    { file: 'cypress/e2e/ar.cy.ts', reason: 'test file' }, { file: 'e2e/fixtures/page.htm', reason: 'test file' },
    { file: 'src/Viewer.test.tsx', reason: 'test file' }, { file: 'tests/ar.html', reason: 'test file' }, { file: 'vendor/model-viewer.min.js', reason: 'minified' }] });
  assert.deepEqual([r.json.notRead, r.json.warnings, r.json.errors], [[], [], []]);
  const site = ar3d(repo, h, 'site');
  assert.deepEqual([site.code, site.json?.entries.map((e) => e.file), site.json?.skipped], [0, ['site/index.html'], NO_SKIPS], site.err);
  const none = ar3d(join(repo, 'docs'), h, '.', '../notes.md');
  assert.deepEqual([none.code, none.json?.ok, none.json?.entries, none.json?.errors], [1, false, [], [{ file: null, line: null,
    message: 'no AR entry point: no <model-viewer> with ar, no AR Quick Look link (an <a> whose rel holds ar) and no Scene Viewer intent or URL in the files scanned' }]], none.err);
  for (const [p, error] of [['..', /^mis 3d: \.\. is outside the repository/], ['nowhere', /^mis 3d: no such file or directory: nowhere/]]) {
    const x = ar3d(repo, h, p);
    assert.equal(x.code, 1, p);
    assert.match(x.err, error, p);
  }
});

// M5 (run 20261207-1645-6974): Before, any name with .cy. in it was a Cypress test, so index.cy.html (a page in Welsh) was skipped; now
// only a Cypress test file is, its name ending in .cy.js, .cy.jsx, .cy.mjs, .cy.ts or .cy.tsx
test('mis 3d ar reads index.cy.html (a Welsh page) as a page, while *.cy.js, *.cy.jsx, *.cy.mjs, *.cy.ts and *.cy.tsx stay skipped as Cypress tests', () => {
  const h = fakeHome(), entry = '<model-viewer src="a.glb" ar></model-viewer>', tests = ['e2e/ar.cy.js', 'e2e/ar.cy.jsx', 'e2e/ar.cy.mjs', 'e2e/ar.cy.ts', 'e2e/ar.cy.tsx'];
  const repo = makeRepo({ 'cy/index.cy.html': `${entry}\n`, ...Object.fromEntries(tests.map((f) => [f, `cy.mount('${entry}');\n`])) }); // each would be an error if read
  put(repo, { 'cy/a.glb': GOOD });
  const r = ar3d(repo, h);
  assert.deepEqual([r.code, r.json?.errors, r.json?.entries.map((e) => [e.file, e.links.map((l) => [l.match, l.result])]), r.json?.skipped],
    [0, [], [['cy/index.cy.html', [['cy/a.glb', 'passed']]]], { counts: { ...NO_SKIPS.counts, 'test file': 5 }, named: tests.map((file) => ({ file, reason: 'test file' })) }], r.err + r.out);
});

// M8 (run 20261207-1645-6974): Before, scan() took lstat, the real path and readFileSync as separate steps on the path, so a file swapped
// for a link or a FIFO between them was still read (a FIFO's read blocks); now each file is opened once, never following a link nor
// blocking (O_NOFOLLOW, O_NONBLOCK), and that descriptor is checked (fstat) and read. No test can stage the swap (a race), so this pins a
// FIFO under a tracked page's name, as the old lstat also listed it; a run that blocked would end in spawnSync's timeout here.
test('mis 3d ar: a tracked page replaced by a FIFO is listed as not a regular file, without blocking', () => {
  const h = fakeHome(), page = '<model-viewer src="a.glb" ar></model-viewer>\n', repo = makeRepo({ 'index.html': page, 'pipe.html': page });
  put(repo, { 'a.glb': GOOD });
  rmSync(join(repo, 'pipe.html'));
  assert.equal(spawnSync('mkfifo', [join(repo, 'pipe.html')]).status, 0);
  const env = { ...process.env, ...h.env };
  delete env.CLAUDE_CODE_SESSION_ID; delete env.NODE_TEST_CONTEXT; // as mis() in helpers.mjs, which takes no timeout
  const r = spawnSync(process.execPath, [MIS, '3d', 'ar'], { cwd: repo, env, encoding: 'utf8', timeout: 60000 });
  assert.deepEqual([r.error?.code, r.status, JSON.parse(r.stdout || '{}').notRead], [undefined, 0, [{ file: 'pipe.html', reason: 'not a regular file' }]], r.stderr);
});

test('mis 3d ar without usdchecker on PATH (a temp dir holding only a link to git): each USDZ link is blocked inside the JSON while the GLB is still checked (ok false, exit 1); a usdchecker that cannot run fails its links and keeps the JSON', () => {
  const h = fakeHome(), repo = makeRepo({ 'index.html': '<model-viewer src="m/a.glb" ios-src="m/a.usdz" ar></model-viewer>\n<a rel="ar" href="m/a.usdz"><img src="t.jpg"></a>\n' });
  put(repo, { 'm/a.glb': GOOD, 'm/a.usdz': 'usd' });
  const blocked = "blocked: usdchecker is not on PATH (macOS has it in /usr/bin; elsewhere it comes with Pixar's OpenUSD)", results = (r) => r.json?.entries.map((e) => e.links.map((l) => l.result));
  const none = mis(repo, ['3d', 'ar'], { env: { ...h.env, PATH: gitOnly() } });
  assert.deepEqual([none.code, none.json?.ok, none.json?.errors, results(none)], [1, false, [], [['passed', blocked], [blocked]]], none.err);
  const noexec = mkdtempSync(join(tmpdir(), 'mis-usd-'));
  writeFileSync(join(noexec, 'usdchecker'), `#!${process.execPath}\nconsole.log('Success!');\n`, { mode: 0o644 }); // found on PATH; spawnSync fails with EACCES
  const cannot = mis(repo, ['3d', 'ar'], { env: { ...h.env, PATH: `${noexec}:${gitOnly()}` } });
  assert.deepEqual([cannot.code, cannot.json?.ok, results(cannot)?.map((l) => l.map((x) => x.split(':')[0]))], [1, false, [['passed', 'failed'], ['failed']]], cannot.err);
  assert.match(cannot.json.entries[1].links[0].result, /^failed: usdchecker failed: .*EACCES/);
});
