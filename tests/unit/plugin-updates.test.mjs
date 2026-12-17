// mis doctor's plugin-updates check (G7): Claude Code's own rule for skipping plugin auto-updates, read from its env
// switches, the env block of ~/.claude/settings.json and ~/.claude.json. A pure function: no files, no spawned process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { marketplaceLatest, pluginUpdatesCheck } from '../../scripts/lib/update.mjs';

const OFF = { autoUpdates: false, installMethod: 'global' };

test('plugin-updates warns when Claude Code skips plugin auto-updates, naming why and the fix', () => {
  const cases = [
    [{ DISABLE_UPDATES: '1' }, {}, {}, /DISABLE_UPDATES/],
    [{ DISABLE_AUTOUPDATER: 'TRUE' }, {}, {}, /DISABLE_AUTOUPDATER/],
    [{ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }, {}, {}, /CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC/],
    [{}, { DISABLE_UPDATES: '1' }, {}, /DISABLE_UPDATES/],
    [{}, { DISABLE_AUTOUPDATER: 'TRUE' }, {}, /DISABLE_AUTOUPDATER/],
    [{}, { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }, {}, /CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC/],
    [{ DISABLE_UPDATES: ' Yes ' }, {}, {}, /DISABLE_UPDATES/], // truthy: any case, trimmed
    [{ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '0' }, {}, {}, /CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC/], // any non-empty value
    [{ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: ' ' }, {}, {}, /CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC/],
    [{}, {}, OFF, /autoUpdates: false in ~\/\.claude\.json/],
    [{}, {}, { autoUpdates: false, installMethod: 'native' }, /autoUpdates: false in ~\/\.claude\.json/],
    [{}, {}, { ...OFF, autoUpdatesProtectedForNative: true }, /autoUpdates: false/], // the protection holds only for native
    [{ DISABLE_UPDATES: '1', FORCE_AUTOUPDATE_PLUGINS: '0' }, {}, {}, /DISABLE_UPDATES/], // FORCE_AUTOUPDATE_PLUGINS=0 counts as unset
    [{}, { FORCE_AUTOUPDATE_PLUGINS: '0' }, OFF, /autoUpdates: false/],
    [{}, { DISABLE_UPDATES: 1, DISABLE_AUTOUPDATER: true }, {}, /DISABLE_UPDATES=1, DISABLE_AUTOUPDATER=true/], // JSON numbers and booleans count as their text
  ];
  for (const [env, settingsEnv, claudeJson, why] of cases) {
    const c = pluginUpdatesCheck(env, settingsEnv, claudeJson), at = JSON.stringify([env, settingsEnv, claudeJson]);
    assert.equal(c.name, 'plugin-updates', at);
    assert.equal(c.status, 'warn', at);
    assert.match(c.detail, why, at);
    assert.match(c.detail, /FORCE_AUTOUPDATE_PLUGINS=1 in the env block of ~\/\.claude\/settings\.json/, at);
    assert.match(c.detail, /claude plugin marketplace update.* then claude plugin update/, at);
    assert.match(c.detail, /then claude plugin update make-it-ship@<marketplace>/, at); // the plugin argument is required
  }
});

