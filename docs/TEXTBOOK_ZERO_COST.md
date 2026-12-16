# 교재 등록 추가 비용 0원 — 개발 브랜치 변경 (feat/textbook-zero-cost)

## 변경
1. **AI 실행 정책** (`worker/mnm-photo-api.js`, `runAnalysisModel` 단일 관문): `AI_POLICY` = `OFF`(기본) / `FREE_ONLY` / `APPROVED`.
   - OFF: Workers AI 호출 완전 차단. 차단 횟수는 R2 `ai-usage/<날짜>.json`에 기록, `/health`의 `aiPolicy`·`aiUsageToday`로 확인.
   - FREE_ONLY: `AI_FREE_VERIFIED=true`(무료 한도를 사람이 확인) **그리고** `AI_FREE_DAILY_CALLS`(일일 상한) 설정 + 계수가 상한 미만일 때만. 확인 불가·계수 읽기 실패 시 자동 중단. Workers AI 사용량(neuron)은 Worker에서 조회할 수 없으므로 호출 횟수 상한으로 보수적으로 제한한다.
   - APPROVED: `AI_APPROVED_UNTIL`(YYYY-MM-DD, 원장 승인 기간) 전까지만.
   - **운영 반영 전에는 기존 동작(AI 호출 가능)이 그대로다. 배포하면 기본값 OFF가 되어, 클라이언트가 문항 영역(`regions`)을 주지 않는 쪽/스캔 PDF는 처리 실패(재시도 가능)로 표시된다.** 배포는 원장 승인 후.
2. **추출 보조 모듈** (`textbook-extract-rules.js`, 순수 함수): 파란 정답 위치 분석, 문항 영역과 정답 매칭(미매칭은 '미확인'으로 보존), 편집 구조 지문, 교재별 규칙 저장소(구조가 같거나 유사할 때만 재활용, 교재명만으로 적용하지 않음), AI 호출 0회 오류 기록.
3. 기존 코드 재사용: 문항 경계(PDF.js)·정답표·정답 줄 자르기·중복 방지·R2 멀티파트·백그라운드 가져오기 유지. 서버는 클라이언트가 보낸 `regions`가 있으면 AI를 부르지 않는다.

## 호환성 확인
- TYPE·SKILL 입력은 `workshopClassificationRequired` 플래그가 켜진 초안에서만 필수다(index.html). 기본 등록과 유형 분석을 분리할 수 있다.

## 미구현 / 미검증
- 추출 모듈의 index.html 연결(렌더된 쪽 픽셀 → 파란 정답 분석 → 정답 연결), 규칙 저장소의 Firestore 영속화, 총괄비서 일괄 접수 연동, 실제 PDF 검증 지표(인식률·누락률·정답 매칭·처리 시간·개입 횟수·호출 수·비용).
- 시험: `node --test tests/ai-policy.test.cjs tests/textbook-extract-rules.test.cjs tests/pdf-background-*.test.cjs` (합성 데이터). 실제 교재 PDF·운영 Worker 미확인.

## 실제 교재 첫 검증 (2026-12-16, 개발 환경·로컬, AI 호출 0회, 비용 0원)
- **유형만렙 공통수학1 교사용 196쪽**(텍스트 층 있음, 2단, 4자리 번호, 파란 해설): 번호 인식 1233/1233(0001~1233 연속·중복 0), 파란 정답 연결 1233/1233, 처리 약 2초(텍스트 추출 1.6초 + 쪽 렌더 6초 별도).
  - 규칙으로 축적한 것: ① 번호 토큰 뒤에 제어문자(\x08)가 붙어 5문항 누락 → 제거 후 판정 ② 쪽 크기는 bbox(680×899)를 써야 함(pdfinfo는 623×842) ③ 한 줄에 여러 문항(행렬)은 번호 오른쪽까지를 그 문항으로 ④ 얇은 작은 파란 글씨는 minRatio 0.015 필요(0.05는 5문항 누락). 규칙은 `textbook-rules-seed.json`.
  - **정답의 내용이 맞는지는 검증하지 못함**(정답표 기준 없음). '파란 정답이 이 문항 영역에 있다'까지만 확인.
  - 두 파일은 바이트는 다르나 텍스트·렌더가 동일 → 파일 해시 중복 검사로는 못 잡음. 내용 지문(쪽 텍스트 해시) 중복 검사가 필요.
