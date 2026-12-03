// Research loops — sciomc sessions, autoresearch evaluator contract and limits, self-improve approval gate, writer-memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, mis, git } from '../helpers.mjs';
import { extractFindings, checkEvaluator, checkResult } from '../../scripts/lib/commands-research.mjs';
import { classify } from '../../scripts/lib/policy.mjs';

const ok = (r) => { assert.equal(r.code, 0, r.err + r.out); return r.json; };

const STAGE = `[FINDING:F1] Startup is slow
cold start is 2.1s (n=5)
[CONFIDENCE:HIGH] five runs agree
[/FINDING]
[EVIDENCE:F1]
- Command: hyperfine 'node app'
- Content: 2.1 s ± 0.1
[/EVIDENCE]
[FINDING:F2] Maybe the cache
no data yet
[/FINDING]`;

test('research findings: tags are extracted and weak findings (no evidence or confidence) are flagged', () => {
  const [f1, f2] = extractFindings(STAGE);
  assert.equal(f1.id, 'F1'); assert.equal(f1.confidence, 'HIGH'); assert.equal(f1.evidence.length, 1); assert.deepEqual(f1.problems, []);
  assert.deepEqual(f2.problems, ['no [EVIDENCE] block', 'no [CONFIDENCE] level']);
});

