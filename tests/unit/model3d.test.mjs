// G3 (run 20261130-1619-aa53): the structural check and statistics of mis 3d inspect for GLB and glTF files (scripts/lib/model3d.mjs).
// Every file is built here in a temporary directory: no 3D file enters the repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { arEntries, inspectGltf, uriFile } from '../../scripts/lib/model3d.mjs';
import { encodePng } from '../../scripts/lib/png.mjs';

const JSON_T = 0x4e4f534a, BIN_T = 0x004e4942;
const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
const pad = (b, fill) => Buffer.concat([b, Buffer.alloc(-b.length & 3, fill)]);
/** The 12-byte GLB header ("glTF", version 2, total length) in front of these chunks. */
function glbOf(...chunks) {
  const body = Buffer.concat(chunks), h = Buffer.alloc(12);
  h.write('glTF'); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([h, body]);
}
/** A GLB: the JSON chunk (space-padded), a BIN chunk (zero-padded) when bin is given, then any further chunks. */
const glb = (json, bin, ...more) => glbOf(chunk(JSON_T, pad(Buffer.from(JSON.stringify(json)), 0x20)), ...(bin ? [chunk(BIN_T, pad(bin, 0))] : []), ...more);

// One triangle: three VEC3 float positions (36 bytes) in buffer 0, which a GLB keeps in its BIN chunk.
const POS = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
const tri = () => ({ asset: { version: '2.0' }, buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
const edit = (f) => { const j = tri(); f(j); return j; };

const dir = mkdtempSync(join(tmpdir(), 'mis-model3d-'));
/** Writes the bytes (or the object as JSON) to name under the temp dir and inspects that file. */
function inspect(name, data) {
  const p = join(dir, name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, Buffer.isBuffer(data) ? data : JSON.stringify(data));
  return inspectGltf(p);
}
const errs = (name, data) => { const r = inspect(name, data); assert.equal(r.ok, false, name); return r.errors; };

test('a valid triangle GLB built here (.GLB in any case) has no errors and these statistics; BIN is optional and a chunk after it is ignored', () => {
  const file = glb(tri(), POS); // 300 bytes
  assert.deepEqual(inspect('tri.GLB', file), { ok: true, errors: [], bytes: file.length, meshes: 1, primitives: 1, triangles: 1, otherModes: [],
    materials: 0, images: [], animations: 0, extensionsUsed: [], extensionsRequired: [], notRead: [] });
  assert.deepEqual(inspect('nobin.glb', glb({ asset: { version: '2.0' } })).errors, [], 'no buffers, no BIN chunk');
  assert.deepEqual(inspect('more.glb', glb(tri(), POS, chunk(0x21545845, Buffer.alloc(8)))).errors, [], 'an extension chunk after BIN');
});

test('a truncated chunk, an accessor count past its view, a bad magic and a length mismatch are each an error', () => {
  const good = glb(tri(), POS);
  const cut = Buffer.from(good.subarray(0, good.length - 8)); cut.writeUInt32LE(cut.length, 8); // the header agrees with the file, the BIN chunk does not
  const magic = Buffer.from(good); magic.write('glTX');
  const long = Buffer.from(good); long.writeUInt32LE(good.length + 4, 8);
  assert.deepEqual(errs('cut.glb', cut), [`chunk 1: 36 bytes from byte ${good.length - 36} run past the end of the GLB (${cut.length} bytes)`,
    'buffer 0: byteLength 36 is longer than its data (0 bytes)']);
  assert.deepEqual(errs('count.glb', glb(edit((j) => { j.accessors[0].count = 4; }), POS)),
    ['accessor 0: 4 elements from byte 0 with stride 12 need 48 bytes; bufferView 0 has 36']);
  assert.deepEqual(errs('magic.glb', magic), ['bad magic: not a GLB file (it must start with "glTF")']);
  assert.deepEqual(errs('long.glb', long), [`length mismatch: the header says ${good.length + 4} bytes, the file has ${good.length}`]);
  assert.deepEqual(errs('short.glb', Buffer.from('glTF')), ['truncated: 4 bytes, shorter than the 12-byte GLB header']);
});

test('each structural rule: version, alignment, JSON first, buffer data, view and accessor ranges (stride, offset, padded matrix columns), indices', () => {
  const v1 = glb(tri(), POS); v1.writeUInt32LE(1, 4);
  const cases = {
    version: [v1, 'GLB version 1; only version 2 is glTF 2.0'],
    unaligned: [glbOf(chunk(JSON_T, Buffer.from('{"asset":{"version":"2.0"}}'))), 'chunk 0: length 27 is not a multiple of 4 (chunks are 4-byte aligned)'],
    'JSON first': [glbOf(chunk(BIN_T, POS), chunk(JSON_T, pad(Buffer.from('{}'), 0x20))), 'the first chunk is not JSON'],
    'buffer data': [edit((j) => { j.buffers[0].byteLength = 40; }), 'buffer 0: byteLength 40 is longer than its data (36 bytes)'],
    'view range': [edit((j) => { j.bufferViews[0].byteOffset = 4; }), 'bufferView 0: bytes 4-40 are outside buffer 0 (36 bytes)'],
    'view buffer': [edit((j) => { j.bufferViews[0].buffer = 1; }), 'bufferView 0: buffer 1 does not exist'],
    'accessor view': [edit((j) => { j.accessors[0].bufferView = 1; }), 'accessor 0: bufferView 1 does not exist'],
    'accessor kind': [edit((j) => { j.accessors[0].componentType = 5130; }), 'accessor 0: unknown componentType 5130 or type VEC3'],
    stride: [edit((j) => { j.bufferViews[0].byteStride = 16; }), 'accessor 0: 3 elements from byte 0 with stride 16 need 44 bytes; bufferView 0 has 36'],
    offset: [edit((j) => { j.accessors[0].byteOffset = 4; }), 'accessor 0: 3 elements from byte 4 with stride 12 need 40 bytes; bufferView 0 has 36'],
    // a MAT3 of bytes is 3 columns of 3 bytes, each padded to 4: 12 bytes, not 9 (glTF 2.0 3.6.2.4)
    matrix: [edit((j) => { j.accessors.push({ bufferView: 0, componentType: 5121, count: 4, type: 'MAT3' }); }), 'accessor 1: 4 elements from byte 0 with stride 12 need 48 bytes; bufferView 0 has 36'],
    attribute: [edit((j) => { j.meshes[0].primitives[0].attributes.NORMAL = 3; }), 'mesh 0 primitive 0: NORMAL accessor 3 does not exist'],
    indices: [edit((j) => { j.meshes[0].primitives[0].indices = 'constructor'; }), 'mesh 0 primitive 0: indices accessor constructor does not exist'],
  };
  for (const [name, [data, error]] of Object.entries(cases)) assert.deepEqual(errs(`${name}.glb`, Buffer.isBuffer(data) ? data : glb(data, POS)), [error], name);
});

test('a .gltf reads a relative uri (percent-decoded, relative to the .gltf) and a data URI, and checks their data', () => {
  mkdirSync(join(dir, 'scene', 'bin'), { recursive: true });
  writeFileSync(join(dir, 'scene', 'bin', 'tri data.bin'), POS);
  const ext = inspect('scene/ext.GLTF', edit((j) => { j.buffers[0].uri = 'bin/tri%20data.bin'; }));
  assert.deepEqual([ext.ok, ext.errors, ext.triangles, ext.notRead], [true, [], 1, []]);
  const data = inspect('data.gltf', edit((j) => { j.buffers[0].uri = `data:application/octet-stream;base64,${POS.toString('base64')}`; }));
  assert.deepEqual([data.ok, data.errors, data.triangles, data.notRead], [true, [], 1, []]);
  assert.deepEqual(errs('scene/long.gltf', edit((j) => { j.buffers[0] = { uri: 'bin/tri%20data.bin', byteLength: 40 }; })), ['buffer 0: byteLength 40 is longer than its data (36 bytes)']);
  assert.deepEqual(errs('scene/gone.gltf', edit((j) => { j.buffers[0].uri = 'bin/none.bin'; })), [`buffer 0: bin/none.bin not found (${join(dir, 'scene', 'bin', 'none.bin')})`]);
});

test('critic-r2 N3: a uri with another scheme or an absolute path is listed as not read and never opened; its views are still checked against the declared byteLength', () => {
  const bin = join(dir, 'abs.bin');
  writeFileSync(bin, POS); // 36 bytes: had it been read, the declared 40 would be an error
  const j = edit((x) => {
    x.buffers = [{ uri: 'https://example.invalid/tri.bin', byteLength: 40 }, { uri: bin, byteLength: 40 }, { uri: `file://${bin}`, byteLength: 40 }];
    x.bufferViews.push({ buffer: 2, byteLength: 44 });
    x.images = [{ uri: 'https://example.invalid/a.png' }];
  });
  const r = inspect('remote.gltf', j);
  assert.deepEqual(r.notRead, ['https://example.invalid/tri.bin', bin, `file://${bin}`, 'https://example.invalid/a.png']);
  assert.deepEqual(r.errors, ['bufferView 1: bytes 0-44 are outside buffer 2 (40 bytes)']);
  assert.deepEqual(r.images, [{ mimeType: null, bytes: null, width: null, height: null }]);
});

// G4 (run 20261202-1705-e7f4): mis 3d ar gives inspectGltf the repository root, so a linked glTF's uris cannot read outside it. Review F4:
// the outside file is mode 000 during that call, so a read would fail (EACCES) and change the result; skipped as root, which reads it.
test('G4: with a root, a relative buffer or image uri whose native real path lies outside it (../, a symlink) is not read; without one it reads as before', { skip: process.getuid?.() === 0 && 'root reads a mode-000 file' }, () => {
  const root = join(dir, 'g4-root'), scene = join(root, 'scene');
  mkdirSync(scene, { recursive: true });
  writeFileSync(join(dir, 'g4-outside.bin'), POS);
  writeFileSync(join(scene, 'in.bin'), POS);
  symlinkSync(join(dir, 'g4-outside.bin'), join(scene, 'link.bin')); // inside the root, pointing outside it
  const j = edit((x) => {
    x.buffers = [{ uri: '../../g4-outside.bin', byteLength: 36 }, { uri: 'link.bin', byteLength: 36 }, { uri: 'in.bin', byteLength: 40 }];
    x.images = [{ uri: '../../g4-outside.bin' }];
  });
  writeFileSync(join(scene, 'a.gltf'), JSON.stringify(j));
  chmodSync(join(dir, 'g4-outside.bin'), 0o000);
  let r;
  try { r = inspectGltf(join(scene, 'a.gltf'), root); } finally { chmodSync(join(dir, 'g4-outside.bin'), 0o644); } // in.bin is read: its 36 bytes make the declared 40 an error
  assert.deepEqual([r.errors, r.notRead], [['buffer 2: byteLength 40 is longer than its data (36 bytes)'], ['../../g4-outside.bin', 'link.bin', '../../g4-outside.bin']]);
  assert.deepEqual(r.images, [{ mimeType: null, bytes: null, width: null, height: null }]);
  const plain = inspectGltf(join(scene, 'a.gltf')); // mis 3d inspect: no root, every relative uri read as today
  assert.deepEqual([plain.errors, plain.notRead, plain.images[0].bytes], [['buffer 2: byteLength 40 is longer than its data (36 bytes)'], [], 36]);
});

test('critic-r1 M1: a GLB with an EXT_meshopt_compression fallback buffer (no uri, no data) and an accessor without a bufferView has no errors', () => {
  const j = edit((x) => {
    x.extensionsUsed = ['EXT_meshopt_compression']; x.extensionsRequired = ['EXT_meshopt_compression'];
    x.buffers.push({ byteLength: 1200, extensions: { EXT_meshopt_compression: { fallback: true } } });
    x.bufferViews.push({ buffer: 1, byteLength: 1200, byteStride: 12, extensions: { EXT_meshopt_compression: { buffer: 0, byteLength: 36, byteStride: 12, mode: 'ATTRIBUTES', count: 100 } } });
    x.accessors.push({ bufferView: 1, componentType: 5126, count: 100, type: 'VEC3' }, { componentType: 5126, count: 3, type: 'VEC3' });
  });
  const r = inspect('meshopt.glb', glb(j, POS));
  assert.deepEqual([r.ok, r.errors, r.extensionsRequired], [true, [], ['EXT_meshopt_compression']]);
});

test('critic-r1 M5: a GLB with a PNG in a bufferView, an indexed mode-4 primitive, a mode-1 primitive and both extension lists: every statistic', () => {
  const png = encodePng({ width: 3, height: 2, data: new Uint8Array(3 * 2 * 4) });
  const idx = Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 1]).buffer), bin = Buffer.concat([POS, idx, png]); // 36 + 12 bytes, then the PNG
  const j = { ...tri(), buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 12 }, { buffer: 0, byteOffset: 48, byteLength: png.length }],
    accessors: [tri().accessors[0], { bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }, { attributes: { POSITION: 0 }, mode: 1 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: 'image/png' }], animations: [{ channels: [], samplers: [] }],
    extensionsUsed: ['KHR_materials_unlit', 'KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'] };
  const file = glb(j, bin);
  assert.deepEqual(inspect('rich.glb', file), { ok: true, errors: [], bytes: file.length, meshes: 1, primitives: 2, triangles: 2, otherModes: [1], materials: 1,
    images: [{ mimeType: 'image/png', bytes: png.length, width: 3, height: 2 }], animations: 1,
    extensionsUsed: ['KHR_materials_unlit', 'KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'], notRead: [] });
});

