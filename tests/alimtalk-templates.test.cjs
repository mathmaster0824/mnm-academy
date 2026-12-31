const assert = require('node:assert/strict');
const { test } = require('node:test');
const A = require('../alimtalk-templates');
const mark = (first, ...retries) => ({ firstMark: first, mark: retries.at(-1) || first, ...(retries.length && { retries: retries.map(value => ({ mark: value })) }) });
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
test('a second reading saved as its own record counts as the retry', () => {
  const result = A.bookResult([row('1단원', { a: mark('X'), b: mark('X') })], [row('1단원', { a: mark('O'), b: mark('X') })]);
  assert.deepEqual([result.solved, result.rewrong, result.pending], [1, 1, 0]);
});
