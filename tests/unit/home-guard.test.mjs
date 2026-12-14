// G13: the guard setting (guard in MIS_STATE_HOME/config.json) is read fail-closed, and writeHome never writes config.json
// over a file it cannot read as a JSON object (the guard would be dropped with the rest of it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mis } from '../helpers.mjs';
import { guardOn, planApprovalOn, writeHome } from '../../scripts/lib/home.mjs';

// A fresh MIS_STATE_HOME for this process, its config.json holding `config` (no file when undefined).
const home = (config) => {
  const h = mkdtempSync(join(tmpdir(), 'mis-home-'));
  if (config !== undefined) writeFileSync(join(h, 'config.json'), config);
  process.env.MIS_STATE_HOME = h;
  return h;
};
// M6 (run 20261211-1105-e734): Before, the tests below left config.json at mode 000 in the temp folder; now each gets its mode back
const unreadable = (t, file) => { const mode = statSync(file).mode & 0o7777; chmodSync(file, 0o000); t.after(() => chmodSync(file, mode)); };

for (const [why, config, on] of [
  ['without config.json (the default)', undefined, false],
  ['for a JSON object without guard', '{"style":{"default":"lite"}}', false],
  ['for guard "off"', '{"guard":"off"}', false],
  ['for guard "on"', '{"guard":"on"}', true],
  ['for guard true (only the word off turns it off)', '{"guard":true}', true],
  ['for guard "ON"', '{"guard":"ON"}', true],
  ['for JSON that is not an object', '["off"]', true],
  ['for invalid JSON', '{"guard":"off"', true],
]) test(`the guard is ${on ? 'on' : 'off'} ${why}`, () => { home(config); assert.equal(guardOn(), on); });

test('the guard is on for an unreadable config.json', { skip: process.getuid?.() === 0 && 'root reads a mode-000 file' }, (t) => {
  unreadable(t, join(home('{"guard":"off"}'), 'config.json'));
  assert.equal(guardOn(), true);
});

test('the guard is on for a config.json that is a broken symlink', () => {
  const h = home();
  symlinkSync(join(h, 'missing.json'), join(h, 'config.json'));
  assert.equal(guardOn(), true);
});

// G21, G41 (run 20261202-0757-da3c): planApprovalOn() reads questions in the same config.json. Before, it read planApproval, on by
// default and off only for "off"; now questions is off by default and read fail-closed like the guard, and a JSON object without
// questions reads the planApproval an earlier version wrote in its place the same way ("on" and any value but "off" count as on)
for (const [why, config, on] of [
  ['without config.json (the default)', undefined, false],
  ['for a JSON object without questions or planApproval', '{"guard":"off","style":{"default":"lite"}}', false],
  ['for questions "on"', '{"questions":"on"}', true],
  ['for questions "off"', '{"questions":"off"}', false],
  ['for questions true (only the word off turns it off)', '{"questions":true}', true],
  ['for questions null', '{"questions":null}', true],
  ['for questions "OFF"', '{"questions":"OFF"}', true],
  ['for questions "off" over a legacy planApproval "on"', '{"questions":"off","planApproval":"on"}', false],
  ['for questions "on" over a legacy planApproval "off"', '{"questions":"on","planApproval":"off"}', true],
  ['for planApproval "on"', '{"planApproval":"on"}', true],
  ['for planApproval "off"', '{"planApproval":"off"}', false],
  ['for planApproval false (only the word off turns it off)', '{"planApproval":false}', true],
  ['for planApproval "OFF"', '{"planApproval":"OFF"}', true],
  ['for JSON that is not an object', '["off"]', true],
  ['for invalid JSON', '{"planApproval":"off"', true],
]) test(`plan approval is ${on ? 'on' : 'off'} ${why}`, () => { home(config); assert.equal(planApprovalOn(), on); });

test('plan approval is on for an unreadable config.json', { skip: process.getuid?.() === 0 && 'root reads a mode-000 file' }, (t) => {
  unreadable(t, join(home('{"planApproval":"off"}'), 'config.json'));
  assert.equal(planApprovalOn(), true);
  unreadable(t, join(home('{"questions":"off"}'), 'config.json'));
  assert.equal(planApprovalOn(), true);
});

test('plan approval is on for a config.json that is a broken symlink', () => {
  const h = home();
  symlinkSync(join(h, 'missing.json'), join(h, 'config.json'));
  assert.equal(planApprovalOn(), true);
});

test('writeHome refuses to write config.json over a file that is not a JSON object: mis hud add cost fails, the file stays byte-identical, and the guard counts as on', () => {
  for (const bad of ['{"guard":"off"', '["off"]']) {
    const h = home(bad), before = readFileSync(join(h, 'config.json'));
    const r = mis(h, ['hud', 'add', 'cost'], { env: { MIS_STATE_HOME: h } });
    assert.notEqual(r.code, 0, bad);
    assert.match(r.err, /config\.json is not a valid JSON object; fix or remove it/, bad);
    assert.throws(() => writeHome('config.json', { guard: 'off' }), /not a valid JSON object/, bad);
    assert.deepEqual(readFileSync(join(h, 'config.json')), before, bad);
    assert.equal(guardOn(), true, bad);
  }
  // a JSON object is written as before, its guard kept
  const h = home('{"guard":"on"}');
  assert.equal(mis(h, ['hud', 'add', 'cost'], { env: { MIS_STATE_HOME: h } }).code, 0);
  assert.equal(JSON.parse(readFileSync(join(h, 'config.json'), 'utf8')).guard, 'on');
});

test('writeHome refuses a config.json that is a broken symlink: mis hud add cost fails and the link stays', () => {
  const h = home(), link = join(h, 'config.json');
  symlinkSync(join(h, 'missing.json'), link);
  const r = mis(h, ['hud', 'add', 'cost'], { env: { MIS_STATE_HOME: h } });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /config\.json is not a valid JSON object; fix or remove it/);
  assert.equal(readlinkSync(link), join(h, 'missing.json'));
});
