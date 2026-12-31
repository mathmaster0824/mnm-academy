// PR #120 보완 시험: 공통 유형 ID, 원본 보관 실패, 실제 문서 기준 집계, 재등록 보호, 묶음 등록(합성 데이터)
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {Office,buildProblemDocs}=require('../office/office-core.js'),{linkCommonType}=require('../problem-types.js'),B=require('../office/office-bundle.js');
const cp=v=>JSON.parse(JSON.stringify(v));
function memdb(){const s={},writes=[],col=c=>s[c]||(s[c]=new Map());return {s,writes,async get(c,id){const v=col(c).get(id);return v?cp(v):null},async set(c,id,d,o){writes.push(c+'/'+id);const p=col(c).get(id);col(c).set(id,o&&o.merge&&p?{...p,...cp(d)}:cp(d))},
  async update(c,id,d){col(c).set(id,{...col(c).get(id),...cp(d)})},async list(c){return [...col(c).values()].map(cp)},async entries(c,x){return [...col(c)].filter(([id])=>!x||id.startsWith(x)).map(([id,data])=>({id,data:cp(data)}))},
  async claim(c,id,owner,ttl){const p=col(c).get(id),l=p.lease;if(l&&l.owner!==owner&&l.until>Date.now())return false;p.lease={owner,until:Date.now()+ttl};return true}}}
const engine=N=>({sha256:async b=>crypto.createHash('sha256').update(Buffer.from(b)).digest('hex'),async open(b){return {b}},async classify(){return {type:'text',pages:3}},
  async analyze(d){return {items:Array.from({length:N},(_,i)=>({problemNo:String(i+1),page:1+(i>>2),located:true,shape:'number',answerText:String(i+1),choice:i%2?{choices:5,chosen:i%5+1}:null,cross:'none',problemWords:[{t:'문제'+i}]})),pagesWords:[[{t:'본문'+d.b.length}],[{t:'둘째'+d.b.length}],[{t:'셋째'+d.b.length}]]}},
  async cropPage(d,pg,items){return items.filter(i=>i.page===pg).map(i=>({problemNo:i.problemNo,blob:{size:1},leak:i.problemNo==='2'?1:0}))}});
