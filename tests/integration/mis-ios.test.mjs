import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, write, mis, git, ROOT, passingReview } from '../helpers.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const TPL = join(ROOT, 'templates', 'ios-debug-bridge');

test('bridge template: every Swift source is wrapped in #if DEBUG, listens on loopback only, documents removal', () => {
  const dir = join(TPL, 'Sources', 'DebugBridge');
  const files = readdirSync(dir).filter((f) => f.endsWith('.swift'));
  assert.ok(files.length >= 1);
  for (const f of files) {
    const code = readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => l.trim() && !l.trim().startsWith('//'));
    assert.equal(code[0].trim(), '#if DEBUG', `${f} starts with #if DEBUG`);
    assert.equal(code.at(-1).trim(), '#endif', `${f} ends with #endif`);
  }
  const src = files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  assert.match(src, /127\.0\.0\.1/);
  assert.doesNotMatch(src, /0\.0\.0\.0/);
  assert.match(readFileSync(join(TPL, 'Package.swift'), 'utf8'), /\.iOS\(/);
  assert.match(readFileSync(join(TPL, 'README.md'), 'utf8'), /mis ios bridge-scan/);
});

test('bridge-scan finds leftover bridge code; ship is NOT READY (PARTIAL) until it is removed', () => {
  const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', '0'] } } };
  const dir = makeRepo({ '.make-it-ship.json': CFG, 'App/AppMain.swift': 'import SwiftUI\n#if DEBUG\nimport DebugBridge\n#endif\n@main struct A: App { init() {\n#if DEBUG\nDebugBridge.start()\n#endif\n} var body: some Scene { WindowGroup { Text("x") } } }\n' });
  git(dir, 'checkout', '-q', '-b', 'feat');
  const scan = ok(mis(dir, ['ios', 'bridge-scan']));
  assert.deepEqual(scan.files, ['App/AppMain.swift']);
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['a'] }] }) }));
  ok(mis(dir, ['mode', 'set', 'quick', '--reason', 'r']));
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  const s = ok(mis(dir, ['ship']));
  assert.equal(s.ready, false);
  assert.equal(s.verdict, 'PARTIAL');
  assert.ok(s.reasons.some((r) => /debug bridge/i.test(r)));
  write(dir, { 'App/AppMain.swift': 'import SwiftUI\n@main struct A: App { var body: some Scene { WindowGroup { Text("x") } } }\n' });
  ok(mis(dir, ['check', 'unit']));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  assert.equal(ok(mis(dir, ['ship'])).ready, true);
});

test('ios devices: parsing devicectl output; no connected device → device QA BLOCKED (never passed)', async () => {
  const { devicesFromDevicectl, deviceProfile } = await import('../../scripts/lib/ios.mjs');
  assert.deepEqual(devicesFromDevicectl({ result: { devices: [] } }), []);
  const one = { result: { devices: [{ identifier: 'ABC', deviceProperties: { name: 'Mason iPhone' }, connectionProperties: { tunnelState: 'connected' }, hardwareProperties: { platform: 'iOS' } },
    { identifier: 'W1', deviceProperties: { name: 'Watch' }, connectionProperties: { tunnelState: 'unavailable' }, hardwareProperties: { platform: 'watchOS' } }] } };
  assert.deepEqual(devicesFromDevicectl(one), [{ id: 'ABC', name: 'Mason iPhone', connected: true }]);
  assert.match(deviceProfile([]).blocked, /no connected iOS device/);
  assert.equal(deviceProfile([{ id: 'ABC', name: 'x', connected: true }]).blocked, undefined);
});

test('bridge-scan also finds a copied bridge package, a Package.swift dependency, and an Xcode project reference', () => {
  const dir = makeRepo({ 'App/Main.swift': 'import SwiftUI\n' });
  for (const [path, body] of [
    ['Packages/DebugBridge/Sources/DebugBridge/DebugBridge.swift', '#if DEBUG\npublic enum DebugBridge {}\n#endif\n'],
    ['Package.swift', '.package(path: "Packages/DebugBridge")\n'],
    ['App.xcodeproj/project.pbxproj', '/* XCLocalSwiftPackageReference "Packages/DebugBridge" */\n'],
  ]) {
    const d = makeRepo({ [path]: body });
    assert.deepEqual(ok(mis(d, ['ios', 'bridge-scan'])).files, [path], path);
  }
  assert.deepEqual(ok(mis(dir, ['ios', 'bridge-scan'])).files, []);
  const docs = makeRepo({ 'docs/notes.md': 'We removed DebugBridge last week.\n' });
  assert.deepEqual(ok(mis(docs, ['ios', 'bridge-scan'])).files, [], 'prose in markdown is not code');
});

// interview Q1, critic round 1 m4/m5 (run 20261126-1302-1a3c): make-it-ship's own bridge tooling and its tests name DebugBridge, so only a
// repository whose package.json is named make-it-ship leaves those files out; a missing, unnamed or unparseable package.json is another name
test('bridge-scan leaves out make-it-ship\'s own bridge tooling and tests only in a repository named make-it-ship', async () => {
  const { bridgeScan } = await import('../../scripts/lib/ios.mjs');
  const own = ['scripts/lib/commands-ios.mjs', 'scripts/lib/ios.mjs', 'tests/integration/mis-ios-family.test.mjs', 'tests/integration/mis-ios.test.mjs'];
  const files = Object.fromEntries(own.map((p) => [p, "spawnSync('git', ['grep', '-l', 'DebugBridge'])\n"]));
  assert.deepEqual(bridgeScan(makeRepo({ ...files, 'package.json': { name: 'make-it-ship' } })), []);
  for (const pkg of [{ 'package.json': { name: 'my-app' } }, { 'package.json': { version: '1.0.0' } }, {}, { 'package.json': '{ "name": "make-it-ship"' }, { 'package.json': 'null' }]) {
    assert.deepEqual(bridgeScan(makeRepo({ ...files, ...pkg })), own, JSON.stringify(pkg));
  }
  const other = makeRepo({ ...files, 'package.json': { name: 'make-it-ship' }, 'App/Main.swift': 'import DebugBridge\n', 'scripts/lib/commands.mjs': '// DebugBridge\n' });
  assert.deepEqual(bridgeScan(other), ['App/Main.swift', 'scripts/lib/commands.mjs'], 'any other file of a make-it-ship repository');
  assert.deepEqual(bridgeScan(ROOT), [], 'this repository');
});

// G29 (run 20261126-1452-c604): mis ios looks its subcommands up by own key. Before, toString ran Object.prototype.toString (exit 0,
// "[object Object]"), constructor ran Object (exit 0, "[]") and __proto__ failed with "is not a function"; now each prints the usage.
test('G29: mis ios toString, constructor and __proto__ fail with the usage, like an unknown subcommand', () => {
  const dir = makeRepo(), unknown = mis(dir, ['ios', 'nosuch']);
  assert.equal(unknown.code, 1); assert.match(unknown.err, /^mis ios: usage: mis ios </);
  for (const name of ['toString', 'constructor', '__proto__']) {
    const r = mis(dir, ['ios', name]);
    assert.deepEqual([r.code, r.out.replaceAll(name, 'nosuch'), r.err.replaceAll(name, 'nosuch')], [unknown.code, unknown.out, unknown.err], name);
  }
});
