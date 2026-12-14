const assert = require('node:assert/strict');
const {test} = require('node:test');
const core = require('../preview/type-learning-core');

function transfer() {
  const sourceRevision = 'integration-candidate-1-'+Array.from({length:17},()=> 'f'.repeat(64)).join('.');
  return {dataset:'mnm-taxonomy-approved-transfer', schemaVersion:1, productionApproved:false, sourceRevision,
    courses:[{id:'M1-1',name:'합성 중1-1'}], mergedIds:{OLD:'A'},
    records:[
      {id:'A',kind:'type',courseId:'M1-1',name:'개념 A',stage:'개념',status:'approved',bookmarkAreaIds:['bm-A'],
        skillIds:['S'],prerequisiteTypeIds:['B'],representativeQuestion:{prompt:'합성 문항 A',answer:'비공개 정답',reviewStatus:'approved'}},
      {id:'B',kind:'type',courseId:'M1-1',name:'유형 B',stage:'유형',status:'approved',prerequisiteTypeIds:['A'],prerequisiteSkillIds:['S']},
      {id:'C',kind:'type',courseId:'M1-1',name:'심화 C',stage:'심화',status:'approved',representativeQuestion:{prompt:'초안',reviewStatus:'pending'}},
      {id:'S',kind:'skill',courseId:'M1-1',name:'기술 S',stage:'',status:'approved'}
    ]};
}

test('imports only approved records and strips answers, solutions and draft prompts',async()=>{
  const source = transfer();
  const data = core.readApproved(source);
  assert.equal(data.sourceRevision,source.sourceRevision);
  assert.deepEqual(data.records.map(row=>row.id),['A','B','C','S']);
  assert.deepEqual(data.records[0].bookmarkAreaIds,['bm-A']);
  const sampleId = 'representative:' + await core.digest('합성 문항 A');
  assert.deepEqual(await core.representative(data.records[0]),{id:sampleId,typeIds:['A'],
    prompt:'합성 문항 A',source:'approved-representative',sourceRef:'A'});
  assert.equal(await core.representative(data.records[2]),null);
  for (const change of [v=>v.records[0].status='candidate',v=>v.records[0].stage='기본',
    v=>v.records[0].prerequisiteTypeIds=['S'],v=>v.records.push(v.records[0]),v=>v.mergedIds.B='A']) {
    const invalid = transfer();
    change(invalid);
    assert.throws(()=>core.readApproved(invalid));
  }
  assert.equal(source.records[0].representativeQuestion.answer,'비공개 정답');
});

test('chunked Korean catalog round trips without broken UTF-8',()=>{
  const source = transfer();
  for(let i=0;i<80;i++) source.records.push({...source.records[0],id:'large'+i,
    representativeQuestion:{prompt:'한글。'.repeat(1400),reviewStatus:'approved'}});
  const data = core.readApproved(source);
  const chunks = core.catalogChunks(data);
  assert.ok(chunks.length>2 && chunks.every(chunk=>Buffer.byteLength(chunk)<=150000));
  assert.deepEqual(core.readApproved(JSON.parse(chunks.join(''))),data);
});

test('traffic lights have no scoring calculation and mark manual colors explicitly',()=>{
  assert.deepEqual(core.signalFor([],null),{status:'unlearned',source:'record-presence'});
  const history = Array.from({length:80},()=>({outcome:'correct'}));
  assert.deepEqual(core.signalFor(history,null),{status:'insufficient',source:'record-presence'});
  assert.deepEqual(core.signalFor(history,'weak'),{status:'weak',source:'manual-preview'});
  assert.equal(core.signalFor(history,'incorrect-color').status,'insufficient');
});

test('first attempt accuracy uses the approved cutoffs and holds when fewer than five questions were graded',()=>{
  const date='2026-12-14T08:00:00Z';
  const attempts=(count,correct)=>Array.from({length:count},(_,i)=>({kind:'first',outcome:i<correct?'correct':'wrong',problemId:'p'+i,recordedAt:date}));
  assert.equal(core.firstAttemptAccuracy([]).status,'unlearned');
  assert.equal(core.firstAttemptAccuracy(attempts(4,4)).status,'insufficient');
  assert.equal(core.firstAttemptAccuracy(attempts(10,9)).status,'stable');
  assert.equal(core.firstAttemptAccuracy(attempts(10,8)).status,'good');
  assert.equal(core.firstAttemptAccuracy(attempts(5,3)).status,'improve');
  assert.equal(core.firstAttemptAccuracy(attempts(10,5)).status,'focus');
  const first=attempts(5,3);
  const second=[{...first[3],kind:'retest',outcome:'correct'}, {...first[4],kind:'similar',outcome:'correct'},
    {...first[3],outcome:'correct',recordedAt:'2026-12-15T08:00:00Z'}, {...first[3],kind:'correction',outcome:'correct'},
    {...first[3],outcome:'wrong'}];
  assert.deepEqual(core.firstAttemptAccuracy([...second,...first]),{status:'improve',correct:3,total:5,percent:60});
});

