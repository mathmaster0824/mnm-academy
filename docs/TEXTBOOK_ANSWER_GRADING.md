# 교재 문항 채점과 이력

학생 제출에는 배정 ID와 학생 자신의 답안만 기록한다. 기존 Firebase Functions의 `gradeAnswerSubmission` 트리거가 배정 및 `problemKeys`를 읽고 원장이 확인한 `director-confirmed-v1` 키로 최초 채점을 기록한다. 미확정 정답, 정답 미등록, 서술형은 확인 대기로 표시한다. 숫자·선택 번호·마이너스 기호·한글 선택지 자모는 정규화하고 지수 등 수학 표기는 구분한다. 표현이 다른 수식의 동치 판정은 원장 확인 대상이다.

학생에게는 자기 제출의 문항별 O/X·확인중 상태를 전달한다. 채점 점수와 최초 채점·수동 채점·재채점 이력은 `answerSubmissions/{id}/gradingEvents`에 원장 전용으로 저장한다. 동일한 최초 이벤트의 재실행은 기록을 중복 생성하지 않는다. 기존 수동 점수 입력을 계속 사용할 수 있다. 새 채점 스키마는 새 제출에만 사용한다.

기존 테스트 배정의 문제 목록에 정답이 들어 있는 경우 학생 조회에서 제외한다. 원장 화면의 **정답 비공개로 옮기기**로 같은 배정·제출 ID를 유지하며 키만 옮길 수 있다. 이전 키에 자동 검증 표시는 추가하지 않는다. 승인된 기존 문항, 풀이, 질문게시판의 ID는 그대로 사용한다.

원본 등록 전용 배포에 이 채점 트리거는 필요하지 않다. 채점 기능을 시험할 때는 별도 Firebase 프리뷰에서 Firestore 규칙과 인덱스, `gradeAnswerSubmission`만 지정해 반영한 뒤 새 학생 답지 화면을 검증한다. 승인 없이 운영 규칙이나 기존 배정을 변경하지 않는다. Cloud Functions 이벤트 전달과 실제 배포 환경의 인덱스가 준비된 상태는 프리뷰에서 확인한다.

`MNM_GRADING_TEST=1`로 서재 통합 테스트를 실행하면 로컬 Firestore 규칙에서 학생 권한을, 로컬 트랜잭션에서 채점 로직과 이력 중복 방지를 확인한다.

## 반별 원장 검사

**반 관리 → 답지 제출 · 원장 확인**에서 제출별 최초 채점과 종이 풀이 이력을 연다. 원장이 풀이나 미검증 문항을 직접 확인해 점수를 입력할 수 있다. 이후 **오답 재채점·서술과정 검사 → 새 검사 시작**으로 아직 ×인 문항의 종이 풀이를 확인한다. 종이 풀이의 결과는 최초 답안과 최초 채점을 보존한 채 검사별로 쌓인다. ○로 해결된 문항은 다음 검사에서 제외된다. 별도로 배정하는 2회독 학습지와 구분된다.

정답 문항의 검수 표본 수를 입력하면 무작위로 선택한 문항이 원장 전용으로 저장된다. 기존 숙제 사진을 열어 표본 문항별로 상·중·하와 선택 사유를 기록할 수 있다. 입력하지 않은 문항의 서술과정은 미검사로 남는다. 사진·숙제 인증·경고·진도는 수정하지 않는다. AI 사전 판독과 경고 자동 처리는 호출하지 않는다. 원장은 **문제저장소 → 정답 검증**에서 저장된 정답을 원본과 대조하여 표시할 수 있다.

기존 JSON 백업에는 실제로 사용된 채점 이력과 비공개 세트 키의 전체 문서 경로가 함께 포함된다. 운영 백업에서 기존 `assignments`와 `answerSubmissions`가 있는지 확인하고, 예전 테스트 세트가 있을 경우 기존 ID를 유지하는 전환을 검토한다.

## 배포 범위

운영 Firebase 프로젝트는 `math-master-6a888`이다. GitHub Pages와 Cloudflare Worker 배포 권한은 Firestore와 Firebase Functions 배포 권한을 대신하지 않는다. 기존 테스트 OIDC는 `mnm-textbook-test` 전용이다. 운영에서는 승인된 Firebase 배포 계정으로 인증하고 Node.js 22 런타임 및 기존 결제·API 상태를 확인한 뒤 다음 세 대상을 제한적으로 배포한다.

1. `firebase deploy --only firestore:indexes --project math-master-6a888 --non-interactive`로 학생별 안전한 답지 조회 인덱스를 준비한다. 기존 인덱스 삭제 요청이 있으면 중단한다.
2. `firebase deploy --only functions:gradeAnswerSubmission --project math-master-6a888 --non-interactive`로 채점 트리거만 배포한다. 월말 예약 함수는 이 변경 범위에서 배포하지 않는다.
3. 테스트 환경에서 동일한 규칙과 함수의 이벤트 전달, 학생과 원장 권한, 최초 답안 및 재채점 기록을 검증한다. 운영 인덱스 준비와 함수 상태를 확인한 뒤 `firebase deploy --only firestore:rules --project math-master-6a888 --non-interactive`와 GitHub Pages 반영을 이어서 진행한다. 기존 운영 학생에 대한 임의 제출을 만들지 않는다.

새 코드의 로컬 검증은 `npx firebase emulators:exec --only firestore --project demo-mnm-answer-grading 'node tests/answer-grading-emulator.cjs'`로 실행한다. 이 검사는 Chromium의 원장 화면과 규칙, 채점 코어 트랜잭션을 실행한다. 실제 Functions 이벤트 수신과 배포 권한은 클라우드 환경에서 확인한다.
