// M9-D D4: iOS device family beyond devices/bridge-scan (absorbs gstack ios-sync, gstack-ios-qa-daemon, -mint).
// sync shows the template diff and overwrites only with --apply (guard asks). The relay binds loopback by default;
// --tailnet (and minting tokens for it) exposes it to other machines on your tailnet and always asks.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, flag, bool, rootOf } from './cli-util.mjs';
import { relayFamily } from './relay-daemon.mjs';
import { readHome, writeHome } from './home.mjs';

const TEMPLATE = fileURLToPath(new URL('../../templates/ios-debug-bridge', import.meta.url));
const RELAY = fileURLToPath(new URL('./ios-relay.mjs', import.meta.url));
const files = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), base) : [relative(base, join(dir, e.name))]));

/** The project's copy of the bridge: the directory holding Sources/DebugBridge/DebugBridge.swift.
 *  sm8 (run 20261207-1645-6974): Before, mis ios sync ran an agent-written core.fsmonitor here; now off (the empty value, O5) */
function bridgeCopy(root) {
  const r = spawnSync('git', ['-c', 'core.fsmonitor=', 'ls-files', '--cached', '--others', '--exclude-standard', '*Sources/DebugBridge/DebugBridge.swift'], { cwd: root, encoding: 'utf8' });
  return r.stdout.split('\n').filter(Boolean).map((f) => resolve(root, f, '../../..')).find((d) => d !== TEMPLATE) ?? null;
}

function sync(args, cwd) {
  const apply = bool(args, '--apply'), destArg = flag(args, '--dest');
  const root = rootOf(cwd), dest = destArg ? resolve(cwd, destArg) : bridgeCopy(root);
  if (!dest || !existsSync(dest)) fail(`no debug bridge copy found in this project (pass --dest <dir>; the template is ${TEMPLATE})`);
  const changed = files(TEMPLATE).filter((f) => !existsSync(join(dest, f)) || readFileSync(join(dest, f), 'utf8') !== readFileSync(join(TEMPLATE, f), 'utf8'));
  const diff = spawnSync('git', ['diff', '--no-index', '--no-color', '--', dest, TEMPLATE], { encoding: 'utf8' }).stdout;
  if (!apply) return { dest, template: TEMPLATE, changed, diff, next: changed.length ? 'Show the user the diff; update only with their OK: mis ios sync --apply (with the guard on it asks the user; with it off (the default) nothing asks first, so do it only when the user asked for it in this conversation).' : 'Up to date.' };
  for (const f of changed) cpSync(join(TEMPLATE, f), join(dest, f));
  return { dest, applied: changed, next: 'Rebuild the app; run mis ios bridge-scan before shipping.' };
}

// ---------------------------------------------------------------- relay daemon and tokens

const relay = relayFamily('ios');

