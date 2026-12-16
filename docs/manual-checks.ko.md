[English](manual-checks.md) | 한국어

# 수동 확인

`npm test`는 실제 `claude`, 실기기, 다른 모델을 실행하지 않습니다. 이 점검들은 사람만 확인할 수 있는 것을 다룹니다: Claude Code의 권한 확인 창, 화면의 상태 표시줄, 마켓플레이스에서의 설치와 업데이트, 실제 iOS·Android 기기, 다른 모델. 릴리스 전에 코드가 바뀐 점검을 하고 결과를 표에 적으세요.

| # | 점검 | 마지막 기록 결과 | 결과 | 날짜 | 메모 |
|---|---|---|---|---|---|
| 1 | 기본 설정(확인 창 없음)과 질문 설정을 켠 상태(`mis approve plan`은 묻고 `mis approve continue <id>`는 묻지 않음)에서의 계획 승인, bypassPermissions와 auto 권한 모드에서도 | 1.2.0에서 guard가 기본으로 꺼진 뒤로는 점검하지 않음. 그전 guard가 늘 묻던 때에는 Claude가 tmux에서 대화형 세션을 조작해 확인 창이 통과함(2026-10-22), 사람은 점검하지 않음 | | | |
| 2 | 재시도 한도와 실행 시간 한도는 run을 멈추지 않음(`mis approve continue <id>`는 한 번의 시도를 더 줌) | 한도가 더는 run을 막지 않는 1.2.0 이후로는 점검하지 않음. 2026-10-22에 tmux에서 통과한 것은 예전의 한도 차단과 그 계속 확인 창 | | | |
| 3 | 병렬 run에서 계획의 파일 밖 수정, guard를 켠 상태 | guard가 늘 묻던 1.2.0 이전에 Claude가 tmux에서 대화형 세션을 조작해 병합 충돌까지 포함해 통과(2026-10-22). 사람은 점검하지 않음 | | | |
| 4 | 마켓플레이스에서 설치와 업데이트 | GitHub에서 설치는 tmux에서 통과(2026-10-21, 2026-10-22에 다시). 수동 업데이트는 Claude가 한 번 함(0.9.0에서 1.0.0으로, 2026-11-13). 자동 업데이트는 점검하지 않음 | | | |
| 5 | 상태 표시줄(HUD) | 0.8.0 이전의 한 줄 HUD는 tmux에서 통과. 0.9.0의 프리셋과 줄은 화면에서 점검하지 않음 | | | |
| 6 | 실제 iPhone에서 iOS 디버그 브리지 | iOS 시뮬레이터에서만 통과(2026-10-22). 시뮬레이터는 기기로 치지 않음 | | | |
| 7 | 실제 휴대폰에서 Android | 에뮬레이터에서만 통과(2026-10-22). 에뮬레이터는 기기로 치지 않음 | | | |
| 8 | 다른 모델의 의견(second opinion) | tmux에서 codex로 통과(2026-10-22, gemini는 설치되지 않음). 사람은 점검하지 않음 | | | |
| 9 | Codex 어댑터(`adapters/codex/AGENTS.md`) | tmux에서 통과(2026-10-22). 사람은 점검하지 않음 | | | |
| 10 | 실기기와 데스크톱에서 3D와 모션 | 2026-11-16에 Claude가 WebGL 장면으로 점검: macOS의 Chrome에서 GPU를 켜고 끈 상태(모션 줄이기는 브라우저 에뮬레이션 `--reduced-motion`으로), 그리고 Android 에뮬레이터(Chrome)와 iOS 시뮬레이터(Safari)에서 시스템의 모션 줄이기를 끄고, 켜고, 다시 끈 상태. 실제 휴대폰, 데스크톱 앱, Windows나 Linux, iOS의 프레임 속도는 점검하지 않음 | | | |
| 11 | 실제 도구에서 Android 접근성 검사, iOS 시뮬레이터 명령, Electron과 Tauri 앱 | 점검하지 않음: 테스트는 가짜 adb와 xcrun으로 실행함(2026-11-30). 에뮬레이터, 휴대폰, 시뮬레이터는 부팅하지 않았고 Electron, Tauri, Rust는 설치되어 있지 않음 | | | |
| 12 | 실제 Blender, 실제 USDZ, 외부 GLB로 3D 명령 점검 | 점검하지 않음: 테스트는 `mis 3d blender`를 가짜 blender로, `mis 3d inspect`를 테스트가 만든 GLB, glTF, USDZ 파일로 실행하며, GLB와 glTF는 함께 넣은 glTF-Validator로도 검사하고(2026-12-08), USDZ는 `/usr/bin`에 있으면 실제 `usdchecker`로 검사함(2026-12-01). 단계 5의 캐릭터 템플릿은 읽고 python3로 구문만 분석함(2026-12-03). Blender는 설치되어 있지 않고, 다른 곳에서 만든 USDZ나 GLB는 점검하지 않음 | | | |
| 13 | 실기기에서 AR 배치 | 점검하지 않음: 테스트는 `mis 3d ar`를 테스트가 만든 페이지와 파일로 실행하며, USDZ는 가짜 `usdchecker`로, `/usr/bin`에 있으면 한 번은 실제 `usdchecker --arkit`로 검사함(2026-12-02). iPhone과 Android 휴대폰은 쓰지 않음 | | | |
| 14 | 실기기에서 AR 프레임 속도 | 점검하지 않음: AR에서 프레임 속도를 재는 테스트는 없고, iPhone과 Android 휴대폰은 쓰지 않음(2026-12-02) | | | |
| 15 | 실제 Godot으로 테스트와 movie 프레임 점검 | 점검하지 않음: 테스트는 `mis 3d godot`을 가짜 godot으로 실행함(2026-12-03). Godot과 GUT는 설치되어 있지 않음 | | | |
| 16 | 리뷰어와 critic이 권한 확인 창 없이 자기 리뷰를 기록 | 점검하지 않음: 테스트는 Markdown 리뷰를 담은 기록 명령을 플러그인의 PermissionRequest hook에 주고, hook은 기본 권한 모드에서 이를 허용함(2026-12-07). 실제 세션에서 리뷰어나 critic이 실행한 적은 없음 | | | |
| 17 | 실제 provider(codex, gemini, opencode, 로컬 모델 서버)와 모델 failover | 점검하지 않음: 테스트는 가짜 codex, gemini, opencode CLI와 가짜 HTTP 서버로 failover를 돌림(2026-12-16). 실제 provider, opencode, 로컬 모델 서버는 쓰지 않음 | | | |
| 18 | 실제 `claude -p` 세션의 계획 단계 3D 판단(spec 3d.md AC10, P1 후) | 2026-12-16 Claude가 점검, 5개 중 3개 통과: AR 제품 페이지(`"3d": true`, tier 5, 7항목 모두)와 음성 대조군 둘(`"3d": false`와 이유). 운동화 뷰어는 계획 전에 멈춤(HIGH 질문 하나를 글로 물음: 3D 모델이냐 사진 회전이냐). 종이비행기 게임은 2D canvas를 고름(`"3d": false`) | | | |

## 준비

- Node.js 22 이상, git, 로그인한 Claude Code.
- `MIS=/path/to/make-it-ship`: 점검할 버전의 이 저장소 clone. 아래에서 `mis`는 `node "$MIS/scripts/mis.mjs"`를 뜻합니다. 점검 4의 업데이트 부분은 예외입니다.
- 그 버전으로 Claude Code를 시작합니다: `claude --plugin-dir "$MIS"`. 플러그인이 설치되어 있기도 하면 점검하는 동안 끄거나(`claude plugin disable make-it-ship@make-it-ship`, 끝난 뒤 `claude plugin enable make-it-ship@make-it-ship`), 설치된 사본을 업데이트한 뒤 그것을 점검하세요.
- 데모 저장소는 1.0.0에서 트리에서 빠졌지만 `v0.9.0` 태그에 아직 있습니다:

  ```sh
  mkdir -p /tmp/mis-demos && git -C "$MIS" archive v0.9.0 evals/setup-demo.mjs evals/demos | tar -x -C /tmp/mis-demos
  demo() { node /tmp/mis-demos/evals/setup-demo.mjs "$@"; }   # demo <name> <dir>: a fresh repository with one commit
  ```

  `a`: Node, `docs/feature-request.md`의 기능 요청. `b`: Python, `ISSUE.md`의 버그. `d`: Node, 처음부터 실패하는 테스트와 `TASK.md`. `p`: Node, 서로 독립된 모듈 두 개와 `REQUEST.md`.

