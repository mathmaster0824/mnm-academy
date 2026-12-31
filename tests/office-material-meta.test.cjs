// 자료 종류(5종)·기출 여부·대표 유형·변형문제 연결·수동 분류 보호 시험(합성 데이터, 운영 접속 없음)
const test=require('node:test'),assert=require('node:assert/strict');
const {Office,buildProblemDocs}=require('../office/office-core.js');
const M=require('../textbook-material.js');
function memdb(){const s={};const col=c=>s[c]||(s[c]=new Map());const cp=v=>JSON.parse(JSON.stringify(v));
  return {s,async get(c,id){const v=col(c).get(id);return v?cp(v):null},async set(c,id,d,o){const p=col(c).get(id);col(c).set(id,o&&o.merge&&p?Object.assign({},p,cp(d)):cp(d))},async update(c,id,d){const p=col(c).get(id);col(c).set(id,Object.assign({},p,cp(d)))},async list(c){return [...col(c).values()].map(cp)},
    async claim(c,id,o,ttl){const p=col(c).get(id);if(!p)return false;const l=p.lease;if(l&&l.owner!==o&&l.until>Date.now())return false;p.lease={owner:o,until:Date.now()+ttl};return true}}}
const base={bookId:'b',up:{key:'k',url:'u'},now:'n',pid:'p1',item:{problemNo:'1',page:1,choice:null,answerText:'1',cross:'none',problemWords:[]}};
test('자료 종류 5종: 기출 여부는 학교 기출·실제 시행 모의고사만 true, 기존 materialKind 호환',()=>{
  const f=id=>M.materialFlags(id);
  assert.deepEqual(['textbook','school_exam','official_mock','predicted','variant'].map(i=>f(i).pastExam),[false,true,true,false,false]);
  assert.deepEqual(['textbook','school_exam','official_mock','predicted','variant'].map(i=>f(i).materialKind),['textbook','exam','exam','textbook','textbook']);
  assert.equal(f('variant').isVariant,true);assert.equal(f('???').materialType,'textbook');
});
test('파일 이름 추정: 실전Pick 모의고사는 기출이 아니라 예상문제, 단원·학년·학기 추정, 확실치 않으면 교재',()=>{
  const g=M.guessMeta('중2-2_실전pick_Plus_기말_04_닮음1_241203_064403.pdf');
  assert.equal(g.materialType,'predicted');assert.equal(g.grade,'중2');assert.equal(g.semester,'2학기');assert.equal(g.examTerm,'기말');assert.equal(g.majorUnit,'닮음');
  assert.equal(M.guessMeta('실전Pick_모의고사_중2_중간고사_1회_241203.pdf').materialType,'predicted');
  assert.equal(M.guessMeta('2026 평가원 6월 모의평가.pdf').materialType,'official_mock');
  assert.equal(M.guessMeta('남악중 2학기 중간 기출.pdf').materialType,'school_exam');
  assert.equal(M.guessMeta('남악중 기출 변형문제 모음.pdf').materialType,'variant');
  assert.equal(M.guessMeta('라이트 쎈 공통수학1 문제.pdf').materialType,'textbook');
});
test('등록 문서: 자료 종류·기출·학년·학기·단원이 저장되고, 대표 유형 정보를 담는다',()=>{
  const job={name:'t.pdf',title:'t',meta:{materialType:'school_exam',school:'남악중',examYear:2026,examTerm:'기말',grade:'중2',semester:'2학기',majorUnit:'닮음'}};
  const d=buildProblemDocs({...base,job,item:{...base.item,representative:true,typeNo:3,typeName:'닮음비 구하기'}}).problem;
  assert.equal(d.materialType,'school_exam');assert.equal(d.materialKind,'exam');assert.equal(d.pastExam,true);assert.equal(d.isPastExam,true);
  assert.equal(d.school,'남악중');assert.equal(d.examYear,2026);assert.equal(d.grade,'중2');assert.equal(d.majorUnit,'닮음');
  assert.equal(d.primaryTypeName,'');assert.equal(d.sourceTypeLabel,'닮음비 구하기');   // 공통 유형 ID가 확인되기 전에는 교재 유형 이름만 보존assert.equal(d.problemRole,'representative');assert.equal(d.typeNo,'3');assert.equal(d.classificationPending,true);
  const e=buildProblemDocs({...base,job:{name:'t.pdf',title:'t',meta:{materialType:'predicted'}}}).problem;
  assert.equal(e.pastExam,false);assert.equal(e.materialKind,'textbook');assert.equal(e.classificationPending,true);   // 유형 없음 → 확인 대기로 표시
  assert.equal(buildProblemDocs({...base,job:{name:'x',title:'x'}}).problem.materialType,'textbook');   // 메타 없는 기존 작업도 동작
});
test('이미 등록·수동 분류된 문서는 재등록해도 덮어쓰지 않는다(문제 ID·정답 보존)',()=>{
  const job={name:'t.pdf',title:'t',meta:{materialType:'predicted',grade:'중2',majorUnit:'닮음'}};
  const existing={grade:'중3',majorUnit:'이차함수',primaryTypeId:'T1',primaryTypeName:'수동 유형',pastExam:true,isPastExam:true,majorQuestion:true,problemRole:'basic',conceptTags:['a']};
  const r=buildProblemDocs({...base,job,existing});
  const p=r.problem;
  ['grade','majorUnit','primaryTypeId','primaryTypeName','pastExam','isPastExam','majorQuestion','problemRole','conceptTags'].forEach(k=>assert.equal(k in p,false,k+' 은 덮어쓰면 안 됨'));
  assert.equal('problemText' in p,false);assert.equal('status' in p,false);assert.equal(r.fresh,false);
  const confirmed=buildProblemDocs({...base,job,existing:{materialTypeConfirmed:true,materialType:'school_exam',materialKind:'exam',pastExam:false}}).problem;
  assert.equal('materialType' in confirmed,false);
});
test('기출 변형문제 ↔ 원본 기출 연결(양방향, 중복 없음, 기존 필드 보존)',async()=>{
  const db=memdb();await db.set('problems','orig1',{problemText:'원본',pastExam:true});await db.set('problems','var1',{problemText:'변형'});
  await M.linkVariant(db,'var1',['orig1','orig1']);await M.linkVariant(db,'var1',['orig1']);
  const v=await db.get('problems','var1'),o=await db.get('problems','orig1');
  assert.deepEqual(v.variantOfProblemIds,['orig1']);assert.equal(v.isVariant,true);assert.deepEqual(o.variantProblemIds,['var1']);assert.equal(o.pastExam,true);assert.equal(o.problemText,'원본');
});
// 가짜 엔진 — office-core.test.cjs 와 같은 방식
function fakeEngine(N){return {sha256:async b=>require('node:crypto').createHash('sha256').update(Buffer.from(b)).digest('hex'),async open(b){return {tag:String.fromCharCode(b[0]),b}},async close(){},async classify(){return {type:'text',pages:3}},
  async analyze(d){const items=[];for(let i=1;i<=N;i++)items.push({problemNo:String(i),page:1+Math.floor((i-1)/4),located:true,shape:'number',answerText:String(i),choice:null,cross:'none',problemWords:[{t:'문제'+i}],verify:'unverified'});
    return {items,pagesWords:[[{t:'본문 가나다라마바사아자차카타파하 '+d.b.length}],[{t:'둘째쪽 '+d.b.length}],[{t:'셋째쪽 '+d.b.length}]],pdfType:{type:'text'}}},
  async cropPage(d,pg,items){return items.filter(i=>i.page===pg).map(i=>({problemNo:i.problemNo,blob:{size:1},leak:0}))}}}
