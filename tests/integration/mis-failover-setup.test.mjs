// G49 (run 20261216-1039-cadc): mis setup failover, its config keys and the doctor failover check; fake opencode, stub server child process.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROOT } from '../../scripts/lib/install.mjs';
import { fakeHome, makeRepo, mis, SYS_PATH } from '../helpers.mjs';

const STUB = fileURLToPath(new URL('../fixtures/http-stub.mjs', import.meta.url));
const h = fakeHome();
h.env.PATH = `${h.bin}:${SYS_PATH}`; // no real opencode, codex or gemini
const repo = makeRepo();
const run = (args, o = {}) => mis(repo, args, { env: h.env, ...o });
const stub = (name, body) => { writeFileSync(join(h.bin, name), `#!${process.execPath}\n${body}\n`); chmodSync(join(h.bin, name), 0o755); };
const failoverCheck = () => run(['doctor']).json.checks.find((c) => c.name === 'failover');
let server, url;
before(async () => {
  server = spawn(process.execPath, [STUB], { stdio: ['ignore', 'pipe', 'inherit'] });
  url = `http://127.0.0.1:${String((await once(server.stdout, 'data'))[0]).trim()}/v1`;
});
after(() => server.kill());

test('--order stores a unique subset; an unknown or duplicate provider is refused', () => {
  assert.equal(run(['setup', 'failover', '--order', 'gemini,codex']).code, 0);
  assert.deepEqual(run(['config', 'get', 'failover.order']).json.value, ['gemini', 'codex']);
  for (const bad of ['codex,claude', 'codex,codex', '']) {
    const r = run(['setup', 'failover', '--order', bad]);
    assert.notEqual(r.code, 0, bad);
    assert.match(r.err, /order/);
  }
  assert.deepEqual(run(['config', 'get', 'failover.order']).json.value, ['gemini', 'codex']);
});

test('without opencode on PATH the local provider is off with a reason and nothing is installed', () => {
  const r = run(['setup', 'failover', '--url', url, '--model', 'good-model'], { input: '' });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.local.state, 'off');
  assert.match(r.json.local.reason, /opencode is not on PATH \(nothing is installed\)/);
  assert.equal(run(['config', 'get', 'failover.local.model']).json.value, 'good-model');
});

test('the key comes from stdin, is stored at 0600 under the home and never printed or written to the repository', () => {
  stub('opencode', "const fs = require('node:fs'); fs.writeFileSync('add.mjs', 'export const add = (a, b) => a + b;\\n');");
  const r = run(['setup', 'failover', '--url', url, '--model', 'good-model', '--key', '-'], { input: 'sk-secret-123\n' });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.local.state, 'ready');
  assert.equal(r.json.local.key, 'stored (0600)');
  assert.ok(!r.out.includes('sk-secret-123') && !r.err.includes('sk-secret-123'));
  const p = join(h.state, 'secrets.json');
  assert.equal(statSync(p).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(p, 'utf8'))['failover.local.key'], 'sk-secret-123');
  assert.ok(!readFileSync(join(h.state, 'config.json'), 'utf8').includes('sk-secret'));
  assert.ok(!readFileSync(join(h.state, 'opencode', 'opencode.jsonc'), 'utf8').includes('sk-secret'));
  assert.ok(existsSync(join(h.state, 'opencode', 'verified.json')));
});

test('a key for a remote http URL gets a warning; https and loopback do not', () => {
  const r = run(['setup', 'failover', '--url', 'http://models.example.invalid/v1', '--model', 'm', '--key', '-'], { input: 'k\n' });
  assert.equal(r.code, 0, r.err);
  assert.ok(r.json.warnings.some((w) => /http/.test(w) && /key/.test(w)), JSON.stringify(r.json));
  const ok = run(['setup', 'failover', '--url', 'https://models.example.invalid/v1', '--model', 'm', '--key', '-'], { input: 'k\n' });
  assert.deepEqual(ok.json.warnings, []);
});

