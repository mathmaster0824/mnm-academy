const test=require('node:test'),assert=require('node:assert/strict');
const T=require('../textbook-text-pdf.js'),B=require('../textbook-batch-pipeline.js'),E=require('../textbook-extract-rules.js');
const pw=(s)=>[{t:s,x0:0,y0:0,x1:1,y1:1}];
const fpOf=(texts,nos)=>T.bookFingerprint(texts.map(pw),nos);
const items=(n,o={})=>Array.from({length:n},(_,i)=>({problemNo:String(i+1),located:true,shape:'expression',answerText:'x',...o}));
test('PDF type auto detection',()=>{
  assert.equal(T.classifyPdf(Array(10).fill({textChars:900,imageCover:0.1})).type,'text');
  assert.equal(T.classifyPdf(Array(10).fill({textChars:3,imageCover:0.99})).type,'scan');
  assert.equal(T.classifyPdf([...Array(5).fill({textChars:900,imageCover:0.1}),...Array(5).fill({textChars:0,imageCover:1})]).type,'mixed');
});
test('duplicate by content survives different file; revision is not treated as duplicate',()=>{
  const pages=Array.from({length:40},(_,i)=>'문제 '.repeat(30)+'내용'+i+'가나다라마바사'.repeat(8));
  const a=fpOf(pages,[1,2,3]),b=fpOf(pages,[1,2,3]);
  assert.equal(T.compareBooks(a,b).verdict,'duplicate');
  const rev=pages.map((p,i)=>i%5===0?p.replace(/가나다/g,'변경'):p);
  assert.equal(T.compareBooks(a,fpOf(rev,[1,2,3])).verdict,'revision');
  assert.equal(T.compareBooks(a,fpOf(Array.from({length:40},(_,i)=>'전혀다른'+i+'ㅋ'.repeat(200)),[9])).verdict,'different');
});
test('answer shape + choice cross check + sample picker covers each shape',()=>{
  assert.equal(T.answerShape('③'),'choice');assert.equal(T.answerShape('√3'),'radical');assert.equal(T.answerShape(''),'empty');assert.equal(T.answerShape('12'),'number');
  assert.equal(T.crossCheck({answerText:'∴ 3x^3-x^2+x+3'},{chosen:3,chosenText:'3x^3-x^2+x+3'}).status,'agree');
  assert.equal(T.crossCheck({answerText:'9'},{chosen:3,chosenText:'3x^3'}).status,'unknown');
  const it=[...items(30),...items(5,{shape:'radical'}),{problemNo:'99',shape:'empty'}];
  const s=T.pickSample(it,3);assert.ok(s.some(x=>x.shape==='radical')&&s.some(x=>x.shape==='empty')&&s.filter(x=>x.shape==='expression').length===3);
  assert.equal(T.normalizeMathText('x#+2x@-{a}'),'x^3+2x^2-(a)');
});
test('verification levels are kept separate',()=>{
  const v=T.verificationSummary([{located:true,answerText:'1',cross:'agree'},{located:true,answerText:'',cross:'none'}]);
  assert.deepEqual([v.located,v.contentExtracted,v.autoVerified,v.sampleChecked,v.fullyVerified],[2,1,1,0,0]);
});
const mkDeps=(over={})=>{const calls={reg:[],rule:[]};return {calls,deps:{registered:[],
  fingerprint:async f=>fpOf(f.pages||['p'+f.id],[1]),classify:async f=>({type:f.type||'text'}),
  extract:async f=>{if(f.boom)throw new Error('추출 실패');return {items:f.items||items(10),rule:{k:1}}},
  register:async(f)=>{calls.reg.push(f.id);return {title:f.name}},saveRule:async f=>{calls.rule.push(f.id)},...over}}};
