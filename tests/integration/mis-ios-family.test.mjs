// iOS device family — no device is BLOCKED, ios sync shows the diff and applies only with --apply,
// the QA relay binds loopback by default and needs a minted token on the tailnet listener (stub tailscale, stub bridge).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, chmodSync, cpSync, statSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, mis, fakeHome, ROOT, SYS_PATH } from '../helpers.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const STUB = fileURLToPath(new URL('../fixtures/http-stub.mjs', import.meta.url));
let server, base;
before(async () => {
  server = spawn(process.execPath, [STUB], { stdio: ['ignore', 'pipe', 'inherit'] });
  base = `http://127.0.0.1:${String((await once(server.stdout, 'data'))[0]).trim()}`;
});
after(() => server.kill());

test('without a connected device, device QA is BLOCKED (xcrun devicectl stub fails)', () => {
  const h = fakeHome();
  writeFileSync(join(h.bin, 'xcrun'), '#!/bin/sh\nexit 1\n'); chmodSync(join(h.bin, 'xcrun'), 0o755);
  const r = ok(mis(makeRepo(), ['ios', 'devices'], { env: { ...h.env, PATH: `${h.bin}:${SYS_PATH}` } }));
  assert.deepEqual(r.devices, []); assert.match(r.blocked, /BLOCKED/);
});

test('mis ios sync shows the template diff and overwrites only with --apply', () => {
  const dir = makeRepo();
  cpSync(join(ROOT, 'templates/ios-debug-bridge'), join(dir, 'Bridge'), { recursive: true });
  const swift = join(dir, 'Bridge/Sources/DebugBridge/DebugBridge.swift');
  writeFileSync(swift, readFileSync(swift, 'utf8').replace('#endif', '// local edit\n#endif'));
  const d = ok(mis(dir, ['ios', 'sync']));
  assert.deepEqual(d.changed, ['Sources/DebugBridge/DebugBridge.swift']);
  assert.match(d.diff, /-\/\/ local edit/);
  assert.match(readFileSync(swift, 'utf8'), /local edit/, 'not applied without --apply');
  assert.deepEqual(ok(mis(dir, ['ios', 'sync', '--apply'])).applied, ['Sources/DebugBridge/DebugBridge.swift']);
  assert.equal(readFileSync(swift, 'utf8'), readFileSync(join(ROOT, 'templates/ios-debug-bridge/Sources/DebugBridge/DebugBridge.swift'), 'utf8'));
  assert.deepEqual(ok(mis(dir, ['ios', 'sync'])).changed, []);
  assert.match(mis(makeRepo(), ['ios', 'sync']).err, /no debug bridge copy/);
});

test('mis ios daemon relays loopback traffic to the bridge; the tailnet listener needs a minted, unexpired token; stop ends it', async () => {
  const h = fakeHome();
  writeFileSync(join(h.bin, 'tailscale'), '#!/bin/sh\necho 127.0.0.1\n'); chmodSync(join(h.bin, 'tailscale'), 0o755);
  const env = { ...h.env, PATH: `${h.bin}:${SYS_PATH}` };
  const dir = makeRepo();
  assert.match(mis(dir, ['ios', 'daemon', 'start'], { env }).err, /BLOCKED: --target/);
  try {
    const s = ok(mis(dir, ['ios', 'daemon', 'start', '--target', base, '--port', '0', '--tailnet'], { env }));
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/ok`)).status, 200, 'loopback needs no token');
    const remote = `http://${s.tailnet}:${s.tailnetPort}/ok`;
    assert.equal((await fetch(remote)).status, 401);
    const m = ok(mis(dir, ['ios', 'mint', 'agent1'], { env }));
    assert.equal(statSync(join(h.state, 'ios-qa/allowlist.json')).mode & 0o777, 0o600);
    assert.doesNotMatch(readFileSync(join(h.state, 'ios-qa/allowlist.json'), 'utf8'), new RegExp(m.token), 'only the hash is stored');
    assert.equal((await fetch(remote, { headers: { authorization: `Bearer ${m.token}` } })).status, 200);
    ok(mis(dir, ['ios', 'tokens', 'revoke', 'agent1'], { env }));
    assert.equal((await fetch(remote, { headers: { authorization: `Bearer ${m.token}` } })).status, 401);
    assert.equal(ok(mis(dir, ['ios', 'daemon', 'status'], { env })).running, true);
  } finally {
    assert.equal(ok(mis(dir, ['ios', 'daemon', 'stop'], { env })).stopped, true);
  }
  assert.equal(ok(mis(dir, ['ios', 'daemon', 'status'], { env })).running, false);
  const local = ok(mis(dir, ['ios', 'daemon', 'start', '--target', base, '--port', '0'], { env }));
  try { assert.equal(local.tailnet, undefined, 'loopback only by default'); } finally { ok(mis(dir, ['ios', 'daemon', 'stop'], { env })); }
});

