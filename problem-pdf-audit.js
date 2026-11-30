const PROBLEM_PDF_REVIEW_ISSUES=[
  ['clipped','문항 잘림'],['figure','도형 누락'],['formula','수식 누락'],['title','유형 제목 혼입'],['duplicate','중복']
];

async function analyzeLocalProblemPdf(file,onPage){
  const start=performance.now();
  const pdfjs=await loadMnmPdfJs();
  const pdf=await pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),cMapUrl:PROBLEM_PDF_CMAP_URL,cMapPacked:true}).promise;
  try{
    const {pages,plans}=await problemPdfPlanDocument(pdf,onPage);
    const parsed=performance.now();
    const {regions,meta,useText}=await problemPdfSplitByText(pages,plans);
    const byPage=new Map(), labelCounts=new Map();
    if(useText) for(const region of regions){
      if(!byPage.has(region.page))byPage.set(region.page,[]);
      byPage.get(region.page).push(region);
      const labelPage=region.labelOrigin?.page||region.page;
      labelCounts.set(labelPage,(labelCounts.get(labelPage)||0)+1);
    }
    return {pdf,pages,plans,byPage,labelCounts,meta,useText,timingMs:{readAndPlan:Math.round(parsed-start),split:Math.round(performance.now()-parsed)}};
  }catch(error){await pdf.destroy();throw error;}
}