test('critic-r1 M5: a .gltf with a data-URI JPEG (APP0 before SOF0) and a data-URI KTX2 header: each type, bytes, width and height', () => {
  const seg = (marker, body) => { const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]); };
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])), // APP0 JFIF
    seg(0xc0, Buffer.from([8, 0, 4, 0, 5, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])), Buffer.from([0xff, 0xd9])]); // SOF0: height 4, width 5
  const ktx2 = Buffer.alloc(80);
  Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]).copy(ktx2); ktx2.writeUInt32LE(8, 20); ktx2.writeUInt32LE(6, 24);
  const uri = (type, b) => `data:${type};base64,${b.toString('base64')}`;
  const r = inspect('images.gltf', { asset: { version: '2.0' }, images: [{ uri: uri('image/jpeg', jpeg) }, { uri: uri('image/ktx2', ktx2) }] });
  assert.deepEqual([r.ok, r.errors], [true, []]);
  assert.deepEqual(r.images, [{ mimeType: 'image/jpeg', bytes: jpeg.length, width: 5, height: 4 }, { mimeType: 'image/ktx2', bytes: ktx2.length, width: 8, height: 6 }]);
});

// G3 (run 20261130-1619-aa53, review F3): a JSON that parses but has another shape (the cases of the quality review's
// probe-inspect-malformed.mjs) gives errors, not an exception: a list that is not an array counts as empty, an entry that is not an
// object is skipped (a reference to it does not exist), a bad % escape is an error for its buffer or image, and each number a range
// check uses must be a whole number (else that check is skipped). One test per case, so each shows its own result.
const SHAPES = {
  'buffers as an object': [(j) => { j.buffers = {}; }, ['buffers is not an array', 'bufferView 0: buffer 0 does not exist']],
  'bufferViews as an object': [(j) => { j.bufferViews = { 0: j.bufferViews[0] }; }, ['bufferViews is not an array', 'accessor 0: bufferView 0 does not exist']],
  'accessors as a number': [(j) => { j.accessors = 5; }, ['accessors is not an array', 'mesh 0 primitive 0: POSITION accessor 0 does not exist']],
  'meshes as an object': [(j) => { j.meshes = {}; }, ['meshes is not an array']],
  'images as a string': [(j) => { j.images = 'a.png'; }, ['images is not an array']],
  'a null buffer': [(j) => { j.buffers = [null]; }, ['buffers[0] is not an object', 'bufferView 0: buffer 0 does not exist']],
  'a null bufferView': [(j) => { j.bufferViews = [null]; }, ['bufferViews[0] is not an object', 'accessor 0: bufferView 0 does not exist']],
  'a null accessor': [(j) => { j.accessors = [null]; }, ['accessors[0] is not an object', 'mesh 0 primitive 0: POSITION accessor 0 does not exist']],
  'a null mesh': [(j) => { j.meshes = [null]; }, ['meshes[0] is not an object']],
  'a null image': [(j) => { j.images = [null]; }, ['images[0] is not an object']],
  'a number, a string and an array as materials': [(j) => { j.materials = [1, 'red', []]; }, [0, 1, 2].map((i) => `materials[${i}] is not an object`)],
  'primitives as an object': [(j) => { j.meshes[0].primitives = { 0: j.meshes[0].primitives[0] }; }, ['meshes[0].primitives is not an array']],
  'a null primitive': [(j) => { j.meshes[0].primitives = [null]; }, ['meshes[0].primitives[0] is not an object']],
  'attributes as null': [(j) => { j.meshes[0].primitives[0].attributes = null; }, ['meshes[0].primitives[0].attributes is not an object']],
  'a bad escape in a relative buffer uri': [(j) => { j.buffers[0].uri = 'bin/50%gray.bin'; }, ['buffer 0: a % in its uri is not followed by two hex digits']],
  'a bad escape in a relative image uri': [(j) => { j.images = [{ uri: '50%gray.png' }]; }, ['image 0: a % in its uri is not followed by two hex digits']],
  'a bad escape in a non-base64 data URI': [(j) => { j.buffers[0].uri = 'data:application/octet-stream,%zz'; }, ['buffer 0: a % in its uri is not followed by two hex digits']],
  'a missing buffer byteLength': [(j) => { delete j.buffers[0].byteLength; }, ['buffer 0: byteLength must be a whole number of at least 1 (it is missing)']],
  'a missing bufferView byteLength': [(j) => { delete j.bufferViews[0].byteLength; }, ['bufferView 0: byteLength must be a whole number of at least 1 (it is missing)']],
  'a missing accessor count': [(j) => { delete j.accessors[0].count; }, ['accessor 0: count must be a whole number of at least 1 (it is missing)']],
  'a negative bufferView byteOffset': [(j) => { j.bufferViews[0].byteOffset = -36; }, ['bufferView 0: byteOffset must be a whole number of at least 0 (it is -36)']],
};
for (const [name, [change, errors]] of Object.entries(SHAPES)) {
  test(`review F3: ${name} in a GLB is reported, not thrown`, () => assert.deepEqual(errs(`f3-${name}.glb`, glb(edit(change), POS)), errors));
}

