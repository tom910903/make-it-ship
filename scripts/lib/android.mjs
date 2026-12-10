// Android devices and emulators over adb (user decision 2026-10-22, iOS-equivalent scope). No in-app bridge:
// adb reads screens and UI trees and sends input, so there is nothing to remove before shipping.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fail, which } from './cli-util.mjs';

/** An SDK tool (adb, emulator): ANDROID_HOME, ANDROID_SDK_ROOT, the default macOS SDK, then PATH. */
export function sdkTool(name) {
  const sub = name === 'adb' ? 'platform-tools' : 'emulator';
  const roots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, join(homedir(), 'Library/Android/sdk')].filter(Boolean);
  return roots.map((r) => join(r, sub, name)).find(existsSync) ?? name;
}

export function devicesFromAdb(text) {
  return text.split('\n').slice(1).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [serial, state] = l.split(/\s+/);
    return { serial, state, model: /\bmodel:(\S+)/.exec(l)?.[1] ?? null, emulator: serial.startsWith('emulator-') };
  });
}

export function deviceProfile(devices) {
  return devices.some((d) => d.state === 'device' && !d.emulator) ? { devices }
    : { devices, blocked: 'no connected Android device: on-device QA is BLOCKED (emulator results do not count as device verification)' };
}

export function adb(args, opts = {}) {
  return spawnSync(sdkTool('adb'), args, { encoding: 'utf8', timeout: 60000, ...opts });
}

const NO_ADB = 'adb is unavailable (install Android SDK platform-tools): Android QA is BLOCKED';
export function listDevices() {
  const r = adb(['devices', '-l']);
  if (r.status !== 0) return { devices: [], blocked: NO_ADB };
  // A network emulator (e.g. host:5555) has no emulator- serial; the qemu property tells.
  const devices = devicesFromAdb(r.stdout).map((d) => (d.emulator || d.state !== 'device' ? d
    : { ...d, emulator: adb(['-s', d.serial, 'shell', 'getprop', 'ro.kernel.qemu']).stdout.trim() === '1' }));
  return deviceProfile(devices);
}

/** --serial, else the only online device or emulator. X2 (run 20261207-1645-6974): Before, --serial skipped the lookup and with it the
 *  check for adb, so without adb a command failed with adb's own error; now that is BLOCKED too (adb neither in the SDK nor on PATH). */
export function pickSerial(serial) {
  if (serial) return sdkTool('adb') === 'adb' && !which('adb') ? fail(`BLOCKED: ${NO_ADB}`) : serial;
  const online = listDevices().devices.filter((d) => d.state === 'device');
  if (online.length === 1) return online[0].serial;
  return fail(online.length ? `more than one device is online (${online.map((d) => d.serial).join(', ')}): pass --serial <serial>`
    : 'BLOCKED: no online Android device or emulator (mis android avds, then mis android boot <avd>)');
}

const int = (v, name) => {
  if (!/^\d+$/.test(String(v ?? ''))) fail(`${name} must be a non-negative integer`);
  return String(v);
};

/** argv after `adb shell input`; validated because the device shell re-parses it. */
export function inputArgs(action, p) {
  if (action === 'tap') return ['tap', int(p.x, 'x'), int(p.y, 'y')];
  if (action === 'swipe') return ['swipe', ...['x1', 'y1', 'x2', 'y2'].map((k) => int(p[k], k)), int(p.ms ?? 300, 'ms')];
  if (action === 'key') {
    if (!/^(KEYCODE_[A-Z0-9_]+|\d+)$/.test(String(p.key ?? ''))) fail('key must be a KEYCODE_* name or a number');
    return ['keyevent', String(p.key)];
  }
  if (action === 'text') {
    const t = String(p.text ?? '');
    if (!t || !/^[A-Za-z0-9 .,_@:/+=-]+$/.test(t)) fail('text may only contain letters, digits, spaces and . , _ @ : / + = -');
    return ['text', t.replaceAll(' ', '%s')];
  }
  return fail(`unknown input action ${action}`);
}

/** argv after `adb -s <serial> shell` that opens an app's launcher activity. */
export function launchArgs(pkg) {
  if (!/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(String(pkg ?? ''))) fail('package must look like com.example.app');
  return ['monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'];
}

/** Frame statistics from `dumpsys gfxinfo <pkg>` (total and janky frames, frame-time percentiles in ms); null when the app is not running. */
export function parseGfx(text) {
  if (/No process found/i.test(text) || !/Total frames rendered/.test(text)) return null;
  const num = (re) => { const m = text.match(re); return m ? Number(m[1]) : null; };
  return { totalFrames: num(/Total frames rendered:\s*(\d+)/), jankyFrames: num(/^Janky frames:\s*(\d+)/m), jankyPercent: num(/^Janky frames:\s*\d+\s*\(([\d.]+)%\)/m),
    percentilesMs: Object.fromEntries([50, 90, 95, 99].map((p) => [`p${p}`, num(new RegExp(`^${p}th percentile:\\s*(\\d+)ms`, 'm'))])) };
}

/** An app's layer names from `dumpsys SurfaceFlinger --list`: Android 14+ prints RequestedLayerState{<name> parentId=…}, older
 * Android one name per line. A 3D scene in a SurfaceView or a child surface (GL, Vulkan) is one of these layers, not a HWUI frame. */
export function packageLayers(list, pkg) {
  const mine = new RegExp(`(^|[^\\w.])${pkg.replace(/\./g, '\\.')}/`);
  return [...new Set(String(list).split(/\r?\n/).map((l) => {
    const m = l.match(/^RequestedLayerState\{(.*)$/);
    return (m ? m[1].replace(/ parentId=.*$/, '').replace(/\}$/, '') : l).trim();
  }).filter((n) => n && mine.test(n)))];
}

