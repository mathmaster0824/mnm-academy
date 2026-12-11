const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');
const {draftFor, summarize, attemptsForBook} = require('../preview/book-completion');

const student={id:'student',name:'검증 학생'};
const track={id:'track',courseId:'course',textbookId:'book',book:'라쎈 2회독',startDate:'2026-12-10',
  done:true,doneDate:'2026-12-11',completedUnits:['단원 A','이전 교재의 단원']};
const report=draftFor(student,track,['단원 A','단원 B'],'공통수학1');

test('completion draft preserves the book and assignment identity and measures only mapped units',()=>{
  assert.equal(report.pass,2);
  assert.equal(report.trackId,track.id);
  assert.equal(report.studentId,student.id);
  assert.equal(report.textbookId,'book');
  assert.equal(report.unitCount,2);
  assert.equal(report.completedUnitCount,1);
  assert.equal(report.status,'draft');
  for(const book of ['라쎈','라쎈 1회독'])assert.equal(draftFor(student,{...track,book},[],'').pass,1);
  assert.equal(draftFor(student,{...track,done:false},[],''),null);
  assert.equal(draftFor(student,{...track,book:'라쎈 3회독'},[],''),null);
});

const ids=['p1','p2','p3','pUnlinked'];
const submit=(id,assignmentId,submittedAt,studentId='student')=>({id,assignmentId,studentId,submittedAt,gradingSchema:'private-v1'});
const assignment=extra=>({source:'problem-repository',studentIds:['student'],problems:ids.map(problemId=>({problemId})),...extra});
const graded=(id,kind,gradedAt,...marks)=>({id,kind,gradedAt,results:marks.map(state=>({state}))});

test('book report distinguishes original marks, same-day corrections and linked second-pass results',()=>{
  const submissions=[submit('original','a','2026-12-08T02:00:00Z'),submit('retest','r','2026-12-11T04:00:00Z'),
    submit('other','r','2026-12-11T04:00:00Z','different-student'),submit('similar','s','2026-12-11T04:00:00Z')];
  const assignments=new Map([['a',assignment()],['r',assignment({attemptKind:'retest',parentSubmissionId:'original'})],
    ['s',assignment({attemptKind:'similar'})]]);
  const problems=new Map(ids.map(problemId=>[problemId,{majorUnit:'단원 A',sourceOccurrences:[{textbookId:problemId==='pUnlinked'?'different-book':'book'}]}]));
  const events=new Map([['original',[
    graded('initial','auto-initial','2026-12-08T02:02:00Z','wrong','wrong','correct','correct'),
    {...graded('same-day','manual-review','2026-12-08T05:00:00Z','correct','wrong','correct','correct'),reason:'same-day-correction'},
    graded('later','manual-regrade','2026-12-10T05:00:00Z','wrong','correct','correct','correct'),
  ]],['retest',[graded('initial','auto-initial','2026-12-11T04:02:00Z','correct','wrong','wrong','correct')]]]);
  const scores=summarize(attemptsForBook(report,submissions,assignments,problems,events));
  assert.deepEqual(scores.first,{graded:3,correct:1});
  assert.deepEqual(scores.correction,{graded:3,correct:2});
  assert.deepEqual(scores.reread,{graded:2,correct:1});
  assert.equal(scores.uniqueProblems,3);
  assert.equal(scores.unresolved,1);
  assert.deepEqual(scores.units.map(row=>row.unit),['단원 A']);
});

test('a missing first mark, source ID or explicit link for multi-source questions remains unmeasured',()=>{
  const row=submit('first','a','2026-12-10T20:00:00Z');
  const assignments=new Map([['a',assignment()]]);
  const problems=new Map([['p1',{sourceOccurrences:[{textbookId:'book'},{textbookId:'other'}]}],
    ['p2',{sourceOccurrences:[{textbookId:'book'}]}]]);
  const events=new Map([['first',[graded('initial','auto-initial','2026-12-10T20:01:00Z','correct','pending'),
    graded('corrected','manual-review','2026-12-10T20:03:00Z','correct','correct')]]]);
  assert.equal(summarize(attemptsForBook(report,[row],assignments,problems,events)).uniqueProblems,0);
  assert.deepEqual(attemptsForBook({...report,textbookId:''},[row],assignments,problems,events),[]);
});

test('the director completion handler creates one draft and preserves other tracks and existing notes',async()=>{
  const script=readFileSync(require.resolve('../preview/book-completion'),'utf8');
  const progress='practiceProgress/student', reportKey='bookCompletionReports/student|track';
  const other={id:'another-book',book:'연산책',completedUnits:['단원 B']};
  const docs=new Map([[progress,{tracks:[{...track,done:false},other],lastViewed:'2026-12-10'}]]);
  const context={window:{},session:{mode:'director'},fauth:{currentUser:{uid:'test-director'}},
    studentById:()=>student,courseUnitsList:()=>['단원 A','단원 B'],courseById:()=>({name:'공통수학1'}),
    fsdb:{collection:name=>({doc:id=>`${name}/${id}`}),runTransaction:async updater=>updater({
      get:async id=>({exists:docs.has(id),data:()=>docs.get(id)}),set:(id,value)=>docs.set(id,value),
      update:(id,value)=>docs.set(id,{...docs.get(id),...value}),
    })}};
  runInNewContext(script,context);
  const {complete}=context.window.BookCompletion;
  assert.equal(await complete('student','track','2026-12-11'),true);
  assert.equal(docs.get(progress).tracks[0].done,true);
  assert.equal(docs.get(progress).tracks[1],other);
  assert.equal(docs.get(progress).lastViewed,'2026-12-10');
  const original=docs.get(reportKey);
  original.notes.directorComment='기존 기록';
  assert.equal(await complete('student','track','2026-12-12'),true);
  assert.equal(docs.get(reportKey),original);
  assert.equal(docs.get(reportKey).notes.directorComment,'기존 기록');
  assert.equal(docs.get(progress).tracks[0].doneDate,'2026-12-11');
  context.session.mode='student';
  assert.equal(await complete('student','another-book','2026-12-12'),false);
  assert.equal(docs.get(progress).tracks[1].done,undefined);
});
