const assert = require('node:assert/strict');
const {test} = require('node:test');
const {forecast, saveSettings, saveOverride, batchStudentPlan} = require('../lesson-planner');

const steps = ['a','b','c','d','e','f'].map(id=>({id,name:'Unit 1 > STEP '+id}));
const courses = [{id:'original-course',steps}];
const cls = {id:'class',dayGroup:'mon-wed'};
const today = '2026-12-14'; // Monday
const trackId = 'currentConcept';
const settings = {courseId:courses[0].id,startDate:'2026-12-01',startStepId:'a',stepsPerLesson:'1'};
const student = saveSettings({},trackId,settings,courses);
const plan = (extra={})=>forecast({student,trackId,courses,cls,today,records:[],...extra});
const slots = result=>result.rows.map(row=>[row.date,...row.steps.map(step=>step.id)]);
const actual = (date,stepId,fields={})=>({date,stepId,attendance:'출석',...fields});

test('uses existing STEP ids and order on regular lessons, closure exceptions and actual make-up dates',()=>{
  assert.deepEqual(slots(plan()).slice(0,3),[[today,'a'],['2026-12-16','b'],['2026-12-21','c']]);
  assert.deepEqual(slots(plan({cls:{...cls,videoLessonSchedule:{
    breaks:[{start:today,end:'2026-12-18'}],extras:[{date:'2026-12-18',time:'15:30'}],
  }}})).slice(0,2),[['2026-12-18','a'],['2026-12-21','b']]);
});

test('recalculates from explicit recorded STEP ids including extras without crediting gaps, absences or future records',()=>{
  const records=[
    actual('2026-12-07','a',{extraSteps:['c','c']}),
    actual('2026-12-09','b',{attendance:'결석'}),
    actual(today,'e'),
    actual('2026-12-16','b'),
    actual('2026-12-07','f',{stepType:'유형'}),
  ];
  const snapshot=structuredClone(records);
  const result=plan({records});
  assert.equal(result.completed,3);
  assert.equal(result.remaining,3);
  assert.deepEqual(slots(result),[['2026-12-16','b'],['2026-12-21','d'],['2026-12-23','f']]);
  assert.deepEqual(records,snapshot);
  assert.deepEqual(slots(plan({records:records.filter(row=>row.stepId!=='e')}))[0],[today,'b']);
});

test('adding and reducing manual STEP counts moves later automatic dates and can be returned to auto',()=>{
  let updated=saveOverride(student,trackId,today,['b','a'],courses,today);
  assert.deepEqual(slots(plan({student:updated})).slice(0,2),[[today,'a','b'],['2026-12-16','c']]);
  updated=saveOverride(updated,trackId,today,[],courses,today);
  assert.deepEqual(slots(plan({student:updated})).slice(0,2),[[today],['2026-12-16','a']]);
  assert.deepEqual(saveOverride(updated,trackId,today,null,courses,today),student);
  assert.throws(()=>saveOverride(student,trackId,'2026-12-01',['a'],courses,today),/오늘 이후/);
});

test('keeps future fixed overrides upon actual progress or earlier changes and surfaces conflicts',()=>{
  const locked=saveOverride(student,trackId,'2026-12-16',['b'],courses,today);
  assert.deepEqual(slots(plan({student:locked})).slice(0,3),[[today,'a'],['2026-12-16','b'],['2026-12-21','c']]);
  const earlier=saveOverride(locked,trackId,today,[],courses,today);
  const rerun=plan({student:earlier});
  assert.deepEqual(slots(rerun).slice(0,3),[[today],['2026-12-16','b'],['2026-12-21','a']]);
  assert.ok(rerun.rows[1].issues.includes('앞선 STEP이 아직 남아 있음'));
  const updated=plan({student:locked,records:[actual(today,'b')]});
  assert.deepEqual(updated.rows[0].steps,[steps[1]]);
  assert.ok(updated.rows[0].issues.includes('이미 실제 진도로 기록된 STEP'));
  assert.deepEqual(locked.tracks[trackId].overrides['2026-12-16'],[steps[1]]);
});