test('mis research: session with N stages for parallel scientists, add records findings, report separates verified from weak, limits stop it', () => {
  const dir = makeRepo();
  const s = ok(mis(dir, ['research', 'start', 'why', 'is', 'startup', 'slow', '--stages', '2', '--max-iterations', '2']));
  assert.equal(s.stages.length, 2);
  assert.match(s.next, /2 scientist subagents in ONE message/);
  const a = ok(mis(dir, ['research', 'add', s.id, '1', '-'], { input: STAGE }));
  assert.equal(a.findings, 2); assert.deepEqual(a.weak.map((w) => w.id), ['F2']); assert.deepEqual(a.remaining, [2]);
  const rep = ok(mis(dir, ['research', 'report', s.id]));
  const md = readFileSync(rep.report, 'utf8');
  assert.match(md, /### F1: Startup is slow/); assert.match(md, /Unverified[\s\S]*F2: Maybe the cache/); assert.match(md, /- stage 2/);
  ok(mis(dir, ['research', 'add', s.id, '2', '-'], { input: 'nothing tagged' }));
  const third = mis(dir, ['research', 'add', s.id, '1', '-'], { input: STAGE });
  assert.equal(third.code, 1); assert.match(third.err, /STOPPED: 2 iterations used/);
  assert.equal(ok(mis(dir, ['research', 'status', s.id])).status, 'stopped');
  const late = ok(mis(dir, ['research', 'start', 'x', '--max-runtime', '1ms']));
  assert.match(mis(dir, ['research', 'add', late.id, '1', '-'], { input: STAGE }).err, /max runtime reached/);
});

test('autoresearch evaluator contract: command, timeoutSec and json output are required; results need a boolean pass', () => {
  assert.deepEqual(checkEvaluator({ command: 'x', timeoutSec: 5, output: 'json' }), []);
  assert.equal(checkEvaluator({ command: '', timeoutSec: 0, output: 'text' }).length, 3);
  assert.equal(checkResult({ pass: true, score: 3 }), null);
  assert.match(checkResult({ pass: 'yes' }), /boolean/);
  assert.match(checkResult({ pass: true, score: 'hi' }), /number/);
  assert.match(checkResult(undefined), /not a JSON object/);
});

test('mis autoresearch: iterations write evaluation JSON and a markdown decision log; failing iterations do not stop; contract errors are recorded', () => {
  const dir = makeRepo({ 'score.txt': '1' });
  ok(mis(dir, ['autoresearch', 'init', 'speed', '--mission', 'make it faster', '--eval', `node -e "const s=+require('fs').readFileSync('score.txt','utf8');console.log(JSON.stringify({pass:s>=3,score:s}))"`]));
  assert.match(mis(dir, ['autoresearch', 'init', 'bad', '--mission', 'm', '--eval', 'x', '--eval-timeout', '0']).err, /evaluator contract/);
  ok(mis(dir, ['autoresearch', 'start', 'speed', '--max-iterations', '3']));
  const e1 = ok(mis(dir, ['autoresearch', 'eval', 'speed', '--decision', 'baseline']));
  assert.equal(e1.status, 'fail'); assert.equal(e1.stopped, false);
  writeFileSync(join(dir, 'score.txt'), '5');
  const e2 = ok(mis(dir, ['autoresearch', 'eval', 'speed', '--decision', 'cache the parse']));
  assert.equal(e2.status, 'pass'); assert.equal(e2.best.iteration, 2);
  writeFileSync(join(dir, '.make-it-ship/autoresearch/speed/evaluator.json'), JSON.stringify({ command: 'echo not-json', timeoutSec: 5, output: 'json' }));
  const e3 = ok(mis(dir, ['autoresearch', 'eval', 'speed', '--decision', 'try']));
  assert.equal(e3.status, 'contract-error'); assert.equal(e3.stopped, true); assert.equal(e3.reason, 'max iterations reached');
  const st = ok(mis(dir, ['autoresearch', 'status', 'speed']));
  const log = readFileSync(st.log, 'utf8');
  for (const re of [/Iteration 1 — fail/, /decision: cache the parse/, /Iteration 3 — contract-error/, /evaluator problem/, /Stopped[\s\S]*max iterations/]) assert.match(log, re);
  assert.deepEqual(readdirSync(join(st.log, '..', 'evaluations')), ['iteration-0001.json', 'iteration-0002.json', 'iteration-0003.json']);
  assert.match(mis(dir, ['autoresearch', 'eval', 'speed']).err, /no running autoresearch run/);
});

test('mis autoresearch stops at max runtime: an evaluator that outlives the deadline is killed and the run stops', () => {
  const dir = makeRepo();
  ok(mis(dir, ['autoresearch', 'init', 'slow', '--mission', 'm', '--eval', 'sleep 30; echo \'{"pass":true}\'', '--eval-timeout', '120']));
  ok(mis(dir, ['autoresearch', 'start', 'slow', '--max-runtime', '2s']));
  const e = ok(mis(dir, ['autoresearch', 'eval', 'slow', '--decision', 'one']));
  assert.equal(e.status, 'stopped-at-deadline'); assert.equal(e.stopped, true); assert.equal(e.reason, 'max runtime reached');
  assert.ok(e.ms < 25000, `killed at the deadline, not after the 30s evaluator (${e.ms} ms)`);
  assert.equal(ok(mis(dir, ['autoresearch', 'status', 'slow'])).run.status, 'stopped');
});

function patch(dir, file, from, to) {
  writeFileSync(join(dir, file), to);
  const p = git(dir, 'diff', '--', file) + '\n';
  writeFileSync(join(dir, file), from);
  return p;
}
const proposalJson = (dir, id) => JSON.parse(readFileSync(join(dir, '.make-it-ship/self-improve/proposals', id, 'proposal.json'), 'utf8'));

test('self-improve proposes only; nothing changes until mis approve proposal, which the guard always asks about', () => {
  const dir = makeRepo({ 'skills/x/SKILL.md': 'old rule\n', 'src/app.js': 'code\n' });
  writeFileSync(join(dir, 'p.diff'), patch(dir, 'skills/x/SKILL.md', 'old rule\n', 'new rule\n'));
  const p = ok(mis(dir, ['self-improve', 'propose', 'tighten rule', '--patch', 'p.diff', '--why', 'retro found misses']));
  assert.equal(p.status, 'proposed');
  assert.match(p.next, /\(the guard asks first when it is on[^)]*; nothing asks when it is off[^)]*\)/, 'G13: the next step says what each guard state does');
  assert.equal(readFileSync(join(dir, 'skills/x/SKILL.md'), 'utf8'), 'old rule\n', 'proposing does not apply');
  for (const activeRun of [false, true]) {
    assert.equal(classify({ tool_name: 'Bash', tool_input: { command: `node /p/scripts/mis.mjs approve proposal ${p.id}` }, cwd: dir }, { repoRoot: dir, activeRun, currentBranch: 'main' }).decision, 'ask');
  }
  writeFileSync(join(dir, 'code.diff'), patch(dir, 'src/app.js', 'code\n', 'hacked\n'));
  assert.match(mis(dir, ['self-improve', 'propose', 'x', '--patch', 'code.diff']).err, /only process and skill files/);
  const a = ok(mis(dir, ['approve', 'proposal', p.id]));
  assert.equal(a.status, 'applied');
  assert.equal(readFileSync(join(dir, 'skills/x/SKILL.md'), 'utf8'), 'new rule\n');
  assert.ok(!('guardOff' in proposalJson(dir, p.id)), 'the guard is on in the test home: proposal.json as before');
  assert.match(mis(dir, ['approve', 'proposal', p.id]).err, /proposal is applied/);
});

