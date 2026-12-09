const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {test} = require('node:test');
const core = require('../preview/exam-integration-core');
const taxonomy = require('../preview/type-learning-core');

const coreMath = runInNewContext(readFileSync(require.resolve('../problem-auto-audit.js'),'utf8')+
  '\n;({solve:pdfAuditSolveArithmetic,rational:pdfAuditRational});');
const source = {id:'source',materialKind:'exam',pageCount:2};
const rect = {left:.1,top:.2,right:.7,bottom:.4};
const verifiedDraft = (no,id,page) => ({id:'d'+no,status:'saved',imageSourceVerified:true,canonicalProblemId:id,printedProblemNo:no,page,originalRegion:rect});
const p = {id:'a',status:'active',type:'short',problemText:'7 + 8의 값을 구하시오.',primaryTypeId:'T'};
const q = {id:'b',status:'active',type:'short',imageUrl:'data:image/png;base64,k'};
const pool = new Map([['a',p],['b',q]]);
const catalog = {id:'approval-hash',data:taxonomy.readApproved({
  dataset:'mnm-taxonomy-approved-transfer',schemaVersion:1,productionApproved:false,sourceRevision:'synthetic',
  courses:[{id:'grade',name:'과정'}],mergedIds:{},
  records:[{id:'T',kind:'type',status:'approved',name:'TYPE',courseId:'grade',stage:'유형',conceptId:'C',skillIds:['S']},
    {id:'S',kind:'skill',status:'approved',name:'SKILL',courseId:'grade'},
    {id:'U',kind:'skill',status:'approved',name:'연결되지 않은 SKILL',courseId:'grade'}]
})};

test('restoration orders source numbers and preserves original IDs, pages, boxes and spelling',()=>{
  const stage=core.planRestoration(source,[verifiedDraft('02','b',2),verifiedDraft('01','a',1)],pool,2);
  assert.equal(stage.ready,true);
  assert.deepEqual(stage.items.map(x=>[x.problemId,x.originalNumber,x.sourcePage,x.region]),[['a','01',1,rect],['b','02',2,rect]]);
  assert.equal(stage.items[0].draftId,'d01');
});

test('restoration blocks missing, duplicate, unverified and teacher-only rows',()=>{
  const one=verifiedDraft('1','a',1);
  const two=verifiedDraft('2','b',2);
  assert.deepEqual(core.planRestoration(source,[one],pool,2).issues.map(x=>x.kind),['missing']);
  assert.deepEqual(core.planRestoration(source,[one,one,two],pool,2).issues.map(x=>x.kind),['duplicate']);
  assert.deepEqual(core.planRestoration(source,[one,{...two,assetKind:'teacher'}],pool,2).issues.map(x=>x.kind),['unverified']);
  assert.deepEqual(core.planRestoration(source,[one,{...two,canonicalProblemId:'a'}],pool,2).issues.map(x=>x.kind),['canonical-duplicate']);
  assert.deepEqual(core.planRestoration(source,[one,{...two,page:4}],pool,2).issues.map(x=>x.kind),['unverified']);
  assert.deepEqual(core.planRestoration(source,[one,{...two,printedProblemNo:'',idSource:'detected-order',problemNo:'2'}],pool,2).issues.map(x=>x.kind),['unexpected','missing']);
  assert.throws(()=>core.planRestoration({...source,materialKind:'textbook'},[one],pool,1));
});

test('restoration leaves missing printed scores blank and distinguishes total from subpart scores',()=>{
  const existing = new Map([['a',{...p,points:1}],['b',q]]);
  const one = {...verifiedDraft('1','a',1),rawText:'의자의 개수는?\n① 5개\n② 6개'};
  const two = {...verifiedDraft('2','b',2),rawText:'다음 물음에 답하시오. (총 6점)\n(1) ... (2점)\n(2) ... (4점)'};
  assert.deepEqual(core.planRestoration(source,[one,two],existing,2).items.map(x=>x.points),[null,6]);
  const edited = {...one,points:0,rawText:'의자의 개수는? (4점)'};
  assert.equal(core.planRestoration(source,[edited],existing,1).items[0].points,0);
});

