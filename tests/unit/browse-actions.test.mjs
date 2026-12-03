// mis browse command handlers (browse/actions.mjs) run against a fake browser object: no Chrome, no daemon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { printPdf, runCommand } from '../../scripts/lib/browse/actions.mjs';

const NAMES = ['toString', 'constructor', '__proto__'];
// -o resolves against ctx.cwd: a heatmap taken by mistake lands in a temp dir
const CTX = { cwd: mkdtempSync(join(tmpdir(), 'mis-browse-actions-')), remote: false, inChain: false };

/** One tab with the ref @e1. b.sent records every CDP call and page script, b.history what a browser skill would replay. */
function fake() {
  const tab = { id: 't1', url: 'about:blank', refs: new Map([['@e1', 101]]), crefs: new Map(), frameId: null, pinned: null };
  const b = { blocked: [], history: [], sent: [], current: () => tab, settle: async () => {},
    evaluate: async (t, expr) => { b.sent.push(['evaluate', expr]); },
    // one reply for every method: content quads, a layout size, and empty screenshot or PDF data
    send: async (t, method, params) => { b.sent.push([method, params]); return { quads: [[0, 0, 10, 0, 10, 10, 0, 10]], cssContentSize: { width: 10, height: 10 }, data: '' }; } };
  return { b, tab };
}

/** What a call leaves behind: its result, or its error with `name` replaced by nosuch; the history; what it sent. */
async function outcome(call, name = 'nosuch') {
  const { b, tab } = fake();
  let r;
  try { r = { result: await call(b, tab) }; } catch (e) { r = { error: e.message.replaceAll(name, 'nosuch') }; }
  return [r, b.history, b.sent];
}

// G30 (run 20261127-1221-9b6d): runCommand looks the command up by own key. Before, toString returned "[object Undefined]" and
// constructor the browser object itself, each recorded in the history a browser skill replays, and __proto__ failed with
// "h is not a function"; now each is an unknown browse command.
test('G30: browse toString, constructor and __proto__ fail like an unknown browse command and record nothing', async () => {
  const run = (name) => outcome((b) => runCommand(b, name, [], CTX), name);
  const unknown = await run('nosuch');
  assert.match(unknown[0].error, /^unknown browse command "nosuch"\. Commands: goto, /);
  assert.deepEqual(unknown.slice(1), [[], []]);
  for (const name of NAMES) assert.deepEqual(await run(name), unknown, name);
});

