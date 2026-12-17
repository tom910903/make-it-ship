// G51 (run 20261217-0807-8858): mis check qa-flow records the FLOW lines and gives the script MIS_SHOTS; the plan names its flows before approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, mis, passingReview } from '../helpers.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };
const no = (r, re) => { assert.notEqual(r.code, 0, `expected failure, got: ${r.out}`); assert.match(r.err, re); };
const CRITIC = 'VERDICT: ACCEPT\nBLOCKING: 0\nMAJOR: 0\n\nThe plan covers its criteria.\n';
const FLOWS = ['login (web): open /, fill the form, submit', 'export (cli): run export, read the file'];
const PLAN = { goal: 'g', tasks: [{ id: 'T1', title: 't', acceptance: ['login works'] }], flows: FLOWS };
// writes a screenshot and a transcript to MIS_SHOTS, prints FLOW lines (login twice: the last wins; export once)
const SCRIPT = `const fs=require('fs'),p=require('path');fs.writeFileSync(p.join(process.env.MIS_SHOTS,'login-1.png'),'x');fs.writeFileSync(p.join(process.env.MIS_SHOTS,'export.txt'),'t');console.log('FLOW login FAIL');console.log('FLOW login PASS');console.log('FLOW export PASS  ');console.log(' FLOW nope PASS');console.log('FLOW Bad PASS')`;
const CFG = { version: 1, checks: { unit: { argv: ['node', '-e', 'console.log("shots=" + process.env.MIS_SHOTS)'] }, 'qa-flow': { argv: ['node', '-e', SCRIPT] } } };

function run(plan = PLAN, web = true) {
  const dir = makeRepo({ '.make-it-ship.json': CFG, ...(web ? { 'index.html': '<!doctype html><title>x</title>\n' } : { 'README.md': 'x\n' }) });
  ok(mis(dir, ['start', '--input', 'x']));
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify(plan) }));
  ok(mis(dir, ['mode', 'set', 'standard', '--reason', 'r']));
  ok(mis(dir, ['review', 'add', 'plan-critic', '-'], { input: CRITIC }));
  return dir;
}

test('mis check qa-flow records the FLOW lines (the last one for an id wins), sets MIS_SHOTS and its files do not make the evidence STALE; the report links them', () => {
  const dir = run();
  ok(mis(dir, ['approve', 'plan']));
  ok(mis(dir, ['task', 'T1', 'start'])); ok(mis(dir, ['task', 'T1', 'done']));
  const u = ok(mis(dir, ['check', 'unit']));
  assert.match(u.tail, /shots=undefined/, 'other checks get no MIS_SHOTS');
  const q = ok(mis(dir, ['check', 'qa-flow']));
  assert.equal(q.status, 'PASS');
  assert.deepEqual(q.flows, { login: 'PASS', export: 'PASS' });
  const shots = join(dir, 'docs/make-it-ship', ok(mis(dir, ['status', '--json'])).state.runId, 'screens');
  assert.ok(existsSync(join(shots, 'login-1.png')));
  ok(mis(dir, ['review', 'add', 'spec', '-'], { input: passingReview(dir) }));
  ok(mis(dir, ['review', 'add', 'quality', '-'], { input: passingReview(dir) }));
  const v = ok(mis(dir, ['verdict']));
  assert.equal(v.checks['qa-flow'], 'PASS', 'screens are outside the tree hash');
  const r = ok(mis(dir, ['report']));
  const md = readFileSync(join(dir, r.path), 'utf8');
  assert.match(md, /!\[login-1\.png\]\(screens\/login-1\.png\)/);
  assert.match(md, /\[export\.txt\]\(screens\/export\.txt\)/);
});

test('approve plan is refused without flows in a web repository, names the field and the none form; none and flows pass; a repository without a surface needs none', () => {
  const bare = { ...PLAN, flows: undefined };
  const dir = run(bare);
  no(mis(dir, ['approve', 'plan']), /"flows".*<id> \(web\|cli\|ios\|android\|desktop\): <steps>.*none: <why>/);
  ok(mis(dir, ['plan', 'set', '-'], { input: JSON.stringify({ ...bare, flows: ['none: an internal rename'] }) }));
  ok(mis(dir, ['review', 'add', 'plan-critic', '-'], { input: CRITIC }));
  ok(mis(dir, ['approve', 'plan']));
  const plain = run(bare, false);
  assert.equal(ok(mis(plain, ['approve', 'plan'])).state, 'EXECUTING');
});