const store={async putPdf(){return {key:'k/1'}},async getPdf(){return new Uint8Array([84,1,2,3])},async putCrop(b,m){return {key:'c/'+m.bookId+m.no,url:'u/'+m.no}}};
test('전체 흐름: 파일 이름 추정이 작업에 저장되고 등록 문서에 반영, 재실행해도 문제 ID·수동 분류 보존',async()=>{
  const db=memdb(),o=new Office({db,storage:store,engine:fakeEngine(8),owner:'a'});
  const f={name:'중2-2_실전pick_Plus_기말_04_닮음1_241203.pdf',type:'application/pdf',data:new Uint8Array([84,5,5,5,5,5]),size:6};
  const m=await o.intake([f]);const job=await db.get('officeJobs',m[0].id);
  assert.equal(job.meta.materialType,'predicted');assert.equal(job.meta.majorUnit,'닮음');
  const r=await o.run(m[0].id,f);assert.equal(r.state,'done');assert.equal(db.s.problems.size,8);
  const ids=[...db.s.problems.keys()].sort();const p=db.s.problems.get(ids[0]);
  assert.equal(p.pastExam,false);assert.equal(p.materialType,'predicted');assert.equal(p.grade,'중2');assert.equal(p.majorUnit,'닮음');assert.equal(p.classificationPending,true);
  // 원장이 수동으로 분류·기출 표시 → 재시도해도 유지
  await db.set('problems',ids[0],{primaryTypeId:'T9',primaryTypeName:'수동 유형',pastExam:true,isPastExam:true,majorUnit:'수동 단원'},{merge:true});
  await db.update('officeJobs',m[0].id,{state:'queued',lease:null,progress:{done:0,total:8,pageDone:0,registered:0,skipped:[]}});
  const r2=await o.run(m[0].id,f);assert.equal(r2.state,'done');
  assert.deepEqual([...db.s.problems.keys()].sort(),ids);                      // 문제 ID 그대로, 중복 없음
  const q=db.s.problems.get(ids[0]);assert.equal(q.primaryTypeName,'수동 유형');assert.equal(q.pastExam,true);assert.equal(q.majorUnit,'수동 단원');
});