test('plugin-updates is ok when the updater is on, protected for a native install, or FORCE_AUTOUPDATE_PLUGINS is truthy', () => {
  const cases = [
    [{}, {}, {}],
    [{}, undefined, null], // what doctor passes for a missing or unreadable settings.json and ~/.claude.json
    [{ DISABLE_AUTOUPDATER: '0' }, {}, {}],
    [{ DISABLE_UPDATES: '0' }, {}, {}],
    [{}, {}, { autoUpdates: true, installMethod: 'global' }],
    [{}, {}, { autoUpdates: false, installMethod: 'native', autoUpdatesProtectedForNative: true }],
    [{ DISABLE_UPDATES: '1', FORCE_AUTOUPDATE_PLUGINS: '1' }, {}, {}],
    [{ DISABLE_UPDATES: '1' }, { FORCE_AUTOUPDATE_PLUGINS: '1' }, {}],
    [{ FORCE_AUTOUPDATE_PLUGINS: 'on' }, {}, OFF],
    [{}, { DISABLE_AUTOUPDATER: 'true', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', FORCE_AUTOUPDATE_PLUGINS: ' TRUE ' }, OFF],
    // not a string, number or boolean: unset ({toString: 1} made String() throw, which ended mis doctor with exit 1)
    [{}, { DISABLE_UPDATES: { toString: 1 }, DISABLE_AUTOUPDATER: ['1'], CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: {} }, {}],
  ];
  for (const [env, settingsEnv, claudeJson] of cases) {
    const c = pluginUpdatesCheck(env, settingsEnv, claudeJson), at = JSON.stringify([env, settingsEnv, claudeJson]);
    assert.equal(c.name, 'plugin-updates', at);
    assert.equal(c.status, 'ok', at);
    assert.match(c.detail, /^Claude Code's updater does not skip plugin auto-updates \(a marketplace's own auto-update toggle can still be off\)$/, at);
    assert.doesNotMatch(c.detail, /arriv|up to date|up-to-date|latest/i, at);
  }
});

// G54 (run 20261216-0716-90d3): marketplaceLatest reads the marketplace's GitHub remote first, the clone on disk as the fallback.
function fixture({ known, entry = '.', cloneVersion = '1.0.0' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mis-mpl-'));
  const mp = join(dir, 'plugins', 'marketplaces', 'mp');
  const put = (f, o) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, typeof o === 'string' ? o : JSON.stringify(o)); };
  if (known !== undefined) put(join(dir, 'plugins', 'known_marketplaces.json'), { mp: { source: known } });
  put(join(mp, '.claude-plugin', 'marketplace.json'), { plugins: [{ name: 'mis', source: entry }] });
  const root = /^(\.\/?)?$/.test(entry) ? mp : join(mp, entry);
  put(join(root, '.claude-plugin', 'plugin.json'), { version: cloneVersion });
  return dir;
}
const GH = { source: 'github', repo: 'o/n' };
const run = async (opts, get) => {
  const dir = fixture(opts), urls = [];
  try { return { ...(await marketplaceLatest({ marketplace: 'mp', name: 'mis' }, { dir, get: async (u) => { urls.push(u); return get(u); } })), urls }; } finally { rmSync(dir, { recursive: true, force: true }); }
};
const ok = (v) => () => JSON.stringify({ version: v });
const URL0 = 'https://raw.githubusercontent.com/o/n/HEAD/.claude-plugin/plugin.json';

test('marketplaceLatest reads the GitHub remote: HEAD for entry "." or "./", the recorded ref, a subfolder entry', async () => {
  let r = await run({ known: GH }, ok('1.1.0'));
  assert.deepEqual([r.latest, r.source, r.urls], ['1.1.0', URL0, [URL0]]);
  r = await run({ known: GH, entry: './' }, ok('1.1.0'));
  assert.deepEqual(r.urls, [URL0]);
  r = await run({ known: { ...GH, ref: 'v1/x-y_z.2' } }, ok('1.2.0'));
  assert.deepEqual([r.latest, r.urls], ['1.2.0', ['https://raw.githubusercontent.com/o/n/v1/x-y_z.2/.claude-plugin/plugin.json']]);
  r = await run({ known: GH, entry: './plugins/x' }, ok('1.3.0-rc.1'));
  assert.deepEqual([r.latest, r.urls], ['1.3.0-rc.1', ['https://raw.githubusercontent.com/o/n/HEAD/plugins/x/.claude-plugin/plugin.json']]);
});