test('review F3: another scheme is tested before any decoding, so https://x/%zz is listed as not read without an error', () => {
  const r = inspect('f3-remote.gltf', edit((j) => { j.buffers[0].uri = 'https://x/%zz'; }));
  assert.deepEqual([r.ok, r.errors, r.notRead], [true, [], ['https://x/%zz']]);
});

test('review F3: a non-base64 data URI decodes each %XX to its byte (RFC 2397), so %00%00%80%3f is 4 bytes and byteLength is checked against them', () => {
  const octets = (byteLength) => ({ asset: { version: '2.0' }, buffers: [{ uri: 'data:application/octet-stream,%00%00%80%3f', byteLength }] });
  assert.deepEqual(inspect('f3-octets.gltf', octets(4)).errors, []);
  assert.deepEqual(errs('f3-octets5.gltf', octets(5)), ['buffer 0: byteLength 5 is longer than its data (4 bytes)']);
});

test('review F3: a shape the checks miss (a uri that is an object with its own toString) is one error, and the result has only ok, errors and bytes', () => {
  const r = inspect('f3-odd.gltf', edit((j) => { j.buffers[0].uri = { toString: 1 }; }));
  assert.deepEqual([Object.keys(r), r.ok, r.errors.length], [['ok', 'errors', 'bytes'], false, 1]);
  assert.match(r.errors[0], /^the glTF JSON does not have the expected shape: \S/);
});

// X4 (run 20261207-1645-6974): Before, every exception the checks threw was reported under the expected-shape prefix, a buffer file that
// cannot be read too; now only a TypeError (what the JSON's shape trips) gets it, and any other error is reported as itself
test('X4: a relative buffer file that cannot be read (mode 000) is reported as its own error, not as an unexpected shape', { skip: process.getuid?.() === 0 && 'root reads a mode-000 file' }, () => {
  const bin = join(dir, 'x4', 'locked.bin');
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, POS);
  chmodSync(bin, 0o000);
  let r;
  try { r = inspect('x4/locked.gltf', edit((j) => { j.buffers[0].uri = 'locked.bin'; })); } finally { chmodSync(bin, 0o644); }
  assert.deepEqual([Object.keys(r), r.ok, r.errors], [['ok', 'errors', 'bytes'], false, [`EACCES: permission denied, open '${bin}'`]]);
});

// G39 (run 20261207-1645-6974): the rule load() reads a uri that is no data: URI by, exported so that the glTF-Validator's child reads
// the same files: a relative path, percent-decoded and resolved from the file's folder (../ included), never another scheme or an absolute path
test('G39 uriFile: a relative uri is percent-decoded and resolved from the file\'s folder (../ too) and says whether a regular file is there; another scheme or an absolute path is not read; a bad % is bad', () => {
  const gltf = join(dir, 'g39', 'scene', 'a.gltf');
  mkdirSync(join(dir, 'g39', 'bin'), { recursive: true });
  writeFileSync(join(dir, 'g39', 'bin', 'tri data.bin'), POS);
  assert.deepEqual(uriFile(gltf, '../bin/tri%20data.bin'), { abs: join(dir, 'g39', 'bin', 'tri data.bin'), file: true });
  assert.deepEqual(uriFile(gltf, '../bin'), { abs: join(dir, 'g39', 'bin'), file: false }, 'a folder is no file');
  assert.deepEqual(uriFile(gltf, 'none.bin'), { abs: join(dir, 'g39', 'scene', 'none.bin'), file: false });
  for (const uri of ['https://example.invalid/a.bin', `file://${join(dir, 'g39', 'bin', 'tri data.bin')}`, join(dir, 'g39', 'bin', 'tri data.bin'), 'data:,x', 'https://x/%zz']) {
    assert.deepEqual(uriFile(gltf, uri), { notRead: true }, uri);
  }
  assert.deepEqual(uriFile(gltf, 'bin/50%gray.bin'), { bad: true });
});

// G4 (run 20261202-1705-e7f4): arEntries, the AR entry points mis 3d ar finds in a file's text (a model-viewer with ar, a Quick Look
// link, a Scene Viewer URL) and the rules decidable from that text alone. Pure: every case is a string here.
const ar = (text, file = 'page.html') => arEntries(text, file);
const messages = (list) => list.map((x) => `${x.line}: ${x.message}`);
const runTime = (what) => `not a literal (${what}): known only at run time`;
const FETCH = 'a URL: never fetched';

test('G4 arEntries: each entry with its 1-based line (a tag across lines too), kind and links; a literal path drops ?query and #fragment and is percent-decoded', () => {
  const page = ['<html><body>', '  <model-viewer', '    src="models/my%20chair.glb?v=3#top"', '    ios-src="/models/chair.usdz#allowsContentScaling=0"',
    '    ar ar-modes="webxr scene-viewer quick-look"', '    camera-controls></model-viewer>',
    '  <a rel="ar" href="models/chair.usdz?v=2#applePayButtonType=plain"><img src="chair.jpg" alt=""></a>',
    '  <a href="intent://arvr.google.com/scene-viewer/1.0?file=https://example.com/models/chair.glb#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=https://example.com/;end;">Chair</a>',
    '</body></html>'].join('\n');
  assert.deepEqual(ar(page), { entries: [
    { line: 2, kind: 'model-viewer', links: [{ attr: 'src', value: 'models/my%20chair.glb?v=3#top', path: 'models/my chair.glb' },
      { attr: 'ios-src', value: '/models/chair.usdz#allowsContentScaling=0', path: '/models/chair.usdz' }] },
    { line: 7, kind: 'quick-look', links: [{ attr: 'href', value: 'models/chair.usdz?v=2#applePayButtonType=plain', path: 'models/chair.usdz' }] },
    { line: 8, kind: 'scene-viewer', links: [{ attr: 'file', value: 'https://example.com/models/chair.glb', path: '/models/chair.glb' }] }], errors: [], warnings: [] });
});

test('G4 arEntries: ar-modes is not ar; ios-src or ar-modes without ar is a warning (AR is off since model-viewer 0.10.0), and that model-viewer is no entry', () => {
  const r = ar(['<model-viewer src="a.glb" ar-modes="webxr quick-look"></model-viewer>', '<model-viewer src="a.glb" ios-src="a.usdz"></model-viewer>',
    '<model-viewer src="a.glb" camera-controls></model-viewer>'].join('\n'));
  assert.deepEqual(r, { entries: [], errors: [], warnings: [
    { line: 1, message: 'model-viewer has ar-modes but no ar attribute: AR is off (model-viewer 0.10.0 and later need ar)' },
    { line: 2, message: 'model-viewer has ios-src but no ar attribute: AR is off (model-viewer 0.10.0 and later need ar)' }] });
});

