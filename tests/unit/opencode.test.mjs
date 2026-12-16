import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'mis-oc-'));
const xdg = join(tmp, 'xdg');
mkdirSync(join(xdg, 'opencode'), { recursive: true });
writeFileSync(join(xdg, 'opencode', 'opencode.json'), '{"user":"own"}\n');
const userCfg = () => readFileSync(join(xdg, 'opencode', 'opencode.json'), 'utf8');
process.env.MIS_STATE_HOME = join(tmp, 'home');
process.env.XDG_CONFIG_HOME = xdg;
const fakeBin = join(tmp, 'bin');
mkdirSync(fakeBin);
writeFileSync(join(fakeBin, 'opencode'), `#!${process.execPath}
const fs = require('node:fs');
if (!fs.existsSync('.opencode/agents/mis-implementer.md') || !process.env.MIS_LOCAL_API_KEY) process.exit(3);
if (process.env.FAKE_ARGV) fs.writeFileSync(process.env.FAKE_ARGV, JSON.stringify(process.argv.slice(2)));
if (process.env.FAKE_OC === 'pass') fs.writeFileSync('add.mjs', 'export const add = (a, b) => a + b;\\n');
`);
chmodSync(join(fakeBin, 'opencode'), 0o755);
process.env.PATH = `${fakeBin}:${process.env.PATH}`;

const oc = await import('../../scripts/lib/opencode.mjs');
const STUB = fileURLToPath(new URL('../fixtures/http-stub.mjs', import.meta.url));
let server, url;
before(async () => {
  server = spawn(process.execPath, [STUB], { stdio: ['ignore', 'pipe', 'inherit'] });
  url = `http://127.0.0.1:${String((await once(server.stdout, 'data'))[0]).trim()}/v1`;
});
after(() => server.kill());

const repo = () => { const d = mkdtempSync(join(tmp, 'repo-')); spawnSync('git', ['init', '-q'], { cwd: d }); return d; };

test('rendered files hold the deny rules, the explicit provider and the env key, never a key', () => {
  const f = oc.renderOpencode({ url: 'http://x/v1', model: 'm1' });
  assert.deepEqual(Object.keys(f).sort(), ['agents/mis-fixer.md', 'agents/mis-implementer.md', 'opencode.jsonc']);
  const c = JSON.parse(f['opencode.jsonc']).providers.mis;
  assert.equal(c.settings.baseURL, 'http://x/v1');
  assert.equal(c.settings.apiKey, '{env:MIS_LOCAL_API_KEY}');
  assert.equal(c.models.m1.variants.mis.body.temperature, 0.1);
  for (const n of ['agents/mis-implementer.md', 'agents/mis-fixer.md']) {
    for (const d of ['external_directory: deny', 'webfetch: deny', 'websearch: deny', 'subagent: deny', 'question: deny', '"git push*": deny', '"rm -rf*": deny', '"curl*": deny']) assert.ok(f[n].includes(d), `${n} ${d}`);
    assert.ok(f[n].includes('model: "mis/m1#mis"'));
  }
});

test('writeOpencodeHome rewrites the config and keeps an edited role file', () => {
  oc.writeOpencodeHome({ url: 'http://a/v1', model: 'm1' });
  const role = join(oc.opencodeHome(), 'agents', 'mis-implementer.md');
  writeFileSync(role, 'mine');
  oc.writeOpencodeHome({ url: 'http://b/v1', model: 'm2' });
  assert.equal(readFileSync(role, 'utf8'), 'mine');
  assert.match(readFileSync(join(oc.opencodeHome(), 'opencode.jsonc'), 'utf8'), /http:\/\/b\/v1/);
});

test('installInto copies without verified.json and excludes .opencode/; refuses a repository tracking it', () => {
  writeFileSync(join(oc.opencodeHome(), 'verified.json'), '{}');
  const r = repo(), wt = mkdtempSync(join(tmp, 'wt-'));
  oc.installInto(wt, r);
  assert.ok(existsSync(join(wt, '.opencode', 'agents', 'mis-fixer.md')));
  assert.ok(!existsSync(join(wt, '.opencode', 'verified.json')));
  assert.ok(readFileSync(join(r, '.git', 'info', 'exclude'), 'utf8').split('\n').includes('.opencode/'));
  const t = repo();
  mkdirSync(join(t, '.opencode'));
  writeFileSync(join(t, '.opencode', 'x'), '1');
  spawnSync('git', ['add', '-f', '.opencode/x'], { cwd: t });
  assert.throws(() => oc.installInto(wt, t), /tracks files/);
});

