const assert = require('node:assert/strict');
const { test } = require('node:test');
const { reviewedQuestions, pageSummary, applyPageMarks, dayCounts, bankQuestion, bankLayout, checkRanges, bookProgress, dailyLines } = require('../textbook-page-progress');
const { forecast } = require('../lesson-planner');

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

test('keeps the first result, records every retry even with the same mark, and separates input mistakes', () => {
  const { items } = reviewedQuestions([draft('a', '1', 'p1'), draft('b', '2', 'p2')]);
  const first = applyPageMarks({}, items, { a: 'X', b: '' }, '2026-12-13', 't1', 'c1');
  assert.deepEqual([first.firstCount, first.retryCount, first.correctedCount], [1, 0, 0]);
  const again = applyPageMarks(first.marks, items, { a: 'retry:X', b: 'X' }, '2026-12-14', 't2', 'c1');
  assert.deepEqual([again.firstCount, again.retryCount, again.correctedCount], [1, 1, 0]);
  const solved = applyPageMarks(again.marks, items, { a: 'retry:O', b: 'fix:O' }, '2026-12-15', 't3', 'c1');
  assert.deepEqual([solved.firstCount, solved.retryCount, solved.correctedCount], [0, 1, 1]);
  assert.deepEqual(solved.marks, {
    a: { mark: 'O', firstMark: 'X', firstAt: 't1', firstDate: '2026-12-13', firstClassId: 'c1',
      retries: [{ mark: 'X', at: 't2', date: '2026-12-14', classId: 'c1' }, { mark: 'O', at: 't3', date: '2026-12-15', classId: 'c1' }] },
    b: { mark: 'O', firstMark: 'O', firstAt: 't2', firstDate: '2026-12-14', firstClassId: 'c1', fixes: [{ from: 'X', to: 'O', at: 't3', date: '2026-12-15' }] },
  });
  assert.equal(first.marks.a.mark, 'X');
  // 재풀이 결과를 잘못 눌렀을 때는 마지막 재풀이만 고치고 최초 정오답은 지킨다.
  const fixed = applyPageMarks(solved.marks, items, { a: 'fix:X' }, '2026-12-15', 't4', 'c1').marks.a;
  assert.deepEqual([fixed.firstMark, fixed.mark, fixed.retries.map(row => row.mark)], ['X', 'X', ['X', 'X']]);
  // 선택하지 않음·같은 값 고침·채점 전 다시 풀이·채점 후 최초 값은 아무것도 바꾸지 않는다.
  for (const values of [{}, { a: '', b: '' }, { a: 'fix:O' }, { a: 'O', b: 'X' }]) {
    assert.deepEqual(applyPageMarks(solved.marks, items, values, '2026-12-16', 't5'), { marks: solved.marks, firstCount: 0, retryCount: 0, correctedCount: 0 });
  }
  assert.deepEqual(applyPageMarks({}, items, { a: 'retry:O', b: 'fix:O' }, '2026-12-16', 't5').marks, {});
  // 예전 방식으로 정정된 기록의 최초 정오답은 그대로다.
  const legacy = { a: { mark: 'O', firstMark: 'X', firstAt: 't0', firstDate: '2026-12-01', changedAt: 't1', changedDate: '2026-12-02' } };
  assert.equal(applyPageMarks(legacy, items, { a: 'fix:X' }, '2026-12-16', 't5').marks.a.firstMark, 'X');
});

test('day counts come from the marks, so repeated saves and fixes on the same day never drift', () => {
  const { items } = reviewedQuestions([draft('a', '1', 'p1'), draft('b', '2', 'p2')]);
  let { marks } = applyPageMarks({}, items, { a: 'X', b: 'X' }, '2026-12-14', 't1', 'c1');
  assert.deepEqual(dayCounts(marks, '2026-12-14', 'c1'), { firstCount: 2, firstCorrect: 0, retryCount: 0, retryCorrect: 0, secondCount: 0, secondCorrect: 0 });
  marks = applyPageMarks(marks, items, { a: 'fix:O', b: 'retry:O' }, '2026-12-14', 't2', 'c1').marks;
  assert.deepEqual(dayCounts(marks, '2026-12-14', 'c1'), { firstCount: 2, firstCorrect: 1, retryCount: 1, retryCorrect: 1, secondCount: 0, secondCorrect: 0 });
  assert.deepEqual(dayCounts(marks, '2026-12-14', 'c2'), { firstCount: 0, firstCorrect: 0, retryCount: 0, retryCorrect: 0, secondCount: 0, secondCorrect: 0 });
  assert.deepEqual(dayCounts(marks, '2026-12-15', 'c1'), { firstCount: 0, firstCorrect: 0, retryCount: 0, retryCorrect: 0, secondCount: 0, secondCorrect: 0 });
  assert.deepEqual(dailyLines({ a: { round: 'concept', book: '책', unit: '정수', printedPage: 9, ...dayCounts(marks, '2026-12-14', 'c1'), correctedCount: 1 },
    b: { round: 'concept', book: '책', pdfPage: 3, ...dayCounts({}, '2026-12-14'), correctedCount: 1 } }),
    ['· 개념회독: 책 · 정수 · 9쪽 · 새 풀이 2문항 (정답 1) · 오답 정정 1문항 (정답 1)']);
});