// G2 (run 20261130-1139-c5b5): mis ios shot and reduced-motion on a simulator, through a node stub of xcrun first on PATH (macOS has a
// real /usr/bin/xcrun in SYS_PATH). Its defaults acts like the real one, measured on this Mac: a boolean reads as 1 or 0, write -bool
// takes only true/false/yes/no in any case (anything else exits 255), and read, read-type and delete of an absent key exit 1.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const A = 'DE2789F4-877F-42A3-B94D-B40BE72656A2', B = 'CBC869EC-E318-401F-8C6B-0D1171EE33ED', KEY = 'com.apple.Accessibility ReduceMotionEnabled';
const booted = (...ids) => ({ 'com.apple.CoreSimulator.SimRuntime.iOS-26-0': ids.map((udid, i) => ({ udid, name: `iPhone ${i}`, state: 'Booted', isAvailable: true })) });
const dflt = (udid, verb, ...v) => ['simctl', 'spawn', udid, 'defaults', verb, ...KEY.split(' '), ...v];

/** Stub xcrun: logs argv as JSON lines; simctl list devices booted -j prints { devices }; io screenshot writes a PNG to its last argument;
 *  spawn <udid> defaults read|read-type|write|delete <domain> <key> keeps { "<udid> <domain> <key>": true|false|number } in <home>/prefs.json;
 *  while <home>/no-read-type exists, read-type exits 1; while <home>/no-delete exists, delete exits 1 and deletes nothing; when
 *  <home>/fail-read exists, the next read removes it and exits 1. */
function simHome(devices, prefs = {}) {
  const h = fakeHome(), log = join(h.home, 'xcrun.log'), file = join(h.home, 'prefs.json');
  writeFileSync(file, JSON.stringify(prefs));
  writeFileSync(join(h.bin, 'xcrun'), `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const die = (code, msg) => { process.stderr.write(msg + '\\n'); process.exit(code); };
if (a.join(' ') === 'simctl list devices booted -j') process.stdout.write(${JSON.stringify(JSON.stringify({ devices }))});
else if (a[1] === 'io' && a[3] === 'screenshot') fs.writeFileSync(a.at(-1), Buffer.from(${JSON.stringify(PNG)}, 'base64'));
else if (a[1] === 'spawn' && a[3] === 'defaults') {
  const [verb, domain, key, type, v] = a.slice(4), id = a[2] + ' ' + domain + ' ' + key, p = JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8'));
  const failRead = ${JSON.stringify(join(h.home, 'fail-read'))};
  if (verb === 'read' && fs.existsSync(failRead)) { fs.rmSync(failRead); die(1, 'read failed'); }
  if (verb === 'delete' && fs.existsSync(${JSON.stringify(join(h.home, 'no-delete'))})) die(1, 'delete failed');
  if (verb !== 'write' && !(id in p)) die(1, "Error: Could not find key '" + key + "' in domain '" + domain + "'.");
  if (verb === 'read') process.stdout.write(String(typeof p[id] === 'boolean' ? Number(p[id]) : p[id]) + '\\n');
  else if (verb === 'read-type') { if (fs.existsSync(${JSON.stringify(join(h.home, 'no-read-type'))})) die(1, 'read-type failed'); process.stdout.write('Type is ' + (typeof p[id] === 'boolean' ? 'boolean' : 'integer') + '\\n'); }
  else if (verb === 'delete') delete p[id];
  else if (type === '-bool' && /^(true|false|yes|no)$/i.test(v)) p[id] = /^(true|yes)$/i.test(v);
  else if (type === '-int') p[id] = Number(v);
  else die(255, "Command line interface to a user's defaults.");
  fs.writeFileSync(${JSON.stringify(file)}, JSON.stringify(p));
} else die(64, 'stub xcrun: unexpected ' + a.join(' '));
`);
  chmodSync(join(h.bin, 'xcrun'), 0o755);
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const env = { ...h.env, PATH: `${h.bin}:${SYS_PATH}` };
  return { ...h, env, calls, prefs: () => JSON.parse(readFileSync(file, 'utf8')), rm: (dir, ...a) => ok(mis(dir, ['ios', 'reduced-motion', ...a], { env })) };
}