const storage=(o={})=>({puts:0,crops:0,async putPdf(){this.puts++;if(o.pdfFail)throw new Error('보관소 연결 끊김');return {key:'k/1'}},async getPdf(){return new Uint8Array([84])},async putCrop(b,m){this.crops++;return {key:'c/'+m.no,url:'u/'+m.no}},async imageOk(){return !o.badImage}});
const pdf={name:'중3-1 교재.pdf',data:new Uint8Array([84,1,2]),size:3};
test('교재 유형 이름은 공통 유형 ID가 확인될 때만 분류 완료',()=>{
  const m={grade:'중3',semester:'1학기'};
  assert.equal(linkCommonType('유형 08. 근의 공식으로 해 구하기',m).id,'M3-1-U03-T08');
  assert.equal(linkCommonType('근의 공식으로 해 구하기',{grade:'중2',semester:'2학기'}),null);assert.equal(linkCommonType('근의 공식',m),null);assert.equal(linkCommonType('근의 공식으로 해 구하기',{}),null);
  const mk=typeName=>buildProblemDocs({bookId:'b',job:{name:'t',title:'t',meta:m},up:{key:'k',url:'u'},now:'n',pid:'p',item:{problemNo:'1',page:1,answerText:'1',cross:'none',typeName}}).problem;
  const a=mk('근의 공식으로 해 구하기'),b=mk('우리 교재만의 유형');
  assert.deepEqual([a.primaryTypeId,a.classificationPending,a.curriculumId],['M3-1-U03-T08',false,'M3-1']);assert.deepEqual([b.primaryTypeId,b.primaryTypeName,b.sourceTypeLabel,b.classificationPending],['','','우리 교재만의 유형',true]);
});
test('원본 PDF 보관에 실패하면 문항을 등록하지 않고, 다시 시도하면 이어진다',async()=>{
  const db=memdb(),bad=storage({pdfFail:true}),o=new Office({db,storage:bad,engine:engine(8),owner:'a'}),[m]=await o.intake([pdf]);
  const r=await o.run(m.id,pdf),j=await db.get('officeJobs',m.id);
  assert.equal(r.state,'error');assert.equal(j.phase,'원본 보관 실패');assert.equal(j.pdfStored,false);assert.equal(db.s.problems,undefined);assert.ok(!j.lease);
  o.storage=storage();const [m2]=await o.intake([pdf]);assert.equal((await o.run(m2.id,pdf)).state,'done');assert.ok((await db.get('officeJobs',m.id)).pdfKey);
});
test('자동채점 가능 수는 추출 수가 아니라 저장된 문항으로 센다',async()=>{
  const db=memdb(),o=new Office({db,storage:storage(),engine:engine(8),owner:'a'}),[m]=await o.intake([pdf]),r=(await o.run(m.id,pdf)).report;
  // 8문항 중 2번(객관식·자동채점 가능)은 그림 문제로 제외됨
  assert.equal(db.s.problems.size,7);assert.deepEqual([r.total,r.registered,r.autoGradeAllowed,r.needReview],[8,7,3,4]);
});
test('다시 등록해도 고친 정답·분류·사용 중지·본문이 그대로',async()=>{
  const db=memdb(),st=storage(),o=new Office({db,storage:st,engine:engine(8),owner:'a'}),[m]=await o.intake([pdf]);await o.run(m.id,pdf);
  const id=[...db.s.problems.keys()][0];
  await db.set('problems',id,{primaryTypeId:'T9',primaryTypeName:'수동',status:'inactive',problemText:'고친 본문'},{merge:true});await db.set('problemKeys',id,{answer:'고친답',acceptedAnswers:['고친답'],autoGradeAllowed:true,answerVerify:'verified',explanation:'해설'},{merge:true});
  const all=()=>JSON.stringify([[...db.s.problems],[...db.s.problemKeys]]),before=all(),crops=st.crops;
  await db.update('officeJobs',m.id,{state:'queued',lease:null,progress:{}});const r=await o.run(m.id,pdf);
  assert.equal(r.state,'done');assert.equal(all(),before);assert.equal(st.crops,crops);assert.equal(r.report.added,0);assert.equal(r.report.registered,7);
});
const IMG='data:image/png;base64,iVBORw0KGgo=';
const bundle=(n,sourceSha=[])=>({format:'mnm-problem-bundle',version:1,book:{id:'BK',title:'가상 묶음',grade:'중2',semester:'2학기',curriculumId:'M2-2',sourceSha},problems:Array.from({length:n},(_,i)=>({id:'BK-'+String(i).padStart(3,'0'),no:i+1,page:1,group:'1단원',majorUnit:'도형',middleUnit:'닮음',type:i%2?'mc':'short',answer:String(i%5+1),autoGrade:i%3>0,image:IMG,typeLabel:'교재 유형'}))});
const asFile=b=>{const data=new TextEncoder().encode(JSON.stringify(b));return {name:'묶음.json',data,size:data.length}};
const seed=async db=>{await db.set('problems','old',{problemText:'직접 올린 문항',imageUrl:'x',primaryTypeId:'T1',status:'active'});await db.set('problemKeys','old',{answer:'7'});await db.set('problems','BK-003',{problemText:'이미 있음',imageUrl:'y'});await db.set('problemKeys','BK-003',{answer:'원장이 고친 답'});};
test('묶음: 시험 10문항 확인 후 나머지 등록, 기존 문항·정답은 그대로, 다시 넣으면 0건',async()=>{
  const db=memdb(),o=new Office({db,storage:storage(),engine:engine(1),owner:'a'});await seed(db);const keep=()=>JSON.stringify(['old','BK-003'].map(k=>[db.s.problems.get(k),db.s.problemKeys.get(k)])),before=keep();
  const f=asFile(bundle(40,['srcsha'])),[m]=await o.intake([f]),steps=[];const r=await o.run(m.id,f,{onProgress:(_,t)=>steps.push(t)});
  assert.equal(r.state,'done',r.error);assert.deepEqual([r.bundle.tested,r.bundle.saved,r.bundle.exists,r.bundle.registered],[10,39,1,40]);assert.ok(steps[0].startsWith('시험 등록')&&steps.at(-1).startsWith('등록'));
  assert.equal(keep(),before);const p=db.s.problems.get('BK-000');for(const k of ['answer','acceptedAnswers','explanation','solution'])assert.ok(!(k in p));assert.equal(p.classificationPending,true);assert.equal(p.sourceTypeLabel,'교재 유형');
  const [m2]=await o.intake([f]),r2=await o.run(m2.id,f);assert.deepEqual([r2.state,r2.bundle.saved,r2.bundle.exists],['done',0,40]);assert.equal(keep(),before);
  const s=await o.stats();assert.deepEqual(s.all,{registered:41,usable:41,gradable:28,typed:1,untyped:40});
});
test('묶음: 시험 등록에서 그림이 안 열리면 멈추고 나머지는 쓰지 않는다',async()=>{
  const db=memdb(),o=new Office({db,storage:storage({badImage:true}),engine:engine(1),owner:'a'}),f=asFile(bundle(40)),[m]=await o.intake([f]),r=await o.run(m.id,f);
  assert.equal(r.state,'review');assert.equal(db.s.problems.size,10);assert.match((await db.get('officeJobs',m.id)).message,/시험 등록 10문항에서 멈춤/);
});
test('묶음: 등록 중 다른 문서가 바뀌면 알아챈다',async()=>{
  const db=memdb(),st=storage(),o=new Office({db,storage:st,engine:engine(1),owner:'a'});await seed(db);const put=st.putCrop;st.putCrop=async function(b,m){db.s.problems.get('old').problemText='바뀜';return put.call(this,b,m)};
  const f=asFile(bundle(40)),[m]=await o.intake([f]),r=await o.run(m.id,f);assert.equal(r.state,'review');assert.deepEqual(r.bundle.changedExisting,['problems/old']);
});
test('묶음의 원본 PDF를 넣으면 보관·연결만 하고 문항을 또 만들지 않는다',async()=>{
  const db=memdb(),e=engine(8),o=new Office({db,storage:storage(),engine:e,owner:'a'}),f=asFile(bundle(12,[await e.sha256(pdf.data)]));let [m]=await o.intake([f]);await o.run(m.id,f);
  [m]=await o.intake([pdf]);const r=await o.run(m.id,pdf);assert.equal(r.linkedBook,'bundle_BK');assert.equal(db.s.problems.size,12);assert.ok((await db.get('officeJobs',m.id)).pdfKey);
});
test('잘못된 묶음은 아무것도 쓰지 않는다',async()=>{
  const db=memdb(),o=new Office({db,storage:storage(),engine:engine(1),owner:'a'}),b=bundle(3);b.problems[1].answer='';const f=asFile(b),[m]=await o.intake([f]);assert.equal((await o.run(m.id,f)).state,'error');assert.equal(db.s.problems,undefined);
});

