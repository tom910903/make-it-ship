// mis browse a11y (axe-core) and layout-check against the real Chrome on this machine; without Chrome every case asserts BLOCKED.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { browserLock, makeRepo, mis } from '../helpers.mjs';
import { findChrome } from '../../scripts/lib/browse/chrome.mjs';

const chrome = findChrome();
const HOME = mkdtempSync(join(tmpdir(), 'mis-a11y-home-'));
const ENV = { MIS_STATE_HOME: HOME, MIS_BROWSE_IDLE_MS: '180000', MIS_BROWSE_HEADLESS_ONLY: '1' };
let dir, bad, good;
const b = (...args) => mis(dir, ['browse', ...args], { env: ENV });
const ok = (r) => { assert.equal(r.code, 0, `exit ${r.code}\n${r.err}${r.out}`); return r.json; };
const fails = (r) => { assert.equal(r.code, 1, `exit ${r.code}\n${r.err}${r.out}`); assert.ok(r.json, `no JSON:\n${r.err}${r.out}`); return r.json; }; // findings: exit 1, the JSON all the same
const blocked = (r) => assert.match(r.err, /BLOCKED: no Chrome, Chromium or Edge/);
const open = (name, html) => { const f = join(dir, name); writeFileSync(f, html); ok(b('goto', pathToFileURL(f).href)); };

