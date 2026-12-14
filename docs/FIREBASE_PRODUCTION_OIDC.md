# 운영 Firebase의 GitHub Actions 인증

운영 Firebase 프로젝트는 `math-master-6a888`이다. `github-pages`는 정적 앱, `mnm-photo-production`은 Cloudflare 사진 Worker, `mnm-textbook-test`는 `mnm-textbook-test` Firebase 프로젝트 전용이다. 테스트 워크플로의 서비스 계정과 조건을 운영으로 확대하지 않는다. GitHub의 기본 OIDC subject 형식, 저장소 ID `1344754964`, 소유자 ID `320496130`, 기본 브랜치 `main`을 API에서 확인했다.

운영 IAM과 수동 콘솔 배포 이력은 관리자 계정으로 확인한다. [Workload Identity Federation](https://console.cloud.google.com/iam-admin/workload-identity-pools?project=math-master-6a888)에서 기존 풀과 제공업체를, [로그 탐색기](https://console.cloud.google.com/logs/query?project=math-master-6a888)에서 Cloud Functions, Firestore, Firebase Rules의 Admin Activity를 확인한다. 기존 운영 연결이 동일한 저장소, 브랜치, 워크플로, 승인 환경을 제한하고 있으면 재사용을 검토한다.

로그 탐색기에서 **쿼리 표시 → 아래 식 입력 → 쿼리 실행**을 선택하면 최근 Admin Activity 범위를 확인할 수 있다.

```text
log_id("cloudaudit.googleapis.com/activity")
(protoPayload.serviceName="cloudfunctions.googleapis.com" OR
 protoPayload.serviceName="firebaserules.googleapis.com" OR
 protoPayload.serviceName="firestore.googleapis.com" OR
 protoPayload.serviceName="datastore.googleapis.com")
```

## 1. GitHub 환경 설정

[저장소 환경 설정](https://github.com/mathmaster0824/mnm-academy/settings/environments) → **New environment** → `mnm-firebase-production` → **Configure environment**. **Required reviewers**에 운영 승인자를 넣고 **Save protection rules**를 누른다. 두 계정으로 실행·승인을 나눌 수 있으면 **Prevent self-review**를 켠다. 단일 승인자가 직접 실행하는 경우에는 검토를 완료할 수 있도록 이 선택을 끈다. **Allow administrators to bypass configured protection rules**는 끈다. **Deployment branches and tags → Selected branches and tags → Add deployment branch or tag rule → Branch**에서 `main`만 추가한다.

## 2. Google Cloud 계정과 읽기 전용 역할

1. [서비스 계정](https://console.cloud.google.com/iam-admin/serviceaccounts?project=math-master-6a888) → **Create service account** → ID `mnm-firebase-deploy` → **Create and continue → Done**. 생성된 이메일은 `mnm-firebase-deploy@math-master-6a888.iam.gserviceaccount.com`이다.
2. [IAM 역할](https://console.cloud.google.com/iam-admin/roles?project=math-master-6a888) → **Create role** → 이름 `M&M Firebase Production Preflight`, ID `mnmFirebasePreflight` → **Add permissions**에서 아래 권한 추가 → **Create**.
3. [프로젝트 IAM](https://console.cloud.google.com/iam-admin/iam?project=math-master-6a888) → **Grant access** → 위 서비스 계정 이메일 → **M&M Firebase Production Preflight** → **Save**.

```text
firebase.projects.get
firebaserules.releases.get
firebaserules.rulesets.get
datastore.databases.getMetadata
datastore.indexes.list
cloudfunctions.functions.list
```

## 3. GitHub OIDC 제공업체와 계정 연결

1. [Workload Identity Federation](https://console.cloud.google.com/iam-admin/workload-identity-pools?project=math-master-6a888) → **Create pool** → 이름과 ID `mnm-firebase-prod` → **Continue**.
2. **Add provider → OpenID Connect (OIDC)** → ID `github` → **Issuer URL** `https://token.actions.githubusercontent.com` → 기본 Audience → **Continue**.
3. **Attribute mapping**에 `google.subject = assertion.sub`와 `attribute.repository_id = assertion.repository_id`를 입력한다. **Attribute conditions**에 아래 전체 CEL을 붙여 넣고 생성한다. 프로젝트에서 IAM Credentials API가 꺼져 있고 콘솔이 활성화를 요청하면 [IAM Credentials API](https://console.cloud.google.com/apis/library/iamcredentials.googleapis.com?project=math-master-6a888)에서 상태를 확인한다.

```cel
assertion.repository_id == '1344754964' &&
assertion.repository_owner_id == '320496130' &&
assertion.ref == 'refs/heads/main' &&
assertion.event_name == 'workflow_dispatch' &&
assertion.workflow_ref == 'mathmaster0824/mnm-academy/.github/workflows/mnm-firebase-production.yml@refs/heads/main' &&
assertion.environment == 'mnm-firebase-production'
```

4. [서비스 계정](https://console.cloud.google.com/iam-admin/serviceaccounts?project=math-master-6a888) → `mnm-firebase-deploy` → **Permissions → Grant access**. **New principals**에 다음 값을 넣고 **Workload Identity User** 역할을 선택해 저장한다. `PROJECT_NUMBER`는 [프로젝트 설정](https://console.firebase.google.com/project/math-master-6a888/settings/general)에서 숫자만 복사한다.

```text
principalSet://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/mnm-firebase-prod/attribute.repository_id/1344754964
```

5. [GitHub 환경 설정](https://github.com/mathmaster0824/mnm-academy/settings/environments) → `mnm-firebase-production` → **Environment variables → Add variable**에서 다음 두 값을 등록한다. 액세스 토큰은 워크플로가 실행 중에 발급한다.

| 변수 | 값 |
| --- | --- |
| `MNM_FIREBASE_WIF_PROVIDER` | `projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/mnm-firebase-prod/providers/github` |
| `MNM_FIREBASE_DEPLOY_SERVICE_ACCOUNT` | `mnm-firebase-deploy@math-master-6a888.iam.gserviceaccount.com` |

## 4. 읽기 검증과 배포 승인

워크플로만 들어 있는 브랜치를 리뷰해 `main`에 반영한 뒤 [Actions](https://github.com/mathmaster0824/mnm-academy/actions) → **Production Firebase preflight → Run workflow → main**을 실행한다. **Review deployments**에서 `mnm-firebase-production`을 승인한다. 이 단계는 프로젝트, 활성 규칙의 지문, 인덱스 상태, Functions 메타데이터를 조회한다. Firestore 문서, 규칙 원문 및 토큰은 Actions 로그에 출력하지 않는다.

### Cloud Functions 조회에서 403이 나올 때

`Inspect Firestore and Functions without modifying production`의 `reason`과 `permission`을 확인한다. 읽기 항목마다 성공 여부를 표시하고, 실패한 항목이 있으면 사전검사는 실패로 끝난다. 기존 실행에 `HTTP 403`만 남아 있으면 수정된 워크플로를 새로 실행해야 오류 세부 코드가 표시된다.

- `IAM_PERMISSION_DENIED`와 `permission=cloudfunctions.functions.list`가 표시되면 [IAM 역할](https://console.cloud.google.com/iam-admin/roles?project=math-master-6a888) → `mnmFirebasePreflight` → **Edit role → Add permissions**에서 `cloudfunctions.functions.list` 포함 여부를 확인한다. [프로젝트 IAM](https://console.cloud.google.com/iam-admin/iam?project=math-master-6a888) → `mnm-firebase-deploy@math-master-6a888.iam.gserviceaccount.com`에서 이 사용자 지정 역할이 해당 프로젝트에 부여됐는지 확인한다. 이미 포함되고 연결됐으면 조직의 거부 정책과 해당 바인딩의 조건을 확인한다.
- `SERVICE_DISABLED`가 `cloudfunctions.googleapis.com`에 대해 표시되면 [Cloud Functions API](https://console.cloud.google.com/apis/library/cloudfunctions.googleapis.com?project=math-master-6a888)에서 운영 프로젝트의 API 활성화 상태를 확인한다. `Enable`이 보이면 API 활성화 여부는 운영 관리자가 결정한다. Functions를 조회할 수 없는 상태에서는 배포 단계로 넘어가지 않는다.
- `ACCESS_TOKEN_SCOPE_INSUFFICIENT`가 표시되면 워크플로의 `google-github-actions/auth`에서 `access_token_scopes`를 확인한다. 현재 고정된 액션 버전은 Cloud Functions REST API가 요구하는 `https://www.googleapis.com/auth/cloud-platform`을 기본 사용한다.

실제 쓰기 배포는 정상 OIDC 실행에서 운영 위치와 규칙 차이를 확인한 뒤 별도 검증된 리비전으로 진행한다. CLI의 배포 권한에 필요한 기본 역할은 **Cloud Functions Developer** (`roles/cloudfunctions.developer`), **Firebase Rules Admin** (`roles/firebaserules.admin`), **Cloud Datastore Index Admin** (`roles/datastore.indexAdmin`)이다. Firebase CLI가 요구하는 프로젝트 조회와 Service Usage 조회는 실행 실패가 확인된 범위에서 보완한다. **Service Account User** (`roles/iam.serviceAccountUser`)는 사용 중인 함수 런타임 및 CLI가 실제 확인하는 서비스 계정에만 부여한다. 프로젝트의 IAM 관리자 역할은 CI 계정에 부여하지 않는다. 런타임 ID와 배포 ID의 권한을 분리하고 이벤트 전달을 위한 Google 관리 서비스 에이전트 설정은 운영 관리자가 확인한다.

PR #88의 배포는 기존 인덱스를 유지하면서 필요한 인덱스만 추가하고, 운영 규칙과 저장소의 차이를 검토한 뒤, `gradeAnswerSubmission` 한 함수와 채점에 필요한 규칙만 반영한다. 그 다음 검증한 프런트엔드를 Pages에 반영한다. 운영 백업을 확인하고 기존 학생을 대상으로 검증용 쓰기를 만들지 않는다. Playwright와 Firestore 에뮬레이터에서 권한·동작을 검증하고 배포 뒤에는 운영 읽기와 함수 메타데이터로 확인한다.

[GitHub OIDC 설정](https://docs.github.com/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-google-cloud-platform) · [Google Cloud 배포 파이프라인용 Workload Identity Federation](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines) · [Firestore IAM](https://firebase.google.com/docs/firestore/security/iam) · [Cloud Functions 배포 권한](https://cloud.google.com/functions/docs/reference/iam/roles)