// G30 (run 20261127-1221-9b6d): press looks keys and modifiers up by own key. Before, press toString, constructor or __proto__ sent a
// key event with that name as its key and code and returned "Pressed toString", and toString+a pressed a plain a; now each is an
// unknown key or modifier and no key event is sent.
test('G30: press toString, constructor and __proto__, as a key or a modifier, fail like an unknown one and send no key event', async () => {
  for (const [spec, re] of [['%s', /^unknown key nosuch \(e\.g\. Enter, /], ['%s+a', /^unknown modifier nosuch \(Alt, Control, Meta, Shift\)$/]]) {
    const press = (name) => outcome((b) => runCommand(b, 'press', [spec.replace('%s', name)], CTX), name);
    const unknown = await press('nosuch');
    assert.match(unknown[0].error, re);
    assert.deepEqual(unknown.slice(1), [[], []]);
    for (const name of NAMES) assert.deepEqual(await press(name), unknown, spec.replace('%s', name));
  }
  const [shift, history, sent] = await outcome((b) => runCommand(b, 'press', ['Shift+Tab'], CTX));
  assert.deepEqual([shift, history.map((h) => h.args), sent.map(([m, p]) => [m, p.type, p.key, p.windowsVirtualKeyCode, p.modifiers])],
    [{ result: 'Pressed Shift+Tab' }, [['Shift+Tab']], [['Input.dispatchKeyEvent', 'rawKeyDown', 'Tab', 9, 8], ['Input.dispatchKeyEvent', 'keyUp', 'Tab', 9, 8]]]);
});

// G30 (run 20261127-1221-9b6d): the heatmap colors are a table without a prototype. Before, the colors toString and constructor drew a
// box without a color and __proto__ one with an invalid color, and each reported the screenshot; now each is an unknown color.
test('G30: snapshot -H with the color toString, constructor or __proto__ fails like an unknown color and takes no screenshot', async () => {
  const heat = (name) => outcome((b) => runCommand(b, 'snapshot', ['-H', JSON.stringify({ '@e1': name }), '-o', 'heat.png'], CTX), name);
  const unknown = await heat('nosuch');
  assert.deepEqual(unknown, [{ error: '-H: unknown color "nosuch" for @e1 (green, yellow, red, blue, orange, gray)' }, [], []]);
  for (const name of NAMES) assert.deepEqual(await heat(name), unknown, name);
  const [green, , sent] = await heat('green');
  assert.deepEqual(green, { result: `[heatmap screenshot: ${join(CTX.cwd, 'heat.png')}]` });
  assert.ok(sent.some(([m, x]) => m === 'evaluate' && x.includes('"c":"#16a34a"')), 'the box is green');
});

// G30 (run 20261127-1221-9b6d): printPdf, which mis pdf --page-size reaches through the daemon and browse pdf --format through
// runCommand, looks the page format up by own key. Before, toString and constructor failed with "function is not iterable" and
// __proto__ with "object is not iterable"; now each is an unknown page format.
test('G30: printPdf with the page format toString, constructor or __proto__ fails like an unknown format and prints nothing', async () => {
  const pdf = (name) => outcome((b, tab) => printPdf(b, tab, { format: name }), name);
  const unknown = await pdf('nosuch');
  assert.deepEqual(unknown, [{ error: 'unknown page format nosuch (letter|a4|legal)' }, [], []]);
  for (const name of NAMES) assert.deepEqual(await pdf(name), unknown, name);
  for (const [format, size] of [[undefined, [8.5, 11]], ['a4', [8.27, 11.69]]]) {
    const [, , [[method, p]]] = await pdf(format);
    assert.deepEqual([method, p.paperWidth, p.paperHeight], ['Page.printToPDF', ...size], String(format));
  }
});

// G36 (run 20261203-2004-2df0): data looks its option up in a table without a prototype. Before, data toString, constructor and
// __proto__ returned nothing (the lookup found a function or Object.prototype, which names no part of the data); now each is an
// unknown option, which returns all the data.
test('G36: browse data toString, constructor and __proto__ return all the data, like an unknown option', async () => {
  const DATA = { jsonld: [{ '@type': 'Article' }], og: { title: 'og' }, twitter: { card: 'summary' }, meta: { description: 'd' } };
  const data = (arg) => { const { b } = fake(); b.evaluate = async () => DATA; return runCommand(b, 'data', [arg], CTX); };
  assert.equal(await data('nosuch'), DATA);
  for (const name of NAMES) assert.equal(await data(name), DATA, name);
  assert.equal(await data('--og'), DATA.og);
});

// G36 (run 20261203-2004-2df0): is looks the property up, in the page, in a table without a prototype. Before, is toString, constructor
// and __proto__ answered with what the lookup found (a function or Object.prototype) instead of failing; now each is an unknown property.
test('G36: browse is toString, constructor and __proto__ fail like an unknown property and record nothing', async () => {
  // the page: callOn runs the function's source, as the browser does, on a visible enabled input, with getComputedStyle and document
  const el = { disabled: false, readOnly: false, checked: false, isContentEditable: false, tagName: 'INPUT', getBoundingClientRect: () => ({ width: 10, height: 10 }) };
  const page = { element: async () => 'el', callOn: async (t, id, fn, ...args) => new Function('getComputedStyle', 'document', `return ${fn}`)(
    () => ({ visibility: 'visible', display: 'block' }), { activeElement: null }).apply(el, args) };
  const is = (prop) => outcome((b) => runCommand(Object.assign(b, page), 'is', [prop, '@e1'], CTX), prop);
  const unknown = await is('nosuch');
  assert.deepEqual(unknown, [{ error: 'unknown property nosuch' }, [], []]);
  for (const name of NAMES) assert.deepEqual(await is(name), unknown, name);
  assert.deepEqual((await is('visible'))[0], { result: 'true' });
});
