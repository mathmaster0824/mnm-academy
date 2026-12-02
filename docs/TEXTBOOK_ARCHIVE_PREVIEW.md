# 교재 원본 등록 프리뷰

## 확인한 기존 환경

| 구성 | 확인 결과 |
| --- | --- |
| Firebase | 운영 앱과 `.firebaserc`의 프로젝트는 `math-master-6a888`이다. 앱, Firestore 규칙, Worker에서 원장 Firebase UID를 확인한다. |
| Cloudflare | 운영 Worker `/health`가 HTTP 200을 반환했다. 응답에 운영 Firebase 프로젝트, `R2` 및 `PHOTOS` 바인딩, 인증 필요, PDF 백그라운드 스케줄러 준비가 표시됐다. 소스의 버킷명은 `mnm-private-photos`이며 실제 바인딩 대상 이름과 공개 설정은 대시보드에서 확인해야 한다. |
| 분류체계 검수 | 기존 `mnm-preview`는 분류체계 검수 화면이고 검수·복구 상태를 기존 주소의 브라우저 `localStorage`에 저장한다. 페이지, 검수 기록, 저장 키 및 기존 GitHub 저장소를 유지한다. 교재 원본 프리뷰는 별도의 주소를 사용한다. |
| 일품 중2-2 (22개정) | 사용자 보고 기준 132쪽 중 131쪽 처리·756문항 추출이다. 이 수치로 R2 원본 보관이나 파일 무결성을 판정할 수 없다. 운영 PDF 작업·문항·원본에는 접근하거나 변경하지 않았다. |