test('recognizes a repeated lock and a class closure and retains the original fixed dates',()=>{
  let updated=saveOverride(student,trackId,today,['a'],courses,today);
  updated=saveOverride(updated,trackId,'2026-12-16',['a'],courses,today);
  const result=plan({student:updated,cls:{...cls,videoLessonSchedule:{breaks:[{start:today,end:today}]}}});
  assert.equal(result.unplaced,6);
  assert.ok(result.rows[0].issues.includes('휴강 또는 수업 일정 없음'));
  assert.ok(result.rows[1].issues.includes('다른 날의 수동 계획과 중복'));
  assert.deepEqual(slots(result),[[today,'a'],['2026-12-16','a']]);
});

test('concept and practice are independent and a shared course in two directions needs actual attribution',()=>{
  let both=saveSettings(student,'currentPractice',settings,courses);
  both=saveSettings(both,'advanceConcept',settings,courses);
  const records=[actual('2026-12-07','a'),actual('2026-12-09','f',{stepType:'유형'})];
  const unresolved=plan({student:both,records});
  assert.equal(unresolved.completed,0);
  assert.deepEqual(unresolved.ambiguous,[{date:'2026-12-07',tracks:['currentConcept','advanceConcept']}]);
  assert.equal(plan({student:both,records,trackId:'currentPractice'}).completed,1);
  both={...both,actualTracks:{'2026-12-07':'advanceConcept'}};
  assert.equal(plan({student:both,records}).completed,0);
  assert.equal(plan({student:both,records,trackId:'advanceConcept'}).completed,1);
  assert.equal(plan({student:both,records,trackId:'currentPractice'}).completed,1);
});

test('requires explicit pace and existing STEP id and preserves unresolvable override snapshots',()=>{
  assert.throws(()=>saveSettings({},trackId,{...settings,stepsPerLesson:''},courses),/회차당/);
  assert.throws(()=>saveSettings({},trackId,{...settings,startDate:'2026-02-30'},courses),/시작일/);
  assert.throws(()=>saveOverride(student,trackId,today,['missing'],courses,today),/현재 과정/);
  const locked=saveOverride(student,trackId,today,['b'],courses,today);
  const reordered=[{...courses[0],steps:steps.filter(step=>step.id!=='b')}];
  const updated=saveSettings(locked,trackId,settings,reordered);
  const result=plan({student:updated,courses:reordered});
  assert.equal(result.rows[0].steps[0].name,steps[1].name);
  assert.ok(result.rows[0].issues.includes('현재 계획에 없는 STEP'));
  assert.match(plan({courses:[]}).error,/과정 또는 시작 STEP/);
  assert.equal(plan({cls:{}}).unplaced,6);
});

test('schedules beyond one year and respects a make-up within a long closure',()=>{
  const longCourse = [{...courses[0],steps:Array.from({length:120},(_,index)=>({id:'step-'+index,name:'STEP '+index}))}];
  const longPlan = saveSettings({},trackId,{...settings,startStepId:'step-0'},longCourse);
  const result = plan({student:longPlan,courses:longCourse,cls:{...cls,videoLessonSchedule:{
    breaks:[{start:today,end:'2027-12-31'}],extras:[{date:'2027-02-05',time:'15:30'}],
  }}});
  assert.deepEqual(slots(result).slice(0,2),[['2027-02-05','step-0'],['2028-01-03','step-1']]);
  assert.equal(result.rows.length,120);
  assert.equal(result.unplaced,0);
});

