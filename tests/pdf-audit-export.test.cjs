const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../pdf-background-import.js'),'utf8');
function setup(reply){const progress=[],requests=[];const c=vm.createContext({Blob,URL,AbortController,setTimeout,clearTimeout,console,window:{addEventListener(){}},document:{getElementById:()=>null,addEventListener(){}},setInterval(){},session:{mode:'director'},PHOTO_API_BASE:'https://test',photoApiToken:async()=>'token',readMnmJsonResponse:r=>r.json(),escapeHtml:x=>String(x),fetch:async(url,options)=>{requests.push(url);return reply(url,options);}});vm.runInContext(source+`;globalThis.run=exportPdfBackgroundAudit;globalThis.states=pdfAuditExports;globalThis.draw=renderPdfAuditExport;paintPdfBackgroundJobs=()=>{};pdfBackgroundMessage=m=>globalThis.messages.push(m);globalThis.messages=[];`,c);return {c,requests};}
test('prepares paginated audit and offers an explicit download without auto clicking',async()=>{const r=setup(async url=>Response.json({ok:true,schema:'mnm-pdf-audit-v1',job:{pageCount:12},pages:Array.from({length:url.includes('from=11')?2:10},(_,i)=>({page:i+(url.includes('from=11')?11:1)})),nextPage:url.includes('from=11')?null:11}));await r.c.run('id');const state=r.c.states.get('id');assert.equal(state.status,'ready');assert.equal(JSON.parse(state.text).pages.length,12);assert.equal(r.requests.length,2);assert.match(r.c.draw('id'),/download=/);assert.match(r.c.draw('id'),/JSON 파일 내려받기/);assert.match(r.c.messages.at(-1),/아직 기기에 저장된 것은 아닙니다/);URL.revokeObjectURL(state.url);});
test('server failure is visible and retry can prepare the file',async()=>{let fail=true;const r=setup(async()=>{if(fail)throw Error('network unavailable');return Response.json({ok:true,schema:'mnm-pdf-audit-v1',job:{pageCount:1},pages:[{page:1}],nextPage:null});});await r.c.run('id');assert.equal(r.c.states.get('id').status,'error');assert.match(r.c.draw('id'),/network unavailable/);fail=false;await r.c.run('id');assert.equal(r.c.states.get('id').status,'ready');URL.revokeObjectURL(r.c.states.get('id').url);});
test('duplicate clicks share one preparation and repeated pages are rejected',async()=>{let release;const r=setup(()=>new Promise(resolve=>release=resolve));const pending=r.c.run('id');await r.c.run('id');await Promise.resolve();release(Response.json({ok:true,schema:'mnm-pdf-audit-v1',job:{pageCount:2},pages:[{page:1},{page:1}],nextPage:null}));await pending;assert.equal(r.requests.length,1);assert.equal(r.c.states.get('id').status,'error');assert.match(r.c.draw('id'),/반복/);});
test('exports observed model usage while indicating missing pages and token counts',async()=>{
 const model='@cf/meta/llama-3.2-11b-vision-instruct';
 const pages=[{page:1,measurements:[{elapsedMs:7,aiCalls:[]}]},{page:2,measurements:[{elapsedMs:30,aiCalls:[
   {model,inputTokens:null,outputTokens:null,estimatedModelUsd:null},
   {model,inputTokens:3000,outputTokens:500,estimatedModelUsd:.0004835}
 ]}]},{page:3,measurements:null}];
 const r=setup(async()=>Response.json({ok:true,schema:'mnm-pdf-audit-v1',job:{pageCount:3},pages,nextPage:null}));
 await r.c.run('id');
 const state=r.c.states.get('id'),report=JSON.parse(state.text);
 assert.deepEqual(report.processing,{measuredPages:2,totalPages:3,recordedAttempts:2,recordedWorkerMs:37,observedAiCalls:2,models:[model],
   callsWithoutCompleteUsage:1,knownInputTokens:3000,knownOutputTokens:500,estimatedModelUsdForKnownUsage:.0004835});
 assert.equal(report.costMeasured,false);
 URL.revokeObjectURL(state.url);
});