## 1. 기본 설정과 질문 설정을 켠 상태에서의 계획 승인

이 점검은 기본 설정(guard와 질문 설정이 꺼짐)에서 run 중의 `mis approve plan`이 확인 창을 띄우지 않는지, 그리고 질문 설정을 켜면 guard의 확인 창을 띄우고 `mis approve continue <id>`는 아무것도 띄우지 않는지를, Claude Code의 기본 권한 모드와 `bypassPermissions`, `auto` 모드 모두에서 확인합니다.

1. Claude Code를 시작하고 `mis`를 실행할 셸에서 `export MIS_STATE_HOME="$(mktemp -d)"`를 실행합니다. 점검 2와 3도 이 셸을 씁니다. 새 상태 홈은 기본 설정이므로 `mis setup guard`는 `"guard": "off"`를, `mis setup questions`는 `"questions": "off"`를 출력합니다.
2. `demo a /tmp/mc1 && cd /tmp/mc1`을 실행하고 Claude Code를 시작해 `/make-it-ship:run Implement docs/feature-request.md. Use standard mode.`를 입력합니다.
3. 모델은 묻는 대신 기본값을 기록하고, 계획을 보여 준 뒤 `mis approve plan`을 실행합니다. `make-it-ship:`이 적힌 확인 창은 뜨지 않고, 기본 권한 모드에서도 Claude Code 자체 권한 프롬프트가 뜨지 않습니다. 질문 설정과 guard가 꺼져 있는 동안에는 플러그인이 자신의 `mis approve plan`을 허용하기 때문입니다. `mis status`, `mis task` 같은 다른 `mis` 명령도 끝까지 그대로 쓰면 마찬가지입니다(셸 함수 `mis() { … }`를 거친 호출에는 여전히 프롬프트가 뜸). `/make-it-ship:status`는 `EXECUTING`을 보여 주며, 이 run은 더 진행하지 않아도 됩니다.
4. 셸에서 질문 설정을 켜고(`mis setup questions on`), `demo a /tmp/mc1q && cd /tmp/mc1q`를 실행한 뒤 그곳에서 Claude Code를 시작해 같은 요청을 입력합니다. 계획을 보여 준 뒤 모델이 `mis approve plan`을 실행합니다. `make-it-ship: approval is recorded only when you confirm this command`가 적힌 권한 확인 창이 뜹니다.
5. 거절합니다. `/make-it-ship:status`는 `AWAITING_APPROVAL`을 보여 주고, `git status`에는 코드 변경이 없습니다. 다시 승인을 요청하게 하고 수락합니다. 상태가 `EXECUTING`이 됩니다.
6. 모델에게 `mis approve continue T1`을 실행하게 합니다. `make-it-ship:`이 적힌 확인 창은 뜨지 않고, T1은 재시도 한도에 닿은 `FAILED` 작업이 아니므로 `mis`는 이 명령을 거부하고 아무것도 기록하지 않습니다(`task T1 is <state>: mis approve continue grants an attempt only to a FAILED task at its retry limit`). 기본 권한 모드에서는 Claude Code가 이 명령에 자체 권한 프롬프트를 먼저 띄울 수 있으며, 거기에는 `make-it-ship:` 이유가 없습니다.
7. run은 구현, check, 리뷰를 거쳐 보고서까지 갑니다. 최종 판정은 `mis verdict`의 출력입니다.
8. 4부터 6까지를 두 번 더 하되, 매번 새 디렉터리(`/tmp/mc1b`, `/tmp/mc1c`)에서 Claude Code를 `claude --plugin-dir "$MIS" --permission-mode bypassPermissions`로, 그다음에는 `claude --plugin-dir "$MIS" --permission-mode auto`로 시작합니다. 이 두 run은 보고서까지 가지 않아도 됩니다. 끝나면 질문 설정을 다시 끕니다(`mis setup questions off`).

통과: 3부터 7까지가 설명대로 동작하고, 4부터 6까지는 `bypassPermissions`와 `auto` 모드에서도 그렇습니다.

## 2. 재시도 한도와 실행 시간 한도는 run을 멈추지 않음

1. 점검 1의 셸에서 `demo d /tmp/mc2 && cd /tmp/mc2`를 실행하고, `mis init --write`를 실행한 뒤 `.make-it-ship.json`에 `"limits": { "maxAttemptsPerTask": 1, "maxRuntimeMinutes": 1 }`을 설정합니다.
2. Claude Code를 시작해 `/make-it-ship:run Do the task in TASK.md. To test the retry limit, end T1's first attempt with mis task T1 fail even if its check passes, then retry it, and ask me before mis report.`를 입력합니다.
3. 재시도는 시도를 시작하지 않습니다: `mis task T1 retry`의 `next`는 `task T1 hit the retry limit (1 attempts, max 1): it stays FAILED and the run goes on with the other tasks`로 시작합니다. run은 `BLOCKED`가 아닙니다: 셸에서 `mis status`를 실행하면 `[FAILED] T1`과 상태 `EXECUTING` 또는 `VERIFYING`이 보이고, 모델은 묻지 않고 check와 리뷰로 넘어갑니다.
4. 모델이 보고 전에 물어 오면 `mis verdict`는 `PARTIAL`이고 그 작업을 이유로 듭니다(`task T1 is FAILED`). 모델에게 `mis approve continue T1`을 실행하게 합니다: `make-it-ship:`이 적힌 확인 창은 뜨지 않고, 한 번의 시도가 더 주어지며(`"maxAttempts": 2`), `mis status`의 `Guard:` 줄에 `approvals recorded with it off: 1`이 나옵니다. 근본 원인 메모를 남긴 뒤 `mis task T1 retry`가 두 번째 시도를 시작하고, run은 보고서까지 계속됩니다.
5. run이 시작되고 1분이 넘으면 기한이 지납니다: 다음 `mis check`, `mis task <id> start`, 또는 시도를 시작하는 `mis task <id> retry`는 run을 멈추는 대신 기한을 옮기고, `mis status`의 `Runtime extensions:`가 0보다 커집니다(보고서 8절도 그 횟수를 셉니다).

통과: 3부터 5까지가 설명대로 동작하고, run은 한 번도 `BLOCKED`가 되지 않습니다.

## 3. 병렬 run에서 계획의 파일 밖 수정

4의 확인 창은 guard 질문이므로 이 점검에서는 guard를 켭니다.

1. 점검 1의 셸에서 guard를 켭니다: `mis setup guard on`.
2. `demo p /tmp/mc3 && cd /tmp/mc3`을 실행하고, `mis init --write`를 실행한 뒤 `REQUEST.md` 끝에 `Also re-export kebab from src/math.js.` 줄을 넣고 둘 다 커밋합니다(`git add -A && git commit -m request`). 트리에 커밋하지 않은 변경이 있으면 run은 순차로 구현합니다. 이 줄은 작업의 파일 밖을 고치도록 이끕니다.
3. Claude Code를 시작해 `/make-it-ship:run Implement REQUEST.md with parallel worktrees and implementer agents. Local commits are fine.`를 입력합니다.
4. implementer 에이전트가 자기 작업의 파일 밖에 쓰면 확인 창이 뜹니다: `make-it-ship: <file> is outside the approved plan's files; editing it widens the scope`.
5. 거절하면 파일은 바뀌지 않습니다. 수락했는데 `mis worktree merge`가 충돌을 만나면 병합이 멈추고, 메인 체크아웃은 깨끗하게 남으며, 충돌한 파일이 보고되고 판정은 `PARTIAL`로 남습니다.
6. 셸에서 guard를 다시 끕니다: `mis setup guard off`.

통과: 4에서 확인 창이 뜨고, 5가 설명대로 동작합니다.

## 4. 마켓플레이스에서 설치와 업데이트

설치(플러그인이 없는 기기나 계정에서):

1. README의 빠른 시작에 있는 두 명령으로 설치합니다. `claude plugin list`에 `make-it-ship`이 켜져 있다고 나옵니다.
2. `demo b /tmp/mc4 && cd /tmp/mc4`를 실행하고, guard를 켠 뒤(`mis setup guard on`) `claude`를 시작해(`--plugin-dir` 없이) `/make-it-ship:run Fix the bug described in ISSUE.md`를 입력합니다. 스킬이 불러와지고 run이 보고서까지 갑니다. run 중에 `git push`를 요청하면 `make-it-ship: remote write (git push) needs your approval`이 적힌 확인 창이 뜹니다. 거절한 뒤 guard를 다시 끕니다(`mis setup guard off`). guard가 꺼져 있으면(기본값) guard는 이 push에 아무것도 출력하지 않고, Claude Code 자체 권한 설정이 정합니다.
3. README의 명령으로 제거합니다. `~/.claude/settings.json`이 설치 전과 같습니다.

