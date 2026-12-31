const assert = require('node:assert/strict');
const { test } = require('node:test');
const core = require('../functions/monthlyReportCore.js');
const label = (id, rec) => rec.stepLabelSnapshot || id;
const month = recs => core.mrBuildMonthlyReport({ month: '2026-12', student: { id: 'a', name: '가' }, classes: [{ id: 'c', name: '반' }], records: recs.map((rec, i) => ({ clsId: 'c', date: '2026-12-0' + (i + 1), rec: { attendance: '출석', ...rec } })), stepLabelOf: label });

test('an old record stays in the lane it was written for', () => {
  const rec = Object.freeze({ stepType: '유형', stepId: 's', stepLabelSnapshot: 'S', lessonDetail: 'd' });
  assert.deepEqual(core.mrLessonLines(rec, label).map(line => [line.lane, line.step, line.detail, line.split]), [['practice', 'S', 'd', false]]);
  assert.deepEqual(core.mrLessonLines({ lessonDetail: 'd' }, label).map(line => line.lane), ['concept']);
  assert.deepEqual(month([rec]).data.progress, [{ date: '2026-12-01', clsId: 'c', step: 'S', extras: [], detail: 'd' }]);
});
test('both lanes on one day appear separately in the monthly report', () => {
  const { data, text } = month([{ stepId: 's', stepLabelSnapshot: '예전', lanes: { concept: { stepId: 'n', stepLabelSnapshot: '제곱근' }, practice: { stepId: 'p', stepLabelSnapshot: '닮음', lessonDetail: '82쪽' } } }]);
  assert.deepEqual(data.progress.map(row => [row.lane, row.step]), [['concept', '제곱근'], ['practice', '닮음']]);
  assert.match(text, /개념학습 제곱근\n· 12\/01 유형학습 닮음 — 82쪽|개념학습 제곱근\n· .*유형학습 닮음 — 82쪽/);
  assert.match(data.nextDirection[0], /개념학습 제곱근, 유형학습 닮음/);
});
test('textbook grading fills only an empty lane and clearing a lane does not revive the old value', () => {
  const graded = { textbookProgress: { b: { round: 'practice', pdfPage: 2, firstCount: 1, progressLabel: 'B' }, a: { round: 'practice', pdfPage: 1, firstCount: 1, progressLabel: 'A' }, c: { round: 'practice', pdfPage: 3, secondCount: 1, progressLabel: 'C' }, d: { round: 'concept', pdfPage: 1, firstCount: 1 } } };
  const auto = core.mrLessonLanes(graded).practice;
  assert.deepEqual([auto.auto, auto.stepLabelSnapshot, auto.extraStepLabelSnapshots], [true, 'A', ['B']]);
  assert.equal(core.mrLessonLanes(graded).concept.auto, undefined);
  assert.equal(core.mrLessonLanes({ ...graded, lanes: { practice: { stepId: 'm', stepLabelSnapshot: '수동' } } }).practice.stepLabelSnapshot, '수동');
  assert.equal(core.mrLessonLanes({ stepId: 's', stepLabelSnapshot: 'S', lanes: { concept: { stepId: '', stepLabelSnapshot: '' } } }).concept.stepId, '');
});
