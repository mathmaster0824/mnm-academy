/* 알림톡 템플릿 4종의 등록 문구와 채우기·계산 규칙(순수 함수). 발송 기능은 없다. 앱 화면에도 아직 연결하지 않았다.
 * 문구는 2026-12-31 SOLAPI 검수 요청본과 한 글자도 다르면 안 된다(다르면 발송이 거절된다). 원칙: docs/ALIMTALK_PLAN.md */
(function (root) {
  'use strict';

  const NONE = '해당 없음';
  const LIMIT = 1000; // 변수를 모두 채운 뒤의 본문 글자 수 한도
  const TEMPLATES = {
    daily: `[M&m 수학훈련소]
#{학생명} 학생 일일 학습 리포트 · #{학습일자}

#{학습신호등} 출석: #{출석상태}

■ 평가 결과
#{평가결과}

■ 오늘의 학습
· 학습 내용: #{학습내용}
· 수업 상세: #{수업상세}
· 문제 적용: #{문제적용}
· 개념회독: #{개념회독}
· 유형회독: #{유형회독}

■ 숙제 현황
· 제출 이행: #{숙제제출이행}
· 숙제 완성도: #{숙제완성도}
· 동영상 숙제: #{동영상숙제}

■ 학습 피드백
· 특이사항: #{특이사항}
· 누적 경고: #{누적경고}
· 교재 완료: #{교재완료}`,
    bookDone: `[M&m 수학훈련소]
#{학생명} 학생 교재 완료 보고서

■ 학습 교재
· 교재명: #{교재명}
· 완료일: #{완료일}
· 학습 진도: 100%

■ 학습 결과
· 전체 문항 수: #{전체문항수}문항
· 최초 정답률: #{최초정답률}%

■ 단원별 정답률
#{단원별정답률}

■ 보완 학습 영역
#{보완영역}

■ 원장 종합 피드백
#{종합피드백}`,
    bookCompare: `[M&m 수학훈련소]
#{학생명} 학생 교재 완료 보고서

■ 학습 교재
· 교재명: #{교재명}
· 완료일: #{완료일}
· 학습 진도: 100%

■ 최초 학습 결과
· 전체 문항: #{전체문항수}문항
· 최초 오답: #{최초오답수}문항
· 최초 오답률: #{최초오답률}

■ 오답 재학습 결과
· 해결 문항: #{해결문항수}문항
· 오답 해결률: #{오답해결률}
· 재오답 문항: #{재오답문항수}문항
· 재오답률: #{재오답률}

■ 단원별 학습 결과 비교
#{단원별비교분석}

■ 보완 학습 영역
#{보완영역}

■ 원장 종합 피드백
#{종합피드백}`,
    monthly: `[M&m 수학훈련소]
#{학생명} 학생 #{보고연월} 성장 보고서

■ 월간 학습 상태
#{학습신호등}

■ 출결 및 수업 참여
#{월간출결}

■ 학습 진도
· 개념회독: #{개념회독진도}
· 유형회독: #{유형회독진도}
· 완료 교재: #{완료교재}

■ 평가 결과
· 일일 TEST: #{일일테스트현황}
· KMM: #{KMM결과}
· 주요 오답 유형: #{주요오답유형}

■ 학습 습관
· 숙제 제출 이행률: #{숙제이행률}
· 숙제 완성도: #{숙제완성도}
· 동영상 숙제: #{동영상숙제}
· 경고 현황: #{경고현황}

■ 월간 종합 피드백
#{종합피드백}

■ 다음 달 학습 방향
#{다음달학습방향}`,
  };
  const REQUIRED = ['학생명', '학습일자', '출석상태', '교재명', '완료일', '전체문항수', '최초정답률', '최초오답수', '해결문항수', '재오답문항수', '보고연월', '종합피드백'];
  const variablesOf = type => [...new Set([...TEMPLATES[type].matchAll(/#\{([^}]+)\}/g)].map(match => match[1]))];

  // 빈 값은 '해당 없음'으로 채우되, 꼭 있어야 하는 값이 비면 문제로 알려 발송 승인을 막는다.
  function fill(type, values) {
    const names = variablesOf(type), problems = [], variables = {};
    for (const name of names) {
      const value = String(values[name] ?? '').replace(/\r\n?/g, '\n').trim();
      if (!value && REQUIRED.includes(name)) problems.push(name + ' 값이 없습니다.');
      if (/#\{/.test(value)) problems.push(name + ' 값에 변수 표시가 들어 있습니다.');
      variables['#{' + name + '}'] = value || NONE;
    }
    for (const name of Object.keys(values)) if (!names.includes(name)) problems.push('등록되지 않은 변수: ' + name);
    const text = TEMPLATES[type].replace(/#\{[^}]+\}/g, name => variables[name]);
    const length = text.length;
    if (length > LIMIT) problems.push(`${length}자로 ${LIMIT}자를 넘습니다. ${length - LIMIT}자를 줄여 주세요.`);
    return { variables, text, length, problems };
  }

  const percent = (count, total) => total ? Math.round(count / total * 1000) / 10 : null;
  const rate = (count, total) => total ? percent(count, total) + '%' : NONE;

  /* 교재 문항 기록 → 집계. rows: textbookPageResults 문서(한 학생·한 교재·한 회독).
   * retryRows: 2회독을 별도 회독 기록으로 남긴 경우 그 문서. 같은 기록 안의 '다시 풀이'도 재학습으로 본다.
   * 최초 오답률 분모 = 전체 문항, 해결률·재오답률 분모 = 최초 오답 문항. 재풀이하지 않은 오답은 어느 쪽에도 넣지 않고 pending으로 센다. */
  function bookResult(rows, retryRows = []) {
    const second = new Map(retryRows.flatMap(row => Object.entries(row.marks || {})).map(([id, mark]) => [id, mark.mark]));
    const zero = () => ({ total: 0, unmarked: 0, correct: 0, wrong: 0, solved: 0, rewrong: 0, pending: 0 });
    const all = zero(), units = new Map(), seen = new Set();
    for (const row of rows) for (const item of row.identity || []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const unit = item.unit || row.units || '단원 미확인';
      if (!units.has(unit)) units.set(unit, zero());
      const mark = row.marks?.[item.id];
      const latest = second.get(item.id) || (mark?.retries?.length || mark?.changedAt ? mark.mark : '');
      for (const sum of [all, units.get(unit)]) {
        sum.total++;
        if (!mark) sum.unmarked++;
        else if (mark.firstMark === 'O') sum.correct++;
        else { sum.wrong++; sum[latest === 'O' ? 'solved' : latest === 'X' ? 'rewrong' : 'pending']++; }
      }
    }
    return { ...all, units: [...units].map(([name, sum]) => ({ name, ...sum })) };
  }
  function bookValues(result, type) {
    const common = { 전체문항수: result.total || '' };
    if (type === 'bookDone') return { ...common, 최초정답률: result.total ? percent(result.correct, result.total) : '',
      단원별정답률: result.units.map(unit => `· ${unit.name}: ${rate(unit.correct, unit.total)} (${unit.correct}/${unit.total})`).join('\n') };
    return { ...common, 최초오답수: result.wrong, 최초오답률: rate(result.wrong, result.total), 해결문항수: result.solved, 오답해결률: rate(result.solved, result.wrong),
      재오답문항수: result.rewrong, 재오답률: rate(result.rewrong, result.wrong),
      단원별비교분석: result.units.map(unit => `· ${unit.name}: 오답 ${unit.wrong} → ${unit.rewrong + unit.pending}`).join('\n') };
  }
  // 완료 보고서를 만들 수 있는지. 채점하지 않은 문항이나 다시 풀지 않은 오답이 남으면 이유를 돌려준다.
  function bookBlockers(result, type) {
    return [!result.total && '채점 문항이 없습니다.', result.unmarked && `채점하지 않은 문항 ${result.unmarked}개`,
      type === 'bookCompare' && result.pending && `다시 풀지 않은 오답 ${result.pending}개`].filter(Boolean);
  }

  const api = { TEMPLATES, NONE, LIMIT, variablesOf, fill, rate, bookResult, bookValues, bookBlockers };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MnmAlimtalk = api;
})(typeof window === 'undefined' ? globalThis : window);
