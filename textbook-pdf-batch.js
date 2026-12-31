'use strict';

const pdfCatalogText=value=>textbookNorm(value).replace(/[^a-z0-9가-힣]+/g,'');
function pdfCatalogTerms(name){
  const stem=textbookNorm(name).replace(/^\[[^\]]+\]\s*/,'').replace(/\.pdf$/i,'');
  return pdfCatalogText(stem.replace(/(미적분|공통\s*수학|공수)\s*(ii|i)(?![a-z])/g,(_,subject,n)=>subject+n.length))
    .replace(/공통수학/g,'공수').replace(/확률과통계/g,'확통');
}
function pdfCatalogSchoolTerms(name){
  return [...textbookNorm(name).matchAll(/([초중고])(?:등(?:학교)?|학교)?\s*([1-6])\s*(?:학년\s*[-·_ ]*|[-·_ ]+)\s*([12])(?:\s*학기)?(?![0-9])/g)]
    .map(match=>match.slice(1).join(''));
}
// Only explicit edition markers are inferred; grade/semester and bare years are not editions.
function pdfFilenameEdition(name){
  const stem=textbookNorm(name).replace(/\.pdf$/i,'');
  const revisions=[...new Set([...stem.matchAll(/(?<![0-9])((?:20)?(?:15|22))\s*(?:년\s*)?개정(?:\s*교육과정)?/g)].map(m=>'20'+m[1].slice(-2)+' 개정'))];
  const prints=[...new Set([...stem.matchAll(/(?<![0-9])(20[0-9]{2})\s*(?:년\s*)?(?:(\d{1,2})\s*)?판(?![가-힣0-9])/g)].map(m=>m[1]+(m[2]?' '+Number(m[2])+'판':' 판')))];
  if(revisions.length>1||prints.length>1)return {};
  const curriculum=revisions[0]||'';
  return {edition:prints[0]||curriculum,curriculum};
}
function pdfKnownPublisher(name){
  const n=pdfCatalogText(name);
  const rules=[['디딤돌','디딤돌'],['최상위수학','디딤돌'],['마플시너지','희망에듀'],['라쎈','좋은책신사고'],['쎈','좋은책신사고'],['일품','좋은책신사고']];
  const hits=new Set(rules.filter(([key])=>n.includes(key)).map(([,publisher])=>publisher));
  return hits.size===1?[...hits][0]:'';
}
function pdfBatchSeriesKey(row,catalogs){
  const entry=catalogs.get(row.courseId)?.get(row.title);
  if(!entry)return '';
  const series=[...new Set(entry.editions.map(book=>textbookNorm(book.series)).filter(Boolean))];
  return series.length===1?'series:'+series[0]:'title:'+textbookNorm(entry.title);
}
function pdfBatchCommonFields(source,target){
  // Do not overwrite explicit filename hints, manual inputs or differing editions.
  const updates={};
  if(['edition','curriculum'].some(field=>textbookNorm(source[field])&&textbookNorm(target[field])&&textbookNorm(source[field])!==textbookNorm(target[field])))return updates;
  for(const field of ['edition','publisher','curriculum']){
    if(!textbookNorm(target[field])&&textbookNorm(source[field]))updates[field]=source[field];
  }
  return updates;
}
function suggestTextbookPdf(name,courses,catalogs){
  const schoolTerms=new Set(pdfCatalogSchoolTerms(name));
  const subject=pdfCatalogTerms(name);
  const possible=courses.filter(course=>{
    const school=pdfCatalogSchoolTerms(course.name)[0], term=pdfCatalogTerms(course.name);
    return school?schoolTerms.has(school):term.length>=2&&subject.includes(term);
  });
  if(possible.length!==1||schoolTerms.size>1)return {};
  const courseId=possible[0].id;
  const matches=[...catalogs.get(courseId)].filter(([,book])=>{
    const title=pdfCatalogText(book.title);
    return title.length>=2&&subject.includes(pdfCatalogTerms(title));
  }).sort(([,a],[,b])=>pdfCatalogText(b.title).length-pdfCatalogText(a.title).length);
  if(!matches.length)return {courseId};
  const [title,book]=matches[0];
  // Prefer a longer title only when the shorter matches are within that title.
  if(matches.slice(1).some(([,other])=>!pdfCatalogTerms(book.title).includes(pdfCatalogTerms(other.title))))return {courseId};
  const editions=book.editions.filter(edition=>{
    const label=pdfCatalogText(edition.edition);
    return label.length>=3&&pdfCatalogText(name).includes(label);
  });
  if(editions.length===1)return {courseId,title,bookId:editions[0].id};
  if(editions.length>1)return {courseId,title,bookId:''};
  const hint=pdfFilenameEdition(name);
  if(!hint.edition)return {courseId,title,bookId:''};
  const equivalent=book.editions.filter(item=>{
    const existing=pdfFilenameEdition(item.edition);
    return existing.edition===hint.edition;
  });
  if(equivalent.length===1)return {courseId,title,bookId:equivalent[0].id};
  if(equivalent.length>1)return {courseId,title,bookId:''};
  // An unlabelled legacy edition might be the same book: require manual selection.
  if(book.editions.some(item=>!textbookNorm(item.edition)))return {courseId,title,bookId:''};
  return {courseId,title,bookId:'new',edition:hint.edition,curriculum:hint.curriculum||'',publisher:pdfKnownPublisher(book.title)};
}