// G13: with the guard off no guard question was shown; proposal.json says so (there is no run event to carry it).
test('mis approve proposal with the guard off writes guardOff: true into proposal.json', () => {
  const dir = makeRepo({ 'skills/x/SKILL.md': 'old rule\n' });
  writeFileSync(join(dir, 'p.diff'), patch(dir, 'skills/x/SKILL.md', 'old rule\n', 'new rule\n'));
  const p = ok(mis(dir, ['self-improve', 'propose', 'tighten rule', '--patch', 'p.diff']));
  assert.equal(ok(mis(dir, ['approve', 'proposal', p.id], { env: { MIS_STATE_HOME: mkdtempSync(join(tmpdir(), 'mis-home-')) } })).status, 'applied'); // an empty home: the guard is off
  assert.deepEqual([proposalJson(dir, p.id).status, proposalJson(dir, p.id).guardOff], ['applied', true]);
});

// G13: with the guard off no ask shows the sha, so the --sha refusals point to mis self-improve show.
test('mis approve proposal: the --sha refusals point to mis self-improve show and say the ask shows the sha only when the guard is on', () => {
  const dir = makeRepo({ 'skills/x/SKILL.md': 'old rule\n' });
  writeFileSync(join(dir, 'p.diff'), patch(dir, 'skills/x/SKILL.md', 'old rule\n', 'new rule\n'));
  const p = ok(mis(dir, ['self-improve', 'propose', 'tighten rule', '--patch', 'p.diff']));
  const bad = mis(dir, ['approve', 'proposal', p.id, '--sha', 'xyz']).err;
  assert.match(bad, new RegExp(`--sha takes 12 to 64 hex digits of the patch sha256 \\(mis self-improve show ${p.id} prints it; so does the ask when the guard is on\\)`));
  const rec = proposalJson(dir, p.id);
  delete rec.patchSha; // a proposal recorded before patch hashes were
  writeFileSync(join(dir, '.make-it-ship/self-improve/proposals', p.id, 'proposal.json'), JSON.stringify(rec));
  const old = mis(dir, ['approve', 'proposal', p.id]).err;
  assert.match(old, new RegExp(`no recorded patch hash; approve with --sha <sha256 from mis self-improve show ${p.id}>`));
  for (const e of [bad, old]) assert.doesNotMatch(e, /shown in the ask/);
  assert.equal(readFileSync(join(dir, 'skills/x/SKILL.md'), 'utf8'), 'old rule\n', 'refused: nothing applied');
});

test('self-improve tournament scores each candidate in a throwaway worktree and proposes the winner (still unapplied)', () => {
  const dir = makeRepo({ '.make-it-ship/score': '1\n' });
  writeFileSync(join(dir, 'a.diff'), patch(dir, '.make-it-ship/score', '1\n', '4\n'));
  writeFileSync(join(dir, 'b.diff'), patch(dir, '.make-it-ship/score', '1\n', '9\n'));
  const r = ok(mis(dir, ['self-improve', 'tournament', '--bench', `node -e "console.log(JSON.stringify({score:+require('fs').readFileSync('.make-it-ship/score','utf8')}))"`, 'a.diff', 'b.diff']));
  assert.match(r.winner, /b\.diff$/);
  assert.deepEqual(r.results.map((x) => x.score), [4, 9]);
  assert.equal(r.proposal.status, 'proposed');
  assert.equal(readFileSync(join(dir, '.make-it-ship/score'), 'utf8'), '1\n');
  assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1, 'candidate worktrees removed');
  assert.deepEqual(ok(mis(dir, ['self-improve', 'list'])).proposals.map((x) => x.status), ['proposed']);
});