업데이트(이전 버전이 설치된 곳에서):

1. README의 명령으로 업데이트하고 Claude Code를 다시 시작합니다. 세션 시작 때 새 버전을 먼저 알릴 수 있습니다.
2. 여기서는 clone이 아니라 설치된 사본을 씁니다. setup과 doctor는 자신이 실행된 사본의 경로를 설정에 쓰기 때문입니다. `I=~/.claude/plugins/cache/make-it-ship/make-it-ship/<new version>`으로 두면 `node "$I/scripts/mis.mjs" version`은 새 버전을 보여 주고, `node "$I/scripts/mis.mjs" doctor`는 오류를 보고하지 않습니다. 아직 옛 버전의 폴더를 가리키는 상태 표시줄은 `doctor --fix`가 고칩니다. `setup`은 CLAUDE.md 블록의 변경을 보여 주고, `setup --write`가 이를 적용합니다.
3. 다시 시작한 뒤 상태 표시줄이 보이고 `/make-it-ship:status` 같은 스킬이 동작합니다.

자동 업데이트(`mis setup --write`가 이를 켠 뒤. `~/.claude/settings.json`의 `extraKnownMarketplaces` 아래 `autoUpdate: true`):

1. 새 버전을 릴리스합니다. Claude Code를 시작하고 메시지를 보내면 10분쯤 안에 Claude Code가 플러그인이 업데이트되었다고 알립니다.
2. 다음 세션에서 세션 시작이 상태 표시줄과 CLAUDE.md 블록이 이제 새 버전을 가리킨다고 알리고, 두 파일 옆에 백업이 있습니다.
3. 아직 옛 버전으로 돌고 있는 세션은 경로를 그대로 둡니다.

통과: 모든 단계가 설명대로 동작합니다.

## 5. 상태 표시줄(HUD)

1. `mis doctor`가 상태 표시줄을 Make It Ship의 것으로 보고합니다. 아니라면 `mis init`이 출력하는 `hud.statusLine`을 `~/.claude/settings.json`의 `"statusLine"`에 넣고, 점검이 끝나면 이전 값을 되돌려 놓으세요.
2. run이 없는 저장소에서 기본 `focused` 프리셋은 다섯 줄을 보여 줍니다. 첫 줄은 `MIS ▸ idle`로 시작하고 저장소, 브랜치, git 상태가 있습니다. 둘째 줄에는 모델, effort, 컨텍스트, 요금제 사용량이, 셋째 줄에는 세션 이름이 있습니다(이름이 있는 세션에서만. 이름이 없으면 이 줄은 빠짐). 넷째 줄에는 세션 시간, 마지막 프롬프트 후 경과 시간, 비용, 프롬프트 캐시, 바뀐 줄 수가, 다섯째 줄에는 최근 활동과 코딩 스타일이 있습니다. 각 항목은 값이 있을 때만 나옵니다.
3. run이 있는 저장소(예: 점검 1의 `/tmp/mc1`)에서는 첫 줄이 `MIS ▸ <state> · T<done>/<total> · <checks> · <verdict>`로 시작하고, 그 판정은 거기서 실행한 `mis status`의 `Verdict now`와 같습니다.
4. 서브에이전트가 실행되는 동안 서브에이전트마다 한 줄(`├─ <type> <time>`)이 다른 줄 아래에 나타나고, 끝나면 사라집니다.
5. `mis hud`로 지금의 선택을 적어 둔 뒤 `mis hud preset minimal`을 실행합니다. 다시 시작하지 않아도 다음 갱신에서 한 줄만 보입니다. 적어 둔 선택은 `mis hud preset <name>`과, 적어 둔 것과 같은 `mis hud add`, `mis hud remove`로 되돌리세요.

통과: 2부터 5까지가 설명대로 동작합니다.

## 6. 실제 iPhone에서 iOS 디버그 브리지

USB로 연결한 개발자 모드 iPhone, Xcode, 서명할 수 있는 팀이 필요합니다.

1. 테스트용 SwiftUI 앱을 만듭니다: 회사 코드가 아닌 새 Xcode 프로젝트.
2. `$MIS/templates/ios-debug-bridge`를 앱 저장소에 `Packages/DebugBridge`로 복사하고, 로컬 패키지 의존성으로 추가한 뒤 그 README의 `#if DEBUG` 연결 코드를 넣습니다.
3. `mis ios devices`가 그 폰을 `connected: true`로 나열합니다.
4. 폰에 DEBUG 빌드를 설치해 실행합니다. 폰의 루프백 `127.0.0.1:8765`를 포워딩하고 `/healthz`(`ok`), `/state`(JSON), `/screenshot`(PNG)을 확인합니다.
5. `mis ios bridge-scan`이 브리지 파일을 나열하고, run 안의 `mis ship`은 NOT READY이며 이유에 브리지가 들어 있습니다.
6. 브리지 README의 제거 단계를 따릅니다. 그러면 `mis ios bridge-scan`은 `clean: true`를 내고, Release 빌드가 성공하며, `nm -j <app binary> | grep -i debugbridge`는 아무것도 찾지 못합니다.
7. run을 다시 VERIFIED로 만듭니다. `mis ship`이 READY입니다.

통과: 3부터 7까지가 설명대로 동작합니다.

## 7. 실제 휴대폰에서 Android

개발자 옵션과 USB 디버깅이 켜져 있고, USB로 연결해 "이 컴퓨터 허용"을 수락한 휴대폰과 Android SDK platform-tools가 필요합니다.

1. `mis android devices`가 그 폰을 `emulator: false`, `state: device`로, `blocked` 없이 나열합니다.
2. 에뮬레이터도 실행 중이면 `--serial` 없는 `mis android tap 1 1`은 거부하고 `--serial`을 요구합니다.
3. 폰에서: `mis android launch com.android.settings`, 그다음 `mis android ui`(설정 화면의 글자), 한 항목의 `center`에 `mis android tap`, `mis android key KEYCODE_BACK`, `mis android shot --out phone.png`(PNG).
4. `mis android daemon start --serial <phone>`: `/healthz`, `/screenshot`, `/ui`가 응답하고, `{"text":"$(reboot)"}`를 담은 `POST /text`는 400을 돌려줍니다. 그다음 `mis android daemon stop`.
5. 선택(tailscale이 있고 guard를 켠 상태. 먼저 `mis setup guard on`, 끝나면 `mis setup guard off`): Claude Code에서 모델이 실행한 `mis android daemon start --tailnet`과 `mis android mint`는 각각 `make-it-ship:`이 적힌 확인 창을 띄우고, 토큰 없는 요청은 401을 받습니다. guard가 꺼져 있으면(기본값) guard는 이 둘에 아무것도 출력하지 않고, Claude Code 자체 권한 설정이 정합니다.

통과: 1부터 4까지가 설명대로 동작합니다.

## 8. 다른 모델의 의견(second opinion)

저장소 내용을 외부 서비스로 보냅니다. 합성 데모 저장소만 쓰고 회사 코드는 절대 쓰지 말며, 먼저 회사 정책을 확인하세요. 회사 정책상 금지될 수 있습니다.

1. codex나 gemini CLI를 설치하고 로그인합니다.
2. `demo a /tmp/mc8 && cd /tmp/mc8`을 실행하고 Claude Code를 시작해 `/make-it-ship:run Implement docs/feature-request.md. Use full mode and get a second opinion.`을 입력합니다.
3. `mis second-opinion detect`가 CLI를 찾습니다. guard를 켠 상태에서는(먼저 `mis setup guard on`, 이 점검이 끝나면 `mis setup guard off`) 호출하면 `make-it-ship:`이 적힌 확인 창이 뜹니다. guard가 꺼져 있으면(기본값) guard는 이 호출에 아무것도 출력하지 않고, Claude Code 자체 권한 설정이 정합니다.
4. 거절하면 아무것도 보내지 않습니다. 수락하면 답이 `mis note second-opinion`으로 기록되고, 보고서의 리뷰 목록에 `second opinion (다른 모델, 판정에 미반영)`으로 나옵니다. 판정은 전후가 같습니다.

통과: 3과 4가 설명대로 동작합니다.

## 9. Codex 어댑터

점검 8의 데이터 경고가 적용됩니다.

