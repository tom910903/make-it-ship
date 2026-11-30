// QA profiles: detect runtime surfaces and propose `qa-*` checks. Proposals only; adding a check
// to .make-it-ship.json is a config change the user confirms. Where nothing can run, say BLOCKED instead of faking it.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { findChrome } from './browse/chrome.mjs';
import { listDevices } from './android.mjs';

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

/** Schemes from `xcodebuild -list -json`: a .xcodeproj lists under project, a SwiftPM package under workspace. */
export const schemesFromList = (j) => j?.project?.schemes ?? j?.workspace?.schemes ?? [];

function probeIos(root, project) {
  if (spawnSync('xcodebuild', ['-version'], { encoding: 'utf8' }).status !== 0) return { xcodebuild: false };
  const list = spawnSync('xcodebuild', ['-list', '-json', ...(project ? ['-project', project] : [])], { cwd: root, encoding: 'utf8', timeout: 120000 });
  const scheme = schemesFromList(readJsonText(list.stdout))[0] ?? null;
  const sims = readJsonText(spawnSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { encoding: 'utf8' }).stdout);
  const simulator = Object.values(sims?.devices ?? {}).flat().find((d) => /^iPhone/.test(d.name))?.name ?? null;
  return { xcodebuild: true, scheme, simulator };
}
const readJsonText = (t) => { try { return JSON.parse(t); } catch { return null; } };

/**
 * @param probe optional overrides for the iOS toolchain probe (tests)
 * @returns {{profiles: {profile:string, surface:string, check:object|null, blocked?:string, needsScript?:string, how:string, uiChecks?:object[]}[]}}
 *   uiChecks (web: qa-a11y and qa-layout; android: qa-a11y) in the same shape, with their name
 */
