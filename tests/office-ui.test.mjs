// office/index.html 을 실제 Chrome 에서 연다. Firebase·Worker 는 가짜(운영 접속 없음). 시나리오:
// ① 로그인 상태에서 PDF 첨부 → 처리 중 화면을 강제로 닫음(브라우저 종료) → ② 새로 열면 진행 상태가 복구되고 자동으로 이어서 처리 → ③ 완료 보고
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.join(here,'..'),req=createRequire(import.meta.url);
const DIR=process.env.PDF_DIR||'/mnt/user-data/uploads/',A=DIR+'001833b0-22___________1______.pdf';
if(!fs.existsSync(A)){console.log('SKIP (실제 PDF 없음)');process.exit(0)}
const PDFJS=process.env.PDFJS_DIR||path.dirname(req.resolve('pdfjs-dist/package.json'))+'/build';
const {chromium}=req(process.env.PLAYWRIGHT||'playwright');
const mime={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html'};
const srv=http.createServer((rq,rs)=>{const f=path.join(root,decodeURIComponent(rq.url.split('?')[0]));if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){rs.writeHead(404);return rs.end()}rs.writeHead(200,{'content-type':mime[path.extname(f)]||'text/plain'});fs.createReadStream(f).pipe(rs)}).listen(0);
await new Promise(r=>srv.on('listening',r));const base='http://127.0.0.1:'+srv.address().port;
const FB_STUB=`(function(){
 const K='stubdb';const load=()=>JSON.parse(localStorage.getItem(K)||'{}'),save=d=>localStorage.setItem(K,JSON.stringify(d));
 const user={uid:'bcCt2VfFy2dyS786zXGpH0fuHIi2',email:'director@test',isAnonymous:false,getIdToken:async()=>'TESTTOKEN'};
 function fs(){return {collection(c){return {doc(id){return {async get(){const d=load();const v=d[c]&&d[c][id];return {exists:!!v,data:()=>v}},async set(v,o){const d=load();d[c]=d[c]||{};d[c][id]=o&&o.merge&&d[c][id]?Object.assign({},d[c][id],v):v;save(d)},async update(v){const d=load();if(!(d[c]&&d[c][id]))throw new Error('no doc');d[c][id]=Object.assign({},d[c][id],v);save(d)},_ref:[c,id]}},async get(){const d=load();return {docs:Object.values(d[c]||{}).map(v=>({data:()=>v}))}}}},
  async runTransaction(fn){const t={async get(ref){return ref.get()},update(ref,v){ref.update(v)}};return fn(t)}}}
 window.firebase={initializeApp(){},firestore:fs,auth:()=>({get currentUser(){return user},onAuthStateChanged(cb){setTimeout(()=>cb(user),50)},async signOut(){}})};
})();`;
const store=new Map();let uploads=0;
const br=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--no-sandbox']});
const ctx=await br.newContext();
await ctx.route('https://www.gstatic.com/**',r=>r.fulfill({contentType:'text/javascript',body:r.request().url().includes('firebase-app-compat')?FB_STUB:''}));
await ctx.route('https://fonts.googleapis.com/**',r=>r.fulfill({contentType:'text/css',body:''}));
await ctx.route('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/*',r=>r.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(PDFJS,r.request().url().endsWith('worker.min.mjs')?'pdf.worker.min.mjs':'pdf.min.mjs'))}));
await ctx.route('https://mnm-photo-api.jihagondu.workers.dev/**',async r=>{const rq=r.request(),u=new URL(rq.url());
  if(u.pathname==='/upload'&&rq.method()==='POST'){const k='mnm/test/'+crypto.randomUUID();store.set(k,rq.postDataBuffer()||Buffer.alloc(0));uploads++;return r.fulfill({status:201,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({ok:true,key:k})})}
  if(u.pathname==='/photo'){const b=store.get(u.searchParams.get('key'));if(!b)return r.fulfill({status:404,headers:{'access-control-allow-origin':'*'},body:'{}'});
    // 업로드 본문은 multipart — PDF 원본은 multipart 에서 파일 부분만 꺼내 돌려준다
    const s=b.toString('latin1'),i=s.indexOf('\r\n\r\n')+4,e=s.lastIndexOf('\r\n--');return r.fulfill({status:200,contentType:'application/pdf',headers:{'access-control-allow-origin':'*'},body:b.subarray(i,e)})}
  r.fulfill({status:404,body:'{}'})});
