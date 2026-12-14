const assert=require('node:assert/strict');
const {test}=require('node:test');
const {chooseDaily,recentTypes,defaults,scorePaper}=require('../daily-test.js');
const {isVerifiedAnswer}=require('../preview/type-learning-core.js');
const catalog={records:['previous','recent','weak'].map(id=>({id,kind:'type',status:'approved'})).concat({id:'unapproved',kind:'type',status:'draft'})};
const eligible={previous:['previous','unapproved'],recent:['recent'],weak:['weak']};
const problem=(id,prompt,...typeIds)=>({id,prompt,typeIds,source:'repository'});

test('reuses the signed-off allocation and rejects unknown grades and invalid counts',()=>{
  assert.deepEqual(defaults('초5'),{previous:4,recent:2,weak:2});
  assert.deepEqual(defaults('중3'),{previous:5,recent:3,weak:2});
  assert.deepEqual(defaults('고1'),defaults('중1'));
  assert.equal(defaults('기타'),null);
  assert.throws(()=>chooseDaily(catalog,{previous:-1,recent:2,weak:0},eligible,[]));
  assert.throws(()=>chooseDaily(catalog,{previous:9,recent:1,weak:2},eligible,[]));
});

test('fills overlapping allocations with unique approved questions only and reports shortages',()=>{
  const pool=[problem('overlap','같은 문제','previous','recent'),problem('same-copy',' 같은  문제 ','weak'),
    problem('specific','다른 문제','previous'),problem('draft','검수 대기 문항','unapproved'),
    {...problem('candidate','대표 문항 후보','recent'),source:'approved-representative'}];
  const result=chooseDaily(catalog,{previous:1,recent:1,weak:1},eligible,pool);
  assert.equal(result.items.length,2);
  assert.equal(result.missing,1);
  assert.ok(!result.items.some(row=>['draft','candidate'].includes(row.id)));
  assert.equal(new Set(result.items.map(row=>row.prompt.trim().replace(/\s+/g,' '))).size,2);
});

test('redistributes a shortage within enabled sources and does not fill from excluded sources',()=>{
  const pool=[problem('p1','승인 문항 A','previous'),problem('p2','승인 문항 B','previous'),problem('w','제외한 영역','weak')];
  const result=chooseDaily(catalog,{previous:1,recent:2,weak:0},eligible,pool);
  assert.equal(result.redistributed,1);
  assert.equal(result.missing,1);
  assert.deepEqual(result.items.map(row=>row.id),['p1','p2']);
});

test('recent evidence excludes resolved, future and other-class answers',()=>{
  const result=recentTypes([
    {classId:'class',chainId:'a',problemId:'q1',typeId:'resolved',outcome:'wrong',kind:'first',recordedAt:'2026-12-10T00:00:00Z'},
    {classId:'class',chainId:'a',problemId:'q1',typeId:'resolved',outcome:'correct',kind:'correction',recordedAt:'2026-12-11T00:00:00Z'},
    {classId:'class',chainId:'b',problemId:'q2',typeId:'remaining',outcome:'wrong',kind:'first',recordedAt:'2026-12-11T16:00:00Z'},
    {classId:'class',chainId:'b',problemId:'q3',typeId:'remaining',outcome:'correct',kind:'similar',recordedAt:'2026-12-12T08:00:00Z'},
    {classId:'class',chainId:'c',problemId:'q4',typeId:'future',outcome:'wrong',kind:'first',recordedAt:'2026-12-12T16:00:00Z'},
    {classId:'another',chainId:'c',problemId:'q5',typeId:'other',outcome:'wrong',kind:'first',recordedAt:'2026-12-12T03:00:00Z'},
  ],'2026-12-12','2026-12-13','class');
  assert.deepEqual(result,['remaining']);
});

test('a verification flag alone does not establish an answer',()=>{
  const key={verification:'director-confirmed-v1',verifiedAt:'2026-12-13'};
  assert.equal(isVerifiedAnswer({...key,answer:' '}),false);
  assert.equal(isVerifiedAnswer({...key,acceptedAnswers:['0']}),true);
  assert.equal(isVerifiedAnswer({answer:'5'}),false);
});

test('paper scoring uses item weights on the existing 100-point scale and distinguishes blank from zero',()=>{
  const items=[{points:3},{points:1}];
  assert.equal(scorePaper(items,['O','X']),75);
  assert.equal(scorePaper(items,['X','X']),0);
  assert.equal(scorePaper(items,['O','O']),100);
  assert.equal(scorePaper(items,['O','']),null);
});
