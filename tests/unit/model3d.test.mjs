// G3 (run 20261130-1619-aa53): the structural check and statistics of mis 3d inspect for GLB and glTF files (scripts/lib/model3d.mjs).
// Every file is built here in a temporary directory: no 3D file enters the repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { inspectGltf } from '../../scripts/lib/model3d.mjs';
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
