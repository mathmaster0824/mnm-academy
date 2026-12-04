# 세로형 책갈피 운영 반영 준비

운영 앱의 기준 리비전은 `eec037de8d4f1c14dc495bd3444a0cf441314d76`이다. 이 후보는 해당 리비전에 책갈피 화면과 교재 배정 연결을 적용한다. 이미 저장된 진도와 책갈피는 기존 Firestore 문서와 ID를 그대로 사용한다. 적용은 정적 웹 앱 배포 범위다.

## 운영 배포 전 확인

1. [운영 수학훈련소](https://mathmaster0824.github.io/mnm-academy/)의 원장 메뉴에서 **설정·관리 → 데이터 백업 → 1. 백업 준비하기 → 2. 파일로 저장하기**를 사용한다. 준비 화면에 읽지 못한 항목이 없는지 확인하고 태블릿 다운로드 폴더의 JSON을 원장 전용 위치에 보관한다. 날짜와 문서 수를 기록한다. 파일에는 학생 기록이 포함된다.
2. 백업에서 `practiceProgress`, `meta.settings.bookTrackerV1`과 기존 책갈피가 참조하는 `meta.bookmark_…` 문서를 확인한다. 이 메뉴가 저장하는 것은 화면에 정의된 Firestore 컬렉션의 JSON이며 R2에 저장된 파일의 원본은 기존 비공개 버킷에서 관리한다. 이번 정적 배포에서 해당 버킷은 변경 대상이 아니다.
3. 실제 배포 직전에 후보 브랜치의 기반과 최신 운영 브랜치·Pages 버전을 대조한다. 승인된 소분 내보내기 파일을 원장 전용 위치에서 준비한다. 중1-1 인수 자료는 확정된 학습 영역 28개다.
4. 원장의 최종 승인 후 후보를 운영 웹에 배포한다. 완북공작소에서 검수 페이지의 **승인 영역 JSON 내보내기**로 받은 파일을 불러온다. 가져오기 화면에서 과정 수와 승인 영역 수를 확인한 후 적용한다. 이미 진행 중인 교재의 생성은 이 과정에서 실행되지 않는다.
5. 배포 후 원장 계정으로 출력 보관함의 **인쇄할 반**, **인쇄할 학생**, **표시된 책갈피 전체 선택**을 확인한다. 기존 진행 교재를 생성할 경우 승인된 과정의 필요한 항목만 선택한다. 인쇄 화면에서 실제 크기 100%를 사용한다.

## 되돌리기

직전 운영 리비전으로 정적 웹 앱을 되돌릴 수 있다. 새로 저장된 학생 진도와 책갈피는 운영 DB에 보존한다. 이전 앱은 승인판 참조를 사용하는 새 책갈피를 출력하지 못할 수 있으므로, 중단 시 기존 앱에서 새 책갈피를 일괄 생성하거나 데이터 복원을 실행하기 전에 승인판과 책갈피 보존 상태를 확인한다. 운영 JSON 복원은 별도의 사고 복구 작업으로 취급한다.

## 재현 테스트

```sh
MNM_BOOKMARK_APPROVED_FIXTURE=/path/to/approved-export.json node tests/bookmark-print-browser.cjs
MNM_BOOKMARK_APPROVED_FIXTURE=/path/to/approved-export.json node tests/bookmark-production-emulator.cjs
```

두 번째 테스트는 `127.0.0.1:18182`의 Firestore Emulator, 프로젝트 `demo-mnm-bookmark-release` 및 `demo-mnm-bookmark-restore`, Playwright, Firebase JS SDK와 `@firebase/rules-unit-testing`을 사용한다. 앱 배정 함수·인쇄 UI로 책갈피를 검증하고, 기존 JSON 내보내기 결과의 책갈피·진도 문서를 다른 데모 프로젝트로 복원하여 ID와 연결을 대조한다. 학생은 합성 자료를 사용한다.

2026-12-04 기준 책갈피 통합 검증 10건과 A4 인쇄 4건이 통과했다. 기존 회귀 테스트 53건 중 51건이 통과했다. `key-problem-mark.test.js`의 체크박스 탐색 오류와 `weekend-study-review.test.js`의 조회 단언 실패는 동일한 테스트 환경에서 수정 전 운영 리비전에서도 재현됐다.
