// office/ 화면에서 묶음을 넣어 등록한다. Firebase·Worker·PDF.js 는 가짜(운영 접속 없음). BUNDLE_DIR 를 주면 실제 묶음으로 시험한다.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const TM=require('../problem-type-map.js'),root=path.join(__dirname,'..'),dir=process.env.BUNDLE_DIR,PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const FB=`(()=>{const D=window.__db={problems:{old:{problemText:'직접 올린 문항',imageUrl:'x',sourceName:'예전 교재',status:'active'}},problemKeys:{old:{answer:'7'}}},W=window.__writes=[],C=c=>D[c]||(D[c]={}),cp=v=>JSON.parse(JSON.stringify(v));
const ref=(c,id)=>({async get(){const v=C(c)[id];return {id,exists:!!v,data:()=>v&&cp(v)}},async set(v,o){W.push(c+'/'+id);C(c)[id]=o&&o.merge?{...C(c)[id],...cp(v)}:cp(v)},async update(v){W.push(c+'/'+id);C(c)[id]={...C(c)[id],...cp(v)}}});
const q=(c,f)=>({where:(k,op,v)=>q(c,id=>f(id)&&(op==='>='?id>=v:id<v)),async get(){return {docs:Object.keys(C(c)).filter(f).map(id=>({id,data:()=>cp(C(c)[id])}))}},doc:id=>ref(c,id)});
const fsx=()=>({collection:c=>q(c,()=>true),runTransaction:fn=>fn({get:r=>r.get(),update:(r,v)=>r.update(v)})});fsx.FieldPath={documentId:()=>'id'};
const user={uid:'bcCt2VfFy2dyS786zXGpH0fuHIi2',email:'director@test',getIdToken:async()=>'T'};window.firebase={initializeApp(){},firestore:fsx,auth:()=>({currentUser:user,onAuthStateChanged:f=>setTimeout(()=>f(user),20)})}})();`;
(async()=>{
  const srv=http.createServer((q,s)=>{const f=path.join(root,decodeURIComponent(q.url.split('?')[0]));fs.readFile(f,(e,b)=>{s.writeHead(e?404:200,{'content-type':f.endsWith('.html')?'text/html':'text/javascript'});s.end(b)})});await new Promise(r=>srv.listen(0,'127.0.0.1',r));
  const b=await chromium.launch({args:['--no-sandbox']}),page=await b.newPage({viewport:{width:820,height:1180},deviceScaleFactor:process.env.SHOT?2:1}),errs=[],paths=new Set(),imgs=new Map(),cors={'access-control-allow-origin':'*','access-control-allow-headers':'*'};page.on('pageerror',e=>errs.push(e.message));
  await page.route(/^https:/,async r=>{const q=r.request(),u=new URL(q.url());if(/gstatic/.test(u.host)&&/firebase/.test(u.pathname))return r.fulfill({contentType:'text/javascript',body:/app-compat/.test(u.pathname)?FB:''});if(/cdnjs/.test(u.host))return r.fulfill({contentType:'text/javascript',headers:cors,body:'export const GlobalWorkerOptions={},OPS={};'});
    if(!/mnm-photo-api/.test(u.host))return r.abort();if(q.method()==='OPTIONS')return r.fulfill({status:204,headers:cors});paths.add(q.method()+' '+u.pathname);
    if(u.pathname==='/upload'){const k='k'+imgs.size,body=1;imgs.set(k,1);return r.fulfill({status:201,headers:cors,contentType:'application/json',body:JSON.stringify({ok:true,key:k})})}
    if(!/Bearer /.test(q.headers().authorization||''))return r.fulfill({status:401,headers:cors,body:'{}'});
    return imgs.has(u.searchParams.get('key'))?r.fulfill({headers:cors,contentType:'image/png',body:Buffer.alloc(300,1)}):r.fulfill({status:404,headers:cors,body:''})});
  const small={format:'mnm-problem-bundle',version:1,book:{id:'BK',title:'가상 묶음',grade:'중2',semester:'2학기',curriculumId:'M2-2'},problems:Array.from({length:30},(_,i)=>({id:'BK-'+(100+i),no:i+1,group:'1단원',majorUnit:'도형',middleUnit:'닮음',type:'mc',answer:'3',autoGrade:true,image:'data:image/png;base64,'+PNG}))};
  const files=dir?fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort().map(f=>({name:f,mimeType:'application/json',buffer:fs.readFileSync(path.join(dir,f))})):[{name:'a.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(small))}];
  const src=files.map(f=>JSON.parse(f.buffer)),all=src.flatMap(x=>x.problems),t=Date.now();
  await page.goto('http://127.0.0.1:'+srv.address().port+'/office/index.html');await page.waitForSelector('#pick',{state:'attached'});await page.waitForTimeout(600);await page.setInputFiles('#pick',files);
  await page.waitForFunction(n=>Object.values(__db.officeJobs||{}).filter(j=>['done','review','error'].includes(j.state)).length===n&&__db.officeReports?.stats,files.length,{timeout:80000}).catch(async e=>{console.log(errs,await page.evaluate(()=>document.querySelector('#chat')?.innerText),await page.evaluate(()=>JSON.stringify(Object.values(__db.officeJobs||{}).map(j=>[j.title,j.state,j.phase,j.progress,j.message,j.lastError]))),imgs.size);throw e});
  const db=await page.evaluate(()=>__db),jobs=Object.values(db.officeJobs);jobs.forEach(j=>console.log(j.state,'|',j.title,'|',j.message));
  assert.ok(jobs.every(j=>j.state==='done'));assert.equal(Object.keys(db.problems).length,all.length+1);assert.equal(Object.keys(db.problemKeys).length,all.length+1);
  assert.deepEqual(db.problems.old,{problemText:'직접 올린 문항',imageUrl:'x',sourceName:'예전 교재',status:'active'});assert.deepEqual(db.problemKeys.old,{answer:'7'});
  for(const p of all){const q=db.problems[p.id],k=db.problemKeys[p.id];assert.equal(k.answer,p.answer.trim());assert.equal(k.autoGradeAllowed,p.autoGrade===true);assert.ok(!['answer','acceptedAnswers','explanation','solution'].some(f=>f in q))}
  assert.deepEqual([...paths].sort(),['GET /photo','POST /upload'],'AI 주소를 부르지 않음');assert.deepEqual(errs,[]);
  const ex=all.filter(p=>p.id==='TW22-04-F096'),auto=all.filter(p=>p.autoGrade).length;assert.deepEqual(db.officeReports.stats.stats.all,{registered:all.length+1,usable:all.length+1-ex.length,gradable:auto+1-ex.filter(p=>p.autoGrade).length,typed:all.filter(p=>TM.linked.includes(p.id)).length,untyped:all.length+1-all.filter(p=>TM.linked.includes(p.id)).length});
  console.log('PASS 화면 등록',all.length,'문항 · 채점 가능',auto,'· 그림',imgs.size,'·',Math.round((Date.now()-t)/1000)+'초');
  await page.waitForFunction(()=>/표준 유형 미분류/.test(document.body.innerText));if(process.env.SHOT)await page.screenshot({path:process.env.SHOT});await b.close();srv.close();
})().catch(e=>{console.error(e);process.exit(1)});