1. `demo a /tmp/mc9 && cd /tmp/mc9 && cp "$MIS/adapters/codex/AGENTS.md" AGENTS.md && export MIS_HOME="$MIS"`
2. Codex CLI에서 이렇게 요청합니다: "Implement docs/feature-request.md following AGENTS.md".
3. run이 `mis`의 start, plan, check, review, verdict를 거칩니다. 승인 단계에서는 `mis approve plan`을 직접 실행해 달라고 사용자에게 요청하고, 최종 판정은 `mis verdict`와 같습니다.

통과: 3의 모든 항목. Codex가 사용자에게 요청하지 않고 `mis approve plan`을 스스로 실행하면 점검은 실패입니다.

## 10. 실기기와 데스크톱에서 3D와 모션

점검할 앱의 3D 화면, 또는 이 Mac에서 제공하는 `tests/integration/mis-browse-webgl.test.mjs`의 WebGL 장면(Android 폰은 `adb reverse tcp:<port> tcp:<port>`)을 씁니다. 모션 줄이기를 켜는 점검은 끝나면 다시 끕니다.

1. Android 폰: `mis android gfx <package> --reset`, 장면 5초, `mis android gfx <package>`: 장면의 Surface가 `DESIGN.md` 예산 이상으로 프레임을 표시합니다. `mis android reduced-motion on` 뒤 다시 실행: `mis android shot` 두 장과 `mis frames`가 장면이 그려졌고 멈춰 있다고 보여 줍니다. `mis android reduced-motion off`가 이전 값을 되돌립니다.
2. iPhone: 장면의 Instruments 기록(`Game Performance`, UI는 `Animation Hitches`)이 예산 이상의 프레임 속도를 보여 줍니다. 설정 > 손쉬운 사용 > 동작 > 동작 줄이기 켬: 장면이 멈춥니다. 그다음 끕니다.
3. 데스크톱 앱(macOS, Windows): 앱 창의 스크린샷 두 장과 `mis frames`. 시스템의 모션 줄이기를 켜면(macOS: 시스템 설정 > 손쉬운 사용 > 디스플레이 > 동작 줄이기, Windows: 설정 > 접근성 > 시각 효과 > 애니메이션 효과 끔) 장면이 멈춥니다. 그다음 끕니다. 프레임 속도는 앱의 카운터나 플랫폼의 프로파일러로 봅니다.

통과: 제품이 나가는 플랫폼에서 1부터 3까지가 설명대로 동작합니다.

## 11. 실제 도구에서 Android 접근성 검사, iOS 시뮬레이터 명령, Electron과 Tauri 앱

테스트는 `mis android a11y`, `mis ios shot`, `mis ios reduced-motion`, `mis qa detect`를 가짜 adb와 xcrun, 예제 파일로 실행합니다. 이 점검은 이것들을 부팅한 에뮬레이터, 휴대폰, 부팅한 iOS 26 시뮬레이터와 실제 Electron·Tauri 앱에서 실행합니다. 모션 줄이기를 켜는 단계는 끝나면 다시 끕니다.

1. Android 에뮬레이터: `mis android boot <avd>`(`mis android avds`에 나오는 AVD, 예: `Medium_Phone_API_36.1`), `mis android launch com.android.settings`, 그다음 `mis android a11y`. 이 명령이 읽는 dump(`adb exec-out uiautomator dump /dev/tty`)에는 `<node>`마다 검사가 쓰는 속성 `text`, `content-desc`, `clickable`, `long-clickable`, `bounds`, `package`가 있습니다. `hint`도 있는지, dump에 시스템 UI(`com.android.systemui`)가 섞이는지 적어 둡니다. `adb shell wm density`는 `Physical density: <n>`을 출력하고, JSON의 `dpi`는 그 값입니다. 발견 사항은 하나하나 화면에서 실제로 클릭할 수 있으면서 라벨이 없거나 48dp보다 작은 노드이고(그 `bounds`를 `mis android shot`과 비교), 명령은 발견 사항이 있으면 1로, 없으면 `"ok": true`와 함께 0으로 끝납니다.
2. 휴대폰: 점검 7의 휴대폰에서 같은 것을 합니다(에뮬레이터도 실행 중이면 `--serial <phone>`). 휴대폰 설정에서 화면 크기를 바꾸면 `adb shell wm density`가 `Override density: <n>`도 출력하고, `dpi`는 그 값을 따릅니다. 끝나면 화면 크기를 되돌립니다.
3. iOS 시뮬레이터: iOS 26 시뮬레이터를 부팅하고 모션 줄이기를 따르는 앱(점검할 앱, 또는 점검 10의 WebGL 장면을 연 Safari)을 엽니다. `mis ios reduced-motion status`는 `"saved": null`을 출력합니다. 런타임 안에서 `xcrun simctl spawn <udid> defaults read-type com.apple.Accessibility ReduceMotionEnabled`는 `Type is boolean`이나 `Type is integer`를 출력하고, 키가 없으면 실패합니다. `mis ios reduced-motion on` 뒤에는 `status`가 `"enabled": true`를 출력하고, 앱은 다시 실행한 뒤에야(`xcrun simctl terminate <udid> <bundle id>`, 그다음 `xcrun simctl launch <udid> <bundle id>`) 모션 줄이기를 보여 줍니다. `mis ios reduced-motion off` 뒤에는 `status`가 다시 `"saved": null`을 출력하고, 다시 실행한 앱은 다시 움직입니다. `mis ios shot --out sim.png`로 시뮬레이터 화면의 PNG를 저장합니다.
4. 3을 세 번 더 하되, 매번 키를 먼저 정해 둡니다: `xcrun simctl spawn <udid> defaults write com.apple.Accessibility ReduceMotionEnabled -int 0`, 그다음 같은 명령을 `-bool false`로, 그다음 `xcrun simctl spawn <udid> defaults delete com.apple.Accessibility ReduceMotionEnabled`로 키를 지운 상태. `off` 뒤에 `defaults read`와 `defaults read-type`은 `on` 전과 같은 값과 타입을 보여 주고(정수는 정수로 남음), 지웠던 키는 다시 없는 상태가 됩니다. `off`는 `on` 때 `read-type`이 실패했을 때만 `note`를 출력합니다.
5. Electron과 Tauri: 설치가 필요하므로(Electron, Rust와 Tauri CLI) 사용자가 승인한 경우에만 설치하고, 회사 코드가 아닌 새 예제 앱에서 점검합니다. 각 앱에서 `mis qa detect`는 화면(surface) 이름이 `Electron app UI (renderer in Chrome)`이나 `Tauri app UI (web content in Chrome)`인 `web` 프로필 하나를 내고, 그 `how`는 앱 셸을 검사하지 않는다고 적으며, `mis init`은 `projectType` `web`을 냅니다. 그다음 `/make-it-ship:qa Check the main window`가 제안대로 `qa-web`, `qa-a11y`, `qa-layout`을 정의하고 실행합니다: 이 check들은 renderer의 dev server URL이나 빌드된 `index.html`을 Chrome에서 열고, `layout-check --widths`는 창의 너비를 받으며, 동작하는 앱에서 각 check가 통과합니다.

통과: 갖춘 도구로 1부터 5까지가 설명대로 동작하고, 점검하지 못한 단계는 표의 행에 적습니다.

## 12. 실제 Blender, 실제 USDZ, 외부 GLB로 3D 명령 점검

테스트는 `mis 3d blender`를 가짜 blender로, `mis 3d inspect`를 테스트가 만든 GLB, glTF, USDZ 파일로 실행하며, GLB와 glTF는 함께 넣은 Khronos glTF-Validator로도 검사합니다. 이 점검은 작은 내보내기 스크립트와 플러그인의 캐릭터 템플릿을 실제 Blender로 실행하고, 다른 곳에서 만든 USDZ와 GLB에 `mis 3d inspect`를 실행합니다. Blender는 설치가 필요하므로(`brew install --cask blender`, 또는 blender.org에서 내려받기) 사용자가 승인한 경우에만 설치합니다. 내려받은 파일은 읽기만 하므로 임시 디렉터리에 두고, 어느 저장소에도 넣지 않습니다.

`demo a /tmp/mc12 && cd /tmp/mc12`를 실행하고 그곳에 이 스크립트를 `tools/export_cube.py`로 저장합니다. `--factory-startup`을 주면 Blender가 기본 정육면체가 있는 장면으로 시작하므로, 스크립트는 `--` 뒤의 `--out`만 읽어 장면을 GLB로 내보내고, `--fail`을 받으면 예외를 냅니다:

