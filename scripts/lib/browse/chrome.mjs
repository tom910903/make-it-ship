// Chrome discovery, launch and a Chrome DevTools Protocol client over Node's built-in WebSocket (no Playwright).
import { statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, delimiter, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { isLocalOrigin } from './util.mjs';

const MAC = ['Google Chrome.app/Contents/MacOS/Google Chrome', 'Chromium.app/Contents/MacOS/Chromium',
  'Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary'];
const LINUX = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable'];
const WIN = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'Chromium/Application/chrome.exe'];

export const NO_CHROME = 'BLOCKED: no Chrome, Chromium or Edge found for the built-in browser. Install Google Chrome or set MIS_BROWSER to the browser executable.';

const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

/** Browser executable: MIS_BROWSER if set (null when it does not exist), else the usual install paths.
 *  X12 (run 20261207-1645-6974): Before, a relative PATH entry was read from the cwd on Linux, so a repository's own bin/google-chrome ran;
 *  now only absolute entries count */
export function findChrome(env = process.env) {
  if (env.MIS_BROWSER) return isFile(env.MIS_BROWSER) ? env.MIS_BROWSER : null;
  const candidates = process.platform === 'darwin' ? ['/Applications', join(homedir(), 'Applications')].flatMap((d) => MAC.map((a) => join(d, a)))
    : process.platform === 'win32' ? [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => WIN.map((a) => join(d, a)))
      : [...(env.PATH ?? '').split(delimiter).filter((d) => isAbsolute(d)), '/usr/bin', '/snap/bin', '/opt/google/chrome'].flatMap((d) => LINUX.map((n) => join(d, n)));
  return candidates.find(isFile) ?? null;
}

// M8 R3-3: an allow list (fail closed): display, language and rendering flags only. Anything else (a DevTools port, web
// security, sandbox, certificates, helper executables, proxies, profiles, extensions, features) is refused.
const ALLOWED = new Set(['lang', 'accept-lang', 'window-size', 'force-device-scale-factor', 'force-color-profile', 'font-render-hinting',
  'disable-gpu', 'disable-dev-shm-usage', 'disable-lcd-text', 'hide-scrollbars', 'mute-audio', 'autoplay-policy', 'force-prefers-reduced-motion',
  'host-resolver-rules']);
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\]|::1)$/i;
// host-resolver-rules: MAP rules only. A name may point at loopback (or nowhere); only a non-local name without wildcards may
// point elsewhere (like DNS would). Pointing localhost at another machine would make a remote site look local (R3-3).
const rulesOk = (v) => v.split(',').every((r) => {
  const [kind, pattern, target, ...rest] = r.trim().split(/\s+/);
  if (kind !== 'MAP' || !pattern || !target || rest.length) return false;
  return target === '~NOTFOUND' || LOOPBACK.test(target.replace(/:\d+$/, '')) || (!pattern.includes('*') && !isLocalOrigin(`http://${pattern}`));
});

/** MIS_BROWSE_CHROME_ARGS → extra Chrome flags (split before each "--"); throws on anything not on the allow list. */
export function chromeArgs(value = '') {
  const args = value.trim() ? value.trim().split(/\s+(?=-)/) : [];
  for (const a of args) {
    if (!a.startsWith('-')) throw new Error(`MIS_BROWSE_CHROME_ARGS: "${a}" is not a flag (Chrome would open it as a page at startup)`);
    const [name, ...v] = a.replace(/^-+/, '').split('=');
    if (!ALLOWED.has(name) || (name === 'host-resolver-rules' && !rulesOk(v.join('=')))) {
      throw new Error(`MIS_BROWSE_CHROME_ARGS: ${a} is not allowed (only display, language and rendering flags are, and host-resolver-rules that map names to loopback or map non-local names: ${[...ALLOWED].join(', ')})`);
    }
  }
  return args;
}

/**
 * Launch the browser on a throwaway profile with CDP over a pipe (fds 3/4): no DevTools TCP port that other local
 * processes could reach without the daemon's token. Resolves once the browser answers.
 */
export const OWNER_MARK = '--mis-browse-owner'; // ignored by Chrome; lets client.mjs recognize (and only kill) browsers it started

