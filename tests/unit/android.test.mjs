// Android device support (user decision 2026-10-22): adb output parsing, emulator vs device, and input validation
// (the device shell re-parses `input text`, so shell metacharacters must never reach it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devicesFromAdb, deviceProfile, inputArgs, nodesFromUiXml } from '../../scripts/lib/android.mjs';

const ADB = `List of devices attached
emulator-5554          device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64a transport_id:1
R5CT1234ABC            device usb:1-1 product:o1sks model:SM_G991N device:o1s transport_id:2
192.168.0.9:5555       unauthorized transport_id:3

`;

test('adb devices -l: serial, state, model; emulator-* serials are emulators', () => {
  assert.deepEqual(devicesFromAdb(ADB), [
    { serial: 'emulator-5554', state: 'device', model: 'sdk_gphone64_arm64', emulator: true },
    { serial: 'R5CT1234ABC', state: 'device', model: 'SM_G991N', emulator: false },
    { serial: '192.168.0.9:5555', state: 'unauthorized', model: null, emulator: false },
  ]);
});

test('only an online physical device counts; emulator results are never device verification', () => {
  const emu = { serial: 'emulator-5554', state: 'device', model: 'x', emulator: true };
  const off = { serial: 'R5', state: 'unauthorized', model: null, emulator: false };
  assert.match(deviceProfile([emu, off]).blocked, /no connected Android device.*BLOCKED.*emulator results do not count/);
  assert.equal(deviceProfile([emu, { ...off, state: 'device' }]).blocked, undefined);
});

test('input args: integers, KEYCODE names, and text limited to a safe set (spaces become %s)', () => {
  assert.deepEqual(inputArgs('tap', { x: 10, y: '20' }), ['tap', '10', '20']);
  assert.deepEqual(inputArgs('swipe', { x1: 1, y1: 2, x2: 3, y2: 4 }), ['swipe', '1', '2', '3', '4', '300']);
  assert.deepEqual(inputArgs('key', { key: 'KEYCODE_BACK' }), ['keyevent', 'KEYCODE_BACK']);
  assert.deepEqual(inputArgs('key', { key: '4' }), ['keyevent', '4']);
  assert.deepEqual(inputArgs('text', { text: 'hello world@x.com' }), ['text', 'hello%sworld@x.com']);
  for (const text of ['a;reboot', '$(reboot)', '`reboot`', 'a|b', 'a&b', "it's", 'a"b', 'a\nb', 'a\\b', 'a>b', '%s'])
    assert.throws(() => inputArgs('text', { text }), /text may only contain/, text);
  for (const bad of [{ x: '1;reboot', y: 2 }, { x: 1.5, y: 2 }, { x: -1, y: 2 }, { y: 2 }])
    assert.throws(() => inputArgs('tap', bad), /must be a non-negative integer/);
  assert.throws(() => inputArgs('key', { key: 'KEYCODE_A;reboot' }), /key must be/);
  assert.throws(() => inputArgs('shell', {}), /unknown input action/);
});