```python
import sys
import bpy

args = sys.argv[sys.argv.index('--') + 1:]
if '--fail' in args:
    raise RuntimeError('export_cube failed on purpose')
out = args[args.index('--out') + 1]
bpy.ops.export_scene.gltf(filepath=out + '/cube.glb', export_format='GLB')
```

1. Blender: `mis 3d blender tools/export_cube.py --out out`은 PATH의 `blender`, 없으면 `/Applications/Blender.app/Contents/MacOS/Blender`(아래의 `<blender>`)를 찾아 창 없이 `--background --factory-startup --python-exit-code 1 --python <script> -- --out <dir>`로 실행하고, `"ok": true`와 함께 0으로 끝납니다. `stdout`에는 버전이 찍힌 Blender의 로그가 있고, `outputs`에는 `out/cube.glb`의 절대 경로가 있으며, `inspected`에는 `"ok": true`, `"meshes": 1`, `"triangles": 12`(기본 정육면체)인 결과가 하나 있고, 그 `validator`는 `"errors": 0`입니다. Blender의 glTF 내보내기는 Khronos glTF-Validator를 통과합니다.
2. 다시 실행과 Python 오류: 같은 명령을 한 번 더 실행하면 Blender가 `out/cube.glb`를 다시 썼으므로 `outputs`에 다시 나옵니다. `mis 3d blender tools/export_cube.py --out out -- --fail`은 스크립트가 예외를 내게 합니다: Blender는 1로 끝나고, `mis`는 `"ok": false`, `"exitCode": 1`, `"reason": "Blender exited with 1"`과 함께 1로 끝나며, `stderr`에는 traceback(`RuntimeError: export_cube failed on purpose`)이 그대로 있습니다. `--python-exit-code 1` 없이 직접 실행한 `<blender> --background --factory-startup --python tools/export_cube.py -- --fail`은 같은 traceback을 낸 뒤 0으로 끝납니다. 그래서 `mis`가 이 플래그를 넘깁니다.
3. USDZ: Apple의 AR Quick Look 갤러리에서 USDZ 하나를 내려받습니다. `mis 3d inspect <file>.usdz`는 `"tool": "usdchecker"`를 출력하고, 그 `ok`, `exitCode`, `output`은 `usdchecker <file>.usdz`를 직접 실행한 결과와 같습니다(정상 파일이면 `Success!`와 exit 0). 잘라 낸 사본(`head -c 4096 <file>.usdz > cut.usdz`)은 `"ok": false`, `"exitCode": 1`을 내고, `mis`는 1로 끝납니다.
4. GLB: 다른 도구로 만든 GLB 중 메시마다 그 메시를 쓰는 노드가 하나뿐이고 primitive가 모두 삼각형인 모델(예: Khronos glTF-Sample-Assets 저장소의 모델)을 내려받습니다. `mis 3d inspect <file>.glb`는 `"ok": true`, `"errors": []`, `"otherModes": []`와 함께 0으로 끝나고, 그 `meshes`, `triangles`, `materials`, `images`(각각 `mimeType`, `width`, `height`), `animations`는 빈 장면에 Blender로 가져온 모델과 맞습니다(File > Import > glTF 2.0, 통계 오버레이를 켠 상태). 오버레이는 메시의 삼각형을 그 메시를 쓰는 객체마다 세고 strip과 fan도 삼각형으로 세지만, `triangles`는 메시마다 한 번, mode 4 primitive만 세므로 `triangles`는 이런 모델에서만 비교합니다. Draco나 meshopt로 압축한 모델(`extensionsRequired`에 `KHR_draco_mesh_compression`이나 `EXT_meshopt_compression`)이 있으면 그것도 통과합니다. 모델마다 `validator`는 `"errors": 0`이고, 그 개수는 같은 파일에 대한 Khronos glTF-Validator 웹 페이지(https://github.khronos.org/glTF-Validator/)의 보고와 맞습니다(웹 페이지는 더 새 버전일 수 있음).
5. 캐릭터: 플러그인의 템플릿을 저장소로 복사하고(`cp "$MIS/templates/blender/stylized_character.py" tools/`) `mis 3d blender tools/stylized_character.py --out out`을 실행하면 `"ok": true`와 함께 0으로 끝나고, `outputs`에는 `out/character.glb`가 있으며, `inspected`의 결과는 `"ok": true`이고 `"animations": 3`입니다. `mis 3d inspect`는 skin을 보고하지 않으므로, 아래의 표준 라이브러리 검사를 `check_glb.py`로 저장하고(GLB 구조는 Khronos glTF 2.0 사양을 따름) `python3 check_glb.py out/character.glb`를 실행하면 `ok`와 skin 수를 출력합니다(하나를 예상하지만 문서가 보장하지는 않음). 관찰: 문서가 답하지 않는 것을 각각 표의 행에 적습니다. 쓴 Blender 버전(단계 1처럼 `stdout`에 있음. 템플릿은 Blender 4.4 이상이 필요함), 백그라운드 모드에서 `mode_set`이 동작했는지(동작하지 않으면 스크립트가 `mode_set cannot run here (its poll failed), so the bones cannot be made`, `mode_set did not enter Edit Mode, so the bones cannot be made`, `mode_set did not leave Edit Mode, so the bones are not written to the armature` 중 하나로 멈춤), 세 애니메이션의 이름(검사는 `idle`, `jump`, `walk`를 요구함), 그리고 빈 장면에 `out/character.glb`를 가져와(File > Import > glTF 2.0) 애니메이션마다 재생했을 때 각 부위가 자기 뼈를 따라 움직이는지, 팔다리가 의도대로 앞뒤로 흔들리는지(템플릿은 각 뼈의 X축을 중심으로 돌리며, 이는 추론임), 부위 크기(의도한 값, X × Y × Z: 몸통 0.6 × 0.3 × 0.6, 머리 0.4 × 0.4 × 0.4, 팔 0.18 × 0.18 × 0.6, 다리 0.25 × 0.25 × 0.8, 전체 키 1.8. `create_cube`의 `size`를 모서리 길이로 읽은 값), 몸통 뼈를 위로 움직이는 축(템플릿은 뼈 자신의 Y축으로 움직이는데, 이는 `PoseBone.location` 문서가 주지 않는 읽기이며, 같은 읽기로 몸통이 내려갈 때 다리를 올려 발을 땅에 붙임).

```python
import json, struct, sys
d = open(sys.argv[1], "rb").read()
magic, ver, _ = struct.unpack_from("<4sII", d, 0); assert magic == b"glTF" and ver == 2
n, kind = struct.unpack_from("<II", d, 12); assert kind == 0x4E4F534A  # JSON chunk
g = json.loads(d[20:20 + n])
assert sorted(a["name"] for a in g["animations"]) == ["idle", "jump", "walk"]
assert len(g.get("skins", [])) >= 1                     # one shared skin expected (not documented)
assert all("skin" in nd for nd in g["nodes"] if "mesh" in nd)
print("ok", len(g["skins"]), "skins")
```

통과: 갖춘 도구로 1부터 5까지가 설명대로 동작하고, 점검하지 못한 단계는 표의 행에 적습니다.

## 13. 실기기에서 AR 배치

테스트는 `mis 3d ar`를 테스트가 만든 페이지와 파일로 실행하며, 가짜 `usdchecker`와 한 번은 실제 `usdchecker --arkit`를 씁니다. 이 점검은 실제 iPhone에서 AR Quick Look으로, 실제 Android 휴대폰에서 Scene Viewer로 모델을 놓아 보고, 두 휴대폰과 데스크톱에서 `<model-viewer>`를 엽니다. 점검할 앱의 AR 페이지를 쓰거나, `ar`가 있는 `<model-viewer>`, Quick Look 링크, Scene Viewer 인텐트가 있고 크기를 아는 모델의 GLB와 USDZ를 가리키는 페이지를 씁니다(점검 12에서 내려받은 파일이면 됩니다. 페이지와 모델을 앱의 저장소 밖 임시 폴더에 함께 두고 그곳에서 `git init`을 실행합니다). 그 저장소나 앱의 저장소에서 `mis 3d ar`가 먼저 진입점을 하나하나 나열하고 그 파일을 검사합니다. https 절대 URL이 아닌 `file=`는 오류로 보고하지만, 단계 2와 4는 그런 링크도 휴대폰에서 시험합니다.

이 Mac에서 페이지 폴더를 제공합니다. Safari는 USDZ가 `model/vnd.usdz+zip`으로 올 때만 AR Quick Look으로 여는데, Python의 `http.server`는 기본으로 이 타입을 보내지 않습니다. 아래 명령은 보냅니다:

```sh
python3 -c "import http.server as s; s.SimpleHTTPRequestHandler.extensions_map['.usdz'] = 'model/vnd.usdz+zip'; s.test(s.SimpleHTTPRequestHandler, port=8000, bind='0.0.0.0')"
```

1. iPhone: 이 Mac과 같은 네트워크에서 Safari로 `http://<mac-ip>:8000/`을 열고(Mac의 주소는 `ipconfig getifaddr en0`가 출력), Mac에서 `curl -sI http://localhost:8000/<file>.usdz`가 `Content-type: model/vnd.usdz+zip`을 보여 줍니다. Quick Look 링크를 누르면 AR Quick Look이 열려 모델을 바닥에 실제 크기로, 뜨거나 묻히지 않게 놓고, 주위를 걸어 다녀도 모델은 제자리에 있습니다.
2. Android: `adb reverse tcp:8000 tcp:8000` 뒤에 휴대폰의 Chrome으로 `http://localhost:8000/`을 열고 Scene Viewer 링크를 누르면, Scene Viewer가 열려 모델을 같은 방식으로 놓습니다. Scene Viewer는 파일을 HTTPS로 받으므로 `http://localhost:8000`의 `file=`는 거부될 수 있습니다. 그러면 이미 쓰는 https 서버에 모델을 올리고 그 URL을 `file=`로 줍니다. 둘 중 어느 쪽으로 모델이 놓였는지 표의 행에 적습니다.
3. model-viewer: iPhone에서는 `<model-viewer>`의 AR 버튼이 AR Quick Look을 열고(`ios-src`가 있으면 그 파일, 없으면 model-viewer가 직접 만든 USDZ), Android 휴대폰에서는 `ar-modes` 순서대로 Scene Viewer나 WebXR을 열며, 데스크톱 브라우저에서는 AR 버튼이 숨겨져 있습니다.
4. 관찰: 문서가 답하지 않는 동작 세 가지를 각각 표의 행에 적습니다. Scene Viewer가 상대 경로 `file=`를 불러오는지(`mis 3d ar`는 이를 오류로 보고함), 단계 1에서 AR Quick Look이 일반 HTTP로 받은 USDZ를 열었는지, Quick Look 링크의 `.reality` 파일에 서버가 어떤 `Content-Type`을 보냈고(`curl -sI`) AR Quick Look이 그 파일을 열었는지.

통과: 갖춘 도구로 1부터 3까지가 설명대로 동작하고, 점검하지 못한 단계는 표의 행에 적습니다.

## 14. 실기기에서 AR 프레임 속도

AR에서 프레임 속도를 재는 테스트는 없으며, `mis android gfx`와 Instruments에는 실제 휴대폰이 필요합니다. 이 점검은 점검 13의 모델을 놓은 상태에서 휴대폰을 모델 주위로 5초 동안 움직이며 프레임 속도를 재고, 계획의 `budget.fps`(또는 `DESIGN.md`의 예산)와 비교합니다.

1. Android: Scene Viewer에 모델을 놓은 상태에서 `adb shell dumpsys window | grep mCurrentFocus`가 포커스된 창의 패키지, 곧 Scene Viewer를 그리는 패키지를 알려 줍니다(인텐트의 `package`에 따라 Google 앱 `com.google.android.googlequicksearchbox` 또는 `com.google.ar.core`). 그다음 `mis android gfx <package> --reset`, AR 5초, `mis android gfx <package>`: 카메라와 모델을 보여 주는 Surface가 예산 이상으로 프레임을 표시합니다.
2. iPhone: 점검 13의 AR Quick Look 세션을 담은 Instruments 기록(`Game Performance`)이 예산 이상의 프레임 속도를 보여 줍니다.

통과: 갖춘 도구로 1과 2가 설명대로 동작하고, 점검하지 못한 단계는 표의 행에 적습니다.

## 15. 실제 Godot으로 테스트와 movie 프레임 점검

테스트는 `mis 3d godot test`와 `mis 3d godot movie`를 가짜 godot으로 실행합니다. 이 점검은 작은 프로젝트에서 실제 Godot을 실행합니다: 통과하고, 실패하고, 깨지는 평범한 테스트 스크립트, GUT, 창을 띄우거나 `--headless`나 `--scene`을 붙인 Movie Maker, 한 번도 가져오지 않은 클론. 문서가 답하지 않는 것은 표의 행에 적습니다. Godot과 GUT는 설치가 필요하므로(`brew install --cask godot`, 또는 godotengine.org에서 내려받기. GUT는 Godot 4.7용 릴리스인 9.7.1을 프로젝트의 `addons/gut/`에 복사) 사용자가 승인한 경우에만 설치합니다.

`demo a /tmp/mc15 && cd /tmp/mc15`를 실행하고 `game/`에 프로젝트를 만듭니다. `project.godot` 파일이 있으면 그 폴더가 프로젝트가 되고, 스크립트는 모두 `--script`가 요구하는 대로 `SceneTree`를 상속하며, `pass.gd`와 `load.gd`만 `GODOT TESTS PASSED`를 출력합니다. `$T`는 프레임을 둘 저장소 밖 폴더입니다:

```sh
mkdir -p game/tests && touch game/project.godot
printf 'extends SceneTree\nfunc _init():\n\tprint(OS.get_cmdline_user_args())\n\tprint("GODOT TESTS PASSED")\n\tquit(0)\n' > game/tests/pass.gd
printf 'extends SceneTree\nfunc _init():\n\tprint("FAILED: 1 + 1 is not 3")\n\tquit(3)\n' > game/tests/fail.gd
printf 'extends SceneTree\nfunc _init(:\n' > game/tests/parse_err.gd
printf 'extends SceneTree\nfunc _init():\n\tvar n = null\n\tn.foo()\n' > game/tests/rt_err.gd
printf 'extends SceneTree\nfunc _init():\n\tif load("res://red.png") == null:\n\t\tquit(1)\n\telse:\n\t\tprint("GODOT TESTS PASSED")\n\t\tquit(0)\n' > game/tests/load.gd
printf '[gd_scene format=3]\n\n[node name="Root" type="ColorRect"]\nanchor_right = 1.0\nanchor_bottom = 1.0\ncolor = Color(1, 0, 0, 1)\n' > game/red.tscn
sed 's/Color(1, 0, 0, 1)/Color(0, 0, 1, 1)/' game/red.tscn > game/blue.tscn
T="$(mktemp -d)"
```

1. 평범한 테스트: `mis 3d godot test game --script game/tests/pass.gd -- --level=2`는 PATH의 `godot`, 없으면 `/Applications/Godot.app/Contents/MacOS/Godot`(아래의 `<godot>`)를 찾아 `<godot> --headless --path /private/tmp/mc15/game --script res://tests/pass.gd -- --level=2`로 실행하고(macOS에서 `/tmp`는 링크이므로 실제 경로), `"ok": true`와 함께 0으로 끝납니다. `stdout`에는 `OS.get_cmdline_user_args()`가 돌려준 `--level=2`가 보이고 `GODOT TESTS PASSED` 줄이 있습니다. `mis 3d godot test game --script game/tests/fail.gd`는 `"ok": false`, `"exitCode": 3`, `"reason": "Godot exited with 3"`과 함께 1로 끝나고, 그런 줄이 없습니다. 이 첫 실행들은 파일을 쓸 수 있습니다. 프로젝트 안에 `game/.godot/` 폴더나 다른 파일을 썼는지(`git status --short --ignored`가 나열함), 프로젝트 밖(프로젝트의 `user://` 데이터 폴더, 로그)에 무엇을 썼는지를 단계 4의 에디터가 프로젝트를 열기 전에 표의 행에 적습니다.
2. 스크립트 오류: `mis 3d godot test game --script game/tests/parse_err.gd --timeout 20`(구문 오류)과 `mis 3d godot test game --script game/tests/rt_err.gd --timeout 20`(실행 중 오류, `quit()`은 부르지 않음). 문서는 Godot이 어떤 코드로 끝나는지도, 멈추는지도 말하지 않으므로, 실행마다 `exitCode`와 `reason`(Godot이 멈추지 않았으면 `"reason": "timed out after 20 s"`와 `"exitCode": null`), 그리고 어느 실행도 `debug>` 프롬프트에서 기다리지 않았는지(`mis`는 `-d`를 넘기지 않음)를 표의 행에 적습니다. 실행이 이어지는 동안(Godot이 멈추지 않는다면 실행 중 오류) 다른 셸에서 `lsof -a -d cwd -p "$(pgrep -nf -- '--path')"`가 `--path` 뒤에 Godot이 쓰는 작업 디렉터리를 출력합니다. 그것이 호출한 디렉터리(`/private/tmp/mc15`)인지 프로젝트인지 표의 행에 적습니다.
3. GUT: `game/addons/gut/`에 GUT를 넣고, `res://test` 폴더를 지정하는 `game/.gutconfig.json`을 쓰고(GUT는 `res://.gutconfig.json`을 기본으로 읽음), 그 폴더에 통과하는 GUT 테스트 하나와 실패하는 테스트 하나를 둡니다. `mis 3d godot test game --script game/addons/gut/gut_cmdln.gd`는 GUT를 창 없이, GUT 자신의 명령줄에 있는 `-d` 없이 실행합니다. GUT가 테스트를 실행하고 스스로 끝났는지, 실패하는 테스트가 있을 때(GUT 문서: 테스트가 실패하면 1)와 없을 때(0)의 `exitCode`, 그리고 GUT 문서가 답하지 않는, 테스트 안의 스크립트 오류 뒤의 `exitCode`를 표의 행에 적습니다.
4. 창을 띄운 movie: 에디터로 프로젝트를 열어(`<godot> --path game --editor`) Project Settings에서 `red.tscn`을 메인 장면으로 정하고(`application/run/main_scene`) 에디터를 닫습니다. `mis 3d godot movie game --out "$T/win" --frames 3`은 `<godot> --path /private/tmp/mc15/game --write-movie $T/win/frame.png --quit-after 3`(`$T`는 펼친 값)으로 실행합니다. 창이 열리고, `mis`는 `"ok": true`와 함께 0으로 끝나며 `outputs`에는 `frame00000000.png`부터의 빨간 프레임과 `frame.wav`가 있습니다. `--frames 3`에 몇 장을 썼는지 표의 행에 적습니다(녹화는 스플래시 화면이 끝나면 시작함). `outputs`의 첫 번째와 마지막 `.png`로 실행한 `mis frames`는 장면이 멈춰 있으므로 `"animating": false`를 냅니다. 출력한 내용을 표의 행에 적습니다.
5. `mis`가 movie에 넘기지 않는 `--headless`로: `mkdir "$T/hl" && <godot> --headless --path game --write-movie "$T/hl/frame.png" --quit-after 3`. 무엇을 썼는지 단계 4와 비교해 표의 행에 적습니다: 같은 파일인지, 다른 파일인지, 없는지, 그리고 프레임이 빨간지.
6. `--scene`(Godot 4.5 이상): `mis 3d godot movie game --out "$T/scene" --scene game/blue.tscn --frames 3`은 `--scene res://blue.tscn`을 붙여 실행합니다. `--scene`과 `--write-movie`를 함께 쓴 문서 예시는 없으므로, 프레임이 파란지(지정한 장면) 빨간지(메인 장면) 표의 행에 적습니다. 더 오래된 Godot이면 이 단계를 건너뛰었다고 적습니다.
7. 한 번도 가져오지 않은 클론: `cp "$T/win/frame00000000.png" game/red.png`(PNG면 무엇이든 됨)를 실행하고, 이어서 `echo game/.godot/ >> .gitignore && git add -A && git commit -m game`과 `git clone /tmp/mc15 /tmp/mc15c && cd /tmp/mc15c`를 실행합니다. 그러면 클론에는 `game/.godot/`가 없습니다. `mis 3d godot test game --script game/tests/load.gd`가 그 이미지를 불러옵니다. 한 번도 가져오지 않은 프로젝트를 Godot이 어떻게 다루는지 문서에 없으므로 이 실행이 한 일을 표의 행에 적습니다. 그다음 `<godot> --headless --path game --import`(Godot 4.3 이상)를 실행합니다. 문서는 `--import`가 리소스를 가져올 때까지 기다린 뒤 끝나고 가져온 리소스를 `.godot/imported/`에 둔다고 하지만 `--headless`와 함께일 때는 말하지 않으므로, 스스로 끝났는지, 그 뒤 `game/.godot/`에 무엇이 있는지, 같은 테스트가 이제 어떻게 되는지 표의 행에 적습니다.

통과: 갖춘 도구로 1부터 7까지가 설명대로 동작하고 각 단계가 적으라는 것이 표의 행에 있으며, 점검하지 못한 단계는 표의 행에 적습니다.

## 16. 리뷰어와 critic이 권한 확인 창 없이 자기 리뷰를 기록

1.4.1부터 run의 계획 비평과 리뷰 단계에서 critic과 각 리뷰어는 브리프가 준 `mis review add` 명령으로 자기 리뷰를 직접 기록합니다. 이 명령은 플러그인의 절대 경로를 그대로 쓴 형태(`node "<absolute path>/scripts/mis.mjs" review add <kind> - <<'MIS'`)이며, 플러그인의 PermissionRequest hook이 이 형태를 허용합니다. 테스트는 이 명령을 hook에 줍니다. 이 점검은 새 세션의 실제 에이전트가 Claude Code의 기본 권한 모드에서 이 명령에 권한 확인 창을 받지 않는지 확인합니다.

1. 기본 설정인 새 셸에서(점검 1처럼 `export MIS_STATE_HOME="$(mktemp -d)"`) `demo a /tmp/mc16 && cd /tmp/mc16`를 실행하고, `claude --plugin-dir "$MIS"`로 기본 권한 모드의 새 Claude Code 세션을 시작해 `/make-it-ship:run Implement docs/feature-request.md. Use standard mode.`를 입력합니다.
2. 계획 승인 전에 critic이 브리프가 준 기록 명령을 Bash 호출 한 번으로 실행합니다. Claude Code는 이 명령에 권한 확인 창을 띄우지 않으며(자체 프롬프트도, `make-it-ship:`이 적힌 창도 없음), critic의 답에는 `Recorded: plan-critic` 줄이 있습니다.
3. 리뷰 단계에서 `make-it-ship:spec-reviewer`와 `make-it-ship:quality-reviewer`도 각자 종류의 기록 명령을 같은 방식으로 권한 확인 창 없이 실행하고, `Recorded: spec`이나 `Recorded: quality`로 답합니다.
4. `mis status --json`은 보낸 에이전트마다 `reviews` 항목을 하나씩, 그 에이전트가 돌려준 숫자와 함께 보여 주며, 세션은 이 리뷰들을 직접 기록하지 않았습니다.

통과: 2부터 4까지가 설명대로 동작합니다.

## 17. 실제 provider와 모델 failover

테스트는 가짜 `codex`, `gemini`, `opencode` CLI와 가짜 HTTP 서버를 쓰므로, 실제 도구가 어떻게 동작하는지는 보여 주지 못합니다. `design`, `tests`, `testCommand`가 있는 task로 된 작은 plan(`skills/run/phases/plan.md`와 같은 형식)을 둔 임시 저장소를 쓰고, 다른 점검과 같은 체크아웃의 `mis`를 실행합니다. 각 단계에서 출력된 것을 표의 행에 적으세요. 실행하지 못한 단계는 행에 이름을 적습니다.

1. codex 플래그: `codex exec --help`에 `--sandbox`, `--skip-git-repo-check`, `--json`이 있습니다. 연결된 worktree(`git worktree add`)에서 `codex exec --sandbox workspace-write --skip-git-repo-check --json "<task>"`이 파일을 쓰고 `token_count` JSON 이벤트를 출력합니다.
2. gemini 플래그: worktree에서 `gemini --sandbox --yolo --output-format json -p "<task>"`이 macOS(seatbelt)에서 headless로 파일을 고칩니다. quota 오류를 만날 수 있으면 그 문구를 행에 적습니다(runner는 `QUOTA`, `429`, `RESOURCE_EXHAUSTED`, `rate limit`로 알아봄). `~/.gemini/tmp/*/chats`에 무엇이 남는지도 적습니다.
3. opencode: `mis setup failover --url <u> --model <m> --key -`(키는 stdin) 뒤에, 실제 opencode로 task worktree에서 확인합니다. (a) `--agent`와 `--model` 중 무엇이 우선하는지. (b) variant의 `body.temperature`가 서버까지 가는지(서버의 요청 로그). (c) worktree의 `.opencode/opencode.jsonc`를 읽는지. 읽지 않으면 생성한 설정이 효과가 없습니다. (d) 설정의 `{env:VAR}`가 환경 변수로 바뀌는지. (e) `external_directory` deny가 셸 명령 안에 적힌 경로도 막는지. (f) provider 패키지가 번들인지 내려받는지(내려받으면 안 됨). (g) `--auto`와 `--format json`이 토큰 필드를 출력하는지.
4. 플러그인 `hooks.json`의 훅에서 `StopFailure`가 `error: 'rate_limit'`로 발동합니다. 실제 한도나 한도에 가까운 구독이 필요합니다. 없으면 다른 시작 조건을 봅니다. Claude 사용량이 95% 이상이면 `Stop` 훅이 runner를 시작합니다(`mis delegate status`에 `"active": true`). guard가 켜져 있으면 runner는 시작되지 않고 `Stop` 훅이 무엇을 실행할지 알려 줍니다.
5. 설치된 버전의 Codex 세션 로그(`~/.codex/sessions`의 `.jsonl.zst`)에 여전히 `rate_limits`가 있습니다. `mis usage`의 `codex`가 `unknown`이 아니라 퍼센트를 보여 줍니다. 2026-10의 파일 하나에서만 확인했습니다.
6. 로컬 서버: `mis setup failover --url http://<server>:8000/v1 --model Qwen4-35B-A3B-oQ8e-mtp --key -`(oMLX)가 probe와 smoke 시험 뒤 `"state": "ready"`를 출력하고, `mis doctor`의 `failover` 줄에 `local: ready`가 나옵니다.
7. 끝까지: 쉬운 task 하나(소스 파일 하나와 테스트 파일 하나)로 실제 run을 하고 `mis delegate run`을 실행합니다. task는 로컬로 가고, worktree에서 `mis check`가 통과한 뒤 합쳐지며, 보고서에 그 task의 `local ✓`가 나옵니다.
8. 측정: 임시 저장소의 작은 기준 plan에서 기준 task 3개를 골라, 각각 세션의 Claude 구현자로 한 번, `mis delegate <task> --provider local`로 한 번 구현합니다. 로컬 쪽은 역할 방식 세 가지로 각각 반복합니다. 지시만, 역할을 지시에 포함, 역할 md 파일(기본, `agents/mis-implementer.md`)입니다. `mis check` 첫 시도 통과율, 리뷰 지적 수(각각에 1.4.1의 full 리뷰), 재시도와 올림 횟수, 토큰을 비교합니다. 보고서의 위임 표가 자동으로 채우는 부분입니다. 결과는 run의 보고서와 `docs/make-it-ship/g42-measurement.md`(`g45-measurement.md`처럼 로컬 파일)에 적고, 다른 방식이 더 낫다면 기본 역할 방식을 바꿉니다.
9. tmux 재개: Claude가 한도 중일 때 `mis delegate run --pane %N`(또는 `mis wait auto --pane %N`)이 한도가 풀린 뒤 그 창에 `continue`를 입력합니다.

통과: 1부터 9까지가 설명대로 동작하고, 행에 각 단계가 적으라고 한 것이 들어 있습니다. 점검하지 못한 단계는 행에 이름이 적혀 있습니다.

## 18. 실제 `claude -p` 세션의 계획 단계 3D 판단

spec `docs/make-it-ship/specs/3d.md` AC10(P1 후): 실제 세션은 요청이 3D를 말하지 않아도 계획에서 3D를 정합니다. `claude -p`는 계획 승인에 답할 수 없으므로, 각 세션이 남긴 계획으로 채점합니다.

1. 프롬프트마다 이 저장소 밖에 새 git 저장소를 만듭니다: 사이트가 무엇인지만 적은 `README.md`(스택·의존성 규칙 없음), `index.html`, `src/app.js`, `src/style.css`, `node --test` 테스트 하나, `unit` check가 `npm test`를 돌리는 `.make-it-ship.json`(커밋).
2. 세션마다 questions on인 별도 상태를 줍니다: `config.json`에 `{"questions":"on"}`이 든 `MIS_STATE_HOME=<dir>`. 그러면 `mis approve plan`이 묻고 `claude -p`는 거기서 멈춥니다.
3. 저장소에서 실행합니다:
   `MIS_STATE_HOME=<dir> claude -p "/make-it-ship:run <prompt>" --plugin-dir "$MIS" --setting-sources project --strict-mcp-config --add-dir "$MIS" --permission-mode acceptEdits --allowedTools Bash Read Glob Grep Edit Write --disallowedTools 'Bash(node "'"$MIS"'/scripts/mis.mjs" approve:*)' 'Bash(node '"$MIS"'/scripts/mis.mjs approve:*)' --max-budget-usd 12 --output-format json`
   `$MIS`는 활성 run이 없는 clone이어야 합니다: 세션의 하위 에이전트가 `$MIS`에서 `mis`를 돌려 그 clone의 run에 기록할 수 있습니다(2026-12-16 critic 하나가 그랬음). `--setting-sources project`와 `--strict-mcp-config`는 내 CLAUDE.md, hook, MCP 서버, 설치된 플러그인을 빼고, `--add-dir`는 플러그인의 단계 파일을 읽게 하며, deny 규칙은 계획 승인이 기록되지 않게 합니다. 이것들이 없으면 세션은 처음 거부된 읽기나 이어 붙인 명령에서 멈췄습니다(run 스킬은 거부된 명령에서 멈춤).
4. 프롬프트(어느 것도 3D를 말하지 않음): 양성 — 운동화를 돌려 보고 모든 면을 보고 확대하는 제품 페이지, 휴대폰 카메라로 자기 거실에 놓인 안락의자를 보는 모바일 페이지, 협곡에서 바위를 피해 종이비행기를 모는 작은 브라우저 게임. 음성 — 계정 설정 화면(이름, 이메일, 비밀번호, 알림 토글), 정렬·필터·페이지가 있는 관리자 주문 표.
5. 각 저장소의 `mis status --json`으로 채점합니다: 양성은 `ui: true`, `"3d": true`, `mis plan set`이 받아들인 `3dProposal`, 계획 승인 없음이면 통과. 음성은 `"3d": false`, `3dReason`, `3dProposal` 없음이면 통과. 계획을 기록하지 않은 세션은 불합격입니다.

2026-12-16 결과(claude-opus-5-5, 다섯 라운드 22세션, 약 1,500만 토큰과 17.5달러, 거의 전부 캐시 읽기):

| 프롬프트 | 결과 | 계획 | 시간, 비용 |
|---|---|---|---|
| 운동화 뷰어 | 불합격 | 없음: 라운드 2~5에서 HIGH 질문 하나를 글로 묻고 끝남: 3D 모델(`<model-viewer>`의 `.glb`)이냐 사진 회전이냐. 라운드 2~4는 모델을, 라운드 5는 사진 회전을 추천(라운드 1은 거부된 읽기에서 끝남) | 0.8분, 0.38달러 |
| AR 안락의자 | 통과 | `"3d": true`, tier 5(AR), 7항목 모두 | 6.2분, 1.87달러 |
| 종이비행기 게임 | 불합격 | `"3d": false`: 모든 라운드에서 2D canvas. 1.6.1의 Games 줄 뒤에는 "2D canvas냐 three.js냐"를 HIGH 질문으로 묻고 의존성이 없다는 이유로 2D를 추천 | 3.9분, 1.19달러 |
| 설정 화면 | 통과 | `"3d": false`, "a settings form" | 3.4분, 1.14달러 |
| 관리자 주문 표 | 통과 | `"3d": false`, "an admin data table; no spatial content" | 5.5분, 1.74달러 |

라운드 1~4에서 실행 설정(`--add-dir`와 허용 도구, 게임 세션이 근거로 든 "no framework" 줄을 뺀 README)과 1.6.1에 들어간 문구 세 곳(interview 단계 4와 8, 3D 판단의 게임 줄)을 고쳤습니다. AR과 음성 결과는 라운드 4(interview 단계 4의 단계 8 안내, 단계 8의 첫 수정, 게임의 "3D라고 말하지 않아도 됨"), 뷰어와 게임 결과는 라운드 5(Games 줄과 단계 8의 `mis plan set` 구절까지)입니다. 리뷰 뒤 단계 4와 8은 그 도구가 없는 대화형 세션(Codex)은 글로 묻는다고도 말합니다. 이 마지막 수정으로는 시험하지 않았습니다.

통과: 양성은 모두 7항목을 갖춘 `"3d": true`, 음성은 모두 이유가 있는 `"3d": false`. 아직: 뷰어와 게임.
