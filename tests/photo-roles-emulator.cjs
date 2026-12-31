// 실제 보안 규칙(에뮬레이터)으로 비로그인·학생·원장의 사진 권한과 숙제 사진 올리기→보기→지우기를 확인한다. 저장소는 가짜.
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
  const w=(await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'))).default,e={PHOTOS,AI:{async run(){throw Error('AI 호출 금지')}},FIREBASE_PROJECT_ID:projectId};
  const go=(p,t,o={})=>w.fetch(new Request('https://w.test'+p,{...o,headers:{...(t?{Authorization:'Bearer '+t}:{}),...o.headers}}),e,{waitUntil(){}}),photo=k=>'/photo?key='+encodeURIComponent(k);
  const who={없음:null,'비밀번호 틀린 세션':token('uwrong'),학생:token('ua'),'다른 학생':token('ub'),원장:token(DIR)};
  const bank=['mnm/problem-bank/problem-crop/1.png','mnm/problem-bank/problem-solution/1.png','mnm/office/office-pdf/1.pdf','mnm/director/pdf-import/j/pages/1.png'];
  for(const k of bank)files.set(k,{b:Buffer.from('x'),o:{httpMetadata:{contentType:'image/png'}}});
  for(const [n,code] of [['없음',401],['비밀번호 틀린 세션',401],['학생',403],['다른 학생',403],['원장',200]])for(const k of bank)assert.equal((await go(photo(k),who[n])).status,code,n+' '+k);
  console.log('PASS 교재·문제·정답 그림: 비로그인 401, 학생 403, 원장 200');
  // 앱이 보내는 것과 같은 모양(file+kind)으로 숙제·타이머·영상 필기·질문 사진을 올린다
  const up=async(t,kind)=>{const f=new FormData();f.append('file',new File([new Uint8Array([255,216,255,1])],'a.jpg',{type:'image/jpeg'}));f.append('kind',kind);const r=await go('/upload',t,{method:'POST',body:f});return [r.status,await r.json()]};
  assert.equal((await up(null,'homework'))[0],401);
  for(const kind of ['photo','homework','question']){
    const [st,o]=await up(who.학생,kind);assert.equal(st,201,JSON.stringify(o));const key=(o.photo||o).storageKey||(o.photo||o).key;assert(!/problem-bank|office|pdf-import/.test(key));
    for(const n of ['없음','학생','원장']){const r=await go(photo(key),who[n]);assert.equal(r.status,200,kind+' '+n);assert.equal(Buffer.from(await r.arrayBuffer()).length,4)}   // <img> 태그처럼 로그인표 없이도 보인다
    assert.equal((await go(photo(key),who['다른 학생'],{method:'DELETE'})).status,403);assert(files.has(key));
    assert.equal((await go(photo(key),who.학생,{method:'DELETE'})).status,200);assert(!files.has(key));
  }
  console.log('PASS 학생 숙제·인증·질문 사진: 올리기·보기·본인 삭제 정상, 다른 학생 삭제 차단');
  await env.cleanup();process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
