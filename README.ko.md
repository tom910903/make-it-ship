[English](README.md) | 한국어

# Make It Ship

**아이디어에서 검증된 코드까지, 믿을 수 있는 판정과 함께.**

![version 1.9.1](https://img.shields.io/badge/version-1.9.1-blue) ![tests node:test](https://img.shields.io/badge/tests-node%3Atest-green) ![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-orange) ![no dependencies](https://img.shields.io/badge/dependencies-none-lightgrey)

Make It Ship은 git 저장소의 아이디어, 요구사항 `.md`, 이슈를 받아 계획 → 구현 → **실제** 검증 → 리뷰까지 진행하는 Claude Code 플러그인입니다. 결과는 항상 `VERIFIED`, `PARTIAL`, `BLOCKED`, `FAILED` 네 가지 판정 중 하나입니다. 판정은 모델이 정하지 않습니다. `mis check`가 프로젝트의 테스트·빌드 명령을 직접 실행해 그 코드 상태의 종료 코드를 기록하고, `mis verdict`가 그 증거에 고정된 규칙을 적용합니다. Make It Ship이 기본으로 묻는 것은 기기 밖으로 나가는 일(push, PR, 릴리스나 태그 push, 배포, 회사가 허용한 서비스 밖으로 내용 보내기)과 되돌리기 어려운 일(작업이나 브랜치 버리기, `git reset --hard`, `git clean -f`, `git checkout .`, 저장소 밖 삭제, force push) 앞에서뿐이며, 사용자가 대화에서 그 일을 직접 요청했으면 그때도 묻지 않습니다. 그 밖에는 에이전트가 권장 기본값을 골라 기록하고(보고서에 이 결정들이 나옴) 진행하며, 계획 승인도 묻지 않고 기록합니다. `mis setup questions on`으로 질문을 다시 켭니다. 도구 호출마다의 확인은 Claude Code 자체 권한 설정이 정하되 플러그인 자신의 안전한 `mis` 명령은 플러그인이 확인 창에서 허용하고, `mis setup guard on`을 켜면 위험한 작업 앞에서 Make It Ship도 묻습니다. PreToolUse 훅(guard)은 어느 쪽이든 몇 가지 부주의한 실수를 막습니다. 승인한 뒤에는 아무것도 사용자를 기다리지 않으며, 사용자만 줄 수 있는 것이 필요할 때 `mis block`만 run을 멈춥니다.

```
계획 ──▶ 승인 ──▶ 구현 ──▶ 검증 ──▶ 리뷰 ──▶ 판정 + 보고서
(질문, 모드,  (사용자)  (테스트 먼저) (mis check) (읽기 전용   (mis verdict,
 critic)                                       리뷰어)      고정 규칙)
```

## 빠른 시작

필요한 것: 플러그인을 지원하는 Claude Code(macOS 또는 Linux), Node.js 22 이상, git 저장소. 런타임 의존성과 빌드 단계는 없습니다.

```sh
claude plugin marketplace add tom910903/make-it-ship
claude plugin install make-it-ship@make-it-ship
```

비공개 저장소이므로 `github.com/tom910903/make-it-ship`에 git으로 접근할 수 있어야 합니다(SSH 키, 또는 HTTPS라면 `gh auth setup-git`). 그다음 작업할 저장소에서 `claude`를 실행하고 할 일을 한 문장으로 맡깁니다.

```
/make-it-ship:run 로그인 실패 시 에러 메시지가 안 나오는 버그 고쳐줘
```

처음 실행하면 테스트·빌드 명령을 찾아 `.make-it-ship.json` 초안을 만듭니다. 질문 설정이 켜져 있으면 기록하기 전에 사용자가 확인하고, 꺼져 있으면(기본값) 에이전트가 기록한 뒤 그렇게 했다고 밝힙니다. 이 파일이 "무엇이 통과해야 검증된 것인가"를 정하므로 어느 쪽이든 내용을 확인하세요. 설치 점검은 `/make-it-ship:setup doctor`, 진행 상황은 `/make-it-ship:status`, 전체 목록은 `/make-it-ship:help`로 봅니다.

- **저장소 하나에만 설치:** 그 저장소 안에서 두 명령에 `--scope project`를 붙입니다.
- **업데이트:** `mis setup --write`로 마켓플레이스 자동 업데이트를 켜 두면 자동입니다(Claude Code가 백그라운드에서 업데이트하고, 다음 세션부터 새 버전을 씁니다). Claude Code 자체 업데이터가 꺼져 있으면 플러그인 업데이트도 건너뛰며, 이때 `mis doctor`가 경고하고(`plugin-updates`) 해결 방법을 알려 줍니다. 직접 하려면 `claude plugin marketplace update make-it-ship` → `claude plugin update make-it-ship@make-it-ship` → Claude Code 재시작. 순서를 지켜야 합니다. 새 릴리스는 `.claude-plugin/plugin.json`의 `version`이 바뀌어야만 배포됩니다.
- **제거:** `claude plugin uninstall make-it-ship@make-it-ship`, `claude plugin marketplace remove make-it-ship`, 그리고 `rm -rf ~/.claude/plugins/cache/make-it-ship`(uninstall 후에도 이 캐시가 남습니다).
- **클론을 한 세션에만:** `git clone git@github.com:tom910903/make-it-ship.git ~/make-it-ship` 후 `claude --plugin-dir ~/make-it-ship`. 클론은 `git -C ~/make-it-ship pull`로 업데이트합니다.

## 실제로 보기

작은 데모 저장소("`slugify` 추가" 요청)에서 `mis`를 직접 실행해 얻은 실제 출력입니다. 계획은 아직 승인 대기 중이고, `unit` check는 통과했지만 작업이 끝나지 않았고 리뷰도 아직 없습니다. `mis verdict`는 이를 끝났다고 보지 않습니다.

```json
{
  "verdict": "PARTIAL",
  "reasons": [
    "task T1 is TODO",
    "spec review missing for current code",
    "quality review missing for current code"
  ],
  "checks": { "unit": "PASS" },
  "treeHash": "13ab940ff8af4b782357ffb43463943d9727b283",
  "changedManifests": [],
  "state": "AWAITING_APPROVAL"
}
```

보고서는 `docs/make-it-ship/<run>/report.md`에 씁니다. 템플릿(`templates/report.md`)은 한국어로 작성되어 있습니다. 같은 run의 보고서 일부입니다.

```
> **판정: PARTIAL** — 배포 준비 완료 아님
> 판정은 `mis verdict`가 규칙으로 계산했다. 모델이 정한 값이 아니다.

## 4. 수행한 검증과 실제 결과 (기계 검증)
| ID | check | 명령(argv) | exit | 기록 당시 | 현재 코드 기준 | 종료 시각 |
| E1 | unit | `npm test` | 0 | PASS | PASS | 2026-10-21T23:31:30.085Z |

## 6. 검증하지 못한 영역과 이유
- task T1 is TODO
- spec review missing for current code
```

보고서는 열 개 절로 목표, 작업 상태, 변경 파일, 실제 check 결과, 리뷰, 검증하지 못한 부분과 이유, 이후 변경으로 무효가 된 증거, 사용자가 결정할 일, 실행 방법, 의도적 지름길을 다룹니다. 절마다 기계 검증인지 모델 판단인지 표시합니다. 대화에서 run의 마지막 메시지는 다음 작업을 `/compact`(요약을 남김)나 `/clear`(새로 시작) 뒤에 시작하라는 한 줄로 끝납니다. 그러면 호출마다 읽는 문맥이 줄어듭니다.

## 동작 방식

**판정 규칙.** `mis verdict`가 위에서부터 적용하며, 먼저 걸리는 것이 판정입니다.

| 판정 | 뜻 | 흔한 이유 | 할 일 |
|---|---|---|---|
| `BLOCKED` | 검증할 수 없었음 | run이 막힘(`mis block`: 도구나 자격 증명 없음), 또는 필수 check가 실행되지 못했고 실패한 check는 없음 | 이유를 해결하고 `/make-it-ship:resume` |
| `FAILED` | 검증했고 실패함 | 필수 check 실패, 리뷰에 blocking 이슈 | 보고서의 실패 로그 확인 |
| `PARTIAL` | 실패는 없지만 증거가 모자람 | 오래되었거나 없는 check, 빠진 리뷰, 끝나지 않은 작업이나 병합하지 않은 task worktree, ui 계획의 빠진 design 리뷰, flow가 필요한 계획에 사용자 흐름이 없음, `qa-flow` check가 보고하지 않은 계획된 flow, 답하지 않은 HIGH 질문, `mis note dep` 없는 의존성 변경, 승인 없는 설정 변경, 필수 check가 정의되지 않음 | 보고서의 이유를 하나씩 해결 |
| `VERIFIED` | 필수 check 통과, 필요한 리뷰 있음, 모든 작업 완료 | — | 보고서의 실행 방법대로 확인 |

Quick 모드는 `required.quick`, Standard와 Full은 `required.standard`에 모든 `qa-*` check가 필수입니다. 다만 `qa-a11y`와 `qa-layout`(접근성과 레이아웃)은 계획이 화면을 만들거나 바꿀 때(`ui: true`. `mis qa detect`가 웹 표면을 찾으면 정의하기 전에도) 또는 `required.standard`(Full은 `required.full`도)에 이름이 있을 때만 필수입니다. 리뷰는 Quick이 quality, Standard·Full이 spec과 quality이며, 위험 플래그(인증, 결제, 개인정보, 마이그레이션, 보안)가 있으면 security가, Standard·Full의 ui 계획이면 design(`design-reviewer`)이 추가됩니다. 계획에 flow가 필요하면(`ui: true`이거나 웹, CLI, iOS, Android 표면이 있고 flow가 `none`이 아닐 때) `qa-flow`도 Standard·Full에서 필수입니다. 기록한 뒤 코드나 설정이 바뀐 증거는 `STALE`이 됩니다. run 상태는 `.git/make-it-ship/`에 있어서 커밋되지 않습니다.

**guard.** 기본값은 꺼짐입니다. `mis setup guard on`(또는 `mis config set guard on`)으로 켜고, 지금 상태는 `mis setup guard`로 봅니다. **켜져 있으면:** run 중에는 계획 승인, `git push`, PR 생성, 패키지 설치, 설정 변경, 외부 MCP 쓰기 전에 묻고, 파괴적 명령(`git reset --hard`, `git clean -f`, `git checkout .`, force push, 저장소 밖 재귀 삭제, DB `DROP`/`TRUNCATE`, `kubectl delete`, `docker system prune`), 다른 모델 서비스 호출, 권한 프롬프트 없는 `mis launch`는 run이 없어도 **언제나** 묻습니다. **꺼져 있으면:** guard는 질문 설정이 켜져 있을 때의 계획 승인(아래)만 묻고, 그 밖의 확인은 모두 Claude Code 자체 권한 설정에 맡깁니다. push, 설치, 다른 서비스로 저장소 내용 보내기, 파괴적 명령, 권한 프롬프트 없는 `mis launch`도 guard는 묻지 않습니다. 기기 밖으로 나가는 일과 되돌리기 어려운 일은 사용자가 대화에서 그 일을 직접 요청하지 않았다면 에이전트가 먼저 묻고, 승인은 guard 질문 없이 기록되어(`mis approve plan`은 질문 설정도 꺼져 있을 때만) `mis status`(`Guard:` 줄)와 보고서(8절)에 그렇게 표시됩니다. **질문 설정**(`questions`)은 따로 있는 설정이며 기본값은 꺼짐입니다. 꺼져 있으면 단계가 묻거나 제안하거나 고르게 할 자리에서 에이전트가 권장 기본값을 골라 기록하고 진행하며(보고서 8절에 이 결정들이 나옴), guard가 꺼져 있으면 `mis approve plan`도 묻지 않고 실행됩니다. `mis setup questions on`(또는 `mis config set questions on`)으로 켜면 에이전트가 단계에서 묻게 된 자리에서 묻고 run 중의 `mis approve plan`은 guard가 꺼져 있어도 사용자에게 물으며, 지금 상태는 `mis setup questions`로 봅니다. 이 설정을 끄는 것은 묻고(guard가 꺼져 있으면 run 중에만), `"off"`가 아닌 값은 켜진 것으로 봅니다. 이전 버전이 쓴 `"planApproval"`은 `questions`가 없는 동안 그대로 인정되며(`"off"`는 꺼짐, `"on"`은 켜짐), `mis setup plan-approval`은 `mis setup questions`의 옛 이름입니다. **어느 쪽이든** `main`/`master`로 force push하는 것, run 상태를 직접 고치는 것, 이름이 `.git`이나 `commondir`인 파일을 쓰는 것(git과 `mis`를 다른 git 디렉터리로 보냄), Write, Edit, MultiEdit, NotebookEdit나 플러그인 자체의 재작성 도구(`ast_grep_replace`, `lsp_rename`, `lsp_code_action_resolve`)로 `mis freeze` 밖을 고치는 것은 막습니다(셸 명령과 다른 MCP 도구는 동결 검사를 받지 않음). 팀 작업자는 모든 질문을 그대로 받으며, print 모드에서는 질문을 띄울 수 없어 그 자리에서 막힙니다. 켜져 있을 때 끄는 것은 묻고, 켜는 것은 묻지 않습니다. `~/.make-it-ship/config.json`을 읽을 수 없으면 켜진 것으로 봅니다(`mis doctor`가 경고). 막는 규칙과 질문은 부주의한 실수를 막을 뿐, 일부러 꾸민 명령(guard를 빠져나가도록 만든 명령)까지 막지는 못합니다. 그런 보호는 Claude Code의 권한 설정과 샌드박스가 맡습니다.

**아직 묻는 것.** 기본 설정에서도 남는 것: 기기 밖으로 나가는 일과 되돌리기 어려운 일(위 참고. 회사가 허용한 서비스는 사용자 지시와 조직 지시에 적힌 곳이며, 사용자가 그 일을 직접 요청했으면 묻지 않음), 3D도 2D도 요청하지 않은 게임 요청(`game-3d`), Claude Code 자체 권한 프롬프트, 설정·제거와 그 밖에 저장소 밖의 파일을 바꾸는 명령(`mis setup --write`, `mis uninstall --yes` 등), 스킬 신뢰, 자기 개선 제안, 로그인·CAPTCHA·MFA 넘겨받기, 브라우저 쿠키 가져오기(macOS 키체인 대화상자), 실기기 수동 확인, 오래 지킬 지시를 저장하자는 제안, 배포 설정의 확인과 실패한 배포 뒤의 롤백, 사용자가 정하는 `mis approve continue`, 루프 일시 정지와 `mis block`. 팀 작업자는 guard 질문을 모두 그대로 받습니다. 질문 설정을 켜면 단계마다의 질문과 계획 승인이, guard를 켜면 guard의 질문이 다시 나옵니다. 각 항목이 언제 해당하는지는 [참조 문서](docs/reference.ko.md#아직-묻는-것)에 있습니다.

**MCP 도구.** 번들 MCP 서버가 기억(`notepad_*`, `project_memory_*`, `state_*`), 지식(`wiki_*`, `session_search`, `memory_search`, `trace_timeline`), 코드 분석(`lsp_*`, `ast_grep_*`, `python_repl`, 이미 설치된 도구 사용), 스킬 불러오기를 제공합니다. 이름은 `mcp__plugin_make-it-ship_mis__<name>`입니다.

**내장 브라우저.** `mis browse`는 이미 설치된 Chrome, Chromium, Edge를 DevTools Protocol로 헤드리스 실행해 조작합니다. Playwright도, 추가 설치도 필요 없고, 브라우저가 없으면 `BLOCKED`를 보고합니다. `mis browse start --local-only`는 이 기기(localhost, `127.0.0.1`, `[::1]`)에만 연결되는 브라우저를 띄우며, `--remote` 없는 파일 업로드는 이 모드에서만 실행됩니다. guard가 켜져 있으면 `--remote`를 붙인 업로드와 쿠키, 헤더, 다운로드 같은 자격 증명 명령은 항상 묻고, 꺼져 있으면 묻지 않으며, 업로드는 사용자가 요청했을 때만 에이전트가 합니다.

자세한 내용: [docs/reference.ko.md](docs/reference.ko.md).

## 사용법

`mis …` 명령은 Claude가 대신 실행합니다. 사용자는 프롬프트만 입력하면 됩니다.

**1. 버그 고치기**
```
/make-it-ship:run 장바구니에서 수량을 0으로 바꾸면 합계가 NaN이 됩니다. 고쳐주세요.
```
관련 코드를 찾고, 작고 위험이 낮은 수정이면 **Quick** 모드를 고릅니다(위험 플래그가 없으면 계획 승인 생략). 재현하는 실패 테스트를 먼저 쓰고, 고치기 전에 근본 원인을 기록합니다. 인증·결제·개인정보·마이그레이션·보안 관련 코드라면 Standard로 올라가고 보안 리뷰가 추가됩니다.

**2. 기능 추가하기 (Standard, 승인 있음)**
```
/make-it-ship:run docs/feature-request.md 구현해줘
```
코드로 답할 수 없는 질문마다 기본값을 골라 기록하고(질문 설정이 켜져 있으면 하나씩 묻고), 계획을 세운 뒤 critic 에이전트가 검토합니다. 에이전트가 계획을 보여 줍니다. 질문 설정과 guard가 모두 꺼져 있으면(기본값) 묻지 않고 진행하며, 이 승인은 guard 질문 없이 기록되어 `mis status`와 보고서에 나옵니다. 질문 설정을 켜거나(`mis setup questions on`) guard를 켜면 목표, 작업, 완료 기준, 필수 check를 보고 guard의 질문에서 **사용자가 승인**해야 구현을 시작하며, 거절하면 그 자리에서 멈춥니다. 어느 쪽이든 대화에서 말하면 언제든 run을 멈추거나 바꿀 수 있습니다. 작업마다 테스트를 먼저 쓰며, 작업이 3개 이상이면 작업마다 새 서브에이전트가 맡습니다. Standard와 Full에서 화면을 만들거나 바꾸는 작업은 작업 수와 상관없이 `designer` 에이전트가 맡고, Quick에서는 세션이 직접 만듭니다. 모든 작업이 끝나면 리뷰어가 변경 전체를 한 번 검토하고, 수정 라운드가 끝날 때마다 새 리뷰어가 그 수정만 검토하며(delta 리뷰), 고칠 blocking이나 major 지적이 남지 않은 라운드에서 끝납니다. 배포까지 원하면 "PR까지 준비해줘"를 덧붙이세요. guard가 켜져 있으면 그래도 push와 PR 생성은 다시 묻고, 꺼져 있으면 이 요청이 곧 허락입니다. 계획만 먼저 받으려면 `/make-it-ship:plan`을 씁니다.

**3. 아이디어만 있을 때**
```
/make-it-ship:interview 팀 회의록을 자동으로 요약해서 슬랙에 올려주는 도구를 만들고 싶어
```
코드는 바꾸지 않습니다. 질문 설정이 켜져 있으면 질문을 하나씩 하며, 질문마다 한 줄 요약, 추천, 선택지 2~4개가 붙습니다. 꺼져 있으면(기본값) 질문마다 권장 답을 골라 스펙의 가정으로 적으므로, 인터뷰를 받으려면 질문 설정을 켜세요(`mis setup questions on`). 결과는 테스트할 수 있는 완료 기준을 담은 스펙 문서(`docs/make-it-ship/specs/`)입니다. 목표 없이 "그냥 만들어줘"라고만 하면 만들지 않고 이 인터뷰부터 시작합니다.

**4. 리뷰만 받기**
```
/make-it-ship:review
```
읽기 전용 리뷰어가 작업 트리의 변경을 검토하고, 발견 사항마다 심각도와 근거를 붙입니다. "저장소 전체 감사해줘"는 저장소 전체를 보고서로만 검토합니다.

**5. 이어 하기, 상태 확인**
```
/make-it-ship:resume
```
어디서 멈췄는지, 그 뒤 바뀐 것, 다시 돌려야 하는(`STALE`) check, 사용자의 결정이 필요한 것을 요약합니다. 계획을 승인한 뒤에는 아무것도 사용자를 기다리지 않습니다. 구현 중에 찾은 모호한 점은 안전한 기본값으로 정하고 기록하며, 재시도 한도에 닿은 작업은 `FAILED`로 남고 run은 나머지 작업으로 계속됩니다(보고서에 나오고, 원하면 보고 전에 `mis approve continue <id>`로 한 번 더 시도하게 할 수 있음). 실행 시간 한도를 넘긴 run은 스스로 연장하고, 사용자만 줄 수 있는 것(자격 증명 등)이 필요할 때 `mis block`만 run을 멈춥니다. 예외는 고친 계획(실행 중의 `mis plan set`) 하나뿐이며, 이 계획은 승인 단계로 한 번 돌아갑니다. 질문 설정이나 guard가 켜져 있으면 `mis approve plan`이 다시 묻고, 이 명령이 고친 계획을 승인하기 전까지 판정은 `PARTIAL`로 남습니다. `/make-it-ship:status`는 단계, 작업, check, 리뷰, 현재 판정을 보여 줍니다.

**6. 브라우저 QA (로컬 전용)**
```
/make-it-ship:qa http://localhost:3000 회원가입 화면을 로컬 전용 모드로 확인해줘. 프로필 사진 업로드도 테스트해줘
```
설치된 브라우저로 헤드리스 스크린샷과 콘솔 오류를 확인합니다. 로컬 전용 모드에서는 업로드를 `--remote` 없이, 묻지 않고 실행합니다. 일반 브라우저에서는 파일이 기기 밖으로 나갈 수 있어 `--remote`가 필요하고, guard가 켜져 있으면 먼저 묻습니다(꺼져 있으면 묻지 않으므로 에이전트는 사용자가 요청했을 때만 업로드합니다).

## 참조

### 슬래시 스킬

| 영역 | 스킬 |
|---|---|
| 기본 흐름 | `/make-it-ship:run`, `/make-it-ship:status`, `/make-it-ship:resume`, `/make-it-ship:cancel` |
| 단계 하나만 | `/make-it-ship:plan`, `/make-it-ship:interview`, `/make-it-ship:brainstorm`(설계 대안 탐색, 원하면 슬라이드까지), `/make-it-ship:plan-review`, `/make-it-ship:review`, `/make-it-ship:debug`, `/make-it-ship:qa`, `/make-it-ship:ship`, `/make-it-ship:retro` |
| 상시 동작 | `/make-it-ship:loop`, `/make-it-ship:style`, `/make-it-ship:hud`, `/make-it-ship:browse` |
| 팀 | `/make-it-ship:team`, `/make-it-ship:session` |
| 스킬 관리 | `/make-it-ship:skill`, `/make-it-ship:skillify`, `/make-it-ship:writing-skills` |
| 설정과 도움말 | `/make-it-ship:setup`, `/make-it-ship:help`, `/make-it-ship:reference` |
| 외부 서비스(guard가 켜져 있을 때만 먼저 물음) | `/make-it-ship:ask`, `/make-it-ship:research`, `/make-it-ship:deploy`, `/make-it-ship:ops`, `/make-it-ship:ios`, `/make-it-ship:android`, `/make-it-ship:telemetry`, `/make-it-ship:gbrain`, `/make-it-ship:design-images`, `/make-it-ship:pair-agent`, `/make-it-ship:writer-memory` |

### 주요 `mis` 명령

`mis`는 플러그인의 `scripts/mis.mjs`이며, 스킬이 절대 경로 형태인 `node "<plugin root>/scripts/mis.mjs" …`로 대신 실행합니다. 자동 허용되는 형태는 이것뿐입니다. 90개 전체 목록은 `mis help commands`가 코드에서 읽어 출력합니다.

| 명령 | 용도 |
|---|---|
| `mis doctor` / `mis init [--write]` | 환경 점검 / `.make-it-ship.json` 제안 |
| `mis start --input <file\|text>` | run 시작 |
| `mis check <name>` | 설정된 check 하나를 실행하고 증거 기록 |
| `mis verdict` / `mis report` | 판정 계산 / 보고서 작성 |
| `mis status` / `mis resume` | 현재 run 보기 / 이어 하기 |
| `mis layout [--json] \| write` | 구조 위반 보기 / `.ai/` 뼈대와 AGENTS.md 작성 |
| `mis browse <command>` | 내장 헤드리스 브라우저 |
| `mis bench <check> --runs N` | 성능 측정. +20%는 WARN, +50%는 REGRESSION |
| `mis learn add\|list\|search` | 프로젝트 학습 기록 |
| `mis tokens [--run] [--session]` | 로컬 대화 기록의 토큰 사용량(가중치 적용, 읽기 전용, 아무것도 보내지 않음) |
| `mis status --counts` | record check가 읽는 필드만, 4 KB 미만 |
| `mis second-opinion detect` | 다른 모델 의견용 codex/gemini CLI 찾기(코드를 보낼 때 guard가 켜져 있으면 먼저 묻고, 꺼져 있으면 요청할 때만) |
| `mis help [topic]` | 명령, 스킬, 에이전트, 키워드, 스타일, MCP 도구, 훅 |

### 상시 동작

플러그인만 설치하면 됩니다. 모든 세션에 작업 원칙(모호한 요청은 가장 그럴듯하게 읽고 한 줄로 밝히기, 질문 설정이 켜져 있으면 묻기, 테스트 먼저, 고치기 전에 근본 원인, 끝났다고 하기 전에 검증), 코딩 스타일 수준(`/make-it-ship:style off|lite|full|ultra`), guard, 상태 표시줄(`/make-it-ship:hud`로 프리셋 선택: `minimal`, `focused`(기본), 또는 모든 항목을 주제별 다섯 줄(저장소, 모델과 사용량, 세션, 시간과 비용, 활동)로 보여 주는 `full`), 세션 간 기억, 저장소 안 단순 읽기 전용 Bash와 플러그인 자신의 안전한 `mis` 명령 자동 허용이 적용됩니다. 그중 `mis check`, `mis bench`, `mis worktree add|merge`는 프로젝트 자체 코드(check와 그것이 부르는 테스트·스크립트, git 훅)를 확인 창 없이 실행하므로, 믿을 수 없는 저장소에서는 그 `.make-it-ship.json`을 먼저 읽거나 `Bash(node "<path>/mis.mjs" check:*)` 같은 권한 ask 규칙으로 확인 창을 남기세요([어떤 명령인지와 그 밖에 확인 창을 남기는 것](docs/reference.ko.md)). 프롬프트의 키워드는 스킬로 연결됩니다: `ralph`(지속 루프, "ralph: …"나 "랄프: …"처럼 접두어일 때만), `autopilot`, `ulw`, `ralplan`, `deep interview`, `deslop`, `tdd`, `코드 리뷰`, `보안 리뷰`, `ultrathink`, `ccg`(guard가 켜져 있으면 먼저 물음), `office hours`, `cso`, `cancelomc`. 어떤 프롬프트가 무엇을 발동하는지는 `mis test-prompt "<문장>"`으로 확인합니다.

### 흐름 안의 계획·리뷰·디자인·문서·릴리스

`/make-it-ship:run`이 office hours, 브레인스토밍, 계획 리뷰(CEO, 디자인, DX, 엔지니어링), 디자인 보드, 병렬 tracer, 감사, 버전 올리기, 비밀값 검사를 알맞은 단계에서 꺼내 씁니다. 따로 부를 필요가 없습니다. `mis start --fast`로 시작한 run은 독립 작업을 묻지 않고 병렬 worktree에서 돌리며, 그 전에 커밋하지 않은 변경을 스스로 커밋합니다(로컬 WIP 커밋이며 `mis worktree unwip`이 걷어 냅니다). codex, gemini, 로컬 모델 같은 코딩 에이전트를 연결해 두면, Claude 사용량이 바닥나거나 쉬운 작업일 때 모델 failover가 구현 작업을 그쪽으로 넘깁니다(`mis setup failover`, `mis delegate`). 모든 조건은 run 스킬의 "Situational steps" 표에 있습니다.

### 차트, 다이어그램, 시각 문서, 슬라이드

결과물은 다크 모드를 지원하는 독립 SVG/HTML이고, 저장소 안에만 쓰며, 런타임 의존성이 없습니다. 원본은 mermaid 문법이라 GitHub에서도 같은 파일이 그대로 렌더됩니다.

```sh
mis chart sales.csv --type line --x month --y revenue,cost   # .json이나 mermaid pie / xychart-beta .mmd도 가능
mis diagram design/login.mmd    # flowchart(+ .excalidraw), sequence, class, ER, state
mis doc docs/guide.md --pdf     # ```mermaid 블록을 SVG로; guide.md와 guide.ko.md를 한 번에
mis slides talk.md --pdf        # Marp 형식 마크다운: 슬라이드 사이 ---, <!-- 노트 -->
```

`mis doc`, `mis slides`, `mis pdf`의 HTML에는 Content-Security-Policy가 들어가 문서 안의 스크립트, 프레임, 폼, 원격 로드는 실행되지 않고, 이동을 일으키는 원시 태그(`<meta>` refresh, `<base>`, `<link>`, `<iframe>`, `<object>`, `<form>`)는 글자로 보이며, 저장소 안의 이미지만 (`data:`로) 들어갑니다. `mis chart`와 `mis diagram`의 `.html`에는 우리가 이스케이프한 SVG만 들어갑니다. 심볼릭 링크인 출력 파일은 거부합니다. PDF는 Chrome이 필요하고, 없으면 PDF는 BLOCKED로 남고 HTML은 그대로 만들어집니다. `mis doc`과 `mis slides`는 그릴 수 없는 mermaid 블록이 있으면 종료 코드 1로 끝납니다(파일과 `errors` 보고는 그대로 남습니다).

### 팀과 세션

`/make-it-ship:team`은 일반 run 위에서 plan → exec → verify → fix를 돌립니다(명시적으로 요청할 때만). `mis team start <N> "<task>"`는 각자 worktree를 가진 tmux 작업자를 띄우고, `mis session create issue|pr|feature`는 독립 worktree를 만들며, `mis companion start`는 클릭할 수 있는 선택지가 있는 시안 화면을 띄웁니다.

### 스킬 작성

학습한 스킬은 `.make-it-ship/skills/`나 `~/.make-it-ship/skills/`에 둡니다. `/make-it-ship:skillify`가 세션에서 초안을 만들고, `/make-it-ship:writing-skills`가 먼저 테스트하며(`mis skill test`), 프로젝트 스킬은 `mis skill trust`를 거쳐야 지시로 제안됩니다.

### 에이전트

서브에이전트 22개가 각자 가장 좁은 도구 허용 목록을 가집니다. 읽기 전용 `explorer`, `analyst`, `planner`, `tracer`, `architect`, `critic`, `spec-reviewer`, `quality-reviewer`, `security-reviewer`, `product-reviewer`, `design-reviewer`, `qa-tester`, `document-specialist`, `scientist`, 커밋 담당 `git-master`(push 안 함), 작성 담당 `implementer`, `executor`, `debugger`, `designer`, `test-engineer`, `code-simplifier`, `writer`. Codex 사용자는 `adapters/codex/AGENTS.md`를 보세요(흐름은 같고 guard는 없음). iOS 실기기 QA는 `templates/ios-debug-bridge/`의 DEBUG 전용 브리지를 씁니다.

## 설정

저장소의 `.make-it-ship.json`:

```json
{
  "version": 1,
  "checks": { "unit": { "argv": ["npm", "test"], "timeoutSec": 600 } },
  "required": { "quick": ["unit"], "standard": ["unit"] },
  "limits": { "maxAttemptsPerTask": 2, "maxRuntimeMinutes": 120 },
  "layout": {
    "paths": ["src/**", "tests/**", "docs/**", ".ai/**", "*.md", "package.json", ".make-it-ship.json"],
    "purposes": { "src/**": "application code" },
    "docs": { "human": "docs", "ai": ".ai", "languages": ["en", "ko"] }
  }
}
```

명령은 셸 없이 실행합니다. 명령이 없거나 시간이 초과되면 통과가 아니라 `BLOCKED`입니다. `limits`는 run을 멈추지 않습니다. `maxAttemptsPerTask`번의 시도에 모두 실패한 작업은 `FAILED`로 남고 run은 나머지 작업으로 계속되며(판정이 그 작업을 이유로 들므로 잘해야 `PARTIAL`. 보고 전에 `mis approve continue <id>`로 한 번 더 시도하게 할 수 있음), `maxRuntimeMinutes`를 넘기면 run이 기한을 스스로 연장하고 `mis status`(`Runtime extensions:`)와 보고서가 그 횟수를 보여 줍니다. 지속 루프의 `--max`는 여전히 루프를 끝냅니다. 사용자 단위 설정은 `mis config get|set`(`~/.make-it-ship/config.json`)으로 다룹니다. 여기에는 `questions`(위 참고)와 지속 루프의 `loop.max`(기본 20, 루프가 멈추기 전까지 받는 계속 횟수. 한 루프만 바꾸려면 `mis loop start --max N`), `loop.stallLimit`(기본 3, 진척 없는 계속이 이만큼 이어지면 루프가 일시 정지)도 있으며, 둘 다 양의 정수만 받습니다.

### 프로젝트 구조와 문서

`layout`은 선택 사항이며, 없으면 이 기능은 꺼져 있습니다. 있으면 파일이 정해진 폴더로 가고, 문서는 읽는 대상에 따라 나뉩니다.

```
.ai/              AI용, 영어, 짧은 사실
  index.md        언제 어느 파일을 읽을지(지도)
  product.md      목적, 사용자, 범위
  structure.md    폴더 규칙("layout"에서 생성되는 부분 포함)
  tech.md         스택과 명령
  conventions.md  스타일, 금지 사항
  decisions.md    결정 한 줄씩
  modules/        디렉터리별 문서
AGENTS.md         기준 규칙 + 지도(CLAUDE.md가 @AGENTS.md로 가져옴)
docs/             사람용, 언어마다 한 파일: guide/x.md + guide/x.ko.md
```

- `mis init`이 최상위 폴더를 보고 `layout`을 제안합니다(`mis init --write`로만 기록. `.make-it-ship.json`이 이미 있으면 `mis init --layout --write`가 `layout`만 추가하며, run 중이면 이 설정 변경에 `mis approve config`가 필요합니다). `layout.docs.languages`가 두 개 이상이면 사람용 문서를 덮는 glob(`docs/**`)을 계획에 쓸 수 없습니다. 문서와 번역을 하나씩 적으세요. 보고서는 이번 run에서 바뀐 사람용 문서 중 번역이 아직 없는 것을 6절에 적습니다(판정 규칙은 그대로).
- `mis layout`은 규칙 밖의 파일과 번역이 빠진 문서를 보여 줍니다. `mis layout write`는 없는 `.ai/` 뼈대만 만들고(덮어쓰지 않음), `.ai/structure.md`의 표시된 부분을 다시 만들며, AGENTS.md에 표시된 절과 CLAUDE.md에 `@AGENTS.md`를 씁니다(guard가 켜져 있으면 먼저 묻습니다). `.ai/` 파일은 필요할 때 읽고, import하지 않습니다.
- run의 계획 단계에서 `mis plan set`은 `paths` 밖의 파일이나 번역이 빠진 사람용 문서가 있는 계획을 거부하고, 위반마다 고치는 방법을 알려 줍니다. 구조를 바꾸는 것은 설정 변경입니다(`mis approve config`).

## 자주 묻는 질문

**oh-my-claudecode, superpowers, gstack, ponytail과 무엇이 다른가요?** 이 플러그인들의 작업 흐름을 하나로 흡수했고(`THIRD_PARTY_NOTICES.md`), 판정은 모델이 아니라 기록된 check 결과에서 나온다는 규칙을 더했습니다.

**제 코드를 어딘가로 보내나요?** 스스로 보내지는 않습니다. 회사가 허용한 서비스 밖으로 내용을 보내는 명령(다른 모델, 배포, 기본으로 꺼진 텔레메트리) 앞에서는 사용자가 대화에서 직접 요청하지 않았다면 에이전트가 먼저 묻고, guard가 켜져 있으면 guard도 묻습니다. 해당 스킬은 회사 정책상 금지될 수 있다고 안내합니다.

**테스트가 다 통과했는데 왜 `PARTIAL`인가요?** 다른 증거가 빠졌기 때문입니다. 리뷰가 없거나, 작업이 완료로 표시되지 않았거나, check가 `STALE`이 된 경우입니다. 보고서에 이유가 하나씩 나옵니다.

**headless(`claude -p`)로 돌릴 수 있나요?** 됩니다. 질문 설정과 guard가 꺼져 있으면(기본값) 그곳에서 띄울 Make It Ship의 질문이 없습니다. 에이전트가 기본값을 기록하고 `mis approve plan`도 묻지 않고 실행합니다. `claude -p`에서는 PermissionRequest 훅이 돌지 않아 아무것도 자동 허용되지 않으므로, run에 필요한 명령은 권한 설정(예: `--allowedTools`)으로 허용해야 합니다. 질문 설정이 켜져 있으면 계획 승인 질문은 그곳에서 띄울 수 없으므로 `mis start --unattended`(계획의 게이트를 통과하면 run이 계획 승인을 스스로 기록)를 쓰거나 질문 설정을 꺼 두세요. guard가 켜져 있으면 `--unattended`의 질문 하나를 포함해 어떤 확인 창도 그곳에서 띄울 수 없어서 승인이 필요한 단계에서 멈추므로, 대화형 세션에서 `/make-it-ship:resume`으로 이어 가세요. 승인한 뒤에는 아무것도 기다리지 않습니다. 재시도 한도에 닿은 작업은 실패로 남고 run은 계속되며, 실행 시간 한도는 스스로 연장되고, 에이전트가 그곳에서는 물을 수 없으므로 push, 배포, 외부 전송은 프롬프트가 요청했을 때만 합니다. 예외는 고친 계획 하나뿐이며 이 계획은 승인 단계로 한 번 돌아갑니다. 무인 실행은 그 승인을 스스로 기록하지 않으므로, 질문 설정이나 guard가 켜져 있으면 그곳에서도 멈춥니다.

## 문제 해결

- **업데이트했는데 새 버전이 안 보임:** `plugin update` 전에 `marketplace update`를 실행하고 재시작하세요. 릴리스에서 `version`이 올라갔는지도 확인하세요.
- **MCP 도구가 안 보임:** `--strict-mcp-config`로 실행하면 Claude Code가 플러그인의 MCP 서버를 불러오지 않습니다.
- **`mis review add`가 거부됨:** 리뷰에는 `BLOCKING: <숫자>` 줄이 정확히 하나 있어야 합니다.
- **제거 후 파일이 남음:** `~/.claude/plugins/cache/make-it-ship`를 지우세요. 플러그인의 사용자 상태는 `mis uninstall --yes`가 지웁니다.
- **그 밖의 문제:** `mis doctor`(또는 `mis doctor --fix`, `mis doctor session`).

## 문서, 개발, 한계

- **문서:** [docs/reference.ko.md](docs/reference.ko.md)(기능 상세), [CHANGELOG.md](CHANGELOG.md)(버전별 변경 내용), [docs/manual-checks.ko.md](docs/manual-checks.ko.md)(사람만 확인할 수 있는 항목: 확인 창, 화면의 상태 표시줄, 설치와 업데이트, 실기기, 다른 모델).
- **개발:**
  ```sh
  npm test                                         # node:test, 의존성 없음
  claude plugin validate .claude-plugin/plugin.json
  claude plugin validate .                         # 마켓플레이스 매니페스트
  node scripts/mis.mjs capabilities --write        # 명령, 스킬, 에이전트, MCP 도구, 훅을 추가한 뒤
  ```
  릴리스할 때는 `.claude-plugin/plugin.json`과 `package.json`의 `version`, `README.md`와 `README.ko.md` 7번째 줄의 버전 배지를 올리고, `CHANGELOG.md`에 항목을 추가하고, 바뀐 부분에 해당하는 [수동 확인](docs/manual-checks.ko.md)을 한 뒤, 릴리스 커밋에 `v<버전>` 태그를 찍으세요. 실패하는 테스트를 먼저 쓰고, 통과시키려고 테스트를 약화·건너뛰기·삭제하지 말고, 실제로 실행한 검증만 기록하세요. 런타임 코드는 npm 의존성이 없습니다. 마켓플레이스 설치는 `npm install`을 실행하지 않기 때문입니다.
- **한계:** guard의 막는 규칙과 질문은 부주의한 실수를 막을 뿐, 일부러 꾸민 명령(guard를 빠져나가도록 만든 명령)까지 막지는 못합니다. 그런 보호는 Claude Code의 권한 설정과 샌드박스에 맡기세요. 플러그인은 토큰 사용량을 읽을 수 없어서 토큰 예산은 지원하지 않고, 대신 재시도 횟수를 제한합니다(상한에 닿은 작업은 실패로 남고 run은 계속됨). 실행 시간 한도를 넘긴 run은 스스로 연장합니다. 자리를 비운 동안 확인 없이 돌릴 run이면 무인 실행(`mis start --unattended`)을 요청하세요. 그러면 계획의 게이트를 통과했을 때 계획 승인을 묻지 않고 기록합니다. guard가 켜져 있으면 무엇을 미리 승인하는지 한 번 묻고, push, 설치와 그 밖의 모든 guard 질문은 여전히 물으며, headless 실행은 승인 단계에서 멈추고 이 질문에도 그곳에서는 답할 수 없습니다. guard가 꺼져 있으면 Claude Code 자체 권한 확인 창만 뜨고(플러그인은 `--unattended`를 스스로 허용하지 않음) 그 뒤 계획 승인을 스스로 기록하며, 무인 실행이 더해 주는 것은 질문 설정이 켜져 있을 때의 이 기록입니다. 질문 설정이 꺼져 있으면 사용자가 있는 run의 계획 승인도 묻지 않기 때문입니다. 어느 쪽이든 에이전트는 기기 밖으로 나가는 일과 되돌리기 어려운 일 앞에서는, 사용자가 대화에서 그 일을 직접 요청하지 않았다면 여전히 묻습니다.
- **라이선스:** MIT이며 `LICENSE`에 있습니다. 함께 들어 있는 외부 작업은 각자의 라이선스를 따르며 `THIRD_PARTY_NOTICES.md`에 있습니다.