async function daemon([sub, ...argv]) {
  const args = [...argv];
  if (sub === 'status') return relay.status();
  if (sub === 'stop') return relay.stop();
  if (sub !== 'start') fail('usage: mis ios daemon start --target <bridge url> [--port 9099] [--tailnet] | status | stop');
  const target = flag(args, '--target'), port = Number(flag(args, '--port') ?? 9099), tailnet = bool(args, '--tailnet');
  // shortcut: the device bridge URL is given by the user; CoreDevice tunnel discovery of the bridge is not implemented.
  if (!target || !/^http:\/\//.test(target)) fail('BLOCKED: --target <http://device-bridge-url> is required (start the app with the DEBUG bridge on a connected device; mis ios devices)');
  const tailnetAddr = tailnet ? relay.tailnetAddr() : null;
  return relay.start(RELAY, { target, port, tailnetAddr, tailnetPort: tailnet ? Number(flag(args, '--tailnet-port') ?? 0) : null });
}

// ---------------------------------------------------------------- simulator: screenshot and reduced motion

// G2 (run 20261130-1139-c5b5): Before, the skill had the agent type simctl lines and remember the old reduced-motion value itself;
// now shot and reduced-motion act on the one booted iOS simulator (or --udid), and off puts back what on replaced, with its type.
const xcrun = (args) => spawnSync('xcrun', args, { encoding: 'utf8', timeout: 60000 });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const relaunch = (udid) => `apps see the change after a relaunch: xcrun simctl terminate ${udid} <bundle id>, then xcrun simctl launch ${udid} <bundle id>`;

/** The listed UDID of --udid (a UUID, checked before xcrun runs, in any letter case) or of the one booted iOS simulator. */
function simulator(want) {
  if (want !== undefined && !UUID.test(want)) fail('--udid must be a simulator UDID, a UUID (xcrun simctl list devices booted)');
  const r = xcrun(['simctl', 'list', 'devices', 'booted', '-j']);
  if (r.status !== 0) fail(`BLOCKED: xcrun simctl is unavailable (Xcode with an iOS simulator runtime is required): ${(r.stderr || r.error?.message || '').trim()}`);
  const booted = Object.entries(JSON.parse(r.stdout).devices).filter(([rt]) => rt.includes('.SimRuntime.iOS-')).flatMap(([, ds]) => ds).filter((d) => d.state === 'Booted');
  const names = booted.map((d) => `${d.name} ${d.udid}`).join(', ');
  if (!booted.length) fail('BLOCKED: no booted iOS simulator (boot one in Simulator, or xcrun simctl boot <udid>)');
  if (want) return booted.find((d) => d.udid.toLowerCase() === want.toLowerCase())?.udid ?? fail(`no booted iOS simulator has the UDID ${want} (booted: ${names})`);
  return booted.length === 1 ? booted[0].udid : fail(`more than one iOS simulator is booted (${names}): pass --udid <udid>`);
}

function shot(args, cwd) {
  const want = flag(args, '--udid'), outArg = flag(args, '--out'), udid = simulator(want);
  const out = resolve(cwd, outArg ?? join(relay.home(), 'shots', `${udid}-${Date.now()}.png`));
  mkdirSync(dirname(out), { recursive: true });
  const r = xcrun(['simctl', 'io', udid, 'screenshot', '--type=png', out]);
  if (r.status !== 0) fail(`xcrun simctl io screenshot failed: ${r.stderr.trim()}`);
  return { udid, path: out, simulator: true };
}

// on saves what it replaces once per simulator as { value, type } (value null: no key; type null: read-type failed), only after its
// write worked; off writes it back with its type (defaults read prints a boolean as 1 or 0, and write -bool takes only true, false,
// yes or no) or deletes the key, then forgets it. A delete exits 1 when the key is gone (say on an erased simulator): that is no error
// once a read finds no key; with the key still there, change runs it once more and, if it fails again, stops with its error and keeps
// the entry.
// X3 (run 20261207-1645-6974): Before, off read first and deleted only a key that read found, so a failed read left Reduce Motion on
// and still forgot the entry; now it deletes first and reads back afterwards.
// shortcut: a delete and the read after it that both fail for another reason (the simulator shut down between them) count as a key gone,
// tell the read's not-found error apart if that turns up.
// shortcut: a value of another type (float, string) would go back as -bool; add its write flag if a runtime ever stores one.
const typed = ({ value, type }) => (type === 'integer' ? ['-int', value] : ['-bool', value === '1' ? 'true' : 'false']);
function reducedMotion(args) {
  const want = flag(args, '--udid'), [sub] = args;
  if (!['on', 'off', 'status'].includes(sub)) fail('usage: mis ios reduced-motion on|off|status [--udid <udid>]');
  const udid = simulator(want);
  const defaults = (verb, ...v) => xcrun(['simctl', 'spawn', udid, 'defaults', verb, 'com.apple.Accessibility', 'ReduceMotionEnabled', ...v]);
  const change = (verb, ...v) => { const r = defaults(verb, ...v); if (r.status !== 0) fail(`xcrun simctl spawn ${udid} defaults ${verb} failed: ${r.stderr.trim()}`); };
  const read = (verb = 'read') => { const r = defaults(verb); return r.status === 0 ? r.stdout.trim() : null; }; // absent: read exits non-zero
  const all = readHome('ios-motion.json', {}) ?? {}, saved = Object.hasOwn(all, udid) ? all[udid] : null;
  const result = (o) => ({ udid, enabled: Number(read() ?? 0) !== 0, ...o, simulator: true });
  if (sub === 'status') return result({ saved });
  if (sub === 'on') {
    const value = saved ? null : read();
    const keep = saved ?? { value, type: value === null ? null : /^Type is (\w+)/.exec(read('read-type'))?.[1] ?? null };
    change('write', '-bool', 'true');
    if (!saved) writeHome('ios-motion.json', { ...all, [udid]: keep });
    return result({ saved: keep, next: relaunch(udid) });
  }
  if (!saved) return result({ restored: null, note: 'nothing saved for this simulator, so nothing changed (on saves the value it replaces)' });
  if (saved.value === null) { if (defaults('delete').status !== 0 && read() !== null) change('delete'); } else change('write', ...typed(saved));
  const { [udid]: _, ...rest } = all;
  writeHome('ios-motion.json', rest);
  const unread = saved.value !== null && saved.type === null;
  return result({ restored: saved, next: relaunch(udid), ...(unread && { note: `the type was not read (defaults read-type failed at on), so ${saved.value} went back as -bool ${typed(saved)[1]}` }) });
}

export const iosExtra = { sync: (a, cwd) => sync([...a], cwd), daemon: (a) => daemon(a), mint: (a) => relay.mint(a), tokens: (a) => relay.tokens(a),
  shot: (a, cwd) => shot([...a], cwd), 'reduced-motion': (a) => reducedMotion([...a]) };
