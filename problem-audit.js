/* 문제 DB 점검(읽기 전용). 이 파일은 Firestore에서 읽기(get)만 하고 저장·수정·삭제를 하지 않는다.
 * 결과에는 개수와 자료 이름만 넣는다. 정답 내용과 학생 정보는 읽어 보여 주지 않는다. */
const problemAudit={busy:false,message:'',report:null};
const PROBLEM_AUDIT_LABEL={queued:'수집 대기',analyzing:'분석 중',review:'검토 필요',ready:'저장 가능',error:'오류'};
// 순수 계산: 네 컬렉션의 문서 배열을 받아 숫자만 돌려준다.
function problemAuditReport({problems,keys,drafts,sources},statusOf,fingerprintOf=()=>''){
  const has=v=>String(v??'').trim()!=='',isBundle=p=>String(p.sourceKey||'').startsWith('bundle:');
  const keyById=new Map(keys.map(k=>[k.id,k])),problemById=new Map(problems.map(p=>[p.id,p]));
  const group=list=>{
    const r={total:list.length,ok:0,noContent:0,noUnit:0,inactive:0,answered:0,answerMissing:0,answerEmpty:0,constructed:0,answerUnchecked:0,badIds:[]};
    for(const p of list){
      const content=has(p.imageUrl)||has(p.cropKey)||has(p.problemText),unit=has(p.grade)&&(has(p.majorUnit)||has(p.major)||has(p.middleUnit)||has(p.middle));
      if(!content)r.noContent++;if(!unit)r.noUnit++;if(p.status&&p.status!=='active')r.inactive++;
      const k=keyById.get(p.id),filled=!!k&&(has(k.answer)||(Array.isArray(k.acceptedAnswers)&&k.acceptedAnswers.some(has)));
      let answerOk=true;
      if(filled){r.answered++;if(k.autoGradeAllowed===false)r.answerUnchecked++;}
      else if(p.type==='constructed')r.constructed++;
      else{answerOk=false;k?r.answerEmpty++:r.answerMissing++;}
      if(content&&answerOk)r.ok++;else r.badIds.push(p.id);
    }
    return r;
  };
  // 중복 의심: 문제 내용 지문, 같은 그림, 같은 자료의 같은 쪽·같은 번호 중 하나라도 겹치는 것. 판정만 하고 합치거나 지우지 않는다.
  const marks=x=>{
    const out=[],fp=[x.dedupFingerprint,fingerprintOf(x)].find(v=>String(v||'').startsWith('p2_')),img=x.cropKey||x.imageUrl||x.cropUrl,no=x.sourceProblemNo||x.problemNo||x.no;
    if(fp)out.push('f'+fp);if(has(img))out.push('i'+img);if(has(x.sourceId)&&has(no)&&has(x.sourcePage||x.page)&&!isBundle(x))out.push(['n',x.sourceId,x.sourcePage||x.page,String(no).trim()].join('|'));
    return out;
  };
  const duplicates=(list,seen=new Set())=>{let n=0;for(const x of list){const m=marks(x);if(m.some(v=>seen.has(v)))n++;m.forEach(v=>seen.add(v));}return n;};
  const waitingRows=[];
  const waiting={};let savedDrafts=0,merged=0,lost=0,superseded=0;
  const perSource=new Map(sources.map(s=>[s.id,{title:s.title||s.fileName||'이름 없는 자료',expected:Number(s.problemCount)||0,drafts:0,saved:0,waiting:0,lost:0,nos:[]}]));
  const loose={title:'원본 자료와 연결되지 않은 문항',expected:0,drafts:0,saved:0,waiting:0,lost:0,nos:[]};
  for(const d of drafts){
    const st=statusOf(d);if(st==='superseded'){superseded++;continue;}
    const s=perSource.get(d.sourceId)||loose;s.drafts++;
    if(st==='saved'){
      const id=d.canonicalProblemId||d.problemId||'';
      if(id&&problemById.has(id)){savedDrafts++;s.saved++;if(d.duplicateOf)merged++;}else{lost++;s.lost++;}
    }else{waitingRows.push(d);waiting[st]=(waiting[st]||0)+1;s.waiting++;}
    const no=String(d.problemNo||d.no||'').match(/^\s*(\d{1,4})\s*번?\s*$/);if(no&&d.idSource!=='app-generated')s.nos.push(Number(no[1]));
  }
  const gaps=nos=>{const u=new Set(nos);if(nos.length<3||u.size!==nos.length)return null;const lo=Math.min(...nos),hi=Math.max(...nos),out=[];if(hi-lo>2000)return null;for(let i=lo;i<=hi;i++)if(!u.has(i))out.push(i);return out;};
  const rows=[...perSource.values(),loose].filter(s=>s.drafts||s.expected).map(({nos,...s})=>({...s,gaps:gaps(nos)}));
  const stored=new Set(problems.flatMap(marks)),needsAnswer=d=>d.type!=='constructed'&&!has(d.answer)&&!(Array.isArray(d.acceptedAnswers)&&d.acceptedAnswers.some(has));
  const waitingDetail={answerMissing:waitingRows.filter(needsAnswer).length,noImage:waitingRows.filter(d=>!has(d.cropUrl)&&!has(d.cropKey)&&!has(d.imageUrl)&&!(d.media||[]).length).length,
    noContent:waitingRows.filter(d=>!has(d.cropUrl)&&!has(d.cropKey)&&!has(d.imageUrl)&&!(d.media||[]).length&&!has(d.problemText)&&!has(d.rawText)).length,
    duplicates:duplicates(waitingRows),alreadyStored:waitingRows.filter(d=>marks(d).some(v=>stored.has(v))).length};
  return {total:problems.length,duplicates:duplicates(problems),waitingDetail,manual:group(problems.filter(p=>!isBundle(p))),bundle:group(problems.filter(isBundle)),keys:keys.length,orphanKeys:keys.filter(k=>!problemById.has(k.id)).length,
    drafts:drafts.length,savedDrafts,merged,lost,superseded,waiting,waitingTotal:Object.values(waiting).reduce((a,b)=>a+b,0),rows};
}
function problemAuditText(r){
  const g=(name,x)=>[`[${name}] ${x.total}문항`,`- 문제 내용과 정답이 모두 있음: ${x.ok}`,`- 정답 연결됨: ${x.answered} (그중 확인 필요로 표시된 정답 ${x.answerUnchecked})`,`- 서술형이라 정답 없음: ${x.constructed}`,`- 정답 기록이 없음: ${x.answerMissing} / 정답 칸이 비어 있음: ${x.answerEmpty}`,`- 문제 그림과 글이 모두 없음: ${x.noContent}`,`- 학년·단원 빠짐: ${x.noUnit}`,`- 사용 중지 상태: ${x.inactive}`,...(x.imageChecked!==undefined?[`- 그림 열기 확인: ${x.imageChecked}개 중 실패 ${x.imageFailed}`]:[])];
  return ['M&m 문제 DB 점검 결과 (읽기 전용)',r.at||'','','■ 문제저장소 (출제에 쓸 수 있는 곳)',`전체 ${r.total}문항 · 중복 의심 ${r.duplicates}`,'',...g('직접 올린 문항',r.manual),'',...g('정리한 묶음으로 등록한 문항',r.bundle),'',
    '■ 문제공작소 (저장 전 검토하는 곳)',`전체 ${r.drafts}문항`,`- 문제저장소에 저장됨: ${r.savedDrafts} (같은 문제로 합쳐진 것 ${r.merged})`,`- 아직 저장 안 됨: ${r.waitingTotal}${r.waitingTotal?' ('+Object.entries(r.waiting).map(([k,v])=>`${PROBLEM_AUDIT_LABEL[k]||k} ${v}`).join(', ')+')':''}`,
    `  · 미저장 중 정답 없음: ${r.waitingDetail.answerMissing}`,`  · 미저장 중 그림 없음: ${r.waitingDetail.noImage} (그중 글도 없음 ${r.waitingDetail.noContent})`,...(r.waitingDetail.imageChecked!==undefined?[`  · 미저장 문항 그림 열기 확인: ${r.waitingDetail.imageChecked}개 중 실패 ${r.waitingDetail.imageFailed}`]:[]),
    `  · 미저장끼리 중복 의심: ${r.waitingDetail.duplicates}`,`  · 이미 문제저장소에 있는 문항과 중복 의심: ${r.waitingDetail.alreadyStored}`,`- 저장됐다고 표시됐지만 문제저장소에 없음: ${r.lost}`,`- 이전 버전: ${r.superseded}`,`문제 없이 남은 정답 기록: ${r.orphanKeys}`,'','[자료별]',
    ...r.rows.map(s=>`- ${s.title}: 나눈 문항 ${s.drafts}${s.expected&&s.expected!==s.drafts?` (원본 기록 ${s.expected})`:''}, 저장 ${s.saved}, 미저장 ${s.waiting}${s.lost?`, 사라짐 ${s.lost}`:''}${s.gaps?.length?`, 빠진 번호 ${s.gaps.slice(0,30).join(',')}${s.gaps.length>30?` 외 ${s.gaps.length-30}개`:''}`:''}`)].join('\n');
}
async function problemAuditImages(sources,onStep){
  const urls=sources.map(absolutePhotoUrl).filter(Boolean);let next=0,failed=0,done=0;
  const open=u=>new Promise(ok=>{const i=new Image(),t=setTimeout(()=>ok(false),20000);i.onload=()=>{clearTimeout(t);ok(i.naturalWidth>0);};i.onerror=()=>{clearTimeout(t);ok(false);};MnmPrivatePhotos.load(u).then(src=>{i.src=src;},()=>{clearTimeout(t);ok(false);});});
  await Promise.all(Array.from({length:6},async()=>{while(next<urls.length){if(!await open(urls[next++]))failed++;onStep(++done,urls.length);}}));
  return {imageChecked:urls.length,imageFailed:failed};
}
// 화면 모드만 보지 않고 실제 로그인 계정이 원장인지 확인한다.
function problemAuditAllowed(){const u=fauth?.currentUser;return session?.mode==='director'&&!!u&&!u.isAnonymous&&u.uid===DIRECTOR_UID;}
async function runProblemAudit(){
  if(!problemAuditAllowed()||problemAudit.busy)return;
  const say=t=>{problemAudit.message=t;const el=document.getElementById('problemAuditStatus');if(el)el.textContent=t;};
  Object.assign(problemAudit,{busy:true,report:null});render();
  try{
    const data={};
    for(const [name,col,label] of [['problems','problems','문제'],['keys','problemKeys','정답 연결'],['drafts','problemDrafts','문제공작소'],['sources','problemSources','원본 자료']]){
      say(`${label} 확인 중…`);data[name]=(await fsdb.collection(col).get({source:'server'})).docs.map(d=>({...d.data(),id:d.id}));
    }
    const r=problemAuditReport(data,problemDraftStatus,problemFingerprintInfoSafe),isBundle=p=>String(p.sourceKey||'').startsWith('bundle:');
    for(const [k,f] of [['manual',p=>!isBundle(p)],['bundle',isBundle]])Object.assign(r[k],await problemAuditImages(data.problems.filter(f).map(p=>p.imageUrl||(p.cropKey?'/photo?key='+encodeURIComponent(p.cropKey):'')),(a,b)=>say(`문제저장소 그림 확인 중… ${a}/${b}`)));
    const left=data.drafts.filter(d=>!['saved','superseded'].includes(problemDraftStatus(d)));
    Object.assign(r.waitingDetail,await problemAuditImages(left.map(problemDraftCropSrc),(a,b)=>say(`문제공작소 그림 확인 중… ${a}/${b}`)));
    r.at=new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});problemAudit.report=r;say('');
  }catch(e){console.error('problem audit',e);say('점검하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. '+(e?.message||''));}
  finally{problemAudit.busy=false;render();}
}
function problemFingerprintInfoSafe(d){const f=problemFingerprintInfo(d);return f.safe?f.fingerprint:'';}
async function copyProblemAudit(btn){
  try{await navigator.clipboard.writeText(problemAuditText(problemAudit.report));btn.textContent='복사했습니다';}
  catch(_){btn.textContent='아래 글을 길게 눌러 복사해 주세요';}
}
function renderProblemAudit(){
  if(!problemAuditAllowed())return '';
  const r=problemAudit.report;
  return `<div class="card" id="problemAuditCard" style="margin-bottom:12px;"><div class="row between"><div><b>문제 DB 점검</b><div style="font-size:12px;color:#6f6a59;margin-top:3px;">등록된 문항과 정답 연결을 세어 봅니다. 읽기만 하며 아무것도 바꾸지 않습니다.</div></div><button class="btn sm outline" onclick="runProblemAudit()" ${problemAudit.busy?'disabled':''}>${problemAudit.busy?'점검 중':'점검하기'}</button></div>
  <div id="problemAuditStatus" role="status" style="font-size:12px;margin-top:6px;">${escapeHtml(problemAudit.message)}</div>${r?`<pre style="white-space:pre-wrap;font:inherit;font-size:13px;line-height:1.7;margin:8px 0;">${escapeHtml(problemAuditText(r))}</pre><button class="btn sm gold" onclick="copyProblemAudit(this)">결과 복사</button>`:''}</div>`;
}
/* 채점 기록 점검(읽기 전용): 확인중이던 문항이 원장 결정 없이 0점 오답으로 저장됐는지 찾는다. 기록은 고치지 않는다.
 * 예전 기록에는 '비워 두고 저장'과 '0점을 직접 입력'이 똑같이 남아 있어, 찾은 것은 확정이 아니라 다시 볼 목록이다. */
