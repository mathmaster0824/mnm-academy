const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { dailyValues, monthlyValues, mergeReport } = require('../report-desk');
const A = require('../alimtalk-templates');
const parts = { traffic: '🟢', attendance: '출석', kmm: null, score: null, step: '', detail: '', practice: '', textbooks: [], homework: '1/1 제출', quality: '미평가', videos: '', note: '', warnings: '', booksDone: '' };
const known = (type, values) => assert.deepEqual(Object.keys(values).sort(), A.variablesOf(type).sort());

test('daily report separates a KMM day, a missing test and an absence', () => {
  const result = extra => dailyValues('가', '12/31(목)', { ...parts, ...extra }).평가결과;
  known('daily', dailyValues('가', 'd', parts));
  assert.equal(result({}), '· 일일 TEST: 실시하지 않음');
  assert.equal(result({ attendance: '결석' }), '· 일일 TEST: 결석으로 응시하지 않음');
  assert.equal(result({ kmm: { score: 65 } }), '· KMM: 65점 (FAIL) · 수업 전후 30분 보강 예정\n· 일일 TEST: KMM 응시일로 실시하지 않음');
  assert.equal(result({ kmm: { score: 90 }, score: 0 }), '· KMM: 90점 (PASS)\n· 일일 TEST: 0점 (FAIL)');
  const values = dailyValues('가', 'd', { ...parts, textbooks: ['· 개념회독: 책 · 1단원', '· 유형회독: 책 · 2단원', '· 유형회독: 책 · 3단원'] });
  assert.equal(values.개념회독, '책 · 1단원');
  assert.equal(values.유형회독, '\n  - 책 · 2단원\n  - 책 · 3단원');
});
test('monthly report uses only that month', () => {
  const book = (round, firstCount, firstCorrect) => ({ round, book: '책', firstCount, firstCorrect });
  const values = monthlyValues({ name: '가', month: '2026-12', warnings: [{ date: '2026-11-01' }, { date: '2026-12-02' }], tracks: [{ book: '책', done: true, doneDate: '2026-12-20' }, { book: '옛책', done: true, doneDate: '2026-11-20' }],
    records: [{ clsId: 'c', date: '2026-12-01', rec: { stepType: '유형', textbookProgress: { a: book('practice', 10, 8), b: book('practice', 10, 7), c: book('concept', 4) } } }],
    pages: [{ units: '1단원', itemUnits: { b: '닮음' }, marks: { a: { firstMark: 'X', firstDate: '2026-12-01' }, b: { firstMark: 'X', firstDate: '2026-12-01' }, c: { firstMark: 'X', firstDate: '2026-11-30' }, d: { firstMark: 'O', firstDate: '2026-12-01' } } }],
    data: { attendance: { lessons: 1, present: 1, late: 0, absent: 0 }, progress: [{ date: '2026-12-01', clsId: 'c', step: '도형' }], homework: { totals: { planned: 4, submitted: 3, pending: 1 }, submittedDays: 3 },
      completeness: { 상: 0, 중: 0, 하: 0, unrated: 0, scores: [8, 9] }, scores: { dailyTests: [{ score: 79.4 }, { score: 80 }], kmm: [] }, nextDirection: ['복습'] } });
  known('monthly', values);
  assert.equal(values.유형회독진도, '\n  - 도형 (12/1)\n  - 책 새 풀이 20문항 · 정답률 75%');
  assert.deepEqual([values.개념회독진도, values.완료교재, values.주요오답유형, values.학습신호등], ['책 새 풀이 4문항', '책', '1단원 1문항, 닮음 1문항', '🟡 주의']);
  assert.deepEqual([values.숙제이행률, values.숙제완성도, values.경고현황, values.보고연월], ['75% (3/4일) · 확인 대기 1일', '10점 만점 평균 8.5점', '이번 달 1회 · 누적 2회', '2026년 12월']);
  assert.equal(values.종합피드백, '12월 수업 기록 1회 중 출석 1회입니다. 마지막 진도 기록은 유형학습 ‘도형’입니다. 일일 TEST 2회 평균은 79.7점이며, 첫 시험 79.4점, 마지막 시험 80점입니다. 숙제가 있던 4일 중 3일 제출이 확인됐습니다. 처음 틀린 문항이 가장 많은 단원은 1단원, 닮음입니다(각 1문항).');
  assert.deepEqual(A.fill('monthly', values).problems, []);
});
test('automatic feedback says nothing that is not in the records', () => {
  const empty = { attendance: { lessons: 0, present: 0, late: 0, absent: 0 }, progress: [], homework: { totals: { planned: 0, submitted: 0 } }, completeness: { 상: 0, 중: 0, 하: 0 }, scores: { dailyTests: [], kmm: [] }, nextDirection: [] };
  const values = monthlyValues({ name: '가', month: '2026-12', data: empty, records: [], pages: [], tracks: [], warnings: [] });
  assert.equal(values.종합피드백, '');
  assert.match(A.fill('monthly', values).problems[0], /종합피드백/);
  // 정답 수가 없는 예전 기록이 섞이면 정답률을 추정하지 않는다.
  const rec = { textbookProgress: { a: { round: 'practice', book: '책', firstCount: 5, firstCorrect: 5 }, b: { round: 'practice', book: '책', firstCount: 5 } } };
  assert.equal(monthlyValues({ name: '가', month: '2026-12', data: empty, records: [{ clsId: 'c', date: '2026-12-01', rec }], pages: [], tracks: [], warnings: [] }).종합피드백, '');
  const perfect = A.bookResult([{ units: '1단원', identity: [{ id: 'a' }], marks: { a: { firstMark: 'O' } } }]);
  assert.equal(A.bookFeedback(perfect, 'bookCompare'), '전체 1문항 중 1문항을 처음에 맞혔습니다(100%).');
});
test('regeneration keeps typed text and never touches an approved report', () => {
  const first = mergeReport(null, { type: 'daily' }, { a: '1', b: '1' }, 't1');
  assert.deepEqual([first.status, first.revision], ['draft', 1]);
  assert.equal(mergeReport(first, {}, { b: '1', a: '1' }, 't2'), null);
  const edited = { ...first, status: 'edited', values: { a: '원장', b: '1' } };
  assert.deepEqual(mergeReport(edited, {}, { a: '2', b: '2' }, 't2').values, { a: '원장', b: '2' });
  assert.equal(mergeReport({ ...edited, status: 'approved' }, {}, { a: '2', b: '2' }, 't2'), null);
});
test('the browser app contains no message sending code', () => {
  for (const file of ['report-desk.js', 'alimtalk-templates.js', 'textbook-page-progress.js']) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), /fetch\(|XMLHttpRequest|sendBeacon|solapi\.com/i, file);
});