test('G4 arEntries: model-viewer errors: ar without src, a src that is not .glb or .gltf (an https one too), an ios-src that is not .usdz; any letter case passes', () => {
  const r = ar(['<model-viewer ar></model-viewer>', '<model-viewer src="chair.usdz" ar></model-viewer>',
    '<model-viewer src="https://cdn.example.com/chair.usdz?v=1" ar></model-viewer>', '<model-viewer src="chair.glb" ios-src="chair.glb" ar></model-viewer>',
    '<model-viewer src="chair.GLTF" ios-src="chair.USDZ" AR></model-viewer>'].join('\n'));
  assert.deepEqual(messages(r.errors), ['1: model-viewer has ar but no src', '2: model-viewer src "chair.usdz" is not a .glb or .gltf file',
    '3: model-viewer src "https://cdn.example.com/chair.usdz?v=1" is not a .glb or .gltf file', '4: model-viewer ios-src "chair.glb" is not a .usdz file']);
  assert.deepEqual(r.entries.map((e) => e.links.map((l) => l.path ?? l.notRead)), [[], ['chair.usdz'], [FETCH], ['chair.glb', 'chair.glb'], ['chair.GLTF', 'chair.USDZ']]);
  assert.deepEqual(r.warnings, []);
});

test('G4 arEntries: model-viewer warnings: an ar-modes token other than webxr, scene-viewer and quick-look, ar-modes without quick-look and no ios-src; none for a missing ios-src while quick-look is on', () => {
  const r = ar(['<model-viewer src="a.glb" ar ar-modes="webxr magic-window"></model-viewer>', '<model-viewer src="a.glb" ar ar-modes="scene-viewer quick-look"></model-viewer>',
    '<model-viewer src="a.glb" ar></model-viewer>', '<model-viewer src="a.glb" ios-src="a.usdz" ar ar-modes="webxr"></model-viewer>'].join('\n'));
  assert.deepEqual([r.entries.length, r.errors], [4, []]);
  assert.deepEqual(messages(r.warnings), ['1: model-viewer ar-modes token "magic-window" is not webxr, scene-viewer or quick-look, the values modelviewer.dev documents',
    '1: model-viewer ar-modes "webxr magic-window" has no quick-look and there is no ios-src: iOS gets no Quick Look']);
});

test("G4 arEntries: a model-viewer with ar and no src in a file whose script sets .src or setAttribute('src' gets a warning instead of the error", () => {
  for (const set of ['viewer.src = url;', "viewer.setAttribute('src', url);"]) {
    const r = ar(`<model-viewer id="v" ar></model-viewer>\n<script>\nconst viewer = document.getElementById('v');\n${set}\n</script>`);
    assert.deepEqual([r.entries[0].links, r.errors, messages(r.warnings)], [[{ attr: 'src', notRead: 'no src attribute: a script sets it' }], [],
      ['1: model-viewer has ar but no src; a script in this file sets src, so it is not checked']], set);
  }
});

test('G4 arEntries: a value that is not a literal is a link not read, never an error: Vue, Angular, Svelte, Jinja, ERB, Alpine, JSX, a template literal, string concatenation', () => {
  const cases = [
    ['Viewer.vue', '<model-viewer :src="modelUrl" ar></model-viewer>', { attr: ':src', value: 'modelUrl', notRead: runTime('a bound attribute') }],
    ['Viewer.vue', '<model-viewer v-bind:src="modelUrl" :ar="true"></model-viewer>', { attr: 'v-bind:src', value: 'modelUrl', notRead: runTime('a bound attribute') }],
    ['viewer.component.html', '<model-viewer [src]="modelUrl" ar></model-viewer>', { attr: '[src]', value: 'modelUrl', notRead: runTime('a bound attribute') }],
    ['viewer.component.html', '<model-viewer src="{{ modelUrl }}" ar></model-viewer>', { attr: 'src', value: '{{ modelUrl }}', notRead: runTime('a template') }],
    ['Viewer.svelte', '<model-viewer bind:src={modelUrl} ar />', { attr: 'bind:src', value: '{modelUrl}', notRead: runTime('an expression') }],
    // review lean (mutants M28, M34): the bound prefixes bind: (Svelte's shorthand bind:src), Lit's . (a property) and ? (a boolean attribute)
    ['Viewer.svelte', '<model-viewer bind:src ar />', { attr: 'bind:src', value: '', notRead: runTime('a bound attribute') }],
    ['viewer.ts', 'render() { return html`<model-viewer .src=${this.src} ar></model-viewer>`; }', { attr: '.src', value: '${this.src}', notRead: runTime('a bound attribute') }],
    ['viewer.ts', 'render() { return html`<model-viewer ?src="${this.src}" ar></model-viewer>`; }', { attr: '?src', value: '${this.src}', notRead: runTime('a bound attribute') }],
    ['Viewer.svelte', '<model-viewer src="/models/{name}.glb" ar />', { attr: 'src', value: '/models/{name}.glb', notRead: runTime('a template') }],
    ['templates/viewer.html', `<model-viewer src="{% static 'models/a.glb' %}" ar></model-viewer>`, { attr: 'src', value: "{% static 'models/a.glb' %}", notRead: runTime('a template') }],
    ['viewer.html', '<model-viewer src="<%= model_path %>" ar></model-viewer>', { attr: 'src', value: '<%= model_path %>', notRead: runTime('a template') }],
    ['index.html', '<model-viewer x-bind:src="url" ar></model-viewer>', { attr: 'x-bind:src', value: 'url', notRead: runTime('a bound attribute') }],
    ['Viewer.jsx', '<model-viewer src={model.url} ar />', { attr: 'src', value: '{model.url}', notRead: runTime('an expression') }],
    ['viewer.js', 'el.innerHTML = `<model-viewer src="${url}" ar></model-viewer>`;', { attr: 'src', value: '${url}', notRead: runTime('a template') }],
    ['viewer.js', `el.innerHTML = '<model-viewer src="' + url + '" ar></model-viewer>';`, { attr: 'src', value: "' + url + '", notRead: runTime('string concatenation') }],
  ];
  for (const [file, text, link] of cases) {
    const r = ar(text, file);
    assert.deepEqual([r.entries.map((e) => e.links), r.errors, r.warnings], [[[link]], [], []], text);
  }
});

test('G4 arEntries: a tag with a spread or a binding and no literal src gets no missing-src error; => inside a JSX or Vue attribute does not end the tag', () => {
  for (const [file, text] of [['Viewer.tsx', '<model-viewer {...props} ar />'], ['Viewer.vue', '<model-viewer v-bind="attrs" ar></model-viewer>'],
    ['Viewer.vue', '<model-viewer :camera-orbit="orbit" ar></model-viewer>']]) {
    const r = ar(text, file);
    assert.deepEqual([r.entries.map((e) => e.links), r.errors, r.warnings], [[[{ attr: 'src', notRead: 'no literal src: the tag has a binding or spread' }]], [], []], text);
  }
  for (const [file, text] of [['Viewer.jsx', '<model-viewer onLoad={() => setReady((x) => !x)} src="/models/a.glb" ar />'],
    ['Viewer.vue', '<model-viewer @load="() => ready = count > 1" src="/models/a.glb" ar></model-viewer>']]) {
    assert.deepEqual(ar(text, file), { entries: [{ line: 1, kind: 'model-viewer', links: [{ attr: 'src', value: '/models/a.glb', path: '/models/a.glb' }] }], errors: [], warnings: [] }, text);
  }
});

test('G4 arEntries: a Quick Look link is an <a> whose rel holds the token ar; its href must be .usdz or .reality (an https one too), and a .reality file warns', () => {
  const r = ar(['<a rel="ar" href="models/chair.usdz#allowsContentScaling=0"><img src="t.jpg"></a>', '<a href="models/chair.reality" rel="nofollow AR"><img src="t.jpg"></a>',
    '<a rel="ar" href="models/chair.glb"><img src="t.jpg"></a>', '<a rel="ar" href="https://cdn.example.com/chair.glb"><img src="t.jpg"></a>',
    '<a rel="archive" href="x.usdz"><img src="t.jpg"></a>', '<a href="x.usdz"><img src="t.jpg"></a>'].join('\n'));
  assert.deepEqual(r.entries.map((e) => [e.line, e.kind]), [[1, 'quick-look'], [2, 'quick-look'], [3, 'quick-look'], [4, 'quick-look']]);
  assert.deepEqual(messages(r.errors), ['3: Quick Look href "models/chair.glb" is not a .usdz or .reality file',
    '4: Quick Look href "https://cdn.example.com/chair.glb" is not a .usdz or .reality file']);
  assert.deepEqual(messages(r.warnings), ['2: Quick Look href "models/chair.reality" is a .reality file: usdchecker cannot read it, so it is not checked']);
});

