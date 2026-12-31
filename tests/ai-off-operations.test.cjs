// AI를 끈 상태에서 학원 운영 기능이 그대로인지 확인(가짜 서버). AI 분석만 막히고, 질문·해설 연결은 끊기지 않아야 한다.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),worker=fs.readFileSync(path.join(__dirname,'../worker/mnm-photo-api.js'),'utf8');
const fn=n=>{const i=html.indexOf('async function '+n+'(');assert.ok(i>0,n);return html.slice(i,html.indexOf('\n}',i)+2)};
test('Worker의 AI 실행은 정책 관문 한 곳에만 있다',()=>{
  const at=worker.indexOf('async function runAnalysisModel'),end=worker.indexOf('\n}',at);
  for(const m of worker.matchAll(/env\.AI\.run\(/g))assert.ok(m.index>at&&m.index<end);
  assert.ok(worker.indexOf('await aiGate(env)',at)<worker.indexOf('env.AI.run(',at));
});
test('AI가 막혀도 질문·해설의 문제 연결은 끊기지 않고 검토 대기로 남는다',async()=>{
  const saved=[],c=vm.createContext({console:{warn(){}},photoStorageKey:()=>'',analyzeProblemDraftWithServer:async()=>{throw new Error('AI 사용이 차단되었습니다(정책 OFF)')},problemAiPatch(){},problemUpdateDoc:async(...a)=>saved.push(a)});
  vm.runInContext(fn('analyzeOperationalProblemDraft')+';globalThis.f=analyzeOperationalProblemDraft',c);
  const d=await c.f({id:'d1',cropKey:'k',questionText:'질문'});assert.equal(d.status,'review');assert.equal(d.questionText,'질문');assert.equal(saved[0][2].analysis.status,'vision-pending');
});
test('사진 올리기·보기와 상태 확인은 AI 없이 동작한다',async()=>{
  let calls=0;const m=new Map(),env={AI:{run:async()=>{calls++}},PHOTOS:{async get(k){const v=m.get(k);return v?{body:v.b,httpMetadata:v.o.httpMetadata,customMetadata:v.o.customMetadata,json:async()=>JSON.parse(v.b),writeHttpMetadata(h){h.set('content-type',v.o.httpMetadata.contentType)},httpEtag:'e'}:null},async put(k,b,o={}){m.set(k,{b,o});return {}},async head(k){return m.get(k)||null}}};
  const c=vm.createContext({Response,Request,Headers,URL,Blob,File,FormData,TextEncoder,TextDecoder,Uint8Array,ArrayBuffer,AbortSignal,console,atob,btoa,setTimeout,clearTimeout,crypto:require('node:crypto').webcrypto,fetch:async()=>new Response(JSON.stringify({fields:{}}),{status:200})});
  vm.runInContext(worker.replace('export default {','globalThis.worker={'),c);
  const tok='h.'+Buffer.from(JSON.stringify({user_id:'bcCt2VfFy2dyS786zXGpH0fuHIi2',sub:'bcCt2VfFy2dyS786zXGpH0fuHIi2',exp:9e9,aud:'math-master-6a888',iss:'https://securetoken.google.com/math-master-6a888'})).toString('base64url')+'.s',H={Authorization:'Bearer '+tok,'X-MNM-Role':'director'};
  const go=(p,o)=>c.worker.fetch(new Request('https://w'+p,o),env,{waitUntil(){}}),f=new FormData();f.append('file',new File([new Uint8Array([1,2,3])],'a.png',{type:'image/png'}));f.append('category','homework');f.append('studentId','s1');
  const up=await go('/upload',{method:'POST',headers:H,body:f}),o=await up.json();assert.ok(up.ok&&o.key,JSON.stringify(o));
  assert.equal((await go('/photo?key='+encodeURIComponent(o.key))).status,200);const h=await (await go('/health')).json();assert.equal(h.aiPolicy,'UNSET');assert.equal(h.ok,true);
  env.AI_POLICY='OFF';assert.equal((await (await go('/health')).json()).aiPolicy,'OFF');await env.PHOTOS.put('mnm/x.png','img',{httpMetadata:{contentType:'image/png'}});const a=await go('/analyze-problem',{method:'POST',headers:{...H,'Content-Type':'application/json'},body:JSON.stringify({cropKey:o.key})});
  assert.ok(!a.ok);assert.equal(calls,0);
});
