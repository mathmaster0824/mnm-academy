/* 문제 우편함 서버 권한: 넣는 열쇠로는 넣기·상태만, 나머지는 원장만. */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{webcrypto}=require('node:crypto'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../worker/mnm-photo-api.js'),'utf8').replace('export default {','globalThis.worker = {');
const DIR='bcCt2VfFy2dyS786zXGpH0fuHIi2',enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const token=uid=>`x.${enc({sub:uid,aud:'math-master-6a888',iss:'https://securetoken.google.com/math-master-6a888',exp:Date.now()/1000+999})}.y`;
class Bucket{constructor(){this.d=new Map();}
  async get(k){const b=this.d.get(k);return b?{etag:'1',body:new Blob([b]).stream(),json:async()=>JSON.parse(b.toString()),writeHttpMetadata(){} }:null;}
  async head(k){return this.d.has(k)?{etag:'1'}:null;}async put(k,v){this.d.set(k,Buffer.from(v));return {};}async delete(k){this.d.delete(k);}
  async list({prefix}){return {objects:[...this.d.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),truncated:false};}}
function setup(){
  const fetch=async u=>/studentSessions/.test(u)?Response.json({fields:{studentId:{stringValue:'s1'}}}):Response.json({});
  const c=vm.createContext({crypto:webcrypto,Response,Request,Headers,URL,Blob,FormData,File,TextEncoder,TextDecoder,Uint8Array,DataView,CompressionStream,DecompressionStream,atob,btoa,fetch});vm.runInContext(source,c);
  const env={PHOTOS:new Bucket()};
  const call=async(method,p,who,body)=>{const r=await c.worker.fetch(new Request('https://t'+p,{method,body,headers:who?{Authorization:'Bearer '+who}:{}}),env);return {status:r.status,data:await r.json()};};
  return {env,call};
}
const bundle=JSON.stringify({format:'mnm-problem-bundle',version:1,book:{id:'B',title:'교재'},problems:[{id:'B-01',answer:'3'}]});
test('열쇠 없이·틀린 열쇠·학생은 아무것도 못 한다',async()=>{
  const {call,env}=setup();
  for(const who of [null,'mnmi_'+'0'.repeat(64),'mnmi_x'])for(const [m,p] of [['GET','/problem-inbox'],['POST','/problem-inbox'],['POST','/problem-inbox/key'],['DELETE','/problem-inbox/key']])assert.equal((await call(m,p,who,m==='POST'?bundle:undefined)).status,401);
  for(const [m,p] of [['GET','/problem-inbox'],['POST','/problem-inbox'],['POST','/problem-inbox/key']])assert.equal((await call(m,p,token('student-1'),m==='POST'?bundle:undefined)).status,403);
  assert.equal(env.PHOTOS.d.size,0);
});
test('넣기 열쇠는 넣기와 상태만 되고, 원장이 가져가서 끝낸다',async()=>{
  const {call,env}=setup(),boss=token(DIR),key=(await call('POST','/problem-inbox/key',boss)).data.key;
  assert.match(key,/^mnmi_[a-f0-9]{64}$/);assert.ok(![...env.PHOTOS.d.values()].some(v=>v.toString().includes(key)),'열쇠 원문은 저장하지 않음');
  const put=await call('POST','/problem-inbox',key,bundle);assert.equal(put.status,201);assert.equal((await call('POST','/problem-inbox',key,bundle)).data.id,put.data.id);
  const st=await call('GET','/problem-inbox',key);assert.equal(st.data.waiting.length,1);assert.ok(!JSON.stringify(st.data).includes('answer'));
  const id=put.data.id;
  for(const [m,p] of [['GET','/problem-inbox/'+id],['POST',`/problem-inbox/${id}/done`],['POST','/problem-inbox/key'],['DELETE','/problem-inbox/key']])assert.equal((await call(m,p,key,m==='POST'?'{}':undefined)).status,403,m+p);
  for(const [m,p] of [['GET','/pdf-imports'],['POST','/upload'],['DELETE','/photo?key=mnm/a.png'],['POST','/analyze-problem']])assert.equal((await call(m,p,key,m==='POST'?'{}':undefined)).status,401,m+p);
  for(const k of ['key.json','new/'+id+'.json'])assert.equal((await call('GET','/photo?key='+encodeURIComponent('_problem-inbox/'+k))).status,400,'사진 주소로 정답이 새지 않음');
  assert.equal((await call('GET','/problem-inbox/'+id,boss)).data.problems.length,1);
  assert.equal((await call('POST',`/problem-inbox/${id}/done`,boss,'{"title":"교재","saved":1,"exists":0}')).status,200);
  const end=(await call('GET','/problem-inbox',key)).data;assert.equal(end.waiting.length,0);assert.equal(end.done[0].saved,1);
  await call('DELETE','/problem-inbox/key',boss);assert.equal((await call('POST','/problem-inbox',key,bundle)).status,401);
});
test('묶음이 아닌 것과 너무 큰 것은 거부',async()=>{
  const {call}=setup(),key=(await call('POST','/problem-inbox/key',token(DIR))).data.key;
  assert.equal((await call('POST','/problem-inbox',key,'{}')).status,400);assert.equal((await call('POST','/problem-inbox',key,'{')).status,400);
  assert.notEqual((await call('POST','/problem-inbox',key,'x'.repeat(25*1024*1024))).status,201);
});
