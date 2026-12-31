// 문제은행 그림·정답·교재 원본은 주소를 알아도 원장 로그인 없이는 열리지 않는다(가짜 저장소, 외부 접속 없음)
const test=require('node:test'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url'),path=require('node:path'),fs=require('node:fs');
const src=fs.readFileSync(path.join(__dirname,'../worker/mnm-photo-api.js'),'utf8'),uid=/DIRECTOR_UID\s*=\s*["']([^"']+)/.exec(src)[1];
const token=(sub,pid)=>'h.'+Buffer.from(JSON.stringify({sub,aud:pid,iss:'https://securetoken.google.com/'+pid,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.s';
test('로그인·역할별 열람',async()=>{
  const w=(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'))).default,pid='demo-p',gets=[];
  const env={FIREBASE_PROJECT_ID:pid,PHOTOS:{async get(k){gets.push(k);return /none/.test(k)?null:{body:'img',httpEtag:'e',writeHttpMetadata(h){h.set('content-type','image/png')}}}}};
  const old=global.fetch;global.fetch=async u=>{u=String(u);if(u.includes('meta/settings'))return new Response('{}');if(u.includes('studentSessions/stu'))return new Response(JSON.stringify({fields:{studentId:{stringValue:'s1'}}}));if(u.includes('students/s1'))return new Response('{}');return new Response('',{status:403})};
  try{
    const open=async(key,t)=>w.fetch(new Request('https://w.test/photo?key='+encodeURIComponent(key),t?{headers:{Authorization:'Bearer '+t}}:{}),env,{waitUntil(){}});
    const director=token(uid,pid),student=token('stu',pid),forged=token('nobody',pid);
    for(const key of ['mnm/problem-bank/problem-crop/1.png','mnm/problem-bank/problem-solution/1.png','mnm/office/office-pdf/1.pdf','mnm/director/pdf-import/j/crops/1-1.png','mnm/director/pdf-import/j/pages/1.png','mnm/problem-bank/lock-check/none']){
      const n=gets.length;assert.equal((await open(key)).status,401);assert.equal((await open(key,forged)).status,401);assert.equal((await open(key,'x.y.z')).status,401);assert.equal((await open(key,student)).status,403);
      assert.equal(gets.length,n,'막힌 요청은 보관소를 읽지도 않는다');
    }
    const ok=await open('mnm/problem-bank/problem-crop/1.png',director);assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'private, no-store');
    // 학생 숙제 사진 등 다른 사진은 지금까지와 같다
    assert.equal((await open('mnm/s1/homework/1.jpg')).status,200);
    assert.equal((await open('mnm/s1/general/1.jpg',student)).status,200);assert.equal((await open('mnm/director/general/1.jpg')).status,200);
    assert.equal((await open('mnm/director/pdf-import/j/source.pdf',director)).status,400);
    // 슬래시·대소문자·중복 인코딩으로 돌아가지 못한다
    for(const key of ['/mnm/problem-bank/problem-crop/1.png','//mnm/problem-bank/problem-crop/1.png','mnm/x/../problem-bank/problem-crop/1.png','mnm//problem-bank/problem-crop/1.png']){
      gets.length=0;const r=await open(key);assert.ok(r.status!==200||!gets.some(k=>k==='mnm/problem-bank/problem-crop/1.png'),key+' '+r.status);
    }
  }finally{global.fetch=old}
});
test('AI 정책을 정하지 않으면 지금 운영과 같고, OFF를 켤 때만 막힌다',async()=>{
  const m=await import('data:text/javascript;base64,'+Buffer.from(src+'\nexport {runAnalysisModel as __run,aiPolicyMode as __mode};').toString('base64'));let calls=0,puts=0;
  const env=p=>({...(p?{AI_POLICY:p}:{}),AI:{async run(){calls++;return 'ok'}},PHOTOS:{async get(){return null},async put(){puts++}}});
  assert.equal(await m.__run(env(),{}),'ok');assert.deepEqual([calls,puts,m.__mode(env())],[1,0,'UNSET']);
  await assert.rejects(m.__run(env('OFF'),{}),/차단/);await assert.rejects(m.__run(env('오타'),{}),/차단/);assert.equal(calls,1);
});
