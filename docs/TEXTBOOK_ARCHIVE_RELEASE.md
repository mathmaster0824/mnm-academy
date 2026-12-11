# 교재 원본 보관 우선 배포

최신 운영 앱에서 원장 메뉴 **자료 → 교재 서재**를 연다. 교재 정보, 표지, 학생용 문제 PDF, 일반 정답·해설지와 교사용 PDF를 각각 등록할 수 있다. 원본은 기존 Worker 인증과 R2를 사용한다. 브라우저에서 비공개 열람, 재다운로드, 중단된 업로드와 출처 복구를 실행한다. 전체 JSON 백업에는 교재와 출처 메타데이터가 포함된다. PDF 바이트는 R2에 둔다.

이 후보에는 원본 보관과 성격이 다른 분리·정답 추출·채점·학생 화면·완북공작소 변경을 포함하지 않는다. 기존 공작소의 처리·예약·재시도는 운영 경로를 사용한다. 교재 원본의 공개 사진 경로 읽기와 삭제를 차단한다. 학생용 PDF는 교재 자료의 역할 이름이며, 원본 열람 권한은 원장에게만 있다.

## 배포와 복구

### 첫 배포 전 한 번 설정

1. 일반 브라우저에서 [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens)를 열고 **Create Token → Create Custom Token → Get started**를 누른다. 이름은 `mnm-photo-production-github`으로 지정한다.
2. 권한은 **Account / Workers Scripts / Edit**, **Account / Workers R2 Storage / Read** 두 개를 선택한다. Workers 권한은 기존 Worker 버전 업로드·전환에, R2 읽기 권한은 버킷 공개 여부와 만료 규칙 조회에 사용한다. **Account Resources**에서 **Include → Specific account**를 선택해 `mnm-photo-api`와 `mnm-private-photos`가 있는 계정만 지정한다. 이 권한 구성의 계정 범위와 워크플로가 고정한 단일 Worker 대상은 별개다.
3. [GitHub 환경 설정](https://github.com/mathmaster0824/mnm-academy/settings/environments)에서 **New environment**로 `mnm-photo-production`을 생성한다. **Deployment branches and tags → Selected branches and tags**에서 Branch 규칙 `codex/textbook-archive-release`와 `main`을 각각 추가한다.
4. **Environment variables → Add variable**로 `MNM_PROD_CLOUDFLARE_ACCOUNT_ID`를 등록한다. 값은 기존 Worker 개요의 **Account ID**다. **Environment secrets → Add secret**으로 `MNM_PROD_CLOUDFLARE_API_TOKEN`을 등록하고 발급한 토큰을 붙여 넣는다. 토큰은 해당 Secret으로 전달한다.

### 실행 및 확인

1. 최초 공개 전 GitHub 환경이 `codex/textbook-archive-release`와 `main` 브랜치만 허용하는지 확인한다. `codex/textbook-archive-release`에서 `[verify-photo-worker-production]` 커밋으로 운영 토큰과 설정을 읽기 전용으로 검증한 뒤, `[deploy-photo-worker-production]` 커밋으로 승인된 배포를 실행한다. 이후 **Actions → Production photo Worker deployment → Run workflow → main**에서 `verify`는 설정만 조회하고 `deploy`는 현재 Worker 코드를 배포한다. Worker 코드를 수정할 때 `PDF_JOB_VERSION`도 갱신한다.
2. 워크플로는 기존 Cloudflare 버전, PHOTOS·AI 바인딩, 호환 설정, 예약 실행, 비공개 R2 및 만료 규칙을 확인한다. 기존의 PHOTOS·AI 설정을 새 버전에 전달하고 비밀 바인딩은 기존 버전에서 상속한다. 새 버전의 설정을 대조한 뒤 트래픽을 전환하고 운영 헬스와 비로그인 접근 차단을 확인한다. API 검사 실패로 전환한 후보가 여전히 활성 상태인 경우 이전 버전으로 자동 복구한다. 실행 로그의 이전 버전 ID로 복구 결과를 확인한다.
3. Worker 검사를 통과한 후 PR을 병합하고 Pages를 확인한다. 원장으로 문제 PDF와 정답 PDF를 각각 저장하고 해시·재다운로드·중복 차단을 확인한다. 별도 학생 계정에서 원본과 교사용 자료 접근 차단을 확인한다. 이 배포의 Firebase 권한 검사는 기존 규칙을 사용한다.
4. Pages에 문제가 생기면 해당 배포 커밋을 되돌린다. Worker 후속 변경에 문제가 생기면 마지막으로 검증된 코드를 새 버전 번호로 되돌린 커밋을 준비해 같은 워크플로로 배포한다. 교재·출처 문서와 R2 원본을 그대로 사용한다.

## 검증 범위

합성 자료로 역할 분리, 중복, 부분 전송 재개, 출처 복구, 잘못된 지문 차단과 접근 권한을 검증했다. 두 실제 첨부 PDF는 Chromium, 로컬 Firestore, Miniflare R2에서 원본 보존과 재다운로드 SHA-256을 대조했다. 서로 다른 교재로 문항과 정답의 정답률을 계산하지 않았다. 유료 AI 호출은 0건이다.