test('확정 유형: 713 = 연결 702 + 별도 관리 11, 28개 유형 모두 쓰이고 이름만으로는 연결하지 않는다',()=>{
  const TM=require('../problem-type-map.js'),{TYPES}=require('../problem-types.js'),m22=TYPES.filter(t=>t.course==='M2-2');
  assert.equal(m22.length,28);assert.equal(new Set(TYPES.map(t=>t.id)).size,TYPES.length);assert.equal(TYPES.filter(t=>t.course==='M3-1').length,18);
  assert.equal(TM.linked.length,702);assert.equal(TM.held.length,11);assert.equal(new Set([...TM.linked,...TM.held]).size,713);
  assert.deepEqual(new Set(TM.linked.map(i=>TM.typeFields(i).primaryTypeId)).size,28);assert.equal(linkCommonType('이등변삼각형',{grade:'중2',semester:'2학기'}),null);
  for(const i of TM.held){const f=TM.typeFields(i);assert.equal(f.classificationPending,true);assert.ok(f.classificationNote);assert.ok(!f.primaryTypeId)}
  assert.equal(TM.typeFields('TW22-04-F096').excludeFromExam,true);assert.equal(TM.typeFields('MJ-CM1-01-1-01'),null);
});
test('확정 유형: 새 문항은 연결해 등록, 이미 있던 문항은 빈 유형 칸만 채우고 원장이 정한 유형·정답은 그대로',async()=>{
  const db=memdb(),o=new Office({db,storage:storage(),engine:engine(1),owner:'a'}),b=bundle(6);['TW22-01-S001','TW22-01-S002','TW22-01-S003','TW22-01-S089','TW22-04-F096','TW22-05-G001'].forEach((id,i)=>b.problems[i].id=id);b.book.id='TW22';
  const a={problemText:'예전 등록',imageUrl:'x',middleUnit:'원장 단원',status:'active'},own={...a,primaryTypeId:'원장유형'};
  await db.set('problems','TW22-01-S001',a);await db.set('problemKeys','TW22-01-S001',{answer:'원장 답'});await db.set('problems','TW22-01-S002',own);await db.set('problemKeys','TW22-01-S002',{answer:'8'});await db.set('problems','direct',a);
  const s0=await o.stats();assert.equal(s0.linkable,1);
  const f=asFile(b),[m]=await o.intake([f]),r=await o.run(m.id,f);assert.equal(r.state,'done',r.error);assert.deepEqual([r.bundle.saved,r.bundle.exists,r.bundle.typeFilled,r.bundle.registered],[4,2,1,6]);
  const g=i=>db.s.problems.get(i),t=g('TW22-01-S001');assert.equal(t.primaryTypeId,'M2-2-U01-T01');for(const k in a)assert.equal(t[k],a[k]);assert.deepEqual(g('TW22-01-S002'),own);assert.deepEqual(g('direct'),a);assert.equal(db.s.problemKeys.get('TW22-01-S001').answer,'원장 답');
  assert.equal(g('TW22-01-S003').classificationPending,false);assert.equal(g('TW22-01-S089').classificationHold,'composite');assert.equal(g('TW22-04-F096').excludeFromExam,true);
  const s=await o.stats();assert.deepEqual([s.all.registered,s.all.typed,s.held,s.linkable],[7,4,2,0]);assert.equal(s.all.usable,5);assert.match(B.statsText(s,[],''),/별도 관리 2문항/);
});
test('확정 유형 연결 버튼: 파일 없이도 빈 칸만 채우고 두 번 눌러도 같다',async()=>{
  const db=memdb(),o=new Office({db,storage:storage(),engine:engine(1),owner:'a'});for(const i of ['TW22-05-G001','TW22-01-T015','etc'])await db.set('problems',i,{problemText:i,imageUrl:'x'});
  assert.deepEqual(await o.linkTypes(),{total:2,filled:2,failed:[]});assert.deepEqual(await o.linkTypes(),{total:0,filled:0,failed:[]});assert.deepEqual(db.s.problems.get('etc'),{problemText:'etc',imageUrl:'x'});
});
test('유형 상태: 확정된 표준 유형만 연결하고, 미확정은 채점만 되며, 출판사 유형은 따로 남는다',async()=>{
  const img='data:image/png;base64,AA==',P=(n,o)=>({id:'BK-t-01-000'+n,no:String(n),page:1,group:'본문',middleUnit:'단원 미분류',type:'short',answer:String(n),autoGrade:true,answerSpec:{kind:'number',value:String(n),unit:''},image:img,typeLabel:'교재 유형 A',publisherType:{section:'1구역',no:3,title:'교재 유형 A'},typeStatus:'unconfirmed',...o});
  const std={typeStatus:'confirmed',standardType:{id:'M2-2-U01-T01',name:'이등변삼각형',basis:'heading'}},mk=p=>JSON.stringify({format:'mnm-problem-bundle',version:1,book:{id:'BK-t',title:'시험',totalProblems:p.length,pageTotals:{1:p.length}},problems:p,holds:[]});
  const b=B.parseBundle(mk([P(1,std),P(2)]));
  const [a,c]=b.problems.map(p=>B.bundleDocs(b.book,p,{url:'u',key:'k'},null,'n'));
  assert.deepEqual([a.problem.primaryTypeId,a.problem.primaryTypeName,a.problem.classificationPending,a.problem.primaryUnitId,a.problem.publisherType.title],['M2-2-U01-T01','이등변삼각형',false,'M2-2-U01','교재 유형 A']);
  assert.deepEqual([c.problem.primaryTypeId,c.problem.primaryTypeName,c.problem.classificationPending,c.problem.publisherType.title,c.key.autoGradeAllowed],['','',true,'교재 유형 A',true]);
  for(const bad of [{typeStatus:'confirmed'},{standardType:std.standardType},{...std,standardType:{id:'M2-2-U99-T01',name:'x'}},{...std,standardType:{id:'M2-2-U01-T01',name:'다른 이름'}},{typeStatus:'maybe'}])assert.throws(()=>B.parseBundle(mk([P(1,bad)])),/유형/);
});
test('다시 등록하면 비어 있던 유형만 채우고, 이미 있는 유형과 정답은 그대로 둔다',async()=>{
  const db=memdb(),img='data:image/png;base64,AA==',S0=storage();S0.imageOk=async()=>true;
  const mk=(st,t)=>({format:'mnm-problem-bundle',version:1,book:{id:'BK-t',title:'시험'},problems:[1,2].map(n=>({id:'BK-t-01-000'+n,no:String(n),page:1,group:'본문',middleUnit:'단원 미분류',type:'short',answer:String(n),autoGrade:true,answerSpec:{kind:'number',value:String(n),unit:''},image:img,typeStatus:st,...(t?{standardType:{id:t,name:require('../problem-types.js').TYPES.find(x=>x.id===t).name,basis:'item'}}:{})}))});
  const d={db,storage:S0,entries:c=>db.entries(c),now:()=>'n'};
  await B.registerBundle(d,mk('unconfirmed'),()=>{});const keys=JSON.stringify([...db.s.problemKeys]);
  await db.update('problems','BK-t-01-0002',{primaryTypeId:'M2-2-U01-T02',primaryTypeName:'직각삼각형의 합동',classificationPending:false});
  const r=await B.registerBundle(d,mk('confirmed','M2-2-U01-T01'),()=>{});
  assert.equal(r.typeFilled,1);assert.equal(r.changedExisting.length,0);assert.equal(JSON.stringify([...db.s.problemKeys]),keys);
  assert.deepEqual([...db.s.problems.values()].map(p=>p.primaryTypeId),['M2-2-U01-T01','M2-2-U01-T02']);
});
