const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../worker/mnm-photo-api.js'),'utf8').replace('export default {','globalThis.worker = {');
function rt(){const c=vm.createContext({Response,Request,Headers,URL,Blob,TextEncoder,TextDecoder,Uint8Array,console,crypto:require('node:crypto').webcrypto});
  vm.runInContext(src+';globalThis.run=runAnalysisModel;globalThis.usage=aiUsageRead;globalThis.day=aiDayKey;',c);return c}
function bucket(){const m=new Map();return{async get(k){return m.has(k)?{json:async()=>JSON.parse(m.get(k))}:null},async put(k,v){m.set(k,String(v))},m}}
const mk=(extra={})=>{let calls=0;return{calls:()=>calls,env:{PHOTOS:bucket(),AI:{run:async()=>{calls++;return{response:'{}'}}},...extra}}};
test('no policy set: same as before, nothing counted',async()=>{const c=rt(),e=mk();await c.run(e.env,{});assert.equal(e.calls(),1);assert.equal(e.env.PHOTOS.m.size,0)});
test('OFF: no AI call',async()=>{const c=rt(),e=mk({AI_POLICY:'OFF'});await assert.rejects(()=>c.run(e.env,{}),/OFF/);assert.equal(e.calls(),0);assert.equal((await c.usage(e.env,c.day())).blocked,1)});
test('FREE_ONLY without verified free limit stops',async()=>{const c=rt(),e=mk({AI_POLICY:'FREE_ONLY'});await assert.rejects(()=>c.run(e.env,{}),/무료 한도를 확인/);assert.equal(e.calls(),0)});
test('FREE_ONLY enforces daily cap',async()=>{const c=rt(),e=mk({AI_POLICY:'FREE_ONLY',AI_FREE_VERIFIED:'true',AI_FREE_DAILY_CALLS:'2'});await c.run(e.env,{});await c.run(e.env,{});await assert.rejects(()=>c.run(e.env,{}),/상한/);assert.equal(e.calls(),2)});
test('APPROVED requires unexpired approval',async()=>{const c=rt();let e=mk({AI_POLICY:'APPROVED'});await assert.rejects(()=>c.run(e.env,{}),/승인/);e=mk({AI_POLICY:'APPROVED',AI_APPROVED_UNTIL:'2000-01-01'});await assert.rejects(()=>c.run(e.env,{}),/승인/);e=mk({AI_POLICY:'APPROVED',AI_APPROVED_UNTIL:'2999-01-01'});await c.run(e.env,{});assert.equal(e.calls(),1)});
test('unreadable usage counter stops automatically',async()=>{const c=rt(),e=mk({AI_POLICY:'FREE_ONLY',AI_FREE_VERIFIED:'true',AI_FREE_DAILY_CALLS:'5'});e.env.PHOTOS.get=async()=>{throw new Error('r2 down')};await assert.rejects(()=>c.run(e.env,{}),/자동 중단/);assert.equal(e.calls(),0)});