test('G4 arEntries: data: and blob: hrefs, an https src without an extension and a //host value are listed as not read, none an error', () => {
  const r = ar(['<a rel="ar" href="data:model/vnd.usdz+zip;base64,UEsDBA=="><img src="t.jpg"></a>', '<a rel="ar" href="blob:https://example.com/550e8400"><img src="t.jpg"></a>',
    '<model-viewer src="https://api.example.com/models/123" ios-src="//cdn.example.com/chair.usdz" ar></model-viewer>'].join('\n'));
  assert.deepEqual([r.errors, r.warnings], [[], []]);
  assert.deepEqual(r.entries.flatMap((e) => e.links), [{ attr: 'href', value: 'data:model/vnd.usdz+zip;base64,UEsDBA==', notRead: FETCH },
    { attr: 'href', value: 'blob:https://example.com/550e8400', notRead: FETCH }, { attr: 'src', value: 'https://api.example.com/models/123', notRead: FETCH },
    { attr: 'ios-src', value: '//cdn.example.com/chair.usdz', notRead: FETCH }]);
});

test('G4 arEntries: a Quick Look link needs a single img or picture child (WebKit): whitespace, text, comments and the elements inside a picture do not count; a component or an expression only warns', () => {
  const link = (content, file) => ar(`<a rel="ar" href="m.usdz">${content}</a>`, file);
  for (const [content, file] of [['<img src="t.jpg">'], ['\n  <!-- poster -->\n  <picture>\n    <source srcset="t.webp" type="image/webp">\n    <img src="t.jpg" alt="">\n  </picture>\n'],
    ['View in AR <IMG SRC="t.jpg">'], ['<img src={poster} alt="" />', 'Ar.jsx'], ['<picture><source srcset="t.webp"></source><img src="t.jpg"></picture>'], ['<img src="t.jpg"></img>']]) {
    const r = link(content, file);
    assert.deepEqual([r.errors, r.warnings], [[], []], content);
  }
  const single = '1: Quick Look link needs a single img or picture child element (WebKit); it has';
  assert.deepEqual([link(''), link('<img src="a.jpg"><span>AR</span>'), link('<span><img src="a.jpg"></span>')].map((r) => messages(r.errors)),
    [[`${single} none`], [`${single} img, span`], [`${single} span`]]);
  for (const [content, file] of [['<Image src={poster} />', 'Ar.jsx'], ['{poster}', 'Ar.jsx'], ['<nuxt-img src="t.jpg" />', 'Ar.vue'], ['{{ thumb|safe }}', 'ar.html']]) {
    const r = link(content, file);
    assert.deepEqual([r.errors, messages(r.warnings)], [[], ['1: Quick Look link content has a component or an expression; it must render a single img or picture child element (WebKit)']], content);
  }
});

// M1 (run 20261207-1645-6974): Before, PHP between a Quick Look link's children (<?php if … ?> choosing one of two images, or <?= $thumb ?>)
// was read as text, so the two images or none gave a false single-child error; now <? makes the content an expression (a warning), as <% does
test('M1 arEntries: a Quick Look link in an HTML page whose content holds PHP (<?php if … ?> choosing an image, or <?= $thumb ?>) only warns, as a template does', () => {
  const warning = '1: Quick Look link content has a component or an expression; it must render a single img or picture child element (WebKit)';
  for (const content of ['<?php if ($dark): ?><img src="d.jpg"><?php else: ?><img src="l.jpg"><?php endif; ?>', '\n  <?= $thumb ?>\n']) {
    const r = ar(`<a rel="ar" href="m.usdz">${content}</a>`, 'ar.html');
    assert.deepEqual([r.errors, messages(r.warnings)], [[], [warning]], content);
  }
});

// review F2: a directive that picks among the children or repeats one (Vue v-if, v-else-if, v-else, v-for; Angular *ngIf, *ngFor) is an expression
test('G4 arEntries: a Quick Look child with a v-if, v-else-if, v-else, v-for or *ng… directive makes the content an expression (a warning); two images with v-show, v-focus, v-format or v-iframe-resize stay an error', () => {
  const warning = '1: Quick Look link content has a component or an expression; it must render a single img or picture child element (WebKit)';
  for (const [file, content] of [['Ar.vue', '\n  <img v-if="dark" src="/d.jpg">\n  <img v-else src="/l.jpg">\n'], ['Ar.vue', '<img v-if="a" src="a.jpg"><img v-else-if="b" src="b.jpg"><img v-else src="c.jpg">'],
    ['Ar.vue', '<img v-for="s in shots" :src="s">'], ['ar.component.html', '<img *ngIf="dark" src="d.jpg"><img *ngIf="!dark" src="l.jpg">'], ['ar.component.html', '<img *ngFor="let s of shots" [src]="s">']]) {
    const r = ar(`<a rel="ar" href="m.usdz">${content}</a>`, file);
    assert.deepEqual([r.errors, messages(r.warnings)], [[], [warning]], content);
  }
  // quality review r2 N7: a name that only starts like one of those directives (v-format, v-iframe-resize) is another directive
  for (const d of ['v-show', 'v-focus', 'v-format', 'v-iframe-resize']) {
    const shown = ar(`<a rel="ar" href="m.usdz"><img ${d}="a" src="/a.jpg"><img ${d}="!a" src="/b.jpg"></a>`, 'Ar.vue');
    assert.deepEqual([messages(shown.errors), shown.warnings], [['1: Quick Look link needs a single img or picture child element (WebKit); it has img, img'], []], d);
  }
});

// quality review r2 N2: before, a link's content ran to its </a>, so links before one </a> at the end each read the rest of the file;
// an HTML parser closes an open <a> where another <a> starts, not where an <area> does
test("G4 arEntries: a Quick Look link's content ends at its </a> or at the next <a> after the tag, whichever comes first: in .html that <a> is no child, elsewhere it is (JSX and Vue nest it); an <area> or an <a> inside the tag's own attribute ends nothing", () => {
  const single = '1: Quick Look link needs a single img or picture child element (WebKit); it has', nested = '<a rel="ar" href="m.usdz"><img src="t.jpg"><a href="y">x</a>';
  assert.deepEqual([ar(nested), ar(nested, 'Ar.jsx')].map((r) => [r.entries.length, messages(r.errors), r.warnings]), [[1, [], []], [1, [`${single} img, a`], []]]);
  assert.deepEqual(ar('<a rel="ar" href="m.usdz" title="see <a> tags"><img src="t.jpg"></a>'),
    { entries: [{ line: 1, kind: 'quick-look', links: [{ attr: 'href', value: 'm.usdz', path: 'm.usdz' }] }], errors: [], warnings: [] });
  assert.deepEqual(messages(ar('<a rel="ar" href="m.usdz"><img src="t.jpg"><area shape="rect" href="x.html"></a>').errors), [`${single} img, area`]);
});

test('G4 arEntries: a Quick Look link whose href is bound, spread or missing is listed as not read, not an error', () => {
  const cases = [['Ar.vue', '<a rel="ar" :href="usdzUrl"><img :src="thumb"></a>', { attr: ':href', value: 'usdzUrl', notRead: runTime('a bound attribute') }],
    ['Ar.jsx', '<a rel="ar" {...linkProps}><img src={thumb} /></a>', { attr: 'href', notRead: 'no literal href: the tag has a binding or spread' }],
    ['page.html', '<a rel="ar"><img src="t.jpg"></a>', { attr: 'href', notRead: 'the link has no href' }]];
  for (const [file, text, link] of cases) assert.deepEqual(ar(text, file), { entries: [{ line: 1, kind: 'quick-look', links: [link] }], errors: [], warnings: [] }, text);
});

