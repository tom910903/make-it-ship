# Phase: plan

Absorbs: Superpowers writing-plans · OMC plan, planner, ultragoal · gstack spec.

Goal: a plan another engineer could execute without asking, stored with `mis plan set`.

1. Map files and responsibilities first; follow existing patterns; one responsibility per file.
2. Tasks: 1-3 for Quick, 3-7 for Standard/Full. A task is the smallest unit with its own test cycle that a reviewer could reject on its own. Each task has testable acceptance criteria (pass/fail; numbers instead of adjectives) and the files it touches.
2b. Every task also gets `design` (function-level: files and functions to change, new signatures, existing code to follow as path:line, error handling, the command to run), `tests` (the failing test files, each also in `files`) and `testCommand` (an argv array), and touches one or two files. In a plan document they are `Design:`, `Tests:` and `Test command:` lines under the task. Why: a task with all three can be handed to another model by `mis delegate brief` and its siblings (only when a provider is connected), and every implementer gets the same brief; a task without them stays with Claude.
3. No placeholders: no "TBD", "add appropriate error handling", "similar to T2". No features, options, abstractions, or dependencies the request did not ask for.
3b. For a fast run, split the work by file ownership so that tasks in one wave share no file, and gather shared registration edits (command tables, doc lists, the CHANGELOG) into a last small task that depends on the others.
4. Self-check: every requirement maps to a task; names are consistent across tasks.
5. Store it (JSON on stdin):