test('marketplaceLatest falls back to the clone after a failed fetch or an unusable body', async () => {
  const bad = [() => { throw new Error('offline'); }, () => 'not json', () => '1.1.0', () => JSON.stringify({ version: 'v1.1.0' }),
    () => JSON.stringify({ version: '1.1.0 extra' }), () => JSON.stringify({}), () => JSON.stringify({ version: 2 })];
  for (const get of bad) {
    const r = await run({ known: GH }, get);
    assert.deepEqual([r.latest, r.source, r.urls.length], ['1.0.0', 'marketplace mp', 1]);
  }
});

test('marketplaceLatest does not fetch for a non-GitHub source, a bad repo or ref, an entry leaving the clone, or no known_marketplaces.json', async () => {
  const none = () => { throw new Error('must not fetch'); };
  const cases = [{ known: { source: 'git', url: 'https://x/y.git' } }, { known: { source: 'github', repo: 'onlyname' } },
    { known: { source: 'github', repo: 'o/n/extra' } }, { known: { ...GH, ref: 'a..b' } }, { known: { ...GH, ref: 'a b' } },
    { known: GH, entry: '../x' }, {}];
  for (const o of cases) {
    const r = await run(o, none);
    assert.deepEqual([r.latest, r.source, r.urls.length], ['1.0.0', 'marketplace mp', 0], JSON.stringify(o));
  }
});

test('marketplaceLatest takes a pre-release of at most 20 characters, not a longer one', async () => {
  const pre = (n) => `1.1.0-${'a'.repeat(n)}`;
  let r = await run({ known: GH }, ok(pre(20)));
  assert.equal(r.latest, pre(20));
  r = await run({ known: GH }, ok(pre(21)));
  assert.deepEqual([r.latest, r.source], ['1.0.0', 'marketplace mp']);
});

// G53 (run 20261217-1720-a504): lookup() for a marketplace install reads GitHub only when CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC is empty.
test('updateCheck on a marketplace install: GitHub read by default, the clone only under DISABLE_NONESSENTIAL_TRAFFIC, none for an entry leaving the clone', async () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mis-upd-')));
  const keep = ['CLAUDE_CONFIG_DIR', 'MIS_STATE_HOME', 'MIS_UPDATE_SOURCE', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'].map((k) => [k, process.env[k]]);
  const realFetch = globalThis.fetch;
  const put = (f, o) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(o)); };
  try {
    const root = join(tmp, 'plugins', 'cache', 'mp', 'mis', '1.0.0');
    cpSync(join(import.meta.dirname, '..', '..', 'scripts'), join(root, 'scripts'), { recursive: true });
    put(join(root, '.claude-plugin', 'plugin.json'), { version: '1.0.0' });
    const mp = join(tmp, 'plugins', 'marketplaces', 'mp');
    put(join(mp, '.claude-plugin', 'plugin.json'), { version: '9.9.0' });
    put(join(tmp, 'plugins', 'known_marketplaces.json'), { mp: { source: GH } });
    process.env.CLAUDE_CONFIG_DIR = tmp; process.env.MIS_STATE_HOME = join(tmp, 'home'); delete process.env.MIS_UPDATE_SOURCE;
    const { updateCheck } = await import(pathToFileURL(join(root, 'scripts', 'lib', 'update.mjs')).href);
    const look = async (entry, traffic) => {
      put(join(mp, '.claude-plugin', 'marketplace.json'), { plugins: [{ name: 'mis', source: entry }] });
      if (traffic === undefined) delete process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC; else process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = traffic;
      let calls = 0;
      globalThis.fetch = async () => { calls++; return { ok: true, text: async () => JSON.stringify({ version: '9.8.0' }) }; };
      const r = await updateCheck({ force: true });
      return [r.latest, r.source, calls];
    };
    assert.deepEqual(await look('.', undefined), ['9.8.0', URL0, 1]);
    assert.deepEqual(await look('.', ''), ['9.8.0', URL0, 1]);
    assert.deepEqual(await look('.', '1'), ['9.9.0', 'marketplace mp', 0]);
    assert.deepEqual((await look('a/../..', undefined)).slice(2), [0]);
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of keep) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(tmp, { recursive: true, force: true });
  }
});