test('--off clears url, model and key', () => {
  const r = run(['setup', 'failover', '--off']);
  assert.equal(r.code, 0, r.err);
  assert.equal(run(['config', 'get', 'failover.local.url']).json.value, null);
  assert.equal(run(['config', 'get', 'failover.local.model']).json.value, null);
  assert.equal(JSON.parse(readFileSync(join(h.state, 'secrets.json'), 'utf8'))['failover.local.key'], undefined);
});

test('doctor shows each provider: no CLIs, stub CLIs with auth files, local down', () => {
  const none = failoverCheck();
  assert.equal(none.status, 'ok');
  assert.match(none.detail, /codex: not connected/);
  assert.match(none.detail, /gemini: not connected/);
  assert.match(none.detail, /local: off/);
  stub('codex', ''); stub('gemini', '');
  mkdirSync(join(h.home, '.codex'), { recursive: true });
  writeFileSync(join(h.home, '.codex', 'auth.json'), '{}');
  mkdirSync(join(h.home, '.gemini'), { recursive: true });
  writeFileSync(join(h.home, '.gemini', 'oauth_creds.json'), '{}');
  const d = failoverCheck().detail;
  assert.match(d, /codex: connected/);
  assert.match(d, /gemini: connected/);
  stub('opencode', ''); // changes nothing: the smoke test fails
  run(['setup', 'failover', '--url', url, '--model', 'good-model']);
  assert.match(failoverCheck().detail, /local: off \(.*smoke/s);
});

test('config keys are listed', () => {
  const docs = run(['config', 'get']).json.docs;
  for (const k of ['failover.order', 'failover.local.url', 'failover.local.model']) assert.ok(docs[k], k);
});

test('a failed probe rewrites verified.json as ok:false so an older pass no longer counts', () => {
  stub('opencode', '');
  const vp = join(h.state, 'opencode', 'verified.json');
  mkdirSync(join(h.state, 'opencode'), { recursive: true });
  writeFileSync(vp, JSON.stringify({ url, model: 'absent', ok: true }));
  const r = run(['setup', 'failover', '--url', url, '--model', 'absent']);
  assert.match(r.json.local.reason, /probe failed/);
  const v = JSON.parse(readFileSync(vp, 'utf8'));
  assert.deepEqual([v.url, v.model, v.ok], [url, 'absent', false]);
  assert.match(v.reason, /not listed/);
});

test('the plain-http key warning is printed before the first request that carries the key', async () => {
  stub('opencode', '');
  let seenAtRequest = null, stderr = '';
  const srv = createServer((req, res) => {
    setTimeout(() => { seenAtRequest ??= stderr; res.end('{}'); }, 100);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const child = spawn(process.execPath, [join(PLUGIN_ROOT, 'scripts', 'mis.mjs'), 'setup', 'failover', '--url', `http://0.0.0.0:${srv.address().port}/v1`, '--model', 'm', '--key', '-'], { cwd: repo, env: h.env, stdio: ['pipe', 'ignore', 'pipe'] });
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdin.end('k\n');
  await once(child, 'close');
  srv.close();
  assert.notEqual(seenAtRequest, null, 'the server saw no request');
  assert.match(seenAtRequest, /plain http/);
});

test('a model with a newline, control character or --- is refused by setup and config set', () => {
  for (const bad of ['m\nmode: x', 'm\u0007', 'a---b']) {
    assert.notEqual(run(['setup', 'failover', '--url', url, '--model', bad]).code, 0, JSON.stringify(bad));
    assert.notEqual(run(['config', 'set', 'failover.local.model', JSON.stringify(bad)]).code, 0, JSON.stringify(bad));
  }
  assert.equal(run(['config', 'set', 'failover.local.model', '"good-model"']).code, 0);
});

test('the --flag=value form works like separate words', () => {
  stub('opencode', "const fs = require('node:fs'); fs.writeFileSync('add.mjs', 'export const add = (a, b) => a + b;\\n');");
  const r = run([ 'setup', 'failover', `--url=${url}`, '--model=good-model', '--key=-', '--order=local,codex'], { input: 'k\n' });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.local.state, 'ready');
  assert.equal(r.json.local.model, 'good-model');
  assert.deepEqual(run(['config', 'get', 'failover.order']).json.value, ['local', 'codex']);
});
