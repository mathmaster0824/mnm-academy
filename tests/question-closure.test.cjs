const fs=require('node:fs'), path=require('node:path'), test=require('node:test'), assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const suite=async (html, assert)=>{
const section=html.slice(html.indexOf("const AUTO_ANSWER_TEXT_PREFIX="),html.indexOf("async function removeAnswerPhoto("));
const unknown=html.slice(html.indexOf("function answerUnknownQuestionId("),html.indexOf("function rememberAnswerInput("));
const summary=html.slice(html.indexOf("function renderStudentQuestionSummary("),html.indexOf("// 학생 세 번째 페이지:"));
const q=(id,extra={})=>({id,studentId:'s',date:'2026-12-21',text:'body-'+id,photos:['p'],answerPhotos:[],status:'대기',...extra});
const docs=new Map([['a',q('a')],['b',q('b',{studentId:'t'})],['c',q('c',{status:'답변완료',answerText:'teacher'})],['d',q('d',{status:'답변완료',answerText:'학습보관함에서 출처가 정확히 일치하는 풀이를 연결했어요.',answerPhotos:['proof']})],['e',q('e',{status:'답변완료',answerText:'학습보관함에서 출처가 정확히 일치하는 풀이를 연결했어요.',autoAnswerSeen:true})]]);
const alerts=[],writes=[],links=[];let pendingConfirm;
const db={questions:[...docs.values()].map(x=>({...x}))};
const session={mode:'director',studentId:'s'}, state={};
const snapshot=id=>({exists:docs.has(id),data:()=>docs.get(id)});
const env={
 db,session,currentSubState:state,escapeHtml:x=>String(x).replaceAll('<','&lt;'),render(){},
 fsdb:{collection:()=>({doc:id=>({id,get:async()=>snapshot(id)})}),runTransaction:async cb=>{let staged=[];const result=await cb({get:async ref=>snapshot(ref.id),set:(ref,patch)=>staged.push([ref.id,patch]),update:(ref,patch)=>staged.push([ref.id,patch])});for(const [id,patch] of staged){docs.set(id,{...docs.get(id),...patch});writes.push(id)}return result;}},
 alert:x=>alerts.push(x),openConfirm:(t,b,cb)=>pendingConfirm=cb,document:{getElementById:()=>({value:'잘못된 문제 사진'})},fmtDate:x=>x,studentById:id=>({name:id}),questionSourceLabel:()=>'',photoSrc:()=>'',renderAutoSolutionMatches:()=>'',renderSolLibPickerForQuestion:()=>'',questionCanSaveToLibrary:()=>false,questionIsKeyProblem:()=>false,syncAnsweredQuestionToProblemRepo:async(id)=>links.push(id)
};
const api=new Function(...Object.keys(env),section+'\n'+unknown+'\n'+summary+'\nreturn {closeQuestion,questionActive,questionClosed,studentCanCancelQuestion,renderQnaDirector,renderStudentQuestionSummary,updateActiveQuestion,confirmRejectQuestion,confirmCancelStudentQuestion,unknownQuestionSlot,answerUnknownQuestion,answerUnknownQuestionId,markAutoAnswerSeen,markAllAutoAnswersSeen};')(...Object.values(env));
let draw=api.renderQnaDirector();assert(draw.includes('답변·확인 대기 (3)'),'pending includes auto-review');
api.confirmRejectQuestion('a');assert(!!pendingConfirm,'director confirmation');await pendingConfirm();assert(docs.get('a').status==='반려'&&docs.get('a').text==='body-a'&&docs.get('a').photos[0]==='p','reject preserves data');
assert(!(await api.updateActiveQuestion('a',{status:'답변완료'})),'stale answer blocked');
assert(!api.renderQnaDirector().includes('body-a'),'rejected excluded from queue');
state.qnaFilter='closed';draw=api.renderQnaDirector();assert(draw.includes('body-a')&&draw.includes('잘못된 문제 사진')&&!draw.includes("answerQuestion('a')"),'archive and reason, no reply');
assert(!api.renderStudentQuestionSummary('s').includes('body-a'),'summary excludes rejected');
session.mode='student';assert(!(await api.closeQuestion('b','취소','학생 취소','')),'other student protected');assert(!(await api.closeQuestion('c','취소','학생 취소','')),'teacher answer protected');assert(!(await api.closeQuestion('e','취소','학생 취소','')),'reviewed auto-answer protected');assert(await api.closeQuestion('d','취소','학생 취소',''),'unreviewed auto answer cancellable');assert(docs.get('d').answerPhotos[0]==='proof','prior answer remains');
assert(!(await api.closeQuestion('d','취소','학생 취소','')),'repeat blocked');
session.mode='director';await api.markAutoAnswerSeen('d');assert(links.length===0,'closed auto-answer is not reviewed or linked');
const base=api.answerUnknownQuestionId('aid','s',0);const archived=q(base,{assignmentId:'aid',assignmentProblemIndex:0,status:'반려'});docs.set(base,archived);db.questions.push(archived);
const slot=await api.unknownQuestionSlot(ref=>ref.get(),base,'aid','s',0);assert(slot.id===base+'_retry_1','retry gets new ID');assert(!api.answerUnknownQuestion('aid','s',0),'archived not treated as registered');
const retry=q(slot.id,{assignmentId:'aid',assignmentProblemIndex:0});docs.set(slot.id,retry);db.questions.push(retry);const same=await api.unknownQuestionSlot(ref=>ref.get(),base,'aid','s',0);assert(same.id===slot.id&&same.question,'retry remains idempotent');assert(api.answerUnknownQuestion('aid','s',0).id===slot.id,'active retry recognized');assert(docs.get(base).status==='반려','archive intact');
return {writes:writes.length,alerts:alerts.length,passed:true};
};
test('question rejection/cancellation, archive, permissions, retry, and stale updates',async()=>{await suite(html,assert.ok);});