function textbookPdfBatchMarkup(){
  return `<section class="card" data-textbook-pdf-batch>
    <h3>교재 등록 수신함</h3><label>학생용 PDF 여러 파일 선택 <input type="file" multiple accept="application/pdf,.pdf"></label>
    <p>PDF를 선택하고 등록 가능 항목을 한꺼번에 등록하세요. 출판사와 교육과정은 선택 사항입니다. 정답해설지는 등록한 판본에 나중에 추가할 수 있습니다.</p>
    <label><input type="checkbox" data-confirm-student> 확인 대상 파일은 모두 학생용 문제 원본입니다</label><label><input type="checkbox" data-exceptions-only checked> 확인이 필요한 항목만 상세 표시</label><div data-pdf-rows></div><p data-pdf-summary></p><p role="status" data-pdf-feedback></p>
    <div class="row" style="flex-wrap:wrap;gap:6px;">
      <button type="button" class="btn gold" data-pdf-submit hidden>확인한 PDF 원본 등록</button>
      <button type="button" class="btn outline" data-pdf-retry hidden>실패한 PDF만 다시 시도</button>
    </div>
  </section>`;
}

function textbookPdfBatchWorking(){
  return Boolean(textbookShelf.pdfBatchPanel?.hasAttribute('data-pdf-working'));
}