function openProblemPdfAudit(){
  if(session?.mode!=='director'||document.getElementById('problemPdfLocalAudit'))return;
  const dialog=document.createElement('dialog');
  dialog.id='problemPdfLocalAudit';
  dialog.setAttribute('aria-labelledby','problemPdfLocalAuditTitle');
  dialog.style.cssText='width:min(96vw,1120px);max-height:92vh;overflow:auto;margin:auto;padding:16px;border:1px solid var(--line);border-radius:12px;';
  dialog.innerHTML=`<div class="row between"><h3 id="problemPdfLocalAuditTitle">PDF 원본·분리 이미지 검수</h3><button class="btn outline" type="button" data-close>닫기</button></div>
    <p>PDF는 이 브라우저에서 처리합니다. 검수 결과는 JSON으로 저장할 수 있습니다.</p>
    <label>검수할 PDF <input type="file" accept="application/pdf,.pdf" data-file></label>
    <p role="status" data-status></p>
    <div data-results hidden>
      <div class="row" style="gap:10px;flex-wrap:wrap;align-items:center;">
        <label>PDF 쪽 <select data-page></select></label><label>분리 문항 <select data-region></select></label>
        <label>원본에서 센 문항 수 <input type="number" min="0" step="1" data-expected style="width:75px;"></label>
        <label>누락 문항 메모 <input data-missing style="width:140px;"></label>
        <button type="button" class="btn outline" data-export>검수 JSON 저장</button>
      </div>
      <p data-page-summary></p><p data-label-origin hidden></p>
      <button type="button" class="btn outline" data-auto-audit>전체 자동 검수</button>
      <div data-auto-report></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:14px;align-items:start;">
        <figure style="margin:0;min-width:0;"><figcaption><b>원본 PDF 쪽</b></figcaption><canvas data-original aria-label="원본 PDF 쪽과 분리 영역" style="display:block;max-width:100%;max-height:50vh;width:auto;height:auto;margin:auto;background:white;border:1px solid var(--line);"></canvas></figure>
        <div style="min-width:0;">
          <figure style="margin:0;"><figcaption><b>분리 이미지</b></figcaption><img data-crop alt="선택한 분리 문항" style="max-width:100%;max-height:50vh;height:auto;object-fit:contain;background:white;border:1px solid var(--line);"><p data-empty hidden>이 쪽에 분리된 이미지가 없습니다.</p></figure>
          <fieldset data-issues style="margin-top:10px;padding:10px;"><legend>선택한 문항의 발견 사항</legend>
            <div class="row" style="gap:10px;flex-wrap:wrap;">${PROBLEM_PDF_REVIEW_ISSUES.map(([key,label])=>`<label><input type="checkbox" value="${key}"> ${label}</label>`).join('')}</div>
            <label style="display:block;margin-top:5px;">검수 메모 <input data-note style="width:min(100%,360px);"></label>
            <button type="button" class="btn gold" data-record style="margin-top:7px;">선택 문항 검수 기록</button>
          </fieldset>
        </div>
      </div>
      <p role="status" data-summary></p>
    </div>`;
  document.body.appendChild(dialog);
  dialog.showModal();
  const get=selector=>dialog.querySelector(selector), fileInput=get('[data-file]'), pageSelect=get('[data-page]'), regionSelect=get('[data-region]');
  const status=get('[data-status]'), expectedInput=get('[data-expected]'), original=get('[data-original]'), crop=get('[data-crop]');
  const flags=[...dialog.querySelectorAll('[data-issues] input[type="checkbox"]')];
  const expected=new Map(), pageNotes=new Map(), reviews=new Map();
  let fileName='', analysis, bitmap, bitmapPage=0, cropUrl='', revision=0, autoReport=null;
  const pageNumber=()=>Number(pageSelect.value);
  const pageRegions=()=>analysis?.byPage.get(pageNumber())||[];
  const regionIndex=()=>regionSelect.value===''?-1:Number(regionSelect.value);
  const regionKey=(page,index)=>`${page}:${index}`;
  function clearCrop(){
    if(cropUrl)URL.revokeObjectURL(cropUrl);
    cropUrl='';crop.removeAttribute('src');crop.hidden=true;
  }
  function setOptions(select,labels){select.replaceChildren(...labels.map(([value,label])=>new Option(label,value)));}
  function showSummary(){
    const plan=analysis.plans[pageNumber()-1], count=analysis.labelCounts.get(pageNumber())||0, entered=expected.get(pageNumber());
    const method=plan.isAnswerPage?'정답표로 감지':!analysis.useText?'텍스트 신뢰도 미달로 AI 보조 후보':count?'텍스트 분리':'자동 분리 영역 없음';
    get('[data-page-summary]').textContent=`${method} · 자동 분리 ${count}문항${entered===undefined?'':` · 확인한 원본 ${entered}문항 · 자동−원본 ${count-entered}`}`;
    const passed=[...reviews.values()].filter(review=>review.issues.length===0).length;
    const detected=[...analysis.byPage.values()].reduce((sum,rows)=>sum+rows.length,0);
    get('[data-summary]').textContent=`전체 자동 분리 ${detected}문항 · 원본 문항 수 입력 ${expected.size}/${analysis.plans.length}쪽 · 이미지 검수 ${reviews.size}/${detected}문항 · 이상 없음 ${passed}문항`;
  }
  async function displayRegion(){
    if(!analysis||!bitmap||bitmapPage!==pageNumber())return;
    const ticket=++revision, n=pageNumber(), rows=pageRegions(), index=regionIndex(), region=rows[index];
    const page=analysis.pages[n], base=page.getViewport({scale:1});
    original.width=bitmap.width;original.height=bitmap.height;
    const ctx=original.getContext('2d');ctx.drawImage(bitmap,0,0);
    for(const [i,box] of rows.entries()){
      ctx.lineWidth=i===index?4:1.5;ctx.strokeStyle=i===index?'#087854':'#887146';
      ctx.strokeRect(box.x0*bitmap.width/base.width,box.y0*bitmap.height/base.height,(box.x1-box.x0)*bitmap.width/base.width,(box.y1-box.y0)*bitmap.height/base.height);
    }
    clearCrop();
    get('[data-empty]').hidden=!!region;get('[data-issues]').disabled=true;
    const provenance=get('[data-label-origin]');
    provenance.hidden=!region?.labelOrigin;
    provenance.textContent=region?.labelOrigin?`인쇄 번호 ${region.labelOrigin.printedLabel} · PDF ${region.labelOrigin.page}쪽 ${region.labelOrigin.column==='L'?'왼쪽':'오른쪽'} 단 · 본문 PDF ${n}쪽`:'';
    const prior=reviews.get(regionKey(n,index));
    flags.forEach(flag=>{flag.checked=prior?.issues.includes(flag.value)||false;});
    get('[data-note]').value=prior?.note||'';
    showSummary();
    if(!region)return;
    const blob=await problemPdfCropBlob(page,region);
    if(ticket!==revision||!dialog.open)return;
    cropUrl=URL.createObjectURL(blob);crop.src=cropUrl;crop.hidden=false;
    try{await crop.decode();}catch(error){if(ticket!==revision||!dialog.open)return;throw error;}
    if(ticket===revision&&dialog.open)get('[data-issues]').disabled=false;
  }
  async function displayPage(){
    const ticket=++revision, n=pageNumber(), page=analysis.pages[n], base=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:Math.min(1.5,1000/base.width)});
    const next=document.createElement('canvas');next.width=Math.ceil(viewport.width);next.height=Math.ceil(viewport.height);
    bitmap=null;clearCrop();get('[data-issues]').disabled=true;regionSelect.disabled=true;
    expectedInput.value=expected.get(n)??'';
    get('[data-missing]').value=pageNotes.get(n)||'';
    await page.render({canvasContext:next.getContext('2d'),viewport}).promise;
    if(ticket!==revision||!dialog.open)return;
    bitmap=next;bitmapPage=n;
    const rows=pageRegions();
    setOptions(regionSelect,rows.length?rows.map((box,i)=>[i,`${i+1}. ${/^\d+$/.test(box.originalPrintedLabel||'')?box.originalPrintedLabel:box.problemNo}`]):[['','분리 문항 없음']]);
    regionSelect.disabled=!rows.length;
    await displayRegion();
  }
  function showError(error){if(dialog.open)status.textContent=problemErrorText(error);}
  get('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{revision++;clearCrop();if(analysis)analysis.pdf.destroy().catch(()=>{});dialog.remove();},{once:true});
  fileInput.onchange=async()=>{
    const file=fileInput.files[0];if(!file)return;
    fileInput.disabled=true;get('[data-results]').hidden=true;status.textContent='PDF 읽는 중…';revision++;
    clearCrop();expected.clear();pageNotes.clear();reviews.clear();
    autoReport=null;get('[data-auto-report]').replaceChildren();
    try{
      if(analysis){await analysis.pdf.destroy();analysis=null;}
      if(file.size>PDF_BROWSER_MAX_BYTES)throw new Error('512MB 이하의 PDF를 선택하세요.');
      const result=await analyzeLocalProblemPdf(file,(n,total)=>{status.textContent=`PDF 페이지 분석 ${n}/${total}…`;});
      if(!dialog.open){await result.pdf.destroy();return;}
      analysis=result;fileName=file.name;
      const {readAndPlan,split}=result.timingMs;
      status.textContent=`${fileName} · 읽기·계획 ${readAndPlan}ms · 분리 ${split}ms · AI 호출 0건`;
      setOptions(pageSelect,result.plans.map(plan=>[plan.pageNo,`${plan.pageNo}쪽${plan.isAnswerPage?' · 정답표':''}`]));
      get('[data-results]').hidden=false;
      await displayPage();
    }catch(error){showError(error);}
    finally{fileInput.disabled=false;fileInput.value='';}
  };
  get('[data-auto-audit]').onclick=async()=>{
    if(!analysis)return;
    const button=get('[data-auto-audit]');button.disabled=fileInput.disabled=true;
    try{
      autoReport=await runPdfEvidenceAudit(analysis,{onPage:(n,total)=>{status.textContent=`원본 근거 검사 ${n}/${total}쪽…`;}});
      if(dialog.open){get('[data-auto-report]').innerHTML=renderPdfEvidenceFindings(autoReport);status.textContent='전체 자동 검수 완료';}
    }catch(error){showError(error);}
    finally{button.disabled=fileInput.disabled=false;}
  };
  pageSelect.onchange=()=>displayPage().catch(showError);
  regionSelect.onchange=()=>displayRegion().catch(showError);
  expectedInput.oninput=()=>{
    const value=expectedInput.valueAsNumber;
    if(Number.isInteger(value)&&value>=0)expected.set(pageNumber(),value);
    else expected.delete(pageNumber());
    showSummary();
  };
  get('[data-missing]').oninput=event=>pageNotes.set(pageNumber(),event.target.value.trim());
  get('[data-record]').onclick=()=>{
    const index=regionIndex();if(index<0||!pageRegions()[index])return;
    reviews.set(regionKey(pageNumber(),index),{issues:flags.filter(flag=>flag.checked).map(flag=>flag.value),note:get('[data-note]').value.trim()});
    showSummary();
  };
  get('[data-export]').onclick=()=>{
    const pages=analysis.plans.map(plan=>({
      page:plan.pageNo,isAnswerPage:plan.isAnswerPage,expectedCount:expected.get(plan.pageNo)??null,missingNote:pageNotes.get(plan.pageNo)||'',
      detectedLabelCount:analysis.labelCounts.get(plan.pageNo)||0,
      regions:(analysis.byPage.get(plan.pageNo)||[]).map((r,i)=>({number:r.problemNo,...problemPdfSourceLabelData(r),region:{x0:r.x0,y0:r.y0,x1:r.x1,y1:r.y1},review:reviews.get(regionKey(plan.pageNo,i))??null}))
    }));
    const detectedCount=pages.reduce((sum,page)=>sum+page.regions.length,0);
    const expectedCount=expected.size===pages.length?[...expected.values()].reduce((sum,value)=>sum+value,0):null;
    const report={fileName,mode:'local-pdfjs',method:analysis.meta.method,usedText:analysis.useText,timingMs:analysis.timingMs,
      counts:{detected:detectedCount,expected:expectedCount,reviewed:reviews.size,passed:[...reviews.values()].filter(review=>!review.issues.length).length},
      ai:{calls:0,model:null,inputTokens:0,outputTokens:0,costUsd:0},pages,...(autoReport?{autoAudit:autoReport}:{})};
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=fileName.replace(/\.pdf$/i,'')+'-검수.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
}