const reviewAudit={busy:false,message:'',report:null};
function reviewAuditReport(subs,assignments,isSuspect){
  const by=new Map(assignments.map(a=>[a.id,a])),r={total:subs.length,finalized:0,waiting:0,waitingItems:0,suspects:[],suspectItems:0,completed:0,kinds:{constructed:0,keyMissing:0,grading:0,other:0}};
  for(const s of subs){
    if(!s.review?.finalizedAt){const n=(s.autoResults||[]).filter(x=>x&&(x.state==='pending'||x.state==='grading')).length;if(n){r.waiting++;r.waitingItems+=n;}continue;}
    r.finalized++;const a=by.get(s.assignmentId),nos=[];
    (s.review.finalResults||[]).forEach((_,i)=>{if(!isSuspect(s,i))return;const p=a?.problems?.[i],x=s.autoResults?.[i];nos.push(String(p?.no||i+1));r.kinds[p?.type==='constructed'?'constructed':x?.keyMissing?'keyMissing':x?.state==='grading'?'grading':'other']++;});
    if(nos.length){r.suspectItems+=nos.length;if(s.learningCompletedAt)r.completed++;r.suspects.push({title:a?.title||'삭제된 문제세트',studentId:s.studentId,nos,at:s.review.finalizedAt});}
  }
  r.suspects.sort((a,b)=>String(b.at).localeCompare(String(a.at)));return r;
}
// 복사하는 글에는 학생 이름을 넣지 않는다.
function reviewAuditText(r){
  return ['M&m 채점 기록 점검 결과 (읽기 전용, 고친 기록 없음)',r.at||'','',`제출 답지 ${r.total}건 · 최종 채점 저장 ${r.finalized}건`,`아직 확인중: ${r.waiting}건 (${r.waitingItems}문항)`,
    `확인중이었는데 0점 오답으로 저장된 의심: ${r.suspects.length}건 (${r.suspectItems}문항)`,...(r.suspectItems?[`- 서술형 ${r.kinds.constructed} · 정답 연결 없음 ${r.kinds.keyMissing} · 채점 전 저장 ${r.kinds.grading} · 그 밖 ${r.kinds.other}`,`- 그중 학생이 학습 완료를 누른 답지 ${r.completed}건`,'※ 원장님이 직접 0점을 준 문항도 섞여 있을 수 있어 다시 보셔야 합니다.']:[]),...r.suspects.map((s,i)=>`${i+1}) ${s.title}: ${s.nos.join(', ')}번`)].join('\n');
}
async function runReviewAudit(){
  if(!problemAuditAllowed()||reviewAudit.busy)return;
  Object.assign(reviewAudit,{busy:true,report:null,message:'채점 기록을 읽는 중…'});render();
  try{
    const [subs,as]=(await Promise.all(['answerSubmissions','assignments'].map(c=>fsdb.collection(c).get({source:'server'})))).map(s=>s.docs.map(d=>({...d.data(),id:d.id})));
    const r=reviewAuditReport(subs,as,silentZeroReview);r.at=new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});Object.assign(reviewAudit,{report:r,message:''});
  }catch(e){console.error('review audit',e);reviewAudit.message='점검하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.';}
  finally{reviewAudit.busy=false;render();}
}
async function copyReviewAudit(btn){
  try{await navigator.clipboard.writeText(reviewAuditText(reviewAudit.report));btn.textContent='복사했습니다';}
  catch(_){btn.textContent='아래 글을 길게 눌러 복사해 주세요';}
}
function renderReviewAudit(){
  if(!problemAuditAllowed())return '';
  const r=reviewAudit.report;
  return `<div class="card" id="reviewAuditCard" style="margin-bottom:12px;"><div class="row between"><div><b>채점 기록 점검</b><div style="font-size:12px;color:#6f6a59;margin-top:3px;">확인중 문항이 0점 오답으로 저장된 적이 있는지 찾습니다. 읽기만 하며 기록을 고치지 않습니다.</div></div><button type="button" class="btn sm outline" ${reviewAudit.busy?'disabled':''} onclick="runReviewAudit()">${reviewAudit.busy?'점검 중…':'점검 시작'}</button></div>
  <div role="status" style="font-size:12px;margin-top:6px;">${escapeHtml(reviewAudit.message)}</div>${r?`<pre style="white-space:pre-wrap;font:inherit;font-size:13px;line-height:1.7;margin:8px 0;">${escapeHtml(reviewAuditText(r))}</pre>${r.suspects.length?`<div style="font-size:12px;margin-bottom:8px;"><b>학생 이름(이 화면에만 표시)</b>${r.suspects.map((s,i)=>`<div>${i+1}) ${escapeHtml(studentById(s.studentId)?.name||'이름 없음')}</div>`).join('')}</div>`:''}<button type="button" class="btn sm gold" onclick="copyReviewAudit(this)">결과 복사</button>`:''}</div>`;
}
if(typeof module!=='undefined')module.exports={problemAuditReport,problemAuditText,reviewAuditReport,reviewAuditText};
