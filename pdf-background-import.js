/* PDF upload preparation stays in the browser. After the server accepts the job,
 * scheduled processing and R2 checkpoints are independent of this page. */
const pdfBackgroundState={jobs:[],loading:false,uploading:false,importing:new Set(),message:'',schedulerReady:null,archiveOnly:null,error:'',cursor:null};
function pdfBackgroundMessage(message){pdfBackgroundState.message=message;const el=document.getElementById('problemPdfAutoStatus');if(el)el.textContent=message;}
async function pdfBackgroundApi(path='',options={}){
  const token=await photoApiToken();
  const res=await fetch(PHOTO_API_BASE.replace(/\/$/,'')+'/pdf-imports'+path,{...options,headers:{Authorization:'Bearer '+token,'X-MNM-Role':session?.mode||'user',...options.headers}});
  if(options.binary){if(!res.ok)throw new Error('보관된 PDF 원본을 불러오지 못했습니다.');return res.blob();}
  const result=await readMnmJsonResponse(res);if(!res.ok||!result.ok)throw new Error(result.error||'서버 작업 요청 실패');return result;
}
const pdfBackgroundPost=(path,body)=>pdfBackgroundApi(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
const pdfAuditExports=new Map();
function renderPdfAuditExport(id){
  const state=pdfAuditExports.get(id);
  if(!state)return '';
  if(state.status==='loading')return '<div role="status">검증자료 준비 중 · '+state.loaded+'쪽 확인 / '+state.total+'쪽</div>';
  if(state.status==='error')return '<div role="alert" style="color:#b5473d;">검증자료 준비 실패 · '+escapeHtml(state.error)+' · 검증자료 저장을 눌러 다시 시도해주세요.</div>';
  return '<div role="status" style="padding:10px;background:#edf7ed;"><b>검증자료 준비 완료</b> · 아래 버튼을 눌러 파일을 내려받으세요.<br><a class="btn gold" href="'+state.url+'" download="'+state.fileName+'">JSON 파일 내려받기</a><button class="btn outline" onclick="showPdfAuditText(\''+id+'\')">다운로드가 안 되면 내용 보기</button><div id="pdfAuditText_'+id+'"></div></div>';
}
function showPdfAuditText(id){
  const state=pdfAuditExports.get(id),el=document.getElementById('pdfAuditText_'+id);
  if(!state||state.status!=='ready'||!el)return;
  el.innerHTML='<p>아래 내용을 전체 선택해 복사할 수 있습니다. 파일 저장이 되면 이 방법은 필요 없습니다.</p><textarea readonly rows="8" style="width:100%;"></textarea>';
  el.querySelector('textarea').value=state.text;
}
function renderPdfBackgroundJobs(textbookId=''){
  const archiveOnly=textbookId&&pdfBackgroundState.archiveOnly!==false;
  const labels={stored:'원본 보관 · 분리 대기',uploading:'업로드 미완료',queued:'업로드 완료 · 서버 대기',processing:'서버에서 처리 중',ready:'분할 완료 · 초안 반영 중',imported:'공작소 초안에 반영 완료',error:'일부 페이지 확인 필요',archived:'원장 전용 PDF 보관 완료'};
  const rows=pdfBackgroundState.jobs.filter(j=>!textbookId||j.textbookId===textbookId||textbookSources(textbookId).some(row=>row.backgroundJobId===j.id)).map(j=>`<div style="padding:10px 0;border-top:1px solid #e4dfd3"><b>${escapeHtml(j.fileName)}</b><div>${labels[j.status]||escapeHtml(j.status)}${['answers','teacher'].includes(j.assetKind)?(j.sourceUploaded?' · 원본 보관됨':' · 원본 전송 대기'):j.pageCount===null?' · 페이지 확인 대기':` · 업로드 ${j.uploadedPages.length}/${j.pageCount}쪽 · 처리 ${j.donePages.length}/${j.pageCount}쪽${j.status==='processing'&&j.currentPage?` (${j.currentPage}쪽 작업 중)`:''} · ${j.problemCount}문항`}${j.failedPages.length?` · 실패 ${j.failedPages.map(Number).join(', ')}쪽`:''}</div>${j.donePages.length?`<button class="btn outline" ${pdfAuditExports.get(j.id)?.status==='loading'?'disabled':''} onclick="exportPdfBackgroundAudit('${j.id}')">${pdfAuditExports.get(j.id)?.status==='loading'?'검증자료 준비 중…':'검증자료 저장'}</button>${renderPdfAuditExport(j.id)}`:''}${j.error?`<div style="color:#b5473d">${escapeHtml(j.error)}</div>`:''}${j.status==='uploading'?`<button class="btn outline" onclick="resumePdfBackgroundUpload('${j.id}')" ${!j.sourceUploaded||pdfBackgroundState.uploading?'disabled':''}>업로드 이어하기</button><small> 원본 전송이 중단됐다면 같은 PDF를 다시 선택하세요. 이미 보낸 부분은 이어 올립니다.</small>`:''}${j.status==='stored'&&j.pageCount!==null&&!archiveOnly&&!(j.textbookId&&pdfBackgroundState.archiveOnly!==false)?`<button class="btn outline" onclick="resumePdfBackgroundUpload('${j.id}')" ${pdfBackgroundState.uploading?'disabled':''}>문항 분리 시작</button>`:''}${j.status==='error'&&!archiveOnly?`<button class="btn outline" onclick="retryPdfBackgroundJob('${j.id}')">실패한 쪽만 AI 없이 다시 분리</button>`:''}${j.status==='ready'?`<button class="btn outline" onclick="importPdfBackgroundResult('${j.id}').catch(pdfBackgroundShowError)">완료 결과 다시 반영</button>`:''}</div>`).join('');
  return `<div style="padding:12px;border:1px solid #e4dfd3;border-radius:10px;margin-top:12px;font-size:12px;line-height:1.8"><b>PDF 서버 작업</b> <button class="btn outline" onclick="refreshPdfBackgroundJobs(true)">진행 확인</button>${archiveOnly?'<div>PDF 원본 보관 모드</div>':'<div>‘업로드 완료’ 이후에는 화면을 닫아도 분할 작업이 계속됩니다. 다시 접속하면 완료 결과가 공작소 초안으로 반영됩니다.</div>'}${pdfBackgroundState.schedulerReady===false?'<div style="color:#b5473d">서버 예약 실행이 준비되지 않았습니다. 작업은 보관되며 서버 설정 확인이 필요합니다.</div>':''}${pdfBackgroundState.error?`<div style="color:#b5473d">${escapeHtml(pdfBackgroundState.error)}</div>`:''}${rows||'<div>등록된 서버 작업이 없습니다. 진행 확인을 눌러주세요.</div>'}${pdfBackgroundState.cursor?'<button class="btn outline" onclick="refreshPdfBackgroundJobs(true,true)">이전 작업 더 보기</button>':''}</div>`;
}
function paintPdfBackgroundJobs(){const el=document.getElementById('pdfBackgroundJobs');if(el)el.innerHTML=renderPdfBackgroundJobs(el.dataset.textbookId||'');}
function pdfBackgroundShowError(e){pdfBackgroundState.error=e?.message||String(e);pdfBackgroundMessage('확인 필요 · '+pdfBackgroundState.error);paintPdfBackgroundJobs();}
async function refreshPdfBackgroundJobs(manual=false,more=false){
  if(pdfBackgroundState.loading||session?.mode!=='director')return;
  pdfBackgroundState.loading=true;
  try{
    const data=await pdfBackgroundApi(more&&pdfBackgroundState.cursor?'?cursor='+encodeURIComponent(pdfBackgroundState.cursor):'');
    const jobs=new Map((more?[...pdfBackgroundState.jobs,...data.jobs]:data.jobs).map(job=>[job.id,job]));
    const bookId=document.getElementById('pdfBackgroundJobs')?.dataset.textbookId;
    if(bookId){
      const linked=textbookSources(bookId).filter(row=>row.backgroundJobId&&!jobs.has(row.backgroundJobId)&&!['complete','archived'].includes(row.backgroundImportState));
      const loaded=await Promise.allSettled(linked.map(row=>pdfBackgroundApi('/'+encodeURIComponent(row.backgroundJobId))));
      for(const result of loaded)if(result.status==='fulfilled')jobs.set(result.value.job.id,result.value.job);
    }
    pdfBackgroundState.jobs=[...jobs.values()];pdfBackgroundState.cursor=data.cursor;pdfBackgroundState.schedulerReady=data.schedulerReady;pdfBackgroundState.error='';
    const archiveModeChanged=pdfBackgroundState.archiveOnly!==!!data.textbookArchiveOnly;
    pdfBackgroundState.archiveOnly=!!data.textbookArchiveOnly;
    paintPdfBackgroundJobs();
    const shelfFiles=document.getElementById('textbookShelfFiles');
    if(archiveModeChanged&&shelfFiles)shelfFiles.innerHTML=renderTextbookFiles(textbookSelected());
    const localTeacherReview=document.querySelector('[data-local-teacher-review]');
    if(localTeacherReview)localTeacherReview.hidden=pdfBackgroundState.archiveOnly;
    const failures=[];
    for(const job of pdfBackgroundState.jobs){
      try{
        if(job.status==='ready')await importPdfBackgroundResult(job.id);
        if(['archived','stored'].includes(job.status)&&job.textbookId)await persistTextbookPdfSource(job);
      }catch(error){failures.push(job.fileName+' · '+problemErrorText(error));}
    }
    if(failures.length)pdfBackgroundShowError(new Error(failures.join(' / ')));
  }catch(e){if(manual||pdfBackgroundState.jobs.length)pdfBackgroundShowError(e);}
  finally{pdfBackgroundState.loading=false;}
}
async function pdfBackgroundPagePng(page,{maxDimension=1800,mime='image/png'}={}){
  const base=page.getViewport({scale:1}),scale=Math.min(2,maxDimension/Math.max(base.width,base.height)),vp=page.getViewport({scale});
  const canvas=document.createElement('canvas');canvas.width=Math.ceil(vp.width);canvas.height=Math.ceil(vp.height);
  const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  await page.render({canvasContext:ctx,viewport:vp}).promise;
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('페이지 변환 실패')),mime,.82));
  const result={blob,width:canvas.width,height:canvas.height};canvas.width=canvas.height=0;return result;
}
const PDF_BROWSER_MAX_BYTES=512*1024*1024;
const PDF_BROWSER_PART_BYTES=8*1024*1024;
async function pdfSourceFingerprint(file){
  if(file.size<=PDF_BROWSER_PART_BYTES)return sha256BlobHex(file);
  const hashes=[];
  for(let off=0;off<file.size;off+=PDF_BROWSER_PART_BYTES){
    pdfBackgroundMessage(`큰 PDF 확인 중 · ${Math.min(off+PDF_BROWSER_PART_BYTES,file.size)/1024/1024|0}/${Math.ceil(file.size/1024/1024)}MB`);
    hashes.push(await sha256BlobHex(file.slice(off,off+PDF_BROWSER_PART_BYTES)));
  }
  return sha256BlobHex(new Blob([`mnm-pdf-parts-v1:${file.size}:`,hashes.join(':')]));
}
async function uploadPdfOriginalParts(file,id){
  let {job}=await pdfBackgroundPost('/'+id+'/source-init',{size:file.size});
  if(job.sourceUploaded)return;
  const uploaded=new Set(job.sourceParts||[]),count=Math.ceil(file.size/PDF_BROWSER_PART_BYTES);
  for(let n=1;n<=count;n++){
    if(uploaded.has(n))continue;
    const off=(n-1)*PDF_BROWSER_PART_BYTES,blob=file.slice(off,Math.min(off+PDF_BROWSER_PART_BYTES,file.size));
    pdfBackgroundMessage(`PDF 원본 전송 ${n}/${count} · ${Math.floor(off/1024/1024)}/${Math.ceil(file.size/1024/1024)}MB · 업로드 완료 전에는 화면을 유지해주세요.`);
    for(let attempt=0;attempt<2;attempt++){
      try{await pdfBackgroundApi('/'+id+'/source-part/'+n,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:blob});break;}
      catch(e){if(attempt)throw e;const resumed=await pdfBackgroundPost('/'+id+'/source-init',{size:file.size});if(resumed.job.sourceUploaded)return;if(resumed.job.sourceParts.includes(n))break;}
    }
  }
  await pdfBackgroundPost('/'+id+'/source-complete');
}
async function backgroundIngestProblemPdfFiles(input,options={}){
  const files=Array.from(input?.files||[]);if(!files.length)return;input.value='';
  if(files.length>1&&files.some(f=>problemPdfPairedRole(f.name))){
    const pair=problemPdfFindStudentTeacherPair(files);
    if(!pair)throw new Error('학생용·교사용 PDF 이름을 한 쌍으로 확인할 수 없습니다. 같은 교재·단원 이름 뒤에 학생용/교사용을 붙여주세요.');
    pdfBackgroundMessage('업로드 준비 · 교사용 정답표 확인 중…');
    const answerMap=await problemPdfExtractAnswerMapFromFile(pair.teacher);
    if(!answerMap.size)throw new Error('교사용 PDF에서 연결 가능한 정답표를 찾지 못했습니다. 파일을 확인해주세요.');
    await backgroundIngestProblemPdf(pair.student,{...options,answerMap,answerSourceFile:pair.teacher.name});return;
  }
  if(files.some(file=>problemPdfPairedRole(file.name)==='teacher'))throw new Error('교사용 PDF 단독 등록은 교재 서재의 교사용 PDF 등록을 이용해주세요.');
  for(const file of files)await backgroundIngestProblemPdf(file,options);
}
async function openBackgroundPdf(blob){
  const pdfjs=await loadMnmPdfJs();
  return pdfjs.getDocument({data:new Uint8Array(await blob.arrayBuffer()),cMapUrl:PROBLEM_PDF_CMAP_URL,cMapPacked:true}).promise;
}
async function openStoredBackgroundPdf(id){
  return openBackgroundPdf(await pdfBackgroundApi('/'+id+'/source',{binary:true}));
}
function textbookPdfHasAnswers(plans){
  return plans.some(plan=>{
    if(plan.isAnswerPage)return true;
    const lines=problemPdfAnswerTextLines(plan.items.map(item=>({text:item.str,x:item.transform?.[4],y:item.transform?.[5],w:item.width,h:item.height})));
    return lines.slice(0,8).some(line=>/(?:^|[|·\s])교사\s*용(?:$|[|·\s])/.test(line))||
      lines.filter(line=>/^[→⇒]\s*정답\s*[^가-힣\s]/.test(line)).length>=2;
  });
}
function textbookBuildSectionedRegions(plans){
  const sections=[{part:null,plans:[]}],seen=new Set();
  for(const plan of plans){
    const headings=textbookPartHeads(plan).filter(head=>head.y>plan.height*.73);
    if(headings.length===1){
      const part=headings[0].part;
      if(sections.at(-1).part!==part){
        if(seen.has(part))return null;
        seen.add(part);sections.push({part,plans:[]});
      }
    }
    sections.at(-1).plans.push(plan);
  }
  if(seen.size<2)return null;
  const regions=sections.flatMap(section=>{
    const built=problemPdfBuildRegions(section.plans);
    if(built.meta.quality<.65)return [];
    return built.regions.map(region=>({...region,...(section.part?{numberingSection:`PART ${section.part}`}:{})}));
  });
  return regions.length?{regions,useText:true}:null;
}
async function stageBackgroundPdfPages(pdf,job,retry=false){
  if(pdf.numPages!==job.pageCount)throw new Error('보관 원본과 작업의 페이지 수가 다릅니다.');
  const uploaded=new Set(job.uploadedPages);
  const targets=retry?new Set(job.failedPages):new Set(Array.from({length:pdf.numPages},(_,i)=>i+1).filter(n=>!uploaded.has(n)));
  if(!targets.size)return;
  const {plans,pages}=await problemPdfPlanDocument(pdf,(n,total)=>pdfBackgroundMessage('분리 준비 '+n+'/'+total+'쪽'));
  const textbook=job.textbookId&&job.assetKind==='problems';
  if(textbook&&textbookPdfHasAnswers(plans))throw new Error('문제 PDF에서 정답표 또는 교사용 표시가 확인됐습니다. 원본은 보관되었으니 학생용 PDF를 확인해주세요.');
  const sectioned=textbook?textbookBuildSectionedRegions(plans):null;
  if(sectioned)await problemPdfTrimTrailingRegions(pages,plans,sectioned.regions.filter(region=>targets.has(region.page)));
  const {regions,useText}=sectioned||await problemPdfSplitByText(pages,plans,targets);
  let sent=0;
  for(const n of targets){
    pdfBackgroundMessage('분리 자료 전송 '+(++sent)+'/'+targets.size+' · PDF '+n+'쪽');
    const plan=plans[n-1],image=await pdfBackgroundPagePng(pages[n]);
    const pageRegions=useText?regions.filter(r=>r.page===n).map(r=>({problemNo:r.problemNo,printedProblemNo:r.printedProblemNo||'',...problemPdfSourceLabelData(r),numberingSection:r.numberingSection||'',left:r.x0/plan.width,top:r.y0/plan.height,right:r.x1/plan.width,bottom:r.y1/plan.height,rawText:problemPdfRegionText(plan.items,r,plan.height),representative:!!r.representative,idSource:r.idSource||'printed-number',typeNo:r.typeNo||'',reviewReason:r.reviewReason||''})):[];
    const form=new FormData();form.append('file',image.blob,'page-'+n+'.png');form.append('meta',JSON.stringify({width:image.width,height:image.height,answerPage:plan.isAnswerPage,regions:pageRegions}));
    await pdfBackgroundApi('/'+job.id+(retry?'/retry-pages/':'/pages/')+n,{method:'POST',body:form});
  }
}
async function backgroundIngestProblemPdf(file,options={}){
  if(pdfBackgroundState.uploading)throw new Error('다른 PDF 업로드가 진행 중입니다.');
  pdfBackgroundState.uploading=true;pdfBackgroundState.error='';let pdf;
  try{
    if(file.size>PDF_BROWSER_MAX_BYTES)throw new Error('현재 PDF 한 파일당 지원 용량은 512MB입니다. 파일을 처리하지 않았습니다.');
    const health=await fetch(PHOTO_API_BASE.replace(/\/$/,'')+'/health',{cache:'no-store'}).then(r=>r.json());
    if(!health.pdfBackgroundSupported||!health.pdfMultipartSupported)throw new Error('PDF 백그라운드 업로드 서버 업데이트가 필요합니다.');
    const textbookId=options.textbookId||'',assetKind=textbookId?(options.assetKind||'problems'):'';
    if(textbookId&&(!health.textbookArchiveSupported||!health.textbookSeparatedRolesSupported))throw new Error('문제와 정답을 구분해 보관하는 교재 서재 서버가 필요합니다. PDF는 전송되지 않았습니다.');
    if(assetKind==='teacher'&&!health.textbookTeacherSupported)throw new Error('교사용 PDF 보관을 지원하는 서버가 필요합니다. PDF는 전송되지 않았습니다.');
    const archiveFirst=!!textbookId&&health.textbookDeferredPageCount===true;
    pdfBackgroundMessage('원본 확인 중…');
    const fileHash=options.fileHash||await pdfSourceFingerprint(file);
    if(!archiveFirst)pdf=await openBackgroundPdf(file);
    const sourceMeta={...problemPdfSourceMeta(file.name),...options.sourceMeta};
    const answerMap=textbookId?new Map():options.answerMap instanceof Map?options.answerMap:await problemPdfExtractAnswerCandidates(pdf);
    let {job}=await pdfBackgroundPost('',{fileHash,fileName:file.name,pageCount:pdf?.numPages??null,sourceMeta,answerMap:[...answerMap],localOnly:true,...(textbookId?{textbookId,assetKind,verifyOriginal:true}:{})});
    if(textbookId&&!archiveFirst)await persistTextbookPdfSource(job,sourceMeta);
    if(job.status==='uploading'){
      if(!job.sourceUploaded)await uploadPdfOriginalParts(file,job.id);
      if(textbookId){
        ({job}=await pdfBackgroundPost('/'+job.id+'/archive-original'));
      }else{
        await stageBackgroundPdfPages(pdf,job);
        ({job}=await pdfBackgroundPost('/'+job.id+'/start'));
      }
    }
    if(textbookId)await persistTextbookPdfSource(job,sourceMeta);
    if(job.sourceUploaded&&job.pageCount===null){
      try{
        pdf=await openBackgroundPdf(file);
        ({job}=await pdfBackgroundPost('/'+job.id+'/source-pages',{pageCount:pdf.numPages}));
        await persistTextbookPdfSource(job,sourceMeta);
      }catch(error){
        await refreshPdfBackgroundJobs(true);
        pdfBackgroundMessage('원본 보관 완료 · 페이지 정보 확인 필요 · '+problemErrorText(error));
        return job;
      }
    }
    if(job.sourceUploaded&&assetKind==='problems'){
      try{pdf??=await openBackgroundPdf(file);await setTextbookCoverFromPdf(textbookId,pdf);}
      catch(error){console.warn('PDF cover',error);}
    }
    pdfBackgroundMessage(textbookId?'원본 보관 완료 · 교재 서재에서 다음 작업을 선택하세요.':'PDF 접수 완료 · 서버 작업에서 처리 상태를 확인하세요.');
    await refreshPdfBackgroundJobs(true);
    return job;
  }catch(e){pdfBackgroundShowError(e);await refreshPdfBackgroundJobs();throw e;}
  finally{pdfBackgroundState.uploading=false;if(pdf)await pdf.destroy().catch(()=>{});paintPdfBackgroundJobs();}
}
async function resumePdfBackgroundUpload(id){
  if(pdfBackgroundState.uploading)return;
  pdfBackgroundState.uploading=true;let pdf;
  try{
    let {job}=await pdfBackgroundApi('/'+id);
    if(!job.sourceUploaded||!['uploading','stored'].includes(job.status))return;
    if(job.textbookId&&job.status==='stored'&&(pdfBackgroundState.archiveOnly!==false||job.pageCount===null))return;
    if(job.textbookId&&job.status==='uploading'){
      ({job}=await pdfBackgroundPost('/'+id+'/archive-original'));
      await persistTextbookPdfSource(job);
    }else{
      pdf=await openStoredBackgroundPdf(id);
      await stageBackgroundPdfPages(pdf,job);
      await pdfBackgroundPost('/'+id+'/start');
      pdfBackgroundMessage('분리 작업 접수 완료 · 이제 화면을 닫아도 됩니다.');
    }
    await refreshPdfBackgroundJobs(true);
  }catch(e){pdfBackgroundShowError(e);}
  finally{pdfBackgroundState.uploading=false;if(pdf)await pdf.destroy().catch(()=>{});paintPdfBackgroundJobs();}
}
async function retryTextbookPdfPageCount(id){
  if(pdfBackgroundState.uploading)return;
  pdfBackgroundState.uploading=true;let pdf;
  try{
    let {job}=await pdfBackgroundApi('/'+id);
    const info=await pdfBackgroundApi('/'+id+'/resume');
    if(job.pageCount===null){
      pdf=await openStoredBackgroundPdf(id);
      ({job}=await pdfBackgroundPost('/'+id+'/source-pages',{pageCount:pdf.numPages}));
    }
    await persistTextbookPdfSource(job,info.sourceMeta);
    await refreshPdfBackgroundJobs(true);
    pdfBackgroundMessage('보관된 원본에서 페이지 정보를 확인했습니다.');
  }catch(error){pdfBackgroundShowError(new Error('원본 보관 완료 · 페이지 정보 확인 필요 · '+problemErrorText(error)));}
  finally{pdfBackgroundState.uploading=false;if(pdf)await pdf.destroy().catch(()=>{});paintPdfBackgroundJobs();}
}
async function retryPdfBackgroundJob(id){
  if(pdfBackgroundState.uploading)return;
  pdfBackgroundState.uploading=true;let pdf;
  try{
    const [{job},original]=await Promise.all([pdfBackgroundApi('/'+id),pdfBackgroundApi('/'+id+'/original-status')]);
    if(job.status!=='error'||(job.textbookId&&pdfBackgroundState.archiveOnly!==false))return;
    if(!original.stored)throw new Error('보관 원본을 확인하지 못했습니다. 완료된 문항을 보존하고 원본을 확인해주세요.');
    pdf=await openStoredBackgroundPdf(id);
    await stageBackgroundPdfPages(pdf,job,true);
    await pdfBackgroundPost('/'+id+'/retry',{localOnly:true});
    await refreshPdfBackgroundJobs(true);
  }catch(e){pdfBackgroundShowError(e);}
  finally{pdfBackgroundState.uploading=false;if(pdf)await pdf.destroy().catch(()=>{});paintPdfBackgroundJobs();}
}
async function importPdfBackgroundResult(id,includePartial=false){
  if(pdfBackgroundState.importing.has(id))return;pdfBackgroundState.importing.add(id);
  try{
    const resultPath='/'+id+'/result',query=includePartial?'partial=1':'';
    let data=await pdfBackgroundApi(resultPath+(query?'?'+query:''));
    const partial=!!data.partial,sourceId='pdfjob_'+id,srcRef=fsdb.collection('problemSources').doc(sourceId),now=new Date().toISOString(),answers=new Map(partial?[]:data.answerMap||[]),meta=data.sourceMeta||{};
    const source={title:data.job.fileName.replace(/\.pdf$/i,''),fileName:data.job.fileName,fileHash:data.job.fileHash||'',sourceType:'pdf',pageCount:data.job.pageCount,problemCount:data.job.problemCount,unsegmentedPages:data.job.unsegmentedPages||[],...meta,ingestMethod:'server-background-v1',backgroundJobId:id,backgroundImportState:'writing',createdAt:now,...(data.job.textbookId?{textbookId:data.job.textbookId,assetKind:'problems'}:{})};
    // Count repeated printed numbers across the entire PDF before suggesting answers.
    const problems=[...data.problems];
    while(data.nextPage){
      data=await pdfBackgroundApi(resultPath+'?'+(query?query+'&':'')+'from='+data.nextPage);
      if(!!data.partial!==partial)throw new Error('서버 작업 상태가 바뀌었습니다. 진행을 다시 확인해주세요.');
      problems.push(...data.problems);
    }
    const answerCounts=problemPdfAnswerKeyCounts(problems);
    source.unmatchedAnswerKeys=[...answers.keys()].filter(key=>answerCounts.get(key)!==1).slice(0,100);
    await fsdb.runTransaction(async tx=>{const snap=await tx.get(srcRef);if(!snap.exists)tx.set(srcRef,source);});
    // Deterministic IDs and read-before-create preserve existing review edits on refresh/crash.
    for(let offset=0;offset<problems.length;offset+=40){
      const rows=problems.slice(offset,offset+40);
      await fsdb.runTransaction(async tx=>{
        const refs=rows.map(p=>fsdb.collection('problemDrafts').doc(`${sourceId}_${p.page}_${p.ordinal}`));
        const snapshots=await Promise.all(refs.map(ref=>tx.get(ref)));
        for(let i=0;i<rows.length;i++){
          if(snapshots[i].exists)continue;const p=rows[i];
          const basis=problemPdfRegionAnswerKey(p), repeated=answerCounts.get(basis)>1;
          const answer=basis&&!repeated?answers.get(basis):null;
          let draft={...p,...meta,sourceId,sourceName:source.title,backgroundJobId:id,...(source.textbookId?{textbookId:source.textbookId,imageSourceVerified:false}:{}),rawTextDecoded:true,type:problemPdfInferType(p.rawText,answer),status:'review',createdAt:now,workshopClassificationRequired:true,pastExam:meta.materialKind==='exam',isPastExam:meta.materialKind==='exam',answer:answer?.answer||'',answerConfidence:answer?.confidence||0,answerMethod:answer?.method||'needs-review',answerSourcePage:answer?.answerPage||null,answerLinkBasis:answer?.basis||'',answerSourceFile:answer?(answer.sourceFile||source.fileName):'',reviewReason:p.reviewReason||(repeated?'printed-number-duplicate':p.representative&&!basis?'type-number-missing':'')};
          draft=mergeProblemRuleAnalysis(draft);draft.confidence=problemDraftConfidence(draft);draft.status=problemDraftStatus(draft);tx.set(refs[i],draft);
        }
      });
    }
    const patch={backgroundImportState:partial?'partial':'complete',backgroundImportedAt:now,problemCount:source.problemCount,unsegmentedPages:source.unsegmentedPages,unmatchedAnswerKeys:source.unmatchedAnswerKeys};
    if(partial){
      await fsdb.runTransaction(async tx=>{
        const current=await tx.get(srcRef);
        if(current.data()?.backgroundImportState!=='complete')tx.set(srcRef,patch,{merge:true});
      });
    }else{
      await srcRef.set(patch,{merge:true});
      await pdfBackgroundPost('/'+id+'/imported');
      const job=pdfBackgroundState.jobs.find(j=>j.id===id);if(job)job.status='imported';
    }
    pdfBackgroundMessage(`${data.job.fileName} · ${data.job.problemCount}문항을 공작소 검토 초안에 반영했습니다.`);paintPdfBackgroundJobs();
    problemStore.ingest.loaded=false;if(!source.textbookId||currentView==='problemWorkshop')await loadProblemIngestQueue();
    if(typeof refreshTextbookShelfSources==='function')await refreshTextbookShelfSources();
  }finally{pdfBackgroundState.importing.delete(id);}
}
window.addEventListener('beforeunload',e=>{if(pdfBackgroundState.uploading){e.preventDefault();e.returnValue='';}});
setInterval(()=>{if(document.visibilityState==='visible'&&document.getElementById('pdfBackgroundJobs'))refreshPdfBackgroundJobs();},10000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&document.getElementById('pdfBackgroundJobs'))refreshPdfBackgroundJobs();});

