# 교재 원본 등록 테스트 배포

배포 대상은 Firebase `mnm-textbook-test`, Cloudflare Worker `mnm-textbook-test-api`, R2 `mnm-textbook-test`다. 배포에 쓰는 서비스 계정은 `mnm-test-deploy@mnm-textbook-test.iam.gserviceaccount.com`이며, GitHub Actions의 OIDC 토큰으로 단기 인증을 받는다.

## 1. Google Cloud에서 한 번 설정

1. [Workload Identity Federation](https://console.cloud.google.com/iam-admin/workload-identity-pools?project=mnm-textbook-test)에서 선택된 프로젝트가 `mnm-textbook-test`인지 확인한다. **Create pool**을 눌러 ID `mnm-textbook-ci`로 생성한다. 콘솔이 관련 IAM 및 토큰 API 활성화를 요청하면 이 테스트 프로젝트에서 설정한다.
2. 풀에 **Add provider → OpenID Connect (OIDC)**로 제공업체를 추가한다. 제공업체 ID는 `github`, 발급자 URL은 `https://token.actions.githubusercontent.com`이다. 기본 대상 그룹 설정을 사용한다. 특성 매핑에 아래 두 항목을 넣는다.

   ```text
   google.subject          = assertion.sub
   attribute.repository_id = assertion.repository_id
   ```

3. **Attribute conditions**에 아래 조건을 저장한다. 숫자는 대상 공개 저장소와 소유자의 GitHub 고유 ID다.

   ```cel
   assertion.repository_id == '1344754964' &&
   assertion.repository_owner_id == '320496130' &&
   assertion.ref == 'refs/heads/codex/textbook-collection' &&
   assertion.event_name == 'push' &&
   assertion.environment == 'mnm-textbook-test' &&
   assertion.workflow_ref == 'mathmaster0824/mnm-academy/.github/workflows/mnm-textbook-test.yml@refs/heads/codex/textbook-collection'
   ```

4. 풀 목록에서 `mnm-textbook-ci`를 열고 **Grant access → Grant access using service account impersonation**에서 `mnm-test-deploy`를 선택한다. **Only identities matching the filter**에서 `repository_id`를 `1344754964`로 지정한다. 이렇게 하면 해당 주체에 이 서비스 계정의 **Workload Identity User** 권한이 부여된다. 서비스 계정 JSON 키를 발급하는 단계는 없다.
5. 제공업체 리소스 이름을 복사한다. 형식은 `projects/프로젝트번호/locations/global/workloadIdentityPools/mnm-textbook-ci/providers/github`다. [테스트 Firebase Authentication](https://console.firebase.google.com/project/mnm-textbook-test/authentication/users)의 **Users**에서 테스트 원장 계정의 UID도 확인한다. 두 값은 GitHub 환경 변수 `MNM_GOOGLE_WIF_PROVIDER`, `MNM_TEST_DIRECTOR_UID`에 등록한다. 테스트 원장 비밀번호는 배포에 사용하지 않는다.

[Google 공식 설정 절차](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines) · [GitHub OIDC 토큰의 클레임](https://docs.github.com/en/actions/reference/security/oidc)

## 2. Cloudflare에서 한 번 설정

1. [Cloudflare 대시보드](https://dash.cloudflare.com/) → 테스트 Worker가 있는 계정 → **R2 Object Storage → mnm-textbook-test → Settings**를 연다. **Public Development URL**이 꺼져 있고 **Custom Domains**가 비어 있는지 확인한다.
2. [API Tokens](https://dash.cloudflare.com/profile/api-tokens) → **Create Token → Create Custom Token**에서 해당 Cloudflare 계정에 **Workers Scripts → Edit**, **Workers R2 Storage → Read**를 부여하고 만료일을 지정한다. Cloudflare는 Worker 편집 권한을 계정 단위로 부여한다. 워크플로는 지정 계정의 `jihagondu` 서브도메인, 기존 테스트 Worker와 지정 R2 바인딩 및 공개 설정을 검사한 뒤 배포한다.
3. **Workers & Pages → Overview**에 표시되는 Account ID를 GitHub 환경 변수 `CLOUDFLARE_ACCOUNT_ID`로 등록한다. 토큰 값은 `mnm-textbook-test`의 **Environment secrets → Add secret**에서 `CLOUDFLARE_API_TOKEN`으로 직접 등록한다.

[Cloudflare GitHub Actions 인증](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) · [Cloudflare Account ID 찾기](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)

## 3. GitHub 환경과 배포 실행

1. [GitHub Environments](https://github.com/mathmaster0824/mnm-academy/settings/environments) → **New environment**에서 `mnm-textbook-test`를 만든다. **Deployment branches and tags → Selected branches and tags**를 고르고 **Add deployment branch or tag rule**에서 브랜치 `codex/textbook-collection`만 추가한다. **Required reviewers**에 저장소 소유자 `mathmaster0824`를 지정한다. 관리자의 보호 규칙 우회 옵션을 해제할 수 있다. 소유자가 직접 푸시한 실행도 승인해야 한다면 **Prevent self-review**는 끈다.
2. 환경의 **Environment variables**에 `MNM_GOOGLE_WIF_PROVIDER`, `MNM_TEST_DIRECTOR_UID`, `CLOUDFLARE_ACCOUNT_ID`를 등록한다. **Environment secrets**에는 `CLOUDFLARE_API_TOKEN`만 등록한다. 비밀번호와 토큰 값은 채팅, 커밋, 실행 로그에 입력하지 않는다.
3. 일반 푸시는 합성 자료 검사와 Wrangler 모의 배포를 실행한다. Google Cloud와 Cloudflare 설정이 준비되면 개발 브랜치에서 커밋 메시지에 `[deploy-textbook-test]`를 넣어 푸시한다. [GitHub Actions](https://github.com/mathmaster0824/mnm-academy/actions) → **Textbook test deployment → Review deployments**에서 `mnm-textbook-test`를 선택해 승인한다.
4. 배포 작업은 테스트 설정, 기존 Worker와 비공개 R2를 먼저 확인하고 교재 서재 패키지를 만든다. Firebase 배포는 테스트 Firestore 규칙으로 제한한다. Worker 배포 뒤 Chromium에서 교재 앱 HTML, 테스트 `/health`, 비로그인 `/pdf-imports`의 `401` 응답을 확인한다.

Chromium의 공개 확인과 로그인 기반 인수 시험은 별개다. 테스트 원장·학생 세션의 실제 PDF 저장, SHA-256 확인, 교사용 자료 접근 차단은 [프리뷰 인수 항목](TEXTBOOK_ARCHIVE_PREVIEW.md#실제-프리뷰-인수-항목)에 따라 별도로 검증한다.

## 테스트 서비스 계정 토큰 발급 403 복구

[실행 46789026407](https://github.com/mathmaster0824/mnm-academy/actions/runs/46789026407)에서 Cloudflare 인증, 기존 테스트 Worker 바인딩 및 테스트 R2 비공개 설정 확인은 통과했다. 이후 Google `generateAccessToken`에서 `iam.serviceAccounts.getAccessToken`이 거부되어 Firebase 규칙 게시와 Worker 배포는 대기 중이다.

1. [테스트 프로젝트 서비스 계정](https://console.cloud.google.com/iam-admin/serviceaccounts?project=mnm-textbook-test) → `mnm-test-deploy@mnm-textbook-test.iam.gserviceaccount.com` → **Permissions → Grant access**를 연다. 계정이 사용 설정 상태인지 확인한다.
2. **New principals**에 아래 값을 붙여 넣고, **Role**에서 **Workload Identity User** (`roles/iam.workloadIdentityUser`)를 선택해 저장한다. 바인딩은 이 서비스 계정의 권한 탭에서 확인한다.

   ```text
   principalSet://iam.googleapis.com/projects/1017808787832/locations/global/workloadIdentityPools/mnm-textbook-ci/attribute.repository_id/1344754964
   ```

3. 위 바인딩이 이미 있는 경우 [테스트 Workload Identity 제공업체](https://console.cloud.google.com/iam-admin/workload-identity-pools?project=mnm-textbook-test)의 `mnm-textbook-ci` → `github` → **Attribute mapping**에서 `attribute.repository_id = assertion.repository_id`인지 확인한다. 기존 CEL 조건을 사용한다. IAM 설정이 반영되면 실패한 배포 작업을 재실행한다. GitHub가 새 환경 승인을 요청하는 경우 해당 테스트 실행에서 승인한다.

`1017808787832`는 실패한 실행의 제공업체 리소스 이름에서 확인한 풀 프로젝트 번호다. 기존 `Firebase Develop Admin`은 Firebase 작업에 쓰이는 서비스 계정의 역할이며, 위 역할은 GitHub 주체가 그 계정의 단기 토큰을 받도록 서비스 계정에 부여한다. [서비스 계정에 대한 권한 관리](https://docs.cloud.google.com/iam/docs/manage-access-service-accounts)
