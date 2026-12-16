const assert = require('node:assert/strict');
const { test } = require('node:test');
const { reviewedQuestions, pageSummary, applyPageMarks, checkRanges, bookProgress, dailyLines } = require('../textbook-page-progress');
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