test('probeLocal: ok, missing model, no tool calls, key, dead server', async () => {
  assert.deepEqual(await oc.probeLocal({ url, model: 'good-model' }), { ok: true });
  assert.equal((await oc.probeLocal({ url, model: 'absent' })).step, 'models');
  assert.equal((await oc.probeLocal({ url, model: 'no-tools' })).step, 'tools');
  assert.equal((await oc.probeLocal({ url: 'http://example.invalid/v1', model: 'm' })).step, 'key');
  const dead = await oc.probeLocal({ url: 'http://127.0.0.1:1/v1', model: 'm', timeoutMs: 500 });
  assert.equal(dead.ok, false);
});

test('smoke: pass, break, missing opencode; temp dir removed; user opencode config untouched', () => {
  const before = readdirSync(tmpdir()).filter((n) => n.startsWith('mis-smoke-')).length;
  process.env.FAKE_OC = 'pass';
  const p = oc.smoke({ url, model: 'good-model', key: 'k' });
  assert.equal(p.ok, true);
  assert.deepEqual(JSON.parse(readFileSync(join(oc.opencodeHome(), 'verified.json'), 'utf8')).ok, true);
  process.env.FAKE_OC = 'break';
  const b = oc.smoke({ url, model: 'good-model', key: 'k' });
  assert.equal(b.ok, false);
  assert.match(b.reason, /did not make/);
  assert.match(oc.smoke({ url, model: 'good-model', key: 'k', opencodeBin: join(tmp, 'nope') }).reason, /ENOENT|nope/);
  assert.equal(readdirSync(tmpdir()).filter((n) => n.startsWith('mis-smoke-')).length, before);
  assert.equal(userCfg(), '{"user":"own"}\n');
  assert.deepEqual(readdirSync(join(xdg, 'opencode')), ['opencode.json']);
});

test('localStatus reads the nested config keys and verified.json, no network', () => {
  writeFileSync(join(process.env.MIS_STATE_HOME, 'config.json'), JSON.stringify({ failover: { local: { url: 'u', model: 'm' } } }));
  const s = oc.localStatus();
  assert.equal(s.url, 'u');
  assert.equal(s.model, 'm');
  assert.ok(s.opencode);
  assert.equal(s.verified.ok, false);
});

test('renderOpencode writes a model that cannot end the YAML front matter', () => {
  const f = oc.renderOpencode({ url: 'http://x/v1', model: 'm\n---\nmode: evil' });
  for (const n of ['agents/mis-implementer.md', 'agents/mis-fixer.md']) {
    assert.equal(f[n].split('\n').filter((l) => l === '---').length, 2, n);
    assert.ok(!/^mode: evil/m.test(f[n]), n);
  }
});

test('smoke runs opencode with --model mis/<model> as real attempts do', () => {
  const argv = join(tmp, 'argv.json');
  process.env.FAKE_ARGV = argv;
  process.env.FAKE_OC = 'pass';
  try { oc.smoke({ url, model: 'good-model', key: 'k' }); } finally { delete process.env.FAKE_ARGV; }
  const a = JSON.parse(readFileSync(argv, 'utf8'));
  assert.equal(a[a.indexOf('--model') + 1], 'mis/good-model');
});

test('installInto never writes through links: a symlinked file inside and a symlinked .opencode', () => {
  oc.writeOpencodeHome({ url, model: 'good-model' });
  const outside = join(tmp, 'outside.txt');
  writeFileSync(outside, 'precious');
  const r = repo(), wt = mkdtempSync(join(tmp, 'wt-'));
  mkdirSync(join(wt, '.opencode', 'agents'), { recursive: true });
  symlinkSync(outside, join(wt, '.opencode', 'agents', 'mis-fixer.md'));
  oc.installInto(wt, r);
  assert.equal(readFileSync(outside, 'utf8'), 'precious');
  assert.match(readFileSync(join(wt, '.opencode', 'agents', 'mis-fixer.md'), 'utf8'), /Make It Ship local role/);
  const dir = mkdtempSync(join(tmp, 'outdir-')), wt2 = mkdtempSync(join(tmp, 'wt-'));
  symlinkSync(dir, join(wt2, '.opencode'));
  assert.throws(() => oc.installInto(wt2, r), /symlink/);
  assert.deepEqual(readdirSync(dir), []);
});

test('isLoopback is exported', () => {
  assert.equal(oc.isLoopback('http://127.0.0.1:1/v1'), true);
  assert.equal(oc.isLoopback('http://example.com/v1'), false);
});
