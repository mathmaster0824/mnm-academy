/* Director review stays in problemDrafts until the existing approval flow publishes it. */
function problemIsPdfDraft(d){
  return !!(d?.workshopClassificationRequired || d?.backgroundJobId || d?.segmentationMethod);
}
function problemDraftIsOpen(d){
  return d && !['saved','superseded','excluded','analyzing'].includes(d.status);
}
function problemCanVerifyImage(d){
  return problemIsPdfDraft(d) && problemDraftIsOpen(d) && !!(d.sourceId && d.sourceName &&
    problemDraftCropSrc(d) && Number.isInteger(Number(d.page)) && Number(d.page)>0 && String(d.problemNo||'').trim());
}
function problemDraftUsable(d){
  return problemCanVerifyImage(d) && d.imageSourceVerified===true;
}
function problemAnswerVerified(d){
  return d.type==='constructed' || (d.answerMethod==='director-review' && !d.answerNeedsRecheck && !!String(d.answer||'').trim());
}
function problemHasManualTaxonomy(d){
  return problemIsPdfDraft(d)&&d.taxonomyReviewStatus==='confirmed'&&!!d.taxonomyReviewedAt&&!!d.solutionSkills?.length;
}
function problemReviewNumber(value){
  const label=String(value??'').normalize('NFKC').trim();
  return problemPdfAnswerNoKey(label) || normalizeProblemNo(label).replace(/\s+/g,'').toLowerCase();
}
function problemSourceOccurrence(d){
  const region=d.originalRegion;
  const originalRegion=problemCropBoxIsValid(region)?{left:region.left,top:region.top,right:region.right,bottom:region.bottom}:null;
  const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_:-]{1,80}$/.test(id);
  const ids=values=>Array.isArray(values)?[...new Set(values.filter(validId))]:[];
  const learning=d.textbookLearning;
  const learningAreaIds=ids(learning?.learningAreaIds),skillIds=ids(learning?.skillIds),typeIds=ids(learning?.typeIds);
  const stageId=validId(learning?.stageId)?learning.stageId:'';
  const textbookLearning=d.textbookId&&(typeIds.length||skillIds.length||learningAreaIds.length||stageId)
    ?{typeIds,skillIds,stageId,learningAreaIds}:null;
  return {sourceId:d.sourceId,sourceName:d.sourceName||'',sourcePage:problemSourcePage(d),sourceProblemNo:problemSourceNumber(d),
    ...(d.textbookId?{textbookId:d.textbookId}:{}),...(d.textbookId&&d.id?{occurrenceId:d.id}:{}),...(originalRegion?{originalRegion}:{}),
    ...(textbookLearning?{textbookLearning}:{}),...(d.numberingSection?{numberingSection:d.numberingSection}:{}),...(d.labelOrigin?{labelOrigin:d.labelOrigin}:{})};
}
async function saveVerifiedPdfDraft(d,publicData){
  const problems=fsdb.collection('problems'), drafts=fsdb.collection('problemDrafts');
  const fingerprint=problemFingerprintInfo(d);
  const imageHash=String(d.cropHash||d.media?.[0]?.cropHash||'').trim().toLowerCase();
  const sameProblem=p=>imageHash
    ? String(p.cropHash||'').trim().toLowerCase()===imageHash
    : fingerprint.safe&&normalizedProblemText(p)===normalizedProblemText(d)&&p.type===publicData.type;
  const matches=imageHash?await problems.where('cropHash','==',imageHash).get():fingerprint.safe?await problems.where('dedupFingerprint','==',fingerprint.fingerprint).get():{docs:[]};
  const old=matches.docs.find(doc=>sameProblem(doc.data()));
  const identity=imageHash?await sha256BlobHex(new Blob([imageHash])):'';
  const problemId=old?.id||'pdf_'+(identity||d.id), ref=problems.doc(problemId), draftRef=drafts.doc(d.id);
  const keyRef=fsdb.collection('problemKeys').doc(problemId);
  const result=await fsdb.runTransaction(async tx=>{
    const draftSnap=await tx.get(draftRef), current=draftSnap.data();
    if(current?.status==='saved'&&current.canonicalProblemId) return {ok:true,status:'duplicate',problemId:current.canonicalProblemId};
    if(!draftSnap.exists || (current.updatedAt||'')!==(d.updatedAt||'') || problemDraftStatus({...current,id:d.id})!=='ready') throw new Error('검토 상태가 변경되었습니다. 초안을 새로고침하세요.');
    const [existing,key]=await Promise.all([tx.get(ref),tx.get(keyRef)]);
    if(existing.exists && !sameProblem(existing.data()) && existing.data().occurrenceId!==d.id) throw new Error('같은 식별자의 기존 문제를 확인해 주세요.');
    const now=new Date().toISOString();
    if(existing.exists){
      const union=firebase.firestore.FieldValue.arrayUnion;
      const patch={sourceOccurrences:union(problemSourceOccurrence(d)),updatedAt:now};
      if(d.sourceKey) patch.sourceKeys=union(d.sourceKey);
      if(d.originTypes?.length) patch.originTypes=union(...d.originTypes);
      for(const flag of ['pastExam','isPastExam','majorQuestion','isKeyProblem','isFrequent']) if(publicData[flag]) patch[flag]=true;
      tx.set(ref,patch,{merge:true});
    }else tx.set(ref,publicData);
    const keyData=key.data()||{}, keyPatch={};
    if(d.type!=='constructed'&&!String(keyData.answer||'').trim()&&!keyData.acceptedAnswers?.length){
      const answer=String(d.answer).trim();
      Object.assign(keyPatch,{answer,acceptedAnswers:d.acceptedAnswers?.length?d.acceptedAnswers:[answer],verification:'director-confirmed-v1',verifiedAt:now,
        explanation:d.explanation||'',sourceDraftId:d.id,answerSourceFile:d.answerSourceFile||'',answerSourcePage:d.answerSourcePage||null,answerLinkBasis:d.answerLinkBasis||'',
        ...(d.answerSourceId?{answerSourceId:d.answerSourceId,answerEvidence:d.answerEvidence||null}:{})});
    }
    const material=current.verifiedMaterialExplanation;
    if(!keyData.teacherExplanation){
      if(material?.text){keyPatch.teacherExplanation=material.text;keyPatch.teacherExplanationSource={sourceId:material.sourceId,fileName:material.fileName,page:material.page};}
      else if(d.explanation) keyPatch.teacherExplanation=d.explanation;
    }
    if(d.explanationPhotos?.length) keyPatch.teacherExplanationPhotos=firebase.firestore.FieldValue.arrayUnion(...d.explanationPhotos);
    if(d.answeredQuestionId) keyPatch.explanationQuestionIds=firebase.firestore.FieldValue.arrayUnion(d.answeredQuestionId);
    if(Object.keys(keyPatch).length) tx.set(keyRef,{problemId,...keyPatch,updatedAt:now},{merge:true});
    tx.set(draftRef,{status:'saved',canonicalProblemId:problemId,...(existing.exists?{duplicateOf:problemId}:{}),savedAt:now,confidence:problemDraftConfidence(d)},{merge:true});
    return {ok:true,status:existing.exists?'duplicate':'saved',problemId};
  });
  d.status='saved';d.canonicalProblemId=result.problemId;problemStore.loaded=false;
  for(const origin of d.origins||[]){try{await linkProblemOrigin(origin.type,origin.id,{problemId:result.problemId,problemDraftId:d.id});}catch(e){console.warn('problem origin link',e);}}
  return result;
}
function renderProblemDraftReviewActions(d){
  if(session?.mode!=='director' || !problemIsPdfDraft(d) || !d.sourceId || ['saved','superseded','analyzing'].includes(d.status)) return '';
  if(d.status==='excluded') return '<button class="btn sm outline" onclick="setProblemDraftExcluded(this.dataset.draft,false)" data-draft="'+escapeHtml(d.id)+'">검토 목록으로 복원</button>';
  const id=escapeHtml(d.id);
  return `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px;">
    ${problemDraftCropSrc(d)?`<button class="btn sm outline" onclick="openLightbox(this.closest('[data-problem-draft]').querySelector('img').currentSrc)">이미지 크게 보기</button>`:''}
    <button class="btn sm outline" data-draft="${id}" onclick="openProblemCropEditor(this.dataset.draft)">분리 영역 수정</button>
    ${problemCanVerifyImage(d)?`<button class="btn sm ${d.imageSourceVerified?'outline':'gold'}" data-draft="${id}" onclick="setProblemImageVerified(this,${!d.imageSourceVerified})">${d.imageSourceVerified?'이미지·출처 확인 취소':'이미지·출처 확인'}</button>`:''}
    <button class="btn sm outline" data-draft="${id}" onclick="setProblemDraftExcluded(this.dataset.draft,true)">검토에서 제외</button>
  </div>`;
}
async function updateProblemReviewDraft(d,patch){
  const ref=fsdb.collection('problemDrafts').doc(d.id);
  await fsdb.runTransaction(async tx=>{
    const snap=await tx.get(ref), current=snap.data();
    if(!snap.exists || ['saved','superseded','analyzing'].includes(current.status) ||
      current.status!==d.status || (current.updatedAt||'')!==(d.updatedAt||'')) throw new Error('초안이 변경되었습니다. 새로고침한 뒤 다시 시도하세요.');
    tx.set(ref,patch,{merge:true});
  });
  Object.assign(d,patch);
  problemStore.loaded=false;
}
async function setProblemImageVerified(button, verified){
  const d=problemStore.ingest.drafts.find(x=>x.id===button.dataset.draft);
  if(session?.mode!=='director' || !problemCanVerifyImage(d)) return;
  const image=button.closest('[data-problem-draft]')?.querySelector('img');
  if(verified && !image?.naturalWidth){alert('문항 이미지가 표시된 뒤 영역과 출처를 확인하세요.');return;}
  if(verified && !confirm(`${d.sourceName} · ${d.page}쪽 · ${d.problemNo}번\n문제 전체와 도형이 포함되어 있고 정답·해설이 이미지에 섞이지 않았나요?`)) return;
  const now=new Date().toISOString(), next={...d,imageSourceVerified:verified};
  try{
    await updateProblemReviewDraft(d,{imageSourceVerified:verified,imageSourceVerifiedAt:verified?now:null,status:problemDraftStatus(next),updatedAt:now});
    render();
  }catch(e){alert(problemErrorText(e));}
}
async function setProblemDraftExcluded(id, excluded){
  const d=problemStore.ingest.drafts.find(x=>x.id===id);
  if(session?.mode!=='director' || !problemIsPdfDraft(d) || (excluded?!problemDraftIsOpen(d):d.status!=='excluded')) return;
  if(excluded && !confirm('중복 또는 분리 오류 문항을 검토에서 제외할까요? 상태 필터에서 복원할 수 있습니다.')) return;
  try{
    await updateProblemReviewDraft(d,{status:excluded?'excluded':'review',imageSourceVerified:false,imageSourceVerifiedAt:null,updatedAt:new Date().toISOString()});
    render();
  }catch(e){alert(problemErrorText(e));}
}
function problemRegionRatios(region,viewport){
  return {left:region.x0/viewport.width,top:region.y0/viewport.height,right:region.x1/viewport.width,bottom:region.y1/viewport.height};
}
function problemCropBoxIsValid(box){
  return !!box && Object.values(box).every(n=>Number.isFinite(n)&&n>=0&&n<=1) && box.right-box.left>=.01 && box.bottom-box.top>=.01;
}
function problemReviewCropId(sourceId,page,no){
  return 'manual-pdf_'+sourceId+'_'+page+'_'+encodeURIComponent(problemReviewNumber(no));
}
async function openProblemCropEditor(draftId=''){
  if(session?.mode!=='director' || document.getElementById('problemCropEditor')) return;
  const ing=problemStore.ingest, d=ing.drafts.find(x=>x.id===draftId);
  if(draftId && (!problemIsPdfDraft(d)||!problemDraftIsOpen(d))) return;
  const sourceId=d?.sourceId||ing.sourceFilter;
  if(!sourceId) return;
  const dialog=document.createElement('dialog');
  dialog.id='problemCropEditor';
  dialog.setAttribute('aria-labelledby','problemCropTitle');
  dialog.style.cssText='width:min(94vw,1060px);max-height:91vh;overflow:auto;margin:auto;padding:16px;border:1px solid var(--line);border-radius:12px;';
  const savedCrop=d?problemDraftCropSrc(d):'';
  dialog.innerHTML=`<div class="row between"><h3 id="problemCropTitle">${d?'문항 분리 영역 수정':'누락 문항 추가'}</h3><button type="button" class="btn outline" data-close>닫기</button></div>
    <p data-source></p><div class="row" style="gap:8px;flex-wrap:wrap;align-items:end;">
    <label>원본 PDF <input type="file" accept="application/pdf,.pdf" data-file></label><button type="button" class="btn outline" data-stored hidden>보관된 원본 열기</button>
    <label>PDF 쪽 <input type="number" min="1" step="1" data-page style="width:75px;"></label><label>문항 번호 <input maxlength="60" data-no style="width:150px;"></label></div>
    <p style="font-size:12px;margin:8px 0;">원본에서 문제 전체와 도형을 드래그해 선택하세요. 정답·해설은 영역에서 빼 주세요.</p>
    <div class="row" style="gap:7px;flex-wrap:wrap;">${[['left','왼쪽'],['top','위'],['right','오른쪽'],['bottom','아래']].map(([edge,label])=>`<label>${label} (%) <input type="number" min="0" max="100" step="any" data-edge="${edge}" style="width:65px;"></label>`).join('')}</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:14px;margin-top:8px;align-items:start;">
      <figure style="margin:0;min-width:0;"><figcaption><b>원본 PDF 쪽</b></figcaption><canvas data-canvas aria-label="원본 PDF 쪽과 선택 영역" style="display:none;max-width:100%;max-height:58vh;width:auto;height:auto;margin:8px auto 0;touch-action:none;cursor:crosshair;border:1px solid var(--line);"></canvas></figure>
      ${savedCrop?`<figure style="margin:0;min-width:0;"><figcaption><b>현재 분리 이미지</b>${d.page?` · ${escapeHtml(d.page)}쪽`:''}</figcaption><img src="${escapeHtml(savedCrop)}" alt="저장된 분리 문항" style="max-width:100%;max-height:58vh;object-fit:contain;background:white;border:1px solid var(--line);"></figure>`:''}
    </div>
    <div role="status" data-message style="margin-top:8px;"></div><button type="button" class="btn gold" data-save disabled style="margin-top:8px;">${d?'수정한 영역 저장':'누락 문항 저장'}</button>`;
  document.body.appendChild(dialog);
  dialog.showModal();
  const find=selector=>dialog.querySelector(selector), canvas=find('[data-canvas]'), status=find('[data-message]');
  const pageInput=find('[data-page]'), noInput=find('[data-no]'), save=find('[data-save]');
  const edges=[...dialog.querySelectorAll('[data-edge]')];
  pageInput.value=d?.page||1; noInput.value=d?.problemNo||'';
  let pdf, page, baseCanvas, anchor, busy=false, source;
  const readBox=()=>Object.fromEntries(edges.map(input=>[input.dataset.edge,input.value===''?NaN:Number(input.value)/100]));
  function drawBox(){
    if(!baseCanvas) return;
    const ctx=canvas.getContext('2d'), {width,height}=canvas, box=readBox();
    ctx.drawImage(baseCanvas,0,0);
    if(problemCropBoxIsValid(box)){
      const rect=[box.left*width,box.top*height,(box.right-box.left)*width,(box.bottom-box.top)*height];
      ctx.fillStyle='rgba(32,110,86,.19)';ctx.strokeStyle='#206e56';ctx.lineWidth=2;ctx.fillRect(...rect);ctx.strokeRect(...rect);
    }
    save.disabled=busy||!problemCropBoxIsValid(box);
  }
  function setBox(box){
    edges.forEach(input=>{input.value=box?String(Number((box[input.dataset.edge]*100).toFixed(4))):'';});
    drawBox();
  }
  function pointerPoint(event){
    const rect=canvas.getBoundingClientRect(), clamp=n=>Math.min(1,Math.max(0,n));
    return {x:clamp((event.clientX-rect.left)/rect.width),y:clamp((event.clientY-rect.top)/rect.height)};
  }
  function movePointer(event){
    if(!anchor) return;
    const p=pointerPoint(event);
    setBox({left:Math.min(p.x,anchor.x),right:Math.max(p.x,anchor.x),top:Math.min(p.y,anchor.y),bottom:Math.max(p.y,anchor.y)});
  }
  canvas.addEventListener('pointerdown',event=>{if(!busy){canvas.setPointerCapture(event.pointerId);anchor=pointerPoint(event);setBox(null);}});
  canvas.addEventListener('pointermove',movePointer);
  canvas.addEventListener('pointerup',event=>{movePointer(event);anchor=null;});
  canvas.addEventListener('pointercancel',()=>{anchor=null;});
  edges.forEach(input=>input.addEventListener('input',drawBox));
  function setBusy(state){
    busy=state;
    for(const input of dialog.querySelectorAll('input,button')) input.disabled=state;
    save.disabled=state||!page||!problemCropBoxIsValid(readBox());
  }
  async function showPage(){
    page=null;baseCanvas=null;canvas.style.display='none';setBox(null);save.disabled=true;
    if(!pdf) return;
    const n=Number(pageInput.value);
    if(!Number.isInteger(n)||n<1||n>pdf.numPages) throw new Error(`PDF 쪽은 1~${pdf.numPages} 사이로 입력하세요.`);
    const next=await pdf.getPage(n), base=next.getViewport({scale:1});
    const viewport=next.getViewport({scale:Math.min(1.5,1000/base.width)});
    const bitmap=document.createElement('canvas');bitmap.width=Math.ceil(viewport.width);bitmap.height=Math.ceil(viewport.height);
    await next.render({canvasContext:bitmap.getContext('2d'),viewport}).promise;
    page=next;baseCanvas=bitmap;canvas.width=bitmap.width;canvas.height=bitmap.height;canvas.style.display='block';
    setBox(Number(d?.page)===n && problemCropBoxIsValid(d?.originalRegion)?d.originalRegion:null);
    status.textContent=`${n} / ${pdf.numPages}쪽`;
  }
  async function run(action){
    if(busy) return;
    setBusy(true);
    try{await action();}catch(e){status.textContent=problemErrorText(e);}
    finally{setBusy(false);}
  }
  async function loadPdf(blob, checkFile){
    status.textContent='원본 PDF 불러오는 중…';
    if(checkFile && source.fileHash && await pdfSourceFingerprint(blob)!==source.fileHash) throw new Error('선택한 파일이 등록된 원본과 다릅니다.');
    if(checkFile && !source.fileHash && source.fileName && blob.name!==source.fileName && !confirm(`등록된 원본 이름은 ${source.fileName}입니다. 동일한 교재의 원본 PDF인가요?`)) return;
    const pdfjs=await loadMnmPdfJs();
    const next=await pdfjs.getDocument({data:new Uint8Array(await blob.arrayBuffer()),cMapUrl:PROBLEM_PDF_CMAP_URL,cMapPacked:true}).promise;
    if(source.pageCount && next.numPages!==Number(source.pageCount)){
      await next.destroy();throw new Error('선택한 PDF의 쪽 수가 등록된 원본과 다릅니다.');
    }
    if(pdf) await pdf.destroy();
    pdf=next;pageInput.max=pdf.numPages;await showPage();
  }
  find('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  dialog.addEventListener('close',()=>{if(pdf)pdf.destroy().catch(()=>{});dialog.remove();},{once:true});
  pageInput.onchange=()=>run(showPage);
  find('[data-file]').onchange=e=>{const file=e.target.files[0];if(file)run(()=>loadPdf(file,true));};
  find('[data-stored]').onclick=()=>run(async()=>await loadPdf(await pdfBackgroundApi('/'+encodeURIComponent(source.backgroundJobId)+'/source',{binary:true}),false));
  save.onclick=()=>run(async()=>{
    const originalRegion=readBox(), no=noInput.value.trim(), n=Number(pageInput.value);
    if(session?.mode!=='director'||!page||page.pageNumber!==n||!no||!problemCropBoxIsValid(originalRegion)) throw new Error('PDF 쪽, 문항 번호와 선택 영역을 확인하세요.');
    const snap=await fsdb.collection('problemDrafts').where('sourceId','==',sourceId).get();
    if(snap.docs.some(row=>{const x=row.data();return row.id!==d?.id && !['excluded','superseded'].includes(x.status) && Number(x.page)===n && problemReviewNumber(x.problemNo||x.no)===problemReviewNumber(no);})) throw new Error('같은 원본·쪽·문항 번호가 이미 있습니다. 기존 문항을 수정하세요.');
    const {width,height}=page.getViewport({scale:1});
    const region={x0:originalRegion.left*width,y0:originalRegion.top*height,x1:originalRegion.right*width,y1:originalRegion.bottom*height};
    const plan=await problemPdfPagePlan(page,n);
    if(plan.isAnswerPage) throw new Error('정답표로 인식된 쪽입니다. 문제 원본 쪽을 선택하세요.');
    const blob=await problemPdfCropBlob(page,region), cropHash=await sha256BlobHex(blob), rawText=problemPdfRegionText(plan.items,region,height);
    const photo=await storeProblemCropFile(new File([blob],`problem-${n}.jpg`,{type:'image/jpeg'}));
    const now=new Date().toISOString(), cropKey=photoStorageKey(photo);
    const patch={page:n,problemNo:no,rawText,rawTextDecoded:true,problemText:rawText,cropKey,cropUrl:'',imageUrl:'',cropHash,media:[{...photo,cropHash}],originalRegion,
      status:'review',imageSourceVerified:false,imageSourceVerifiedAt:null,answerNeedsRecheck:true,segmentationMethod:'director-crop',cropEditedAt:now,updatedAt:now};
    if(d&&problemReviewNumber(d.problemNo)!==problemReviewNumber(no)) Object.assign(patch,{printedProblemNo:no,originalPrintedLabel:'',labelOrigin:null});
    else if(d&&Number(d.page)!==n&&!d.labelOrigin)patch.printedProblemNo=no;
    if(d){
      // Preserve any additional media and the original photo key referenced by earlier records.
      patch.media.push(...(d.media||[]).slice(1));
      await updateProblemReviewDraft(d,patch);
    }else{
      const ref=fsdb.collection('problemDrafts').doc(problemReviewCropId(sourceId,n,no));
      const row={sourceId,sourceName:source.title||source.fileName,backgroundJobId:source.backgroundJobId||'',printedProblemNo:no,idSource:'director',workshopClassificationRequired:true,
        grade:source.grade||'',semester:source.semester||'',majorUnit:source.majorUnit||'',middleUnit:source.middleUnit||'',materialKind:source.materialKind||'textbook',school:source.school||'',examYear:source.examYear||null,examTerm:source.examTerm||'',examType:source.examType||'',pastExam:source.materialKind==='exam',isPastExam:source.materialKind==='exam',
        type:problemPdfInferType(rawText,null),createdAt:now,...patch};
      await fsdb.runTransaction(async tx=>{
        if((await tx.get(ref)).exists) throw new Error('같은 문항을 이미 추가했습니다. 검토에서 제외한 문항은 복원할 수 있습니다.');
        tx.set(ref,row);
      });
    }
    dialog.close();await loadProblemIngestQueue();
  });
  await run(async()=>{
    source=ing.sources.find(x=>x.id===sourceId);
    if(!source){const snap=await fsdb.collection('problemSources').doc(sourceId).get();if(snap.exists)source=snap.data();}
    if(!source) throw new Error('등록된 원본을 찾지 못했습니다.');
    find('[data-source]').textContent=source.title||source.fileName||sourceId;
    find('[data-stored]').hidden=!source.backgroundJobId;
  });
}

function renderReviewedProblemCard(d){
  return `<article style="padding:12px 0;border-bottom:1px solid var(--line);">
    <div><b>${escapeHtml(d.problemNo)}번</b> · ${escapeHtml(d.sourceName)} · ${escapeHtml(d.page)}쪽</div>
    <div style="font-size:12px;margin-top:4px;">${problemAnswerVerified(d)?'정답 확인':'정답 검토 중'} · ${d.primaryTypeId&&(d.solutionSkills||[]).length?'분류·기술 있음':'TYPE·SKILL 검토 중'}</div>
    <img src="${escapeHtml(problemDraftCropSrc(d))}" alt="문항 원본" loading="lazy" style="display:block;max-width:min(100%,360px);max-height:280px;object-fit:contain;margin:8px 0;">
    <button class="btn sm outline" data-draft="${escapeHtml(d.id)}" onclick="printReviewedProblem(this.dataset.draft)">문항 이미지 인쇄</button></article>`;
}
async function printReviewedProblem(id){
  const d=problemStore.items.find(p=>p.id===id);
  if(session?.mode!=='director'||problemStore.tab!=='reviewed'||!problemDraftUsable(d)) return;
  const print=window.open('','_blank');
  if(!print){alert('인쇄 화면을 열 수 있도록 팝업을 허용해 주세요.');return;}
  print.opener=null;
  print.document.write(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>원장 검토 문항</title><style>body{font:16px system-ui;margin:24px}img{display:block;max-width:100%;max-height:245mm;object-fit:contain;margin-top:12px}@media print{button{display:none}}</style><button disabled onclick="window.print()">인쇄</button><h1>원장 검토 문항</h1><p>${escapeHtml(d.sourceName)} · ${escapeHtml(d.page)}쪽 · ${escapeHtml(d.problemNo)}번</p><p role="status">문항 이미지를 불러오는 중…</p><img alt="문항 원본"></html>`);
  print.document.close();
  const src=problemDraftCropSrc(d), image=print.document.querySelector('img'), status=print.document.querySelector('[role="status"]');
  try{
    const response=await fetch(src);
    if(!response.ok) throw new Error('문항 이미지를 불러오지 못했습니다.');
    const blob=await response.blob();
    image.src=await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);
    });
  }catch(e){image.src=src;}
  try{
    await image.decode();
    status.remove();print.document.querySelector('button').disabled=false;
  }catch(e){status.textContent='문항 이미지를 불러오지 못했습니다. 인쇄 창을 닫고 다시 시도하세요.';}
}