test('first-attempt reporting excludes unknown grades and uses submission time when a grade was delayed',()=>{
  const attempt={kind:'first',problemId:'p',outcome:'wrong',attemptedAt:'2026-12-12',recordedAt:'2026-12-14'};
  const result=core.firstAttemptAccuracy([attempt,{...attempt,outcome:'correct',attemptedAt:'2026-12-13',recordedAt:'2026-12-13'},
    {...attempt,problemId:'p2',outcome:'pending'}, {...attempt,problemId:'p3',outcome:'correct',recordedAt:null,attemptedAt:null}]);
  assert.deepEqual(result,{status:'insufficient',correct:0,total:1,percent:0});
});

test('prerequisites expose approved type and skill paths and stop at cycles',()=>{
  const data = core.readApproved(transfer());
  assert.deepEqual(core.prerequisites('A',data).map(({row,path})=>[row.kind,path]),[['type',['A','B']],['skill',['A','B','S']]]);
  assert.equal(core.resolveId(data.mergedIds,'OLD'),'A');
  assert.equal(core.resolveId(data.mergedIds,'constructor'),'constructor');
});

test('worksheet assigns overlaps without duplication and reports shortages',async()=>{
  const data = core.readApproved(transfer());
  const choices = [
    {id:'joint',typeIds:['A','B'],prompt:'joint',source:'repository',sourceRef:'joint'},
    await core.representative(data.records[0])
  ];
  choices.push({...choices[1],id:'different-id',prompt:'합성  문항 A'});
  const full = core.makeWorksheet([{typeId:'A',count:1},{typeId:'B',count:1}],choices,data);
  assert.deepEqual(full.items.map(row=>[row.typeId,row.problemId]),[['A',choices[1].id],['B','joint']]);
  assert.deepEqual(full.items[0].skillIds,['S']);
  assert.deepEqual(full.shortages,[]);
  assert.equal(core.makeWorksheet([{typeId:'A',count:3}],choices,data).shortages[0].available,2);
  assert.throws(()=>core.makeWorksheet([{typeId:'S',count:1}],choices,data));
});

test('repository prompts require active text, matching IDs and no image dependencies',()=>{
  const entry = {status:'active',problemText:'합성 문제',primaryTypeId:'A',answer:'보호'};
  const candidate = core.repositoryProblem('doc_A',entry,['B','A']);
  assert.deepEqual(candidate,{id:'doc_A',typeIds:['A'],prompt:'합성 문제',source:'repository',sourceRef:'doc_A'});
  assert.equal(core.repositoryProblem('doc_A',{...entry, imageUrl:'/diagram.png'},['A']),null);
  assert.equal(core.repositoryProblem('doc_A',{...entry, status:'draft'},['A']),null);
  assert.equal(core.repositoryProblem('doc_A',entry,['B']),null);
});

test('homework answers contribute only graded evidence in approved TYPE and SKILL IDs',()=>{
  const catalog=core.readApproved(transfer());
  const first={source:'problem-repository',studentIds:['stu'],problems:[{problemId:'one'},{problemId:'unapproved'},{problemId:'pending'}]};
  const retry={source:'problem-repository',studentIds:['stu'],problems:[{problemId:'one'}],attemptKind:'retest',parentSubmissionId:'sub-first'};
  const assignments=new Map([['first',first],['retry',retry]]);
  const problems=new Map([['one',{primaryTypeId:'OLD',skillIds:['S','DRAFT-S'],answer:'protected'}],
    ['unapproved',{primaryTypeId:'DRAFT'}],['pending',{primaryTypeId:'A'}]]);
  const submitted={studentId:'stu',gradingSchema:'private-v1',originalAnswers:['not returned']};
  const history=core.homeworkAttempts('stu',[
    {...submitted,id:'sub-first',assignmentId:'first',autoResults:[{state:'correct'},{state:'wrong'},{state:'pending'}],
      review:{finalResults:[{state:'wrong'},{state:'wrong'},{state:'pending'}]}},
    {...submitted,id:'sub-second',assignmentId:'retry',autoResults:[{state:'correct'}]},
    {...submitted,id:'sub-other',studentId:'other',assignmentId:'first',autoResults:[{state:'wrong'}]},
  ],assignments,problems,catalog);
  assert.deepEqual(history.map(({kind,outcome,typeId,skillIds})=>[kind,outcome,typeId,skillIds]),
    [['first','wrong','A',['S']],['retest','correct','A',['S']]]);
  assert.equal(history[1].relatedSubmissionId,'sub-first');
  assert.ok(history.every(row=>!Object.hasOwn(row,'answer')&&!Object.hasOwn(row,'originalAnswers')));
  assert.equal(core.signalFor(history,null).status,'insufficient');
});