test('batch: one failure does not stop others; scan goes to waiting list; duplicates skipped; AI calls 0',async()=>{
  const {deps,calls}=mkDeps();
  const files=[{id:1,name:'A',pages:['a1','a2']},{id:2,name:'스캔',type:'scan'},{id:3,name:'오류',boom:true},{id:4,name:'A복사본',pages:['a1','a2']},{id:5,name:'D',pages:['d1','d2']},{id:6,name:'누락',pages:['m1'],items:items(10).filter(i=>i.problemNo!=='5')}];
  const r=await B.processBatch(files,deps);
  assert.deepEqual(r.results.map(x=>x.status),['등록','대기','대기','중복','등록','대기']);
  assert.deepEqual(calls.reg,[1,5]);assert.deepEqual(calls.rule,[1,5]);assert.equal(r.aiCalls,0);
  assert.equal(r.pending.length,3);assert.deepEqual(r.pending.map(p=>p.queue),['scan','error','review']);
  assert.match(r.results[5].reason,/번호 누락/);assert.equal(r.summary.registered,2);
});
test('batch: possible revision is held, not auto-registered nor called duplicate',async()=>{
  const base=Array.from({length:40},(_,i)=>'문항 '.repeat(30)+i+'가나다라마바사'.repeat(8));
  const rev=base.map((p,i)=>i%5===0?p.replace(/가나다/g,'변경'):p);
  const {deps}=mkDeps({registered:[{id:'old',title:'기존 교재',fp:fpOf(base,[1])}],fingerprint:async f=>fpOf(rev,[1])});
  const r=await B.processBatch([{id:9,name:'개정판'}],deps);
  assert.equal(r.results[0].status,'대기');assert.match(r.results[0].reason,/개정판/);
});
test('rules persist to a Firestore-like db and reload',async()=>{
  const m=new Map(),db={collection:()=>({doc:id=>({set:async d=>{m.set(id,d)}}),get:async()=>({forEach:f=>[...m.values()].forEach(d=>f({data:()=>d}))})})};
  const s=new E.RuleStore(),fp=E.structureFingerprint({pageW:680,pageH:899,columns:2,numberStyle:'number4',answerTable:false,blueRatio:0.005});
  s.save(fp,{minRatio:0.015},{series:'유형만렙'});await E.saveRules(db,s);
  const s2=await E.loadRules(db);assert.equal(s2.find(fp).rule.series,'유형만렙');assert.equal(s2.find(fp).exact,true);
});
test('unrelated books with the same 1..N numbering are not flagged as revisions',()=>{
  const nos=Array.from({length:300},(_,i)=>i+1);
  const a=fpOf(Array.from({length:30},(_,i)=>'가'+i+'나'.repeat(100)),nos),b=fpOf(Array.from({length:30},(_,i)=>'다'+i+'라'.repeat(100)),nos);
  assert.equal(T.compareBooks(a,b).verdict,'different');
});
test('answer safety: only independently supported answers may be auto-graded',()=>{
  assert.equal(T.answerSafety({answerText:'x^2',shape:'expression',cross:'none'}).autoGradeAllowed,false);
  assert.equal(T.answerSafety({answerText:'x^2',shape:'expression',cross:'none',sample:'ok'}).autoGradeAllowed,false);
  assert.equal(T.answerSafety({answerText:'',shape:'empty'}).verify,'missing');
  assert.equal(T.answerSafety({answerText:'해설',shape:'expression',choice:{chosen:3,choices:5}}).autoGradeAllowed,true);
  assert.equal(T.answerSafety({answerText:'x',shape:'expression',cross:'agree'}).verify,'cross-agree');
  assert.equal(T.answerSafety({answerText:'x',shape:'expression',verified:true}).autoGradeAllowed,true);
});
test('font-learned superscript rule restores exponents by glyph shape, only for that font',()=>{
  const rules=JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname,'../textbook-font-rules.json'),'utf8'));
  assert.equal(T.normalizeByFont('-x #-2x @-7x+5','DZNDFI+NPIE',rules),'-x^3-2x^2-7x+5');
  assert.equal(T.normalizeByFont('a@b','SomeOtherFont',rules),'a@b');
});