test('same-day correction and second-round study are separate, and only an input mistake clears a first error', () => {
  const { items } = reviewedQuestions([draft('a', '1', 'p1')]);
  let { marks } = applyPageMarks({}, items, { a: 'X' }, '2026-12-14', 't1', 'c1');
  marks = applyPageMarks(marks, items, { a: 'retry:O' }, '2026-12-14', 't2', 'c1').marks;
  assert.deepEqual([marks.a.firstMark, marks.a.retries[0].pass], ['X', undefined]);
  marks = applyPageMarks(marks, items, { a: 'second:X' }, '2027-01-10', 't3', 'c1').marks;
  assert.deepEqual([marks.a.firstMark, marks.a.mark, marks.a.retries[1].pass], ['X', 'X', 2]);
  const day = dayCounts(marks, '2027-01-10', 'c1');
  assert.deepEqual([day.retryCount, day.secondCount, day.secondCorrect], [0, 1, 0]);
  assert.match(dailyLines({ a: { round: 'practice', book: '책', pdfPage: 3, ...day } })[0], /2회독 재풀이 1문항 \(정답 0\)$/);
  // 방금 누른 2회독 결과를 고쳐도 2회독 기록으로 남는다.
  assert.deepEqual(applyPageMarks(marks, items, { a: 'fix:O' }, '2027-01-10', 't4', 'c1').marks.a.retries[1], { mark: 'O', at: 't3', date: '2027-01-10', classId: 'c1', pass: 2 });
  const cleared = applyPageMarks(marks, items, { a: 'first:O' }, '2027-01-10', 't4', 'c1');
  assert.deepEqual([cleared.marks.a.firstMark, cleared.marks.a.mark, cleared.correctedCount, cleared.marks.a.fixes[0].from], ['O', 'X', 1, 'X']);
});

test('registered problem-bank books give pages, sections and the same question shape', () => {
  const row = (page, no, group, status = 'active') => ({ sourcePage: page, sourceProblemNo: String(no), problemNo: group + ' ' + no + '번', middleUnit: '삼각형', status });
  const rows = [row(9, 1, '1단원 01 이등변삼각형'), row(10, 2, '1단원 01 이등변삼각형'), row(12, 1, '1단원 02 활용'), row(13, 2, '1단원 02 활용', 'deleted')];
  assert.deepEqual(bankLayout(rows), { count: 3, pageCount: 12, ranges: [{ start: 9, end: 10 }, { start: 12, end: 12 }], collisions: 0,
    sections: [{ name: '1단원 01 이등변삼각형', page: 9 }, { name: '1단원 02 활용', page: 12 }] });
  assert.equal(bankLayout([row(1, 1, '중'), row(1, 1, '상')]).collisions, 1);
  const { items } = reviewedQuestions([bankQuestion('TW-2', rows[1]), bankQuestion('TW-1', { ...rows[0], sourcePage: 10 }), bankQuestion('TW-9', { ...rows[3] })]);
  assert.deepEqual(items, [{ id: 'TW-1', problemId: 'TW-1', number: '1', unit: '삼각형' }, { id: 'TW-2', problemId: 'TW-2', number: '2', unit: '삼각형' }]);
});