test('writer-memory: create, read, update, delete characters, relationships, scenes; query and export; backups before changes', () => {
  const dir = makeRepo();
  ok(mis(dir, ['writer-memory', 'init', 'Spring', '--genre', 'romance']));
  ok(mis(dir, ['writer-memory', 'char', 'add', 'Saerang', '--tone', 'dry', '--keywords', '["just","fine"]']));
  ok(mis(dir, ['writer-memory', 'char', 'add', 'Haerang']));
  assert.deepEqual(ok(mis(dir, ['writer-memory', 'char', 'Saerang'])).Saerang.keywords, ['just', 'fine']);
  ok(mis(dir, ['writer-memory', 'char', 'update', 'Haerang', 'tone', 'warm']));
  const rel = ok(mis(dir, ['writer-memory', 'rel', 'add', 'Saerang', 'Haerang', 'romantic']));
  ok(mis(dir, ['writer-memory', 'rel', 'update', 'Haerang', 'Saerang', 'meet', 'on', 'the', 'roof']));
  assert.equal(ok(mis(dir, ['writer-memory', 'rel', 'show', 'Saerang', 'Haerang'])).evolution[0].change, 'meet on the roof');
  const sc = ok(mis(dir, ['writer-memory', 'scene', 'add', 'Rooftop', '--location', 'roof']));
  ok(mis(dir, ['writer-memory', 'world', 'set', 'setting', 'Seoul']));
  ok(mis(dir, ['writer-memory', 'theme', 'add', 'patience']));
  const q = ok(mis(dir, ['writer-memory', 'query', 'roof']));
  assert.deepEqual(q.scenes, [sc.id]); assert.deepEqual(q.relationships, [rel.id]);
  ok(mis(dir, ['writer-memory', 'scene', 'remove', sc.id]));
  ok(mis(dir, ['writer-memory', 'char', 'remove', 'Haerang']));
  const st = ok(mis(dir, ['writer-memory', 'status']));
  assert.equal(st.characters, 1); assert.equal(st.scenes, 0); assert.equal(st.themes, 1);
  assert.match(readFileSync(ok(mis(dir, ['writer-memory', 'export'])).export, 'utf8'), /### Saerang/);
  assert.ok(readdirSync(join(dir, '.make-it-ship/writer-memory/backups')).length >= 5);
  assert.ok(existsSync(join(dir, '.make-it-ship/writer-memory/memory.json')));
});

// G33 (run 20261130-0828-2d4c): Before, writer-memory took toString, constructor and __proto__ for existing characters: char <name>
// printed {} (exit 0), char update and char remove succeeded on nothing, char add failed with "exists", and rel add stored a relationship
// between characters that did not exist; now each is an unknown character, like nosuch.
test('G33: writer-memory char, char update, char remove, rel add, char add and char list treat toString, constructor and __proto__ like nosuch', () => {
  const steps = (name) => {
    const dir = makeRepo();
    ok(mis(dir, ['writer-memory', 'init', 'Book']));
    const runs = [['char', name], ['char', 'update', name, 'tone', 'warm'], ['char', 'remove', name], ['rel', 'add', name, name, 'friend'],
      ['char', 'add', name, '--tone', 'dry'], ['char', name], ['char', 'list']]
      .map((a) => { const r = mis(dir, ['writer-memory', ...a]); return [r.code, r.out.replaceAll(name, 'nosuch'), r.err.replaceAll(name, 'nosuch')]; });
    return [runs, JSON.parse(readFileSync(join(dir, '.make-it-ship/writer-memory/memory.json'), 'utf8')).relationships];
  };
  const unknown = steps('nosuch');
  assert.deepEqual(unknown[1], [], 'no relationship stored');
  for (const name of ['toString', 'constructor', '__proto__']) assert.deepEqual(steps(name), unknown, name);
});

// G36 (run 20261203-2004-2df0): extractFindings keeps the evidence blocks in a table without a prototype. Before, an evidence block
// with the id toString, constructor or __proto__ failed with "push is not a function", and a finding without one took the inherited
// value for its evidence (constructor: Object, length 1, so no "no [EVIDENCE] block"); now each id is an unknown id, like nosuch.
test('G36: research finding and evidence ids toString, constructor and __proto__ give the findings and problems of an unknown id', () => {
  const finding = (id) => `[FINDING:${id}] Startup is slow\ncold start is 2.1s\n[CONFIDENCE:HIGH] five runs agree\n[/FINDING]\n`;
  const evidence = (id) => `[EVIDENCE:${id}]\n- Command: hyperfine 'node app'\n[/EVIDENCE]\n`;
  const shapes = (id) => [finding(id), finding(id) + evidence(id), evidence(id)]
    .map((text) => extractFindings(text).map((f) => ({ ...f, id: f.id === id ? 'nosuch' : f.id })));
  const unknown = shapes('nosuch');
  assert.deepEqual(unknown.map((fs) => fs.map((f) => [f.evidence, f.problems])), [[[[], ['no [EVIDENCE] block']]], [[["- Command: hyperfine 'node app'"], []]], []]);
  for (const name of ['toString', 'constructor', '__proto__']) assert.deepEqual(shapes(name), unknown, name);
});

// G37 (run 20261203-2004-2df0): writer-memory refuses a field named __proto__. Before, char add, char update, world set, scene add and
// theme add took it (exit 0) and dropped it, since the assignment set the object's prototype; now each fails naming the field and saves
// nothing. A field named constructor was and stays an own field.
test('G37: writer-memory char add, char update, world set, scene add and theme add refuse a field named __proto__; constructor stays an own field', () => {
  const dir = makeRepo(), file = join(dir, '.make-it-ship/writer-memory/memory.json');
  ok(mis(dir, ['writer-memory', 'init', 'Book']));
  ok(mis(dir, ['writer-memory', 'char', 'add', 'A']));
  const steps = (f) => [['char', 'add', 'B', `--${f}`, '{"x":1}'], ['char', 'update', 'A', f, '{"x":1}'], ['world', 'set', f, '{"x":1}'],
    ['scene', 'add', 'Roof', `--${f}`, '{"x":1}'], ['theme', 'add', 'hope', `--${f}`, '{"x":1}']];
  const saved = readFileSync(file, 'utf8');
  for (const a of steps('__proto__')) {
    const r = mis(dir, ['writer-memory', ...a]);
    assert.deepEqual([r.code, r.err], [1, 'mis writer-memory: a field cannot be named __proto__\n'], a.join(' '));
  }
  assert.equal(readFileSync(file, 'utf8'), saved, 'nothing saved');
  for (const a of steps('constructor')) ok(mis(dir, ['writer-memory', ...a]));
  const m = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([m.characters.B, m.characters.A, m.world.constructor, m.scenes[0].constructor, m.themes[0].constructor],
    [{ constructor: { x: 1 } }, { constructor: { x: 1 } }, { x: 1 }, { x: 1 }, { x: 1 }]);
});

// run H Q8 (run 20261203-2004-2df0): writer-memory loads only characters that are a plain object. Before, a string spread into one
// character per letter, an array into one per item, and null, a number or no characters into none, and the command went on (char add
// saved the result); now every command fails naming the file and saves nothing.
test('run H Q8: writer-memory refuses a memory.json whose characters is a string, an array, null, a number or missing', () => {
  const dir = makeRepo(), file = join(dir, '.make-it-ship/writer-memory/memory.json');
  ok(mis(dir, ['writer-memory', 'init', 'Book']));
  const good = JSON.parse(readFileSync(file, 'utf8'));
  for (const characters of ['Saerang', ['Saerang'], null, 7, undefined]) {
    const text = JSON.stringify({ ...good, characters });
    writeFileSync(file, text);
    const r = mis(dir, ['writer-memory', 'char', 'add', 'Haerang']);
    assert.deepEqual([r.code, r.err, readFileSync(file, 'utf8')],
      [1, `mis writer-memory: characters in ${file} is not an object {name: fields}; fix the file or restore a backup\n`, text], JSON.stringify(characters) ?? 'missing');
  }
});