- **에이급 원리해설 중1-1 교사용 스캔본 190쪽**(텍스트 층 없음, 300dpi JPEG): 무료 로컬 OCR(tesseract kor)로 번호 인식은 불완전(쪽당 1~2개 누락·오인, 120/200dpi 모두). 문항 영역을 자동 등록할 수준 아님 → 번호 전용 검출(모양·위치 기반)+연속 번호 추론이 필요. 아직 미구현.

## 텍스트형 실사용 준비 — 2차 개발 (2026-12-16)
신규 순수 모듈(브라우저·Node 공용, AI·네트워크·운영 데이터 접근 없음, 시험 `tests/textbook-batch.test.cjs`):
- `textbook-text-pdf.js`: PDF 유형 자동 판별(텍스트/스캔/혼합), 단어별 파란색 판정과 정답 내용 추출, 정답 형태 분류, 객관식 ✓ 선택지 검출, 교차검증, 형태별 표본 선정, **검증 단계 분리(위치 연결·내용 추출·자동 교차검증·표본 확인·전수 확인)**, 내용 기반 중복 검사(쪽 텍스트 지문·조각 겹침·문항 번호; 중복/개정판 의심/다름 판정).
- `textbook-batch-pipeline.js`: 접수 → 중복 → 유형 판별 → 추출 → 자동 검수(번호 누락·정답 위치·빈 정답) → 등록 → 규칙 저장 → 결과 보고. 한 권이 실패해도 계속하며, 스캔·검수 보류·오류·개정판 의심은 **대기 목록**에 남겨 다시 첨부하지 않게 한다. aiCalls 항상 0.
- `textbook-extract-rules.js`: 규칙 영구 저장 어댑터(`saveRules/loadRules`, Firestore `textbookRules`).

실제 유형만렙 196쪽 결과(로컬, 호출 0회): 번호 1233/1233, 위치 연결 1233/1233, 정답 내용 추출 1228/1233(빈 정답 5 = 빈칸 채우기형), 객관식 ✓ 선택지 검출 437/438, 자동 교차검증 일치 81건(나머지는 '미확인'), 형태 표본 20문항, 같은 책 두 파일 → 중복 판정, 처리 약 2~5초. 개정판 모의(쪽 14% 변경)는 '개정판 의심'으로 보류.
- 수학 글자는 글꼴 때문에 지수가 `#`(³) `@`(²)처럼 나온다 → 정답 텍스트는 근사값이고, **원본 이미지가 정본**. 표본 검증에서 원본과 나란히 보여야 한다.

### 남은 연결(앱 `index.html`) — 아직 안 한 것
기존 앱에는 PDF.js 문항 분리·정답표 인식·사설 글리프 복원(`problemPdfDecodePrivateGlyphs`)이 이미 있다. 위 모듈을 이 흐름 앞뒤에 붙이는 작업(유형 판별·내용 중복 검사·자동 검수·대기 목록·규칙 저장)과 **테스트용 Firebase에서 실제 등록·조회 검증**은 미완. 운영 DB에는 쓰지 않는다.

## 3차: 정답 안전성 + 앱 연결 (2026-12-16)
- `problemKeys` 정답키에 `answerVerify`(unverified/choice-mark/cross-agree/verified/missing), `autoGradeAllowed`, `answerExtractedText`, `answerCross`, `answerImageKey`, `answerVerifyBasis` 를 구분해 저장(`answerSafety` 가 붙은 초안만; 없는 기존 흐름은 종전 그대로).
- 자동채점 게이트(`problemWithGradingKey`): `autoGradeAllowed === false` 이면 정답키를 내주지 않아 해당 문항은 '확인중'으로 남는다(오답 단정 없음). 필드 없는 기존 문항은 영향 없음.
- 허용 근거: ✓ 표시 객관식 번호 / 선택지·해설 일치 / 원장이 해당 문항 확인. **위치 연결·표본 확인은 근거가 아님.** 유형만렙 1233문항 중 자동채점 허용 437(객관식 356 + 일치 81), 검수 대기 791, 정답 없음 5.
- 신규 모듈을 `index.html`에 `<script>`로 포함(동작 변경 없음). 시험: 기존 문제저장소 회귀 107건 + 안전성 5건 = 112 통과(`CHROME_PATH=... node tests/problem-repo.test.js`, 메모리 Firestore 가짜).
- 이 환경은 Firestore 에뮬레이터 내려받기(storage.googleapis.com)가 막혀 에뮬레이터 시험 불가 → GitHub Actions에서 실행 필요.