test('allows separated PDF ranges and rejects overlaps, unknown STEPs and out-of-file pages', () => {
  const sources=[{id:'vol1',pageCount:20},{id:'vol2',pageCount:10}];
  const steps=[{id:'s1'}];
  const valid=[{sourceId:'vol1',start:3,end:4,stepId:'s1'},{sourceId:'vol2',start:2,end:3,stepId:'s1'}];
  assert.deepEqual(checkRanges(valid,sources,steps),valid);
  for(const range of [{sourceId:'vol1',start:4,end:5,stepId:'s1'},{sourceId:'vol2',start:11,end:12,stepId:'s1'},{sourceId:'vol2',start:6,end:7,stepId:'unknown'}]) {
    assert.throws(()=>checkRanges([...valid,range],sources,steps));
  }
});

test('checks the first unresolved page across PDFs and credits a STEP only after its complete reviewed scope', () => {
  const ranges=[{sourceId:'vol1',start:3,end:4,stepId:'s1'},{sourceId:'vol2',start:2,end:2,stepId:'s2'}];
  const row=(sourceId,pdfPage,mark,reviewed,firstDate='2026-12-09')=>({sourceId,pdfPage,reviewed,identity:[{id:'a',number:'2'}],marks:{a:{mark,firstDate,firstClassId:'class'}}});
  const all=[row('vol1',3,'X',true),row('vol2',2,'O',true,'2026-12-10')];
  const progress=bookProgress(ranges,all);
  assert.equal(progress.complete,2);
  assert.equal(progress.total,3);
  assert.deepEqual(progress.next,{sourceId:'vol1',pdfPage:4,printedPage:null,number:'',needsReview:true});
  assert.deepEqual(progress.steps,[{stepId:'s2',date:'2026-12-10',classIds:['class']}]);
  const finished=bookProgress(ranges,[...all,{...row('vol1',4,'O',true),reviewedDate:'2026-12-14'}]);
  assert.equal(finished.complete,3);
  assert.equal(finished.next,undefined);
  assert.deepEqual(finished.steps[0],{stepId:'s1',date:'2026-12-14',classIds:[]});
});

test('textbook evidence moves automatic STEPs and preserves a manual lock without consuming another class date', () => {
  const steps=['s1','s2','s3'].map(id=>({id,name:id}));
  const lock={'2026-12-16':[steps[2]]};
  const args={student:{tracks:{currentConcept:{courseId:'course',startDate:'2026-12-14',startStepId:'s1',stepsPerLesson:1,overrides:lock}}},
    trackId:'currentConcept',courses:[{id:'course',steps}],cls:{id:'class',dayGroup:'mon-wed'},records:[],today:'2026-12-14'};
  const result=forecast({...args,textbookSteps:[{stepId:'s1',date:'2026-12-14',classIds:['other']},{stepId:'s2',date:'2026-12-15',classIds:['class']}]});
  assert.equal(result.completed,1);
  assert.deepEqual(result.rows.map(row=>[row.date,row.source,row.steps.map(step=>step.id)]),[
    ['2026-12-14','auto',['s2']],['2026-12-16','manual',['s3']],
  ]);
  assert.deepEqual(args.student.tracks.currentConcept.overrides,lock);
});

test('daily report preserves edition, rounds, PDF/printed page and first-versus-corrected counts', () => {
  const edition='수학 익힘책 · 중1 · 1학기 · 2026 판';
  assert.deepEqual(dailyLines({a:{round:'concept',book:edition,unit:'정수',printedPage:9,firstCount:3,correctedCount:1},
    b:{round:'practice',book:edition,unit:'정수',pdfPage:7,firstCount:1}, c:{round:'practice',book:edition,firstCount:0}}),[
    '· 개념회독: '+edition+' · 정수 · 9쪽 · 새 풀이 3문항 · 정정 1문항',
    '· 유형회독: '+edition+' · 정수 · PDF 7쪽 · 새 풀이 1문항',
  ]);
});

test('page assignment appends to existing homework without duplicate lines and keeps edition and source page',()=>{
 const {appendHomeworkLine,pageHomeworkLine}=require('../textbook-page-progress');
 const line=pageHomeworkLine({title:'쎈',grade:'중1',edition:'2022 개정'},{id:'pdf1',fileName:'학생용.pdf'},12,9);
 assert.equal(line,'쎈 · 중1 · 2022 개정 / 학생용.pdf / 9쪽 (PDF 12쪽)');
 assert.equal(appendHomeworkLine('기존 과제',line),'기존 과제\n'+line);
 assert.equal(appendHomeworkLine('기존 과제\n'+line,line),'기존 과제\n'+line);
 assert.equal(appendHomeworkLine('',line),line);
});
