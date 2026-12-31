'use strict';

const sharedTextbookAnswerLayouts=new Map();
const sharedAnswerRole=value=>{
  const name=String(value||'').replace(/\s+/g,'');
  const roles=['개념북','익힘북'].filter(role=>name.includes(role));
  return roles.length===1?roles[0]:'';
};

function clearSharedTextbookAnswers(){
  sharedTextbookAnswerLayouts.clear();
  document.getElementById('textbookSharedAnswer')?.close();
}

function isSharedAnswerOriginal(source){
  return Boolean(source?.textbookId&&source.backgroundJobId&&source.sourceUploaded&&
    ['answers','teacher'].includes(source.assetKind)&&/^[a-f0-9]{64}$/.test(source.fileHash||''));
}

async function inspectSharedAnswerPdf(pdf){
  if(pdf.numPages>600)throw new Error('통합 해설지의 PDF 범위는 600쪽까지 확인할 수 있습니다.');
  const headings=new Map();
  function addHeading(page,label){
    const role=sharedAnswerRole(label);
    if(!role||!Number.isInteger(page)||page<1||page>pdf.numPages)return;
    if(!headings.has(page))headings.set(page,new Set());
    headings.get(page).add(role);
  }
  async function inspectOutline(entries){
    for(const entry of entries){
      if(sharedAnswerRole(entry.title)&&entry.dest){
        try{
          const dest=typeof entry.dest==='string'?await pdf.getDestination(entry.dest):entry.dest;
          const index=Number.isInteger(dest?.[0])?dest[0]:await pdf.getPageIndex(dest[0]);
          addHeading(index+1,entry.title);
        }catch(_){/* An unusable PDF destination can be reviewed by page number. */}
      }
      if(entry.items?.length)await inspectOutline(entry.items);
    }
  }
  await inspectOutline(await pdf.getOutline().catch(()=>null)||[]);
  const pages=[];
  for(let number=1;number<=pdf.numPages;number++){
    const page=await pdf.getPage(number), text=await page.getTextContent();
    const items=text.items.filter(item=>item.str?.trim()).map(item=>({text:item.str.trim(),
      x:item.transform[4],y:item.transform[5],w:item.width,h:item.height}));
    const lines=problemPdfAnswerTextLines(items);
    // Only short heading lines are used as range hints. Page numbers printed in a contents list are ignored.
    for(const line of lines.slice(0,5)){
      const compact=line.replace(/\s+/g,'');
      if(/^(?:개념북|익힘북)(?:[·:–-]?(?:정답과해설|정답및해설|정답해설|빠른정답|정답표|정답|해설))?$/.test(compact))addHeading(number,line);
    }
    const isAnswer=problemPdfIsAnswerPageText(items.map(item=>item.text).join(' '),lines);
    const quick=isAnswer?problemPdfExtractQuickAnswerPairsFromItems(items,{checkConflicts:true}):new Map();
    const pairs=isAnswer?(quick.size?quick:problemPdfExtractAnswerPairsFromItems(items,{checkConflicts:true})):new Map();
    pages.push({number,pairs});
  }
  return {pages,headings:[...headings].sort(([a],[b])=>a-b).map(([page,roles])=>({page,roles:[...roles]}))};
}

function loadSharedAnswerLayout(hash,read){
  if(!sharedTextbookAnswerLayouts.has(hash)){
    const work=(async()=>{
      const pdf=await openBackgroundPdf(await read());
      try{return await inspectSharedAnswerPdf(pdf);}
      finally{await pdf.destroy().catch(()=>{});}
    })();
    sharedTextbookAnswerLayouts.set(hash,work);
    work.catch(()=>{if(sharedTextbookAnswerLayouts.get(hash)===work)sharedTextbookAnswerLayouts.delete(hash);});
    if(sharedTextbookAnswerLayouts.size>4)sharedTextbookAnswerLayouts.delete(sharedTextbookAnswerLayouts.keys().next().value);
  }
  return sharedTextbookAnswerLayouts.get(hash);
}

