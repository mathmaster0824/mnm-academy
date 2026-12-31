// office-core 상태 기계 시험(합성 데이터, 실제 PDF 불필요) — CI에서도 돈다
const test=require('node:test'),assert=require('node:assert/strict');
const {Office,assign,buildProblemDocs}=require('../office/office-core.js');
function memdb(){const s={};const col=c=>s[c]||(s[c]=new Map());const cp=v=>JSON.parse(JSON.stringify(v));
  return {s,async get(c,id){const v=col(c).get(id);return v?cp(v):null},async set(c,id,d,o){const p=col(c).get(id);col(c).set(id,o&&o.merge&&p?Object.assign({},p,cp(d)):cp(d))},async update(c,id,d){const p=col(c).get(id);if(!p)throw new Error('no doc');col(c).set(id,Object.assign({},p,cp(d)))},async list(c){return [...col(c).values()].map(cp)},
    async claim(c,id,o,ttl){const p=col(c).get(id);if(!p)return false;const l=p.lease;if(l&&l.owner!==o&&l.until>Date.now())return false;p.lease={owner:o,until:Date.now()+ttl};return true}}}
// 가짜 엔진: file.data 첫 글자로 유형을 정한다(T=텍스트, S=스캔, 그 밖=오류). 문항 N개를 만든다
function fakeEngine(N){return {sha256:async b=>require('node:crypto').createHash('sha256').update(Buffer.from(b)).digest('hex'),
  async open(b){return {tag:String.fromCharCode(b[0]),b}},async close(){},async classify(d){return {type:d.tag==='S'?'scan':'text',pages:3}},
  async analyze(d){if(d.tag==='X')throw new Error('깨진 PDF');const items=[];for(let i=1;i<=N;i++)items.push({problemNo:String(i),page:1+Math.floor((i-1)/4),located:true,shape:'number',answerText:String(i),choice:i%2?{choices:5,chosen:(i%5)+1}:null,cross:'none',problemWords:[{t:'문제'+i}]});
    return {items,pagesWords:[[{t:'본문 '+d.tag+d.b.length+'가나다라마바사아자차카타파하'.repeat(3)}]].concat([[{t:'둘째쪽'+d.tag+d.b.length}],[{t:'셋째쪽'+d.tag+d.b.length}]]),pdfType:{type:'text'}}},
  async cropPage(d,pg,items){return items.filter(i=>i.page===pg).map(i=>({problemNo:i.problemNo,blob:{size:1},leak:0}))}}}