test('registers only one verified edition and preserves prior plans, completed textbooks and overlapping rounds',()=>{
  const book={id:'edition',title:'교재 A'};
  const assigned={id:'assigned',courseId:settings.courseId,book:'교재 A',textbookId:book.id};
  const draft=saveSettings({},trackId,{...settings,endStepId:'c'},courses).tracks[trackId];
  const check=extra=>batchStudentPlan({student:{},trackId,book,uniqueTitle:true,courses,plan:draft,assigned:[assigned],...extra});
  const proposed=check({uniqueTitle:false});
  assert.equal(proposed.type,'ready');
  assert.deepEqual(proposed.plan.textbook,{textbookId:'edition',trackId:'assigned',round:'concept'});
  assert.equal(check({assigned:[{...assigned,textbookId:'different'}]}).type,'mismatch');
  assert.equal(check({assigned:[{...assigned,textbookId:'',book:' 교재  A '}]}).type,'ready');
  assert.equal(check({assigned:[{...assigned,textbookId:''}],uniqueTitle:false}).type,'mismatch');
  assert.equal(check({assigned:[assigned,{...assigned,id:'other-assignment'}]}).type,'mismatch');
  assert.equal(check({assigned:[{...assigned,done:true}]}).type,'completed');
  const locked=saveOverride(student,trackId,today,['b'],courses,today);
  assert.match(check({student:locked}).label,/수동 고정 1일/);
  assert.equal(check({student:{tracks:{[trackId]:proposed.plan}}}).type,'duplicate');
  assert.equal(check({student:saveSettings({},'advanceConcept',settings,courses)}).type,'conflict');
  assert.equal(check({student:saveSettings({},'currentPractice',settings,courses)}).type,'ready');
  assert.deepEqual(locked.tracks[trackId].overrides[today],[steps[1]]);
});

test('limits forecasts to the selected STEP range and skips earlier verified textbook progress for a batch plan',()=>{
  const input={...settings,startDate:today,startStepId:'b',endStepId:'d'};
  const base=saveSettings({},trackId,input,courses);
  const textbookSteps=[{stepId:'b',date:'2026-12-10',classIds:[cls.id]},{stepId:'e',date:today,classIds:[cls.id]}];
  assert.deepEqual(slots(plan({student:base,textbookSteps})),[[today,'b'],['2026-12-16','c'],['2026-12-21','d']]);
  const batch={tracks:{[trackId]:{...base.tracks[trackId],countEarlierTextbookProgress:true}}};
  const result=plan({student:batch,textbookSteps});
  assert.deepEqual(slots(result),[[today,'c'],['2026-12-16','d']]);
  assert.deepEqual(result.actualDates,[]);
  assert.equal(result.completed,1);
  assert.throws(()=>saveSettings({},trackId,{...input,endStepId:'a'},courses),/STEP 범위/);
  assert.throws(()=>saveOverride(batch,trackId,today,['e'],courses,today),/현재 과정/);
  assert.equal(saveSettings(batch,trackId,{...settings,startDate:today},courses).tracks[trackId].endStepId,'d');
});

test('교과서 순서로 바뀐 과정: 예전 계획은 원래 범위의 STEP을 지키고 순서만 바뀌며, 새 계획은 교과서 순서의 범위를 쓴다',()=>{
  const S=(id,u)=>({id,name:`Unit ${u} > STEP`});
  const raw=[S('a',1),S('yak',3),S('bun',4),S('dae',5),S('da',6)], book=[raw[0],raw[3],raw[1],raw[2],raw[4]]; // 대응관계가 5 → 3단원
  const changed=[{id:'original-course',steps:book,rawSteps:raw}];
  const old={tracks:{[trackId]:{courseId:'original-course',startDate:'2026-12-01',startStepId:'yak',endStepId:'dae',stepsPerLesson:1,overrides:{}}}};
  const run=student=>slots(forecast({student,trackId,courses:changed,cls,today,records:[]})).map(row=>row[1]);
  assert.deepEqual(run(old),['dae','yak','bun']);
  const fresh=saveSettings({},trackId,{...settings,startStepId:'dae'},changed);
  assert.equal(fresh.tracks[trackId].stepOrder,'textbook');
  assert.deepEqual(run(fresh),['dae','yak','bun','da']);
  assert.equal(saveSettings({},trackId,settings,courses).tracks[trackId].stepOrder,undefined);
});