공개 읽기 확인 주소는 [운영 Worker 상태](https://mnm-photo-api.jihagondu.workers.dev/health)와 [분류체계 검수](https://mathmaster0824.github.io/mnm-preview/)다.

## 프리뷰 구성과 승인 범위

기존 Cloudflare 계정 안에서 전용 테스트 Worker가 정적 앱과 원본 보관 API를 같은 주소에서 제공한다. 테스트 R2 바인딩 `TEXTBOOK_BUCKET`에는 별도의 비공개 테스트 버킷을 연결한다. Firebase는 테스트 프로젝트의 Authentication과 기본 Firestore를 사용하고, 그 프로젝트의 원장 UID를 앱·규칙·Worker에 일치시킨다. 기존 Firebase Hosting 프로젝트에 프리뷰 채널만 추가하면 같은 Firebase 리소스를 사용하므로 프로젝트 수준에서 분리한다. [Firebase Hosting 프리뷰 채널](https://firebase.google.com/docs/hosting/test-preview-deploy) · [Workers 정적 자산](https://developers.cloudflare.com/workers/static-assets/)

원장이 준비한 테스트 Firebase 프로젝트는 `mnm-textbook-test`이며 Firestore 데이터베이스는 `(default)`다. Worker 이름은 `mnm-textbook-test-api`, R2 버킷 이름은 `mnm-textbook-test`, 바인딩은 `TEXTBOOK_BUCKET`이다. [테스트 Worker](https://mnm-textbook-test-api.jihagondu.workers.dev/) · [테스트 Firebase 설정](https://console.firebase.google.com/project/mnm-textbook-test/settings/general)

프리뷰 후보 `c8112b7`에서 교재 서재와 원본 보관 경로를 재사용한다. Worker의 API는 교재별 문제 PDF·정답 PDF·교사용 PDF 및 표지를 보관한다. 분석 경로는 차단하며, AI 바인딩과 예약 실행을 구성하지 않는다. 학생·교재·원본은 합성 자료로 시작한다. 운영 DB 복제는 필요하지 않다. 테스트 Worker에는 운영 도메인을 연결하지 않는다.

Firestore Spark와 기존 Cloudflare 계정의 Workers Free·R2 Standard 한도를 확인한 후 진행한다. R2 Standard의 월간 무료 제공량은 10 GB-month, Class A 100만 건, Class B 1,000만 건이며 현재 계정의 사용량과 합산한다. 대용량 PDF로 Workers 처리 한도도 확인한다. R2 최초 활성화, 결제 프로필 변경, 유료 플랜 전환이 필요하면 비용을 확인하고 승인을 받는다. [Firebase 요금제](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans) · [R2 요금](https://developers.cloudflare.com/r2/pricing/) · [Workers 한도](https://developers.cloudflare.com/workers/platform/limits/)

## 원장 권한이 필요한 초기 설정

안드로이드 태블릿에서 진행할 때는 [GitHub Actions 및 OIDC 설정](TEXTBOOK_TEST_GITHUB_ACTIONS.md)을 사용한다. 아래 표는 현재 Codex 세션에 직접 배포용 인증을 연결할 수 있는 경우의 절차다.

현재 테스트 프로젝트, Worker와 버킷은 준비돼 있다. 아래 권한과 로그인만 보안 연결로 제공한다. Firebase Web 앱 설정과 원장 UID는 연결된 Firebase CLI와 테스트 원장 로그인으로 가져온다.

| 연결 | 소유자가 제공할 항목 |
| --- | --- |
| Firebase 테스트 배포 | [테스트 프로젝트의 Google Cloud IAM](https://console.cloud.google.com/iam-admin/iam?project=mnm-textbook-test)에서 배포용 ID에 **Firebase Develop Admin**을 부여하고 현재 실행 환경에 연결한다. 기존 서비스 계정 및 키 없는 연결을 우선한다. 파일 기반 인증이 필요한 경우 [테스트 프로젝트 서비스 계정](https://console.cloud.google.com/iam-admin/serviceaccounts?project=mnm-textbook-test)에서 테스트 전용 계정 → **키 → 키 추가 → 새 키 만들기 → JSON**으로 생성한다. JSON은 보안 변수 `MNM_FIREBASE_SERVICE_ACCOUNT_JSON`으로만 연결한다. |
| Cloudflare 테스트 배포 | [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) → **Create Token → Create Custom Token**에서 **Account → Workers Scripts → Edit**, **Account → Workers R2 Storage → Read**를 추가하고 **Account Resources**에는 테스트 Worker가 있는 계정을 지정한다. `CLOUDFLARE_API_TOKEN`으로 연결한다. **Workers & Pages → Overview**에 표시되는 Account ID는 `CLOUDFLARE_ACCOUNT_ID`로 연결할 수 있다. Worker 수정 권한은 계정 단위로 발급되며 실제 작업 대상은 `mnm-textbook-test-api`로 고정한다. |
| 테스트 계정 로그인 | 원장 로그인은 `MNM_TEST_DIRECTOR_EMAIL`, `MNM_TEST_DIRECTOR_PASSWORD`로 연결한다. 이미 앱에서 사용하는 학생 코드와 PIN은 `MNM_TEST_STUDENT_CODE`, `MNM_TEST_STUDENT_PIN`으로 연결한다. 앱용 학생이 아직 없으면 원장 로그인 후 테스트 교재 서재와 같은 Firebase 프로젝트에서 합성 학생을 만든다. |

Codex의 실행 환경 설정에서 시크릿을 추가한다. 비밀번호, 토큰, 서비스 계정 키는 채팅이나 저장소에 입력하지 않는다. [Firebase 역할](https://firebase.google.com/docs/projects/iam/roles-predefined-category) · [Cloudflare 토큰 만들기](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) · [Cloudflare Account ID 찾기](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)

전용 자원이 아직 없는 새 환경에서는 아래 초기 설정을 사용한다.

1. **Firebase** — [Firebase Console](https://console.firebase.google.com/) → **프로젝트 추가** → 테스트 프로젝트 생성. 테스트 프로젝트에서 **빌드 → Authentication → 시작하기 → 로그인 방법**으로 이동하여 **이메일/비밀번호**와 **익명**을 활성화한다. **사용자 → 사용자 추가**에서 테스트 원장 계정을 만들고 UID를 확인한다. **빌드 → Firestore Database → 데이터베이스 만들기**에서 기본 데이터베이스를 프로덕션 모드로 생성한다. 톱니바퀴 → **프로젝트 설정 → 일반 → 내 앱 → 웹(`</>`)**에서 웹 앱을 등록하고 `firebaseConfig`를 확인한다. 계정을 연결할 수 없고 공동작업자에 프로젝트 권한을 줄 수 있다면 **프로젝트 설정 → 사용자 및 권한 → 구성원 추가**에서 해당 테스트 프로젝트에만 권한을 부여한다. [Firebase 프로젝트 설정](https://firebase.google.com/docs/web/setup) · [Firebase 프로젝트 접근](https://firebase.google.com/docs/projects/iam/overview)
2. **Cloudflare** — [Cloudflare Dashboard](https://dash.cloudflare.com/) → 기존 계정 선택 → **R2 Object Storage → Overview → Create bucket**에서 테스트 전용 이름으로 Standard 버킷을 만든다. 해당 버킷 → **Settings**에서 **Public Development URL**이 꺼져 있고 **Custom Domains**에 연결이 없는지 확인한다. 기존 계정에 R2가 이미 활성화돼 있을 때 이 절차를 진행한다. **Workers & Pages**에서 전용 Worker 이름을 확인한다. Worker 생성과 코드 배포는 전용 테스트 자원 접근이 연결되면 CLI로 진행할 수 있다. [R2 버킷 공개 설정](https://developers.cloudflare.com/r2/buckets/public-buckets/)

원장 로그인은 브라우저에서 최초 한 번 입력할 수 있다. 권한 테스트에 실학생 계정은 필요하지 않다.

## 패키지 생성과 테스트 환경 반영

Firebase CLI 인증과 테스트 원장 로그인이 연결되면 다음 명령으로 Web 설정과 원장 UID를 조회하고 패키지를 생성한다. 기존에 앱이 하나면 재사용하고, 별도 앱이 필요하면 `Mnm Textbook Test`를 등록한다. 원장 로그인 비밀번호와 인증 토큰은 패키지에 저장하지 않는다.

```bash
NODE_USE_ENV_PROXY=1 node scripts/prepare-textbook-test.mjs /tmp/mnm-textbook-test-build --create-web-app
```

스크립트는 연결된 Firebase 인증이나 보안 변수 `MNM_FIREBASE_SERVICE_ACCOUNT_JSON`을 사용한다. 후자의 경우 테스트 프로젝트 서비스 계정만 허용하며 CLI 인증 파일은 임시 디렉터리에 생성하고 작업 종료 시 제거한다. Firestore 규칙 게시에도 동일한 테스트 프로젝트 인증을 사용한다.

수동 패키징이 필요한 경우 `/tmp` 등 작업 트리 밖에 아래 형식의 JSON을 저장한다. 예시 값을 실제 테스트 자원으로 바꾼다.

```json
{
  "firebase": {
    "apiKey": "테스트 Firebase Web 앱 API 키",
    "authDomain": "mnm-textbook-test.firebaseapp.com",
    "projectId": "mnm-textbook-test",
    "appId": "테스트 Firebase Web 앱 ID"
  },
  "directorUid": "테스트 원장 UID",
  "workerName": "mnm-textbook-test-api",
  "bucketName": "mnm-textbook-test"
}
```

```bash
node scripts/build-textbook-preview.mjs /tmp/mnm-textbook-test.json /tmp/mnm-textbook-test-build
```

패키지는 새 디렉터리에만 생성된다. 생성 스크립트는 운영 Firebase 값이나 Worker·버킷 이름을 거부하고, 규칙과 Worker의 테스트 프로젝트를 고정한다. R2 바인딩에 실제 어떤 버킷이 붙었는지는 Cloudflare 대시보드에서도 확인한다. 테스트 프로젝트의 규칙 게시 권한과 테스트 Worker 수정 권한을 연결한 뒤 아래 명령을 실행한다.

```bash
npx wrangler r2 bucket dev-url get mnm-textbook-test
npx wrangler r2 bucket domain list mnm-textbook-test
firebase deploy --only firestore:rules --project mnm-textbook-test --config /tmp/mnm-textbook-test-build/firebase/firebase.json
npx wrangler deploy --dry-run --config /tmp/mnm-textbook-test-build/wrangler.json
npx wrangler deploy --config /tmp/mnm-textbook-test-build/wrangler.json
```

로컬에서는 `demo-mnm-textbooks` 프로젝트 ID와 합성 Firebase Web 설정으로 패키지를 생성하고 `MNM_ARCHIVE_ONLY_TEST=1 MNM_TEXTBOOK_PREVIEW_DIR=<패키지 경로> node tests/textbook-shelf-emulator.js`를 실행한다. 테스트는 Chromium, Firestore Emulator, Miniflare 및 기존 PDF.js 테스트 의존성을 사용한다. `MNM_ARCHIVE_REAL_PDF`로 작업 트리 밖의 승인된 실제 PDF를 지정할 수 있다. 에뮬레이터 결과는 클라우드 설정과 분리해 기록한다.

실제 프리뷰는 `node tests/textbook-preview-live.js --probe`로 읽기 전용 브라우저 확인을 할 수 있다. 인증 포함 인수 검사에는 `MNM_TEST_DIRECTOR_EMAIL`, `MNM_TEST_DIRECTOR_PASSWORD`, `MNM_TEST_STUDENT_CODE`, `MNM_TEST_STUDENT_PIN`을 시크릿으로 연결한 후 `node tests/textbook-preview-live.js`를 실행한다. 학생 코드는 Firebase Authentication 계정과 별도로 앱에서 사용하는 코드와 PIN이다. 이 테스트는 지정된 테스트 Worker에만 합성 교재와 PDF를 등록한다.

## 실제 프리뷰 인수 항목

1. 테스트 Worker의 `/health`에서 테스트 Firebase 프로젝트, `textbookArchiveOnly=true`, `ai=false`를 확인한다. 대시보드의 **Workers & Pages → 테스트 Worker → Bindings**에서 `TEXTBOOK_BUCKET`이 `mnm-textbook-test` 버킷을 가리키는지 확인한다.
2. 테스트 원장으로 로그인하고 교재 1권을 등록한다. 학생용 문제 PDF를 먼저 저장하고 정답·해설지와 교사용 PDF를 별도로 추가한다. 중복 파일명 변경, 교재 내 문제·정답 간 중복, 원본 업로드 도중 재시도, 대용량 조각 업로드를 확인한다.
3. 브라우저를 종료한 뒤 재로그인해 교재와 동일한 원본 작업 ID가 보이는지 확인한다. 파일별 원본과 다운로드본의 전체 크기 및 SHA-256을 비교한다. 교사용 원본에 `Cache-Control: private, no-store`가 적용되는지 확인한다.
4. 로그아웃 세션은 Worker 원본 요청에서 401, 테스트 학생 세션은 403을 받아야 한다. Firestore 교재 및 정답 문서 읽기도 차단되는지 확인한다. 테스트 R2 버킷에서 해당 테스트 객체는 존재하고, 공개 개발 URL·사용자 지정 도메인은 연결돼 있지 않으며, 객체는 인증되지 않은 요청으로 내려받을 수 없어야 한다.
5. 합성 기존 문항 ID·자필 풀이 연결·학생 기록이 유지되는지 비교한다. 분류체계 검수는 기존 주소에서 계속 열리는지 읽기 전용으로 확인한다. 테스트와 운영 양쪽에서 실제 기존 자료를 변경하지 않는다.

## 교재 분류와 책갈피 연동

교재 서재에서 교재를 선택하고 **분류·소분**을 연다. 문제 PDF를 고른 뒤 **페이지 구조에서 초안 만들기**를 누르면 단원·소단원이 이미 입력된 연속 페이지를 묶는다. PASS 페이지는 집계에서 제외한다. 원장은 단원·개념, TYPE ID와 이름, 쉼표로 구분한 SKILL ID, PDF 쪽과 인쇄 쪽을 입력할 수 있다. 생성된 초안은 원장이 확인하고 저장한다.

분류는 `textbooks/{textbookId}/catalog/outline`에 원본 출처와 개정 번호를 포함해 원장 전용으로 저장한다. 교재 ID, 문제 ID와 기존 페이지 문서는 각자 원래 위치를 유지한다. 교재 분류는 문제의 정답 검증과 독립적으로 관리한다.

교재 정보에서 기존 과정을 연결한 뒤 **소분 검수 완료 → 분류 저장 → 책갈피 교재에 연결**을 수행한다. 배정 화면에서 사용하던 교재명을 그대로 선택한다. 저장된 소분은 이후 새로 배정하는 교재의 책갈피에 반영된다. 기존 원장 설정과 발행한 책갈피는 보존된다. 교재 소분을 수정하면 새 배정에 반영할 개정을 다시 연결한다.

## 이미 첨부한 PDF 이전

Codex Cloud에서 이번 대화의 첨부 파일을 읽을 수 있으면 사용자가 파일을 다시 전송할 필요가 없다. 테스트 교재를 서재에 등록하고 원장 로그인이 준비되면 아래 명령으로 지정한 첨부를 기존 서재 업로드 기능에 전달한다. `problems`는 문제 PDF, `teacher`는 교사용, `answers`는 정답지에 사용한다.

```bash
node scripts/transfer-textbook-attachment.js problems '/workspace/.codex-attachments/…/원본.pdf' '등록된 테스트 교재명'
```

명령은 테스트 Worker의 보관 모드와 인증이 적용된 뒤에 실행한다. 대상은 지정 테스트 주소로 고정되며, 업로드 뒤 기존 비공개 다운로드 버튼으로 파일을 다시 받고 크기와 전체 SHA-256을 비교한다. 원본은 GitHub Actions 입력이나 커밋에 포함하지 않는다. 첨부 파일에 연결할 수 있는 기간과 범위는 현재 Codex 실행 환경에 따른다.

## 확인 기록

2026-11-30 기준 운영 공개 상태와 분류체계 페이지의 공개 소스를 확인했다. Chromium·Firestore Emulator·Miniflare에서 합성 PDF 검사 20건과 실제 본질잡다 교사용 PDF를 포함한 검사 20건을 각각 통과했다. 기존 개발 브랜치의 합성 자료 통합 회귀 검사 55건도 통과했다. Wrangler 4.169.1의 `deploy --dry-run`은 테스트 바인딩과 정적 자산을 확인했다. 실제 테스트 계정의 인증과 R2 대시보드 접근은 연결 대기다. 프리뷰에서 원본 보관·재다운로드·권한·비공개 설정을 확인한 뒤 운영 적용 범위를 보고하고 별도 승인을 받는다.

테스트 자원 제공 후 실제 Worker 주소를 공유 Chrome에서 열어 `environment=test`, `r2Binding=true`, `status=ready`를 확인했다. HTTP `/health`와 `/pdf-imports`는 모두 같은 준비 상태 JSON과 200을 반환했다. 기존 앱이 올라가면 `/`는 교재 서재가 있는 HTML을 제공하고 비로그인 `/pdf-imports`는 401을 반환해야 한다. `TEXTBOOK_BUCKET → mnm-textbook-test` 모의 배포와 바인딩 변경 후 로컬 통합 검사 20건이 통과했다.

2026-12-01 재확인에서 공개 Worker 세 경로는 같은 준비 상태 JSON을 유지했다. 인증 바인딩은 비어 있었다. CLI와 테스트 원장 로그인으로 Web 설정 및 원장 UID를 가져오는 패키지 준비 절차를 추가했다. 모의 인증으로 기존 앱 재사용, 신규 앱 선택, 프로젝트 불일치 거부 및 비밀값 제외를 확인했고 Wrangler 모의 배포도 재검증했다. 실제 검사 전 테스트 자원 인증과 앱 로그인을 연결한다.

2026-12-02에는 보호 규칙이 적용된 GitHub 테스트 환경에서 첫 클라우드 실행을 시작했다. 검증 작업이 통과했고 실제 배포 작업은 환경 승인 대기 상태를 확인했다. 최신 로컬 브라우저 테스트는 두 실제 첨부 원본에 대해 에뮬레이터 보관·다운로드 무결성을 확인했다. 개념CODI 분리 검사는 14쪽의 54문항을 대조했다. 교재 분류·책갈피 시험에는 합성 단원·TYPE·SKILL을 사용했다. [실제 테스트 배포 실행](https://github.com/mathmaster0824/mnm-academy/actions/runs/46780414591)

2026-12-02 [3차 배포 실행](https://github.com/mathmaster0824/mnm-academy/actions/runs/46789026407/job/143568526876)에서 테스트 OIDC, Firestore 규칙, Worker 배포 및 Chromium 공개 검사를 통과했다. 별도 실제 호출에서는 Firebase 익명 인증이 200, 같은 세션의 Firestore 교재 접근이 403, Worker 원본 API 접근이 401이었다. 검사에서 만든 익명 시험 계정은 삭제했다. 공유 Chrome에 테스트 원장 로그인 화면을 확인했으며 원장·학생 로그인 및 실제 첨부 파일의 R2 이전은 대기 중이다.

동일 날짜의 로컬 회귀 검사 55건과 실제 첨부 원본을 사용한 보관 검사 24건을 통과했다. 두 첨부 모두 에뮬레이터에서 바이트와 SHA-256이 일치했고 파일명 변경 재등록의 중복 방지를 확인했다. 개념CODI 14쪽에서 54문항을 분리했다. 본질잡다 교사용 PDF 193쪽에서 본문 발문과 정답표 위치를 연결한 정답 후보 216건을 찾았다. 서로 다른 두 PDF의 연결은 0건이었고, 같은 교재의 문제·정답 연결은 합성 쌍의 12건으로 검증했다.
