const test=require('node:test');
const assert=require('node:assert/strict');
const {auditPdfEvidence,attachPdfAuditSecondOpinion,pdfAuditClearCandidates}=require('../problem-auto-audit.js');

const box=(left,top,right,bottom)=>({left,top,right,bottom});
function sample(){
  const rect=box(.05,.10,.95,.87);
  return {references:[{page:2,labelPage:1,key:'03',rect,prompt:'Calculate 0.2 + 0.3',answer:'1/2',
    evidence:[{kind:'clipped',rect:box(.15,.40,.46,.43)},{kind:'figure',rect:box(.55,.64,.70,.76)}],
    restricted:[{kind:'exposure',rect:box(.19,.89,.45,.94)}]}],
    crops:[{id:'keep-this-id',page:2,labelPage:1,key:'03',rect,answer:'0.5',repairable:true}]};
}
test('exact arithmetic validates equivalent decimals and fractions and flags false matches independently',()=>{
  const inputs=sample();
  const clean=auditPdfEvidence(inputs);
  assert.equal(clean.counts.mathChecked,1);
  assert.equal(clean.counts.crossMatched,1);
  assert.deepEqual(clean.findings,[]);
  inputs.crops[0].answer='0.49';inputs.crops[0].linkedAnswer='2';
  const report=auditPdfEvidence(inputs);
  assert.deepEqual(report.findings[0].issues,['answerMatch','math']);
  assert.equal(report.repairs.length,0);
});
test('repair preserves the occurrence and reruns the geometric evidence without mutating its original record',()=>{
  const inputs=sample(),crop=inputs.crops[0],before=box(.05,.10,.50,.87);
  crop.rect=before;
  const report=auditPdfEvidence(inputs);
  assert.deepEqual(report.repairs[0].before,before);
  assert.deepEqual(report.repairs[0].after,inputs.references[0].rect);
  assert.equal(report.repairs[0].id,crop.id);
  assert.equal(report.findings[0].page,1);
  assert.equal(report.counts.unresolved,0);
  assert.deepEqual(crop.rect,before);
  crop.repairable=false;
  assert.equal(auditPdfEvidence(inputs).counts.unresolved,1);
});
test('teacher-only media is a disclosure risk even if geometric evidence passes',()=>{
  const inputs=sample();
  inputs.crops[0].teacherOnly=true;
  const report=auditPdfEvidence(inputs);
  assert.deepEqual(report.findings[0].issues,['exposure']);
  assert.equal(report.repairs.length,0);
});
test('unsupported math remains unverified and duplicate rows cannot be silently repaired',()=>{
  const inputs=sample();
  inputs.references[0].prompt='삼각형의 넓이를 구하시오.';
  assert.equal(auditPdfEvidence(inputs).counts.mathChecked,0);
  inputs.crops.push({...inputs.crops[0],id:'unused'});
  const duplicate=auditPdfEvidence(inputs);
  assert.deepEqual(duplicate.findings[0].issues,['duplicate']);
  assert.equal(duplicate.repairs.length,0);
});
test('an unapproved linked answer is checked against arithmetic and its recorded origin',()=>{
  const inputs=sample();
  inputs.references[0].answer='';
  Object.assign(inputs.crops[0],{answer:'',linkedAnswer:'0.49',linkedSourceOk:false});
  const result=auditPdfEvidence(inputs);
  assert.equal(result.counts.mathChecked,1);
  assert.deepEqual(result.findings[0].issues,['answerMatch','math']);
  assert.equal(result.repairs.length,0);
});
test('external audit accepts only valid targets and marks without modifying the local run',()=>{
  const run={...auditPdfEvidence(sample()),id:'run-1',targets:[{page:1,key:'03'}]};
  const packet={schema:'mnm-pdf-audit-second-opinion-v1',runId:run.id,version:run.version,method:'ai',model:'mock-model',
    tokens:7,apiUsd:0,findings:[{page:1,key:'03',issues:['formula']}]};
  assert.equal(attachPdfAuditSecondOpinion(run,packet).findings.length,1);
  assert.equal(run.findings.length,0);
  assert.throws(()=>attachPdfAuditSecondOpinion(run,{...packet,runId:'older-run'}));
  assert.throws(()=>attachPdfAuditSecondOpinion(run,{...packet,findings:[...packet.findings,...packet.findings]}));
  assert.throws(()=>attachPdfAuditSecondOpinion(run,{...packet,findings:[{page:1,key:'03',issues:['unknown']}]}));
});
test('batch review includes only text-backed clean crops and excludes independent warnings',()=>{
  const data=sample(),crop=data.crops[0];
  Object.assign(crop,{reviewable:true,revision:'original',cropKey:'image',hash:'fingerprint'});
  const clean=auditPdfEvidence(data);
  assert.deepEqual(pdfAuditClearCandidates(clean).map(row=>row.id),[crop.id]);
  assert.equal(pdfAuditClearCandidates({...clean,opinions:[{findings:[{page:1,key:'03',issues:['formula']}]}]}).length,0);
  assert.equal(pdfAuditClearCandidates(auditPdfEvidence({...data,diagnostics:[{page:2,key:'PDF',issues:['scan']}]})).length,0);
  data.references[0].evidence=[];
  assert.equal(pdfAuditClearCandidates(auditPdfEvidence(data)).length,0);
});