test('G4 arEntries: tags inside <!-- … -->, /* … */ and JSX {/* … */} are skipped, and in code (not .html) // line comments; a glob string or a /* after a word character, . or * (models/*.glb in text) is no comment, and a // after a colon, quote, backtick, backslash, = or word character stays (https://, "//cdn", src=//cdn, /https?:\\/\\//)', () => {
  const none = { entries: [], errors: [], warnings: [] };
  assert.deepEqual(ar('<!-- <model-viewer src="old.usdz" ar></model-viewer> -->\n<!--\n<a rel="ar" href="old.glb"></a>\n-->'), none);
  const jsx = ar(["const models = import.meta.glob('./models/*.glb');", 'export const Viewer = () => (<>', '  <model-viewer src="/models/a.glb" ar />',
    '  {/* <a rel="ar" href="old.glb"></a> */}', '</>);', '/* <model-viewer src="old.usdz" ar /> */'].join('\n'), 'Viewer.jsx');
  assert.deepEqual([jsx.entries.map((e) => e.line), jsx.errors, jsx.warnings], [[3], [], []]);
  // review Q13 (6): a commented-out tag or Scene Viewer URL in JS, JSX or Kotlin is no entry
  for (const [file, text] of [['ar.js', "// const old = 'https://arvr.google.com/scene-viewer/1.0?file=models/old.glb';\n  // el.innerHTML = '<model-viewer src=\"old.usdz\" ar></model-viewer>';"],
    ['A.jsx', '// <model-viewer src="old.usdz" ar />\nexport const A = 1;'],
    ['Ar.kt', `// val uri = Uri.parse("https://arvr.google.com/scene-viewer/1.0?file=models/old.glb")\nval x = 1 // webView.loadData("<a rel='ar' href='old.glb'><img src='t.jpg'></a>", "text/html", null)`]]) {
    assert.deepEqual(ar(text, file), none, text);
  }
  const js = ar("const u = 'https://arvr.google.com/scene-viewer/1.0?file=https://example.com/a.glb'; // see https://developers.google.com/ar", 'ar.js');
  assert.deepEqual([js.entries, js.errors], [[{ line: 1, kind: 'scene-viewer', links: [{ attr: 'file', value: 'https://example.com/a.glb', path: '/a.glb' }] }], []]);
  const vue = ar(['<template>', '  <model-viewer src="//cdn.example.com/a.glb" ar></model-viewer>', '  <model-viewer src=//cdn.example.com/b.glb ar></model-viewer>',
    '  <model-viewer src=https://cdn.example.com/c.glb ar></model-viewer>', '</template>'].join('\n'), 'Ar.vue');
  assert.deepEqual([vue.entries.flatMap((e) => e.links.map((l) => l.value)), vue.errors], [['//cdn.example.com/a.glb', '//cdn.example.com/b.glb', 'https://cdn.example.com/c.glb'], []]);
  const page = ar("<script>\n  // el.innerHTML = '<model-viewer src=\"old.glb\" ar></model-viewer>';\n</script>"); // an .html file keeps its // comments
  assert.deepEqual(page.entries.map((e) => [e.line, e.kind]), [[2, 'model-viewer']]);
  // quality review r2 N4: before, the /* of a glob in text opened a comment that a later */ closed, hiding the tags between them
  for (const glob of ['models/*.glb', './*.glb', '**/*.glb']) {
    const r = ar(`<p>All files: ${glob}</p>\n<model-viewer src="models/a.usdz" ar></model-viewer>\n<style>/* layout */</style>`);
    assert.deepEqual([r.entries.map((e) => e.line), messages(r.errors)], [[2], ['2: model-viewer src "models/a.usdz" is not a .glb or .gltf file']], glob);
  }
  const old = '<model-viewer src="old.usdz" ar></model-viewer>'; // a /* after a space, ; or ( still opens a comment ({ and a line start above)
  for (const text of [`x = 1; /* ${old} */`, `x = 1;/* ${old} */`, `f(/* ${old} */);`]) assert.deepEqual(ar(text, 'a.js'), none, text);
  // quality review r2 N5: the quote and the backslash before a // keep it: an apostrophe in text pairs with the quote that opens
  // '//cdn…', and a regex literal ends in \//
  assert.deepEqual(ar("<template><p>it's here</p><model-viewer ar src='//cdn.example.com/a.glb'></model-viewer></template>", 'V.vue'),
    { entries: [{ line: 1, kind: 'model-viewer', links: [{ attr: 'src', value: '//cdn.example.com/a.glb', notRead: FETCH }] }], errors: [], warnings: [] });
  const regex = ar(`const re = /https?:\\/\\//; el.innerHTML = '<model-viewer src="models/a.glb" ar></model-viewer>';`, 'a.js');
  assert.deepEqual([regex.entries.map((e) => [e.line, e.links.map((l) => l.path)]), regex.errors], [[[1, ['models/a.glb']]], []]);
});

test('G4 arEntries: Scene Viewer intent:// and https links in markup (any path version or none; model-viewer 3.5 and later write 1.2) give their file= as a link; an escaped file= is decoded', () => {
  const avocado = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/Avocado/glTF/Avocado.gltf';
  const r = ar([`<a href="intent://arvr.google.com/scene-viewer/1.0?file=${avocado}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=https://developers.google.com/ar;end;">Avocado</a>`,
    '<a href="https://arvr.google.com/scene-viewer?file=https%3A%2F%2Fexample.com%2Fmodels%2Fmy%2520tiger.glb&link=https://example.com&title=Tiger">Tiger</a>',
    '<a href="intent://arvr.google.com/scene-viewer/1.2?mode=ar_preferred&file=https://example.com/a.glb#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=https%3A%2F%2Fexample.com;end;">AR</a>'].join('\n'));
  assert.deepEqual(r, { entries: [
    { line: 1, kind: 'scene-viewer', links: [{ attr: 'file', value: avocado, path: '/KhronosGroup/glTF-Sample-Models/master/2.0/Avocado/glTF/Avocado.gltf' }] },
    { line: 2, kind: 'scene-viewer', links: [{ attr: 'file', value: 'https%3A%2F%2Fexample.com%2Fmodels%2Fmy%2520tiger.glb', path: '/models/my tiger.glb' }] },
    { line: 3, kind: 'scene-viewer', links: [{ attr: 'file', value: 'https://example.com/a.glb', path: '/a.glb' }] }], errors: [], warnings: [] });
});

test('G4 arEntries: Scene Viewer errors: no file= in markup, a file= that is not an absolute https URL or not .gltf or .glb, mode=ar_only with the Google app (after &amp; is decoded), an intent without S.browser_fallback_url', () => {
  const intent = (query, pkg = 'com.google.ar.core') => `<a href="intent://arvr.google.com/scene-viewer/1.0?${query}#Intent;scheme=https;package=${pkg};action=android.intent.action.VIEW;S.browser_fallback_url=https://example.com/;end;">AR</a>`;
  const r = ar([intent('mode=ar_only'), intent('file=models/a.glb'), intent('file=http://example.com/a.glb'), intent('file=https://example.com/a.usdz'),
    intent('file=https://example.com/a.glb&amp;mode=ar_only', 'com.google.android.googlequicksearchbox'), intent('file=https://example.com/a.glb&amp;mode=ar_only'),
    '<a href="intent://arvr.google.com/scene-viewer/1.0?file=https://example.com/a.glb#Intent;scheme=https;package=com.google.ar.core;end;">AR</a>',
    '<a href="https://arvr.google.com/scene-viewer/1.0">3D</a>'].join('\n'));
  const https = '(Scene Viewer loads files over HTTPS, and an intent has no base URL)';
  assert.deepEqual(messages(r.errors), ['1: Scene Viewer URL has no file=', `2: Scene Viewer file= "models/a.glb" is not an absolute https URL ${https}`,
    `3: Scene Viewer file= "http://example.com/a.glb" is not an absolute https URL ${https}`, '4: Scene Viewer file= "https://example.com/a.usdz" is not a .gltf or .glb file',
    '5: Scene Viewer mode=ar_only with package=com.google.android.googlequicksearchbox: the Scene Viewer page says not to use ar_only through the Google app',
    '7: Scene Viewer intent:// link has no S.browser_fallback_url (required for HTML-based intents)', '8: Scene Viewer URL has no file=']);
  const glb = { attr: 'file', value: 'https://example.com/a.glb', path: '/a.glb' };
  assert.deepEqual(r.entries.map((e) => e.links), [[], [{ attr: 'file', value: 'models/a.glb', notRead: 'not an absolute https URL' }],
    [{ attr: 'file', value: 'http://example.com/a.glb', notRead: 'not an absolute https URL' }], [{ attr: 'file', value: 'https://example.com/a.usdz', path: '/a.usdz' }],
    [glb], [glb], [glb], []]);
  assert.deepEqual(r.warnings, []);
});

// spec review F2: the markup rule covered the href of an <a> only
test('G4 arEntries: the literal href of an <a> or an <area> holding a Scene Viewer URL is markup, where no file= is an error; another attribute (data-url) is built at run time', () => {
  const sv = 'https://arvr.google.com/scene-viewer/1.0';
  const r = ar([`<map name="m"><area shape="rect" coords="0,0,9,9" href="${sv}" alt="3D"></map>`, `<map name="n"><area shape="rect" coords="0,0,9,9" href="${sv}?file=https://example.com/a.glb" alt="3D"></map>`,
    `<button data-url="${sv}">3D</button>`].join('\n'));
  assert.deepEqual([r.entries.map((e) => [e.line, e.links]), messages(r.errors), r.warnings], [[[1, []], [2, [{ attr: 'file', value: 'https://example.com/a.glb', path: '/a.glb' }]],
    [3, [{ attr: 'file', notRead: 'built at run time' }]]], ['1: Scene Viewer URL has no file='], []]);
});

