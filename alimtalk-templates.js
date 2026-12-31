/* 알림톡 템플릿 4종의 등록 문구와 채우기·계산 규칙(순수 함수). 발송 기능은 없다. 앱에서는 교재 완료·비교 보고서 초안을 만들 때만 쓴다.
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

  /* 2회독 = 같은 교재 1회독에서 틀린 문항만 다시 푸는 것. 개념회독·유형회독 구분과는 별개다.
   * '익힘책 2회독'처럼 따로 배정해도 기록은 원래 교재(1회독 배정)의 오답에 이어서 남긴다. */
  const SECOND_ROUND = { 초: ['유형책', '쎈'], 중: ['익힘책', '최상위라이트', '일품'], 고: ['라쎈', '마플시너지'] };
  function secondRound(level, book) {
    const title = String(book ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
    const base = title.replace(/\s*2회독$/, '');
    const eligible = (SECOND_ROUND[level] || []).some(name => base.split(' ').includes(name) || (name.length > 2 && base.replace(/ /g, '').includes(name)));
    return { base, eligible, assigned: eligible && base !== title };
  }

  /* 교재 문항 기록 → 집계. rows: textbookPageResults 문서(한 학생·한 교재·한 회독).
   * 최초 오답률 분모 = 전체 문항, 해결률·재오답률 분모 = 최초 오답 문항. 2회독으로 다시 풀지 않은 오답은 어느 쪽에도 넣지 않고 pending으로 센다. */
  function bookResult(rows) {
    const zero = () => ({ total: 0, unmarked: 0, correct: 0, wrong: 0, solved: 0, rewrong: 0, pending: 0 });
    const all = zero(), units = new Map(), seen = new Set();
    for (const row of rows) for (const item of row.identity || []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const unit = row.itemUnits?.[item.id] || row.units || '단원 미확인';
      if (!units.has(unit)) units.set(unit, zero());
      const mark = row.marks?.[item.id];
      // 1회독 중 당일 정정은 재학습으로 치지 않는다. 2회독(pass:2)의 마지막 결과만 본다.
      const latest = (mark?.retries || []).filter(row => row.pass === 2).at(-1)?.mark || '';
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
    const weak = result.units.map(unit => ({ name: unit.name, count: type === 'bookCompare' ? unit.rewrong : unit.wrong })).filter(unit => unit.count).sort((a, b) => b.count - a.count).slice(0, 5);
    const common = { 전체문항수: result.total || '', 보완영역: weak.map(unit => `· ${unit.name}: ${type === 'bookCompare' ? '미해결 오답' : '최초 오답'} ${unit.count}문항`).join('\n') };
    if (type === 'bookDone') return { ...common, 최초정답률: result.total ? percent(result.correct, result.total) : '',
      단원별정답률: result.units.map(unit => `· ${unit.name}: ${rate(unit.correct, unit.total)} (${unit.correct}/${unit.total})`).join('\n') };
    return { ...common, 최초오답수: result.wrong, 최초오답률: rate(result.wrong, result.total), 해결문항수: result.solved, 오답해결률: rate(result.solved, result.wrong),
      재오답문항수: result.rewrong, 재오답률: rate(result.rewrong, result.wrong),
      단원별비교분석: result.units.map(unit => `· ${unit.name}: 오답 ${unit.wrong} → ${unit.rewrong + unit.pending}`).join('\n') };
  }
  /* 종합 피드백 자동 초안. 채점 기록에 있는 수와 단원 이름만 문장으로 옮긴다.
   * 태도·이해도·성향처럼 기록으로 확인할 수 없는 평가는 만들지 않는다. 판단은 원장이 덧붙인다. */
  function mostOf(pairs) {
    const known = pairs.filter(([name, count]) => count && name !== '단원 미확인'), top = Math.max(0, ...known.map(([, count]) => count));
    const names = known.filter(([, count]) => count === top).map(([name]) => name);
    return names.length && names.length <= 3 ? { names: names.join(', '), count: top, each: names.length > 1 ? '각 ' : '' } : null;
  }
  function bookFeedback(result, type) {
    if (!result.total) return '';
    const lines = [`전체 ${result.total}문항 중 ${result.correct}문항을 처음에 맞혔습니다(${rate(result.correct, result.total)}).`];
    const most = mostOf(result.units.map(unit => [unit.name, type === 'bookCompare' ? unit.rewrong : unit.wrong]));
    if (type === 'bookCompare') {
      if (result.wrong) lines.push(`처음 틀린 ${result.wrong}문항을 2회독으로 다시 풀어 ${result.solved}문항을 해결했습니다.`);
      if (result.rewrong) lines.push(`다시 틀린 문항은 ${result.rewrong}개${most ? `이며, ${most.names} 단원에 가장 많습니다(${most.each}${most.count}문항)` : '입니다'}.`);
    } else if (most) lines.push(`처음 틀린 문항이 가장 많은 단원은 ${most.names}입니다(${most.each}${most.count}문항).`);
    return lines.join(' ');
  }
  // 완료 보고서를 만들 수 있는지. 채점하지 않은 문항이나 다시 풀지 않은 오답이 남으면 이유를 돌려준다.
  function bookBlockers(result, type) {
    return [!result.total && '채점 문항이 없습니다.', result.unmarked && `채점하지 않은 문항 ${result.unmarked}개`,
      type === 'bookCompare' && result.pending && `다시 풀지 않은 오답 ${result.pending}개`].filter(Boolean);
  }

  const api = { TEMPLATES, NONE, LIMIT, variablesOf, fill, rate, SECOND_ROUND, secondRound, bookResult, bookValues, bookFeedback, mostOf, bookBlockers };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MnmAlimtalk = api;
})(typeof window === 'undefined' ? globalThis : window);
