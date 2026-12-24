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
function problemBundleDocs(book,p,image,solution,now){
  const answer=String(p.answer||'').trim(),sourceKey='bundle:'+book.id;
  const problem={
    problemText:`${book.title} ${p.group} ${p.no}번`,type:p.type,questionFormat:{mc:'multiple_choice',short:'short_answer',constructed:'constructed_response'}[p.type],points:1,
    grade:book.grade||'',semester:book.semester||'',majorUnit:p.majorUnit||'',middleUnit:p.middleUnit,smallUnit:'',
    curriculumVersion:'2022-revised',curriculumId:book.curriculumId||'',primaryUnitId:'',primaryTypeId:'',conceptTags:[],conditionTags:[],solutionSkills:[],
    materialKind:'textbook',pastExam:false,isPastExam:false,classificationPending:true,
    imageUrl:image.url,cropKey:image.key,sourceId:book.id,sourceName:book.title,sourcePage:p.page||null,problemNo:`${p.group} ${p.no}번`,sourceProblemNo:String(p.no),
    occurrenceId:p.id,sourceKey,sourceKeys:[sourceKey],originTypes:['bundle'],dedupFingerprint:'bundle1:'+p.id,dedupFingerprintVersion:'bundle-1',dedupMode:'bundle',
    status:'active',createdAt:now,updatedAt:now
  };
  problem.searchTokens=problemSafeSearchTokens(problemSearchTokens(problem));
  assertNoAnswerLeak(problem);
  const key={problemId:p.id,answer,acceptedAnswers:answer?[answer]:[],explanation:'',explanationPhotos:solution?[solution.url]:[],
    autoGradeAllowed:p.autoGrade===true,answerVerify:p.autoGrade===true?'choice-or-number':'unverified',answerVerifyBasis:p.basis||'',answerSourceFile:book.title,answerSourcePage:p.page||null,answerLinkBasis:'student-teacher-overlay',updatedAt:now};
  return {problem,key};
}
async function importOneBundleProblem(book,p){
  const ref=fsdb.collection('problems').doc(p.id);
  if((await ref.get()).exists)return 'exists';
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
async function startProblemBundleImport(){
  const s=problemBundle;if(s.running||!s.data)return;
  if(session?.mode!=='director'){alert('원장 로그인 후 등록할 수 있어요.');return;}
  const rows=problemBundleRows(),book=s.data.book;
  if(!confirm(`${book.title}\n${s.group||'전체'} · ${rows.length}문항을 문제저장소에 등록할까요?`))return;
  Object.assign(s,{running:true,stop:false,done:0,total:rows.length,failed:[],message:'등록 중입니다. 화면을 켜 두세요.'});render();
  let saved=0,exists=0,streak=0,next=0,lock=null;
  try{lock=await navigator.wakeLock?.request('screen');}catch(_){}
  const worker=async()=>{while(!s.stop&&next<rows.length){
    const p=rows[next++];
    try{(await importOneBundleProblem(book,p))==='saved'?saved++:exists++;streak=0;}
    catch(e){console.error('bundle import',p.id,e);s.failed.push(`${p.group} ${p.no}번: ${problemErrorText(e)}`);if(++streak>=3){s.stop=true;}}
    s.done++;
    const bar=document.getElementById('problemBundleProgress');if(bar)bar.textContent=`${s.done}/${s.total}문항 처리`;
  }};
  await Promise.all(Array.from({length:BUNDLE_PARALLEL},worker));
  try{await lock?.release();}catch(_){}
  const left=rows.length-s.done;
  s.running=false;
  s.message=`새로 등록 ${saved}문항 · 이미 있음 ${exists}문항 · 실패 ${s.failed.length}문항${left?` · 남음 ${left}문항`:''}`+(s.failed.length||left?'. 같은 묶음으로 다시 등록하면 남은 문항만 이어집니다.':'');
  problemStore.loaded=false;render();
}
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
    ${s.failed.length?`<div style="font-size:12px;color:var(--red);margin-top:6px;">${s.failed.slice(0,5).map(escapeHtml).join('<br>')}</div>`:''}</div>`;
}
window.addEventListener('beforeunload',e=>{if(problemBundle.running){e.preventDefault();e.returnValue='';}});