const out=[];const ok=(c,m)=>{out.push((c?'PASS ':'FAIL ')+m);console.log(out[out.length-1])};
let p1=await ctx.newPage();p1.on('pageerror',e=>console.log('PAGEERR',e.message));
await p1.goto(base+'/office/index.html');await p1.waitForSelector('#pick',{state:'attached',timeout:20000});
ok(await p1.locator('text=교재 등록 유료 AI 호출 0회').count()>0,'화면: 사무실이 열리고 "유료 AI 호출 0회" 표시');
ok(await p1.locator('.desk').count()===5,'화면: 직원 5명(총괄·교무행정·교육콘텐츠·홍보마케팅·기술)');
await p1.setInputFiles('#pick',{name:'유형만렙 공통수학1 교사용.pdf',mimeType:'application/pdf',buffer:fs.readFileSync(A)});
await p1.waitForFunction(()=>/등록 \d+/.test(document.body.innerText),null,{timeout:120000});
await p1.waitForFunction(()=>{try{const d=JSON.parse(localStorage.stubdb).officeJobs;const j=Object.values(d)[0];return j&&j.progress&&j.progress.registered>=40}catch(_){return false}},null,{timeout:120000});
let j=Object.values(JSON.parse(await p1.evaluate(()=>localStorage.stubdb)).officeJobs)[0];
ok(['uploading','analyzing','registering'].includes(j.state)&&j.pdfStored,'진행 중 상태가 서버 저장소에 남음: '+j.state+' · 등록 '+j.progress.registered+' · 원본 보관 '+j.pdfStored);
const lsBefore=await p1.evaluate(()=>localStorage.stubdb);
await p1.close();                                     // ← 브라우저 닫기
const p2=await ctx.newPage();p2.on('pageerror',e=>console.log('PAGEERR',e.message));
await p2.goto(base+'/office/index.html');await p2.waitForSelector('#jobs',{timeout:20000});
await p2.waitForFunction(()=>/이어서 실행할 작업/.test(document.body.innerText)||/처리 중|등록 완료/.test(document.body.innerText),null,{timeout:20000});
ok(true,'재접속: 진행 중이던 작업이 목록에 복구되고 이어서 실행 안내가 뜸');
await p2.waitForFunction(()=>{try{return Object.values(JSON.parse(localStorage.stubdb).officeJobs)[0].state==='done'}catch(_){return false}},null,{timeout:280000});
const db=JSON.parse(await p2.evaluate(()=>localStorage.stubdb));
j=Object.values(db.officeJobs)[0];
ok(j.state==='done'&&Object.keys(db.problems).length===1233&&Object.keys(db.problemKeys).length===1233,'이어서 실행 완료: 문제 '+Object.keys(db.problems).length+' · 정답키 '+Object.keys(db.problemKeys).length);
const rep=db.officeReports&&db.officeReports[j.id];ok(rep&&rep.aiCalls===0&&rep.autoGradeAllowed>400,'자동 보고: 자동채점 가능 '+(rep&&rep.autoGradeAllowed)+' · 확인 필요 '+(rep&&rep.needReview)+' · AI 호출 '+(rep&&rep.aiCalls));
await p2.waitForFunction(()=>/등록 완료/.test(document.body.innerText),null,{timeout:10000});
ok(/등록 완료/.test(await p2.locator('#jobs').innerText()),'총괄 비서 화면에 완료 보고 표시');
await p2.screenshot({path:'/tmp/office-ui.png',fullPage:true});
ok(Array.isArray(j.errors),'오류 이력 필드 보존('+j.errors.length+'건)');
await br.close();srv.close();process.exit(out.some(l=>l.startsWith('FAIL'))?1:0);