test('G4 arEntries: a Scene Viewer URL built at run time (joined with +, ${ or .concat(, or ending before file= or with an empty file= while code goes on) is not read; a complete intent in code without file= or with an empty one, and an empty file= in markup, is an error', () => {
  const built = [['ar.js', "location.href = 'intent://arvr.google.com/scene-viewer/1.2?' + params + '#Intent;end;';"],
    // review F1: a constant prefix ending in an empty file= (JS, Kotlin) and the template literal file=${…} (mutant M25)
    ['ar.js', "const SCENE_VIEWER = 'https://arvr.google.com/scene-viewer/1.0?file=';\nexport const open = (src) => { location.href = SCENE_VIEWER + encodeURIComponent(src); };"],
    ['Ar.kt', 'private const val SCENE_VIEWER = "https://arvr.google.com/scene-viewer/1.0?file="\nfun open(url: String) = Uri.parse(SCENE_VIEWER + url)'],
    ['ar.js', 'window.location.href = `https://arvr.google.com/scene-viewer/1.0?file=${encodeURIComponent(url)}&mode=ar_preferred`;'],
    // each cut on its own (mutants M24, M25): the file= before it is not empty, so only the cut makes the URL one built at run time
    ['ar.js', 'window.location.href = `https://arvr.google.com/scene-viewer/1.0?file=https://example.com/models/${name}.glb`;'],
    ['ar.ts', 'const u = "https://arvr.google.com/scene-viewer/1.0?file=https://example.com/models/".concat(name, ".glb");'],
    ['ar.js', "const u = 'https://arvr.google.com/scene-viewer/1.0?file=https://example.com/models/' + name + '.glb';"],
    ['model-viewer.js', "const intent = `intent://arvr.google.com/scene-viewer/1.2?${params.toString() + '&file=' + encodeURIComponent(modelUrl.toString())}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(locationUrl.toString())};end;`;"],
    ['ar.ts', 'const u = "https://arvr.google.com/scene-viewer/1.0?file=".concat(encodeURIComponent(src));'],
    ['ar.ts', "const base = 'https://arvr.google.com/scene-viewer/1.0';\nwindow.open(`${base}?file=${encodeURIComponent(src)}`);"],
    ['Ar.vue', `<a :href="'intent://arvr.google.com/scene-viewer/1.0?file=' + url + '#Intent;scheme=https;end;'">AR</a>`],
    ['Ar.kt', 'val uri = Uri.parse("https://arvr.google.com/scene-viewer/1.0?file=" + modelUrl)']];
  for (const [file, code] of built) {
    const r = ar(code, file);
    assert.deepEqual([r.entries.map((e) => e.links), r.errors, r.warnings], [[[{ attr: 'file', notRead: 'built at run time' }]], [], []], code);
  }
  const whole = ar("location.href = 'intent://arvr.google.com/scene-viewer/1.0?mode=ar_only#Intent;scheme=https;package=com.google.ar.core;S.browser_fallback_url=https://example.com/;end;';", 'ar.js');
  assert.deepEqual(messages(whole.errors), ['1: Scene Viewer URL has no file=']);
  const empty = '1: Scene Viewer file= "" is not an absolute https URL (Scene Viewer loads files over HTTPS, and an intent has no base URL)';
  for (const [file, text] of [['ar.js', "location.href = 'intent://arvr.google.com/scene-viewer/1.0?file=#Intent;scheme=https;package=com.google.ar.core;S.browser_fallback_url=https://example.com/;end;';"],
    ['page.html', '<a href="https://arvr.google.com/scene-viewer/1.0?file=">3D</a>']]) assert.deepEqual(messages(ar(text, file).errors), [empty], text);
});

test("G4 arEntries: Kotlin and Java: Uri.parse with file= in the URL, or a literal appendQueryParameter(\"file\", …) before .build() (Google's example), is an entry; a Kotlin $name, a Java %s or a variable is not read; no fallback rule outside web files", () => {
  const avocado = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/Avocado/glTF/Avocado.gltf';
  const java = ar(['Intent sceneViewerIntent = new Intent(Intent.ACTION_VIEW);', `sceneViewerIntent.setData(Uri.parse("https://arvr.google.com/scene-viewer/1.0?file=${avocado}"));`,
    'Uri intentUri =', '    Uri.parse("https://arvr.google.com/scene-viewer/1.0").buildUpon()', `    .appendQueryParameter("file", "${avocado}")`,
    '    .appendQueryParameter("mode", "ar_only")', '    .build();', 'Uri other = Uri.parse(String.format("https://arvr.google.com/scene-viewer/1.0?file=%s", url));'].join('\n'), 'ArActivity.java');
  const link = { attr: 'file', value: avocado, path: '/KhronosGroup/glTF-Sample-Models/master/2.0/Avocado/glTF/Avocado.gltf' };
  assert.deepEqual([java.entries.map((e) => [e.line, e.links]), java.errors, java.warnings],
    [[[2, [link]], [4, [link]], [8, [{ attr: 'file', value: '%s', notRead: runTime('a format placeholder') }]]], [], []]);
  const kotlin = ar(['val uri = Uri.parse("https://arvr.google.com/scene-viewer/1.0").buildUpon()', '    .appendQueryParameter("file", "https://example.com/models/a.glb")',
    '    .build()', 'val other = Uri.parse("https://arvr.google.com/scene-viewer/1.0").buildUpon()', '    .appendQueryParameter("file", modelUrl)', '    .build()',
    'val third = Uri.parse("https://arvr.google.com/scene-viewer/1.0?file=$modelUrl&mode=ar_only")',
    'val intent = Intent.parseUri("intent://arvr.google.com/scene-viewer/1.0?file=https://example.com/a.glb#Intent;scheme=https;package=com.google.ar.core;end;", 0)'].join('\n'), 'ArActivity.kt');
  assert.deepEqual([kotlin.entries.map((e) => [e.line, e.links]), kotlin.errors, kotlin.warnings], [[
    [1, [{ attr: 'file', value: 'https://example.com/models/a.glb', path: '/models/a.glb' }]], [4, [{ attr: 'file', value: 'modelUrl', notRead: runTime('an expression') }]],
    [7, [{ attr: 'file', value: '$modelUrl', notRead: runTime('a Kotlin string template') }]], [8, [{ attr: 'file', value: 'https://example.com/a.glb', path: '/a.glb' }]]], [], []]);
});

// review nice-to-have (performance): before, each of these took minutes (the review's p2-perf on 1 MB: unclosed <model-viewer tags
// 242 s, <a tags with an unclosed quote 342 s or an unclosed { 55 s; 105 KB of "<a " 75 s), as each tag searched to the end of the
// text. The bound is generous so that it holds under load; only such a search per tag breaks it.
test('G4 arEntries: 1 MB of unclosed tags, quotes or braces and 200 KB of "<a " parse in a few seconds, with no entry', () => {
  const fill = (unit, bytes = 1024 * 1024) => unit.repeat(Math.floor(bytes / unit.length)), ms = [];
  for (const [file, text] of [['page.html', fill('<a ', 200 * 1024)], ['page.html', fill('<model-viewer src="a.glb" ar\n')],
    ['page.html', fill('<a rel="ar" href="m.usdz\n')], ['Ar.jsx', fill('<a rel="ar" href={x\n')]]) {
    const t0 = performance.now(), r = arEntries(text, file);
    ms.push(Math.round(performance.now() - t0));
    assert.deepEqual(r, { entries: [], errors: [], warnings: [] }, file);
  }
  assert.ok(ms.reduce((a, b) => a + b) < 5000, `ms per input: ${ms.join(', ')}`);
});

