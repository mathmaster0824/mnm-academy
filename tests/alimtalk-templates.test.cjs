const assert = require('node:assert/strict');
const { test } = require('node:test');
const A = require('../alimtalk-templates');
const mark = (first, ...retries) => ({ firstMark: first, mark: retries.at(-1) || first, ...(retries.length && { retries: retries.map(value => ({ mark: value, pass: 2 })) }) });
const row = (units, marks) => ({ units, identity: Object.keys(marks).map(id => ({ id })), marks: Object.fromEntries(Object.entries(marks).filter(([, value]) => value)) });

test('registered variables match the submitted templates', () => {
  assert.deepEqual(Object.fromEntries(Object.keys(A.TEMPLATES).map(type => [type, A.variablesOf(type).length])), { daily: 16, bookDone: 8, bookCompare: 13, monthly: 16 });
  assert.equal(A.variablesOf('monthly')[1], '보고연월');
});
test('empty values become 해당 없음, required ones block, and long text is caught before sending', () => {
  const ok = A.fill('daily', { 학생명: '가', 학습일자: '2026-12-31', 출석상태: '출석' });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.variables['#{특이사항}'], '해당 없음');
  assert.doesNotMatch(ok.text, /#\{/);
  assert.ok(A.fill('daily', {}).problems.some(text => text.startsWith('학생명')));
  assert.match(A.fill('daily', { 학생명: '가', 학습일자: 'd', 출석상태: 'o', 특이사항: '가'.repeat(1000) }).problems[0], /1000자를 넘습니다/);
  assert.match(A.fill('daily', { 학생명: '가', 학습일자: 'd', 출석상태: 'o', 오타: '1' }).problems[0], /등록되지 않은 변수/);
});
test('rates use all questions for first errors and first errors for retries', () => {
  const result = A.bookResult([row('1단원', { a: mark('O'), b: mark('X', 'O'), c: mark('X', 'X') }), row('2단원', { d: mark('X', 'X', 'O'), e: mark('O') })]);
  assert.deepEqual([result.total, result.wrong, result.solved, result.rewrong, result.pending], [5, 3, 2, 1, 0]);
  const values = A.bookValues(result, 'bookCompare');
  assert.deepEqual([values.최초오답률, values.오답해결률, values.재오답률], ['60%', '66.7%', '33.3%']);
  assert.equal(values.단원별비교분석, '· 1단원: 오답 2 → 1\n· 2단원: 오답 1 → 0');
  assert.equal(A.bookValues(result, 'bookDone').최초정답률, 40);
  assert.deepEqual(A.bookBlockers(result, 'bookCompare'), []);
});
test('no first errors means 해당 없음, and unfinished work blocks the report', () => {
  const perfect = A.bookValues(A.bookResult([row('1단원', { a: mark('O') })]), 'bookCompare');
  assert.deepEqual([perfect.최초오답률, perfect.오답해결률, perfect.재오답률], ['0%', '해당 없음', '해당 없음']);
  assert.deepEqual(A.fill('bookCompare', { ...perfect, 학생명: '가', 교재명: 'b', 완료일: 'd', 종합피드백: 'f' }).problems, []);
  const open = A.bookResult([row('1단원', { a: mark('X'), b: null })]);
  assert.deepEqual(A.bookBlockers(open, 'bookCompare'), ['채점하지 않은 문항 1개', '다시 풀지 않은 오답 1개']);
  assert.deepEqual(A.bookBlockers(open, 'bookDone'), ['채점하지 않은 문항 1개']);
});
test('second round applies only to the listed books and links to the original title', () => {
  const pick = (level, book) => { const { base, eligible, assigned } = A.secondRound(level, book); return [base, eligible, assigned]; };
  assert.deepEqual(pick('중', '익힘책 2회독'), ['익힘책', true, true]);
  for (const [level, book] of [['초', '유형책'], ['초', '쎈'], ['중', '익힘책'], ['중', '최상위라이트'], ['중', '최상위 라이트 중2-2'], ['중', '일품'], ['고', '라쎈'], ['고', '마플시너지']]) assert.deepEqual(pick(level, book), [book, true, false], book);
  for (const [level, book] of [['초', '에이급'], ['초', '개념책 2회독'], ['중', '연산책'], ['중', '쎈'], ['초', '라쎈'], ['중', '고쟁이'], ['', '익힘책 2회독']]) assert.equal(A.secondRound(level, book).eligible, false, book);
});
test('an unsolved retry stays as an open weak area', () => {
  const values = A.bookValues(A.bookResult([{ ...row('1단원, 2단원', { a: mark('X', 'X'), b: mark('X', 'O') }), itemUnits: { a: '1단원', b: '2단원' } }]), 'bookCompare');
  assert.equal(values.보완영역, '· 1단원: 미해결 오답 1문항');
  assert.equal(values.단원별비교분석, '· 1단원: 오답 1 → 1\n· 2단원: 오답 1 → 0');
});
test('a same-day correction is not second-round study', () => {
  const corrected = { firstMark: 'X', mark: 'O', retries: [{ mark: 'O' }] };
  const legacy = { firstMark: 'X', mark: 'O', changedAt: 't' };
  const both = { firstMark: 'X', mark: 'O', retries: [{ mark: 'O' }, { mark: 'X', pass: 2 }, { mark: 'O' }] };
  const result = A.bookResult([row('1단원', { a: corrected, b: legacy, c: both })]);
  assert.deepEqual([result.wrong, result.solved, result.rewrong, result.pending], [3, 0, 1, 2]);
  assert.equal(A.bookBlockers(result, 'bookCompare').length, 1);
});