export function detectQa(root, probe) {
  const profiles = [];
  const pkg = readJson(join(root, 'package.json'));
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const py = existsSync(join(root, 'pyproject.toml')) ? readFileSync(join(root, 'pyproject.toml'), 'utf8') : '';
  const has = (...names) => names.some((n) => n in deps);

  // G2 (run 20261130-1139-c5b5): Before, a plain Electron or a vanilla Tauri app had no surface (with vite, 'browser UI' by accident); now
  // its web content is the web surface, named for the app and checked in Chrome.
  const tauri = ['tauri.conf.json', 'tauri.conf.json5', 'Tauri.toml'].some((f) => existsSync(join(root, 'src-tauri', f))) || Object.keys(deps).some((n) => n.startsWith('@tauri-apps/'));
  const app = has('electron') ? 'Electron' : tauri ? 'Tauri' : null;
  const webApp = has('react', 'vue', 'svelte', 'next', 'vite', '@angular/core', 'solid-js') || existsSync(join(root, 'index.html')) || !!app;
  if (has('@playwright/test') || has('cypress') || webApp) {
    const argv = has('@playwright/test') ? ['npx', 'playwright', 'test'] : has('cypress') ? ['npx', 'cypress', 'run'] : null;
    const how = 'Write user-journey tests for the changed screens (load, main action, error and empty states, 375px width)';
    const surface = app === 'Electron' ? 'Electron app UI (renderer in Chrome)' : app ? 'Tauri app UI (web content in Chrome)' : 'browser UI';
    const widths = 'check the layout at the window\'s widths (mis browse layout-check --widths)';
    const appHow = app ? ` ${app} app: open the renderer's dev server URL or built index.html in Chrome (mis browse goto takes file: URLs); the app shell (windows, menus, native dialogs, IPC) is not checked; ${app === 'Tauri' ? 'Tauri draws with WebKit on macOS and Linux, so Chrome results approximate it; ' : ''}${widths}.` : '';
    const chrome = !probe?.surfacesOnly && findChrome(); // surfacesOnly reads only profile and surface: no lookup
    // P1: the checks a ui: true plan requires (config.mjs UI_CHECKS) always drive the built-in browser, whatever the project's runner
    const uiChecks = probe?.surfacesOnly ? undefined : [['qa-a11y', 'qa/a11y.mjs', '`a11y` without `--all` (axe\'s target-size rule runs only through the WCAG tags)'],
      ['qa-layout', 'qa/layout.mjs', '`layout-check` without `--stress` (stress results never fail; judge them yourself)']].map(([name, script, cmd]) => {
      // G2: qa/layout.mjs is written from this how, so an app's window widths are named here too
      const uiHow = `Write ${script}: start the app on a free port; list the changed screens, each with its URL and a selector only that screen has, and exit non-zero when the page list is empty; for each, run through spawnSync(process.execPath, [process.env.MIS_CLI, 'browse', ...]) after each \`goto <url>\`, \`wait <selector>\` (goto does not fail on a 404, a 500, a not-found page or a login redirect; with a selector only that screen has, a timeout exits 1), then ${cmd} (it exits 1 with its JSON when \`ok\` is false, where execFileSync would throw) and print the JSON; exit non-zero on a failure (\`ok\` false or any command exiting non-zero); always run \`browse stop\` (the check's own browser) and stop the app. Without Chrome, browse prints BLOCKED and exits 1, so a defined check FAILS: a check script cannot report BLOCKED.${app && name === 'qa-layout' ? ` ${app} app: ${widths}.` : ''}`;
      return chrome ? { name, check: { name, argv: ['node', script], timeoutSec: 600 }, needsScript: script, how: uiHow }
        : { name, check: null, blocked: `no Chrome/Chromium/Edge for the built-in browser, which ${name} needs whatever the project's test runner; ${name} stays BLOCKED until one is installed (install needs approval)`, how: uiHow };
    });
    if (argv) profiles.push({ profile: 'web', surface, check: { name: 'qa-web', argv, timeoutSec: 900 }, how: `${how} in the project runner.${appHow}`, uiChecks });
    else if (chrome) {
      // M8: no project runner → the built-in browser (mis browse) drives a scenario script; nothing to install
      profiles.push({ profile: 'web', surface, check: { name: 'qa-web', argv: ['node', 'qa/web-smoke.mjs'], timeoutSec: 900 }, needsScript: 'qa/web-smoke.mjs',
        how: `${how} as qa/web-smoke.mjs: start the app on a free port, drive it with execFileSync(process.execPath, [process.env.MIS_CLI, 'browse', ...]) (goto, snapshot -i, click/fill @refs, text, console --errors, viewport 375x812), assert on the output, always stop the app and run \`browse stop\`; exit non-zero on any mismatch. \`mis check\` sets MIS_CLI.${appHow}`, uiChecks });
    } else profiles.push({ profile: 'web', surface, check: null,
      blocked: 'no browser test runner (e.g. Playwright) in the project and no Chrome/Chromium/Edge for the built-in browser; qa-web stays BLOCKED until one is installed (install needs approval)',
      how: `${how}.${appHow}`, uiChecks });
  }
  if (pkg?.bin || /\[project\.scripts\]/.test(py)) {
    const node = !!pkg?.bin;
    const script = node ? 'qa/cli-smoke.mjs' : 'qa/cli_smoke.py';
    profiles.push({ profile: 'cli', surface: 'command line', check: { name: 'qa-cli', argv: node ? ['node', script] : ['python3', script], timeoutSec: 300 },
      needsScript: script, how: `Write ${script}: run the real CLI as a subprocess for each user scenario (happy path, bad input, --help) and assert exit code and output; exit non-zero on any mismatch.` });
  }
  if (has('express', 'fastify', 'koa', 'hono', '@nestjs/core') || /fastapi|flask|django/i.test(py)) {
    const node = !!pkg && has('express', 'fastify', 'koa', 'hono', '@nestjs/core');
    const script = node ? 'qa/api-smoke.mjs' : 'qa/api_smoke.py';
    profiles.push({ profile: 'api', surface: 'HTTP API', check: { name: 'qa-api', argv: node ? ['node', script] : ['python3', script], timeoutSec: 300 },
      needsScript: script, how: `Write ${script}: start the server on a free port, call each changed endpoint (success, validation error, auth failure if any), assert status and body, always stop the server; exit non-zero on any mismatch.` });
  }
  const xcodeproj = readdirSync(root).find((f) => f.endsWith('.xcodeproj'));
  const spmIos = existsSync(join(root, 'Package.swift')) && /\.iOS\(/.test(readFileSync(join(root, 'Package.swift'), 'utf8'));
  if (xcodeproj || spmIos) {
    const p = probe?.surfacesOnly ? { xcodebuild: true, scheme: '?', simulator: '?' } : probe ?? probeIos(root, xcodeproj);
    const base = { profile: 'ios', surface: 'iOS app (simulator)', how: 'Build and run the UI/unit tests on an iOS Simulator; on-device checks are not covered (BLOCKED without a device).' };
    if (!p.xcodebuild) profiles.push({ ...base, check: null, blocked: 'Xcode (xcodebuild) not available; iOS QA is BLOCKED' });
    else if (!p.scheme || !p.simulator) profiles.push({ ...base, check: null, blocked: `could not determine ${!p.scheme ? 'a scheme' : 'an available iPhone simulator'}` });
    else {
      const target = xcodeproj ? ['-project', xcodeproj] : [];
      profiles.push({ ...base, check: { name: 'qa-ios', argv: ['xcodebuild', 'test', ...target, '-scheme', p.scheme, '-destination', `platform=iOS Simulator,name=${p.simulator}`], timeoutSec: 1800 } });
    }
  }
  const gradle = ['build.gradle', 'build.gradle.kts', 'app/build.gradle', 'app/build.gradle.kts'].map((f) => join(root, f)).filter(existsSync);
  if (gradle.some((f) => /com\.android\.application/.test(readFileSync(f, 'utf8')))) {
    const p = probe?.surfacesOnly ? { online: true } : probe?.android ?? { online: listDevices().devices.some((d) => d.state === 'device') };
    const base = { profile: 'android', surface: 'Android app (emulator)',
      how: 'Run the instrumentation tests on an emulator (mis android avds, mis android boot <avd>); drive flows with mis android ui/tap/shot. Emulator results do not count as device verification (BLOCKED without a device).' };
    const blocked = !existsSync(join(root, 'gradlew')) ? 'no ./gradlew wrapper in the project; Android QA is BLOCKED'
      : !p.online ? 'no online Android device or emulator: start one with mis android boot <avd> (mis android avds)' : null;
    // G2 (run 20261130-1139-c5b5), user decision Q2: Before, Android proposed no UI check; now qa-a11y in the web uiChecks' shape, BLOCKED with the
    // profile. Proposed only: a ui run requires it once it is defined (requiredChecks); verdictContext adds only the web's before that.
    const a11yHow = `Write qa/android-a11y.mjs: build, install and launch the app (e.g. \`./gradlew installDebug\`, then \`mis android launch <package>\`); list the changed screens, each with the steps that reach it (\`mis android tap\`, \`type\` or \`key\`) and a text or id only that screen has, and exit non-zero when the list is empty; on each changed screen, check that text or id in \`mis android ui\`, then run \`mis android a11y\` (it exits 1 with its JSON on an unlabeled clickable or a target under 48dp) and print the JSON, each through spawnSync(process.execPath, [process.env.MIS_CLI, 'android', ...]); exit non-zero on a finding or any command exiting non-zero. Without an online device or emulator, \`mis android\` prints BLOCKED and exits 1, so a defined check FAILS: a check script cannot report BLOCKED.${profiles.some((x) => x.profile === 'web') ? ' With the web profile\'s qa-a11y too: .make-it-ship.json holds one qa-a11y check, so one qa-a11y script runs both (the web pages, then these screens).' : ''}`;
    const uiChecks = probe?.surfacesOnly ? undefined : [blocked ? { name: 'qa-a11y', check: null, blocked, how: a11yHow }
      : { name: 'qa-a11y', check: { name: 'qa-a11y', argv: ['node', 'qa/android-a11y.mjs'], timeoutSec: 600 }, needsScript: 'qa/android-a11y.mjs', how: a11yHow }];
    profiles.push(blocked ? { ...base, check: null, blocked, uiChecks } : { ...base, check: { name: 'qa-android', argv: ['./gradlew', 'connectedDebugAndroidTest'], timeoutSec: 1800 }, uiChecks });
  }
  return { profiles };
}