test('approved textbook occurrence IDs are retained through original grading and retest without unrelated skills',()=>{
  const source=transfer();
  source.records.push({id:'unrelated-skill',courseId:'M1-1',kind:'skill',name:'다른 문제 기술',status:'approved'});
  const catalog=core.readApproved(source);
  const assignment={source:'problem-repository',studentIds:['stu'],problems:[{problemId:'original'}]};
  const assignments=new Map([['homework',assignment],['retry',{...assignment,attemptKind:'retest',parentSubmissionId:'first'}]]);
  const problems=new Map([['original',{status:'active',problemText:'문항',sourceOccurrences:[
    {textbookLearning:{typeIds:['OLD'],skillIds:['S','not-approved']}},
    {textbookLearning:{typeIds:['B'],skillIds:['unrelated-skill']}}
  ]}]]);
  const submissions=[{id:'first',assignmentId:'homework',studentId:'stu',gradingSchema:'private-v1',autoResults:[{state:'wrong'}]},
    {id:'second',assignmentId:'retry',studentId:'stu',gradingSchema:'private-v1',autoResults:[{state:'correct'}]}];
  const rows=core.homeworkAttempts('stu',submissions,assignments,problems,catalog);
  assert.deepEqual(rows.map(({problemId,typeId,skillIds,kind})=>[problemId,typeId,skillIds,kind]),[
    ['original','A',['S'],'first'],['original','A',['S'],'retest']
  ]);
  assert.equal(core.repositoryProblem('original',problems.get('original'),['OLD']).typeIds[0],'OLD');
});

test('monthly evidence uses Korea month, deduplicates attempts and omits candidates, other students and ungraded outcomes',()=>{
  const catalog=core.readApproved(transfer());
  const row={studentId:'stu',typeId:'OLD',recordedAt:'2026-11-30T15:00:00Z',outcome:'wrong',kind:'first',id:'one'};
  const rows=core.monthlyEvidence('stu','2026-12',[
    row,row,{...row,id:'two',kind:'retest',outcome:'correct'},
    {...row,id:'three',kind:'similar',outcome:'correct'},
    {...row,id:'old',recordedAt:'2026-11-30T14:59:59Z'},
    {...row,id:'pending',outcome:'pending'}, {...row,id:'foreign',studentId:'another'},
    {...row,id:'unapproved',typeId:'DRAFT'}, {...row,id:'skill',typeId:'S'},
  ],catalog);
  assert.deepEqual(rows,[{typeId:'A',courseId:'M1-1',name:'개념 A',stage:'개념',
    first:{correct:0,wrong:1},retest:{correct:1,wrong:0},similar:{correct:1,wrong:0}}]);
});

test('attempt types retain independent identities and require related evidence',async()=>{
  const data = core.readApproved(transfer());
  const choices = [await core.representative(data.records[0]),{id:'new-A',typeIds:['A'],prompt:'변형',source:'repository',sourceRef:'new-A'}];
  const items = core.makeWorksheet([{typeId:'A',count:2}],choices,data).items;
  const sheet = {id:'worksheet',studentId:'student',classId:'class',catalogVersionId:'rev',items};
  const base = {id:'first-id',sheet,item:items[0],kind:'first',outcome:'wrong',help:'unknown',attempts:[]};
  const first = core.makeAttempt(base);
  assert.throws(()=>core.makeAttempt({...base,attempts:[first]}),/이미/);
  assert.throws(()=>core.makeAttempt({...base,kind:'retest',related:{...first,studentId:'other'}}),/같은 학생/);
  const retest = core.makeAttempt({...base,id:'retry-id',kind:'retest',outcome:'correct',related:first});
  assert.equal(retest.relatedAttemptId,first.id);
  const similar = {...base,id:'similar-id',kind:'similar',item:items[1],outcome:'correct',related:first};
  assert.throws(()=>core.makeAttempt(similar),/유사 관계/);
  assert.throws(()=>core.makeAttempt({...similar,item:items[0],confirmedSimilar:true}),/다른 원문항/);
  assert.equal(core.makeAttempt({...similar,confirmedSimilar:true}).relationEvidence,'director-confirmed');
  assert.equal(first.outcome,'wrong');
});

