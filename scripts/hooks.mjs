#!/usr/bin/env node
// Always-on hooks (M6): SessionStart, SubagentStart, ... One entry, event name in argv[2].
// Fail-open by design: any error or bad input prints nothing and exits 0 so a session is never blocked.
// (guard.mjs is the separate fail-closed PreToolUse hook.)
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { styleRules, currentStyle } from './lib/style.mjs';
import { globalConfig, guardOn, planApprovalOn } from './lib/home.mjs';
import { contextPercent } from './lib/context.mjs';
import { readSession, updateSession } from './lib/home.mjs';
import { timelineLog, sessionKind } from './lib/timeline.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const context = (event, text) => text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : null;

/** Text of the last assistant message in a transcript (for <remember> tags). */
function lastAssistantText(path) {
  if (!path) return '';
  const lines = readFileSync(path, 'utf8').trimEnd().split('\n');
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 50; i--) {
    try {
      const e = JSON.parse(lines[i]);
      if (e.type === 'assistant') return (e.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    } catch { /* partial line */ }
  }
  return '';
}

/**
 * G49 (run 20261216-1039-cadc): Before, a Claude limit stop only waited for the user; now the limit hooks start the delegate runner.
 * StopFailure (rate_limit) and Stop (a saved window at 95 percent or a limit message in the last answer) record the stop and call
 * startRunner (nothing starts without a connected provider, a ready task or with the guard on). Returns a message for the user, or null.
 * Fail-open: any error means no handover. The runner module loads only when a trigger fires.
 */
async function handover(input, cwd, { stopFailure = false } = {}) {
  try {
    const { claudeUsage, recordLimitStop } = await import('./lib/usage.mjs');
    if (stopFailure) { if (input.error !== 'rate_limit') return null; recordLimitStop(input); }
    else if (!claudeUsage().limited) {
      // only Claude Code's own short limit message counts: its first line, not a line of a long answer that talks about limits
      const msg = String(input.last_assistant_message ?? '');
      const first = msg.length <= 300 ? msg.split('\n')[0] : '';
      if (!(await import('./lib/commands-ops.mjs')).parseLimit(first).blocked) return null;
      recordLimitStop({ ...input, last_assistant_message: first });
    }
    if (!claudeUsage().limited) return null;
    const r = (await import('./lib/commands-delegate.mjs')).startRunner(cwd, { why: stopFailure ? 'limit-stop' : 'stop', pane: process.env.TMUX_PANE });
    return /guard/.test(r.skipped ?? '') ? 'Claude is at its usage limit and tasks are ready for another provider; the guard is on, so nothing started. Run: mis delegate run --detach' : null;
  } catch { return null; }
}

/** claude-mem-style observation of one tool use (config memory.observe, default on); the same record twice in a row is kept once.
 *  Returns the key it recorded: the caller saves it as lastObs (G32: observe never writes to sess). */
async function observe(input, sess) {
  if (!input.cwd || globalConfig().memory?.observe === false) return;
  try {
    const { observation, recordObservation } = await import('./lib/observe.mjs');
    const { realpathSync } = await import('node:fs');
    let root = null;
    try { root = realpathSync((await import('./lib/tree-hash.mjs')).repoRoot(input.cwd)); } catch { /* outside a repo: absolute paths */ }
    const o = observation(input, root);
    const key = o && `${o.type} ${o.title}`;
    if (!o || sess.lastObs === key) return;
    recordObservation(input.cwd, { session: input.session_id, ...o });
    return key;
  } catch { /* fail-open */ }
}

/** Once per turn: summarize this turn's observations in the background (config memory.summarize, default on; interactive sessions only). */
function startSummarizer(input) {
  const m = globalConfig().memory ?? {};
  if (!input.cwd || input.stop_hook_active || m.observe === false || m.summarize === false || sessionKind() !== 'interactive') return;
  try {
    spawn(process.execPath, [join(ROOT, 'scripts', 'memory-worker.mjs'), input.cwd, String(input.session_id ?? ''), String(input.transcript_path ?? ''), String(m.model ?? '')],
      { detached: true, stdio: 'ignore', cwd: input.cwd }).unref();
  } catch { /* fail-open */ }
}