function sharedAnswerBindings(rows,books,layout){
  if(!rows.length||rows.length>20)throw new Error('연결할 해설 구간을 1~20개 선택해 주세요.');
  const bindings=rows.map(({bookId,section,start,end})=>{
    const book=books.find(item=>item.id===bookId);
    const first=Number(start), last=Number(end);
    const label=String(section||'').trim().slice(0,100);
    if(!book||!label||!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||last>layout.pages.length)
      throw new Error('각 교재 판본, 섹션명, PDF 시작·끝 쪽을 확인해 주세요.');
    const role=sharedAnswerRole(book.title);
    const marked=new Set(layout.headings.filter(heading=>first<=heading.page&&heading.page<=last).flatMap(heading=>heading.roles));
    if(marked.size>1||(role&&marked.size&&!marked.has(role)))throw new Error('개념북·익힘북 제목과 선택한 PDF 범위가 일치하는지 확인해 주세요.');
    return {bookId,editionKey:textbookIdentity(book),section:label,start:first,end:last};
  }).sort((a,b)=>a.start-b.start);
  if(bindings.some((binding,i)=>i>0&&binding.start<=bindings[i-1].end))
    throw new Error('두 섹션의 PDF 쪽 범위가 겹칩니다. 각 범위를 확인해 주세요.');
  if(new Set(bindings.map(binding=>JSON.stringify([binding.bookId,textbookNorm(binding.section)]))).size!==bindings.length)
    throw new Error('한 판본에서 섹션명이 중복됩니다.');
  return bindings;
}

function sharedAnswerMatches(binding,layout,questions){
  const answers=new Map();
  for(const page of layout.pages.slice(binding.start-1,binding.end)){
    for(const [number,pair] of page.pairs){
      if(answers.has(number)||pair.conflict)answers.set(number,null);
      else if(pair.answer)answers.set(number,{answer:pair.answer,page:page.number});
    }
  }
  const numberOf=question=>question.idSource==='printed-type-number'?question.problemNo:
    question.idSource==='printed-number'?problemPdfAnswerNoKey(question.printedProblemNo):'';
  const counts=new Map();
  for(const question of questions){
    const number=numberOf(question);
    if(number)counts.set(number,(counts.get(number)||0)+1);
  }
  const candidates=[], review=[];
  for(const question of questions){
    const number=numberOf(question), answer=answers.get(number);
    if(!number||counts.get(number)!==1||!answer){
      review.push({question,reason:!number?'인쇄 문항 번호 확인':counts.get(number)>1?'문제 원본에 같은 번호가 반복됨':
        answers.has(number)?'해설 범위에 같은 번호가 반복됨':'대응 답을 읽을 수 없음'});
      continue;
    }
    candidates.push({question,number,...answer});
  }
  return {candidates,review};
}

async function findSharedAnswerOriginal(hash){
  const docs=(await fsdb.collection('problemSources').where('fileHash','==',hash).get({source:'server'})).docs.map(textbookRow);
  const originals=docs.filter(isSharedAnswerOriginal);
  if(docs.some(row=>row.textbookId&&row.assetKind==='problems'))throw new Error('이 PDF는 학생용 문제 원본으로 등록돼 있습니다.');
  if(originals.length>1)throw new Error('같은 지문의 기존 해설 원본이 여러 개입니다. 사용할 원본을 목록에서 선택해 주세요.');
  return originals[0]||null;
}

async function reserveSharedAnswerOriginal(state,book){
  // The claim fixes the existing Worker job's owning edition even if another tab chooses a different anchor.
  const ref=fsdb.collection('meta').doc('sharedAnswerOriginal_'+state.hash);
  const anchor=await fsdb.runTransaction(async tx=>{
    const snap=await tx.get(ref);
    const stored=snap.data()?.textbookId;
    if(stored)return stored;
    tx.set(ref,{textbookId:book.id});
    return book.id;
  });
  const target=textbookShelf.books.find(item=>item.id===anchor);
  if(!target)throw new Error('보관 작업에 지정된 판본을 교재 서재에서 확인해 주세요.');
  const job=await archiveTextbookOriginal(state.file,{textbookId:target.id,assetKind:'answers',
    fileHash:state.hash,knownPageCount:state.layout.pages.length,sourceMeta:{grade:target.grade||'',semester:target.semester||'',
      courseId:target.courseId||'',edition:target.edition||'',curriculum:target.curriculum||'',materialKind:'textbook'}});
  return textbookRow(await fsdb.collection('problemSources').doc('pdfjob_'+job.id).get({source:'server'}));
}