const store={async putPdf(f){return {key:'k/'+Math.random().toString(36).slice(2)}},async getPdf(){return new Uint8Array([84,1,2,3])},async putCrop(b,m){return {key:'c/'+m.bookId+m.no,url:'u/'+m.no}}};
const mk=(tag,len)=>({name:tag+'.pdf',type:'application/pdf',data:new Uint8Array([tag.charCodeAt(0),...Array(len).fill(7)]),size:len+1});
test('배정: PDF는 교무행정, 그 밖은 인계',()=>{assert.equal(assign({name:'a.pdf'}).staff,'ops1');assert.equal(assign({name:'a.hwp'}).task,'handoff')});
test('접수→등록→보고, 같은 파일 재첨부는 합침, 중복 내용은 자동 제외, 스캔은 대기',async()=>{
  const db=memdb(),o=new Office({db,storage:store,engine:fakeEngine(12),owner:'a'});
  const T1=mk('T',5);let m=await o.intake([T1,T1]);assert.equal(m.filter(x=>!x.existing).length,1);
  const r=await o.run(m[0].id,T1);assert.equal(r.state,'done');assert.equal(db.s.problems.size,12);assert.equal(db.s.problemKeys.size,12);
  const rep=await db.get('officeReports',m[0].id);assert.equal(rep.aiCalls,0);assert.equal(rep.registered,12);
  const T2=mk('T',5),T2b={...T2,name:'사본.pdf',data:Uint8Array.from([84,7,7,7,7,8])};   // 바이트는 다르지만 같은 내용(가짜 엔진은 길이로 구분하므로 같은 길이)
  m=await o.intake([T2b]);const r2=await o.run(m[0].id,T2b);assert.equal(r2.state,'duplicate');assert.equal(db.s.problems.size,12);
  const S1=mk('S',9);m=await o.intake([S1]);assert.equal((await o.run(m[0].id,S1)).state,'scan');
});
test('중간에 끊겨도 같은 자리에서 이어서 실행(고정 ID, 중복 없음), 다른 화면이 잡고 있으면 건너뜀',async()=>{
  const db=memdb(),o=new Office({db,storage:store,engine:fakeEngine(12),owner:'a'}),f=mk('T',6);
  const m=await o.intake([f]);const r=await o.run(m[0].id,f,{stopAfterPages:2});assert.equal(r.state,'error');
  const j=await db.get('officeJobs',m[0].id);assert.ok(j.progress.pageDone>=1&&j.progress.registered>0);assert.ok(j.pdfKey);
  const b=new Office({db,storage:store,engine:fakeEngine(12),owner:'b'});
  assert.equal((await b.run(m[0].id,null)).skipped?.length>0,true);           // a 의 임대가 남아 있음
  await db.update('officeJobs',m[0].id,{lease:null,state:'registering'});
  assert.ok((await b.resumable()).length===1);const r2=await b.run(m[0].id,null);assert.equal(r2.state,'done');assert.equal(db.s.problems.size,12);
});
test('오류는 이력에 남고 기술 담당 개선 업무가 생기며, 다시 첨부 없이 재시도할 수 있다',async()=>{
  const db=memdb(),o=new Office({db,storage:store,engine:fakeEngine(8),owner:'a'}),f=mk('X',4);
  const m=await o.intake([f]);const r=await o.run(m[0].id,f);assert.equal(r.state,'error');
  const j=await db.get('officeJobs',m[0].id);assert.ok(j.errors.length>=1&&/깨진/.test(j.errors[0].message));
  assert.ok([...db.s.officeTasks.values()].some(t=>t.kind==='improve'&&t.jobId===m[0].id));
});
test('등록 문서: 공개 문서에 정답 없음, 미검증 정답은 자동채점 금지, ✓ 객관식은 번호',()=>{
  const base={bookId:'b',job:{name:'t.pdf',title:'t'},up:{key:'k',url:'u'},now:'n'};
  const mc=buildProblemDocs({...base,pid:'p1',item:{problemNo:'1',page:1,choice:{choices:5,chosen:3},answerText:'③ -1',cross:'none',problemWords:[]}});
  assert.equal(mc.key.answer,'3');assert.equal(mc.key.autoGradeAllowed,true);assert.equal(mc.problem.type,'mc');
  const ex=buildProblemDocs({...base,pid:'p2',item:{problemNo:'2',page:1,choice:null,answerText:'-x^3+1',cross:'none',problemWords:[]}});
  assert.equal(ex.key.autoGradeAllowed,false);assert.equal(ex.key.answerVerify,'unverified');
  for(const f of ['answer','acceptedAnswers','solution','explanation','answerKey','answerText'])assert.ok(!(f in ex.problem));
});
test('AI 인계서: 개인정보·외부 게시 금지 문구 포함, 결과 저장',async()=>{
  const db=memdb(),o=new Office({db,storage:store,engine:fakeEngine(1)});const h=await o.createHandoff({title:'설명회 글',brief:'맘카페 초안',kind:'홍보마케팅'});
  assert.match(h.prompt,/개인정보/);assert.match(h.prompt,/외부 게시는 하지 않는다/);await o.saveHandoffResult(h.id,'초안');assert.equal((await db.get('officeTasks',h.id)).status,'결과 수신');
});