```
mis plan set - <<'MIS'
{
  "goal": "one sentence",
  "constraints": ["what must not change", "no new dependencies"],
  "nonGoals": ["explicitly out of scope"],
  "acceptance": ["overall, testable"],
  "tasks": [
    {"id": "T1", "title": "...", "acceptance": ["testable criterion"], "files": ["src/x.ts", "test/x.test.ts"], "design": "src/x.ts: add parse(s: string): X, follow src/y.ts:12; throw on empty input", "tests": ["test/x.test.ts"], "testCommand": ["node", "--test", "test/x.test.ts"]}
  ],
  "plannedFiles": ["src/**", "test/**"],
  "riskFlags": [],
  "howToRun": ["npm test", "node bin/cli.js --help"],
  "ui": false,
  "flows": ["login (web): open /login, sign in, see the dashboard"]
}
MIS
```

   `riskFlags` ⊆ `auth, payment, pii, migration, security`. `ui: true` when the work builds or changes web, desktop, iOS or Android screens (decided at the run skill's step 2b from the request): before `mis approve plan`, Standard then requires design-explore's light design step and Full the whole design-explore. Tasks may add `"dependsOn": ["T1"]`; `files` is the task's ownership for parallel work. `mis` rejects unknown keys and prints every schema error; fix and resend.
   **Flows** (`flows`; Standard and Full with `ui: true` or a web, cli, ios or android surface in `mis qa detect`, where `mis approve plan` refuses a plan without it): the 1 to 5 main user flows, taken from the acceptance criteria, each `"<id> (<surface>): <steps>"` with the id in lower-case letters, digits and `-` and the surface `web`, `cli`, `ios`, `android` or `desktop`, such as `"login (web): open /login, sign in, see the dashboard"`. A change that touches no user-facing behavior says `["none: <why>"]` instead (refused with `ui: true`). With questions off the agent picks the flows itself and the plan records them; the approval shows them, and the qa phase turns them into the `qa-flow` check.
   **3D decision** (required with `ui: true`; the rules are design-explore's **3D decision** section): `"3d": false` with `"3dReason"` (why no 3D), or `"3d": true` with `"3dProposal"`, an object with exactly these seven items:
   - `tier`: `{"level": 2 to 6, "belowFails": "<why the level below is not enough>"}`; level 1, a still image, is `"3d": false`. Level 5 is AR: its `qa-3d-model` also runs `mis 3d inspect --arkit` on every .usdz and `mis 3d ar` (qa phase), and AR placement and frame rate on real devices are manual checks 13 and 14, which the report lists as BLOCKED, not counted in the verdict.
   - `tech`: `[{"platform", "name", "docs", "version"}]`, one per target platform: the library, the https URL of the official docs read for it and the version they describe.
   - `assets`: `[{"what", "source", "path"}]`, `source` one of `code`, `user`, `cc0` or `blender`, `path` optional.
   - `installs`: the packages, Blender or engine to install, `[]` for none. The plan's approval is for the decision: each install still follows the implement phase's install rule.
   - `budget`: `{"fps": <whole number>, "assetMB": <number>}`; by default 50 fps on the target devices and 60 on desktop, and 5 MB of compressed models and textures on the first 3D screen unless `DESIGN.md` sets another (a game always sets it there).
   - `fallback`: `{"reducedMotion": "<what stands still>", "unavailable": "<the view shown without 3D>"}`. In a game (its `checks` mark `qa-3d-game` run), `reducedMotion` names the menus and idle screens that stand still, since the play screen keeps moving, with shake, the automatic camera and flashes off.
   - `checks`: `qa-3d-drawn`, `qa-3d-motion`, `qa-3d-fallback`, `qa-3d-budget`, `qa-3d-model`, `qa-3d-input`, `qa-3d-game` and `qa-3d-fps`, each `"run"`, `"blocked: <reason>"` (this machine cannot measure it, e.g. `qa-3d-fps` without a device) or `"n/a: <reason>"` (only `qa-3d-input`, a scene without input, and `qa-3d-game`, not a game). Once the plan is set, `mis qa detect` proposes them for this machine (qa phase).
   `mis plan set` names every missing or malformed item. A `"3d": true` plan in Quick is raised to Standard (`raised to standard: a 3D plan ("3d": true)`), so it needs plan approval.
   **Layout**: when `.make-it-ship.json` has a `layout` (`mis layout` prints it), every `plannedFiles` and `files` entry must match one of its path globs, and a human doc under the docs folder needs one file per language (`docs/guide/x.md` + `docs/guide/x.ko.md`); AI docs go under `.ai/` in English, without a pair. List human docs file by file, not a glob over the docs folder (`docs/**` is refused: every pair must be checkable). Put the `.ai/` docs this run will update (e.g. `.ai/decisions.md` for a design decision, `.ai/modules/<dir path>.md` for a module you change) in `plannedFiles` too; otherwise the guard asks the user before each write when it is on (it widens the approved scope; with it off nothing asks). `mis plan set` refuses a plan that breaks this and lists every violation. Fix the plan (move files under an allowed path, narrow a glob, add the translation), or, if the layout itself is wrong, propose the `layout` change to the user: it is a config change, and during a run it needs `mis approve config`; with questions off, fix the plan instead and record the layout problem with `mis decision add` (a layout change adds no check, so the run skill's **Questions** rule does not let you approve it).
6. Choose the mode and say why: `mis mode set <quick|standard|full> --reason "<why>"`. Risk flags force Standard or higher.
7. Until the plan is approved (or Quick without risk flags starts), make **no** code changes.

## Plan documents (Superpowers writing-plans, executing-plans; OMC plan)

When the plan must outlive this session (Full mode, 4+ tasks, the user asks for a plan, or someone else will execute it), also write it as `docs/make-it-ship/plans/<slug>.md`:

```
# Plan: <title>
## Goal
<one paragraph>
## Constraints
- <what must not change>
## Non-goals
- <out of scope>
## UI
- <a screen the work builds or changes, and its platform> (or only: none)
## 3D
<!-- none: <why the screens need no 3D> (or a json code block holding the "3dProposal" object) -->
## Flows
- <id> (<surface>): <steps> (or only: none: <why>)
## Tasks
### T1: <title>
Files: src/x.ts, test/x.test.ts
Depends on: T0
Design: <files and functions to change, signatures, path:line to follow, errors>
Tests: test/x.test.ts
Test command: node --test test/x.test.ts
- <testable acceptance criterion>
## Acceptance criteria
- <overall, testable>
## Verification
- `npm test`
```

`mis plan check <file>` must pass; it exits 1 and lists missing sections (goal, tasks, a criterion per task, acceptance criteria, verification, the screens of an empty `## UI`). A `## UI` section that lists screens gives the plan `ui: true`; `none` gives no ui. A `## Flows` section (`## 사용자 흐름`) gives `flows`: one bullet per flow, or the single line `none: <why>`. A `## 3D` section records the 3D decision and is required when `## UI` lists screens: one line `none: <why>` (or `없음: <why>`) gives `"3d": false` with that reason; a fenced code block tagged `json` holding the proposal object gives `"3d": true` with it as `"3dProposal"`. Without it, or in another form, `mis plan check` lists `the 3D decision under ## 3D ("none: <why>" or a json block with the seven items)` as missing. Without screens, delete the `## 3D` section or write `none: <why>` under it: a `## 3D` section that keeps only the template's comment is reported missing too. To execute a plan document later (another session or person): `mis start --plan docs/make-it-ship/plans/<slug>.md` creates the run with its tasks loaded; continue at step 6 (mode) with every gate as usual.

## Several independent goals (OMC ultragoal)

When the request holds several goals that each deserve their own verified result ("CSV export, JSON export and an import wizard"), do not cram them into one plan. Record each one: `mis goal add "<goal>" --criteria "<a; b>"`. Then run them one at a time, one run per goal. After a goal's run is VERIFIED, `mis goal done <id> --evidence "<verdict and run id>"` prints the `/goal` handoff for the next goal. The ledger lives in the repository's state and survives sessions (`mis goal list`).
