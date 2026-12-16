const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {makeStorage,PART}=require('../office/office-storage.js');
function fakeWorker(){const jobs={},up={};let failOnce=true,calls=[];
  const res=(o,status)=>({ok:!status||status<300,status:status||200,json:async()=>o,arrayBuffer:async()=>o});
  async function f(url,opt){const u=new URL(url),p=u.pathname,m=(opt&&opt.method)||'GET';calls.push(m+' '+p);
    if(!/Bearer /.test(opt.headers.Authorization))return res({ok:false},401);
    if(p==='/upload')return res({ok:true,key:'small/1'});
    if(p==='/pdf-imports'&&m==='POST'){const b=JSON.parse(opt.body);const id=b.fileHash;jobs[id]=jobs[id]||{parts:{}};return res({ok:true,job:{id}})}
    const [,,id,act,n]=p.split('/');const j=jobs[id];
    if(act==='original-status')return res({ok:true,stored:!!j.done});
    if(act==='source-init'){j.size=JSON.parse(opt.body).size;return res({ok:true})}
    if(act==='source-part'){if(failOnce&&n==='2'){failOnce=false;return res({ok:false,error:'일시 오류'},503)}j.parts[n]=Buffer.from(opt.body);return res({ok:true})}
    if(act==='source-complete'){j.done=Buffer.concat(Object.keys(j.parts).sort((a,b)=>a-b).map(k=>j.parts[k]));return res({ok:true})}
    if(act==='source')return res(j.done.buffer.slice(j.done.byteOffset,j.done.byteOffset+j.done.length));
    return res({ok:false},404)}
  return {f,jobs,calls}}
test('15MB 초과 PDF: 8MB 조각으로 자동 분할 업로드, 일시 오류는 재시도, 원본 바이트 그대로 복원',async()=>{
  const w=fakeWorker(),st=makeStorage({api:'https://w.test',token:async()=>'T',fetch:w.f,pageCount:async()=>100});
  const data=new Uint8Array(PART*3+12345);crypto.randomFillSync(data);data.set(Buffer.from('%PDF-1.7'),0);
  const job={sha256:crypto.createHash('sha256').update(data).digest('hex')};
  const k=await st.putPdf({name:'큰교재.pdf',data},job);assert.match(k.key,/^pdfjob:/);
  assert.equal(w.calls.filter(c=>c.includes('source-part')).length,5);   // 4조각 + 재시도 1
  const back=await st.getPdf(k.key);assert.equal(Buffer.compare(Buffer.from(back),Buffer.from(data)),0);
  // 같은 파일을 다시 올리면 이미 보관된 것으로 보고 조각을 다시 보내지 않음
  const before=w.calls.length;await st.putPdf({name:'큰교재.pdf',data},job);assert.ok(!w.calls.slice(before).some(c=>c.includes('source-part')));
});
test('작은 PDF는 기존 /upload 한 번',async()=>{
  const w=fakeWorker(),st=makeStorage({api:'https://w.test',token:async()=>'T',fetch:w.f,pageCount:async()=>1});
  global.FormData=global.FormData||require('node:buffer').FormData;
  const k=await st.putPdf({name:'a.pdf',data:new Uint8Array(1000)},{sha256:'x'});assert.equal(k.key,'small/1');
});