function mountTextbookPdfBatch(section){
  const courses=sortedCourses(), courseOptions=courses.map(course=>[course.id,course.name]);
  if(textbookRegistrationCatalog(unlinkedTextbookCourse).size)courseOptions.push([unlinkedTextbookCourse,'과정 미연결 교재']);
  const catalogs=new Map(courseOptions.map(([id])=>[id,textbookRegistrationCatalog(id)]));
  const input=section.querySelector('input[type=file]'), list=section.querySelector('[data-pdf-rows]');
  const submit=section.querySelector('[data-pdf-submit]'), retry=section.querySelector('[data-pdf-retry]');
  const summary=section.querySelector('[data-pdf-summary]'), feedback=section.querySelector('[data-pdf-feedback]');
  const generation=textbookShelf.generation;
  const rows=[];
  const roleCheck='학생용 원본인지 확인해 주세요.';
  let preparing=false, running=false, notice='', currentRow=null, currentCount=0, totalCount=0;
  const active=()=>generation===textbookShelf.generation&&session?.mode==='director'&&textbookShelf.pdfBatchPanel===section;

  function selectedBook(row){
    const title=catalogs.get(row.courseId)?.get(row.title);
    return row.resolvedBook||title?.editions.find(edition=>edition.id===row.bookId);
  }
  function linkedSources(row){
    return textbookShelf.sources.filter(source=>source.fileHash===row.hash&&source.textbookId);
  }
  function problemWithRow(row){
    if(row.invalid)return row.invalid;
    if(!row.hash)return '파일 지문 확인 중';
    if(rows.find(item=>item.hash===row.hash) !== row)return '선택한 목록에 동일한 PDF가 있습니다.';
    if(!row.student)return roleCheck;
    const book=selectedBook(row);
    const linked=linkedSources(row);
    const other=linked.find(source=>source.textbookId!==book?.id);
    if(other){
      const prior=textbookShelf.books.find(item=>item.id===other.textbookId);
      const label=prior?[prior.title,courseById(prior.courseId)?.name,prior.edition].filter(Boolean).join(' · '):'';
      return '같은 PDF가 이미 연결된 판본을 확인해 주세요.'+(label?' '+label:'');
    }
    if(linked.some(source=>['answers','teacher'].includes(source.assetKind)))return '같은 PDF가 원장 전용 정답 자료로 보관돼 있습니다.';
    if(!book&&!(row.bookId==='new'&&row.edition.trim()))return '교재와 판본을 확인해 주세요.';
    return '';
  }
  function available(row){return !row.done&&!problemWithRow(row);}
  function paintSummary(){
    const completed=rows.filter(row=>row.done).length, failed=rows.filter(row=>row.error).length;
    const pending=rows.filter(row=>!row.done&&!row.error);
    const ready=pending.filter(available).length;
    const roles=pending.filter(row=>problemWithRow(row)===roleCheck).length;
    const blocked=pending.length-ready;
    summary.textContent=rows.length?`선택 ${rows.length}개 · 등록 가능 ${ready}개 · 확인·제외 ${blocked}개 · 완료 ${completed}개 · 실패 ${failed}개`:'';
    feedback.textContent=currentRow?`등록 ${currentCount}/${totalCount} · ${currentRow.name} · ${currentRow.phase||'저장 결과 확인 중'}`:
      notice||(preparing?'PDF 파일과 중복 여부를 확인하고 있습니다.':
        roles?`파일 ${roles}개에서 ‘학생용 문제 원본 확인’을 체크해 주세요.`:
        blocked?'파일별 안내에서 교재 판본과 제외 이유를 확인해 주세요.':'');
    section.toggleAttribute('data-pdf-working',preparing||running);
    input.disabled=preparing||running;
    submit.hidden=!rows.length;
    submit.disabled=running;
    submit.textContent=running?'PDF 원본 등록 중…':'확인한 PDF 원본 등록';
    retry.hidden=!failed;
    retry.disabled=running;
  }
  function paintStatus(row){
    const status=row.el.querySelector('[data-status]');
    status.textContent=row.done ? (row.done==='reused'?'기존 원본 재사용':row.done==='stored-page-pending'?
      '원본 보관 완료 · 페이지 정보는 확인 필요':'원본 보관 완료') :
      row.phase||(row.error?'실패 · '+row.error:'')||problemWithRow(row)||(linkedSources(row).length?'기존 원본 보관 확인 예정':'등록 대기');
    status.dataset.outcome=row.done?'success':row.error||row.invalid?'error':'';
    const progress=row.el.querySelector('progress');
    progress.hidden=!row.phase&&!(row.error&&row.progress>0);
    if(Number.isFinite(row.progress))progress.value=row.progress;
    else progress.removeAttribute('value');
  }
  function renderRow(row){
    const {el}=row;
    const title=catalogs.get(row.courseId)?.get(row.title);
    const book=selectedBook(row);
    const blocked=running||row.invalid||row.done;
    const knownCourse=courseById(row.courseId);
    el.disabled=Boolean(blocked);
    el.querySelector('legend').textContent=row.name;
    el.querySelector('[data-pickers]').hidden=Boolean(row.done||row.invalid||(section.querySelector('[data-exceptions-only]').checked&&!row.manualEditing&&!problemWithRow(row)&&!row.error));
    const course=el.querySelector('[name=pdfCourse]'), name=el.querySelector('[name=pdfTitle]'), edition=el.querySelector('[name=pdfEdition]');
    fillTextbookSelect(course,courseOptions,'과정 선택');
    course.value=row.courseId;
    fillTextbookSelect(name,[...(catalogs.get(row.courseId)||[])].sort(([,a],[,b])=>a.title.localeCompare(b.title,'ko'))
      .map(([key,item])=>[key,item.title]),'교재 선택');
    name.value=row.title;
    const editions=(title?.editions||[]).map(item=>[item.id,[item.edition||'판본 미기재',item.publisher,item.curriculum,item.id].filter(Boolean).join(' · ')]);
    if(title&&knownCourse)editions.push(['new','기존 교재의 새 판본 등록']);
    fillTextbookSelect(edition,editions,'판본 선택');
    edition.value=row.bookId;
    const metadata=el.querySelector('[data-pdf-edition-fields]');
    metadata.hidden=row.bookId!=='new'||Boolean(row.done);
    if(!metadata.hidden){
      for(const key of ['edition','publisher','curriculum'])metadata.querySelector('[name='+key+']').value=row[key];
    }
    el.querySelector('[data-common]').hidden=Boolean(row.done||row.invalid||!pdfBatchSeriesKey(row,catalogs)||(!book&&row.bookId!=='new'));
    el.querySelector('[data-common]').disabled=preparing||running;
    el.querySelector('[data-student-check]').hidden=row.studentNamed;
    el.querySelector('[name=pdfStudent]').checked=row.student;
    el.querySelector('[data-mapping]').textContent=(row.done?row.mapping:book?[knownCourse?.name,book.title,book.edition||'판본 미기재'].filter(Boolean).join(' · '):row.bookId==='new'?[knownCourse?.name,title?.title,row.edition,'새 판본'].filter(Boolean).join(' · '):'');
    el.querySelector('[data-remove]').disabled=preparing||running;
    // Invalid and completed entries can still be removed from this preview.
    if(row.invalid||row.done)el.disabled=preparing||running;
    paintStatus(row);
  }
  function updateList(){for(const row of rows)renderRow(row);paintSummary();}
  section.querySelector('[data-exceptions-only]').onchange=updateList;
  section.querySelector('[data-confirm-student]').onchange=event=>{if(preparing||running){event.target.checked=false;return;} for(const row of rows)if(!row.invalid&&!row.done&&!row.studentNamed)row.student=event.target.checked;updateList();};

  input.addEventListener('change',async()=>{
    if(!active()||running||preparing)return;
    const added=[...input.files].map(file=>({file,name:file.name,courseId:'',title:'',bookId:'',edition:'',publisher:'',curriculum:''}));
    input.value='';
    if(!added.length)return;
    notice='';
    section.querySelector('[data-confirm-student]').checked=false;
    preparing=true;
    for(const row of added){
      const el=document.createElement('fieldset');
      el.className='textbook-pdf-row';
      el.innerHTML=`<legend></legend><div data-pickers>
        <div class="textbook-fields"><label>과정<select name="pdfCourse" aria-label="과정"></select></label><label>교재명<select name="pdfTitle" aria-label="교재명"></select></label>
        <label>판본<select name="pdfEdition" aria-label="판본"></select></label></div>
        <div class="textbook-fields" data-pdf-edition-fields hidden><label>새 판본명<input name="edition" maxlength="120"></label>
          <details><summary>추가 정보 (선택 사항)</summary><label>출판사<input name="publisher" maxlength="120"></label><label>교육과정<input name="curriculum" maxlength="120"></label></details></div>
        <button type="button" class="btn outline sm" data-common hidden>동일 시리즈 공통 정보 일괄 적용 (빈칸만)</button>
        <label data-student-check><input name="pdfStudent" type="checkbox"> 학생용 문제 원본 확인</label></div>
        <div data-mapping></div><div data-status></div><progress aria-label="파일 진행률" max="100" hidden></progress>
        <button type="button" class="btn outline sm" data-remove>목록에서 제거</button>`;
      row.el=el;
      rows.push(row);
      list.append(el);
      const fileName=textbookNorm(row.name).replace(/\.pdf$/i,'');
      const role=problemPdfPairedRole(fileName);
      row.studentNamed=role==='student'||/학생용/.test(fileName);
      row.student=row.studentNamed;
      if(role==='teacher'||/교사용|지도서|정답\s*(?:및\s*|과\s*)?해설|정답지|답안지|답지|(?:^|[^a-z])(?:teachers?|answers?|solutions?)(?:$|[^a-z])|(?:^|[ _.-])(?:정답|해설)(?:$|[ _.-])/i.test(fileName))
        row.invalid='교사용·정답 자료는 판본 등록을 마친 뒤 정답 PDF에서 추가해 주세요.';
      Object.assign(row,suggestTextbookPdf(row.name,courses,catalogs));
      el.querySelector('[data-common]').onclick=()=>{
        if(!active()||preparing||running||row.invalid||row.done)return;
        const key=pdfBatchSeriesKey(row,catalogs);
        const source=selectedBook(row)||row;
        let changed=0;
        for(const target of rows){
          if(target===row||target.done||target.invalid||target.resolvedBook||target.error||!key||
             target.bookId!=='new'||pdfBatchSeriesKey(target,catalogs)!==key)continue;
          const updates=pdfBatchCommonFields(source,target);
          if(Object.keys(updates).length){Object.assign(target,updates);changed++;}
        }
        notice=changed?'동일 시리즈 신규 판본 '+changed+'개에 공통 정보 적용 (기존 입력 유지)':'적용할 동일 시리즈 신규 판본의 빈칸이 없습니다.';
        updateList();
      };
      el.addEventListener('input',event=>{
        const {name,value}=event.target;
        if(['edition','publisher','curriculum'].includes(name)){
          row[name]=value;
          row.resolvedBook=null;
          row.error='';
          notice='';
          paintStatus(row);paintSummary();
        }
      });
      el.addEventListener('change',event=>{
        const {name,value,checked}=event.target;
        if(name==='pdfCourse')Object.assign(row,{courseId:value,title:'',bookId:''});
        if(name==='pdfTitle')Object.assign(row,{title:value,bookId:''});
        if(name==='pdfEdition')row.bookId=value;
        if(['pdfCourse','pdfTitle','pdfEdition'].includes(name))row.manualEditing=true;
        if(['pdfCourse','pdfTitle','pdfEdition'].includes(name)){
          Object.assign(row,{edition:'',publisher:'',curriculum:'',resolvedBook:null});
          if(row.bookId==='new'){
            const hint=pdfFilenameEdition(row.name);
            row.edition=hint.edition||'';
            row.curriculum=hint.curriculum||'';
            row.publisher=pdfKnownPublisher(row.title);
          }
        }
        if(name==='pdfStudent')row.student=checked;
        row.error='';
        notice='';
        renderRow(row);paintSummary();
      });
      el.querySelector('[data-remove]').onclick=()=>{
        notice='';
        rows.splice(rows.indexOf(row),1);
        el.remove();updateList();
      };
    }
    updateList();
    try{
      for(const row of added){
        if(!active())break;
        try{
          if(row.invalid)continue;
          const file=row.file;
          if(!/\.pdf$/i.test(file.name)||await file.slice(0,5).text()!=='%PDF-')throw new Error('PDF 원본 파일을 선택해 주세요.');
          if(file.size>PDF_BROWSER_MAX_BYTES)throw new Error('PDF 한 파일당 512MB까지 지원합니다.');
          row.phase='파일 지문 확인 중';
          paintStatus(row);
          row.hash=await pdfSourceFingerprint(file,(bytes,total)=>{row.progress=Math.round(100*bytes/total);paintStatus(row);});
        }catch(error){row.invalid=problemErrorText(error);}
        finally{row.phase='';row.progress=0;paintStatus(row);}
      }
    }finally{preparing=false;updateList();}
  });

  async function upload(failedOnly){
    if(!active()||running)return;
    if(preparing||textbookShelf.busy){
      notice=preparing?'파일 지문 확인 중입니다. 잠시 후 등록 버튼을 다시 눌러 주세요.':'교재 서재에서 진행 중인 작업이 끝나면 다시 눌러 주세요.';
      paintSummary();
      return;
    }
    const pending=rows.filter(row=>available(row)&&Boolean(row.error)===failedOnly);
    if(!pending.length){
      const missing=rows.find(row=>!row.done&&problemWithRow(row)===roleCheck);
      const blocked=rows.find(row=>!row.done&&problemWithRow(row));
      notice=(missing?'학생용 문제 원본 확인을 체크해 주세요.':blocked?problemWithRow(blocked):
        rows.some(row=>row.error)?'실패한 PDF만 다시 시도를 눌러 주세요.':'선택한 PDF의 보관 확인을 마쳤습니다.');
      paintSummary();
      if(missing)missing.el.querySelector('[name=pdfStudent]').focus();
      return;
    }
    running=true;
    totalCount=pending.length;
    currentCount=0;
    notice=`PDF ${totalCount}개 등록을 시작했습니다.`;
    updateList();
    try{
      await textbookAction(async()=>{
        const confirmedBooks=new Map();
        for(const row of pending){
          if(!active())break;
          if(!available(row))continue;
          currentRow=row;
          currentCount++;
          row.progress=undefined;
          const stage=message=>{row.phase=message;paintStatus(row);paintSummary();};
          row.error='';
          stage('교재 판본과 파일 연결 확인 중');
          try{
            let book=selectedBook(row);
            if(!book){
              const entry=textbookRegistrationCatalog(row.courseId).get(row.title);
              if(!entry)throw new Error('기존 커리큘럼 교재를 다시 선택해 주세요.');
              const course=problemCourseMeta(row.courseId);
              book={title:entry.title,courseId:row.courseId,grade:course.grade,semester:course.semester,
                edition:row.edition.trim(),publisher:row.publisher.trim(),curriculum:row.curriculum.trim(),series:'',dailyPages:5,stages:[]};
              const series=[...new Set(entry.editions.map(item=>item.series?.trim()).filter(Boolean))];
              if(series.length===1)book.series=series[0];
              const existing=textbookShelf.books.find(item=>textbookIdentity(item)===textbookIdentity(book));
              // Check for a previously linked copy before creating a new catalog record.
              await textbookSourcesWithFingerprint(existing?.id||'',row.hash,'problems');
              if(existing)book=existing;
            }
            const key=book.id||textbookIdentity(book);
            if(!confirmedBooks.has(key))confirmedBooks.set(key,await readRegistrationTextbook(book));
            book=confirmedBooks.get(key);
            if(!active())break;
            row.resolvedBook=book;
            row.done=await storeTextbookPdf(book,row.file,'problems',{fileHash:row.hash,onStage:stage,onProgress:(bytes,total)=>{
              row.progress=Math.floor(100*bytes/total);
              stage(bytes===total?'전송 완료 · 서버 보관 확인 중':`원본 전송 중 · ${row.progress}%`);
            }});
            row.mapping=[courseById(book.courseId)?.name,book.title,book.edition||'판본 미기재',book.publisher].filter(Boolean).join(' · ');
            row.file=null;
          }catch(error){row.error=[row.phase,problemErrorText(error)].filter(Boolean).join(' · ');}
          finally{row.phase='';currentRow=null;paintStatus(row);paintSummary();}
        }
        const saved=pending.filter(row=>row.done).length;
        notice=`이번 등록 ${saved}/${pending.length}개 완료`+
          (pending.some(row=>row.error)?' · 실패한 파일과 판본은 유지했습니다. 실패 원인을 확인한 뒤 다시 시도할 수 있습니다.':'');
        if(active())await loadTextbookShelf();
      });
    }finally{running=false;updateList();}
  }
  submit.onclick=()=>upload(false);
  retry.onclick=()=>upload(true);
}