test('ios shot: the one booted iOS simulator (a booted watch does not count) to the state home\'s ios-qa/shots, or to the --out file', () => {
  const s = simHome({ ...booted(A), 'com.apple.CoreSimulator.SimRuntime.watchOS-26-0': [{ udid: B, name: 'Watch', state: 'Booted', isAvailable: true }] }), dir = makeRepo();
  const def = ok(mis(dir, ['ios', 'shot'], { env: s.env }));
  assert.deepEqual([def.udid, def.simulator], [A, true]);
  assert.ok(def.path.startsWith(join(s.state, 'ios-qa', 'shots') + '/'), def.path);
  assert.equal(readFileSync(def.path).toString('base64'), PNG);
  assert.deepEqual(ok(mis(dir, ['ios', 'shot', '--out', 'shot.png'], { env: s.env })), { udid: A, path: join(dir, 'shot.png'), simulator: true });
  assert.equal(readFileSync(join(dir, 'shot.png')).toString('base64'), PNG);
  assert.deepEqual(s.calls().filter((c) => c[1] === 'io'), [['simctl', 'io', A, 'screenshot', '--type=png', def.path], ['simctl', 'io', A, 'screenshot', '--type=png', join(dir, 'shot.png')]]);
});

test('ios simulator target: none booted is BLOCKED, two booted need --udid, a bad --udid or subcommand is refused before xcrun runs', () => {
  const dir = makeRepo(), none = simHome(booted());
  for (const a of [['shot'], ['reduced-motion', 'status'], ['reduced-motion', 'on', '--udid', A]]) {
    const r = mis(dir, ['ios', ...a], { env: none.env });
    assert.equal(r.code, 1, a.join(' ')); assert.match(r.err, /^mis ios: BLOCKED: no booted iOS simulator/, a.join(' '));
  }
  const two = simHome(booted(A, B));
  for (const a of [['shot'], ['reduced-motion', 'status']]) assert.match(mis(dir, ['ios', ...a], { env: two.env }).err, /more than one iOS simulator is booted \(.*\): pass --udid <udid>/, a.join(' '));
  assert.equal(ok(mis(dir, ['ios', 'shot', '--udid', B], { env: two.env })).udid, B);
  assert.match(mis(dir, ['ios', 'shot', '--udid', '0CC4B170-0091-404A-AA32-C84BDF31591A'], { env: two.env }).err, /no booted iOS simulator has the UDID 0CC4B170/);
  const fresh = simHome(booted(A));
  for (const bad of [['shot', '--udid', 'booted'], ['shot', '--udid', `${A};reboot`], ['reduced-motion', 'on', '--udid', '../x'], ['reduced-motion', 'maybe']]) {
    const r = mis(dir, ['ios', ...bad], { env: fresh.env });
    assert.equal(r.code, 1, bad.join(' '));
    assert.match(r.err, bad[1] === 'maybe' ? /usage: mis ios reduced-motion on\|off\|status/ : /--udid must be a simulator UDID/, bad.join(' '));
  }
  assert.match(mis(dir, ['ios', 'nosuch'], { env: fresh.env }).err, /\|shot \[--udid <udid>\] \[--out f\.png\]\|reduced-motion on\|off\|status \[--udid <udid>\]>$/m, 'the mis ios usage names them');
  assert.deepEqual(fresh.calls(), [], 'xcrun never ran');
});

test('ios shot and reduced-motion: without xcrun simctl (exit 72) or without xcrun they are BLOCKED, never the real /usr/bin/xcrun', () => {
  const h = fakeHome(), dir = makeRepo();
  writeFileSync(join(h.bin, 'xcrun'), `#!${process.execPath}\nprocess.stderr.write('xcrun: error: unable to find utility "simctl", not a developer tool or in PATH\\n');\nprocess.exit(72);\n`);
  chmodSync(join(h.bin, 'xcrun'), 0o755);
  for (const PATH of [`${h.bin}:${SYS_PATH}`, h.home]) {
    for (const a of [['shot'], ['reduced-motion', 'on'], ['reduced-motion', 'status', '--udid', A]]) {
      const r = mis(dir, ['ios', ...a], { env: { ...h.env, PATH } });
      assert.equal(r.code, 1, a.join(' ')); assert.match(r.err, /^mis ios: BLOCKED: xcrun simctl is unavailable/, `${PATH}: ${a.join(' ')}`);
    }
  }
});