const NOT_PRESENTED = '9223372036854775807';
/** `dumpsys SurfaceFlinger --latency <layer>`: frames presented in its window (the last 127) and their rate from actualPresent. */
export function latencyFps(text) {
  const t = String(text).trim().split(/\r?\n/).slice(1).map((l) => l.trim().split(/\s+/)[1]).filter((v) => v && v !== '0' && v !== NOT_PRESENTED).map(Number);
  if (t.length < 2) return { frames: t.length, fps: 0 };
  const span = Math.max(...t) - Math.min(...t);
  return { frames: t.length, fps: span > 0 ? Math.round((t.length - 1) * 1e10 / span) / 10 : 0 };
}

const ok = (r, what) => (r.status === 0 ? r : fail(`adb ${what} failed: ${String(r.stderr || r.error?.message || '').trim()}`));
export const screenshot = (serial) => ok(adb(['-s', serial, 'exec-out', 'screencap', '-p'], { encoding: 'buffer' }), 'screencap').stdout;
export const uiXml = (serial) => ok(adb(['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty']), 'uiautomator dump').stdout;
export const uiNodes = (serial) => nodesFromUiXml(uiXml(serial));
export const input = (serial, action, p) => { ok(adb(['-s', serial, 'shell', 'input', ...inputArgs(action, p)]), `input ${action}`); };
export const launch = (serial, pkg) => { ok(adb(['-s', serial, 'shell', ...launchArgs(pkg)]), 'launch'); };

const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => XML_ENT[e]);

export function nodesFromUiXml(xml) {
  return [...xml.matchAll(/<node\b([^>]*?)\/?>/g)].map(([, attrs]) => {
    const a = (k) => unxml(new RegExp(`\\s${k}="([^"]*)"`).exec(attrs)?.[1] ?? '');
    const [x1, y1, x2, y2] = (a('bounds').match(/\d+/g) ?? [0, 0, 0, 0]).map(Number);
    return { text: a('text'), id: a('resource-id'), desc: a('content-desc'), class: a('class'), clickable: a('clickable') === 'true',
      center: [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)] };
  });
}

// G2 (run 20261130-1139-c5b5): Before, an Android screen's accessibility needed the Accessibility Scanner on the device; now
// mis android a11y lints the uiautomator dump mis android ui reads. Targets are clickable or long-clickable nodes with an area: one
// is unlabeled when neither it nor a node inside it has a text, content-desc or hint, and small when a side is under 48dp (px*160/dpi,
// compared unrounded: 125px at 420 dpi is 47.6dp; dp is rounded to one decimal only in the output). A dump without a <hierarchy>
// holding a <node> (uiautomator prints an ERROR line instead while the screen moves) fails with its first line, never as a clean screen;
// at most 200 characters of it, since a real dump is one line and a cut-off one would put all of it in the message.
export function a11yFindings(xml, dpi) {
  const tree = /<hierarchy\b[^>]*>([\s\S]*)<\/hierarchy>/.exec(xml)?.[1] ?? '';
  if (!/<node\b/.test(tree)) fail(`the uiautomator dump has no <hierarchy> with a <node>: ${String(xml).trim().split('\n')[0].slice(0, 200) || '(empty)'}`);
  const nodes = [], open = [];
  for (const [tag, attrs, self] of tree.matchAll(/<node\b([^>]*?)(\/?)>|<\/node>/g)) {
    if (tag === '</node>') { open.pop(); continue; }
    const a = (k) => unxml(new RegExp(`\\s${k}="([^"]*)"`).exec(attrs)?.[1] ?? '');
    const [x1, y1, x2, y2] = (a('bounds').match(/-?\d+/g) ?? [0, 0, 0, 0]).map(Number);
    const n = { class: a('class'), id: a('resource-id'), text: a('text'), desc: a('content-desc'), package: a('package'), bounds: [x1, y1, x2, y2], w: x2 - x1, h: y2 - y1,
      target: a('clickable') === 'true' || a('long-clickable') === 'true', labeled: [a('text'), a('content-desc'), a('hint')].some((v) => v.trim()) };
    if (n.labeled) for (const p of open) p.labeled = true; // a label inside a clickable labels it
    nodes.push(n);
    if (!self) open.push(n);
  }
  const dp = (px) => (px * 160) / dpi, round = (v) => Math.round(v * 10) / 10;
  const show = (n) => ({ class: n.class, id: n.id, text: n.text, desc: n.desc, package: n.package, bounds: n.bounds, dp: [round(dp(n.w)), round(dp(n.h))] });
  const targets = nodes.filter((n) => n.target && n.w > 0 && n.h > 0);
  const unlabeled = targets.filter((n) => !n.labeled).map(show), smallTargets = targets.filter((n) => dp(n.w) < 48 || dp(n.h) < 48).map(show);
  return { ok: !unlabeled.length && !smallTargets.length, unlabeled, smallTargets };
}

/** dpi from `wm density`: the Override line first, then Physical; null when it has neither. */
export const wmDensity = (out) => Number((/Override density:\s*(\d+)/.exec(out) ?? /Physical density:\s*(\d+)/.exec(out))?.[1]) || null;
/** The screen's dpi, `sh(...args)` giving the output of `adb -s <serial> shell <args>`: wm density, else getprop ro.sf.lcd_density, else fail. */
export const screenDensity = (sh) => wmDensity(sh('wm', 'density'))
  ?? (Number(/^\s*(\d+)\s*$/.exec(sh('getprop', 'ro.sf.lcd_density'))?.[1]) || fail('cannot read the screen density (wm density, getprop ro.sf.lcd_density)'));