test('projects the original answer, human check and each paper correction without counting them as new attempts',()=>{
  const catalog=core.readApproved(transfer());
  const marks=(...states)=>states.map(state=>({state}));
  const assignments=new Map([
    ['first',{source:'problem-repository',studentIds:['stu'],classId:'c',problems:[{problemId:'qA'},{problemId:'qB'},{problemId:'qC'}]}],
    ['retest',{source:'problem-repository',studentIds:['stu'],attemptKind:'retest',parentSubmissionId:'sub1',problems:[{problemId:'qA'}]}],
    ['other',{source:'problem-repository',studentIds:['other'],problems:[{problemId:'qA'}]}],
  ]);
  const problems=new Map([
    ['qA',{primaryTypeId:'OLD',skillIds:['S','DRAFT'],answer:'must stay private'}],
    ['qB',{primaryTypeId:'B',skillIds:['S']}],['qC',{primaryTypeId:'UNAPPROVED',skillIds:['S']}],
  ]);
  const base={studentId:'stu',gradingSchema:'private-v1',submittedAt:'2026-12-01T00:00:00Z'};
  const submissions=[
    {...base,id:'sub1',assignmentId:'first',autoResults:marks('wrong','pending','correct'),
      review:{finalResults:marks('wrong','wrong','correct'),finalizedAt:'2026-12-02T00:00:00Z'}},
    {...base,id:'sub2',assignmentId:'retest',autoResults:marks('correct'),gradedAt:'2026-12-04T00:00:00Z'},
    {...base,id:'bad',assignmentId:'other'}, {...base,id:'bad2',studentId:'other',assignmentId:'first'},
  ];
  const events=new Map([['sub1',[
    {id:'initial',kind:'auto-initial',gradedAt:'2026-12-01T00:01:00Z',results:marks('wrong','pending','correct')},
    {id:'round1',kind:'correction',gradedAt:'2026-12-03T00:00:00Z',changes:[{index:0,outcome:'wrong'}]},
    {id:'work-review-one',kind:'work-review',gradedAt:'2026-12-03T00:00:00Z',results:[{index:2,level:'하'}]},
  ]]]);
  const snapshot=structuredClone(submissions);
  const history=core.gradingEvidence('stu',submissions,assignments,problems,events,catalog);
  assert.deepEqual(history.map(row=>[row.typeId,row.kind,row.outcome]),[
    ['A','first','wrong'],['A','correction','wrong'],['B','first','pending'],['B','review','wrong'],[null,'first','correct'],['A','retest','correct'],
  ]);
  assert.deepEqual(history[0].skillIds,['S']);
  assert.deepEqual(history[4].skillIds,[]);
  assert.ok(!JSON.stringify(history).includes('must stay private'));
  const summary=core.evidenceSummary([...history,...history],catalog,[]);
  assert.deepEqual(summary.map(({type,unresolved,first,retest,signal,relatedSkills})=>[type.id,unresolved,first,retest,signal.status,relatedSkills.map(skill=>skill.id)]),
    [['A',0,1,1,'insufficient',[]],['B',1,0,0,'insufficient',['S']]]);
  assert.deepEqual(submissions,snapshot);
  assert.equal(core.gradingEvidence('stu',submissions,assignments,problems,events,null).length,history.length);
});

test('worksheet results keep similar attempts separated and retests clear only the linked original',()=>{
  const catalog=core.readApproved(transfer());
  const common={studentId:'s',typeId:'A',skillIds:['S','DRAFT'],recordedAt:'2026-12-01T00:00:00Z'};
  const raw=[
    {...common,id:'orig',problemId:'q1',kind:'first',outcome:'wrong'},
    {...common,id:'different',problemId:'q2',kind:'first',outcome:'wrong'},
    {...common,id:'variant',problemId:'q3',kind:'similar',relatedAttemptId:'different',outcome:'correct'},
    {...common,id:'retry',problemId:'q1',kind:'retest',relatedAttemptId:'orig',outcome:'correct',recordedAt:'2026-12-02T00:00:00Z'},
    {...common,id:'other',studentId:'other',problemId:'q1',kind:'first',outcome:'wrong'},
  ];
  const history=core.worksheetEvidence('s',raw,catalog);
  const [type]=core.evidenceSummary(history,catalog,[{typeId:'A',color:'weak'}]);
  assert.equal(history.length,4);
  assert.equal(type.unresolved,1);
  assert.equal(type.similar,1);
  assert.equal(type.retest,1);
  assert.equal(type.first,2);
  assert.deepEqual(type.signal,{status:'weak',source:'manual-preview'});
});