test('ios reduced-motion: an absent key → on → off deletes it; status before and after on; read decides absence, before read-type', () => {
  const s = simHome(booted(A)), dir = makeRepo();
  assert.deepEqual(s.rm(dir, 'status'), { udid: A, enabled: false, saved: null, simulator: true });
  const { next, ...on } = s.rm(dir, 'on');
  assert.deepEqual(on, { udid: A, enabled: true, saved: { value: null, type: null }, simulator: true });
  assert.match(next, /after a relaunch/);
  assert.deepEqual(s.prefs(), { [`${A} ${KEY}`]: true });
  assert.deepEqual(s.rm(dir, 'status'), { udid: A, enabled: true, saved: { value: null, type: null }, simulator: true });
  const off = s.rm(dir, 'off');
  assert.deepEqual([off.udid, off.enabled, off.restored, off.simulator, off.note], [A, false, { value: null, type: null }, true, undefined]);
  assert.match(off.next, /after a relaunch/);
  assert.deepEqual(s.prefs(), {}, 'the key on found absent is deleted');
  assert.deepEqual(JSON.parse(readFileSync(join(s.state, 'ios-motion.json'), 'utf8')), {}, 'off forgets it');
  // X3 (run 20261207-1645-6974): off deletes first and reads the value back afterwards (before, it read the key first)
  assert.deepEqual(s.calls().filter((c) => c[1] === 'spawn'), [dflt(A, 'read'), dflt(A, 'read'), dflt(A, 'write', '-bool', 'true'), dflt(A, 'read'), dflt(A, 'read'), dflt(A, 'delete'), dflt(A, 'read')]);
});

// G2 (run 20261130-1139-c5b5, final quality review nice 1): before, off ran defaults delete on a key already gone (an erased simulator,
// a manual defaults delete), which exits 1, so off failed every time and kept the entry. X3 (run 20261207-1645-6974): off deletes first
// again, and such a failed delete is no error once a read finds the key gone: off exits 0 and forgets the entry (before X3 it ran no delete).
test('ios reduced-motion: when the key on found absent was deleted from outside, off\'s delete fails, a read finds no key, and off exits 0 and forgets the entry', () => {
  const s = simHome(booted(A)), dir = makeRepo();
  assert.deepEqual(s.rm(dir, 'on').saved, { value: null, type: null });
  writeFileSync(join(s.home, 'prefs.json'), '{}');
  const before = s.calls().length, off = s.rm(dir, 'off');
  assert.deepEqual([off.enabled, off.restored, off.note], [false, { value: null, type: null }, undefined]);
  assert.deepEqual(JSON.parse(readFileSync(join(s.state, 'ios-motion.json'), 'utf8')), {}, 'off forgets it');
  assert.deepEqual(s.prefs(), {});
  assert.deepEqual(s.calls().slice(before).filter((c) => c[1] === 'spawn'), [dflt(A, 'delete'), dflt(A, 'read'), dflt(A, 'read')], 'the failed delete, the read that finds no key, the read back');
});

// X3 (run 20261207-1645-6974): Before, off read the key on found absent first and deleted it only when that read found it, so one failed
// read left Reduce Motion on and still forgot the entry (the 1.4.0 CHANGELOG's left-for-later item); now off deletes first and reads back.
test('ios reduced-motion: a read that fails at off does not keep Reduce Motion on: off deletes the key on found absent first', () => {
  const s = simHome(booted(A)), dir = makeRepo();
  assert.deepEqual(s.rm(dir, 'on').saved, { value: null, type: null });
  writeFileSync(join(s.home, 'fail-read'), '');
  assert.deepEqual(s.rm(dir, 'off').restored, { value: null, type: null });
  assert.deepEqual(s.prefs(), {}, 'the key is deleted');
  assert.deepEqual(JSON.parse(readFileSync(join(s.state, 'ios-motion.json'), 'utf8')), {}, 'off forgets it');
});