test('analysis keeps the approved catalog and exact TYPE/SKILL identities',()=>{
  const params={catalog,typeId:'T',skillIds:['S'],difficulty:'3',intent:' 수의 합 ',problem:p,match:'matched'};
  const out=core.analysisFor(params);
  assert.equal(out.catalogVersionId,'approval-hash');
  assert.equal(out.conceptId,'C');
  assert.equal(out.typeId,'T');
  assert.deepEqual(out.skillIds,['S']);
  assert.equal(out.difficulty,3);
  assert.throws(()=>core.analysisFor({...params,typeId:'candidate'}),/승인된 TYPE/);
  assert.throws(()=>core.analysisFor({...params,skillIds:['U']}),/승인 SKILL/);
});

test('similarity keeps distinct repository identities and never infers an origin link',()=>{
  const rows=[p,{...p,id:'differentId'},{...p,id:'new',problemText:'2 + 8',primaryTypeId:'old'},{...p,id:'wrong',problemText:'1 + 7',primaryTypeId:'unrelated'}];
  assert.deepEqual(core.similarCandidates(p,rows,'T',['T','old']).map(x=>[x.row.id,x.typeId]),[['new','T']]);
  assert.deepEqual(core.similarCandidates(p,rows,'T',['T','old'],{includeEquivalent:true}).map(x=>x.row.id),['differentId','new']);
});

test('only a fully sourced textbook problem and an explicit review can be recorded as similar',()=>{
  const candidate={...p,id:'textbook-row',materialKind:'textbook',bookName:'교재',sourcePage:12,sourceProblemNo:'02',solutionSkills:['S','U']};
  const review={catalogVersionId:catalog.id,typeId:'T',skillIds:['S']};
  const params={problem:p,candidate,review,catalog,typeIds:['T'],level:'A',conditions:'문제 조건과 선택지 일치',method:'풀이 구조 동일'};
  assert.deepEqual(core.comparisonFor(params).origin,{book:'교재',number:'02',page:12});
  assert.deepEqual(core.comparisonFor(params).sharedSkillIds,['S']);
  for (const change of [{materialKind:'exam'},{materialKind:'exam-variant'},{sourceProblemNo:''},{sourcePage:0},{teacherOnly:true}]) {
    assert.throws(()=>core.comparisonFor({...params,candidate:{...candidate,...change}}),/교재명·원본 쪽·문항 번호/);
  }
  assert.throws(()=>core.comparisonFor({...params,review:{...review,catalogVersionId:'outdated'}}),/현재 승인 TYPE/);
  assert.throws(()=>core.comparisonFor({...params,level:''}),/유사성 등급/);
});

test('numeric variants use the existing exact-arithmetic verifier and refuse unproven results',()=>{
  const key={answer:'15',verification:'director-confirmed-v1',verifiedAt:'2026-12-05'};
  assert.equal(core.answerCheck(p.problemText,key,coreMath),'matched');
  assert.equal(core.answerCheck(p.problemText,{...key,answer:'14'},coreMath),'mismatch');
  assert.equal(core.answerCheck('둘레가 9인 도형을 그리시오',key,coreMath),'unsupported');
  assert.deepEqual(core.numericVariant(p,key,coreMath),{kind:'numeric',prompt:'8 + 8의 값을 구하시오.',answer:'16',verification:'exact-arithmetic-v1'});
  assert.equal(core.numericVariant({...p,imageUrl:'diagram'},key,coreMath),null);
  assert.equal(core.numericVariant({...p,problemText:'8 ÷ 0'},key,coreMath),null);
  assert.equal(core.numericVariant(p,{...key,verification:'ai'},coreMath),null);
  assert.equal(core.numericVariant({...p,problemText:'4 × 0'},{...key,answer:'0'},coreMath),null);
});