async function saveSharedAnswerBindings(source,layout,bindings,previous){
  if(!isSharedAnswerOriginal(source))throw new Error('원장 전용 해설 원본을 먼저 확인해 주세요.');
  const proof=await pdfBackgroundApi('/'+encodeURIComponent(source.backgroundJobId)+'/original-status');
  if(!proof.stored)throw new Error('서버에서 해설 원본을 확인하지 못했습니다.');
  const ref=fsdb.collection('problemSources').doc(source.id);
  const saved={version:1,fileHash:source.fileHash,pageCount:layout.pages.length,bindings};
  await fsdb.runTransaction(async tx=>{
    const snap=await tx.get(ref);
    const current=snap.data();
    const editionSnapshots=await Promise.all(bindings.map(binding=>tx.get(fsdb.collection('textbooks').doc(binding.bookId))));
    if(!isSharedAnswerOriginal(current)||current.fileHash!==source.fileHash||current.backgroundJobId!==source.backgroundJobId)
      throw new Error('해설 원본 연결이 변경되었습니다. 다시 확인해 주세요.');
    if(editionSnapshots.some((snap,i)=>!snap.exists||textbookIdentity(snap.data())!==bindings[i].editionKey))
      throw new Error('교재 판본이 변경되었습니다. 새로고침 후 다시 확인해 주세요.');
    if(sharedAnswerRevision(current.sharedAnswer)===sharedAnswerRevision(saved))return;
    if(sharedAnswerRevision(current.sharedAnswer)!==sharedAnswerRevision(previous))
      throw new Error('다른 화면에서 해설 연결이 변경되었습니다. 다시 열어 주세요.');
    tx.set(ref,{sharedAnswer:saved},{merge:true});
  });
  return saved;
}

function renderSharedTextbookAnswerLinks(source,book){
  const links=source.sharedAnswer?.bindings?.filter(binding=>binding.bookId===book.id);
  if(!links?.length)return '';
  const buttons=links.map(binding=>{
    const sameEdition=binding.editionKey===textbookIdentity(book);
    const start=escapeHtml(binding.start);
    return `<div>통합 해설 · ${escapeHtml(binding.section)} · PDF ${start}–${escapeHtml(binding.end)}쪽
      ${sameEdition?`<button class="btn sm outline" data-id="${escapeHtml(source.id)}" data-start="${start}" onclick="openTextbookOriginal(this.dataset.id,Number(this.dataset.start))">구간 열람</button>
        <button class="btn sm outline" data-id="${escapeHtml(source.id)}" data-start="${start}" onclick="compareSharedTextbookAnswer(this.dataset.id,Number(this.dataset.start))">정답 대조</button>`:' · 현재 판본 확인 필요'}</div>`;
  }).join('');
  return buttons+`<button class="btn sm outline" data-id="${escapeHtml(source.id)}" onclick="openSharedTextbookAnswer(this.dataset.id)">통합 해설 연결 보기·수정</button>`;
}

function sharedAnswerRevision(value){
  if(!value)return '';
  return JSON.stringify([value.version,value.fileHash,value.pageCount,
    value.bindings.map(row=>[row.bookId,row.editionKey,row.section,row.start,row.end])]);
}