// X3: a delete that fails while the key is still there is an error: off exits 1 and keeps the entry, so the next off deletes it (passes
// before the fix too: then the first read found the key and the delete failed the same way).
test('ios reduced-motion: a delete that fails while the key is still there fails off and keeps the entry for the next off', () => {
  const s = simHome(booted(A)), dir = makeRepo();
  assert.deepEqual(s.rm(dir, 'on').saved, { value: null, type: null });
  writeFileSync(join(s.home, 'no-delete'), '');
  const r = mis(dir, ['ios', 'reduced-motion', 'off'], { env: s.env });
  assert.equal(r.code, 1); assert.match(r.err, new RegExp(`^mis ios: xcrun simctl spawn ${A} defaults delete failed: delete failed$`, 'm'));
  assert.deepEqual([s.prefs(), JSON.parse(readFileSync(join(s.state, 'ios-motion.json'), 'utf8'))], [{ [`${A} ${KEY}`]: true }, { [A]: { value: null, type: null } }], 'Reduce Motion is still on and the entry is kept');
  rmSync(join(s.home, 'no-delete'));
  assert.equal(s.rm(dir, 'off').enabled, false);
  assert.deepEqual([s.prefs(), JSON.parse(readFileSync(join(s.state, 'ios-motion.json'), 'utf8'))], [{}, {}]);
});

test('ios reduced-motion: off puts the value back with its type (integer 0 as -int 0, true as -bool true); a second on keeps the first saved value', () => {
  const s = simHome(booted(A), { [`${A} ${KEY}`]: 0 }), dir = makeRepo();
  assert.deepEqual(s.rm(dir, 'on').saved, { value: '0', type: 'integer' });
  assert.deepEqual(s.rm(dir, 'on').saved, { value: '0', type: 'integer' }, 'the second on keeps the first saved value');
  assert.deepEqual(s.rm(dir, 'off').restored, { value: '0', type: 'integer' });
  assert.deepEqual(s.prefs(), { [`${A} ${KEY}`]: 0 }, 'integer 0 again, not false');
  assert.deepEqual(s.calls().filter((c) => c[1] === 'spawn'), [dflt(A, 'read'), dflt(A, 'read-type'), dflt(A, 'write', '-bool', 'true'), dflt(A, 'read'),
    dflt(A, 'write', '-bool', 'true'), dflt(A, 'read'), dflt(A, 'write', '-int', '0'), dflt(A, 'read')]);
  const t = simHome(booted(A), { [`${A} ${KEY}`]: true });
  assert.deepEqual(t.rm(dir, 'on').saved, { value: '1', type: 'boolean' });
  assert.equal(t.rm(dir, 'off').enabled, true);
  assert.deepEqual(t.prefs(), { [`${A} ${KEY}`]: true }, 'a boolean true again (the stub, like defaults, refuses -bool 1)');
});

test('ios reduced-motion: when read-type fails, 0 goes back as -bool false and off says the type was not read; off with nothing saved changes nothing and says so', () => {
  const s = simHome(booted(A), { [`${A} ${KEY}`]: 0 }), dir = makeRepo();
  writeFileSync(join(s.home, 'no-read-type'), '');
  assert.deepEqual(s.rm(dir, 'on').saved, { value: '0', type: null });
  const off = s.rm(dir, 'off');
  assert.deepEqual([off.enabled, off.restored], [false, { value: '0', type: null }]);
  assert.match(off.note, /type was not read/);
  assert.deepEqual(s.prefs(), { [`${A} ${KEY}`]: false }, '0 went back as -bool false');
  const seen = s.calls().length, none = s.rm(dir, 'off');
  assert.deepEqual([none.udid, none.enabled, none.restored, none.simulator, none.next], [A, false, null, true, undefined]);
  assert.match(none.note, /nothing saved.*nothing changed/);
  assert.deepEqual(s.calls().slice(seen).filter((c) => ['write', 'delete'].includes(c[4])), [], 'no write or delete');
  assert.deepEqual(s.prefs(), { [`${A} ${KEY}`]: false });
});

test('ios reduced-motion: --udid in another letter case finds the value saved under the listed UDID', () => {
  const s = simHome(booted(A, B), { [`${B} ${KEY}`]: 0 }), dir = makeRepo();
  assert.deepEqual(s.rm(dir, 'on', '--udid', B.toLowerCase()).saved, { value: '0', type: 'integer' });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(s.state, 'ios-motion.json'), 'utf8'))), [B], 'stored under the listed UDID');
  assert.deepEqual(s.rm(dir, 'status', '--udid', B.toLowerCase()), { udid: B, enabled: true, saved: { value: '0', type: 'integer' }, simulator: true });
  assert.deepEqual(s.rm(dir, 'off', '--udid', B.slice(0, 8).toLowerCase() + B.slice(8)).restored, { value: '0', type: 'integer' });
  assert.deepEqual(s.prefs(), { [`${B} ${KEY}`]: 0 });
  assert.ok(s.calls().filter((c) => c[1] === 'spawn').every((c) => c[2] === B), 'xcrun gets the listed UDID');
});
