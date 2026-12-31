// 학생 사진 보호(STUDENT_PHOTO_LOCK=ON) 시험: 실제 보안 규칙(에뮬레이터)+실제 Worker+실제 앱 화면. 저장소는 가짜이며 운영에는 켜져 있지 않다.
const {initializeTestEnvironment}=require('@firebase/rules-unit-testing'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const port=Number(process.env.MNM_FIRESTORE_PORT||18210),root=path.join(__dirname,'..'),projectId='demo-mnm-photo-roles';
const src=fs.readFileSync(process.env.MNM_WORKER||path.join(root,'worker/mnm-photo-api.js'),'utf8'),DIR=/DIRECTOR_UID\s*=\s*["']([^"']+)/.exec(src)[1];
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const token=uid=>{const now=Math.floor(Date.now()/1000);return b64({alg:'none',typ:'JWT'})+'.'+b64({iss:'https://securetoken.google.com/'+projectId,aud:projectId,sub:uid,user_id:uid,iat:now,auth_time:now,exp:now+3600,firebase:{sign_in_provider:'custom',identities:{}}})+'.'};
(async()=>{
  const env=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port,rules:fs.readFileSync(path.join(root,'firestore.rules'),'utf8')}});
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c=>{const d=c.firestore();for(const n of ['a','b'])await Promise.all([
    d.doc('students/s'+n).set({name:'시험 '+n,status:'active'}),d.doc('studentSessions/u'+n).set({studentId:'s'+n,code:'C'+n,pin:'1111'}),
    d.doc('studentCodes/C'+n).set({studentId:'s'+n,status:'active'}),d.doc('studentPins/C'+n).set({pin:'1111'})]);
    await d.doc('studentSessions/uwrong').set({studentId:'sa',code:'Ca',pin:'9999'})});
  const real=global.fetch;global.fetch=(u,o)=>real(String(u).replace('https://firestore.googleapis.com','http://127.0.0.1:'+port),o);
  const files=new Map(),PHOTOS={async put(k,b,o={}){files.set(k,{b:Buffer.from(b instanceof ArrayBuffer?b:await new Response(b).arrayBuffer()),o})},async head(k){const v=files.get(k);return v?{customMetadata:v.o.customMetadata||{},httpMetadata:v.o.httpMetadata||{},size:v.b.length}:null},
    async get(k){const v=files.get(k);return v?{...(await this.head(k)),body:v.b,httpEtag:'e',writeHttpMetadata(h){h.set('content-type',v.o.httpMetadata?.contentType||'')}}:null},async delete(k){files.delete(k)}};
  const w=(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'))).default,e={PHOTOS,AI:{async run(){throw Error('AI 호출 금지')}},FIREBASE_PROJECT_ID:projectId,STUDENT_PHOTO_LOCK:'ON'};
  const go=(p,t,o={})=>w.fetch(new Request('https://w.test'+p,{...o,headers:{...(t?{Authorization:'Bearer '+t}:{}),...o.headers}}),e,{waitUntil(){}}),photo=k=>'/photo?key='+encodeURIComponent(k);
  const {assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
  const T={없음:null,'비밀번호 틀린 세션':token('uwrong'),A:token('ua'),B:token('ub'),원장:token(DIR)},get=async(k,t,q)=>(await go(photo(k)+(q?'&q='+encodeURIComponent(q):''),T[t])).status;
  const put=k=>files.set(k,{b:Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'),o:{httpMetadata:{contentType:'image/gif'}}}),D='mnm/director/general/',K={a:'mnm/sa/general/1.jpg',b:'mnm/sb/general/1.jpg',answer:D+'answer.jpg',lib:D+'lib.jpg',other:D+'other.jpg',old:D+'old.jpg'};
  Object.values(K).forEach(put);const ref=k=>({url:'/photo?key='+encodeURIComponent(k),storageKey:k}),AUTO='학습보관함에서 출처가 정확히 일치하는 풀이를 연결했어요.';
  await env.withSecurityRulesDisabled(async c=>{const d=c.firestore();
    await d.doc('questions/answer_unknown_%5B%22a%22%5D').set({studentId:'sa',answerText:'설명',status:'답변완료',answerPhotos:[ref(K.answer)],photos:[ref(K.a)]});
    await d.doc('questions/qold').set({studentId:'sa',answerText:'',answerPhotos:['https://w.test/photo?key='+encodeURIComponent(K.old)]});   // 예전 형식(주소 글자, 확인 표시 없음)
    await d.doc('questions/qb').set({studentId:'sb',answerText:'설명',answerPhotos:[ref(K.other)]});
    await d.doc('solutionPhotos/s1').set({sourceKey:'책|61|13',photo:ref(K.lib)})});
  const Q='answer_unknown_%5B%22a%22%5D';
  // 1. 누가 무엇을 볼 수 있나
  for(const t of ['없음','비밀번호 틀린 세션'])for(const k of Object.values(K))assert.equal(await get(k,t,Q),401,t+k);
  for(const k of Object.values(K))assert.equal(await get(k,'원장'),200,'원장 '+k);
  assert.equal(await get(K.a,'A'),200);assert.equal(await get(K.b,'A'),403);assert.equal(await get(K.a,'B'),403);
  assert.equal(await get(K.answer,'A',Q),200);assert.equal(await get(K.old,'A','qold'),200);
  assert.equal(await get(K.answer,'A'),403,'어느 질문의 답변인지 모르면 열지 않음');assert.equal(await get(K.answer,'B',Q),403,'다른 학생의 질문 번호를 알아도 안 열림');
  assert.equal(await get(K.other,'A','qb'),403);assert.equal(await get(K.other,'A',Q),403);assert.equal(await get(K.b,'A',Q),403);assert.equal(await get(K.lib,'A',Q),403,'받지 않은 학습보관함 사진');
  for(const k of ['mnm/problem-bank/problem-crop/1.png','ai-usage/2026-12-31.json','mnm/sa2/general/1.jpg'])assert.equal(await get(k,'A',Q),403,k);
  console.log('PASS 비로그인 401 · 다른 학생 403 · 본인 사진과 받은 답변만 200 · 원장 전체');
  // 2. 꾸며서 볼 수 있나: 자기 질문에 남의 사진 주소를 적어 넣는 시도
  const A=env.authenticatedContext('ua').firestore(),dir=env.authenticatedContext(DIR).firestore(),base={studentId:'sa',text:'질문',photos:[ref(K.a)],answerText:'',answerPhotos:[],status:'대기',sourceKey:'책|61|13'};
  await assertSucceeds(A.doc('questions/n1').set(base));
  await assertFails(A.doc('questions/n1').update({answerPhotos:[ref(K.other)]}));await assertFails(A.doc('questions/n1').update({answerText:'가짜'}));await assertFails(A.doc('questions/n1').update({autoAnswerSeen:true}));
  await assertFails(A.doc('questions/n2').set({...base,answerPhotos:[ref(K.other)]}));await assertFails(A.doc('questions/n2').set({...base,answerText:AUTO,answerPhotos:[ref(K.other)],autoAnswerSeen:true}));
  await assertSucceeds(A.doc('questions/n3').set({...base,answerText:AUTO,status:'답변완료',answerPhotos:[ref(K.other),ref(K.b),ref(K.lib)]}));
  assert.equal(await get(K.other,'A','n3'),403,'자동 답변인 척해도 보관함에 없으면 막힘');assert.equal(await get(K.b,'A','n3'),403);assert.equal(await get(K.lib,'A','n3'),200,'출처가 같은 자동 답변은 보임');
  // 3. 평소 쓰는 기능: 질문 고치기·취소, 원장 답변·확인
  await assertSucceeds(A.doc('questions/n1').set({text:'고침',photos:[ref(K.a)],status:'대기'},{merge:true}));await assertSucceeds(A.doc('questions/n1').set({status:'취소',questionCloseReason:'x'},{merge:true}));
  await assertSucceeds(dir.doc('questions/n1').set({answerText:'답',answerPhotos:[ref(K.answer)],status:'답변완료',autoAnswerSeen:true},{merge:true}));assert.equal(await get(K.answer,'A','n1'),200);
  await assertSucceeds(A.doc('questions/n1').set({text:'다시',status:'대기'},{merge:true}));assert.equal(await get(K.answer,'A','n1'),200);
  console.log('PASS 답변 칸 위조 차단 · 자동 답변 유지 · 질문 고치기와 원장 답변 정상');
  // 4. 올린 직후 본인만 보임, 원장이 학생 대신 올린 사진도 그 학생만
  const up=async(t,sid)=>{const f=new FormData();f.append('file',new File([new Uint8Array([255,216,255,1])],'a.jpg',{type:'image/jpeg'}));f.append('kind','homework');if(sid)f.append('studentId',sid);const o=await(await go('/upload',T[t],{method:'POST',body:f})).json();return (o.photo||o).storageKey||(o.photo||o).key};
  for(const k of [await up('A'),await up('A','sb'),await up('원장','sa')]){assert(k.startsWith('mnm/sa/'),k);assert.deepEqual([await get(k,'A'),await get(k,'B'),await get(k,'없음'),await get(k,'원장')],[200,403,401,200])}
  // 5. 잠금을 켜지 않으면 지금과 똑같다
  e.STUDENT_PHOTO_LOCK='';for(const t of Object.keys(T))assert.equal(await get(K.b,t),200);e.STUDENT_PHOTO_LOCK='ON';
  console.log('PASS 올린 사진은 본인과 원장만 · 잠금을 끄면 현재와 같음');
  // 6. 실제 앱 화면: 그림이 실제로 뜨는지
  const {chromium}=require('playwright'),b=await chromium.launch(process.env.MNM_CHROMIUM?{executablePath:process.env.MNM_CHROMIUM}:{}),STUB=require('./helpers/firestore-stub.js');
  const open=async(role,sid,t)=>{const p=await b.newPage(),errs=[];p.on('pageerror',x=>errs.push(x.message));
    await p.route(/^https?:/,async r=>{const u=new URL(r.request().url());if(/firebasejs/.test(u.href))return r.fulfill({contentType:'application/javascript',body:STUB});
      if(!/workers\.dev$/.test(u.hostname))return r.abort();const h=r.request().headers();if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'authorization,x-mnm-role'}});
      const x=await go(u.pathname+u.search,null,{headers:h.authorization?{Authorization:h.authorization}:{}});return r.fulfill({status:x.status,headers:Object.fromEntries(x.headers),body:Buffer.from(await x.arrayBuffer())})});
    await p.goto('file://'+path.join(root,'index.html'));await p.waitForTimeout(600);
    const out=await p.evaluate(async({role,sid,t,K,Q})=>{session={mode:role,studentId:sid};window.photoApiToken=async()=>t;const ref=k=>({url:'/photo?key='+encodeURIComponent(k),storageKey:k});
      db.questions=sid==='sa'||role==='director'?[{id:Q,studentId:'sa',answerPhotos:[ref(K.answer)]}]:[];const box=document.createElement('div');document.body.append(box);
      const draw=()=>{box.innerHTML=['a','b','answer','other'].map(n=>`<img data-n="${n}" src="${photoSrc(ref(K[n]))}">`).join('')},wait=ms=>new Promise(r=>setTimeout(r,ms)),state=()=>Object.fromEntries([...box.children].map(i=>[i.dataset.n,i.src.startsWith('blob:')&&i.naturalWidth>0]));
      draw();await wait(900);const first=state();draw();const again=[...box.querySelectorAll('img')].filter(i=>i.src.startsWith('blob:')).length;
      const lb=document.getElementById('lightboxImg'),seen=[];lbArray=[ref(K.a),ref(K.answer)];lbLabels=[];MnmPrivatePhotos.clear();for(lbIndex of [0,1]){showLightboxImage();await wait(400);seen.push(lb.src.startsWith('blob:')&&lb.naturalWidth>0)}
      const dl=(await MnmPrivatePhotos.open(rawPhotoSrc(ref(K.a)))).status;return {first,again,seen,dl}},{role,sid,t,K,Q});await p.close();return {...out,errs}};
  const [x,y,z]=await Promise.all([open('student','sa',T.A),open('student','sb',T.B),open('director','',T.원장)]);await b.close();
  assert.deepEqual(x,{first:{a:true,b:false,answer:true,other:false},again:2,seen:[true,true],dl:200,errs:[]});assert.deepEqual([y.first,y.seen,y.dl],[{a:false,b:true,answer:false,other:false},[false,false],403]);assert.deepEqual([z.first,z.seen,z.dl],[{a:true,b:true,answer:true,other:true},[true,true],200]);
  console.log('PASS 실제 화면: 본인 사진·받은 답변·확대 보기·내려받기 정상, 다른 학생 화면에는 뜨지 않음');
  await env.cleanup();process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
