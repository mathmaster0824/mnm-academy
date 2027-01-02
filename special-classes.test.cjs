const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
const get=name=>{
  const re=new RegExp('^(?:async )?function '+name+'\\([^\\n]*\\)\\{[\\s\\S]*?^}','m');
  const m=html.match(re); assert.ok(m,'missing function '+name);return m[0];
};
const names=['validVideoLessonDate','isSpecialClass','specialLessonDates','isLessonDay','isClassLessonDay','homeworkDateRangeDates','classHomeworkDates','candidateHomeworkLessons','addDaysISO','toLocalISODate','weekStartISO','classById','classesForStudent','hwSlotId','subForClass','videoKoreaDate','videoClassStartTime','nextVideoLessonAt','parseSpecialSchedule','appendSpecialDate','appendSpecialRange','createRequestedSpecialClasses','saveSpecialSchedule','renderSpecialSchedule','sortedClasses','escapeHtml','fmtDate','studentLessonRecords','studentById'];
const fresh=()=>{
  const db={classes:[],students:[],weeklyPlans:{},submissions:{},classRecords:{}};
  const alerts=[];
  const ctx=vm.createContext({db,Date,console:{error(){}},alert:m=>alerts.push(m),session:{mode:'director'},listenersReady:{classes:true},currentSubState:{},todayISO:()=> '2027-01-08',render:()=>{},alerts});
  const constants=headers=>headers.map(name=>html.match(new RegExp('^const '+name+'\\s*=.*;$','m'))?.[0]||'').join('\n');
  vm.runInContext(constants(['VIDEO_LESSON_TIME','DAY_KEYS','SPECIAL_CLASS_PRESETS'])+'\n'+names.map(get).join('\n'),ctx);
  return ctx;
};
const special=(dates=[],id='special-algebra',name='대수특강')=>({id,name,dayGroup:'flex',studentIds:[],videoLessonSchedule:{time:'',breaks:[],extras:dates.map(d=>typeof d==='string'?{date:d,time:''}:d)}});
const arr=x=>JSON.parse(JSON.stringify(x));
const regular={id:'regular',name:'월수330',dayGroup:'mon-wed',studentIds:['s']};
const dateRange=['2027-01-06','2027-01-07','2027-01-10'];
test('only explicit days, including weekends; no recurring lessons when empty',()=>{
  const c=fresh(),x=special(dateRange);
  for(const day of dateRange)assert.equal(c.isClassLessonDay(x,day),true);
  for(const day of ['2027-01-05','2027-01-08','2027-01-09','2027-01-11','2027-01-12'])assert.equal(c.isClassLessonDay(x,day),false);
  assert.equal(c.isLessonDay('flex','2027-01-05'),false);
  assert.equal(c.isClassLessonDay(special(),'2027-01-05'),false);
});
test('regular homework range remains unchanged for both groups',()=>{
  const c=fresh();
  assert.deepEqual(arr(c.classHomeworkDates(regular,'2027-01-06')),['2027-01-04','2027-01-05']);
  assert.deepEqual(arr(c.classHomeworkDates(regular,'2027-01-11')),['2027-01-06','2027-01-07','2027-01-08','2027-01-09','2027-01-10']);
  assert.deepEqual(arr(c.classHomeworkDates({...regular,dayGroup:'tue-thu'},'2027-01-07')),['2027-01-05','2027-01-06']);
});
test('special homework uses previous actual meeting and only assigned or submitted days',()=>{
  const c=fresh(),x=special(dateRange);x.studentIds=['s'];
  c.db.classes=[regular,x];c.db.students=[{id:'s',classId:'regular'}];
  c.db.weeklyPlans[x.id+'_2027-01-04']={s:{thu:'특강 숙제',sat:'복습'}};
  c.db.submissions['s_'+x.id+'_2027-01-08']={classId:x.id,status:'제출완료'};
  assert.deepEqual(arr(c.classHomeworkDates(x,'2027-01-06','s')),[]);
  assert.deepEqual(arr(c.classHomeworkDates(x,'2027-01-10')),['2027-01-07','2027-01-08','2027-01-09']);
  assert.deepEqual(arr(c.classHomeworkDates(x,'2027-01-10','s')),['2027-01-07','2027-01-08','2027-01-09']);
  delete c.db.weeklyPlans[x.id+'_2027-01-04'].s.sat;
  assert.deepEqual(arr(c.classHomeworkDates(x,'2027-01-10','s')),['2027-01-07','2027-01-08']);
  assert.deepEqual(arr(c.classHomeworkDates(x,'2027-01-08','s')),[]);
});
test('long rest period checks next actual meeting, never falls back to Tuesday',()=>{
  const c=fresh(),x=special(['2027-01-02','2027-01-21']);
  assert.deepEqual(arr(c.candidateHomeworkLessons(x,'2027-01-04')),['2027-01-21']);
  assert.equal(c.classHomeworkDates(x,'2027-01-21').length,19);
});
test('regular legacy submissions not credited to the special class',()=>{
  const c=fresh(),x=special(dateRange);x.studentIds=['s'];
  c.db.classes=[regular,x];c.db.students=[{id:'s',classId:'regular'}];
  c.db.submissions['s_2027-01-07']={status:'제출완료'};
  assert.equal(c.subForClass('s',x.id,'2027-01-07'),undefined);
  assert.equal(c.subForClass('s','regular','2027-01-07').status,'제출완료');
  c.db.submissions['s_'+x.id+'_2027-01-07']={classId:x.id,status:'제출완료'};
  assert.equal(c.subForClass('s',x.id,'2027-01-07').classId,x.id);
  assert.equal(c.classesForStudent('s')[0].id,'regular');
});
test('video deadline uses next actual meeting time, and does not invent one',()=>{
  const c=fresh(),x=special([{date:'2027-01-06',time:'14:00'},{date:'2027-01-07',time:'15:00'},'2027-01-10',{date:'2027-01-12',time:'14:00'}]);
  assert.equal(c.nextVideoLessonAt(x,Date.parse('2027-01-06T14:30:00+09:00')),Date.parse('2027-01-07T15:00:00+09:00'));
  assert.equal(c.nextVideoLessonAt(x,Date.parse('2027-01-07T16:00:00+09:00')),null);
  assert.equal(c.nextVideoLessonAt(regular,Date.parse('2027-01-06T16:00:00+09:00')),Date.parse('2027-01-11T15:30:00+09:00'));
});
test('date editor rejects invalid and duplicate dates, accepts blank time and sorts',()=>{
  const c=fresh();
  assert.deepEqual(arr(c.parseSpecialSchedule('2027-01-07 14:30\n2027-01-06')), [{date:'2027-01-06',time:''},{date:'2027-01-07',time:'14:30'}]);
  for(const s of ['2027-02-30','2027-01-07 25:00','2027-01-07\n2027-01-07 16:00'])assert.throws(()=>c.parseSpecialSchedule(s));
});
test('range adds all dates, retains existing time, rest days can be omitted',()=>{
  const c=fresh(),form={elements:{rangeStart:{value:'2027-01-06'},rangeEnd:{value:'2027-01-09'},newTime:{value:''},dates:{value:'2027-01-07 15:30'}}};
  c.appendSpecialRange(form);
  assert.equal(form.elements.dates.value,'2027-01-06\n2027-01-07 15:30\n2027-01-08\n2027-01-09');
  form.elements.dates.value=form.elements.dates.value.replace('\n2027-01-08','');
  assert.deepEqual(arr(c.parseSpecialSchedule(form.elements.dates.value)).map(x=>x.date),['2027-01-06','2027-01-07','2027-01-09']);
});
function mockDb(c,initial={}){
  const store=new Map(Object.entries(initial));
  const doc=(collection,id)=>({key:collection+'/'+id,id});
  const snap=ref=>({id:ref.id,exists:store.has(ref.key),data:()=>store.get(ref.key)});
  c.fsdb={collection:collection=>({doc:id=>doc(collection,id),get:async()=>({docs:[...store.keys()].filter(k=>k.startsWith(collection+'/')).map(k=>snap(doc(collection,k.split('/')[1])))})}),runTransaction:async fn=>{
    const ops=[];await fn({get:async ref=>snap(ref),set:(ref,value)=>ops.push(()=>store.set(ref.key,value)),update:(ref,patch)=>ops.push(()=>store.set(ref.key,{...store.get(ref.key),...patch}))});
    ops.forEach(op=>op());
  }};
  return store;
}
test('creation atomic, preserves regular class, idempotent on repeat',async()=>{
  const c=fresh(),st=mockDb(c,{'classes/regular':regular});
  await c.createRequestedSpecialClasses({disabled:false});
  await c.createRequestedSpecialClasses({disabled:false});
  assert.equal(st.size,4);
  assert.equal(st.get('classes/regular'),regular);
  for(const [id,name] of [['special-algebra','대수특강'],['special-common1','공수1특강'],['special-intensive','강화특강']]){
    const x=st.get('classes/'+id);
    assert.equal(x.name,name);assert.equal(x.dayGroup,'flex');assert.equal(x.studentIds.length,0);assert.equal(x.videoLessonSchedule.extras.length,0);
  }
});
test('same-name regular class blocks creation; student cannot create special classes',async()=>{
  const c=fresh(),existing={...regular,name:'대수특강'},st=mockDb(c,{'classes/regular':existing});
  await c.createRequestedSpecialClasses({disabled:false});assert.equal(st.size,1);
  c.session.mode='student';await c.createRequestedSpecialClasses({disabled:false});assert.equal(st.size,1);
});
test('date removal never deletes saved lesson, and rejects stale schedule',async()=>{
  const c=fresh(),x=special(dateRange),st=mockDb(c,{['classes/'+x.id]:x,['classRecords/'+x.id+'_2027-01-06']:{s:{attendance:'출석'}}});
  c.db.classes=[x];const button={disabled:false};
  const event={preventDefault(){},currentTarget:{elements:{dates:{value:'2027-01-07\n2027-01-10'}},querySelector:()=>button}};
  await c.saveSpecialSchedule(event,x.id);
  assert.equal(st.get('classes/'+x.id).videoLessonSchedule.extras.length,3);
  assert.match(c.alerts.at(-1),/기록/);
  event.currentTarget.elements.dates.value='2027-01-06\n2027-01-10';
  await c.saveSpecialSchedule(event,x.id);
  assert.equal(st.get('classes/'+x.id).videoLessonSchedule.extras.length,2);
  assert.equal(st.get('classRecords/'+x.id+'_2027-01-06').s.attendance,'출석');
});
test('only scheduled special records count; sorting leaves regular classes first',()=>{
  const c=fresh(),x=special(dateRange);
  c.db.classes=[x,regular,{...regular,id:'tue',name:'화목430',dayGroup:'tue-thu'}];
  c.db.classRecords={[x.id+'_2027-01-08']:{s:{}},[x.id+'_2027-01-06']:{s:{}},'regular_2027-01-06':{s:{}}};
  assert.deepEqual(arr(c.studentLessonRecords('s')).map(x=>x.clsId),[x.id,'regular']);
  assert.deepEqual(arr(c.sortedClasses()).map(x=>x.id),['regular','tue',x.id]);
});
test('rest day class screen retains membership and schedule but hides daily record controls',()=>{
  const c=fresh(),x=special(dateRange);x.studentIds=['s'];
  c.db.classes=[x];c.db.students=[{id:'s',name:'시험학생',grade:'중3',classId:x.id}];
  c.currentSubState={classDate:'2027-01-08',_classDateLoaded:{[x.id+'_2027-01-08']:true}};
  let seeded=0;
  Object.assign(c,{window:{},yjPool:{state:'ready'},ensureVideoHomeworkArchive:()=>({}),bulkTrackDraft:()=>({}),selectedBulkTrackBundle:()=>({presets:{},bundles:[]}),renderClassVideoCheck:()=>'',renderVideoLessonSchedule:cls=>c.renderSpecialSchedule(cls),renderWeeklyPlan:()=>'<div>weekly plan</div>',seedDefaultAttendance:()=>{seeded++;}});
  vm.runInContext(get('renderClassDetail'),c);
  const markup=c.renderClassDetail(x);
  assert.match(markup,/특강 학생 · 1명/);
  assert.match(markup,/기간 전체 추가/);
  assert.match(markup,/시험학생/);
  assert.match(markup,/weekly plan/);
  assert.doesNotMatch(markup,/일괄 적용 \(반 전체\)|금요일 보강 체크|오늘의 일일 리포트/);
  assert.equal(seeded,0);
});