test('uiautomator XML becomes a flat node list with tap centers', () => {
  const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.FrameLayout" content-desc="" clickable="false" bounds="[0,0][1080,2400]">
<node index="1" text="Network &amp; internet" resource-id="android:id/title" class="android.widget.TextView" content-desc="" clickable="true" bounds="[100,200][300,260]" />
</node></hierarchy>UI hierchary dumped to: /dev/tty`;
  assert.deepEqual(nodesFromUiXml(xml), [
    { text: '', id: '', desc: '', class: 'android.widget.FrameLayout', clickable: false, center: [540, 1200] },
    { text: 'Network & internet', id: 'android:id/title', desc: '', class: 'android.widget.TextView', clickable: true, center: [200, 230] },
  ]);
});

// G2 (run 20261130-1139-c5b5): mis android a11y lints the uiautomator dump at the screen's density. The new exports are imported
// inside each test, so this file still loads, and the pins above still run, on code without them.
const A11Y_XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example" content-desc="" clickable="false" long-clickable="false" bounds="[0,0][1080,2400]">
<node index="0" text="" resource-id="com.example:id/back" class="android.widget.ImageButton" package="com.example" content-desc="" clickable="true" long-clickable="false" bounds="[0,63][110,173]" />
<node index="1" text="" resource-id="" class="android.view.View" package="com.example" content-desc="Search" clickable="true" long-clickable="false" bounds="[900,40][1080,220]" />
<node index="2" text="" resource-id="" class="android.widget.LinearLayout" package="com.example" content-desc="" clickable="true" long-clickable="false" bounds="[0,300][1080,450]">
<node index="0" text="Network &amp; internet" resource-id="android:id/title" class="android.widget.TextView" package="com.example" content-desc="" clickable="false" long-clickable="false" bounds="[40,330][400,420]" />
</node>
<node index="3" text="" resource-id="" class="android.view.View" package="com.example" content-desc="" clickable="false" long-clickable="true" bounds="[0,500][1080,620]" />
</node></hierarchy>UI hierchary dumped to: /dev/tty`;

test('G2 a11y lint at 420 dpi: unlabeled clickables (a label inside one labels it) and targets under 48dp; no UI tree fails', async () => {
  const { a11yFindings } = await import('../../scripts/lib/android.mjs');
  const back = { class: 'android.widget.ImageButton', id: 'com.example:id/back', text: '', desc: '', package: 'com.example', bounds: [0, 63, 110, 173], dp: [41.9, 41.9] };
  const press = { class: 'android.view.View', id: '', text: '', desc: '', package: 'com.example', bounds: [0, 500, 1080, 620], dp: [411.4, 45.7] };
  assert.deepEqual(a11yFindings(A11Y_XML, 420), { ok: false, unlabeled: [back, press], smallTargets: [back, press] });
  assert.throws(() => a11yFindings('ERROR: could not get idle state.\nmore\n', 420), /: ERROR: could not get idle state\.$/);
  assert.throws(() => a11yFindings('<hierarchy rotation="0"></hierarchy>', 420), /no <hierarchy> with a <node>/);
  assert.throws(() => a11yFindings(' \n', 420), /<node>: \(empty\)$/);
});

// G2 (run 20261130-1139-c5b5, final quality review MAJOR 1): the stack's rules, each of which a wrong rewrite broke with every test above
// still passing: a closed container leaves the stack (else the next sibling's label labels the icon-only card), a label reaches every
// clickable above it (not only its parent), and a target needs an area.
test('G2 a11y lint tree rules: a label after a closed container does not label it, one two levels down does, and a target needs an area', async () => {
  const { a11yFindings } = await import('../../scripts/lib/android.mjs');
  const xml = '<hierarchy rotation="0"><node clickable="false" bounds="[0,0][1080,2400]">'
    + '<node resource-id="com.example:id/card" clickable="true" bounds="[0,100][1080,400]"><node class="android.widget.ImageView" bounds="[40,140][200,300]" /></node>'
    + '<node text="Title" bounds="[0,420][1080,500]" />'
    + '<node resource-id="com.example:id/row" clickable="true" bounds="[0,600][1080,800]"><node bounds="[0,600][1080,800]"><node text="Wi-Fi" bounds="[40,620][400,700]" /></node></node>'
    + '<node resource-id="com.example:id/gone" clickable="true" bounds="[0,0][0,0]" />'
    + '</node></hierarchy>';
  const r = a11yFindings(xml, 420);
  assert.deepEqual(r.unlabeled.map((f) => f.id), ['com.example:id/card'], 'the icon-only card; not the row labeled two levels down, nor the target with no area');
  assert.deepEqual(r.smallTargets, [], 'a target with no area is no target');
});

// G2 (final quality review, nice 3): a real dump is one line, so a dump cut off before </hierarchy> would put all of it in the message.
test('G2 a11y lint: a dump cut off before </hierarchy> fails with its first line cut to 200 characters', async () => {
  const { a11yFindings } = await import('../../scripts/lib/android.mjs');
  const cut = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0"><node text="${'x'.repeat(300)}"`;
  assert.throws(() => a11yFindings(cut, 420), { message: `the uiautomator dump has no <hierarchy> with a <node>: ${cut.slice(0, 200)}` });
});

test('G2 a11y lint compares dp unrounded: 125px at 420 dpi (47.6dp) is under 48, 126px (48dp) is not; a hint labels a target; a negative bound keeps its sign', async () => {
  const { a11yFindings } = await import('../../scripts/lib/android.mjs');
  const node = (px) => `<node text="" hint="Search" content-desc="" class="android.widget.EditText" package="com.example" clickable="true" bounds="[0,0][${px},${px}]" />`;
  const r = a11yFindings(`<hierarchy rotation="0">${node(125)}${node(126)}</hierarchy>`, 420);
  assert.deepEqual(r.smallTargets.map((f) => f.dp), [[47.6, 47.6]]);
  assert.deepEqual(r.unlabeled, []);
  const [left] = a11yFindings('<hierarchy rotation="0"><node text="Back" clickable="true" bounds="[-10,0][100,300]" /></hierarchy>', 420).smallTargets;
  assert.deepEqual([left.bounds, left.dp], [[-10, 0, 100, 300], [41.9, 114.3]], '110px wide, not 90');
});

test('G2 screen density: wm density\'s Override wins over Physical and neither is null; else getprop ro.sf.lcd_density; else it fails', async () => {
  const { wmDensity, screenDensity } = await import('../../scripts/lib/android.mjs');
  assert.equal(wmDensity('Physical density: 420\nOverride density: 480\n'), 480);
  assert.equal(wmDensity('Physical density: 420\n'), 420);
  assert.equal(wmDensity('garbage'), null);
  const sh = (wm, prop) => (...a) => ({ 'wm density': wm, 'getprop ro.sf.lcd_density': prop })[a.join(' ')];
  assert.equal(screenDensity(sh('Physical density: 440\n', '320\n')), 440);
  assert.equal(screenDensity(sh('', '320\n')), 320);
  assert.throws(() => screenDensity(sh('', '')), /cannot read the screen density/);
});
