// mis doctor's plugin-updates check (G7): Claude Code's own rule for skipping plugin auto-updates, read from its env
// switches, the env block of ~/.claude/settings.json and ~/.claude.json. A pure function: no files, no spawned process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pluginUpdatesCheck } from '../../scripts/lib/update.mjs';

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
