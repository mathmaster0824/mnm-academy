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

test('not-studied, unrecorded and studied are three different states and nothing stored is lost', () => {
  const status = rec => Object.values(core.mrLessonLanes(rec)).map(part => part.status);
  assert.deepEqual(status({}), ['', '']);
  assert.deepEqual(status({ stepId: 's' }), ['done', '']);
  assert.deepEqual(status({ lanes: { concept: { status: 'done' }, practice: { status: 'skipped' } } }), ['done', 'skipped']);
  const rec = Object.freeze({ stepId: 's', stepLabelSnapshot: 'S', lessonDetail: 'd', lanes: { concept: { status: 'skipped' } } });
  const part = core.mrLessonLanes(rec).concept;
  assert.deepEqual([part.stepId, part.kept.stepId, part.kept.lessonDetail], ['', 's', 'd']);
  assert.deepEqual(core.mrLessonLines(rec, label), []);
  // 다시 진행으로 바꾸면 적어 둔 내용이 그대로 돌아온다.
  assert.equal(core.mrLessonLanes({ ...rec, lanes: { concept: { status: 'done' } } }).concept.stepId, 's');
});
test('a not-studied day is left out of monthly progress instead of counting as zero', () => {
  const off = { concept: { status: 'skipped' }, practice: { status: 'skipped' } };
  const { data, text, conflicts } = month([{ lanes: { concept: { stepId: 'a', stepLabelSnapshot: '제곱근' }, practice: { status: 'skipped' } } }, { dailyTestScore: 90, lanes: off }, { attendance: '결석', lanes: off }, {}]);
  assert.deepEqual(data.laneSkips, { practice: 2, concept: 1 });
  assert.deepEqual(data.progress.map(row => row.step), ['제곱근']);
  assert.match(text, /· 미진행\(진도 평가에서 제외\): 개념학습 1일, 유형학습 2일/);
  assert.match(data.nextDirection[0], /개념학습 제곱근\)/);
  assert.equal(data.scores.average, 90);
  assert.deepEqual(conflicts, []);
  assert.equal(month([{ stepId: 's' }]).data.laneSkips, undefined);
});
test('grading on a not-studied lane waits for the director and asks again only when grading grows', () => {
  const row = n => ({ p: { round: 'practice', pdfPage: 1, firstCount: n, progressLabel: 'P' } });
  const rec = (n, more) => ({ textbookProgress: row(n), lanes: { practice: { status: 'skipped', ...more } } });
  assert.deepEqual(core.mrLaneConflicts(rec(3)), ['유형학습']);
  assert.deepEqual(core.mrLessonLines(rec(3), label), []);
  const kept = { skipChecked: core.mrGradedMark(rec(3), 'practice') };
  assert.deepEqual(core.mrLaneConflicts(rec(3, kept)), []);
  assert.deepEqual(core.mrLaneConflicts(rec(5, kept)), ['유형학습']);
  assert.deepEqual(core.mrLaneConflicts({ textbookProgress: { p: { round: 'concept', firstCount: 1 } }, lanes: { practice: { status: 'skipped' } } }), []);
  assert.deepEqual(core.mrLaneConflicts({ textbookProgress: { p: { round: 'practice', secondCount: 2 } }, lanes: { practice: { status: 'skipped' } } }), ['유형학습']);
  const built = month([rec(3)]);
  assert.deepEqual([built.conflicts, built.data.laneSkips], [['12/1 유형학습'], undefined]);
});