async function pdfAuditRequest(path){
  const controller=new AbortController();let timer;
  try{
    return await Promise.race([pdfBackgroundApi(path,{signal:controller.signal}),new Promise((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(new Error('서버 응답이 30초 안에 도착하지 않았습니다. 잠시 후 다시 시도해주세요.'));},30000);
    })]);
  }finally{clearTimeout(timer);}
}
function summarizePdfAuditMeasurements(pages){
  const measured=pages.filter(page=>page.measurements?.length);
  const attempts=measured.flatMap(page=>page.measurements);
  const calls=attempts.flatMap(attempt=>attempt.aiCalls);
  const priced=calls.filter(call=>call.estimatedModelUsd!==null);
  return {
    measuredPages:measured.length, totalPages:pages.length, recordedAttempts:attempts.length,
    recordedWorkerMs:attempts.reduce((sum,attempt)=>sum+attempt.elapsedMs,0),
    observedAiCalls:calls.length, models:[...new Set(calls.map(call=>call.model))], callsWithoutCompleteUsage:calls.length-priced.length,
    knownInputTokens:calls.reduce((sum,call)=>sum+(call.inputTokens??0),0),
    knownOutputTokens:calls.reduce((sum,call)=>sum+(call.outputTokens??0),0),
    estimatedModelUsdForKnownUsage:Number(priced.reduce((sum,call)=>sum+call.estimatedModelUsd,0).toFixed(9))
  };
}
async function exportPdfBackgroundAudit(id){
  if(pdfAuditExports.get(id)?.status==='loading')return;
  const previous=pdfAuditExports.get(id);if(previous?.url)URL.revokeObjectURL(previous.url);
  const state={status:'loading',loaded:0,total:pdfBackgroundState.jobs.find(j=>j.id===id)?.pageCount||0};
  pdfAuditExports.set(id,state);paintPdfBackgroundJobs();
  pdfBackgroundMessage('검증자료 준비를 시작했습니다. 완료되면 JSON 파일 내려받기 버튼이 나타납니다.');
  try{
    const pages=[],visited=new Set();let data=await pdfAuditRequest('/'+id+'/audit'),report;
    while(true){
      if(data.schema!=='mnm-pdf-audit-v1'||!Array.isArray(data.pages))throw new Error('검증자료 응답 형식이 다릅니다. 서버 업데이트를 확인해주세요.');
      if(!report)report={schema:data.schema,exportedAt:new Date().toISOString(),job:data.job,sourceMeta:data.sourceMeta,answerMap:data.answerMap,accuracyVerified:false,costMeasured:false,mediaBase:PHOTO_API_BASE,pages};
      for(const page of data.pages){if(visited.has(page.page))throw new Error('검증자료 페이지가 반복됐습니다.');visited.add(page.page);pages.push(page);}
      state.loaded=pages.length;state.total=report.job.pageCount;paintPdfBackgroundJobs();
      if(!data.nextPage)break;
      if(!Number.isInteger(data.nextPage)||data.nextPage<1||data.nextPage>report.job.pageCount||visited.has(data.nextPage))throw new Error('검증자료 페이지 순서 오류');
      data=await pdfAuditRequest('/'+id+'/audit?from='+data.nextPage);
    }
    if(pages.length!==report.job.pageCount)throw new Error('검증자료 일부 페이지가 누락됐습니다. 다시 시도해주세요.');
    report.processing=summarizePdfAuditMeasurements(pages);
    state.text=JSON.stringify(report,null,2);state.url=URL.createObjectURL(new Blob([state.text],{type:'application/json'}));
    state.fileName='Mnm-PDF-검증-'+id.slice(0,12)+'.json';state.status='ready';
    pdfBackgroundMessage('검증자료 준비 완료 · JSON 파일 내려받기를 눌러주세요. 아직 기기에 저장된 것은 아닙니다.');
  }catch(e){
    state.status='error';state.error=e?.message||String(e);
    pdfBackgroundMessage('검증자료 준비 실패 · '+state.error);
  }finally{paintPdfBackgroundJobs();}
}