const handlers = {
  async SessionStart(input) {
    const cwd = input.cwd || process.cwd();
    const { disciplineText } = await import('./lib/discipline.mjs');
    const questions = planApprovalOn(); // G41 (run 20261202-0757-da3c): the questions setting, off by default
    const parts = [disciplineText({ proactive: globalConfig().proactive !== false, questions }), styleRules(currentStyle(input.session_id))];
    if (input.cwd) timelineLog(cwd, { event: 'session-start', session: input.session_id, kind: sessionKind(), source: input.source });
    try {
      const { loadRun, TERMINAL, FOREIGN_ROOT } = await import('./lib/state.mjs');
      // B2 (run 20261207-1645-6974): another repository's state root (O1) has no run here, but the freeze and debug scope the guard applies
      // in this repository are still named (before, the error skipped them); outside a repository, the catch below as before
      let run = null; try { run = loadRun(cwd); } catch (e) { if (e.code !== FOREIGN_ROOT) throw e; }
      if (run && !TERMINAL.includes(run.state.state)) {
        parts.push(`There is an active Make It Ship run ${run.state.runId} (state ${run.state.state}). To continue it, invoke /make-it-ship:resume; to drop it, run mis cancel.`);
      }
      const f = (await import('./lib/home.mjs')).readHome('freeze.json');
      const { realpathSync } = await import('node:fs');
      // L8, m9 (run 20261207-1645-6974): as guard.mjs applies them, while the session cwd's real path is the root they were set in or inside
      // it (before, only while the session's repository was that one); one set outside any repository is named in the catch below
      // L8 r1 (run 20261207-1645-6974, review round 1): Before, cwd kept the case it was written in, so on a volume that ignores case a cwd
      // naming the root in another case got no line while the guard applied them; now both sides in the case the volume keeps, as the guard
      const native = (p) => { try { return realpathSync.native(p); } catch { return p; } };
      const here = realpathSync.native(cwd), holds = (r) => !!r && (here + sep).startsWith(native(r) + sep);
      const frozen = f?.dir && holds(f.root) ? f.dir : null;
      if (frozen) parts.push(`Edits are frozen to ${frozen}: Write/Edit outside it are denied until the user runs mis unfreeze.`);
      const ds = (await import('./lib/home.mjs')).readHome('debug-scope.json');
      // G13: asks show as in guard.mjs: with the guard on, and always to a team worker (MIS_TEAM_ID)
      if (ds?.paths?.length && holds(ds.root)) parts.push(`A debug scope is set (${ds.paths.join(', ')}): ${process.env.MIS_TEAM_ID || guardOn() ? 'the guard asks' : 'the guard is off, so nothing asks'} before Write/Edit outside it. Clear it with mis debug scope --clear when the fix is done.`);
      const loop = (await import('./lib/loop.mjs')).readLoop(cwd);
      // G41: before, it always said to ask the user; with questions off the agent keeps going and cancels only when the user asks
      if (loop.active && (!loop.session || loop.session === input.session_id)) parts.push(`There is an active Make It Ship loop: "${loop.task}" (${loop.iteration}/${loop.max} continues used). Keep working toward a REPORTED, VERIFIED run${questions ? ', or ask the user and run mis loop cancel.' : '; run mis loop cancel only when the user asks to stop.'}`);
    } catch {
      try { const f = (await import('./lib/home.mjs')).readHome('freeze.json'); if (f?.dir && !f.root) parts.push(`Edits are frozen to ${f.dir}: Write/Edit outside it are denied until the user runs mis unfreeze.`); } catch { /* no home */ }
    }
    try { (await import('./lib/posttool.mjs')).pruneSessions(); } catch { /* best effort */ }
    // M9-A: daily cleanup of finished state, config check, update notice (cache only), status-line hint. Each fails open.
    try { (await import('./lib/update.mjs')).dailyMaintenance((await import('./lib/state.mjs')).stateRoot(cwd)); } catch { /* outside a repo */ }
    try {
      const { loadConfig } = await import('./lib/config.mjs');
      const c = loadConfig((await import('./lib/tree-hash.mjs')).repoRoot(cwd));
      if (c.exists && c.errors.length) parts.push(`.make-it-ship.json is invalid (${c.errors.slice(0, 3).join('; ')}): mis start and mis check refuse it until it is fixed. Tell the user.`);
    } catch { /* outside a repo */ }
    try { parts.push((await import('./lib/update.mjs')).followUpgrade()); } catch { /* fail-open */ }
    try { parts.push((await import('./lib/update.mjs')).updateNotice()); } catch { /* fail-open */ }
    try { parts.push((await import('./lib/install.mjs')).statusLineNotice()); } catch { /* fail-open */ }
    try {
      const mem = await import('./lib/memory.mjs'), wiki = await import('./lib/wiki.mjs');
      try { (await import('./lib/state.mjs')).stateRoot(cwd); mem.projectEnsure(cwd); } catch { /* outside a repo: nothing to detect */ }
      // After compaction the preserved block already carries the priority notes and directives; add only the project facts.
      const todos = input.source === 'compact' ? (await import('./lib/tracking.mjs')).todoBlock(readSession(input.session_id).todos) : '';
      parts.push(input.source === 'compact' ? [mem.preCompactContext(cwd), todos, mem.projectContext(cwd)].filter(Boolean).join('\n\n') : mem.memorySessionContext(cwd), wiki.wikiSessionContext(cwd));
      if (input.source === 'compact') parts.push(wiki.wikiPreCompact(cwd));
    } catch { /* memory and wiki are optional context */ }
    const m = globalConfig().memory ?? {};
    let notice = null;
    if (input.cwd && input.source !== 'resume' && m.context !== false) {
      try {
        const S = await import('./lib/summarize.mjs'), { readObservations } = await import('./lib/observe.mjs'), { basename } = await import('node:path');
        let project = basename(cwd);
        try { project = basename((await import('./lib/tree-hash.mjs')).repoRoot(cwd)); } catch { /* outside a repo */ }
        parts.push((await import('./lib/recall.mjs')).renderRecent({ project, memories: S.readMemories(cwd), summaries: S.readSummaries(cwd), raw: readObservations(cwd),
          observations: m.contextObservations ?? 50, maxChars: m.contextMaxChars ?? 6000 }));
      } catch { /* recall is optional context */ }
    }
    // claude-mem users: this project's claude-mem history is imported once, in the background (shown from the next session)
    if (input.cwd) try {
      const { claudeMemDb } = await import('./lib/claude-mem-import.mjs'), { projectDir, readMeta } = await import('./lib/memstore.mjs'), { existsSync } = await import('node:fs');
      if (m.importClaudeMem !== false && existsSync(claudeMemDb()) && !readMeta(projectDir(cwd))?.claudeMem)
        spawn(process.execPath, [join(ROOT, 'scripts', 'memory-worker.mjs'), '--import', cwd], { detached: true, stdio: 'ignore', cwd }).unref();
    } catch { /* fail-open */ }
    if (m.observe !== false && m.summarize !== false) {
      const { readHome: rh, writeHome: wh } = await import('./lib/home.mjs');
      if (!rh('memory-notice.json')) {
        notice = 'Make It Ship memory: at the end of each turn a background Haiku call (claude -p, no tools) summarizes what was done, like claude-mem; it costs Haiku tokens. Turn it off with: mis config set memory.summarize false';
        try { wh('memory-notice.json', { shownAt: new Date().toISOString() }); } catch { /* unwritable home: show again next time */ }
      }
    }
    const { buildCodeMap } = await import('./lib/codemap.mjs');
    parts.push(buildCodeMap(cwd));
    const out = context('SessionStart', parts.filter(Boolean).join('\n\n'));
    return notice ? { ...out, systemMessage: notice } : out;
  },
  async UserPromptSubmit(input) {
    const { detectKeywords, styleSwitch, learnedSkills, promptContext } = await import('./lib/keywords.mjs');
    const { homeDir } = await import('./lib/home.mjs');
    const prompt = String(input.prompt ?? '');
    try { (await import('./lib/hud-sources.mjs')).notePrompt(input.session_id); } catch { /* unwritable home: no prompt time */ }
    let style = styleSwitch(prompt);
    if (style) { try { (await import('./lib/style.mjs')).setStyle(style, input.session_id || 'default'); } catch { style = null; /* unwritable home: no notice, keep the rest */ } }
    let root = null;
    try { const { repoRoot } = await import('./lib/tree-hash.mjs'); root = repoRoot(input.cwd || process.cwd()); } catch { /* not a repo */ }
    const text = promptContext(detectKeywords(prompt, { disabled: globalConfig().keywords.disabled }), style, learnedSkills(prompt, root, homeDir()));
    // F11: a lasting instruction is only suggested for project memory, never saved without the user.
    const directives = (await import('./lib/tracking.mjs')).directiveCandidates(prompt);
    const hint = directives.length ? `This prompt contains what looks like a lasting instruction:\n${directives.map((d) => `- "${d}"`).join('\n')}\nIf the user wants it kept for future sessions, offer to save it with the project_memory_add_directive tool; do not save it without asking.` : '';
    return context('UserPromptSubmit', [text, hint].filter(Boolean).join('\n\n'));
  },
  async Stop(input) {
    const cwd = input.cwd || process.cwd();
    startSummarizer(input);
    const handed = await handover(input, cwd);
    try { (await import('./lib/memory.mjs')).extractRemember(typeof input.last_assistant_message === 'string' ? input.last_assistant_message : lastAssistantText(input.transcript_path), cwd); } catch { /* best effort */ }
    const { loopForSession, writeLoop, endLoop, loopDecision, freshEvidence } = await import('./lib/loop.mjs');
    const loop = loopForSession(cwd, input.session_id);
    if (loop.active) {
      let run = null, v = null, refusal;
      try {
        const { loadRun } = await import('./lib/state.mjs');
        run = loadRun(cwd);
        if (run) {
          const { verdictContext, gateRefusal } = await import('./lib/commands.mjs');
          const { verdict } = await import('./lib/verdict.mjs');
          v = verdict(run.state, verdictContext(run, cwd));
          if (run.state.state === 'AWAITING_APPROVAL') refusal = gateRefusal(run.state, cwd);
        }
      } catch { /* not a repo or no run */ }
      const d = loopDecision(loop, run, v, input.stop_hook_active === true, run ? freshEvidence(run, loop.startedAt) : false, refusal);
      if (d.end) endLoop(cwd, d.end);
      else if (d.save || d.iterate) writeLoop(cwd, { ...loop, ...d.save, ...(d.iterate ? { iteration: d.iterate } : {}) });
      if (d.iterate) return { decision: 'block', reason: d.block };
      return { systemMessage: d.message };
    }
    // No loop owns this stop: workflow drift (F5) first, then the opt-in simplifier (F6), then the context warning.
    const T = await import('./lib/tracking.mjs');
    const sess = readSession(input.session_id);
    try {
      const { loadRun } = await import('./lib/state.mjs');
      const run = loadRun(cwd);
      if (run?.state.state === 'EXECUTING' && sess.files?.length) {
        const d = T.driftDecision(run, (await import('./lib/commands.mjs')).verdictContext(run, cwd), sess);
        if (d?.reset && sess.drift) updateSession(input.session_id, (x) => { delete x.drift; });
        if (d?.reason) { updateSession(input.session_id, (x) => { x.drift = d.save; }); return { decision: 'block', reason: d.reason }; }
      }
    } catch { /* not a repo or no run */ }
    const s = input.stop_hook_active === true ? null : T.simplifyDecision(globalConfig(), sess);
    if (s) { updateSession(input.session_id, (x) => { x.simplified = s.key; }); return { decision: 'block', reason: s.reason }; }
    const pct = contextPercent(input.transcript_path);
    const warn = pct >= 75 ? `Context is about ${pct}% full. Consider /compact or a fresh session; run state is kept (mis status / /make-it-ship:resume).` : null;
    return warn || handed ? { systemMessage: [warn, handed].filter(Boolean).join('\n') } : null;
  },
  /** G49: a turn that ended on an API error; its output and exit code are ignored by Claude Code. */
  async StopFailure(input) { await handover(input, input.cwd || process.cwd(), { stopFailure: true }); return null; },
  async PostToolUse(input) {
    const { matchingRules, isTestCommand, EDIT_REMINDER_EVERY } = await import('./lib/posttool.mjs');
    const T = await import('./lib/tracking.mjs');
    const sess = readSession(input.session_id);
    // G32 (run 20261127-1221-9b6d): a change applies to this entry copy, which the decisions below read, and is replayed on a fresh read
    // at the end, so fields another hook wrote meanwhile stay: counters add, lists append, the resets, todos and lastObs are the last write.
    const changes = [], change = (f) => { f(sess); changes.push(f); };
    const ti = input.tool_input ?? {};
    // Q12 (run 20261211-1105-e734): Before, an agent the session stopped with TaskStop got no SubagentStop, so the HUD counted it for hours;
    // now its tracking file goes here (task_id, or the deprecated shell_id; an id no agent has changes nothing)
    if (input.tool_name === 'TaskStop') { try { T.agentStop(input.session_id, ti.task_id ?? ti.shell_id); } catch { /* best effort */ } }
    const out = [];
    const file = ti.file_path ?? ti.notebook_path ?? ti.path;
    const isEdit = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(input.tool_name);
    if (file) {
      const { resolve } = await import('node:path');
      const abs = resolve(input.cwd || process.cwd(), String(file));
      if (isEdit) change((s) => T.noteEdit(s, abs));
      if (input.tool_name === 'Read') change((s) => T.noteRead(s, abs));
      try {
        const { repoRoot } = await import('./lib/tree-hash.mjs');
        const root = repoRoot(dirname(abs));
        const seen = new Set(sess.rules ?? []);
        const fresh = matchingRules(root, abs).filter((r) => !seen.has(r.hash));
        for (const r of fresh) out.push(`Project rule (${r.path}):\n${r.body}`);
        change((s) => { s.rules = [...new Set([...(s.rules ?? []), ...fresh.map((r) => r.hash)])]; });
      } catch { /* outside a repo or unreadable rules */ }
    }
    if (input.tool_name === 'TodoWrite') change((s) => { s.todos = T.todosFrom(ti) ?? s.todos; });
    if (input.tool_name === 'Skill' && ti.skill) {
      change((s) => { s.skills = [...new Set([...(s.skills ?? []), String(ti.skill)])].slice(-30); });
      if (input.cwd) timelineLog(input.cwd, { event: 'skill', skill: String(ti.skill), session: input.session_id });
    }
    if (isEdit) {
      change((s) => { s.edits = (s.edits ?? 0) + 1; });
      if (sess.edits % EDIT_REMINDER_EVERY === 0) out.push(`${sess.edits} edits since the last test run: run the tests (or mis check) and read the output before claiming progress.`);
    }
    if (input.tool_name === 'Bash' && isTestCommand(ti.command)) {
      change((s) => { s.edits = 0; s.failures = {}; });
      try { (await import('./lib/memory.mjs')).learnTestCommand(input.cwd || process.cwd(), ti.command); } catch { /* best effort */ }
    }
    // <remember> tags count only in subagent results (the model's own words), never in files or command output it read.
    if (['Agent', 'Task'].includes(input.tool_name)) {
      const r = input.tool_response;
      const text = typeof r === 'string' ? r : Array.isArray(r?.content) ? r.content.filter((c) => c?.type === 'text').map((c) => c.text).join('\n') : typeof r?.result === 'string' ? r.result : '';
      try { (await import('./lib/memory.mjs')).extractRemember(text, input.cwd || process.cwd()); } catch { /* best effort */ }
    }
    const obs = await observe(input, sess);
    if (obs) change((s) => { s.lastObs = obs; });
    // M9-D telemetry: a no-op unless the user turned it on (mis telemetry on); local file only.
    if (input.tool_name === 'Skill') (await import('./lib/telemetry.mjs')).logEvent({ event: 'skill_run', skill: String(ti.skill ?? ti.command ?? ''), outcome: 'invoked' });
    try { updateSession(input.session_id, (s) => changes.forEach((f) => f(s))); } catch { /* unwritable home */ }
    return context('PostToolUse', out.join('\n\n'));
  },
  async PostToolUseFailure(input) {
    const obs = await observe(input, readSession(input.session_id));
    const key = `${input.tool_name}:${String(input.tool_input?.command ?? input.tool_input?.file_path ?? '').slice(0, 200)}`;
    // unguarded, as before: an unwritable session file is traced as this hook's error (mis doctor session)
    const sess = updateSession(input.session_id, (s) => { if (obs) s.lastObs = obs; s.failures = { ...s.failures, [key]: (s.failures?.[key] ?? 0) + 1 }; });
    const n = sess.failures[key];
    return n >= 3 && n % 3 === 0
      ? context('PostToolUseFailure', `This exact ${input.tool_name} call has failed ${n} times. Stop retrying it: find the root cause first (reproduce, read the full error, test one hypothesis at a time; /make-it-ship:debug).`)
      : null;
  },
  async PreCompact(input) {
    const cwd = input.cwd || process.cwd();
    const todos = (await import('./lib/tracking.mjs')).todoBlock(readSession(input.session_id).todos);
    const text = [(await import('./lib/memory.mjs')).preCompactContext(cwd), todos, (await import('./lib/wiki.mjs')).wikiPreCompact(cwd)].filter(Boolean).join('\n\n');
    return text ? { systemMessage: `Make It Ship keeps this across compaction (re-injected at the next session start):\n${text}` } : null;
  },
  async SessionEnd(input) {
    const cwd = input.cwd || process.cwd();
    (await import('./lib/wiki.mjs')).wikiSessionEnd(cwd, input);
    const T = await import('./lib/tracking.mjs');
    const sess = readSession(input.session_id);
    try { T.clearAgents(input.session_id); } catch { /* best effort */ }
    if (!input.cwd) return null; // the summary and timeline belong to the host's project, never to the process cwd
    timelineLog(cwd, { event: 'session-end', session: input.session_id, reason: input.reason });
    try {
      const { stateRoot, loadRun } = await import('./lib/state.mjs');
      const { realpathSync, mkdirSync, writeFileSync } = await import('node:fs');
      const { repoRoot } = await import('./lib/tree-hash.mjs');
      const dir = join(stateRoot(cwd), 'session-summaries');
      mkdirSync(dir, { recursive: true });
      const id = String(input.session_id || 'default').replace(/[^\w.-]/g, '_');
      const root = realpathSync(repoRoot(cwd));
      const reads = T.readsUnder(sess.reads, root); // reads in other repositories are not this project's hot paths
      writeFileSync(join(dir, `${id}.md`), T.sessionSummary({ id, reason: input.reason, sess: { ...sess, reads }, run: loadRun(cwd), root }));
      if (Object.keys(reads).length) {
        const mem = await import('./lib/memory.mjs');
        const m = mem.projectEnsure(cwd);
        mem.projectSave(cwd, { ...m, hotPaths: T.mergeHotPaths(m.hotPaths, reads) });
      }
    } catch { /* outside a repo: the summary needs the repository state dir */ }
    return null;
  },
  async SubagentStop(input) {
    const cwd = input.cwd || process.cwd();
    const T = await import('./lib/tracking.mjs');
    try { T.agentStop(input.session_id, input.agent_id); } catch { /* best effort */ }
    if (input.cwd) timelineLog(cwd, { event: 'subagent-stop', session: input.session_id, agent: input.agent_type });
    if (input.stop_hook_active === true) return null; // asked once already; never hold a subagent twice
    // F2: block once (the finishing subagent is the one who can fix it) when files it reports creating do not exist.
    const { repoRoot } = await import('./lib/tree-hash.mjs');
    const { realpathSync } = await import('node:fs');
    const text = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : lastAssistantText(input.agent_transcript_path);
    let root;
    try { root = realpathSync(repoRoot(cwd)); } catch { return null; } // outside a repo: only repository paths are checked
    const missing = T.missingDeliverables(text, cwd, root);
    if (!missing.length) return null;
    return { decision: 'block', reason: `[MAKE IT SHIP] Your report says you created or wrote ${missing.join(', ')}, but ${missing.length > 1 ? 'these files do' : 'that file does'} not exist. Create ${missing.length > 1 ? 'them' : 'it'} now, or correct your report so it names only files that exist.` };
  },
  async PreToolUse(input) {
    // F4: reminders only. guard.mjs is the separate fail-closed hook that decides; this one never returns a decision.
    const T = await import('./lib/tracking.mjs');
    const out = [];
    if (['Agent', 'Task'].includes(input.tool_name)) {
      const { running } = T.agentCounts(input.session_id);
      if (running >= 4) out.push(`${running} subagents are already running in this session: wait for their results before starting more.`);
      const sess = readSession(input.session_id);
      if (!sess.deliverHint) {
        out.push('Name the exact files the subagent must create and ask it to list them in its report; the files it reports are checked when it stops.');
        updateSession(input.session_id, (s) => { s.deliverHint = true; });
      }
    }
    if (input.tool_name === 'Bash' && /\bgit\s+commit\b/.test(String(input.tool_input?.command ?? ''))) {
      const c = T.todoCounts(readSession(input.session_id).todos);
      if (c && c.done < c.total) out.push(`${c.total - c.done} of ${c.total} todos are still open; commit only what is finished and verified.`);
    }
    return context('PreToolUse', out.join('\n'));
  },
  async PermissionRequest(input) {
    return (await import('./lib/readonly.mjs')).permissionDecision(input);
  },
  async SubagentStart(input) {
    // F1: track first, so the count is right even when the style is off.
    try { (await import('./lib/tracking.mjs')).agentStart(input.session_id, input.agent_id, input.agent_type); } catch { /* best effort */ }
    if (input.cwd) timelineLog(input.cwd, { event: 'subagent-start', session: input.session_id, agent: input.agent_type });
    const rules = styleRules(currentStyle(input.session_id));
    if (!rules) return null;
    let re = null;
    try { if (globalConfig().subagentMatcher) re = new RegExp(globalConfig().subagentMatcher, 'i'); } catch { re = null; }
    if (re && input.agent_type && !re.test(String(input.agent_type))) return null;
    return context('SubagentStart', rules);
  },
};

// The memory summarizer's own `claude -p` (MIS_MEMORY_WORKER) must never record, summarize or spawn again.
if (process.env.MIS_MEMORY_WORKER) process.exit(0);

let input = {};
try {
  let raw = '';
  for await (const c of process.stdin) raw += c;
  try { input = raw.trim() ? JSON.parse(raw.replace(/^﻿/, '')) : {}; } catch { input = {}; }
  if (!input || typeof input !== 'object' || Array.isArray(input)) input = {};
  if (typeof input.cwd !== 'string') delete input.cwd; // a malformed cwd must not reach the trace or a git probe
  try { (await import('./lib/trace.mjs')).appendTrace({ cwd: input.cwd, hook: process.argv[2], tool: input.tool_name }); } catch { /* tracing is optional */ }
  const out = await handlers[process.argv[2]]?.(input);
  if (out) process.stdout.write(JSON.stringify(out) + '\n');
} catch (e) {
  // fail-open; recorded so `mis doctor session` can show recent hook errors
  try { (await import('./lib/trace.mjs')).appendTrace({ cwd: input?.cwd || process.cwd(), hook: process.argv[2], error: String(e?.message ?? e).slice(0, 300) }); } catch { /* nothing */ }
}
process.exit(0);
