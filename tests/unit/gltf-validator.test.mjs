// G39 (run 20261207-1645-6974): the vendored Khronos glTF-Validator. vendor/gltf-validator holds the unmodified npm files of
// gltf-validator 2.0.0-dev.3.10 that running it needs, and SOURCE records where they came from: the version, the tarball's address and
// sha512, each file's sha256 and that it is a prerelease. THIRD_PARTY_NOTICES.md has its paragraph. The validator assigns methods to
// Function.prototype, so it may load only in the child process mis 3d inspect starts (scripts/lib/gltf-validate.mjs), never in mis, its
// hooks, the status line or the MCP server. Models are built here in a temp dir: no 3D file enters the repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { ROOT } from '../helpers.mjs';

const VENDOR = join(ROOT, 'vendor', 'gltf-validator'), SOURCE = readFileSync(join(VENDOR, 'SOURCE'), 'utf8');
const TARBALL = 'https://registry.npmjs.org/gltf-validator/-/gltf-validator-2.0.0-dev.3.10.tgz';

test('G39 vendor/gltf-validator holds gltf_validator.dart.js with its package.json (no type: CommonJS under the repository\'s type: module), LICENSE and NOTICES, each matching the sha256 SOURCE gives', () => {
  const listed = [...SOURCE.matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm)].map(([, sha, f]) => [f, sha]);
  assert.deepEqual(listed.map(([f]) => f).sort(), ['LICENSE', 'NOTICES', 'gltf_validator.dart.js', 'package.json']);
  assert.deepEqual(readdirSync(VENDOR).sort(), ['LICENSE', 'NOTICES', 'SOURCE', 'gltf_validator.dart.js', 'package.json'], 'nothing else is vendored');
  for (const [f, sha] of listed) assert.equal(createHash('sha256').update(readFileSync(join(VENDOR, f))).digest('hex'), sha, f);
  const pkg = JSON.parse(readFileSync(join(VENDOR, 'package.json'), 'utf8'));
  assert.deepEqual([pkg.name, pkg.version, pkg.license, pkg.type], ['gltf-validator', '2.0.0-dev.3.10', 'Apache-2.0', undefined]);
});

test('G39 vendor/gltf-validator/SOURCE names the version, the npm tarball and its sha512 (base64, as npm\'s integrity), and that it is a prerelease', () => {
  assert.ok(SOURCE.includes('gltf-validator 2.0.0-dev.3.10'), 'the version');
  assert.ok(SOURCE.includes(TARBALL), 'the tarball');
  assert.match(SOURCE, /^sha512-odJ4k0tRkGXiDGn78yDBg\+fBbAIvBnXxh3RwAta0emSxGtyagFE8B4xELB1oYe3S5RD8Ci3uZAsZaascH2LAEQ==$/m);
  assert.match(SOURCE, /\bprerelease\b/);
  assert.match(SOURCE, /\bunmodified\b/);
});

test('G39 THIRD_PARTY_NOTICES.md has the validator\'s paragraph under Vendored code: its path, version, address, size, unmodified, used by mis 3d inspect, Apache-2.0 with its NOTICES', () => {
  const notices = readFileSync(join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8'), vendored = notices.slice(notices.indexOf('\n## Vendored code\n'));
  const para = vendored.split('\n\n').find((p) => p.startsWith('`vendor/gltf-validator/`')) ?? '';
  const bytes = ['gltf_validator.dart.js', 'package.json', 'LICENSE', 'NOTICES'].reduce((n, f) => n + readFileSync(join(VENDOR, f)).length, 0);
  assert.equal(bytes, 342256);
  assert.equal(para.replace(/\n/g, ' '), '`vendor/gltf-validator/` is the Khronos glTF-Validator 2.0.0-dev.3.10 (https://github.com/KhronosGroup/glTF-Validator, npm '
    + `gltf-validator@2.0.0-dev.3.10, a prerelease): \`gltf_validator.dart.js\` and its \`package.json\`, with \`LICENSE\` and \`NOTICES\`, ${bytes.toLocaleString('en')} bytes in all, copied `
    + 'unmodified from the npm tarball, whose address and sha512 and each file\'s sha256 are in `vendor/gltf-validator/SOURCE`. `mis 3d inspect` runs it on GLB and glTF '
    + 'files, in a separate node process. It is licensed under the Apache License 2.0 (Apache-2.0), in `vendor/gltf-validator/LICENSE`, with the notices of the '
    + 'Dart SDK and the packages compiled into it in `vendor/gltf-validator/NOTICES`.');
});

/** scripts/ and its subfolders' .mjs files, repository-relative. */
const scripts = (dir = join(ROOT, 'scripts')) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? scripts(join(dir, e.name))
  : e.name.endsWith('.mjs') ? [relative(ROOT, join(dir, e.name))] : []));

test('G39 only scripts/lib/gltf-validate.mjs loads the validator, and no module imports it: commands-3d.mjs starts it as a child process', () => {
  const loads = scripts().filter((f) => readFileSync(join(ROOT, f), 'utf8').includes('gltf_validator.dart.js'));
  assert.deepEqual(loads, ['scripts/lib/gltf-validate.mjs']);
  assert.deepEqual(scripts().filter((f) => /\bimport\b[^;]*gltf-validate\.mjs|import\([^)]*gltf-validate/.test(readFileSync(join(ROOT, f), 'utf8'))), []);
});

test('G39 mis 3d inspect, called in this process, gives the validator\'s report while Function.prototype stays as it was (the validator ran in a child)', async () => {
  const { threeDCommands } = await import('../../scripts/lib/commands-3d.mjs');
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  const pos = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer), json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }));
  const body = Buffer.concat([chunk(0x4e4f534a, Buffer.concat([json, Buffer.alloc(-json.length & 3, 0x20)])), chunk(0x004e4942, pos)]), head = Buffer.alloc(12);
  head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mis-gltf-validator-')));
  writeFileSync(join(dir, 'tri.glb'), Buffer.concat([head, body]));
  const before = Object.getOwnPropertyNames(Function.prototype), r = threeDCommands['3d'](['inspect', 'tri.glb'], dir);
  assert.deepEqual([r.ok, r.errors, r.validator?.errors, r.validator?.messages.map((m) => m.code)], [true, [], 0, ['UNUSED_OBJECT', 'BUFFER_VIEW_TARGET_MISSING']]);
  assert.deepEqual(Object.getOwnPropertyNames(Function.prototype), before);
  assert.equal(Function.prototype.$1, undefined);
});
