# Make It Ship 결과 보고서 — {{runId}}

> **판정: {{verdict}}** — {{readiness}}
> 판정은 `mis verdict`가 규칙으로 계산했다. 모델이 정한 값이 아니다.
> 코드 상태(tree): `{{treeHash}}` · 모드: {{mode}} · 생성: {{generatedAt}}

## 1. 목표와 달성 여부
{{goal}}

## 2. 작업 상태 (모델 판단)
{{tasks}}

## 3. 변경한 기능과 주요 파일
{{changes}}

## 4. 수행한 검증과 실제 결과 (기계 검증)
{{checks}}

## 5. 리뷰 (모델 판단)
{{reviews}}

## 6. 검증하지 못한 영역과 이유
{{unverified}}

## 7. 코드 변경 이후 무효가 된 검증
{{stale}}

## 8. 사용자 결정·배포 전 주의사항
{{decisions}}

## 9. 실행·확인 방법
{{howto}}

## 10. 의도적 지름길 (shortcut)
코드의 `shortcut: <한계>, <업그레이드 시점>` 주석 목록이다. 트리거가 없는 항목은 방치될 위험이 있다.

{{shortcuts}}

## 정직성 표기
- **기계 검증**: 4절의 check 결과. `mis check`가 명령을 직접 실행하고 exit code를 기록했다.
- **모델 판단**: 2절 작업 완료 여부, 5절 리뷰, 수용 기준 충족 여부. 모델이 작성했으며 기계로 확인되지 않았다.
- **미지원**: 토큰 예산 — 플러그인은 토큰 사용량을 얻을 수 없다. 대신 재시도 상한을 강제한다: 상한에 닿은 작업은 실패(FAILED)로 남고 run은 나머지 작업으로 계속되며, 보고 전에 `mis approve continue <id>`로 한 번 더 시도할 수 있다. 실행 시간 상한은 넘기면 run이 스스로 연장하고 8절에 그 횟수를 적는다.
- **가드 상태**: 8절의 가드·질문 설정 상태는 `mis report`가, 가드가 꺼진 상태에서 기록된 승인은 `mis approve`가 실행될 때 자기 환경(`MIS_STATE_HOME`)에서 읽은 설정이고 확인 창을 띄우는 가드 훅은 명령이 실행되기 전에 Claude Code의 환경에서 따로 읽으므로, 명령 앞에 붙인 환경 변수나 같은 명령 안에서 먼저 바꾼 설정(가드가 꺼진 상태의 `mis setup guard on && mis approve plan` 등)으로 둘이 달라질 수 있다. 질문 설정(`questions`, 기본값은 꺼짐)이 켜져 있으면 가드가 꺼져 있어도 `mis approve plan`을 묻는데, 이 확인이 받아들인 한계는 다음과 같다: 훅의 시간 제한, 저장소 밖에서 시작한 세션의 `cd <저장소> && mis approve plan`(훅은 진행 중인 run을 보지 못한다), 한 명령으로 쓴 `mis start … && mis approve plan`(훅은 run이 생기기 전에 본다), 승인과 같은 명령 안의 설정 변경이나 `MIS_STATE_HOME`·`HOME` 접두사(훅과 `mis`는 각자의 환경에서 읽는다), `~/.make-it-ship/config.json`을 직접 고치는 것과 run 밖에서 질문 설정을 끄는 것(둘 다 가드가 켜져 있을 때만 묻는다), 계획 승인을 미리 승인하는 `mis start --unattended`(전과 같다), 가드가 따라가지 못하는 래퍼 명령(`npx`, `find -exec`, `watch`, `script` 등, 가드가 켜져 있어도 묻지 않는다), Bash가 아닌 도구가 띄운 프로그램(플러그인의 `python_repl` 등), 훅이 돌지 않는 호스트(Codex 어댑터, `disableAllHooks`; 이때 `mis approve plan`은 물은 것으로 기록된다).
