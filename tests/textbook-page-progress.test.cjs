const assert = require('node:assert/strict');
const { test } = require('node:test');
const { reviewedQuestions, pageSummary, applyPageMarks } = require('../textbook-page-progress');

const draft = (id, number, problemId, status = 'saved') => ({
  id, problemNo: number, canonicalProblemId: problemId, status, middleUnit: '분수',
});

test('uses reviewed source occurrences and keeps natural question order', () => {
  const page = reviewedQuestions([
    draft('ten', '10', 'p10'), draft('two', '02', 'p02'), draft('pending', '01', 'p01', 'draft'),
    draft('two-copy', '2', 'p02'), draft('no-key', '8', ''),
  ]);
  assert.deepEqual(page.items.map(item => [item.id, item.number, item.unit]), [['two', '02', '분수'], ['ten', '10', '분수']]);
  assert.equal(page.ambiguous, 1);
});

test('counts missing or conflicting numbers for review without guessing the original', () => {
  const page = reviewedQuestions([draft('a', '1', 'pa'), draft('b', '01', 'pb'), draft('c', '', 'pc'), draft('ok', '2', 'p2')]);
  assert.deepEqual(page.items.map(item => item.id), ['ok']);
  assert.equal(page.ambiguous, 2);
});

test('a partial or unreviewed page never becomes complete and next is by actual question order', () => {
  const { items } = reviewedQuestions([draft('b', '10', 'p2'), draft('a', '2', 'p1')]);
  assert.deepEqual(pageSummary(items, {}, false), { count: 2, attempted: 0, complete: false, next: '2' });
  assert.deepEqual(pageSummary(items, { a: { mark: 'X' } }, true), { count: 2, attempted: 1, complete: false, next: '10' });
  assert.equal(pageSummary(items, { a: { mark: 'X' }, b: { mark: 'O' } }, false).complete, false);
  assert.equal(pageSummary(items, { a: { mark: 'X' }, b: { mark: 'O' } }, true).complete, true);
  assert.equal(pageSummary([], {}, true).complete, false);
});

test('keeps the first attempt and its date even after corrections, and skips an unchanged mark', () => {
  const { items } = reviewedQuestions([draft('a', '1', 'p1'), draft('b', '2', 'p2')]);
  const first = applyPageMarks({}, items, { a: 'X' }, '2026-12-13', 'first-at');
  assert.equal(first.firstCount, 1);
  const result = applyPageMarks(first.marks, items, { a: 'O', b: 'X' }, '2026-12-14', 'changed-at');
  assert.deepEqual(result, { marks: {
    a: { mark: 'O', firstMark: 'X', firstAt: 'first-at', firstDate: '2026-12-13', changedAt: 'changed-at', changedDate: '2026-12-14' },
    b: { mark: 'X', firstMark: 'X', firstAt: 'changed-at', firstDate: '2026-12-14' },
  }, firstCount: 1, correctedCount: 1 });
  assert.equal(first.marks.a.mark, 'X');
  const duplicate = applyPageMarks(result.marks, items, { a: 'O', b: 'X' }, '2026-12-14', 'duplicate-at');
  assert.deepEqual(duplicate, { marks: result.marks, firstCount: 0, correctedCount: 0 });
});
