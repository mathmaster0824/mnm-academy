// 일부만 등록하는 교재: 그림 보호 확인, 보류함, 교재 전체 문항 수, 미분류 집계, 이어서 등록(합성 데이터)
const test=require('node:test'),assert=require('node:assert/strict');
const B=require('../office/office-bundle.js'),{Office}=require('../office/office-core.js');
const cp=v=>JSON.parse(JSON.stringify(v)),IMG='data:image/png;base64,iVBORw0KGgo=';
function memdb(){const s={},col=c=>s[c]||(s[c]=new Map());return {s,async get(c,id){const v=col(c).get(id);return v?cp(v):null},async set(c,id,d,o){col(c).set(id,o&&o.merge?{...col(c).get(id),...cp(d)}:cp(d))},
  async update(c,id,d){col(c).set(id,{...col(c).get(id),...cp(d)})},async list(c){return [...col(c).values()].map(cp)},async entries(c,x){return [...col(c)].filter(([id])=>!x||id.startsWith(x)).map(([id,data])=>({id,data:cp(data)}))},
  async claim(c,id,owner,ttl){col(c).get(id).lease={owner,until:Date.now()+ttl};return true}}}
const storage=(locked=true)=>({ups:[],async isLocked(){return locked},async putCrop(b,m){this.ups.push(m.no);return {key:'k/'+m.no,url:'https://x.test/photo?key='+m.no}},async imageOk(){return true}});
// 전체 30문항: 20개 확정, 10개 보류
const book={id:'PB',title:'가상 교재',grade:'고1',semester:'1학기',curriculumId:'H-CM1',totalProblems:30,pageTotals:{9:16,11:14}};
const id=i=>'PB-'+String(i).padStart(4,'0'),page=i=>i<16?9:11;
const ready=i=>({id:id(i),no:i,page:page(i),group:'01 가',middleUnit:'가',type:i%2?'mc':'short',answer:i%2?'3':String(i),autoGrade:true,answerSpec:i%2?{kind:'choice',value:[3]}:{kind:'number',value:String(i),unit:''},typeLabel:'교재 유형',image:IMG,solutionImage:IMG});
const hold=i=>({id:id(i),no:i,page:page(i),group:'01 가',middleUnit:'가',reason:'수식 정답 확인 전',image:IMG,solutionImage:IMG,answerImage:IMG});
const range=(a,b,f)=>Array.from({length:b-a},(_,k)=>f(a+k));
const pack=o=>({format:'mnm-problem-bundle',version:1,book,...o}),asFile=(b,n='x.json')=>{const data=new TextEncoder().encode(JSON.stringify(b));return {name:n,data,size:data.length}};
const engine={sha256:async b=>require('node:crypto').createHash('sha256').update(Buffer.from(b)).digest('hex')};
const run=async(o,b)=>{const f=asFile(b),[m]=await o.intake([f]);return {r:await o.run(m.id,f),job:()=>o.db.get('officeJobs',m.id)}};
test('그림 보호가 꺼져 있으면 한 장도 올리지 않고 멈춘다',async()=>{
  const db=memdb(),st=storage(false),o=new Office({db,storage:st,engine,owner:'a'}),{r}=await run(o,pack({problems:range(0,20,ready)}));
  assert.equal(r.state,'error');assert.match(r.error,/보호가 아직/);assert.equal(st.ups.length,0);assert.equal(db.s.problems?.size||0,0);assert.equal(db.s.officeBooks?.size||0,0);
});
test('확정분·보류분을 따로 등록해도 교재 전체 문항 수가 유지되고 완료로 표시되지 않는다',async()=>{
  const db=memdb(),o=new Office({db,storage:storage(),engine,owner:'a'});
  const a=await run(o,pack({problems:range(0,20,ready)}));assert.equal(a.r.state,'done',a.r.error);
  assert.match(a.r.message,/전체 30문항 중 20문항 등록 \(부분 등록 — 교재 완료 아님\)/);assert.equal((await a.job()).partialBook,true);
  const h=await run(o,pack({problems:[],holds:range(20,30,hold)}));assert.equal(h.r.state,'done',h.r.error);assert.match(h.r.message,/보류함 보관 10\/10/);
  const b=await db.get('officeBooks','bundle_PB');assert.deepEqual([b.count,b.total,b.held,b.partial],[20,30,10,true]);assert.deepEqual(b.pageTotals,book.pageTotals);
  assert.equal(db.s.problems.size,20);assert.equal(db.s.problemHolds.size,10);assert.ok(!range(20,30,id).some(x=>db.s.problems.has(x)||db.s.problemKeys.has(x)));
  const s=await o.stats();assert.deepEqual(s.all,{registered:20,usable:20,gradable:20,typed:0,untyped:20});
  assert.deepEqual(s.partial,[{title:'가상 교재',count:20,total:30,held:10,complete:false}]);assert.match(B.statsText(s,[],''),/미분류 20[\s\S]*30문항 중 20문항 등록 \(부분 등록/);
  // 보류 문항의 정답이 확인되면 같은 교재에 이어서 등록하고, 그때 비로소 전체 등록이 된다. 앞서 등록한 문항은 그대로다.
  const before=JSON.stringify([...db.s.problems,...db.s.problemKeys]);
  const c=await run(o,pack({problems:range(20,30,ready)}));assert.equal(c.r.state,'done',c.r.error);assert.match(c.r.message,/\(전체 등록\)/);
  const n=await db.get('officeBooks','bundle_PB');assert.deepEqual([n.count,n.held,n.partial],[30,0,false]);assert.ok([...db.s.problemHolds.values()].every(x=>x.status==='registered'&&x.cropKey));
  assert.equal(JSON.stringify([...[...db.s.problems].slice(0,20),...[...db.s.problemKeys].slice(0,20)]),before);
  // 보류 파일을 다시 넣어도 등록된 문항이 보류로 되돌아가지 않는다
  await db.update('officeJobs',(await h.job()).id||[...db.s.officeJobs.keys()][1],{state:'queued',lease:null});
  assert.ok([...db.s.problemHolds.values()].every(x=>x.status==='registered'));
});
test('보류 보관이 중간에 끊기면 이어서 남은 것만 보관한다',async()=>{
  const db=memdb(),st=storage(),o=new Office({db,storage:st,engine,owner:'a'}),put=st.putCrop;let n=0;st.putCrop=async function(...a){if(++n>9)throw new Error('연결 끊김');return put.apply(this,a)};
  const f=asFile(pack({problems:[],holds:range(20,30,hold)})),[m]=await o.intake([f]);let r=await o.run(m.id,f);assert.equal(r.state,'error');const kept=db.s.problemHolds.size;assert.ok(kept<10);
  st.putCrop=put;st.ups=[];await db.update('officeJobs',m.id,{state:'queued',lease:null});r=await o.run(m.id,f);assert.equal(r.state,'done',r.error);assert.equal(db.s.problemHolds.size,10);assert.equal(st.ups.length,(10-kept)*3);
});
test('맞지 않는 묶음은 거절한다',()=>{
  const bad=(f,re)=>{const b=cp(pack({problems:range(0,4,ready),holds:range(4,6,hold)}));f(b);assert.match(B.bundleError(b),re)};
  assert.equal(B.bundleError(pack({problems:range(0,4,ready),holds:range(4,6,hold)})),'');
  bad(b=>{b.book.totalProblems=29},/전체 문항 수/);bad(b=>{b.holds[0].id=b.problems[0].id},/중복/);bad(b=>{b.problems[0].page=99},/쪽 정보/);bad(b=>{delete b.problems[0].answerSpec},/채점 기준이 없/);
  bad(b=>{b.problems[1].answerSpec.value=[4]},/서로 맞지/);bad(b=>{b.problems[1].answerSpec={kind:'choice',unordered:true,value:[3,4]}},/하나만/);bad(b=>{b.problems[1].answerSpec.value=[3,4]},/순서가 의미 없는/);bad(b=>{b.holds[0].reason=''},/보류 이유/);bad(b=>{delete b.book.totalProblems;delete b.book.pageTotals},/전체 문항 수가 없/);
});
test('원장 직접 채점 문항은 채점 기준과 함께 등록되고 자동 채점되지 않는다',async()=>{
  const db=memdb(),o=new Office({db,storage:storage(),engine,owner:'a'}),{autoGrade,answerSpec,answer,...base}=ready(20),item={...base,type:'constructed',gradingGuide:'양쪽을 계산해 같음을 보이면 정답'};
  await run(o,pack({problems:[],holds:[hold(20)]}));assert.equal((await o.stats()).partial[0].held,1);
  const {r}=await run(o,pack({problems:[item]}));assert.equal(r.state,'done',r.error);
  const p=db.s.problems.get(id(20)),k=db.s.problemKeys.get(id(20));assert.equal(p.type,'constructed');assert.ok(!JSON.stringify(p).includes('양쪽을'),'문제 쪽에는 채점 기준이 없다');
  assert.equal(k.explanation,item.gradingGuide);assert.equal(k.autoGradeAllowed,false);assert.equal(k.answer,'');assert.equal(db.s.problemHolds.get(id(20)).status,'registered');
  const s=await o.stats();assert.deepEqual([s.all.registered,s.all.usable,s.all.gradable],[1,1,0]);
  for(const x of [{...item,autoGrade:true},{...item,answerSpec:{kind:'number',value:'1'}},{...item,gradingGuide:3},{...ready(20),gradingGuide:'x'}])assert.notEqual(B.bundleError(pack({problems:[x]})),'');
});
test('단위 필수 표시는 이미 등록된 정답의 그 칸만 채우고 나머지는 그대로 둔다',async()=>{
  const db=memdb(),o=new Office({db,storage:storage(),engine,owner:'a'}),unit=(i,o={})=>({...ready(i),answer:i+'m',answerSpec:{kind:'number',value:String(i),unit:'m',...o}});
  await run(o,pack({problems:[unit(2),unit(4),unit(6)]}));await db.update('problemKeys',id(4),{answerSpec:{kind:'number',value:'44',unit:'m'}});
  const all=()=>cp([...db.s.problems,...db.s.problemKeys]),a=all(),need=[unit(2,{unitRequired:true}),unit(4,{unitRequired:true}),unit(6)],{r}=await run(o,pack({problems:need}));assert.equal(r.state,'done',r.error);assert.match(r.message,/단위 필수 표시 1/);
  const b=all(),diff=b.filter((x,i)=>JSON.stringify(x)!==JSON.stringify(a[i]));assert.equal(diff.length,1);assert.equal(diff[0][0],id(2));
  const {answerSpec,...rest}=diff[0][1],{answerSpec:was,...old}=a.find(x=>x[0]===id(2)&&x[1].answerSpec)[1];assert.deepEqual(rest,old);assert.deepEqual(answerSpec,{...was,unitRequired:true});
});