// planted problems: no alt, low contrast, an unnamed 44px icon button with a 16px button right after it, 10px text, a 1200px box, a title in a fixed box
const BAD = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>bad</title>
<body style="margin:0;font:16px sans-serif">
<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40">
<p style="color:#bbb;background:#fff">Low contrast text</p>
<button id="icon" style="min-width:44px;min-height:44px"><svg width="16" height="16"></svg></button><button id="tiny" style="width:16px;height:16px;padding:0">x</button>
<div id="wide" style="width:1200px;height:20px">wide</div>
<h2 id="title" style="width:200px;white-space:nowrap;overflow:hidden">Short title</h2>
<p id="fine" style="font-size:10px">fine print</p>
<p>Read the <a href="#terms">terms</a> first.</p>
</body></html>`;
const GOOD = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>good</title>
<body style="margin:0;font:16px sans-serif;overflow-wrap:anywhere"><main><h1>Book a table</h1><p>Open until 22:00.</p>
<button style="min-width:44px;min-height:44px">Book</button></main></body></html>`;
// an ordinary page: a skip link (WebAIM's 1px box), icon buttons whose labels are hidden by clip (a 2px box, so the clip alone
// excludes it) and by clip-path, a line-clamped paragraph, boxes that scroll on one axis and hide the other (a breadcrumb, a code
// block, a fixed-height note at 390px; focusable, as axe asks of scrollable regions), default-sized controls on lines 24px apart,
// a heading that fits at 390px
const ORDINARY = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ordinary</title>
<style>.skip:not(:focus){position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.sr{position:absolute;width:2px;height:2px;overflow:hidden;white-space:nowrap;clip:rect(0 0 0 0)}</style>
<body style="margin:0;font:16px sans-serif"><a class="skip" href="#main">Skip to content</a>
<main id="main"><nav style="overflow-x:auto;overflow-y:hidden;white-space:nowrap;max-width:300px"><a href="#">Home</a> / <a href="#">Products</a> / <a href="#">A long category name</a> / <span>Item</span></nav>
<h1>Book a table</h1>
<button><svg width="16" height="16" aria-hidden="true"></svg><span class="sr">Close the form</span></button>
<button><svg width="16" height="16" aria-hidden="true"></svg><span class="sr" style="clip:auto;clip-path:inset(50%)">Open the menu</span></button>
<p style="width:200px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden">Window seats by the river, a quiet room for groups and a terrace that opens in May.</p>
<pre tabindex="0" style="width:200px;overflow-x:auto;overflow-y:hidden">const reservation = await api.book({ table: 4, time: "19:00" });</pre>
<div tabindex="0" style="height:60px;overflow-x:hidden">Tables are held for fifteen minutes after the booked time. Groups of eight or more book by phone, and we confirm by email. The kitchen closes at 21:30 on weekdays and at 22:00 on Fridays. Dogs are welcome on the terrace, not inside.</div>
<p><label><input type="checkbox"> Remember me</label></p><p><label><input type="radio" name="time"> Lunch</label></p>
<p><label>Name <input name="name"></label></p><p><button>Book</button></p></main></body></html>`;
const WIDTHS = [1440, 1024, 820, 768, 390];

let unlock = () => {};
before(async () => {
  unlock = await browserLock();
  dir = makeRepo();
  bad = join(dir, 'bad.html'); good = join(dir, 'good.html');
  writeFileSync(bad, BAD); writeFileSync(good, GOOD);
});
after(() => { try { if (chrome) b('stop'); rmSync(HOME, { recursive: true, force: true }); } finally { unlock(); } });

test('a11y: axe-core finds the planted WCAG violations with their criteria and elements; a clean page has none', () => {
  if (!chrome) return blocked(b('goto', pathToFileURL(bad).href));
  ok(b('goto', pathToFileURL(bad).href));
  const r = fails(b('a11y'));
  assert.match(r.engine, /^axe-core \d/);
  const v = Object.fromEntries(r.violations.map((x) => [x.id, x]));
  for (const [id, wcag] of [['image-alt', 'wcag111'], ['button-name', 'wcag412'], ['color-contrast', 'wcag143']]) assert.ok(v[id]?.wcag.includes(wcag), `${id}: ${JSON.stringify(v[id])}`);
  assert.deepEqual(v['button-name'].targets, ['#icon']);
  assert.ok(r.counts.critical >= 2, JSON.stringify(r.counts));
  // WCAG 2.5.8 is axe's target-size rule (with its spacing exception), which runs only through the WCAG tag selection, not with --all
  assert.deepEqual(v['target-size']?.targets, ['#tiny'], JSON.stringify(v['target-size']));
  assert.ok(!fails(b('a11y', '--all')).violations.some((x) => x.id === 'target-size'));
  assert.deepEqual(ok(b('a11y', '#fine')).violations, [], 'scoped to one element');
  ok(b('goto', pathToFileURL(good).href));
  assert.deepEqual(ok(b('a11y')).violations, []);
});

test('layout-check: overflow and what causes it, small targets and text, text cut off once long words go in; the page is put back', () => {
  if (!chrome) return blocked(b('layout-check'));
  ok(b('goto', pathToFileURL(bad).href));
  const r = fails(b('layout-check', '--widths', '1440,390', '--stress'));
  assert.equal(r.ok, false);
  const [wide, narrow] = r.widths;
  assert.deepEqual([wide.width, wide.overflowX, narrow.width], [1440, 0, 390]);
  assert.ok(narrow.overflowX > 0 && narrow.offscreen.some((d) => d.startsWith('div#wide')), JSON.stringify(narrow));
  assert.ok(narrow.smallTargets.includes('button#tiny "x" 16x16'), JSON.stringify(narrow.smallTargets));
  assert.ok(!narrow.smallTargets.some((d) => d.includes('terms')), 'a link inside a sentence is exempt');
  assert.ok(narrow.smallText.includes('p#fine "fine print" 10px'));
  assert.deepEqual(wide.clipped, []);
  assert.deepEqual(wide.stress.clipped, ['h2#title "Short title Internationalisier"']);
  const text = b('text');
  assert.equal(text.code, 0, text.err);
  assert.match(text.out, /Short title\n/, 'the stress texts are removed again');
  assert.doesNotMatch(text.out, /Internationalisierung/);
  // Q8: small targets, small text and what long texts do are listed for review and never fail; text cut off by its box does
  const listed = ok(b('layout-check', '--widths', '1440', '--stress'));
  assert.equal(listed.ok, true);
  assert.deepEqual([listed.widths[0].smallTargets, listed.widths[0].smallText, listed.widths[0].stress.clipped],
    [['button#tiny "x" 16x16'], ['p#fine "fine print" 10px'], ['h2#title "Short title Internationalisier"']]);
  for (const deco of ['', ';clip-path:inset(0 round 8px)', ';clip:rect(0 0 0 0)']) { // on a box in the flow these hide nothing
    open('cut.html', BAD.replace('Short title', 'Reservations and opening hours').replace('overflow:hidden', `overflow:hidden${deco}`));
    const cut = fails(b('layout-check', '--widths', '1440'));
    assert.deepEqual([cut.ok, cut.widths[0].overflowX, cut.widths[0].clipped], [false, 0, ['h2#title "Reservations and opening hours"']], deco);
  }
  ok(b('goto', pathToFileURL(good).href));
  const wrapped = ok(b('layout-check', '--stress'));
  assert.equal(wrapped.ok, true, 'long words wrap (overflow-wrap: anywhere)');
  assert.deepEqual(wrapped.widths.map((w) => [w.width, w.stress.overflowX, w.stress.clipped]), WIDTHS.map((w) => [w, 0, []]), 'long words wrap (overflow-wrap: anywhere)');
  writeFileSync(good, GOOD.replace(';overflow-wrap:anywhere', ''));
  ok(b('goto', pathToFileURL(good).href));
  const nowrap = ok(b('layout-check', '--widths', '390', '--stress')).widths[0];
  assert.deepEqual([nowrap.overflowX, nowrap.offscreen], [0, []], 'fine with its own text');
  assert.ok(nowrap.stress.overflowX > 0 && nowrap.stress.offscreen.some((d) => d.startsWith('h1 "Book a table')), JSON.stringify(nowrap.stress));
  assert.match(b('layout-check', '--widths', '100').err, /usage: mis browse layout-check/);
});

test('a11y --fail-on: exit 1 at that impact or worse (default serious); an unknown level is a usage error; chain and tab-each exit 0', () => {
  if (!chrome) return blocked(b('a11y', '--fail-on', 'moderate'));
  open('moderate.html', GOOD.replace(/<\/?main>/g, '')); // no landmarks: only best-practice rules (moderate), which --all adds
  assert.deepEqual(ok(b('a11y')).violations, []);
  const all = ok(b('a11y', '--all'));
  assert.deepEqual([...new Set(all.violations.map((x) => x.impact))], ['moderate'], JSON.stringify(all.violations));
  assert.deepEqual(fails(b('a11y', '--all', '--fail-on', 'moderate')).violations, all.violations);
  open('serious.html', GOOD.replace('<p>', '<p style="color:#bbb">'));
  assert.deepEqual(fails(b('a11y')).violations.map((x) => [x.id, x.impact]), [['color-contrast', 'serious']]);
  const critical = ok(b('a11y', '--fail-on', 'critical'));
  assert.deepEqual([critical.ok, critical.violations.map((x) => x.id)], [true, ['color-contrast']]);
  const bogus = b('a11y', '--fail-on', 'high');
  assert.equal(bogus.code, 1);
  assert.match(bogus.err, /usage: mis browse a11y \[sel\] \[--all\] \[--fail-on critical\|serious\|moderate\|minor\]/);
  assert.match(b('a11y', '--fail-on', 'high', '--fail-on', 'serious').err, /usage: mis browse a11y/, '--fail-on given twice');
  assert.match(b('a11y', '--fail-on=critical').err, /usage: mis browse a11y/, '--fail-on=<level> is not a selector');
  // inside chain and tab-each --fail-on is still a flag (the whole page is checked, never a selector "--fail-on"); neither passes the exit code on
  ok(b('goto', pathToFileURL(bad).href));
  const [step] = ok(b('chain', JSON.stringify([['a11y', '--fail-on', 'moderate']])));
  assert.ok(step.result.ok === false && step.result.violations.some((x) => x.id === 'image-alt'), JSON.stringify(step));
  assert.equal(ok(b('tab-each', 'layout-check', '--widths', '390'))[0].result.ok, false);
});

test('an ordinary page passes both: visually hidden and line-clamped text is not cut off, small default controls are only listed', () => {
  if (!chrome) return blocked(b('layout-check'));
  open('ordinary.html', ORDINARY);
  assert.deepEqual(ok(b('a11y')).violations, []);
  const r = ok(b('layout-check'));
  assert.deepEqual(r.widths.map((w) => [w.width, w.overflowX, w.clipped]), WIDTHS.map((w) => [w, 0, []]));
  assert.equal(r.ok, true);
  assert.ok(r.widths[4].smallTargets.includes('input 13x13'), JSON.stringify(r.widths[4].smallTargets));
});
