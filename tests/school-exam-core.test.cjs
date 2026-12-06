const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../preview/school-exam-core');

test('exam schedule defaults use actual period and secondary roster uses existing IDs',()=>{
  const exams=[
    core.schedule({id:'middle-final',school:'장원중',grade:2,examName:'기말고사'},'2027-02-05'),
    core.schedule({id:'middle-midterm',school:'장원중학교',grade:2,examName:'중간고사'},'2026-11-05')
  ];
  const period=core.activePeriod(exams,'2027-02-01');
  assert.deepEqual(period,{year:2026,semester:2,kind:'final'});
  const grouped=core.visibleRoster([
    {id:'s1',name:'2학년',grade:'중2',school:'장원중학교'},
    {id:'s2',name:'3학년',grade:'중3',school:'장원중'},
    {id:'s3',grade:'중1',school:'장원중',status:'withdrawn'},
    {id:'other',name:'고등학생',grade:'고1',school:'합성고등학교'}
  ],exams,period);
  const school=grouped.find(row=>row.key==='장원중');
  assert.deepEqual(school.grades.map(row=>row.grade),[3,2]);
  assert.deepEqual(school.grades[1].students.map(row=>row.id),['s1']);
  assert.deepEqual(school.grades[1].exams.map(row=>row.id),['middle-final']);
  assert.equal(grouped.find(row=>row.key==='합성고').level,'고등학교');
});

test('manifest validates source pages and requires exact approved version selection',()=>{
  const hash='a'.repeat(64), page={hash,sourcePage:2,rotation:90};
  const input={pages:[page],assets:{[hash]:{type:'application/pdf',name:'test.pdf',count:6,size:3000}},
    paperId:'existing-exam-id',paperRevision:2,expected:6};
  assert.deepEqual(core.manifest(input).pages,[page]);
  assert.equal(core.manifest(input).paperRevision,2);
  assert.throws(()=>core.manifest({...input,paperRevision:''}),/판본/);
  assert.throws(()=>core.manifest({...input,pages:[page,page]}),/중복/);
  assert.throws(()=>core.manifest({...input,pages:[{...page,sourcePage:7}]}),/페이지/);
});

test('point ranges retain unanswered and uncertain outcomes and reject invalid partial points',()=>{
  const items=[{id:'x',itemOrder:1,points:4,problemId:'problem-a'},{id:'y',itemOrder:2,points:6,problemId:'problem-b'},{id:'z',itemOrder:3,points:2,problemId:'problem-c'}];
  const rows=[{id:'x',state:'partial',earned:'3.5'},{id:'y',state:'unclear'},{id:'z',state:'wrong'}];
  const result=core.evaluation(rows,items,{next:'연립방정식 복습'});
  assert.deepEqual(result.scoreRange,[3.5,9.5]);
  assert.equal(result.itemResults.y.earned,null);
  assert.equal(result.itemResults.x.problemId,'problem-a');
  assert.throws(()=>core.evaluation(rows.slice(1),items,{}),/전체 문항/);
  assert.throws(()=>core.evaluation([{...rows[0],earned:4},...rows.slice(1)],items,{}),/부분점수/);
});

test('archive filters combine dimensions and accept multiple values within each filter',()=>{
  const rows=[{year:2024,school:'A',grade:1},{year:2025,school:'A',grade:2},{year:2025,school:'B',grade:2}];
  assert.deepEqual(core.filterArchive(rows,{year:['2024','2025'],school:['A'],grade:['2']}),[rows[1]]);
  assert.equal(core.filterArchive(rows,{year:[],school:['A','B']}).length,3);
});