/**
 * M8 R3-1/R3-2 local-only mode: nothing but loopback is reachable. Every connection goes to `proxyPort` (a socket the daemon
 * owns that drops each connection), except loopback, listed explicitly because Chrome's implicit bypass also covers
 * link-local addresses (measured); no name resolves except loopback ones (also stops DNS-name exfiltration, e.g.
 * dns-prefetch; IP literals are covered too), and WebRTC may not send UDP outside the proxy (measured: the
 * --force-webrtc-ip-handling-policy spelling did not stop STUN/TURN UDP on Chrome 156; this one did). The user's validated
 * host rules go first in the one merged rule set (Chrome uses the last --host-resolver-rules given); these flags go last.
 */
export function localOnlyArgs(proxyPort, extraArgs) {
  const rules = (a) => /^-+host-resolver-rules=/.test(a);
  const user = extraArgs.filter(rules).map((a) => a.slice(a.indexOf('=') + 1));
  return [...extraArgs.filter((a) => !rules(a)), `--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>;localhost;*.localhost;127.0.0.1;[::1]',
    `--host-resolver-rules=${[...user, 'MAP * ~NOTFOUND', 'EXCLUDE localhost', 'EXCLUDE *.localhost', 'EXCLUDE 127.0.0.1', 'EXCLUDE ::1'].join(', ')}`,
    '--webrtc-ip-handling-policy=disable_non_proxied_udp'];
}

export async function launchChrome({ exe, userDataDir, headless, extraArgs = [], extensions = false, localOnly = null }) {
  const args = [OWNER_MARK, `--user-data-dir=${userDataDir}`, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
    // no phoning home: the org forbids sending data out, and background traffic would pollute `network`/`perf`
    '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-default-apps',
    '--disable-domain-reliability', '--disable-client-side-phishing-detection', '--metrics-recording-only',
    // keep pages at full speed while another Chrome window is in front (measured on macOS: with a visible Chrome up, headless
    // CDP calls and pagehide beacons timed out; these flags made that rarer but not gone)
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    // never the user's Keychain; extensions only for `connect` (loaded over the pipe with Extensions.loadUnpacked)
    '--password-store=basic', '--use-mock-keychain', ...(extensions ? ['--enable-unsafe-extension-debugging'] : ['--disable-extensions']),
    // cross-origin iframes stay in-process so `frame` can reach them through one session
    '--disable-features=Translate,OptimizationHints,MediaRouter,IsolateOrigins,site-per-process', '--disable-site-isolation-trials',
    ...(headless ? ['--headless=new', '--hide-scrollbars', '--mute-audio'] : []), ...(localOnly ? localOnlyArgs(localOnly, extraArgs) : extraArgs), 'about:blank'];
  const proc = spawn(exe, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], detached: false });
  const cdp = new CDP(proc.stdio[3], proc.stdio[4]);
  const died = new Promise((_, reject) => {
    proc.once('error', (e) => reject(new Error(`cannot start the browser: ${e.message}`)));
    proc.once('exit', (code) => reject(new Error(`browser exited during start (code ${code})`)));
  });
  try {
    await Promise.race([cdp.send('Browser.getVersion', {}, undefined, 60000), died]); // a loaded machine can take > 20 s to start Chrome
  } catch (e) {
    proc.kill('SIGKILL'); cdp.close();
    throw new Error(/timed out/.test(e.message) ? 'browser did not answer on its DevTools pipe within 20s' : e.message);
  }
  died.catch(() => {});
  return { proc, cdp };
}

/** One browser-level connection over the DevTools pipe (NUL-terminated JSON); page sessions are multiplexed with Target.attachToTarget({flatten:true}). */
export class CDP {
  constructor(out, input) {
    this.out = out; this.input = input; this.seq = 0; this.pending = new Map(); this.listeners = new Set(); this.closed = false;
    let buf = Buffer.alloc(0);
    input.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]); // split on NUL bytes before decoding: a UTF-8 character may span chunks
      for (let i; (i = buf.indexOf(0)) >= 0; buf = buf.subarray(i + 1)) this.dispatch(JSON.parse(buf.subarray(0, i).toString('utf8')));
    });
    const closed = () => {
      if (this.closed) return;
      this.closed = true;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('browser connection closed')); }
      this.pending.clear();
      this.onclose?.();
    };
    input.on('close', closed); input.on('error', closed); out.on('error', closed);
  }

  dispatch(msg) {
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id); clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`)); else p.resolve(msg.result);
    } else for (const l of this.listeners) l(msg.method, msg.params, msg.sessionId);
  }

  send(method, params = {}, sessionId, timeoutMs = 30000) {
    if (this.closed) return Promise.reject(new Error('browser connection closed'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out after ${timeoutMs / 1000}s`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.out.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  close() { this.out.destroy(); this.input.destroy(); }
}