function sharedAnswerDialog(title){
  const dialog=document.createElement('dialog');
  dialog.id='textbookSharedAnswer';
  dialog.setAttribute('aria-label',title);
  dialog.className='card';
  dialog.style.cssText='width:min(92vw,840px);max-height:88vh;padding:16px;overflow:auto;margin:auto;';
  dialog.innerHTML=`<div class="row between"><h3>${escapeHtml(title)}</h3>
    <button type="button" class="btn sm outline" data-close>닫기</button></div><div data-content></div><p role="status"></p>`;
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

function openSharedTextbookAnswer(sourceId=''){
  const current=textbookSelected();
  if(session?.mode!=='director'||!current||textbookShelf.busy||document.getElementById('textbookSharedAnswer'))return;
  const dialog=sharedAnswerDialog('통합 정답해설지 연결');
  const content=dialog.querySelector('[data-content]'), status=dialog.querySelector('[role=status]');
  const originals=textbookShelf.sources.filter(isSharedAnswerOriginal);
  content.innerHTML=`<div class="textbook-fields">
    <label>보관된 해설 원본<select name="original" aria-label="보관된 해설 원본"></select></label>
    <label>새 통합 해설 PDF<input type="file" accept="application/pdf,.pdf"></label></div>
    <p data-structure></p><div data-ranges></div>
    <div class="row" style="gap:8px;flex-wrap:wrap;">
      <button type="button" class="btn sm outline" data-add disabled>연결 구간 추가</button>
      <label><input type="checkbox" data-confirm disabled> 판본과 PDF 범위를 확인했습니다</label>
      <button type="button" class="btn gold" data-save disabled>원본과 연결 저장</button></div>`;
  const destination=content.querySelector('[name=original]'), fileInput=content.querySelector('input[type=file]');
  const ranges=content.querySelector('[data-ranges]'), structure=content.querySelector('[data-structure]');
  const add=content.querySelector('[data-add]'), save=content.querySelector('[data-save]'), confirm=content.querySelector('[data-confirm]');
  const close=dialog.querySelector('[data-close]');
  fillTextbookSelect(destination,originals.map(source=>[source.id,source.fileName+' · '+(textbookShelf.books.find(book=>book.id===source.textbookId)?.title||'')]),'해설 원본 선택');
  const state={source:null,file:null,hash:'',layout:null};
  let request=0;
  const active=run=>dialog.isConnected&&session?.mode==='director'&&run===request;
  const bookLabel=book=>[book.title,courseById(book.courseId)?.name||[book.grade,book.semester].filter(Boolean).join(' '),
    book.edition||'판본 미기재',book.publisher].filter(Boolean).join(' · ');
  const resetConsent=()=>{confirm.checked=false;save.disabled=true;};
  ranges.oninput=resetConsent;
  confirm.onchange=()=>{save.disabled=!state.layout||!confirm.checked;};

  function addRange(row={}){
    const part=document.createElement('fieldset');
    part.className='textbook-pdf-row';
    part.innerHTML=`<legend>판본별 해설 구간</legend><div class="textbook-fields">
      <label>연결할 교재 판본<select name="book" aria-label="연결할 교재 판본"></select></label>
      <label>섹션명<input name="section" maxlength="100"></label>
      <label>PDF 시작 쪽<input name="start" type="number" min="1"></label>
      <label>PDF 끝 쪽<input name="end" type="number" min="1"></label>
      <button type="button" class="btn sm outline">구간 빼기</button></div>`;
    const choice=part.querySelector('select');
    fillTextbookSelect(choice,textbookShelf.books.map(book=>[book.id,bookLabel(book)]),'교재 판본 선택');
    choice.value=row.bookId||'';
    part.querySelector('[name=section]').value=row.section||'';
    for(const field of part.querySelectorAll('input[type=number]')){
      field.max=String(state.layout.pages.length);
      field.value=row[field.name]||'';
    }
    part.querySelector('button').onclick=()=>{part.remove();resetConsent();};
    ranges.append(part);
    resetConsent();
  }
  add.onclick=()=>{if(ranges.children.length<20)addRange();};

  async function load(source,file){
    const run=++request;
    Object.assign(state,{source:null,file:null,hash:'',layout:null});
    ranges.replaceChildren();
    structure.textContent='';
    add.disabled=confirm.disabled=true;
    resetConsent();
    if(!source&&!file){status.textContent='';return;}
    status.textContent='원본의 목차와 정답표를 확인하는 중…';
    try{
      if(file&&(!/\.pdf$/i.test(file.name)||file.size>PDF_BROWSER_MAX_BYTES||await file.slice(0,5).text()!=='%PDF-'))
        throw new Error('512MB 이하 PDF 원본을 선택해 주세요.');
      if(file&&problemPdfPairedRole(file.name.replace(/\.pdf$/i,''))==='student')
        throw new Error('통합 정답해설지 PDF를 선택해 주세요.');
      const hash=source?.fileHash||await pdfSourceFingerprint(file);
      const original=source||await findSharedAnswerOriginal(hash);
      const layout=await loadSharedAnswerLayout(hash,()=>file||readTextbookOriginal(original));
      if(!active(run))return;
      Object.assign(state,{source:original,file,hash,layout});
      structure.textContent=layout.headings.length?'PDF '+layout.pages.length+'쪽 · 제목 후보 '+layout.headings.map(heading=>heading.roles.join('/')+' '+heading.page+'쪽').join(', '):
        'PDF '+layout.pages.length+'쪽 · 제목 후보를 찾지 못했습니다. 원본 쪽 번호로 범위를 지정해 주세요.';
      const saved=original?.sharedAnswer?.bindings;
      if(saved?.length)saved.forEach(addRange);
      else {
        const hints=layout.headings.filter(heading=>heading.roles.length===1);
        const compatible=textbookShelf.books.filter(book=>book.courseId&&book.courseId===current.courseId);
        const suggested=[];
        for(const [index,hint] of hints.entries()){
          if(hints[index-1]?.roles[0]===hint.roles[0])continue;
          const role=hint.roles[0];
          const next=hints.slice(index+1).find(item=>item.roles[0]!==role);
          const candidates=compatible.filter(book=>sharedAnswerRole(book.title)===role);
          suggested.push({bookId:sharedAnswerRole(current.title)===role?current.id:candidates.length===1?candidates[0].id:'',
            section:role,start:hint.page,end:next?next.page-1:layout.pages.length});
        }
        if(suggested.length>1)suggested.forEach(addRange);
        else {addRange({bookId:current.id,section:sharedAnswerRole(current.title)});addRange();}
      }
      add.disabled=confirm.disabled=false;
      status.textContent=original?'기존 비공개 해설 원본을 사용합니다.':'PDF 구간을 확인하고 원본을 한 번 보관합니다.';
    }catch(error){if(active(run))status.textContent=problemErrorText(error);}
  }

  destination.onchange=()=>{fileInput.value='';void load(originals.find(row=>row.id===destination.value));};
  fileInput.onchange=()=>{destination.value='';void load(null,fileInput.files[0]);};
  save.onclick=async()=>{
    if(!confirm.checked||save.disabled||!state.layout)return;
    const run=request;
    try{
      const picked=[...ranges.children].map(part=>({bookId:part.querySelector('[name=book]').value,
        ...Object.fromEntries(['section','start','end'].map(name=>[name,part.querySelector('[name='+name+']').value]))}));
      const bindings=sharedAnswerBindings(picked,textbookShelf.books,state.layout);
      close.disabled=true;content.inert=true;
      status.textContent='해설 원본과 구간 연결 저장 중…';
      const before=state.source?.sharedAnswer;
      let original=state.source||await findSharedAnswerOriginal(state.hash);
      if(!original)original=await reserveSharedAnswerOriginal(state,textbookShelf.books.find(book=>book.id===bindings[0].bookId));
      if(!active(run))return;
      state.source=original;
      const saved=await saveSharedAnswerBindings(original,state.layout,bindings,before);
      if(!active(run))return;
      state.source={...original,sharedAnswer:saved};
      resetConsent();
      await refreshTextbookShelfSources();
      status.textContent='통합 해설 원본 1개 · 구간 '+bindings.length+'개 연결 완료';
    }catch(error){if(active(run))status.textContent=problemErrorText(error);}
    finally{close.disabled=false;content.inert=false;}
  };
  dialog.addEventListener('cancel',event=>{if(content.inert)event.preventDefault();});
  if(sourceId&&originals.some(source=>source.id===sourceId)){
    destination.value=sourceId;
    void load(originals.find(source=>source.id===sourceId));
  }
}

function compareSharedTextbookAnswer(sourceId,start){
  const book=textbookSelected();
  const source=textbookSources(book?.id).find(row=>row.id===sourceId);
  const binding=source?.sharedAnswer?.bindings.find(row=>row.bookId===book.id&&row.start===start);
  if(session?.mode!=='director'||!book||!binding||binding.editionKey!==textbookIdentity(book)||document.getElementById('textbookSharedAnswer'))return;
  const dialog=sharedAnswerDialog('통합 해설 정답 대조');
  const status=dialog.querySelector('[role=status]'), content=dialog.querySelector('[data-content]');
  const studentSources=textbookSources(book.id).filter(row=>row.textbookId===book.id&&row.assetKind==='problems');
  content.innerHTML=`<p>${escapeHtml(book.title)} · ${escapeHtml(binding.section)} · 해설 PDF ${binding.start}–${binding.end}쪽</p>
    <div class="textbook-fields">
    <label>학생용 문제 원본<select name="problems" aria-label="학생용 문제 원본"></select></label>
    <label>문제 PDF 시작 쪽<input name="start" type="number" min="1" placeholder="전체"></label>
    <label>문제 PDF 끝 쪽<input name="end" type="number" min="1" placeholder="전체"></label>
    <button type="button" class="btn sm outline" data-compare>문항 번호 대조</button></div><div data-preview></div>`;
  const chooser=content.querySelector('select'), preview=content.querySelector('[data-preview]');
  const compare=content.querySelector('[data-compare]');
  fillTextbookSelect(chooser,studentSources.map(row=>[row.id,row.fileName||row.title]),'문제 원본 선택');
  chooser.value=studentSources.length===1?studentSources[0].id:'';
  status.textContent=studentSources.length?'대조한 뒤 반영할 빈 정답만 선택해 주세요.':'이 판본의 학생용 문제 PDF를 먼저 등록해 주세요.';
  compare.disabled=!studentSources.length;
  content.onchange=event=>{if(!preview.contains(event.target))preview.replaceChildren();};

  compare.onclick=async()=>{
    const problemSource=studentSources.find(row=>row.id===chooser.value);
    const first=Number(content.querySelector('[name=start]').value||1);
    const last=Number(content.querySelector('[name=end]').value||problemSource?.pageCount||10000);
    if(!problemSource||!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||
      (problemSource.pageCount&&last>problemSource.pageCount)){status.textContent='문제 원본과 문제 PDF 쪽 범위를 확인해 주세요.';return;}
    content.inert=true;
    preview.replaceChildren();
    status.textContent='선택한 판본과 PDF 범위에서 문항 번호를 대조하는 중…';
    try{
      const [layout,snapshot]=await Promise.all([loadSharedAnswerLayout(source.fileHash,()=>readTextbookOriginal(source)),
        fsdb.collection('problemDrafts').where('sourceId','==',problemSource.id).get({source:'server'})]);
      if(!dialog.isConnected||session?.mode!=='director')return;
      if(source.sharedAnswer.pageCount!==layout.pages.length)throw new Error('저장된 PDF 쪽 수와 원본이 다릅니다.');
      const questions=snapshot.docs.map(textbookRow).filter(row=>!['superseded','error'].includes(row.status)&&Number(row.page)>=first&&Number(row.page)<=last);
      const result=sharedAnswerMatches(binding,layout,questions);
      const eligible=result.candidates.filter(row=>['review','ready'].includes(row.question.status)&&!String(row.question.answer||'').trim()&&!row.question.canonicalProblemId);
      const eligibleIds=new Set(eligible.map(row=>row.question.id));
      const description=question=>'문제 '+(question.printedProblemNo||question.problemNo||'번호 미확인')+' · PDF '+question.page+'쪽';
      preview.innerHTML=`<p>번호 일치 ${result.candidates.length}건 · 기존 정답·승인 보존 ${result.candidates.length-eligible.length}건 · 확인 필요 ${result.review.length}건</p>
        <ul class="textbook-file-list">${result.candidates.map(row=>`<li><label>
          <input type="checkbox" value="${escapeHtml(row.question.id)}" ${eligibleIds.has(row.question.id)?'':'disabled'}>
          ${escapeHtml(description(row.question))} · 해설 PDF ${row.page}쪽 · ${escapeHtml(row.answer)}</label></li>`).join('')}</ul>
        ${result.review.length?`<details><summary>확인 필요 문항</summary><ul>${result.review.map(row=>`<li>${escapeHtml(description(row.question))} · ${escapeHtml(row.reason)}</li>`).join('')}</ul></details>`:''}
        ${eligible.length?'<button type="button" class="btn gold" data-apply>선택한 정답을 검수 초안에 반영</button>':''}`;
      status.textContent=questions.length?'같은 번호가 반복되거나 정답을 읽을 수 없는 문항은 확인 대상으로 남겼습니다.':
        '선택한 범위의 문항 초안이 아직 없습니다. 해설 연결은 보존됩니다.';
      const apply=preview.querySelector('[data-apply]');
      if(apply)apply.onclick=async()=>{
        const selected=new Set([...preview.querySelectorAll('input:checked')].map(input=>input.value));
        const entries=eligible.filter(row=>selected.has(row.question.id));
        if(!entries.length){status.textContent='반영할 정답을 선택해 주세요.';return;}
        content.inert=true;
        try{
          const count=await applySharedTextbookAnswers(book,source,binding,problemSource,entries);
          problemStore.ingest.loaded=false;
          preview.replaceChildren();
          status.textContent='검수 초안 '+count+'개에 반영했습니다. 저장된 정답과 승인 문항은 그대로입니다.';
        }catch(error){status.textContent=problemErrorText(error);}
        finally{content.inert=false;}
      };
    }catch(error){status.textContent=problemErrorText(error);}
    finally{content.inert=false;}
  };
}

async function applySharedTextbookAnswers(book,source,binding,problemSource,entries){
  if(session?.mode!=='director')throw new Error('원장 권한이 필요합니다.');
  if(entries.length>400)throw new Error('한 번에 400문항 이하로 선택해 주세요.');
  const sources=fsdb.collection('problemSources');
  const refs=entries.map(row=>fsdb.collection('problemDrafts').doc(row.question.id));
  return fsdb.runTransaction(async tx=>{
    const [edition,answerSnap,problemSnap,...drafts]=await Promise.all([
      tx.get(fsdb.collection('textbooks').doc(book.id)),tx.get(sources.doc(source.id)),tx.get(sources.doc(problemSource.id)),
      ...refs.map(ref=>tx.get(ref))]);
    const live=answerSnap.data(), questions=problemSnap.data();
    if(!edition.exists||textbookIdentity(edition.data())!==binding.editionKey||
      !isSharedAnswerOriginal(live)||live.fileHash!==source.fileHash||sharedAnswerRevision(live.sharedAnswer)!==sharedAnswerRevision(source.sharedAnswer)||
      questions?.textbookId!==book.id||questions.assetKind!=='problems'||questions.fileHash!==problemSource.fileHash)
      throw new Error('교재 판본 또는 정답 연결이 바뀌었습니다. 다시 대조해 주세요.');
    let count=0;
    drafts.forEach((snap,i)=>{
      const draft=snap.data(), {question,answer,page,number}=entries[i];
      if(!draft||!['review','ready'].includes(draft.status)||draft.canonicalProblemId||String(draft.answer||'').trim()||
        draft.sourceId!==problemSource.id||draft.page!==question.page||draft.printedProblemNo!==question.printedProblemNo||
        draft.idSource!==question.idSource||draft.problemNo!==question.problemNo)return;
      tx.update(refs[i],{answer,status:'review',answerConfidence:0,answerMethod:'shared-answer-reviewed',
        answerSourceFile:source.fileName,answerSourcePage:page,answerLinkBasis:binding.section+' · 인쇄 문항 '+number,
        sharedAnswerRef:{sourceId:source.id,fileHash:source.fileHash,bookId:book.id,editionKey:binding.editionKey,section:binding.section,
          start:binding.start,end:binding.end,number}});
      count++;
    });
    return count;
  });
}
