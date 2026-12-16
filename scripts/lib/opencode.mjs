// G49 (run 20261216-1039-cadc): the opencode setup for the local model: generated config and roles in the home directory,
// a copy into a task's worktree, a probe of the server and a smoke test. Installs and downloads nothing; the key only travels in an env var.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { homeDir, globalConfig, readHome, writeHome } from './home.mjs';
import { which } from './cli-util.mjs';
import { excludeWorktrees } from './commands-team.mjs';

/** ~/.make-it-ship/opencode: mis's own copy; the user's opencode configuration (XDG config dir) is never read or written. */
export const opencodeHome = () => join(homeDir(), 'opencode');

const DENY = ['external_directory', 'webfetch', 'websearch', 'subagent', 'question'];
const DENY_BASH = ['git push*', 'git commit*', 'git reset*', 'rm -rf*', 'curl*', 'wget*', 'npm install*', 'pip install*'];

const role = (model, steps, body) => `---
description: Make It Ship local role
mode: primary
model: ${JSON.stringify(`mis/${model}#mis`)}
steps: ${steps}
permissions:
${DENY.map((d) => `  ${d}: deny`).join('\n')}
  bash:
${DENY_BASH.map((d) => `    "${d}": deny`).join('\n')}
---
${body}
`;

const IMPLEMENTER = `You are the implementer of a Make It Ship task, working only in this worktree.
- Make the given failing tests pass. Write the smallest code that does it.
- Never touch the tests or any file the brief does not name.
- Read the brief's sections (design, files, commands) before you edit.
- Finish with a report: "STATUS: DONE" or "STATUS: BLOCKED <why>", the files you changed and the test result.`;
const FIXER = `You are the fixer of a Make It Ship task, working only in this worktree.
- Read the failing check output in the brief, find the cause and fix it.
- Change only the files the brief allows; never touch the tests.
- Finish with a report: "STATUS: DONE" or "STATUS: BLOCKED <why>", the files you changed and the test result.`;

/** The three file texts, keyed by path under opencodeHome(). The key is never in them: opencode reads {env:MIS_LOCAL_API_KEY}. */
export function renderOpencode({ url, model }) {
  const cfg = {
    providers: {
      mis: {
        package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL: url, apiKey: '{env:MIS_LOCAL_API_KEY}' },
        models: { [model]: { limit: { context: 32768, output: 8192 }, capabilities: { tools: true }, variants: { mis: { body: { temperature: 0.1 } } } } },
      },
    },
  };
  return {
    'opencode.jsonc': JSON.stringify(cfg, null, 2) + '\n',
    'agents/mis-implementer.md': role(model, 40, IMPLEMENTER),
    'agents/mis-fixer.md': role(model, 30, FIXER),
  };
}

/** opencode.jsonc is rewritten every time (url and model change); a role file only when missing (the user may edit it). */
export function writeOpencodeHome({ url, model }) {
  const home = opencodeHome();
  mkdirSync(join(home, 'agents'), { recursive: true });
  for (const [name, text] of Object.entries(renderOpencode({ url, model }))) {
    const p = join(home, name);
    if (name === 'opencode.jsonc' || !existsSync(p)) writeFileSync(p, text);
  }
}

/** Copy the home files into <wt>/.opencode and keep them out of git; refuse a repository that tracks files there. */
export function installInto(wt, root) {
  const tracked = spawnSync('git', ['-C', root, 'ls-files', '.opencode'], { encoding: 'utf8' }).stdout.trim();
  if (tracked) throw new Error('the repository tracks files under .opencode; mis will not overwrite them');
  const dest = join(wt, '.opencode');
  if (lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('.opencode in the worktree is a symlink; mis will not write through it');
  rmSync(dest, { recursive: true, force: true }); // rmSync removes links themselves, never their targets
  cpSync(opencodeHome(), dest, { recursive: true, filter: (s) => !s.endsWith('/verified.json') });
  excludeWorktrees(root, '.opencode/');
}

export const isLoopback = (url) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname); } catch { return false; } };

/** Is the server up with the model and tool calls? Never throws: {ok:true} or {ok:false, step, detail}. */
export async function probeLocal({ url, model, key, timeoutMs = 10000 }) {
  if (!isLoopback(url) && !key) return { ok: false, step: 'key', detail: 'a remote server needs an API key' };
  const headers = { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) };
  let step = 'models';
  try {
    const m = await (await fetch(`${url}/models`, { headers, signal: AbortSignal.timeout(timeoutMs) })).json();
    if (!m?.data?.some((d) => d.id === model)) return { ok: false, step, detail: `${model} is not listed` };
    step = 'tools';
    const body = { model, messages: [{ role: 'user', content: 'Call ping with x=1.' }], tools: [{ type: 'function', function: { name: 'ping', parameters: { type: 'object', properties: { x: { type: 'number' } }, required: ['x'] } } }], tool_choice: 'required', temperature: 0 };
    const c = await (await fetch(`${url}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })).json();
    return c?.choices?.[0]?.message?.tool_calls?.length > 0 ? { ok: true } : { ok: false, step, detail: 'no tool_calls came back' };
  } catch (e) { return { ok: false, step, detail: String(e?.message ?? e) }; }
}

/** One failing test in a temp repository: does the local model make it pass? Records opencodeHome()/verified.json; always removes the temp dir. */
export function smoke({ url, model, key, opencodeBin = which('opencode') }) {
  const dir = mkdtempSync(join(tmpdir(), 'mis-smoke-'));
  let ok = false, reason = '';
  try {
    if (!opencodeBin) throw new Error('opencode is not on PATH');
    writeFileSync(join(dir, 'add.mjs'), 'export const add = (a, b) => a - b;\n');
    writeFileSync(join(dir, 'add.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './add.mjs';\ntest('add', () => assert.equal(add(2, 3), 5));\n");
    spawnSync('git', ['init', '-q'], { cwd: dir });
    writeOpencodeHome({ url, model });
    installInto(dir, dir);
    const env = { ...process.env, OPENCODE_DISABLE_CLAUDE_CODE: '1', MIS_LOCAL_API_KEY: key ?? '' };
    const r = spawnSync(opencodeBin, ['run', '--agent', 'mis-implementer', '--model', `mis/${model}`, '--auto', '--format', 'json', 'Make add.test.mjs pass by fixing add.mjs. Change no other file.'], { cwd: dir, env, encoding: 'utf8', timeout: 600000 });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`opencode exited ${r.status}`);
    // run the file itself: nested under node --test, a child `node --test` exits 0 even when the test fails
    const t = spawnSync(process.execPath, ['add.test.mjs'], { cwd: dir, encoding: 'utf8' });
    ok = t.status === 0;
    if (!ok) reason = 'the model did not make the test pass';
  } catch (e) { reason = String(e?.message ?? e); } finally { rmSync(dir, { recursive: true, force: true }); }
  const v = { url, model, at: new Date().toISOString(), ok, reason };
  writeHome('opencode/verified.json', v);
  return v;
}

/** What setup knows, with no network: the configured url and model, opencode on PATH and the last smoke result. */
export function localStatus() {
  const l = globalConfig().failover?.local ?? {};
  return { url: l.url ?? null, model: l.model ?? null, opencode: which('opencode'), verified: readHome('opencode/verified.json') };
}
