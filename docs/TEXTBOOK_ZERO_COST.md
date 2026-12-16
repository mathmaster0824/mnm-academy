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