// quality review r2 N6: the test above guards none of the other linear-time fixes. Without its fix each input here took seconds to
// minutes (the review's p23 on 2 MB: a /* searching for its */ 32.5 s, the Scene Viewer split without a limit 55.7 s, the script check
// per tag 19.5 s, each link searching for its </a> 17.3 s; its p17 on 256 KB: quotes after a backslash opening strings 17-23 s each,
// the content of each link running to one </a> at the end 8-9 s each); quality review r3 O2: an unquoted value running into the next
// tag (<a/x=<a/x=…) read each tag to the end of the text (the review's p29: 624 ms on 64 KB, 13 times its 16 KB time)
test('G4 arEntries: 2 MB of unclosed /* comments, Java Scene Viewer URLs, model-viewers without src or links without </a>, and escaped quotes, links before one </a> at the end or unquoted values running into the next tag, parse in a few seconds', () => {
  const fill = (unit, bytes = 2 * 1024 * 1024) => unit.repeat(Math.floor(bytes / unit.length)), ms = [];
  for (const [file, text] of [['a.js', fill('x = 1; /* note\n')], ['A.java', fill('Uri u = Uri.parse("https://arvr.google.com/scene-viewer/1.0");\n')],
    ['page.html', fill('<model-viewer ar></model-viewer>\n')], ['page.html', fill('<a rel="ar" href="m.usdz">\n')],
    ['a.js', fill('\\"', 256 * 1024)], ['page.html', fill('\\"', 256 * 1024)], ['a.js', fill('\\`', 256 * 1024)],
    ['page.html', `${fill('<a rel="ar" href="m.usdz"><img src="t.jpg">\n', 512 * 1024)}</a>`], ['Ar.jsx', `${fill('<a rel="ar" href="/m.usdz"><img src="/t.jpg" />\n', 512 * 1024)}</a>`],
    ['page.html', fill('<a/x=', 512 * 1024)], ['page.html', fill('<a/rel=ar/href=x.usdz', 512 * 1024)]]) {
    const t0 = performance.now();
    arEntries(text, file);
    ms.push(Math.round(performance.now() - t0));
  }
  assert.ok(ms.reduce((a, b) => a + b) < 5000, `ms per input: ${ms.join(', ')}`);
});

// That fix ends a tag's search only where another tag starts (a < before a letter or /); any other <, as in a template's <%= … %>
// between attributes, is read on as before it.
test('G4 arEntries: a <%= … %> piece between attributes leaves the tag read, and a tag another tag starts inside is not read', () => {
  const r = ar(['<model-viewer ar src="models/a.glb" <%= extra %>></model-viewer>', '<model-viewer ar src="models/b.glb"',
    '<model-viewer ar src="models/c.glb"></model-viewer>'].join('\n'));
  assert.deepEqual([r.entries.map((e) => [e.line, e.links]), r.errors, r.warnings], [[[1, [{ attr: 'src', value: 'models/a.glb', path: 'models/a.glb' }]],
    [3, [{ attr: 'src', value: 'models/c.glb', path: 'models/c.glb' }]]], [], []]);
});

// spec review F3 and quality N1 (round 2): before, braces() kept the first { of the file left open, so one tag whose {…} attribute held a
// lone quote hid every later tag with a {…} attribute in that file; now each search stops at the next tag of its loop
test('G4 arEntries: a tag whose {…} attribute holds a lone quote (a regex literal, an apostrophe in JSX text) is not read, and the later tags of the file are', () => {
  const regex = "onClick={() => setQ(q.replace(/'/g, ''))}", later = (m) => `<a rel="ar" href="/models/${m}.glb" onClick={() => track()}><img src="t.jpg" /></a>`;
  const kind = (m) => `2: Quick Look href "/models/${m}.glb" is not a .usdz or .reality file`;
  for (const [first, m] of [[`<a href="#" ${regex}>clear</a>`, 'bad'], [`<a rel="ar" href="/models/first.glb" ${regex}><img src="t.jpg" /></a>`, 'second']]) {
    const r = ar(`${first}\n${later(m)}`, 'A.jsx');
    assert.deepEqual([r.entries.map((e) => [e.line, e.links.map((l) => l.path)]), messages(r.errors), r.warnings], [[[2, [`/models/${m}.glb`]]], [kind(m)], []], first);
  }
  assert.deepEqual(ar(`<a href="#" ${regex}>clear</a>\n<a rel="ar" href={usdz}><img src={thumb} /></a>`, 'A.jsx'),
    { entries: [{ line: 2, kind: 'quick-look', links: [{ attr: 'href', value: '{usdz}', notRead: runTime('an expression') }] }], errors: [], warnings: [] });
  const mv = ar(['export const P = () => (<>', "  <model-viewer src=\"/models/a.glb\" ar onLoad={() => setName(n.replace(/'/g, ''))} />",
    '  <model-viewer src="/models/b.usdz" ar style={{ width: "100%" }} />', '  <a rel="ar" href="/models/a.glb" onClick={() => track("ar")}><img src="/t.jpg" /></a>', '</>);'].join('\n'), 'P.jsx');
  assert.deepEqual([mv.entries.map((e) => [e.line, e.kind]), messages(mv.errors)], [[[3, 'model-viewer'], [4, 'quick-look']],
    ['3: model-viewer src "/models/b.usdz" is not a .glb or .gltf file', '4: Quick Look href "/models/a.glb" is not a .usdz or .reality file']]);
  const text = ar(['export const P = () => (<>', "  <model-viewer src=\"/models/a.glb\" ar slot={<p>Can't load</p>} />", '  <model-viewer src="/models/b.usdz" ar style={{ width: "100%" }} />', '</>);'].join('\n'), 'P.jsx');
  assert.deepEqual([text.entries.map((e) => e.line), messages(text.errors)], [[3], ['3: model-viewer src "/models/b.usdz" is not a .glb or .gltf file']]);
});

// spec review N8 and quality review O1 (round 3): a brace search stopped at the next tag start after the tag's own start, so the start of
// a tag of its kind in an earlier quoted attribute (title="the <a> tag") hid the tag; now it stops at the first one after the brace
test('G4 arEntries: the start of a tag of its kind in a quoted attribute before a {…} attribute leaves the tag read; one in a string inside the braces does not', () => {
  const r = ar(['<a rel="ar" href="/m.glb" title="the <a> tag" onClick={track}><img src="t.jpg" /></a>', '<model-viewer src="/m.usdz" alt="a <model-viewer> demo" ar onLoad={go} />',
    `<a rel="ar" href="/n.glb" onClick={() => setHtml('<a href="x">y</a>')}><img src="t.jpg" /></a>`].join('\n'), 'A.jsx');
  assert.deepEqual([r.entries.map((e) => [e.line, e.kind]), messages(r.errors), r.warnings], [[[1, 'quick-look'], [2, 'model-viewer']],
    ['1: Quick Look href "/m.glb" is not a .usdz or .reality file', '2: model-viewer src "/m.usdz" is not a .glb or .gltf file'], []]);
});

// quality review r3 O5: a PHP piece in a value (an .html page PHP serves) was read as a literal path and gave a false file-kind error
test('G4 arEntries: a value holding <?= … ?> or <?php … ?>, quoted or not, is a template known only at run time, with no error', () => {
  const r = ar(['<model-viewer src="<?= $model ?>" ar></model-viewer>', '<a rel="ar" href="<?php echo $usdz; ?>"><img src="t.jpg"></a>', '<model-viewer ar src=<?= $url ?>></model-viewer>'].join('\n'));
  assert.deepEqual([r.entries.flatMap((e) => e.links.map((l) => l.notRead)), r.errors, r.warnings], [[runTime('a template'), runTime('a template'), runTime('a template')], [], []]);
});

test('G4 arEntries: a bad % or a NUL in a path or a file= is an error and that link is not read, never an exception', () => {
  const r = ar(['<model-viewer src="models/50%gray.glb" ar></model-viewer>', '<a rel="ar" href="m%00.usdz"><img src="t.jpg"></a>',
    '<a href="intent://arvr.google.com/scene-viewer/1.0?file=https://example.com/a%zz.glb#Intent;S.browser_fallback_url=https://example.com/;end;">AR</a>',
    '<a href="https://arvr.google.com/scene-viewer/1.0?file=https%3A%2F%2Fexample.com%2F50%25gray.glb">AR</a>'].join('\n'));
  const pct = 'a % in it is not followed by two hex digits';
  assert.deepEqual(messages(r.errors), [`1: model-viewer src "models/50%gray.glb": ${pct}`, '2: Quick Look href "m%00.usdz": it holds a NUL byte',
    `3: Scene Viewer file= "https://example.com/a%zz.glb": ${pct}`, `4: Scene Viewer file= "https%3A%2F%2Fexample.com%2F50%25gray.glb": ${pct}`]);
  assert.deepEqual(r.entries.flatMap((e) => e.links), [{ attr: 'src', value: 'models/50%gray.glb', notRead: pct }, { attr: 'href', value: 'm%00.usdz', notRead: 'it holds a NUL byte' },
    { attr: 'file', value: 'https://example.com/a%zz.glb', notRead: pct }, { attr: 'file', value: 'https%3A%2F%2Fexample.com%2F50%25gray.glb', notRead: pct }]);
});
