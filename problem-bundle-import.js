/* 문제 묶음 가져오기: PC/Claude에서 미리 정리한 문제 묶음(JSON)을 문제저장소에 등록한다.
 * - 정답·풀이는 problemKeys(원장 전용)에만, 문제는 problems에만 쓴다.
 * - 문항 ID가 고정이라 중간에 끊겨도 같은 파일로 이어서 등록하고, 이미 있는 문항은 덮어쓰지 않는다.
 * - 정답이 들어 있는 묶음 파일은 저장소(GitHub)에 올리지 않는다. */
const BUNDLE_FORMAT='mnm-problem-bundle',BUNDLE_VERSION=1,BUNDLE_PARALLEL=4;
const problemBundle={data:null,fileName:'',group:'',running:false,stop:false,done:0,total:0,message:'',failed:[]};
function problemBundleError(b){
  if(!b||b.format!==BUNDLE_FORMAT)return '문제 묶음 파일이 아닙니다.';
  if(b.version!==BUNDLE_VERSION)return '지원하지 않는 묶음 버전입니다. 앱을 새로고침해 주세요.';
  if(!b.book?.id||!b.book?.title||!Array.isArray(b.problems)||!b.problems.length)return '교재 정보나 문항이 없습니다.';
  const ids=new Set();
  for(const p of b.problems){
    const at=`${p?.group||''} ${p?.no||'?'}번`;
    if(!/^[A-Za-z0-9_-]{4,80}$/.test(p?.id||''))return `${at}: 문항 ID가 올바르지 않습니다.`;
    if(ids.has(p.id))return `${at}: 문항 ID가 중복되었습니다.`;ids.add(p.id);
    if(!['mc','short','constructed'].includes(p.type))return `${at}: 답 종류를 알 수 없습니다.`;
    if(!p.group||!p.middleUnit)return `${at}: 단원 정보가 없습니다.`;
    if(!/^data:image\/(png|jpeg);base64,/.test(p.image||'')||(p.solutionImage&&!/^data:image\/(png|jpeg);base64,/.test(p.solutionImage)))return `${at}: 이미지가 올바르지 않습니다.`;
    if(p.type!=='constructed'&&!String(p.answer||'').trim())return `${at}: 정답이 없습니다.`;
    if(p.type==='mc'&&!/^[1-5]$/.test(p.answer))return `${at}: 객관식 정답은 1~5여야 합니다.`;
    if(p.answerSpec&&(!ANSWER_SPEC_KINDS.includes(p.answerSpec.kind)||gradeAnswerSpec(p.answerSpec,p.answer)!=='correct'))return `${at}: 채점 기준이 정답과 맞지 않습니다.`;
  }
  return '';
}
function problemBundleGroups(b){return [...new Set((b?.problems||[]).map(p=>p.group))];}
function problemBundleRows(){return (problemBundle.data?.problems||[]).filter(p=>!problemBundle.group||p.group===problemBundle.group);}
async function pickProblemBundle(input){
  const files=[...(input.files||[])];input.value='';if(!files.length||problemBundle.running)return;
  let data=null,error='';
  // 같은 교재의 단원 파일 여러 개를 한 번에 골라 하나로 합친다. 하나라도 잘못되면 아무것도 등록하지 않는다.
  for(const file of files){
    let part=null;
    try{part=JSON.parse(await file.text());error=problemBundleError(part);}catch(_){error='파일을 읽지 못했습니다. 받은 파일을 그대로 선택해 주세요.';}
    if(!error&&data&&data.book.id!==part.book.id)error='다른 교재 파일이 섞여 있습니다. 한 교재씩 선택해 주세요.';
    if(!error){data=data?{...data,problems:data.problems.concat(part.problems)}:part;error=problemBundleError(data);}
    if(error){if(files.length>1)error=`${file.name}: ${error}`;break;}
  }
  Object.assign(problemBundle,{data:error?null:data,fileName:files.map(f=>f.name).join(', '),group:'',done:0,total:0,failed:[],message:error});
  render();
}
async function uploadProblemBundleImage(dataUrl,name,category){
  const bytes=Uint8Array.from(atob(dataUrl.split(',')[1]),c=>c.charCodeAt(0)),type=dataUrl.slice(5,dataUrl.indexOf(';'));
  const form=new FormData();
  form.append('file',new File([bytes],name+(type==='image/png'?'.png':'.jpg'),{type}));form.append('category',category);form.append('studentId','problem-bank');
  const res=await fetch(PHOTO_API_BASE.replace(/\/$/,'')+'/upload',{method:'POST',headers:{Authorization:'Bearer '+await photoApiToken(),'X-MNM-Role':'director'},body:form});
  const out=await res.json().catch(()=>({}));
  if(!res.ok||!out.key)throw new Error(out.error||`이미지 저장 실패 (HTTP ${res.status})`);
  return {key:out.key,url:PHOTO_API_BASE.replace(/\/$/,'')+'/photo?key='+encodeURIComponent(out.key)};
}
// 유형 정보만 따로 모은다. 이미 등록된 문항에도 이 칸들만 채운다.
function problemBundleClassification(p){
  return {primaryTypeId:p.typeId||'',primaryTypeName:p.typeName||'',relatedTypeIds:p.relatedTypeIds||[],solutionSkills:p.skills||[],sourceTypeLabel:p.typeLabel||'',
    predictedDifficulty:p.difficulty||null,typeStatus:p.typeStatus||'',typeSource:'bundle',classificationPending:!p.typeId,
    diagnosisEligible:!!p.typeId&&p.diagnosisEligible===true,diagnosisNote:p.diagnosisNote||'',examExcluded:p.examExcluded===true};
}
// 원장이 고친 유형과 정답은 덮어쓰지 않는다.
async function fillExistingBundleProblem(ref,current,p){
  if(!('typeStatus' in p)&&!p.answerSpec)return 'exists';
  let changed=false;const next=problemBundleClassification(p),now=new Date().toISOString();
  if('typeStatus' in p&&current.typeSource!=='director'&&Object.keys(next).some(k=>JSON.stringify(current[k])!==JSON.stringify(next[k]))){await ref.update({...next,updatedAt:now});changed=true;}
  const keyRef=fsdb.collection('problemKeys').doc(p.id),key=(await keyRef.get()).data();
  if(p.answerSpec&&key&&!key.answerSpec&&key.answer===String(p.answer).trim()){await keyRef.update({answerSpec:p.answerSpec,autoGradeAllowed:true,answerVerify:'spec',updatedAt:now});changed=true;}
  return changed?'updated':'exists';
}
function problemBundleDocs(book,p,image,solution,now){
  const answer=String(p.answer||'').trim(),sourceKey='bundle:'+book.id;
  const problem={
    problemText:`${book.title} ${p.group} ${p.no}번`,type:p.type,questionFormat:{mc:'multiple_choice',short:'short_answer',constructed:'constructed_response'}[p.type],points:Number(p.points)||1,
    grade:book.grade||'',semester:book.semester||'',majorUnit:p.majorUnit||'',middleUnit:p.middleUnit,smallUnit:'',
    curriculumVersion:'2022-revised',curriculumId:book.curriculumId||'',primaryUnitId:'',conceptTags:[],conditionTags:[],...problemBundleClassification(p),
    materialKind:'textbook',pastExam:false,isPastExam:false,
    imageUrl:image.url,cropKey:image.key,sourceId:book.id,sourceName:book.title,sourcePage:p.page||null,problemNo:`${p.group} ${p.no}번`,sourceProblemNo:String(p.no),
    occurrenceId:p.id,sourceKey,sourceKeys:[sourceKey],originTypes:['bundle'],dedupFingerprint:'bundle1:'+p.id,dedupFingerprintVersion:'bundle-1',dedupMode:'bundle',
    status:'active',createdAt:now,updatedAt:now
  };
  problem.searchTokens=problemSafeSearchTokens(problemSearchTokens(problem));
  assertNoAnswerLeak(problem);
  const key={problemId:p.id,answer,acceptedAnswers:answer?[answer]:[],explanation:'',explanationPhotos:solution?[solution.url]:[],
    autoGradeAllowed:p.autoGrade===true||!!p.answerSpec,answerVerify:p.answerSpec?'spec':p.autoGrade===true?'choice-or-number':'unverified',...(p.answerSpec?{answerSpec:p.answerSpec}:{}),answerVerifyBasis:p.basis||'',answerSourceFile:book.title,answerSourcePage:p.page||null,answerLinkBasis:'student-teacher-overlay',updatedAt:now};
  return {problem,key};
}
async function importOneBundleProblem(book,p){
  const ref=fsdb.collection('problems').doc(p.id);
  const current=await ref.get();if(current.exists)return fillExistingBundleProblem(ref,current.data(),p);
  const image=await uploadProblemBundleImage(p.image,p.id,'problem-crop');let solution=null;
  try{
    if(p.solutionImage)solution=await uploadProblemBundleImage(p.solutionImage,p.id+'-s','problem-solution');
    const docs=problemBundleDocs(book,p,image,solution,new Date().toISOString());
    // 정답키를 먼저 써서, 보이는 문제에는 항상 정답키가 있게 한다.
    await problemSetDoc('problemKeys',p.id,docs.key);
    await problemSetDoc('problems',p.id,docs.problem);
    return 'saved';
  }catch(e){for(const x of [image,solution])if(x)await deleteStoredPhoto({storageKey:x.key});throw e;}
}
// 문항을 동시에 몇 개씩 등록한다. 연속 3번 실패하면 멈춘다(다시 하면 남은 문항만 이어진다).
async function runProblemBundleRows(book,rows,s,onStep){
  let saved=0,exists=0,updated=0,streak=0,next=0,lock=null;
  try{lock=await navigator.wakeLock?.request('screen');}catch(_){}
  const worker=async()=>{while(!s.stop&&next<rows.length){
    const p=rows[next++];
    try{const done=await importOneBundleProblem(book,p);done==='saved'?saved++:done==='updated'?updated++:exists++;streak=0;}
    catch(e){console.error('bundle import',p.id,e);s.failed.push(`${p.group} ${p.no}번: ${problemErrorText(e)}`);if(++streak>=3)s.stop=true;}
    s.done++;onStep();
  }};
  await Promise.all(Array.from({length:BUNDLE_PARALLEL},worker));
  try{await lock?.release();}catch(_){}
  return {saved,exists,updated,failed:s.failed.length,left:rows.length-s.done};
}
async function startProblemBundleImport(){
  const s=problemBundle;if(s.running||problemInbox.running||!s.data)return;
  if(session?.mode!=='director'){alert('원장 로그인 후 등록할 수 있어요.');return;}
  const rows=problemBundleRows(),book=s.data.book;
  if(!confirm(`${book.title}\n${s.group||'전체'} · ${rows.length}문항을 문제저장소에 등록할까요?`))return;
  Object.assign(s,{running:true,stop:false,done:0,total:rows.length,failed:[],message:'등록 중입니다. 화면을 켜 두세요.'});render();
  const r=await runProblemBundleRows(book,rows,s,()=>{const bar=document.getElementById('problemBundleProgress');if(bar)bar.textContent=`${s.done}/${s.total}문항 처리`;});
  s.running=false;
  s.message=`새로 등록 ${r.saved}문항 ${r.updated?` · 유형 채움 ${r.updated}문항`:''} · 이미 있음 ${r.exists}문항 · 실패 ${r.failed}문항${r.left?` · 남음 ${r.left}문항`:''}`+(r.failed||r.left?'. 같은 묶음으로 다시 등록하면 남은 문항만 이어집니다.':'');
  problemStore.loaded=false;render();
}
/* 문제 우편함: 클로드가 넣어 둔 묶음을 원장 앱이 열려 있을 때 스스로 등록한다. 원장이 누를 것은 없다. */
const problemInbox={running:false,stop:false,done:0,total:0,failed:[],lastCheck:0,connected:null,key:'',note:''};
async function problemInboxFetch(path='',options={}){
  const res=await fetch(PHOTO_API_BASE.replace(/\/$/,'')+'/problem-inbox'+path,{cache:'no-store',...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+await photoApiToken()}});
  if(!res.ok)throw new Error((await res.json().catch(()=>({}))).error||`우편함 연결 실패 (HTTP ${res.status})`);
  return res.json();
}
function problemInboxChip(text,close=false){
  let el=document.getElementById('problemInboxChip');
  if(!text){el?.remove();return;}
  if(!el){el=document.createElement('div');el.id='problemInboxChip';el.setAttribute('role','status');el.style.cssText='position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:9000;background:#1a1d2e;color:#fff;padding:10px 16px;border-radius:22px;font-size:14px;max-width:90vw;box-shadow:0 4px 16px rgba(0,0,0,.25);';document.body.append(el);}
  el.textContent=text;el.onclick=close?()=>el.remove():null;
}
function problemInboxDirector(){return typeof session!=='undefined'&&session?.mode==='director'&&fauth.currentUser?.uid===DIRECTOR_UID;}
async function checkProblemInbox(force=false){
  const s=problemInbox;
  if(s.running||problemBundle.running||!problemInboxDirector()||(!force&&Date.now()-s.lastCheck<5*60000))return;
  s.running=true;s.lastCheck=Date.now();
  // 같은 브라우저에서 앱을 여러 탭으로 열어도 한 곳에서만 등록한다.
  const locks=navigator.locks;
  try{
    if(locks)await locks.request('mnm-problem-inbox',{ifAvailable:true},l=>l?drainProblemInbox():null);
    else await drainProblemInbox();
  }catch(e){console.warn('problem inbox',e);}
  finally{s.running=false;}
}
async function drainProblemInbox(){
  const s=problemInbox,state=await problemInboxFetch();s.connected=state.connected;
  let saved=0,titles=new Set();
  for(const id of state.waiting){
    if(!problemInboxDirector())return problemInboxChip('');
    const b=await problemInboxFetch('/'+id),error=problemBundleError(b);
    if(error){problemInboxChip(`받은 문제 묶음에 문제가 있어 등록하지 않았습니다: ${error}`,true);continue;}
    Object.assign(s,{stop:false,done:0,total:b.problems.length,failed:[]});
    const show=()=>{if(!problemInboxDirector())s.stop=true;problemInboxChip(`${b.book.title} 저장 중 ${s.done}/${s.total}문항`);};show();
    const r=await runProblemBundleRows(b.book,b.problems,s,show);
    saved+=r.saved;if(r.saved)problemStore.loaded=false;
    if(r.failed||r.left){problemInboxChip(`${b.book.title} ${r.saved+r.exists}/${s.total}문항 저장. 나머지는 앱이 잠시 뒤 스스로 이어갑니다.`,true);return;}
    await problemInboxFetch(`/${id}/done`,{method:'POST',body:JSON.stringify({title:b.book.title,saved:r.saved,exists:r.exists})});titles.add(b.book.title);
  }
  if(titles.size)problemInboxChip(`✔ ${[...titles].join(', ')} · 새 문제 ${saved}문항 저장 완료`,true);
}
async function connectProblemInbox(){
  if(!problemInboxDirector())return;
  if(problemInbox.connected&&!confirm('새 열쇠를 만들면 예전 열쇠는 바로 못 쓰게 됩니다. 계속할까요?'))return;
  try{problemInbox.key=(await problemInboxFetch('/key',{method:'POST'})).key;problemInbox.connected=true;problemInbox.note='아래 열쇠를 복사해 클로드의 보안 입력창에만 붙여 넣으세요. 대화창에는 쓰지 마세요. 이 화면을 벗어나면 다시 볼 수 없습니다.';}
  catch(e){problemInbox.note=problemErrorText(e);}
  render();
}
async function disconnectProblemInbox(){
  if(!confirm('클로드가 더는 문제를 넣지 못하게 할까요? 이미 저장된 문제는 그대로입니다.'))return;
  try{await problemInboxFetch('/key',{method:'DELETE'});Object.assign(problemInbox,{key:'',connected:false,note:'연결을 끊었습니다.'});}catch(e){problemInbox.note=problemErrorText(e);}
  render();
}
async function copyProblemInboxKey(){
  try{await navigator.clipboard.writeText(problemInbox.key);problemInbox.note='복사했습니다. 클로드의 보안 입력창에 붙여 넣으세요.';}catch(_){problemInbox.note='복사하지 못했습니다. 열쇠를 길게 눌러 직접 복사해 주세요.';}
  render();
}
function renderProblemInboxSetup(){
  const s=problemInbox;
  return `<div style="margin-top:12px;padding-top:10px;border-top:1px solid #eee;"><div class="row between" style="flex-wrap:wrap;gap:8px;"><div style="font-size:13px;"><b>클로드 자동 저장</b> · ${s.connected?'연결됨':s.connected===false?'연결 안 됨':'확인 전'}<div style="font-size:12px;color:#6b6858;margin-top:2px;">클로드에게 PDF를 주면 정리된 문제가 앱에 저절로 저장됩니다.</div></div>
    <div class="row" style="gap:6px;"><button class="btn outline" onclick="connectProblemInbox()">${s.connected?'열쇠 다시 만들기':'연결 열쇠 만들기'}</button>${s.connected?'<button class="btn outline" onclick="disconnectProblemInbox()">연결 끊기</button>':''}</div></div>
    ${s.note?`<div style="font-size:12px;margin-top:6px;">${escapeHtml(s.note)}</div>`:''}
    ${s.key?`<div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap;"><code id="problemInboxKey" style="user-select:all;word-break:break-all;font-size:12px;">${escapeHtml(s.key)}</code><button class="btn gold" onclick="copyProblemInboxKey()">복사</button></div>`:''}</div>`;
}
setInterval(()=>{if(document.visibilityState==='visible')checkProblemInbox();},15000);
function renderProblemBundleImport(){
  const s=problemBundle,groups=problemBundleGroups(s.data),rows=problemBundleRows(),auto=rows.filter(p=>p.autoGrade===true).length;
  return `<div class="card" id="problemBundleCard" style="margin-bottom:12px;"><div class="row between" style="flex-wrap:wrap;gap:8px;"><div><b>문제 묶음 가져오기</b><div style="font-size:12px;color:#6b6858;margin-top:3px;">한 교재의 단원 파일을 여러 개 한꺼번에 골라도 됩니다.</div></div>
    <label class="btn outline" style="cursor:pointer;">파일 선택<input type="file" multiple accept=".json,application/json" ${s.running?'disabled':''} onchange="pickProblemBundle(this)" style="display:none;"></label></div>
    ${s.data?`<div style="margin-top:10px;"><b>${escapeHtml(s.data.book.title)}</b> · 전체 ${s.data.problems.length}문항</div>
    <div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap;"><select ${s.running?'disabled':''} onchange="problemBundle.group=this.value;problemBundle.message='';render()" aria-label="등록할 범위"><option value="" ${s.group===''?'selected':''}>전체 한 번에 등록</option>${groups.map(g=>`<option value="${escapeHtml(g)}" ${g===s.group?'selected':''}>${escapeHtml(g)}</option>`).join('')}</select>
    ${s.running?'<button class="btn outline" onclick="problemBundle.stop=true">멈추기</button>':`<button class="btn gold" onclick="startProblemBundleImport()">${rows.length}문항 등록</button>`}</div>
    <div style="font-size:12px;color:#6b6858;margin-top:6px;">버튼 채점 가능 ${auto}문항 · 원장 확인 필요 ${rows.length-auto}문항</div>`:''}
    <div id="problemBundleProgress" role="status" style="font-size:13px;font-weight:700;margin-top:6px;">${s.running?`${s.done}/${s.total}문항 처리`:''}</div>
    ${s.message?`<div style="font-size:13px;margin-top:6px;">${escapeHtml(s.message)}</div>`:''}
    ${s.failed.length?`<div style="font-size:12px;color:var(--red);margin-top:6px;">${s.failed.slice(0,5).map(escapeHtml).join('<br>')}</div>`:''}${renderProblemInboxSetup()}</div>`;
}
window.addEventListener('beforeunload',e=>{if(problemBundle.running){e.preventDefault();e.returnValue='';}});
